import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { clean } from '../src/clean.ts'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { Hub, restore } from '../src/hub.ts'
import { USERS } from './core.test.ts'

const err = (status: number, re: RegExp) => (e: any) => e.status === status && re.test(e.message)
const make = () => {
  const core = new Core(openDb(':memory:'), USERS)
  const u = (id: string) => core.users.get(id)!
  for (const [id, ask] of [['32', []], ['45', ['Что после «Не доставлен»?']], ['4а', []], ['46', []]] as [string, string[]][]) core.createScreen(u('andrey'), { id, title: `Экран ${id}`, group: 'Заказы', spec: { goal: `Цель ${id}`, rules: [`Правило ${id}`], ask } })
  const yes = (id: string, who = ['vitaly', 'andrey', 'maxim']) => { for (const w of who) core.vote(u(w), core.getScreen(id).proposal!.id, 'yes') }
  const t = core.themes.add(u('maxim'), { title: 'Резерв курьеру', screens: ['32', '№45', '4а'], text: 'Как передать, @Виталий?' }).topic_id
  const bases = () => Object.fromEntries(core.themes.get(t).screens.map((s) => [s.id, s.latest_n]))
  const points = { 32: { field: 'rules', text: 'Есть «Передать курьеру»' }, 45: { field: 'rules', text: 'Возврат в резерв', ask: 'Что после «Не доставлен»?' }, '4а': null }
  return { core, u, yes, t, bases, points }
}

test('общая тема: видна на всех экранах, но не среди их комментариев', () => {
  const { core, u, t } = make()
  for (const id of ['32', '45', '4а']) {
    const s = core.getScreen(id)
    assert.equal(s.notes.length, 0)
    assert.equal(s.themes[0].id, t)
    assert.equal(s.themes[0].state, 'open')
  }
  assert.equal(core.getScreen('46').themes.length, 0)
  assert.equal(core.listScreens().find((x) => x.id === '32')!.talks, 0)
  assert.equal(core.mentions(u('vitaly')).length, 1)
  // ответить можно с любого экрана темы, но не с чужого
  core.addNote(u('vitaly'), '45', 'В карточке резерва', [], t)
  assert.equal(core.mentions(u('vitaly')).length, 0)
  assert.throws(() => core.addNote(u('vitaly'), '46', 'x', [], t), err(400, /другого экрана/))
  assert.equal(core.themes.get(t).notes.length, 2)
  const row = core.topics().find((x) => x.id === t)! as any
  assert.equal(row.kind, 'theme')
  assert.deepEqual(row.theme.screens, ['32', '45', '4а'])
  assert.deepEqual(core.search('карточке резерва'), ['32', '45', '4а'])
  assert.throws(() => core.themes.add(u('maxim'), { title: 'x', screens: ['32', '32'], text: 'x' }), err(400, /два экрана/))
  assert.throws(() => core.themes.add(u('maxim'), { title: 'x', screens: ['32', 'ui-kit'], text: 'x' }), err(400, /UI kit/))
})

