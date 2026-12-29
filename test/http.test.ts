import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { openDb } from '../src/db.ts'
import { collect } from '../src/export.ts'
import { restore } from '../src/hub.ts'
import { createApp } from '../src/http.ts'
import type { User } from '../src/types.ts'

const root = resolve(import.meta.dirname, '..')
const USERS = JSON.parse(readFileSync(join(root, 'config/users.example.json'), 'utf8')) as User[]
const GUEST: User = { id: 'anna', name: 'Анна', role: 'Дизайнер', human: true, canVote: false, canDev: false }
const GUEST_AI: User = { id: 'agent-anna', name: 'Агент Анны', role: 'ИИ', human: false, canVote: false, canDev: false, guest: true }
const tmp = mkdtempSync(join(tmpdir(), 'plan-'))
const hubDir = join(tmp, 'hub')
const bare = join(tmp, 'remote.git')
const ORIGIN = 'http://plan.test'
let app: ReturnType<typeof createApp>
let base = ''
const cookies: Record<string, string> = {}
const tokens: Record<string, string> = {}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const call = async (who: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
  const h: Record<string, string> = { ...extra }
  if (who && tokens[who]) h.authorization = `Bearer ${tokens[who]}`
  else { h.origin ??= ORIGIN; if (who) h.cookie = cookies[who] }
  if (body !== undefined && !Buffer.isBuffer(body)) h['content-type'] = 'application/json'
  const r = await fetch(path.startsWith('http') ? path : base + path, { method, headers: h, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) })
  const t = r.headers.get('content-type')?.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer())
  return { status: r.status, body: t as any, headers: r.headers }
}

before(async () => {
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['clone', '-q', bare, hubDir], { stdio: 'ignore' })
  execFileSync('git', ['-C', hubDir, 'checkout', '-q', '-B', 'main'])
  app = createApp({ root, port: 0, host: '127.0.0.1', publicUrl: ORIGIN, mcpUrl: 'http://mcp.test/mcp', dbPath: '', hubDir, gitPush: true, usersFile: '' }, openDb(':memory:'), [...USERS, GUEST, GUEST_AI])
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  for (const u of [...USERS, GUEST, GUEST_AI]) {
    if (u.human) {
      await app.auth.setPassword(u.id, 'correct-horse')
      const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ login: u.id, password: 'correct-horse' }) })
      cookies[u.id] = r.headers.get('set-cookie')!.split(';')[0]
    } else tokens[u.id] = app.auth.addToken(u.id)
  }
})
after(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('видео: сжимается, отдаётся частями, замечание попадает в хранилище и восстанавливается', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const src = join(tmp, 'v.mov')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1440x3120:r=60:d=2', '-metadata', 'location=+53.9+27.5/', '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '8', src])
  const raw = readFileSync(src)
  const f = await call('vitaly', 'PUT', `/api/files?name=${encodeURIComponent('Запись экрана.MOV')}`, raw)
  assert.equal(f.status, 201, JSON.stringify(f.body))
  assert.deepEqual([f.body.mime, f.body.name], ['video/mp4', 'Запись экрана.mp4'])
  assert.ok(f.body.size < raw.length / 3, `${raw.length} -> ${f.body.size}`)
  const all = await call('andrey', 'GET', `/files/${f.body.sha}`)
  assert.equal(all.headers.get('content-type'), 'video/mp4')
  assert.equal(all.headers.get('content-disposition'), null)
  assert.equal(all.body.includes('+53.9'), false)
  const part = await call('andrey', 'GET', `/files/${f.body.sha}`, undefined, { range: 'bytes=10-19' })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), `bytes 10-19/${f.body.size}`)
  assert.deepEqual(part.body, all.body.subarray(10, 20))
  assert.deepEqual((await call('andrey', 'GET', `/files/${f.body.sha}`, undefined, { range: 'bytes=-5' })).body, all.body.subarray(-5))
  assert.equal((await call('andrey', 'GET', `/files/${f.body.sha}`, undefined, { range: `bytes=${f.body.size}-` })).status, 416)
  const bad = await call('vitaly', 'PUT', '/api/files?name=x.mp4', Buffer.concat([raw.subarray(0, 40), Buffer.alloc(5000)]))
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /прочитать видео/)

  await call('maxim', 'POST', '/api/screens', { id: '900', title: 'Для замечаний', group: 'Проверка' })
  const made = await call('agent-vitaly', 'POST', '/api/issues', { screen_id: '900', text: 'Не работает', files: [f.body.sha] })
  assert.equal(made.status, 201, JSON.stringify(made.body))
  assert.match(made.body.link, /#\/s\/900\/note-/)
  assert.equal((await call('agent-maxim', 'PATCH', `/api/issues/${made.body.issue_id}`, { type: 'bug', state: 'doing' })).status, 200)
  const list = await call('agent-maxim', 'GET', '/api/issues?state=open&screen=900')
  assert.equal(list.body[0].state, 'doing')
  assert.match(list.body[0].files[0].url, /sig=/)
  app.hub.write()
  const db = openDb(':memory:')
  restore(db, hubDir)
  assert.deepEqual({ ...(db.prepare('SELECT issue, state, doer FROM notes WHERE id = ?').get(made.body.issue_id) as object) }, { issue: 'bug', state: 'doing', doer: 'agent-maxim' })
  assert.deepEqual(readdirSync(join(hubDir, '.git-ignored-tmp')), [])
})

