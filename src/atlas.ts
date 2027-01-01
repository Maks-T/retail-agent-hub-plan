import type { Processes } from './processes.ts'
import type { Pieces } from './pieces.ts'
import type { Core } from './core.ts'
import type { Points } from './points.ts'
import { isScreen } from './types.ts'

export const WHOLE = 'Общая'
/** Всё об устройстве проекта одним ответом: процессы со схемами, порядок экранов, переходы прототипа. По нему страница сама считает «Вы здесь». */
export function atlas(core: Core, processes: Processes, pieces: Pieces, points: Points) {
  const list = processes.list().map(({ id }) => processes.get(id))
  const live = core.listScreens().filter((s) => isScreen(s.id) && !s.skip && !s.backlog)
  const own = list.filter((p) => p.id !== WHOLE).map((p) => {
    const main = p.sheets.find((x) => /как будет/i.test(x.title)) ?? p.sheets[0]
    return { id: p.id, title: p.title, about: p.about ?? '', codes: points.steps(p.id, main.nodes), sheet: main, notes: p.notes, screens: processes.screensIn(p.id).map((x) => x.id) }
  })
  const used = new Set(own.flatMap((p) => p.screens)), opens: Record<string, Record<string, string>> = {}
  for (const s of live) { const c = pieces.current(s.id), o = c && pieces.contract(c.sha)?.opens; if (o && Object.keys(o).length) opens[s.id] = o }
  const whole = list.find((p) => p.id === WHOLE)
  const moved = Object.fromEntries((core.db.prepare('SELECT screen_id, to_id FROM moved').all() as { screen_id: string; to_id: string }[]).map((r) => [r.screen_id, r.to_id]))
  return { whole: whole ? { id: WHOLE, title: whole.title, sheet: whole.sheets[0], notes: whole.notes } : null, processes: own, rest: live.filter((s) => !used.has(s.id)).map((s) => s.id), opens, moved }
}
