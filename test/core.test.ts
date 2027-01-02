import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Plan } from '../src/plan.ts'
import { Core } from '../src/core.ts'
import { board } from '../src/board.ts'
import { clean, summary } from '../src/clean.ts'
import { openDb } from '../src/db.ts'
import { toMarkdown } from '../src/export.ts'
import { parseTable, toCsv, toTsv } from '../src/tables.ts'
import type { User } from '../src/types.ts'

export const USERS = JSON.parse(readFileSync(new URL('../config/users.example.json', import.meta.url), 'utf8')) as User[]
const make = (users = USERS) => {
  const core = new Core(openDb(':memory:'), users)
  const u = (id: string) => core.users.get(id)!
  const s = core.createScreen(u('andrey'), { id: '41', title: 'Отмена заказа', group: 'Заказы', spec: { goal: 'Закрыть заказ', rules: ['Возврат уменьшает кассу'] } })
  return { core, u, e: s.edition_id! }
}
const err = (status: number, re: RegExp) => (e: any) => e.status === status && re.test(e.message)
const acceptAll = (core: Core, e: number) => ['vitaly', 'maxim'].map((id) => core.vote(core.users.get(id)!, e, 'yes')).at(-1)!

test('принимает один: архитектор или менеджер, заказчик только отмечает', () => {
  const { core, u, e } = make()
  assert.equal(core.vote(u('vitaly'), e, 'yes').accepted, false)
  assert.equal(core.getScreen('41').actual, null)
  assert.deepEqual(core.getScreen('41').proposal!.waiting, ['andrey', 'maxim'])
  assert.equal(core.vote(u('andrey'), e, 'yes').accepted, true)
  assert.equal(core.getScreen('41').actual!.n, 1)
  assert.equal(core.decisions.history('41')[0].by, 'andrey')
  // голос заказчика не пропал
  assert.deepEqual(core.decisions.history('41')[0].votes.map((v) => v.user_id), ['vitaly', 'andrey'])
})

test('вернуть: прежний вид целиком, история остаётся', () => {
  const { core, u, e } = make()
  acceptAll(core, e)
  const p = core.propose(u('agent-maxim'), '41', { base_n: 1, spec: { goal: 'Иначе', rules: ['Раз'] }, why: 'x' })
  core.decisions.accept(u('andrey'), p.edition_id!)
  assert.throws(() => core.decisions.revert(u('vitaly'), '41', { why: 'x' }), err(403, /Решать/))
  assert.throws(() => core.decisions.revert(u('agent-maxim'), '41', { why: 'x' }), err(403, /Решать/))
  assert.throws(() => core.decisions.revert(u('maxim'), '41', {}), err(400, /Почему/))
  core.decisions.askBack(u('vitaly'), '41', { why: 'Не то' })
  assert.match(core.mentions(u('maxim'))[0].text, /Прошу вернуть как было: Не то/)
  assert.deepEqual(core.decisions.revert(u('maxim'), '41', { why: 'Не то' }), { n: 3, to: 1, was: 2 })
  const s = core.getScreen('41')
  assert.deepEqual([s.actual!.n, s.actual!.spec.goal, s.actual!.spec.rules, s.history.length], [3, 'Закрыть заказ', ['Возврат уменьшает кассу'], 3])
  // решение архитектора менеджер не отменяет, а сам архитектор может вернуть любую принятую
  assert.throws(() => core.decisions.revert(u('andrey'), '41', { to: 2, why: 'x' }), err(403, /архитектор/))
  core.decisions.revert(u('maxim'), '41', { to: 2, why: 'всё же так' })
  assert.equal(core.getScreen('41').actual!.spec.goal, 'Иначе')
  assert.throws(() => core.decisions.revert(u('maxim'), '41', { to: 9, why: 'x' }), err(409, /не принимали/))
})

test('снять согласование: та же редакция снова ждёт, голоса остальных целы', () => {
  const { core, u, e } = make()
  const off = (id: string, p: object = { why: 'Рано' }) => core.decisions.unaccept(u(id), '41', p)
  assert.throws(() => off('maxim'), err(409, /ещё не принят/))
  acceptAll(core, e)
  for (const id of ['vitaly', 'agent-maxim']) assert.throws(() => off(id), err(403, /Решать/))
  assert.throws(() => off('andrey'), err(403, /архитектор/))
  assert.throws(() => off('maxim', {}), err(400, /Почему/))
  assert.throws(() => off('maxim', { why: 'x', base_n: 9 }), err(409, /изменился/))
  core.setDev(u('maxim'), '41', 'doing')
  assert.deepEqual(core.getScreen('41').agreed.sort(), ['maxim', 'vitaly'])
  assert.throws(() => off('maxim'), err(409, /в разработке/))
  core.setDev(u('maxim'), '41', 'none')
  assert.deepEqual(off('maxim'), { n: 1 })
  assert.deepEqual(core.getScreen('41').agreed, [])
  const s = core.getScreen('41')
  assert.deepEqual([s.actual, s.proposal!.n, s.proposal!.spec.goal, s.proposal!.votes.map((v) => v.user_id)], [null, 1, 'Закрыть заказ', ['vitaly']])
  assert.equal(core.decisions.history('41').length, 0)
  // в ленте нет «Было и стало»: ТЗ не менялось
  const e2 = core.news({}) as any, last = (e2.items ?? e2).find((x: any) => x.kind === 'unaccepted')
  assert.deepEqual([last.data.n, last.about], [1, undefined])
  // принять можно снова, а после второй редакции возвращают уже из истории
  assert.equal(core.vote(u('maxim'), e, 'yes').accepted, true)
  const p = core.propose(u('agent-maxim'), '41', { base_n: 1, spec: { goal: 'Иначе' }, why: 'x' })
  assert.throws(() => off('maxim'), err(409, /новое предложение/))
  core.decisions.accept(u('maxim'), p.edition_id!)
  assert.throws(() => off('maxim'), err(409, /Истории/))
})

test('поменялся только кусочек прототипа: кто согласен с принятым ТЗ, не теряется', () => {
  const { core, u, e } = make()
  acceptAll(core, e)
  core.tx(() => core.decisions.patch(u('andrey'), '41', 'a'.repeat(64), null, 'Правка'))
  const s = core.getScreen('41')
  assert.deepEqual([s.actual!.n, s.agreed.sort()], [2, ['andrey', 'maxim', 'vitaly']])
})

test('про деньги и правила решает архитектор', () => {
  const { core, u, e } = make()
  core.decisions.setWeighty(u('agent-maxim'), e, true)
  assert.throws(() => core.decisions.accept(u('andrey'), e), err(403, /принимает архитектор/))
  assert.throws(() => core.decisions.setWeighty(u('andrey'), e, false), err(403, /архитектор/))
  assert.deepEqual(core.decisions.acceptMany(u('andrey'), [e]).left.map((x) => x.screen), ['41'])
  assert.equal(core.getScreen('41').proposal!.votes.length, 0)
  core.decisions.accept(u('maxim'), e)
  assert.equal(core.events(0).at(-1)!.data.money, true)
})

test('агент не голосует ни одним способом', () => {
  const { core, u, e } = make()
  for (const a of ['agent-vitaly', 'agent-andrey', 'agent-maxim']) {
    assert.throws(() => core.vote(u(a), e, 'yes'), err(403, /только люди/))
    assert.throws(() => core.voteMany(u(a), [e]), err(403, /только люди/))
  }
  assert.throws(() => new Core(openDb(':memory:'), USERS.map((x) => (x.id === 'agent-maxim' ? { ...x, canVote: true } : x))), /только люди/)
})

test('новая редакция не отменяет действующую и сбрасывает голоса', () => {
  const { core, u, e } = make()
  acceptAll(core, e)
  const p = core.propose(u('agent-vitaly'), '41', { base_n: 1, spec: { rules: ['Возврат уменьшает кассу', 'Удержание не меняет кассу'] }, why: 'Уточнили депозит' })
  assert.deepEqual(p.changes![0].added, ['Удержание не меняет кассу'])
  let s = core.getScreen('41')
  assert.equal(s.actual!.n, 1)
  assert.equal(s.proposal!.spec.goal, 'Закрыть заказ')
  core.vote(u('vitaly'), p.edition_id!, 'yes')
  const p2 = core.propose(u('maxim'), '41', { base_n: 2, spec: { goal: 'Закрыть заказ с депозитом' }, why: 'Точнее' })
  s = core.getScreen('41')
  assert.equal(s.proposal!.votes.length, 0)
  assert.equal(s.proposal!.spec.rules.length, 2)
  assert.throws(() => core.vote(u('maxim'), p.edition_id!, 'yes'), err(409, /изменилось/))
  assert.equal(acceptAll(core, p2.edition_id!).accepted, true)
  s = core.getScreen('41')
  assert.equal(s.actual!.n, 3)
  assert.deepEqual(s.history.map((x) => x.status), ['accepted', 'replaced', 'replaced'])
})

test('устаревшее чтение не затирает чужую правку', () => {
  const { core, u } = make()
  core.propose(u('maxim'), '41', { base_n: 1, spec: { goal: 'А' }, why: 'а' })
  assert.throws(() => core.propose(u('agent-vitaly'), '41', { base_n: 1, spec: { goal: 'Б' }, why: 'б' }), err(409, /заново/))
  assert.throws(() => core.propose(u('agent-vitaly'), '41', { spec: { goal: 'Б' }, why: 'б' }), err(409, /base_n/))
})

test('без изменений редакция не создаётся, причина обязательна', () => {
  const { core, u } = make()
  assert.equal(core.propose(u('vitaly'), '41', { base_n: 1, spec: { goal: 'Закрыть  заказ '.replace('  ', ' ') } }).unchanged, true)
  assert.throws(() => core.propose(u('vitaly'), '41', { base_n: 1, spec: { goal: 'Иначе' } }), err(400, /Почему/))
  assert.equal(core.getScreen('41').history.length, 1)
})

test('открытые вопросы не дают согласовать', () => {
  const { core, u } = make()
  const p = core.propose(u('andrey'), '41', { base_n: 1, spec: { ask: ['Куда относить депозит?'] }, why: 'вопрос' })
  assert.throws(() => core.vote(u('vitaly'), p.edition_id!, 'yes'), err(409, /Решить/))
  core.vote(u('vitaly'), p.edition_id!, 'no', 'Не согласен')
  const p2 = core.propose(u('andrey'), '41', { base_n: 2, spec: { ask: [] }, why: 'ответили' })
  assert.equal(acceptAll(core, p2.edition_id!).accepted, true)
})

test('против: причина обязательна, голос можно изменить', () => {
  const { core, u, e } = make()
  assert.throws(() => core.vote(u('vitaly'), e, 'no'), err(400, /Причина/))
  core.vote(u('vitaly'), e, 'no', 'Нет кнопки')
  assert.equal(core.vote(u('vitaly'), e, 'yes').accepted, false)
  assert.equal(core.vote(u('maxim'), e, 'yes').accepted, true)
})

