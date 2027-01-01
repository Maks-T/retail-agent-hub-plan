import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { clean } from '../src/clean.ts'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { restore } from '../src/hub.ts'
import { readSchemes } from '../src/penpot.ts'
import { walk } from '../src/processes.ts'
import { arrow, penpot, process1, step, txt } from './penpot.ts'
import { builder, chromium, piece, site, type Site, USERS } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'run-'))
const hub = join(tmp, 'hub'), socket = join(tmp, 'b.sock'), P = `/#/schemes/${encodeURIComponent('П1')}`, P1 = `/api/processes/${encodeURIComponent('П1')}`
let s: Site, service: ChildProcess, b: any
const errors: string[] = []
const skip = !chromium
/** Экран 129 принадлежит П3: переход к нему из П1 нужно остановить. */
const pay = () => ({ ...piece('129'), 'screen.json': piece('129')['screen.json'].replace('["П1-И5"]', '["П3.1.1"]') })
const two = (id: string, title: string, list: any[]) => ({ [`${id}. ${title}`]: [{ type: 'frame', name: `${title}: обозначения`, box: [3000, 0, 500, 500] }, { type: 'frame', name: `${title}: как будет`, box: [0, 1000, 2000, 600], kids: [txt('Как будет', 'Как будет', 60, 1010, 32), ...list, arrow('M600,1550L700,1550'), arrow('M600,1570L700,1570')] }] })
before(async () => {
  service = await builder(socket)
  s = await site(hub, join(tmp, 'plan.db'), { buildSocket: socket })
  await s.fill()
  assert.equal((await s.put('129', pay())).status, 201)
  const me = s.app.core.users.get('maxim')!
  s.app.core.createScreen(me, { id: '77', title: 'Пустой', group: 'Все', spec: { goal: 'x' } })
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1(), ...two('П3', 'Касса', [step('Касса', 'Касса', 'П3.1.1', '№129', 100, 1100)]), ...two('П4', 'Курьер', [step('Курьер', 'Курьер', 'П4.1.1', '№77', 100, 1100)]) })).schemes)
  // на схеме П1 у «Отмены» остаётся только №41
  const raw = s.app.processes.raw('П1')
  for (const n of raw.sheets[0].nodes) n.screens = n.screens.filter((x) => x !== '129')
  s.app.processes.save([raw])
  if (!skip) b = await chromium.launch()
})
after(async () => { await b?.close(); service.kill(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const open = async (who: string, w: number, height: number, o = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height }, ...o }), [name, value] = s.heads[who].cookie.split('=')
  await ctx.addCookies([{ name, value, url: s.base }])
  const page = await ctx.newPage()
  page.setDefaultTimeout(9000); page.on('pageerror', (e: Error) => errors.push(e.message))
  return page
}
const inside = (p: any) => p.frameLocator('#run iframe')

test('экраны процесса: по ходу стрелок, потом назвавшие себя сами; чужие отдельно', async () => {
  const r = (await s.call('maxim', 'GET', `${P1}/run`)).body
  assert.deepEqual(r.screens.map((x: any) => [x.id, x.piece]), [['32', true], ['34', true], ['41', false]])
  assert.deepEqual([r.missing, r.other, r.build, r.stale, r.guest], [['41'], { 129: [{ id: 'П3', title: 'Касса' }], 77: [{ id: 'П4', title: 'Курьер' }] }, null, true, false])
  // стрелки важнее положения на листе
  const n = (id: string, x: number, kind = 'step') => ({ id, x, y: 0, w: 1, h: 1, kind }) as any
  assert.deepEqual(walk({ nodes: [n('в', 1), n('б', 5), n('а', 9), n('с', 20, 'start')], edges: [{ from: 'с', to: 'а' }, { from: 'а', to: 'б' }, { from: 'б', to: 'в' }] } as any).map((x) => x.id), ['с', 'а', 'б', 'в'])
  assert.deepEqual((await s.call('maxim', 'GET', '/api/screens/34')).body.processes, [{ id: 'П1', title: 'Заказ' }])
  // отложенный экран в процессе не участвует
  s.app.core.plan.update(s.app.core.users.get('maxim')!, [{ op: 'backlog', screens: ['41'], why: 'потом' }])
  assert.deepEqual((await s.call('maxim', 'GET', `${P1}/run`)).body.missing, [])
  s.app.core.plan.update(s.app.core.users.get('maxim')!, [{ op: 'restore', screens: ['41'] }])
})

