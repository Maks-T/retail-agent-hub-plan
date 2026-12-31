import type { Core } from './core.ts'
import { isScreen, AppError, KIT, isGuest, type User } from './types.ts'

type Row = Record<string, any>
export type LinkSource = 'prototype' | 'spec' | 'both'
type Place = { id: string; title: string; state: 'accepted' | 'changing' | 'proposed' | 'empty'; do_not_build: boolean }
type Near = { id: string; title: string }
/** screen: экран на другом конце, null если его ещё нет. near: ещё один шаг пути в ту же сторону. */
export type LinkView = { link_id: number; action: string; note: string; source: LinkSource | null; author: string; at: string; screen: Place | null; no_screen: boolean; near: Near[] }

const SOURCES = ['prototype', 'spec', 'both']
class DryRun extends Error {}
const line = (v: unknown, name: string, max: number, required = true) => {
  if (typeof v !== 'string') throw new AppError(400, `${name}: нужен текст`)
  const s = v.replace(/\s+/g, ' ').trim()
  if (required && !s) throw new AppError(400, `${name}: заполните поле`)
  if (s.length > max) throw new AppError(400, `${name}: не больше ${max} знаков`)
  return s
}
const same = (a: string, b: string) => a.toLocaleLowerCase('ru') === b.toLocaleLowerCase('ru')

/**
 * Переходы между экранами. Хранятся отдельно от редакций ТЗ: правка связи не создаёт редакцию и не сбрасывает голоса.
 * Запись одна, «откуда», а обратная сторона вычисляется из неё же.
 */
export class Links {
  core: Core
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private screen(id: unknown): Near {
    const s = this.db.prepare('SELECT id, title FROM screens WHERE id = ?').get(String(id ?? '').trim().replace(/^№\s*/, '').toLocaleLowerCase('ru')) as Row | undefined
    if (!s) throw new AppError(404, `Экрана №${id} нет`)
    if (s.id === KIT || !isScreen(s.id)) throw new AppError(400, 'Связи бывают только у экранов с номером')
    return { id: s.id, title: s.title }
  }
  private place(id: string): Place {
    const s = this.db.prepare('SELECT title FROM screens WHERE id = ?').get(id) as Row
    const eds = this.db.prepare("SELECT status, skip FROM editions WHERE screen_id = ? AND status IN ('accepted','proposed')").all(id) as Row[]
    const now = eds.some((e) => e.status === 'accepted')
    const open = eds.find((e) => e.status === 'proposed')
    return { id, title: s.title, state: now ? (open ? 'changing' : 'accepted') : open ? 'proposed' : 'empty', do_not_build: !!(open ?? eds[0])?.skip }
  }

  /** Обе стороны: откуда сюда попадают и куда отсюда уходят. */
  of(id: string): { from: LinkView[]; to: LinkView[] } {
    const near = (sql: string, at: string) => (this.db.prepare(sql).all(at, id, at) as Row[]).map((r) => ({ id: r.id as string, title: r.title as string }))
    const view = (r: Row, other: string | null, sql: string): LinkView => ({
      link_id: r.id, action: r.action, note: r.note, source: r.source, author: r.author, at: r.at,
      screen: other === null ? null : this.place(other), no_screen: !!r.no_screen, near: other === null ? [] : near(sql, other),
    })
    const back = 'SELECT DISTINCT s.id, s.title, s.sort FROM links l JOIN screens s ON s.id = l.from_id WHERE l.to_id = ? AND s.id NOT IN (?, ?) ORDER BY s.sort, s.id'
    const next = 'SELECT DISTINCT s.id, s.title, s.sort FROM links l JOIN screens s ON s.id = l.to_id WHERE l.from_id = ? AND s.id NOT IN (?, ?) ORDER BY s.sort, s.id'
    return {
      from: (this.db.prepare('SELECT l.* FROM links l JOIN screens s ON s.id = l.from_id WHERE l.to_id = ? ORDER BY s.sort, s.id, l.sort, l.id').all(id) as Row[]).map((r) => view(r, r.from_id, back)),
      to: this.rows(id).map((r) => view(r, r.to_id, next)),
    }
  }
  private rows(from: string) {
    return this.db.prepare('SELECT * FROM links WHERE from_id = ? ORDER BY sort, id').all(from) as Row[]
  }
  /** Все связи по порядку экранов. */
  list() {
    return (this.db.prepare('SELECT l.id link_id, l.from_id "from", l.action, l.to_id "to", l.note, l.source, l.no_screen FROM links l JOIN screens s ON s.id = l.from_id ORDER BY s.sort, s.id, l.sort, l.id').all() as Row[]).map((r) => ({ ...r, no_screen: !!r.no_screen })) as { link_id: number; from: string; action: string; to: string | null; note: string; source: LinkSource | null; no_screen: boolean }[]
  }
  dump() {
    return this.db.prepare('SELECT * FROM links ORDER BY id').all() as Row[]
  }