test('без входа ничего не видно', async () => {
  for (const p of ['/api/screens', '/api/me', '/api/export', '/api/live', `/files/${'a'.repeat(64)}`]) assert.equal((await call(null, 'GET', p)).status, 401, p)
  assert.equal((await call(null, 'GET', '/api/screens', undefined, { authorization: 'Bearer plan_x' })).status, 401)
  assert.equal((await call(null, 'GET', '/')).status, 200)
  assert.equal((await call(null, 'GET', '/..%2fpackage.json')).body.toString().includes('retail-agent-hub-plan'), false)
})

test('инструкция: у каждого своя, чужого в ней нет', async () => {
  const text = async (u: string) => (await call(u, 'GET', '/api/guide')).body.text as string
  assert.match(await text('vitaly'), /Прочитал и согласен/)
  assert.doesNotMatch(await text('vitaly'), /ход разработки|Bearer/)
  assert.match(await text('andrey'), /ход разработки/)
  assert.match(await text('agent-vitaly'), /http:\/\/mcp\.test\/mcp/)
  assert.doesNotMatch(await text('agent-vitaly'), /set_dev_status/)
  assert.match(await text('agent-maxim'), /set_dev_status/)
})

test('чужой сайт не может действовать от имени вошедшего', async () => {
  assert.equal((await call('maxim', 'POST', '/api/screens', { title: 'x', group: 'x' }, { origin: 'https://app.sklad-chat.online' })).status, 403)
  assert.equal((await call('maxim', 'POST', '/api/screens', { title: 'x', group: 'x' }, { origin: 'null' })).status, 403)
})

test('пять неверных паролей: пауза', async () => {
  const go = (password: string) => call(null, 'POST', '/api/login', { login: 'andrey', password }, { 'x-real-ip': '9.9.9.9' })
  for (let i = 0; i < 5; i++) assert.equal((await go('wrong')).status, 401)
  assert.equal((await go('correct-horse')).status, 429)
  assert.equal((await call(null, 'POST', '/api/login', { login: 'andrey', password: 'correct-horse' }, { 'x-real-ip': '8.8.8.8' })).status, 200)
})

