import type { Core } from './core.ts'
import { isScreen, AppError, KIT, SHARED, isGuest, type Spec, type User } from './types.ts'

type Row = Record<string, any>
/** Пункт решения для одного экрана. n: редакция, в которую он попал; null: ТЗ экрана не меняли. */
export type Point = { field: keyof Spec; text: string; ask?: string; n: number }
type Result = { text: string; by: string; at: string; points: Record<string, Point | null> }
type Draft = { text: string; by: string; at: string; points: Record<string, { field: keyof Spec; text: string; ask?: string } | null> }
/** Лежит у первого комментария ветки. past: прежние решения, они не пропадают. */
export type Theme = { title: string; screens: string[]; decision: Result | null; draft: Draft | null; past: Result[] }
/** Лежит у ответа: участник предлагает добавить в тему ещё один экран. */
export type Suggest = { suggest: string; state: 'waiting' | 'added' | 'declined'; by?: string }
/** open: обсуждаем, waiting: решили и ждём согласия, again: решение отклонили на одном из экранов, closed: закончена. */
export type ThemeState = 'open' | 'waiting' | 'again' | 'closed'
const FIELDS = ['screen', 'rules', 'access', 'accept']
const MAX = 20

/**
 * Общая тема: одно обсуждение на несколько экранов. Это обычная ветка комментариев, у первого из них записан список экранов.
 * Решение тоже одно, но в ТЗ каждого экрана оно попадает своим пунктом и обычной новой редакцией: действовать она начнёт, когда согласятся все.
 */
export class Themes {
  core: Core
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private row(id: unknown) {
    const n = this.db.prepare('SELECT * FROM notes WHERE id = ? AND parent_id IS NULL AND theme IS NOT NULL').get(Number(id)) as Row | undefined
    if (!n) throw new AppError(404, 'Такой общей темы нет')
    return n
  }
  private read = (n: Row) => JSON.parse(n.theme) as Theme
  private save(id: number, t: Theme) {
    this.db.prepare('UPDATE notes SET theme = ? WHERE id = ?').run(JSON.stringify(t), id)
  }
  private rows() {
    return this.db.prepare('SELECT * FROM notes WHERE parent_id IS NULL AND theme IS NOT NULL ORDER BY id').all() as Row[]
  }
  private name = (id: string) => (isScreen(id) ? `№${id}` : ((this.db.prepare('SELECT title FROM screens WHERE id = ?').get(id) as Row)?.title ?? id))
  private vote(me: User) {
    if (!me.human || !me.canVote) throw new AppError(403, 'Это могут Виталий, Андрей и Максим')
  }

  private pointState(screen: string, p: Point | null) {
    return p ? this.core.fate(screen, p.n) : 'same'
  }
  private state(n: Row, t = this.read(n)): ThemeState {
    if (n.resolved_at) return 'closed'
    if (!t.decision) return 'open'
    const all = Object.entries(t.decision.points).map(([id, p]) => this.pointState(id, p))
    return all.includes('rejected') ? 'again' : 'waiting'
  }

