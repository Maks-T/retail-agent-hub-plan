import { ArrowUpRight, Expand, Eye, EyeOff, History, Keyboard, MessageSquarePlus, Monitor, MousePointer2, RefreshCw, Shrink, Smartphone, SquareDashed, Tablet, Undo2, Zap } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, base, refresh, useData } from '../lib/api'
import { can, useMe, useName } from '../lib/model'
import { go as goTo, query, useRoute } from '../lib/router'
import { cn, useKeep, useMedia, usePhone } from '../lib/util'
import { attempt, Badge, Button, Empty, IconButton, Modal, Textarea, toast, useBusy } from '../ui/kit'
import { Board, type Face, type Pin, type Spot, type Tool, undoable, useUndo } from './board'
import { demoPort } from './demo-link'
import { Composer } from './talk'

export const DEVICES = { phone: [390, 844, 'Телефон', Smartphone], tablet: [820, 1180, 'Планшет', Tablet], desktop: [1440, 900, 'Компьютер', Monitor] } as const
export type Device = keyof typeof DEVICES
/** На каком виде поставили отметку. Без пометки: телефон. */
export const sideOf = (p: any): Device => (p?.side in DEVICES ? p.side : 'phone')
type Look = { w: number; h: number; doc: number; top: number; in: { x: number; y: number; w: number; h: number; top: number } | null }
export type At = { id: string; state: string }

/** Рамка с прототипом. Он изолирован: сообщает только экран, состояние, размеры и прокрутку. */
export function Frame({ build, at, device, onAt, children, glow, parts, box, className, demo, told }: { /** Ответы прототипа: что открыто и получилось ли открыть окно. */ told?: (d: { seen?: any; played?: boolean }) => void; build: number; at: At; device: Device; onAt?: (a: At) => void; children?: (f: { look: Look; scale: number; send: (m: object) => void }) => ReactNode; glow?: boolean; parts?: object; box?: { w: number; h: number }; className?: string; /** Данные с демо-сервера. */ demo?: boolean }) {
  const host = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null), [size, setSize] = useState(box ?? { w: 0, h: 0 }), [look, setLook] = useState<Look | null>(null), [ready, setReady] = useState(false), now = useRef(at), [theme] = useKeep<string>('proto.theme', 'light')
  // на самом телефоне прототип во всю ширину, высота какая есть
  const own = usePhone() && device === 'phone' && !box, [W, h0] = DEVICES[device], scale = !size.w ? 0 : own ? size.w / W : Math.min(1, (size.w - 8) / W, (size.h - 8) / h0), H = own && scale ? size.h / scale : h0
  const send = useCallback((m: object) => frame.current?.contentWindow?.postMessage(m, '*'), [])
  useEffect(() => { if (box) return; const r = host.current!, o = new ResizeObserver(() => setSize({ w: r.clientWidth, h: r.clientHeight })); o.observe(r); setSize({ w: r.clientWidth, h: r.clientHeight }); return () => o.disconnect() }, [box])
  const port = useRef<ReturnType<typeof demoPort> | null>(null)
  useEffect(() => { if (!demo) return; port.current = demoPort(send); return () => { port.current?.close(); port.current = null } }, [demo, send, build])
  const src = useMemo(() => { setReady(false); setLook(null); return `${base}/builds/${build}#/s/${encodeURIComponent(at.id)}?${at.state ? `state=${encodeURIComponent(at.state)}&` : ''}theme=${theme}` }, [build, theme])
  useEffect(() => {
    const said = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data !== 'object' || !e.data) return
      const d = e.data
      if (d.ready) { setReady(true); if (parts) send({ parts }); port.current?.link() }
      if (typeof d.at?.id === 'string') { const a = { id: d.at.id, state: String(d.at.state ?? '') }; const moved = a.id !== now.current.id || a.state !== now.current.state; now.current = a; if (moved) onAt?.(a) }
      const v = d.view
      if (v && [v.w, v.h, v.doc, v.top].every(Number.isFinite) && v.w > 0) setLook({ w: v.w, h: v.h, doc: v.doc, top: v.top, in: v.in && [v.in.x, v.in.y, v.in.w, v.in.h, v.in.top].every(Number.isFinite) ? v.in : null })
      if (d.demo) port.current?.said(d.demo)
      if (d.seen || typeof d.played === 'boolean') told?.(d)
    }
    addEventListener('message', said); return () => removeEventListener('message', said)
  }, [onAt, send, parts, told])
  useEffect(() => { if (ready && parts) send({ parts }) }, [parts, ready, send])
  // экран выбрали снаружи: прототип идёт туда сам, страница не перезагружается
  useEffect(() => { if (ready && (at.id !== now.current.id || (at.state && at.state !== now.current.state))) { now.current = at; send({ go: { id: at.id, state: at.state || undefined } }) } }, [at.id, at.state, ready, send])
  return <div ref={host} className={cn('relative grid size-full place-items-center overflow-hidden', className)}>{scale > 0 && <div className={cn('relative overflow-hidden border border-line bg-soft shadow-two transition-shadow', own ? 'rounded-t-2xl border-b-0' : device === 'phone' ? 'rounded-[26px]' : 'rounded-2xl', glow && 'shadow-[0_0_0_3px_var(--c-agent),0_0_50px_color-mix(in_srgb,var(--c-agent)_40%,transparent)]')} style={{ width: W * scale, height: H * scale }}>
    <iframe ref={frame} key={`${build}-${theme}`} title="Прототип" src={src} className="origin-top-left border-0" style={{ width: W, height: H, transform: `scale(${scale})` }} />
    {glow && <i className="pointer-events-none absolute inset-x-0 h-16 animate-scan bg-gradient-to-b from-transparent via-agent/25 to-transparent" />}
    {!look && <i aria-hidden className="absolute inset-0 animate-pulse bg-soft" />}
    {look && children?.({ look, scale, send })}
  </div>}</div>
}

