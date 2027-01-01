import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openDb } from '../src/db.ts'
import { restore } from '../src/hub.ts'
import { bundle } from '../src/build/bundle.ts'
import { builder, chromium, piece, PNG, site, type Site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'build-'))
const hub = join(tmp, 'hub'), socket = join(tmp, 'b.sock')
let s: Site, service: ChildProcess
const make = (body: object = {}, who = 'agent-maxim') => s.call(who, 'POST', '/api/builds', body)
const cache = () => readdirSync(join(tmp, 'builds')).filter((f) => f.endsWith('.html')).sort()
before(async () => {
  service = await builder(socket)
  s = await site(hub, join(tmp, 'plan.db'), { buildSocket: socket })
})
after(async () => { service.kill(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('без кусочков собирать нечего, с ними получается один файл', async () => {
  await s.screens()
  assert.equal((await make()).status, 409)
  for (const id of ['ui-kit', 'data', 'app', '32', '34', '129']) assert.equal((await s.put(id, piece(id), { spec: { goal: id } })).status, 201)
  const r = await make()
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.fresh, true)
  assert.deepEqual(r.body.build.screens.map((x: any) => [x.id, x.accepted]), [['32', false], ['34', false], ['129', false]])
  assert.deepEqual(Object.keys(r.body.build.versions), ['esbuild', 'react', 'shell'])
  assert.match(r.body.build.url, /#\/play\/\?build=1$/)
  const raw = await fetch(s.base + new URL(r.body.build.download_url).pathname + new URL(r.body.build.download_url).search)
  assert.match(raw.headers.get('content-disposition')!, /attachment/)
  const html = await raw.text()
  assert.match(html, /default-src 'none'.*form-action 'none'; base-uri 'none'; script-src 'sha256-/)
  assert.doesNotMatch(html, /<script src|<link/)
})

test('на телефоне и планшете полосы прокрутки нет, прокрутка работает', { skip: !chromium }, async () => {
  const file = join(tmp, 'builds', cache()[0]), b = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })
  try {
    for (const [width, none] of [[390, true], [1180, true], [1440, false]] as const) {
      const p = await b.newPage({ viewport: { width, height: 700 } })
      await p.goto(`file://${file}`)
      const [bar, top] = await p.evaluate(() => { const d = document.createElement('div'), x = document.createElement('div'); d.style.cssText = 'height:100px;width:200px;overflow-y:scroll'; x.style.height = '900px'; d.append(x); document.body.append(d); d.scrollTop = 50; return [d.offsetWidth - d.clientWidth, d.scrollTop] })
      assert.equal(bar === 0, none, `${width}: ${bar}`); assert.equal(top, 50)
    }
  } finally { await b.close() }
})
test('тот же состав: готовый файл, новой сборки нет. Два запроса сразу: одна сборка', async () => {
  assert.equal((await make()).body.fresh, false)
  assert.equal((await make()).body.build.n, 1)
  await s.put('32', { 'screen.tsx': `${piece('32')['screen.tsx']}\n` })
  const two = await Promise.all([make(), make({}, 'maxim')])
  assert.deepEqual(two.map((r) => r.body.build.n), [2, 2])
  assert.deepEqual(two[0].body.build.changed, ['32'])
})

test('просмотр предложения берёт один предложенный кусочек, остальное согласованное', async () => {
  await s.agree('32', '34')
  await s.put('32', { 'screen.tsx': piece('32')['screen.tsx'].replace('Заказов пока нет', 'Пусто') })
  await s.put('34', { 'screen.tsx': piece('34')['screen.tsx'].replace('Выдача заказа', 'Выдать заказ') })
  const main = (await make()).body.build, look = (await make({ draft: '34' })).body.build
  const n = async (id: string) => (await s.call('maxim', 'GET', `/api/screens/${id}`)).body
  assert.equal(main.screens.find((x: any) => x.id === '34').n, (await n('34')).actual.n)
  assert.equal(look.screens.find((x: any) => x.id === '34').n, (await n('34')).proposal.n)
  assert.equal(look.screens.find((x: any) => x.id === '32').n, (await n('32')).actual.n)
  assert.deepEqual([look.kind, look.screen], ['draft', '34'])
  assert.equal((await s.call('maxim', 'GET', '/api/builds')).body.last.n, main.n)
  assert.equal((await make({ draft: '41' })).status, 409)
})

test('экран с ошибкой не роняет сборку, общий кусочек с ошибкой оставляет прежнюю', async () => {
  const files = (id: string, patch: object = {}) => Object.entries({ ...piece(id), ...patch }).map(([f, t]) => [`${id}/${f}`, Buffer.from(t as string)] as const)
  const job = (patch: Record<string, object>) => ({ build: '1', titles: {}, items: ['ui-kit', 'data', '32', '34'].map((id) => ({ id, title: id, accepted: true })), files: new Map(['ui-kit', 'data', '32', '34'].flatMap((id) => files(id, patch[id]))) })
  const r = await bundle(job({ 34: { 'screen.tsx': "import { Gone } from 'ui-kit'\nexport default Gone" } }))
  assert.deepEqual([r.broken.length, r.broken[0].id, r.broken[0].file, r.broken[0].line], [1, '34', 'screen.tsx', 1])
  await assert.rejects(bundle(job({ 34: { 'screen.tsx': "import fs from 'node:fs'\nexport default fs" }, 'ui-kit': { 'index.tsx': 'export const = 1' } })), /«ui-kit» не собрался: index.tsx:1/)
  const foreign = await bundle(job({ 34: { 'screen.tsx': "import fs from 'node:fs'\nexport default fs" } }))
  assert.match(foreign.broken[0].text, /Нельзя подключить «node:fs»/)
})

test('одна картинка на два экрана входит один раз', async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(30_000, 7)])
  const one = (id: string) => [[`${id}/screen.json`, Buffer.from('{"states":{"a":"a"}}')], [`${id}/screen.tsx`, Buffer.from("import p from './p.png'\nexport default () => <img src={p} />")], [`${id}/p.png`, big]] as const
  const r = await bundle({ build: '1', titles: {}, items: ['1', '2'].map((id) => ({ id, title: id, accepted: true })), files: new Map([...one('1'), ...one('2')]) })
  assert.equal(r.html.toString().split(big.toString('base64')).length - 1, 1)
})

