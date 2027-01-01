import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openDb } from '../src/db.ts'
import { createApp } from '../src/http.ts'
import { root, USERS } from './pieces.ts'

const ORIGIN = 'http://plan.test'

// Второй проект с другими людьми и процессами: всё работает, чужого не видно ни одним путём
const tmp = mkdtempSync(join(tmpdir(), 'projects-'))
let app: ReturnType<typeof createApp>, base = ''
const keys: Record<string, string> = {}
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const h: Record<string, string> = keys[who]?.startsWith('plan_') ? { authorization: `Bearer ${keys[who]}` } : { origin: ORIGIN, cookie: keys[who] ?? '' }
  if (body !== undefined) h['content-type'] = 'application/json'
  const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: r.status, body: (r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text()) as any }
}
const login = async (id: string, password: string) => { const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ login: id, password }) }); keys[id] = r.headers.get('set-cookie')!.split(';')[0] }
before(async () => {
  const start = () => createApp({ root, port: 0, host: '127.0.0.1', publicUrl: ORIGIN, mcpUrl: 'http://mcp.test/mcp', dbPath: join(tmp, 'plan.db'), hubDir: join(tmp, 'hub'), gitPush: false, usersFile: '', buildSocket: '' }, openDb(join(tmp, 'plan.db')), USERS)
  app = start()
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  for (const id of ['maxim', 'vitaly', 'andrey']) { await app.auth.setPassword(id, 'correct-horse'); await login(id, 'correct-horse') }
  for (const id of ['agent-maxim', 'agent-vitaly']) keys[id] = app.auth.addToken(id)
  app.core.createScreen(app.core.users.get('andrey')!, { id: '41', title: 'Секретная отмена', group: 'Заказы', spec: { goal: 'Цель' } })
  app.core.addNote(app.core.users.get('maxim')!, '41', 'секретное слово')
})
after(async () => { await app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('проект создаёт только тот, кто отвечает за участников', async () => {
  for (const id of ['vitaly', 'andrey', 'agent-maxim']) assert.equal((await call(id, 'POST', '/api/projects', { id: 'clinic', title: 'Клиника' })).status, 403)
  const r = await call('maxim', 'POST', '/api/projects', { id: 'clinic', title: 'Клиника' })
  assert.deepEqual([r.status, r.body.url], [201, `${ORIGIN}/p/clinic/`])
  assert.equal((await call('maxim', 'POST', '/api/projects', { id: 'clinic', title: 'Ещё' })).status, 409)
  const add = await call('maxim', 'POST', '/p/clinic/api/people', { id: 'olga', name: 'Ольга', kind: 'manager' })
  assert.equal(add.status, 201)
  await login('olga', add.body.password)
  keys['agent-olga'] = (await call('maxim', 'POST', '/p/clinic/api/people/agent-olga/token')).body.token
})

test('в пустом проекте всё работает, тот же номер экрана не мешает', async () => {
  const P = '/p/clinic/api'
  assert.deepEqual([(await call('olga', 'GET', `${P}/screens`)).body, (await call('olga', 'GET', `${P}/processes`)).body, (await call('olga', 'GET', `${P}/topics`)).body.length], [[], [], 0])
  const s = await call('olga', 'POST', `${P}/screens`, { id: '41', title: 'Запись к врачу', group: 'Приём', spec: { goal: 'Записать' } })
  assert.equal(s.status, 201)
  assert.match(s.body.link, /\/p\/clinic\/#\/s\/41$/)
  const note = await call('olga', 'POST', `${P}/screens/41/notes`, { text: 'Время приёма' })
  assert.equal(note.status, 201)
  const ed = (await call('olga', 'GET', `${P}/screens/41`)).body.proposal
  assert.equal((await call('olga', 'POST', `${P}/editions/${ed.id}/vote`, { vote: 'yes' })).body.accepted, true)
  assert.equal((await call('agent-olga', 'GET', '/api/screens')).body[0].title, 'Запись к врачу') // агенту без адреса открывается его проект
  const me = (await call('olga', 'GET', `${P}/me`)).body
  assert.deepEqual(me.users.map((u: any) => u.id).sort(), ['agent-maxim', 'agent-olga', 'maxim', 'olga'])
  assert.equal(app.core.getScreen('41').title, 'Секретная отмена')
})

test('чужого проекта не видно ни по адресу, ни поиском, ни агенту', async () => {
  const paths = ['screens', 'screens/41', 'events', 'events?view=1', 'topics?q=секретное', 'processes', 'project', 'people', 'overview', 'export', 'map', 'issues', 'plan', 'mentions', 'builds']
  for (const p of paths) {
    for (const id of ['vitaly', 'andrey', 'agent-vitaly']) assert.equal((await call(id, 'GET', `/p/clinic/api/${p}`)).status, 403, `${id} ${p}`)
    assert.equal((await call('olga', 'GET', `/api/${p}`)).status, 403, p)
    for (const [id, pre] of [['olga', '/p/clinic'], ['agent-olga', '/p/clinic'], ['agent-olga', '']]) { const r = await call(id, 'GET', `${pre}/api/${p}`); assert.equal(/екретн/.test(JSON.stringify(r.body)), false, p) }
    assert.equal(/Ольга|врачу/.test(JSON.stringify((await call('vitaly', 'GET', `/api/${p}`)).body)), false, p)
  }
  // чужой проект и несуществующий отвечают одинаково
  const [a, b] = [await call('vitaly', 'GET', '/p/clinic/api/me'), await call('vitaly', 'GET', '/p/nothing/api/me')]
  assert.deepEqual([a.status, a.body], [b.status, b.body])
  assert.deepEqual((await call('vitaly', 'GET', '/api/project')).body.projects.map((x: any) => x.id), ['main'])
  // файл и временная ссылка одного проекта в другом не открываются
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const link = (await call('agent-maxim', 'POST', '/api/links', { kind: 'upload' })).body.url.replace(ORIGIN, base)
  const sha = ((await (await fetch(`${link}&name=a.png`, { method: 'PUT', body: png })).json()) as any).sha
  assert.equal((await call('maxim', 'GET', `/files/${sha}`)).status, 200)
  assert.equal((await call('olga', 'GET', `/files/${sha}`)).status, 403)
  assert.equal((await call('olga', 'GET', `/p/clinic/files/${sha}`)).status, 404)
  const other = (await call('agent-maxim', 'POST', '/p/clinic/api/links', { kind: 'upload' })).body.url.replace(ORIGIN, base).replace('/p/clinic', '')
  assert.equal((await fetch(`${other}&name=a.png`, { method: 'PUT', body: png })).status, 401)
})

test('права: галочки проверяет сервер, последнего архитектора убрать нельзя', async () => {
  const set = (id: string, p: object, who = 'maxim') => call(who, 'PATCH', `/api/people/${id}`, p)
  assert.equal((await set('vitaly', { rights: ['talk', 'decide'] }, 'andrey')).status, 403)
  for (const r of ['decide', 'keys', 'people']) assert.match((await set('agent-maxim', { rights: ['talk', r] })).body.error, /Агенту нельзя/)
  assert.match((await set('maxim', { rights: ['talk', 'decide'] })).body.error, /Последнего архитектора/)
  assert.match((await set('maxim', { kind: 'client' })).body.error, /Последнего архитектора/)
  assert.match((await set('maxim', { off: true })).body.error, /Последнего архитектора/)
  // забрали право решать: перестало работать сразу
  await set('andrey', { rights: ['talk', 'plan'] })
  const e = app.core.getScreen('41').proposal!.id
  assert.equal((await call('andrey', 'POST', `/api/editions/${e}/vote`, { vote: 'yes' })).status, 403)
  assert.equal(app.core.getScreen('41').actual, null)
  for (const id of ['agent-maxim', 'vitaly']) { const r = await call(id, 'POST', `/api/editions/${e}/vote`, { vote: 'yes' }); assert.notEqual(r.body.accepted, true) }
  await set('andrey', { rights: ['talk', 'plan', 'decide'] })
  assert.equal((await call('andrey', 'POST', `/api/editions/${e}/vote`, { vote: 'yes' })).body.accepted, true)
  // закрыли доступ: имя в истории остаётся, войти в проект нельзя
  await set('andrey', { off: true })
  assert.equal((await call('andrey', 'GET', '/api/screens')).status, 403)
  assert.equal((await call('maxim', 'GET', '/api/me')).body.users.find((u: any) => u.id === 'andrey').name, 'Андрей')
  await set('andrey', { off: false })
  assert.equal((await call('andrey', 'GET', '/api/screens')).status, 200)
})
