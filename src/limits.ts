import type { DatabaseSync } from 'node:sqlite'

/** Лимиты сервиса, 0: без ограничения. У каждого ключа свои, общие на все модели и проекты платформы. */
export type Limits = { rpm: number; together: number; tokens_day: number }
type Gate = { live: number; times: number[]; until: number; why: string; step: number; day: string; tokens: number }
const gates = new Map<string, Gate>(), MINUTE = 60_000, BACK = [2000, 4000, 8000, 16_000]
const today = () => new Date().toISOString().slice(0, 10)
/** Дневной запас возвращается в 00:00 UTC. */
export const midnight = () => Date.parse(`${today()}T00:00:00Z`) + 86_400_000

export class Gates {
  private db: DatabaseSync
  private of: (kind: string) => Limits | undefined
  constructor(db: DatabaseSync, of: (kind: string) => Limits | undefined) {
    // имя ключа: «сервис» или «сервис#номер запасного», через «|» модель
    this.db = db; this.of = (k) => { const gate = k.split('|')[0], l = of(gate.split('#')[0]); return l && ((db.prepare('SELECT rpm, together, tokens_day FROM key_limits WHERE gate = ?').get(gate) as Limits | undefined) ?? l) }
    // после перезапуска помним, сколько этот проект уже потратил сегодня
    for (const r of db.prepare("SELECT key, value FROM meta WHERE key LIKE 'ai_tokens:%'").all() as { key: string; value: string }[]) { const [day, n] = r.value.split(' '); if (day === today()) this.gate(r.key.slice(10)).tokens += Number(n) }
  }
  private gate(kind: string) {
    let g = gates.get(kind)
    if (!g) gates.set(kind, (g = { live: 0, times: [], until: 0, why: '', step: 0, day: today(), tokens: 0 }))
    if (g.day !== today()) Object.assign(g, { day: today(), tokens: 0 })
    return g
  }
  has(kind: string) { return !!this.of(kind) }
  /** Сколько ждать до следующего запроса, мс. 0: можно сейчас. */
  wait(kind: string): number {
    const l = this.of(kind)
    if (!l) return 0
    const g = this.gate(kind), now = Date.now()
    g.times = g.times.filter((t) => now - t < MINUTE)
    if (l.tokens_day && g.tokens >= l.tokens_day) return midnight() - now
    if (g.until > now) return g.until - now
    if (l.rpm && g.times.length >= l.rpm) return g.times[0] + MINUTE - now
    return l.together && g.live >= l.together ? 300 : 0
  }
  enter(kind: string) { if (!this.of(kind)) return; const g = this.gate(kind); g.live++; g.times.push(Date.now()) }
  leave(kind: string, tokens: number) {
    if (!this.of(kind)) return
    const g = this.gate(kind), key = `ai_tokens:${kind}`, was = (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value.split(' ')
    g.live--; g.tokens += tokens
    this.db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, `${g.day} ${(was?.[0] === g.day ? Number(was[1]) : 0) + tokens}`)
  }
  /** Сервис просит подождать: 2, 4, 8, 16 секунд. Сказал сам, до какого времени: верим ему. */
  slow(kind: string, until = 0) { const g = this.gate(kind); g.until = Math.max(until, Date.now() + BACK[Math.min(g.step++, BACK.length - 1)]) }
  /** Ключ не подходит или деньги кончились: до этого времени не зовём. */
  rest(kind: string, until: number, why: string) { Object.assign(this.gate(kind), { until, why }) }
  /** Почему сейчас нельзя. */
  why(kind: string) { const g = this.gate(kind); return g.until > Date.now() && g.why ? g.why : 'лимит запросов' }
  fine(kind: string) { if (this.of(kind)) Object.assign(this.gate(kind), { until: 0, why: '', step: 0 }) }
  view(kind: string) { const l = this.of(kind), g = this.gate(kind), ms = this.wait(kind); return l && { ...l, tokens: g.tokens, why: ms > 1000 ? this.why(kind) : null, until: ms > 1000 ? new Date(Date.now() + ms).toISOString() : null } }
}
