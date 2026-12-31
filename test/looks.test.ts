import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { clean } from '../src/clean.ts'
import { openDb } from '../src/db.ts'
import { restore } from '../src/hub.ts'
import { zip } from '../src/zip.ts'
import { builder, chromium, piece, PNG, root, site, type Site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'looks-'))
const hub = join(tmp, 'hub'), socket = join(tmp, 'b.sock')
let s: Site, service: ChildProcess
const local = (u: string) => s.base + new URL(u).pathname + new URL(u).search
const make = async (body: object = {}) => (await s.call('agent-maxim', 'POST', '/api/builds', body)).body.build
const links = (cmd: string) => [...cmd.matchAll(/'(http[^']+)'/g)].map((m) => local(m[1]))
before(async () => {
  service = await builder(socket)
  s = await site(hub, join(tmp, 'plan.db'), { buildSocket: socket })
  await s.fill()
  await s.agree('34')
  await s.put('34', { 'screen.tsx': piece('34')['screen.tsx'].replace('Выдача заказа', 'Выдать заказ') })
})
after(async () => { service.kill(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('комментарий хранит сборку, состояние и точку, агент получает ссылку на это место', async () => {
  const b = await make()
  const add = (place: unknown, who = 'maxim', id = '34') => s.call(who, 'POST', `/api/screens/${id}/notes`, { text: 'Кнопка мелкая', place })
  const r = await add({ build: b.n, state: 'deposit', x: 0.5, y: 0.25 })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  const n = (await s.call('agent-vitaly', 'GET', '/api/screens/34')).body.notes.find((x: any) => x.id === r.body.note_id)
  assert.deepEqual({ ...n.place, url: undefined }, { build: b.n, state: 'deposit', x: 0.5, y: 0.25, url: undefined })
  assert.match(n.place.url, new RegExp(`#/play/34\\?state=deposit&build=${b.n}&note=${n.id}$`))
  for (const bad of [{ build: b.n, state: 'нет', x: 0, y: 0 }, { build: b.n, state: 'deposit', x: 2, y: 0 }, { build: 'x', state: 'deposit', x: 0, y: 0 }]) assert.equal((await add(bad)).status, 400)
  assert.equal((await add({ build: 99, state: 'deposit', x: 0, y: 0 })).status, 404)
  // экрана ещё нет: комментировать страницу «не готов» можно
  assert.equal((await add({ build: b.n, state: '', x: 0, y: 0 }, 'agent-anna', '41')).status, 201)
})

test('снимки: только действующий и предложенный кусочек, имена и состояния проверяются', async () => {
  const draft = await make({ draft: '34' })
  const [, to] = links(draft.shots)
  const send = async (files: { name: string; data: Buffer }[], url = to) => { const r = await fetch(url, { method: 'PUT', body: zip(files) as any }); return { status: r.status, body: await r.json() as any } }
  assert.equal((await send([{ name: 'deposit.phone.light.png', data: PNG }])).body.saved, 1)
  assert.match((await send([{ name: 'other.phone.light.png', data: PNG }])).body.error, /Состояния: default, deposit, paid/)
  assert.match((await send([{ name: 'paid.phone.light.png', data: Buffer.from('текст') }])).body.error, /не картинка/)
  // ссылка годится только для своего экрана и своей сборки
  assert.equal((await send([{ name: 'default.phone.light.png', data: PNG }], to.replace('screen=34', 'screen=32'))).status, 401)
  assert.equal((await s.call('agent-anna', 'PUT', `/api/views?build=${draft.n}&screen=34`, zip([{ name: 'paid.phone.light.png', data: PNG }]))).status, 403)
  const l = (await s.call('maxim', 'GET', '/api/screens/34')).body.looks
  assert.equal(l.changed, true)
  assert.deepEqual(l.rows.map((r: any) => [r.state, !!r.was, !!r.now]), [['deposit', false, true]])
  // после согласия предложенный снимок становится действующим
  await s.agree('34')
  const n = (await s.call('maxim', 'GET', '/api/screens/34')).body.looks
  assert.deepEqual([n.changed, n.rows[0].state, !!n.rows[0].was], [false, 'deposit', true])
  await s.put('34', { 'screen.tsx': `${piece('34')['screen.tsx']}\n` })
  await s.put('34', { 'screen.tsx': `${piece('34')['screen.tsx']}\n\n` })
  assert.equal((await send([{ name: 'deposit.phone.light.png', data: PNG }])).status, 201)
})

test('агент снимает экран командой с двумя ссылками, без токена', { skip: !chromium }, async () => {
  const draft = await make({ draft: '34' })
  assert.doesNotMatch(draft.shots, /Bearer|plan_/)
  const [from, to] = links(draft.shots)
  const p = spawn(process.execPath, [join(root, 'public/shots.mjs'), from, to, '34', 'default,deposit,paid', '--tablet', '--dark'], { env: process.env })
  let out = ''
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d))
  assert.equal(await new Promise((r) => p.on('exit', r)), 0, out)
  assert.match(out, /снимков отправлено 12/)
  const l = (await s.call('maxim', 'GET', '/api/screens/34')).body.looks
  assert.equal(l.rows.filter((r: any) => r.now).length, 12)
  // у пробного заказа депозит уже есть: default и deposit выглядят одинаково
  assert.equal(new Set(l.rows.filter((r: any) => r.now && r.side === 'phone').map((r: any) => r.now)).size, 4)
})

test('места и снимки восстанавливаются из хаба, очистка их убирает', async () => {
  s.app.hub.writeAll()
  const copy = join(tmp, 'copy')
  cpSync(hub, copy, { recursive: true })
  const db = openDb(':memory:')
  restore(db, copy)
  for (const q of ['SELECT * FROM views ORDER BY piece, state, side, theme', 'SELECT * FROM note_places ORDER BY note_id']) assert.deepEqual(db.prepare(q).all(), s.app.core.db.prepare(q).all())
  const c = s.app.core
  clean(c, c.users.get('maxim')!, '41', true)
  assert.equal((c.db.prepare('SELECT count(*) c FROM note_places').get() as any).c, 1)
})

test('в браузере: указал место, написал, открыл то же состояние из комментария', { skip: !chromium }, async () => {
  const b = await chromium.launch()
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } })
    const [name, value] = s.heads.andrey.cookie.split('=')
    await ctx.addCookies([{ name, value, url: s.base }])
    const page = await ctx.newPage()
    page.setDefaultTimeout(8000)
    const errors: string[] = []
    page.on('pageerror', (e: Error) => errors.push(e.message))
    await page.goto(`${s.base}/#/play/34?state=paid`)
    const f = page.frameLocator('#play iframe')
    await f.getByText('Заказ уже оплачен').waitFor()
    await page.getByRole('button', { name: 'Показать панель' }).click()
    await page.getByRole('button', { name: 'Комментировать' }).click()
    // рамке нужен миг, чтобы включить указание места
    await page.waitForTimeout(300)
    await page.mouse.click(195, 300)
    await page.locator('.pnote textarea').fill('Показать сумму')
    await page.getByRole('button', { name: 'Отправить' }).click()
    await page.getByText('Комментарий записан').waitFor()
    const n = s.app.core.getScreen('34').notes.find((x: any) => x.text === 'Показать сумму')!
    assert.equal(n.place!.state, 'paid')
    assert.ok(Math.abs(n.place!.x - 0.5) < 0.01, String(n.place!.x))
    await page.goto(`${s.base}/#/s/34`)
    await page.getByRole('link', { name: /Место в прототипе/ }).last().click()
    await f.getByText('Заказ уже оплачен').waitFor()
    await page.locator('.pnote').getByText('Показать сумму').waitFor()
    assert.match(page.url(), /#\/play\/34\?state=paid/)
    assert.deepEqual(errors, [])
  } finally { await b.close() }
})
