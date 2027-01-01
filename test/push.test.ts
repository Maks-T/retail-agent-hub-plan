import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { Push, checkSub } from '../src/push.ts'
import type { User } from '../src/types.ts'

const USERS = JSON.parse(readFileSync(new URL('../config/users.example.json', import.meta.url), 'utf8')) as User[]
const ANNA: User = { id: 'anna', name: 'Анна', role: 'Дизайнер', human: true, canVote: false, canDev: false }
const err = (status: number, re: RegExp) => (e: any) => e.status === status && re.test(e.message)

/** Поддельный браузер: свои ключи и расшифровка по RFC 8291. */
const browser = (name: string) => {
  const ec = createECDH('prime256v1')
  const pub = ec.generateKeys()
  const auth = randomBytes(16)
  const kdf = (salt: Buffer, key: Buffer, info: Buffer, n: number) => Buffer.from(hkdfSync('sha256', key, salt, info, n))
  return {
    sub: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: pub.toString('base64url'), auth: auth.toString('base64url') } },
    open(b: Buffer) {
      const salt = b.subarray(0, 16), from = b.subarray(21, 86), data = b.subarray(86)
      const key = kdf(auth, ec.computeSecret(from), Buffer.concat([Buffer.from('WebPush: info\0'), pub, from]), 32)
      const d = createDecipheriv('aes-128-gcm', kdf(salt, key, Buffer.from('Content-Encoding: aes128gcm\0'), 16), kdf(salt, key, Buffer.from('Content-Encoding: nonce\0'), 12))
      d.setAuthTag(data.subarray(-16))
      const t = Buffer.concat([d.update(data.subarray(0, -16)), d.final()])
      assert.equal(t.at(-1), 2)
      return JSON.parse(t.subarray(0, -1).toString())
    },
  }
}
const make = () => {
  const core = new Core(openDb(':memory:'), [...USERS, ANNA])
  const push = new Push(core, 'https://plan.test')
  push.wait = 0
  const u = (id: string) => core.users.get(id)!
  const boxes: Record<string, ReturnType<typeof browser>> = {}
  const got: { who: string; m: any; init: any }[] = []
  let status = 201
  push.post = async (url, init) => { const who = url.split('/').at(-1)!; got.push({ who, init, m: boxes[who].open(Buffer.from(init.body as Uint8Array)) }); return { status } }
  const join = (id: string, name = id) => { boxes[name] = browser(name); push.add(u(id), boxes[name].sub, 'Chrome, Windows') }
  core.onEvent = (e) => push.event(e)
  core.drafts.onChange = (d) => push.draft(d)
  const take = async () => { for (const id of core.users.keys()) await push.flush(id); return got.splice(0).map((x) => [x.who, x.m.body, x.m.url]) }
  return { core, push, u, join, take, got, fail: (s: number) => (status = s) }
}

