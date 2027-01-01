import { Crosshair, Maximize, Minus, Plus } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Edge, Node, Sheet } from '../lib/model'
import { cn } from '../lib/util'
import { IconButton } from '../ui/kit'

const path = (l: [number, number][]) => l.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('')
const tip = (l: [number, number][]) => { const [x, y] = l.at(-1)!, [a, b] = l.at(-2) ?? [x - 1, y], n = Math.hypot(x - a, y - b) || 1, u = [(x - a) / n, (y - b) / n], s = 11; return `M${x} ${y}L${x - u[0] * s - u[1] * 5.5} ${y - u[1] * s + u[0] * 5.5}L${x - u[0] * s + u[1] * 5.5} ${y - u[1] * s - u[0] * 5.5}Z` }
/** Заливка из схемы нарисована для белого листа. В тёмной теме оставляем цвет рамкой, а фон берём свой. */
const shape: Record<string, string> = { start: 'rounded-full', end: 'rounded-full', if: '', step: 'rounded-xl', group: 'rounded-xl', process: 'rounded-xl' }

export type View = { scale: number; x: number; y: number }
/** Схема процесса: двигается пальцем и мышью, приближается колесом. Блоки обычные кнопки, их читает и клавиатура. */
export function SchemeView({ sheet, here, steps, pick, badge, layer, focus, code, still, extra, marks }: { sheet: Sheet; here?: string | null; steps?: Set<string>; pick?: (n: Node) => void; badge?: (n: Node) => number; layer?: (v: View, box: { w: number; h: number }) => ReactNode; focus?: string | null; code?: (n: Node) => string | null; still?: boolean; extra?: ReactNode; marks?: Record<string, 'new' | 'edit' | 'gone'> }) {
  const box = useRef<HTMLDivElement>(null), [v, setV] = useState<View | null>(null), [size, setSize] = useState({ w: 0, h: 0 }), now = useRef(v); now.current = v
  const fit = useCallback((id?: string | null) => {
    const r = box.current!.getBoundingClientRect(), n = id ? sheet.nodes.find((x) => x.id === id) : null
    const all = bounds(sheet)
    if (n) { const s = Math.min(1, Math.max(.55, r.width / 1100)); return setV({ scale: s, x: r.width / 2 - (n.x + n.w / 2) * s, y: r.height / 2 - (n.y + n.h / 2) * s }) }
    // на узком экране вся схема нечитаема: показываем начало в разборчивом размере
    const s = Math.min((r.width - 32) / all.w, (r.height - 84) / all.h, 1.1), k = Math.max(s, r.width < 700 ? .42 : .3)
    setV({ scale: k, x: k > s + .001 ? 16 - all.x * k : (r.width - all.w * k) / 2 - all.x * k, y: Math.max(14, (r.height - 60 - all.h * k) / 2) - all.y * k })
  }, [sheet])
  useLayoutEffect(() => { const r = box.current!, o = new ResizeObserver(() => setSize({ w: r.clientWidth, h: r.clientHeight })); o.observe(r); setSize({ w: r.clientWidth, h: r.clientHeight }); return () => o.disconnect() }, [])
  const wide = size.w > 0
  // чужая правка перечитывает схему: масштаб человека при этом не трогаем
  const same = `${sheet.title}|${sheet.w}|${sheet.h}|${sheet.nodes.length}`
  useLayoutEffect(() => { if (wide) fit(focus) }, [same, focus, wide])
  const zoom = (k: number, cx?: number, cy?: number) => { const o = now.current; if (!o) return; const r = box.current!, x = cx ?? r.clientWidth / 2, y = cy ?? r.clientHeight / 2, s = Math.min(2.5, Math.max(.15, o.scale * k)), q = s / o.scale; setV({ scale: s, x: x - (x - o.x) * q, y: y - (y - o.y) * q }) }
  useEffect(() => { const el = box.current!; const wheel = (e: WheelEvent) => { if (still) return; e.preventDefault(); const r = el.getBoundingClientRect(); if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY / 220), e.clientX - r.left, e.clientY - r.top); else setV((o) => o && { ...o, x: o.x - e.deltaX, y: o.y - e.deltaY }) }; el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel) }, [still])
  const fingers = useRef(new Map<number, [number, number]>())
  const down = (e: React.PointerEvent) => { if (still || e.button > 1) return; fingers.current.set(e.pointerId, [e.clientX, e.clientY]) }
  const moved = (e: React.PointerEvent) => {
    const f = fingers.current, a = f.get(e.pointerId); if (!a || !now.current) return
    if (f.size === 1) { const dx = e.clientX - a[0], dy = e.clientY - a[1]; if (!drag.current && Math.hypot(dx, dy) < 5) return; if (!drag.current) { drag.current = true; box.current!.setPointerCapture(e.pointerId) } setV((o) => o && { ...o, x: o.x + dx, y: o.y + dy }) }
    else { drag.current = true; const b = [...f].find(([id]) => id !== e.pointerId)![1], r = box.current!.getBoundingClientRect(), d0 = Math.hypot(a[0] - b[0], a[1] - b[1]), d1 = Math.hypot(e.clientX - b[0], e.clientY - b[1]); if (d0 > 10) zoom(d1 / d0, (e.clientX + b[0]) / 2 - r.left, (e.clientY + b[1]) / 2 - r.top) }
    f.set(e.pointerId, [e.clientX, e.clientY])
  }
  const { texts, labels } = tidy(sheet), drag = useRef(false), up = (e: React.PointerEvent) => { fingers.current.delete(e.pointerId); if (!fingers.current.size) setTimeout(() => { drag.current = false }, 0) }
  return <div ref={box} className="relative size-full touch-none overflow-hidden bg-bg select-none" onPointerDown={down} onPointerMove={moved} onPointerUp={up} onPointerCancel={up} onClickCapture={(e) => { if (drag.current) { e.preventDefault(); e.stopPropagation() } }}>
    {v && <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${v.x}px,${v.y}px) scale(${v.scale})`, width: sheet.w, height: sheet.h }}>
      <svg width={sheet.w} height={sheet.h} className="absolute inset-0 overflow-visible" aria-hidden>{sheet.edges.map((e, i) => <EdgeLine key={i} e={e} hot={!!here && (e.from === here || e.to === here)} />)}</svg>
      {texts.map((t, i) => <div key={i} className="absolute text-ink" style={{ left: t.x, top: t.y, width: t.w, fontSize: t.size, fontWeight: t.bold ? 700 : 400, lineHeight: 1.35, color: t.bold ? undefined : 'var(--c-mute)' }}>{t.text}{t.codes.map((c) => <span key={c} className="ml-2 rounded-full bg-goodbg px-2 text-[.7em] font-semibold whitespace-nowrap text-good">{c}</span>)}</div>)}
      {sheet.chips.map((c, i) => <div key={i} className="absolute grid place-items-center rounded-full border text-center text-sm" style={{ left: c.x, top: c.y, width: c.w, height: c.h, borderColor: c.stroke, background: `color-mix(in srgb, ${c.fill} var(--fill, 100%), var(--c-card))` }}>{c.text}</div>)}
      {sheet.nodes.map((n) => <Block key={n.id} n={n} on={n.id === here} part={steps?.has(n.id)} pick={pick} badge={badge?.(n) ?? 0} code={code?.(n) ?? n.code} mark={marks?.[n.id]} />)}
      {labels.map((l, i) => <span key={i} className="pointer-events-none absolute grid place-items-center rounded bg-bg/90 text-center text-ink" style={{ left: l.x, top: l.y, width: l.w, minHeight: l.h, fontSize: l.size, lineHeight: 1.25 }}>{l.text}</span>)}
    </div>}
    {v && layer?.(v, size)}
    {!still && <div className="absolute right-3 bottom-3 z-30 flex gap-1 rounded-xl border border-line bg-card p-1 shadow-two max-md:bottom-auto max-md:top-3">{extra}<IconButton label="Дальше" icon={Minus} onClick={() => zoom(1 / 1.3)} /><IconButton label="Ближе" icon={Plus} onClick={() => zoom(1.3)} /><IconButton label="Вся схема" icon={Maximize} onClick={() => fit()} />{here && <IconButton label="Где я" icon={Crosshair} onClick={() => fit(here)} />}</div>}
  </div>
}
/** Номера пометок без кода остались от рисунка: пояснений к ним нет. Код пометки поверх заголовка ставим после текста. */
const tidy = (s: Sheet) => {
  const mark = (l: Sheet['labels'][number]) => /^[НИВ]\d{1,2}$/.test(l.text), over = (t: Sheet['texts'][number], l: Sheet['labels'][number]) => mark(l) && l.x + l.w / 2 > t.x && l.x < t.x + t.w + 60 && Math.abs(l.y + l.h / 2 - t.y - t.size * .7) < t.size
  return { texts: s.texts.filter((t) => !/^\d{1,2}$/.test(t.text)).map((t) => ({ ...t, codes: s.labels.filter((l) => over(t, l)).map((l) => l.text) })), labels: s.labels.filter((l) => !s.texts.some((t) => over(t, l))) }
}
const EdgeLine = ({ e, hot }: { e: Edge; hot: boolean }) => <g stroke={hot ? 'var(--c-main)' : e.color} strokeWidth={hot ? 3 : 2} fill="none" strokeLinejoin="round">{e.lines.map((l, i) => <path key={i} d={path(l)} />)}{e.lines.length > 0 && <path d={tip(e.lines.at(-1)!)} fill={hot ? 'var(--c-main)' : e.color} stroke="none" />}{e.both && e.lines.length > 0 && <path d={tip([...e.lines[0]].reverse())} fill={e.color} stroke="none" />}</g>
const MARK = { new: ['Новое', 'bg-good'], edit: ['Изменено', 'bg-warn'], gone: ['Убрано', 'bg-bad'] } as const
function Block({ n, on, part, pick, badge, code, mark: diff }: { mark?: 'new' | 'edit' | 'gone'; n: Node; on: boolean; part?: boolean; pick?: (n: Node) => void; badge: number; code: string | null }) {
  const look = { left: n.x, top: n.y, width: n.w, height: n.h }, tint = `color-mix(in srgb, ${n.fill} var(--fill, 100%), var(--c-card))`
  const inside = n.kind === 'if'
    ? <><svg className="absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${n.w} ${n.h}`} aria-hidden><path d={`M${n.w / 2} 0L${n.w} ${n.h / 2}L${n.w / 2} ${n.h}L0 ${n.h / 2}Z`} fill={tint} stroke={on ? 'var(--c-main)' : n.stroke} strokeWidth={on ? 4 : 2} /></svg><span className="relative grid size-full place-items-center px-10 text-center text-[17px] leading-tight font-semibold">{n.title}</span></>
    : n.kind === 'start' || n.kind === 'end' ? <span className="grid size-full place-items-center text-center text-[13px] leading-tight font-semibold">{n.title.length < 3 ? '' : n.title}</span>
    : <span className={cn('flex size-full flex-col gap-1 overflow-hidden px-3.5 py-2.5 text-left', n.kind === 'group' && 'px-4 py-3')}><span className="flex items-center gap-1.5 text-[12px] font-semibold text-main2">{code}{n.tag && <span className="ml-auto rounded-full bg-card/80 px-2 text-ink">{n.tag}</span>}</span><b className={cn('leading-tight', n.kind === 'group' ? 'text-[19px]' : 'text-[17px]')}>{n.title}</b><span className={cn('leading-snug text-mute', n.kind === 'group' ? 'text-[15px]' : 'text-[14px]')}>{n.text}</span></span>
  const cls = cn('absolute text-ink', n.kind !== 'if' && 'border-2', shape[n.kind], on && 'z-10 shadow-[0_0_0_7px_color-mix(in_srgb,var(--c-main)_22%,transparent)]', part && !on && 'shadow-[0_0_0_5px_var(--c-tint)]')
  const style = n.kind === 'if' ? look : { ...look, background: tint, borderColor: on ? 'var(--c-main)' : n.stroke }
  const mark = <>{diff && <><i className={cn('absolute -inset-1.5 rounded-2xl border-[3px]', { new: 'border-good', edit: 'border-warn', gone: 'border-bad border-dashed' }[diff])} /><span className={cn('absolute -top-4 left-2 rounded-full px-2.5 text-[13px] font-semibold text-white', MARK[diff][1])}>{MARK[diff][0]}</span></>}{badge > 0 && <span className="absolute -top-3 -right-2 rounded-full bg-main px-2.5 py-0.5 text-[15px] font-bold text-white">{badge}</span>}{on && <i className="absolute -top-2 -left-2 size-4 rounded-full bg-main"><i className="absolute inset-0 animate-beat rounded-full border-2 border-main" /></i>}</>
  return pick && ['step', 'group', 'process'].includes(n.kind) ? <button type="button" className={cn(cls, 'transition-shadow hover:z-10 hover:shadow-[0_0_0_5px_var(--c-on)]')} style={style} onClick={() => pick(n)} aria-label={`${code ? `${code}. ` : ''}${n.title}${n.screens.length ? `. Экраны: ${n.screens.map((x) => `№${x}`).join(', ')}` : ''}`}>{inside}{mark}</button> : <div className={cls} style={style}>{inside}{mark}</div>
}
export const bounds = (s: Sheet) => { const l = [...s.nodes, ...s.chips], x = Math.min(...l.map((n) => n.x), ...s.texts.map((t) => t.x)), y = Math.min(...l.map((n) => n.y), ...s.texts.map((t) => t.y)); return { x, y, w: Math.max(...l.map((n) => n.x + n.w)) - x, h: Math.max(...l.map((n) => n.y + n.h)) - y } }
/** Маленькая карта: одни блоки, без текста. Синяя точка показывает место. */
export function Mini({ sheet, here, steps, pick, className }: { sheet: Sheet; here?: string | null; steps?: Set<string>; pick?: (n: Node) => void; className?: string }) {
  const b = bounds(sheet), p = 20
  return <svg viewBox={`${b.x - p} ${b.y - p} ${b.w + 2 * p} ${b.h + 2 * p}`} className={className} role="img" aria-label="Карта процесса" preserveAspectRatio="xMidYMid meet">
    {sheet.edges.map((e, i) => e.lines.map((l, k) => <path key={`${i}-${k}`} d={path(l)} fill="none" stroke="var(--c-field)" strokeWidth="5" />))}
    {sheet.nodes.map((n) => { const on = n.id === here, c = on ? 'var(--c-main)' : steps?.has(n.id) ? 'color-mix(in srgb, var(--c-main) 45%, var(--c-card))' : n.kind === 'step' || n.kind === 'group' ? '#f0d68a' : 'var(--c-field)'; return n.kind === 'if' ? <path key={n.id} d={`M${n.x + n.w / 2} ${n.y}L${n.x + n.w} ${n.y + n.h / 2}L${n.x + n.w / 2} ${n.y + n.h}L${n.x} ${n.y + n.h / 2}Z`} fill={c} /> : <rect key={n.id} x={n.x} y={n.y} width={n.w} height={n.h} rx={n.kind === 'step' || n.kind === 'group' ? 20 : n.h / 2} fill={c} onClick={pick && (() => pick(n))} className={pick && 'cursor-pointer'}><title>{n.title}</title></rect> })}
    {here && (() => { const n = sheet.nodes.find((x) => x.id === here); return n && <circle cx={n.x + n.w / 2} cy={n.y + n.h / 2} r="90" fill="none" stroke="var(--c-main)" strokeWidth="14" className="animate-beat" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} /> })()}
  </svg>
}