test('сборка процесса: общая, из кэша, в «Новое» не пишется', async () => {
  const events = () => (s.app.core.db.prepare("SELECT count(*) c FROM events WHERE kind = 'prototype'").get() as any).c, was = events()
  const r = await s.call('agent-maxim', 'POST', '/api/builds', { process: 'П1' })
  assert.deepEqual([r.status, r.body.fresh, r.body.build.kind, r.body.process.missing, events() - was], [200, true, 'main', ['41'], 0])
  assert.match(r.body.process.url, /#\/schemes\/%D0%9F1\/p-$/)
  assert.equal((await s.call('maxim', 'POST', '/api/builds', { process: 'П3' })).body.fresh, false)
  assert.equal((await s.call('maxim', 'GET', `${P1}/run`)).body.stale, false)
  assert.equal((await s.call('agent-anna', 'POST', '/api/builds', { process: 'П1' })).status, 403)
  assert.equal((await s.call('maxim', 'POST', '/api/builds', { process: 'П9' })).status, 404)
  await s.call('maxim', 'POST', '/api/builds', {})
  assert.equal(events() - was, 0, 'та же сборка')
})

test('одно обсуждение: схема, место в прототипе и тема; прочее только числом; ширина переживает хаб', async () => {
  const n = s.app.builds.last()!.n, note = (id: string, body: object) => s.call('maxim', 'POST', `/api/screens/${encodeURIComponent(id)}/notes`, body)
  const spot = (await note('34', { text: 'Кнопка не видна', place: { build: n, state: 'deposit', x: 0.5, y: 0.5, side: 'tablet' } })).body.note_id
  assert.equal((await note('34', { text: 'x', place: { build: n, state: 'deposit', x: 0.5, y: 0.5, side: 'watch' } })).status, 400)
  const plain = (await note('34', { text: 'К снимку' })).body.note_id, theme = (await note('32', { text: 'Общее' })).body.note_id
  s.app.core.themes.turn(s.app.core.users.get('maxim')!, theme, { title: 'Как называть резерв', screens: ['32', '129'] })
  await note('общие', { text: 'О шаге', scheme: { process: 'П1', step: 'П1-И5' } })
  const t = (await s.call('maxim', 'GET', `${P1}/notes`)).body
  assert.deepEqual([t.notes.map((x: any) => x.text), t.cards.map((c: any) => [c.id, c.notes.map((x: any) => x.id)]), t.themes.map((x: any) => x.title), t.more], [['О шаге'], [['34', [spot]]], ['Как называть резерв'], 1])
  // экран темы входит и в П3: тема видна в обоих процессах
  assert.deepEqual((await s.call('maxim', 'GET', `/api/processes/${encodeURIComponent('П3')}/notes`)).body.themes.map((x: any) => x.title), ['Как называть резерв'])
  const text = (await s.call('agent-vitaly', 'GET', `${P1}/text`)).body.text
  assert.match(text, /Экраны процесса: 3, в прототипе 2[\s\S]*34 \| Выдача и оплата \| есть \| не согласовано[\s\S]*Запуск процесса: http[\s\S]*Незакрытые места в прототипе: 1\nnote_id \d+, экран №34, состояние deposit[\s\S]*Как называть резерв[\s\S]*Ещё незакрытых веток в карточках экранов: 1/)
  s.app.hub.writeAll()
  const db = openDb(':memory:'); restore(db, hub)
  assert.deepEqual(new Core(db, USERS).getScreen('34').notes.find((x) => x.id === spot)!.place, { build: n, state: 'deposit', x: 0.5, y: 0.5, side: 'tablet' })
  cpSync(hub, join(tmp, 'hub2'), { recursive: true })
  assert.ok(plain > spot && clean)
})

