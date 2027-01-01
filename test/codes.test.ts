import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { Points, resolve } from '../src/points.ts'
import { USERS } from './pieces.ts'

const make = () => {
  const core = new Core(openDb(':memory:'), USERS), u = (id: string) => core.users.get(id)!
  core.createScreen(u('andrey'), { id: '44', title: 'На руках', group: 'Г', spec: { goal: 'Ц', screen: ['Список долгов курьеров'], rules: ['Долг виден сразу', 'Списать может владелец'] } })
  const scheme = { id: 'П3', title: 'Касса', notes: [{ code: 'П3-В1', title: 'В минус нельзя', text: 'x' }], sheets: [{ nodes: [{ id: 'aa', kind: 'step', code: null, marks: [], title: 'Открыть', text: '' }, { id: 'bb', kind: 'step', code: null, marks: [], title: 'Закрыть', text: '' }] }] }
  return { core, u, points: new Points(core), scheme }
}

test('коды пунктов: переписали, номер тот же; убрали, номер не отдают', () => {
  const { core, u, points } = make()
  assert.deepEqual(points.of('44').map((p) => [p.n, p.text]), [[1, 'Список долгов курьеров'], [2, 'Долг виден сразу'], [3, 'Списать может владелец']])
  const next = (n: number, rules: string[]) => { core.propose(u('maxim'), '44', { base_n: n, spec: { rules }, why: 'x' }); core.vote(u('maxim'), core.getScreen('44').proposal!.id, 'yes') }
  next(1, ['Списать может только владелец'])
  assert.deepEqual(points.of('44').map((p) => [p.n, p.text]), [[1, 'Список долгов курьеров'], [3, 'Списать может только владелец']])
  next(2, ['Списать может только владелец', 'Совсем другое требование'])
  assert.deepEqual(points.of('44').map((p) => p.n), [1, 3, 4])
  assert.equal(points.one('44', 2)!.gone, true)
  next(3, ['Списать может только владелец', 'Совсем другое требование', 'Долг виден сразу'])
  assert.deepEqual(points.of('44').map((p) => p.n), [1, 3, 4, 2]) // вернули тот же пункт: вернулся и его номер
})

test('код находит запись: экран, пункт, правило, шаг, комментарий, решение', () => {
  const { core, u, points, scheme } = make(), go = (c: string) => resolve(core, points, [scheme], c)
  const note = core.addNote(u('vitaly'), '44', 'Почему так?').note_id, e = core.getScreen('44').proposal!.id
  assert.throws(() => go(`Р-${e}`), /нет/) // ещё не решение
  core.vote(u('andrey'), e, 'yes')
  assert.deepEqual(['№44', '#44', '44-п2', 'П3', 'п3-в1', 'П3-Ш2', `К-${note}`, `Р-${e}`].map((c) => [go(c).kind, go(c).code]), [['Экран', '№44'], ['Экран', '№44'], ['Пункт ТЗ', '№44-п2'], ['Процесс', 'П3'], ['Правило', 'П3-В1'], ['Шаг', 'П3-Ш2'], ['Комментарий', `К-${note}`], ['Решение', `Р-${e}`]])
  for (const c of ['№45', '№44-п9', 'П3-В9', 'К-999', 'ерунда', "'; DROP"]) assert.throws(() => go(c), (x: any) => x.status === 404)
  // шаг держится за блок: переставили местами, код прежний
  scheme.sheets[0].nodes.reverse()
  assert.equal(go('П3-Ш2').title, 'Закрыть')
})

test('закрыть: причина видна, несколько сразу, вернуть можно', () => {
  const { core, u } = make(), ids = ['а', 'б', 'в'].map((t) => core.addNote(u('anna') ?? u('vitaly'), '44', t).note_id)
  assert.throws(() => core.closeNotes(u('maxim'), ids, {}), /reason/)
  assert.throws(() => core.closeNotes(u('agent-maxim'), ids, { reason: 'done' }), /люди/)
  assert.throws(() => core.closeNotes(u('maxim'), ids, { reason: 'same', same_as: ids[0] }), /другого/)
  assert.deepEqual(core.closeNotes(u('maxim'), ids.slice(0, 2), { reason: 'old' }).closed, ids.slice(0, 2))
  core.closeNotes(u('maxim'), [ids[2]], { reason: 'same', same_as: ids[0] })
  assert.deepEqual(core.topics().map((t: any) => [t.id, t.closed, t.closed_as]), [[ids[2], true, 'same'], [ids[1], true, 'old'], [ids[0], true, 'old']])
  core.resolveNote(u('maxim'), ids[0], false)
  assert.equal((core.topics().find((t) => t.id === ids[0]) as any).closed_as, undefined)
  core.setSource('note', ids[0], { from: 'Telegram', url: 'https://t.me/c/1/2' })
  assert.deepEqual((core.notes('44').find((n) => n.id === ids[0]) as any).source, { source: 'Telegram', url: 'https://t.me/c/1/2' })
  assert.throws(() => core.setSource('note', ids[0], { from: 'x', url: 'javascript:1' }), /https/)
})
