import { useEffect, useSyncExternalStore } from 'react'

/** Проект из адреса: /p/<адрес>/. У первого проекта приставки нет. */
export const base = location.pathname.match(/^\/p\/[a-z][a-z0-9-]*/)?.[0] ?? ''
export class ApiError extends Error { status: number; data: any; constructor(status: number, data: any) { super(data?.error ?? (status === 502 || status === 503 ? 'Платформа перезапускается. Подождите минуту и повторите' : 'Не получилось. Обновите страницу и повторите')); this.status = status; this.data = data } }
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response
  try { r = await fetch(`${base}/api${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined }) } catch { throw new ApiError(0, { error: 'Нет связи. Проверьте интернет и повторите' }) }
  const d = r.headers.get('content-type')?.includes('json') ? await r.json() : null
  if (!r.ok) { if (r.status === 401 && path !== '/login') dispatchEvent(new Event('need-login')); throw new ApiError(r.status, d) }
  return d
}
export const get = <T = any>(path: string) => api<T>('GET', path)
export const post = <T = any>(path: string, body: unknown = {}) => api<T>('POST', path, body)
export async function upload(file: File) {
  const r = await fetch(`${base}/api/files?name=${encodeURIComponent(file.name || 'снимок.png')}`, { method: 'PUT', body: file })
  const d = await r.json().catch(() => null)
  if (!r.ok) throw new ApiError(r.status, d)
  return d as { sha: string; name: string; mime: string; size: number }
}

/** Ответы сервера держим здесь. Пришло событие: открытые страницы перечитывают своё сами. */
type Cell = { data?: any; error?: Error; at: number; wait?: Promise<void>; users: number }
const cells = new Map<string, Cell>(), watch = new Set<() => void>()
let tick = 0
export const changed = () => { tick++; watch.forEach((f) => f()) }
const listen = (f: () => void) => { watch.add(f); return () => { watch.delete(f) } }
export const useTick = () => useSyncExternalStore(listen, () => tick)
const cell = (path: string) => { let c = cells.get(path); if (!c) cells.set(path, c = { at: 0, users: 0 }); return c }
const pull = (path: string): Promise<void> => {
  const c = cell(path)
  return (c.wait ??= get(path).then((d) => { c.data = d; c.error = undefined }, (e) => { c.error = e }).finally(() => { c.at = Date.now(); c.wait = undefined; changed() }))
}
export function useData<T = any>(path: string | null): { data?: T; error?: Error; reload: () => Promise<void> } {
  useTick()
  const c = path ? cell(path) : null
  useEffect(() => {
    if (!path) return
    const q = cell(path); q.users++
    if (!q.at || q.data === undefined) void pull(path)
    return () => { q.users-- }
  }, [path])
  return { data: c?.data, error: c?.data === undefined ? c?.error : undefined, reload: async () => { if (path) await pull(path) } }
}
export const peek = <T = any>(path: string) => cells.get(path)?.data as T | undefined
/** Перечитать то, что сейчас на экране. Закрытое просто забываем. */
export async function refresh(only?: RegExp) {
  const list: Promise<void>[] = []
  for (const [p, c] of cells) { if (only && !only.test(p)) continue; if (c.users > 0) { c.wait = undefined; list.push(pull(p)) } else cells.delete(p) }
  await Promise.all(list)
}