  /** Коротко: для карты, страницы экрана и списка обсуждений. */
  private brief(n: Row) {
    const t = this.read(n)
    return { id: n.id as number, home: n.screen_id as string, title: t.title, state: this.state(n, t), author: n.author as string, at: n.at as string, screens: t.screens.map((id) => ({ id, title: (this.db.prepare('SELECT title FROM screens WHERE id = ?').get(id) as Row)?.title as string, point: t.decision ? this.pointState(id, t.decision.points[id] ?? null) : null })) }
  }
  short(n: Row) {
    const { screens, state, title } = this.brief(n)
    return { screens: screens.map((s) => s.id), state, title }
  }
  list(state?: string) {
    return this.rows().reverse().map((n) => this.brief(n)).filter((t) => !state || t.state === state)
  }
  /** Темы экрана: сначала живые. */
  of(screen: string) {
    return this.rows().filter((n) => this.read(n).screens.includes(screen)).map((n) => ({
      ...this.brief(n),
      decision: this.read(n).decision?.text ?? null,
      note_ids: (this.db.prepare('SELECT id FROM notes WHERE id = ? OR parent_id = ?').all(n.id, n.id) as Row[]).map((x) => x.id as number),
      poll_ids: (this.db.prepare('SELECT id FROM polls WHERE theme_id = ?').all(n.id) as Row[]).map((x) => x.id as number),
    })).sort((a, b) => Number(a.state === 'closed') - Number(b.state === 'closed') || b.id - a.id)
  }
  /** Незакрытые темы по экранам, для карты и согласования. */
  live() {
    const out = new Map<string, { id: number; title: string; state: ThemeState }[]>()
    for (const n of this.rows()) {
      if (n.resolved_at) continue
      const t = this.read(n)
      for (const s of t.screens) out.set(s, [...(out.get(s) ?? []), { id: n.id, title: t.title, state: this.state(n, t) }])
    }
    return out
  }

  get(id: number) {
    const n = this.row(id)
    const t = this.read(n)
    const inSpec = (spec: Spec, p: Point) => (Array.isArray(spec[p.field]) ? (spec[p.field] as string[]).includes(p.text) : (spec[p.field] as string).includes(p.text))
    const screens = t.screens.map((sid) => {
      const s = this.core.getScreen(sid)
      const ed = s.proposal ?? s.actual ?? s.history[0]
      const p = t.decision?.points[sid] ?? null
      return {
        id: sid, title: s.title, group: s.group, phone_sha: ed?.phone_sha ?? null, tablet_sha: ed?.tablet_sha ?? null, latest_n: s.latest_n, skip: !!ed?.skip,
        accepted_n: s.actual?.n ?? null, open: s.proposal && { id: s.proposal.id, n: s.proposal.n, blocked: s.proposal.blocked, votes: s.proposal.votes.map(({ user_id, vote }) => ({ user_id, vote })) },
        questions: ed?.spec.ask ?? [], point: p, point_state: t.decision ? this.pointState(sid, p) : null,
        // пункт прошлого решения ещё стоит в последней редакции: новое решение заменит его, а не допишет второй
        placed: !!p && !!ed && inSpec(ed.spec, p),
      }
    })
    return {
      id: n.id as number, home: n.screen_id as string, title: t.title, state: this.state(n, t), author: n.author as string, at: n.at as string, resolved_at: n.resolved_at as string | null, resolved_by: n.resolved_by as string | null,
      scheme: this.core.schemeOf(n.id), decision: t.decision, draft: t.draft, past: t.past, screens, notes: this.core.notesIn(n.id), polls: this.core.pollsIn(n.id),
    }
  }

  /** min 1 бывает только у ветки схемы: её дом «общие», а решать можно и по одному экрану шага. */
  private ids(list: unknown, min = 2) {
    if (!Array.isArray(list)) throw new AppError(400, 'screens: список номеров экранов')
    const ids = [...new Set(list.map((x) => {
      if (SHARED.includes(x)) throw new AppError(400, x === KIT ? 'UI kit обсуждают на его странице: он и так касается всех экранов' : 'Общий кусочек прототипа обсуждают на его карточке')
      const s = this.db.prepare('SELECT id FROM screens WHERE id = ?').get(String(x).trim().replace(/^№\s*/, '')) as Row | undefined
      if (!s) throw new AppError(404, `Экрана №${x} нет`)
      return s.id as string
    }))]
    if (ids.length < min) throw new AppError(400, min > 1 ? 'Для общей темы нужны хотя бы два экрана' : 'Укажите хотя бы один экран')
    if (ids.length > MAX) throw new AppError(400, `В одной теме не больше ${MAX} экранов: разделите вопрос`)
    return ids
  }
  private title(v: unknown) {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim()
    if (!s) throw new AppError(400, 'Напишите, что обсуждаем')
    if (s.length > 200) throw new AppError(400, 'Название темы: не больше 200 знаков')
    return s
  }

