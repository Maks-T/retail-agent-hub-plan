import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cn } from '../lib/util'

/** Отметки поверх прототипа и схемы. Что под слоем, знает face: переводит свои координаты в точки слоя и обратно. */
export type XY = { x: number; y: number }
export type Spot = XY & { w?: number | null; h?: number | null; to?: XY | null }
export type Pin = Spot & { /** Экран с тех пор изменили. */ old?: boolean; /** Окно, где стоит отметка. */ layer?: string; id: number; text: string; author: string; done: boolean; mine: boolean; kind?: string | null }
export type Face = { to: (x: number, y: number) => [number, number] | null; from: (px: number, py: number) => [number, number]; size: (p: Spot) => [number, number]; wheel?: (dx: number, dy: number) => void }
export type Tool = 'pick' | 'point' | 'area' | 'arrow' | 'fix'

const arrow = ([x, y]: number[], [a, b]: number[]) => { const n = Math.hypot(a - x, b - y) || 1, u = [(a - x) / n, (b - y) / n], s = 12, w = 6; return `M${x} ${y}L${a} ${b}M${a - u[0] * s - u[1] * w} ${b - u[1] * s + u[0] * w}L${a} ${b}L${a - u[0] * s + u[1] * w} ${b - u[1] * s - u[0] * w}` }