test('принятое закрыто для голосов и отклонения', () => {
  const { core, u, e } = make()
  acceptAll(core, e)
  assert.throws(() => core.reject(u('andrey'), e, 'поздно'), err(409, /закрыта/))
  assert.throws(() => core.reject(u('vitaly'), e, 'поздно'), err(403, /архитектор или менеджер/))
  assert.throws(() => core.vote(u('vitaly'), e, 'no', 'поздно'), err(409, /закрыта/))
})

test('отклонение возвращает к действующей редакции', () => {
  const { core, u, e } = make()
  acceptAll(core, e)
  const p = core.propose(u('agent-vitaly'), '41', { base_n: 1, spec: { goal: 'Плохая цель' }, why: 'x' })
  assert.throws(() => core.reject(u('agent-maxim'), p.edition_id!, 'нет'), err(403, /только своё/))
  core.reject(u('andrey'), p.edition_id!, 'Не нужно')
  const p2 = core.propose(u('maxim'), '41', { base_n: 2, spec: { access: 'Право «Возвраты»' }, why: 'права' })
  assert.equal(core.getScreen('41').proposal!.spec.goal, 'Закрыть заказ')
  assert.equal(p2.n, 3)
})

test('статус разработки: права, порядок, сброс готового', () => {
  const { core, u, e } = make()
  assert.throws(() => core.setDev(u('maxim'), '41', 'doing'), err(409, /согласуйте/))
  acceptAll(core, e)
  for (const x of ['vitaly', 'agent-vitaly', 'agent-andrey']) assert.throws(() => core.setDev(u(x), '41', 'done'), err(403, /Статус/))
  core.setDev(u('agent-maxim'), '41', 'done')
  const p = core.propose(u('vitaly'), '41', { base_n: 1, spec: { goal: 'Новая' }, why: 'x' })
  assert.equal(core.getScreen('41').dev, 'done')
  acceptAll(core, p.edition_id!)
  const s = core.getScreen('41')
  assert.equal(s.dev, 'none')
  assert.equal(s.spec_changed, true)
  core.setDev(u('andrey'), '41', 'none')
  assert.equal(core.getScreen('41').spec_changed, false)
})

test('согласование блоком: спорные возвращаются с причиной', () => {
  const { core, u, e } = make()
  const b = core.createScreen(u('andrey'), { title: 'Второй', group: 'Заказы', spec: { goal: 'x', ask: ['?'] } })
  assert.equal(b.id, '42')
  const r = core.voteMany(u('vitaly'), [e, b.edition_id!, 999])
  assert.deepEqual(r.done, [e])
  assert.equal(r.failed.length, 2)
})

test('UI kit: снимок агента только по действующей редакции', () => {
  const { core, u } = make()
  const shot = (c: string) => { core.addFile(u('maxim'), { sha: c.repeat(64), name: 'x', mime: 'image/png', size: 1 }); return c.repeat(64) }
  const k = core.createScreen(u('maxim'), { id: 'ui-kit', title: 'UI kit', group: 'Общее', spec: { screen: ['#0a6cff'] } })
  assert.equal(core.kit()!.accepted, false)
  acceptAll(core, k.edition_id!)
  const k2 = core.propose(u('vitaly'), 'ui-kit', { base_n: 1, spec: { screen: ['#ff0000'] }, why: 'красный' })
  const a = shot('a')
  // предложенный, но не принятый UI kit не действует
  assert.throws(() => core.propose(u('agent-vitaly'), '41', { base_n: 1, phone_sha: a, kit_n: 2, why: 'x' }), err(409, /kit_n: 1/))
  assert.throws(() => core.propose(u('agent-vitaly'), '41', { base_n: 1, phone_sha: a, why: 'x' }), err(409, /get_ui_kit/))
  assert.equal(core.propose(u('agent-maxim'), '41', { base_n: 1, phone_sha: a, kit_n: 1, why: 'x' }).n, 2)
  // правка текста не требует kit_n и сохраняет прежний
  core.propose(u('agent-maxim'), '41', { base_n: 2, spec: { goal: 'Иначе' }, why: 'x' })
  assert.equal(core.getScreen('41').proposal!.kit_n, 1)
  acceptAll(core, k2.edition_id!)
  assert.throws(() => core.propose(u('agent-maxim'), '41', { base_n: 3, phone_sha: shot('b'), kit_n: 1, why: 'x' }), err(409, /kit_n: 2/))
  assert.equal(core.propose(u('andrey'), '41', { base_n: 3, phone_sha: shot('c'), why: 'человек' }).n, 4)
})

test('опрос: один или несколько вариантов, отвечают люди, закрытый не меняется', () => {
  const { core, u } = make()
  const one = core.createPoll(u('agent-vitaly'), '41', { question: 'Куда депозит?', options: ['В прочие доходы', 'В продажи'] }).poll_id
  const many = core.createPoll(u('andrey'), '41', { question: 'Что показать?', options: ['А', 'Б', 'В'], multi: true }).poll_id
  for (const bad of [['А'], ['А', 'А'], ['А', ''], Array.from({ length: 11 }, (_, i) => `${i}`)]) assert.throws(() => core.createPoll(u('andrey'), '41', { question: 'x', options: bad }), (e: any) => e.status === 400)
  assert.throws(() => core.answerPoll(u('agent-maxim'), one, [0]), err(403, /только люди/))
  assert.throws(() => core.answerPoll(u('vitaly'), one, [0, 1]), err(400, /один/))
  for (const bad of [[], [2], [-1], ['0'], null]) assert.throws(() => core.answerPoll(u('vitaly'), one, bad), err(400, /Выберите/))
  assert.equal(core.listScreens(u('vitaly'))[0].polls_wait_me, 2)
  core.answerPoll(u('vitaly'), one, [0])
  core.answerPoll(u('vitaly'), one, [1])
  core.answerPoll(u('vitaly'), many, [2, 0, 2])
  assert.equal(core.listScreens(u('vitaly'))[0].polls_wait_me, 0)
  assert.equal(core.listScreens(u('maxim'))[0].polls_wait_me, 2)
  assert.deepEqual(core.getScreen('41').polls.map((p) => p.votes.map((v) => v.choices)), [[[1]], [[0, 2]]])
  assert.throws(() => core.closePoll(u('agent-vitaly'), many), err(403, /свой/))
  core.closePoll(u('agent-vitaly'), one)
  assert.throws(() => core.answerPoll(u('maxim'), one, [0]), err(409, /закрыт/))
  assert.equal(core.getScreen('41').latest_n, 1)
  assert.deepEqual(core.search('прочие доходы'), ['41'])
})

test('план: порядок, сроки, сдвиг, экран в нескольких приоритетах', () => {
  const { core, u } = make()
  core.now = () => '2027-01-10T10:00:00.000Z'
  core.createScreen(u('andrey'), { id: '5', title: 'Продажа', group: 'x' })
  const m = u('agent-maxim')
  core.plan.update(m, [
    { op: 'add', title: 'А', due: '2027-01-05', screens: ['41', '5'] },
    { op: 'add', title: 'Б', due: '2027-01-20', screens: ['5'] },
    { op: 'add', title: 'В', due: '2027-02-28' },
  ])
  const v = () => core.plan.view().stages
  const pr = (id: string) => core.listScreens().find((s) => s.id === id)!.priority
  const [a, b, c] = v().map((s) => s.stage_id)
  assert.deepEqual(v().map((s) => s.status), ['late', 'next', 'next'])
  assert.equal(pr('5'), 1)
  // перестановка меняет номера и приоритет экранов
  core.plan.update(u('vitaly'), [{ op: 'move', stage_id: b, place: 1 }])
  assert.deepEqual(v().map((s) => s.title), ['Б', 'А', 'В'])
  assert.deepEqual([pr('5'), pr('41')], [1, 2])
  assert.equal(v()[1].due_before_priority, 1)
  // сдвиг этого и следующих, конец месяца
  const r = core.plan.update(m, [{ op: 'shift', from_stage_id: a, days: 7 }], 'задержка')
  assert.deepEqual(v().map((s) => s.due), ['2027-01-20', '2027-01-12', '2027-03-07'])
  assert.equal(r.changes.length, 2)
  // проверка без сохранения
  const dry = core.plan.update(m, [{ op: 'remove', stage_id: c }], undefined, true)
  assert.deepEqual([dry.saved, dry.stages.length, v().length], [false, 2, 3])
  // ошибка в одной правке отменяет все
  assert.throws(() => core.plan.update(m, [{ op: 'set', stage_id: b, title: 'Испорчено' }, { op: 'screens', stage_id: b, add: ['777'] }]), err(404, /777/))
  assert.equal(v()[0].title, 'Б')
  for (const due of ['2027-02-30', '15.01.2027', '2027-1-5', 5]) assert.throws(() => core.plan.update(m, [{ op: 'set', stage_id: b, due }]), err(400, /дата/))
  assert.throws(() => core.plan.update(u('agent-vitaly'), [{ op: 'shift', days: 1 }]), err(403, /общие/))
  assert.throws(() => core.plan.update(u('vitaly'), [{ op: 'set', stage_id: b, done: true }]), err(403, /Готовность/))
  core.plan.update(u('andrey'), [{ op: 'set', stage_id: b, done: true }, { op: 'remove', stage_id: a }])
  assert.deepEqual(v().map((s) => s.status), ['done', 'now'])
  assert.equal(pr('41'), null)
  assert.match(core.plan.markdown(), /\| 2 \| В \| 07\.03\.2027 \| сейчас/)
  assert.equal(core.plan.view().changes[0].changes.length, 2)
})

