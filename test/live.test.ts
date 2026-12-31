import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { penpot, process1 } from './penpot.ts'
import { readSchemes } from '../src/penpot.ts'
import { builder, chromium, PNG, root, site, type Site } from './pieces.ts'

// живой экран в карточке, картинки экранов и блоки «после запуска»
const tmp = mkdtempSync(join(tmpdir(), 'live-')), socket = join(tmp, 'b.sock'), skip = !chromium, errors: string[] = []
let s: Site, service: any, b: any
const me = (id = 'maxim') => s.app.core.users.get(id)!
before(async () => {
  service = await builder(socket)
  s = await site(join(tmp, 'hub'), join(tmp, 'plan.db'), { buildSocket: socket })
  await s.fill()
  const pic = await s.call('maxim', 'PUT', '/api/files?name=old.png', PNG)
  for (const id of ['34', '41']) await s.call('maxim', 'POST', `/api/screens/${id}/editions`, { base_n: await s.latest(id), phone_sha: pic.body.sha, spec: { goal: `Цель ${id}` }, why: 'снимок' })
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes)
  if (!skip) b = await chromium.launch()
})
after(async () => { await b?.close(); service.kill(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const open = async (who: string, w: number, height: number, o = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height }, ...o }), [name, value] = s.heads[who].cookie.split('=')
  await ctx.addCookies([{ name, value, url: s.base }])
  const p = await ctx.newPage()
  p.setDefaultTimeout(9000); p.on('pageerror', (e: Error) => errors.push(e.message))
  return p
}
const win = (p: any, i: number) => p.frameLocator('.livelayer iframe').nth(i)

test('блок «до запуска» не зависит от блока «после запуска»; прежнее нарушение план не запирает', () => {
  const c = s.app.core, plan = c.plan, id = (t: string) => plan.view().stages.find((x) => x.title === t)!.stage_id
  plan.update(me(), [{ op: 'add', title: 'ИИ', key: 'ai', gives: 'x', launch: false }, { op: 'add', title: 'Касса', key: 'till', gives: 'x', launch: true }] as any)
  assert.throws(() => plan.update(me(), [{ op: 'set', stage_id: id('Касса'), depends: [id('ИИ')] }] as any), /«Касса» нужен до запуска, а «ИИ» после запуска/)
  plan.update(me(), [{ op: 'set', stage_id: id('ИИ'), launch: true }, { op: 'set', stage_id: id('Касса'), depends: [id('ИИ')] }] as any)
  assert.throws(() => plan.update(me(), [{ op: 'set', stage_id: id('ИИ'), launch: false }] as any), /перенесите «ИИ» до запуска или уберите зависимость/)
  // такое сочетание уже лежит в базе: другие правки проходят
  c.db.prepare('UPDATE blocks SET launch = 0 WHERE stage_id = ?').run(id('ИИ'))
  plan.update(me(), [{ op: 'set', stage_id: id('Касса'), gives: 'Деньги' }] as any)
  plan.update(me(), [{ op: 'set', stage_id: id('Касса'), depends: [] }] as any)
})

test('карточка: два связанных окна вместо снимков, «Как было» закрыто, уход на другой экран', { skip }, async () => {
  const p = await open('maxim', 1440, 1000)
  await p.goto(`${s.base}/#/s/34`)
  await win(p, 0).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await win(p, 1).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  assert.deepEqual(await p.locator('.livepair figcaption').allInnerTexts(), ['Телефон', 'Планшет'])
  // рамки стоят точно на своих местах и нужной ширины внутри
  const at = await p.evaluate(() => [...document.querySelectorAll('.livebox')].map((x, i) => { const a = x.getBoundingClientRect(), l = document.querySelectorAll('.livelayer')[i], c = l.getBoundingClientRect(); return [Math.abs(a.left - c.left) < 2, Math.abs(a.top - c.top) < 2, Math.abs(a.width - c.width) < 2, (l.firstChild as any).clientWidth] }))
  assert.deepEqual(at, [[true, true, true, 390], [true, true, true, 820]])
  assert.equal(await p.locator('#at-shots').isVisible(), false)
  assert.equal(await p.getByText('Посмотреть предложение').count() + await p.getByText('Предложить снимок').count(), 0)
  // состояние меняется сразу в обоих
  await p.getByLabel('Состояние экрана').selectOption({ index: 1 })
  await win(p, 0).getByText('Депозит 100 BYN').waitFor(); await win(p, 1).getByText('Депозит 100 BYN').waitFor()
  // живое обновление страницы рамки не перезагружает
  await win(p, 0).locator('body').evaluate((e: any) => { e.dataset.kept = '1' })
  await s.call('andrey', 'POST', '/api/screens/34/notes', { text: 'Чужое событие' })
  await p.getByText('Чужое событие').waitFor()
  assert.equal(await win(p, 0).locator('body').getAttribute('data-kept'), '1')
  // ушли внутри экрана: карточка та же, сказано, где мы
  await win(p, 0).getByRole('button', { name: 'Способ оплаты' }).click()
  await p.getByText(/^Вы на №129/).waitFor()
  await p.getByRole('link', { name: 'Открыть карточку №129' }).waitFor()
  await win(p, 1).getByRole('heading', { name: 'Выдача заказа' }).waitFor({ state: 'detached' })
  await p.getByRole('button', { name: 'Вернуться к №34' }).click()
  await win(p, 0).getByRole('heading', { name: 'Выдача заказа' }).waitFor(); await win(p, 1).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await p.getByRole('link', { name: 'Показать в процессе П1' }).waitFor()
  await p.getByRole('button', { name: 'Как было' }).click()
  await p.locator('#at-shots').getByText('Снимки прежнего прототипа').waitFor()
  await p.context().close()
})

