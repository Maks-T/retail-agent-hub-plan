import type { Core } from './core.ts'
import { PROCESS } from './pieces.ts'
import { Project, type WorkFields } from './project.ts'
import { isScreen, AppError, average, SHARED, type User } from './types.ts'

type Row = Record<string, any>
export type PlanOp =
  | ({ op: 'add'; title: string; due?: string | null; note?: string; place?: number; screens?: string[] } & BlockFields & WorkFields)
  | ({ op: 'set'; stage_id: number; title?: string; due?: string | null; note?: string; done?: boolean } & BlockFields & WorkFields)
  | { op: 'settings'; k?: number; cap?: number; off?: string[]; start?: string }
  | { op: 'baseline' }
  | { op: 'archive'; stage_ids?: number[] }
  | { op: 'unarchive'; stage_id: number }
  | { op: 'move'; stage_id: number; place: number }
  | { op: 'screens'; stage_id: number; add?: string[]; remove?: string[] }
  | { op: 'shift'; days: number; from_stage_id?: number }
  | { op: 'remove'; stage_id: number }
  | { op: 'backlog'; screens?: string[]; stage_id?: number; why: string; back?: string }
  | { op: 'restore'; screens: string[]; stage_id?: number | null }
/** Блок: что получит магазин, что уже работает, нужен ли до запуска, от каких блоков зависит, шаги схем. */
export type BlockFields = { key?: string | null; gives?: string; ready?: string; launch?: boolean; depends?: number[]; process?: string[] }
const BLOCK = ['key', 'gives', 'ready', 'launch', 'depends', 'process'] as const
export type Backlog = { screen_id: string; why: string; back: string; was: string; by: string; at: string }

const ZONE = 'Europe/Moscow'
export const today = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: ZONE })
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const ru = (d: string | null) => (d ? d.split('-').reverse().join('.') : 'без срока')
const validDay = (d: unknown) => {
  if (d === null || d === '') return null
  if (typeof d !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(d) || Number.isNaN(Date.parse(d)) || plus(d, 0) !== d) throw new AppError(400, 'Срок: дата вида 2027-01-15')
  return d
}
const str = (v: unknown, name: string, max: number, need = true) => {
  if (typeof v !== 'string') throw new AppError(400, `${name}: нужен текст`)
  const s = v.trim()
  if (need && !s) throw new AppError(400, `${name}: заполните поле`)
  if (s.length > max) throw new AppError(400, `${name}: не больше ${max} знаков`)
  return s
}
class DryRun extends Error {}

/** План: приоритеты по порядку, у каждого срок и свои экраны. Экран может входить в несколько приоритетов. */
export class Plan {
  core: Core
  project: Project
  constructor(core: Core) {
    this.core = core
    this.project = new Project(core)
  }
  day = today
  /** Номер последней правки плана: по нему видно, что порядок успели изменить. */
  get v() {
    return ((this.db.prepare("SELECT max(id) m FROM events WHERE kind = 'plan'").get() as Row).m ?? 0) as number
  }
  private get db() {
    return this.core.db
  }
  private rows() {
    return this.db.prepare('SELECT * FROM stages ORDER BY n').all() as Row[]
  }
  private stage(id: unknown) {
    const r = this.db.prepare('SELECT * FROM stages WHERE id = ?').get(Number.isInteger(id) ? (id as number) : -1) as Row | undefined
    if (!r) throw new AppError(404, `Приоритета с stage_id ${id} нет. Прочитайте план заново`)
    return r
  }
  private members(id: number) {
    return (this.db.prepare('SELECT x.screen_id FROM stage_screens x JOIN screens s ON s.id = x.screen_id WHERE x.stage_id = ? ORDER BY s.sort').all(id) as Row[]).map((r) => r.screen_id as string)
  }

