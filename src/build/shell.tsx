import React, { Component, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

/** Оболочка собранного прототипа: переходы, состояния, страница «ещё не готов». Кусочки знают только свои кнопки. */
type Screen = { title: string; accepted: boolean; states: Record<string, string>; opens: Record<string, string>; view: React.ComponentType<any> | null; broken?: string }
type Place = { id: string; state: string }
type Input = { screens: Record<string, Screen>; order: string[]; titles: Record<string, string>; app: Record<string, any>; data: Record<string, any>; build: string }

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const css = { soon: { position: 'fixed', top: 6, left: '50%', transform: 'translateX(-50%)', zIndex: 2147482500, padding: '3px 12px', borderRadius: 99, background: '#855000', color: '#fff', font: '600 12px/1.5 system-ui, sans-serif', pointerEvents: 'none' }, box: { minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, textAlign: 'center', font: '16px/1.5 system-ui, sans-serif', boxSizing: 'border-box' }, btn: { minHeight: 48, padding: '0 24px', borderRadius: 12, border: '1px solid currentColor', background: 'none', color: 'inherit', font: 'inherit' }, mark: { position: 'fixed', left: 8, bottom: 8, zIndex: 2147483000, padding: '2px 8px', borderRadius: 8, background: '#8a5a00', color: '#fff', font: '12px/1.5 system-ui, sans-serif', pointerEvents: 'none' }, pin: { position: 'absolute', zIndex: 2147482000, width: 28, height: 28, borderRadius: 14, boxSizing: 'border-box', border: '4px solid #d6336c', background: 'rgba(214,51,108,.25)', pointerEvents: 'none' }, veil: { position: 'fixed', inset: 0, zIndex: 2147482500, cursor: 'crosshair', touchAction: 'none', background: 'rgba(0,0,0,.08)' } } as const

function Stub({ text, more, back }: { text: string; more?: string; back?: () => void }) {
  return <div style={css.box}><b>{text}</b>{more && <span>{more}</span>}{back && <button style={css.btn} onClick={back}>Назад</button>}</div>
}
class Guard extends Component<{ id: string; back?: () => void; children: React.ReactNode }, { error: string | null }> {
  state = { error: null as string | null }
  static getDerivedStateFromError(e: unknown) {
    return { error: String((e as Error)?.message ?? e) }
  }
  render() {
    return this.state.error === null ? this.props.children : <Stub text={`Экран №${this.props.id} сломался`} more={this.state.error} back={this.props.back} />
  }
}

/** Открытая шторка или другая часть со своей прокруткой. Место в ней считаем от её верха: 10 + пиксели / 1000. */
const over = (el: Element | null): boolean => !!el && el !== document.body && (getComputedStyle(el).position === 'fixed' || over(el.parentElement))
const inner = () => {
  let hit: HTMLElement | null = null
  for (const el of document.querySelectorAll<HTMLElement>('body *')) if (el.clientHeight > 120 && /auto|scroll/.test(getComputedStyle(el).overflowY) && (el.scrollHeight > el.clientHeight + 4 || over(el))) hit = el
  return hit
}

/** Имя кнопки так, как его видит человек. Числа меняются, поэтому для сравнения их убираем. */
const PRESS = 'button, a[href], [role=button], [role=tab], [role=switch]'
const named = (el: Element) => (el.getAttribute('aria-label') || (el as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80)
/** Такое меняет данные магазина: сами эти кнопки не нажимаем. */
const DEED = /^(удалить|оплатить|провести|завершить|списать|вернуть|отправить|сохранить|добавить в|очистить|убрать|подтвердить|выдать|отменить|принять заказ|закрыть смену)/i
const buttons = () => [...document.querySelectorAll<HTMLElement>(PRESS)].filter((el) => el.getClientRects().length > 0)
const sign = () => { let h = 5381; for (const c of buttons().map((b) => named(b).replace(/\d+/g, '')).join('|')) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36) }
const same = (t: string, n: number) => { const l = buttons().filter((b) => named(b) === t); return l[n] ?? l[0] ?? null }
/** Заголовок верхнего окна или самой страницы. */
const layer = () => { const p = inner(), box = p && over(p) ? (p.closest('[role=dialog], dialog') ?? p.parentElement ?? p) : document; return ([...box.querySelectorAll('h1, h2')].map((h) => (h as HTMLElement).innerText.trim()).find(Boolean) ?? '').slice(0, 120) }

export function start({ screens, order, titles, app, data, build }: Input) {
  const first = has(screens, String(app.start)) ? String(app.start) : (order.find((id) => screens[id].view) ?? order[0] ?? '')
  const place = (id: string, state?: string | null): Place => {
    const states = has(screens, id) ? Object.keys(screens[id].states) : []
    return { id, state: state && states.includes(state) ? state : (states[0] ?? '') }
  }
  /** #/s/34?state=deposit. bare убирает метку: так делают снимки. */
  const read = () => {
    const m = decodeURI(location.hash).match(/^#\/s\/([^?/]+)(?:\?(.*))?$/)
    const q = new URLSearchParams(m?.[2])
    return { at: place(m?.[1] ?? first, q.get('state')), bare: q.has('bare'), theme: q.get('theme') }
  }
  const open = read()
  if (open.theme === 'dark' || open.theme === 'light') { document.documentElement.dataset.theme = open.theme; document.documentElement.style.colorScheme = open.theme }
  const frame = window.parent === window ? null : window.parent
  const tell = (m: object) => frame?.postMessage({ proto: build, ...m }, '*')

  // платформа рисует отметки поверх рамки сама, для этого ей нужны только размеры и прокрутка
  let linked = false
  /** Что человек нажимал на этом экране: по этому следу отметка откроет то же окно. */
  let trail: { t: string; n: number }[] = []
  if (frame) addEventListener('click', (e) => { const b = e.isTrusted && (e.target as Element)?.closest?.(PRESS), t = b && named(b); if (b && t) trail = [...trail, { t, n: Math.max(0, buttons().filter((x) => named(x) === t).indexOf(b as HTMLElement)) }].slice(-20) }, true)
  let part: HTMLElement | null = null, wait = 0, last = ''
  const look = (find?: boolean) => {
    if (!frame) return
    if (find) part = inner()
    cancelAnimationFrame(wait)
    wait = requestAnimationFrame(() => {
      const r = part?.isConnected ? part.getBoundingClientRect() : null
      const view = { w: innerWidth, h: innerHeight, doc: Math.max(document.documentElement.scrollHeight, innerHeight), top: scrollY, in: r && { x: r.left, y: r.top, w: r.width, h: r.height, top: part!.scrollTop } }
      const now = JSON.stringify(view)
      if (now !== last) { last = now; tell({ view }) }
    })
  }
  if (frame) {
    addEventListener('scroll', () => look(), { capture: true, passive: true }); addEventListener('resize', () => look(true)); addEventListener('transitionend', () => look(true)); addEventListener('animationend', () => look(true))
    let timer = 0
    new MutationObserver(() => { clearTimeout(timer); timer = window.setTimeout(() => look(true), 60) }).observe(document.documentElement, { childList: true, subtree: true })
  }

  function Proto() {
    const [stack, setStack] = useState<Place[]>([open.at])
    const [later, setLater] = useState<string[]>([])
    /** Экраны других процессов: дальше не пускаем, а куда открыть, предлагает сама платформа. */
    const [other, setOther] = useState<string[]>([])
    /** Состав: экран «позже» виден с пометкой, скрытый не открывается. */
    const [parts, setParts] = useState<Record<string, 'later' | 'off'>>({})
    const [lost, setLost] = useState('')
    const [mark, setMark] = useState(false)
    const [box, setBox] = useState<number[] | null>(null)
    const [pin, setPin] = useState<{ x: number; y: number; w?: number; h?: number } | null>(null)
    const at = stack[stack.length - 1]
    const s = has(screens, at.id) ? screens[at.id] : null
    const top = useRef<HTMLDivElement>(null)
    const to = (id: string, state?: string) => { setLost(''); setStack((x) => [...x.slice(-50), place(id, state)]) }
    const back = stack.length > 1 ? () => { setLost(''); setStack((x) => x.slice(0, -1)) } : undefined
    const go = (button: string) => {
      const id = s && has(s.opens, button) ? s.opens[button] : null
      if (id) to(id)
      else setLost(`Кнопка «${button}» никуда не ведёт`)
    }
    useEffect(() => {
      const hash = `#/s/${at.id}${at.state ? `?state=${at.state}` : ''}`
      if (!open.bare && decodeURI(location.hash) !== hash) history.replaceState(null, '', hash)
      window.scrollTo(0, 0)
      trail = []; tell({ at }); last = ''; look(true)
    }, [at])
    useEffect(() => {
      const hash = () => setStack((x) => { const n = read().at, l = x[x.length - 1]; return n.id === l.id && n.state === l.state ? x : [...x, n] })
      const said = (e: MessageEvent) => {
        if (!frame || e.source !== frame || typeof e.data !== 'object' || !e.data) return
        if (e.data.go) to(String(e.data.go.id), e.data.go.state)
        if (e.data.later) setLater(e.data.later)
        if (e.data.parts) { setParts(e.data.parts.screens ?? {}); data.setBlocks?.(e.data.parts.blocks ?? {}) }
        // демо-сервер: сама страница в сеть не ходит, письма носит платформа
        if (e.data.demo?.link && data.connect && !linked) { linked = true; data.connect((m: object) => tell({ demo: m })) } else if (e.data.demo && linked) data.told?.(e.data.demo)
        if (e.data.other) setOther(e.data.other)
        if (e.data.back) { setLost(''); setStack((x) => (x.length > 1 ? x.slice(0, -1) : x)) }
        if (e.data.scroll) (part ?? window).scrollBy(0, Number(e.data.scroll) || 0)
        // «что сейчас открыто»: спрашивают, когда ставят отметку
        if (e.data.ask === 'view') tell({ seen: { layer: layer(), sign: sign(), steps: trail } })
        // открыть то же окно: ищем самое позднее нажатие, которое уже доступно, и идём от него дальше
        if (e.data.play) void (async () => {
          const { sign: want, layer: title, steps, free } = e.data.play as { /** Данные свои, не общие: можно нажимать всё. */ free?: boolean; sign: string; layer: string; steps: { t: string; n: number }[] }, pause = (ms: number) => new Promise((r) => setTimeout(r, ms)), there = () => sign() === want || (title !== '' && layer() === title)
          await pause(350)
          for (let i = 0, tries = 0, idle = 0; !there() && tries < 24; tries++) {
            let k = -1
            for (let j = steps.length - 1; j >= i; j--) if ((free || !DEED.test(steps[j].t)) && same(steps[j].t, steps[j].n)) { k = j; break }
            if (k < 0) { if (i >= steps.length || ++idle > 8) break; await pause(150); continue }
            same(steps[k].t, steps[k].n)!.click(); trail = steps.slice(0, k + 1); i = k + 1; await pause(350)
          }
          last = ''; look(true); tell({ played: there() })
        })()
        if (e.data.show) { const y = Number(e.data.show.y); if (y >= 10) (part = inner())?.scrollTo({ top: (y - 10) * 1000 - part.clientHeight / 2 }); else scrollTo({ top: y * Math.max(document.documentElement.scrollHeight, innerHeight) - innerHeight / 2 }); last = ''; look(true) }
        if (e.data.mark !== undefined) { setBox(null); setMark(!!e.data.mark); setPin(null) }
        if (e.data.pin) setPin(e.data.pin)
      }
      addEventListener('hashchange', hash); addEventListener('message', said)
      tell({ ready: true })
      return () => { removeEventListener('hashchange', hash); removeEventListener('message', said) }
    }, [])
    // на платформе метка стоит над рамкой, в отдельном файле в названии вкладки: сам экран она не закрывает
    useEffect(() => { document.title = `${s?.view && !s.accepted ? 'Не согласовано · ' : ''}№${at.id}. ${titles[at.id] ?? ''}` }, [at.id])
    useEffect(() => { if (!lost) return; const t = setTimeout(() => setLost(''), 4000); return () => clearTimeout(t) }, [lost])
    // точку храним долями страницы: у другого телефона ширина своя
    const down = (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); setBox([e.clientX, e.clientY, e.clientX, e.clientY]) }
    const drag = (e: React.PointerEvent) => { if (box) setBox([box[0], box[1], e.clientX, e.clientY]) }
    const point = () => {
      if (!box) return
      const d = Math.max(document.documentElement.scrollHeight, innerHeight), [a, b, c, f] = box, x = Math.min(a, c), y = Math.min(b, f), w = Math.abs(c - a), h = Math.abs(f - b)
      const area = w > 8 && h > 8, r = (part = inner())?.getBoundingClientRect(), px = area ? x : a, py = area ? y : b, own = r && px >= r.left && px <= r.right && py >= r.top && py <= r.bottom
      const p = { x: Math.max(0, px / innerWidth), y: own ? 10 + (py - r.top + part!.scrollTop) / 1000 : (scrollY + py) / d, ...(area ? { w: Math.min(w, innerWidth - x) / innerWidth, h: h / (own ? 1000 : d) } : {}) }
      setBox(null); setMark(false); setPin(p); tell({ mark: { ...at, ...p } })
    }
    const spot = (p: { x: number; y: number; w?: number; h?: number }) => {
      const d = Math.max(document.documentElement.scrollHeight, innerHeight), own = p.y >= 10, r = own ? (part = inner())?.getBoundingClientRect() : null, k = own ? 1000 : d
      const top = own ? (r?.top ?? 0) - (part?.scrollTop ?? 0) + (p.y - 10) * 1000 : p.y * d, place = { ...css.pin, position: own ? 'fixed' : 'absolute' } as const
      return p.w ? { ...place, borderRadius: 8, left: `${p.x * 100}%`, top, width: `${p.w * 100}%`, height: p.h! * k } : { ...place, left: `calc(${p.x * 100}% - 14px)`, top: top - 14 }
    }
    useEffect(() => { if (pin && pin.y < 10) scrollTo({ top: pin.y * document.documentElement.scrollHeight - innerHeight / 2 }) }, [pin, at])
    useEffect(() => { setPin(null) }, [at.id])
    const name = titles[at.id]
    const no = `Экран №${at.id}`
    const App = useMemo(() => app.default ?? (({ children }: any) => children), [])
    let body: React.ReactNode
    if (other.includes(at.id)) body = <Stub text={`${no} из другого процесса`} more={name} back={back} />
    else if (later.includes(at.id)) body = <Stub text={`${no} появится после запуска`} more={name} back={back} />
    else if (parts[at.id] === 'off') body = <Stub text={`${no} скрыт в этом составе`} more={name} back={back} />
    else if (s?.broken) body = <Stub text={`${no} не собрался`} more={s.broken} back={back} />
    else if (!s?.view) body = <Stub text={`${no} пока не готов`} more={name} back={back} />
    else { const View = s.view; body = <View state={at.state} go={go} back={back ?? (() => setLost('Это первый экран'))} /> }
    const soon = parts[at.id] === 'later' && !!s?.view
    return (
      <div ref={top}>
        {soon && <div style={css.soon} role="note">Позже</div>}
        <Guard key={`${at.id}:${at.state}:${stack.length}`} id={at.id} back={back}>
          <App id={at.id} title={name ?? ''} state={at.state} go={go} back={back} open={to}>{body}</App>
        </Guard>
        {pin && <div style={spot(pin)} />}
        {mark && <div style={css.veil} onPointerDown={down} onPointerMove={drag} onPointerUp={point} />}
        {box && <div style={{ ...css.pin, position: 'fixed', zIndex: 2147482600, borderRadius: 8, borderWidth: 2, left: Math.min(box[0], box[2]), top: Math.min(box[1], box[3]), width: Math.abs(box[2] - box[0]), height: Math.abs(box[3] - box[1]) }} />}
        {!open.bare && lost && <div style={css.mark} role="status">{lost}</div>}
      </div>
    )
  }
  createRoot(document.getElementById('root')!).render(<Proto />)
}
