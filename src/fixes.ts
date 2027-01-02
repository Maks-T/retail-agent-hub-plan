import { createHash, randomBytes } from 'node:crypto'
import type { Builds } from './builds.ts'
import type { Core } from './core.ts'
import { clean, diff } from './diff.ts'
import type { Asks } from './fix-asks.ts'
import { FixSpecs } from './fix-specs.ts'
import type { PieceFiles, Pieces } from './pieces.ts'
import { PieceError } from './pieces.ts'
import type { Processes } from './processes.ts'
import { can, isBoss, must } from './roles.ts'
import { APP, AppError, DATA, type FileRef, isGuest, isScreen, KIT, type Place, type User } from './types.ts'
import { text } from './web.ts'

type Row = Record<string, any>
type Change = { base: string; sha: string }
export type FixState = 'wait' | 'work' | 'sent' | 'accepted' | 'back' | 'dropped'
const LABEL: Record<FixState, string> = { wait: 'Ждёт агента', work: 'Агент работает', sent: 'Агент прислал', accepted: 'Принято', back: 'Вернули как было', dropped: 'Отменена' }
/** Агент обращался не раньше: считаем, что он за работой. */
const NEAR = 10 * 60_000
const DAY = 86_400_000, sha = (s: string) => createHash('sha256').update(s).digest('hex')
const TEXT = /\.(tsx?|jsx?|json|css|md|svg)$/

/**
 * Быстрая правка: место, просьба, ссылка агенту, вариант, решение.
 * Вариант хранится отдельно от редакций: до «Принять» прототип и ТЗ не меняются.
 */
export class Fixes {
  core: Core
  pieces: Pieces
  builds: Builds
  processes: Processes
  /** Вопросы агента и сверка с процессом: подключает Asks. */
  asks!: Asks
  specs = new FixSpecs(this)
  /** Кто смотрит страницу, узнаёт сразу. */
  onChange: (id: number) => void = () => {}
  constructor(core: Core, pieces: Pieces, builds: Builds, processes: Processes) { this.core = core; this.pieces = pieces; this.builds = builds; this.processes = processes }
  private get db() { return this.core.db }

