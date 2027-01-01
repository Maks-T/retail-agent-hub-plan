import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { builder, root, type Site, site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'demo-'))
let s: Site, service: ChildProcess, demo: ChildProcess
const start = async () => { demo = spawn(process.execPath, ['src/demo/service.ts'], { cwd: root, env: { ...process.env, NODE_NO_WARNINGS: '1', DEMO_SOCKET: join(tmp, 'd.sock'), DEMO_DIR: join(tmp, 'demo'), DEMO_TIME: '2500' }, stdio: 'inherit' }); for (let i = 0; i < 100 && !existsSync(join(tmp, 'd.sock')); i++) await new Promise((r) => setTimeout(r, 50)) }
/** Правила маленького магазина: та же связь, что у настоящего прототипа. */
const DATA = `let n = { left: 2, sold: 0 }
export const dump = () => JSON.parse(JSON.stringify(n))
export const load = (s: any) => { n = JSON.parse(JSON.stringify(s)) }
export const serve = (x: any) => { if (x.name === 'hang') for (;;); if (x.name !== 'sell') return { refused: 'Действия нет' }; if (!n.left) return { title: 'Продажа', refused: 'Товар закончился' }; n.left--; n.sold++; return { title: 'Продажа' } }
export const summary = () => [['Осталось', String(n.left)]]
export const scenes = { empty: { title: 'Пусто', text: '', apply: () => { n.left = 0 } } }
export const useOrders = () => []
export const useOrder = () => ({ id: 101, item: 'Пальто', client: 'Анна', sum: 300, deposit: 0, paid: false, state: 'резерв' })
export const choose = (_: number) => {}
export const giveOut = (_: number) => {}
export const orders: any[] = []
`
before(async () => {
  service = await builder(join(tmp, 'b.sock')); await start()
  s = await site(join(tmp, 'hub'), join(tmp, 'plan.db'), { buildSocket: join(tmp, 'b.sock'), demoSocket: join(tmp, 'd.sock') }); await s.fill()
  const r = await s.call('maxim', 'POST', '/api/screens/data/piece', { base_n: await s.latest('data'), files: { 'index.ts': DATA }, why: 'x' }); assert.ok(r.status < 300, JSON.stringify(r.body)); await s.agree('data')
  await s.call('maxim', 'POST', '/api/builds', { quiet: true })
})
after(async () => { service.kill(); demo.kill(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const run = (who: string, name: string, store = 'common') => s.call(who, 'POST', '/api/demo/run', { store, name, fields: {} })
const sum = async (who: string, store = 'common') => (await s.call(who, 'GET', `/api/demo/state?store=${store}`)).body.summary[0][1]

test('продажа видна всем в общем магазине, свои данные у каждого свои', async () => {
  assert.equal((await s.call('vitaly', 'GET', '/api/demo')).body.ready, true)
  assert.equal(await sum('vitaly'), '2')
  assert.equal((await run('maxim', 'sell')).body.v, 2)
  assert.deepEqual([await sum('vitaly'), await sum('maxim', 'mine'), await sum('vitaly', 'mine')], ['1', '2', '2'])
  await run('vitaly', 'sell', 'mine')
  assert.deepEqual([await sum('vitaly', 'mine'), await sum('maxim', 'mine')], ['1', '2'])
})
test('последнюю вещь не продадут дважды: второму отказ словами', async () => {
  const r = await Promise.all([run('maxim', 'sell'), run('vitaly', 'sell'), run('andrey', 'sell')])
  assert.deepEqual(r.map((x) => x.body.refused ?? 'ок').sort(), ['Товар закончился', 'Товар закончился', 'ок'])
})
test('после перезапуска данные на месте', async () => {
  demo.kill(); await new Promise((r) => demo.once('exit', r)); rmSync(join(tmp, 'd.sock'), { force: true })
  assert.equal((await run('maxim', 'sell')).status, 503)
  assert.match((await s.call('maxim', 'GET', '/api/demo')).body.off, /не отвечает/)
  await start()
  assert.deepEqual((await s.call('vitaly', 'GET', '/api/demo')).body.scenes.map((x: any) => x.title), ['Пусто'])
  assert.equal(await sum('vitaly'), '0')
  assert.equal((await s.call('vitaly', 'POST', '/api/demo/control', { op: 'stop' })).status, 403)
  await s.call('andrey', 'POST', '/api/demo/control', { op: 'stop' })
  assert.match((await run('maxim', 'sell')).body.error, /остановлен/)
  await s.call('andrey', 'POST', '/api/demo/control', { op: 'start' })
  assert.equal((await s.call('vitaly', 'POST', '/api/demo/reset', { store: 'common' })).status, 403)
  await s.call('maxim', 'POST', '/api/demo/reset', { store: 'common' })
  assert.equal(await sum('vitaly'), '2')
  await s.call('vitaly', 'POST', '/api/demo/reset', { store: 'mine', scene: 'empty' })
  assert.equal(await sum('vitaly', 'mine'), '0')
})
test('зависшие правила прерываются, внутрь не попадает ничего от Node', async () => {
  assert.match((await run('maxim', 'hang')).body.error, /отведённое время/)
  assert.equal(await sum('maxim'), '2')
  // правила, которые прошли мимо проверок: до системы им не дотянуться
  const put = (path: string, method: string, data: string) => new Promise<any>((ok, no) => { const r = request({ socketPath: join(tmp, 'd.sock'), path, method }, (x) => { let t = ''; x.on('data', (c) => (t += c)); x.on('end', () => ok(JSON.parse(t))) }); r.on('error', no); r.end(data) })
  const spy = "const see = () => { const F = (() => {}).constructor; let f = 'нет'; try { f = F('return typeof process')() } catch {} return [typeof process, typeof require, typeof setTimeout, typeof fetch, f].join() }; module.exports = { dump: () => ({}), load: () => {}, serve: () => ({ title: see() }) }"
  assert.ok((await put('/code', 'PUT', spy)).code)
  assert.equal((await put('/run', 'POST', JSON.stringify({ store: 'x', call: {} }))).title, 'undefined,undefined,undefined,undefined,нет')
})
