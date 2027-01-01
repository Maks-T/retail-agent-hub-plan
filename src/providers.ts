import { readFileSync } from 'node:fs'
import type { Core } from './core.ts'
import { clean } from './diff.ts'
import { Gates, type Limits, midnight } from './limits.ts'
import { checkUrl, reach, read } from './reach.ts'
import { must } from './roles.ts'
import type { Secret } from './secret.ts'
import { AppError, type User } from './types.ts'
import { body, json, type Route, text } from './web.ts'

type Row = Record<string, any>
type Type = 'openai' | 'anthropic' | 'gemini'
export type Turn = { role: 'user' | 'assistant'; text: string }
export type Kind = { id: string; title: string; url: string; type: Type; models: string[]; keys: string | null; local?: boolean; limits?: Limits; stats?: boolean }
/** Что сервис сам говорит о ключе. Почту владельца и прочее не берём. */
export type Stats = { at: string; plan: string; money: number | null; currency: string; left: number | null; limit: number | null; reset: string | null; today: number | null; requests: number | null; success: number | null; models: { title: string; requests: number; tokens: number }[]; days: { day: string; requests: number; tokens: number }[] }
export const KINDS: Kind[] = JSON.parse(readFileSync(new URL('../config/providers.json', import.meta.url), 'utf8'))
/** С чем платформа начинает: модели уже в списке, остаётся ввести ключ. */
const START: { kind: string; title: string; model: string; off?: boolean }[] = JSON.parse(readFileSync(new URL('../config/providers-start.json', import.meta.url), 'utf8'))
const REST = 5 * 60_000, STATS = 5 * 60_000, MAX_TOKENS = 1500

/** Ошибка провайдера. next: можно спросить следующего. Ошибку в самом запросе по кругу не гоняем. */
class Fail extends Error { next: boolean; until: number; code: number; constructor(message: string, next: boolean, until = 0, code = 0) { super(message); this.next = next; this.until = until; this.code = code } }
const WORDS: Record<number, string> = { 401: 'ключ не подошёл', 402: 'кончились деньги', 403: 'доступ закрыт', 404: 'нет такой модели или адреса', 408: 'не успел ответить', 429: 'лимит запросов' }

