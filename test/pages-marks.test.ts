// Отметки, путь по процессу и решения в браузере: то же, что проверяли на прежних страницах.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { readSchemes } from '../src/penpot.ts'
import { browser, drag, narrow, skip } from './browser.ts'
import { penpot, process1 } from './penpot.ts'
import { builder, piece, type Site, site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'pmarks-')), P = encodeURIComponent('П1')
let s: Site, service: any, b: Awaited<ReturnType<typeof browser>>
before(async () => {
  service = await builder(join(tmp, 'b.sock')); s = await site(join(tmp, 'hub'), join(tmp, 'plan.db'), { buildSocket: join(tmp, 'b.sock') })
  await s.fill(); s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes); await s.call('maxim', 'POST', '/api/builds', { quiet: true })
  if (!skip) b = await browser(s)
})
after(async () => { if (process.env.SHOTS) await b?.shots(process.env.SHOTS); await b?.b.close(); service.kill(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const wipe = () => { for (const t of ['notes', 'mentions', 'scheme_places', 'scheme_shapes', 'note_places', 'area_places', 'wide_places', 'arrow_places']) s.app.core.db.exec(`DELETE FROM ${t}`) }
const tool = (p: any, name: string) => p.getByRole('toolbar', { name: 'Инструменты' }).getByRole('button', { name: new RegExp(`^${name}`) }).click()
const form = (p: any) => p.getByRole('group', { name: 'Новая отметка' }), field = (p: any) => form(p).locator('textarea'), send = (p: any) => form(p).getByRole('button', { name: 'Отправить' }).click()
const frame = async (p: any) => { const f = p.frameLocator('iframe'); await f.locator('main, button').first().waitFor(); const r = await p.locator('iframe').boundingBox(); return { f, r } }
const notes = (id: string) => s.app.core.getScreen(id).notes.filter((n) => !n.parent_id && n.text)

for (const [who, w] of [['maxim', 1280], ['vitaly', 1280], ['vitaly', 820], ['maxim', 390]] as [string, number][]) test(`прототип: точка, область и стрелка: ${who}, ${w}`, { skip }, async () => {
  wipe()
  const p = await b.open(who, w, `/p/${P}/proto/34`), { r } = await frame(p), at = (x: number, y: number) => [r.x + r.width * x, r.y + r.height * y]
  for (const [name, text] of [['Точка', 'точка'], ['Область', 'область'], ['Стрелка', 'стрелка']]) {
    await tool(p, name)
    if (name === 'Точка') await p.mouse.click(...(at(.3, .3) as [number, number])); else await drag(p, at(.2, .25), at(.7, .45))
    await field(p).fill(`Моя ${text}`); await send(p); await p.locator(`button[aria-label*=": Моя ${text}"]`).first().waitFor({ state: 'attached' })
    if (w < 1024) { await p.keyboard.press('Escape'); await p.waitForTimeout(350) }
  }
  const [a, c, d] = notes('34').map((n) => n.place!)
  assert.ok(Math.abs(a.x - .3) < .03, String(a.x)); assert.ok(c.w! > .3 && c.h! > 0); assert.ok(d.to && d.to.x > d.x)
  await narrow(p); b.clean(); await p.context().close()
})
test('передумать: Esc и «Отмена» ничего не пишут, набранный текст ждёт', { skip }, async () => {
  wipe()
  const p = await b.open('maxim', 1280, `/p/${P}/proto/34`), { r } = await frame(p)
  await tool(p, 'Точка'); await p.keyboard.press('Escape'); assert.equal(await p.getByText('Нажмите на место').count(), 0)
  const put = async () => { await tool(p, 'Точка'); await p.mouse.click(r.x + 90, r.y + 200); await field(p).waitFor() }
  await put(); await field(p).fill('Не дописал'); await form(p).getByRole('button', { name: 'Отмена' }).click()
  await put(); assert.equal(await field(p).inputValue(), 'Не дописал')
  assert.equal(notes('34').length, 0); await p.context().close()
})
test('свою отметку можно перетащить и отменить, удалить и вернуть', { skip }, async () => {
  wipe()
  const n = (await s.call('vitaly', 'POST', '/api/screens/34/notes', { text: 'Подвинь', place: { build: 1, state: 'default', x: .3, y: .2 } })).body
  assert.ok(n.note_id, JSON.stringify(n))
  const p = await b.open('vitaly', 1280, `/p/${P}/proto/34`), pin = p.getByRole('button', { name: /^Отметка \d+: Подвинь/ }); await frame(p); await pin.waitFor()
  const q = await pin.boundingBox(); await drag(p, [q.x + 14, q.y + 14], [q.x + 114, q.y + 64]); await p.waitForTimeout(500)
  const moved = notes('34')[0].place!; assert.ok(moved.x > .45, String(moved.x))
  await p.getByRole('button', { name: /^Отменить: перенос/ }).click(); await p.waitForTimeout(500); assert.ok(Math.abs(notes('34')[0].place!.x - .3) < .02)
  await pin.click(); await p.getByRole('button', { name: 'Действия с сообщением' }).first().click(); await p.getByRole('menuitem', { name: 'Удалить' }).click()
  const yes = p.getByRole('dialog').getByRole('button', { name: 'Удалить' }); await p.waitForTimeout(300); if (await yes.count()) await yes.click().catch(() => {})
  await pin.waitFor({ state: 'detached' }); await p.getByRole('button', { name: 'Вернуть', exact: true }).first().click(); await pin.waitFor()
  b.clean(); await p.context().close()
})
test('один пишет, другой отвечает: текст цел, ветка обновилась', { skip }, async () => {
  wipe()
  const n = (await s.call('vitaly', 'POST', '/api/screens/34/notes', { text: 'Вопрос' })).body, p = await b.open('maxim', 1280, `/s/34?panel=talk&note=${n.note_id}`)
  await p.getByRole('button', { name: 'Ответить' }).first().click(); await p.locator('textarea:visible').first().fill('Пишу долго')
  await s.call('andrey', 'POST', '/api/screens/34/notes', { text: 'Ответ менеджера', reply_to: n.note_id }); await p.getByText('Ответ менеджера').first().waitFor()
  assert.ok(await p.locator('textarea').evaluateAll((l: any[]) => l.some((x) => x.value === 'Пишу долго')))
  await p.context().close()
})
test('схема: область и стрелка ложатся в координаты листа, шаг открывается, отметка едет со схемой', { skip }, async () => {
  wipe()
  const p = await b.open('vitaly', 1280, `/p/${P}/scheme`), step = p.getByRole('button', { name: /Выдача и оплата/ }).first(); await step.waitFor()
  const q = await step.boundingBox(); await tool(p, 'Область'); await drag(p, [q.x + 8, q.y + 8], [q.x + q.width - 8, q.y + q.height - 8]); await field(p).fill('О шаге'); await send(p)
  const pin = p.getByRole('button', { name: /^Отметка \d+: О шаге/ }); await pin.waitFor()
  const n = s.app.core.getScreen('общие').notes.find((x) => x.text === 'О шаге')!, node = s.app.processes.raw('П1').sheets[0].nodes.find((x) => x.title === 'Выдача и оплата')!
  assert.deepEqual([n.scheme!.title, n.scheme!.kind], ['Выдача и оплата', 'area']); assert.ok(n.scheme!.x! >= node.x && n.scheme!.x! < node.x + 30)
  const was = await pin.boundingBox(); await p.getByRole('button', { name: 'Ближе' }).click(); await p.waitForTimeout(200); assert.notDeepEqual(await pin.boundingBox(), was)
  await p.goto(`${s.base}/#/news`); await p.goto(`${s.base}/#/schemes/${P}/note-${n.id}`); await p.getByText('О шаге').first().waitFor(); assert.match(decodeURIComponent(p.url()), /\/p\/П1\/scheme\?note=/)
  b.clean(); await p.context().close()
})
test('путь по процессу: «Вы здесь» идёт за прототипом, ссылка на место открывает экран и состояние', { skip }, async () => {
  wipe()
  const p = await b.open('maxim', 1440, `/p/${P}/proto/32`), { f } = await frame(p)
  await p.getByText(/Вы здесь/).first().waitFor()
  await f.getByRole('button', { name: /№101/ }).click(); await p.waitForURL(/proto\/34/); await p.getByRole('heading', { name: /№34\. Выдача/ }).first().waitFor()
  const r = (await s.call('maxim', 'POST', '/api/screens/34/notes', { text: 'Про депозит', place: { build: 1, state: 'deposit', x: .5, y: .3 } })).body
  await p.goto(`${s.base}/#/news`); await p.goto(`${s.base}/#/s/34?state=deposit&panel=talk&note=${r.note_id}`); await f.getByText('Депозит 100 BYN').first().waitFor(); await p.getByText('Про депозит').first().waitFor()
  // старый адрес прототипа открывает то же место
  await p.goto(`${s.base}/#/play/34?state=paid`); await f.getByText('Заказ уже оплачен').first().waitFor()
  b.clean(); await p.context().close()
})
test('решает один: «Принять, дальше», весь процесс, экран с вопросом остаётся; заказчик только отмечает', { skip }, async () => {
  await s.call('maxim', 'POST', '/api/screens/129/editions', { base_n: await s.latest('129'), spec: { ask: ['Какая оплата первой?'] }, why: 'вопрос' })
  const v = await b.open('vitaly', 1280, `/p/${P}/proto/32`); await v.getByRole('button', { name: 'Всё хорошо' }).first().click(); await v.waitForTimeout(400); assert.equal(s.app.core.getScreen('32').actual, null); await v.context().close()
  const p = await b.open('andrey', 1280, `/p/${P}/proto/32`); await p.getByRole('button', { name: 'Принять, дальше' }).click(); await p.waitForURL(/proto\/34/); assert.ok(s.app.core.getScreen('32').actual)
  await p.getByRole('button', { name: 'Принять весь процесс' }).click(); await p.getByRole('button', { name: 'Принять весь', exact: true }).click(); await p.waitForTimeout(700)
  assert.ok(s.app.core.getScreen('34').actual); assert.equal(s.app.core.getScreen('129').actual, null)
  await p.context().close()
})
test('телефон: прототип во весь экран, ТЗ снизу, ничего не шире окна', { skip }, async () => {
  const p = await b.open('vitaly', 390, `/p/${P}/proto/34`), { r } = await frame(p); assert.ok(r.width >= 340, String(r.width))
  await p.getByRole('button', { name: /^ТЗ/ }).first().click(); await p.getByRole('dialog').getByText(/№34/).first().waitFor(); await narrow(p)
  for (const x of ['/', '/waits', '/talk', '/news', '/project', '/parts', '/demo', '/base', '/settings', '/screens?all=1', '/kit', '/profile']) { await p.goto(`${s.base}/#${x}`); await p.waitForTimeout(250); await narrow(p) }
  b.clean(); await p.context().close()
})
test('экрана ещё нет: прототип так и пишет; из прототипа наружу ничего не уходит', { skip }, async () => {
  const p = await b.open('maxim', 1280, '/app/41'), f = p.frameLocator('iframe'), out: string[] = []; p.on('requestfinished', (r: any) => { if (!r.url().startsWith(s.base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) out.push(r.url()) })
  await f.getByText('Экран №41 пока не готов').waitFor(); await p.waitForTimeout(1500); await f.getByText('Экран №41 пока не готов').waitFor()
  const inner = p.frames().find((x: any) => x.url().includes('/builds/'))!
  const tried = await inner.evaluate(async () => { const l: string[] = []; try { await fetch('https://example.com/x'); l.push('fetch') } catch {} try { void parent.document.title; l.push('parent') } catch {} try { const i = new Image(); await new Promise((ok, no) => { i.onload = ok; i.onerror = no; i.src = 'https://example.com/x.png' }); l.push('img') } catch {} try { localStorage.getItem('x'); document.cookie.length && l.push('cookie') } catch {} return l })
  assert.deepEqual([tried, out], [[], []]); void piece; await p.context().close()
})
test('службы сборки нет: страница объясняет, схема и обсуждение работают', { skip }, async () => {
  const two = await site(join(tmp, 'hub2')); await two.fill(); two.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes)
  const c = await browser(two)
  try { const p = await c.open('vitaly', 1280, `/p/${P}/proto`); await p.getByText(/Служба сборки не отвечает|Прототип ещё не собран/).waitFor(); await p.goto(`${two.base}/#/p/${P}/scheme`); await p.getByRole('button', { name: /Выдача и оплата/ }).first().waitFor(); c.clean() } finally { await c.b.close(); two.app.server.closeAllConnections(); await two.app.close() }
})

test('значок отметки в обсуждении: тот же номер, нажали и видим место на нужном виде', { skip }, async () => {
  const add = (text: string, place?: object) => s.app.core.addNote(s.app.core.users.get('vitaly')!, '34', text, [], null, undefined, undefined, undefined, undefined, place ? { build: 1, state: 'default', x: .3, y: .6, ...place } as any : null).note_id
  const id = add('Место на планшете', { side: 'tablet', w: .3, h: .1 }); add('Без места')
  const p = await b.open('maxim', 1280, `/p/${P}/proto/34?panel=talk`); await frame(p); const icon = p.getByRole('link', { name: 'Показать на экране: область, планшет' }), pin = p.getByRole('button', { name: new RegExp(`^Отметка ${id}:`) })
  await icon.waitFor(); assert.equal(await icon.innerText(), String(id)); assert.equal(await pin.count(), 0); await icon.click(); await pin.waitFor(); assert.match(p.url(), new RegExp(`note=${id}`))
})

test('отметка помнит открытое окно и версию прототипа', { skip }, async () => {
  const k = s.app.core, me = k.users.get('vitaly')!, place = (v: any) => s.app.builds.place(v, '34'), at = { build: s.app.builds.last()!.n, state: 'default', x: .3, y: .5 }, view = { layer: 'Окно', sign: 'abc', steps: [{ t: 'Открыть', n: 0 }] }
  for (const bad of [{ layer: 1 }, { ...view, sign: 'x'.repeat(21) }, { ...view, steps: [{ t: '', n: 0 }] }, { ...view, steps: [{ t: 'a', n: -1 }] }, { ...view, steps: Array(21).fill({ t: 'a', n: 0 }) }]) assert.throws(() => place({ ...at, view: bad }), /place.view/)
  const id = k.addNote(me, '34', 'В окне', [], null, undefined, undefined, undefined, undefined, place({ ...at, view: { ...view, extra: 'x' } })).note_id
  assert.deepEqual(k.placeOf(id)!.view, view)
  // подвинули: окно прежнее. Убрали с экрана: и его не осталось
  k.movePlace(me, id, place({ ...at, x: .6 })); assert.deepEqual([k.placeOf(id)!.x, k.placeOf(id)!.view], [.6, view]); k.movePlace(me, id, null); assert.equal(k.placeOf(id), null); assert.equal(k.db.prepare('SELECT count(*) c FROM note_views WHERE note_id = ?').get(id)!.c, 0)
  assert.equal(s.app.builds.moved('34', at.build), null); assert.equal(s.app.builds.moved('34', 99_999), null)
})
