/** Уведомления на устройства: стандарт Web Push без сторонних библиотек (RFC 8291 шифрование, RFC 8292 подпись). */
import { createCipheriv, createECDH, createHash, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type JsonWebKey } from 'node:crypto'
import type { Core } from './core.ts'
import { isScreen, AppError, DEV_LABELS, type Event, type User } from './types.ts'

type Row = Record<string, any>
export type Sub = { endpoint: string; p256dh: string; auth: string }
export type Message = { title: string; body: string; url: string; tag: string }

/** Типы уведомлений. on: включено сразу, vote: только для тех, кто согласует. */
export const TYPES: { id: string; group: string; label: string; hint: string; on: boolean; vote?: boolean }[] = [
  { id: 'mention', group: 'Ждут меня', label: 'Меня позвали через @', hint: 'В комментарии или замечании', on: true },
  { id: 'approve', group: 'Ждут меня', label: 'Нужно моё согласие', hint: 'Предложили новую редакцию ТЗ', on: true, vote: true },
  { id: 'poll', group: 'Ждут меня', label: 'Нужен мой ответ в опросе', hint: 'Появился новый опрос', on: true, vote: true },
  { id: 'reply', group: 'Ждут меня', label: 'Ответы мне', hint: 'Ответ или реакция в ветке, где я участвую, итог моей ветки', on: true },
  { id: 'draft', group: 'Ждут меня', label: 'Агент заполнил мой черновик', hint: 'После кнопки «Попросить агента»', on: true },
  { id: 'result', group: 'ТЗ', label: 'ТЗ приняли или отклонили', hint: 'Кто-то принял решение или снял предложение', on: true },
  { id: 'money', group: 'ТЗ', label: 'Деньги и правила', hint: 'Архитектор решил то, что меняет деньги или правила', on: true },
  { id: 'spec', group: 'ТЗ', label: 'Любые предложения ТЗ', hint: 'Новая редакция любого экрана и UI kit', on: false },
  { id: 'vote', group: 'ТЗ', label: 'Голоса', hint: 'Кто согласился, возразил или отозвал голос', on: false },
  { id: 'screens', group: 'ТЗ', label: 'Карта экранов', hint: 'Экран добавили, переименовали или удалили', on: false },
  { id: 'issue', group: 'Обсуждения', label: 'Замечания к приложению', hint: 'Новые и изменение их состояния', on: true },
  { id: 'talk', group: 'Обсуждения', label: 'Все сообщения и опросы', hint: 'Комментарии, реакции, правки, закрытые ветки', on: false },
  { id: 'dev', group: 'Работа', label: 'Ход разработки', hint: 'Экран взяли в работу, проверили, сделали', on: false },
  { id: 'plan', group: 'Работа', label: 'План, таблицы и прототип', hint: 'Новые версии и сроки', on: false },
  { id: 'own_agent', group: 'Мои действия', label: 'Действия моего агента', hint: 'Из тех типов, что отмечены выше', on: false },
  { id: 'own', group: 'Мои действия', label: 'Мои собственные действия', hint: 'Подтверждение, что отправлено. Из отмеченных выше типов', on: false },
]

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url')
const raw = (s: string) => Buffer.from(s, 'base64url')
const hkdf = (salt: Uint8Array, key: Uint8Array, info: Uint8Array | string, n: number) => Buffer.from(hkdfSync('sha256', key, salt, info, n))

/** Содержимое видит только браузер получателя, служба доставки получает шифр. */
export function encrypt(sub: Sub, text: string) {
  const to = raw(sub.p256dh)
  const ec = createECDH('prime256v1')
  const from = ec.generateKeys()
  const salt = randomBytes(16)
  const key = hkdf(raw(sub.auth), ec.computeSecret(to), Buffer.concat([Buffer.from('WebPush: info\0'), to, from]), 32)
  const c = createCipheriv('aes-128-gcm', hkdf(salt, key, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, key, 'Content-Encoding: nonce\0', 12))
  const size = Buffer.alloc(5)
  size.writeUInt32BE(4096)
  size[4] = from.length
  return Buffer.concat([salt, size, from, c.update(Buffer.from(text)), c.update(Buffer.from([2])), c.final(), c.getAuthTag()])
}