  add(me: User, p: { title?: unknown; screens?: unknown; text?: unknown; files?: string[] }) {
    const title = this.title(p.title)
    return this.core.tx(() => {
      const screens = this.ids(p.screens)
      const { note_id, to } = this.core.noteIn(me, screens[0], String(p.text ?? ''), p.files ?? [], null, true)
      this.save(note_id, { title, screens, decision: null, draft: null, past: [] })
      this.core.log(me, 'theme', screens[0], { note_id, title, screens, text: String(p.text ?? '').trim().slice(0, 200), to: to.length ? to : undefined })
      return { topic_id: note_id, home: screens[0] }
    })
  }
  /** Обычная ветка становится общей: ответы остаются, добавляются экраны. */
  turn(me: User, id: number, p: { title?: unknown; screens?: unknown }) {
    const title = this.title(p.title)
    return this.core.tx(() => {
      const n = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as Row | undefined
      if (!n) throw new AppError(404, 'Комментария нет')
      if (!me.canVote && n.author !== me.id) throw new AppError(403, 'Сделать общей можно свою ветку')
      if (n.parent_id) throw new AppError(400, 'Возьмите первый комментарий ветки')
      if (n.theme) throw new AppError(409, 'Это уже общая тема')
      if (n.issue) throw new AppError(400, 'Это замечание к приложению: у него свой ход работы')
      if (n.shots) throw new AppError(400, 'Здесь решают о снимке одного экрана')
      if (n.decision) throw new AppError(409, 'По этой ветке уже решили')
      const scheme = this.core.schemePlace(id), more = Array.isArray(p.screens) ? p.screens : []
      const screens = scheme ? this.ids(more.filter((x) => x !== n.screen_id), 1) : this.ids([n.screen_id, ...more])
      this.save(id, { title, screens, decision: null, draft: null, past: [] })
      this.db.prepare('UPDATE notes SET resolved_at = NULL, resolved_by = NULL WHERE id = ?').run(id)
      this.core.log(me, 'theme', n.screen_id, { note_id: id, title, screens, text: n.text.slice(0, 200), from_note: true })
      return { topic_id: id, home: n.screen_id as string }
    })
  }

