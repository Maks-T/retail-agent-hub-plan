import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type ChildProcess, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { type AddressInfo, createServer } from 'node:net'
import { openDb } from '../src/db.ts'
import { createApp } from '../src/http.ts'
import type { User } from '../src/types.ts'

export const root = join(import.meta.dirname, '..')
export const USERS = JSON.parse(readFileSync(join(root, 'config/users.example.json'), 'utf8')) as User[]
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
export const ORDER = ['ui-kit', 'data', 'app', '32', '34', '129']
/** Пробные экраны из test/samples: папка кусочка в виде { имя: текст }. Папка data лежит как demo: имя data закрыто в .gitignore. */
export function piece(id: string): Record<string, string> {
  const dir = join(import.meta.dirname, 'samples', id === 'data' ? 'demo' : id)
  const walk = (d: string): string[] => readdirSync(join(dir, d)).flatMap((f) => (statSync(join(dir, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
  return Object.fromEntries(walk('').map((f) => [f, readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n')]))
}
export const GUEST_AI: User = { id: 'agent-anna', name: 'Агент Анны', role: 'ИИ', human: false, canVote: false, canDev: false, guest: true }
export type Site = Awaited<ReturnType<typeof site>>
/** Платформа с тремя экранами в новой папке. */
export async function site(hubDir: string, dbPath = ':memory:', extra: Record<string, unknown> = {}) {
  // адрес нужен заранее: браузер пишет его в Origin, а платформа сверяет
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((r) => probe.once('listening', r))
  const port = (probe.address() as AddressInfo).port
  await new Promise((r) => probe.close(r))
  const origin = `http://127.0.0.1:${port}`
  const app = createApp({ root, port: 0, host: '127.0.0.1', publicUrl: origin, mcpUrl: 'http://mcp.test/mcp', dbPath, hubDir, gitPush: false, usersFile: '', ...extra } as any, openDb(dbPath), [...USERS, GUEST_AI])
  await new Promise<void>((r) => app.server.listen(port, '127.0.0.1', r))
  const base = origin
  const heads: Record<string, Record<string, string>> = {}
  for (const u of [...USERS, GUEST_AI]) {
    if (!u.human) { heads[u.id] = { authorization: `Bearer ${app.auth.addToken(u.id)}` }; continue }
    await app.auth.setPassword(u.id, 'correct-horse')
    const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ login: u.id, password: 'correct-horse' }) })
    heads[u.id] = { origin, cookie: r.headers.get('set-cookie')!.split(';')[0] }
  }
  const head = (who: string) => ({ ...heads[who], 'content-type': 'application/json' })
  const call = async (who: string | null, method: string, path: string, body?: unknown) => {
    const raw = Buffer.isBuffer(body)
    // чтение повторяем раз: простаивавшее соединение сервер мог закрыть как раз сейчас
    const send = () => fetch(base + path, { method, redirect: 'manual', headers: { ...(who ? heads[who] : { origin }), ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : raw ? (body as any) : JSON.stringify(body) })
    const r = await send().catch((e) => { if (method !== 'GET') throw e; return send() })
    const t = r.headers.get('content-type')?.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer())
    return { status: r.status, body: t as any, headers: r.headers }
  }
  const latest = async (id: string) => (await call('agent-maxim', 'GET', `/api/screens/${encodeURIComponent(id)}/piece`)).body.latest_n ?? 0
  const put = async (id: string, files: Record<string, unknown> = piece(id), more: Record<string, unknown> = {}, who = 'agent-maxim') =>
    call(who, 'POST', `/api/screens/${id}/piece`, { base_n: await latest(id), files, ...more })
  const agree = async (...ids: string[]) => {
    for (const id of ids) {
      const e = (await call('maxim', 'GET', `/api/screens/${id}`)).body.proposal
      for (const u of ['vitaly', 'maxim']) { const r = await call(u, 'POST', `/api/editions/${e.id}/vote`, { vote: 'yes' }); if (r.status !== 200) throw new Error(JSON.stringify(r.body)) }
    }
  }
  const screens = async () => {
    for (const [id, title] of [['32', 'Список заказов'], ['34', 'Выдача и оплата'], ['129', 'Способ оплаты'], ['41', 'Отмена заказа']]) app.core.createScreen(app.core.users.get('maxim')!, { id, title, group: 'Заказы' })
    app.core.createScreen(app.core.users.get('maxim')!, { id: 'ui-kit', title: 'UI kit', group: 'Общее', spec: { goal: 'Правила' } })
  }
  const fill = async () => {
    await screens()
    for (const id of ORDER) { const r = await put(id, piece(id), { spec: { goal: `Проверка ${id}` } }); if (r.status !== 201) throw new Error(`${id}: ${JSON.stringify(r.body)}`) }
  }
  return { head, app, base, call, put, latest, agree, screens, fill, heads }
}

/** Служба сборки отдельным процессом, как на сервере. */
export async function builder(socket: string, env: Record<string, string> = {}): Promise<ChildProcess> {
  const p = spawn(process.execPath, ['--no-warnings', join(root, 'src/build/service.ts')], { env: { PATH: process.env.PATH, BUILD_SOCKET: socket, ...env }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { p.stdout!.once('data', () => ok()); p.once('exit', (c) => no(new Error(`служба сборки вышла: ${c}`))) })
  return p
}
/** Браузер есть не везде: без него проверки в браузере пропускаются. */
export const chromium = (() => { try { return createRequire(import.meta.url)('playwright').chromium } catch { return null } })()
const NO_BLOCK = '4а 9а 44а 60 61 64 68 68а 68б 102 103 130 131'.split(' ')
/** Платформа с таблицами владельца и всеми экранами из «Спринтов». */
export async function withTables(dir: string, db = ':memory:') {
  const s = await site(dir, db)
  const c = s.app.core, me = c.users.get('maxim')!
  c.now = () => '2026-12-28T09:00:00.000Z'
  for (const t of ['vedomost', 'sprints', 'sprint-calc', 'calendar']) c.tables.load(JSON.parse(readFileSync(join(root, `test/samples/tables/${t}.json`), 'utf8')))
  const ids = new Set((c.tables.get('sprints') as any).rows.flatMap((r: string[]) => r[3].split(/[\s,]+/).filter(Boolean)))
  for (const id of [...ids, ...NO_BLOCK] as string[]) c.createScreen(me, { id, title: `Экран ${id}`, group: 'Все', spec: { goal: 'Цель' } })
  c.plan.update(me, Array.from({ length: 24 }, (_, i) => ({ op: 'add', title: `Приоритет ${i + 1}`, screens: ['4', '34'] })))
  return s
}
