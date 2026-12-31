import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { restore } from '../src/hub.ts'
import { cleanAbout, oldPlan } from '../src/old.ts'
import { readSchemes, type Scheme } from '../src/penpot.ts'
import { penpot, process1 } from './penpot.ts'
import { chromium, root, site, type Site, USERS } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'old-'))
const hub = join(tmp, 'hub'), db = join(tmp, 'plan.db'), file = join(tmp, 'схемы.penpot')
const P1 = join(hub, 'processes/П1.json'), OLD = 'Как в прототипе'
let s: Site
const me = () => s.app.core.users.get('maxim')!
/** Комментарий, оставленный ещё на старом листе: сейчас такого уже не написать. */
const old = (text: string, place: object, replies: string[] = []) => {
  const id = s.app.core.addNote(me(), 'общие', text, [], null, undefined, undefined, undefined, undefined, null, { process: 'П1', sheet: OLD, node: null, title: null, x: null, y: null, ...place } as any).note_id
  for (const r of replies) s.app.core.addNote(s.app.core.users.get('andrey')!, 'общие', r, [], id)
  return id
}
/** Всё, что очистка трогать не должна. */
const kept = (c = s.app.core) => Object.fromEntries(['screens', 'editions', 'votes', 'polls', 'links', 'pieces', 'files'].map((t) => [t, (c.db.prepare(`SELECT count(*) c FROM ${t}`).get() as any).c]).concat([['notes', c.db.prepare("SELECT id, text, screen_id FROM notes WHERE screen_id <> 'общие' ORDER BY id").all().map((x) => ({ ...x }))]]))
const texts = (c = s.app.core) => (c.db.prepare("SELECT text FROM notes WHERE screen_id = 'общие' ORDER BY id").all() as any[]).map((x) => x.text)
const cli = (...a: string[]) => execFileSync(process.execPath, ['--no-warnings', join(root, 'src/cli.ts'), 'processes', ...a], { env: { ...process.env, PLAN_ENV: join(tmp, 'нет.env'), DB_PATH: db, HUB_DIR: hub, USERS_FILE: join(tmp, 'нет.json') }, encoding: 'utf8' })
const LIVE = ['О шаге', 'Ответ о шаге', 'О месте', 'Обо всей схеме']
const ids: Record<string, number> = {}
before(async () => {
  writeFileSync(file, penpot({ 'П1. Заказ': process1('', true) }))
  s = await site(hub, db)
  await s.fill()
  await s.agree('32')
  s.app.processes.save(readSchemes(readFileSync(file)).schemes)
  const c = s.app.core, raw = s.app.processes.raw('П1'), shift = (x: any) => ({ ...x, id: `${x.id}old`, screens: ['41'] })
  // так файл выглядит у владельца сейчас: старый лист первым
  const full: Scheme = { ...raw, about: 'Вверху: как в прототипе. Ниже: как будет, решения владельца от 31.12.2026. С заказчиком ещё не согласовано.', sheets: [{ ...raw.sheets[0], title: OLD, nodes: raw.sheets[0].nodes.map(shift) }, ...raw.sheets, { ...raw.sheets[0], title: 'Примерка: тот же заказ', nodes: [] }] }
  writeFileSync(P1, JSON.stringify(full, null, 1) + '\n')
  const node = raw.sheets[0].nodes.find((n) => n.title === 'Выдача и оплата')!.id
  const talk = (scheme: object, text: string) => s.app.talks.add(me(), { process: 'П1', ...scheme }, { text }).note_id
  c.addNote(me(), 'общие', 'Ответ о шаге', [], talk({ node }, 'О шаге'))
  talk({ sheet: 'Как будет', x: 10, y: 10 }, 'О месте'); talk({}, 'Обо всей схеме')
  ids.block = old('Старый блок', { node: `${node}old`, title: 'Выдача и оплата' }, ['Старый ответ 1', 'Старый ответ 2 @Максим'])
  ids.spot = old('Старое место', { x: 5, y: 5 })
  ids.whole = old('Обо всём старом листе', {})
  ids.theme = old('Из старого листа в тему', { node: `${node}old` }, ['Ответ в теме'])
  c.themes.turn(me(), ids.theme, { title: 'Решали вместе', screens: ['41'] })
  ids.moved = old('Блок перенесли на новый лист', { node })
  c.addNote(me(), '34', 'Обсуждение экрана', [])
  c.issues.add(me(), { screen_id: '34', text: 'Замечание' })
  c.createPoll(me(), '34', { question: 'Опрос', options: ['да', 'нет'] })
  s.app.hub.writeAll()
  cpSync(hub, join(tmp, 'before'), { recursive: true })
})
after(async () => { s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('загрузка Penpot пропускает старые листы и молчит о них, пояснения остаются', () => {
  const r = readSchemes(readFileSync(file))
  assert.deepEqual([r.skipped, r.schemes[0].sheets.map((x) => x.title)], [1, ['Как будет']])
  // непонятая стрелка есть на обоих листах, но сказано только о действующем
  assert.deepEqual(r.warnings.map((w) => w.split('»')[0]), ['П1, «Заказ: как будет'])
  assert.deepEqual(r.schemes[0].notes.map((n) => n.code), ['П1-И5', 'П1-Н1'])
  assert.equal(r.schemes[0].about, 'Решения владельца от 31.12.2026. С заказчиком ещё не согласовано.')
  assert.equal(cleanAbout('Источник: прототип.'), 'Источник: прототип.')
  assert.match(cli(file), /Пропущено листов «Как в прототипе»: 1/)
})

test('до очистки старые листы уже не видны, но ничего не стёрто', async () => {
  const p = (await s.call('maxim', 'GET', `/api/processes/${encodeURIComponent('П1')}`)).body
  assert.deepEqual(p.sheets.map((x: any) => x.title), ['Как будет', 'Примерка: тот же заказ'])
  assert.doesNotMatch(JSON.stringify(p), /как в прототипе/i)
  assert.doesNotMatch((await s.call('agent-vitaly', 'GET', `/api/processes/${encodeURIComponent('П1')}/text`)).body.text, /как в прототипе/i)
  const t = (await s.call('maxim', 'GET', `/api/processes/${encodeURIComponent('П1')}/notes`)).body.notes.map((n: any) => n.text)
  assert.deepEqual(t.filter((x: string) => /^Старый|^Старое/.test(x)), [])
  assert.ok(texts().includes('Старый блок'))
})

test('команда: показывает, со словом yes стирает только разрешённое, второй раз ничего не меняет', () => {
  const was = kept(), db0 = texts()
  const show = cli('clean')
  assert.match(show, /Листов «Как в прототипе»: 1 \(П1\)\nКомментариев к их блокам и местам: 2, ответов: 2/)
  assert.match(show, /общие темы, замечания и решения: 1[\s\S]*ветки обо всём листе: 1[\s\S]*ничего не изменилось/)
  assert.deepEqual([texts(), kept()], [db0, was])
  assert.match(cli('clean', 'yes'), /Убрано/)
  assert.deepEqual(kept(), was)
  assert.deepEqual(texts(), [...LIVE.slice(0, 1), 'Ответ о шаге', ...LIVE.slice(2), 'Обо всём старом листе', 'Из старого листа в тему', 'Ответ в теме', 'Блок перенесли на новый лист'])
  const c = s.app.core
  assert.equal(c.schemePlace(ids.whole)!.sheet, 'Как будет')
  assert.equal(c.schemePlace(ids.theme), null)
  assert.deepEqual([c.themes.get(ids.theme).title, c.themes.get(ids.theme).screens.map((x) => x.id)], ['Решали вместе', ['41']])
  // в тему по-прежнему можно добавить экран и записать решение
  c.themes.set(me(), ids.theme, { add: ['34'] }); c.themes.set(me(), ids.theme, { remove: ['34'] })
  // следов текста нет ни в событиях, ни в обращениях
  assert.equal((c.db.prepare("SELECT count(*) c FROM events WHERE data LIKE '%Старый блок%' OR data LIKE '%Старый ответ%' OR data LIKE '%Старое место%'").get() as any).c, 0)
  assert.equal((c.db.prepare('SELECT count(*) c FROM mentions WHERE note_id NOT IN (SELECT id FROM notes)').get() as any).c, 0)
  const once = readFileSync(P1, 'utf8'), ev = (c.db.prepare('SELECT count(*) c FROM events').get() as any).c
  assert.doesNotMatch(once, /как в прототипе/i)
  assert.match(cli('clean', 'yes'), /Старых листов нет/)
  assert.deepEqual([readFileSync(P1, 'utf8'), (c.db.prepare('SELECT count(*) c FROM events').get() as any).c, kept()], [once, ev, was])
})

test('повторная загрузка того же файла старые листы не возвращает', () => {
  assert.match(cli(file, 'yes'), /Схемы записаны/)
  assert.doesNotMatch(readFileSync(P1, 'utf8'), /как в прототипе/i)
  assert.match(cli('clean'), /Старых листов нет/)
})

test('восстановление: из нового хаба и из прежней выгрузки, где старые листы ещё есть', () => {
  s.app.hub.writeAll()
  for (const f of readdirSync(join(hub, 'threads'))) assert.doesNotMatch(readFileSync(join(hub, 'threads', f), 'utf8'), /Старый блок|Старое место/)
  const load = (dir: string) => { const d = openDb(':memory:'), n = restore(d, dir, USERS[1]); return { c: new Core(d, USERS), n } }
  const now = load(hub), was = load(join(tmp, 'before'))
  assert.deepEqual([now.n.old_notes, was.n.old_notes], [0, 4])
  assert.deepEqual([kept(now.c), texts(now.c)], [kept(), texts()])
  assert.deepEqual([kept(was.c), texts(was.c)], [kept(), texts()])
  assert.deepEqual([oldPlan(was.c, join(tmp, 'before')).notes, was.c.themes.get(ids.theme).title], [[], 'Решали вместе'])
  // номер стёртого комментария новому не достанется
  assert.ok(was.c.addNote(was.c.users.get('maxim')!, '34', 'Новый').note_id > ids.moved)
})

test('экраны, которых нет на схемах: считаются сами, «не делаем» и бэклог не входят', async () => {
  s.app.processes.save(readSchemes(readFileSync(file)).schemes)
  const add = (id: string, more: object = {}) => s.app.core.createScreen(me(), { id, title: `Экран ${id}`, group: 'Все', spec: { goal: 'x' }, ...more })
  for (const id of ['200', '201', '202', '203']) add(id)
  add('204', { skip: true })
  s.app.core.plan.update(me(), [{ op: 'backlog', screens: ['201'], why: 'потом' }])
  const files = (process: string[]) => ({ 'screen.json': JSON.stringify({ id: '202', title: 'x', process, states: { default: 'x' } }), 'screen.tsx': "import { Page } from 'ui-kit'\nexport default () => <Page title=\"x\" />\n" })
  assert.equal((await s.put('202', files(['П1-И5']))).status, 201)
  assert.deepEqual((await s.call('maxim', 'GET', '/api/processes/missing')).body, ['200', '203'])
  // шага с таким кодом на действующих листах нет: экран снова в списке
  assert.equal((await s.put('202', files(['П1.1.2']))).status, 201)
  assert.deepEqual((await s.call('maxim', 'GET', '/api/processes/missing')).body, ['200', '202', '203'])
  const card = async (id: string) => { const b = (await s.call('maxim', 'GET', `/api/screens/${id}`)).body; return [b.off_schemes, b.steps.map((x: any) => x.title)] }
  assert.deepEqual([await card('200'), await card('201'), await card('34')], [[true, []], [false, []], [false, ['Выдача и оплата']]])
})

test('в браузере: на «Процессах» нет старых листов, прежний прототип открывается ссылкой', { skip: !chromium }, async () => {
  const b = await chromium.launch()
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } }), [name, value] = s.heads.maxim.cookie.split('=')
    await ctx.addCookies([{ name, value, url: s.base }])
    const page = await ctx.newPage(), errors: string[] = []
    page.setDefaultTimeout(8000); page.on('pageerror', (e: Error) => errors.push(e.message))
    const P = `${s.base}/#/schemes/${encodeURIComponent('П1')}`
    await page.goto(P)
    await page.locator('#scheme text').first().waitFor()
    await page.getByRole('button', { name: 'Пояснения' }).click()
    await page.locator('.ppan').getByText('Решения владельца').waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /как в прототипе/i)
    // лист один: переключателя нет
    assert.equal(await page.getByRole('group', { name: 'Лист схемы' }).count(), 0)
    // ссылки на старый блок и старый лист открывают схему
    for (const x of ['1234567890abold', `l-${encodeURIComponent(OLD)}`, `note-${ids.block}`]) { await page.goto(`${s.base}/#/news`); await page.goto(`${P}/${x}`); await page.locator('#scheme text', { hasText: 'Выдача и оплата' }).first().waitFor() }
    await page.goto(`${s.base}/#/s/200`)
    await page.getByText('На схемах этого экрана нет').waitFor()
    // прототип: сборок нет, прежний сразу; есть сборка, прежний по ссылке
    const html = await s.call('maxim', 'PUT', `/api/files?name=${encodeURIComponent('Прототип.html')}`, Buffer.from('<!doctype html><title>x</title><body>старый</body>'))
    assert.equal((await s.call('maxim', 'POST', '/api/prototype', { sha: html.body.sha, base_n: 0, why: 'Прежний файл' })).status, 201)
    await page.goto(`${s.base}/#/proto`)
    await page.getByRole('heading', { name: 'Прототип сейчас не открыть' }).waitFor()
    await page.getByRole('link', { name: 'Прежний прототип' }).click()
    await page.getByText('Прежний файл').waitFor()
    await page.goto(`${s.base}/#/proto/builds`)
    s.app.core.db.prepare("INSERT INTO builds VALUES (1, 'main', NULL, 'k', ?, '{}', '[]', 1, 1, 'maxim', '2026-12-31T00:00:00.000Z')").run(JSON.stringify(s.app.builds.compose()))
    await page.reload()
    await page.getByRole('heading', { name: 'Сборки прототипа' }).waitFor()
    assert.equal(await page.getByText('Прежний файл').count(), 0)
    await page.goto(`${s.base}/#/proto`)
    await page.getByRole('button', { name: 'Ещё действия' }).first().click()
    await page.getByRole('menuitem', { name: 'Прежний прототип' }).click()
    await page.getByText('Прежний файл').waitFor()
    assert.match(page.url(), /#\/proto\/old$/)
    assert.deepEqual(errors, [])
  } finally { await b.close() }
})
