import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Core } from './core.ts'
import type { Scheme } from './penpot.ts'
import type { User } from './types.ts'

/**
 * Листы «Как в прототипе» убраны: сравнивать процессы со старым прототипом больше незачем.
 * Стираем только их и комментарии к их блокам и местам, так разрешил владелец. Остальные обсуждения не трогаем.
 */
type Row = Record<string, any>
export type OldPlan = {
  /** Листы, которые ещё лежат в файлах. */
  sheets: { process: string; title: string }[]
  /** Ветки к блокам и местам старых листов: удаляются с ответами. */
  notes: number[]; replies: number
  /** Общие темы, замечания и ветки с решением: остаются, убирается только привязка. */
  unpin: number[]
  /** Писали обо всём старом листе: ветка остаётся у схемы процесса. */
  whole: number[]
}

/** Лист старого прототипа: на платформу его больше не берём. */
export const isOld = (title: string) => /как в прототипе/i.test(title)
/** Схема без старых листов. Пояснения остаются: в них решения и причины. */
export function trim(s: Scheme): Scheme {
  return { ...s, about: cleanAbout(s.about), sheets: s.sheets.filter((x) => !isOld(x.title)) }
}
/** «Вверху: как в прототипе. Ниже: как будет, решения…»: первая часть говорит о листе, которого больше нет. */
export function cleanAbout(t: string) {
  const s = t.replace(/Вверху:\s*как в прототипе\.\s*Ниже:\s*как будет[,.]?\s*/i, '').split(/(?<=\.)\s+/).filter((x) => !isOld(x)).join(' ').trim()
  return s && s[0].toLocaleUpperCase('ru') + s.slice(1)
}
export function schemeFiles(dir: string): { path: string; raw: string; scheme: Scheme }[] {
  const at = join(dir, 'processes')
  if (!existsSync(at)) return []
  return readdirSync(at).filter((f) => f.endsWith('.json')).flatMap((f) => {
    const path = join(at, f), raw = readFileSync(path, 'utf8')
    try { return [{ path, raw, scheme: JSON.parse(raw) as Scheme }] } catch { return [] }
  })
}

export function oldPlan(core: Core, dir: string): OldPlan {
  const files = schemeFiles(dir)
  const live = new Map(files.map(({ scheme }) => [scheme.id, new Set(trim(scheme).sheets.flatMap((x) => x.nodes.map((n) => n.id)))]))
  const out: OldPlan = { sheets: files.flatMap(({ scheme: s }) => s.sheets.filter((x) => isOld(x.title)).map((x) => ({ process: s.id, title: x.title }))), notes: [], replies: 0, unpin: [], whole: [] }
  for (const r of core.db.prepare('SELECT p.*, n.theme, n.issue, n.decision, (SELECT count(*) FROM notes q WHERE q.parent_id = n.id) replies FROM scheme_places p JOIN notes n ON n.id = p.note_id ORDER BY p.note_id').all() as Row[]) {
    // блок перенесли на действующий лист: комментарий тоже действующий
    if (!isOld(r.sheet) || (r.node && live.get(r.process)?.has(r.node))) continue
    if (r.theme || r.issue || r.decision) out.unpin.push(r.note_id)
    else if (!r.node && r.x === null) out.whole.push(r.note_id)
    else { out.notes.push(r.note_id); out.replies += r.replies }
  }
  return out
}

/** Стирает комментарии старых листов в базе. Повторный вызов ничего не меняет. */
export function dropNotes(core: Core, me: User, dir: string, plan = oldPlan(core, dir)) {
  const { db } = core
  core.tx(() => {
    for (const id of plan.unpin) db.prepare('DELETE FROM scheme_places WHERE note_id = ?').run(id)
    const main = new Map(schemeFiles(dir).map(({ scheme }) => { const l = trim(scheme).sheets; return [scheme.id, (l.find((x) => /как будет/i.test(x.title)) ?? l[0])?.title] }))
    for (const id of plan.whole) { const p = core.schemePlace(id)!, to = main.get(p.process); if (to) db.prepare('UPDATE scheme_places SET sheet = ? WHERE note_id = ?').run(to, id) }
    if (!plan.notes.length) return
    // номера стёртых запоминаем: старая ссылка не должна открыть чужой комментарий
    const last = core.nextId('notes', 'note_id') - 1
    core.log(me, 'talk_deleted', 'общие', { notes: plan.notes.length + plan.replies, note_id: last, old_sheets: true })
    for (const root of plan.notes) for (const { id } of db.prepare('SELECT id FROM notes WHERE id = ? OR parent_id = ? ORDER BY parent_id IS NULL').all(root, root) as Row[]) {
      db.prepare("DELETE FROM events WHERE json_extract(data, '$.note_id') = ? AND kind <> 'talk_deleted'").run(id)
      db.prepare('DELETE FROM mentions WHERE note_id = ?').run(id)
      db.prepare('DELETE FROM scheme_places WHERE note_id = ?').run(id)
      db.prepare('DELETE FROM notes WHERE id = ?').run(id)
    }
  })
  return plan
}
/** То же и в файлах схем. */
export function dropOld(core: Core, me: User, dir: string) {
  const plan = dropNotes(core, me, dir)
  for (const { path, raw, scheme } of schemeFiles(dir)) {
    const next = JSON.stringify(trim(scheme), null, 1) + '\n'
    if (!plan.sheets.some((x) => x.process === scheme.id) && cleanAbout(scheme.about) === scheme.about) continue
    if (next === raw) continue
    writeFileSync(`${path}.part`, next)
    renameSync(`${path}.part`, path)
  }
  return plan
}