test('общая тема: одно решение, свой пункт в каждом экране, закрывается после согласия', () => {
  const { core, u, yes, t, bases, points } = make()
  yes('32', ['vitaly', 'andrey'])
  assert.throws(() => core.themes.decide(u('agent-maxim'), t, { text: 'x', points, base_n: bases() }), err(403, /Виталий/))
  // один экран успели изменить: не меняется ни один
  assert.throws(() => core.themes.decide(u('vitaly'), t, { text: 'Можно', points, base_n: { ...bases(), 45: 7 } }), err(409, /уже изменили/))
  assert.equal(core.getScreen('32').latest_n, 1)
  const r = core.themes.decide(u('vitaly'), t, { text: 'Можно', points, base_n: bases() })
  assert.deepEqual(r.editions.map((e) => e.screen), ['32', '45'])
  const s = core.getScreen('32')
  assert.deepEqual(s.proposal!.spec.rules, ['Правило 32', 'Есть «Передать курьеру»'])
  assert.equal(s.proposal!.votes.length, 0)
  assert.match(s.proposal!.why, /Общая тема «Резерв курьеру»/)
  assert.deepEqual(core.getScreen('45').proposal!.spec.ask, [])
  assert.equal(core.getScreen('4а').latest_n, 1)
  assert.equal(core.themes.get(t).state, 'waiting')
  yes('32')
  // правка соседом продолжает ту же редакцию
  core.propose(u('andrey'), '45', { base_n: 2, spec: { goal: 'Точнее' }, why: 'Уточнение' })
  assert.equal(core.themes.get(t).state, 'waiting')
  yes('45')
  assert.equal(core.themes.get(t).state, 'closed')
  assert.ok(core.news({ kind: 'talk' }).items.some((e) => e.kind === 'theme_closed'))
  // ответ закрытую не открывает
  core.addNote(u('andrey'), '32', 'Спасибо', [], t)
  assert.equal(core.themes.get(t).state, 'closed')
  core.resolveNote(u('andrey'), t, false)
  const again = core.themes.get(t)
  assert.equal(again.state, 'open')
  assert.equal(again.past.length, 1)
  assert.equal(core.getScreen('32').actual!.spec.rules.length, 2)
})

test('общая тема: отклонили один экран, новое решение заменяет пункты, а не дописывает', () => {
  const { core, u, yes, t, bases, points } = make()
  core.themes.decide(u('vitaly'), t, { text: 'Можно', points, base_n: bases() })
  yes('32')
  core.reject(u('andrey'), core.getScreen('45').proposal!.id, 'Не так')
  assert.equal(core.themes.get(t).state, 'again')
  assert.equal(core.themes.live().get('32')![0].state, 'again')
  // действующей редакции у №45 ещё не было: остальной текст берётся из отклонённой, он не должен пропасть
  core.themes.decide(u('maxim'), t, { text: 'Можно, но иначе', points: { 32: { field: 'rules', text: 'Кнопка в карточке' }, 45: { field: 'accept', text: 'Проверить возврат' }, '4а': null }, base_n: bases() })
  assert.deepEqual(core.getScreen('32').proposal!.spec.rules, ['Правило 32', 'Кнопка в карточке'])
  assert.deepEqual(core.getScreen('45').proposal!.spec.accept, ['Проверить возврат'])
  assert.deepEqual(core.getScreen('45').proposal!.spec.rules, ['Правило 45'])
  assert.equal(core.getScreen('45').proposal!.spec.goal, 'Цель 45')
  // «Не менять» убирает свой прежний пункт, чужие остаются
  core.themes.decide(u('maxim'), t, { text: 'Только курьеры', points: { 45: { field: 'accept', text: 'Проверить возврат' } }, base_n: bases() })
  assert.deepEqual(core.getScreen('32').proposal!.spec.rules, ['Правило 32'])
  assert.equal(core.getScreen('45').latest_n, 3)
  assert.equal(core.themes.get(t).past.length, 2)
})

