import { refsIn, screenNo } from '../public/refs.js'
import type { Db } from './db.ts'
import { Plan } from './plan.ts'
import { Tables } from './tables.ts'
import { LISTS, cleanSpec, diffSpec, emptySpec, hasSpec } from './spec.ts'
import { Drafts } from './drafts.ts'
import { Issues } from './issues.ts'
import { Links } from './links.ts'
import { Themes } from './themes.ts'
import { Groups } from './groups.ts'
import { History } from './history.ts'
import { Decisions } from './decisions.ts'
import { can, must, seat } from './roles.ts'
import { isScreen, type Mark, isGuest, APP, AppError, DATA, DEV_LABELS, KIT, labelsFor, SPEC_KEYS, STEPS, type DevStatus, type Edition, type Event, type FileRef, type Note, type Poll, type Step, type User, type Vote, type SpecRef, type Place, type SchemePlace, type SchemeSpot, type Spot, type Decision, type ShotsOffer } from './types.ts'

type Row = Record<string, any>
type Screen = { id: string; title: string; grp: string; priority: number | null; sort: number; base: string; dev: DevStatus; spec_changed: boolean }
export type Proposal = { issue_id?: number | null; base_n?: number; spec?: unknown; phone_sha?: string | null; tablet_sha?: string | null; page_sha?: string | null; piece_sha?: string | null; skip?: boolean; why?: string; kit_n?: number }

const ID = /^(общие|ui-kit|app|data|\d{1,4}[а-яёa-z]?)$/
const text = (v: unknown, name: string, max: number, required = true) => {
  if (v === undefined || v === null) v = ''
  if (typeof v !== 'string') throw new AppError(400, `${name}: нужен текст`)
  const s = v.trim()
  if (required && !s) throw new AppError(400, `${name}: заполните поле`)
  if (s.length > max) throw new AppError(400, `${name}: не больше ${max} знаков`)
  return s
}

/** Все правила платформы. Страницы, API и MCP меняют данные только через этот класс. */
/** Виды событий в фильтре ленты. */
const NEWS: Record<string, RegExp> = { decision: /^(accepted|unaccepted|rejected|reverted|money|fix_accepted|fix_back|parts|scheme)$/, spec: /^(screen|screen_deleted|proposed|accepted|unaccepted|rejected|reverted|vote|vote_back|meta)$/, talk: /^(note|poll|react|issue|talk|shots|theme)/, other: /^(plan|table|prototype|views|dev|links|groups)$/ }

export class Core {
  db: Db
  users: Map<string, User>
  plan: Plan
  tables: Tables
  issues: Issues
  drafts: Drafts
  links: Links
  groups: Groups
  themes: Themes
  history: History
  decisions: Decisions
  onEvent: (e: Event) => void = () => {}
  /** Решает не страница, а команда на сервере: так и запишем в ленту. */
  byCommand = false
  now: () => string = () => new Date().toISOString()

  constructor(db: Db, users: User[]) {
    this.db = db
    this.plan = new Plan(this)
    this.tables = new Tables(this)
    this.issues = new Issues(this)
    this.drafts = new Drafts(this)
    this.links = new Links(this)
    this.groups = new Groups(this)
    this.themes = new Themes(this)
    this.history = new History(this)
    this.decisions = new Decisions(this)
    if (users.some((u) => u.canVote && !u.human)) throw new Error('Голосовать могут только люди: проверьте config/users.json')
    this.users = new Map(users.map((u) => [u.id, seat(u)]))
    if (!this.voters().length) throw new Error('В списке участников нет никого с правом голоса')
  }

  voters() {
    return [...this.users.values()].filter((u) => u.canVote && !u.off)
  }
  /** Кто принимает решения: хватает одного. */
  deciders() {
    return this.voters().filter((u) => can(u, 'decide'))
  }

  /** Кто решает о снимках: отмеченный в участниках, а если такого нет, те, кто решает остальное. */
  shotOwners() {
    const own = this.voters().filter((u) => u.ownsShots)
    return own.length ? own : this.deciders()
  }
  private ownsShots(me: User) {
    return this.shotOwners().some((u) => u.id === me.id || me.id === `agent-${u.id}`)
  }

  tx<T>(fn: () => T): T {
    // правка внутри другой правки: сохраняются или отменяются вместе
    if (this.pending) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    const pending: Event[] = []
    const prev = this.pending
    this.pending = pending
    try {
      const r = fn()
      this.db.exec('COMMIT')
      this.pending = prev
      for (const e of pending) this.onEvent(e)
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      this.pending = prev
      throw e
    }
  }
  private pending: Event[] | null = null

  log(actor: User, kind: string, screen_id: string | null, data: Record<string, unknown> = {}) {
    if (this.byCommand) data = { ...data, by_command: true }
    const at = this.now()
    const r = this.db.prepare('INSERT INTO events(at, actor, kind, screen_id, data) VALUES (?,?,?,?,?)').run(at, actor.id, kind, screen_id, JSON.stringify(data))
    this.pending!.push({ id: Number(r.lastInsertRowid), at, actor: actor.id, kind, screen_id, data })
  }

  // ---------- чтение ----------

  edition(r: Row | undefined): Edition | null {
    if (!r) return null
    // сверяем и экран: номер редакции мог достаться другой карточке, пока работала прежняя версия
    const piece = this.db.prepare('SELECT sha FROM pieces WHERE edition_id = ? AND screen_id = ? AND n = ?').get(r.id, r.screen_id, r.n) as Row | undefined
    return { ...r, skip: !!r.skip, piece_sha: piece?.sha ?? null, spec: JSON.parse(r.spec) } as Edition
  }
  screenRow(id: string): Screen {
    const r = this.db.prepare('SELECT * FROM screens WHERE id = ?').get(String(id)) as Row | undefined
    if (!r) throw new AppError(404, `Экрана №${id} нет`)
    return { ...r, spec_changed: !!r.spec_changed } as Screen
  }
  latest(screen: string) {
    return this.edition(this.db.prepare('SELECT * FROM editions WHERE screen_id = ? ORDER BY n DESC LIMIT 1').get(screen) as Row)
  }
  byStatus(screen: string, status: string) {
    return this.edition(this.db.prepare('SELECT * FROM editions WHERE screen_id = ? AND status = ?').get(screen, status) as Row)
  }
  votes(edition: number): Vote[] {
    return this.db.prepare('SELECT * FROM votes WHERE edition_id = ? ORDER BY at').all(edition) as unknown as Vote[]
  }

  /** Действующая и предложенная редакции. */
  editionsNow(screen: string) {
    const id = this.screenRow(screen).id
    return { actual: this.byStatus(id, 'accepted'), open: this.byStatus(id, 'proposed') }
  }
  /** Все редакции, новые сверху. */
  editionsOf(screen: string) {
    return (this.db.prepare('SELECT * FROM editions WHERE screen_id = ? ORDER BY n DESC').all(this.screenRow(screen).id) as Row[]).map((r) => this.edition(r)!)
  }

  /** Предложение с голосами и отличиями от действующей редакции. */
  private proposalView(open: Edition | null, actual: Edition | null) {
    if (!open) return null
    const votes = this.votes(open.id)
    return {
      ...open,
      money: this.decisions.weighty(open.id),
      votes,
      waiting: this.voters().filter((u) => !votes.some((v) => v.user_id === u.id)).map((u) => u.id),
      blocked: open.spec.ask.length > 0 || (!open.skip && !hasSpec(open.spec)),
      diff: actual ? diffSpec(actual.spec, open.spec) : null,
      shots_changed: actual ? { phone: actual.phone_sha !== open.phone_sha, tablet: actual.tablet_sha !== open.tablet_sha, page: actual.page_sha !== open.page_sha, piece: actual.piece_sha !== open.piece_sha } : null,
      skip_changed: actual ? actual.skip !== open.skip : false,
    }
  }

  listScreens(me?: User) {
    const later = new Map(this.plan.backlog().map(({ screen_id, ...b }) => [screen_id, b]))
    const eds = new Map<string, { actual: Edition | null; open: Edition | null; last: number }>()
    for (const r of this.db.prepare("SELECT * FROM editions WHERE status IN ('accepted','proposed')").all() as Row[]) {
      const e = this.edition(r)!
      const x = eds.get(e.screen_id) ?? { actual: null, open: null, last: 0 }
      if (e.status === 'accepted') x.actual = e
      else x.open = e
      eds.set(e.screen_id, x)
    }
    const votes = new Map<number, Vote[]>()
    for (const v of this.db.prepare("SELECT v.* FROM votes v JOIN editions e ON e.id = v.edition_id WHERE e.status = 'proposed' ORDER BY v.at").all() as unknown as Vote[]) votes.set(v.edition_id, [...(votes.get(v.edition_id) ?? []), v])
    const polls = new Map((this.db.prepare('SELECT p.screen_id, count(*) c, count(*) - count(v.user_id) w FROM polls p LEFT JOIN poll_votes v ON v.poll_id = p.id AND v.user_id = ? WHERE p.closed_at IS NULL AND p.theme_id IS NULL GROUP BY p.screen_id').all(me?.id ?? '') as Row[]).map((r) => [r.screen_id, r]))
    const notes = new Map((this.db.prepare("SELECT screen_id, count(*) c FROM notes WHERE text <> '' OR files <> '[]' GROUP BY screen_id").all() as Row[]).map((r) => [r.screen_id, r.c]))
    const talks = new Map((this.db.prepare("SELECT screen_id, count(*) c, count(resolved_at) d FROM notes WHERE parent_id IS NULL AND issue IS NULL AND theme IS NULL AND (text <> '' OR files <> '[]') GROUP BY screen_id").all() as Row[]).map((r) => [r.screen_id, r]))
    const themes = this.themes.live()
    const marks = Map.groupBy(this.marks(), (x) => x.screen_id)
    const kinds = (id: string) => { const l = marks.get(id) ?? [], c = (k: string) => l.filter((x) => x.kind === k).length; return { ask: c('ask'), fix: c('fix'), gap: c('gap') } }
    const asked = me?.canVote ? (this.db.prepare("SELECT p.id poll_id, p.screen_id, n.id, json_extract(n.theme, '$.title') title FROM polls p JOIN notes n ON n.id = p.theme_id WHERE p.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM poll_votes v WHERE v.poll_id = p.id AND v.user_id = ?)").all(me.id) as Row[]) : []
    const bugs = new Map((this.db.prepare("SELECT screen_id, sum(issue = 'bug' AND state <> 'dropped') c, sum(issue = 'bug' AND state = 'done') d, sum(state NOT IN ('done','spec','dropped')) o FROM notes WHERE issue IS NOT NULL GROUP BY screen_id").all() as Row[]).map((r) => [r.screen_id, r]))
    return (this.db.prepare('SELECT * FROM screens ORDER BY sort, id').all() as Row[]).map((s) => {
      const { actual, open } = eds.get(s.id) ?? { actual: null, open: null }
      const cur = open ?? actual
      const v = open ? (votes.get(open.id) ?? []) : []
      const step: Step = actual ? (s.dev === 'none' ? 'agreed' : (s.dev as Step)) : cur && hasSpec(cur.spec) ? 'spec' : 'empty'
      return {
        step,
        percent: STEPS[step] as number,
        talks: (talks.get(s.id)?.c ?? 0) as number,
        talks_done: (talks.get(s.id)?.d ?? 0) as number,
        bugs: (bugs.get(s.id)?.c ?? 0) as number,
        bugs_done: (bugs.get(s.id)?.d ?? 0) as number,
        issues_open: (bugs.get(s.id)?.o ?? 0) as number,
        id: s.id as string,
        title: s.title as string,
        group: s.grp as string,
        priority: s.priority as number | null,
        base: s.base as string,
        dev: s.dev as DevStatus,
        spec_changed: !!s.spec_changed,
        state: (actual ? (open ? 'changing' : 'accepted') : open ? 'proposed' : 'empty') as 'changing' | 'accepted' | 'proposed' | 'empty',
        skip: !!cur?.skip,
        has_spec: cur ? hasSpec(cur.spec) : false,
        questions: cur?.spec.ask.length ?? 0,
        marks: kinds(s.id),
        actual_n: actual?.n ?? null,
        open: open ? { id: open.id, n: open.n, author: open.author, at: open.at, votes: v.map((x) => ({ user_id: x.user_id, vote: x.vote })) } : null,
        backlog: later.get(s.id) ?? null,
        // data и app: технические части прототипа, ТЗ у них нет, голосовать не за что
        waits_me: !!(me?.canVote && !later.has(s.id) && s.id !== APP && s.id !== DATA && open && !v.some((x) => x.user_id === me.id)),
        themes: themes.get(s.id) ?? [],
        theme_polls: asked.filter((p) => p.screen_id === s.id).map((p) => ({ id: p.id as number, poll_id: p.poll_id as number, title: p.title as string })),
        phone_sha: cur?.phone_sha ?? null,
        tablet_sha: cur?.tablet_sha ?? null,
        notes: (notes.get(s.id) ?? 0) as number,
        polls: (polls.get(s.id)?.c ?? 0) as number,
        polls_wait_me: (me?.canVote && !later.has(s.id) ? (polls.get(s.id)?.w ?? 0) : 0) as number,
      }
    })
  }