  private values(o: Row, old?: Row) {
    if (o.source !== undefined && o.source !== null && !SOURCES.includes(o.source)) throw new AppError(400, `source: ${SOURCES.join(', ')}`)
    if (o.no_screen !== undefined && typeof o.no_screen !== 'boolean') throw new AppError(400, 'no_screen: true или false')
    const to = o.to === undefined ? ((old?.to_id ?? null) as string | null) : o.to === null || o.to === '' ? null : this.screen(o.to).id
    if (to && o.no_screen) throw new AppError(400, 'Экран указан, поэтому «Экран не нужен» отметить нельзя')
    return {
      to, no_screen: !to && (o.no_screen === undefined ? !!old?.no_screen : o.no_screen),
      action: o.action === undefined && old ? (old.action as string) : line(o.action, 'Действие', 200),
      note: o.note === undefined ? ((old?.note ?? '') as string) : line(o.note ?? '', 'Пояснение', 200, false),
      source: (o.source === undefined ? (old?.source ?? null) : o.source) as LinkSource | null,
    }
  }
  private unique(from: string, v: { action: string; to: string | null }, except?: number) {
    if (v.to === from) throw new AppError(400, 'Экран не может вести сам на себя')
    if (this.rows(from).some((r) => r.id !== except && r.to_id === v.to && same(r.action, v.action))) throw new AppError(409, `Такая связь уже есть: №${from}, «${v.action}» → ${v.to ? `№${v.to}` : 'экран не указан'}`)
  }
  /** Место в списке «куда», с единицы. */
  private move(from: string, id: number, position: unknown) {
    if (!Number.isInteger(position) || (position as number) < 1) throw new AppError(400, 'position: место в списке, с 1')
    const ids = this.rows(from).map((r) => r.id as number).filter((x) => x !== id)
    ids.splice((position as number) - 1, 0, id)
    ids.forEach((x, i) => this.db.prepare('UPDATE links SET sort = ? WHERE id = ?').run(i + 1, x))
  }