test('таблицы: CSV и TSV туда и обратно, версии, правки', () => {
  const src = '\uFEFFНомер;Пункт;Часы\r\n2.2.1;"Стенд; ""новый""\nдизайн";4,5\r\n2.2.2;Чат;-3\r\n;;\r\n'
  const g = parseTable(src)
  assert.deepEqual(g.rows, [['2.2.1', 'Стенд; "новый"\nдизайн', '4,5'], ['2.2.2', 'Чат', '-3']])
  assert.deepEqual(parseTable(toCsv(g)), g)
  assert.deepEqual(parseTable(toTsv(g)), g)
  assert.deepEqual(parseTable('a,b\n1,2').rows, [['1', '2']])
  assert.match(toCsv({ columns: ['a'], rows: [['=HYPERLINK(1)'], ['-5'], ['+cmd']] }), /'=HYPER[^]*\r\n-5\r\n'\+cmd/)
  for (const bad of ['', 'a;a\n1;2', 'a;;b\n1;2;3', 'a;b\n1;2;3', 'a;b\n"1;2']) assert.throws(() => parseTable(bad), (e: any) => e.status === 400, bad)

  const { core, u } = make()
  const t = core.tables
  assert.throws(() => t.create(u('agent-vitaly'), { title: 'x', text: 'a' }), err(403, /люди/))
  t.create(u('andrey'), { id: 'vedomost', title: 'Ведомость', text: src })
  const r = t.update(u('agent-maxim'), 'vedomost', { base_n: 1, ops: [{ op: 'remove', row: 1 }, { op: 'set', row: 2, column: 'Часы', value: 8 }, { op: 'add', values: { Номер: '2.2.0' }, before: 2 }, { op: 'add_column', column: 'Спринт' }] })
  assert.deepEqual(t.get('vedomost').rows, [['2.2.0', '', '', ''], ['2.2.2', 'Чат', '8', '']])
  assert.match(r.summary!, /колонка «Спринт», изменено строк 1, добавлено 1, убрано 1/)
  assert.throws(() => t.update(u('andrey'), 'vedomost', { base_n: 1, text: 'a' }), err(409, /заново/))
  assert.throws(() => t.update(u('andrey'), 'vedomost', { base_n: 2, ops: [{ op: 'set', row: 9, column: 'Часы', value: 1 }] }), err(400, /строки 9/))
  assert.throws(() => t.update(u('andrey'), 'vedomost', { base_n: 2, ops: [{ op: 'set', row: 1, column: 'Нет', value: 1 }] }), err(400, /Есть: Номер/))
  assert.equal(t.update(u('andrey'), 'vedomost', { base_n: 2, text: toTsv(t.get('vedomost')) }).unchanged, true)
  assert.equal(t.update(u('andrey'), 'vedomost', { base_n: 2, restore_n: 1 }, true).saved, false)
  t.update(u('andrey'), 'vedomost', { base_n: 2, restore_n: 1 })
  assert.deepEqual(t.get('vedomost').rows, g.rows)
  for (let n = 3; n < 40; n++) t.update(u('andrey'), 'vedomost', { base_n: n, ops: [{ op: 'set', row: 1, column: 'Часы', value: n }] })
  assert.equal(t.get('vedomost').history.length, 30)
  core.plan.update(u('andrey'), [{ op: 'add', title: 'Запуск', due: '2027-01-15', screens: ['41'] }])
  assert.equal(t.get('priorities').rows[0][1], 'Запуск')
  assert.equal(t.get('screens').rows[0][3], '1')
  assert.throws(() => t.update(u('andrey'), 'priorities', { base_n: 1, text: 'a' }), err(409, /сама/))
})

test('обсуждение, журнал, поиск, чужой комментарий', () => {
  const { core, u } = make()
  const n = core.addNote(u('vitaly'), '41', 'Нужна кнопка «Удержать»')
  assert.throws(() => core.editNote(u('maxim'), n.note_id, 'x'), err(403, /свой/))
  core.editNote(u('vitaly'), n.note_id, 'Нужна кнопка «Оставить себе»')
  assert.deepEqual(core.search('оставить кнопка'), ['41'])
  assert.deepEqual(core.search('возврат кассу'), ['41'])
  assert.deepEqual(core.search('удержать'), [])
  assert.deepEqual(core.events(0).map((x) => x.kind), ['screen', 'proposed', 'note', 'note_edit'])
  assert.equal((core.events(0).at(-1)!.data as any).before, 'Нужна кнопка «Удержать»')
})

test('ошибка откатывает всё и не попадает в журнал', () => {
  const { core, u } = make()
  const seen: string[] = []
  core.onEvent = (e) => seen.push(e.kind)
  assert.throws(() => core.createScreen(u('andrey'), { title: 'Новый', group: 'X', spec: { wrong: 1 } }), err(400, /Неизвестное/))
  assert.equal(core.listScreens().length, 1)
  assert.deepEqual(seen, [])
  assert.throws(() => core.createScreen(u('andrey'), { id: '41', title: 'Дубль', group: 'X' }), err(409, /уже есть/))
})

test('упоминания: кого позвали, ответ закрывает, правка меняет список', () => {
  const { core, u } = make()
  const who = (id: string) => core.mentions(u(id)).map((x) => x.note_id)
  const a = core.addNote(u('maxim'), '41', '@Виталий, посмотрите. И @агент виталия, @andrey! Почта a@maxim, @Максим, @Виталийх, @Агентство')
  assert.deepEqual(a.mentioned.sort(), ['Агент Виталия', 'Андрей', 'Виталий'])
  assert.deepEqual([who('vitaly'), who('andrey'), who('agent-vitaly'), who('maxim')], [[1], [1], [1], []])
  core.addNote(u('vitaly'), '41', 'Другая тема')
  assert.deepEqual(who('vitaly'), [1])
  core.addNote(u('vitaly'), '41', 'Посмотрел', [], 1)
  assert.deepEqual([who('vitaly'), who('andrey')], [[], [1]])
  core.mentionDone(u('andrey'), 1)
  assert.deepEqual(who('andrey'), [])
  core.editNote(u('maxim'), 1, '@Андрей и @Агент Максима')
  assert.deepEqual([who('andrey'), who('agent-maxim'), who('agent-vitaly')], [[], [1], []])
  core.deleteNote(u('maxim'), 1)
  assert.deepEqual(who('agent-maxim'), [])
})

test('удаление комментария: только своё и своего агента, без следа текста, номер не повторяется', () => {
  const { core, u } = make()
  const a = core.addNote(u('maxim'), '41', 'секрет один').note_id
  const b = core.addNote(u('agent-vitaly'), '41', 'секрет два').note_id
  core.editNote(u('maxim'), a, 'секрет три')
  for (const id of ['vitaly', 'agent-maxim']) assert.throws(() => core.deleteNote(u(id), a), err(403, /свой/))
  for (const id of ['maxim', 'agent-andrey']) assert.throws(() => core.deleteNote(u(id), b), err(403, /свой/))
  core.deleteNote(u('maxim'), a)
  core.deleteNote(u('vitaly'), b)
  assert.throws(() => core.deleteNote(u('vitaly'), b), err(404, /нет/))
  assert.deepEqual(core.getScreen('41').notes, [])
  assert.doesNotMatch(JSON.stringify(core.events(0)), /секрет/)
  assert.deepEqual(core.events(0).map((x) => x.kind), ['screen', 'proposed', 'note_deleted', 'note_deleted'])
  assert.equal(core.addNote(u('maxim'), '41', 'новый').note_id, 3)
})

test('правка и удаление опроса: пока не ответил кто-то другой', () => {
  const { core, u } = make()
  const id = core.createPoll(u('maxim'), '41', { question: 'Ошибка?', options: ['А', 'Б'] }).poll_id
  core.answerPoll(u('maxim'), id, [1])
  const fix = { question: 'Верно?', options: ['Да', 'Нет', 'Позже'], multi: true }
  assert.throws(() => core.editPoll(u('andrey'), id, fix), err(403, /свой/))
  assert.throws(() => core.editPoll(u('maxim'), id, { question: 'x', options: ['А'] }), err(400, /от 2/))
  core.editPoll(u('maxim'), id, fix)
  const p = core.getScreen('41').polls[0]
  assert.deepEqual([p.question, p.options, p.multi, p.votes], ['Верно?', fix.options, true, []])
  core.answerPoll(u('vitaly'), id, [0])
  assert.throws(() => core.editPoll(u('maxim'), id, fix), err(409, /уже ответили/))
  assert.throws(() => core.deletePoll(u('maxim'), id), err(409, /уже ответили/))
  const two = core.createPoll(u('agent-maxim'), '41', { question: 'Лишний', options: ['А', 'Б'] }).poll_id
  core.closePoll(u('agent-maxim'), two)
  assert.throws(() => core.editPoll(u('agent-maxim'), two, fix), err(409, /закрыт/))
  core.deletePoll(u('maxim'), two)
  assert.equal(core.getScreen('41').polls.length, 1)
  assert.doesNotMatch(JSON.stringify(core.events(0)), /Лишний/)
})

test('ветки: ответы одним уровнем, решено, новый ответ открывает, удаление не рвёт', () => {
  const { core, u } = make()
  core.createScreen(u('andrey'), { id: '42', title: 'Другой', group: 'Заказы' })
  const a = core.addNote(u('vitaly'), '41', 'Тема, @Андрей').note_id
  const b = core.addNote(u('maxim'), '41', 'Ответ', [], a)
  const c = core.addNote(u('agent-vitaly'), '41', 'Ответ на ответ', [], b.note_id)
  assert.deepEqual([b.thread_id, c.thread_id], [a, a])
  const at = (id: number) => core.getScreen('41').notes.find((n) => n.id === id)
  assert.equal(at(c.note_id)!.parent_id, a)
  assert.throws(() => core.addNote(u('maxim'), '42', 'x', [], a), err(400, /другого экрана/))
  assert.throws(() => core.addNote(u('maxim'), '41', 'x', [], 99), err(404, /нет/))
  assert.throws(() => core.addNote(u('maxim'), '41', 'x', [], '1' as any), err(400, /reply_to/))
  assert.throws(() => core.resolveNote(u('agent-vitaly'), a, true), err(403, /только люди/))
  assert.throws(() => core.resolveNote(u('maxim'), b.note_id, true), err(400, /ветку/))
  assert.equal(core.mentions(u('andrey')).length, 1)
  core.resolveNote(u('maxim'), a, true)
  assert.equal(core.mentions(u('andrey')).length, 0)
  assert.equal(at(a)!.resolved_by, 'maxim')
  const d = core.addNote(u('andrey'), '41', 'Ещё вопрос', [], a).note_id
  assert.equal(at(a)!.resolved_at, null)
  core.deleteNote(u('vitaly'), a)
  assert.equal(at(a)!.text, '')
  assert.throws(() => core.editNote(u('vitaly'), a, 'вернуть'), err(404, /удалён/))
  assert.throws(() => core.deleteNote(u('vitaly'), a), err(404, /удалён/))
  assert.doesNotMatch(JSON.stringify(core.events(0)), /Тема/)
  core.deleteNote(u('maxim'), b.note_id)
  core.deleteNote(u('vitaly'), c.note_id)
  assert.equal(core.getScreen('41').notes.length, 2)
  core.deleteNote(u('andrey'), d)
  assert.equal(core.getScreen('41').notes.length, 0)
})

test('старая база получает поля веток, комментарии целы', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'plan-')), 'old.db')
  const old = openDb(file)
  old.exec("PRAGMA foreign_keys = OFF; DROP TABLE mentions; DROP TABLE notes; CREATE TABLE notes (id INTEGER PRIMARY KEY, screen_id TEXT NOT NULL REFERENCES screens(id), text TEXT NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, edited_at TEXT, files TEXT NOT NULL DEFAULT '[]')")
  old.prepare('INSERT INTO screens(id, title, grp, sort) VALUES (?,?,?,?)').run('41', 'Старый', 'Г', 1)
  old.prepare('INSERT INTO notes(screen_id, text, author, at) VALUES (?,?,?,?)').run('41', 'было раньше', 'vitaly', '2026-12-28T00:00:00.000Z')
  old.close()
  openDb(file).close()
  const core = new Core(openDb(file), USERS)
  core.addNote(core.users.get('maxim')!, '41', 'ответ', [], 1)
  assert.deepEqual(core.getScreen('41').notes.map((n) => [n.text, n.parent_id]), [['было раньше', null], ['ответ', 1]])
})

