import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Config } from './config.ts'
import { AppError, type User } from './types.ts'

/** Мелочи разговора с браузером: ответ, тело запроса, вход. */
export const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
export const body = async (req: IncomingMessage): Promise<any> => {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new AppError(415, 'Нужен Content-Type: application/json')
  const data = await raw(req, 4 << 20, 'Слишком большой запрос')
  try {
    const v = JSON.parse(data.toString('utf8'))
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch {}
  throw new AppError(400, 'Неверный JSON')
}
export const raw = async (req: IncomingMessage, max: number, big = 'Слишком большой файл') => {
  const parts: Buffer[] = []
  let size = 0
  for await (const c of req) { if ((size += c.length) > max) throw new AppError(413, big); parts.push(c) }
  return Buffer.concat(parts)
}
export const int = (v: unknown, name: string) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new AppError(400, `${name}: нужно число`)
  return n
}
export const text = (v: unknown, name: string, max: number, required = true) => {
  const t = typeof v === 'string' ? v.trim() : ''
  if (required && !t) throw new AppError(400, `${name}: заполните`)
  if (t.length > max) throw new AppError(400, `${name}: не длиннее ${max} знаков`)
  return t
}

export type Via = 'cookie' | 'token' | 'link'
/** Один запрос внутри проекта. Новые разделы получают его целиком. */
export type Ask = { key: string; p: string; q: URLSearchParams; me: User; via: Via; req: IncomingMessage; res: ServerResponse; url: URL }
/** Раздел платформы: вернул true, значит ответил. */
export type Route = (a: Ask) => Promise<boolean | void> | boolean | void

export function cookies(cfg: Config) {
  const secure = cfg.publicUrl.startsWith('https:'), NAME = secure ? '__Host-plan' : 'plan', origin = new URL(cfg.publicUrl).origin
  return {
    secure,
    read: (req: IncomingMessage) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${NAME}=`))?.slice(NAME.length + 1),
    set: (res: ServerResponse, v: string, age: number) => res.setHeader('set-cookie', `${NAME}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`),
    sameOrigin: (req: IncomingMessage) => { if (req.headers.origin !== origin) throw new AppError(403, 'Запрос с чужого адреса отклонён') },
  }
}
