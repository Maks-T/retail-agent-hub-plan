import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import type { Core } from './core.ts'
import { MAX_FILE } from './files.ts'
import type { Contract, Pieces } from './pieces.ts'
import { AppError, isGuest, isScreen, type Place, type PlaceView, SHARED, type User } from './types.ts'
import { unzip, zip } from './zip.ts'

type Row = Record<string, any>
export type Part = { id: string; title: string; n: number; sha: string; accepted: boolean }
export type Broken = { id: string; file: string; line: number; text: string }
export type Build = { n: number; kind: 'main' | 'draft'; screen: string | null; key: string; parts: Part[]; versions: Record<string, string>; broken: Broken[]; size: number; published: boolean; author: string; at: string }
const KEEP = 10
const OFF = 'Сборка сейчас недоступна: служба сборки не отвечает. Обсуждения и согласование работают. Владельцу сервера: systemctl status plan-build'

/** Сборки прототипа. В хаб идёт только состав, сам HTML лежит в кэше и собирается заново, когда понадобится. */
export class Builds {
  core: Core
  pieces: Pieces
  dir: string
  socket: string
  time = 65_000
  private line: Promise<unknown> = Promise.resolve()
  private running = new Map<string, Promise<Build>>()
  constructor(core: Core, pieces: Pieces, dir: string, socket: string) {
    this.core = core
    this.pieces = pieces
    this.dir = dir
    this.socket = socket
  }
  private get db() {
    return this.core.db
  }
  private row(r: Row): Build {
    return { ...r, parts: JSON.parse(r.parts), versions: JSON.parse(r.versions), broken: JSON.parse(r.broken), published: !!r.published } as Build
  }
  get(n: number): Build {
    const r = this.db.prepare('SELECT * FROM builds WHERE n = ?').get(n) as Row | undefined
    if (!r) throw new AppError(404, `Сборки ${n} нет`)
    return this.row(r)
  }
  last(): Build | null {
    const r = this.db.prepare("SELECT * FROM builds WHERE kind = 'main' ORDER BY n DESC LIMIT 1").get() as Row | undefined
    return r ? this.row(r) : null
  }
  /** Короткий вид: состав без отпечатков, контракты экранов, что изменилось с прошлой сборки. */
  view(b: Build) {
    const prev = this.db.prepare("SELECT * FROM builds WHERE kind = 'main' AND n < ? ORDER BY n DESC LIMIT 1").get(b.n) as Row | undefined
    const was = new Map((prev ? this.row(prev).parts : []).map((p) => [p.id, p.sha]))
    const { key: _, parts, ...rest } = b
    return {
      ...rest,
      screens: parts.filter((p) => isScreen(p.id)).map((p) => { const c = this.contract(p.sha); return { id: p.id, title: p.title, n: p.n, accepted: p.accepted, states: c?.states ?? {}, block: c?.block ?? null } }),
      changed: parts.filter((p) => was.get(p.id) !== p.sha).map((p) => p.id),
      removed: [...was.keys()].filter((id) => !parts.some((p) => p.id === id)),
    }
  }
  private contract(sha: string): Contract | null {
    try { return this.pieces.contract(sha) } catch { return null }
  }
  list() {
    return (this.db.prepare("SELECT * FROM builds WHERE kind = 'main' ORDER BY n DESC LIMIT 50").all() as Row[]).map((r) => { const b = this.row(r); return { n: b.n, at: b.at, author: b.author, published: b.published, size: b.size, screens: b.parts.filter((p) => isScreen(p.id)).length, broken: b.broken.length } })
  }

