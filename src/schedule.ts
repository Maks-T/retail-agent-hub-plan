/** Расчёт дат по порядку и часам. Базы здесь нет: одинаковые числа на входе всегда дают одинаковые даты. */
/** week: часы по дням недели, с понедельника; 0 это выходной. Нет его: пять дней по cap. people: сколько человек работает сразу. */
export type Settings = { k: number; cap: number; off: string[]; start: string; week?: number[]; people?: number }
/** left: сколько часов осталось. done: фактические даты готового. began: факт начала у незаконченного. after: кого ждёт. */
export type Work = { id: number; left: number; fresh: boolean; done: [string, string] | null; began: string | null; after?: number[] }
/** dates: начало и конец. days: сколько часов в какой день у каждого блока. */
export type Plan = { dates: Dates; days: Map<number, [string, number][]> }
export type Dates = Map<number, [string, string]>

const DAY = 86_400_000, EPS = 1e-9
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
/** Часов одного человека в этот день. */
export const hoursOn = (day: string, s: Settings) => {
  const w = (new Date(day).getUTCDay() + 6) % 7
  return s.off.includes(day) ? 0 : (s.week ? s.week[w] : w < 5 ? s.cap : 0)
}
export const isWork = (day: string, s: Settings) => hoursOn(day, s) > 0
/** from: раньше этого дня работа стоять не может. Для исходного плана это день начала, для живого сегодня. */
export const schedule = (list: Work[], s: Settings, from: string): Dates => plan(list, s, from).dates
export function plan(list: Work[], s: Settings, from: string): Plan {
  const next = (t: number) => { do t += DAY; while (!isWork(iso(t), s)); return t }, full = (t: number) => hoursOn(iso(t), s)
  let day = Date.parse(from)
  if (!isWork(iso(day), s)) day = next(day)
  // у каждого человека свой день и остаток часов в нём
  const lanes = Array.from({ length: Math.max(1, s.people ?? 1) }, () => ({ day, room: full(day) })), dates: Dates = new Map(), days: Plan['days'] = new Map(), by = new Map(list.map((b) => [b.id, b]))
  for (const b of list) {
    if (b.done) { dates.set(b.id, b.done); continue }
    for (const l of lanes) if (l.room < EPS) { l.day = next(l.day); l.room = full(l.day) }
    // берёт тот, кто освободится раньше
    const l = lanes.reduce((a, x) => (x.day < a.day || (x.day === a.day && x.room > a.room + EPS) ? x : a))
    if (b.fresh && l.room < full(l.day) - EPS) { l.day = next(l.day); l.room = full(l.day) }
    // ждёт чужой блок: начать можно на следующий день после него
    if (lanes.length > 1) for (const id of b.after ?? []) { const end = by.get(id)?.done ? null : dates.get(id)?.[1]; if (end && iso(l.day) <= end) { l.day = next(Date.parse(end)); l.room = full(l.day) } }
    let need = b.left * s.k
    const start = l.day, own: [string, number][] = []
    while (need > l.room + EPS) { own.push([iso(l.day), l.room]); need -= l.room; l.day = next(l.day); l.room = full(l.day) }
    if (need > EPS) own.push([iso(l.day), need])
    l.room -= need
    dates.set(b.id, [b.began ?? iso(start), iso(l.day)]); days.set(b.id, own)
  }
  return { dates, days }
}
