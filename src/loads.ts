import type { Auth } from './auth.ts'
import type { Config } from './config.ts'
import type { Core } from './core.ts'
import { type Back, load } from './load.ts'
import { must } from './roles.ts'
import type { Schemes } from './schemes.ts'
import { AppError, type User } from './types.ts'
import { body, json, type Route } from './web.ts'

type Row = Record<string, any>
type Job = { kind: 'look' | 'load'; by: string; at: string; log: string[]; state: 'run' | 'done' | 'fail'; error?: string; id?: number }

/** Запомнить загрузку, чтобы её можно было вернуть. */
export function keepLoad(core: Core, me: User, log: string[], back?: Back) {
  if (back && Object.values(back).some((l) => l.length)) return Number(core.db.prepare('INSERT INTO loads(at, by, log, back) VALUES (?,?,?,?)').run(core.now(), me.id, JSON.stringify(log.slice(-400)), JSON.stringify(back)).lastInsertRowid)
}
/** Загрузка кнопкой: посмотреть, занести, вернуть. То же, что plan load на сервере. */
export class Loads {
  core: Core
  schemes: Schemes
  cfg: Config
  auth: Auth
  job: Job | null = null
  onChange: () => void = () => {}
  constructor(core: Core, schemes: Schemes, cfg: Config, auth: Auth) { this.core = core; this.schemes = schemes; this.cfg = cfg; this.auth = auth }
  private get db() { return this.core.db }
  view() {
    return { job: this.job, list: (this.db.prepare('SELECT * FROM loads ORDER BY id DESC LIMIT 20').all() as Row[]).map((r) => { const b = JSON.parse(r.back) as Back; return { id: r.id as number, at: r.at as string, by: r.by as string, undone: r.undone as string | null, log: JSON.parse(r.log) as string[], count: { editions: b.editions.length, schemes: b.schemes.length, links: b.links.length, tables: b.tables.length } } }) }
  }
  start(me: User, kind: unknown) {
    must(me, 'people', 'архитектор')
    if (kind !== 'look' && kind !== 'load') throw new AppError(400, 'kind: look или load')
    if (this.job?.state === 'run') throw new AppError(409, 'Загрузка уже идёт')
    const job: Job = { kind, by: me.id, at: this.core.now(), log: [], state: 'run' }
    this.job = job
    let told = 0
    const say = (s: string) => { job.log.push(s); if (Date.now() - told > 700) { told = Date.now(); this.onChange() } }
    void load(this.cfg, this.db, this.auth, say, kind === 'load').then((b) => ({ b, e: null }), (e) => ({ b: e.back as Back | undefined, e })).then(({ b, e }) => {
      if (kind === 'load') job.id = keepLoad(this.core, me, job.log, b)
      job.state = e ? 'fail' : 'done'
      if (e) job.error = e.message
      this.onChange()
    })
    this.onChange()
    return { ok: true }
  }
  /** Вернуть загрузку. Что с тех пор приняли или изменили люди, остаётся. */
  undo(me: User, id: number) {
    must(me, 'people', 'архитектор')
    const r = this.db.prepare('SELECT * FROM loads WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new AppError(404, 'Такой загрузки нет')
    if (r.undone) throw new AppError(409, 'Эту загрузку уже вернули')
    const b = JSON.parse(r.back) as Back, left: string[] = []
    return this.core.tx(() => {
      for (const e of b.editions) {
        const now = this.db.prepare('SELECT status FROM editions WHERE id = ?').get(e.id) as Row | undefined
        if (now?.status !== 'proposed') { left.push(`№${e.screen}: ${now?.status === 'accepted' ? 'уже принято' : 'с тех пор изменилось'}`); continue }
        this.db.prepare("UPDATE editions SET status = 'rejected', reason = 'Вернули загрузку' WHERE id = ?").run(e.id)
        // прежнее предложение снова ждёт решения, его отметки на месте
        if (e.was !== null) this.db.prepare("UPDATE editions SET status = 'proposed' WHERE id = ? AND status = 'replaced'").run(e.was)
        this.core.log(me, 'rejected', e.screen, { why: 'Вернули загрузку' })
      }
      for (const t of b.tables) { const now = this.core.tables.get(t.id); if (now.latest_n !== t.n) { left.push(`${now.title}: с тех пор изменилась`); continue } this.core.tables.update(me, t.id, { base_n: t.n, restore_n: t.was, why: 'Вернули загрузку' }) }
      for (const s of b.schemes) { const d = this.db.prepare('SELECT status, process FROM scheme_versions WHERE id = ?').get(s) as Row | undefined; if (d?.status === 'draft') this.schemes.drop(me, s); else if (d?.status === 'live') left.push(`Схема ${d.process}: уже опубликована, вернуть можно в её версиях`) }
      const ids = b.links.filter((x) => this.db.prepare('SELECT 1 FROM links WHERE id = ?').get(x))
      if (ids.length) this.core.links.update(me, ids.map((x) => ({ op: 'delete', link_id: x })))
      for (const x of b.parts) this.db.prepare('DELETE FROM parts WHERE id = ?').run(x)
      for (const x of b.moved) this.db.prepare('DELETE FROM moved WHERE screen_id = ?').run(x)
      this.db.prepare('UPDATE loads SET undone = ? WHERE id = ?').run(this.core.now(), id)
      this.onChange()
      return { ok: true, left }
    })
  }
}
export const loadRoutes = (x: Loads): Route => async ({ key, p, me, req, res }) => {
  const say = (v: unknown, s = 200) => { json(res, s, v); return true }
  if (key === 'GET /loads') { must(me, 'people', 'архитектор'); return say(x.view()) }
  if (key === 'POST /loads') return say(x.start(me, (await body(req)).kind), 202)
  const m = p.match(/^\/loads\/(\d+)\/undo$/)
  if (m && req.method === 'POST') return say(x.undo(me, Number(m[1])))
}
