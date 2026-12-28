import type { Core } from './core.ts'
import { AppError, type User } from './types.ts'

type Row = Record<string, any>
type Change = { table: string; key: string | number; before: Row | null; after: Row | null }
const KEEP = 50
/** Что можно отменить на схеме. Порядок важен: группы раньше карточек, которые в них лежат. */
const TABLES: Record<string, string> = { flow_groups: 'id', flow_places: 'screen_id', flow_near: 'key', links: 'id' }

/**
 * Отмена и повтор правок схемы, у каждого человека свои.
 * Хранятся сами строки до и после. Если их с тех пор изменил кто-то ещё, отмена не затирает чужую правку.
 */
export class History {
  core: Core
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private snap() {
    return Object.entries(TABLES).map(([table, key]) => [table, new Map((this.db.prepare(`SELECT * FROM ${table}`).all() as Row[]).map((r) => [r[key] as string | number, { ...r } as Row]))] as const)
  }
  /** Выполняет правку и запоминает, что она изменила. */
  track<T>(me: User, label: (r: T) => string, fn: () => T): T {
    if (!me.human) return fn()
    return this.core.tx(() => {
      const was = this.snap()
      const r = fn()
      const now = new Map(this.snap())
      const rows: Change[] = []
      for (const [table, before] of was) {
        const after = now.get(table)!
        for (const key of new Set([...before.keys(), ...after.keys()])) {
          const a = before.get(key) ?? null, b = after.get(key) ?? null
          if (JSON.stringify(a) !== JSON.stringify(b)) rows.push({ table, key, before: a, after: b })
        }
      }
      if (rows.length) {
        this.db.prepare('DELETE FROM flow_undo WHERE user_id = ? AND undone = 1').run(me.id)
        this.db.prepare('INSERT INTO flow_undo(user_id, at, label, rows) VALUES (?,?,?,?)').run(me.id, this.core.now(), label(r).slice(0, 300), JSON.stringify(rows))
        this.db.prepare('DELETE FROM flow_undo WHERE user_id = ? AND id NOT IN (SELECT id FROM flow_undo WHERE user_id = ? ORDER BY id DESC LIMIT ?)').run(me.id, me.id, KEEP)
      }
      return r
    })
  }
  private next(me: User, redo: boolean) {
    return this.db.prepare(`SELECT * FROM flow_undo WHERE user_id = ? AND undone = ? ORDER BY id ${redo ? 'ASC' : 'DESC'} LIMIT 1`).get(me.id, Number(redo)) as Row | undefined
  }
  view(me: User) {
    return { undo: (this.next(me, false)?.label ?? null) as string | null, redo: (this.next(me, true)?.label ?? null) as string | null }
  }
  step(me: User, redo: boolean) {
    const u = this.next(me, redo)
    if (!u) throw new AppError(404, redo ? 'Повторять нечего' : 'Отменять нечего')
    const rows = JSON.parse(u.rows) as Change[]
    const have = (sql: string, id: unknown) => !!this.db.prepare(sql).get(id as string)
    const done = this.core.tx(() => {
      const free = rows.every(({ table, key, before, after }) => {
        const now = this.db.prepare(`SELECT * FROM ${table} WHERE ${TABLES[table]} = ?`).get(key) as Row | undefined
        const to = redo ? after : before
        // экраны, на которые ссылается строка, могли удалить
        const alive = !to || [to.screen_id, to.from_id, to.to_id].every((id) => id === undefined || id === null || have('SELECT 1 FROM screens WHERE id = ?', id))
        return alive && JSON.stringify(now ? { ...now } : null) === JSON.stringify(redo ? before : after)
      })
      const gone = new Set(rows.filter((r) => r.table === 'flow_groups' && !(redo ? r.after : r.before)).map((r) => r.key))
      const back = new Set(rows.filter((r) => r.table === 'flow_groups' && (redo ? r.after : r.before)).map((r) => r.key))
      const mine = new Set(rows.filter((r) => r.table !== 'links').map((r) => `${r.table}${r.key}`))
      // в исчезающую группу кто-то успел положить экран, или группы, куда возвращаем, уже нет
      const busy = [...gone].some((id) => (this.db.prepare('SELECT screen_id k FROM flow_places WHERE group_id = ?').all(id) as Row[]).some((r) => !mine.has(`flow_places${r.k}`)) || (this.db.prepare('SELECT id k FROM flow_groups WHERE parent_id = ?').all(id) as Row[]).some((r) => !mine.has(`flow_groups${r.k}`)))
      const lost = rows.some((r) => { const to = redo ? r.after : r.before, g = to?.group_id ?? to?.parent_id; if (to?.near_id && !back.has(to.near_id) && !have('SELECT 1 FROM flow_groups WHERE id = ?', to.near_id)) return true; return g !== undefined && g !== null && !back.has(g) && !have('SELECT 1 FROM flow_groups WHERE id = ?', g) })
      if (!free || busy || lost || rows.some((r) => r.table === 'links' && this.taken(redo ? r.after : r.before, rows))) {
        this.db.prepare('DELETE FROM flow_undo WHERE id = ?').run(u.id)
        return false
      }
      this.db.exec('PRAGMA defer_foreign_keys = ON')
      for (const { table, key } of rows) this.db.prepare(`DELETE FROM ${table} WHERE ${TABLES[table]} = ?`).run(key)
      for (const r of rows) {
        const to = redo ? r.after : r.before
        if (to) this.db.prepare(`INSERT INTO ${r.table}(${Object.keys(to).join(',')}) VALUES (${Object.keys(to).map(() => '?').join(',')})`).run(...(Object.values(to) as string[]))
      }
      this.db.prepare('UPDATE flow_undo SET undone = ? WHERE id = ?').run(Number(!redo), u.id)
      // простое перемещение карточек в ленту не пишем, как и само перемещение
      const moved = rows.every(({ table, before: a, after: b }) => table === 'flow_near' || (a && b && JSON.stringify({ ...a, x: 0, y: 0 }) === JSON.stringify({ ...b, x: 0, y: 0 })))
      if (!moved) this.core.log(me, 'groups', null, { changes: [`${redo ? 'возвращено' : 'отменено'}: ${u.label}`], total: 1 })
      return moved ? 'moved' : 'saved'
    })
    if (done === 'moved') this.core.groups.onPlace(me.id)
    return { done: !!done, label: u.label as string, ...(done ? {} : { reason: 'Это уже изменил кто-то ещё, поэтому правка осталась как есть' }), ...this.view(me) }
  }
  /** Такую же связь успели добавить заново. */
  private taken(to: Row | null, rows: Change[]) {
    if (!to) return false
    const r = this.db.prepare("SELECT id FROM links WHERE from_id = ? AND action = ? AND coalesce(to_id, '') = ?").get(to.from_id, to.action, to.to_id ?? '') as Row | undefined
    return !!r && !rows.some((x) => x.table === 'links' && x.key === r.id)
  }
}