  // ---------- блоки ----------
  private block(id: number) {
    const r = this.db.prepare('SELECT * FROM blocks WHERE stage_id = ?').get(id) as Row | undefined
    return r ? { key: r.key as string | null, gives: r.gives as string, ready: r.ready as string, launch: !!r.launch, depends: JSON.parse(r.depends) as number[], process: JSON.parse(r.process) as string[] } : null
  }
  blocks() {
    return (this.db.prepare('SELECT b.stage_id FROM blocks b JOIN stages s ON s.id = b.stage_id ORDER BY b.stage_id').all() as Row[]).map((r) => ({ stage_id: r.stage_id as number, ...this.block(r.stage_id)! }))
  }
  archive() {
    return (this.db.prepare('SELECT * FROM plan_archive ORDER BY stage_id').all() as Row[]).map((r) => ({ stage_id: r.stage_id as number, author: r.author as string, at: r.at as string, ...(JSON.parse(r.data) as { n: number; title: string; due: string | null; note: string; done_at: string | null; screens: string[] }) }))
  }
  /** Ключ блока, в котором стоит экран. */
  blockOf(id: string): string | null {
    return ((this.db.prepare('SELECT b.key FROM blocks b JOIN stages s ON s.id = b.stage_id JOIN stage_screens x ON x.stage_id = b.stage_id WHERE x.screen_id = ? AND b.key IS NOT NULL ORDER BY s.n LIMIT 1').get(id) as Row | undefined)?.key as string) ?? null
  }
  /** Экраны блоков «после запуска». null: блоков в плане ещё нет. */
  afterLaunch(): string[] | null {
    const list = this.blocks()
    if (!list.length) return null
    const now = new Set(list.filter((b) => b.launch).flatMap((b) => this.members(b.stage_id)))
    return [...new Set(list.filter((b) => !b.launch).flatMap((b) => this.members(b.stage_id)))].filter((x) => !now.has(x))
  }
  loadBlocks(blocks: Row[], archive: Row[]) {
    for (const b of blocks) if (this.db.prepare('SELECT 1 FROM stages WHERE id = ?').get(b.stage_id)) this.saveBlock(b.stage_id, b as any)
    for (const { stage_id, author, at, ...data } of archive) this.db.prepare('INSERT INTO plan_archive VALUES (?,?,?,?)').run(stage_id, JSON.stringify(data), author, at)
    // номера из архива не должны достаться новым приоритетам
    const max = Math.max(0, ...archive.map((a) => a.stage_id as number))
    if (max && !this.db.prepare('SELECT 1 FROM stages WHERE id >= ?').get(max)) { this.db.prepare("INSERT INTO stages(id, n, title) VALUES (?, 0, '')").run(max); this.db.prepare('DELETE FROM stages WHERE id = ?').run(max) }
  }
  private saveBlock(id: number, b: NonNullable<ReturnType<Plan['block']>>) {
    this.db.prepare('INSERT OR REPLACE INTO blocks(stage_id, key, gives, ready, launch, depends, process) VALUES (?,?,?,?,?,?,?)').run(id, b.key ?? null, b.gives, b.ready, b.launch ? 1 : 0, JSON.stringify(b.depends), JSON.stringify(b.process))
  }
  private setBlock(me: User, id: number, title: string, op: BlockFields): string[] {
    if (!BLOCK.some((k) => op[k] !== undefined)) return []
    const old = this.block(id)
    const b = old ? { ...old } : { key: null, gives: '', ready: '', launch: true, depends: [] as number[], process: [] as string[] }
    if (this.customer(me) && ((op.launch !== undefined && op.launch !== b.launch) || (op.depends !== undefined && JSON.stringify(op.depends) !== JSON.stringify(b.depends)))) throw new AppError(403, 'Что нужно до запуска и от чего зависит блок, решают Андрей и Максим. Напишите предложение комментарием к карточке «общие»')
    if (op.key !== undefined) {
      b.key = op.key === null || op.key === '' ? null : String(op.key)
      if (b.key && !/^[a-z][a-z0-9-]{0,39}$/.test(b.key)) throw new AppError(400, 'Ключ блока: латинские буквы, цифры и дефис, например orders')
      if (b.key && this.db.prepare('SELECT 1 FROM blocks b JOIN stages s ON s.id = b.stage_id WHERE b.key = ? AND b.stage_id <> ?').get(b.key, id)) throw new AppError(409, `Ключ «${b.key}» уже у другого блока`)
    }
    if (op.gives !== undefined) b.gives = str(op.gives, 'Что получит магазин', 400, false)
    if (op.ready !== undefined) b.ready = str(op.ready, 'Что уже работает', 1000, false)
    if (op.launch !== undefined) { if (typeof op.launch !== 'boolean') throw new AppError(400, 'launch: true, если блок нужен до запуска, иначе false'); b.launch = op.launch }
    if (op.depends !== undefined) {
      if (!Array.isArray(op.depends) || op.depends.length > 30) throw new AppError(400, 'depends: список stage_id')
      b.depends = [...new Set(op.depends.map((x) => this.stage(x).id as number))]
    }
    if (op.process !== undefined) {
      if (!Array.isArray(op.process) || op.process.length > 40 || op.process.some((x) => typeof x !== 'string' || !PROCESS.test(x))) throw new AppError(400, 'process: коды со схем, например П1 или П1-И5')
      b.process = [...new Set(op.process)]
    }
    if (old && JSON.stringify(old) === JSON.stringify(b)) return []
    this.saveBlock(id, b)
    const NAMES = { key: 'ключ', gives: 'что получит магазин', ready: 'что уже работает', launch: b.launch ? 'нужен до запуска' : 'после запуска', depends: 'зависимости', process: 'шаги схем' }
    return [`«${title}»: ${old ? '' : 'теперь блок, '}${BLOCK.filter((k) => JSON.stringify(old?.[k]) !== JSON.stringify(b[k]) && op[k] !== undefined).map((k) => NAMES[k]).join(', ')}`]
  }
  private setWork(me: User, id: number, title: string, op: WorkFields) {
    const out = this.project.set(me, id, title, op, today(this.core.now()))
    if (out.length && !this.block(id)) throw new AppError(400, `«${title}»: часы бывают только у блока. Задайте поле блока, например gives`)
    return out
  }
  private customer(me: User) {
    return me.human && !me.canDev && this.core.shotOwners().some((u) => u.id === me.id)
  }
  /** Что стоит раньше каждого блока «до запуска»: этот порядок заказчик не меняет. */
  private fixed() {
    const rows = this.rows()
    return new Map(rows.flatMap((r, i) => (this.block(r.id)?.launch ? [[r.id as number, { title: r.title as string, before: rows.slice(0, i).map((x) => x.id).sort().join() }] as const] : [])))
  }
  /** Блоки «до запуска», которые уже ждут блок «после запуска»: из прежних правок. */
  private late() {
    const by = new Map(this.blocks().map((b) => [b.stage_id, b]))
    return new Set([...by.values()].flatMap((b) => (b.launch ? b.depends.filter((d) => by.get(d)?.launch === false).map((d) => `${b.stage_id}:${d}`) : [])))
  }
  /** Зависимости: блок стоит после тех, от кого зависит. Проверяем итог, а не каждую правку. */
  private checkBlocks(was = new Set<string>()) {
    const rows = new Map(this.rows().map((r) => [r.id as number, r]))
    const list = this.blocks()
    const by = new Map(list.map((b) => [b.stage_id, b]))
    for (const b of list) {
      const me = rows.get(b.stage_id)!
      for (const d of b.depends) {
        const x = rows.get(d)
        if (!x) throw new AppError(409, `«${me.title}» зависит от приоритета, который вы убираете. Сначала уберите зависимость`)
        const seen = new Set<number>(), go = [d]
        while (go.length) { const y = go.pop()!; if (y === b.stage_id) throw new AppError(409, `Круг зависимостей: «${me.title}» и «${x.title}» ждут друг друга`); if (!seen.has(y)) { seen.add(y); go.push(...(by.get(y)?.depends ?? [])) } }
        if (b.launch && !x.done_at && by.get(d)?.launch === false && !was.has(`${b.stage_id}:${d}`)) throw new AppError(409, `«${me.title}» нужен до запуска, а «${x.title}» после запуска. Такую зависимость не выполнить: перенесите «${x.title}» до запуска или уберите зависимость`)
        if (!x.done_at && x.n > me.n) throw new AppError(409, `«${me.title}» нельзя поставить раньше, чем «${x.title}»: без него этот блок не заработает`)
      }
    }
    const two = this.db.prepare('SELECT x.screen_id, group_concat(s.title, \'» и «\') t FROM stage_screens x JOIN blocks b ON b.stage_id = x.stage_id JOIN stages s ON s.id = x.stage_id GROUP BY x.screen_id HAVING count(*) > 1 LIMIT 1').get() as Row | undefined
    if (two) throw new AppError(409, `Экран №${two.screen_id} стоит сразу в двух блоках: «${two.t}». Оставьте в одном`)
  }