test('карточка: место на живом экране попадает в комментарий, Esc отменяет', { skip }, async () => {
  const p = await open('vitaly', 1440, 1000)
  await p.goto(`${s.base}/#/s/34`)
  await win(p, 1).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await p.getByRole('button', { name: 'Отметить место' }).first().click()
  await p.keyboard.press('Escape')
  assert.equal(await p.getByRole('button', { name: 'Отметить место' }).first().getAttribute('aria-pressed'), 'false')
  await p.getByRole('button', { name: 'Отметить место' }).first().click()
  const r = await p.locator('.livelayer').nth(1).boundingBox()
  await p.waitForTimeout(150)
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 3)
  await p.getByText('Место на живом экране, планшет').waitFor()
  await p.locator('[data-draft="note:34"]').fill('Поле мелкое')
  await p.locator('#at-talk').getByRole('button', { name: 'Отправить' }).last().click()
  await p.locator('.bubble', { hasText: 'Поле мелкое' }).waitFor()
  const n = s.app.core.getScreen('34').notes.find((x) => x.text === 'Поле мелкое')!
  assert.deepEqual([n.place!.side, n.place!.state, Math.round(n.place!.x * 10) / 10], ['tablet', 'default', 0.5])
  await p.context().close()
})

test('экран без кусочка: старый снимок и пометка; узкое окно и телефон', { skip }, async () => {
  const p = await open('maxim', 1000, 900)
  await p.goto(`${s.base}/#/s/41`)
  await p.getByText('В новом прототипе ещё не сделан, показан старый снимок').waitFor()
  assert.equal(await p.locator('.livelayer').count(), 0)
  await p.goto(`${s.base}/#/s/34`)
  await win(p, 0).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  assert.equal(await p.locator('.livelayer:visible').count(), 1)
  await p.getByRole('button', { name: 'Планшет', exact: true }).click()
  await p.waitForFunction(() => [...document.querySelectorAll('.livelayer')].some((x: any) => !x.hidden && x.firstChild.clientWidth === 820))
  assert.equal(await p.locator('.livelayer:visible').count(), 1)
  await p.context().close()
  const m = await open('maxim', 390, 844, { hasTouch: true, isMobile: true })
  await m.goto(`${s.base}/#/s/34`)
  await m.getByRole('link', { name: 'Открыть живой экран №34' }).tap()
  await m.frameLocator('#play iframe').getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await m.locator('.ppull').tap(); await m.getByRole('link', { name: 'Закрыть прототип' }).tap()
  await m.getByRole('heading', { name: '№34. Выдача и оплата' }).waitFor()
  assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await m.context().close()
})

test('«Все экраны»: есть в прототипе и ещё не сделан; картинки новых экранов снимает команда', { skip }, async () => {
  const p = await open('maxim', 1280, 900)
  await p.goto(`${s.base}/#/screens/f-made`)
  await p.locator('.card').first().waitFor()
  assert.equal(await p.locator('.card').count(), 3)
  await p.locator('.card', { hasText: 'Выдача и оплата' }).getByText('Новый экран').waitFor()
  await p.getByRole('button', { name: /^Ещё не сделан/ }).click()
  assert.deepEqual(await p.locator('.card .oldpic').allInnerTexts(), ['Старый'])
  const n = s.app.builds.last()!.n, r = await s.call('maxim', 'GET', `/api/builds/${n}/shots`)
  assert.match(r.body.command, /--covers 32:\w+,34:default,129:\w+$/)
  const args = [...r.body.command.matchAll(/'([^']+)'/g)].map((x: any) => x[1])
  // отдельным процессом сервер теста не ответил бы: он в этом же потоке
  const out = await new Promise<string>((ok) => { let t = ''; const c = spawn(process.execPath, [join(root, 'public/shots.mjs'), ...args, '--covers', r.body.command.split('--covers ')[1]]); c.stdout.on('data', (d) => (t += d)); c.stderr.on('data', (d) => (t += d)); c.on('exit', () => ok(t)) })
  assert.match(out, /Картинок отправлено: 3/)
  const l = (await s.call('maxim', 'GET', '/api/screens')).body
  assert.ok(l.filter((x: any) => x.piece).every((x: any) => x.cover)); assert.equal(l.find((x: any) => x.id === '41').piece, false)
  assert.equal((await s.call('agent-maxim', 'GET', '/api/screens')).body[0].cover, undefined)
  assert.equal((await s.call('maxim', 'GET', `/api/builds/${n}/shots`)).body.command, 'Снимки есть у всех экранов этой сборки')
  await p.goto(`${s.base}/#/screens/f-all`)
  await p.locator('.card', { hasText: 'Выдача и оплата' }).locator('.thumb img').waitFor()
  assert.deepEqual(errors, [])
  await p.context().close()
})
