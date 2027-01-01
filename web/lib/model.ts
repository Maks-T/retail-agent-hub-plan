import { useEffect, useMemo } from 'react'
import { api, base, changed, peek, refresh, useData } from './api'
import { useKeep } from './util'

export type Right = 'decide' | 'fix' | 'talk' | 'plan' | 'schemes' | 'keys' | 'people'
export type User = { id: string; name: string; role: string; human: boolean; kind: string; rights: Right[]; off: boolean; photo: boolean; canVote: boolean; canDev: boolean }
export type Screen = { id: string; title: string; group: string; state: 'proposed' | 'accepted' | 'changing' | 'empty'; skip: boolean; has_spec: boolean; questions: number; waits_me: boolean; notes: number; talks: number; talks_done: number; issues_open: number; piece: boolean; cover: string | null; phone_sha: string | null; tablet_sha: string | null; open: { id: number; n: number; author: string; at: string; votes: { user_id: string; vote: string }[] } | null; backlog: any; themes: any[]; actual_n: number | null; polls_wait_me: number; percent: number; dev: string; marks: { ask: number; fix: number; gap: number } }
export type Node = { id: string; kind: string; code: string | null; marks: string[]; title: string; text: string; tag: string; screens: string[]; x: number; y: number; w: number; h: number; fill: string; stroke: string }
export type Edge = { from: string | null; to: string | null; label: string; lines: [number, number][][]; color: string; both: boolean }
export type Sheet = { title: string; w: number; h: number; nodes: Node[]; edges: Edge[]; texts: any[]; labels: any[]; chips: any[] }
/** Схема как в файле: все листы. */
export type Scheme2 = { id: string; title: string; about: string; sheets: Sheet[]; notes: { code: string; title: string; text: string }[] }
export type Proc = { id: string; title: string; about: string; sheet: Sheet; notes: { code: string; title: string; text: string }[]; screens: string[] }
export type Atlas = { whole: { id: string; title: string; sheet: Sheet; notes: Proc['notes'] } | null; processes: Proc[]; rest: string[]; opens: Record<string, Record<string, string>>; moved: Record<string, string> }
export type Me = { me: User; users: User[]; last_event: number; seen: number; storage: { ok: boolean; error: string | null }; app: { version: string; released: string | null; build: string } }

export const isScreen = (id: string) => /^\d/.test(id)
export const useMe = () => useData<Me>('/me').data!
export const can = (u: User | undefined, r: Right) => !!u?.rights.includes(r)
export const useCan = (r: Right) => can(useMe()?.me, r)
export const useName = () => { const m = useMe(); return (id: string) => m?.users.find((u) => u.id === id)?.name ?? id }
export const useUser = () => { const m = useMe(); return (id: string) => m?.users.find((u) => u.id === id) }
export const useScreens = () => useData<Screen[]>('/screens').data ?? []
export const useAtlas = () => useData<Atlas>('/atlas').data
export const useScreenMap = () => { const l = useScreens(); return useMemo(() => new Map(l.map((s) => [s.id, s])), [l]) }
export const label = (s: { id: string; title: string } | undefined, id = '') => (s ? (isScreen(s.id) ? `№${s.id}. ${s.title}` : s.title) : `№${id}`)
export const pic = (sha: string) => `${base}/files/${sha}`

/** Ход схемы: от какого шага к какому. Развилку проходим насквозь, её вопрос и ответ становятся условием. */
export type Way = { node: Node; why: string }
function hop(sheet: Sheet, id: string, dir: 1 | -1): Way[] {
  const by = new Map(sheet.nodes.map((n) => [n.id, n])), out: Way[] = [], seen = new Set([id])
  const walk = (at: string, why: string[]) => {
    for (const e of sheet.edges) {
      const [a, b] = dir === 1 ? [e.from, e.to] : [e.to, e.from], n = a === at && b ? by.get(b) : undefined
      if (!n || seen.has(n.id)) continue
      seen.add(n.id)
      const label = e.label || sheet.labels.find((l) => e.lines.some((line) => line.some(([x, y], i) => i > 0 && near(l, line[i - 1], [x, y]))))?.text || ''
      if (n.kind === 'if') walk(n.id, dir === 1 ? [...why, label, n.title] : [n.title + (label ? ` ${label}` : ''), ...why])
      else out.push({ node: n, why: [...why, label].filter(Boolean).join(' ') })
    }
  }
  walk(id, [])
  return out
}
const near = (l: any, [x1, y1]: [number, number], [x2, y2]: [number, number]) => { const cx = l.x + l.w / 2, cy = l.y + l.h / 2; return cx >= Math.min(x1, x2) - 30 && cx <= Math.max(x1, x2) + 30 && cy >= Math.min(y1, y2) - 30 && cy <= Math.max(y1, y2) + 30 }
/** Где экран стоит на схеме процесса: шаг, что до него и что после. */
export function where(p: Proc | undefined, screen: string, node?: string | null) {
  if (!p) return null
  const steps = p.sheet.nodes.filter((n) => n.screens.includes(screen)), here = steps.find((n) => n.id === node) ?? steps[0]
  return here ? { here, steps, before: hop(p.sheet, here.id, -1), after: hop(p.sheet, here.id, 1) } : null
}
/** Переходы прототипа: откуда приходят на экран и куда он ведёт. */
export const into = (a: Atlas, id: string) => Object.entries(a.opens).flatMap(([from, o]) => Object.entries(o).filter(([, to]) => to === id).map(([button]) => ({ from, button })))
export const outof = (a: Atlas, id: string) => Object.entries(a.opens[id] ?? {}).map(([button, to]) => ({ button, to }))
/** Процессы экрана. */
export const homes = (a: Atlas | undefined, id: string) => a?.processes.filter((p) => p.screens.includes(id)) ?? []
/** Соседние процессы: с какими связан стрелками на общей схеме. */
export function around(a: Atlas, id: string) {
  const s = a.whole?.sheet, from = new Set<string>(), to = new Set<string>()
  if (s) { const code = new Map(s.nodes.map((n) => [n.id, n.code])); for (const e of s.edges) { const x = code.get(e.from ?? ''), y = code.get(e.to ?? ''); if (!x || !y || x === y) continue; if (y === id) from.add(x); if (x === id) to.add(y); if (e.both) { if (x === id) from.add(y); if (y === id) to.add(x) } } }
  const list = (x: Set<string>) => a.processes.filter((p) => x.has(p.id))
  return { from: list(from), to: list(to) }
}