const TOOLS: [Tool, string, any, string][] = [['pick', 'Обычный режим: нажимать и листать', MousePointer2, 'V'], ['point', 'Точка: замечание к месту', MessageSquarePlus, 'C'], ['area', 'Область: обвести место', SquareDashed, 'R'], ['arrow', 'Стрелка: показать откуда и куда', ArrowUpRight, 'A'], ['fix', 'Быстрая правка: обвести и отдать агенту', Zap, 'F']]
/** Клавиши работают, пока человек не печатает. */
export function useKeys(map: Record<string, () => void>) {
  const now = useRef(map); now.current = map
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element)?.closest?.('input,textarea,select,[contenteditable],[role=dialog]')) return; const f = now.current[e.code]; if (f) { e.preventDefault(); f() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
}
/** Панель внизу прототипа и схемы. */
export function Toolbar({ tool, setTool, hide, setHide, fix, device, setDevice, full, setFull, versions, extra, lead, marks }: { marks?: Partial<Record<Device, number>>; tool: Tool; setTool: (t: Tool) => void; hide: boolean; setHide: (v: boolean) => void; fix?: boolean; device?: Device; setDevice?: (d: Device) => void; full?: boolean; setFull?: (v: boolean) => void; versions?: () => void; extra?: ReactNode; lead?: ReactNode }) {
  const undo = useUndo(), [keys, setKeys] = useState(false), phone = usePhone(), list = TOOLS.filter(([t]) => t !== 'fix' || fix)
  useKeys({ ...Object.fromEntries(list.map(([t, , , k]) => [`Key${k}`, () => setTool(tool === t ? 'pick' : t)])), KeyO: () => setHide(!hide), KeyZ: () => undo && void attempt(undo.run), ...(setDevice ? { Digit1: () => setDevice('phone'), Digit2: () => setDevice('tablet'), Digit3: () => setDevice('desktop') } : {}), ...(setFull ? { KeyP: () => setFull(!full) } : {}), ...(versions ? { KeyH: versions } : {}) })
  const line = <i className="mx-1 w-px self-stretch bg-line" />, big = phone ? 'icon' : 'icons'
  return <div role="toolbar" aria-label="Инструменты" className="noscroll flex max-w-full items-center gap-0.5 overflow-x-auto rounded-2xl border border-line bg-card p-1.5 shadow-two">{lead}
    {list.map(([t, text, I, k]) => <IconButton key={t} label={text} keys={k} icon={I} size={big} on={tool === t} className={cn(t === 'fix' && tool !== t && 'bg-warnbg text-[#c2410c]', t === 'fix' && tool === t && 'bg-main text-white hover:bg-main')} onClick={() => setTool(tool === t ? 'pick' : t)} />)}
    {line}<IconButton label={hide ? 'Показать отметки' : 'Скрыть отметки'} keys="O" icon={hide ? EyeOff : Eye} size={big} on={hide} onClick={() => setHide(!hide)} /><IconButton label={undo ? `Отменить: ${undo.label}` : 'Отменять нечего'} keys="Z" icon={Undo2} size={big} disabled={!undo} onClick={() => undo && void attempt(undo.run)} />
    {versions && <IconButton label="Прежние версии прототипа" keys="H" icon={History} size={big} onClick={versions} />}
    {setDevice && <>{line}{(Object.keys(DEVICES) as Device[]).map((d, i) => <span key={d} className="relative"><IconButton label={`${DEVICES[d][2]}${marks?.[d] ? `, отметок: ${marks[d]}` : ''}`} keys={String(i + 1)} icon={DEVICES[d][3]} size={big} on={device === d} onClick={() => setDevice(d)} />{!!marks?.[d] && device !== d && <i aria-hidden className="pointer-events-none absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-main px-1 text-[10px] font-bold text-white not-italic">{marks[d]}</i>}</span>)}</>}
    {(setFull || !phone) && line}{setFull && <IconButton label={full ? 'Показать всё' : 'Только прототип'} keys="P" icon={full ? Shrink : Expand} size={big} on={full} onClick={() => setFull(!full)} />}{extra}
    {!phone && <IconButton label="Горячие клавиши" icon={Keyboard} onClick={() => setKeys(true)} />}
    <Modal open={keys} close={() => setKeys(false)} title="Горячие клавиши"><dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">{[...list.map(([, t, , k]) => [k, t]), ['O', 'Скрыть или показать отметки'], ['Z', 'Отменить последнее'], ...(setDevice ? [['1 2 3', 'Телефон, планшет, компьютер']] : []), ...(setFull ? [['P', 'Только прототип']] : []), ...(versions ? [['H', 'Прежние версии']] : []), ['Ctrl K', 'Найти что угодно'], ['Ctrl B', 'Свернуть меню'], ['Esc', 'Отменить отметку']].map(([k, t]) => <div key={t} className="contents"><dt><kbd className="rounded-md border border-line bg-soft px-2 py-0.5 font-sans text-[13px] font-semibold">{k}</kbd></dt><dd className="m-0">{t}</dd></div>)}</dl></Modal>
  </div>
}

