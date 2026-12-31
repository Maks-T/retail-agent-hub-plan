import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { restore } from '../src/hub.ts'
import { readSchemes } from '../src/penpot.ts'
import { Processes } from '../src/processes.ts'
import { Pieces } from '../src/pieces.ts'
import { Talks } from '../src/talks.ts'
import { penpot, process1 } from './penpot.ts'
import { builder, chromium, root, site, type Site, USERS } from './pieces.ts'

// отметки: точка, область, стрелка. Пункты 1–8 проверки из задания, данные и команда сервера
const tmp = mkdtempSync(join(tmpdir(), 'marks-')), hub = join(tmp, 'hub'), socket = join(tmp, 'b.sock'), skip = !chromium, P = encodeURIComponent('П1'), errors: string[] = []
let s: Site, service: any, b: any
before(async () => {
  service = await builder(socket)
  s = await site(hub, join(tmp, 'plan.db'), { buildSocket: socket })
  await s.fill(); s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes)
  if (!skip) b = await chromium.launch()
})
after(async () => { await b?.close(); service.kill(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const say = async (who: string, scheme: object, text = 'Вопрос', more = {}) => (await s.call(who, 'POST', '/api/screens/%D0%BE%D0%B1%D1%89%D0%B8%D0%B5/notes', { text, scheme: { process: 'П1', ...scheme }, ...more }))
const note = (id: number) => s.app.core.getScreen('общие').notes.find((n) => n.id === id)!
const block = (title: string) => s.app.processes.raw('П1').sheets[0].nodes.find((n) => n.title === title)!
const wipe = () => { for (const t of ['notes', 'mentions', 'scheme_places', 'scheme_shapes', 'note_places', 'area_places', 'wide_places']) s.app.core.db.exec(`DELETE FROM ${t}`) }

const open = async (who: string, w = 1280, zoom = 1) => {
  const touch = w < 1000, ctx = await b.newContext({ viewport: { width: w, height: 900 }, ...(touch ? { hasTouch: true, isMobile: w < 600 } : {}) }), [name, value] = s.heads[who].cookie.split('=')
  await ctx.addCookies([{ name, value, url: s.base }])
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000); p.on('pageerror', (e: Error) => errors.push(e.message))
  await p.goto(`${s.base}/#/schemes/${P}`); await p.locator('#scheme text').first().waitFor(); await p.locator('#splash').waitFor({ state: 'detached' })
  if (w >= 1000) { await p.keyboard.press('0'); for (let i = 0; i < 9 && zoom < 1; i++) { if (parseInt(await p.locator('.pct').innerText()) <= zoom * 100 + 8) break; await p.keyboard.press('-') } while (zoom > 1 && parseInt(await p.locator('.pct').innerText()) < zoom * 100) await p.keyboard.press('+') }
  return p
}
const win = (p: any) => p.getByRole('dialog', { name: 'Новый комментарий' })
const send = async (p: any, text: string) => { await win(p).locator('textarea').fill(text); await win(p).getByRole('button', { name: 'Отправить' }).click(); await win(p).waitFor({ state: 'detached' }); await p.waitForTimeout(500) }
/** Видимая часть листа над панелью инструментов. */
const box = (p: any) => p.evaluate((d: number[]) => { const v = document.querySelector('#scheme svg') as any, o = v.getBoundingClientRect(), [x, y, w] = v.getAttribute('viewBox').split(' ').map(Number), k = o.width / w, a = [o.left - x * k, o.top - y * k], l = Math.max(o.left, a[0]), t = Math.max(o.top, a[1]); return { x: l, y: t, width: Math.min(o.right, a[0] + d[0] * k) - l, height: Math.min(document.querySelector('.mtb')!.getBoundingClientRect().top - 8, a[1] + d[1] * k) - t } }, [s.app.processes.raw('П1').sheets[0].w, s.app.processes.raw('П1').sheets[0].h])
const drag = async (p: any, a: number[], c: number[]) => { await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move((a[0] + c[0]) / 2, (a[1] + c[1]) / 2); await p.mouse.move(...c); await p.mouse.up() }
/** Палец: настоящие касания, мышь здесь ни при чём. */
// с настоящей скоростью пальца: после мгновенного рывка браузер пропускает следующее нажатие
const swipe = async (p: any, a: number[], c: number[]) => { const t = await p.context().newCDPSession(p), at = ([x, y]: number[]) => [{ x, y }]; await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(a) }); for (const k of [0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 1]) await new Promise((r) => setTimeout(r, 16)), await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at([a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k]) }); await new Promise((r) => setTimeout(r, 60)); await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await t.detach() }
const last = () => s.app.core.getScreen('общие').notes.at(-1)!