test('темы со всех экранов: свежие сверху, участники, закрытые', () => {
  const { core, u } = make()
  let n = 0
  core.now = () => new Date(Date.UTC(2026, 0, 1, 0, n++)).toISOString()
  const a = core.addNote(u('vitaly'), '41', 'Первая').note_id
  const p = core.createPoll(u('maxim'), '41', { question: 'Опрос?', options: ['А', 'Б'] }).poll_id
  assert.deepEqual(core.topics().map((t) => t.kind), ['poll', 'note'])
  const r = core.addNote(u('agent-maxim'), '41', 'Ответ', [], a).note_id
  const [t] = core.topics()
  assert.deepEqual([t.id, t.replies, t.last_by, t.people, t.note_ids, t.closed], [a, 1, 'agent-maxim', ['vitaly', 'agent-maxim'], [a, r], false])
  core.answerPoll(u('vitaly'), p, [0])
  core.resolveNote(u('maxim'), a, true)
  assert.deepEqual(core.topics().map((x) => [x.kind, x.closed, x.voted]), [['poll', false, ['vitaly']], ['note', true, []]])
})

test('прототип: версии, основа, только HTML, возврат, перенос из вложения', () => {
  const { core, u } = make()
  const file = (c: string, mime = 'text/html', name = 'Прототип.html') => (core.addFile(u('maxim'), { sha: c.repeat(64), name, mime, size: 5 }), c.repeat(64))
  const a = file('a'), b = file('b')
  assert.throws(() => core.publishPrototype(u('maxim'), { sha: a, base_n: 1, why: 'x' }), err(409, /base_n: 0/))
  assert.throws(() => core.publishPrototype(u('maxim'), { sha: a, base_n: 0 }), err(400, /Что изменилось/))
  assert.throws(() => core.publishPrototype(u('maxim'), { sha: file('c', 'image/png'), base_n: 0, why: 'x' }), err(400, /HTML/))
  assert.throws(() => core.publishPrototype(u('maxim'), { sha: 'нет', base_n: 0, why: 'x' }), err(400, /загрузите/))
  assert.equal(core.publishPrototype(u('maxim'), { sha: a, base_n: 0, why: 'первая' }).n, 1)
  assert.equal(core.publishPrototype(u('agent-vitaly'), { sha: b, base_n: 1, why: 'вторая' }).n, 2)
  assert.throws(() => core.publishPrototype(u('agent-maxim'), { sha: a, base_n: 1, why: 'x' }), err(409, /версия 2/))
  assert.throws(() => core.publishPrototype(u('agent-maxim'), { sha: b, base_n: 2, why: 'x' }), err(400, /уже действующая/))
  core.publishPrototype(u('andrey'), { sha: a, base_n: 2, why: 'вернули' })
  assert.deepEqual(core.prototypes().map((p) => [p.n, p.sha[0], p.author]), [[3, 'a', 'andrey'], [2, 'b', 'agent-vitaly'], [1, 'a', 'maxim']])
  const old = make().core
  old.addFile(old.users.get('agent-maxim')!, { sha: a, name: 'Прототип SkladChat.html', mime: 'text/html', size: 5 })
  old.createScreen(old.users.get('andrey')!, { id: 'общие', title: 'Общие', group: 'Общие' })
  old.addNote(old.users.get('agent-maxim')!, 'общие', 'Финальный прототип', [a])
  old.adoptPrototype()
  old.adoptPrototype()
  assert.deepEqual(old.prototypes().map((p) => [p.n, p.sha]), [[1, a]])
})

test('UI kit: живая страница входит в редакцию и согласуется вместе с правилами', () => {
  const { core, u } = make()
  const file = (c: string, mime: string) => (core.addFile(u('maxim'), { sha: c.repeat(64), name: 'x', mime, size: 5 }), c.repeat(64))
  const a = file('a', 'text/html'), b = file('b', 'text/html'), png = file('c', 'image/png')
  const k = core.createScreen(u('maxim'), { id: 'ui-kit', title: 'UI kit', group: 'Общее', spec: { screen: ['#0a6cff'] } })
  assert.throws(() => core.propose(u('maxim'), 'ui-kit', { base_n: 1, page_sha: png, why: 'x' }), err(400, /HTML/))
  assert.throws(() => core.propose(u('maxim'), '41', { base_n: 1, page_sha: a, why: 'x' }), err(400, /ui-kit/))
  acceptAll(core, k.edition_id!)
  const p = core.propose(u('agent-maxim'), 'ui-kit', { base_n: 1, page_sha: a, why: 'страница' })
  acceptAll(core, p.edition_id!)
  core.propose(u('agent-vitaly'), 'ui-kit', { base_n: 2, page_sha: b, why: 'другая' })
  const s = core.getScreen('ui-kit')
  assert.deepEqual([s.actual!.page_sha, s.proposal!.page_sha, s.proposal!.shots_changed!.page], [a, b, true])
  // правка правил страницу не теряет
  core.propose(u('maxim'), 'ui-kit', { base_n: 3, spec: { goal: 'Единый вид' }, why: 'цель' })
  assert.equal(core.getScreen('ui-kit').proposal!.page_sha, b)
})

test('ход работ: процент следует за этапом', () => {
  const { core, u, e } = make()
  const s = () => core.listScreens().find((x) => x.id === '41')!
  assert.deepEqual([s().step, s().percent], ['spec', 10])
  acceptAll(core, e)
  assert.deepEqual([s().step, s().percent], ['agreed', 25])
  for (const [d, n] of [['doing', 50], ['review', 80], ['done', 100]] as const) {
    core.setDev(u('maxim'), '41', d)
    assert.equal(s().percent, n)
  }
  const view = new Plan(core).view()
  const all = core.listScreens().filter((x) => /^\d/.test(x.id) && !x.skip)
  assert.equal(view.progress.percent, Math.floor(all.reduce((a, x) => a + x.percent, 0) / all.length))
  assert.deepEqual(view.progress.week, { agreed: 1, doing: 1, review: 1, done: 1 })
  // новое ТЗ у готового экрана возвращает его к «согласовано»
  acceptAll(core, core.propose(u('vitaly'), '41', { base_n: 1, spec: { goal: 'Новая' }, why: 'x' }).edition_id!)
  assert.equal(s().percent, 25)
})

test('выгрузка: про несогласованный UI kit сказано в шапке', () => {
  const { core, u } = make()
  assert.doesNotMatch(toMarkdown(core), /UI kit ещё не согласован/)
  const k = core.createScreen(u('maxim'), { id: 'ui-kit', title: 'UI kit', group: 'Общее', spec: { screen: ['#0a6cff'] } })
  assert.match(toMarkdown(core), /Только согласованное\. UI kit ещё не согласован/)
  assert.doesNotMatch(toMarkdown(core, { all: true }), /UI kit ещё не согласован/)
  acceptAll(core, k.edition_id!)
  assert.doesNotMatch(toMarkdown(core), /UI kit ещё не согласован/)
})

test('замечания: ошибка проходит путь до закрытия, разработчик сам себе не принимает', () => {
  const { core, u } = make()
  core.createScreen(u('maxim'), { id: 'общие', title: 'Общие правила', group: 'Общее' })
  assert.throws(() => core.issues.add(u('vitaly'), { text: ' ' }), err(400, /фразой/))
  const { issue_id: id, screen_id } = core.issues.add(u('agent-vitaly'), { text: 'Кнопка не нажимается @Максим', urgent: true })
  assert.equal(screen_id, 'общие')
  assert.equal(core.mentions(u('maxim')).length, 1)
  const see = (who: string) => core.issues.list(u(who)).find((x) => x.id === id)!
  assert.equal(see('maxim').waits_me, true)
  assert.equal(see('vitaly').waits_me, false)
  const set = (who: string, p: object) => core.issues.update(u(who), id, p)
  assert.throws(() => set('vitaly', { type: 'bug' }), err(403, /Вид/))
  assert.throws(() => set('maxim', { state: 'doing' }), err(409, /Сначала решите/))
  set('andrey', { type: 'change' })
  assert.throws(() => set('maxim', { state: 'doing' }), err(409, /в ТЗ/))
  set('andrey', { type: 'bug', screen_id: '41' })
  assert.equal(core.getScreen('41').notes.length, 1)
  assert.throws(() => core.resolveNote(u('maxim'), id, true), err(400, /замечание/))
  set('maxim', { state: 'doing' })
  assert.equal(see('andrey').doer, 'maxim')
  core.addNote(u('agent-maxim'), '41', 'Нашёл причину', [], id)
  set('agent-maxim', { state: 'check', comment: 'Исправлено' })
  for (const who of ['maxim', 'andrey', 'agent-vitaly', 'agent-maxim']) assert.throws(() => set(who, { state: 'done' }), err(403, /Закрывает/))
  assert.equal(see('vitaly').waits_me, true)
  assert.throws(() => set('vitaly', { state: 'doing' }), err(400, /не так/))
  set('vitaly', { state: 'doing', comment: 'На телефоне всё так же' })
  set('maxim', { state: 'check' })
  set('vitaly', { state: 'done' })
  const s = core.listScreens().find((x) => x.id === '41')!
  assert.deepEqual([s.bugs, s.bugs_done, s.issues_open, s.talks], [1, 1, 0, 0])
  core.addNote(u('vitaly'), '41', 'Спасибо', [], id)
  assert.equal(see('vitaly').state, 'done')
  assert.equal(core.getScreen('41').notes.length, 5)
})

test('замечания: изменение уходит в ТЗ и возвращается, если предложение отклонили', () => {
  const { core, u } = make()
  const { issue_id: id } = core.issues.add(u('vitaly'), { text: 'Хочу фильтр иначе', screen_id: '41' })
  const state = () => core.issues.list(u('maxim'))[0].state
  assert.throws(() => core.propose(u('maxim'), '41', { base_n: 1, spec: { goal: 'Новая' }, why: 'x', issue_id: id }), err(409, /Изменение/))
  assert.equal(core.getScreen('41').latest_n, 1)
  core.issues.update(u('maxim'), id, { type: 'change' })
  const p = core.propose(u('maxim'), '41', { base_n: 1, spec: { goal: 'Новая' }, why: 'x', issue_id: id })
  assert.equal(state(), 'spec')
  core.reject(u('andrey'), p.edition_id!, 'Не так')
  assert.equal(state(), 'new')
  assert.throws(() => core.issues.update(u('maxim'), id, { state: 'dropped' }), err(400, /почему/))
  assert.throws(() => core.issues.update(u('vitaly'), id, { state: 'dropped', comment: 'x' }), err(403, /архитектор/))
  core.issues.update(u('maxim'), id, { state: 'dropped', comment: 'Есть настройка' })
  core.issues.update(u('vitaly'), id, { state: 'new' })
  assert.equal(state(), 'new')
  core.deleteNote(u('vitaly'), id)
  assert.equal(core.issues.list(u('maxim')).length, 0)
})