  /** Согласованный кусочек, а пока его нет, последнее предложение. У экрана draft берётся предложение. */
  compose(draft?: string): Part[] {
    const out: Part[] = []
    for (const s of this.core.listScreens()) {
      if (!isScreen(s.id) && !SHARED.includes(s.id)) continue
      if (s.skip && s.id !== draft) continue
      const p = this.pieces.current(s.id, s.id === draft)
      if (p) out.push({ id: s.id, title: this.contract(p.sha)?.title ?? s.title, n: p.n, sha: p.sha, accepted: p.accepted })
    }
    return out
  }
  /** Разошлась ли последняя сборка с тем, что есть сейчас. Служба не отвечает: сравниваем только состав. */
  async stale() {
    const last = this.last()
    if (!last) return true
    if (JSON.stringify(last.parts) !== JSON.stringify(this.compose())) return true
    return (await this.ready()) && JSON.stringify(this.seen.versions) !== JSON.stringify(last.versions)
  }
  /** quiet: собралась сама при открытии процесса, в «Новое» не пишем. */
  async make(me: User, draft?: string, quiet = false): Promise<{ build: Build; fresh: boolean }> {
    if (isGuest(me)) throw new AppError(403, 'Собирают прототип участники проекта')
    if (draft !== undefined && !this.pieces.current(draft, true)) throw new AppError(409, 'У этой карточки ещё нет кусочка: смотреть нечего')
    const parts = this.compose(draft)
    if (!parts.some((p) => isScreen(p.id))) throw new AppError(409, 'Собирать пока нечего: ни у одного экрана нет кусочка')
    const versions = await this.versions()
    // состав тот же, что и у обычной сборки: отдельная не нужна
    const key = createHash('sha256').update(JSON.stringify([versions, parts])).digest('hex')
    const same = this.db.prepare("SELECT * FROM builds WHERE key = ? AND (kind = 'main' OR ? = 'draft') ORDER BY n DESC LIMIT 1").get(key, draft === undefined ? 'main' : 'draft') as Row | undefined
    if (same) {
      await this.html(same.n)
      return { build: this.get(same.n), fresh: false }
    }
    const id = `${draft === undefined ? 'main' : 'draft'}:${key}`
    let run = this.running.get(id)
    const fresh = !run
    if (!run) {
      run = this.queue(async () => {
        const n = ((this.db.prepare('SELECT max(n) m FROM builds').get() as Row).m ?? 0) + 1
        const r = await this.call(n, parts)
        this.store(n, r.html, r.rules)
        this.core.tx(() => {
          this.db.prepare('INSERT INTO builds(n, kind, screen, key, parts, versions, broken, size, published, author, at) VALUES (?,?,?,?,?,?,?,?,0,?,?)').run(n, draft === undefined ? 'main' : 'draft', draft ?? null, key, JSON.stringify(parts), JSON.stringify(versions), JSON.stringify(r.broken), r.html.length, me.id, this.core.now())
          const changed = this.view(this.get(n)).changed
          if (draft === undefined && !quiet) this.core.log(me, 'prototype', null, { proto_n: n, build: true, why: `собран из кусочков, изменилось: ${changed.length}` })
        })
        this.prune()
        return this.get(n)
      }).finally(() => this.running.delete(id))
      this.running.set(id, run)
    }
    return { build: await run, fresh }
  }
  /** Пробная сборка с чужими кусочками поверх нынешних: так смотрят правку до решения. */
  async tryOut(over: Record<string, string>, label: string): Promise<Build> {
    const parts = this.compose().map((p) => (over[p.id] ? { ...p, sha: over[p.id] } : p))
    for (const [id, sha] of Object.entries(over)) if (!parts.some((p) => p.id === id)) parts.push({ id, title: this.contract(sha)?.title ?? id, n: 0, sha, accepted: false })
    return this.queue(async () => {
      const versions = await this.versions(), n = ((this.db.prepare('SELECT max(n) m FROM builds').get() as Row).m ?? 0) + 1, r = await this.call(n, parts)
      this.store(n, r.html, r.rules)
      this.db.prepare('INSERT INTO builds(n, kind, screen, key, parts, versions, broken, size, published, author, at) VALUES (?,?,?,?,?,?,?,?,0,?,?)').run(n, 'draft', label, `${label}:${n}`, JSON.stringify(parts), JSON.stringify(versions), JSON.stringify(r.broken), r.html.length, 'agent', this.core.now())
      this.prune(n)
      return this.get(n)
    })
  }
  /** Место комментария: сборка, состояние и точка на экране. */
  place(v: any, id: string): Place | null {
    if (v === undefined || v === null) return null
    // в открытой шторке y считают от её верха: 10 + пиксели / 1000, h там же в тысячах пикселей
    const num = (x: unknown, max = 1): x is number => typeof x === 'number' && x >= 0 && x <= max
    if (typeof v !== 'object' || !Number.isInteger(v.build) || !num(v.x) || !num(v.y, 20)) throw new AppError(400, 'place: build, номер сборки, state, x и y долями страницы, у области ещё w и h')
    if ((v.w !== undefined || v.h !== undefined) && !(num(v.w) && num(v.h, 20) && v.w >= 0.005 && v.h >= 0.001 && v.x + v.w <= 1.001)) throw new AppError(400, 'Область: w и h долями страницы, она не выходит за край')
    if (v.to !== undefined && (v.w !== undefined || !num(v.to?.x) || !num(v.to?.y, 20) || Math.hypot(v.to.x - v.x, v.to.y - v.y) < 0.005)) throw new AppError(400, 'Стрелка: to, конец x и y долями страницы, не там же, где начало')
    const part = this.get(v.build).parts.find((p) => p.id === id)
    const state = String(v.state ?? '')
    if (part ? !Object.hasOwn(this.contract(part.sha)?.states ?? {}, state) : state) throw new AppError(400, `Состояния «${state.slice(0, 40)}» у экрана нет`)
    if (v.side !== undefined && !['phone', 'tablet', 'desktop'].includes(v.side)) throw new AppError(400, 'place.side: phone, tablet или desktop')
    const cut = (x: number) => Math.round(x * 1e4) / 1e4, view = this.seenView(v.view)
    return { build: v.build, state, x: cut(v.x), y: cut(v.y), ...(v.side === 'tablet' || v.side === 'desktop' ? { side: v.side as 'tablet' | 'desktop' } : {}), ...(v.w !== undefined ? { w: cut(v.w), h: cut(v.h) } : {}), ...(v.to ? { to: { x: cut(v.to.x), y: cut(v.to.y) } } : {}), ...(view ? { view } : {}) }
  }
  /** Что было открыто под отметкой. Присылает страница, поэтому берём только короткие строки. */
  private seenView(v: any): PlaceView | null {
    if (v === undefined || v === null) return null
    const line = (x: unknown, max: number) => typeof x === 'string' && x.length <= max
    if (typeof v !== 'object' || !line(v.layer, 120) || !line(v.sign, 20) || !Array.isArray(v.steps) || v.steps.length > 20 || v.steps.some((s: any) => !line(s?.t, 80) || !s.t || !Number.isInteger(s.n) || s.n < 0 || s.n > 500)) throw new AppError(400, 'place.view: layer, sign и steps, до 20 нажатий')
    return { layer: v.layer, sign: v.sign, steps: v.steps.map((s: any) => ({ t: s.t, n: s.n })) }
  }
  /** Экран с тех пор переделали: на нынешнем виде отметка может стоять не там. */
  moved(id: string, n: number): { at: string } | null {
    const r = this.db.prepare('SELECT parts, at FROM builds WHERE n = ?').get(n) as Row | undefined, was = r && (JSON.parse(r.parts) as Part[]).find((p) => p.id === id)?.sha, now = this.pieces.current(id, true)?.sha
    return r && was && now && was !== now ? { at: r.at } : null
  }
  /** Проверка без сохранения: запреты рядом с нынешними общими кусочками и пробная сборка. */
  async check(me: User, id: string) {
    if (isGuest(me)) throw new AppError(403, 'Проверяют кусочки участники проекта')
    const p = this.pieces.current(id, true)
    if (!p) throw new AppError(409, 'У этой карточки ещё нет кусочка: проверять нечего')
    const problems = this.pieces.check(id, this.pieces.read(p.sha))
    let built: string | null = null
    const broken = problems.length ? [] : await this.queue(() => this.call(0, this.compose(id))).then((r) => r.broken, (e) => { if (e.status !== 422 && e.status !== 503) throw e; built = e.message; return [] })
    return { check: true, id, n: p.n, ok: !problems.length && !broken.length && !built, problems, broken, ...(built ? { error: built } : {}) }
  }
  /** Опубликованная сборка хранится всегда. */
  publish(me: User, n: number, on: boolean) {
    if (!me.human || !me.canVote) throw new AppError(403, 'Публикуют сборку люди с правом голоса')
    const b = this.get(n)
    if (b.kind !== 'main') throw new AppError(409, 'Это просмотр предложения. Опубликовать можно только общую сборку')
    this.core.tx(() => {
      this.db.prepare('UPDATE builds SET published = ? WHERE n = ?').run(on ? 1 : 0, n)
      this.core.log(me, 'prototype', null, { proto_n: n, build: true, why: on ? 'сборка опубликована' : 'сборка больше не опубликована' })
    })
    this.prune()
    return this.get(n)
  }