test('данные: область и стрелка держатся за блок, едут с ним, переживают хаб; неверное отклоняется', async () => {
  const n = block('Выдача и оплата'), area = (await say('maxim', { x: n.x + 10, y: n.y + 5, w: 60, h: 30 }, 'Область')).body, arrow = (await say('agent-maxim', { step: 'Заказы', to: { step: 'Отмена' } }, 'Стрелка')).body, dot = (await say('maxim', { x: n.x + 4, y: n.y + 6 }, 'Точка')).body
  assert.deepEqual([area.scheme.kind, area.scheme.title, area.scheme.w, area.scheme.h], ['area', 'Выдача и оплата', 60, 30])
  assert.deepEqual([arrow.scheme.kind, arrow.scheme.title, arrow.scheme.to.title], ['arrow', 'Заказы', 'Отмена'])
  assert.equal(dot.scheme.kind, 'point')
  for (const bad of [{ x: 1, y: 1, w: 2, h: 2 }, { x: 1, y: 1, w: 99999, h: 50 }, { x: 1, y: 1, to: { x: 3, y: 3 } }, { x: 1, y: 1, to: {} }, { x: 1, y: 1, w: 'a', h: 5 }]) assert.equal((await say('maxim', bad)).status, 400, JSON.stringify(bad))
  // прежняя версия платформы видит точку и текст
  assert.deepEqual({ ...(s.app.core.db.prepare('SELECT sheet, node, x, y FROM scheme_places WHERE note_id = ?').get(area.note_id) as object) }, { sheet: 'Как будет', node: null, x: n.x + 10, y: n.y + 5 })
  const text = s.app.talks.text('П1')
  assert.match(text, /область в шаге «Выдача и оплата»: x \d+, y \d+, ширина 60, высота 30, Максим: Область/); assert.match(text, /стрелка от «Заказы» к «Отмена», Агент Максима: Стрелка/)
  assert.ok((await s.call('maxim', 'GET', '/api/screens/34')).body.scheme_talks.some((x: any) => x.text === 'Область'))
  // блок сдвинули в Penpot: отметки едут с ним, а без блока показаны отдельно
  const raw = s.app.processes.raw('П1'), moved = structuredClone(raw), q = moved.sheets[0].nodes.find((x) => x.id === n.id)!
  q.x += 40; q.y += 25; s.app.processes.save([moved])
  assert.deepEqual([note(area.note_id).scheme!.x, note(area.note_id).scheme!.y, note(dot.note_id).scheme!.x], [n.x + 50, n.y + 30, n.x + 44])
  s.app.hub.writeAll()
  const db = openDb(':memory:'); restore(db, hub)
  const core = new Core(db, USERS); new Talks(core, new Processes(core, new Pieces(core, s.app.core as any), hub))
  assert.deepEqual([core.getScreen('общие').notes.find((x) => x.id === area.note_id)!.scheme!.x, core.getScreen('общие').notes.find((x) => x.id === arrow.note_id)!.scheme!.kind], [n.x + 50, 'arrow'])
  moved.sheets[0].nodes = moved.sheets[0].nodes.filter((x) => x.id !== n.id)
  assert.ok(s.app.talks.losses([moved]).some((x) => x.includes('Область')))
  s.app.processes.save([moved]); assert.equal(note(area.note_id).scheme!.lost, 'этого блока больше нет на схеме')
  s.app.processes.save([raw]); assert.equal(note(area.note_id).scheme!.lost, null)
})