  /** Правки разом по любым экранам: все или ни одной. dry показывает итог, ничего не сохраняя. */
  update(me: User, ops: unknown, dry = false) {
    if (isGuest(me)) throw new AppError(403, 'Связи экранов меняют Виталий, Андрей, Максим и их агенты')
    if (!Array.isArray(ops) || !ops.length || ops.length > 1000) throw new AppError(400, 'ops: от 1 до 1000 правок')
    const changes: { screen_id: string; text: string }[] = []
    const ids: (number | null)[] = []
    const to = (x: string | null) => (x ? `№${x}` : 'экран не указан')
    const one = (o: Row) => {
      if (typeof o !== 'object' || !o) throw new AppError(400, 'нужен объект')
      if (o.op === 'add') {
        const from = this.screen(o.from).id
        const v = this.values(o)
        this.unique(from, v)
        const last = this.rows(from).at(-1)?.sort ?? 0
        const id = Number(this.db.prepare('INSERT INTO links(from_id, action, to_id, note, source, sort, author, at, no_screen) VALUES (?,?,?,?,?,?,?,?,?)').run(from, v.action, v.to, v.note, v.source, last + 1, me.id, this.core.now(), Number(v.no_screen)).lastInsertRowid)
        if (o.position !== undefined) this.move(from, id, o.position)
        changes.push({ screen_id: from, text: `добавлена: №${from}, «${v.action}» → ${to(v.to)}` })
        return id
      }
      const r = this.db.prepare('SELECT * FROM links WHERE id = ?').get(Number(o.link_id)) as Row | undefined
      if (!r) throw new AppError(404, `Связи ${o.link_id} уже нет, прочитайте экран заново`)
      const was = `№${r.from_id}, «${r.action}» → ${to(r.to_id)}`
      if (o.op === 'delete') {
        this.db.prepare('DELETE FROM links WHERE id = ?').run(r.id)
        changes.push({ screen_id: r.from_id, text: `удалена: ${was}` })
        return null
      }
      if (o.op !== 'set') throw new AppError(400, 'op: add, set или delete')
      const v = this.values(o, r)
      this.unique(r.from_id, v, r.id)
      const parts: string[] = []
      if (v.action !== r.action) parts.push(`действие «${v.action}»`)
      if (v.to !== r.to_id) parts.push(`ведёт на ${to(v.to)}`)
      if (v.note !== r.note) parts.push(v.note ? `пояснение «${v.note}»` : 'пояснение убрано')
      if (v.source !== r.source) parts.push('источник')
      if (v.no_screen !== !!r.no_screen && !v.to) parts.push(v.no_screen ? 'экран не нужен' : 'экран нужен')
      if (parts.length) this.db.prepare('UPDATE links SET action = ?, to_id = ?, note = ?, source = ?, no_screen = ?, author = ?, at = ? WHERE id = ?').run(v.action, v.to, v.note, v.source, Number(v.no_screen), me.id, this.core.now(), r.id)
      if (o.position !== undefined) {
        const order = () => this.rows(r.from_id).map((x) => x.id).join()
        const before = order()
        this.move(r.from_id, r.id, o.position)
        if (order() !== before) parts.push('порядок')
      }
      if (parts.length) changes.push({ screen_id: r.from_id, text: `изменена: ${was}: ${parts.join(', ')}` })
      return r.id as number
    }
    try {
      this.core.tx(() => {
        ops.forEach((o, i) => {
          try { ids.push(one(o)) } catch (e) { throw e instanceof AppError && ops.length > 1 ? new AppError(e.status, `Правка ${i + 1}: ${e.message}`) : e }
        })
        if (dry) throw new DryRun()
        const screens = [...new Set(changes.map((c) => c.screen_id))]
        // большую загрузку пишем в ленту одной строкой, а не сотней
        if (changes.length) this.core.log(me, 'links', screens.length === 1 ? screens[0] : null, { changes: changes.slice(0, 20).map((c) => c.text), total: changes.length, screens: screens.length })
      })
    } catch (e) {
      if (!(e instanceof DryRun)) throw e
    }
    return { saved: !dry && changes.length > 0, changes: changes.map((c) => c.text), ...(dry ? {} : { link_ids: ids }) }
  }

  /** Экран удаляют: его переходы уходят, а у ведущих на него остаётся действие без экрана. */
  forget(id: string, title: string) {
    this.db.prepare('DELETE FROM links WHERE from_id = ?').run(id)
    for (const r of this.db.prepare('SELECT * FROM links WHERE to_id = ?').all(id) as Row[]) {
      if (this.rows(r.from_id).some((x) => x.id !== r.id && x.to_id === null && same(x.action, r.action))) this.db.prepare('DELETE FROM links WHERE id = ?').run(r.id)
      else this.db.prepare('UPDATE links SET to_id = NULL, note = ? WHERE id = ?').run(r.note || `Был экран №${id} «${title}», удалён`.slice(0, 200), r.id)
    }
  }
}
