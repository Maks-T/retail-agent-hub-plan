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
  // компьютер отдельно от планшета
  const desk = (await s.call('vitaly', 'POST', '/api/screens/34/notes', { text: 'Широко', place: put({ side: 'desktop' }) })).body.note_id; assert.equal(s.app.core.getScreen('34').notes.find((x) => x.id === desk)!.place!.side, 'desktop'); await s.call('vitaly', 'DELETE', `/api/notes/${desk}`)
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
  // команды держали процесс, за это время сервер закрыл соединения: даём это заметить, иначе следующий запрос уйдёт в закрытое
  await new Promise((r) => setTimeout(r, 100))
  assert.equal((s.app.core.db.prepare('SELECT count(*) c FROM scheme_shapes').get() as any).c, 0)
})

test('агент ставит область и стрелку через add_note, места видит в get_process', async () => {
  const id = (await s.call('agent-vitaly', 'POST', '/api/screens/34/notes', { text: 'В шторке', place: { build: s.app.builds.last()!.n, state: 'default', x: 0.2, y: 10.12, w: 0.5, h: 0.04 } })).body.note_id
  assert.equal(s.app.core.getScreen('34').notes.find((n) => n.id === id)!.place!.y, 10.12)
  assert.match(s.app.talks.text('П1'), /экран №34, состояние default, область 20% по ширине, 120 px от верха окна/)
})

