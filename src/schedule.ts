/** Расчёт дат по порядку и часам. Базы здесь нет: одинаковые числа на входе всегда дают одинаковые даты. */
export type Settings = { k: number; cap: number; off: string[]; start: string }
/** left: сколько часов осталось. done: фактические даты готового. began: факт начала у незаконченного. */
export type Work = { id: number; left: number; fresh: boolean; done: [string, string] | null; began: string | null }
export type Dates = Map<number, [string, string]>

const DAY = 86_400_000, EPS = 1e-9
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
export function isWork(day: string, s: Settings) {
  const w = new Date(day).getUTCDay()
  return w !== 0 && w !== 6 && !s.off.includes(day)
}
/** from: раньше этого дня работа стоять не может. Для исходного плана это день начала, для живого сегодня. */
export function schedule(list: Work[], s: Settings, from: string): Dates {
  const next = (t: number) => { do t += DAY; while (!isWork(iso(t), s)); return t }
  let day = Date.parse(from)
  if (!isWork(iso(day), s)) day = next(day)
  let room = s.cap
  const out: Dates = new Map()
  for (const b of list) {
    if (b.done) { out.set(b.id, b.done); continue }
    let need = b.left * s.k
    if (room < EPS || (b.fresh && room < s.cap - EPS)) { day = next(day); room = s.cap }
    const start = day
    while (need > room + EPS) { need -= room; day = next(day); room = s.cap }
    room -= need
    out.set(b.id, [b.began ?? iso(start), iso(day)])
  }
  return out
}
