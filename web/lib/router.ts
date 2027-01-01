import { useSyncExternalStore } from 'react'

const enc = encodeURIComponent
/** Адреса прежних страниц уже разосланы людям и агентам: каждый ведёт на новое место. */
const OLD: [RegExp, (m: RegExpMatchArray, q: string) => string][] = [
  [/^\/(review|согласование)$/, () => '/waits'],
  [/^\/(play|app)\/([^/]+)$/, (m, q) => `/app/${m[2]}${q}`], [/^\/play\/?$/, (_, q) => `/app${q}`],
  [/^\/proto$/, () => '/app'], [/^\/proto\/builds$/, () => '/app?versions=1'], [/^\/proto\/p-.*$/, () => '/app'],
  [/^\/schemes$/, () => '/'], [/^\/schemes\/(Общая|%D0%9E%D0%B1%D1%89%D0%B0%D1%8F)(\/.*)?$/, (m) => `/${m[2]?.startsWith('/note-') ? `?note=${m[2].slice(6)}` : ''}`],
  [/^\/schemes\/([^/]+)\/p-([^/]*)$/, (m, q) => `/p/${m[1]}/proto${m[2] ? `/${m[2]}` : ''}${q}`], [/^\/schemes\/([^/]+)\/note-(\d+)$/, (m) => `/p/${m[1]}/scheme?note=${m[2]}`], [/^\/schemes\/([^/]+)\/([^/]+)$/, (m) => `/p/${m[1]}/scheme?node=${m[2]}`], [/^\/schemes\/([^/]+)$/, (m) => `/p/${m[1]}/scheme`],
  [/^\/s\/([^/]+)\/(note|poll)-(\d+)$/, (m) => `/s/${m[1]}?panel=talk&${m[2]}=${m[3]}`], [/^\/s\/([^/]+)\/ed-?(\d+)$/, (m) => `/s/${m[1]}?panel=history`], [/^\/s\/([^/]+)\/edit$/, (m) => `/s/${m[1]}?edit=1`], [/^\/s\/([^/]+)\/.+$/, (m) => `/s/${m[1]}`],
  [/^\/t\/(\d+)\/(note|poll)-(\d+)$/, (m) => `/t/${m[1]}?${m[2]}=${m[3]}`],
  [/^\/plan$/, () => '/project'], [/^\/plan\/(\d+)$/, (m) => `/project?block=${m[1]}`], [/^\/project\/b-(\d+)$/, (m) => `/project?block=${m[1]}`], [/^\/project\/graph$/, () => '/project'],
  [/^\/progress$/, () => '/project'], [/^\/progress\/board$/, () => '/project/board'], [/^\/issues$/, () => '/talk/issues'], [/^\/talk\/(new|mine|all|topics)$/, () => '/talk'],
  [/^\/flow\/s-([^/]+)$/, (m) => `/s/${m[1]}`], [/^\/flow(\/.*)?$/, () => '/screens'], [/^\/screens\/.+$/, () => '/screens'],
  [/^\/tables$/, () => '/project/tables'], [/^\/tables\/([^/]+)$/, (m) => `/project/tables/${m[1]}`], [/^\/guide$/, () => '/base'], [/^\/settings\/(profile|push)$/, () => '/profile'],
]
export function now(path: string) {
  const [p, q = ''] = path.split(/(?=\?)/), plain = (() => { try { return decodeURI(p) } catch { return p } })()
  for (const [re, to] of OLD) { const m = plain.match(re); if (m) return to(m.map((x) => x ?? '') as any, q) }
  return p + q
}
type Route = { path: string; parts: string[]; q: URLSearchParams }
const read = (): Route => {
  const raw = location.hash.replace(/^#/, '') || '/', path = now(raw)
  if (path !== raw) history.replaceState(null, '', `#${path}`)
  const [p, q = ''] = path.split('?')
  return { path, parts: p.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x) } catch { return x } }), q: new URLSearchParams(q) }
}
let route = read()
const watch = new Set<() => void>()
const tell = () => { route = read(); watch.forEach((f) => f()) }
addEventListener('hashchange', tell)
export const useRoute = () => useSyncExternalStore((f) => { watch.add(f); return () => { watch.delete(f) } }, () => route)
export const at = () => route
export const go = (path: string, replace = false) => { if (`#${path}` === location.hash) return; if (replace) { history.replaceState(null, '', `#${path}`); tell() } else location.hash = path }
/** Поменять только то, что после «?», остальное на месте. */
export const query = (p: Record<string, string | null>, replace = true) => { const q = new URLSearchParams(route.q); for (const [k, v] of Object.entries(p)) v === null ? q.delete(k) : q.set(k, v); const s = q.toString(); go(route.path.split('?')[0] + (s ? `?${s}` : ''), replace) }
export const href = { process: (id: string, view = 'proto', screen?: string) => `/p/${enc(id)}/${view}${screen ? `/${enc(screen)}` : ''}`, app: (id?: string) => `/app${id ? `/${enc(id)}` : ''}`, screen: (id: string) => `/s/${enc(id)}` }