test('черновик агента: поля приходят человеку, ТЗ и голоса не меняются', () => {
  const { core, u, e } = make()
  core.vote(u('vitaly'), e, 'yes')
  const seen: any[] = []
  core.drafts.onChange = (d) => seen.push(d)
  assert.throws(() => core.drafts.ask(u('agent-maxim'), { screen_id: '41' }), err(403, /Просить/))
  assert.throws(() => core.drafts.ask(u('maxim'), { screen_id: '999' }), err(404, /нет/))
  const d = core.drafts.ask(u('maxim'), { screen_id: '41', wish: 'Коротко', fields: { goal: 'Моё' } })
  core.drafts.ask(u('vitaly'), { screen_id: '41' })
  assert.deepEqual(core.drafts.list(u('agent-maxim')).map((x) => x.user_id), ['maxim', 'vitaly'])
  assert.deepEqual([d.fields.goal, d.status], ['Моё', 'waiting'])
  const log = () => (core.db.prepare('SELECT count(*) c FROM events').get() as any).c
  const was = log()
  assert.throws(() => core.drafts.fill(u('maxim'), d.draft_id, { spec: { goal: 'x' } }), err(403, /агент/))
  assert.throws(() => core.drafts.fill(u('agent-maxim'), d.draft_id, { spec: {} }), err(400, /хотя бы одно/))
  core.drafts.fill(u('agent-maxim'), d.draft_id, { spec: { goal: 'Моё, дополнено', rules: ['Раз'] }, why: 'Заполнил' })
  const s = core.getScreen('41')
  assert.deepEqual([s.latest_n, s.proposal!.spec.goal, s.proposal!.votes.length, log()], [1, 'Закрыть заказ', 1, was])
  assert.deepEqual(seen, [{ draft_id: d.draft_id, screen_id: '41', user_id: 'maxim', status: 'filled' }])
  assert.throws(() => core.drafts.drop(u('vitaly'), d.draft_id), err(403, /другого/))
  core.propose(u('maxim'), '41', { base_n: 1, spec: { goal: 'Моё, дополнено' }, why: 'x' })
  assert.equal(core.drafts.mine(u('maxim'), '41'), null)
  assert.throws(() => core.drafts.fill(u('agent-maxim'), d.draft_id, { spec: { goal: 'x' } }), err(404, /нет/))
  assert.ok(core.drafts.mine(u('vitaly'), '41'))
})

test('пустое ТЗ не согласовать, голос можно отозвать', () => {
  const { core, u } = make()
  const e = core.createScreen(u('andrey'), { id: '50', title: 'Пустой', group: 'Заказы' }).edition_id!
  assert.throws(() => core.vote(u('maxim'), e, 'yes'), err(409, /пустое/))
  assert.equal(core.getScreen('50').proposal!.blocked, true)
  assert.equal(core.voteMany(u('maxim'), [e]).failed.length, 1)
  const skip = core.propose(u('andrey'), '50', { base_n: 1, skip: true, why: 'Не нужен' }).edition_id!
  core.vote(u('vitaly'), skip, 'yes')
  assert.throws(() => core.unvote(u('agent-maxim'), skip), err(403, /люди/))
  core.unvote(u('vitaly'), skip)
  assert.equal(core.getScreen('50').proposal!.votes.length, 0)
  assert.equal(core.unvote(u('vitaly'), skip).unchanged, true)
  acceptAll(core, skip)
  assert.throws(() => core.unvote(u('maxim'), skip), err(409, /закончено/))
})

test('реакция на комментарий: одна от человека, ТЗ не согласует', () => {
  const { core, u } = make()
  const { note_id: id } = core.addNote(u('andrey'), '41', '@Максим согласен?', [])
  const get = () => core.getScreen('41').notes[0].reactions
  assert.throws(() => core.react(u('agent-maxim'), id, 'yes'), err(403, /люди/))
  assert.throws(() => core.react(u('maxim'), id, 'ура'), err(400, /reaction/))
  core.react(u('maxim'), id, 'seen')
  core.react(u('maxim'), id, 'yes')
  core.react(u('vitaly'), id, 'no')
  assert.deepEqual(get(), { maxim: 'yes', vitaly: 'no' })
  assert.equal(core.mentions(u('maxim')).length, 0)
  assert.equal(core.getScreen('41').proposal!.votes.length, 0)
  core.react(u('vitaly'), id, null)
  assert.deepEqual(get(), { maxim: 'yes' })
})

test('ветка о пункте ТЗ заканчивается решением в новой редакции', () => {
  const { core, u } = make()
  core.propose(u('andrey'), '41', { base_n: 1, spec: { ask: ['Куда  депозит?', 'Кто решает?'] }, why: 'x' })
  assert.throws(() => core.addNote(u('maxim'), '41', 'x', [], null, { field: 'ask', text: 'Нет такого' }), err(409, /пункта/))
  assert.throws(() => core.addNote(u('maxim'), '41', 'x', [], null, { field: 'zzz', text: 'x' }), err(400, /about/))
  const { note_id: id } = core.addNote(u('agent-maxim'), '41', 'В прочие доходы?', [], null, { field: 'ask', text: 'Куда депозит?' })
  assert.throws(() => core.addNote(u('maxim'), '41', 'x', [], id, { field: 'ask', text: 'Кто решает?' }), err(400, /новой темы/))
  assert.deepEqual(core.topics()[0].ref, { field: 'ask', text: 'Куда депозит?' })
  assert.throws(() => core.decide(u('agent-maxim'), id, { text: 'x', base_n: 2 }), err(403, /Решать/))
  assert.throws(() => core.decide(u('maxim'), id, { text: 'x', base_n: 1 }), err(409, /изменили/))
  assert.throws(() => core.decide(u('maxim'), id, { text: 'x', field: 'ask', base_n: 2 }), err(400, /field/))
  core.decide(u('maxim'), id, { text: 'Удержанный депозит: прочие доходы', base_n: 2 })
  let s = core.getScreen('41')
  assert.deepEqual([s.proposal!.spec.ask, s.proposal!.spec.rules], [['Кто решает?'], ['Возврат уменьшает кассу', 'Удержанный депозит: прочие доходы']])
  const root = () => core.getScreen('41').notes.find((n) => n.id === id)!
  assert.deepEqual([root().decision!.state, root().decision!.by, !!root().resolved_at], ['waiting', 'maxim', true])
  // следующая редакция продолжает эту
  const b = core.addNote(u('vitaly'), '41', 'Я', [], null, { field: 'ask', text: 'Кто решает?' }).note_id
  assert.throws(() => core.decide(u('vitaly'), b, { text: 'x', base_n: 3 }), err(403, /Решать/))
  core.decide(u('andrey'), b, { text: 'Решает владелец', field: 'access', base_n: 3 })
  assert.equal(core.getScreen('41').proposal!.spec.access, 'Решает владелец')
  acceptAll(core, core.getScreen('41').proposal!.id)
  assert.equal(root().decision!.state, 'accepted')
  // обычный пункт заменяется на месте, отклонение видно
  const c = core.addNote(u('vitaly'), '41', 'Точнее', [], null, { field: 'rules', text: 'Возврат уменьшает кассу' }).note_id
  assert.throws(() => core.decide(u('andrey'), c, { text: 'Возврат уменьшает кассу', base_n: 4 }), err(400, /не изменился/))
  core.decide(u('andrey'), c, { text: 'Возврат наличными уменьшает кассу', base_n: 4 })
  s = core.getScreen('41')
  assert.equal(s.proposal!.spec.rules[0], 'Возврат наличными уменьшает кассу')
  core.reject(u('andrey'), s.proposal!.id, 'нет')
  assert.equal(core.getScreen('41').notes.find((n) => n.id === c)!.decision!.state, 'rejected')
  core.resolveNote(u('vitaly'), c, false)
  core.decide(u('andrey'), c, { text: 'Иначе', base_n: 5 })
  assert.equal(core.getScreen('41').notes.find((n) => n.id === c)!.decision!.state, 'waiting')
})

test('не согласен по разделам: голос против и ветки у пунктов', () => {
  const { core, u, e } = make()
  const old = core.addNote(u('andrey'), '41', 'Уже спорим', [], null, { field: 'rules', text: 'Возврат уменьшает кассу' }).note_id
  assert.throws(() => core.object(u('agent-maxim'), e, [{ field: 'goal', text: 'x' }]), err(403, /люди/))
  assert.throws(() => core.object(u('maxim'), e, []), err(400, /от 1/))
  assert.throws(() => core.object(u('maxim'), e, [{ field: 'goal', text: 'Ок' }, { field: 'rules', item: 'Нет', text: 'x' }]), err(409, /пункта/))
  assert.throws(() => core.object(u('maxim'), e, [{ field: 'constructor', text: 'x' }]), err(400, /field/))
  assert.equal(core.getScreen('41').proposal!.votes.length, 0)
  const r = core.object(u('maxim'), e, [{ field: 'goal', item: 'Закрыть заказ', text: 'Нет про депозит' }, { field: 'rules', item: 'Возврат уменьшает кассу', text: 'Только наличными' }, { field: 'shots', text: 'Старая кнопка' }])
  const s = core.getScreen('41')
  assert.equal(s.proposal!.votes[0].reason, 'Цель: Нет про депозит\nПравила: Только наличными\nСнимки: Старая кнопка')
  const n = r.note_ids.map((id) => s.notes.find((x) => x.id === id)!)
  assert.deepEqual(n.map((x) => [x.ref?.field ?? null, x.parent_id, x.text]), [['goal', null, 'Нет про депозит'], [null, old, 'Только наличными'], [null, null, 'Снимки: Старая кнопка']])
})

test('лента объясняет, о чём событие', () => {
  const { core, u, e } = make()
  core.vote(u('maxim'), e, 'yes')
  const id = core.addNote(u('andrey'), '41', 'Спорно', [], null, { field: 'rules', text: 'Возврат уменьшает кассу' }).note_id
  core.addNote(u('maxim'), '41', 'Согласен', [], id)
  core.resolveNote(u('maxim'), id, true)
  core.reject(u('andrey'), core.propose(u('andrey'), '41', { base_n: 1, spec: { goal: 'Плохая' }, why: 'x' }).edition_id!, 'нет')
  const last = (kind: string) => (core.news().items as any[]).find((x) => x.kind === kind)
  assert.deepEqual([last('vote').about.goal, last('vote').about.first], ['Закрыть заказ', true])
  assert.deepEqual([last('note_resolved').about.ref.text, last('note_resolved').about.decision, last('note').about.topic], ['Возврат уменьшает кассу', null, 'Спорно'])
  assert.deepEqual(last('proposed').about.diff.map((d: any) => [d.field, d.added, d.removed]), [['goal', ['Плохая'], ['Закрыть заказ']]])
  core.deleteNote(u('andrey'), id)
  assert.ok(core.news().items.length)
})

