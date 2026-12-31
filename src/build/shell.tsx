import React, { Component, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

/** Оболочка собранного прототипа: переходы, состояния, страница «ещё не готов». Кусочки знают только свои кнопки. */
type Screen = { title: string; accepted: boolean; states: Record<string, string>; opens: Record<string, string>; view: React.ComponentType<any> | null; broken?: string }
type Place = { id: string; state: string }
type Input = { screens: Record<string, Screen>; order: string[]; titles: Record<string, string>; app: Record<string, any>; build: string }

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const css = { box: { minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, textAlign: 'center', font: '16px/1.5 system-ui, sans-serif', boxSizing: 'border-box' }, btn: { minHeight: 48, padding: '0 24px', borderRadius: 12, border: '1px solid currentColor', background: 'none', color: 'inherit', font: 'inherit' }, mark: { position: 'fixed', left: 8, bottom: 8, zIndex: 2147483000, padding: '2px 8px', borderRadius: 8, background: '#8a5a00', color: '#fff', font: '12px/1.5 system-ui, sans-serif', pointerEvents: 'none' }, pin: { position: 'absolute', zIndex: 2147482000, width: 28, height: 28, borderRadius: 14, boxSizing: 'border-box', border: '4px solid #d6336c', background: 'rgba(214,51,108,.25)', pointerEvents: 'none' }, veil: { position: 'fixed', inset: 0, zIndex: 2147482500, cursor: 'crosshair', background: 'rgba(0,0,0,.08)' } } as const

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

export function start({ screens, order, titles, app, build }: Input) {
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

  function Proto() {
    const [stack, setStack] = useState<Place[]>([open.at])
    const [later, setLater] = useState<string[]>([])
    /** Экраны других процессов: дальше не пускаем, а куда открыть, предлагает сама платформа. */
    const [other, setOther] = useState<string[]>([])
    const [lost, setLost] = useState('')
    const [mark, setMark] = useState(false)
    const [pin, setPin] = useState<{ x: number; y: number } | null>(null)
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
      tell({ at })
    }, [at])
    useEffect(() => {
      const hash = () => setStack((x) => { const n = read().at, l = x[x.length - 1]; return n.id === l.id && n.state === l.state ? x : [...x, n] })
      const said = (e: MessageEvent) => {
        if (!frame || e.source !== frame || typeof e.data !== 'object' || !e.data) return
        if (e.data.go) to(String(e.data.go.id), e.data.go.state)
        if (e.data.later) setLater(e.data.later)
        if (e.data.other) setOther(e.data.other)
        if (e.data.back) { setLost(''); setStack((x) => (x.length > 1 ? x.slice(0, -1) : x)) }
        if (e.data.mark !== undefined) { setMark(!!e.data.mark); setPin(null) }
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
    const point = (e: React.MouseEvent) => { const d = document.documentElement, p = { x: e.clientX / innerWidth, y: (scrollY + e.clientY) / Math.max(d.scrollHeight, innerHeight) }; setMark(false); setPin(p); tell({ mark: { ...at, ...p } }) }
    useEffect(() => { if (pin) scrollTo({ top: pin.y * document.documentElement.scrollHeight - innerHeight / 2 }) }, [pin, at])
    useEffect(() => { setPin(null) }, [at.id])
    const name = titles[at.id]
    const no = `Экран №${at.id}`
    const App = useMemo(() => app.default ?? (({ children }: any) => children), [])
    let body: React.ReactNode
    if (other.includes(at.id)) body = <Stub text={`${no} из другого процесса`} more={name} back={back} />
    else if (later.includes(at.id)) body = <Stub text={`${no} появится после запуска`} more={name} back={back} />
    else if (s?.broken) body = <Stub text={`${no} не собрался`} more={s.broken} back={back} />
    else if (!s?.view) body = <Stub text={`${no} пока не готов`} more={name} back={back} />
    else { const View = s.view; body = <View state={at.state} go={go} back={back ?? (() => setLost('Это первый экран'))} /> }
    return (
      <div ref={top}>
        <Guard key={`${at.id}:${at.state}:${stack.length}`} id={at.id} back={back}>
          <App id={at.id} title={name ?? ''} state={at.state} go={go} back={back} open={to}>{body}</App>
        </Guard>
        {pin && <div style={{ ...css.pin, left: `calc(${pin.x * 100}% - 14px)`, top: `calc(${pin.y} * ${Math.max(document.documentElement.scrollHeight, innerHeight)}px - 14px)` }} />}
        {mark && <div style={css.veil} onClick={point} />}
        {!open.bare && lost && <div style={css.mark} role="status">{lost}</div>}
      </div>
    )
  }
  createRoot(document.getElementById('root')!).render(<Proto />)
}
