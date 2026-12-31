import { isScreen } from './types.ts'
import type { Core } from './core.ts'
import { ISSUE_STATES, type IssueState } from './issues.ts'
import type { User } from './types.ts'

type Row = Record<string, any>
export type Column = 'ready' | 'doing' | 'review' | 'done'
export type Card = {
  kind: 'screen' | 'issue'; id: string; screen_id: string; title: string; text: string | null; column: Column; since: string; who: string | null
  stage: { n: number; due: string | null; late: boolean } | null; urgent: boolean; spec_changed: boolean
  /** Куда этот человек может передвинуть карточку. */
  to: Column[]
}
const DONE_DAYS = 14
const SCREEN: Record<string, Column> = { none: 'ready', doing: 'doing', review: 'review', done: 'done' }
const BUG: Record<string, Column> = { new: 'ready', doing: 'doing', check: 'review', done: 'done' }

/** Доска собирается из согласованных экранов и ошибок. Своих данных у неё нет, поэтому разойтись с планом она не может. */
export function board(core: Core, me: User) {
  const now = core.now()
  const today = now.slice(0, 10)
  const old = new Date(Date.parse(now) - DONE_DAYS * 86_400_000).toISOString()
  const stages = new Map<string, Card['stage']>()
  for (const r of core.db.prepare('SELECT x.screen_id, p.n, p.due FROM stages p JOIN stage_screens x ON x.stage_id = p.id WHERE p.done_at IS NULL ORDER BY p.n').all() as Row[]) if (!stages.has(r.screen_id)) stages.set(r.screen_id, { n: r.n, due: r.due, late: !!r.due && r.due < today })
  // у блоков с часами срок считается
  for (const s of core.plan.view(me).stages) if (s.work?.end && !s.done) for (const x of s.screens) { const y = stages.get(x.id); if (y?.n === s.n) Object.assign(y, { due: s.work.end, late: s.work.end < today }) }
  const dev = new Map<string, { at: string; to: string; by: string | null }>()
  for (const e of core.db.prepare("SELECT at, actor, screen_id, json_extract(data, '$.to') dst FROM events WHERE kind = 'dev' ORDER BY id").all() as Row[]) dev.set(e.screen_id, { at: e.at, to: e.dst, by: e.dst === 'doing' ? e.actor : (dev.get(e.screen_id)?.by ?? e.actor) })
  const agreed = new Map((core.db.prepare("SELECT screen_id, accepted_at FROM editions WHERE status = 'accepted'").all() as Row[]).map((r) => [r.screen_id, r.accepted_at as string]))

  const cards: Card[] = []
  let waiting = 0
  let hidden = 0
  const push = (c: Card) => { if (c.column === 'done' && c.since < old) hidden++; else cards.push(c) }
  const all = core.listScreens(me)
  for (const s of all) {
    if (!isScreen(s.id) || s.skip || s.backlog) continue
    if (!agreed.has(s.id)) { waiting++; continue }
    const column = SCREEN[s.dev]
    const d = dev.get(s.id)
    const since = d?.to === s.dev && d.at > agreed.get(s.id)! ? d.at : s.dev === 'none' ? agreed.get(s.id)! : (d?.at ?? agreed.get(s.id)!)
    push({ kind: 'screen', id: s.id, screen_id: s.id, title: s.title, text: null, column, since, who: column === 'ready' ? null : (d?.by ?? null), stage: stages.get(s.id) ?? null, urgent: false, spec_changed: s.spec_changed, to: me.canDev ? (Object.values(SCREEN) as Column[]).filter((x) => x !== column) : [] })
  }
  const moved = new Map<number, string>()
  for (const e of core.db.prepare("SELECT at, data FROM events WHERE kind = 'issue_set' ORDER BY id").all() as Row[]) {
    const d = JSON.parse(e.data) as Row
    if (d.changes?.some((c: string) => Object.values(ISSUE_STATES).some((l) => c.endsWith(`→ ${l}`)))) moved.set(d.note_id, e.at)
  }
  for (const x of core.issues.list(me, { type: 'bug' })) {
    const column = BUG[x.state as IssueState]
    if (!column) continue
    const to = [x.can.start && 'doing', x.can.ready && 'review', x.can.close && 'done', x.can.back && 'doing', x.state === 'doing' && me.canDev && 'ready'].filter(Boolean) as Column[]
    push({ kind: 'issue', id: String(x.id), screen_id: x.screen_id, title: x.title, text: x.text || 'Без текста', column, since: moved.get(x.id) ?? x.at, who: x.doer, stage: null, urgent: x.urgent, spec_changed: false, to: [...new Set(to)] })
  }
  const rank = (c: Card) => (c.kind === 'issue' && c.urgent ? 0 : c.kind === 'issue' ? 1 : 2)
  const place = Object.values(SCREEN)
  cards.sort((a, b) => place.indexOf(a.column) - place.indexOf(b.column) || (a.column === 'done' ? (a.since < b.since ? 1 : -1) : rank(a) - rank(b) || (a.stage?.n ?? 1e9) - (b.stage?.n ?? 1e9) || (a.since < b.since ? -1 : 1)))
  return { cards, waiting, hidden, done_days: DONE_DAYS, unsorted: core.issues.list(me, { type: 'new', state: 'open' }).length }
}