test('удаление тестового экрана и очистка обсуждений', () => {
  const { core, u, e } = make()
  const b = core.createScreen(u('andrey'), { id: '42', title: 'Настоящий', group: 'Заказы', spec: { goal: 'Цель' } }).edition_id!
  const fill = (id: string) => {
    const n = core.addNote(u('andrey'), id, 'Тест @Максим', [], null).note_id
    core.addNote(u('maxim'), id, 'Ответ', [], n)
    core.createPoll(u('andrey'), id, { question: 'Да?', options: ['а', 'б'], multi: false })
    core.issues.add(u('vitaly'), { text: 'Не работает', screen_id: id })
    core.drafts.ask(u('maxim'), { screen_id: id })
    return n
  }
  fill('41'); const keep = fill('42')
  core.vote(u('vitaly'), e, 'yes'); core.vote(u('vitaly'), b, 'yes')
  const max = Math.max(...core.events(0).map((x) => x.id))
  assert.throws(() => clean(core, u('maxim'), 'ui-kit', true), err(400, /UI kit/))
  assert.throws(() => clean(core, u('maxim'), '999', true), err(404, /нет/))
  assert.deepEqual([summary(core, '41').notes, summary(core, '41').issues, summary(core, '41').polls], [2, 1, 1])
  clean(core, u('maxim'), '41', true)
  assert.throws(() => core.getScreen('41'), err(404, /нет/))
  assert.equal(core.events(0).filter((x) => x.screen_id === '41').length, 0)
  assert.ok(core.events(0).at(-1)!.id > max)
  assert.equal(core.getScreen('42').notes.length, 3)
  clean(core, u('maxim'), '42', false)
  const s = core.getScreen('42')
  assert.deepEqual([s.notes.map((n) => n.text), s.polls.length, s.proposal!.votes.length, s.proposal!.spec.goal], [['Не работает'], 0, 1, 'Цель'])
  assert.deepEqual(core.events(0).filter((x) => x.screen_id === '42').map((x) => x.kind).sort(), ['issue', 'proposed', 'screen', 'talk_deleted', 'vote'])
  const next = core.addNote(u('andrey'), '42', 'Новый').note_id
  assert.equal(next, keep + 3)
  clean(core, u('maxim'), '42', false)
  // номер удалённого не выдаётся снова
  assert.equal(core.addNote(u('andrey'), '42', 'Ещё').note_id, next + 1)
  assert.equal((core.db.prepare('PRAGMA foreign_key_check').all()).length, 0)
  assert.ok(core.news().items.length)
})

test('лента частями, с фильтрами и поиском', () => {
  const { core, u } = make()
  for (let i = 0; i < 450; i++) core.addNote(u(i % 2 ? 'maxim' : 'vitaly'), '41', i === 3 ? 'Редкое Слово' : `Сообщение ${i}`)
  const ids: number[] = []
  let r = core.news({ limit: 100 })
  for (;;) { ids.push(...r.items.map((x) => x.id)); if (!r.more) break; r = core.news({ limit: 100, before: ids.at(-1) }) }
  assert.deepEqual([ids.length, new Set(ids).size, ids[0] > ids.at(-1)!], [452, 452, true])
  assert.deepEqual(core.news({ q: 'слово редкое' }).items.map((x) => x.actor), ['maxim'])
  assert.equal(core.news({ q: '№41 отмена', kind: 'spec' }).items.length, 2)
  assert.ok(core.news({ who: 'vitaly' }).items.every((x) => x.actor === 'vitaly'))
  assert.deepEqual(core.news({ q: 'ничего такого' }), { items: [], more: false, last: ids[0] })
  assert.throws(() => core.news({ kind: 'constructor' }), err(400, /kind/))
})

test('доска: согласованные экраны и ошибки, двигать может не каждый', () => {
  const { core, u, e } = make()
  core.createScreen(u('andrey'), { id: '42', title: 'Ждёт', group: 'Заказы', spec: { goal: 'Ц' } })
  assert.deepEqual([board(core, u('maxim')).cards.length, board(core, u('maxim')).waiting], [0, 2])
  acceptAll(core, e)
  const card = (who: string, id: string) => board(core, u(who)).cards.find((c) => c.id === id)!
  assert.deepEqual([card('maxim', '41').column, card('maxim', '41').to, card('vitaly', '41').to, card('maxim', '41').who], ['ready', ['doing', 'review', 'done'], [], null])
  core.setDev(u('agent-maxim'), '41', 'doing')
  core.setDev(u('maxim'), '41', 'review')
  assert.deepEqual([card('maxim', '41').column, card('maxim', '41').who], ['review', 'agent-maxim'])
  const { issue_id: n } = core.issues.add(u('vitaly'), { text: 'Сломано', screen_id: '41', urgent: true })
  assert.equal(board(core, u('maxim')).unsorted, 1)
  core.issues.update(u('maxim'), n, { type: 'bug' })
  const id = String(n)
  assert.deepEqual([card('maxim', id).column, card('maxim', id).to, card('vitaly', id).to], ['ready', ['doing'], []])
  core.issues.update(u('maxim'), n, { state: 'doing' })
  assert.deepEqual([card('maxim', id).to, card('maxim', id).who], [['review', 'ready'], 'maxim'])
  core.issues.update(u('maxim'), n, { state: 'check' })
  assert.deepEqual([card('maxim', id).to, card('vitaly', id).to], [['doing'], ['done', 'doing']])
  core.issues.update(u('vitaly'), n, { state: 'done' })
  core.setDev(u('maxim'), '41', 'done')
  assert.equal(board(core, u('maxim')).cards.every((c) => c.column === 'done'), true)
  const real = core.now
  core.now = () => new Date(Date.now() + 15 * 86_400_000).toISOString()
  assert.deepEqual([board(core, u('maxim')).cards.length, board(core, u('maxim')).hidden], [0, 2])
  core.now = real
})

test('место на снимке: храним координаты, чужой снимок и выход за край не принимаем', () => {
  const { core, u, e } = make()
  core.db.prepare('UPDATE editions SET phone_sha = ? WHERE id = ?').run('a'.repeat(64), e)
  const spot = { side: 'phone', sha: 'a'.repeat(64), x: 0.123456, y: 0.2, w: 0.3, h: 0.1, r: 0.46 }
  const { note_id } = core.addNote(u('vitaly'), '41', 'Кнопка мелкая', [], null, undefined, spot)
  assert.deepEqual(core.notes('41').at(-1)!.spot, { ...spot, x: 0.1235 })
  assert.equal(core.topics().find((t) => t.id === note_id)!.spot!.side, 'phone')
  assert.throws(() => core.addNote(u('vitaly'), '41', 'x', [], null, undefined, { ...spot, sha: 'b'.repeat(64) }), /снимка/)
  assert.throws(() => core.addNote(u('vitaly'), '41', 'x', [], null, undefined, { ...spot, x: 0.9 }), /за край/)
  assert.throws(() => core.addNote(u('vitaly'), '41', 'x', [], null, undefined, { ...spot, w: 'много' }), /spot/)
  assert.throws(() => core.addNote(u('andrey'), '41', 'x', [], note_id, undefined, spot), /новой темы/)
})

test('ответ на вопрос сразу решением: вопрос уходит, ответ в ТЗ, начатая ветка закрывается', () => {
  const { core, u } = make()
  core.createScreen(u('andrey'), { id: '42', title: 'Х', group: 'Г', spec: { goal: 'Ц', ask: ['Какая скидка?', 'Кто видит?'] } })
  assert.throws(() => core.answer(u('agent-maxim'), '42', { question: 'Какая скидка?', text: 'x', base_n: 1 }), /Решать/)
  assert.throws(() => core.answer(u('vitaly'), '42', { question: 'Какая скидка?', text: 'x', base_n: 1 }), /Решать/)
  assert.throws(() => core.answer(u('andrey'), '42', { question: 'Нет такого', text: 'x', base_n: 1 }), /нет/)
  const a = core.answer(u('andrey'), '42', { question: 'Какая скидка?', text: 'Скидка до 10%', base_n: 1 })
  assert.deepEqual([a.n, a.left], [2, 1])
  const { note_id } = core.addNote(u('maxim'), '42', 'Думаю, все', [], null, { field: 'ask', text: 'Кто видит?' })
  assert.throws(() => core.answer(u('andrey'), '42', { question: 'Кто видит?', text: 'Все', field: 'access', base_n: 1 }), /изменили/)
  const b = core.answer(u('andrey'), '42', { question: 'Кто видит?', text: 'Все сотрудники', field: 'access', base_n: 2 })
  assert.deepEqual([b.note_id, b.left], [note_id, 0])
  const p = core.getScreen('42').proposal!
  assert.deepEqual([p.spec.ask, p.spec.rules, p.spec.access, p.blocked], [[], ['Скидка до 10%'], 'Все сотрудники', false])
  assert.equal(core.notes('42').filter((n) => n.decision && n.resolved_at).length, 2)
})

test('короткий ответ записывается вместе с вопросом, решение хранит сам ответ', () => {
  const { core, u } = make()
  core.createScreen(u('andrey'), { id: '42', title: 'Х', group: 'Г', spec: { goal: 'Ц', ask: ['Свой штрихкод размеру?', 'Д'.repeat(995)] } })
  const { note_id } = core.addNote(u('vitaly'), '42', 'обязательно', [], null, { field: 'ask', text: 'Свой штрихкод размеру?' })
  core.decide(u('maxim'), note_id, { text: 'обязательно', with_question: true, base_n: 1 })
  assert.deepEqual(core.getScreen('42').proposal!.spec.rules, ['Свой штрихкод размеру? Ответ: обязательно'])
  assert.equal(core.notes('42')[0].decision!.text, 'обязательно')
  assert.throws(() => core.answer(u('maxim'), '42', { question: 'Д'.repeat(995), text: 'да', with_question: true, base_n: 2 }), /1000/)
})