  row(id: number): Row {
    const r = this.db.prepare('SELECT * FROM fixes WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new AppError(404, 'Такой правки нет')
    return r
  }
  private changes(r: Row): Record<string, Change> { return JSON.parse(r.files ?? '{}') }
  round(id: number) { return ((this.db.prepare('SELECT max(round) m FROM fix_events WHERE fix_id = ?').get(id) as Row).m ?? 1) as number }
  /** Шаг работы. own: это платформа видела сама, остальное прислал агент. */
  /** Последнее обращение агента по ссылке. После перезапуска берём его последний шаг. */
  private contact = new Map<number, number>()
  touch(id: number) {
    const was = this.pulse(id).on
    this.contact.set(id, Date.parse(this.core.now()))
    if (!was && this.pulse(id).on) this.onChange(id)
  }
  /** На связи ли агент. Человек ответил, а агент после этого не приходил: он об ответе ещё не знает. */
  pulse(id: number): { on: boolean; seen: string | null } {
    const r = this.db.prepare("SELECT max(CASE WHEN kind NOT IN ('answer','again','accepted','back') THEN at END) agent, max(CASE WHEN kind IN ('answer','again') THEN at END) human FROM fix_events WHERE fix_id = ?").get(id) as Row, seen = Math.max(this.contact.get(id) ?? 0, r.agent ? Date.parse(r.agent) : 0)
    return { on: !!seen && (!r.human || seen > Date.parse(r.human)) && Date.parse(this.core.now()) - seen < NEAR, seen: seen ? new Date(seen).toISOString() : null }
  }
  event(id: number, e: { kind: string; title: string; text?: string; state?: 'doing' | 'done' | 'bad'; own?: boolean; round?: number }) {
    const round = e.round ?? this.round(id)
    this.db.prepare('INSERT INTO fix_events(fix_id, round, at, kind, title, text, state, own) VALUES (?,?,?,?,?,?,?,?)').run(id, round, this.core.now(), e.kind, clean(e.title).slice(0, 200), clean(e.text ?? '').slice(0, 4000), e.state ?? 'done', e.own ? 1 : 0)
    this.onChange(id)
  }
  private set(id: number, state: FixState, more: Row = {}) {
    const k = Object.entries({ state, ...more })
    this.db.prepare(`UPDATE fixes SET ${k.map(([x]) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map(([, v]) => v), id)
  }

  create(me: User, p: { screen_id?: unknown; process?: unknown; text?: unknown; place?: Place | null; files?: unknown; kind?: unknown; notes?: unknown }) {
    must(me, 'fix')
    if (!me.human) throw new AppError(403, 'Задание агенту даёт человек')
    const t = text(p.text, 'Что изменить', 4000), kind = p.kind === 'task' ? 'task' : 'fix'
    const screen = p.screen_id ? this.core.screenRow(String(p.screen_id)).id : null, process = p.process ? this.processes.raw(String(p.process)).id : null
    if (!screen && !process) throw new AppError(400, 'Укажите экран или процесс')
    const about = this.talks(p.notes, screen), pics = about.flatMap((n) => this.talk(n.id).flatMap((m) => m.files)).filter((f) => f.mime.startsWith('image/')).map((f) => f.sha)
    const shots = [...new Set([...(Array.isArray(p.files) ? p.files.map(String) : []), ...pics])].slice(0, 10), place = p.place ?? (about.length === 1 ? about[0].place : null)
    for (const s of shots) if (!this.core.file(s)) throw new AppError(400, 'Файл не найден, загрузите его заново')
    const id = this.core.tx(() => {
      const id = Number(this.db.prepare('INSERT INTO fixes(screen_id, process, state, text, place, shot, author, at, kind, build) VALUES (?,?,?,?,?,?,?,?,?,?)').run(screen, process, 'wait', t, place ? JSON.stringify(place) : null, JSON.stringify(shots), me.id, this.core.now(), kind, this.builds.last()?.n ?? null).lastInsertRowid)
      for (const n of about) this.db.prepare('INSERT INTO fix_notes(note_id, fix_id) VALUES (?,?)').run(n.id, id)
      this.core.log(me, 'fix', screen, { fix_id: id, text: t.slice(0, 200), process, notes: about.length ? about.map((n) => n.id) : undefined })
      return id
    })
    this.onChange(id)
    return { id, ...this.link(me, id) }
  }
  /** Обсуждения, по которым правка: открытые ветки этого же экрана. У заявок и общих тем свой путь. */
  private talks(v: unknown, screen: string | null) {
    if (v === undefined || v === null) return []
    if (!Array.isArray(v) || v.length > 20) throw new AppError(400, 'notes: до 20 номеров обсуждений')
    return [...new Set(v.map(Number))].map((id) => {
      const n = this.db.prepare('SELECT id, screen_id, parent_id, resolved_at, issue, theme FROM notes WHERE id = ?').get(id) as Row | undefined
      if (!n || n.parent_id || !screen || n.screen_id !== screen) throw new AppError(400, `К-${id}: нужно обсуждение этого же экрана`)
      if (n.issue || n.theme) throw new AppError(400, `К-${id}: у заявки и общей темы решение записывают отдельно`)
      if (n.resolved_at) throw new AppError(409, `К-${id}: обсуждение уже закрыто`)
      const live = this.db.prepare("SELECT f.id FROM fix_notes x JOIN fixes f ON f.id = x.fix_id WHERE x.note_id = ? AND f.state IN ('wait','work','sent')").get(id) as Row | undefined
      if (live) throw new AppError(409, `По К-${id} уже идёт правка З-${live.id}`)
      return { id, place: this.core.placeOf(id) }
    })
  }
  /** Вся ветка по порядку: кто и что написал. */
  talk(id: number) {
    return (this.db.prepare('SELECT author, text, files FROM notes WHERE id = ? OR parent_id = ? ORDER BY id').all(id, id) as Row[]).map((m) => ({ name: this.core.users.get(m.author)?.name ?? 'Участник', text: m.text as string, files: JSON.parse(m.files) as FileRef[] })).filter((m) => m.text || m.files.length)
  }
  notes(id: number) {
    return this.db.prepare('SELECT n.id, n.screen_id, n.text, n.author, n.resolved_at, n.shots, x.closed FROM fix_notes x JOIN notes n ON n.id = x.note_id WHERE x.fix_id = ? ORDER BY n.id').all(id) as Row[]
  }
  /** Приняли: ветки закрываются как решённые. Ту, где ещё ждёт ответа снимок, оставляем. */
  private closeTalks(me: User, id: number) {
    const l = this.notes(id).filter((n) => !n.resolved_at && !(n.shots && JSON.parse(n.shots).state === 'waiting')).map((n) => n.id as number)
    if (l.length) this.core.closeNotes(me, l, { reason: 'done' })
    for (const n of l) this.db.prepare('UPDATE fix_notes SET closed = 1 WHERE fix_id = ? AND note_id = ?').run(id, n)
    return l
  }
  /** Вернули: открываем только то, что закрыла эта правка. */
  private openTalks(me: User, id: number) {
    for (const n of this.notes(id)) if (n.closed && n.resolved_at) this.core.resolveNote(me, n.id, false)
    this.db.prepare('UPDATE fix_notes SET closed = 0 WHERE fix_id = ?').run(id)
  }
  /** Новая ссылка гасит прежнюю. В базе только отпечаток: показать её второй раз нельзя. */
  link(me: User, id: number) {
    must(me, 'fix')
    const r = this.row(id)
    if (!['wait', 'work', 'sent'].includes(r.state)) throw new AppError(409, 'Правка закрыта, ссылка не нужна')
    const token = randomBytes(32).toString('base64url'), expires = new Date(Date.parse(this.core.now()) + DAY).toISOString()
    this.db.prepare('UPDATE fix_links SET revoked = 1 WHERE fix_id = ?').run(id)
    this.db.prepare('INSERT INTO fix_links(hash, fix_id, expires, by) VALUES (?,?,?,?)').run(sha(token), id, expires, me.id)
    this.onChange(id)
    return { token, expires }
  }
  extend(me: User, id: number) {
    must(me, 'fix')
    const l = this.live(id)
    if (!l) throw new AppError(409, 'Действующей ссылки нет: создайте новую')
    const expires = new Date(Date.parse(this.core.now()) + DAY).toISOString()
    this.db.prepare('UPDATE fix_links SET expires = ? WHERE hash = ?').run(expires, l.hash)
    this.onChange(id)
    return { expires }
  }
  revoke(me: User, id: number) {
    must(me, 'fix')
    const n = Number(this.db.prepare('UPDATE fix_links SET revoked = 1 WHERE fix_id = ? AND revoked = 0').run(this.row(id).id).changes)
    this.onChange(id)
    return { revoked: n }
  }
  private live(id: number) {
    return this.db.prepare('SELECT * FROM fix_links WHERE fix_id = ? AND revoked = 0 AND expires > ?').get(id, this.core.now()) as Row | undefined
  }
  /** Правка по ссылке. Чужая, просроченная и отозванная отвечают одинаково. */
  byToken(token: string): Row | null {
    const l = this.db.prepare('SELECT * FROM fix_links WHERE hash = ? AND revoked = 0 AND expires > ?').get(sha(token), this.core.now()) as Row | undefined
    const r = l && (this.db.prepare('SELECT * FROM fixes WHERE id = ?').get(l.fix_id) as Row | undefined)
    return r && ['wait', 'work', 'sent'].includes(r.state) ? { ...r, expires: l!.expires } : null
  }

  list() {
    const last = new Map((this.db.prepare('SELECT fix_id, title, state, at FROM fix_events WHERE id IN (SELECT max(id) FROM fix_events GROUP BY fix_id)').all() as Row[]).map((e) => [e.fix_id, e]))
    return (this.db.prepare('SELECT id, screen_id, process, state, text, about, author, at, kind, done_by, done_at, (SELECT count(*) FROM fix_questions q WHERE q.fix_id = fixes.id AND q.answer IS NULL) asks FROM fixes ORDER BY id DESC LIMIT 300').all() as Row[]).map((r) => { const on = r.state === 'work' && !r.asks && this.pulse(r.id).on; return { ...r, on, agent: this.agent(r.id, r.author).name, label: r.state !== 'work' ? LABEL[r.state as FixState] : r.asks ? 'Агент спрашивает' : on ? LABEL.work : LABEL.wait, last: last.get(r.id) ?? null } })
  }
  /** Какие кусочки можно читать и менять по этой правке: сам экран или экраны процесса и общие части. */
  scope(r: Row): string[] {
    const own = r.screen_id ? [r.screen_id as string] : this.processes.screensIn(r.process).map((x) => x.id)
    for (const id of this.asks.allowed(r.id)) if (!own.includes(id)) own.push(id)
    return [...own.filter((id) => isScreen(id)), KIT, APP, DATA].filter((id) => id === r.screen_id || this.pieces.current(id, true))
  }
  /** Соседний экран передумали менять: присланное для него убираем. */
  forget(id: number, piece: string) { this.specs.forget(id, piece); const ch = this.changes(this.row(id)); if (!ch[piece]) return; delete ch[piece]; this.db.prepare('UPDATE fixes SET files = ? WHERE id = ?').run(JSON.stringify(ch), id) }
  view(me: User, id: number) {
    const r = this.row(id), l = this.live(id), code = !isGuest(me), ch = this.changes(r)
    return {
      id: r.id, screen_id: r.screen_id, process: r.process, state: r.state as FixState, label: LABEL[r.state as FixState], text: r.text, place: r.place && JSON.parse(r.place), author: r.author, at: r.at, kind: r.kind, about: r.about, notes: this.notes(id).map((n) => ({ id: n.id, screen: n.screen_id, text: n.text, author: n.author, open: !n.resolved_at })), questions: this.asks.view(id), specs: this.specs.view(id), ...this.pulse(id), agent: this.agent(id, r.author), build: r.build, done_by: r.done_by, done_at: r.done_at,
      shots: JSON.parse(r.shot ?? '[]').map((s: string) => this.core.file(s)), after: (JSON.parse(r.editions ?? 'null')?.build ?? null) as number | null,
      link: l ? { expires: l.expires, opened: l.opened } : null, round: this.round(id),
      events: (this.db.prepare('SELECT * FROM fix_events WHERE fix_id = ? ORDER BY id').all(id) as Row[]).map(({ fix_id: _, ...e }) => ({ ...e, own: !!e.own })),
      diff: this.diffOf(ch).map((d) => (code ? d : { ...d, hunks: [] })), code, screens: Object.keys(ch).length ? this.touched(ch) : [],
    }
  }
  private diffOf(ch: Record<string, Change>) {
    return Object.entries(ch).flatMap(([id, c]) => {
      const a = this.pieces.read(c.base), b = this.pieces.read(c.sha)
      return [...new Set([...a.keys(), ...b.keys()])].filter((f) => !a.get(f)?.equals(b.get(f) ?? Buffer.alloc(0)) || !b.has(f)).map((f) => ({ piece: id, file: f, kind: !a.has(f) ? 'new' : !b.has(f) ? 'gone' : 'edit', hunks: TEXT.test(f) ? diff(a.get(f)?.toString('utf8') ?? '', b.get(f)?.toString('utf8') ?? '') : [] }))
    })
  }
  /** Какие экраны изменятся: сам экран, а от общей части все, кто ею пользуется. */
  touched(ch: Record<string, Change>): string[] {
    const own = Object.keys(ch).filter(isScreen), words = new Set<string>()
    for (const d of this.diffOf(Object.fromEntries(Object.entries(ch).filter(([id]) => !isScreen(id))))) {
      const c = ch[d.piece], src = this.pieces.read(c.sha).get(d.file)?.toString('utf8') ?? ''
      if (d.file.endsWith('.css')) { for (const h of d.hunks) for (const m of cssAround(src, h.lines.filter((l) => l.t !== ' ').map((l) => l.s))) words.add(m) }
      else for (const w of partsAround(src, d.hunks)) words.add(w)
    }
    // общая часть пользуется другой общей частью: идём по цепочке, пока добавляются имена
    for (let again = true, n = 0; again && n < 6; n++) {
      again = false
      for (const id of [KIT, APP, DATA]) { const cur = ch[id]?.sha ?? this.pieces.current(id, true)?.sha; if (!cur) continue; for (const [f, d] of this.pieces.read(cur)) if (/\.tsx?$/.test(f)) for (const [name, body] of blocks(d.toString('utf8'))) if (!words.has(name) && [...words].some((w) => uses(body, w))) { words.add(name); again = true } }
    }
    const all = this.core.listScreens().filter((s) => isScreen(s.id) && !s.skip).filter((s) => { if (own.includes(s.id)) return true; const p = this.pieces.current(s.id, true); return !!p && words.size > 0 && [...this.pieces.read(p.sha)].some(([f, d]) => /\.tsx?$/.test(f) && [...words].some((w) => uses(d.toString('utf8'), w))) })
    return all.map((s) => s.id)
  }

  /** Чей агент работает. По ссылке вход не нужен, поэтому это агент того, кто её выдал. Какой программой он пользуется, не спрашиваем и не храним. */
  agent(id: number, author: string) {
    const who = (this.db.prepare('SELECT who FROM fix_agents WHERE fix_id = ?').get(id) as Row | undefined)?.who, by = (this.db.prepare('SELECT by FROM fix_links WHERE fix_id = ? ORDER BY revoked, expires DESC LIMIT 1').get(id) as Row | undefined)?.by ?? author
    return { name: (this.core.users.get(who ?? `agent-${by}`)?.name ?? 'Агент') as string }
  }
  /** Агент вошёл с токеном: знаем его точно. */
  named(id: number, who: string) { this.db.prepare('INSERT INTO fix_agents(fix_id, who) VALUES (?,?) ON CONFLICT DO UPDATE SET who = excluded.who').run(id, who) }

  // ---------- работа агента по ссылке
  /** Агент снова в деле: спросил или сверил. Присланный вариант ждёт следующего. */
  resume(r: Row) { if (r.state === 'wait') this.opened(r); else if (r.state === 'sent') this.set(r.id, 'work') }
  opened(r: Row) {
    const l = this.live(r.id)
    if (l && !l.opened) { this.db.prepare('UPDATE fix_links SET opened = ? WHERE hash = ?').run(this.core.now(), l.hash) }
    if (r.state === 'wait') { this.set(r.id, 'work'); this.event(r.id, { kind: 'open', title: 'Агент открыл ссылку', text: 'Прочитал задание', own: true }) }
  }
  files(r: Row) {
    return this.scope(r).map((id) => { const p = this.pieces.current(id, true); return { piece: id, files: p ? [...this.pieces.read(p.sha)].map(([name, d]) => ({ name, size: d.length, text: TEXT.test(name) })) : [] } })
  }
  file(r: Row, piece: string, name: string): Buffer {
    if (!this.scope(r).includes(piece)) throw new AppError(403, 'Эта ссылка открывает только свою правку. Она задевает другой экран: предложите, POST /screen')
    const ch = this.changes(r)[piece], cur = ch?.sha ?? this.pieces.current(piece, true)?.sha, d = cur && this.pieces.read(cur).get(name)
    if (!d) throw new AppError(404, 'Такого файла нет')
    return d
  }
  step(r: Row, p: { title?: unknown; text?: unknown; state?: unknown }) {
    const title = text(p.title, 'title', 200), state = p.state ?? 'done'
    if (!['doing', 'done', 'bad'].includes(state as string)) throw new AppError(400, 'state: doing, done или bad')
    if ((this.db.prepare('SELECT count(*) c FROM fix_events WHERE fix_id = ?').get(r.id) as Row).c > 400) throw new AppError(429, 'Слишком много шагов')
    if (r.state === 'wait') this.opened(r)
    this.event(r.id, { kind: 'step', title, text: text(p.text, 'text', 4000, false), state: state as 'done' })
    return { ok: true }
  }
  /** Вариант от агента: те же проверки, что у обычного кусочка, и пробная сборка. В прототип ничего не попадает. */
  async send(r: Row, p: { files?: unknown; edits?: unknown; spec?: unknown; about?: unknown }) {
    const about = text(p.about, 'about, что изменилось простыми словами', 1000), ok = this.scope(r), was = this.changes(r), next = new Map<string, PieceFiles>(), base: Record<string, string> = {}
    const split = (key: string) => { const i = key.indexOf('/'), id = key.slice(0, i); if (i < 1 || !ok.includes(id)) throw new AppError(403, `«${key.slice(0, 80)}»: можно менять только ${ok.map((x) => `${x}/`).join(', ')}. Правка задевает другой экран: предложите, POST /screen`); return [id, key.slice(i + 1)] as const }
    const open = (id: string) => { if (!next.has(id)) { const cur = this.pieces.current(id, true); base[id] = was[id]?.base ?? cur?.sha ?? ''; next.set(id, new Map(was[id] ? this.pieces.read(was[id].sha) : cur ? this.pieces.read(cur.sha) : [])) } return next.get(id)! }
    this.asks.ready(r)
    if (!p.files && !p.edits) throw new AppError(400, 'Передайте files { "экран/файл": "весь текст" } или edits { "экран/файл": [{ "old": "…", "new": "…" }] }')
    for (const [k, v] of Object.entries((p.files ?? {}) as Row)) { const [id, f] = split(k), o = open(id); next.set(id, this.pieces.put(o, { [f]: v }, false)) }
    for (const [k, v] of Object.entries((p.edits ?? {}) as Row)) { const [id, f] = split(k), o = open(id); if (!Array.isArray(v)) throw new AppError(400, `edits «${k}»: список замен`); next.set(id, this.pieces.edit(o, v.map((e: Row) => ({ ...e, file: f })))) }
    const spec = this.specs.check(r, p.spec)
    if (r.state === 'wait') this.opened(r)
    this.set(r.id, 'work')
    this.event(r.id, { kind: 'code', title: 'Прислал изменения', text: Object.keys({ ...(p.files as object), ...(p.edits as object) }).join(', '), own: true })
    const bad = (title: string, lines: string[]) => { this.event(r.id, { kind: 'check', title, text: lines.slice(0, 12).join('\n'), state: 'bad', own: true }); return { ok: false, error: title, problems: lines } }
    const problems = this.pieces.checkAll(next)
    if (problems.length) return bad('Проверка не прошла, агент исправляет', problems.map((x: Row) => `${x.piece}/${x.file}:${x.line} ${x.text}`))
    this.event(r.id, { kind: 'check', title: 'Проверил файлы', text: 'Запреты, имена и контракт экрана в порядке', own: true })
    const ch: Record<string, Change> = { ...was }
    for (const [id, files] of next) { const ref = this.core.tx(() => { const f = this.pieces.files.store(this.pieces.pack(files), `${id}.zip`, 'application/zip'); this.core.addFile({ id: r.author } as User, f); return f }); ch[id] = { base: base[id] || this.pieces.files.store(this.pieces.pack(new Map()), 'пусто.zip', 'application/zip').sha, sha: ref.sha } }
    for (const c of Object.values(ch)) if (!this.core.file(c.base)) { const f = this.pieces.files.store(this.pieces.pack(new Map()), 'пусто.zip', 'application/zip'); this.core.tx(() => this.core.addFile({ id: r.author } as User, f)) }
    let built
    try { built = await this.builds.tryOut(Object.fromEntries(Object.entries(ch).map(([id, c]) => [id, c.sha])), `fix-${r.id}`) } catch (e: any) { if (!(e instanceof AppError)) throw e; return bad('Сборка не прошла, агент исправляет', [e.message]) }
    const broken = built.broken.filter((b) => !(this.builds.last()?.broken ?? []).some((x: Row) => x.id === b.id))
    if (broken.length) return bad('Сборка не прошла, агент исправляет', broken.map((b: Row) => `№${b.id}: ${b.error ?? b.text ?? 'не собрался'}`))
    const n = built.parts.filter((x) => isScreen(x.id)).length
    this.event(r.id, { kind: 'build', title: 'Собрал прототип', text: `Экранов ${n}, без ошибок`, own: true })
    // пока собирали, правку могли отменить или принять
    if (!['wait', 'work', 'sent'].includes(this.row(r.id).state)) throw new AppError(409, 'Правку уже закрыли')
    this.core.tx(() => this.specs.save(r, spec))
    this.set(r.id, 'sent', { files: JSON.stringify(ch), about: clean(about), editions: JSON.stringify({ build: built.n }) })
    this.event(r.id, { kind: 'sent', title: 'Готово, посмотрите', text: about, own: true })
    this.core.tx(() => this.core.log(this.core.users.get(`agent-${r.author}`) ?? this.core.users.get(r.author)!, 'fix_sent', r.screen_id, { fix_id: r.id, text: r.text.slice(0, 200), about: clean(about).slice(0, 200), to: this.core.deciders().map((u) => u.id) }))
    return { ok: true, screens: this.touched(ch), message: 'Вариант принят к просмотру. Решает человек.' }
  }

  // ---------- решение человека
  /** Итог, который увидят в обсуждении. Человек поправит слова агента и до «Принять», и после. */
  tell(me: User, id: number, v: unknown) {
    must(me, 'decide')
    if (!me.human) throw new AppError(403, 'Итог правит человек')
    const r = this.row(id), t = clean(text(v, 'Что изменилось', 1000))
    if (!['sent', 'accepted'].includes(r.state)) throw new AppError(409, 'Итог появится вместе с вариантом агента')
    this.db.prepare('UPDATE fixes SET about = ? WHERE id = ?').run(t, id)
    this.onChange(id)
    return { ok: true }
  }
  again(me: User, id: number, why: unknown) {
    must(me, 'fix')
    const r = this.row(id), t = text(why, 'Что поправить', 2000)
    if (r.state !== 'sent') throw new AppError(409, 'Поправить можно присланный вариант')
    this.set(id, 'wait')
    this.event(id, { kind: 'again', title: `${me.name}: поправить ещё`, text: t, own: true, round: this.round(id) + 1 })
    return { ok: true }
  }
  drop(me: User, id: number) {
    const r = this.row(id)
    if (r.author !== me.id) must(me, 'decide')
    if (!['wait', 'work', 'sent'].includes(r.state)) throw new AppError(409, 'Правка уже закрыта')
    this.revokeAll(id)
    this.core.tx(() => { if (me.human) this.asks.unmark(me, id); this.set(id, 'dropped', { done_by: me.id, done_at: this.core.now() }); this.core.log(me, 'fix_dropped', r.screen_id, { fix_id: id, text: r.text.slice(0, 200) }) })
    this.onChange(id)
    return { ok: true }
  }
  private revokeAll(id: number) { this.db.prepare('UPDATE fix_links SET revoked = 1 WHERE fix_id = ?').run(id) }
  /** Принять: изменённые файлы ложатся на то, что действует сейчас. Чужие свежие правки в других файлах не теряются. */
  accept(me: User, id: number) {
    must(me, 'decide')
    const r = this.row(id)
    if (r.state !== 'sent') throw new AppError(409, 'Принимать пока нечего: агент ещё не прислал вариант')
    this.asks.settled(id)
    const ch = this.changes(r), why = `Быстрая правка З-${id}: ${r.text.slice(0, 200)}`
    return this.core.tx(() => {
      const done = this.apply(me, Object.entries(ch).map(([pid, c]) => [pid, c.base, c.sha]), why), spec = this.specs.apply(me, r, `Правка З-${id}: ${r.about}`)
      this.revokeAll(id)
      this.set(id, 'accepted', { done_by: me.id, done_at: this.core.now(), editions: JSON.stringify({ build: JSON.parse(r.editions).build, done }) })
      this.event(id, { kind: 'accepted', title: `${me.name}: принято`, own: true })
      this.core.log(me, 'fix_accepted', r.screen_id, { fix_id: id, text: r.text.slice(0, 200), screens: this.touched(ch) })
      this.asks.mark(me, r)
      const wait = [...new Set([...done.filter((d) => !d.accepted).map((d) => d.piece), ...spec])]
      return { ok: true, waits: wait, closed: this.closeTalks(me, id) }
    })
  }
  /** Вернуть как было: меняем файлы обратно. Если их с тех пор правили, честно говорим. */
  back(me: User, id: number, why: unknown) {
    must(me, 'decide')
    const r = this.row(id)
    if (r.state !== 'accepted') throw new AppError(409, 'Вернуть можно принятую правку')
    const boss = this.core.users.get(r.done_by)
    if (boss && isBoss(boss) && boss.id !== me.id && !isBoss(me)) throw new AppError(403, 'Это принял архитектор, вернуть может только он')
    const ch = this.changes(r), t = text(why, 'Почему возвращаем', 1000, false), note = `Вернули как было, правка З-${id}${t ? `: ${t}` : ''}`
    return this.core.tx(() => {
      this.apply(me, Object.entries(ch).map(([pid, c]) => [pid, c.sha, c.base]), note)
      this.specs.apply(me, r, note, true)
      this.openTalks(me, id)
      this.asks.unmark(me, id)
      this.set(id, 'back')
      this.event(id, { kind: 'back', title: `${me.name}: вернули как было`, text: t, own: true })
      this.core.log(me, 'fix_back', r.screen_id, { fix_id: id, text: r.text.slice(0, 200), why: t || undefined })
      return { ok: true }
    })
  }
  /** Кладёт правку на нынешние кусочки: [кусочек, что было, что стало]. Проверяем все вместе: экран может брать новое из общей части этой же правки. */
  private apply(me: User, list: [string, string, string][], why: string) {
    const next = list.map(([id, a, b]) => this.over(id, this.pieces.read(a), this.pieces.read(b)))
    for (const pick of [(x: (typeof next)[number]) => x.bare ?? x.open, (x: (typeof next)[number]) => x.open ?? x.bare]) { const p = this.pieces.checkAll(new Map(next.map((x) => [x.id, pick(x)!]))); if (p.length) throw new PieceError(p) }
    const put = (id: string, files: PieceFiles) => { const f = this.pieces.files.store(this.pieces.pack(files), `${id}.zip`, 'application/zip'); this.core.addFile(me, f); return f.sha }
    return next.map(({ id, bare, open }) => ({ piece: id, accepted: !!bare || !this.core.editionsNow(id).open, ...this.core.decisions.patch(me, id, bare && put(id, bare), open && put(id, open), why) }))
  }
  /** Разница from → to поверх нынешнего кусочка. Принятая карточка остаётся принятой, предложение остаётся предложением. */
  private over(id: string, from: PieceFiles, to: PieceFiles) {
    const change = [...new Set([...from.keys(), ...to.keys()])].filter((f) => !from.has(f) || !to.has(f) || !from.get(f)!.equals(to.get(f)!))
    const on = (cur: PieceFiles) => {
      const out: PieceFiles = new Map(cur)
      for (const f of change) {
        const now = cur.get(f), a = from.get(f), b = to.get(f)
        if (now && a && now.equals(a) || (!now && !a)) { if (b) out.set(f, b); else out.delete(f); continue }
        if (now && b && now.equals(b)) continue
        const merged = now && a && b && TEXT.test(f) ? merge(a.toString('utf8'), b.toString('utf8'), now.toString('utf8')) : null
        if (merged === null) throw new AppError(409, `Файл ${id}/${f} с тех пор меняли в этом же месте. Попросите агента прислать вариант заново`)
        out.set(f, Buffer.from(merged, 'utf8'))
      }
      return out
    }
    const s = this.core.editionsNow(id), bare = s.actual?.piece_sha ? on(this.pieces.read(s.actual.piece_sha)) : null, open = s.open?.piece_sha ? on(this.pieces.read(s.open.piece_sha)) : null
    return { id, bare, open: open ?? (bare ? null : on(new Map())) }
  }
}

/** Три версии одного файла: наши правки поверх чужих. Меняли одно и то же место: null. */
export function merge(a: string, b: string, now: string): string | null {
  if (now === a) return b
  let out = now
  for (const h of diff(a, b, 2).reverse()) {
    const old = h.lines.filter((l) => l.t !== '+').map((l) => l.s).join('\n'), fresh = h.lines.filter((l) => l.t !== '-').map((l) => l.s).join('\n')
    if (!old || out.split(old).length !== 2) return null
    out = out.replace(old, () => fresh)
  }
  return out
}
/** Пользуется ли код именем. Имя с точкой это класс: его ищем только внутри className. */
const CLS = /className=(?:"[^"]*"|\{`[^`]*`\}|\{[^}]*\})/g
const uses = (body: string, w: string) => { const re = new RegExp(`(?<![\\w-])${w.replace(/[^\w-]/g, '')}(?![\\w-])`); return w[0] === '.' ? (body.match(CLS) ?? []).some((x) => re.test(x)) : re.test(body) }
/** Имена и тела верхних объявлений файла. */
function blocks(src: string): [string, string][] {
  const at = [...src.matchAll(/^(?:export )?(?:default )?(?:async )?(?:function|const|let|class) (\w+)/gm)]
  return at.map((m, i) => [m[1], src.slice(m.index, at[i + 1]?.index)])
}
/** Классы правил, в которых лежат изменённые строки. */
function cssAround(src: string, lines: string[]): string[] {
  const out = new Set<string>()
  for (const l of lines) {
    const at = src.indexOf(l), rule = /\{/.test(l) ? l : at >= 0 ? src.slice(Math.max(0, src.lastIndexOf('}', at) + 1), at) : l
    // .size.none красит только тех, у кого есть .size
    for (const sel of rule.split('{')[0].split(',')) { const c = sel.match(/\.(-?[a-zA-Z_][\w-]*)/); if (c) out.add(`.${c[1]}`) }
  }
  return [...out]
}
function partsAround(src: string, hunks: ReturnType<typeof diff>): string[] {
  const list = blocks(src), out = new Set<string>()
  for (const h of hunks) for (const l of h.lines) if (l.t !== ' ' && l.s.trim()) for (const [name, body] of list) if (body.includes(l.s)) out.add(name)
  return [...out]
}
export { can }