const pale = (c: string) => `color-mix(in srgb, ${c} 9%, transparent)`
/** Цвет отметки один и на экране, и в обсуждении. */
export const pinColor = (p: { done?: boolean; kind?: string | null }) => (p.done ? '#64748b' : p.kind === 'ask' ? '#b45309' : p.kind === 'fix' ? '#c0262d' : 'var(--c-main)')
export function Board({ face, pins, tool, setTool, draft, setDraft, open, pick, move, form, hidden, flash }: { /** Номер отметки, которую только что показали. */ flash?: number | null; face: Face; pins: Pin[]; tool: Tool; setTool: (t: Tool) => void; draft: (Spot & { tool: Tool }) | null; setDraft: (d: (Spot & { tool: Tool }) | null) => void; open: number | null; pick: (id: number) => void; move?: (p: Pin, to: Spot) => void; form: ReactNode; hidden?: boolean }) {
  const layer = useRef<HTMLDivElement>(null), [drag, setDrag] = useState<[number, number, number, number] | null>(null), [held, setHeld] = useState<{ id: number; dx: number; dy: number } | null>(null), [hint, setHint] = useState<Pin | null>(null)
  const draw = tool !== 'pick' && !draft
  const at = (e: { clientX: number; clientY: number }): [number, number] => { const r = layer.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const end = () => {
    if (!drag) return
    const [a, b, c, d] = drag, far = Math.hypot(c - a, d - b)
    setDrag(null)
    if ((tool === 'area' || tool === 'fix') && far < 8) { if (tool === 'fix') { const [x, y] = face.from(a, b); setDraft({ x, y, tool }) } return }
    if (tool === 'arrow') { if (far < 12) return; const [x, y] = face.from(a, b), [x2, y2] = face.from(c, d); return setDraft({ x, y, to: { x: x2, y: y2 }, tool }) }
    if (tool === 'point') { const [x, y] = face.from(a, b); return setDraft({ x, y, tool }) }
    const [x, y] = face.from(Math.min(a, c), Math.min(b, d)), [x2, y2] = face.from(Math.max(a, c), Math.max(b, d))
    setDraft({ x, y, w: Math.max(.01, x2 - x), h: Math.max(.002, y2 - y), tool })
  }
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && (draft || tool !== 'pick') && !(e.target as Element)?.closest?.('[role=dialog]')) { setDraft(null); setTool('pick') } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) })
  const box = (p: Spot) => { const a = face.to(p.x, p.y); if (!a) return null; const [w, h] = face.size(p); return { left: a[0], top: a[1], width: w, height: h } }
  const color = pinColor
  const line = (p: Spot, key: string, c: string, on: boolean) => { const a = face.to(p.x, p.y), b = p.to && face.to(p.to.x, p.to.y); return a && b ? <path key={key} d={arrow(a, b)} fill="none" stroke={c} strokeWidth={on ? 4 : 3} strokeLinecap="round" strokeLinejoin="round" /> : null }
  return <div ref={layer} className={cn('absolute inset-0 overflow-hidden', draw ? 'z-20 cursor-crosshair touch-none bg-main/5' : 'pointer-events-none z-10')}
    onPointerDown={(e) => { if (!draw || e.button) return; e.preventDefault(); e.stopPropagation(); layer.current!.setPointerCapture(e.pointerId); const [x, y] = at(e); setDrag([x, y, x, y]) }}
    onPointerMove={(e) => { if (drag) { const [x, y] = at(e); setDrag([drag[0], drag[1], x, y]) } }} onPointerUp={end} onPointerCancel={() => setDrag(null)}
    onWheel={(e) => draw && face.wheel?.(e.deltaX, e.deltaY)}>
    {!hidden && <>
      <svg className="pointer-events-none absolute inset-0 size-full">{pins.map((p) => p.to && line(p, String(p.id), color(p), open === p.id))}</svg>
      {pins.map((p) => { if (!p.w) return null; const b = box(p); return b && <span key={`a${p.id}`} className={cn('pointer-events-none absolute rounded-lg border-2', open === p.id && 'border-[3px]')} style={{ ...b, borderColor: color(p), background: pale(color(p)) }} /> })}
      {pins.map((p) => { const a = face.to(p.x + (p.w ?? 0), p.y); if (!a) return null; const off = held?.id === p.id ? held : null
        return <button key={p.id} type="button" aria-label={`Отметка ${p.id}: ${p.text.slice(0, 80)}`} aria-pressed={open === p.id} style={{ left: a[0] + (off?.dx ?? 0), top: a[1] + (off?.dy ?? 0), background: color(p) }} className={cn('pointer-events-auto absolute z-10 grid size-7 -translate-1/2 touch-none place-items-center rounded-full rounded-bl-sm text-[11px] font-bold text-white shadow-two ring-2 ring-white transition-transform', open === p.id && 'z-20 scale-120', p.old && open !== p.id && 'opacity-55')}
          onPointerEnter={() => setHint(p)} onPointerLeave={() => setHint(null)} onFocus={() => setHint(p)} onBlur={() => setHint(null)}
          onPointerDown={(e) => { if (!move || !p.mine || e.button) return; const sx = e.clientX, sy = e.clientY, el = e.currentTarget; el.setPointerCapture(e.pointerId); let far = false
            const go = (x: PointerEvent) => { if (!far && Math.hypot(x.clientX - sx, x.clientY - sy) < 6) return; far = true; setHint(null); setHeld({ id: p.id, dx: x.clientX - sx, dy: x.clientY - sy }) }
            const up = (x: PointerEvent) => { el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); setHeld(null); if (!far || x.type === 'pointercancel') return; const o = face.to(p.x, p.y)!, [nx, ny] = face.from(o[0] + x.clientX - sx, o[1] + x.clientY - sy); move(p, { ...p, x: nx, y: ny, to: p.to ? { x: p.to.x + nx - p.x, y: p.to.y + ny - p.y } : p.to }) }
            el.addEventListener('pointermove', go); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up) }}
          onClick={() => pick(p.id)}>{flash === p.id && <i aria-hidden className="pointer-events-none absolute inset-0 animate-ping rounded-full" style={{ background: color(p) }} />}<span className="relative">{p.id}</span></button> })}
      {hint && !held && (() => { const a = face.to(hint.x + (hint.w ?? 0), hint.y); return a && <span className="pointer-events-none absolute z-30 max-w-64 rounded-lg bg-[#0b1930] px-2.5 py-1.5 text-[13px] text-white shadow-two" style={{ left: Math.max(8, a[0] - 60), top: a[1] + 20 }}><b>{hint.author}.</b> {hint.text.slice(0, 120)}{hint.layer && <small className="block opacity-80">Окно «{hint.layer}»</small>}{hint.old && <small className="block opacity-80">Экран с тех пор изменили</small>}</span> })()}
    </>}
    {draft && (() => { const c = draft.tool === 'fix' ? '#d6336c' : 'var(--c-main)'; if (draft.to) return <svg className="absolute inset-0 size-full">{line(draft, 'd', c, true)}</svg>; if (draft.w) { const b = box(draft); return b && <span className="absolute rounded-lg border-[3px]" style={{ ...b, borderColor: c, background: pale(c) }} /> } const a = face.to(draft.x, draft.y); return a && <span className="absolute size-7 -translate-1/2 rounded-full rounded-bl-sm ring-2 ring-white" style={{ left: a[0], top: a[1], background: c }} /> })()}
    {drag && (tool === 'arrow' ? <svg className="absolute inset-0 size-full"><path d={arrow([drag[0], drag[1]], [drag[2], drag[3]])} fill="none" stroke="var(--c-main)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" /></svg> : tool !== 'point' && <span className="absolute rounded-lg border-[3px]" style={{ left: Math.min(drag[0], drag[2]), top: Math.min(drag[1], drag[3]), width: Math.abs(drag[2] - drag[0]), height: Math.abs(drag[3] - drag[1]), borderColor: tool === 'fix' ? '#d6336c' : 'var(--c-main)', background: tool === 'fix' ? '#d6336c1a' : 'color-mix(in srgb, var(--c-main) 10%, transparent)' }} />)}
    {draft && <Near layer={layer} at={() => { const a = face.to(draft.x + (draft.w ?? 0), draft.y) ?? [0, 0]; return a }}>{form}</Near>}
  </div>
}
/** Окно у отметки: держится внутри видимой части, на телефоне прижато к низу. */
function Near({ layer, at, children }: { layer: React.RefObject<HTMLDivElement | null>; at: () => [number, number]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), [pos, set] = useState<[number, number] | null>(null), a = at()
  useLayoutEffect(() => { const r = layer.current!.getBoundingClientRect(), b = ref.current!.getBoundingClientRect(); set([Math.min(innerWidth - b.width - 12, Math.max(12, r.left + a[0] + 14)), Math.min(innerHeight - b.height - 90, Math.max(12, r.top + a[1] + 6))]) }, [Math.round(a[0]), Math.round(a[1])])
  return <div ref={ref} role="group" aria-label="Новая отметка" className="pointer-events-auto fixed z-40 w-[330px] max-w-[calc(100vw-24px)] rounded-2xl border border-line bg-card p-3.5 text-ink shadow-three animate-in max-md:!inset-x-3 max-md:!top-auto max-md:!bottom-20 max-md:w-auto" style={pos ? { left: pos[0], top: pos[1] } : { visibility: 'hidden' }} onPointerDown={(e) => e.stopPropagation()}>{children}</div>
}

/** Отмена последнего: вернуть удалённое, убрать поставленное, поставить на прежнее место. */
type Undo = { label: string; run: () => Promise<unknown> }
let stack: Undo[] = []
const watch = new Set<() => void>()
export const undoable = (label: string, run: Undo['run']) => { stack = [...stack.slice(-19), { label, run }]; watch.forEach((f) => f()) }
export const useUndo = () => { const s = useSyncExternalStore((f) => { watch.add(f); return () => { watch.delete(f) } }, () => stack), last = s.at(-1); return last ? { label: last.label, run: async () => { stack = stack.slice(0, -1); watch.forEach((f) => f()); await last.run() } } : null }