/** Известные службы доставки браузеров. Другие адреса не берём: сервер не должен ходить куда попало. */
const HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com|push\.yandex\.(ru|net|com))$/
export function checkSub(v: any): Sub {
  let u: URL
  try { u = new URL(String(v?.endpoint)) } catch { throw new AppError(400, 'Браузер прислал неверный адрес уведомлений') }
  if (u.protocol !== 'https:' || u.port || u.username || u.href.length > 1000 || !HOSTS.test(u.hostname)) throw new AppError(400, `Служба уведомлений этого браузера не поддерживается: ${u.hostname.slice(0, 100)}`)
  const k = { endpoint: u.href, p256dh: String(v?.keys?.p256dh ?? ''), auth: String(v?.keys?.auth ?? '') }
  try {
    if (raw(k.auth).length !== 16 || raw(k.p256dh).length !== 65) throw 0
    // точка должна лежать на кривой
    const ec = createECDH('prime256v1'); ec.generateKeys(); ec.computeSecret(raw(k.p256dh))
  } catch { throw new AppError(400, 'Браузер прислал неверные ключи уведомлений') }
  return k
}

const cut = (t: unknown, n = 180) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s }
const TEXT: Record<string, (d: any) => string> = {
  screen: () => 'новый экран', meta: () => 'изменены название, группа или приоритет', screen_deleted: (d) => `удалён экран №${d.id} «${d.title}»`,
  proposed: (d) => `предложение, редакция ${d.n}${d.why ? `: ${d.why}` : ''}`,
  vote: (d) => (d.vote === 'yes' ? `согласие с ТЗ, редакция ${d.n}` : `против редакции ${d.n}: ${d.reason}`), vote_back: () => 'голос отозван',
  accepted: (d) => (d.skip ? 'решили: экран не делаем' : `${d.money ? 'решение про деньги или правила, ' : 'принято, '}действует редакция ${d.n}`), unaccepted: (d) => `согласование снято, редакция ${d.n} снова ждёт решения: ${d.why}`, reverted: (d) => `вернули как было, редакция ${d.to}: ${d.why}`, money: (d) => (d.on ? 'помечено: про деньги или правила' : 'пометка «про деньги» снята'), rejected: (d) => `отклонена редакция ${d.n}: ${d.reason}`,
  note: (d) => d.text || 'приложены файлы', note_edit: () => 'комментарий исправлен', note_moved: (d) => `ветка перенесена: ${d.to_place}`, note_back: () => 'удалённый комментарий вернули', note_deleted: () => 'комментарий удалён', talk_deleted: (d) => (d.old_sheets ? `убраны комментарии листов «Как в прототипе»: ${d.notes}` : 'обсуждения экрана очищены'),
  note_resolved: (d) => `обсуждение закрыто: ${d.text || 'комментарий'}`, note_reopened: (d) => `обсуждение снова открыто: ${d.text || 'комментарий'}`,
  react: (d) => (d.reaction ? `${{ yes: 'согласен', no: 'не согласен', seen: 'принято к сведению' }[d.reaction as string]}: «${d.text}»` : 'реакция убрана'),
  shots: (d) => `предложен новый снимок: ${d.text}`, shots_set: (d) => (d.take ? `снимок заменён: ${d.text}` : `снимок не подошёл: ${d.reason}`),
  links: (d) => `связи экранов: ${d.total > 1 ? `${d.total}, ` : ''}${d.changes[0]}`,
  groups: (d) => `схема: ${d.changes[0]}${d.total > 1 ? `, всего правок ${d.total}` : ''}`,
  poll: (d) => `опрос: ${d.question}`, poll_vote: (d) => `ответ на опрос «${d.question}»`, poll_closed: (d) => `опрос закрыт: ${d.question}`, poll_edit: (d) => `опрос исправлен: ${d.question}`, poll_deleted: () => 'опрос удалён',
  theme: (d) => `общая тема «${d.title}», экранов: ${d.screens.length}${d.text ? `: ${d.text}` : ''}`, theme_set: (d) => `тема «${d.title}»: ${d.changes.join(', ')}`, theme_draft: (d) => `черновик решения «${d.title}»: ${d.text}`, theme_decided: (d) => `решение по теме «${d.title}»: ${d.text}`, theme_closed: (d) => `тема «${d.title}» закрыта, всё согласовано`,
  issue: (d) => `${d.urgent ? 'срочное замечание' : 'замечание'}: ${d.text}`, issue_set: (d) => `замечание «${d.text}»: ${[...d.changes, d.comment].filter(Boolean).join(', ')}`, issue_moved: () => 'замечание перенесено',
  fix: (d) => `решено и отдано агенту: ${d.text}`, fix_ask: (d) => `агент спрашивает по правке «${d.text}»: ${d.about}`, fix_answer: (d) => `ответ агенту: ${d.text}`, fix_sent: (d) => `агент прислал правку «${d.text}»: ${d.about}`, fix_accepted: (d) => `правка принята: ${d.text}`, fix_back: (d) => `правку вернули как было: ${d.text}`, fix_dropped: (d) => `правка отменена: ${d.text}`,
  provider: (d) => d.text, article: (d) => `${d.fresh ? 'новая запись' : 'исправлена запись'} в базе знаний: ${d.title}`, article_deleted: (d) => `запись убрана из базы знаний: ${d.title}`,
  scheme: (d) => d.text, moved: (d) => d.text,
  parts: (d) => `состав прототипа: ${d.text}`,
  dev: (d) => `разработка: ${DEV_LABELS[d.to as keyof typeof DEV_LABELS]?.toLowerCase()}`,
  views: (d) => `снимки прототипа «было и стало»: ${d.count}`,
  plan: (d) => `план: ${d.changes.join('; ')}`, table: (d) => `таблица «${d.title}», версия ${d.n}: ${d.summary}`, prototype: (d) => `прототип, версия ${d.proto_n}: ${d.why}`,
}