  view(me?: User) {
    const day = today(this.core.now()), dates = this.project.dates()
    const screens = new Map(this.core.listScreens(me).map((s) => [s.id, s]))
    let latest: { due: string; n: number } | null = null
    let current = false
    const stages = this.rows().map((r) => {
      const list = this.members(r.id).map((id) => screens.get(id)!)
      const work = list.filter((s) => !s.skip)
      const done = !!r.done_at, work_b = this.project.blockView(r.id, dates)
      // срок блока с часами считается, а не вводится
      const due = work_b?.end ?? (r.due as string | null)
      const late = !done && !!due && due < day
      const soon = !done && !late && !!due && due <= plus(day, 7)
      const now = !done && !current
      if (now) current = true
      // срок раньше, чем у более важного приоритета
      const early = !done && !work_b && !!r.due && !!latest && r.due < latest.due ? latest.n : null
      if (!done && !work_b && r.due && (!latest || r.due > latest.due)) latest = { due: r.due, n: r.n }
      return {
        stage_id: r.id as number, n: r.n as number, title: r.title as string, due, note: r.note as string, done, done_at: r.done_at as string | null,
        status: (done ? 'done' : late ? 'late' : now ? 'now' : soon ? 'soon' : 'next') as 'done' | 'late' | 'now' | 'soon' | 'next',
        due_before_priority: early,
        block: this.blockView(r.id), work: work_b, questions: work.reduce((a, s) => a + s.questions, 0), total: work.length, accepted: work.filter((s) => s.actual_n !== null).length, ready: work.filter((s) => s.dev === 'done').length, percent: average(work),
        screens: list.map((s) => ({ id: s.id, title: s.title, state: s.state, dev: s.dev, step: s.step, percent: s.percent, has_spec: s.has_spec, questions: s.questions, do_not_build: s.skip })),
      }
    })
    const used = new Set(stages.flatMap((s) => s.screens.map((x) => x.id)))
    const changes = (this.db.prepare("SELECT at, actor, data FROM events WHERE kind = 'plan' ORDER BY id DESC LIMIT 15").all() as Row[]).map((e) => ({ at: e.at as string, actor: e.actor as string, ...(JSON.parse(e.data) as { changes: string[]; why?: string }) }))
    const all = [...screens.values()].filter((s) => isScreen(s.id) && !s.skip && !s.backlog)
    const from = new Date(Date.parse(this.core.now()) - 7 * 86_400_000).toISOString()
    const moved = this.db.prepare("SELECT DISTINCT kind, screen_id, json_extract(data, '$.to') t FROM events WHERE kind IN ('accepted','dev') AND at >= ?").all(from) as Row[]
    const count = (k: string, t?: string) => moved.filter((e) => e.kind === k && (!t || e.t === t) && isScreen(e.screen_id)).length
    const progress = { percent: average(all), total: all.length, week: { agreed: count('accepted'), doing: count('dev', 'doing'), review: count('dev', 'review'), done: count('dev', 'done') } }
    return { today: day, v: this.v, project: this.project.view(), progress, stages, without_priority: [...screens.values()].filter((s) => isScreen(s.id) && !used.has(s.id) && !s.skip && !s.backlog).map((s) => s.id), backlog: this.backlog().map((b) => ({ ...b, title: screens.get(b.screen_id)!.title })), archive: this.archive(), changes }
  }