test('предложенный снимок: текущий стоит, пока не решит тот, кто ведёт снимки', () => {
  const { core, u } = make(USERS.map((x) => (x.id === 'vitaly' ? { ...x, ownsShots: true } : x)))
  const pic = (c: string) => { core.addFile(u('andrey'), { sha: c.repeat(64), name: `${c}.png`, mime: 'image/png', size: 1 }); return c.repeat(64) }
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(pic)
  assert.equal(core.propose(u('maxim'), '41', { base_n: 1, phone_sha: a, why: 'первый' }).n, 2) // пустое место заполняет любой
  core.vote(u('vitaly'), core.getScreen('41').proposal!.id, 'yes')
  for (const id of ['maxim', 'agent-maxim']) assert.throws(() => core.propose(u(id), '41', { base_n: 2, phone_sha: b, why: 'x' }), err(403, /Виталий/))
  assert.throws(() => core.propose(u('maxim'), '41', { base_n: 2, phone_sha: null, why: 'x' }), err(403, /Виталий/))
  assert.throws(() => core.suggestShots(u('maxim'), '41', { phone_sha: a, text: 'x' }), err(400, /уже стоит/))
  assert.throws(() => core.suggestShots(u('maxim'), '41', { text: 'x' }), err(400, /Приложите/))
  const r = core.suggestShots(u('maxim'), '41', { phone_sha: b, text: 'Фото товара' })
  let s = core.getScreen('41')
  assert.deepEqual([s.latest_n, s.proposal!.phone_sha, s.proposal!.votes.length], [2, a, 1])
  // обращение к заказчику живёт до решения: ответ и правка текста его не закрывают
  core.addNote(u('vitaly'), '41', 'Посмотрю', [], r.note_id)
  core.editNote(u('maxim'), r.note_id, 'Фото товара в поиске')
  assert.equal(core.mentions(u('vitaly')).length, 1)
  assert.throws(() => core.resolveNote(u('andrey'), r.note_id, true), err(409, /решите/))
  for (const id of ['maxim', 'agent-vitaly']) assert.throws(() => core.decideShots(u(id), r.note_id, { take: true, base_n: 2 }), err(403, /Виталий/))
  assert.throws(() => core.decideShots(u('vitaly'), r.note_id, { take: true, base_n: 1 }), err(409, /заново/))
  assert.throws(() => core.decideShots(u('vitaly'), r.note_id, { take: false }), err(400, /Причина/))
  assert.equal(core.decideShots(u('vitaly'), r.note_id, { take: true, base_n: 2 }).n, 3)
  s = core.getScreen('41')
  assert.deepEqual([s.proposal!.phone_sha, s.proposal!.spec.goal, core.mentions(u('vitaly')).length], [b, 'Закрыть заказ', 0])
  assert.throws(() => core.decideShots(u('vitaly'), r.note_id, { take: false, reason: 'x' }), err(409, /уже решили/))
  // заказчик сам сменил снимок: предложение помечено, отказ с причиной ничего не меняет
  const q = core.suggestShots(u('andrey'), '41', { phone_sha: c, text: 'Ещё вариант' })
  core.propose(u('vitaly'), '41', { base_n: 3, phone_sha: d, why: 'сам' })
  assert.equal(core.getScreen('41').notes.find((n) => n.id === q.note_id)!.shots!.changed, true)
  core.decideShots(u('vitaly'), q.note_id, { take: false, reason: 'Мелко' })
  s = core.getScreen('41')
  const n = s.notes.find((x) => x.id === q.note_id)!
  assert.deepEqual([s.proposal!.phone_sha, n.shots!.state, n.shots!.reason, !!n.resolved_at, s.notes.at(-1)!.text], [d, 'declined', 'Мелко', true, 'Мелко'])
})

test('связи экранов: обе стороны из одной записи, редакция и голоса не меняются', () => {
  const { core, u, e } = make()
  for (const [id, title] of [['3', 'Чек'], ['5', 'Продажа'], ['45', 'У курьеров']]) core.createScreen(u('andrey'), { id, title, group: 'Продажи' })
  core.vote(u('vitaly'), e, 'yes')
  const add = (from: string, action: string, to?: string | null, more = {}) => ({ op: 'add', from, action, to, ...more })
  const dry = core.links.update(u('agent-andrey'), [add('5', 'Чек', '3')], true)
  assert.deepEqual([dry.saved, dry.changes.length, core.links.list().length], [false, 1, 0])
  core.links.update(u('agent-andrey'), [add('5', 'Чек', '3'), add('3', 'Отменить', '№41', { source: 'both' }), add('41', 'Курьеру', '45'), add('41', 'На кассу', null, { note: 'Окно с QR' })])
  let s = core.getScreen('41')
  assert.deepEqual([s.latest_n, s.proposal!.votes.length], [1, 1])
  assert.deepEqual(s.links.from.map((l) => [l.action, l.screen!.id, l.near.map((x) => x.id)]), [['Отменить', '3', ['5']]])
  assert.deepEqual(s.links.to.map((l) => [l.action, l.screen?.id ?? null]), [['Курьеру', '45'], ['На кассу', null]])
  // одинаковую связь дважды нельзя, и пакет с ошибкой не сохраняется целиком
  assert.throws(() => core.links.update(u('maxim'), [add('41', 'Новая', '3'), add('41', ' курьеру ', '45')]), err(409, /Правка 2: Такая связь уже есть/))
  assert.throws(() => core.links.update(u('maxim'), [add('41', 'на кассу')]), err(409, /уже есть/))
  assert.throws(() => core.links.update(u('maxim'), [add('41', 'Сам', '41')]), err(400, /сам на себя/))
  assert.throws(() => core.links.update(u('maxim'), [add('41', 'Нет', '999')]), err(404, /999/))
  assert.throws(() => core.links.update({ ...u('maxim'), id: 'g', canVote: false }, [add('41', 'x')]), err(403, /Связи/))
  assert.equal(core.links.list().length, 4)
  const cash = s.links.to[1].link_id
  core.links.update(u('maxim'), [{ op: 'set', link_id: cash, to: '3', position: 1 }])
  s = core.getScreen('41')
  assert.deepEqual(s.links.to.map((l) => [l.action, l.screen!.id, l.note]), [['На кассу', '3', 'Окно с QR'], ['Курьеру', '45', '']])
  assert.equal(core.links.update(u('maxim'), [{ op: 'set', link_id: cash, to: '3', position: 1 }]).saved, false)
  assert.equal(core.events(0).filter((x) => x.kind === 'links').length, 2)
  assert.match(toMarkdown(core, { all: true }), /Куда: «Курьеру» → №45 У курьеров/)
  // экран удалили: его переходы ушли, у ведущих на него осталось действие
  clean(core, u('maxim'), '45', true)
  const left = core.getScreen('41').links.to[1]
  assert.deepEqual([left.action, left.screen, /№45/.test(left.note)], ['Курьеру', null, true])
  clean(core, u('maxim'), '41', true)
  assert.deepEqual(core.links.list().map((l) => [l.from, l.to]), [['3', null], ['5', '3']])
  core.links.update(u('vitaly'), [{ op: 'delete', link_id: core.links.list()[0].link_id }])
  assert.equal(core.links.list().length, 1)
})