/** Событие словами: одна фраза для уведомления и для «Нового». */
export const eventText = (kind: string, data: unknown) => (TEXT[kind] ?? (() => 'новое событие'))(data) + ((data as { by_command?: boolean } | null)?.by_command ? ' (командой на сервере)' : '')

export class Push {
  core: Core
  site: string
  /** Сеть подменяют тесты. */
  post: (url: string, init: RequestInit) => Promise<{ status: number }> = (url, init) => fetch(url, init)
  wait = 3000
  private queue = new Map<string, { list: Message[]; timer: NodeJS.Timeout }>()
  private keys: { pub: string; key: ReturnType<typeof createPrivateKey> } | null = null

  constructor(core: Core, site: string) {
    this.core = core
    this.site = site
  }
  private get db() {
    return this.core.db
  }

  /** Ключ сервера создаётся один раз и живёт в базе. В хранилище он не попадает. */
  private vapid() {
    if (this.keys) return this.keys
    let r = this.db.prepare("SELECT value FROM meta WHERE key = 'vapid'").get() as Row | undefined
    if (!r) {
      const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' })
      this.db.prepare("INSERT INTO meta VALUES ('vapid', ?)").run((r = { value: JSON.stringify(jwk) }).value)
    }
    const jwk = JSON.parse(r.value) as JsonWebKey
    return (this.keys = { pub: b64(Buffer.concat([Buffer.from([4]), raw(jwk.x!), raw(jwk.y!)])), key: createPrivateKey({ key: jwk, format: 'jwk' }) })
  }
  private person(me: User) {
    if (!me.human) throw new AppError(403, 'Уведомления настраивают люди')
  }
  private prefs(id: string): Record<string, boolean> {
    return JSON.parse((this.db.prepare('SELECT data FROM prefs WHERE user_id = ?').get(id) as Row | undefined)?.data ?? '{}')
  }
  private wants(u: User) {
    const p = this.prefs(u.id)
    return new Set(TYPES.filter((t) => (!t.vote || u.canVote) && (p[t.id] ?? t.on)).map((t) => t.id))
  }
  view(me: User) {
    this.person(me)
    const on = this.wants(me)
    return { key: this.vapid().pub, types: TYPES.filter((t) => !t.vote || me.canVote).map(({ vote: _, ...t }) => ({ ...t, on: on.has(t.id) })), devices: (this.db.prepare('SELECT endpoint, label, at FROM push_subs WHERE user_id = ? ORDER BY at').all(me.id) as Row[]).map((r) => ({ id: createHash('sha256').update(r.endpoint).digest('hex').slice(0, 16), label: r.label as string, at: r.at as string })) }
  }
  set(me: User, types: any) {
    this.person(me)
    const p = this.prefs(me.id)
    if (typeof types !== 'object' || !types) throw new AppError(400, 'types: { тип: true или false }')
    for (const [k, v] of Object.entries(types)) {
      if (!TYPES.some((t) => t.id === k) || typeof v !== 'boolean') throw new AppError(400, `Неизвестная настройка: ${k}`)
      p[k] = v
    }
    this.db.prepare('INSERT INTO prefs VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data').run(me.id, JSON.stringify(p))
    return this.view(me)
  }
  add(me: User, v: any, label: unknown) {
    this.person(me)
    const s = checkSub(v)
    // тот же браузер, но вошёл другой человек: уведомления идут новому
    this.db.prepare('INSERT INTO push_subs VALUES (?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label').run(s.endpoint, me.id, s.p256dh, s.auth, cut(label, 60) || 'Браузер', this.core.now())
    this.db.prepare('DELETE FROM push_subs WHERE user_id = ? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE user_id = ? ORDER BY at DESC, rowid DESC LIMIT 20)').run(me.id, me.id)
    return { ok: true }
  }
  /** По адресу (это устройство) или по короткому номеру из списка. */
  remove(me: User, p: { endpoint?: unknown; id?: unknown }) {
    this.person(me)
    const all = this.db.prepare('SELECT endpoint FROM push_subs WHERE user_id = ?').all(me.id) as Row[]
    const hit = all.find((r) => r.endpoint === p.endpoint || (p.id && createHash('sha256').update(r.endpoint).digest('hex').startsWith(String(p.id)) && String(p.id).length === 16))
    if (hit) this.db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(hit.endpoint)
    return { ok: true }
  }
  async test(me: User) {
    this.person(me)
    const sent = await this.deliver(me.id, { title: 'Vistegra', body: 'Уведомления работают', url: '/#/settings', tag: 'test' })
    if (!sent.all) throw new AppError(400, 'Сначала включите уведомления на этом устройстве')
    if (!sent.ok) throw new AppError(502, 'Служба уведомлений не ответила. Попробуйте ещё раз через минуту')
    return { ok: true, sent: sent.ok }
  }