  private blockView(id: number) {
    const b = this.block(id)
    return b && { ...b, depends: b.depends.flatMap((d) => { const s = this.db.prepare('SELECT id, n, title, done_at FROM stages WHERE id = ?').get(d) as Row | undefined; return s ? [{ stage_id: s.id as number, n: s.n as number, title: s.title as string, done: !!s.done_at }] : [] }) }
  }

  /** Отложенные экраны, недавние сверху. */
  backlog() {
    return (this.db.prepare('SELECT b.* FROM backlog b JOIN screens s ON s.id = b.screen_id ORDER BY b.at DESC, s.sort').all() as Row[]).map((r) => ({ ...r })) as Backlog[]
  }

  /** Несколько правок разом: либо все, либо ни одной. dry показывает итог, ничего не сохраняя. */
  update(me: User, ops: unknown, why?: string, dry = false, base_v?: unknown) {
    if (!me.human && !me.canDev) throw new AppError(403, 'План меняют люди и агент Максима. Напишите предложение комментарием к карточке «общие»')
    if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw new AppError(400, 'Нужно от 1 до 100 правок')
    if (base_v !== undefined && base_v !== this.v) throw new AppError(409, 'План успели изменить. Посмотрите новый порядок и повторите правку')
    const before = { dates: this.project.dates(), launch: this.project.launch() }
    let moved: ReturnType<Project['shift']> | null = null
    const reason = why === undefined ? '' : str(why, 'Почему', 500, false)
    const changes: string[] = []
    let out: ReturnType<Plan['view']> | undefined
    try {
      this.core.tx(() => {
        const was = this.customer(me) ? this.fixed() : null, late = this.late()
        for (const op of ops) changes.push(...this.apply(me, op as PlanOp))
        this.renumber()
        this.checkBlocks(late)
        if (was) { const now = this.fixed(); for (const [id, x] of was) if (now.get(id)?.before !== x.before) throw new AppError(403, `«${x.title}» нужен до запуска, его место в плане решают Андрей и Максим. Вы можете менять порядок блоков «после запуска»`) }
        out = this.view(me)
        if (out.project) moved = this.project.shift(before)
        if (dry) throw new DryRun()
        if (changes.length) this.core.log(me, 'plan', null, { changes, why: reason || undefined })
      })
    } catch (e) {
      if (!(e instanceof DryRun)) throw e
    }
    return { saved: !dry && changes.length > 0, changes, v: this.v, ...(moved ? { shift: moved } : {}), stages: out!.stages.map(({ screens, ...s }) => ({ ...s, screens: screens.map((x) => x.id) })) }
  }