  /** Название и состав. Состав после решения не меняют: сначала тему открывают снова. */
  set(me: User, id: number, p: { title?: unknown; add?: unknown; remove?: unknown }) {
    return this.core.tx(() => {
      const n = this.row(id)
      if (!me.canVote && n.author !== me.id) throw new AppError(403, 'Менять можно только свою тему')
      const t = this.read(n)
      const changes: string[] = []
      if (p.title !== undefined) {
        const title = this.title(p.title)
        if (title !== t.title) { changes.push(`название «${title}»`); t.title = title }
      }
      if (p.add !== undefined || p.remove !== undefined) {
        if (n.resolved_at) throw new AppError(409, 'Тема закрыта: сначала откройте её снова')
        for (const v of [p.add, p.remove]) if (v !== undefined && !Array.isArray(v)) throw new AppError(400, 'add и remove: списки номеров экранов')
        for (const v of (p.remove as unknown[]) ?? []) {
          const x = String(v)
          if (!t.screens.includes(x)) continue
          if (x === n.screen_id) throw new AppError(400, `Обсуждение хранится у экрана ${this.name(x)}, его убрать нельзя`)
          if (t.decision?.points[x]) throw new AppError(409, `Для экрана ${this.name(x)} уже записан пункт решения. Измените решение`)
          t.screens = t.screens.filter((y) => y !== x)
          if (t.decision) delete t.decision.points[x]
          changes.push(`убран ${this.name(x)}`)
        }
        const next = this.ids([...t.screens, ...((p.add as unknown[]) ?? [])], t.screens.includes(n.screen_id) ? 2 : 1)
        for (const x of next) if (!t.screens.includes(x)) {
          changes.push(`добавлен ${this.name(x)}`)
          if (t.decision) t.decision.points[x] = null
        }
        t.screens = next
        this.answered(me, id, t.screens)
      }
      if (!changes.length) return { unchanged: true }
      this.save(id, t)
      this.core.log(me, 'theme_set', n.screen_id, { note_id: id, title: t.title, changes })
      return { ok: true, screens: t.screens }
    })
  }
  /** Предложенный экран добавили: просьба выполнена. */
  private answered(me: User, id: number, screens: string[]) {
    for (const r of this.db.prepare('SELECT id, theme FROM notes WHERE parent_id = ? AND theme IS NOT NULL').all(id) as Row[]) {
      const x = JSON.parse(r.theme) as Suggest
      if (x.state === 'waiting' && screens.includes(x.suggest)) this.db.prepare('UPDATE notes SET theme = ? WHERE id = ?').run(JSON.stringify({ ...x, state: 'added', by: me.id }), r.id)
    }
  }
  suggest(me: User, id: number, p: { screen?: unknown; text?: unknown }) {
    return this.core.tx(() => {
      const n = this.row(id)
      if (n.resolved_at) throw new AppError(409, 'Тема уже закрыта')
      const t = this.read(n)
      const all = this.ids([...t.screens, p.screen])
      if (all.length === t.screens.length) throw new AppError(409, 'Этот экран уже в теме')
      const x: Suggest = { suggest: all.at(-1)!, state: 'waiting' }
      const { note_id } = this.core.noteIn(me, n.screen_id, String(p.text ?? ''), [], id)
      this.db.prepare('UPDATE notes SET theme = ? WHERE id = ?').run(JSON.stringify(x), note_id)
      return { note_id }
    })
  }
  /** Ответ на предложенный экран. */
  accept(me: User, note: number, take: unknown) {
    this.vote(me)
    if (typeof take !== 'boolean') throw new AppError(400, 'take: true или false')
    return this.core.tx(() => {
      const r = this.db.prepare('SELECT * FROM notes WHERE id = ? AND parent_id IS NOT NULL AND theme IS NOT NULL').get(note) as Row | undefined
      const x = r && (JSON.parse(r.theme) as Suggest)
      if (!r || !x) throw new AppError(404, 'Здесь не предлагали экран')
      if (x.state !== 'waiting') throw new AppError(409, 'По этому экрану уже ответили')
      if (take) return this.set(me, r.parent_id, { add: [x.suggest] })
      this.db.prepare('UPDATE notes SET theme = ? WHERE id = ?').run(JSON.stringify({ ...x, state: 'declined', by: me.id }), note)
      const root = this.row(r.parent_id)
      this.core.log(me, 'theme_set', root.screen_id, { note_id: root.id, title: this.read(root).title, changes: [`${this.name(x.suggest)} не добавляем`] })
      return { ok: true }
    })
  }