/** Показать отметку на экране. Прототипа на странице нет: false, тогда идём по ссылке. */
export const showMark = (id: number) => !dispatchEvent(new CustomEvent('mark-show', { detail: id, cancelable: true }))
/** На телефоне карточка закрывает экран: показали отметку, карточку убираем. Вернёт true, если она только что убрана. */
export function useMarkShown(hide: () => void) {
  const at = useRef(0)
  useEffect(() => { const f = () => { at.current = Date.now(); hide() }; addEventListener('mark-show', f); return () => removeEventListener('mark-show', f) })
  return () => Date.now() - at.current < 600
}
type Seen = { id: number; y: number; n: number; go: At | null; view?: PlaceView }
type PlaceView = { layer: string; sign: string; steps: { t: string; n: number }[] }
/** Возвращает экран в начало, открывает окно, которое было под отметкой, и прокручивает к ней. Рамка при этом не перезагружается. */
function Reveal({ seen, send, played, alone }: { alone: boolean; seen: Seen; send: (m: object) => void; played: boolean | null }) {
  useEffect(() => { if (seen.go) send({ go: { id: seen.go.id, state: seen.go.state || undefined } }); if (seen.view) send({ play: { ...seen.view, free: alone } }); const t = setTimeout(() => send({ show: { y: seen.y } }), 350); return () => clearTimeout(t) }, [])
  useEffect(() => { if (played !== null) send({ show: { y: seen.y } }) }, [played])
  return null
}
/** Запоминает, что экран это страница: шторка на ней открылась потом. Экран, который сам шторка, сюда не попадает. */
function Plain({ on, set }: { on: boolean; set: () => void }) {
  useEffect(() => { if (!on) return; const t = setTimeout(set, 500); return () => clearTimeout(t) }, [on])
  return null
}
/** Место прототипа в точки рамки и обратно. В шторке y считаем от её верха: 10 + пиксели / 1000. plain: отметки страницы открытая шторка закрывает. */
export const overFrame = (look: Look, k: number, send: (m: object) => void, plain = false): Face => ({
  to: (x, y) => { const q = look.in, sy = y * look.doc - look.top; if (plain && q && y < 10 && x * look.w >= q.x && x * look.w <= q.x + q.w && sy >= q.y && sy <= q.y + q.h) return null; const py = y >= 10 ? (look.in ? look.in.y - look.in.top + (y - 10) * 1000 : null) : y * look.doc - look.top; return py === null || py < -20 || py > look.h + 20 ? null : [x * look.w * k, py * k] },
  from: (a, b) => { const x = a / k, y = b / k, q = look.in, own = q && x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h; return [Math.min(1, Math.max(0, x / look.w)), own ? 10 + Math.max(0, y - q.y + q.top) / 1000 : Math.min(1, Math.max(0, (y + look.top) / look.doc))] },
  size: (p) => [(p.w ?? 0) * look.w * k, (p.h ?? 0) * (p.y >= 10 ? 1000 : look.doc) * k],
  wheel: (_, dy) => send({ scroll: dy }),
})

