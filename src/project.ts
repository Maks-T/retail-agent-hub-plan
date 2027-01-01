import type { Core } from './core.ts'
import { daysBetween, type Dates, hoursOn, plan, type Settings, type Work } from './schedule.ts'
import { AppError, type User } from './types.ts'

type Row = Record<string, any>
export type WorkFields = { hours?: number | null; spent?: number | null; left?: number | null; fresh?: boolean; began?: string | null; ended?: string | null; proto?: boolean }
export type Base = { at: string; dates: Record<string, [string, string]> }
export type Shift = { launch: { was: string | null; now: string | null; days: number }; blocks: { stage_id: number; title: string; days: number }[]; text: string }
const KEYS = ['hours', 'spent', 'left', 'fresh', 'began', 'ended', 'proto'] as const
const NAMES = { hours: 'часы', spent: 'потрачено', left: 'осталось', fresh: 'начало с нового дня', began: 'начало по факту', ended: 'окончание по факту', proto: 'прототип' }
export const DEFAULTS: Settings = { k: 1.03, cap: 10.5, off: ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-07'], start: '2026-12-28' }
/** Таблицы, которые после переноса заменяет «Проект». */
export const MOVED = ['vedomost', 'sprints', 'sprint-calc', 'calendar']
const date = (v: unknown, name: string) => {
  if (typeof v !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new AppError(400, `${name}: дата вида 2027-01-15`)
  return v
}
const num = (v: unknown, name: string, min: number, max: number) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new AppError(400, `${name}: число от ${min} до ${max}`)
  return Math.round(v * 100) / 100
}
const days = (n: number) => { const x = Math.abs(n) % 100, y = x % 10; return `${Math.abs(n)} ${x > 10 && x < 20 ? 'дней' : y === 1 ? 'день' : y > 1 && y < 5 ? 'дня' : 'дней'}` }
const ru = (d: string) => d.split('-').reverse().slice(0, 2).join('.')

/** Часы, факт, настройки расчёта и исходный план блоков. Порядок и зависимости ведёт план. */
export class Project {
  core: Core
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private value<T>(key: string): T | null {
    const r = this.db.prepare('SELECT value FROM project WHERE key = ?').get(key) as Row | undefined
    return r ? JSON.parse(r.value) : null
  }
  private store(key: string, v: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO project VALUES (?,?)').run(key, JSON.stringify(v))
  }
  get settings(): Settings {
    return { ...DEFAULTS, ...this.value<Settings>('settings') }
  }
  get base(): Base | null {
    return this.value('base')
  }
  get moved(): string | null {
    return this.value('moved')
  }
  row(id: number) {
    const r = this.db.prepare('SELECT * FROM block_work WHERE stage_id = ?').get(id) as Row | undefined
    return r ? { hours: r.hours as number | null, spent: r.spent as number | null, left: r.left_h as number | null, fresh: !!r.fresh, began: r.began as string | null, ended: r.ended as string | null, proto: r.proto as string | null, aside: !!r.aside, touched: r.touched as string | null, by: r.by as string | null } : null
  }
  private write(id: number, w: NonNullable<ReturnType<Project['row']>>) {
    this.db.prepare('INSERT OR REPLACE INTO block_work(stage_id, hours, spent, left_h, fresh, began, ended, proto, aside, touched, by) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id, w.hours, w.spent, w.left, w.fresh ? 1 : 0, w.began, w.ended, w.proto, w.aside ? 1 : 0, w.touched, w.by)
  }

  /** Правка часов и факта блока. Догадок нет: без «осталось» дата не считается верной, поэтому просим оба числа. */
  set(me: User, id: number, title: string, op: WorkFields, today: string): string[] {
    if (!KEYS.some((k) => op[k] !== undefined)) return []
    if (!me.canDev) throw new AppError(403, 'Часы и ход работ вносят архитектор, менеджер и их агенты')
    const old = this.row(id)
    const w = old ? { ...old } : { hours: null, spent: null, left: null, fresh: false, began: null, ended: null, proto: null, aside: false, touched: null, by: null }
    if (op.hours !== undefined) w.hours = op.hours === null ? null : num(op.hours, 'hours, часы блока', 0, 5000)
    if (op.spent !== undefined) w.spent = op.spent === null ? null : num(op.spent, 'spent, потрачено', 0, 5000)
    if (op.left !== undefined) w.left = op.left === null ? null : num(op.left, 'left, осталось', 0, 5000)
    if (w.spent && w.left === null) throw new AppError(400, `«${title}»: вместе с потраченными часами укажите, сколько осталось`)
    if (op.fresh !== undefined) { if (typeof op.fresh !== 'boolean') throw new AppError(400, 'fresh: true, если блок начинают с нового дня'); w.fresh = op.fresh }
    if (op.began !== undefined) w.began = op.began === null ? null : date(op.began, 'began, начало')
    if (op.ended !== undefined) w.ended = op.ended === null ? null : date(op.ended, 'ended, окончание')
    for (const [k, v] of [['began', w.began], ['ended', w.ended]] as const) if (v && v > today && op[k] !== undefined) throw new AppError(400, `${NAMES[k]}: этот день ещё не наступил`)
    if (w.began && w.ended && w.began > w.ended) throw new AppError(400, 'Блок не мог закончиться раньше, чем начался')
    if (op.spent && !w.began) w.began = today
    if (op.proto !== undefined) { if (typeof op.proto !== 'boolean') throw new AppError(400, 'proto: true, если прототип готов'); w.proto = op.proto ? (w.proto ?? today) : null }
    // внесли часы: блок снова в расчёте
    if (op.spent !== undefined || op.left !== undefined || op.hours !== undefined) w.aside = false
    const changed = KEYS.filter((k) => JSON.stringify(old?.[k] ?? (k === 'fresh' ? false : null)) !== JSON.stringify(w[k]))
    if (!changed.length && old?.aside === w.aside) return []
    if (changed.some((k) => k === 'spent' || k === 'left')) { w.touched = this.core.now(); w.by = me.id }
    this.write(id, w)
    const say = (k: (typeof KEYS)[number]) => (k === 'fresh' ? (w.fresh ? NAMES.fresh : 'начинается сразу за прежним') : k === 'proto' ? (w.proto ? 'прототип готов' : 'прототип не готов') : `${NAMES[k]} ${w[k] === null ? 'нет' : typeof w[k] === 'number' ? `${String(w[k]).replace('.', ',')} ч` : ru(w[k] as string)}`)
    return changed.length ? [`«${title}»: ${changed.map(say).join(', ')}`] : []
  }
  configure(me: User, op: Row): string[] {
    if (!me.canDev) throw new AppError(403, 'Настройки расчёта меняют архитектор, менеджер и их агенты')
    const s = { ...this.settings }, out: string[] = []
    if (op.k !== undefined) s.k = num(op.k, 'k, запас на общие работы', 1, 3)
    if (op.cap !== undefined) s.cap = num(op.cap, 'cap, часов в день', 1, 24)
    if (op.start !== undefined) s.start = date(op.start, 'start, начало')
    if (op.off !== undefined) { if (!Array.isArray(op.off) || op.off.length > 100) throw new AppError(400, 'off: список нерабочих дней'); s.off = [...new Set(op.off.map((d: unknown) => date(d, 'Нерабочий день')))].sort() }
    if (op.week !== undefined) {
      if (!Array.isArray(op.week) || op.week.length !== 7) throw new AppError(400, 'week: семь чисел, часы с понедельника по воскресенье, 0 это выходной')
      s.week = op.week.map((h: unknown) => num(h, 'Часов в день', 0, 24)); s.cap = Math.max(...s.week)
      if (!s.cap) throw new AppError(400, 'Нужен хотя бы один рабочий день')
    } else if (op.cap !== undefined && s.week) s.week = s.week.map((h) => (h ? s.cap : 0))
    if (op.people !== undefined) { if (!Number.isInteger(op.people) || op.people < 1 || op.people > 20) throw new AppError(400, 'people: сколько человек работает одновременно, от 1 до 20'); s.people = op.people }
    const old = this.settings
    if (s.k !== old.k) out.push(`запас ×${s.k}`)
    if (JSON.stringify(s.week) !== JSON.stringify(old.week)) out.push(`рабочая неделя: ${s.week!.map((h, i) => h && `${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'][i]} ${String(h).replace('.', ',')}`).filter(Boolean).join(', ')} ч`)
    else if (s.cap !== old.cap) out.push(`${String(s.cap).replace('.', ',')} ч в день`)
    if ((s.people ?? 1) !== (old.people ?? 1)) out.push(`работают одновременно: ${s.people}`)
    if (s.start !== old.start) out.push(`начало ${ru(s.start)}`)
    if (JSON.stringify(s.off) !== JSON.stringify(old.off)) out.push(`нерабочие дни: ${s.off.map(ru).join(', ') || 'только выходные'}`)
    if (out.length) this.store('settings', s)
    return out.length ? [`Расчёт дат: ${out.join(', ')}`] : []
  }
  /** Исходный план: с ним сравнивают отставание. */
  fix(me: User, live = true): string[] {
    if (!me.canDev) throw new AppError(403, 'Исходный план фиксируют архитектор, менеджер и их агенты')
    const d = live ? this.dates() : this.dates(this.settings.start)
    if (!d.size) throw new AppError(409, 'Ни у одного блока нет часов: фиксировать нечего')
    this.store('base', { at: this.core.now(), dates: Object.fromEntries(d) } satisfies Base)
    return ['Исходный план зафиксирован заново']
  }

  private works(): (Work & { title: string; launch: boolean; hours: number })[] {
    const list = (this.db.prepare('SELECT s.id, s.title, s.done_at, coalesce(b.launch, 1) launch, b.depends FROM stages s LEFT JOIN blocks b ON b.stage_id = s.id ORDER BY launch DESC, s.n').all() as Row[])
    return list.flatMap((r) => {
      const w = this.row(r.id)
      if (!w || w.hours === null || (w.aside && !r.done_at)) return []
      const end = w.ended ?? (r.done_at ? this.core.plan.day(r.done_at) : null)
      const base = this.base?.dates[r.id]
      const done = r.done_at ? ([w.began ?? (base && base[0] <= end! ? base[0] : end!), end!] as [string, string]) : null
      return [{ id: r.id, title: r.title, launch: !!r.launch, hours: w.hours, left: w.left ?? w.hours, fresh: w.fresh, began: w.began, done, after: JSON.parse(r.depends ?? '[]') as number[] }]
    })
  }
  /** Даты блоков. Без from считаем от сегодня: незаконченная работа в прошлом стоять не может. */
  dates(from?: string): Dates { return this.plan(from).dates }
  private plan(from?: string) {
    const s = this.settings, today = this.core.plan.day(this.core.now())
    return plan(this.works(), s, from ?? (today > s.start ? today : s.start))
  }
  /** Календарь: сколько часов занято и сколько можно занять в каждый день от первого до последнего. */
  private busy(days: Map<number, [string, number][]>) {
    const sum = new Map<string, number>(), s = this.settings, round = (x: number) => Math.round(x * 100) / 100
    for (const l of days.values()) for (const [d, h] of l) sum.set(d, (sum.get(d) ?? 0) + h)
    const all = [...sum.keys()].sort(), out: { day: string; hours: number; room: number }[] = []
    if (all.length) for (let t = Date.parse(all[0]); t <= Date.parse(all.at(-1)!) && out.length < 1500; t += 86_400_000) { const d = new Date(t).toISOString().slice(0, 10); out.push({ day: d, hours: round(sum.get(d) ?? 0), room: round(hoursOn(d, s) * (s.people ?? 1)) }) }
    return out
  }
  launch(d = this.dates()): string | null {
    return this.works().filter((w) => w.launch).reduce<string | null>((a, w) => { const e = d.get(w.id)![1]; return !a || e > a ? e : a }, null)
  }
  view() {
    const w = this.works()
    if (!w.length) return null
    const live = this.plan(), d = live.dates, launch = this.launch(d), base = this.base
    const planned = base && w.filter((x) => x.launch).map((x) => base.dates[x.id]?.[1]).filter(Boolean).sort().at(-1)
    const before = w.filter((x) => x.launch && !x.done)
    return { launch, base_launch: planned || null, lag: launch && planned ? daysBetween(planned, launch) : null, left: Math.round(before.reduce((a, x) => a + x.left, 0) * 100) / 100, hours: Math.round(w.filter((x) => x.launch).reduce((a, x) => a + x.hours, 0) * 100) / 100, base_at: base?.at ?? null, settings: this.settings, moved: this.moved, end: [...d.values()].map((x) => x[1]).sort().at(-1) ?? null, load: this.busy(live.days) }
  }
  blockView(id: number, d: Dates) {
    const w = this.row(id)
    if (!w) return null
    const at = d.get(id) ?? null, base = this.base?.dates[id] ?? null
    return { ...w, start: at?.[0] ?? null, end: at?.[1] ?? null, base, lag: at && base ? daysBetween(base[1], at[1]) : null }
  }
  /** Что сдвинулось между двумя расчётами. */
  shift(was: { dates: Dates; launch: string | null }, now = { dates: this.dates(), launch: this.launch() }): Shift {
    const titles = new Map(this.works().map((w) => [w.id, w.title]))
    const blocks = [...now.dates].flatMap(([id, d]) => { const o = was.dates.get(id); const n = o ? daysBetween(o[0], d[0]) || daysBetween(o[1], d[1]) : 0; return n ? [{ stage_id: id, title: titles.get(id)!, days: n }] : [] }).sort((a, b) => Math.abs(b.days) - Math.abs(a.days))
    const l = was.launch && now.launch ? daysBetween(was.launch, now.launch) : 0
    const first = blocks.slice(0, 3).map((b) => `«${b.title}» ${b.days < 0 ? 'раньше' : 'позже'} на ${days(b.days)}`).join(', ')
    const text = [blocks.length ? `${first}${blocks.length > 3 ? `, сдвинутся и другие блоки: ${blocks.length - 3}` : ''}.` : 'Даты блоков не меняются.', now.launch && (l ? `Запуск ${l < 0 ? 'раньше' : 'позже'} на ${days(l)}: ${ru(now.launch)}.` : `Запуск прежний, ${ru(now.launch)}.`)].filter(Boolean).join(' ')
    return { launch: { was: was.launch, now: now.launch, days: l }, blocks, text }
  }
  /** Начальное состояние после переноса. aside: срок прошёл, а готов ли блок, таблица не говорит. */
  start(settings: Settings, dates: Base['dates'], aside: number[]) {
    this.store('settings', settings)
    this.store('base', { at: this.core.now(), dates } satisfies Base)
    this.store('moved', this.core.now())
    for (const id of aside) this.db.prepare('UPDATE block_work SET aside = 1 WHERE stage_id = ?').run(id)
  }

  dump() {
    const work = this.db.prepare('SELECT w.* FROM block_work w JOIN stages s ON s.id = w.stage_id ORDER BY w.stage_id').all() as Row[]
    const own = Object.fromEntries((this.db.prepare('SELECT key, value FROM project ORDER BY key').all() as Row[]).map((r) => [r.key, JSON.parse(r.value)]))
    return work.length || Object.keys(own).length ? { ...own, work } : null
  }
  load(p: Row) {
    for (const [k, v] of Object.entries(p)) if (k !== 'work') this.store(k, v)
    for (const w of p.work ?? []) if (this.db.prepare('SELECT 1 FROM stages WHERE id = ?').get(w.stage_id)) this.write(w.stage_id, { ...w, left: w.left_h, fresh: !!w.fresh, aside: !!w.aside })
  }
}