  /** Правила прототипа для демо-сервера, лежат рядом со сборкой. */
  dataPath(n: number) {
    return join(this.dir, `${n}.data.js`)
  }
  private path(n: number) {
    return join(this.dir, `${n}.html`)
  }
  private store(n: number, html: Buffer, rules?: Buffer | null) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    writeFileSync(`${this.path(n)}.part`, html, { mode: 0o600 })
    renameSync(`${this.path(n)}.part`, this.path(n))
    if (rules) writeFileSync(this.dataPath(n), rules, { mode: 0o600 })
  }
  /** Файл сборки. Нет в кэше: собирается заново по сохранённому составу. */
  async html(n: number): Promise<string> {
    const b = this.get(n)
    if (existsSync(this.path(n))) return this.path(n)
    const id = `again:${n}`
    if (!this.running.has(id)) this.running.set(id, this.queue(async () => { if (!existsSync(this.path(n))) { const r = await this.call(n, b.parts); this.store(n, r.html, r.rules) }; this.prune(n); return b }).finally(() => this.running.delete(id)))
    await this.running.get(id)
    return this.path(n)
  }
  private prune(keep?: number) {
    const stay = new Set((this.db.prepare('SELECT n FROM (SELECT n FROM builds ORDER BY n DESC LIMIT ?) UNION SELECT n FROM builds WHERE published = 1').all(KEEP) as Row[]).map((r) => r.n as number))
    const last = this.last()
    if (last) stay.add(last.n)
    if (keep) stay.add(keep)
    for (const f of readdirSync(this.dir)) { const n = Number(f.match(/^(\d+)\.(html|data\.js)$/)?.[1]); if (n && !stay.has(n)) rmSync(join(this.dir, f), { force: true }) }
  }

  /** Одна сборка за раз, остальные ждут. */
  private waiting = 0
  private queue<T>(fn: () => Promise<T>): Promise<T> {
    if (this.waiting >= 5) return Promise.reject(new AppError(429, 'Сборок в очереди уже пять. Подождите минуту'))
    this.waiting++
    const run = this.line.then(fn, fn).finally(() => { this.waiting-- })
    this.line = run.catch(() => {})
    return run
  }
  private send(method: 'GET' | 'POST', body: Buffer | null, time: number): Promise<{ status: number; data: Buffer }> {
    return new Promise((ok, no) => {
      const off = () => no(new AppError(503, OFF))
      if (!this.socket) return off()
      const r = request({ socketPath: this.socket, method, path: '/', headers: { host: 'build', ...(body ? { 'content-length': body.length } : {}) } }, (res) => {
        const parts: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => { size += c.length; if (size > MAX_FILE * 1.5) { r.destroy(); no(new AppError(413, 'Прототип получился больше 50 МБ. Уменьшите картинки')) } else parts.push(c) })
        res.on('end', () => ok({ status: res.statusCode!, data: Buffer.concat(parts) }))
        res.on('error', () => no(new AppError(502, 'Сборка прервалась: сборщику не хватило памяти или времени. Прежний прототип доступен')))
      })
      let sent = false
      const timer = setTimeout(() => { r.destroy(); no(new AppError(504, 'Сборщик не ответил вовремя. Прежний прототип доступен')) }, time)
      r.on('close', () => clearTimeout(timer))
      r.on('socket', (s) => s.on('connect', () => { sent = true }))
      r.on('error', () => (sent ? no(new AppError(502, 'Сборка прервалась: сборщику не хватило памяти или времени. Прежний прототип доступен')) : off()))
      r.end(body ?? undefined)
    })
  }
  private async versions(): Promise<Record<string, string>> {
    const r = await this.send('GET', null, 3000)
    return JSON.parse(r.data.toString('utf8'))
  }
  private seen: { at: number; ok: boolean; versions: Record<string, string> | null } = { at: 0, ok: false, versions: null }
  /** Работает ли служба. Спрашиваем не чаще раза в десять секунд. */
  async ready() {
    if (Date.now() - this.seen.at > 10_000) { const versions = await this.versions().catch(() => null); this.seen = { at: Date.now(), ok: !!versions, versions } }
    return this.seen.ok
  }
  private async call(n: number, parts: Part[]): Promise<{ html: Buffer; rules: Buffer | null; broken: Broken[] }> {
    const titles = Object.fromEntries((this.db.prepare('SELECT id, title FROM screens').all() as Row[]).filter((s) => isScreen(s.id)).map((s) => [s.id, s.title]))
    const files = parts.flatMap((p) => [...this.pieces.read(p.sha)].map(([name, data]) => ({ name: `${p.id}/${name}`, data })))
    const job = { build: String(n), items: parts.map(({ id, title, accepted }) => ({ id, title, accepted })), titles }
    const r = await this.send('POST', zip([{ name: 'job.json', data: Buffer.from(JSON.stringify(job)) }, ...files], null), this.time)
    if (r.status !== 200) {
      let why = 'Сборка не удалась'
      try { why = JSON.parse(r.data.toString('utf8')).error } catch {}
      throw new AppError(r.status === 504 ? 504 : 422, `${why}. Прежний прототип доступен`)
    }
    const out = unzip(r.data, { files: 3, bytes: MAX_FILE * 2 })
    const html = out.get('index.html')!
    if (html.length > MAX_FILE) throw new AppError(413, 'Прототип получился больше 50 МБ. Уменьшите картинки')
    return { html, rules: out.get('data.js') ?? null, broken: JSON.parse(out.get('result.json')!.toString('utf8')).broken }
  }
  read(n: number) {
    return readFileSync(this.path(n))
  }
}