  private points(t: Theme, v: unknown) {
    if (typeof v !== 'object' || !v || Array.isArray(v)) throw new AppError(400, 'points: { номер экрана: { field, text } или null }')
    const out: Draft['points'] = {}
    for (const id of Object.keys(v)) if (!t.screens.includes(id)) throw new AppError(400, `Экрана №${id} нет в этой теме`)
    for (const id of t.screens) {
      const p = (v as Row)[id]
      if (p === null || p === undefined) { out[id] = null; continue }
      if (!FIELDS.includes(p.field)) throw new AppError(400, `№${id}: field: screen, rules, access или accept`)
      const text = String(p.text ?? '').trim()
      if (!text) throw new AppError(400, `№${id}: напишите пункт или выберите «Не менять»`)
      if (text.length > 1000) throw new AppError(400, `№${id}: пункт не больше 1000 знаков`)
      out[id] = { field: p.field, text, ...(p.ask ? { ask: String(p.ask) } : {}) }
    }
    return out
  }
  private words(v: unknown) {
    const s = String(v ?? '').trim()
    if (!s) throw new AppError(400, 'Напишите, что решили')
    if (s.length > 1000) throw new AppError(400, 'Решение: не больше 1000 знаков')
    return s
  }
  /** Черновик решения: люди увидят его в окне «Записать решение». ТЗ не меняется. */
  draft(me: User, id: number, p: { text?: unknown; points?: unknown }) {
    if (isGuest(me)) throw new AppError(403, 'Решение готовят согласующие и их агенты. Своё предложение напишите ответом в теме')
    return this.core.tx(() => {
      const n = this.row(id)
      if (n.resolved_at) throw new AppError(409, 'Тема уже закрыта')
      const t = this.read(n)
      const points = this.points(t, p.points)
      for (const [sid, x] of Object.entries(points)) if (x?.ask) this.question(sid, x.ask)
      t.draft = { text: this.words(p.text), points, by: me.id, at: this.core.now() }
      this.save(id, t)
      this.core.log(me, 'theme_draft', n.screen_id, { note_id: id, title: t.title, text: t.draft.text.slice(0, 200) })
      return { ok: true, saved_to_spec: false }
    })
  }
  /** Последний текст экрана. Если отклонили экран, который ещё ни разу не согласовали, действующего ТЗ нет: берём отклонённое, иначе оно пропадёт. */
  private last(screen: string) {
    return this.core.baseOf(screen) ?? this.core.getScreen(screen).history[0] ?? null
  }
  private question(screen: string, q: string) {
    const flat = (x: string) => x.replace(/\s+/g, ' ').trim()
    const hit = this.last(screen)?.spec.ask.find((x) => flat(x) === flat(q))
    if (!hit) throw new AppError(409, `№${screen}: такого вопроса в ТЗ уже нет, прочитайте экран заново`)
    return hit
  }

