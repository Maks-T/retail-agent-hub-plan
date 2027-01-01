import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import type { Builds } from './builds.ts'
import type { Core } from './core.ts'
import { can, must } from './roles.ts'
import { AppError, type User } from './types.ts'
import { body, json, type Route } from './web.ts'

/** Связь с демо-сервером. Его может не быть: прототип тогда работает сам, а платформа как обычно. */
export class Demo {
  core: Core
  builds: Builds
  socket: string
  /** Магазины разных проектов не смешиваются. */
  project: string
  onChange: (store: string, v: number) => void = () => {}
  private sent = ''
  constructor(core: Core, builds: Builds, socket: string, project: string) { this.core = core; this.builds = builds; this.socket = socket; this.project = project }

  private ask(method: string, path: string, data?: unknown): Promise<{ status: number; data: any }> {
    return new Promise((ok, no) => {
      const off = () => no(new AppError(503, 'Демо-сервер не отвечает. Прототип работает, но изменения останутся только в этом окне'))
      if (!this.socket || !existsSync(this.socket)) return off()
      const raw = data === undefined ? undefined : typeof data === 'string' ? data : JSON.stringify(data)
      const r = request({ socketPath: this.socket, path, method, timeout: 8000, headers: raw ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) } : {} }, (res) => { const l: Buffer[] = []; res.on('data', (c) => l.push(c)); res.on('end', () => { try { ok({ status: res.statusCode!, data: JSON.parse(Buffer.concat(l).toString('utf8')) }) } catch { off() } }); res.on('error', off) })
      r.on('error', off); r.on('timeout', () => { r.destroy() }); r.end(raw)
    })
  }
  private async go(method: string, path: string, data?: unknown) {
    const r = await this.ask(method, path, data)
    if (r.status >= 400) throw new AppError(r.status, r.data.error ?? 'Демо-сервер не справился')
    return r.data
  }
  /** Правила берём из последней сборки прототипа. Второй копии нет: это тот же код, что в странице. */
  private async fresh() {
    const b = this.builds.last(), path = b && this.builds.dataPath(b.n)
    if (!path || !existsSync(path)) return
    const text = readFileSync(path, 'utf8'), sha = createHash('sha256').update(text).digest('hex')
    if (this.sent === sha) return
    const now = await this.go('GET', '/info')
    if (now.code !== sha) await this.go('PUT', '/code', text)
    this.sent = sha
  }
  store(me: User, which: unknown) {
    return which === 'common' ? `${this.project}-common` : `${this.project}-u-${me.id.replace(/^agent-/, '')}`
  }
  async info() {
    try { await this.fresh(); const i = await this.go('GET', '/info'); return { ready: !!i.code, running: i.running as boolean, scenes: i.scenes ?? [], tries: i.tries ?? [], commands: i.commands ?? [] } } catch (e) { if (!(e instanceof AppError)) throw e; return { ready: false, running: false, off: e.message, scenes: [], tries: [], commands: [] } }
  }
  async state(me: User, which: unknown) { await this.fresh(); return this.go('POST', '/state', { store: this.store(me, which) }) }
  async run(me: User, which: unknown, call: unknown) {
    await this.fresh()
    const id = this.store(me, which), r = await this.go('POST', '/run', { store: id, who: me.name, call })
    if (!r.refused) this.onChange(id, r.v)
    return r
  }
  async reset(me: User, which: unknown, scene: unknown) {
    if (which === 'common') must(me, 'decide')
    await this.fresh()
    const id = this.store(me, which), r = await this.go('POST', '/reset', { store: id, who: me.name, scene: scene ?? '' })
    if (r.refused) throw new AppError(400, r.refused)
    this.onChange(id, r.v)
    return r
  }
  async control(me: User, op: unknown) {
    must(me, 'decide')
    const r = await this.go('POST', '/control', { op })
    this.sent = ''
    this.onChange('*', 0)
    return r
  }
}
export const demoRoutes = (demo: Demo): Route => async ({ key, q, me, req, res }) => {
  const say = (v: unknown, s = 200) => { json(res, s, v); return true }
  if (key === 'GET /demo') return say({ ...(await demo.info()), may: can(me, 'decide'), stores: { mine: demo.store(me, 'mine'), common: demo.store(me, 'common') } })
  if (key === 'GET /demo/state') { const s = await demo.state(me, q.get('store') ?? 'mine'); return say(q.get('brief') ? { v: s.v, at: s.at, summary: s.summary, log: s.log } : { v: s.v, state: s.state, summary: s.summary, log: s.log.slice(0, 50) }) }
  if (key === 'POST /demo/run') { const b = await body(req); return say(await demo.run(me, b.store, { name: b.name, fields: b.fields, session: b.session, patch: b.patch })) }
  if (key === 'POST /demo/reset') { const b = await body(req); return say(await demo.reset(me, b.store, b.scene)) }
  if (key === 'POST /demo/control') return say(await demo.control(me, (await body(req)).op))
}