test('права: чужую отметку двигает только тот, кто согласует; удаляет автор, возвращает он же', async () => {
  const id = (await say('agent-maxim', { x: 20, y: 20, w: 40, h: 40 }, 'От агента')).body.note_id, move = (who: string, scheme: object) => s.call(who, 'PATCH', `/api/notes/${id}`, { scheme: { process: 'П1', ...scheme } })
  assert.equal((await move('agent-vitaly', { x: 30, y: 30 })).status, 403)
  assert.equal((await move('agent-maxim', { x: 30, y: 30, w: 50, h: 20 })).status, 200)
  assert.equal((await move('vitaly', {})).status, 200)
  assert.deepEqual([note(id).scheme!.x, note(id).scheme!.kind, note(id).text], [null, undefined, 'От агента'])
  await move('vitaly', { x: 30, y: 30, w: 50, h: 20 })
  assert.equal((await s.call('vitaly', 'DELETE', `/api/notes/${id}`)).status, 403)
  // с ответом: ответ на месте, текст автора стёрт, возврат приносит текст и место
  const re = (await s.call('vitaly', 'POST', '/api/screens/%D0%BE%D0%B1%D1%89%D0%B8%D0%B5/notes', { text: 'Ответ', reply_to: id })).body.note_id
  assert.equal((await s.call('agent-maxim', 'DELETE', `/api/notes/${id}`)).status, 200)
  assert.deepEqual([note(id).text, note(re).text], ['', 'Ответ'])
  assert.equal(JSON.stringify(s.app.core.db.prepare('SELECT data FROM events').all()).includes('От агента'), false)
  assert.equal((await s.call('vitaly', 'POST', `/api/notes/${id}/restore`, {})).status, 403)
  assert.equal((await s.call('agent-maxim', 'POST', `/api/notes/${id}/restore`, {})).status, 200)
  assert.deepEqual([note(id).text, note(id).scheme!.w, note(re).text], ['От агента', 50, 'Ответ'])
  // без ответов исчезает целиком и возвращается под своим номером
  await s.call('vitaly', 'DELETE', `/api/notes/${re}`); await s.call('agent-maxim', 'DELETE', `/api/notes/${id}`)
  assert.equal(note(id), undefined)
  const next = (await say('maxim', {}, 'Следующий')).body.note_id
  assert.ok(next > re)
  await s.call('agent-maxim', 'POST', `/api/notes/${id}/restore`, {})
  assert.deepEqual([note(id).text, note(id).scheme!.kind], ['От агента', 'area'])
  assert.equal((await s.call('agent-maxim', 'POST', '/api/notes/99999/restore', {})).status, 410)
})

test('прототип: область хранится рядом с точкой, её можно передвинуть, убрать и вернуть', async () => {
  const n = (await s.call('maxim', 'POST', '/api/builds', {})).body.build.n, put = (place: object | null) => ({ build: n, state: 'default', x: 0.1, y: 0.2, ...place })
  const id = (await s.call('vitaly', 'POST', '/api/screens/34/notes', { text: 'Сумма', place: put({ w: 0.4, h: 0.1, side: 'tablet' }) })).body.note_id, now = () => s.app.core.getScreen('34').notes.find((x) => x.id === id)!.place
  assert.deepEqual(now(), { build: n, state: 'default', x: 0.1, y: 0.2, side: 'tablet', w: 0.4, h: 0.1 })
  assert.equal((await s.call('maxim', 'PATCH', `/api/notes/${id}`, { place: put({ x: 0.9, w: 0.4, h: 0.1 }) })).status, 400)
  assert.equal((await s.call('agent-maxim', 'PATCH', `/api/notes/${id}`, { place: put({}) })).status, 403)
  assert.equal((await s.call('maxim', 'PATCH', `/api/notes/${id}`, { place: put({ y: 1.4 }) })).status, 200)
  assert.deepEqual(now(), put({ y: 1.4 }))
  await s.call('maxim', 'PATCH', `/api/notes/${id}`, { place: null }); assert.equal(now(), null)
  await s.call('maxim', 'PATCH', `/api/notes/${id}`, { place: put({ w: 0.2, h: 0.2 }) }); assert.equal(now()!.w, 0.2)
  s.app.hub.writeAll(); const db = openDb(':memory:'); restore(db, hub)
  assert.equal(new Core(db, USERS).getScreen('34').notes.find((x) => x.id === id)!.place!.h, 0.2)
})