/** Что скрыто и что «позже»: свой состав, а по ссылке предложенный. */
export function usePartStates() {
  const d = useData<any>('/parts').data, { q } = useRoute(), set = q.get('set')
  return useMemo(() => { const s = set ? d?.sets.find((x: any) => String(x.id) === set)?.states : null, out = { screens: {} as Record<string, string>, blocks: {} as Record<string, string> }; for (const p of d?.parts ?? []) { const v = s?.[p.id] ?? p.mine; if (v === 'on') continue; for (const x of p.screens) out.screens[x] = v; for (const b of p.blocks) out.blocks[b] = v } return out }, [d, set])
}
export function useBuild() {
  const info = useData<any>('/app').data, me = useMe()!.me, [busy, run] = useBusy(), mayBuild = me.canDev || can(me, 'decide')
  const make = () => run(async () => { await api('POST', '/builds', { quiet: true }); await refresh(/^\/(app|builds)/) })
  const tried = useRef(false)
  // сборка устарела: тот, кто может, обновляет её сам, остальные видят прежнюю
  useEffect(() => { if (info?.ready && mayBuild && !tried.current && (info.stale || !info.build)) { tried.current = true; void make() } }, [info])
  return { info, build: info?.build?.n as number | undefined, busy, make, mayBuild }
}