  /** Поиск по названию, ТЗ и обсуждению. Возвращает номера экранов. */
  search(q: string): string[] {
    const words = q.toLocaleLowerCase('ru').split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const hay = new Map<string, string>()
    const add = (id: string, t: string) => hay.set(id, (hay.get(id) ?? '') + ' ' + t.toLocaleLowerCase('ru'))
    for (const s of this.db.prepare('SELECT id, title, grp FROM screens').all() as Row[]) add(s.id, `№${s.id} ${s.title} ${s.grp}`)
    for (const e of this.db.prepare("SELECT screen_id, spec, why FROM editions WHERE status IN ('accepted','proposed')").all() as Row[]) add(e.screen_id, `${(Object.values(JSON.parse(e.spec)) as any[]).flat().join(' ')} ${e.why}`)
    for (const n of this.db.prepare('SELECT screen_id, text FROM notes').all() as Row[]) add(n.screen_id, n.text)
    for (const p of this.db.prepare('SELECT screen_id, question, options FROM polls').all() as Row[]) add(p.screen_id, `${p.question} ${JSON.parse(p.options).join(' ')}`)
    for (const [id, t] of this.themes.texts()) add(id, t)
    return [...hay].filter(([, t]) => words.every((w) => t.includes(w))).map(([id]) => id)
  }

  getScreen(id: string) {
    const s = this.screenRow(id)
    const actual = this.byStatus(s.id, 'accepted')
    const open = this.byStatus(s.id, 'proposed')
    const history = (this.db.prepare('SELECT * FROM editions WHERE screen_id = ? ORDER BY n DESC').all(s.id) as Row[]).map((r) => {
      const e = this.edition(r)!
      return { ...e, votes: this.votes(e.id) }
    })
    return {
      id: s.id, title: s.title, group: s.grp, priority: s.priority, base: s.base, dev: s.dev, spec_changed: s.spec_changed,
      kit: s.id === KIT ? null : this.kit(),
      latest_n: history[0]?.n ?? 0,
      actual,
      agreed: actual ? this.decisions.agreed(actual) : [],
      proposal: this.proposalView(open, actual),
      links: this.links.of(s.id),
      notes: this.notes(s.id),
      polls: this.polls(s.id),
      themes: this.themes.of(s.id),
      backlog: this.plan.backlog().find((b) => b.screen_id === s.id) ?? null,
      plan: (this.db.prepare('SELECT p.id stage_id, p.n, p.title, p.due, p.done_at FROM stages p JOIN stage_screens x ON x.stage_id = p.id WHERE x.screen_id = ? ORDER BY p.n').all(s.id) as Row[]).map((r) => ({ ...r })),
      history,
    }
  }

  /** Действующий UI kit, а пока его не согласовали, предложенный. */
  kit() {
    const actual = this.byStatus(KIT, 'accepted')
    const ed = actual ?? this.byStatus(KIT, 'proposed')
    return ed ? { n: ed.n, accepted: !!actual } : null
  }