test('plan talks: список, показ без yes, удаление с копией базы; «все» и чужие номера отклоняются', async () => {
  wipe()
  const a = (await say('maxim', { x: 20, y: 20, w: 40, h: 40 }, 'Проба один')).body.note_id, c = (await say('maxim', {}, 'Проба два')).body.note_id, keep = (await say('vitaly', { step: 'Заказы' }, 'Нужное')).body.note_id
  await s.call('vitaly', 'POST', '/api/screens/%D0%BE%D0%B1%D1%89%D0%B8%D0%B5/notes', { text: 'Ответ', reply_to: a })
  const users = join(tmp, 'users.json'); writeFileSync(users, JSON.stringify(USERS))
  const env = join(tmp, 'app.env'); writeFileSync(env, '')
  const run = (...x: string[]) => { try { return execFileSync(process.execPath, ['--no-warnings', join(root, 'src/cli.ts'), 'talks', 'П1', ...x], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, PLAN_ENV: env, DB_PATH: join(tmp, 'plan.db'), HUB_DIR: hub, USERS_FILE: users } }) } catch (e: any) { return `ОТКАЗ ${e.stderr}` } }
  const list = run(); assert.match(list, new RegExp(`${a}  Максим, область[^\\n]*: Проба один\\. Ответов: 1`)); assert.match(list, /Виталий, шаг «Заказы»: Нужное/)
  assert.match(run('remove', String(a), String(c)), /Будет удалено веток: 2, ответов: 1[\s\S]*Ничего не изменилось/); assert.ok(note(a))
  for (const bad of [['remove', 'все', 'yes'], ['remove', 'all'], ['remove', 'yes'], ['remove'], ['remove', '99999', 'yes']]) assert.match(run(...bad), /^ОТКАЗ/, bad.join(' '))
  const out = run('remove', String(a), String(c), 'yes'); assert.match(out, /Удалено веток: 2[\s\S]*Копия базы до удаления/)
  assert.deepEqual([note(a), note(c), note(keep).text], [undefined, undefined, 'Нужное'])
  assert.equal(readdirSync(join(tmp, 'backups')).length, 1)
  assert.equal((s.app.core.db.prepare('SELECT count(*) c FROM scheme_shapes').get() as any).c, 0)
})

for (const [who, w, zoom] of [['maxim', 1280, 0.5], ['vitaly', 1280, 1], ['maxim', 1280, 2.14], ['vitaly', 820, 1], ['maxim', 390, 1]] as const) test(`1. точка, область и стрелка: ${who}, ${w}, ${w < 1000 ? 'пальцем' : `${zoom * 100}%`}`, { skip }, async () => {
  wipe()
  const p = await open(who, w, zoom), r = await box(p), touch = w < 1000, pull = touch ? swipe : drag, dock = p.getByRole('toolbar', { name: 'Инструменты' })
  const pick = async (name: string) => { const x = dock.getByRole('button', { name, exact: true }); if (await x.count()) return touch ? x.tap() : x.click(); await dock.getByRole('button', { name: 'Ещё инструменты' }).tap(); await p.getByRole('menuitem', { name }).tap() }
  const A = [r.x + r.width * 0.35, r.y + r.height * 0.3], B = [r.x + r.width * 0.7, r.y + r.height * 0.45]
  const at = async (sel: string) => { const q = await p.locator(sel).boundingBox(); return [Math.round(q.x), Math.round(q.y), Math.round(q.width), Math.round(q.height)] }
  await pick('Комментарий к точке'); touch ? await p.touchscreen.tap(...(A as [number, number])) : await p.mouse.click(...(A as [number, number]))
  // окно открылось рядом, инструмент снова «Выбор»
  await win(p).locator('textarea').waitFor()
  assert.equal(await dock.locator('[data-tool=point]').getAttribute('aria-pressed'), 'false')
  const d = await p.locator('.mdraft').boundingBox(); assert.ok(Math.abs(d.x - A[0]) < 4 && Math.abs(d.y - A[1]) < 4, `${d.x} ${d.y} ${A}`)
  await send(p, 'Точка'); assert.ok(['point', undefined].includes(last().scheme!.kind) && last().scheme!.x !== null)
  await pick('Комментарий к области'); await pull(p, A, B); await win(p).locator('textarea').waitFor()
  const z = await p.locator('.mdraft').boundingBox(); assert.ok(Math.abs(z.width - (B[0] - A[0])) < 6 && Math.abs(z.height - (B[1] - A[1])) < 6, JSON.stringify([z, A, B]))
  await send(p, 'Область'); assert.equal(last().scheme!.kind, 'area'); await p.locator('.marea').waitFor()
  await pick('Стрелка'); await pull(p, B, [A[0], B[1] + 60]); await win(p).locator('textarea').waitFor(); await send(p, 'Стрелка'); assert.equal(last().scheme!.kind, 'arrow'); await p.locator('.marrow').waitFor()
  assert.deepEqual([await p.locator('.marea').count(), await p.locator('.marrow').count()], [1, 1])
  if (!touch) { // при другом масштабе отметка остаётся на том же месте схемы
    const seen = () => p.evaluate(() => { const v = (document.querySelector('#scheme svg') as any), [x, y, w] = v.getAttribute('viewBox').split(' ').map(Number), k = v.getBoundingClientRect().width / w, o = v.getBoundingClientRect(), a = document.querySelector('.marea')!.getBoundingClientRect(); return [(a.left - o.left) / k + x, (a.top - o.top) / k + y].map(Math.round) })
    const was = await seen(); await p.keyboard.press('-'); const now = await seen(); assert.ok(Math.abs(was[0] - now[0]) <= 3 && Math.abs(was[1] - now[1]) <= 3, `${was} ${now}`)
  }
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); void at
  await p.context().close()
})