  private apply(me: User, op: PlanOp): string[] {
    const db = this.db
    const place = (v: unknown, max: number) => {
      if (!Number.isInteger(v) || (v as number) < 1) throw new AppError(400, 'Место: целое число от 1')
      return Math.min(v as number, max)
    }
    switch (op?.op) {
      case 'add': {
        const title = str(op.title, 'Название', 200)
        const due = validDay(op.due ?? null)
        const count = this.rows().length
        const r = db.prepare('INSERT INTO stages(n, title, due, note) VALUES (?,?,?,?)').run(count + 1, title, due, str(op.note ?? '', 'Примечание', 2000, false))
        const id = Number(r.lastInsertRowid)
        const at = op.place === undefined ? count + 1 : place(op.place, count + 1)
        this.put(id, at)
        this.link(id, op.screens ?? [])
        return [`Добавлен приоритет ${at} «${title}», ${ru(due)}`, ...this.setBlock(me, id, title, op), ...this.setWork(me, id, title, op)]
      }
      case 'set': {
        const s = this.stage(op.stage_id)
        const out: string[] = []
        const name = `«${s.title}»`
        if (op.title !== undefined) {
          const t = str(op.title, 'Название', 200)
          if (t !== s.title) db.prepare('UPDATE stages SET title = ? WHERE id = ?').run(t, s.id), out.push(`${name}: новое название «${t}»`)
        }
        if (op.due !== undefined) {
          const d = validDay(op.due)
          const own = this.project.row(s.id)?.hours != null
          // форма присылает и посчитанный срок: он не меняется
          if (own && d && d !== this.project.dates().get(s.id)?.[1]) throw new AppError(409, `${name}: срок этого блока считается из часов и порядка. Измените их`)
          if (!own && d !== s.due) db.prepare('UPDATE stages SET due = ? WHERE id = ?').run(d, s.id), out.push(`${name}: срок ${ru(s.due)} → ${ru(d)}`)
        }
        if (op.note !== undefined) {
          const t = str(op.note, 'Примечание', 2000, false)
          if (t !== s.note) db.prepare('UPDATE stages SET note = ? WHERE id = ?').run(t, s.id), out.push(`${name}: примечание изменено`)
        }
        if (op.done !== undefined) {
          if (typeof op.done !== 'boolean') throw new AppError(400, 'done: true или false')
          if (op.done !== !!s.done_at) {
            if (!me.canDev) throw new AppError(403, 'Готовность отмечают Андрей, Максим и агент Максима')
            db.prepare('UPDATE stages SET done_at = ? WHERE id = ?').run(op.done ? this.core.now() : null, s.id)
            if (!op.done && this.project.row(s.id)?.ended) this.project.set(me, s.id, s.title, { ended: null }, today(this.core.now()))
            out.push(`${name}: ${op.done ? 'готово' : 'снова в работе'}`)
          }
        }
        out.push(...this.setBlock(me, s.id, s.title, op), ...this.setWork(me, s.id, s.title, op))
        return out
      }
      case 'move': {
        const s = this.stage(op.stage_id)
        const to = place(op.place, this.rows().length)
        const from = this.rows().findIndex((x) => x.id === s.id) + 1
        if (to === from) return []
        this.put(s.id, to)
        return [`«${s.title}»: приоритет ${from} → ${to}`]
      }
      case 'screens': {
        const s = this.stage(op.stage_id)
        const had = this.members(s.id)
        const drop = this.ids(op.remove ?? []).filter((x) => had.includes(x))
        for (const x of drop) db.prepare('DELETE FROM stage_screens WHERE stage_id = ? AND screen_id = ?').run(s.id, x)
        const add = this.link(s.id, op.add ?? [])
        return [add.length && `«${s.title}»: добавлены экраны ${add.map((x) => `№${x}`).join(', ')}`, drop.length && `«${s.title}»: убраны экраны ${drop.map((x) => `№${x}`).join(', ')}`].filter(Boolean) as string[]
      }
      case 'shift': {
        if (!Number.isInteger(op.days) || !op.days || Math.abs(op.days) > 365) throw new AppError(400, 'Сдвиг: от 1 до 365 дней, назад с минусом')
        const from = op.from_stage_id === undefined ? 0 : this.stage(op.from_stage_id).n
        const list = this.rows().filter((s) => s.n >= from && s.due && !s.done_at && this.project.row(s.id)?.hours == null)
        if (!list.length) throw new AppError(409, 'Сдвигать нечего: сроки блоков считаются из часов. Измените часы или порядок')
        for (const s of list) db.prepare('UPDATE stages SET due = ? WHERE id = ?').run(validDay(plus(s.due, op.days)), s.id)
        return list.map((s) => `«${s.title}»: срок ${ru(s.due)} → ${ru(plus(s.due, op.days))}`)
      }
      case 'remove': {
        const s = this.stage(op.stage_id)
        db.prepare('DELETE FROM stage_screens WHERE stage_id = ?').run(s.id)
        db.prepare('DELETE FROM stages WHERE id = ?').run(s.id)
        db.prepare('DELETE FROM blocks WHERE stage_id = ?').run(s.id)
        db.prepare('DELETE FROM block_work WHERE stage_id = ?').run(s.id)
        return [`Убран приоритет «${s.title}», ${ru(s.due)}`]
      }
      case 'backlog': {
        const why = str(op.why, 'Почему откладываем', 500)
        const back = str(op.back ?? '', 'Когда вернуться', 200, false)
        const s = op.stage_id === undefined ? null : this.stage(op.stage_id)
        if (s && op.screens !== undefined) throw new AppError(400, 'Укажите либо screens, либо stage_id')
        const all = s ? this.members(s.id) : this.known(op.screens)
        const other = (x: string) => !!db.prepare('SELECT 1 FROM stage_screens WHERE screen_id = ? AND stage_id <> ?').get(x, s!.id)
        const stay = s ? all.filter(other) : []
        const list = all.filter((x) => !stay.includes(x))
        if (!list.length) throw new AppError(409, s && all.length ? 'Все экраны этого приоритета стоят и в других. Отложите их по одному' : 'Нет экранов, которые можно отложить')
        const ready = list.filter((x) => (db.prepare('SELECT dev FROM screens WHERE id = ?').get(x) as Row).dev === 'done')
        if (ready.length) throw new AppError(409, `Уже готово, откладывать нечего: ${ready.map((x) => `№${x}`).join(', ')}`)
        for (const x of list) {
          const old = db.prepare('SELECT was FROM backlog WHERE screen_id = ?').get(x) as Row | undefined
          const was = old?.was ?? (db.prepare('SELECT p.n, p.title FROM stages p JOIN stage_screens y ON y.stage_id = p.id WHERE y.screen_id = ? ORDER BY p.n').all(x) as Row[]).map((p) => `${p.n}. ${p.title}`).join('; ')
          db.prepare('INSERT OR REPLACE INTO backlog(screen_id, why, back, was, by, at) VALUES (?,?,?,?,?,?)').run(x, why, back, was, me.id, this.core.now())
          db.prepare('DELETE FROM stage_screens WHERE screen_id = ?').run(x)
        }
        if (s && !stay.length) { db.prepare('DELETE FROM stages WHERE id = ?').run(s.id); db.prepare('DELETE FROM blocks WHERE stage_id = ?').run(s.id); db.prepare('DELETE FROM block_work WHERE stage_id = ?').run(s.id) }
        return [`В бэклог: ${list.map((x) => `№${x}`).join(', ')}. ${why}${back ? `. Вернуться: ${back}` : ''}`, s && !stay.length && `Убран приоритет «${s.title}»`, stay.length && `«${s!.title}»: остались экраны ${stay.map((x) => `№${x}`).join(', ')}, они есть и в других приоритетах`].filter(Boolean) as string[]
      }
      case 'restore': {
        const list = this.known(op.screens)
        const miss = list.filter((x) => !db.prepare('SELECT 1 FROM backlog WHERE screen_id = ?').get(x))
        if (!list.length || miss.length) throw new AppError(409, miss.length ? `Не в бэклоге: ${miss.map((x) => `№${x}`).join(', ')}` : 'Укажите экраны')
        const s = op.stage_id ? this.stage(op.stage_id) : null
        if (s) this.link(s.id, list)
        else for (const x of list) db.prepare('DELETE FROM backlog WHERE screen_id = ?').run(x)
        return [`Из бэклога: ${list.map((x) => `№${x}`).join(', ')} → ${s ? `«${s.title}»` : 'без приоритета'}`]
      }
      case 'settings': return this.project.configure(me, op)
      case 'baseline': return this.project.fix(me)
      case 'archive': {
        if (!me.canDev) throw new AppError(403, 'В архив приоритеты переносят Андрей, Максим и агент Максима')
        // без списка уходят все прежние приоритеты, блоки остаются
        const list = op.stage_ids === undefined ? this.rows().filter((s) => !this.block(s.id)) : op.stage_ids.map((x) => this.stage(x))
        if (!list.length) throw new AppError(409, 'Переносить нечего: в плане только блоки')
        for (const s of list) {
          if (this.block(s.id)) throw new AppError(409, `«${s.title}» это блок. В архив переносят прежние приоритеты`)
          const { id, ...row } = s
          db.prepare('INSERT INTO plan_archive VALUES (?,?,?,?)').run(id, JSON.stringify({ ...row, screens: this.members(id) }), me.id, this.core.now())
          db.prepare('DELETE FROM stage_screens WHERE stage_id = ?').run(id)
          db.prepare('DELETE FROM stages WHERE id = ?').run(id)
        }
        return [`В архив плана: ${list.map((s) => `«${s.title}»`).join(', ')}`]
      }
      case 'unarchive': {
        if (!me.canDev) throw new AppError(403, 'Из архива приоритеты возвращают Андрей, Максим и агент Максима')
        const a = this.archive().find((x) => x.stage_id === op.stage_id)
        if (!a) throw new AppError(404, 'Такого приоритета в архиве нет')
        db.prepare('INSERT INTO stages(id, n, title, due, note, done_at) VALUES (?,?,?,?,?,?)').run(a.stage_id, this.rows().length + 1, a.title, a.due, a.note, a.done_at)
        for (const x of a.screens) if (db.prepare('SELECT 1 FROM screens WHERE id = ?').get(x) && !db.prepare('SELECT 1 FROM backlog WHERE screen_id = ?').get(x)) db.prepare('INSERT INTO stage_screens VALUES (?,?)').run(a.stage_id, x)
        db.prepare('DELETE FROM plan_archive WHERE stage_id = ?').run(a.stage_id)
        return [`Из архива: «${a.title}»`]
      }
      default:
        throw new AppError(400, 'op: add, set, move, screens, shift, remove, backlog, restore, settings, baseline, archive или unarchive')
    }
  }