test('файл сборки открывается только в рамке, прямой адрес ведёт на страницу платформы', async () => {
  const get = (h: Record<string, string>) => fetch(`${s.base}/builds/1`, { redirect: 'manual', headers: { cookie: s.heads.maxim.cookie, ...h } })
  for (const h of [{}, { 'sec-fetch-dest': 'document' }]) {
    const r = await get(h)
    assert.deepEqual([r.status, r.headers.get('location')], [302, '/#/play/?build=1'])
    assert.equal(await r.text(), '')
  }
  const r = await get({ 'sec-fetch-dest': 'iframe' })
  assert.equal(r.status, 200)
  assert.match(r.headers.get('content-security-policy')!, /^sandbox allow-scripts allow-forms allow-modals; default-src 'none'.*frame-ancestors 'self'$/)
  assert.equal(r.headers.get('vary'), 'Sec-Fetch-Dest')
  assert.equal((await fetch(`${s.base}/builds/1/raw`)).status, 401)
  assert.equal((await fetch(`${s.base}/`)).headers.get('content-security-policy')!.includes("frame-src 'self'"), true)
})

test('права: гость смотрит, но не собирает и не публикует', async () => {
  assert.equal((await s.call('agent-anna', 'GET', '/api/builds')).status, 200)
  assert.equal((await make({}, 'agent-anna')).status, 403)
  assert.equal((await s.call('agent-maxim', 'POST', '/api/builds/1/publish', { on: true })).status, 403)
  assert.equal((await s.call('maxim', 'POST', '/api/builds/1/publish', { on: true })).body.published, true)
})

test('в кэше последние десять и опубликованные, остальные собираются заново', async () => {
  for (let i = 0; i < 11; i++) {
    await s.put('129', { 'screen.tsx': `${piece('129')['screen.tsx']}// ${i}\n`, 'screen.json': JSON.stringify({ ...JSON.parse(piece('129')['screen.json']), title: `Способ оплаты ${i}` }) })
    assert.equal((await make()).status, 200)
  }
  assert.equal(cache().length, 11)
  assert.ok(cache().includes('1.html') && !cache().includes('2.html'))
  const r = await s.call('maxim', 'GET', '/builds/2/raw')
  assert.equal(r.status, 200)
  assert.ok(r.body.length > 50_000)
})

test('в хаб идёт только состав, из него всё восстанавливается', async () => {
  s.app.hub.writeAll()
  assert.ok(existsSync(join(hub, 'builds.jsonl')))
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(join(d, f.name)) : [f.name]))
  assert.deepEqual(walk(hub).filter((f) => f.endsWith('.html')), [])
  const copy = join(tmp, 'copy')
  cpSync(hub, copy, { recursive: true })
  const db = openDb(':memory:')
  restore(db, copy)
  assert.deepEqual(db.prepare('SELECT * FROM builds').all(), s.app.core.db.prepare('SELECT * FROM builds').all())
})

test('служба не отвечает или не успевает: платформа работает, прежняя сборка открывается', async () => {
  const last = (await s.call('maxim', 'GET', '/api/builds')).body.last.n
  service.kill()
  await new Promise((r) => service.once('exit', r))
  s.app.builds['seen'].at = 0
  const g = (await s.call('maxim', 'GET', '/api/builds')).body
  assert.deepEqual([g.ready, g.last.n], [false, last])
  await s.put('129')
  const r = await make()
  assert.equal(r.status, 503)
  assert.match(r.body.error, /служба сборки не отвечает/)
  assert.equal((await s.call('maxim', 'GET', `/builds/${last}/raw`)).status, 200)
  assert.equal((await s.call('maxim', 'GET', '/api/screens')).status, 200)
  service = await builder(socket, { BUILD_TIME: '1' })
  assert.equal((await make()).status, 504)
  await new Promise((r) => (service.exitCode !== null ? r(0) : service.once('exit', r)))
  service = await builder(socket)
  assert.equal((await make()).status, 200)
})