let shot = ''
test('полный путь: снимок, экран, правка агентом, три согласия, выгрузка', async () => {
  const up = await call('andrey', 'PUT', '/api/files?name=экран.png', PNG)
  assert.equal(up.body.mime, 'image/png')
  shot = up.body.sha
  assert.equal((await call('andrey', 'POST', '/api/screens', { id: '4а', title: 'Чек', group: 'Продажи', phone_sha: shot, spec: { goal: 'Показать чек' } })).status, 201)
  const s = (await call('agent-vitaly', 'GET', `/api/screens/${encodeURIComponent('4а')}`)).body
  const img = new URL(s.proposal.phone_url)
  assert.equal((await call(null, 'GET', img.pathname + img.search)).body.length, PNG.length)
  assert.equal((await call(null, 'GET', img.pathname + img.search.replace(/sig=./, 'sig=!'))).status, 401)
  assert.equal((await call(null, 'GET', `/api/screens${img.search}`)).status, 401)
  const p = await call('agent-vitaly', 'POST', `/api/screens/${encodeURIComponent('4а')}/editions`, { base_n: 1, spec: { rules: ['Удержание не меняет кассу'] }, why: 'Депозит' })
  assert.equal(p.status, 201)
  assert.equal((await call('agent-maxim', 'POST', `/api/editions/${p.body.edition_id}/vote`, { vote: 'yes' })).status, 403)
  assert.equal((await call('agent-vitaly', 'GET', '/api/export?format=json')).body.screens.length, 0)
  for (const u of ['vitaly', 'andrey', 'maxim']) assert.equal((await call(u, 'POST', `/api/editions/${p.body.edition_id}/vote`, { vote: 'yes' })).status, 200)
  const out = (await call('agent-maxim', 'GET', '/api/export?format=json')).body
  assert.equal(out.screens[0].edition, 2)
  assert.match((await call('agent-maxim', 'GET', '/api/export?format=md')).body.toString(), /Удержание не меняет кассу/)
  assert.equal((await call('vitaly', 'POST', `/api/screens/${encodeURIComponent('4а')}/dev`, { status: 'doing' })).status, 403)
  assert.equal((await call('agent-maxim', 'POST', `/api/screens/${encodeURIComponent('4а')}/dev`, { status: 'doing' })).status, 200)
})

test('временные ссылки: ZIP скачивается, загрузка от имени агента', async () => {
  const l = new URL((await call('agent-vitaly', 'POST', '/api/links', { kind: 'export', group: 'Продажи' })).body.url)
  const z = await call(null, 'GET', l.pathname + l.search)
  assert.equal(z.status, 200)
  const f = join(tmp, 'x.zip')
  writeFileSync(f, z.body)
  const names = execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.namelist())', f]).toString()
  assert.match(names, /spec\.md.*spec\.json.*images\/004а-phone\.png/)
  assert.equal((await call(null, 'GET', l.pathname + l.search.replace('format=zip', 'format=json'))).status, 401)
  const u = new URL((await call('agent-vitaly', 'POST', '/api/links', { kind: 'upload' })).body.url)
  const r = await call(null, 'PUT', `${u.pathname}${u.search}&name=proto.html`, Buffer.from('<!doctype html><html><head></head><body>x</body></html>'))
  assert.equal(r.status, 201)
  const h = await call('vitaly', 'GET', `/files/${r.body.sha}`)
  assert.match(h.headers.get('content-security-policy')!, /^sandbox allow-scripts/)
  assert.doesNotMatch(h.headers.get('content-security-policy')!, /same-origin/)
})

test('подмена типа: HTML под видом картинки и снимок не картинкой', async () => {
  const r = await call('vitaly', 'PUT', '/api/files?name=a.png', Buffer.from('<script>alert(1)</script>'))
  assert.equal(r.body.mime, 'application/octet-stream')
  assert.match((await call('vitaly', 'GET', `/files/${r.body.sha}`)).headers.get('content-disposition')!, /attachment/)
  assert.equal((await call('vitaly', 'POST', `/api/screens/${encodeURIComponent('4а')}/editions`, { base_n: 2, phone_sha: r.body.sha, why: 'x' })).status, 400)
})

test('живые обновления приходят', async () => {
  const ac = new AbortController()
  const r = await fetch(`${base}/api/live`, { headers: { cookie: cookies.vitaly }, signal: ac.signal })
  const rd = r.body!.getReader()
  await rd.read()
  await call('maxim', 'POST', `/api/screens/${encodeURIComponent('4а')}/notes`, { text: 'Привет' })
  assert.match(Buffer.from((await rd.read()).value!).toString(), /"kind":"note"/)
  ac.abort()
})

test('опрос по сети', async () => {
  const s = encodeURIComponent('4а')
  const p = (await call('agent-vitaly', 'POST', `/api/screens/${s}/polls`, { question: 'Какой чек?', options: ['Короткий', 'Полный'], multi: true })).body.poll_id
  assert.equal((await call('agent-vitaly', 'POST', `/api/polls/${p}/vote`, { choices: [0] })).status, 403)
  assert.equal((await call('vitaly', 'POST', `/api/polls/${p}/vote`, { choices: [0, 1] })).status, 200)
  const got = (await call('agent-vitaly', 'GET', `/api/screens/${s}`)).body
  assert.deepEqual(got.polls[0].votes[0].choices, [0, 1])
  assert.equal(got.link, `${ORIGIN}/#/s/${s}`)
  assert.equal(got.polls[0].link, `${ORIGIN}/#/s/${s}/poll-${p}`)
  assert.equal((await call('maxim', 'POST', `/api/polls/${p}/close`, {})).status, 200)
})