  /** К каким типам относится событие для этого человека. */
  private typesFor(e: Event, u: User): string[] {
    const d = e.data as Row
    const out: string[] = []
    const k = e.kind
    if (d.to?.includes?.(u.id)) out.push('mention')
    if (d.note_id && !k.endsWith('_deleted') && /^(note|react|issue|shots|theme)/.test(k) && k !== 'note_edit' && k !== 'theme') {
      const n = this.db.prepare('SELECT author, parent_id FROM notes WHERE id = ?').get(d.note_id) as Row | undefined
      const mine = (x: string) => x === u.id || x === `agent-${u.id}`
      const root = n?.parent_id ?? d.note_id
      if (k === 'react' ? n && mine(n.author) : (k !== 'note' || n?.parent_id) && k !== 'issue' && k !== 'shots' && (this.db.prepare('SELECT author FROM notes WHERE (id = ? OR parent_id = ?) AND id <> ?').all(root, root, k === 'note' ? d.note_id : 0) as Row[]).some((r) => mine(r.author))) out.push('reply')
    }
    if (k === 'proposed') out.push('spec', 'approve')
    else if (k === 'vote' || k === 'vote_back') out.push('vote')
    else if (k === 'accepted' || k === 'rejected' || k === 'reverted' || k === 'unaccepted') out.push('result', ...(d.money ? ['money'] : []))
    else if (/^(screen|screen_deleted|meta|links|groups)$/.test(k)) out.push('screens')
    else if (k.startsWith('issue')) out.push('issue')
    else if (k === 'poll') out.push('poll', 'talk')
    else if (/^(note|react|poll|talk|shots|theme)/.test(k)) out.push('talk')
    else if (k.startsWith('fix')) out.push(k === 'fix_accepted' || k === 'fix_back' ? 'result' : 'talk')
    else if (k === 'dev') out.push('dev')
    else if (/^(plan|table|prototype)$/.test(k)) out.push('plan')
    return out
  }
  private message(e: Event): Message {
    const d = e.data as Row
    const s = e.screen_id && (this.db.prepare('SELECT id, title FROM screens WHERE id = ?').get(e.screen_id) as Row | undefined)
    const title = s ? (isScreen(s.id) ? `№${s.id}. ${s.title}` : s.title) : e.kind === 'groups' ? 'Группы экранов' : e.kind === 'plan' ? 'Проект' : e.kind === 'table' ? 'Таблицы' : e.kind === 'prototype' ? 'Прототип' : 'Vistegra'
    const scheme = d.note_id && !e.kind.endsWith('_deleted') ? this.core.schemeLink(d.note_id) : null
    const at = e.kind.endsWith('_deleted') ? '' : d.note_id ? `/note-${d.note_id}` : d.poll_id ? `/poll-${d.poll_id}` : ''
    const link = s ? `/#/s/${encodeURIComponent(s.id)}${at}` : e.kind === 'groups' ? '/#/screens' : e.kind === 'plan' ? '/#/project' : e.kind === 'table' ? `/#/tables/${d.table_id}` : e.kind === 'prototype' ? (d.build ? '/#/proto' : '/#/proto/old') : '/#/news'
    const url = d.fix_id ? `/#/fix/${d.fix_id}` : scheme && e.kind !== 'theme' ? `/${scheme.path}` : link
    const text = (TEXT[e.kind] ?? (() => 'новое событие'))(d)
    return { title: cut(scheme?.title ?? title, 80), body: cut(`${this.core.users.get(e.actor)?.name ?? e.actor}: ${text}`), url, tag: `e${e.id}` }
  }
  event(e: Event) {
    const people = this.db.prepare('SELECT DISTINCT user_id FROM push_subs').all() as Row[]
    for (const { user_id } of people) {
      const u = this.core.users.get(user_id)
      if (!u) continue
      const on = this.wants(u)
      if (e.actor === u.id && !on.has('own')) continue
      if (e.actor === `agent-${u.id}` && !on.has('own_agent') && !(e.kind === 'proposed' && on.has('approve'))) continue
      if (this.typesFor(e, u).some((t) => on.has(t))) this.enqueue(u.id, this.message(e), e.kind === 'proposed' && !!e.data.piece)
    }
  }
  draft(d: { screen_id: string; user_id: string; status: string }) {
    const u = this.core.users.get(d.user_id)
    if (d.status !== 'filled' || !u || !this.wants(u).has('draft')) return
    this.enqueue(u.id, { title: `Экран №${d.screen_id}`, body: 'Агент заполнил черновик ТЗ. Проверьте и предложите', url: `/#/s/${encodeURIComponent(d.screen_id)}/edit`, tag: `d${d.screen_id}` })
  }

