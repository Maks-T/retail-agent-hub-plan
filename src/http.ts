import { mkdirSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, extname, join } from 'node:path'
import { Auth } from './auth.ts'
import type { Config } from './config.ts'
import { type Db, openDb } from './db.ts'
import { FIRST, newPassword, People } from './people.ts'
import { PieceError } from './pieces.ts'
import { KINDS, must, RIGHTS } from './roles.ts'
import { createSpace, type Space } from './space.ts'
import { AppError, type User } from './types.ts'
import { appVersion } from './version.ts'
import { body, cookies, json, type Via } from './web.ts'

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const APP_CSP = "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

/** Платформа: вход, выбор проекта и страницы. Всё, что внутри проекта, живёт в space.ts. */
export function createApp(cfg: Config, db: Db, users: User[]) {
  const people = new People(db, users, cfg.title ?? 'Проект', join(cfg.root, 'config/photos'), join(cfg.hubDir, 'people.json'))
  const auth = new Auth(db, people.all)
  const app = appVersion(cfg.root), jar = cookies(cfg)
  const spaces = new Map<string, Space>()
  const own = new Map<string, Db>()
  const memory = !cfg.dbPath || cfg.dbPath === ':memory:'

  /** Первый проект живёт на прежнем месте, у остальных своя папка и своя база. */
  const open = (id: string) => {
    const old = spaces.get(id)
    if (old) return old
    const dir = join(memory ? cfg.hubDir : dirname(cfg.dbPath), memory ? '.git-ignored-tmp' : 'projects', id)
    if (id !== FIRST) { mkdirSync(join(dir, 'hub'), { recursive: true }); own.set(id, openDb(memory ? ':memory:' : join(dir, 'plan.db'))) }
    const c = id === FIRST ? cfg : { ...cfg, publicUrl: `${cfg.publicUrl}/p/${id}`, dbPath: memory ? '' : join(dir, 'plan.db'), hubDir: join(dir, 'hub'), gitPush: false }
    const s = createSpace(c, own.get(id) ?? db, people.members(id), auth, app)
    s.more.push(async (a) => settings(a.key, a.p, id, a.me, a.req, a.res))
    spaces.set(id, s)
    s.hub.extra.set('people.json', () => people.dump(id))
    return s
  }
  people.onChange = (id) => {
    const s = spaces.get(id)
    if (!s) return
    s.core.users.clear()
    for (const u of people.members(id)) s.core.users.set(u.id, u)
    s.say({ type: 'people' })
    s.hub.touch(null, s.core.now())
  }
  auth.onPassword = (id) => { for (const d of own.values()) d.prepare('DELETE FROM push_subs WHERE user_id = ?').run(id) }
  const main = open(FIRST)
  for (const p of people.projects()) open(p.id)

  /** Участники и сам проект. Менять может тот, у кого есть право «Участники». */
  const settings = async (key: string, p: string, project: string, me: User, req: IncomingMessage, res: ServerResponse) => {
    const say = (status: number, v: unknown) => { json(res, status, v); return true }
    if (key === 'PATCH /me/agent') return say(200, people.nameAgent(me, (await body(req)).name))
    if (key === 'GET /people') return say(200, { rights: RIGHTS, kinds: KINDS, members: people.members(project) })
    if (key === 'GET /project') return say(200, { ...people.projects().find((x) => x.id === project), projects: people.of(me.id) })
    if (key === 'GET /projects') return say(200, people.of(me.id).map((x) => ({ id: x.id, title: x.title })))
    const m = p.match(/^\/people\/([a-z0-9-]{1,40})(\/password|\/token)?$/)
    if (!m && !/^(POST \/(people|projects)|PATCH \/project)$/.test(key)) return
    must(me, 'people', 'архитектор')
    if (key === 'PATCH /project') { people.rename(project, (await body(req)).title); return say(200, { ok: true }) }
    if (key === 'POST /projects') { const made = people.create(me, await body(req)); open(made.id); return say(201, { ...made, url: `${cfg.publicUrl}/p/${made.id}/` }) }
    if (key === 'POST /people') {
      const r = people.add(project, await body(req)), password = r.fresh ? newPassword() : null
      if (password) await auth.setPassword(r.user.id, password)
      // прежняя история не показывается новому участнику как непрочитанная
      const s = open(project)
      s.core.db.prepare('INSERT OR IGNORE INTO seen SELECT ?, max(id) FROM events HAVING max(id) IS NOT NULL').run(r.user.id)
      return say(201, { user: r.user, password })
    }
    if (!m) return
    const u = people.members(project).find((x) => x.id === m[1])
    if (!u) throw new AppError(404, 'Такого участника в проекте нет')
    if (!m[2] && req.method === 'PATCH') return say(200, people.set(project, u.id, await body(req)))
    // пароль и токен открывают все проекты человека: чужого пароль меняет только тот, кто решает за участников во всех его проектах
    const wide = () => { for (const x of people.of(u.id)) if (!people.members(x.id).some((y) => y.id === me.id && !y.off && y.rights!.includes('people'))) throw new AppError(403, 'Этот участник есть и в другом проекте: пароль меняет его архитектор') }
    if (m[2] === '/password' && req.method === 'POST') { wide(); const password = newPassword(); await auth.setPassword(u.id, password); return say(200, { password }) }
    if (m[2] === '/token' && req.method === 'POST') { wide(); return say(200, { token: auth.addToken(u.id) }) }
    if (m[2] === '/token' && req.method === 'DELETE') { wide(); return say(200, { revoked: auth.revoke(u.id) }) }
  }

  const who = (req: IncomingMessage, url: URL, project: string | null): { user: User; via: Via } => {
    const h = req.headers.authorization
    if (h) {
      const user = auth.byToken(h.replace(/^Bearer\s+/i, ''))
      if (!user) throw new AppError(401, 'Токен не подходит или отозван')
      return { user, via: 'token' }
    }
    if (url.searchParams.has('sig')) {
      const user = auth.bySignature(req.method!, url, project ? `/p/${project}` : '')
      if (!user) throw new AppError(401, 'Ссылка устарела, запросите новую')
      return { user, via: 'link' }
    }
    const c = jar.read(req), user = c ? auth.bySession(c) : null
    if (!user) throw new AppError(401, 'Войдите')
    return { user, via: 'cookie' }
  }
  /** Проект из адреса /p/<адрес>/… Без него первый, а агенту, которого там нет, его собственный. */
  const enter = (req: IncomingMessage, url: URL, project: string | null) => {
    const { user, via } = who(req, url, project), mine = people.of(user.id)
    const id = project ?? (via === 'token' && !mine.some((x) => x.id === FIRST) ? mine[0]?.id : FIRST)
    // нет проекта и нет доступа: ответ один, чтобы адреса не перебирали
    const me = id !== undefined && mine.some((x) => x.id === id) ? open(id).core.users.get(user.id) : undefined
    if (!me) throw Object.assign(new AppError(403, 'Этого проекта нет или вас в него не пригласили'), { projects: mine })
    return { me, via, space: open(id!) }
  }

  const page = (req: IncomingMessage, res: ServerResponse, url: URL) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new AppError(405, 'Только чтение')
    const name = /^\/(ui\/)?[\w.-]+\.(m?js|css|svg|png|webp|woff2|webmanifest|html)$/.test(url.pathname) ? url.pathname.slice(1) : 'index.html'
    let data: Buffer
    try { data = readFileSync(join(cfg.root, 'public', name)) } catch { throw new AppError(404, 'Не найдено') }
    res.writeHead(200, { 'content-type': MIME[extname(name)], 'cache-control': name.endsWith('.woff2') ? 'public, max-age=31536000' : name.endsWith('.png') ? 'public, max-age=86400' : 'no-cache', 'content-security-policy': APP_CSP }).end(data)
  }

  const server = createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('x-robots-tag', 'noindex')
    if (jar.secure) res.setHeader('strict-transport-security', 'max-age=31536000')
    try {
      const url = new URL(req.url ?? '/', 'http://x')
      if (url.pathname === '/health') return json(res, 200, { ok: true })
      const at = url.pathname.match(/^\/p\/([a-z][a-z0-9-]{1,29})(\/.*)$/)
      if (at) url.pathname = at[2]
      const path = url.pathname, project = at?.[1] ?? null
      // ссылка агенту: вход не нужен, открывает одну правку
      const fix = path.match(/^\/fix\/([\w-]{43})(\/.*)?$/)
      if (fix) { const s = project ? (people.projects().some((x) => x.id === project) ? open(project) : null) : main; if (!s) throw new AppError(404, 'Ссылка не подходит'); return void (await s.byLink(req, res, fix[1], fix[2] ?? '')) }
      if (path === '/api/login' && req.method === 'POST') {
        jar.sameOrigin(req)
        const b = await body(req), ip = String(req.headers['x-real-ip'] ?? req.socket.remoteAddress)
        jar.set(res, await auth.login(String(b.login ?? '').trim().toLowerCase(), String(b.password ?? ''), ip), 30 * 86400)
        return json(res, 200, { ok: true })
      }
      if (path.startsWith('/api/')) {
        const { me, via, space } = enter(req, url, project)
        if (via === 'cookie' && req.method !== 'GET') jar.sameOrigin(req)
        await space.api(req, res, url, me, via)
      } else if (req.method === 'GET' && /^\/files\/[0-9a-f]{64}(\/raw)?$/.test(path)) enter(req, url, project).space.sendFile(req, res, path.slice(7, 71), path.endsWith('/raw'))
      else if (req.method === 'GET' && /^\/builds\/\d+(\/raw)?$/.test(path)) await enter(req, url, project).space.sendBuild(req, res, Number(path.split('/')[2]), path.endsWith('/raw'))
      else if (req.method === 'GET' && /^\/photo\/[a-z0-9-]{1,40}$/.test(path)) {
        // фото видят только вошедшие и только своих: у кого есть общий проект
        const id = path.slice(7), { space } = enter(req, url, project), pic = space.core.users.has(id) ? people.photo(id) : null
        if (!pic) throw new AppError(404, 'Фото нет')
        res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'private, max-age=86400' }).end(pic)
      } else page(req, res, url)
    } catch (e: any) {
      if (!(e instanceof AppError)) console.error(e)
      if (res.headersSent) return void res.destroy()
      const status = e instanceof AppError ? e.status : 500
      if (!req.complete) res.setHeader('connection', 'close')
      json(res, status, { error: e instanceof AppError ? e.message : 'Ошибка сервера', ...(e instanceof PieceError ? { problems: e.problems } : {}), ...((e as any).projects ? { projects: (e as any).projects } : {}) })
    }
  })
  // видео с телефона по слабой связи грузится долго
  server.requestTimeout = 1_800_000
  const close = async () => {
    for (const s of spaces.values()) await s.close()
    await new Promise((r) => { server.close(r); server.closeIdleConnections() })
    for (const d of own.values()) d.close()
  }
  const { core, files, pieces, builds, views, processes, talks, hub, push } = main
  return { server, auth, people, spaces, openSpace: open, core, files, pieces, builds, views, processes, talks, hub, push, close }
}