test('схема: группы, перенос, вложенность, места и текст для агентов', () => {
  const { core, u, e } = make()
  for (const [id, title] of [['3', 'Чек'], ['5', 'Продажа'], ['45', 'У курьеров']]) core.createScreen(u('andrey'), { id, title, group: 'Продажи' })
  core.vote(u('vitaly'), e, 'yes')
  core.links.update(u('maxim'), [{ op: 'add', from: '5', action: 'Чек', to: '3' }, { op: 'add', from: '3', action: 'Курьеру', to: '45' }, { op: 'add', from: '45', action: 'Касса' }])
  const m = u('maxim'), g = core.groups
  const by = () => Object.fromEntries(g.view().groups.map((x) => [x.title, x.screens]))
  // черновик раскладывает только существующие экраны и только один раз
  assert.equal(g.view().draft!.screens, 4)
  g.update(m, [{ op: 'draft' }])
  assert.deepEqual([by()['Продажа'], by()['Заказы'], by()['Курьер'], g.view().draft], [['3', '5'], ['41', '45'], undefined, null])
  assert.throws(() => g.update(m, [{ op: 'draft' }]), err(409, /уже созданы/))
  const [sale, orders] = ['Продажа', 'Заказы'].map((t) => g.view().groups.find((x) => x.title === t)!.id)
  const dry = g.update(u('agent-andrey'), [{ op: 'add', title: 'Чеки', parent_id: sale, screens: ['№3'] }], true)
  assert.deepEqual([dry.saved, dry.changes.length, g.view().groups.length], [false, 1, 2])
  const sub = g.update(u('agent-andrey'), [{ op: 'add', title: 'Чеки', parent_id: sale, screens: ['№3'] }]).group_ids![0]!
  assert.deepEqual([by()['Продажа'], by()['Чеки']], [['5'], ['3']])
  // ошибки не оставляют половину правок
  assert.throws(() => g.update(m, [{ op: 'move', screens: ['5'], group_id: null }, { op: 'add', title: ' чеки ' }]), err(409, /Правка 2: Группа/))
  assert.deepEqual(by()['Продажа'], ['5'])
  assert.throws(() => g.update(m, [{ op: 'add', title: 'Глубже', parent_id: sub }]), err(400, /глубже/))
  assert.throws(() => g.update(m, [{ op: 'set', group_id: sale, parent_id: orders }]), err(400, /есть свои группы/))
  assert.throws(() => g.update(m, [{ op: 'set', group_id: sale, parent_id: sale }]), err(400, /саму в себя/))
  assert.throws(() => g.update(m, [{ op: 'move', screens: ['999'], group_id: sale }]), err(404, /999/))
  assert.throws(() => g.update({ ...m, id: 'g', canVote: false }, [{ op: 'add', title: 'x' }]), err(403, /Схему/))
  assert.throws(() => g.place({ ...m, id: 'g', canVote: false }, null, {}), err(403, /Схему/))
  // места карточек в ленту не пишем, а перенос экрана место сбрасывает
  const n = core.events(0).length
  g.place(m, orders, { 41: [10.4, 20], 45: [5, 5], 5: [1, 1], [`g${sale}`]: [7, 7] })
  assert.deepEqual([g.view().places, core.events(0).length], [{ 41: [10, 20], 45: [5, 5] }, n])
  assert.throws(() => g.place(m, null, undefined), err(400, /места/))
  assert.throws(() => g.place(m, null, { [`g${sale}`]: ['1', 2] }), err(400, /числа/))
  assert.equal(g.update(m, [{ op: 'move', screens: ['45'], group_id: orders }]).saved, false)
  g.update(m, [{ op: 'move', screens: ['45'], group_id: null }])
  assert.deepEqual(g.view().places, { 41: [10, 20] })
  g.place(m, orders, null)
  assert.deepEqual(g.view().places, {})
  // текст для агентов
  assert.match(g.text({}), /Продажа \(group_id \d+\): экранов 2, согласовано 0, внутри группы: Чеки/)
  assert.match(g.text({}), /Без группы: №45/)
  assert.match(g.text({ from: '5', to: '№45' }), /шагов: 2\n№5 Продажа → «Чек»\n№3 Чек → «Курьеру»\n№45/)
  assert.match(g.text({ from: '45', to: '5' }), /нет/)
  assert.match(g.text({ around: '3' }), /Шагов до экрана: 1\n№45 У курьеров \[нет ТЗ\] → \? «Касса»\n№5/)
  assert.match(g.text({ group: 'чеки' }), /Сюда ведут из других групп:\n№5/)
  assert.throws(() => g.text({ group: 'нет' }), err(404, /Есть: Продажа/))
  assert.match(g.text({ all: true }), /### Чеки[^]*## Без группы\n№45/)
  // действие без экрана: пустой экран встаёт на место, соединён и лежит в той же группе
  const gap = core.links.list().find((l) => l.action === 'Касса')!
  g.update(m, [{ op: 'move', screens: ['45'], group_id: orders }])
  core.links.update(m, [{ op: 'set', link_id: gap.link_id, no_screen: true }])
  assert.equal(core.getScreen('45').links.to[0].no_screen, true)
  assert.throws(() => core.links.update(m, [{ op: 'set', link_id: gap.link_id, to: '3', no_screen: true }]), err(400, /Экран указан/))
  assert.throws(() => g.stub(m, gap.link_id, ''), err(400, /Название/))
  assert.throws(() => g.stub({ ...m, id: 'g', canVote: false }, gap.link_id, 'x'), err(403, /Экраны/))
  const made = g.stub(m, gap.link_id, 'Оплата курьером').id
  assert.deepEqual([core.getScreen('45').links.to[0].screen!.id, core.getScreen('45').links.to[0].no_screen, by()['Заказы'].includes(made), core.getScreen(made).proposal!.spec.ask.length], [made, false, true, 1])
  assert.throws(() => g.stub(m, gap.link_id, 'Ещё'), err(409, /уже указан/))
  // со схемы: действие и экран одним разом, сразу на выбранном месте
  const spot = g.stub(m, { from: '45', action: 'Напомнить' }, 'Напоминание', { x: 500, y: 60, spots: { 45: [10, 20] } }).id
  assert.deepEqual([core.links.list().find((l) => l.action === 'Напомнить')!.to, g.view(m).places[spot], g.view(m).places['45']], [spot, [500, 60], [10, 20]])
  assert.throws(() => g.stub(m, { from: '45', action: 'Напомнить2' }, 'Б', { x: 'a', y: 1 }), err(400, /числа/))
  assert.equal(core.links.list().some((l) => l.action === 'Напомнить2'), false)
  // соседняя группа на схеме другой группы тоже запоминает место, и отмена его возвращает
  core.history.track(m, () => 'перемещение', () => g.place(m, orders, { [`<${sale}`]: [-300, 40], '>999': [1, 1] }))
  assert.deepEqual(g.view(m).near, { [`${orders}<${sale}`]: [-300, 40] })
  assert.equal(core.history.step(m, false).done, true)
  assert.deepEqual(g.view(m).near, {})
  core.history.step(m, true)
  g.place(m, orders, null)
  clean(core, m, spot, true)
  assert.deepEqual(g.view(m).near, {})
  clean(core, m, made, true)
  g.update(m, [{ op: 'move', screens: ['45'], group_id: null }])
  // удалили группы: экраны не пропадают
  g.update(m, [{ op: 'delete', group_id: sub }])
  assert.deepEqual(by()['Продажа'], ['3', '5'])
  clean(core, m, '3', true)
  g.update(m, [{ op: 'delete', group_id: sale }])
  assert.deepEqual(by(), { 'Заказы': ['41'] })
  assert.deepEqual([core.getScreen('41').latest_n, core.getScreen('41').proposal!.votes.length], [1, 1])
})

test('схема: отмена и повтор своих правок, чужие не затираются', () => {
  const { core, u } = make()
  for (const id of ['3', '5']) core.createScreen(u('andrey'), { id, title: `Экран ${id}`, group: 'Продажи' })
  const m = u('maxim'), v = u('vitaly'), g = core.groups, h = core.history
  const all = () => JSON.stringify([g.dump(), core.links.dump()])
  const edit = (who: any, ops: any[]) => h.track(who, (r: any) => r.changes[0], () => g.update(who, ops))
  assert.throws(() => h.step(m, false), err(404, /нечего/))
  const states = [all()]
  const id = edit(m, [{ op: 'add', title: 'Одна', screens: ['3', '5'] }]).group_ids![0]!; states.push(all())
  h.track(m, () => 'места', () => g.place(m, id, { 3: [1, 2], 5: [3, 4] })); states.push(all())
  edit(m, [{ op: 'add', title: 'Вложенная', parent_id: id, screens: ['5'] }]); states.push(all())
  h.track(m, () => 'связь', () => core.links.update(m, [{ op: 'add', from: '3', action: 'Дальше', to: '5' }])); states.push(all())
  edit(m, [{ op: 'delete', group_id: id }]); states.push(all())
  const feed = core.events(0).length
  for (let i = states.length - 2; i >= 0; i--) { assert.equal(h.step(m, false).done, true); assert.equal(all(), states[i]) }
  assert.equal(h.view(m).undo, null)
  assert.equal(core.events(0).length, feed + 4) // перемещение карточек в ленту не пишем
  for (let i = 1; i < states.length; i++) { assert.equal(h.step(m, true).done, true); assert.equal(all(), states[i]) }
  assert.equal(h.view(m).redo, null)
  h.step(m, false)
  // у другого человека отмена своя, а его правка поверх моей остаётся
  assert.deepEqual(h.view(v), { undo: null, redo: null })
  edit(v, [{ op: 'set', group_id: id, title: 'Иначе' }])
  assert.equal(h.step(m, true).done, false)
  assert.equal(g.view().groups.find((x) => x.id === id)!.title, 'Иначе')
  // новая правка убирает возврат, неудачная ничего не запоминает
  edit(m, [{ op: 'add', title: 'Две' }]); h.step(m, false); edit(m, [{ op: 'add', title: 'Три' }])
  assert.equal(h.view(m).redo, null)
  assert.throws(() => edit(m, [{ op: 'add', title: 'Четыре' }, { op: 'add', title: 'три' }]), err(409, /уже есть/))
  assert.match(h.view(m).undo!, /Три/)
  // новая группа вокруг готовых
  const kid = g.view().groups.find((x) => x.title === 'Три')!.id, outer = edit(m, [{ op: 'add', title: 'Снаружи', groups: [kid] }]).group_ids![0]
  assert.equal(g.view().groups.find((x) => x.id === kid)!.parent_id, outer)
  assert.match(h.view(m).undo!, /Снаружи.*«Три»/)
  h.step(m, false)
  assert.equal(g.view().groups.find((x) => x.id === kid)!.parent_id, null)
  // в мою новую группу положили экран: отмена её не удалит
  const three = g.view().groups.find((x) => x.title === 'Три')!.id
  edit(v, [{ op: 'move', screens: ['3'], group_id: three }])
  assert.equal(h.step(m, false).done, false)
  assert.ok(g.view().groups.some((x) => x.id === three))
  edit(u('agent-maxim'), [{ op: 'add', title: 'Агент' }])
  assert.doesNotMatch(h.view(m).undo ?? '', /Агент/)
})

test('метки тем: вопрос, исправить, нет экрана', () => {
  const { core, u } = make()
  const m = u('maxim'), v = u('vitaly')
  core.createScreen(u('andrey'), { id: '45', title: 'Курьеры', group: 'Заказы' })
  core.links.update(m, [{ op: 'add', from: '41', to: '45', action: 'Касса' }])
  const ask = core.addNote(v, '41', 'Нужен ли возврат?', [], null, null, null, { kind: 'ask' }).note_id
  const plain = core.addNote(v, '41', 'Поменять фильтры').note_id
  const gap = core.addNote(m, '41', '', [], null, null, null, { kind: 'gap', action: 'Фильтры' }).note_id
  const link = () => core.links.list().find((l) => l.from === '41' && l.action === 'Фильтры')!
  assert.equal(link().to, null)
  const s = () => core.listScreens().find((x) => x.id === '41')!
  assert.deepEqual(s().marks, { ask: 1, fix: 0, gap: 1 })
  assert.match(core.getScreen('41').notes.find((n) => n.id === gap)!.text, /«Фильтры»/)
  core.markNote(v, plain, { kind: 'fix' })
  assert.deepEqual(core.marks({ screen: '41' }).map((x) => x.kind), ['gap', 'fix', 'ask'])
  assert.deepEqual(core.marks({ author: v.id, kind: 'ask' }).map((x) => x.note_id), [ask])
  // тот же пробел не заводится дважды, а занятую кнопку отметить нельзя
  const again = core.addNote(m, '41', 'И ещё', [], null, null, null, { kind: 'gap', action: ' фильтры ' }).note_id
  assert.equal(core.links.list().filter((l) => l.from === '41').length, 2)
  assert.throws(() => core.addNote(m, '41', 'x', [], null, null, null, { kind: 'gap', action: 'касса' }), err(409, /уже ведёт на №45/))
  assert.throws(() => core.addNote(m, '41', 'x', [], null, null, null, { kind: 'gap' }), err(400, /Название кнопки/))
  assert.throws(() => core.addNote(m, '41', 'x', [], ask, null, null, { kind: 'ask' }), err(400, /новой темы/))
  assert.throws(() => core.markNote(m, ask, { kind: 'bad' }), err(400, /mark/))
  // экран указали: пробел закрыт сам
  core.links.update(m, [{ op: 'set', link_id: link().link_id, to: '45' }])
  assert.deepEqual([s().marks.gap, core.getScreen('41').notes.find((n) => n.id === again)!.mark!.done], [0, true])
  // гость отмечает своё, но связи не меняет и чужое не трогает
  const g = { ...v, id: 'g', name: 'Гость', canVote: false, human: true, guest: true } as typeof v
  assert.throws(() => core.markNote(g, ask, null), err(403, /своё/))
  core.markNote(v, plain, null)
  assert.deepEqual(core.marks().map((x) => x.note_id), [ask])
})

test('решение из темы с меткой становится новым пунктом ТЗ', () => {
  const { core, u } = make()
  const v = u('maxim')
  const before = core.baseOf('41') ?? (core.propose(v, '41', { base_n: 0, why: 'ТЗ', spec: { goal: 'Цель', ask: ['Старый вопрос?'] } }), core.baseOf('41'))!
  const id = core.addNote(v, '41', 'Нужен ли возврат?', [], null, null, null, { kind: 'ask' }).note_id
  core.decide(v, id, { text: 'Да, в течение 14 дней', field: 'rules', with_question: true, base_n: before.n })
  const now = core.baseOf('41')!
  assert.deepEqual([now.spec.rules.at(-1), now.spec.ask], ['Нужен ли возврат? Ответ: Да, в течение 14 дней', before.spec.ask])
  assert.equal(core.marks().length, 0)
  assert.throws(() => core.decide(v, core.addNote(v, '41', 'просто').note_id, { text: 'x' }), err(400, /не связана/))
})