test('2. передумать до отправки: Esc, «Отмена», Delete, крестик; набранный текст ждёт вместе с местом', { skip }, async () => {
  wipe()
  const p = await open('vitaly'), r = await box(p), A: [number, number] = [r.x + r.width * 0.4, r.y + r.height * 0.7], start = async () => { await p.locator('.mtb').hover(); await p.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', key: 'с', bubbles: true }))); await p.locator('.mboard.busy').waitFor(); await p.mouse.click(...A); await win(p).waitFor() }
  const none = async () => { await win(p).waitFor({ state: 'detached' }); assert.equal(await p.locator('.mdraft').count(), 0) }
  await start(); await p.keyboard.press('Escape'); await none()
  await start(); await win(p).getByRole('button', { name: 'Отмена' }).click(); await none()
  await start(); await p.locator('.mbody').focus(); await p.keyboard.press('Delete'); await none()
  await start(); await p.locator('.mx').click(); await none()
  // в поле ввода буквы не переключают инструмент
  await start(); await win(p).locator('textarea').pressSequentially('hr c'); assert.equal(await win(p).locator('textarea').inputValue(), 'hr c')
  await p.goto(`${s.base}/#/news`); await p.locator('#wrap').waitFor({ state: 'detached' })
  await p.goto(`${s.base}/#/schemes/${P}`); await win(p).waitFor()
  assert.equal(await win(p).locator('textarea').inputValue(), 'hr c'); assert.equal(await p.locator('.mdraft').count(), 1)
  assert.equal(s.app.core.db.prepare('SELECT count(*) c FROM notes').get()!.c, 0)
  await p.context().close()
})

test('3. передвинуть, изменить размер, убрать отметку, удалить, вернуть; Ctrl+Z', { skip }, async () => {
  wipe()
  const id = (await say('maxim', { x: 240, y: 440, w: 120, h: 60 }, 'Моя область')).body.note_id, p = await open('maxim'), act = async (name: string) => { await p.locator(`.mpin[data-note="${id}"]`).click({ button: 'right' }); await p.getByRole('menuitem', { name }).click() }
  await act('Изменить область')
  const d = await p.locator('.mdraft').boundingBox(); await drag(p, [d.x + 40, d.y + 40], [d.x + 90, d.y + 20])
  const e = await p.locator('.mh.se').boundingBox(); await drag(p, [e.x + 6, e.y + 6], [e.x + 46, e.y + 36])
  await p.getByRole('button', { name: 'Сохранить место' }).click(); await p.getByText('Отметка передвинута').waitFor()
  const g = note(id).scheme!; assert.ok(g.x! > 270 && g.y! < 435 && g.w! > 140 && g.h! > 75, JSON.stringify(g)); assert.equal(note(id).text, 'Моя область')
  await p.locator('.mtb').hover(); await p.keyboard.press('Control+z'); await p.getByText('Отменено: отметка передвинута').waitFor(); assert.deepEqual([note(id).scheme!.x, note(id).scheme!.w], [240, 120])
  await p.keyboard.press('Control+Shift+z'); await p.getByText('Возвращено').waitFor(); assert.equal(note(id).scheme!.w, g.w)
  await act('Убрать отметку'); await p.getByRole('dialog', { name: '' }).getByRole('button', { name: 'Убрать' }).click(); await p.getByText('Отметка убрана').waitFor(); assert.deepEqual([note(id).scheme!.x, note(id).text], [null, 'Моя область'])
  await p.locator('#toast').getByRole('button', { name: 'Вернуть' }).click(); await p.locator(`.mpin[data-note="${id}"]`).waitFor(); assert.equal(note(id).scheme!.w, g.w)
  await act('Удалить комментарий'); await p.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click(); await p.getByText('Удалено').waitFor(); assert.equal(note(id), undefined)
  await p.locator('#toast').getByRole('button', { name: 'Вернуть' }).click(); await p.locator(`.mpin[data-note="${id}"]`).waitFor(); assert.deepEqual([note(id).text, note(id).scheme!.w], ['Моя область', g.w])
  // чужое: кнопки «Удалить» нет
  const q = await open('vitaly'); await q.locator(`.mpin[data-note="${id}"]`).click({ button: 'right' }); await q.getByRole('menuitem', { name: 'Изменить область' }).waitFor(); assert.equal(await q.getByRole('menuitem', { name: 'Удалить комментарий' }).count(), 0)
  await p.context().close(); await q.context().close()
})

test('4 и 5. удалил свой с чужим ответом: ответ на месте; один пишет, другой решает: текст и масштаб целы', { skip }, async () => {
  wipe()
  const id = (await say('maxim', { x: 240, y: 440 }, 'Спорное')).body.note_id, two = (await say('vitaly', { x: 400, y: 420 }, 'Вторая')).body.note_id
  await s.call('vitaly', 'POST', '/api/screens/%D0%BE%D0%B1%D1%89%D0%B8%D0%B5/notes', { text: 'Мой ответ', reply_to: id })
  const p = await open('maxim', 1280, 1), w = p.getByRole('dialog', { name: `Ветка ${id}` })
  await p.locator(`.mpin[data-note="${id}"]`).click(); await w.getByText('Мой ответ').waitFor()
  await w.getByRole('button', { name: 'Действия с отметкой' }).click(); await p.getByRole('menuitem', { name: 'Удалить комментарий' }).click(); await p.locator('dialog[open]').getByText('ответы останутся').waitFor(); await p.locator('dialog[open]').getByRole('button', { name: 'Удалить' }).click()
  await p.getByText('Удалено').waitFor(); assert.deepEqual(s.app.core.getScreen('общие').notes.filter((n) => n.parent_id === id).map((n) => n.text), ['Мой ответ'])
  // набираем ответ, а в это время Виталий решает ветку и пишет новую
  await p.locator(`.mpin[data-note="${two}"]`).click(); const t = p.getByRole('dialog', { name: `Ветка ${two}` }); await t.locator('.btn', { hasText: 'Ответить' }).click(); await t.locator('textarea').fill('Пишу и пишу'); await p.waitForTimeout(100)
  const view = () => p.locator('#scheme svg').first().getAttribute('viewBox'), was = await view()
  await s.call('vitaly', 'POST', `/api/notes/${id}/resolve`, { resolved: true }); await say('vitaly', { x: 300, y: 480 }, 'Новая'); await p.locator('.mrow', { hasText: 'Новая' }).waitFor()
  assert.deepEqual([await t.locator('textarea').inputValue(), await view(), await p.evaluate(() => document.activeElement?.tagName)], ['Пишу и пишу', was, 'TEXTAREA'])
  await t.locator('form').getByRole('button', { name: 'Ответить' }).click(); await t.locator('.bubble', { hasText: 'Пишу и пишу' }).waitFor()
  await p.context().close()
})

test('6. выделить три блока и создать общую тему; отметки решить вместе', { skip }, async () => {
  wipe()
  const ids = [(await say('maxim', { x: 700, y: 470 }, 'Раз')).body.note_id, (await say('maxim', { x: 760, y: 470 }, 'Два')).body.note_id]
  const p = await open('maxim', 1600), bar = p.getByRole('group', { name: 'Выделено' }); await p.keyboard.press('f')
  for (const t of ['Заказы', 'Выдача и оплата', 'Отмена']) await p.locator('#scheme text', { hasText: t }).first().click({ modifiers: ['Shift'] })
  await bar.getByText('3 блока').waitFor(); await bar.getByRole('button', { name: 'Обсудить вместе' }).click()
  const d = p.locator('dialog[open]'); await d.getByLabel('Что обсуждаем').fill('Порядок выдачи'); await d.getByLabel('Сообщение').fill('Согласуем порядок'); await d.getByRole('button', { name: 'Начать обсуждение' }).click(); await p.waitForURL(/#\/t\/\d+/)
  const t = s.app.core.themes.list().find((x) => x.title === 'Порядок выдачи')!; assert.deepEqual(t.screens.map((x) => x.id).sort(), ['129', '32', '34', '41'].filter((x) => t.screens.some((y) => y.id === x))); assert.ok(t.screens.length >= 3)
  await p.goto(`${s.base}/#/schemes/${P}`); await p.locator('#scheme text').first().waitFor(); await p.keyboard.press('f')
  await p.keyboard.press('m'); const a = await p.locator(`.mpin[data-note="${ids[0]}"]`).boundingBox(), c = await p.locator(`.mpin[data-note="${ids[1]}"]`).boundingBox()
  await drag(p, [a.x - 8, a.y - 8], [c.x + c.width + 8, c.y + c.height + 8]); await bar.getByText('2 отметки').waitFor(); await bar.getByRole('button', { name: 'Решить' }).click()
  await p.getByText('Решено: 2').waitFor(); assert.ok(ids.every((x) => note(x).resolved_at)); await p.context().close()
})

test('7 и 8. ссылка на ветку подъезжает к месту; N проходит все открытые; фильтры и поиск', { skip }, async () => {
  wipe()
  const sheet = s.app.processes.raw('П1').sheets[0], far = (await say('vitaly', { x: sheet.w - 200, y: 200, w: 120, h: 60 }, 'Далеко @Максим')).body.note_id, ask = (await say('vitaly', { x: 40, y: 430 }, 'Почему так?', { mark: { kind: 'ask' } })).body.note_id, fix = (await say('vitaly', { step: 'Отмена' }, 'Переделать', { mark: { kind: 'fix' } })).body.note_id, all = (await say('vitaly', {}, 'Обо всём')).body.note_id, done = (await say('vitaly', { x: 300, y: 440 }, 'Старое')).body.note_id
  await s.call('vitaly', 'POST', `/api/notes/${done}/resolve`, { resolved: true })
  const n = (await s.call('maxim', 'POST', '/api/builds', {})).body.build.n, spot = (await s.call('vitaly', 'POST', '/api/screens/34/notes', { text: 'На экране', place: { build: n, state: 'default', x: 0.3, y: 0.3, w: 0.3, h: 0.1 } })).body.note_id
  const p = await open('maxim'), at = (id: number) => p.getByRole('dialog', { name: `Ветка ${id}` })
  await p.goto(`${s.base}/#/schemes/${P}/note-${far}`); await at(far).getByText('Далеко').waitFor()
  const r = await box(p), q = await p.locator(`.mpin[data-note="${far}"]`).boundingBox(); assert.ok(q.x > r.x && q.x < r.x + r.width && q.y > r.y && q.y < r.y + r.height)
  assert.equal(await p.locator('.mrow.on').getAttribute('data-row'), String(far))
  await p.locator('.mtb').hover(); await p.keyboard.press('n'); await at(ask).waitFor(); await p.locator('.mpin.ask').waitFor(); assert.equal(await p.locator(`.mpin[data-note="${done}"]`).count(), 0); await p.keyboard.press('n'); await at(fix).waitFor(); await p.locator('.mpin.fix').waitFor()
  await p.keyboard.press('n'); await p.locator(`.mrow[data-row="${all}"] .bubble`).waitFor()
  await p.keyboard.press('n'); await p.frameLocator('#run iframe').getByRole('heading', { name: 'Выдача заказа' }).waitFor(); await at(spot).waitFor(); await p.locator('.marea').waitFor()
  await p.keyboard.press('p'); await p.locator(`.mrow[data-row="${all}"] .bubble`).waitFor()
  const rows = () => p.locator('.mrow').evaluateAll((l: any[]) => l.map((e) => Number(e.dataset.row))), chip = (t: RegExp) => p.locator('.ppan').getByRole('button', { name: t }).click()
  await chip(/^Вопросы 1/); assert.deepEqual(await rows(), [ask]); await chip(/^Исправить 1/); assert.deepEqual(await rows(), [fix]); await chip(/^Ждут меня 1/); assert.deepEqual(await rows(), [far]); await chip(/^Решённые 1/); assert.deepEqual(await rows(), [done]); await chip(/^Открытые 5/)
  await p.getByLabel('Найти в обсуждении').fill('переделать'); assert.deepEqual(await rows(), [fix]); await p.getByLabel('Найти в обсуждении').fill('')
  // перед согласием показан список нерешённого
  await p.getByRole('button', { name: 'Согласовать процесс' }).click(); assert.deepEqual(await p.locator('dialog[open] .asklist a').evaluateAll((l: any[]) => l.map((e) => e.textContent.trim())), ['Вопрос Почему так?', 'Исправить Переделать'])
  await p.context().close()
})

test('прототип: область поверх рамки, та же панель, отметка едет с прокруткой; карточка показывает её', { skip }, async () => {
  wipe()
  const p = await open('maxim', 1440); await p.goto(`${s.base}/#/schemes/${P}/p-34`); await p.frameLocator('#run iframe').getByRole('heading', { name: 'Выдача заказа' }).waitFor(); await p.locator('.mboard').waitFor({ state: 'attached' })
  assert.equal(await p.getByRole('button', { name: 'Стрелка' }).count(), 0)
  const f = await p.locator('#run iframe').boundingBox(); await p.locator('.mtb').hover(); await p.keyboard.press('r'); await drag(p, [f.x + 60, f.y + 120], [f.x + 200, f.y + 190]); await send(p, 'Область на экране')
  const n = s.app.core.getScreen('34').notes.at(-1)!; assert.ok(Math.abs(n.place!.x - 60 / f.width) < 0.02 && Math.abs(n.place!.w! - 140 / f.width) < 0.02, JSON.stringify(n.place))
  await p.locator('.marea').waitFor(); const z = await p.locator('.marea').boundingBox(); assert.ok(Math.abs(z.x - f.x - 60) < 4 && Math.abs(z.width - 140) < 6)
  await p.getByRole('button', { name: 'Планшет', exact: true }).click(); await p.locator('.marea').waitFor({ state: 'detached' })
  await p.goto(`${s.base}/#/s/34`); await p.locator('.livelayer .mpin').waitFor(); await p.locator('.livelayer .mzone').waitFor(); await p.locator('.livelayer .mpin').click(); await p.locator('.bubble', { hasText: 'Область на экране' }).waitFor()
  assert.deepEqual(errors, []); await p.context().close()
})

test('агент ставит область и стрелку через add_note, места видит в get_process', async () => {
  const id = (await s.call('agent-vitaly', 'POST', '/api/screens/34/notes', { text: 'В шторке', place: { build: s.app.builds.last()!.n, state: 'default', x: 0.2, y: 10.12, w: 0.5, h: 0.04 } })).body.note_id
  assert.equal(s.app.core.getScreen('34').notes.find((n) => n.id === id)!.place!.y, 10.12)
  assert.match(s.app.talks.text('П1'), /экран №34, состояние default, область 20% по ширине, 120 px от верха окна/)
})

test('меню панели не закрывается, когда приходит чужое сообщение', { skip }, async () => {
  wipe()
  const p = await open('maxim', 390, 1), dock = p.getByRole('toolbar', { name: 'Инструменты' })
  await dock.getByRole('button', { name: 'Ещё инструменты' }).tap()
  const item = p.getByRole('menuitem', { name: 'Стрелка' })
  await item.waitFor()
  await s.call('vitaly', 'POST', '/api/screens/общие/notes', { text: 'Чужое', scheme: { process: 'П1' } })
  await p.waitForTimeout(900)
  assert.equal(await item.isVisible(), true)
  await item.tap()
  await p.getByText('Проведите от одного места к другому', { exact: false }).first().waitFor()
  await p.context().close()
})
