import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { useEffect, useState, useSyncExternalStore } from 'react'

export const cn = (...x: ClassValue[]) => twMerge(clsx(x))
export const plural = (n: number, one: string, two: string, five: string) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 > 20) ? two : five}`
const M = ['янв', 'февр', 'марта', 'апр', 'мая', 'июня', 'июля', 'авг', 'сент', 'окт', 'нояб', 'дек']
const two = (n: number) => String(n).padStart(2, '0')
export const day = (iso: string) => { const d = new Date(iso); return `${d.getDate()} ${M[d.getMonth()]}${d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`}` }
export const clock = (iso: string) => { const d = new Date(iso); return `${two(d.getHours())}:${two(d.getMinutes())}` }
export const when = (iso: string) => { const d = new Date(iso), t = new Date(), s = (Date.now() - +d) / 1000; if (s < 60) return 'сейчас'; if (s < 3600) return `${Math.floor(s / 60)} мин назад`; if (d.toDateString() === t.toDateString()) return `сегодня, ${clock(iso)}`; if (new Date(+t - 864e5).toDateString() === d.toDateString()) return `вчера, ${clock(iso)}`; return `${day(iso)}, ${clock(iso)}` }
export const size = (n: number) => (n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`)
/** Настройка этого устройства: переживает перезагрузку, в режиме без памяти просто не сохраняется. */
export function keep<T>(key: string, first: T): [() => T, (v: T) => void] {
  let v = first
  try { const s = localStorage.getItem(`v2.${key}`); if (s !== null) v = JSON.parse(s) } catch {}
  return [() => v, (x) => { v = x; try { localStorage.setItem(`v2.${key}`, JSON.stringify(x)) } catch {} }]
}
const kept = new Map<string, { v: any; w: Set<() => void>; set: (v: any) => void }>()
export function useKeep<T>(key: string, first: T): [T, (v: T) => void] {
  let c = kept.get(key)
  if (!c) { const [read, write] = keep(key, first); const w = new Set<() => void>(); kept.set(key, c = { v: read(), w, set: (v) => { c!.v = v; write(v); w.forEach((f) => f()) } }) }
  const v = useSyncExternalStore((f) => { c!.w.add(f); return () => { c!.w.delete(f) } }, () => c!.v)
  return [v, c.set]
}
export const useMedia = (q: string) => { const [m] = useState(() => matchMedia(q)); return useSyncExternalStore((f) => { m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, () => m.matches) }
export const usePhone = () => useMedia('(max-width: 767px)')
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export const useTitle = (t: string) => useEffect(() => { document.title = t ? `${t} · Vistegra` : 'Vistegra' }, [t])
export const copy = async (text: string) => { try { await navigator.clipboard.writeText(text) } catch { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove() } }