  /** Одно решение и по пункту в ТЗ каждого экрана. Всё или ничего: если один экран успели изменить, не меняется ни один. */
  decide(me: User, id: number, p: { text?: unknown; points?: unknown; base_n?: Record<string, number> }) {
    this.vote(me)
    return this.core.tx(() => {
      const n = this.row(id)
      if (n.resolved_at) throw new AppError(409, 'Тема закрыта: сначала откройте её снова')
      const t = this.read(n)
      const text = this.words(p.text)
      const want = this.points(t, p.points)
      const done: Result['points'] = {}
      const editions: { screen: string; n: number }[] = []
      for (const sid of t.screens) {
        const x = want[sid], old = t.decision?.points[sid] ?? null
        const base = this.core.baseOf(sid), from = base ?? this.last(sid)
        if (!x && !old) { done[sid] = null; continue }
        const spec = { ...(from?.spec ?? { goal: '', screen: [], rules: [], access: '', accept: [], ask: [] }) } as Spec
        const get = (f: keyof Spec) => (Array.isArray(spec[f]) ? [...(spec[f] as string[])] : spec[f] ? (spec[f] as string).split('\n') : [])
        const put = (f: keyof Spec, v: string[]) => { (spec as Row)[f] = Array.isArray(spec[f]) ? v : v.join('\n') }
        const line = x && (x.field === 'access' ? x.text.replace(/\s*\n\s*/g, ' ') : x.text)
        // пункт прошлого решения заменяем на его месте
        const at = old ? get(old.field).indexOf(old.text) : -1
        if (old && at >= 0) {
          const list = get(old.field)
          if (x && line && x.field === old.field) list[at] = line
          else list.splice(at, 1)
          put(old.field, list)
        }
        if (x && line && !get(x.field).includes(line)) put(x.field, [...get(x.field), line])
        if (x?.ask) { const q = this.question(sid, x.ask); spec.ask = spec.ask.filter((y) => y !== q) }
        const changed: Partial<Spec> = {}
        for (const f of ['screen', 'rules', 'access', 'accept', 'ask'] as const) if (JSON.stringify(spec[f]) !== JSON.stringify(from?.spec[f])) (changed as Row)[f] = spec[f]
        let ed = old?.n ?? from?.n ?? 0
        if (Object.keys(changed).length || (x && !base)) {
          const r = this.core.proposeIn(me, sid, { base_n: p.base_n?.[sid], ...(base || !from ? { spec: changed } : { spec: { ...from.spec, ...changed }, phone_sha: from.phone_sha, tablet_sha: from.tablet_sha, piece_sha: from.piece_sha, skip: from.skip, kit_n: from.kit_n ?? undefined }), why: `Общая тема «${t.title}»: ${text}`.slice(0, 2000) })
          ed = r.n
          editions.push({ screen: sid, n: r.n })
        } else if (x && (!old || this.pointState(sid, old) === 'rejected')) ed = from!.n
        done[sid] = x && line ? { field: x.field, text: line, ...(x.ask ? { ask: x.ask } : {}), n: ed } : null
      }
      if (t.decision) t.past.push(t.decision)
      t.decision = { text, by: me.id, at: this.core.now(), points: done }
      t.draft = null
      this.save(id, t)
      this.db.prepare('UPDATE mentions SET done_at = ? WHERE done_at IS NULL AND note_id IN (SELECT id FROM notes WHERE id = ? OR parent_id = ?)').run(this.core.now(), id, id)
      this.core.log(me, 'theme_decided', n.screen_id, { note_id: id, title: t.title, text, screens: editions.map((e) => e.screen) })
      this.finish(me, id)
      return { ok: true, editions, state: this.state(this.row(id)) }
    })
  }
  /** Все пункты согласованы: тема закрывается сама. */
  private finish(me: User, id: number) {
    const n = this.row(id)
    const t = this.read(n)
    if (n.resolved_at || !t.decision) return
    if (!Object.entries(t.decision.points).every(([s, p]) => ['accepted', 'same'].includes(this.pointState(s, p)))) return
    this.db.prepare('UPDATE notes SET resolved_at = ?, resolved_by = ? WHERE id = ?').run(this.core.now(), me.id, id)
    this.core.log(me, 'theme_closed', n.screen_id, { note_id: id, title: t.title, text: t.decision.text })
  }
  accepted(me: User, screen: string) {
    for (const n of this.rows()) if (!n.resolved_at && this.read(n).decision?.points[screen]) this.finish(me, n.id)
  }
  /** Открыли снова: прежнее решение остаётся в истории темы, а записанное в ТЗ не меняется. */
  reopen(id: number) {
    const t = this.read(this.row(id))
    if (t.decision) t.past.push(t.decision)
    t.decision = null
    this.save(id, t)
  }

  /** Номер ветки и файлы: у ответа в теме свой экран не важен. */
  home(root: Row, screen: string) {
    return !!root.theme && this.read(root).screens.includes(screen)
  }
  /** Экран удалили с сервера. */
  forget(screen: string) {
    for (const n of this.rows()) {
      const t = this.read(n)
      if (n.screen_id === screen || !t.screens.includes(screen)) continue
      t.screens = t.screens.filter((x) => x !== screen)
      for (const d of [t.decision, t.draft, ...t.past]) if (d) delete d.points[screen]
      this.save(n.id, t)
    }
  }
  /** Слова темы для поиска: находят любой её экран. */
  texts() {
    return this.rows().flatMap((n) => {
      const t = this.read(n)
      const said = [t.title, t.decision?.text ?? '', ...this.core.notesIn(n.id).map((x) => x.text)].join(' ')
      return t.screens.map((id) => [id, said] as const)
    })
  }
}