export class Providers {
  core: Core
  secret: Secret
  /** Адреса, которые разрешил сам сервер: свой Ollama. */
  local: string[]
  wait = 20_000
  gates: Gates
  onChange: () => void = () => {}
  constructor(core: Core, secret: Secret, local: string[]) { this.core = core; this.secret = secret; this.local = local; this.gates = new Gates(core.db, (k) => KINDS.find((x) => x.id === k)?.limits) }
  private get db() { return this.core.db }
  private rows() { return this.db.prepare('SELECT * FROM providers ORDER BY sort, id').all() as Row[] }
  private one(id: number) { const r = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as Row | undefined; if (!r) throw new AppError(404, 'Такого провайдера нет'); return r }
  /** Один раз на проект. Убранное человеком обратно не появляется. */
  start() {
    if (this.db.prepare("SELECT 1 FROM meta WHERE key = 'providers_start'").get()) return
    this.db.prepare("INSERT INTO meta VALUES ('providers_start', ?)").run(this.core.now())
    if (this.rows().length) return
    START.forEach((s, i) => { const k = KINDS.find((x) => x.id === s.kind)!; this.db.prepare('INSERT INTO providers(kind, title, type, url, model, key, on_, data, free, sort) VALUES (?,?,?,?,?,NULL,?,0,1,?)').run(k.id, s.title, k.type, k.url, s.model, s.off ? 0 : 1, i + 1) })
  }
  /** Тот же провайдер и адрес, тот же ключ: соседям без ключа или с прежним ключом ставим новый. */
  private spread(id: number, was: string | null) {
    const r = this.one(id), at = new URL(r.url).origin, key = this.secret.open(r.key), old = (k: string) => { try { return this.secret.open(k) } catch { return null } }, prev = was && old(was)
    const near = this.rows().filter((x) => x.id !== id && x.kind === r.kind && new URL(x.url).origin === at && (!x.key || (prev && old(x.key) === prev)))
    for (const x of near) this.db.prepare('UPDATE providers SET key = ?, rest = NULL, error = NULL, error_at = NULL WHERE id = ?').run(this.secret.close(key), x.id)
    return near.map((x) => x.title as string)
  }
  /** Ключ с сервера командой: всем моделям этого провайдера сразу. */
  setKey(kind: string, key: string) {
    const rows = this.rows().filter((r) => r.kind === kind)
    if (!rows.length) throw new AppError(404, `Провайдера ${kind} в списке нет`)
    if (!key || key.length > 400 || /\s/.test(key)) throw new AppError(400, 'Ключ одной строкой, без пробелов')
    for (const r of rows) this.db.prepare('UPDATE providers SET key = ?, rest = NULL, error = NULL, error_at = NULL WHERE id = ?').run(this.secret.close(key), r.id)
    rows.forEach((r) => this.wake(r))
    return rows.map((r) => r.title as string)
  }
  /** Ключи строки по порядку: свой, потом запасные того же сервиса и адреса. У каждого свой счёт. */
  private slots(r: Row): { gate: string; key: string | null }[] {
    const more = this.gates.has(r.kind) ? (this.db.prepare('SELECT id, key FROM provider_keys WHERE kind = ? AND origin = ? ORDER BY id').all(r.kind, new URL(r.url).origin) as Row[]).map((k) => ({ gate: `${r.kind}#${k.id}`, key: k.key as string })) : []
    return [...(r.key || !more.length ? [{ gate: r.kind as string, key: r.key as string | null }] : []), ...more]
  }
  /** Сколько ждать этот ключ для этой модели, мс. */
  private hold(slot: { gate: string }, r: Row) { return Math.max(this.gates.wait(slot.gate), this.gates.wait(`${slot.gate}|${r.model}`)) }
  private wake(r: Row) { for (const k of this.slots(r)) { this.gates.fine(k.gate); this.gates.fine(`${k.gate}|${r.model}`) } }
  /** Ключ, которым можно спросить сейчас. */
  private free(r: Row) { return this.slots(r).find((k) => !this.hold(k, r)) }
  private soon(r: Row) { return Math.min(...this.slots(r).map((k) => this.hold(k, r))) }
  addKey(me: User, p: Row) {
    must(me, 'keys', 'архитектор')
    const kind = KINDS.find((k) => k.id === p.kind && k.limits), row = this.rows().find((r) => r.kind === p.kind), key = typeof p.key === 'string' ? p.key.trim() : ''
    if (!kind || !row) throw new AppError(400, 'Запасные ключи бывают у сервиса с лимитами, который есть в списке')
    return this.putKey(kind.id, key, p.title === undefined || p.title === '' ? undefined : text(p.title, 'Название', 60))
  }
  putKey(kind: string, key: string, title?: string) {
    const row = this.rows().find((r) => r.kind === kind)
    if (!row) throw new AppError(404, `Провайдера ${kind} в списке нет`)
    if (!key || key.length > 400 || /\s/.test(key)) throw new AppError(400, 'Ключ одной строкой, без пробелов')
    const same = (k: string | null) => { try { return !!k && this.secret.open(k) === key } catch { return false } }
    if (this.slots(row).some((x) => same(x.key))) throw new AppError(409, 'Такой ключ уже есть')
    const n = this.slots(row).length + 1, id = Number(this.db.prepare('INSERT INTO provider_keys(kind, origin, title, key) VALUES (?,?,?,?)').run(kind, new URL(row.url).origin, title ?? `Ключ ${n}`, this.secret.close(key)).lastInsertRowid)
    this.onChange()
    return { id, title: title ?? `Ключ ${n}` }
  }
  /** Тариф поменяли: лимиты ключа задаёт архитектор. Ключ 1 это id 0. */
  setLimits(me: User, p: Row) {
    must(me, 'keys', 'архитектор')
    const kind = KINDS.find((k) => k.id === p.kind && k.limits), id = Number(p.id ?? 0), gate = id ? `${p.kind}#${id}` : String(p.kind)
    if (!kind || (id && !this.db.prepare('SELECT 1 FROM provider_keys WHERE id = ? AND kind = ?').get(id, kind.id))) throw new AppError(404, 'Такого ключа нет')
    const now = this.gates.view(gate)!, num = (k: keyof Limits, name: string, max: number) => { const v = p[k] ?? now[k]; if (!Number.isInteger(v) || v < 0 || v > max) throw new AppError(400, `${name}: целое число от 0 до ${max}. 0: без ограничения`); return v as number }
    const l = [num('rpm', 'Запросов в минуту', 100_000), num('together', 'Запросов сразу', 1000), num('tokens_day', 'Токенов в день', 1_000_000_000_000)]
    const title = p.title === undefined ? null : text(p.title, 'Название', 60)
    if (title && id) this.db.prepare('UPDATE provider_keys SET title = ? WHERE id = ?').run(title, id)
    // первый ключ живёт у самой модели, строки в таблице у него нет
    else if (title) this.db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`key_title:${kind.id}`, title)
    this.db.prepare('INSERT INTO key_limits VALUES (?,?,?,?) ON CONFLICT(gate) DO UPDATE SET rpm = excluded.rpm, together = excluded.together, tokens_day = excluded.tokens_day').run(gate, ...l)
    // на новом тарифе закрытые модели и паузы проверяем заново
    this.db.prepare('UPDATE providers SET rest = NULL WHERE kind = ?').run(kind.id)
    for (const r of this.rows().filter((x) => x.kind === kind.id)) this.wake(r)
    this.onChange()
    return { ok: true }
  }
  /** Статистику сервис отдаёт намного медленнее, чем ответы моделей. */
  statsWait = 45_000
  private asked = new Map<string, { at: number; say: Promise<Stats | { error: string }>; good?: Stats }>()
  /** Остаток и расход по данным самого сервиса. Отвечает он медленно, поэтому ответ помним пять минут, ошибку полминуты. */
  async stats(me: User, kind: string, id: number, fresh = false): Promise<Stats | { error: string }> {
    must(me, 'keys', 'архитектор')
    const gate = id ? `${kind}#${id}` : kind, row = KINDS.find((k) => k.id === kind && k.stats) && this.rows().find((r) => r.kind === kind && (id || r.key)), slot = row && this.slots(row).find((x) => x.gate === gate && x.key)
    if (!row || !slot) throw new AppError(404, 'Статистики по этому ключу нет')
    // ключ или адрес сменили: прежний ответ не подходит
    const name = `${row.url} ${slot.key}`, old = this.asked.get(name), age = old ? Date.now() - old.at : Infinity
    if (old && age < (fresh ? 10_000 : STATS)) { const v = await old.say; if (!('error' in v) || age < 30_000) return v }
    // в этот раз промолчал: показываем прошлые данные, время у них своё
    const now: { at: number; say: Promise<Stats | { error: string }>; good?: Stats } = { at: Date.now(), good: old?.good, say: this.pull(row, slot.key!).then((v) => ('error' in v ? (/не ответил|нет связи/.test(v.error) && now.good) || v : (now.good = v))) }
    if (this.asked.size > 50) this.asked.clear()
    this.asked.set(name, now)
    return now.say
  }
  private async pull(row: Row, key: string): Promise<Stats | { error: string }> {
    const get = async (path: string): Promise<any> => {
      const r = await reach(row.url + path, { headers: this.headers({ type: row.type, key }), local: this.local, wait: this.statsWait }), t = await read(r, 1 << 20)
      if (r.status !== 200) throw new Fail(WORDS[r.status] ?? 'сервис не отдал статистику', false)
      try { return JSON.parse(t) } catch { throw new Fail('сервис ответил непонятно', false) }
    }
    const num = (v: unknown) => (v !== null && v !== '' && typeof v !== 'object' && Number.isFinite(Number(v)) ? Number(v) : null), str = (v: unknown, n: number) => (typeof v === 'string' ? clean(v).slice(0, n) : ''), list = (v: any) => (Array.isArray(v?.groups) ? (v.groups as Row[]) : [])
    try {
      // без разбивки обойдёмся, без остатка показывать нечего
      const [a, m, d] = await Promise.all([get('/me'), get('/usage?group_by=model').catch(() => null), get('/usage?group_by=day').catch(() => null)]), reset = Date.parse(a.quota?.reset_at)
      return { at: new Date().toISOString(), plan: str(a.account?.plan, 40), money: num(a.credit?.available), currency: str(a.credit?.currency, 8), left: num(a.quota?.remaining), limit: num(a.quota?.limit), reset: reset ? new Date(reset).toISOString() : null, today: num(a.usage?.tokens_today), requests: num(a.usage?.requests_today), success: num(a.usage?.success_rate),
        models: list(m).slice(0, 30).map((x) => ({ title: str(x.display_name || x.key, 80), requests: num(x.requests) ?? 0, tokens: num(x.total_tokens) ?? 0 })), days: list(d).slice(-14).map((x) => ({ day: str(x.key, 10), requests: num(x.requests) ?? 0, tokens: num(x.total_tokens) ?? 0 })).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x.day)) }
    } catch (e: any) { return { error: e.code === 'SILENCE' ? 'не ответил, попробуйте позже' : this.say(e) } }
  }
  dropKey(me: User, id: number) { must(me, 'keys', 'архитектор'); if (!this.db.prepare('DELETE FROM provider_keys WHERE id = ?').run(id).changes) throw new AppError(404, 'Такого ключа нет'); this.db.prepare("DELETE FROM key_limits WHERE gate LIKE '%#' || ?").run(id); this.onChange(); return { ok: true } }
  private month() { return this.core.now().slice(0, 7) }
  private ready(r: Row) { return this.slots(r).some((k) => k.key) || this.local.includes(new URL(r.url).origin) }

  /** Ключа здесь нет ни целиком, ни частями: только есть он или нет. */
  view() {
    const use = new Map((this.db.prepare('SELECT provider_id, count FROM provider_use WHERE month = ?').all(this.month()) as Row[]).map((r) => [r.provider_id, r.count])), now = this.core.now()
    return { running: this.running, limits: this.keys(), kinds: KINDS.filter((k) => !k.local || this.local.length).map((k) => (k.local ? { ...k, url: `${this.local[0]}/v1` } : k)), safe: this.secret.ready, list: this.rows().map((r) => { const ms = this.gates.has(r.kind) && !(r.rest && r.rest > now) ? this.soon(r) : 0; if (ms > 1000) { const k = this.slots(r)[0], g = `${k.gate}|${r.model}`; r.rest = new Date(Date.now() + ms).toISOString(); r.error = this.gates.why(this.gates.wait(g) ? g : k.gate) } return { id: r.id, kind: r.kind, title: r.title, type: r.type, url: r.url, model: r.model, on: !!r.on_, data: !!r.data, free: !!r.free, has_key: !!r.key, hint: this.hint(r.key), state: !this.ready(r) ? 'ключ не задан' : r.rest && r.rest > now ? `${r.error ?? 'отдыхает'}, попробуем в ${r.rest}` : r.error ? 'последний раз не ответил' : 'работает', rest: r.rest && r.rest > now ? r.rest : null, error: r.error, error_at: r.error_at, count: use.get(r.id) ?? 0 } }) }
  }
  /** Начало и конец ключа, чтобы узнать свой. У короткого показываем меньше, целиком не отдаём никогда. */
  private hint(box: string | null): string | null {
    if (!box) return null
    try { const k = this.secret.open(box); return k.length >= 24 ? `${k.slice(0, 11)}…${k.slice(-4)}` : `${k.slice(0, Math.min(3, k.length >> 2))}…` } catch { return null }
  }
  /** Ключи сервисов с лимитами: название, расход и края ключа. */
  private keys() {
    const out: Row[] = []
    for (const k of KINDS.filter((x) => x.limits)) {
      const rows = this.rows().filter((r) => r.kind === k.id)
      if (!rows.length) continue
      const more = (this.db.prepare('SELECT id, title, key FROM provider_keys WHERE kind = ? ORDER BY id').all(k.id) as Row[]).map(({ key, ...x }) => ({ ...x, hint: this.hint(key) })), first = rows.find((r) => r.key)
      out.push({ kind: k.id, title: k.title, stats: !!k.stats, ...k.limits, keys: [...(first ? [{ id: 0, hint: this.hint(first.key), title: (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(`key_title:${k.id}`) as Row | undefined)?.value ?? 'Ключ 1' }] : []), ...more].map((x) => ({ ...x, ...this.gates.view(x.id ? `${k.id}#${x.id}` : k.id) })) })
    }
    return out
  }
  /** Сервис ИИ включают и останавливают целиком. Кто отвечает внутри, снаружи не видно. */
  get running() { return !this.db.prepare("SELECT 1 FROM meta WHERE key = 'ai_off'").get() }
  control(me: User, op: unknown) {
    must(me, 'keys', 'архитектор')
    if (!['start', 'stop', 'restart'].includes(op as string)) throw new AppError(400, 'op: start, stop или restart')
    if (op === 'stop') this.db.prepare("INSERT OR IGNORE INTO meta VALUES ('ai_off', ?)").run(this.core.now())
    else this.db.exec("DELETE FROM meta WHERE key = 'ai_off'")
    // перезапуск снимает отдых: пробуем всех с начала
    if (op === 'restart') { this.db.exec('UPDATE providers SET rest = NULL'); for (const r of this.rows()) this.wake(r) }
    this.onChange()
    return { running: this.running }
  }
  /** Есть ли кому отвечать и можно ли ему видеть данные проекта. */
  status() { if (!this.running) return { ready: false, data: false, off: true }; const l = this.rows().filter((r) => r.on_ && this.ready(r)); return { ready: l.length > 0, data: l.some((r) => r.data) } }

  private input(p: Row, old?: Row) {
    const k = KINDS.find((x) => x.id === (p.kind ?? old?.kind)) ?? KINDS.at(-1)!, type = (p.type ?? old?.type ?? k.type) as Type
    if (!['openai', 'anthropic', 'gemini'].includes(type)) throw new AppError(400, 'Тип подключения: openai, anthropic или gemini')
    const url = p.url === undefined && old ? old.url : checkUrl(p.url || k.url, this.local), model = p.model === undefined && old ? old.model : text(p.model, 'Модель', 120)
    if (!/^[\w./:@~+-]+$/.test(model)) throw new AppError(400, 'Модель: название, как у провайдера, без пробелов')
    const key = typeof p.key === 'string' && p.key.trim() ? p.key.trim() : null
    if (key && (key.length > 400 || /[\s\x00-\x1f]/.test(key))) throw new AppError(400, 'Ключ одной строкой, без пробелов')
    let box: string | null = key ? this.secret.close(key) : null
    // тот же адрес: ключ можно взять из соседней строки
    if (!box && p.key_from !== undefined) { const from = this.one(Number(p.key_from)); if (new URL(from.url).origin !== new URL(url).origin) throw new AppError(400, 'Ключ берут у провайдера с тем же адресом'); box = from.key }
    // адрес поменяли: старый ключ на новый адрес сам не уходит
    if (!box && old) box = url === old.url ? old.key : null
    return { kind: k.id, title: text(p.title ?? old?.title ?? k.title, 'Название', 60), type, url, model, key: box, moved: !!old && url !== old.url && !box && !!old.key }
  }
  async save(me: User, p: Row, id?: number) {
    must(me, 'keys', 'архитектор')
    const old = id === undefined ? undefined : this.one(id), x = this.input(p, old), flag = (k: string, v: unknown, was: boolean) => { if (v === undefined) return was; if (typeof v !== 'boolean') throw new AppError(400, `${k}: true или false`); return v }
    const on = flag('on', p.on, old ? !!old.on_ : true), data = flag('data', p.data, old ? !!old.data : false), free = flag('free', p.free, old ? !!old.free : false)
    const fresh = !old || x.url !== old.url || x.model !== old.model || x.key !== old.key
    if (old) this.db.prepare('UPDATE providers SET kind = ?, title = ?, type = ?, url = ?, model = ?, key = ?, on_ = ?, data = ?, free = ? WHERE id = ?').run(x.kind, x.title, x.type, x.url, x.model, x.key, on ? 1 : 0, data ? 1 : 0, free ? 1 : 0, old.id)
    else id = Number(this.db.prepare('INSERT INTO providers(kind, title, type, url, model, key, on_, data, free, sort) VALUES (?,?,?,?,?,?,?,?,?,(SELECT coalesce(max(sort), 0) + 1 FROM providers))').run(x.kind, x.title, x.type, x.url, x.model, x.key, on ? 1 : 0, data ? 1 : 0, free ? 1 : 0).lastInsertRowid)
    if (fresh) { this.db.prepare('UPDATE providers SET rest = NULL, error = NULL, error_at = NULL WHERE id = ?').run(id!); this.wake(this.one(id!)) }
    const also = typeof p.key === 'string' && p.key.trim() ? this.spread(id!, old?.key ?? null) : []
    this.onChange()
    return { id: id!, ...(also.length ? { message: `Сохранено. Этот же ключ теперь и у: ${also.join(', ')}` } : {}), ...(x.moved ? { need_key: true, message: 'Адрес другой, поэтому прежний ключ убрали. Введите ключ заново' } : {}) }
  }
  remove(me: User, id: number) { must(me, 'keys', 'архитектор'); this.one(id); this.db.prepare('DELETE FROM providers WHERE id = ?').run(id); this.db.prepare('DELETE FROM provider_use WHERE provider_id = ?').run(id); this.onChange(); return { ok: true } }
  order(me: User, ids: unknown) {
    must(me, 'keys', 'архитектор')
    const have = this.rows().map((r) => r.id as number)
    if (!Array.isArray(ids) || ids.length !== have.length || [...ids].sort().join() !== [...have].sort().join()) throw new AppError(409, 'Список изменился, обновите страницу')
    ids.forEach((id, i) => this.db.prepare('UPDATE providers SET sort = ? WHERE id = ?').run(i + 1, id))
    this.onChange()
    return { ok: true }
  }
  /** Короткий запрос выбранной модели: ответ или понятная ошибка. */
  async check(me: User, p: Row) {
    must(me, 'keys', 'архитектор')
    const old = p.id === undefined ? undefined : this.one(Number(p.id)), x = this.input(p, old)
    if (!x.key && !this.local.includes(new URL(x.url).origin)) return { ok: false, error: x.moved ? 'Адрес другой: введите ключ заново' : 'Введите ключ' }
    let out = ''
    try { await this.stream(x, 'Отвечай одним словом.', [{ role: 'user', text: 'Ответь словом «работает».' }], (t) => { out += t }, 30); if (!out.trim()) return { ok: false, error: 'Ответ пустой. Попробуйте другую модель' } } catch (e: any) { return { ok: false, error: this.say(e) } }
    if (old) { this.db.prepare('UPDATE providers SET rest = NULL, error = NULL, error_at = NULL WHERE id = ?').run(old.id); this.onChange() }
    return { ok: true, text: out.trim().slice(0, 200) }
  }
  private say(e: any): string {
    const key = clean(String(e.message ?? e)).slice(0, 300)
    if (e instanceof Fail || e instanceof AppError) return key
    return e.code === 'SILENCE' ? `не ответил за ${Math.round(this.wait / 1000)} секунд` : e.code === 'ENOTFOUND' ? key : e.code === 'REDIRECT' ? key : 'нет связи'
  }
  /** Какие модели бывают: сначала сам провайдер, потом открытый справочник, потом наш короткий список. Вписать своё можно всегда. */
  async models(me: User, p: Row): Promise<{ from: string; models: string[] }> {
    must(me, 'keys', 'архитектор')
    const old = p.id === undefined ? undefined : this.one(Number(p.id)), x = this.input({ ...p, model: p.model || old?.model || 'x' }, old), kind = KINDS.find((k) => k.id === x.kind)
    try {
      const r = await reach(`${x.url}/models${x.type === 'gemini' ? '?pageSize=200' : ''}`, { headers: this.headers(x), local: this.local, wait: 8000 }), d = JSON.parse(await read(r, 8 << 20))
      const l = ((d.data ?? d.models ?? []) as Row[]).map((m) => String(m.id ?? m.name ?? '').replace(/^models\//, '')).filter(Boolean)
      if (r.status === 200 && l.length) return { from: 'провайдер', models: [...new Set(l)].slice(0, 500) }
    } catch {}
    try {
      const r = await reach('https://models.dev/api.json', { wait: 8000 }), d = JSON.parse(await read(r, 16 << 20)), l = Object.keys(d[({ gemini: 'google' } as Row)[x.kind] ?? x.kind]?.models ?? {})
      if (l.length) return { from: 'справочник', models: l.slice(0, 500) }
    } catch {}
    return { from: kind?.models.length ? 'наш список' : '', models: kind?.models ?? [] }
  }

  private headers(x: { type: Type; key: string | null }): Record<string, string> {
    const k = x.key ? this.secret.open(x.key) : ''
    return !k ? {} : x.type === 'anthropic' ? { 'x-api-key': k, 'anthropic-version': '2023-06-01' } : x.type === 'gemini' ? { 'x-goog-api-key': k } : { authorization: `Bearer ${k}` }
  }
  /** Один запрос с учётом лимитов сервиса: не чаще и не больше разом, чем он разрешает. */
  private async stream(x: { kind: string; gate?: string; type: Type; url: string; model: string; key: string | null }, system: string, turns: Turn[], put: (t: string) => void, max = MAX_TOKENS, signal?: AbortSignal) {
    const gate = x.gate ?? x.kind
    if (this.gates.wait(gate)) throw new Fail('лимит сервиса, подождите немного', true, 0, 429)
    // точного счёта сервис не прислал: считаем по длине текста, с запасом
    let size = system.length + turns.reduce((a, t) => a + t.text.length, 0), used = 0
    this.gates.enter(gate)
    try { await this.send(x, system, turns, (t) => { size += t.length; put(t) }, (n) => { used = n }, max, signal); this.gates.fine(gate) } finally { this.gates.leave(gate, used || Math.ceil(size / 2)) }
  }
  private async send(x: { kind: string; type: Type; url: string; model: string; key: string | null }, system: string, turns: Turn[], put: (t: string) => void, use: (tokens: number) => void, max: number, signal?: AbortSignal) {
    const [path, data] = x.type === 'anthropic' ? ['/messages', { model: x.model, max_tokens: max, stream: true, system, messages: turns.map((t) => ({ role: t.role, content: t.text })) }]
      : x.type === 'gemini' ? [`/models/${encodeURIComponent(x.model)}:streamGenerateContent?alt=sse`, { systemInstruction: { parts: [{ text: system }] }, contents: turns.map((t) => ({ role: t.role === 'user' ? 'user' : 'model', parts: [{ text: t.text }] })), generationConfig: { maxOutputTokens: max } }]
      : ['/chat/completions', { model: x.model, stream: true, ...(this.gates.has(x.kind) ? { stream_options: { include_usage: true } } : {}), ...(new URL(x.url).hostname === 'api.openai.com' ? { max_completion_tokens: max } : { max_tokens: max }), messages: [{ role: 'system', content: system }, ...turns.map((t) => ({ role: t.role, content: t.text }))] }]
    const r = await reach(x.url + path, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...this.headers(x) }, body: JSON.stringify(data), local: this.local, wait: this.wait, signal })
    if (r.status !== 200) {
      const t = await read(r, 64 << 10).catch(() => ''); let m = ''
      try { const d = JSON.parse(t); m = String((Array.isArray(d) ? d[0] : d).error?.message ?? d.message ?? d.error ?? '') } catch {}
      const next = [401, 402, 403, 404, 408, 429].includes(r.status) || r.status >= 500, word = WORDS[r.status] ?? (r.status >= 500 ? 'сервер провайдера не работает' : 'запрос не принят')
      throw new Fail(next ? word : `${word}${m ? `: ${clean(m).slice(0, 200)}` : ''}`, next, r.status === 429 ? (this.gates.has(x.kind) && /dail|per day|quota|token/i.test(m) ? midnight() : until(r.headers)) : 0, r.status)
    }
    let buf = '', got = false, ended = false
    for await (const c of r.body) {
      buf += c.toString('utf8')
      if (buf.length > 1 << 20) break
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
        if (!line.startsWith('data:')) continue
        const s = line.slice(5).trim()
        if (s === '[DONE]') { ended = true; continue }
        let d: any
        try { d = JSON.parse(s) } catch { continue }
        if (d.usage?.total_tokens) use(Number(d.usage.total_tokens) || 0)
        if (d.error) throw new Fail('сервер провайдера не работает', true)
        const t = x.type === 'anthropic' ? (d.type === 'content_block_delta' ? d.delta?.text : '') : x.type === 'gemini' ? d.candidates?.[0]?.content?.parts?.filter((q: any) => !q.thought).map((q: any) => q.text ?? '').join('') : d.choices?.[0]?.delta?.content
        if (d.type === 'message_stop' || d.choices?.[0]?.finish_reason || d.candidates?.[0]?.finishReason) ended = true
        if (t) { got = true; put(t) }
      }
    }
    // поток закрылся без точки: ответ оборван
    if (!ended) throw Object.assign(new Fail(got ? 'ответ оборвался' : 'пустой ответ', true))
    if (!got) throw new Fail('пустой ответ', true)
  }

  /** Записать, чем кончился запрос. true: можно идти к следующему. */
  private failed(r: Row, e: any): { text: string; next: boolean } {
    const t = this.say(e), now = this.core.now(), next = e instanceof Fail ? e.next : !(e instanceof AppError) || e.status === 403
// модель ключу не положена: само не починится, сутки её не трогаем
    const code = e instanceof Fail ? e.code : 0, long = this.gates.has(r.kind) && [403, 404].includes(code), rest = next ? new Date(Math.max((e as Fail).until || 0, Date.parse(now) + (long ? 86_400_000 : REST))).toISOString() : null
    this.db.prepare('UPDATE providers SET error = ?, error_at = ?, rest = ? WHERE id = ?').run(t, now, rest, r.id)
    this.onChange()
    return { text: t, next }
  }
  private count(r: Row) { this.db.prepare('INSERT INTO provider_use VALUES (?,?,1) ON CONFLICT DO UPDATE SET count = count + 1').run(r.id, this.month()) }
  private fine(r: Row) { if (r.error) this.db.prepare('UPDATE providers SET rest = NULL, error = NULL, error_at = NULL WHERE id = ?').run(r.id); this.onChange() }
  /** Кого можно спросить сейчас: включён, есть ключ, не отдыхает. */
  private able(data: boolean) {
    if (!this.running) throw new AppError(503, 'Сервис ИИ остановлен. Включает его архитектор в «Настройках»')
    const now = this.core.now(), all = this.rows().filter((r) => r.on_ && this.ready(r) && (!data || r.data))
    if (!all.length) throw new AppError(409, data ? 'Ни одному провайдеру не разрешены данные проекта' : 'Помощник ещё не подключён: провайдера добавляет архитектор в «Настройках»')
    return { all, list: all.filter((r) => !r.rest || r.rest <= now) }
  }

  /** Спросить по очереди. Один круг, потом честный ответ. data: можно ли отправлять данные проекта. */
  async ask(system: string, turns: Turn[], data: boolean, put: (e: { text?: string; again?: boolean }) => void, signal?: AbortSignal): Promise<{ provider: string }> {
    const { all, list } = this.able(data), why = all.filter((r) => !list.includes(r)).map((r) => `${r.title}: ${r.error ?? 'отдыхает'}`), tries = new Map<number, number>()
    let queue = [...list], waited = 0
    const pause = async (ms: number) => { waited += ms; await new Promise((r) => setTimeout(r, ms)); if (signal?.aborted) throw new AppError(499, 'Остановили') }
    while (queue.length) {
      // ключ на паузе: берём следующий ключ, потом следующую модель. Все на паузе: недолго подождём
      const r = queue.find((x) => this.free(x)), slot = r && this.free(r)
      if (!r || !slot) {
        const ms = Math.min(...queue.map((x) => this.soon(x)))
        if (waited + ms > this.patience) { why.push(...queue.map((x) => { const k = this.slots(x)[0]; return `${x.title}: ${this.gates.why(this.gates.wait(`${k.gate}|${x.model}`) ? `${k.gate}|${x.model}` : k.gate)}` })); break }
        await pause(ms); continue
      }
      let got = false
      try {
        this.count(r)
        await this.stream({ ...(r as any), ...slot }, system, turns, (t) => { got = true; put({ text: t }) }, MAX_TOKENS, signal)
        this.paid(r, all); this.fine(r)
        return { provider: r.title }
      } catch (e: any) {
        if (signal?.aborted) throw new AppError(499, 'Остановили')
        if (got) put({ again: true })
        const code = e instanceof Fail ? e.code : 0
        if (this.gates.has(r.kind) && !got) {
          if (this.spent(slot, r, e)) continue
          // временный сбой: один повтор с паузой, потом следующая модель
          const n = (tries.get(r.id) ?? 0) + 1
          tries.set(r.id, n)
          if ((code >= 500 || e.code === 'SILENCE') && n < 2) { await pause(this.retry); continue }
        }
        const f = this.failed(r, e)
        if (!f.next) throw new AppError(400, `${r.title}: ${f.text}`)
        why.push(`${r.title}: ${f.text}`)
        queue = queue.filter((x) => x.id !== r.id)
      }
    }
    throw new AppError(503, `Сейчас никто не ответил. ${why.join('. ')}. Попробуйте позже`)
  }
  /** Дело в ключе, а не в модели: 401, 402, 429. Этот ключ отдыхает, вопрос берёт следующий. */
  private spent(slot: { gate: string }, r: Row, e: any): boolean {
    const code = e instanceof Fail ? e.code : 0, day = Date.now() + 86_400_000
    if (code === 429) this.gates.slow(slot.gate, e.until)
    else if (code === 401) this.gates.rest(slot.gate, day, WORDS[401])
    else if (code === 402) this.gates.rest(`${slot.gate}|${r.model}`, day, WORDS[402])
    else return false
    this.onChange()
    return true
  }
  /** Сколько помощник ждёт своей очереди и пауза перед повтором. */
  patience = 30_000
  retry = 1500

  /** Сколько модель думала в прошлый раз: для коротких ответов быстрая идёт первой. */
  private speed = new Map<string, number>()
  /** Короткий ответ, который нужен сейчас. Молчит дольше step: рядом спрашиваем следующую модель, берём того, кто успел первым. */
  quick(system: string, question: string, limit = 14_000, step = 2500): Promise<string> {
    const { list } = this.able(false), name = (r: Row) => r.url + r.model, slow = (r: Row) => this.speed.get(name(r)) ?? 0, rows = [...list].sort((a, b) => slow(a) - slow(b)), stop = new AbortController()
    const line = rows.slice(0, 4)
    return new Promise((ok, no) => {
      let next = 0, live = 0, over = false, timer: NodeJS.Timeout
      const end = (f: () => void) => { if (over) return; over = true; clearTimeout(timer); clearTimeout(whole); stop.abort(); f() }, whole = setTimeout(() => end(() => no(new AppError(503, 'Сервис ИИ не успел ответить'))), limit)
      const go = () => {
        clearTimeout(timer)
        if (over || next >= line.length) { if (!live && !over) end(() => no(new AppError(503, 'Сейчас никто не ответил'))); return }
        const r = line[next++]
        // все ключи заняты или на паузе: эту модель пропускаем, сбоем не считаем
        const slot = this.free(r)
        if (!slot) return go()
        const from = Date.now(); let out = ''
        live++; this.count(r)
        this.stream({ ...(r as any), ...slot }, system, [{ role: 'user', text: question }], (t) => { out += t }, MAX_TOKENS, stop.signal).then(() => { this.speed.set(name(r), Date.now() - from); if (!over) this.fine(r); end(() => ok(out)) }, (e) => { live--; if (over) { this.speed.set(name(r), Math.max(slow(r), Date.now() - from)); return } if (this.gates.has(r.kind) && this.spent(slot, r, e)) next--; else this.failed(r, e); go() })
        timer = setTimeout(go, step)
      }
      go()
    })
  }
  /** Бесплатные не ответили, дошли до платного: говорим архитектору один раз, пока бесплатный не вернётся. */
  private paid(r: Row, all: Row[]) {
    const key = 'paid_told', told = this.db.prepare('SELECT 1 FROM meta WHERE key = ?').get(key)
    if (r.free) { if (told) this.db.prepare('DELETE FROM meta WHERE key = ?').run(key); return }
    if (told || !all.some((x) => x.free && x.sort < r.sort)) return
    this.db.prepare('INSERT INTO meta VALUES (?, ?)').run(key, this.core.now())
    const to = [...this.core.users.values()].filter((u) => u.kind === 'architect' && !u.off)
    if (to[0]) this.core.tx(() => this.core.log(to[0], 'provider', null, { text: `бесплатные провайдеры не отвечают, помощник перешёл на «${r.title}»`, to: to.map((u) => u.id) }))
  }
}
/** Когда кончится лимит: что сказал провайдер. */
function until(h: Record<string, any>): number {
  const a = String(h['retry-after'] ?? ''), b = String(h['x-ratelimit-reset-requests'] ?? h['x-ratelimit-reset'] ?? '')
  if (/^\d+$/.test(a)) return Date.now() + Math.min(Number(a), 86_400) * 1000
  if (a && !Number.isNaN(Date.parse(a))) return Math.min(Date.parse(a), Date.now() + 86_400_000)
  if (/^\d{10,13}$/.test(b)) return Math.min(Number(b) * (b.length < 12 ? 1000 : 1), Date.now() + 86_400_000)
  const m = b.match(/^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?$/)
  return m && m[0] ? Date.now() + ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000 : 0
}
export const providerRoutes = (x: Providers): Route => async ({ key, p, q, me, req, res }) => {
  if (!p.startsWith('/providers')) return
  must(me, 'keys', 'архитектор')
  const say = (v: unknown, s = 200) => { json(res, s, v); return true }
  if (key === 'GET /providers') return say(x.view())
  if (key === 'POST /providers/control') return say(x.control(me, (await body(req)).op))
  if (key === 'POST /providers') return say(await x.save(me, await body(req)), 201)
  if (key === 'POST /providers/keys') return say(x.addKey(me, await body(req)), 201)
  if (key === 'PATCH /providers/keys') return say(x.setLimits(me, await body(req)))
  const k = p.match(/^\/providers\/keys\/(\d+)$/), u = p.match(/^\/providers\/keys\/(\d+)\/stats$/)
  if (u && req.method === 'GET') return say(await x.stats(me, q.get('kind') ?? '', Number(u[1]), q.get('fresh') === '1'))
  if (k && req.method === 'DELETE') return say(x.dropKey(me, Number(k[1])))
  if (key === 'POST /providers/order') return say(x.order(me, (await body(req)).ids))
  if (key === 'POST /providers/check') return say(await x.check(me, await body(req)))
  if (key === 'POST /providers/models') return say(await x.models(me, await body(req)))
  const m = p.match(/^\/providers\/(\d+)$/)
  if (m && req.method === 'PATCH') return say(await x.save(me, await body(req), Number(m[1])))
  if (m && req.method === 'DELETE') return say(x.remove(me, Number(m[1])))
}