/** События сервера. Связь оборвалась: после возврата перечитываем всё, что открыто. */
export const bus = new EventTarget()
export function useLive() {
  useEffect(() => {
    let es: EventSource, lost = false, timer = 0, want: RegExp[] = [], dead = false
    const soon = (re: RegExp) => { want.push(re); clearTimeout(timer); timer = window.setTimeout(() => { const l = want; want = []; void refresh(new RegExp(l.map((x) => x.source).join('|'))) }, 250) }
    const open = () => {
      es = new EventSource(`${base}/api/live`)
      es.onopen = () => { if (lost) { lost = false; void refresh() } bus.dispatchEvent(new CustomEvent('open')) }
      es.onerror = () => { lost = true; if (es.readyState === 2 && !dead) setTimeout(open, 5000) }
      es.onmessage = (e) => {
        const m = JSON.parse(e.data)
        bus.dispatchEvent(new CustomEvent(m.type, { detail: m }))
        if (m.type === 'event') soon(/^\/(screens|atlas|topics|mentions|issues|events|themes|plan|app|processes|me|parts|news|waits|fixes|points|codes|articles|schemes|project|people|tables|board|builds)/)
        else if (m.type === 'people') soon(/^\/(me|people|project)/)
        else if (m.type === 'draft') soon(/^\/(screens|drafts)/)
        else if (m.type === 'storage') soon(/^\/me$/)
        else if (m.type === 'fix') soon(/^\/fixes/)
        else if (m.type === 'loads') soon(/^\/loads/)
        else if (m.type === 'demo') soon(/^\/demo/)
        else if (m.type === 'providers') soon(/^\/(providers|assistant)/)
      }
    }
    open()
    return () => { dead = true; clearTimeout(timer); es.close() }
  }, [])
}
export const useTheme = () => useKeep<'light' | 'dark' | 'auto'>('theme', 'light')
export const seen = async () => { const last = peek<Me>('/me')?.last_event; if (last) { await api('POST', '/seen', { event_id: last }); const m = peek<Me>('/me'); if (m) m.seen = last; changed() } }
/** Виды обсуждений: одни и те же во вкладках и в меню. */
export const TALKS = { screens: 'Про экраны', free: 'Свободные', fixes: 'Быстрые правки', issues: 'Заявки по приложению' } as const
export type TalkKind = keyof typeof TALKS
export const talkKind = (t: any): TalkKind => (t.issue ? 'issues' : t.kind === 'theme' || isScreen(t.screen_id) || t.scheme ? 'screens' : 'free')
export const fixOpen = (f: any) => ['wait', 'work', 'sent'].includes(f.state)
/** Метка на экране: чем отметили место. */
export const SPOTS = { point: 'Точка', area: 'Область', arrow: 'Стрелка' } as const
export const spotOf = (p: any): keyof typeof SPOTS | null => (!p ? null : p.to ? 'arrow' : p.w ? 'area' : 'point')
/** Сколько открытых в каждом виде. */
export const talkCounts = (topics: any[], fixes: any[]) => { const n: Record<TalkKind, number> = { screens: 0, free: 0, fixes: fixes.filter(fixOpen).length, issues: 0 }; for (const t of topics) if (!t.closed) n[talkKind(t)]++; return n }
/** Кому предложение понравилось. Решает один человек, остальные голоса это мнение. */
export const likes = (s: Screen | undefined) => (s?.open?.votes ?? []).filter((v) => v.vote === 'yes').map((v) => v.user_id)
