import { Component, lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CSPProvider } from '@base-ui/react/csp-provider'
import { type ApiError, refresh, useData } from './lib/api'
import { bus, type Me, useLive, useTheme } from './lib/model'
import { go, useRoute } from './lib/router'
import { useMedia } from './lib/util'
import { Button, Empty, Loading, Oops, Providers, toast } from './ui/kit'
import { Body, Head, Shell } from './app/shell'
import { Home, Process, ScreenRoute } from './pages/process'
import { News, Screens, Talk, Theme, Waits } from './pages/lists'
import { Code, Kit, Login, NoProject, Profile, Whole } from './pages/more'

const Project = lazy(() => import('./pages/project').then((m) => ({ default: m.Project })))
const Fix = lazy(() => import('./pages/fix').then((m) => ({ default: m.Fix })))
const Draft = lazy(() => import('./pages/draft').then((m) => ({ default: m.Draft })))
const Parts = lazy(() => import('./pages/parts').then((m) => ({ default: m.Parts })))
const Demo = lazy(() => import('./pages/demo').then((m) => ({ default: m.Demo })))
const Base = lazy(() => import('./pages/base').then((m) => ({ default: m.Base })))
const Settings = lazy(() => import('./pages/settings').then((m) => ({ default: m.Settings })))

function Page() {
  const { parts: [a, b, c, d], path } = useRoute()
  if (!a) return <Home />
  if (a === 'p' && b) return <Process key={b} id={b} view={(['proto', 'scheme', 'screens', 'links', 'rules'].includes(c) ? c : 'proto') as any} screen={d} />
  if (a === 's' && b) return <ScreenRoute id={b} />
  if (a === 'app') return <Whole screen={b} />
  if (a === 'waits') return <Waits />
  if (a === 'screens') return <Screens />
  if (a === 'talk') return <Talk tab={(['screens', 'free', 'fixes', 'issues'].includes(b) ? b : 'all') as any} />
  if (a === 't' && b) return <Theme key={b} id={b} />
  if (a === 'news') return <News />
  if (a === 'project') return <Project tab={b ?? 'plan'} sub={c} />
  // без номера: весь список правок
  if (a === 'fix' && !b) return <Talk tab="fixes" />
  if (a === 'fix' && b) return <Fix key={b} id={Number(b)} />
  if (a === 'parts') return <Parts />
  if (a === 'demo') return <Demo />
  if (a === 'base') return <Base id={b} />
  if (a === 'settings') return <Settings tab={b} />
  if (a === 'draft' && b) return <Draft key={b} id={Number(b)} />
  if (a === 'kit') return <Kit />
  if (a === 'code' && b) return <Code code={b} />
  if (a === 'profile') return <Profile />
  return <><Head title="Такой страницы нет" /><Body><Empty title={`Адреса «${path}» нет`} text="Возможно, ссылка старая или набрана с ошибкой."><Button look="main" onClick={() => go('/')}>Все процессы</Button></Empty></Body></>
}
class Guard extends Component<{ at: string; children: ReactNode }, { bad: Error | null }> {
  state = { bad: null as Error | null }
  static getDerivedStateFromError(bad: Error) { return { bad } }
  componentDidUpdate(p: { at: string }) { if (p.at !== this.props.at && this.state.bad) this.setState({ bad: null }) }
  render() { return this.state.bad ? <Oops error={new Error(`Страница сломалась: ${this.state.bad.message}`)} retry={() => location.reload()} /> : this.props.children }
}
/** Платформу обновили. Открытая вкладка: полоса висит, пока не нажмут, написанный текст цел. Страницу уже открыли заново: короткое сообщение. */
function Updated() {
  const build = useData<Me>('/me').data?.app.build, first = useRef(build), [hide, setHide] = useState<string | null>(null)
  useEffect(() => {
    try { const was = localStorage.getItem('v2.build'); if (build && was && was !== build && build === first.current) toast('Платформа обновилась: у вас свежая версия'); if (build && build === first.current) localStorage.setItem('v2.build', build) } catch {}
    const ask = () => { if (!document.hidden) void refresh(/^\/me$/) }
    bus.addEventListener('open', ask); document.addEventListener('visibilitychange', ask)
    return () => { bus.removeEventListener('open', ask); document.removeEventListener('visibilitychange', ask) }
  }, [])
  if (!build || build === first.current || hide === build) return null
  return <div role="status" className="absolute top-2 left-1/2 z-[46] flex max-w-[calc(100%-24px)] -translate-x-1/2 animate-up items-center gap-3 rounded-xl bg-[#0b1930] py-2 pr-2 pl-4 text-sm text-white shadow-two"><span>Платформа обновилась</span><button type="button" onClick={() => location.reload()} className="min-h-8 rounded-lg bg-white px-3 font-semibold text-[#0b1930]">Обновить страницу</button><button type="button" aria-label="Скрыть сообщение" onClick={() => setHide(build)} className="grid size-8 place-items-center rounded-lg text-lg text-white/70 hover:text-white">×</button></div>
}
function Inside() {
  const { path } = useRoute()
  useLive()
  return <Shell><Updated /><Guard at={path}><Suspense fallback={<Loading rows={8} />}><Page /></Suspense></Guard></Shell>
}
function App() {
  const { data, error, reload } = useData<Me>('/me'), [out, setOut] = useState(false), [theme] = useTheme(), dark = useMedia('(prefers-color-scheme: dark)')
  useEffect(() => { const d = theme === 'dark' || (theme === 'auto' && dark); document.documentElement.dataset.theme = d ? 'dark' : 'light'; document.querySelector('meta[name=theme-color]')?.setAttribute('content', d ? '#061325' : '#ffffff') }, [theme, dark])
  useEffect(() => { const f = () => setOut(true); addEventListener('need-login', f); return () => removeEventListener('need-login', f) }, [])
  useEffect(() => { if (data || error || out) hideSplash() }, [data, error, out])
  if (out || (error as ApiError)?.status === 401) return <Login done={async () => { await refresh(); await reload(); setOut(false) }} />
  if ((error as ApiError)?.status === 403) return <NoProject list={(error as ApiError).data?.projects ?? []} />
  if (error) return <div className="grid h-full place-items-center"><Oops error={error} retry={() => void reload()} /></div>
  return data ? <Inside /> : <Loading rows={10} />
}
/** Заставка держится, пока грузятся данные, а при первом открытии вкладки не меньше секунды. */
function hideSplash() {
  const el = document.getElementById('splash')
  if (!el || el.classList.contains('off')) return
  let first = true
  try { first = !sessionStorage.getItem('splash'); sessionStorage.setItem('splash', '1') } catch {}
  setTimeout(() => { el.classList.add('off'); setTimeout(() => el.remove(), 350) }, first ? Math.max(0, 1000 - performance.now()) : 0)
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (typeof e.data?.go === 'string' && e.data.go.startsWith('#/')) go(e.data.go.slice(1)) })
createRoot(document.getElementById('root')!).render(<CSPProvider disableStyleElements><Providers><App /></Providers></CSPProvider>)