test('общая тема: состав, предложенный экран, черновик и опрос', () => {
  const { core, u, t } = make()
  const { note_id } = core.themes.suggest(u('agent-maxim'), t, { screen: '46', text: 'Затронет и его' })
  assert.equal(core.themes.get(t).notes.at(-1)!.suggest!.state, 'waiting')
  assert.throws(() => core.themes.accept(u('agent-maxim'), note_id, true), err(403, /Виталий/))
  core.themes.accept(u('maxim'), note_id, true)
  assert.equal(core.themes.get(t).screens.length, 4)
  assert.equal(core.themes.get(t).notes.at(-1)!.suggest!.state, 'added')
  assert.throws(() => core.themes.set(u('agent-vitaly'), t, { remove: ['46'] }), err(403, /свою тему/))
  assert.throws(() => core.themes.set(u('maxim'), t, { remove: ['32'] }), err(400, /хранится/))
  core.themes.set(u('maxim'), t, { remove: ['46'], title: 'Резерв и курьер' })
  core.themes.draft(u('agent-andrey'), t, { text: 'Можно', points: { 45: { field: 'rules', text: 'Пункт', ask: 'Что после  «Не доставлен»?' } } })
  assert.equal(core.themes.get(t).draft!.points['45']!.text, 'Пункт')
  assert.equal(core.getScreen('45').latest_n, 1)
  assert.throws(() => core.themes.draft(u('agent-andrey'), t, { text: 'x', points: { 46: { field: 'rules', text: 'x' } } }), err(400, /нет в этой теме/))
  core.createPoll(u('andrey'), '45', { question: 'Так?', options: ['Да', 'Нет'], topic_id: t })
  assert.equal(core.themes.get(t).polls.length, 1)
  assert.equal(core.getScreen('32').polls.length, 0)
  assert.throws(() => core.deleteNote(u('maxim'), t), err(409, /уже есть ответы/))
  // без пунктов ТЗ не меняется и согласовывать нечего
  core.themes.decide(u('vitaly'), t, { text: 'Оставляем как есть', points: {} })
  assert.equal(core.themes.get(t).state, 'closed')
  assert.throws(() => core.themes.draft(u('agent-andrey'), t, { text: 'x', points: {} }), err(409, /закрыта/))
})

test('общая тема: обычная ветка становится общей, копия в файлах и удаление экрана', () => {
  const { core, u, t } = make()
  const n = core.addNote(u('andrey'), '46', 'Вопрос', [], null, { field: 'rules', text: 'Правило 46' }).note_id
  core.addNote(u('vitaly'), '46', 'Ответ', [], n)
  core.themes.turn(u('maxim'), n, { title: 'Из ветки', screens: ['45'] })
  assert.equal(core.themes.get(n).notes.length, 2)
  assert.equal(core.getScreen('46').notes.length, 0)
  assert.throws(() => core.decide(u('maxim'), n, { text: 'x', base_n: 1 }), err(400, /общая тема/))
  assert.throws(() => core.themes.turn(u('maxim'), n, { title: 'x', screens: ['45'] }), err(409, /уже общая/))
  const dir = mkdtempSync(join(tmpdir(), 'hub-'))
  new Hub(core, dir, false).writeAll()
  const db = openDb(':memory:')
  restore(db, dir)
  assert.deepEqual(new Core(db, USERS).themes.get(t), core.themes.get(t))
  clean(core, u('maxim'), '45', true)
  assert.deepEqual(core.themes.get(t).screens.map((s) => s.id), ['32', '4а'])
})

test('общая тема: гость начинает и предлагает экран, но не решает', () => {
  const guest = { id: 'anna', name: 'Анна', role: 'Дизайнер', human: true, canVote: false, canDev: false, guest: true }
  const core = new Core(openDb(':memory:'), [...USERS, guest])
  const u = core.users.get('andrey')!
  for (const id of ['1', '2', '3']) core.createScreen(u, { id, title: id, group: 'x', spec: { goal: 'x' } })
  const t = core.themes.add(guest, { title: 'Стиль', screens: ['1', '2'], text: 'Кнопки разные' }).topic_id
  core.themes.suggest(guest, t, { screen: '3', text: 'И здесь' })
  core.themes.set(guest, t, { title: 'Кнопки' })
  assert.throws(() => core.themes.decide(guest, t, { text: 'x', points: {} }), err(403, /Виталий/))
  assert.throws(() => core.themes.draft(guest, t, { text: 'x', points: {} }), err(403, /готовят/))
  assert.throws(() => core.themes.set(guest, core.themes.add(u, { title: 'x', screens: ['1', '2'], text: 'x' }).topic_id, { title: 'y' }), err(403, /свою/))
})
