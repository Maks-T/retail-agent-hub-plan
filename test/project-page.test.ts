import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { applyMove, readMove } from '../src/move.ts'
import { chromium, type Site, withTables } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'ppage-'))
let s: Site, b: any
const errors: string[] = []
const skip = !chromium
before(async () => { s = await withTables(join(tmp, 'hub')); if (!skip) b = await chromium.launch() })
after(async () => { await b?.close(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const open = async (who: string, w: number, height: number, o = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height }, ...o }), [name, value] = s.heads[who].cookie.split('=')
  await ctx.addCookies([{ name, value, url: s.base }])
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000); page.on('pageerror', (e: Error) => errors.push(e.message))
  return page
}
const order = () => s.app.core.plan.view().stages.map((x) => x.title.slice(0, 6)).join()
const shown = (p: any) => p.$$eval('.blk', (l: any[]) => l.map((x) => x.querySelector('b').textContent.replace(/^\d+\. /, '').slice(0, 6)).join())
const id = (t: string) => s.app.core.plan.view().stages.find((x) => x.title === t)!.stage_id
const drag = async (p: any, from: string, to: string, below = false) => {
  await p.locator('#splash').waitFor({ state: 'detached' })
  const at = (t: string) => p.locator(`[data-n="${id(t)}"]`)
  const a = await at(from).locator('.hand').boundingBox(), z = await at(to).boundingBox()
  await p.mouse.move(a.x + 20, a.y + 20); await p.mouse.down(); await p.mouse.move(a.x + 21, a.y + 30, { steps: 3 })
  await p.mouse.move(a.x + 21, below ? z.y + z.height - 6 : z.y + 6, { steps: 12 }); await p.waitForTimeout(200); await p.mouse.up()
}

