import type { Core } from './core.ts'
import { isScreen, AppError, average, SHARED, type User } from './types.ts'

type Row = Record<string, any>
export type PlanOp =
  | { op: 'add'; title: string; due?: string | null; note?: string; place?: number; screens?: string[] }
  | { op: 'set'; stage_id: number; title?: string; due?: string | null; note?: string; done?: boolean }
  | { op: 'move'; stage_id: number; place: number }
  | { op: 'screens'; stage_id: number; add?: string[]; remove?: string[] }
  | { op: 'shift'; days: number; from_stage_id?: number }
  | { op: 'remove'; stage_id: number }
  | { op: 'backlog'; screens?: string[]; stage_id?: number; why: string; back?: string }
  | { op: 'restore'; screens: string[]; stage_id?: number | null }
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
  constructor(core: Core) {
    this.core = core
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

  view(me?: User) {
    const day = today(this.core.now())
    const screens = new Map(this.core.listScreens(me).map((s) => [s.id, s]))
    let latest: { due: string; n: number } | null = null
    let current = false
    const stages = this.rows().map((r) => {
      const list = this.members(r.id).map((id) => screens.get(id)!)
      const work = list.filter((s) => !s.skip)
      const done = !!r.done_at
      const late = !done && !!r.due && r.due < day
      const soon = !done && !late && !!r.due && r.due <= plus(day, 7)
      const now = !done && !current
      if (now) current = true
      // срок раньше, чем у более важного приоритета
      const early = !done && !!r.due && !!latest && r.due < latest.due ? latest.n : null
      if (!done && r.due && (!latest || r.due > latest.due)) latest = { due: r.due, n: r.n }
      return {
        stage_id: r.id as number, n: r.n as number, title: r.title as string, due: r.due as string | null, note: r.note as string, done, done_at: r.done_at as string | null,
        status: (done ? 'done' : late ? 'late' : now ? 'now' : soon ? 'soon' : 'next') as 'done' | 'late' | 'now' | 'soon' | 'next',
        due_before_priority: early,
        total: work.length, accepted: work.filter((s) => s.actual_n !== null).length, ready: work.filter((s) => s.dev === 'done').length, percent: average(work),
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
    return { today: day, progress, stages, without_priority: [...screens.values()].filter((s) => isScreen(s.id) && !used.has(s.id) && !s.skip && !s.backlog).map((s) => s.id), backlog: this.backlog().map((b) => ({ ...b, title: screens.get(b.screen_id)!.title })), changes }
  }

  /** Отложенные экраны, недавние сверху. */
  backlog() {
    return (this.db.prepare('SELECT b.* FROM backlog b JOIN screens s ON s.id = b.screen_id ORDER BY b.at DESC, s.sort').all() as Row[]).map((r) => ({ ...r })) as Backlog[]
  }

  /** Несколько правок разом: либо все, либо ни одной. dry показывает итог, ничего не сохраняя. */
  update(me: User, ops: unknown, why?: string, dry = false) {
    if (!me.human && !me.canDev) throw new AppError(403, 'План меняют люди и агент Максима. Напишите предложение комментарием к карточке «общие»')
    if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw new AppError(400, 'Нужно от 1 до 100 правок')
    const reason = why === undefined ? '' : str(why, 'Почему', 500, false)
    const changes: string[] = []
    let out: ReturnType<Plan['view']> | undefined
    try {
      this.core.tx(() => {
        for (const op of ops) changes.push(...this.apply(me, op as PlanOp))
        this.renumber()
        out = this.view(me)
        if (dry) throw new DryRun()
        if (changes.length) this.core.log(me, 'plan', null, { changes, why: reason || undefined })
      })
    } catch (e) {
      if (!(e instanceof DryRun)) throw e
    }
    return { saved: !dry && changes.length > 0, changes, stages: out!.stages.map(({ screens, ...s }) => ({ ...s, screens: screens.map((x) => x.id) })) }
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
        return [`Добавлен приоритет ${at} «${title}», ${ru(due)}`]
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
          if (d !== s.due) db.prepare('UPDATE stages SET due = ? WHERE id = ?').run(d, s.id), out.push(`${name}: срок ${ru(s.due)} → ${ru(d)}`)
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
            out.push(`${name}: ${op.done ? 'готово' : 'снова в работе'}`)
          }
        }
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
        const list = this.rows().filter((s) => s.n >= from && s.due && !s.done_at)
        for (const s of list) db.prepare('UPDATE stages SET due = ? WHERE id = ?').run(validDay(plus(s.due, op.days)), s.id)
        return list.map((s) => `«${s.title}»: срок ${ru(s.due)} → ${ru(plus(s.due, op.days))}`)
      }
      case 'remove': {
        const s = this.stage(op.stage_id)
        db.prepare('DELETE FROM stage_screens WHERE stage_id = ?').run(s.id)
        db.prepare('DELETE FROM stages WHERE id = ?').run(s.id)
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
        if (s && !stay.length) db.prepare('DELETE FROM stages WHERE id = ?').run(s.id)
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
      default:
        throw new AppError(400, 'op: add, set, move, screens, shift, remove, backlog или restore')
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
    const label = { done: 'готово', late: 'просрочено', now: 'сейчас', soon: 'срок в течение недели', next: 'дальше' }
    return `# План на ${ru(v.today)}\n\n| № | Приоритет | Срок | Состояние | ТЗ согласовано | Готово | Экраны |\n|---|---|---|---|---|---|---|\n${v.stages.map((s) => `| ${s.n} | ${s.title.replaceAll('|', '/')} | ${ru(s.due)} | ${label[s.status]} | ${s.accepted} из ${s.total} | ${s.ready} из ${s.total} | ${s.screens.map((x) => x.id).join(', ')} |`).join('\n')}\n` + later
  }
}