  private ids(v: unknown) {
    if (!Array.isArray(v) || v.length > 200) throw new AppError(400, 'Экраны: нужен список номеров')
    return v.map((x) => String(x).trim().replace(/^№\s*/, '').toLocaleLowerCase('ru'))
  }
  private known(v: unknown) {
    const list = [...new Set(this.ids(v))]
    for (const x of list) if (!isScreen(x) || !this.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(x)) throw new AppError(404, `Экрана №${x} нет`)
    return list
  }
  private link(id: number, list: unknown) {
    const added: string[] = []
    for (const x of this.ids(list)) {
      if (SHARED.includes(x) || !this.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(x)) throw new AppError(404, `Экрана №${x} нет`)
      // экран снова в плане: значит, больше не отложен
      this.db.prepare('DELETE FROM backlog WHERE screen_id = ?').run(x)
      if (this.db.prepare('INSERT OR IGNORE INTO stage_screens VALUES (?,?)').run(id, x).changes) added.push(x)
    }
    return added
  }
  private put(id: number, to: number) {
    const order = this.rows().map((s) => s.id as number).filter((x) => x !== id)
    order.splice(to - 1, 0, id)
    order.forEach((x, i) => this.db.prepare('UPDATE stages SET n = ? WHERE id = ?').run(i + 1, x))
  }
  /** Номера идут подряд, а приоритет экрана равен самому важному из его приоритетов. */
  renumber() {
    this.rows().forEach((s, i) => this.db.prepare('UPDATE stages SET n = ? WHERE id = ?').run(i + 1, s.id))
    this.db.exec('UPDATE screens SET priority = (SELECT min(s.n) FROM stages s JOIN stage_screens x ON x.stage_id = s.id WHERE x.screen_id = screens.id)')
  }