test('блоков ещё нет: «Проект» показывает прежний план', { skip }, async () => {
  const p = await open('maxim', 1280, 900)
  await p.goto(`${s.base}/#/plan`)
  await p.getByRole('heading', { name: '1. Приоритет 1', exact: true }).waitFor()
  assert.match(p.url(), /#\/project$/)
  applyMove(s.app.core, s.app.core.users.get('maxim')!, readMove(s.app.core))
  await p.locator('.blk').first().waitFor()
  await p.context().close()
})

test('мышь: полоса со сдвигом, «Отменить» ничего не меняет, «Применить» сохраняет', { skip }, async () => {
  const p = await open('maxim', 1280, 1900), was = order(), events = s.app.core.plan.v
  await p.goto(`${s.base}/#/project`)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await drag(p, 'Заказы', 'Документы и движения')
  await p.locator('.applybar').getByText(/«Заказы» раньше на \d+ д.*Запуск прежний/).waitFor()
  assert.notEqual(await shown(p), was)
  assert.deepEqual([order(), s.app.core.plan.v], [was, events])
  await p.getByRole('button', { name: 'Отменить' }).click()
  await p.locator('.applybar').waitFor({ state: 'detached' })
  assert.deepEqual([await shown(p), order(), s.app.core.plan.v], [was, was, events])
  // раньше кассы нельзя: заказ ждёт её
  await drag(p, 'Заказы', 'Журнал действий')
  await p.waitForTimeout(300)
  const got = await shown(p)
  assert.ok(got.indexOf('Заказы') > got.indexOf('Продаж'), got)
  if (await p.locator('.applybar').count()) await p.getByRole('button', { name: 'Отменить' }).click()
  await drag(p, 'Печать этикеток', 'Чат команды')
  await p.getByRole('button', { name: 'Применить' }).click()
  await p.getByText('Порядок сохранён').waitFor()
  assert.ok(order().indexOf('Печать') < order().indexOf('Чат ко'))
  await p.context().close()
})

test('клавиатура: «Выше» и «Поставить после…»; чужая правка снимает перестановку', { skip }, async () => {
  const p = await open('andrey', 1280, 1000)
  await p.goto(`${s.base}/#/project`)
  const more = p.locator(`[data-n="${id('Чат команды')}"]`).getByRole('button', { name: /Действия/ })
  await more.focus(); await p.keyboard.press('Enter')
  await p.getByRole('menuitem', { name: 'Выше' }).click()
  await p.locator('.applybar').waitFor()
  await p.getByRole('button', { name: 'Отменить' }).click()
  await more.click(); await p.getByRole('menuitem', { name: 'Поставить после…' }).click()
  // закрытые зависимостями места выбрать нельзя
  await p.locator('dialog select').selectOption({ label: '3. Журнал действий' })
  await p.getByRole('button', { name: 'Поставить', exact: true }).click()
  await p.locator('.applybar').getByText(/«Чат команды» раньше/).waitFor()
  await s.call('maxim', 'POST', '/api/plan', { ops: [{ op: 'set', stage_id: id('Клиенты'), note: 'x' }] })
  await p.getByText('План изменили, ваша перестановка снята').waitFor()
  assert.equal(await p.locator('.applybar').count(), 0)
  await p.context().close()
})

test('часы и готовность: дата запуска меняется, график показывает исходный план', { skip }, async () => {
  s.app.core.now = () => '2026-12-31T09:00:00.000Z'
  const p = await open('maxim', 1280, 1000)
  await p.goto(`${s.base}/#/project/b-${id('Журнал действий')}`)
  await p.locator('.pfacts').getByText('22 фев').waitFor()
  await p.locator('.pside').getByRole('button', { name: 'Блок готов' }).click()
  await p.locator('dialog [name=ended]').fill('2026-12-29')
  await p.getByRole('button', { name: 'Готов', exact: true }).click()
  await p.locator('.pfacts').getByText('19 фев').waitFor()
  await p.goto(`${s.base}/#/project/b-${id('Продажи и касса точки')}`)
  await p.locator('.phours [name=spent]').fill('20')
  await p.getByRole('button', { name: 'Записать часы' }).click()
  await p.getByText(/вместе с потраченными часами укажите/).waitFor()
  await p.locator('.phours [name=left]').fill('20')
  await p.getByRole('button', { name: 'Записать часы' }).click()
  await p.locator('.blk.on').getByText('50%').waitFor()
  await p.getByRole('link', { name: 'График' }).click()
  await p.locator('.gbase').first().waitFor()
  assert.equal(await p.locator('.gantt .gbar').count(), 12)
  await p.context().close()
})

test('пока вводят часы, чужое событие не стирает набранное и не уводит курсор', { skip }, async () => {
  const p = await open('maxim', 1280, 1000), x = id('Документы и движения')
  await p.goto(`${s.base}/#/project/b-${x}`)
  await p.locator('.phours [name=spent]').fill('7')
  await p.locator('.phours [name=left]').fill('80')
  await s.call('andrey', 'POST', '/api/plan', { ops: [{ op: 'set', stage_id: id('Клиенты'), note: 'чужая правка' }] })
  await p.locator('.blk', { hasText: 'чужая правка' }).or(p.getByText('чужая правка')).first().waitFor({ state: 'attached', timeout: 3000 }).catch(() => {})
  await p.waitForTimeout(900)
  assert.deepEqual([await p.locator('.phours [name=spent]').inputValue(), await p.locator('.phours [name=left]').inputValue(), await p.evaluate(() => (document.activeElement as any).name)], ['7', '80', 'left'])
  await p.getByRole('button', { name: 'Записать часы' }).click()
  await p.locator('.blk.on').getByText('8%').waitFor()
  assert.equal(s.app.core.plan.project.row(x)!.left, 80)
  await s.call('maxim', 'POST', '/api/plan', { ops: [{ op: 'set', stage_id: x, spent: null, left: null }] })
  await p.context().close()
})

test('заказчик на телефоне: замки до запуска, палец двигает блоки «после запуска»', { skip }, async () => {
  const p = await open('vitaly', 390, 844, { hasTouch: true, isMobile: true })
  await p.goto(`${s.base}/#/project`)
  await p.locator('#splash').waitFor({ state: 'detached' })
  assert.deepEqual([await p.locator('.hand.lock').count(), await p.locator('.hand:not(.lock)[title]').count()], [13, 5])
  const at = (t: string) => p.locator(`[data-n="${id(t)}"]`)
  await at('Аналитика и отчёты').scrollIntoViewIfNeeded()
  await at('ИИ для клиентов и сотрудников').evaluate((e: any) => e.scrollIntoView({ block: 'start' }))
  await p.waitForTimeout(200)
  const a = await at('Аналитика и отчёты').locator('.hand').boundingBox(), z = await at('ИИ для клиентов и сотрудников').boundingBox()
  const c = await p.context().newCDPSession(p), touch = (type: string, y: number) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: a!.x + 20, y }] })
  await touch('touchStart', a!.y + 20)
  for (let i = 1; i <= 14; i++) { await touch('touchMove', a!.y + 20 + ((z!.y + 70 - a!.y - 20) * i) / 14); await p.waitForTimeout(20) }
  await p.waitForTimeout(200); await touch('touchEnd', 0)
  await p.locator('.applybar').waitFor()
  await p.getByRole('button', { name: 'Применить' }).click()
  await p.getByText('Порядок сохранён').waitFor()
  assert.ok(order().indexOf('Аналит') < order().indexOf('ИИ для'))
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await p.goto(`${s.base}/#/project/graph`)
  await p.locator('.glist button').first().waitFor()
  assert.equal(await p.locator('.gantt').isVisible(), false)
  await p.context().close()
})

test('доска: фильтр по блоку; архивный приоритет открывает архив', { skip }, async () => {
  const p = await open('maxim', 1280, 900)
  for (const x of ['24', '34']) { const e = s.app.core.getScreen(x).proposal!; for (const u of ['vitaly', 'andrey', 'maxim']) s.app.core.vote(s.app.core.users.get(u)!, e.id, 'yes') }
  await p.goto(`${s.base}/#/project/board`)
  await p.locator('.bcard').nth(1).waitFor()
  await p.locator('.boardfilter select').selectOption(String(id('Заказы')))
  assert.equal(await p.locator('.bcard').count(), 1)
  await p.goto(`${s.base}/#/plan/${s.app.core.plan.archive()[0].stage_id}`)
  await p.getByText(/в архиве плана/).waitFor()
  assert.equal(await p.locator('#at-archive[open]').count(), 1)
  assert.deepEqual(errors, [])
  await p.context().close()
})
