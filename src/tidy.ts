import type { Core } from './core.ts'
import { clean } from './clean.ts'
import { AppError, type User } from './types.ts'

export type Tidy = { close: { id: number; screen: string; why: string; reason: 'done' | 'old' | 'same'; same_as?: number }[]; screens: { id: string; title: string; notes: number[]; why: string }[]; tables: string[] }
type Row = Record<string, any>

/** Уборка по списку из inbox/tidy.json. Сверяем каждый номер с тем, что на платформе: чужое и новое не трогаем. */
export function tidy(core: Core, me: User, t: Tidy, log: (s: string) => void, yes: boolean) {
  const left: string[] = [], text = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 70), count = { closed: 0, screens: 0, tables: 0 }
  const note = (id: number) => core.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as Row | undefined
  const close = t.close.filter((x) => { const n = note(x.id); if (!n || n.parent_id) { left.push(`${x.id}: обсуждения с таким номером нет`); return false } if (!x.screen.split('|').includes(n.screen_id)) { left.push(`${x.id}: оно у №${n.screen_id}, а в списке №${x.screen}`); return false } return !n.resolved_at })
  if (close.length) log(`Закрыть обсуждений: ${close.length}`)
  for (const x of close) log(`  ${x.id}, №${x.screen}: «${text(note(x.id)!.text)}». ${x.why}`)
  const screens = t.screens.filter((x) => {
    const s = core.db.prepare('SELECT title FROM screens WHERE id = ?').get(x.id) as Row | undefined
    if (!s) return false
    const more = (core.db.prepare('SELECT id FROM notes WHERE screen_id = ? AND parent_id IS NULL').all(x.id) as Row[]).filter((n) => !x.notes.includes(n.id)).map((n) => n.id)
    if (s.title !== x.title || more.length) { left.push(`№${x.id} «${s.title}»: ${more.length ? `есть новые обсуждения ${more.join(', ')}` : 'название другое'}, не удаляю`); return false }
    return true
  })
  for (const x of screens) log(`Удалить экран №${x.id} «${x.title}» и его обсуждения: ${x.notes.join(', ')}. ${x.why}`)
  const tables = t.tables.filter((id) => core.tables.list().some((x) => x.id === id && !x.archived))
  if (tables.length) log(`В архив таблицы: ${tables.map((id) => `«${core.tables.get(id).title}»`).join(', ')}`)
  for (const x of left) log(`Пропускаю ${x}`)
  if (!yes) return { close: close.length, screens: screens.length, tables: tables.length, left }
  // каждое отдельно: одно не закрылось, остальные закроются, причина видна
  for (const x of close) try { count.closed += core.closeNotes(me, [x.id], { reason: x.reason, ...(x.same_as && note(x.same_as) ? { same_as: x.same_as } : {}) }).closed.length } catch (e: any) { left.push(`${x.id}: ${e.message}`); log(`Не закрыто ${x.id}: ${e.message}`) }
  core.tx(() => {
    for (const id of tables) { core.tables.update(me, id, { base_n: core.tables.get(id).latest_n!, archived: true, why: 'Данные перенесены в «Проект»' }); count.tables++ }
  })
  for (const x of screens) { clean(core, me, x.id, true); count.screens++ }
  return { close: count.closed, screens: count.screens, tables: count.tables, left }
}
/** Список присылают файлом: проверяем вид, прежде чем что-то делать. */
export function readTidy(v: any): Tidy {
  const ok = v && Array.isArray(v.close) && Array.isArray(v.screens) && Array.isArray(v.tables) && v.close.every((x: any) => Number.isInteger(x.id) && typeof x.screen === 'string' && ['done', 'old', 'same'].includes(x.reason)) && v.screens.every((x: any) => typeof x.id === 'string' && typeof x.title === 'string' && Array.isArray(x.notes))
  if (!ok) throw new AppError(400, 'inbox/tidy.json: не тот вид')
  return v
}
