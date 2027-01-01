import { lookup } from 'node:dns/promises'
import { request as http, type IncomingMessage } from 'node:http'
import { request as https } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { AppError } from './types.ts'

/** Списки раздельно: общий список считает любой IPv4 частью ::ffff:0:0/96. */
const closed = new BlockList(), closed6 = new BlockList()
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) closed.addSubnet(a, n, 'ipv4')
for (const [a, n] of [['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) closed6.addSubnet(a, n, 'ipv6')
export const isPublic = (ip: string) => { const v = isIP(ip); return v === 4 ? !closed.check(ip, 'ipv4') : v === 6 ? !closed6.check(ip, 'ipv6') : false }

/** Обычный адрес провайдера: только публичный HTTPS. local: адреса, которые разрешил сам сервер, например свой Ollama. */
export function checkUrl(v: unknown, local: string[] = []): string {
  const bad = (t: string) => { throw new AppError(400, t) }
  let u!: URL
  try { u = new URL(String(v ?? '').trim()) } catch { bad('Укажите адрес, например https://api.example.com/v1') }
  if (u.href.length > 255) bad('Адрес слишком длинный')
  if (u.username || u.password || u.search || u.hash) bad('В адресе не должно быть логина, вопроса и решётки')
  // полный адрес из документации тоже подходит: метод добавим сами
  const path = u.pathname.replace(/\/(chat\/completions|messages|models)\/?$/i, '').replace(/\/+$/, '')
  if (local.includes(u.origin)) return u.origin + path
  if (u.protocol !== 'https:') bad('Адрес должен начинаться с https://')
  if (u.port) bad('Адрес без своего порта. Внутренний сервер разрешают в настройках сервера')
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(host) ? !isPublic(host) : !host.includes('.') || /(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) bad('Это внутренний адрес. Такие разрешают только в настройках сервера')
  return u.origin + path
}

export type Reply = { status: number; headers: IncomingMessage['headers']; body: IncomingMessage }
/** Запрос наружу. Имя проверяем каждый раз вместе с тем, куда оно указывает, и соединяемся ровно с проверенным адресом. Переадресаций нет. */
export async function reach(url: string, o: { method?: string; headers?: Record<string, string>; body?: string; local?: string[]; wait?: number; signal?: AbortSignal }): Promise<Reply> {
  const u = new URL(url), own = (o.local ?? []).includes(u.origin)
  if (!own && u.protocol !== 'https:') throw new AppError(400, 'Только https')
  const host = u.hostname.replace(/^\[|\]$/g, ''), found = await lookup(host, { all: true }).catch(() => { throw Object.assign(new Error(`Адрес ${host} не найден`), { code: 'ENOTFOUND' }) })
  if (!own && (!found.length || found.some((a) => !isPublic(a.address)))) throw new AppError(403, `Адрес ${host} ведёт во внутреннюю сеть. Запрос не отправлен`)
  return new Promise((ok, no) => {
    const r = (u.protocol === 'https:' ? https : http)(u, { method: o.method ?? 'GET', headers: { ...o.headers, ...(o.body !== undefined ? { 'content-length': String(Buffer.byteLength(o.body)) } : {}) }, signal: o.signal, lookup: (_h, opt: any, cb: any) => (opt.all ? cb(null, found) : cb(null, found[0].address, found[0].family)) }, (res) => {
      if (res.statusCode! >= 300 && res.statusCode! < 400) { res.destroy(); return no(Object.assign(new Error('Адрес отправляет на другой адрес, такие запросы закрыты'), { code: 'REDIRECT' })) }
      ok({ status: res.statusCode!, headers: res.headers, body: res })
    })
    // тишина: ни ответа, ни следующего куска
    r.setTimeout(o.wait ?? 20_000, () => r.destroy(Object.assign(new Error('Нет ответа'), { code: 'SILENCE' })))
    r.on('error', no); r.end(o.body)
  })
}
/** Весь ответ текстом, не больше предела. */
export async function read(r: Reply, max = 2 << 20) {
  const l: Buffer[] = []
  let n = 0
  for await (const c of r.body) { if ((n += c.length) > max) { r.body.destroy(); break } l.push(c) }
  return Buffer.concat(l).toString('utf8')
}