  /** Ждём пару секунд: пачка событий придёт одним уведомлением. Кусочки прототипа переносят десятками, их копим дольше. */
  private enqueue(id: string, m: Message, piece = false) {
    const box = piece ? `${id} pieces` : id
    const q = this.queue.get(box)
    if (q) return void q.list.push(m)
    const timer = setTimeout(() => this.flush(id, piece), piece ? this.wait * 200 : this.wait)
    timer.unref()
    this.queue.set(box, { list: [m], timer })
  }
  async flush(id: string, piece = false) {
    const box = piece ? `${id} pieces` : id
    const q = this.queue.get(box)
    if (!q) return
    clearTimeout(q.timer)
    this.queue.delete(box)
    const list = piece && q.list.length > 1 ? [{ title: 'Прототип по экранам', body: `Новые кусочки ждут согласования: ${q.list.length}`, url: '/#/review', tag: 'pieces' }] : q.list.length > 3 ? [{ title: `Vistegra: новых событий ${q.list.length}`, body: cut(`${q.list.at(-1)!.title}. ${q.list.at(-1)!.body}`), url: '/#/news', tag: 'many' }] : q.list
    for (const m of list) await this.deliver(id, m).catch((e) => console.error('Уведомление:', e.message))
  }
  /** У второго проекта свой адрес, ссылка должна вести туда же. */
  private get home() { return new URL(this.site).pathname.replace(/^\/$/, '') }
  private async deliver(id: string, m: Message) {
    m = { ...m, url: this.home + m.url }
    const subs = this.db.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?').all(id) as Sub[]
    const done = await Promise.all(subs.map((s) => this.send(s, JSON.stringify(m))))
    return { all: subs.length, ok: done.filter(Boolean).length }
  }
  private async send(s: Sub, text: string) {
    const { pub, key } = this.vapid()
    const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
    const claims = b64(JSON.stringify({ aud: new URL(s.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: this.site }))
    const sig = b64(sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }))
    for (let i = 0; i < 3; i++) {
      try {
        const r = await this.post(s.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { authorization: `vapid t=${head}.${claims}.${sig}, k=${pub}`, ttl: '86400', urgency: 'normal', 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream' }, body: new Uint8Array(encrypt(s, text)) })
        if (r.status >= 200 && r.status < 300) return true
        // устройство отписалось или браузер удалён
        if (r.status === 404 || r.status === 410) { this.db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(s.endpoint); return false }
        if (r.status !== 429 && r.status < 500) { console.error(`Уведомление не принято: ${new URL(s.endpoint).hostname}, ответ ${r.status}`); return false }
      } catch (e: any) { if (i === 2) console.error(`Уведомление не отправлено: ${new URL(s.endpoint).hostname}, ${e.cause?.code ?? e.name}`) }
      if (i < 2) await new Promise((ok) => setTimeout(ok, this.wait ? 1000 * (i + 1) : 0))
    }
    return false
  }
  close() {
    for (const q of this.queue.values()) clearTimeout(q.timer)
    this.queue.clear()
  }
}