/** Прототип целиком: рамка, отметки, инструменты. */
export function Stage({ at, onAt, left, right, full, setFull, force, glow, top, note, lead, onRoom }: { at: At; onAt: (a: At) => void; left?: ReactNode; right?: ReactNode; full?: boolean; setFull?: (v: boolean) => void; force?: number | null; glow?: boolean; top?: ReactNode; note?: number | null; lead?: ReactNode; onRoom?: (v: boolean) => void }) {
  const b = useBuild(), me = useMe()!.me, name = useName(), phone = usePhone(), [room, setRoom] = useState(false), box = useRef<HTMLDivElement>(null), [device, setDevice] = useKeep<Device>('device', 'phone'), [hide, setHide] = useKeep('marks.hide', false), [tool, setTool] = useState<Tool>('pick'), [draft, setDraft] = useState<(Spot & { tool: Tool }) | null>(null), [vers, setVers] = useState(false), [seen, setSeen] = useState<Seen | null>(null), [played, setPlayed] = useState<boolean | null>(null), wire = useRef<((m: object) => void) | null>(null), under = useRef<PlaceView | null>(null), back = useRef<number | null>(null), [clean, setClean] = useState(false), alone = clean || !!force, [flash, setFlash] = useState<number | null>(null), [plain, setPlain] = useState(false)
  const parts = usePartStates()
  // хватает ли места по бокам рамки: меню и ТЗ могут быть открыты или свёрнуты
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => { const v = el.clientWidth >= 640; setRoom(v); onRoom?.(v) }); o.observe(el); return () => o.disconnect() }, [!!b.info && !!(force ?? b.build)])
  const s = useData<any>(at.id ? `/screens/${encodeURIComponent(at.id)}` : null).data, build = force ?? b.build
  useEffect(() => { setDraft(null); setPlain(false) }, [at.id, at.state])
  // отметка стоит на своём виде: на другой ширине место было бы чужим. Открыли обсуждение: включаем вид, где его поставили
  const all: any[] = (s?.notes ?? []).filter((n: any) => !n.parent_id && n.place && (!n.place.state || n.place.state === at.state) && (!n.resolved_at || n.id === note)), marks: Partial<Record<Device, number>> = {}, turned = useRef<number | null>(null)
  for (const n of all) marks[sideOf(n.place)] = (marks[sideOf(n.place)] ?? 0) + 1
  useEffect(() => { if (!note) { turned.current = null; return } const n = s?.notes.find((x: any) => x.id === note), root = n?.parent_id ? s.notes.find((x: any) => x.id === n.parent_id) : n; if (!root || turned.current === note) return; turned.current = note; if (root.place) setDevice(sideOf(root.place)) }, [note, s])
  // «Показать на экране»: тот же вид и состояние, рамка открывается заново без лишних шторок
  useEffect(() => {
    const show = (e: Event) => {
      const id = (e as CustomEvent).detail as number, n = s?.notes.find((x: any) => x.id === id)
      if (!n?.place || !build) return
      e.preventDefault(); setHide(false); setTool('pick'); setDevice(sideOf(n.place)); setPlayed(null); setFlash(id)
      // экран переделали: место верно только на той версии, где отметку ставили
      const old = n.moved ? n.place.build as number : null, go = { id: at.id, state: n.place.state || at.state }
      back.current = old ? id : null
      if (go.state !== at.state) onAt(go)
      if (note !== id || old !== (force ?? null)) query({ note: String(id), build: old ? String(old) : null })
      setSeen((x) => ({ id, y: n.place.y, n: (x?.n ?? 0) + 1, go, view: n.place.view }))
    }
    addEventListener('mark-show', show); return () => removeEventListener('mark-show', show)
  })
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 3500); return () => clearTimeout(t) }, [flash, seen?.n])
  useEffect(() => { setSeen((x) => (x && note !== x.id ? null : x)); if (back.current && note !== back.current) { back.current = null; query({ build: null }) } }, [note])
  const told = useCallback((d: any) => { if (d.seen) under.current = d.seen; if (typeof d.played === 'boolean') setPlayed(d.played) }, [])
  // в общем магазине уже другое состояние, и нужной кнопки нет: открываем прототип со своими данными и проходим шаги с начала
  useEffect(() => { if (played === false && seen?.view?.steps.length && !alone) { setClean(true); setPlayed(null); setSeen({ ...seen, n: seen.n + 1 }) } }, [played])
  useEffect(() => { if (!seen) setClean(false) }, [seen])
  const put = (d: (Spot & { tool: Tool }) | null) => { if (d) { under.current = null; wire.current?.({ ask: 'view' }) } setDraft(d) }
  const mine = s?.notes.find((n: any) => n.id === note), root = mine?.parent_id ? s.notes.find((n: any) => n.id === mine.parent_id) : mine
  const pins: Pin[] = all.filter((n) => sideOf(n.place) === device && (!force || n.place.build === force)).map((n: any) => ({ old: !!n.moved && !force, layer: n.place.view?.layer, id: n.id, text: n.text || 'Файл', author: name(n.author), done: !!n.resolved_at, mine: me.canVote || n.author === me.id, kind: n.mark?.kind, ...n.place }))
  const place = (d: Spot) => ({ build, state: at.state, x: d.x, y: d.y, ...(d.w ? { w: d.w, h: d.h } : {}), ...(d.to ? { to: d.to } : {}), side: device, ...(under.current ? { view: under.current } : {}) })
  const save = async (text: string, files: any[]) => { const r = await api('POST', `/screens/${encodeURIComponent(at.id)}/notes`, { text, files: files.map((f) => f.sha), place: place(draft!) }); setDraft(null); setTool('pick'); undoable('отметку', async () => { await api('DELETE', `/notes/${r.note_id}`); await refresh() }); await refresh(); query({ panel: 'talk', note: String(r.note_id) }) }
  const fix = async (text: string, files: any[]) => { const r = await api('POST', '/fixes', { screen_id: at.id, text, files: files.map((f: any) => f.sha), place: place(draft!) }); setDraft(null); setTool('pick'); try { sessionStorage.setItem(`v2.fix.${r.id}`, r.url) } catch {} await refresh(); goTo(`/fix/${r.id}`) }
  const move = (p: Pin, to: Spot) => attempt(async () => { const was = s.notes.find((n: any) => n.id === p.id).place, put = async (x: Spot) => { await api('PATCH', `/notes/${p.id}`, { place: { build: was.build, state: was.state, side: was.side ?? 'phone', x: Math.min(1, Math.max(0, x.x)), y: Math.max(0, x.y), ...(p.w ? { w: p.w, h: p.h } : {}), ...(x.to ? { to: { x: Math.min(1, Math.max(0, x.to.x)), y: Math.max(0, x.to.y) } } : {}) } }); await refresh() }; await put(to); undoable('перенос отметки', () => put(was)) })
  const form = draft && (draft.tool === 'fix' ? <><b className="mb-2 block">Что изменить?</b><Composer id={`fix${at.id}`} auto rows={3} label="Решено, агенту" icon={Zap} place="Коротко: что должно стать" cancel={() => { setDraft(null); setTool('pick') }} send={fix} /></> : <><b className="mb-2 block">{draft.to ? 'Что здесь должно происходить?' : 'Что не так с этим местом?'}</b><Composer id={`mark${at.id}`} auto label="Отправить" cancel={() => { setDraft(null); setTool('pick') }} send={save} /></>)
  if (!b.info) return <div className="size-full animate-pulse bg-stage" />
  if (!build) return <div className="grid size-full place-items-center bg-stage"><Empty icon={Smartphone} title={b.busy ? 'Собираем прототип' : b.info.missing.length === b.info.screens.length ? 'Прототипа пока нет' : b.info.ready ? 'Прототип ещё не собран' : 'Служба сборки не отвечает'} text={b.busy ? 'Обычно это несколько секунд' : b.info.missing.length === b.info.screens.length ? 'Экраны появятся здесь, когда агент пришлёт первый. Схемы и обсуждения работают и без него.' : b.info.ready ? undefined : 'Схемы, ТЗ и обсуждения работают. Архитектору: проверьте службу plan-build на сервере.'}>{b.info.ready && b.mayBuild && <Button look="main" icon={RefreshCw} busy={b.busy} onClick={b.make}>Собрать</Button>}</Empty></div>
  return <div ref={box} className="relative flex size-full min-h-0 flex-col bg-stage">{top}
    <div className="flex min-h-0 flex-1">
      {room && device === 'phone' && left && !full && <div className="flex min-w-[124px] flex-1 flex-col items-end gap-2 overflow-auto px-3 py-4 text-right">{left}</div>}
      <div className={cn('min-w-0 px-2 pt-3 max-md:px-0 max-md:pt-0', room && device === 'phone' && (left || right) && !full ? 'w-[380px] shrink-0' : 'flex-1')}><Frame key={clean ? `clean${seen?.n ?? 0}` : 'demo'} told={told} build={build} at={at} device={device} onAt={onAt} glow={glow} parts={parts} demo={!alone}>{({ look, scale, send }) => { wire.current = send; return <><Plain on={!look.in} set={() => setPlain(true)} />{seen && <Reveal key={seen.n} seen={seen} send={send} played={played} alone={alone} />}<Board face={overFrame(look, scale, send, plain)} flash={flash} pins={pins} tool={tool} setTool={setTool} draft={draft} setDraft={put} open={note ?? null} pick={(id) => query({ panel: 'talk', note: String(id) })} move={move} form={form} hidden={hide} /></> }}</Frame></div>
      {room && device === 'phone' && right && !full && <div className="flex min-w-[124px] flex-1 flex-col items-start gap-2 overflow-auto px-3 py-4">{right}</div>}
    </div>
    <div className="grid shrink-0 justify-items-center gap-1.5 px-2 py-2.5 max-md:py-1.5">{root?.place && root.moved && (force ? force === root.place.build : true) && <p role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-line bg-card px-3 py-1.5 text-center text-[13px] shadow-two">{force ? <>Версия от {new Date(root.moved.at).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}: так было, когда ставили отметку {root.id}<button type="button" className="font-semibold text-main2" onClick={() => { back.current = null; query({ build: null }) }}>Как сейчас</button></> : <>Экран с тех пор изменили, отметка {root.id} может стоять не там<button type="button" className="font-semibold text-main2" onClick={() => showMark(root.id)}>Как было тогда</button></>}</p>}{seen && played === false && alone && seen.view?.layer && <p role="status" className="rounded-lg bg-warnbg px-3 py-1.5 text-[13px] text-warn">Отметка в окне «{seen.view.layer}». Откройте его сами: по шагам оно не открылось</p>}{tool !== 'pick' && !draft && <p role="status" className="rounded-lg bg-[#0b1930] px-3 py-1.5 text-[13px] text-white">{tool === 'point' ? 'Нажмите на место' : tool === 'arrow' ? 'Проведите стрелку' : 'Обведите место на экране'}. Esc: отмена</p>}
      <Toolbar lead={lead} tool={tool} setTool={(t) => { setDraft(null); setTool(t) }} hide={hide} setHide={setHide} fix={can(me, 'fix')} device={device} setDevice={setDevice} marks={marks} full={full} setFull={phone ? undefined : setFull} versions={() => setVers(true)} /></div>
    {b.info.stale && !b.busy && !force && <div className="absolute top-2 left-1/2 -translate-x-1/2"><Badge tone="warn">Есть новые правки{b.mayBuild && <button type="button" className="ml-1 underline" onClick={b.make}>Собрать</button>}</Badge></div>}
    {b.busy && <div className="absolute top-2 left-1/2 -translate-x-1/2"><Badge tone="main"><RefreshCw className="animate-spin1" />Собираем свежую версию</Badge></div>}
    {vers && <Versions close={() => setVers(false)} now={build} />}
  </div>
}
/** Прежние сборки: открыть и посмотреть, что было. */
function Versions({ close, now }: { close: () => void; now: number }) {
  const d = useData<any>('/builds').data, name = useName(), old = useData<any[]>('/prototype').data ?? []
  return <Modal open close={close} title="Версии прототипа" text="Можно открыть любую и сравнить. На решения это не влияет.">{(d?.list ?? []).slice(0, 30).map((x: any) => <button key={x.n} type="button" onClick={() => { query({ build: x.n === d.last?.n ? null : String(x.n) }); close() }} className={cn('flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-left hover:bg-soft', x.n === now && 'border-main bg-tint')}><b>{x.n}</b><span className="flex-1 text-sm">{new Date(x.at).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}<small className="block text-mute">{name(x.author)}{x.screen ? `, с предложением №${x.screen}` : ''}</small></span>{x.n === d.last?.n && <Badge tone="good">последняя</Badge>}</button>)}{old.length > 0 && <a className="text-sm font-semibold text-main2" href={`${base}/files/${old[0].sha}`} target="_blank" rel="noopener">Открыть старый прототип, версия {old[0].n}</a>}</Modal>
}
export { toast, Textarea }
