import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { clean } from '../src/clean.ts'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { restore } from '../src/hub.ts'
import { readSchemes } from '../src/penpot.ts'
import { Pieces } from '../src/pieces.ts'
import { Processes } from '../src/processes.ts'
import { Push } from '../src/push.ts'
import { Talks } from '../src/talks.ts'
import { penpot, process1, txt } from './penpot.ts'
import { chromium, site, type Site, USERS } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'talks-'))
const hub = join(tmp, 'hub')
let s: Site
const P = encodeURIComponent('П1'), COMMON = encodeURIComponent('общие')
const schemes = (drop = '') => readSchemes(penpot({ 'П1. Заказ': process1(drop) })).schemes
const node = (title: string) => s.app.processes.raw('П1').sheets[0].nodes.find((n) => n.title === title)!.id
const say = (who: string, scheme: unknown, text = 'Вопрос', more: object = {}) => s.call(who, 'POST', `/api/screens/${COMMON}/notes`, { text, scheme, ...more })
const talk = async () => (await s.call('maxim', 'GET', `/api/processes/${P}/notes`)).body
let step = 0
before(async () => { s = await site(hub, join(tmp, 'plan.db')); await s.fill(); s.app.processes.save(schemes()) })
after(async () => { await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('ветка на блоке: карточка «общие» создаётся сама, ответы и упоминания обычные', async () => {
  const r = await say('andrey', { process: 'П1', node: node('Выдача и оплата') }, 'Видно ли депозит? @Виталий')
  assert.equal(r.status, 201, JSON.stringify(r.body))
  step = r.body.note_id
  assert.match(r.body.link, new RegExp(`#/schemes/${P}/note-${step}$`))
  assert.deepEqual([r.body.scheme.title, r.body.mentioned], ['Выдача и оплата', ['Виталий']])
  assert.equal((await s.call('vitaly', 'POST', `/api/screens/${COMMON}/notes`, { text: 'Да', reply_to: step })).status, 201)
  const t = await talk()
  assert.deepEqual(t.notes.map((n: any) => [n.text, n.scheme?.screens ?? null]), [['Видно ли депозит? @Виталий', ['34', '129']], ['Да', null]])
})

test('вся схема, место, код шага; неверное место отклоняется', async () => {
  assert.equal((await say('agent-anna', { process: 'П1' }, 'Обо всей')).body.scheme.sheet, 'Как будет')
  assert.deepEqual((await say('maxim', { process: 'П1', sheet: 'Как будет', x: 900.4, y: 300 }, 'Здесь')).body.scheme, { process: 'П1', sheet: 'Как будет', node: null, title: null, x: 900, y: 300 })
  assert.equal((await say('agent-maxim', { process: 'П1', step: 'П1-И5' }, 'По коду')).body.scheme.node, node('Выдача и оплата'))
  assert.equal((await say('agent-maxim', { process: 'П1', step: 'отмена' }, 'По названию')).body.scheme.title, 'Отмена')
  for (const [bad, code] of [[{ process: 'П9' }, 404], [{ process: 'П1', node: 'нет' }, 404], [{ process: 'П1', sheet: 'Нет' }, 404], [{ process: 'П1', x: 99999, y: 1 }, 400], [{ process: 'П1', x: 'a', y: 1 }, 400], ['П1', 400]] as const) assert.equal((await say('maxim', bad)).status, code, JSON.stringify(bad))
})

test('видно в обсуждениях, новостях, вопросах, на экране шага и в уведомлении', async () => {
  const q = (await say('maxim', { process: 'П1', node: node('Отмена') }, 'Кто отменяет?', { mark: { kind: 'ask' } })).body.note_id
  const t = (await s.call('maxim', 'GET', '/api/topics')).body.find((x: any) => x.id === step)
  assert.equal(t.scheme.title, 'Выдача и оплата')
  assert.match((await s.call('agent-vitaly', 'GET', '/api/marks')).body.marks.find((x: any) => x.note_id === q).link, /#\/schemes\//)
  assert.deepEqual((await s.call('maxim', 'GET', '/api/screens/34')).body.scheme_talks.map((x: any) => x.text), ['По коду', 'Видно ли депозит? @Виталий'])
  assert.deepEqual((await s.call('maxim', 'GET', '/api/screens/32')).body.scheme_talks, [])
  const ev = s.app.core.news({ kind: 'talk' }).items.find((e: any) => e.data.note_id === step) as any
  assert.equal(ev.about.scheme.title, 'П1, «Выдача и оплата»')
  const e = s.app.core.events(0, 500).find((x) => x.kind === 'note' && (x.data as any).note_id === step)!
  const m = (new Push(s.app.core, 'http://x') as any).message(e)
  assert.deepEqual([m.title, m.url], ['П1, «Выдача и оплата»', `/#/schemes/${P}/note-${step}`])
})

test('общая тема: экраны шага без карточки «общие», решение попадает в их ТЗ', async () => {
  const id = (await say('maxim', { process: 'П1', node: node('Заказы') }, 'Порядок списка')).body.note_id
  assert.equal((await s.call('maxim', 'POST', `/api/notes/${id}/theme`, { title: 'Порядок', screens: [] })).status, 400)
  assert.equal((await s.call('maxim', 'POST', `/api/notes/${id}/theme`, { title: 'Порядок', screens: ['32'] })).status, 200)
  const t = (await s.call('maxim', 'GET', `/api/themes/${id}`)).body
  assert.deepEqual([t.screens.map((x: any) => x.id), t.scheme.title], [['32'], 'Заказы'])
  assert.equal((await s.call('maxim', 'POST', `/api/themes/${id}/decide`, { text: 'Новые сверху', base_n: { 32: await s.latest('32') }, points: { 32: { field: 'rules', text: 'Новые заказы сверху' } } })).status, 201)
  assert.deepEqual((await s.call('maxim', 'GET', '/api/screens/32')).body.proposal.spec.rules, ['Новые заказы сверху'])
  assert.deepEqual((await talk()).themes.map((x: any) => [x.title, x.scheme.title]), [['Порядок', 'Заказы']])
  // у обычной ветки экрана правило прежнее
  const own = (await s.call('maxim', 'POST', '/api/screens/34/notes', { text: 'x' })).body.note_id
  assert.equal((await s.call('maxim', 'POST', `/api/notes/${own}/theme`, { title: 'x', screens: ['34'] })).status, 400)
})

test('схему обновили: ветка жива, подсказан блок с тем же названием, привязать можно', async () => {
  const old = node('Выдача и оплата')
  // блок удалили и нарисовали заново: у него другой номер
  const next = schemes('Выдача и оплата')
  const twin = { ...s.app.processes.raw('П1').sheets[0].nodes.find((n) => n.id === old)!, id: 'fffffffffff1' }
  next[0].sheets[0].nodes.push(twin)
  assert.deepEqual(s.app.talks.losses(next).map((x) => x.split(':')[0]), ['П1, «Выдача и оплата»', 'П1, «Выдача и оплата»'])
  assert.deepEqual(s.app.talks.losses(schemes()), [])
  s.app.processes.save(next)
  const n = (await talk()).notes.find((x: any) => x.id === step)
  assert.deepEqual([n.text, n.scheme.lost, n.scheme.title, n.scheme.like.map((x: any) => x.node)], ['Видно ли депозит? @Виталий', 'этого блока больше нет на схеме', 'Выдача и оплата', ['fffffffffff1']])
  assert.equal((await s.call('agent-anna', 'PATCH', `/api/notes/${step}`, { scheme: { process: 'П1', node: 'fffffffffff1' } })).status, 403)
  assert.equal((await s.call('vitaly', 'PATCH', `/api/notes/${step}`, { scheme: { process: 'П1', node: 'fffffffffff1' } })).status, 200)
  assert.equal((await talk()).notes.find((x: any) => x.id === step).scheme.lost, null)
  // прежний блок вернулся
  s.app.processes.save(schemes())
  assert.equal((await talk()).notes.find((x: any) => x.id === step).scheme.lost, 'этого блока больше нет на схеме')
  await s.call('vitaly', 'PATCH', `/api/notes/${step}`, { scheme: { process: 'П1', node: old } })
})

test('лист переименовали: ветка на блоке остаётся на месте', async () => {
  const next = schemes(); next[0].sheets[0].title = 'Будет так'
  s.app.processes.save(next)
  const t = await talk()
  assert.deepEqual(t.notes.find((x: any) => x.id === step).scheme.lost, null)
  assert.equal(t.notes.find((x: any) => x.text === 'Здесь').scheme.lost, 'этого листа больше нет')
  s.app.processes.save(schemes())
})

test('схема текстом для агента', async () => {
  const t = (await s.call('agent-vitaly', 'GET', `/api/processes/${P}/text`)).body.text
  assert.match(t, new RegExp(`${node('Выдача и оплата')} \\| П1-И5 \\| Выдача и оплата \\| №34 №129`))
  assert.match(t, /Выдача и оплата → Отмена \[отказался\]/)
  assert.match(t, new RegExp(`note_id ${step}, шаг «Выдача и оплата», Андрей`))
})

test('восстановление из хаба: ветка на том же блоке; очистка убирает место', () => {
  s.app.hub.writeAll()
  const copy = join(tmp, 'copy')
  cpSync(hub, copy, { recursive: true })
  const db = openDb(':memory:')
  restore(db, copy)
  assert.deepEqual(db.prepare('SELECT * FROM scheme_places ORDER BY note_id').all(), s.app.core.db.prepare('SELECT * FROM scheme_places ORDER BY note_id').all())
  const c = new Core(db, USERS), t = new Talks(c, new Processes(c, new Pieces(c, s.app.files), copy))
  assert.equal(t.of('П1').notes.find((n) => n.id === step)!.scheme!.lost, null)
  clean(c, USERS[1], 'общие', false)
  assert.equal((db.prepare('SELECT count(*) c FROM scheme_places').get() as any).c, 0)
})

test('на «Общей схеме» номер пометки отделён от текста, и у записанных раньше тоже', () => {
  const g = (y: number) => [{ type: 'rect', name: 'Склад', box: [100, y, 320, 140], fills: [{ fillColor: '#fff' }], strokes: [{ strokeColor: '#000' }] }, txt('Склад', 'Склад', 110, y + 5, 20), txt('Текст', 'Остатки и движения', 110, y + 40), { ...txt('Номер 5', '5', 380, y + 6, 13, 26), box: [380, y + 6, 26, 18] }]
  const line = (d: string) => ({ type: 'path', name: 'Стрелка', box: [0, 0, 1, 1], content: d, strokes: [{ strokeColor: '#000', strokeCapEnd: 'triangle-arrow' }] })
  const r = readSchemes(penpot({ 'Общая схема': [{ type: 'frame', name: 'Общая схема: как будет', box: [0, 0, 900, 900], kids: [...g(100), line('M100,300L200,300'), line('M100,310L200,310')] }, { type: 'frame', name: 'Что меняем и зачем', box: [1000, 0, 500, 500], kids: [{ ...txt('Номер 5', '5', 1010, 100, 13, 26), box: [1010, 100, 26, 18] }, txt('Каждое движение', 'Каждое движение записано', 1050, 96), txt('Текст', 'Документы есть', 1050, 124)] }] }))
  const n = r.schemes[0].sheets[0].nodes[0]
  assert.deepEqual([n.text, n.marks], ['Остатки и движения', ['Общая-5']])
  assert.deepEqual(r.schemes[0].notes, [{ code: 'Общая-5', title: 'Каждое движение записано', text: 'Документы есть' }])
  const old = structuredClone(r.schemes); old[0].sheets[0].nodes[0].marks = []; old[0].sheets[0].nodes[0].text += '\n5'
  s.app.processes.save(old)
  assert.deepEqual(s.app.processes.raw('Общая').sheets[0].nodes[0].marks, ['Общая-5'])
})