  /** Обсуждение экрана. Общие темы живут на своих страницах, экран показывает только ссылку на них. */
  notes(screen: string): Note[] {
    return (this.db.prepare('SELECT * FROM notes n WHERE screen_id = ? AND NOT EXISTS (SELECT 1 FROM notes r WHERE r.id = coalesce(n.parent_id, n.id) AND r.theme IS NOT NULL) ORDER BY id').all(screen) as Row[]).map((n) => this.noteView(n))
  }
  /** Первый комментарий ветки и ответы. */
  notesIn(root: number): Note[] {
    return (this.db.prepare('SELECT * FROM notes WHERE id = ? OR parent_id = ? ORDER BY id').all(root, root) as Row[]).map((n) => this.noteView(n))
  }
  /** Чем закрыли ветку и откуда пришло сообщение. */
  private extras(id: number) {
    const c = this.db.prepare('SELECT reason, same_as FROM closes WHERE note_id = ?').get(id) as Row | undefined, s = this.source('note', id)
    // правки агента по этому обсуждению: что решили, в каком они состоянии
    const f = this.db.prepare('SELECT f.id, f.state, f.text, f.about, f.author, f.done_by, f.done_at, (SELECT count(*) FROM fix_questions q WHERE q.fix_id = f.id AND q.answer IS NULL) asks FROM fix_notes x JOIN fixes f ON f.id = x.fix_id WHERE x.note_id = ? ORDER BY f.id').all(id) as Row[]
    return { ...(f.length ? { fixes: f.map((x) => ({ ...x, answers: (this.db.prepare("SELECT text, answer FROM fix_questions WHERE fix_id = ? AND kind = 'ask' AND answer IS NOT NULL ORDER BY id").all(x.id) as Row[]).map((q) => ({ ...q })), also: (this.db.prepare("SELECT node screen, answer, mark note FROM fix_questions WHERE fix_id = ? AND kind = 'screen' ORDER BY id").all(x.id) as Row[]).map((q) => ({ ...q })) })) } : {}), ...(c ? { closed_as: c.reason, same_as: c.same_as } : {}), ...(s ? { source: { ...s } } : {}) }
  }
  source(kind: string, ref: number) {
    return (this.db.prepare('SELECT source, url FROM sources WHERE kind = ? AND ref = ?').get(kind, ref) as { source: string; url: string | null } | undefined) ?? null
  }
  /** Откуда пришло: задел для Telegram. Сейчас это поле заполняет агент или другая программа. */
  setSource(kind: 'note' | 'edition', ref: number, v: unknown) {
    const p = v as { from?: unknown; url?: unknown } | undefined | null
    if (p === undefined || p === null) return
    if (typeof p !== 'object' || typeof p.from !== 'string' || !/^[\p{L}\d .-]{1,40}$/u.test(p.from) || (p.url !== undefined && !/^https:\/\/\S{1,500}$/.test(String(p.url)))) throw new AppError(400, 'source: { from: откуда, до 40 знаков, url: ссылка https }')
    this.db.prepare('INSERT INTO sources VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET source = excluded.source, url = excluded.url').run(kind, ref, p.from, p.url ? String(p.url) : null)
  }
  private noteView(n: Row): Note {
    const { theme, ...x } = n
    return { ...x, files: JSON.parse(n.files), reactions: JSON.parse(n.reactions), ref: JSON.parse(n.ref ?? 'null'), spot: JSON.parse(n.spot ?? 'null'), place: this.placeOf(n.id), scheme: this.schemeOf(n.id), decision: this.decision(n), mark: this.markOf(n), shots: this.offer(n), suggest: n.parent_id && theme ? JSON.parse(theme) : null, ...this.extras(n.id) } as Note
  }
  private markOf(n: Row): Mark | null {
    if (!n.mark) return null
    const m = JSON.parse(n.mark) as Mark
    if (m.kind !== 'gap') return m
    const l = m.link_id ? (this.db.prepare('SELECT to_id, no_screen FROM links WHERE id = ?').get(m.link_id) as Row | undefined) : null
    // связь указали, убрали или решили, что экран не нужен: пробела больше нет
    return { ...m, to: l?.to_id ?? null, done: !!m.link_id && (!l || !!l.to_id || !!l.no_screen) }
  }
  /** Подставляет Talks: жив ли блок и какие у него экраны. */
  schemeMore: ((p: SchemePlace) => SchemeSpot) | null = null
  schemePlace(id: number): SchemePlace | null {
    const r = this.db.prepare('SELECT process, sheet, node, title, x, y FROM scheme_places WHERE note_id = ?').get(id) as Row | undefined
    if (!r) return null
    // прежняя версия платформы могла перенести ветку: её место новее
    const s = this.db.prepare('SELECT * FROM scheme_shapes WHERE note_id = ?').get(id) as Row | undefined
    const { note_id: _, at_x, at_y, ...shape } = s ?? {}
    return { ...r, ...(s && !r.node && at_x === r.x && at_y === r.y ? { shape } : {}) } as SchemePlace
  }
  schemeOf(id: number): SchemeSpot | null {
    const p = this.schemePlace(id)
    return p && (this.schemeMore?.(p) ?? { ...p, lost: null, like: [], screens: [] })
  }
  savePlace(id: number, p: SchemePlace) {
    this.db.prepare('INSERT OR REPLACE INTO scheme_places VALUES (?,?,?,?,?,?,?)').run(id, p.process, p.sheet, p.node, p.title, p.x, p.y)
    this.db.prepare('DELETE FROM scheme_shapes WHERE note_id = ?').run(id)
    const s = p.shape
    if (s) this.db.prepare('INSERT INTO scheme_shapes VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, s.kind, s.node, s.x, s.y, s.w, s.h, s.to_node, s.to_x, s.to_y, p.x, p.y)
  }
  placeName(p: SchemePlace) {
    return `${p.process === 'Общая' ? 'Общая схема' : p.process}, ${p.title ? `«${p.title}»` : p.x === null ? 'вся схема' : p.shape?.kind === 'area' ? 'область на схеме' : p.shape?.kind === 'arrow' ? 'стрелка на схеме' : 'место на схеме'}`
  }
  /** Ветка схемы: подпись и адрес вместо карточки «общие». */
  schemeLink(note: number): { title: string; path: string } | null {
    const n = this.db.prepare('SELECT parent_id FROM notes WHERE id = ?').get(note) as Row | undefined
    const p = n && this.schemePlace(n.parent_id ?? note)
    return p ? { title: this.placeName(p), path: `#/schemes/${encodeURIComponent(p.process)}/note-${note}` } : null
  }
  placeOf(id: number): Place | null {
    const r = this.db.prepare('SELECT build, state, x, y FROM note_places WHERE note_id = ?').get(id) as Row | undefined, to = r && (this.db.prepare('SELECT x, y FROM arrow_places WHERE note_id = ?').get(id) as Row | undefined)
    return r ? ({ ...r, ...(this.db.prepare('SELECT 1 FROM wide_places WHERE note_id = ?').get(id) ? { side: this.db.prepare('SELECT 1 FROM desk_places WHERE note_id = ?').get(id) ? 'desktop' : 'tablet' } : {}), ...(this.db.prepare('SELECT w, h FROM area_places WHERE note_id = ?').get(id) as Row | undefined), ...(to ? { to: { ...to } } : {}), ...this.viewOf(id) } as Place) : null
  }
  private viewOf(id: number) { const v = this.db.prepare('SELECT layer, sign, steps FROM note_views WHERE note_id = ?').get(id) as Row | undefined; return v ? { view: { layer: v.layer, sign: v.sign, steps: JSON.parse(v.steps) } } : {} }
  private savePlaceIn(id: number, at: Place | null) {
    // отметку только подвинули: открытое под ней окно прежнее
    if (!at || at.view) this.db.prepare('DELETE FROM note_views WHERE note_id = ?').run(id)
    if (at?.view) this.db.prepare('INSERT INTO note_views VALUES (?,?,?,?)').run(id, at.view.layer, at.view.sign, JSON.stringify(at.view.steps))
    for (const t of ['note_places', 'wide_places', 'desk_places', 'area_places', 'arrow_places']) this.db.prepare(`DELETE FROM ${t} WHERE note_id = ?`).run(id)
    if (!at) return
    this.db.prepare('INSERT INTO note_places VALUES (?,?,?,?,?)').run(id, at.build, at.state, at.x, at.y)
    if (at.side) this.db.prepare('INSERT INTO wide_places VALUES (?)').run(id)
    if (at.side === 'desktop') this.db.prepare('INSERT INTO desk_places VALUES (?)').run(id)
    if (at.w !== undefined) this.db.prepare('INSERT INTO area_places VALUES (?,?,?)').run(id, at.w, at.h!)
    if (at.to) this.db.prepare('INSERT INTO arrow_places VALUES (?,?,?)').run(id, at.to.x, at.to.y)
  }
  /** Передвинуть отметку в прототипе или убрать её: тогда остаётся обычная ветка карточки. */
  movePlace(me: User, id: number, at: Place | null) {
    return this.tx(() => {
      const n = this.note(id)
      if (n.parent_id || this.schemePlace(id)) throw new AppError(400, 'Место в прототипе бывает только у первой записи ветки')
      if (!me.canVote && n.author !== me.id) throw new AppError(403, 'Передвинуть можно свою отметку')
      this.savePlaceIn(id, at)
      this.log(me, 'note_moved', n.screen_id, { note_id: id, to_place: at ? `№${n.screen_id}, место в прототипе` : `№${n.screen_id}, без отметки` })
      return { ok: true, place: at }
    })
  }
  /** Метка темы. Для «Нет экрана» кнопка сразу появляется в связях экрана и на схеме. */
  setMark(me: User, id: number, v: unknown) {
    return this.tx(() => {
      const n = this.note(id)
      if (n.author !== me.id && isGuest(me)) throw new AppError(403, 'Отметить можно только своё сообщение')
      if (n.parent_id || n.issue || n.theme || n.shots) throw new AppError(400, 'Отметить можно только первое сообщение обычной темы')
      const p = v as Mark | null
      let m: Mark | null = null
      if (p !== null) {
        if (typeof p !== 'object' || !['ask', 'fix', 'gap'].includes(p.kind)) throw new AppError(400, 'mark: { kind: ask вопрос, fix исправить или gap нет экрана, action: название кнопки для gap } или null')
        m = { kind: p.kind }
        if (p.kind === 'gap') {
          if (!isScreen(n.screen_id)) throw new AppError(400, '«Нет экрана» отмечают у экранов с номером')
          m.action = text(p.action, 'Название кнопки', 200)
          m.link_id = isGuest(me) ? null : this.gapLink(me, n.screen_id, m.action)
        }
      }
      this.db.prepare('UPDATE notes SET mark = ? WHERE id = ?').run(m && JSON.stringify(m), id)
      return { ok: true, mark: m }
    })
  }
  /** Метку поставили или сменили у написанного раньше. */
  markNote(me: User, id: number, v: unknown) {
    return this.tx(() => {
      const r = this.setMark(me, id, v), n = this.note(id)
      this.log(me, 'note_edit', n.screen_id, { note_id: id, before: n.text, mark: r.mark?.kind ?? null })
      return r
    })
  }
  private gapLink(me: User, screen: string, action: string): number {
    const low = (x: string) => x.replace(/\s+/g, ' ').trim().toLocaleLowerCase('ru')
    const same = this.links.list().filter((l) => l.from === screen && low(l.action) === low(action))
    const open = same.find((l) => !l.to)
    if (open) {
      if (open.no_screen) this.links.update(me, [{ op: 'set', link_id: open.link_id, no_screen: false }])
      return open.link_id
    }
    if (same.length) throw new AppError(409, `Кнопка «${same[0].action}» уже ведёт на №${same[0].to}`)
    return this.links.update(me, [{ op: 'add', from: screen, to: null, action }]).link_ids![0] as number
  }
  /** Открытые темы с меткой по всем экранам: новые сверху. */
  marks(q: { kind?: string; screen?: string; author?: string } = {}) {
    if (q.kind !== undefined && !['ask', 'fix', 'gap'].includes(q.kind)) throw new AppError(400, 'kind: ask, fix или gap')
    const rows = this.db.prepare("SELECT n.*, s.title FROM notes n JOIN screens s ON s.id = n.screen_id WHERE n.mark IS NOT NULL AND n.parent_id IS NULL AND n.resolved_at IS NULL AND n.issue IS NULL AND n.theme IS NULL AND (n.text <> '' OR n.files <> '[]') ORDER BY n.id DESC").all() as Row[]
    return rows.filter((n) => (!q.screen || n.screen_id === q.screen) && (!q.author || n.author === q.author)).map((n) => ({ n, m: this.markOf(n)! })).filter(({ m }) => !m.done && (!q.kind || m.kind === q.kind)).map(({ n, m }) => {
      const replies = this.db.prepare("SELECT author, text, at FROM notes WHERE parent_id = ? AND text <> '' ORDER BY id").all(n.id) as Row[]
      return { note_id: n.id as number, screen_id: n.screen_id as string, title: (this.schemeLink(n.id)?.title ?? n.title) as string, scheme: this.schemeOf(n.id), kind: m.kind, action: m.action, text: n.text as string, author: n.author as string, at: n.at as string, files: (JSON.parse(n.files) as FileRef[]).length, ref: JSON.parse(n.ref ?? 'null') as SpecRef | null, spot: JSON.parse(n.spot ?? 'null') as Spot | null, replies: replies.length, last: replies.length ? { ...replies.at(-1)! } : null }
    })
  }
  private offer(n: Row): ShotsOffer | null {
    if (!n.shots) return null
    const x = JSON.parse(n.shots) as ShotsOffer
    if (x.state !== 'waiting') return x
    const cur = this.base(n.screen_id)
    return { ...x, changed: (['phone', 'tablet'] as const).some((k) => x[k] && (cur?.[`${k}_sha`] ?? null) !== x.old[k]) }
  }
  private decision(n: Row): Decision | null {
    if (!n.decision) return null
    const d = JSON.parse(n.decision) as Decision
    return { ...d, state: this.fate(n.screen_id, d.n) }
  }
  /** Чем кончилась редакция. Её могли заменить следующей, которая её продолжает. */
  fate(screen: string, n: number): 'accepted' | 'rejected' | 'waiting' {
    const list = this.db.prepare('SELECT status, accepted_at FROM editions WHERE screen_id = ? AND n >= ? ORDER BY n').all(screen, n) as Row[]
    const last = list.find((e) => e.accepted_at || e.status !== 'replaced')
    return last?.accepted_at ? 'accepted' : last?.status === 'rejected' ? 'rejected' : 'waiting'
  }
  baseOf(screen: string) {
    return this.base(screen)
  }
  /** Пункт в последней редакции: точный текст или -1. */
  private specItem(e: Edition | null, ref: SpecRef) {
    const same = (x: string) => x.replace(/\s+/g, ' ').trim()
    return e ? ([] as string[]).concat(e.spec[ref.field]).findIndex((x) => x !== '' && same(x) === same(ref.text)) : -1
  }
  /** От чего считается следующая редакция: последняя, а после отклонения действующая. */
  private base(screen: string) {
    const last = this.latest(screen)
    return last && last.status !== 'rejected' ? last : this.byStatus(screen, 'accepted')
  }

  /**
   * Итог ветки о пункте ТЗ. Вопрос уходит из «Решить», ответ добавляется в выбранный раздел; обычный пункт заменяется новым текстом.
   * Это новая редакция: действовать она начнёт, когда согласятся все.
   */
  decide(me: User, id: number, p: { text?: unknown; field?: unknown; with_question?: unknown; base_n?: number }) {
    must(me, 'decide')
    return this.tx(() => this.decideIn(me, id, p))
  }
  /** Ответ на вопрос из «Решить» сразу решением: ветка о вопросе берётся открытая, а если её нет, создаётся. */
  answer(me: User, screen: string, p: { question?: unknown; text?: unknown; field?: unknown; with_question?: unknown; base_n?: number }) {
    must(me, 'decide')
    return this.tx(() => {
      const id = this.screenRow(screen).id
      const ref = this.refTo(id, { field: 'ask', text: p.question })
      const t = text(p.text, 'Ответ', 1000)
      const open = (this.db.prepare('SELECT id, ref FROM notes WHERE screen_id = ? AND parent_id IS NULL AND ref IS NOT NULL AND theme IS NULL AND resolved_at IS NULL ORDER BY id').all(id) as Row[]).find((n) => { const r = JSON.parse(n.ref) as SpecRef; return r.field === 'ask' && r.text === ref.text })
      let note = open?.id as number | undefined
      if (!note) {
        note = this.noteIn(me, id, t, [], null, true).note_id
        this.db.prepare('UPDATE notes SET ref = ? WHERE id = ?').run(JSON.stringify(ref), note)
      }
      return { ...this.decideIn(me, note, { ...p, text: t }), note_id: note, left: this.base(id)!.spec.ask.length }
    })
  }
  private decideIn(me: User, id: number, p: { text?: unknown; field?: unknown; with_question?: unknown; base_n?: number }) {
    const n = this.note(id)
    if (n.theme) throw new AppError(400, 'Это общая тема: решение записывают сразу для всех её экранов')
    const kind = n.mark ? (JSON.parse(n.mark) as Mark).kind : null
    // вопрос или правка из обсуждения: пункта в ТЗ ещё нет, решение станет новым пунктом
    const loose = !n.ref && (kind === 'ask' || kind === 'fix')
    if (!n.ref && !loose) throw new AppError(400, 'Ветка не связана с пунктом ТЗ')
    const ref: SpecRef = loose ? { field: 'ask', text: (n.text as string).replace(/\s+/g, ' ').trim() } : JSON.parse(n.ref)
    const from = this.base(n.screen_id)
    const i = this.specItem(from, ref)
    if (loose && !from) throw new AppError(409, 'У экрана ещё нет ТЗ: сначала предложите первую редакцию')
    if (!from || (i < 0 && !loose)) throw new AppError(409, 'Этого пункта в ТЗ уже нет: его успели изменить')
    const t = text(p.text, 'Решение', LISTS.has(ref.field) || ref.field === 'ask' ? 1000 : 4000)
    const to = (ref.field === 'ask' ? (p.field ?? 'rules') : ref.field) as keyof Spec
    if (ref.field === 'ask' && !['screen', 'rules', 'access', 'accept'].includes(to)) throw new AppError(400, 'field: screen, rules, access или accept')
    const spec: Partial<Spec> = {}
    if (ref.field === 'ask') {
      // короткое «да» без вопроса никто не поймёт: по просьбе пишем вопрос вместе с ответом
      const line = p.with_question === true ? `${ref.text} Ответ: ${t}` : t
      if (line.length > 1000) throw new AppError(400, 'Вместе с вопросом длиннее 1000 знаков: сократите ответ или запишите его без вопроса')
      if (!loose) spec.ask = from.spec.ask.filter((_, k) => k !== i)
      if (to === 'access') spec.access = [from.spec.access, line].filter(Boolean).join('\n')
      else (spec as Row)[to] = [...(from.spec[to] as string[]), line]
    } else if (LISTS.has(to)) (spec as Row)[to] = (from.spec[to] as string[]).map((x, k) => (k === i ? t : x))
    else (spec as Row)[to] = t
    const r = this.proposeIn(me, n.screen_id, { base_n: p.base_n, spec, why: `Решение по обсуждению «${ref.text.slice(0, 200)}»` })
    if ('unchanged' in r) throw new AppError(400, 'Текст пункта не изменился')
    const d: Decision = { text: t, field: to, n: r.n, by: me.id, at: this.now() }
    this.db.prepare('UPDATE notes SET decision = ?, resolved_at = ?, resolved_by = ? WHERE id = ?').run(JSON.stringify(d), this.now(), me.id, id)
    this.db.prepare('UPDATE mentions SET done_at = ? WHERE done_at IS NULL AND note_id IN (SELECT id FROM notes WHERE id = ? OR parent_id = ?)').run(this.now(), id, id)
    return { ok: true, n: r.n }
  }

  private screenIds() {
    return new Set((this.db.prepare('SELECT id FROM screens').all() as Row[]).map((s) => s.id as string))
  }
  /** Где на экран сослались номером: сообщения из других обсуждений и опросы, новые сверху. */
  cited(id: string) {
    const has = (x: string) => x === id
    const about = (n: Row) => n.screen_id === id || (!!n.theme && this.themes.home(n, id))
    const all = this.db.prepare('SELECT * FROM notes ORDER BY id').all() as Row[]
    const byId = new Map(all.map((n) => [n.id, n]))
    const row = (kind: 'note' | 'poll', r: Row, text: string, theme: Row | undefined, closed: boolean) => ({ kind, id: r.id as number, screen_id: r.screen_id as string, theme_id: (theme?.id ?? null) as number | null, theme: theme ? (this.themes.short(theme).title as string) : null, author: r.author as string, at: r.at as string, text: text.slice(0, 200), closed })
    const notes = all.filter((n) => refsIn(n.text, has).length).flatMap((n) => {
      const root = n.parent_id ? byId.get(n.parent_id)! : n
      return about(root) ? [] : [row('note', n, n.text, root.theme ? root : undefined, !!root.resolved_at)]
    })
    const polls = (this.db.prepare('SELECT * FROM polls ORDER BY id').all() as Row[]).flatMap((p) => {
      const text = [p.question, ...JSON.parse(p.options)].join(' ')
      const theme = p.theme_id ? byId.get(p.theme_id) : undefined
      return !refsIn(text, has).length || about(theme ?? p) ? [] : [row('poll', p, p.question, theme, !!p.closed_at)]
    })
    return [...notes, ...polls].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id))
  }

  /** Все темы по всем экранам: ветки и опросы, новые ответы сверху. q: номер экрана или слова из любого сообщения темы. */
  topics(q = '') {
    const ids = this.screenIds()
    const has = (x: string) => ids.has(x)
    const no = q.trim().match(/^[№#/]?\s?(\d{1,4}[а-яa]?)$/iu)
    const words = q.toLocaleLowerCase('ru').split(/\s+/).filter(Boolean)
    /** Подходит ли тема под поиск: own её экраны, refs упомянутые. */
    const fits = (own: string[], refs: string[], said: string) => {
      if (!words.length) return true
      if (no && has(screenNo(no[1]))) return own.includes(screenNo(no[1])) || refs.includes(screenNo(no[1]))
      const t = said.toLocaleLowerCase('ru')
      return words.every((w) => t.includes(w))
    }
    const titles = new Map((this.db.prepare('SELECT id, title FROM screens').all() as Row[]).map((s) => [s.id, s.title as string]))
    const all = this.db.prepare('SELECT * FROM notes ORDER BY id').all() as Row[]
    const kids = Map.groupBy(all.filter((n) => n.parent_id), (n) => n.parent_id)
    const notes = all.filter((n) => !n.parent_id).flatMap((n) => {
      const list = [n, ...(kids.get(n.id) ?? [])]
      const last = list.at(-1)!
      const theme = n.theme ? this.themes.short(n) : null
      const own = theme ? theme.screens : [n.screen_id as string]
      const refs = refsIn(list.map((x) => x.text).join('\n'), has).filter((x) => !own.includes(x))
      if (!fits(own, refs, [theme?.title ?? '', titles.get(n.screen_id), ...list.map((x) => x.text)].join(' '))) return []
      return { scheme: this.schemeOf(n.id), refs, kind: theme ? 'theme' : 'note', theme, id: n.id, screen_id: n.screen_id, title: titles.get(n.screen_id)!, text: (n.text as string).slice(0, 300), files: JSON.parse(n.files).length as number, author: n.author, at: n.at, replies: list.length - 1, last_at: last.at, last_by: last.author, last_id: last.id as number, last_text: (last.text as string).slice(0, 300), people: [...new Set(list.map((x) => x.author as string))], note_ids: list.map((x) => x.id as number), closed: !!n.resolved_at, place: this.placeOf(n.id), pic: (list.flatMap((x) => JSON.parse(x.files) as FileRef[]).find((f) => f.mime.startsWith('image/'))?.sha ?? null) as string | null, ...this.extras(n.id), issue: !!n.issue, ref: JSON.parse(n.ref ?? 'null') as SpecRef | null, spot: JSON.parse(n.spot ?? 'null') as Spot | null, decision: !!n.decision, mark: n.issue || n.theme ? null : this.markOf(n), shots: n.shots ? (JSON.parse(n.shots) as ShotsOffer).state : null, voted: [] as string[] }
    })
    const polls = (this.db.prepare('SELECT * FROM polls ORDER BY id').all() as Row[]).flatMap((p) => {
      const votes = this.pollVotes(p.id)
      const last = [...votes].sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1)
      const text = [p.question, ...JSON.parse(p.options)].join(' ')
      const refs = refsIn(text, has).filter((x) => x !== p.screen_id)
      if (!fits([p.screen_id], refs, `${titles.get(p.screen_id)} ${text}`)) return []
      return { refs, kind: 'poll', id: p.id, screen_id: p.screen_id, title: titles.get(p.screen_id)!, text: p.question as string, files: 0, author: p.author, at: p.at, replies: votes.length, last_at: last?.at ?? p.at, last_by: last?.user_id ?? p.author, people: [...new Set([p.author as string, ...votes.map((v) => v.user_id)])], note_ids: [] as number[], closed: !!p.closed_at, issue: false, voted: votes.map((v) => v.user_id) }
    })
    return [...notes, ...polls].sort((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : b.id - a.id))
  }

  polls(screen: string): Poll[] {
    return (this.db.prepare('SELECT * FROM polls WHERE screen_id = ? AND theme_id IS NULL ORDER BY id').all(screen) as Row[]).map((p) => this.pollView(p))
  }
  pollsIn(theme: number): Poll[] {
    return (this.db.prepare('SELECT * FROM polls WHERE theme_id = ? ORDER BY id').all(theme) as Row[]).map((p) => this.pollView(p))
  }
  private pollView(p: Row) {
    return { ...p, options: JSON.parse(p.options), multi: !!p.multi, votes: this.pollVotes(p.id) } as Poll
  }
  pollVotes(poll: number): Poll['votes'] {
    return (this.db.prepare('SELECT user_id, choices, at FROM poll_votes WHERE poll_id = ? ORDER BY at, user_id').all(poll) as Row[]).map((v) => ({ user_id: v.user_id, choices: JSON.parse(v.choices), at: v.at }))
  }
  private openPoll(id: number) {
    const p = this.db.prepare('SELECT * FROM polls WHERE id = ?').get(id) as Row | undefined
    if (!p) throw new AppError(404, 'Опроса нет')
    if (p.closed_at) throw new AppError(409, 'Опрос уже закрыт')
    return p
  }

  events(since: number, limit = 200): Event[] {
    return (this.db.prepare('SELECT * FROM (SELECT * FROM events WHERE id > ? ORDER BY id DESC LIMIT ?) ORDER BY id').all(since, limit) as Row[]).map((e) => ({ ...e, data: JSON.parse(e.data) }) as Event)
  }
  /** Лента с пояснениями: о каком пункте речь, с чем согласились, что изменила редакция. Считается при чтении, поэтому видно и у старых событий. */
  news(p: { before?: number; limit?: number; kind?: string; who?: string; q?: string } = {}) {
    const limit = Math.min(Math.max(p.limit ?? 30, 1), 300)
    if (p.kind && !Object.hasOwn(NEWS, p.kind)) throw new AppError(400, `kind: ${Object.keys(NEWS).join(', ')}`)
    const kinds = p.kind ? NEWS[p.kind] : null
    const words = (p.q ?? '').toLocaleLowerCase('ru').split(/\s+/).filter(Boolean)
    const titles = new Map((this.db.prepare('SELECT id, title FROM screens').all() as Row[]).map((s) => [s.id, s.title as string]))
    const eds = new Map<string, Edition[]>()
    const all = (id: string) => {
      if (!eds.has(id)) eds.set(id, (this.db.prepare('SELECT * FROM editions WHERE screen_id = ? ORDER BY n').all(id) as Row[]).map((r) => this.edition(r)!))
      return eds.get(id)!
    }
    const more = (e: Event): Event & { about?: unknown } => {
      if (!e.screen_id) return e
      const d = e.data as Row
      if (d.note_id && !e.kind.endsWith('_deleted')) {
        const n = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(d.note_id) as Row | undefined
        const root = n?.parent_id ? (this.db.prepare('SELECT * FROM notes WHERE id = ?').get(n.parent_id) as Row) : n
        if (!root) return e
        const last = this.decision(root)
        return { ...e, about: { scheme: this.schemeLink(d.note_id), ref: JSON.parse(root.ref ?? 'null') as SpecRef | null, spot: JSON.parse(root.spot ?? 'null') as Spot | null, theme: root.theme ? (JSON.parse(root.theme).title as string) : null, theme_id: root.theme ? (root.id as number) : null, topic: n!.parent_id ? (root.text as string).slice(0, 200) : null, decision: e.kind === 'note_resolved' && last ? last.text : null, offer: e.kind.startsWith('shots') && root.shots ? (JSON.parse(root.shots) as ShotsOffer) : null } }
      }
      const ed = Number.isInteger(d.n) ? all(e.screen_id).find((x) => x.n === d.n) : undefined
      if (!ed) return e
      // сняли согласование: содержимое не менялось, сравнивать нечего
      if (e.kind === 'unaccepted') return e
      const from = this.madeFrom(all(e.screen_id), ed)
      return { ...e, about: { goal: ed.spec.goal, empty: !hasSpec(ed.spec), many: all(e.screen_id).length > 1, first: !from, diff: from ? diffSpec(from.spec, ed.spec) : null, shots: !!from && (from.phone_sha !== ed.phone_sha || from.tablet_sha !== ed.tablet_sha || from.page_sha !== ed.page_sha), piece: from ? from.piece_sha !== ed.piece_sha : !!ed.piece_sha } }
    }
    const strings = (v: unknown): string => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).map(strings).join(' ') : '')
    const items: (Event & { about?: unknown })[] = []
    // идём от свежих к старым, пока не наберём страницу и ещё одно: по нему видно, есть ли продолжение
    const page = this.db.prepare('SELECT * FROM events WHERE id < ? ORDER BY id DESC LIMIT 200')
    for (let at = p.before ?? Number.MAX_SAFE_INTEGER; items.length <= limit;) {
      const rows = page.all(at) as Row[]
      if (!rows.length) break
      at = rows.at(-1)!.id
      for (const r of rows) {
        if ((kinds && !kinds.test(r.kind)) || (p.who && r.actor !== p.who)) continue
        const e = more({ ...r, data: JSON.parse(r.data) } as Event)
        if (words.length) {
          const all = [r.screen_id && `№${r.screen_id} ${titles.get(r.screen_id) ?? ''}`, this.users.get(r.actor)?.name, strings(e.data), strings(e.about)].join(' ').toLocaleLowerCase('ru')
          if (!words.every((w) => all.includes(w))) continue
        }
        items.push(e)
        if (items.length > limit) break
      }
    }
    return { items: items.slice(0, limit), more: items.length > limit, last: ((this.db.prepare('SELECT max(id) m FROM events').get() as Row).m ?? 0) as number }
  }
  /** Из какой редакции сделали эту: предыдущая, а если её отклонили, действовавшая тогда. */
  private madeFrom(list: Edition[], e: Edition) {
    const before = list.filter((x) => x.n < e.n).sort((a, b) => b.n - a.n)
    return before[0]?.status === 'rejected' ? before.find((x) => x.accepted_at) : before[0]
  }
  eventsSince(date: string, limit = 500): Event[] {
    const d = new Date(date)
    if (Number.isNaN(+d)) throw new AppError(400, 'Дата не распознана, пример: 2026-12-28')
    return (this.db.prepare('SELECT * FROM events WHERE at >= ? ORDER BY id LIMIT ?').all(d.toISOString(), limit) as Row[]).map((e) => ({ ...e, data: JSON.parse(e.data) }) as Event)
  }
  seen(me: User) {
    return ((this.db.prepare('SELECT event_id FROM seen WHERE user_id = ?').get(me.id) as Row)?.event_id ?? 0) as number
  }
  markSeen(me: User, event: number) {
    if (!Number.isInteger(event) || event < 0) throw new AppError(400, 'Неверный номер события')
    this.db.prepare('INSERT INTO seen VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET event_id = max(event_id, excluded.event_id)').run(me.id, event)
  }

  // ---------- изменения ----------

  createScreen(me: User, input: { id?: string; title?: string; group?: string; priority?: number | null; base?: string } & Proposal) {
    const title = text(input.title, 'Название', 200)
    const grp = text(input.group, 'Группа', 200)
    if (input.priority && !me.human && !me.canDev) throw new AppError(403, 'Приоритет назначают люди и агент архитектора')
    return this.tx(() => {
      const max = (this.db.prepare('SELECT max(CAST(id AS INTEGER)) m, max(sort) s FROM screens').get() as Row) ?? {}
      const id = input.id ? String(input.id).trim().toLocaleLowerCase('ru') : String((max.m ?? 0) + 1)
      if (!ID.test(id)) throw new AppError(400, 'Номер экрана: число, можно с одной буквой, например 41 или 4а')
      if (this.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(id)) throw new AppError(409, `Экран №${id} уже есть`)
      this.db.prepare('INSERT INTO screens(id, title, grp, sort, base) VALUES (?,?,?,?,?)').run(id, title, grp, (max.s ?? 0) + 1, text(input.base, 'Основа', 200, false))
      this.log(me, 'screen', id, { title })
      const n = this.priority(input.priority)
      if (n !== null) {
        const stage = this.db.prepare('SELECT id FROM stages WHERE n = ?').get(n) as Row | undefined
        if (!stage) throw new AppError(400, `Приоритета ${n} нет в плане`)
        this.db.prepare('INSERT INTO stage_screens VALUES (?,?)').run(stage.id, id)
        this.plan.renumber()
      }
      if (input.piece_sha !== undefined) throw this.pieceApart()
      const r = this.proposeIn(me, id, { ...input, base_n: 0 }, true)
      return { id, ...r }
    })
  }

  private priority(v: unknown) {
    if (v === undefined || v === null || v === '') return null
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 999) throw new AppError(400, 'Приоритет: целое число от 1 до 999')
    return v as number
  }

  updateScreen(me: User, id: string, patch: { title?: string; group?: string }) {
    if (!me.human && !me.canDev) throw new AppError(403, 'Название и группу меняют люди')
    return this.tx(() => {
      const s = this.screenRow(id)
      const next = {
        title: patch.title === undefined ? s.title : text(patch.title, 'Название', 200),
        grp: patch.group === undefined ? s.grp : text(patch.group, 'Группа', 200),
      }
      const changed: Record<string, unknown> = {}
      for (const k of ['title', 'grp'] as const) if (next[k] !== s[k]) changed[k] = { from: s[k], to: next[k] }
      if (!Object.keys(changed).length) return { unchanged: true }
      this.db.prepare('UPDATE screens SET title = ?, grp = ? WHERE id = ?').run(next.title, next.grp, s.id)
      this.log(me, 'meta', s.id, changed)
      return { ok: true }
    })
  }

  /** Новая редакция. Не присланные части берутся из последней редакции экрана. */
  propose(me: User, screen: string, p: Proposal) {
    if (p.piece_sha !== undefined) throw this.pieceApart()
    return this.tx(() => this.proposeIn(me, this.screenRow(screen).id, p))
  }
  /** Кусочек приходит только через свою проверку, см. pieces.ts. */
  private pieceApart() {
    return new AppError(400, 'Кусочек прототипа меняют отдельно: put_piece или edit_piece')
  }

  proposeIn(me: User, screen: string, p: Proposal, first = false) {
    if ((screen === APP || screen === DATA) && !me.canDev) throw new AppError(403, 'Общие кусочки app и data меняют архитектор, менеджер и их агенты')
    const last = this.latest(screen)
    // отклонённую редакцию не продолжаем: берём действующую
    const from = last && last.status !== 'rejected' ? last : this.byStatus(screen, 'accepted')
    if ((last?.n ?? 0) !== (p.base_n ?? (last ? -1 : 0))) {
      throw new AppError(409, p.base_n === undefined ? `Укажите base_n: номер редакции, которую вы прочитали. Сейчас последняя ${last!.n}` : `Экран уже изменили: последняя редакция ${last?.n ?? 0}, вы читали ${p.base_n}. Прочитайте экран заново`)
    }
    if (p.skip !== undefined && typeof p.skip !== 'boolean') throw new AppError(400, 'skip: true или false')
    const spec = { ...emptySpec(), ...(from?.spec ?? {}), ...cleanSpec(p.spec) }
    const shot = (v: unknown, old: string | null | undefined) => {
      if (v === undefined) return old ?? null
      if (v === null) return null
      return this.picture(v)
    }
    const page = (v: unknown, old: string | null | undefined) => {
      if (v === undefined) return old ?? null
      if (v === null) return null
      if (screen !== KIT) throw new AppError(400, 'page_sha: только для карточки ui-kit')
      const f = this.file(String(v))
      if (!f) throw new AppError(400, 'Страница не найдена: сначала загрузите файл')
      if (f.mime !== 'text/html') throw new AppError(400, 'Страница UI kit: один файл HTML')
      return f.sha
    }
    const next = { spec, page_sha: page(p.page_sha, from?.page_sha), piece_sha: p.piece_sha === undefined ? (from?.piece_sha ?? null) : p.piece_sha, phone_sha: shot(p.phone_sha, from?.phone_sha), tablet_sha: shot(p.tablet_sha, from?.tablet_sha), skip: p.skip ?? from?.skip ?? false }
    if (from && next.phone_sha === from.phone_sha && next.tablet_sha === from.tablet_sha && next.page_sha === from.page_sha && next.piece_sha === from.piece_sha && next.skip === from.skip && SPEC_KEYS.every((k) => JSON.stringify(spec[k]) === JSON.stringify(from.spec[k]))) return { unchanged: true, n: from.n }
    // стоящий снимок меняет только владелец прототипа, остальные предлагают
    if (screen !== KIT && !this.ownsShots(me) && (['phone_sha', 'tablet_sha'] as const).some((k) => from?.[k] && next[k] !== from[k])) throw new AppError(403, `Снимок меняет ${this.shotOwners().map((u) => u.name).join(', ')}. ${me.human ? 'Нажмите «Предложить снимок»' : 'Предложите его через suggest_shots'}: текущий останется на месте до решения`)
    const kit = screen === KIT ? null : this.kit()
    const drawn = (next.phone_sha && next.phone_sha !== from?.phone_sha) || (next.tablet_sha && next.tablet_sha !== from?.tablet_sha)
    if (p.kit_n !== undefined && p.kit_n !== null && !Number.isInteger(p.kit_n)) throw new AppError(400, 'kit_n: номер редакции UI kit')
    // агент не может прислать рисунок экрана, не прочитав действующий UI kit
    if (drawn && kit) this.byKit(me, p.kit_n)
    const kitN = drawn ? (p.kit_n ?? null) : (from?.kit_n ?? null)
    const why = text(p.why, 'Почему меняем', 2000, !first && !!last)
    const open = this.byStatus(screen, 'proposed')
    if (open) this.db.prepare("UPDATE editions SET status = 'replaced' WHERE id = ?").run(open.id)
    const n = (last?.n ?? 0) + 1
    const r = this.db.prepare("INSERT INTO editions(screen_id, n, status, skip, phone_sha, tablet_sha, page_sha, spec, kit_n, why, author, at) VALUES (?,?,'proposed',?,?,?,?,?,?,?,?,?)").run(screen, n, next.skip ? 1 : 0, next.phone_sha, next.tablet_sha, next.page_sha, JSON.stringify(spec), kitN, why, me.id, this.now())
    if (next.piece_sha) this.db.prepare('INSERT OR REPLACE INTO pieces VALUES (?,?,?,?)').run(r.lastInsertRowid, screen, n, next.piece_sha)
    // одна замена снимка черновик ТЗ не трогает
    if (me.human && Object.keys((p.spec ?? {}) as Row).length) this.drafts.done(me, screen)
    this.log(me, 'proposed', screen, { n, why, votes_reset: open ? this.votes(open.id).length : 0, ...(p.piece_sha === undefined ? {} : { piece: true }) })
    if (p.issue_id !== undefined && p.issue_id !== null) this.issues.toSpec(me, p.issue_id, screen, n)
    return { edition_id: Number(r.lastInsertRowid), n, changes: from ? diffSpec(from.spec, spec) : null }
  }

  private picture(v: unknown) {
    const f = this.db.prepare('SELECT mime FROM files WHERE sha = ?').get(String(v)) as Row | undefined
    if (!f) throw new AppError(400, 'Снимок не найден: сначала загрузите файл')
    if (!f.mime.startsWith('image/')) throw new AppError(400, 'Снимок должен быть картинкой JPG, PNG, WebP или GIF')
    return String(v)
  }
  private byKit(me: User, n: unknown) {
    const kit = this.kit()
    if (!me.human && kit && n !== kit.n) throw new AppError(409, `Новый снимок делают по UI kit. Прочитайте его (get_ui_kit), приведите экран к нему и передайте kit_n: ${kit.n}`)
  }

  /** Предложить снимок: ТЗ, голоса и текущий снимок не меняются, пока не решит владелец прототипа. */
  suggestShots(me: User, screen: string, p: { phone_sha?: unknown; tablet_sha?: unknown; kit_n?: unknown; text?: unknown }) {
    return this.tx(() => {
      const id = this.screenRow(screen).id
      if (id === KIT) throw new AppError(400, 'UI kit меняют новой редакцией, а не снимком')
      const t = text(p.text, 'Что изменилось', 2000)
      const cur = this.base(id)
      const x: ShotsOffer = { old: { phone: cur?.phone_sha ?? null, tablet: cur?.tablet_sha ?? null }, kit_n: null, state: 'waiting' }
      for (const k of ['phone', 'tablet'] as const) {
        const v = p[`${k}_sha`]
        if (v === undefined || v === null) continue
        x[k] = this.picture(v)
        if (x[k] === x.old[k]) throw new AppError(400, 'Этот снимок уже стоит на экране')
      }
      if (!x.phone && !x.tablet) throw new AppError(400, 'Приложите снимок телефона или планшета')
      if (p.kit_n !== undefined && p.kit_n !== null && !Number.isInteger(p.kit_n)) throw new AppError(400, 'kit_n: номер редакции UI kit')
      this.byKit(me, p.kit_n)
      x.kit_n = (p.kit_n as number) ?? null
      const { note_id, to } = this.noteIn(me, id, t, [], null, true)
      this.db.prepare('UPDATE notes SET shots = ? WHERE id = ?').run(JSON.stringify(x), note_id)
      const own = this.shotOwners().filter((u) => u.id !== me.id).map((u) => u.id)
      for (const u of own) this.db.prepare('INSERT INTO mentions(note_id, user_id) VALUES (?,?) ON CONFLICT DO NOTHING').run(note_id, u)
      this.log(me, 'shots', id, { note_id, text: t.slice(0, 200), to: [...new Set([...own, ...to])] })
      return { note_id, waiting: this.shotOwners().map((u) => u.name) }
    })
  }
  /** Решение владельца: заменить (это новая редакция ТЗ) или не подходит, с причиной в ветке. */
  decideShots(me: User, id: number, p: { take?: unknown; reason?: unknown; base_n?: number }) {
    if (!me.human || !this.ownsShots(me)) throw new AppError(403, `О снимке решает ${this.shotOwners().map((u) => u.name).join(', ')}`)
    if (typeof p.take !== 'boolean') throw new AppError(400, 'take: true или false')
    return this.tx(() => {
      const n = this.note(id)
      if (!n.shots) throw new AppError(400, 'Здесь нет предложенного снимка')
      const { changed: _, ...x } = this.offer(n)!
      if (x.state !== 'waiting') throw new AppError(409, 'По этому снимку уже решили')
      if (p.take) {
        const r = this.proposeIn(me, n.screen_id, { base_n: p.base_n, phone_sha: x.phone, tablet_sha: x.tablet, kit_n: x.kit_n ?? undefined, why: `Новый снимок (${this.nameOf(n.author)}): ${n.text}`.slice(0, 2000) })
        Object.assign(x, { state: 'taken', n: r.n })
      } else {
        const reason = text(p.reason, 'Причина', 2000)
        this.noteIn(me, n.screen_id, reason, [], id, true)
        Object.assign(x, { state: 'declined', reason })
      }
      Object.assign(x, { by: me.id, at: this.now() })
      this.db.prepare('UPDATE notes SET shots = ?, resolved_at = ?, resolved_by = ? WHERE id = ?').run(JSON.stringify(x), this.now(), me.id, id)
      this.db.prepare('UPDATE mentions SET done_at = ? WHERE done_at IS NULL AND note_id IN (SELECT id FROM notes WHERE id = ? OR parent_id = ?)').run(this.now(), id, id)
      this.log(me, 'shots_set', n.screen_id, { note_id: id, take: p.take, edition: x.n, reason: x.reason, text: n.text.slice(0, 200) })
      return { ok: true, n: x.n ?? null }
    })
  }
  private nameOf(id: string) {
    return this.users.get(id)?.name ?? id
  }

  vote(me: User, edition: number, vote: 'yes' | 'no', reason?: string) {
    return this.tx(() => this.voteIn(me, edition, vote, reason))
  }

  /**
   * «Не согласен» по разделам: голос против, а каждое замечание становится веткой.
   * Замечание к пункту привязано к нему; если ветка о пункте уже открыта, пишем в неё.
   */
  object(me: User, edition: number, list: unknown) {
    this.mustVote(me)
    if (!Array.isArray(list) || !list.length || list.length > 20) throw new AppError(400, 'Напишите, с чем не согласны: от 1 до 20 замечаний')
    return this.tx(() => {
      const e = this.edition(this.db.prepare('SELECT * FROM editions WHERE id = ?').get(edition) as Row)
      if (!e) throw new AppError(404, 'Редакции нет')
      const labels: Record<string, string> = { ...labelsFor(e.screen_id), shots: 'Снимки', other: 'Другое' }
      const rows = list.map((x: any) => {
        if (typeof x !== 'object' || !x || !Object.hasOwn(labels, x.field)) throw new AppError(400, 'field: goal, screen, rules, access, accept, ask, shots или other')
        const t = text(x.text, labels[x.field], 1000)
        const ref = x.item === undefined || x.item === null ? null : { field: x.field as keyof Spec, text: String(x.item) }
        if (ref && (!SPEC_KEYS.includes(ref.field) || this.specItem(e, ref) < 0)) throw new AppError(409, 'Такого пункта в ТЗ нет: прочитайте экран заново')
        return { label: labels[x.field], text: t, ref }
      })
      const r = this.voteIn(me, edition, 'no', rows.map((x) => `${x.label}: ${x.text}`).join('\n').slice(0, 2000))
      const notes = rows.map((x) => {
        const flat = x.ref && x.ref.text.replace(/\s+/g, ' ').trim()
        const open = x.ref && this.notes(e.screen_id).find((n) => n.ref?.field === x.ref!.field && n.ref.text === flat && !n.resolved_at && !n.issue)
        const { note_id } = this.noteIn(me, e.screen_id, x.ref ? x.text : `${x.label}: ${x.text}`, [], open ? open.id : null, true)
        if (x.ref && !open) this.db.prepare('UPDATE notes SET ref = ? WHERE id = ?').run(JSON.stringify({ field: x.ref.field, text: flat }), note_id)
        return note_id
      })
      return { ...r, note_ids: notes }
    })
  }

  /** Согласование блоком: одни приняты, для остальных возвращается причина. */
  voteMany(me: User, editions: number[]) {
    if (!Array.isArray(editions) || !editions.length || editions.length > 500) throw new AppError(400, 'Выберите от 1 до 500 экранов')
    this.mustVote(me)
    const done: number[] = []
    const failed: { edition_id: number; error: string }[] = []
    for (const id of editions) {
      try {
        this.vote(me, id, 'yes')
        done.push(id)
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        failed.push({ edition_id: id, error: e.message })
      }
    }
    return { done, failed }
  }

  private mustVote(me: User) {
    if (!me.human || !me.canVote) throw new AppError(403, 'Согласовывают только люди')
  }

  private voteIn(me: User, id: number, vote: 'yes' | 'no', reason?: string) {
    this.mustVote(me)
    if (vote !== 'yes' && vote !== 'no') throw new AppError(400, 'Голос: yes или no')
    const e = this.edition(this.db.prepare('SELECT * FROM editions WHERE id = ?').get(id) as Row)
    if (!e) throw new AppError(404, 'Редакции нет')
    if (e.status !== 'proposed') throw new AppError(409, e.status === 'replaced' ? 'ТЗ изменилось, прочитайте новую редакцию' : 'Эта редакция уже закрыта')
    if (vote === 'yes' && e.spec.ask.length) throw new AppError(409, 'Сначала закройте вопросы в поле «Решить»')
    if (vote === 'yes' && !e.skip && !hasSpec(e.spec)) throw new AppError(409, 'ТЗ пустое: согласовать пока нечего')
    const why = text(reason, 'Причина', 2000, vote === 'no')
    this.db.prepare('INSERT INTO votes VALUES (?,?,?,?,?) ON CONFLICT(edition_id, user_id) DO UPDATE SET vote = excluded.vote, reason = excluded.reason, at = excluded.at').run(id, me.id, vote, why || null, this.now())
    this.log(me, 'vote', e.screen_id, { n: e.n, vote, reason: why || undefined })
    const votes = this.votes(id)
    // решает один человек. Остальные голоса это мнение: «Всё хорошо» или замечание
    const accepted = vote === 'yes' && can(me, 'decide')
    if (accepted) this.settle(me, e)
    return { accepted, votes }
  }

  /** Редакция становится действующей, прежняя уходит в историю. */
  settle(me: User, e: Edition) {
    this.decisions.allow(me, e)
    const old = this.byStatus(e.screen_id, 'accepted')
    if (old) this.db.prepare("UPDATE editions SET status = 'replaced' WHERE id = ?").run(old.id)
    this.db.prepare("UPDATE editions SET status = 'accepted', accepted_at = ? WHERE id = ?").run(this.now(), e.id)
    const s = this.screenRow(e.screen_id)
    // сменился только кусочек прототипа: ТЗ прежнее, разработка продолжается
    const same = !!old && old.piece_sha !== e.piece_sha && old.skip === e.skip && old.phone_sha === e.phone_sha && old.tablet_sha === e.tablet_sha && old.page_sha === e.page_sha && JSON.stringify(old.spec) === JSON.stringify(e.spec)
    if (s.dev !== 'none' && !same) this.db.prepare('UPDATE screens SET spec_changed = 1, dev = ? WHERE id = ?').run(s.dev === 'done' ? 'none' : s.dev, s.id)
    this.log(me, 'accepted', e.screen_id, { n: e.n, skip: e.skip, was: old?.n ?? null, ...(this.decisions.weighty(e.id) ? { money: true } : {}) })
    this.themes.accepted(me, e.screen_id)
  }

  /** Нажали по ошибке: голос можно забрать, пока ТЗ не принято. */
  unvote(me: User, id: number) {
    this.mustVote(me)
    return this.tx(() => {
      const e = this.edition(this.db.prepare('SELECT * FROM editions WHERE id = ?').get(id) as Row)
      if (!e) throw new AppError(404, 'Редакции нет')
      if (e.status !== 'proposed') throw new AppError(409, 'Голосование уже закончено. Чтобы изменить ТЗ, предложите новую редакцию')
      if (!this.db.prepare('DELETE FROM votes WHERE edition_id = ? AND user_id = ?').run(id, me.id).changes) return { unchanged: true }
      this.log(me, 'vote_back', e.screen_id, { n: e.n })
      return { ok: true }
    })
  }

  /** Реакция на комментарий. Это мнение о сообщении: ТЗ она не согласует. */
  react(me: User, id: number, kind: unknown) {
    if (!me.human) throw new AppError(403, 'Реакции ставят люди')
    if (kind !== null && !['yes', 'no', 'seen'].includes(kind as string)) throw new AppError(400, 'reaction: yes, no, seen или null')
    return this.tx(() => {
      const n = this.note(id)
      if (!n.text && n.files === '[]') throw new AppError(404, 'Комментарий удалён')
      const r = JSON.parse(n.reactions) as Record<string, string>
      if ((r[me.id] ?? null) === kind) return { unchanged: true }
      if (kind === null) delete r[me.id]
      else r[me.id] = kind as string
      this.db.prepare('UPDATE notes SET reactions = ? WHERE id = ?').run(JSON.stringify(r), id)
      // ответили реакцией: обращение больше не ждёт
      if (kind !== null) this.mentionDone(me, id)
      this.log(me, 'react', n.screen_id, { note_id: id, reaction: kind, text: (n.text || 'файл').slice(0, 200) })
      return { ok: true, reactions: r }
    })
  }

  reject(me: User, id: number, reason: string) {
    return this.tx(() => {
      const e = this.edition(this.db.prepare('SELECT * FROM editions WHERE id = ?').get(id) as Row)
      if (!e) throw new AppError(404, 'Редакции нет')
      if (!can(me, 'decide') && e.author !== me.id && `agent-${me.id}` !== e.author) throw new AppError(403, me.human ? 'Отклоняет архитектор или менеджер. Напишите замечание' : 'Агент может отозвать только своё предложение')
      if (e.status !== 'proposed') throw new AppError(409, 'Эта редакция уже закрыта')
      const why = text(reason, 'Причина', 2000)
      this.db.prepare("UPDATE editions SET status = 'rejected', reason = ? WHERE id = ?").run(why, id)
      this.log(me, 'rejected', e.screen_id, { n: e.n, reason: why })
      this.issues.back(me, e.screen_id, e.n)
      return { ok: true }
    })
  }

  setDev(me: User, id: string, dev: DevStatus) {
    if (!me.canDev) throw new AppError(403, 'Статус разработки меняют архитектор, менеджер и их агенты')
    if (!Object.hasOwn(DEV_LABELS, dev)) throw new AppError(400, 'Статус: none, doing, review или done')
    return this.tx(() => {
      const s = this.screenRow(id)
      const actual = this.byStatus(s.id, 'accepted')
      if (!actual) throw new AppError(409, 'Сначала согласуйте ТЗ: разрабатывать по непринятому нельзя')
      if (actual.skip) throw new AppError(409, 'Решено не делать этот экран')
      if (this.db.prepare('SELECT 1 FROM backlog WHERE screen_id = ?').get(s.id)) throw new AppError(409, 'Экран в бэклоге: сначала верните его в план')
      if (s.dev === dev && !s.spec_changed) return { unchanged: true }
      this.db.prepare('UPDATE screens SET dev = ?, spec_changed = 0 WHERE id = ?').run(dev, s.id)
      this.log(me, 'dev', s.id, { from: s.dev, to: dev, n: actual.n })
      return { ok: true }
    })
  }

  private note(id: unknown) {
    const n = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(Number(id)) as Row | undefined
    if (!n) throw new AppError(404, 'Комментария нет')
    return n
  }

  noteScreen(id: number) {
    return this.note(id).screen_id as string
  }
  /** Ответы лежат одним уровнем: ответ на ответ попадает в ту же ветку. */
  addNote(me: User, screen: string, body: string, files: string[] = [], reply_to?: number | null, about?: unknown, spot?: unknown, mark?: unknown, quote?: unknown, at?: Place | null, scheme?: SchemePlace) {
    return this.tx(() => {
      if (at && reply_to) throw new AppError(400, 'Место в прототипе указывают у новой темы, а не у ответа')
      const m = mark === undefined || mark === null ? null : (mark as Mark)
      if (m && reply_to) throw new AppError(400, 'Метку ставят у новой темы, а не у ответа')
      // отметили кнопку и больше ничего не написали: этого достаточно
      if (m?.kind === 'gap' && typeof m.action === 'string' && m.action.trim() && !String(body ?? '').trim()) body = `Не хватает экрана после «${m.action.trim()}»`
      const ref = about === undefined || about === null ? null : this.refTo(screen, about, reply_to)
      const place = spot === undefined || spot === null ? null : this.spotOn(screen, spot, reply_to)
      const { to, ...r } = this.noteIn(me, screen, body, files, reply_to, true)
      if (scheme) this.savePlace(r.note_id, scheme)
      // событие пишем после места: уведомление сразу ведёт на схему
      this.log(me, 'note', this.note(r.note_id).screen_id, { note_id: r.note_id, text: this.note(r.note_id).text.slice(0, 200), files: files.length, to: to.length ? to : undefined, reply_to: this.note(r.note_id).parent_id ?? undefined })
      if (place) this.db.prepare('UPDATE notes SET spot = ? WHERE id = ?').run(JSON.stringify(place), r.note_id)
      if (at) this.savePlaceIn(r.note_id, at)
      if (ref) this.db.prepare('UPDATE notes SET ref = ? WHERE id = ?').run(JSON.stringify(ref), r.note_id)
      if (m) this.setMark(me, r.note_id, m)
      if (quote === true && reply_to) this.db.prepare('UPDATE notes SET quote = ? WHERE id = ?').run(reply_to, r.note_id)
      return r
    })
  }
  /** Место на снимке этого экрана. Храним только координаты: кусочек показывают из самого снимка. */
  private spotOn(screen: string, v: unknown, reply_to?: number | null): Spot {
    const p = v as Spot
    if (reply_to) throw new AppError(400, 'Место на снимке указывают у новой темы, а не у ответа')
    const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
    if (typeof p !== 'object' || !['phone', 'tablet'].includes(p.side) || ![p.x, p.y, p.w, p.h, p.r].every(num)) throw new AppError(400, 'spot: side (phone или tablet), sha снимка, x, y, w, h долями от 0 до 1 и r, отношение ширины снимка к высоте')
    if (p.x < 0 || p.y < 0 || p.w < 0.005 || p.h < 0.005 || p.x + p.w > 1.001 || p.y + p.h > 1.001 || p.r < 0.05 || p.r > 20) throw new AppError(400, 'Место выходит за край снимка')
    const id = this.screenRow(screen).id
    if (!this.db.prepare(`SELECT 1 FROM editions WHERE screen_id = ? AND ${p.side}_sha = ?`).get(id, String(p.sha))) throw new AppError(409, 'Такого снимка у экрана нет: откройте экран заново')
    const cut = (x: number) => Math.round(x * 1e4) / 1e4
    return { side: p.side, sha: p.sha, x: cut(p.x), y: cut(p.y), w: cut(p.w), h: cut(p.h), r: cut(p.r) }
  }
  private refTo(screen: string, v: unknown, reply_to?: number | null): SpecRef {
    const r = v as SpecRef
    if (reply_to) throw new AppError(400, 'Пункт ТЗ указывают у новой темы, а не у ответа')
    if (typeof r !== 'object' || !SPEC_KEYS.includes(r.field) || typeof r.text !== 'string' || !r.text.trim()) throw new AppError(400, 'about: field (goal, screen, rules, access, accept, ask) и text, точный текст пункта')
    const id = this.screenRow(screen).id
    if (this.specItem(this.base(id), r) < 0 && this.specItem(this.byStatus(id, 'accepted'), r) < 0) throw new AppError(409, 'Такого пункта в ТЗ нет: его успели изменить, прочитайте экран заново')
    return { field: r.field, text: r.text.replace(/\s+/g, ' ').trim() }
  }
  noteIn(me: User, screen: string, body: string, files: string[] = [], reply_to?: number | null, quiet = false) {
    {
      let s = this.screenRow(screen)
      if (reply_to !== undefined && reply_to !== null && !Number.isInteger(reply_to)) throw new AppError(400, 'reply_to: номер комментария')
      const up = reply_to ? this.note(reply_to) : null
      const root = up ? (up.parent_id ? this.note(up.parent_id) : up) : null
      // общую тему можно продолжить с любого её экрана
      if (root && root.screen_id !== s.id && this.themes.home(root, s.id)) s = this.screenRow(root.screen_id)
      if (up && up.screen_id !== s.id) throw new AppError(400, 'Этот комментарий с другого экрана')
      if (!Array.isArray(files) || files.length > 20) throw new AppError(400, 'Не больше 20 файлов')
      const refs = files.map((sha) => {
        const f = this.db.prepare('SELECT sha, name, mime, size FROM files WHERE sha = ?').get(String(sha)) as unknown as FileRef | undefined
        if (!f) throw new AppError(400, 'Файл не найден: сначала загрузите его')
        return { ...f }
      })
      const t = text(body, 'Комментарий', 10000, !refs.length)
      const id = this.nextId('notes', 'note_id')
      this.db.prepare('INSERT INTO notes(id, screen_id, text, author, at, files, parent_id) VALUES (?,?,?,?,?,?,?)').run(id, s.id, t, me.id, this.now(), JSON.stringify(refs), root?.id ?? null)
      // ответили не на всю ветку, а на сообщение внутри неё: запоминаем, на какое
      if (up && up.id !== root!.id) this.db.prepare('UPDATE notes SET quote = ? WHERE id = ?').run(up.id, id)
      if (root) {
        // ответил в ветке: обращения к нему здесь закрыты, а сама ветка снова открыта
        this.db.prepare('UPDATE mentions SET done_at = ? WHERE user_id = ? AND done_at IS NULL AND note_id IN (SELECT id FROM notes WHERE id = ? OR parent_id = ?)').run(this.now(), me.id, root.id, root.id)
        // замечание и общая тема ответом не открываются: у них своё состояние
        this.db.prepare('UPDATE notes SET resolved_at = NULL, resolved_by = NULL WHERE id = ? AND issue IS NULL AND theme IS NULL').run(root.id)
      }
      const to = this.setMentions(id, me, t)
      if (!quiet) this.log(me, 'note', s.id, { note_id: id, text: t.slice(0, 200), files: refs.length, to: to.length ? to : undefined, reply_to: root?.id })
      return { note_id: id, thread_id: root?.id ?? id, mentioned: to.map((x) => this.users.get(x)!.name), to }
    }
  }

  /** «Решено» сворачивает ветку, но ничего не удаляет и ТЗ не меняет. */
  resolveNote(me: User, id: number, resolved: unknown) {
    if (!me.human) throw new AppError(403, 'Закрывать обсуждение могут только люди')
    if (!me.canVote && (this.db.prepare('SELECT author FROM notes WHERE id = ?').get(id) as Row | undefined)?.author !== me.id) throw new AppError(403, 'Закрывать чужое обсуждение могут заказчик, менеджер и архитектор')
    if (typeof resolved !== 'boolean') throw new AppError(400, 'resolved: true или false')
    return this.tx(() => {
      const n = this.note(id)
      if (n.issue) throw new AppError(400, 'Это замечание: меняйте его состояние')
      if (n.parent_id) throw new AppError(400, 'Отметить можно только всю ветку: возьмите первый комментарий')
      if (resolved && n.shots && JSON.parse(n.shots).state === 'waiting') throw new AppError(409, 'Сначала решите, заменить снимок или нет')
      if (!!n.resolved_at === resolved) return { unchanged: true }
      this.db.prepare('UPDATE notes SET resolved_at = ?, resolved_by = ? WHERE id = ?').run(resolved ? this.now() : null, resolved ? me.id : null, id)
      if (!resolved && n.theme) this.themes.reopen(id)
      if (!resolved) this.db.prepare('DELETE FROM closes WHERE note_id = ?').run(id)
      if (resolved) this.db.prepare('UPDATE mentions SET done_at = ? WHERE done_at IS NULL AND note_id IN (SELECT id FROM notes WHERE id = ? OR parent_id = ?)').run(this.now(), id, id)
      this.log(me, resolved ? 'note_resolved' : 'note_reopened', n.screen_id, { note_id: id, text: n.theme ? JSON.parse(n.theme).title : n.text.slice(0, 200) })
      return { ok: true }
    })
  }

  /** Закрыть с причиной: решено, неактуально или повтор. Сразу уходит из открытых, вернуть можно. Своё закрывает и тот, кто написал. */
  /** Повтор экрана: старый номер и все ссылки на него открывают другой. ТЗ и обсуждения остаются у старого. to: null возвращает. */
  moveScreen(me: User, id: string, to: unknown) {
    const from = this.screenRow(id)
    return this.tx(() => {
      if (to === null) this.db.prepare('DELETE FROM moved WHERE screen_id = ?').run(from.id)
      else {
        const t = this.screenRow(String(to ?? ''))
        if (t.id === from.id || this.db.prepare('SELECT 1 FROM moved WHERE screen_id = ? OR to_id = ?').get(t.id, from.id)) throw new AppError(400, 'Этот экран сам повтор или на него уже ссылаются')
        this.db.prepare('INSERT INTO moved(screen_id, to_id, by, at) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET to_id = excluded.to_id, by = excluded.by, at = excluded.at').run(from.id, t.id, me.id, this.now())
      }
      this.log(me, 'moved', from.id, { text: to === null ? 'экран снова отдельный' : `повтор, теперь открывает №${String(to)}` })
      return { ok: true }
    })
  }
  closeNotes(me: User, ids: unknown, p: { reason?: unknown; same_as?: unknown }) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 200) throw new AppError(400, 'ids: от 1 до 200 номеров')
    if (!['done', 'old', 'same'].includes(p.reason as string)) throw new AppError(400, 'reason: done решено, old неактуально, same повтор')
    const same = p.same_as === undefined ? null : Number(p.same_as)
    if (same !== null && (p.reason !== 'same' || !this.db.prepare('SELECT 1 FROM notes WHERE id = ? AND parent_id IS NULL').get(same) || ids.map(Number).includes(same))) throw new AppError(400, 'same_as: номер другого обсуждения, с которым это совпадает')
    return this.tx(() => {
      const closed: number[] = []
      for (const id of new Set(ids.map(Number))) {
        const r = this.resolveNote(me, id, true)
        if (r.unchanged) continue
        this.db.prepare('INSERT INTO closes VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET reason = excluded.reason, same_as = excluded.same_as, by = excluded.by, at = excluded.at').run(id, p.reason as string, same, me.id, this.now())
        closed.push(id)
      }
      return { closed }
    })
  }
  editNote(me: User, id: number, body: string) {
    return this.tx(() => {
      const n = this.note(id)
      if (!n.text && n.files === '[]') throw new AppError(404, 'Комментарий удалён')
      if (n.author !== me.id) throw new AppError(403, 'Править можно только свой комментарий')
      const t = text(body, 'Комментарий', 10000)
      this.db.prepare('UPDATE notes SET text = ?, edited_at = ? WHERE id = ?').run(t, this.now(), id)
      const to = this.setMentions(id, me, t)
      this.log(me, 'note_edit', n.screen_id, { note_id: id, before: n.text, to: to.length ? to : undefined })
      return { ok: true }
    })
  }

  /** Номера удалённых не выдаются снова: иначе старая ссылка откроет чужой комментарий. */
  nextId(table: 'notes' | 'polls', key: 'note_id' | 'poll_id') {
    const a = (this.db.prepare(`SELECT max(id) m FROM ${table}`).get() as Row).m ?? 0
    const b = (this.db.prepare('SELECT max(json_extract(data, ?)) m FROM events').get(`$.${key}`) as Row).m ?? 0
    return Math.max(a, b) + 1
  }

  /** Кого позвали через @: по имени или логину. Себя не считаем. */
  private setMentions(note: number, me: User, body: string) {
    const names = new Map([...this.users.values()].flatMap((u) => [[u.name.toLocaleLowerCase('ru'), u.id], [u.id, u.id]] as [string, string][]))
    const any = [...names.keys()].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
    const found = [...body.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_.@-])@(${any})(?![\\p{L}\\p{N}_-])`, 'giu'))].map((m) => names.get(m[1].toLocaleLowerCase('ru'))!)
    const to = [...new Set(found)].filter((x) => x !== me.id)
    // владельца прототипа позвал сам предложенный снимок: правка текста его не снимает
    const keep = this.note(note).shots ? this.shotOwners().map((u) => u.id) : []
    for (const r of this.db.prepare('SELECT user_id FROM mentions WHERE note_id = ?').all(note) as Row[]) if (!to.includes(r.user_id) && !keep.includes(r.user_id)) this.db.prepare('DELETE FROM mentions WHERE note_id = ? AND user_id = ?').run(note, r.user_id)
    for (const x of to) this.db.prepare('INSERT INTO mentions(note_id, user_id) VALUES (?,?) ON CONFLICT DO NOTHING').run(note, x)
    return to
  }

  /** Обращения, на которые человек или агент ещё не ответил. */
  mentions(me: User) {
    return (this.db.prepare('SELECT n.id note_id, n.screen_id, s.title, n.author, n.at, n.text FROM mentions m JOIN notes n ON n.id = m.note_id JOIN screens s ON s.id = n.screen_id WHERE m.user_id = ? AND (m.done_at IS NULL OR (? AND json_extract(n.shots, \'$.state\') = \'waiting\')) ORDER BY n.id').all(me.id, me.human && this.ownsShots(me) ? 1 : 0) as Row[]).map((r) => { const l = this.schemeLink(r.note_id); return { ...r, ...(l && { title: l.title, path: l.path }) } }) as { note_id: number; screen_id: string; title: string; author: string; at: string; text: string; path?: string }[]
  }
  mentionDone(me: User, note: number) {
    this.db.prepare('UPDATE mentions SET done_at = ? WHERE note_id = ? AND user_id = ? AND done_at IS NULL').run(this.now(), note, me.id)
    return { ok: true }
  }

  /** Удалить можно своё, а человеку ещё и написанное его агентом. */
  private owns(me: User, author: string) {
    return author === me.id || (me.human && author === `agent-${me.id}`)
  }
  /** Текст удалённого убираем и из журнала. Сначала пишем событие: номер последнего не должен повториться. */
  private forget(me: User, kind: string, screen: string, key: 'note_id' | 'poll_id', id: number) {
    this.log(me, kind, screen, { [key]: id })
    this.db.prepare('DELETE FROM events WHERE json_extract(data, ?) = ? AND kind <> ?').run(`$.${key}`, id, kind)
  }

  deleteNote(me: User, id: number) {
    return this.tx(() => {
      const n = this.note(id)
      if (!n.text && n.files === '[]') throw new AppError(404, 'Комментарий удалён')
      if (!this.owns(me, n.author)) throw new AppError(403, 'Удалить можно только свой комментарий')
      if (n.theme && !n.parent_id && (this.db.prepare('SELECT 1 FROM notes WHERE parent_id = ? UNION ALL SELECT 1 FROM polls WHERE theme_id = ?').get(id, id) || JSON.parse(n.theme).decision || JSON.parse(n.theme).past.length)) throw new AppError(409, 'В общей теме уже есть ответы или решение. Закройте её, а не удаляйте')
      const replies = (x: number) => (this.db.prepare('SELECT count(*) c FROM notes WHERE parent_id = ?').get(x) as Row).c as number
      this.keep(me, n)
      if (replies(id)) {
        // чужие ответы остаются: от комментария сохраняем только место
        this.db.prepare("UPDATE notes SET text = '', files = '[]', edited_at = NULL, issue = NULL, state = NULL, shots = NULL, reactions = '{}' WHERE id = ?").run(id)
        this.db.prepare('DELETE FROM mentions WHERE note_id = ?').run(id)
      } else {
        this.db.prepare('DELETE FROM notes WHERE id = ?').run(id)
        if (n.parent_id && !replies(n.parent_id)) this.db.prepare("DELETE FROM notes WHERE id = ? AND text = '' AND files = '[]'").run(n.parent_id)
      }
      this.forget(me, 'note_deleted', n.screen_id, 'note_id', id)
      return { ok: true }
    })
  }

  /** Удалённое держим в памяти десять минут, чтобы вернуть вместе с местом. На диск и в хаб текст не попадает. */
  private gone = new Map<number, { by: string; till: number; rows: [string, Row][]; note: Row }>()
  private keep(me: User, n: Row) {
    for (const [k, x] of this.gone) if (x.till < Date.now()) this.gone.delete(k)
    const rows: [string, Row][] = []
    const take = (t: string, sql: string, ...a: any[]) => { for (const r of this.db.prepare(sql).all(...a) as Row[]) rows.push([t, r]) }
    // удалили последний ответ: пустая ветка исчезнет вместе с ним
    const ids = n.parent_id ? [n.parent_id, n.id] : [n.id]
    for (const x of ids) take('notes', 'SELECT * FROM notes WHERE id = ?', x)
    for (const x of ids) for (const t of ['mentions', 'note_places', 'wide_places', 'desk_places', 'area_places', 'scheme_places', 'scheme_shapes', 'arrow_places', 'note_views', 'closes']) take(t, `SELECT * FROM ${t} WHERE note_id = ?`, x)
    take('events', "SELECT * FROM events WHERE json_extract(data, '$.note_id') = ?", n.id)
    this.gone.set(n.id, { by: me.id, till: Date.now() + 10 * 60_000, rows, note: n })
  }
  restoreNote(me: User, id: number) {
    const g = this.gone.get(id)
    if (!g || g.till < Date.now()) throw new AppError(410, 'Вернуть уже нельзя: прошло больше десяти минут')
    if (g.by !== me.id) throw new AppError(403, 'Вернуть может тот, кто удалил')
    return this.tx(() => {
      const n = g.note
      for (const [t, r] of g.rows) this.db.prepare(`INSERT OR IGNORE INTO ${t}(${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`).run(...(Object.values(r) as any[]))
      this.db.prepare('UPDATE notes SET text = ?, files = ?, edited_at = ?, issue = ?, state = ?, shots = ?, reactions = ? WHERE id = ?').run(n.text, n.files, n.edited_at, n.issue, n.state, n.shots, n.reactions, id)
      this.db.prepare("DELETE FROM events WHERE kind = 'note_deleted' AND json_extract(data, '$.note_id') = ?").run(id)
      this.log(me, 'note_back', n.screen_id, { note_id: id })
      this.gone.delete(id)
      return { ok: true }
    })
  }

  /** Опрос помогает выбрать, но ТЗ не меняет: итог вносят новой редакцией. */
  private pollInput(input: { question?: string; options?: unknown; multi?: unknown }) {
    const question = text(input.question, 'Вопрос', 500)
    if (!Array.isArray(input.options)) throw new AppError(400, 'Варианты: нужен список')
    const options = input.options.map((o) => text(o, 'Вариант', 200))
    if (options.length < 2 || options.length > 10) throw new AppError(400, 'Нужно от 2 до 10 вариантов')
    if (new Set(options).size !== options.length) throw new AppError(400, 'Варианты не должны повторяться')
    if (input.multi !== undefined && typeof input.multi !== 'boolean') throw new AppError(400, 'multi: true или false')
    return { question, options, multi: input.multi ? 1 : 0 }
  }
  createPoll(me: User, screen: string, input: { question?: string; options?: unknown; multi?: unknown; topic_id?: unknown }) {
    const p = this.pollInput(input)
    return this.tx(() => {
      const theme = input.topic_id === undefined || input.topic_id === null ? null : this.themes.get(input.topic_id as number)
      if (theme?.state === 'closed') throw new AppError(409, 'Тема закрыта: сначала откройте её снова')
      const s = this.screenRow(theme?.home ?? screen)
      const id = this.nextId('polls', 'poll_id')
      this.db.prepare('INSERT INTO polls(id, screen_id, question, options, multi, author, at, theme_id) VALUES (?,?,?,?,?,?,?,?)').run(id, s.id, p.question, JSON.stringify(p.options), p.multi, me.id, this.now(), theme?.id ?? null)
      this.log(me, 'poll', s.id, { poll_id: id, question: p.question })
      return { poll_id: id }
    })
  }

  /** Менять и удалять опрос можно, пока не ответил никто другой: чужие ответы не должны пропасть или сменить смысл. */
  private ownPoll(me: User, id: number) {
    const p = this.db.prepare('SELECT * FROM polls WHERE id = ?').get(id) as Row | undefined
    if (!p) throw new AppError(404, 'Опроса нет')
    if (!this.owns(me, p.author)) throw new AppError(403, 'Менять и удалять можно только свой опрос')
    if (this.pollVotes(id).some((v) => v.user_id !== me.id)) throw new AppError(409, 'На опрос уже ответили. Закройте его и создайте новый')
    return p
  }
  editPoll(me: User, id: number, input: { question?: string; options?: unknown; multi?: unknown }) {
    const n = this.pollInput(input)
    return this.tx(() => {
      const p = this.ownPoll(me, id)
      if (p.closed_at) throw new AppError(409, 'Опрос уже закрыт')
      this.db.prepare('UPDATE polls SET question = ?, options = ?, multi = ? WHERE id = ?').run(n.question, JSON.stringify(n.options), n.multi, id)
      this.db.prepare('DELETE FROM poll_votes WHERE poll_id = ?').run(id)
      this.log(me, 'poll_edit', p.screen_id, { poll_id: id, question: n.question })
      return { ok: true }
    })
  }
  deletePoll(me: User, id: number) {
    return this.tx(() => {
      const p = this.ownPoll(me, id)
      this.db.prepare('DELETE FROM poll_votes WHERE poll_id = ?').run(id)
      this.db.prepare('DELETE FROM polls WHERE id = ?').run(id)
      this.forget(me, 'poll_deleted', p.screen_id, 'poll_id', id)
      return { ok: true }
    })
  }

  answerPoll(me: User, id: number, choices: unknown) {
    if (!me.human) throw new AppError(403, 'На опросы отвечают только люди')
    if (!me.canVote) throw new AppError(403, 'Отвечают те, у кого есть право голоса. Своё мнение напишите комментарием')
    return this.tx(() => {
      const p = this.openPoll(id)
      const options = JSON.parse(p.options) as string[]
      if (!Array.isArray(choices) || !choices.length || choices.some((c) => !Number.isInteger(c) || c < 0 || c >= options.length)) throw new AppError(400, 'Выберите вариант')
      const list = [...new Set(choices as number[])].sort((a, b) => a - b)
      if (!p.multi && list.length > 1) throw new AppError(400, 'Здесь можно выбрать только один вариант')
      this.db.prepare('INSERT INTO poll_votes VALUES (?,?,?,?) ON CONFLICT(poll_id, user_id) DO UPDATE SET choices = excluded.choices, at = excluded.at').run(id, me.id, JSON.stringify(list), this.now())
      this.log(me, 'poll_vote', p.screen_id, { poll_id: id, question: p.question, answer: list.map((i) => options[i]) })
      return { votes: this.pollVotes(id) }
    })
  }

  closePoll(me: User, id: number) {
    return this.tx(() => {
      const p = this.openPoll(id)
      if (!me.canVote && p.author !== me.id) throw new AppError(403, 'Без права голоса можно закрыть только свой опрос')
      this.db.prepare('UPDATE polls SET closed_at = ?, closed_by = ? WHERE id = ?').run(this.now(), me.id, id)
      this.log(me, 'poll_closed', p.screen_id, { poll_id: id, question: p.question })
      return { ok: true }
    })
  }

  /** Версии прототипа, новая сверху. Прототип показывает вид и поведение, а действует согласованное ТЗ. */
  prototypes() {
    return (this.db.prepare('SELECT p.*, f.name, f.size FROM prototypes p LEFT JOIN files f ON f.sha = p.sha ORDER BY p.n DESC').all() as Row[]).map((r) => ({ ...r })) as { n: number; sha: string; why: string; author: string; at: string; name: string; size: number }[]
  }
  publishPrototype(me: User, input: { sha?: string; why?: string; base_n?: number }) {
    const why = text(input.why, 'Что изменилось', 1000)
    return this.tx(() => {
      const last = this.prototypes()[0]
      if (input.base_n !== (last?.n ?? 0)) throw new AppError(409, last ? `Уже есть версия ${last.n}. Возьмите её за основу и передайте base_n: ${last.n}` : 'Прототипа ещё нет, передайте base_n: 0')
      const f = this.file(String(input.sha))
      if (!f) throw new AppError(400, 'Файл не найден: сначала загрузите его')
      if (f.mime !== 'text/html') throw new AppError(400, 'Прототип: один файл HTML')
      if (f.sha === last?.sha) throw new AppError(400, 'Этот файл уже действующая версия')
      const n = (last?.n ?? 0) + 1
      this.db.prepare('INSERT INTO prototypes VALUES (?,?,?,?,?)').run(n, f.sha, why, me.id, this.now())
      this.log(me, 'prototype', null, { proto_n: n, why })
      return { n }
    })
  }
  /** Прототип, который раньше лежал вложением в «Общих правилах», становится первой версией. */
  adoptPrototype() {
    if (this.prototypes().length) return
    const n = (this.db.prepare("SELECT * FROM notes WHERE screen_id = 'общие' ORDER BY id DESC").all() as Row[]).find((x) => x.files.includes('text/html'))
    const f = n && (JSON.parse(n.files) as FileRef[]).find((x) => x.mime === 'text/html' && /прототип/i.test(x.name))
    if (f && this.file(f.sha)) this.db.prepare('INSERT INTO prototypes VALUES (1,?,?,?,?)').run(f.sha, 'Первая версия', n.author, n.at)
  }

  addFile(me: User, f: FileRef) {
    this.db.prepare('INSERT INTO files VALUES (?,?,?,?,?,?) ON CONFLICT(sha) DO NOTHING').run(f.sha, f.name, f.mime, f.size, me.id, this.now())
  }
  file(sha: string) {
    return this.db.prepare('SELECT * FROM files WHERE sha = ?').get(sha) as unknown as (FileRef & { author: string; at: string }) | undefined
  }
}