  dump() {
    return this.rows().map((s) => ({ ...s, screens: this.members(s.id) }))
  }
  load(list: Row[]) {
    for (const { screens, ...s } of list) {
      this.db.prepare('INSERT INTO stages(id, n, title, due, note, done_at) VALUES (?,?,?,?,?,?)').run(s.id, s.n, s.title, s.due, s.note, s.done_at)
      for (const x of screens) this.db.prepare('INSERT INTO stage_screens VALUES (?,?)').run(s.id, x)
    }
    this.renumber()
  }
  /** База прежней версии: план собирается из приоритетов экранов. */
  upgrade() {
    if (this.rows().length) return
    for (const { p } of this.db.prepare('SELECT DISTINCT priority p FROM screens WHERE priority IS NOT NULL ORDER BY p').all() as Row[]) {
      const id = Number(this.db.prepare("INSERT INTO stages(n, title, note) VALUES (?,?,'')").run(p, `Приоритет ${p}`).lastInsertRowid)
      this.db.prepare('INSERT INTO stage_screens SELECT ?, id FROM screens WHERE priority = ?').run(id, p)
    }
    this.renumber()
  }

  markdown() {
    const v = this.view()
    const later = v.backlog.length ? `\n## Бэклог\n\n${v.backlog.map((b) => `- №${b.screen_id} ${b.title}: ${b.why}${b.back ? `. Вернуться: ${b.back}` : ''}`).join('\n')}\n` : ''
    if (!v.stages.length) return later && `# План на ${ru(v.today)}\n${later}`
    const blocks = v.stages.filter((s) => s.block)
    const about = blocks.length ? `\n## Блоки\n\n${blocks.map((s) => `- **${s.n}. ${s.title}**, ${s.block!.launch ? 'до запуска' : 'после запуска'}. ${[s.work?.start && `${ru(s.work.start)} – ${ru(s.work.end)}, ${s.work.hours} ч`, s.block!.gives, s.block!.ready && `Уже работает: ${s.block!.ready}`, s.block!.depends.length && `Зависит от: ${s.block!.depends.map((d) => d.title).join(', ')}`, s.block!.process.length && `Схемы: ${s.block!.process.join(', ')}`].filter(Boolean).join('. ').replace(/\s+/g, ' ')}`).join('\n')}\n` : ''
    const label = { done: 'готово', late: 'просрочено', now: 'сейчас', soon: 'срок в течение недели', next: 'дальше' }
    return `# План на ${ru(v.today)}\n\n| № | Приоритет | Срок | Состояние | ТЗ согласовано | Готово | Экраны |\n|---|---|---|---|---|---|---|\n${v.stages.map((s) => `| ${s.n} | ${s.title.replaceAll('|', '/')} | ${ru(s.due)} | ${label[s.status]} | ${s.accepted} из ${s.total} | ${s.ready} из ${s.total} | ${s.screens.map((x) => x.id).join(', ')} |`).join('\n')}\n` + about + later
  }
}