test('ответ на конкретное сообщение, в том числе на своё', async () => {
  const say = async (who: string, body: unknown) => (await call(who, 'POST', '/api/screens/900/notes', body)).body.note_id
  const root = await say('maxim', { text: 'Начало' })
  const r1 = await say('vitaly', { text: 'Ответ', reply_to: root })
  const own = await say('maxim', { text: 'Дополняю своё', reply_to: root, quote: true })
  const inner = await say('agent-vitaly', { text: 'На ответ', reply_to: r1 })
  const get = async () => new Map<number, any>((await call('maxim', 'GET', '/api/screens/900')).body.notes.map((n: any) => [n.id, n]))
  let m = await get()
  assert.deepEqual([r1, own, inner].map((x) => [m.get(x).parent_id, m.get(x).quote]), [[root, null], [root, root], [root, r1]])
  assert.equal((await call('vitaly', 'DELETE', `/api/notes/${r1}`)).status, 200)
  m = await get()
  assert.equal(m.has(r1), false); assert.equal(m.get(inner).text, 'На ответ')
})

test('план по сети', async () => {
  const add = [{ op: 'add', title: 'Запуск', due: '2027-01-15', screens: ['4а'] }]
  assert.equal((await call('agent-vitaly', 'POST', '/api/plan', { ops: add })).status, 403)
  assert.equal((await call('andrey', 'POST', '/api/plan', { ops: add, why: 'Начало' })).status, 200)
  assert.equal((await call('vitaly', 'GET', '/api/plan')).body.stages[0].screens[0].id, '4а')
  assert.match((await call('vitaly', 'GET', '/api/export?format=md')).body.toString(), /# План на/)
})

test('таблица по сети: создать, скачать', async () => {
  assert.equal((await call('andrey', 'POST', '/api/tables', { id: 'sprints', title: 'Спринты', text: 'Спринт\tЧасы\nС1\t4,5' })).status, 201)
  assert.equal((await call('andrey', 'POST', '/api/tables/sprints', { base_n: 1, ops: [{ op: 'set', row: 1, column: 'Часы', value: '5' }] })).body.n, 2)
  const f = await call('agent-vitaly', 'GET', '/api/tables/sprints/file?format=csv')
  assert.equal(f.body.toString(), '\uFEFFСпринт;Часы\r\nС1;5\r\n')
  assert.equal((await call(null, 'GET', '/api/tables')).status, 401)
})

test('прототип: загрузка агентом, исходник без вставок, просмотр в изоляции', async () => {
  const src = '<!doctype html><html><head><title>П</title></head><body>привет</body></html>'
  const me = app.core.users.get('agent-vitaly')!
  const put = await (await fetch(base + (app.auth.sign('PUT', '/api/files', me)) + '&name=proto.html', { method: 'PUT', body: src })).json()
  const n = app.core.prototypes()[0]?.n ?? 0
  app.core.publishPrototype(me, { sha: put.sha, base_n: n, why: 'проверка' })
  const raw = await fetch(base + (app.auth.sign('GET', `/files/${put.sha}/raw`, me)))
  assert.equal(await raw.text(), src)
  assert.match(raw.headers.get('content-disposition')!, /^attachment/)
  assert.equal(raw.headers.get('content-type'), 'application/octet-stream')
  const view = await fetch(base + (app.auth.sign('GET', `/files/${put.sha}`, me)))
  assert.match(view.headers.get('content-security-policy')!, /^sandbox/)
  assert.equal((await fetch(base + (`/files/${put.sha}/raw`))).status, 401)
})

test('GitHub: удалённое исчезает из файлов, обращения видны агенту', async () => {
  const file = (dir: string) => execFileSync('git', ['--git-dir', bare, 'ls-tree', '--name-only', 'main', dir + '/']).toString()
  app.core.createScreen(app.core.users.get('maxim')!, { id: '77', title: 'Для удаления', group: 'Проверка' })
  const { note_id } = app.core.addNote(app.core.users.get('maxim')!, '77', '@Агент Виталия лишнее-слово')
  const { poll_id } = app.core.createPoll(app.core.users.get('maxim')!, '77', { question: 'лишний-опрос', options: ['1', '2'] })
  app.hub.write()
  await app.hub.sync()
  assert.match(file('threads') + file('polls'), /threads\/077[^]*polls\/077/)
  assert.equal(app.core.mentions(app.core.users.get('agent-vitaly')!).length, 1)
  app.core.deleteNote(app.core.users.get('maxim')!, note_id)
  app.core.deletePoll(app.core.users.get('maxim')!, poll_id)
  app.hub.write()
  await app.hub.sync()
  assert.equal(app.hub.state.ok, true, app.hub.state.error ?? '')
  assert.doesNotMatch(file('threads') + file('polls'), /077/)
  assert.throws(() => execFileSync('git', ['--git-dir', bare, 'grep', '-l', 'лишн', 'main'], { stdio: 'pipe' }))
})

test('бэклог: отложить, вернуть, приоритет целиком', async () => {
  const plan = async () => (await call('vitaly', 'GET', '/api/plan')).body
  const op = (who: string, ops: unknown[]) => call(who, 'POST', '/api/plan', { ops })
  const total = (await plan()).progress.total
  assert.equal((await op('agent-vitaly', [{ op: 'backlog', screens: ['77'], why: 'x' }])).status, 403)
  assert.equal((await call('anna', 'POST', '/api/plan', { ops: [{ op: 'backlog', screens: ['77'], why: 'x' }] })).status, 403)
  assert.equal((await op('maxim', [{ op: 'backlog', screens: ['77'], why: ' ' }])).status, 400, 'без причины нельзя')
  assert.equal((await op('maxim', [{ op: 'backlog', screens: ['404'], why: 'x' }])).status, 404)
  assert.equal((await op('maxim', [{ op: 'backlog', screens: ['ui-kit'], why: 'x' }])).status, 404)
  assert.equal((await op('maxim', [{ op: 'add', title: 'Первый', screens: ['4а', '77'] }, { op: 'add', title: 'Второй', screens: ['4а'] }])).status, 200)
  const [one, two] = ['Первый', 'Второй'].map((x) => (p: any) => p.stages.find((s: any) => s.title === x))
  let p = await plan()
  assert.equal((await op('maxim', [{ op: 'backlog', stage_id: two(p).stage_id, why: 'x' }])).status, 409, 'экран есть и в другом приоритете')
  const r = await op('maxim', [{ op: 'backlog', stage_id: one(p).stage_id, why: 'Настраиваем сами', back: 'магазинов больше 10' }])
  assert.match(r.body.changes.join('|'), /В бэклог: №77\. Настраиваем сами.*остались экраны №4а/)
  p = await plan()
  assert.deepEqual(p.backlog.map((b: any) => [b.screen_id, b.why, b.back, b.by]), [['77', 'Настраиваем сами', 'магазинов больше 10', 'maxim']])
  assert.match(p.backlog[0].was, /Первый/)
  assert.deepEqual(one(p).screens.map((x: any) => x.id), ['4а'])
  assert.equal(p.progress.total, total - 1)
  assert.ok(!p.without_priority.includes('77'))
  const s = (await call('vitaly', 'GET', '/api/screens')).body.find((x: any) => x.id === '77')
  assert.deepEqual([s.waits_me, s.priority, s.backlog.why], [false, null, 'Настраиваем сами'])
  assert.equal((await call('agent-vitaly', 'GET', '/api/screens/77')).body.backlog.why, 'Настраиваем сами')
  assert.match((await call('vitaly', 'GET', '/api/export?format=md&all=1')).body.toString(), /В бэклоге, сейчас не разрабатывать/)
  assert.equal((await op('andrey', [{ op: 'restore', screens: ['4а'] }])).status, 409)
  assert.equal((await op('andrey', [{ op: 'restore', screens: ['77'], stage_id: two(p).stage_id }])).status, 200)
  p = await plan()
  assert.deepEqual([p.backlog.length, p.progress.total, two(p).screens.length], [0, total, 2])
  assert.equal((await op('vitaly', [{ op: 'remove', stage_id: one(p).stage_id }, { op: 'remove', stage_id: two(p).stage_id }, { op: 'backlog', screens: ['№77'], why: 'Позже' }])).status, 200)
})

test('GitHub: данные дошли, база восстановилась точь-в-точь', async () => {
  const other = app.core.listScreens().find((s) => /^\d/.test(s.id) && s.id !== '4а')!.id
  assert.equal((await call('vitaly', 'POST', '/api/flow', { ops: [{ op: 'add', from: '4а', action: 'Дальше', to: other, note: 'через окно' }, { op: 'add', from: '4а', action: 'На кассу' }] })).status, 200)
  assert.equal((await call('vitaly', 'POST', '/api/map', { ops: [{ op: 'add', title: 'Группа', screens: ['4а'] }] })).status, 200)
  assert.equal((await call('vitaly', 'POST', '/api/map/places', { group_id: null })).status, 400)
  assert.equal((await call('vitaly', 'POST', '/api/map/places', { group_id: 1, at: { '4а': [5, 6] } })).status, 200)
  assert.match((await call('agent-vitaly', 'GET', '/api/map/text?around=4а')).body.text, /Группа: Группа/)
  app.hub.write()
  await app.hub.sync()
  assert.equal(app.hub.state.ok, true, app.hub.state.error ?? '')
  const copy = join(tmp, 'copy')
  execFileSync('git', ['clone', '-q', '-b', 'main', bare, copy])
  const db2 = openDb(':memory:')
  restore(db2, copy)
  const app2 = createApp({ root, port: 0, host: '', publicUrl: ORIGIN, mcpUrl: '', dbPath: '', hubDir: copy, gitPush: false, usersFile: '' }, db2, USERS)
  const at = new Date().toISOString() // тот же день, что и в записанном плане
  app2.core.now = app.core.now = () => at
  assert.deepEqual(collect(app2.core, { all: true }), collect(app.core, { all: true }))
  assert.deepEqual(app2.core.getScreen('4а'), app.core.getScreen('4а'))
  assert.deepEqual(app2.core.events(0), app.core.events(0))
  assert.deepEqual(app2.core.groups.dump(), app.core.groups.dump())
  assert.equal(app2.core.groups.dump().places.length, 1)
  assert.deepEqual([app2.core.links.dump(), app2.core.links.dump().length], [app.core.links.dump(), 2])
  assert.deepEqual(app2.core.prototypes(), app.core.prototypes())
  assert.deepEqual(app2.core.plan.view(), app.core.plan.view())
  assert.equal(app2.core.plan.backlog().length, 1)
  assert.deepEqual(app2.core.tables.get('sprints'), app.core.tables.get('sprints'))
  assert.equal(readFileSync(join(copy, 'tables/sprints.tsv'), 'utf8'), 'Спринт\tЧасы\nС1\t5\n')
  assert.throws(() => restore(db2, copy), /не пустая/)
  app2.hub.writeAll()
  assert.equal(execFileSync('git', ['-C', copy, 'status', '--porcelain']).toString(), '')
  await app2.close().catch(() => {})
})

test('GitHub недоступен: работа продолжается, состояние видно, потом догоняет', async () => {
  execFileSync('git', ['-C', hubDir, 'remote', 'set-url', 'origin', join(tmp, 'нет')])
  assert.equal((await call('maxim', 'POST', `/api/screens/${encodeURIComponent('4а')}/notes`, { text: 'Без сети' })).status, 201)
  await app.hub.sync()
  assert.equal((await call('maxim', 'GET', '/api/me')).body.storage.ok, false)
  execFileSync('git', ['-C', hubDir, 'remote', 'set-url', 'origin', bare])
  await app.hub.sync()
  assert.equal((await call('maxim', 'GET', '/api/me')).body.storage.ok, true)
})

test('GitHub: ручная правка не ломает отправку и не портит данные', async () => {
  const other = join(tmp, 'other')
  const git = (...a: string[]) => execFileSync('git', ['-C', other, '-c', 'user.name=x', '-c', 'user.email=x@x', ...a])
  execFileSync('git', ['clone', '-q', '-b', 'main', bare, other])
  writeFileSync(join(other, 'README.md'), 'Привет')
  writeFileSync(join(other, 'screens/004а.json'), '{}')
  git('add', '-A'); git('commit', '-qm', 'руками'); git('push', '-q')
  await call('maxim', 'POST', `/api/screens/${encodeURIComponent('4а')}/notes`, { text: 'После правки' })
  await app.hub.sync()
  assert.equal(app.hub.state.ok, true)
  git('pull', '-q')
  assert.equal(readFileSync(join(other, 'README.md'), 'utf8'), 'Привет')
  assert.equal(JSON.parse(readFileSync(join(other, 'screens/004а.json'), 'utf8')).id, '4а')
})

test('GitHub: одновременные отправки идут по очереди', async () => {
  const errors: string[] = []
  const log = console.error
  console.error = (...a) => void errors.push(a.join(' '))
  try {
    for (let i = 0; i < 4; i++) {
      await call('maxim', 'POST', `/api/screens/${encodeURIComponent('4а')}/notes`, { text: `Параллельно ${i}` })
      await Promise.all([app.hub.sync(), app.hub.sync(), app.hub.sync()])
    }
  } finally { console.error = log }
  assert.deepEqual(errors, [])
  assert.equal(app.hub.state.ok, true)
})

test('отозванный токен не работает', async () => {
  assert.equal(app.auth.revoke('agent-andrey'), 1)
  assert.equal((await call('agent-andrey', 'GET', '/api/screens')).status, 401)
})

test('участник обсуждений пишет, но не решает, и его ответа не ждут', async () => {
  const made = await call('maxim', 'POST', '/api/screens', { id: '901', title: 'Для гостя', group: 'Проверка', spec: { goal: 'Цель' } })
  const s = '/api/screens/901'
  const n = await call('anna', 'POST', `${s}/notes`, { text: 'Отступ маловат @Максим' })
  assert.equal(n.status, 201)
  assert.equal((await call('maxim', 'GET', '/api/mentions')).body.some((x: any) => x.note_id === n.body.note_id), true)
  assert.equal((await call('anna', 'PATCH', `/api/notes/${n.body.note_id}`, { text: 'Отступ 8' })).status, 200)
  assert.equal((await call('anna', 'PUT', '/api/files?name=a.png', PNG)).status, 201)
  const poll = await call('vitaly', 'POST', `${s}/polls`, { question: 'Какой?', options: ['А', 'Б'] })
  const bug = await call('vitaly', 'POST', '/api/issues', { screen_id: '901', text: 'Сломалось' })
  const e = made.body.edition_id
  const no: [string, string, unknown][] = [
    ['POST', `/api/editions/${e}/vote`, { vote: 'yes' }], ['POST', `/api/editions/${e}/reject`, { reason: 'x' }], ['POST', '/api/votes', { editions: [e] }], ['POST', `${s}/editions`, { base_n: 1, spec: { goal: 'x' }, why: 'x' }], ['PATCH', s, { title: 'x' }],
    ['POST', `${s}/dev`, { status: 'doing' }], ['POST', '/api/screens', { title: 'x', group: 'x' }], ['POST', '/api/plan', { ops: [] }], ['POST', '/api/tables', { title: 'x', columns: ['a'] }], ['POST', '/api/tables/vedomost', { base_n: 1 }], ['POST', '/api/prototype', {}],
    ['POST', `/api/polls/${poll.body.poll_id}/vote`, { choices: [0] }], ['POST', `/api/polls/${poll.body.poll_id}/close`, {}], ['POST', `/api/notes/${n.body.note_id}/resolve`, { resolved: true }], ['PATCH', `/api/issues/${bug.body.issue_id}`, { type: 'bug' }],
  ]
  for (const who of ['anna', 'agent-anna']) for (const [m, p, b] of no) assert.equal((await call(who, m, p, b)).status, 403, `${who} ${m} ${p}`)
  assert.equal((await call('anna', 'POST', '/api/drafts', { screen_id: '41' })).status, 403)
  assert.equal((await call('anna', 'DELETE', `/api/editions/${e}/vote`)).status, 403)
  assert.equal((await call('anna', 'POST', `/api/notes/${n.body.note_id}/reaction`, { reaction: 'yes' })).status, 200)
  assert.equal((await call('agent-anna', 'POST', `/api/notes/${n.body.note_id}/reaction`, { reaction: 'yes' })).status, 403)
  const an = await call('agent-anna', 'POST', `${s}/notes`, { text: 'Макет готов' })
  assert.equal(an.status, 201)
  assert.equal((await call('agent-anna', 'POST', '/api/links', { kind: 'upload' })).status, 200)
  assert.equal((await call('anna', 'DELETE', `/api/notes/${an.body.note_id}`)).status, 200)
  assert.match((await call('agent-anna', 'GET', '/api/guide')).body.text, /Ваши права/)
  assert.doesNotMatch((await call('agent-anna', 'GET', '/api/guide')).body.text, /propose_spec|publish_prototype/)
  await call('maxim', 'PATCH', `/api/issues/${bug.body.issue_id}`, { type: 'bug', state: 'doing' })
  await call('maxim', 'PATCH', `/api/issues/${bug.body.issue_id}`, { state: 'check' })
  for (const b of [{ state: 'done' }, { state: 'doing', comment: 'нет' }]) assert.equal((await call('anna', 'PATCH', `/api/issues/${bug.body.issue_id}`, b)).status, 403)
  const mine = await call('anna', 'POST', '/api/issues', { screen_id: '901', text: 'Кнопка съехала' })
  await call('maxim', 'PATCH', `/api/issues/${mine.body.issue_id}`, { type: 'bug', state: 'doing' })
  await call('maxim', 'PATCH', `/api/issues/${mine.body.issue_id}`, { state: 'check' })
  assert.equal((await call('anna', 'PATCH', `/api/issues/${mine.body.issue_id}`, { state: 'done' })).status, 200)
  assert.deepEqual((await call('anna', 'GET', s)).body.proposal.waiting, ['vitaly', 'andrey', 'maxim'])
  for (const u of ['vitaly', 'andrey', 'maxim']) await call(u, 'POST', `/api/editions/${e}/vote`, { vote: 'yes' })
  assert.equal((await call('anna', 'GET', s)).body.actual.n, 1)
  const g = (await call('anna', 'GET', '/api/guide')).body.text
  assert.match(g, /Чего вы не меняете/)
  assert.doesNotMatch(g, /Прочитал и согласен/)
})

test('ссылки на экраны: номер в тексте, список на экране и поиск по обсуждениям', async () => {
  const [a, b, c] = ['701', '702', '703']
  for (const id of [a, b, c, '4а']) if (!app.core.listScreens().some((s) => s.id === id)) assert.equal((await call('vitaly', 'POST', '/api/screens', { id, title: `Экран ${id}`, group: 'Тест' })).status, 201)
  const n = (await call('maxim', 'POST', `/api/screens/${a}/notes`, { text: `Похоже на #${b} и #4a, см. http://x.test/#${c}. Приоритет №${c}, №${c}, #9999` })).body.note_id
  const r = (await call('andrey', 'POST', `/api/screens/${a}/notes`, { text: `Да, и #${a}`, reply_to: n })).body.note_id
  const cited = async (id: string, who = 'vitaly') => (await call(who, 'GET', `/api/screens/${encodeURIComponent(id)}`)).body.cited.filter((x: any) => [n, r].includes(x.id))
  assert.deepEqual((await cited(b)).map((x: any) => [x.id, x.screen_id]), [[n, a]])
  assert.equal((await cited('4а')).length, 1)
  assert.equal((await cited(c)).length, 0, 'адрес и «№» не ссылка на экран')
  assert.equal((await cited(a)).length, 0, 'в своём обсуждении экран не упоминаем')
  assert.match((await cited(b, 'agent-vitaly'))[0].link, new RegExp(`/note-${n}$`))
  const find = async (q: string) => (await call('vitaly', 'GET', `/api/topics?q=${encodeURIComponent(q)}`)).body.find((t: any) => t.id === n && t.kind === 'note')
  assert.deepEqual((await find(`№${b}`)).refs.sort(), [b, '4а'].sort())
  assert.ok(await find(a)); assert.ok(await find('похоже ДА')); assert.ok(await find(''))
  assert.equal(await find(`#${c}`), undefined)
  assert.equal((await call('andrey', 'DELETE', `/api/notes/${r}`)).status, 200)
  assert.equal((await call('maxim', 'DELETE', `/api/notes/${n}`)).status, 200)
  assert.equal((await cited(b)).length, 0)
})
