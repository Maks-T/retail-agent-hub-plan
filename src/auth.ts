import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { Db } from './db.ts'
import { AppError, type User } from './types.ts'

const scryptAsync = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const DAY = 86_400_000

export class Auth {
  db: Db
  users: Map<string, User>
  secret = randomBytes(32)
  fails = new Map<string, { n: number; until: number }>()

  /** Подписки на уведомления лежат в базе каждого проекта. */
  onPassword: (user: string) => void = () => {}

  constructor(db: Db, users: Map<string, User>) {
    this.db = db
    this.users = users
  }

  async setPassword(id: string, password: string) {
    const u = this.users.get(id)
    if (!u?.human) throw new AppError(400, `Нет такого человека: ${id}`)
    if (password.length < 10) throw new AppError(400, 'Пароль: не меньше 10 знаков')
    const salt = randomBytes(16)
    const key = await scryptAsync(password, salt, 32)
    this.db.prepare('INSERT INTO passwords VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET hash = excluded.hash').run(id, `${salt.toString('hex')}:${key.toString('hex')}`)
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
    this.db.prepare('DELETE FROM push_subs WHERE user_id = ?').run(id)
    this.onPassword(id)
  }

  async login(id: string, password: string, ip: string) {
    const key = `${ip}|${id}`
    const f = this.fails.get(key)
    if (f && f.n >= 5 && f.until > Date.now()) throw new AppError(429, 'Слишком много попыток. Подождите 15 минут')
    const row = this.db.prepare('SELECT hash FROM passwords WHERE user_id = ?').get(id) as { hash: string } | undefined
    // при неизвестном логине считаем так же долго, чтобы не выдавать, какие логины есть
    const [salt, hash] = (row?.hash ?? `${'0'.repeat(32)}:${'0'.repeat(64)}`).split(':')
    const got = await scryptAsync(password, Buffer.from(salt, 'hex'), 32)
    if (!timingSafeEqual(got, Buffer.from(hash, 'hex')) || !row || !this.users.get(id)?.human) {
      if (this.fails.size > 10_000) this.fails.clear()
      this.fails.set(key, { n: f && f.until > Date.now() ? f.n + 1 : 1, until: Date.now() + 15 * 60_000 })
      throw new AppError(401, 'Неверный логин или пароль')
    }
    this.fails.delete(key)
    return this.session(id)
  }
  /** Вход без пароля: только для команд, запущенных на самом сервере. */
  session(id: string): string {
    if (!this.users.get(id)?.human) throw new AppError(400, `Нет участника ${id}`)
    const token = randomBytes(32).toString('base64url')
    this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(new Date().toISOString())
    this.db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(sha(token), id, new Date(Date.now() + 30 * DAY).toISOString())
    return token
  }
  logout(token: string) {
    this.db.prepare('DELETE FROM sessions WHERE hash = ?').run(sha(token))
  }
  bySession(token: string): User | null {
    const r = this.db.prepare('SELECT user_id FROM sessions WHERE hash = ? AND expires > ?').get(sha(token), new Date().toISOString()) as { user_id: string } | undefined
    const u = r && this.users.get(r.user_id)
    return u?.human ? u : null
  }

  addToken(id: string) {
    const u = this.users.get(id)
    if (!u || u.human) throw new AppError(400, `Токены выдаются только агентам: ${[...this.users.values()].filter((x) => !x.human).map((x) => x.id).join(', ')}`)
    const token = `plan_${randomBytes(32).toString('base64url')}`
    this.db.prepare('INSERT INTO tokens(hash, user_id, created) VALUES (?,?,?)').run(sha(token), id, new Date().toISOString())
    return token
  }
  /** Временный токен команды: убираем сразу после работы. */
  dropToken(token: string) {
    this.db.prepare('DELETE FROM tokens WHERE hash = ?').run(sha(token))
  }
  tokens() {
    return this.db.prepare('SELECT substr(hash,1,8) AS id, user_id, created, used FROM tokens ORDER BY created').all() as { id: string; user_id: string; created: string; used: string | null }[]
  }
  revoke(idOrUser: string) {
    return Number(this.db.prepare('DELETE FROM tokens WHERE user_id = ? OR (length(?) = 8 AND substr(hash,1,8) = ?)').run(idOrUser, idOrUser, idOrUser).changes)
  }
  byToken(token: string): User | null {
    const h = sha(token)
    const r = this.db.prepare('SELECT user_id, used FROM tokens WHERE hash = ?').get(h) as { user_id: string; used: string | null } | undefined
    const u = r && this.users.get(r.user_id)
    if (!u || u.human) return null
    if (!r.used || Date.now() - +new Date(r.used) > 60_000) this.db.prepare('UPDATE tokens SET used = ? WHERE hash = ?').run(new Date().toISOString(), h)
    return u
  }

  /** Временная ссылка на один адрес: агенту не нужно передавать токен в браузер или curl. */
  sign(method: 'GET' | 'PUT', path: string, user: User, minutes = 60, project = '') {
    const exp = Date.now() + minutes * 60_000
    const sig = this.mac(method, path, user.id, exp, project)
    return `${path}${path.includes('?') ? '&' : '?'}u=${user.id}&exp=${exp}&sig=${sig}`
  }
  private mac(method: string, path: string, user: string, exp: number, project: string) {
    return createHmac('sha256', this.secret).update(`${method}\n${path}\n${user}\n${exp}\n${project}`).digest('base64url')
  }
  bySignature(method: string, url: URL, project = ''): User | null {
    const p = new URLSearchParams(url.search)
    const [user, exp, sig] = ['u', 'exp', 'sig'].map((k) => p.get(k) ?? '')
    if (!sig || !(Number(exp) > Date.now())) return null
    for (const k of ['u', 'exp', 'sig']) p.delete(k)
    // имя файла клиент добавляет сам, в подпись оно не входит
    if (method === 'PUT') p.delete('name')
    const path = url.pathname + (p.size ? `?${p}` : '')
    const want = Buffer.from(this.mac(method, path, user, Number(exp), project))
    const got = Buffer.from(sig)
    return want.length === got.length && timingSafeEqual(want, got) ? (this.users.get(user) ?? null) : null
  }
}