test('уведомления: каждый получает только своё', async () => {
  const { core, push, u, join, take } = make()
  for (const id of ['vitaly', 'andrey', 'maxim', 'anna']) join(id)
  const e = core.createScreen(u('andrey'), { id: '41', title: 'Отмена', group: 'Заказы', spec: { goal: 'Цель' } }).edition_id!
  // автору не пишем, наблюдателя согласие не касается
  assert.deepEqual((await take()).map((x) => x[0]).sort(), ['maxim', 'vitaly'])
  const n = core.addNote(u('andrey'), '41', 'Как тебе, @Максим?').note_id
  assert.deepEqual(await take(), [['maxim', 'Андрей: Как тебе, @Максим?', `/#/s/41/note-${n}`]])
  core.addNote(u('maxim'), '41', 'Нормально', [], n)
  assert.deepEqual((await take()).map((x) => x[0]), ['andrey'])
  core.react(u('vitaly'), n, 'yes')
  assert.deepEqual((await take()).map((x) => x.slice(0, 2)), [['andrey', 'Виталий: согласен: «Как тебе, @Максим?»']])
  push.set(u('anna'), { vote: true, talk: true })
  push.set(u('maxim'), { own: true, vote: true })
  core.vote(u('vitaly'), e, 'yes')
  assert.deepEqual((await take()).map((x) => x[0]).sort(), ['anna', 'maxim'])
  core.unvote(u('vitaly'), e)
  assert.deepEqual((await take()).map((x) => x[0]).sort(), ['anna', 'maxim'])
  // черновик приходит только тому, кто просил
  const d = core.drafts.ask(u('maxim'), { screen_id: '41' })
  core.drafts.fill(u('agent-maxim'), d.draft_id, { spec: { goal: 'x' } })
  assert.deepEqual((await take()).map((x) => [x[0], x[2]]), [['maxim', '/#/s/41/edit']])
  // решение про деньги: заказчику отдельно, даже если остальные решения он отключил
  push.set(u('vitaly'), { result: false })
  push.set(u('maxim'), { own: false, vote: false })
  core.decisions.setWeighty(u('maxim'), e, true)
  core.decisions.accept(u('maxim'), e)
  assert.deepEqual((await take()).filter((x) => x[0] === 'vitaly').map((x) => x[1]), ['Максим: решение про деньги или правила, действует редакция 1'])
  // своему агенту согласие всё равно нужно
  core.propose(u('agent-maxim'), '41', { base_n: 1, spec: { goal: 'Новая' }, why: 'Лучше' })
  assert.deepEqual((await take()).map((x) => x[0]).sort(), ['andrey', 'maxim', 'vitaly'])
})

test('уведомления: пачка одним сообщением, подпись и мёртвые устройства', async () => {
  const { core, push, u, join, take, got, fail } = make()
  join('maxim'); join('maxim', 'phone')
  for (let i = 0; i < 10; i++) core.createScreen(u('andrey'), { id: String(100 + i), title: `Экран ${i}`, group: 'Г', spec: { goal: 'Ц' } })
  await push.flush('maxim')
  assert.deepEqual(got.map((x) => [x.who, x.m.title, x.m.url]), [['maxim', 'Vistegra: новых событий 10', '/#/news'], ['phone', 'Vistegra: новых событий 10', '/#/news']])
  const [, t, k] = got[0].init.headers.authorization.match(/^vapid t=(\S+), k=(\S+)$/)
  const pub = Buffer.from(k, 'base64url')
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' })
  const [h, c, s] = t.split('.')
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')))
  assert.equal(JSON.parse(Buffer.from(c, 'base64url').toString()).aud, 'https://fcm.googleapis.com')
  assert.equal(push.view(u('maxim')).key, k)
  got.length = 0
  fail(500)
  await assert.rejects(push.test(u('maxim')), err(502, /не ответила/))
  assert.equal(got.length, 6)
  assert.equal(push.view(u('maxim')).devices.length, 2)
  fail(410)
  await push.test(u('maxim')).catch(() => {})
  assert.equal(push.view(u('maxim')).devices.length, 0)
  await take()
})

test('уведомления: чужое и неверное не принимаем', () => {
  const { push, u, join } = make()
  const good = browser('x').sub
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://evil.test/googleapis.com', 'https://fcm.googleapis.com.evil.test/', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/', 'x']) assert.throws(() => checkSub({ ...good, endpoint }), err(400, /./), endpoint)
  assert.throws(() => checkSub({ ...good, keys: { ...good.keys, p256dh: Buffer.alloc(65, 4).toString('base64url') } }), err(400, /ключи/))
  assert.throws(() => push.add(u('agent-maxim'), good, 'x'), err(403, /люди/))
  assert.throws(() => push.set(u('maxim'), { constructor: true }), err(400, /настройка/))
  join('maxim')
  const id = push.view(u('maxim')).devices[0].id
  push.remove(u('andrey'), { id })
  assert.equal(push.view(u('maxim')).devices.length, 1)
  push.remove(u('maxim'), { id })
  assert.equal(push.view(u('maxim')).devices.length, 0)
  assert.equal(push.view(u('anna')).types.some((t) => t.id === 'approve'), false)
})
