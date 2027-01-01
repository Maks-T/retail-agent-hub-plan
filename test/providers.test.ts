import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { checkUrl, isPublic } from '../src/reach.ts'
import { KINDS } from '../src/providers.ts'
import { type Site, site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'ai-')), KEY = 'sk-very-secret-key-000111222'
let s: Site, fake: Server, at = '', asked: { model: string; path: string; headers: any; body: string }[] = [], rule: Record<string, string> = {}, badKey: Record<string, string> = {}, looked: string[] = [], statsBad = 0
/** Поддельный провайдер: что ответить, решает название модели. */
before(async () => {
  fake = createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c
    if (req.url!.endsWith('/models')) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'm-1' }, { id: 'm-2' }] }))
    if (/\/(me|usage\?.*)$/.test(req.url!)) { looked.push(`${req.url} ${String(req.headers.authorization).slice(7)}`); if (statsBad < 0) return; if (statsBad) return void res.writeHead(statsBad).end('{}'); return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(req.url!.endsWith('/me') ? { account: { email: 'boss@example.com', plan: 'free' }, credit: { available: '0.000', currency: 'IDR' }, quota: { remaining: 29_000_000, limit: 30_000_000, reset_at: '2027-01-02T00:00:00Z' }, usage: { requests_today: 62, success_rate: 0.98, tokens_today: 1_000_000 } } : { groups: /day/.test(req.url!) ? [{ key: '2027-01-01', requests: 62, total_tokens: 1_000_000 }, { key: '<b>' }] : [{ key: 'glm', display_name: 'GLM', requests: 62, total_tokens: 1_000_000 }] })) }
    const model = JSON.parse(b || '{}').model ?? decodeURIComponent(req.url!.match(/models\/([^:]+)/)?.[1] ?? ''), how = badKey[String(req.headers.authorization).slice(7)] ?? rule[model] ?? 'ok'
    asked.push({ model, path: req.url!, headers: req.headers, body: b })
    if (said.length) { const t = said.shift()!; res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const x of t.match(/[\s\S]{1,7}/g)!) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: x } }] })}\n\n`); return void res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n') }
    const sse = (l: object[], end = true) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const x of l) res.write(`data: ${JSON.stringify(x)}\n\n`); if (end) res.end('data: [DONE]\n\n') }
    if (/^\d+$/.test(how)) return void res.writeHead(Number(how), { 'content-type': 'application/json', ...(how === '429' ? { 'retry-after': '3600' } : {}) }).end(JSON.stringify({ error: { message: `плохо ${KEY}` } }))
    if (how === 'silent') return
    if (how === 'move') return void res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end()
    if (how === 'cut') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Половина длинного ответа, который сейчас оборвётся' } }] })}\n\n`); return void setTimeout(() => res.destroy(), 60) }
    if (req.url!.endsWith('/messages')) return sse([{ type: 'content_block_delta', delta: { text: 'Ответ А' } }, { type: 'message_stop' }])
    if (req.url!.includes('streamGenerateContent')) return sse([{ candidates: [{ content: { parts: [{ text: 'Ответ Г' }] }, finishReason: 'STOP' }] }])
    sse([{ choices: [{ delta: { content: 'Ответ ' } }] }, { choices: [{ delta: { content: model } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }])
  })
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r)); at = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`
  s = await site(join(tmp, 'hub'), join(tmp, 'plan.db'), { secretKey: 'ab'.repeat(32), aiLocal: [at] }); await s.screens()
  s.app.spaces.get('main')!.providers.wait = 700
  await s.call('maxim', 'POST', '/api/screens/34/notes', { text: 'СЕКРЕТ ПРОЕКТА' })
})
after(async () => { await s.app.close(); fake.closeAllConnections(); fake.close(); rmSync(tmp, { recursive: true, force: true }) })
beforeEach(() => { for (const t of ['providers', 'provider_keys', 'key_limits', 'provider_use', 'chats']) s.app.core.db.exec(`DELETE FROM ${t}`); asked = []; rule = {}; again() })
/** Что модель ответит по очереди. */
let said: string[] = []
const again = () => s.app.spaces.get('main')!.assistant.times.clear()
const add = async (model: string, more: object = {}) => (await s.call('maxim', 'POST', '/api/providers', { kind: 'custom', title: model, type: 'openai', url: `${at}/v1`, model, key: KEY, data: true, ...more })).body.id as number
const ask = async (text = 'Что такое ТЗ?', more: object = {}, who = 'maxim') => {
  const r = await fetch(`${s.base}/api/assistant`, { method: 'POST', headers: await s.head(who), body: JSON.stringify({ text, ...more }) }), t = await r.text()
  if (!r.headers.get('content-type')!.includes('event-stream')) return { status: r.status, ...JSON.parse(t) }
  const l = t.split('\n\n').filter(Boolean).map((x) => JSON.parse(x.slice(6))); let out = ''
  for (const e of l) { if (e.again) out = ''; if (e.text) out += e.text }
  // сначала приходит список прочитанного, поэтому отказ виден событием, а не кодом ответа
  return { status: l.at(-1).error ? 503 : 200, text: out, again: l.some((e) => e.again), read: l.findLast((e) => e.reading)?.reading, ...l.at(-1) }
}

test('адреса: внутренние сети, логин в адресе и не https закрыты', () => {
  for (const u of ['http://api.example.com', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://10.0.0.5', 'https://192.168.1.1', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://169.254.169.254/', 'https://x.internal', 'https://a:b@api.example.com', 'https://api.example.com:8443', 'https://api.example.com/?k=1', 'https://host', 'ftp://x.y', 'https://0x7f.1/', 'https://2130706433/']) assert.throws(() => checkUrl(u), undefined, u)
  assert.equal(checkUrl('https://API.example.com/v1/chat/completions'), 'https://api.example.com/v1')
  assert.equal(checkUrl('http://127.0.0.1:11434/v1/', ['http://127.0.0.1:11434']), 'http://127.0.0.1:11434/v1')
  for (const ip of ['100.64.1.1', '172.20.0.1', 'fd00::1', '::ffff:10.0.0.1', '0.0.0.0', 'не адрес']) assert.equal(isPublic(ip), false, ip)
  assert.equal(isPublic('8.8.8.8'), true)
})
test('ключ не виден нигде: ни архитектору, ни в базе, ни в хабе, ни в ошибке', async () => {
  const id = await add('a'); rule.a = '400'
  const r = await ask()
  s.app.hub.writeAll()
  const seen = JSON.stringify([(await s.call('maxim', 'GET', '/api/providers')).body, r, s.app.core.db.prepare('SELECT * FROM providers').all(), (await s.call('maxim', 'GET', '/api/events')).body])
  assert.equal(seen.includes(KEY), false)
  assert.match(r.error, /плохо \[скрыто\]/)
  assert.equal(asked[0].headers.authorization, `Bearer ${KEY}`)
  for (const who of ['vitaly', 'andrey', 'agent-maxim']) for (const [m, p] of [['GET', ''], ['POST', ''], ['POST', '/check'], ['PATCH', `/${id}`], ['POST', '/models'], ['DELETE', `/${id}`]]) assert.equal((await s.call(who, m, `/api/providers${p}`, m === 'GET' ? undefined : {})).status, 403, `${who} ${m} ${p}`)
})
test('адрес поменяли: старый ключ туда сам не уходит', async () => {
  const id = await add('a')
  const r = await s.call('maxim', 'PATCH', `/api/providers/${id}`, { url: 'https://api.example.com/v1' })
  assert.equal(r.body.need_key, true)
  assert.equal((await s.call('maxim', 'GET', '/api/providers')).body.list[0].has_key, false)
  assert.equal((await s.call('maxim', 'POST', '/api/providers/check', { id, model: 'a' })).body.ok, false)
  // ключ из соседней строки: только для того же адреса
  const b = await add('b')
  assert.equal((await s.call('maxim', 'POST', '/api/providers', { kind: 'custom', url: `${at}/v1`, model: 'c', key_from: b })).status, 201)
  assert.equal((await s.call('maxim', 'POST', '/api/providers', { kind: 'custom', url: 'https://api.example.com', model: 'c', key_from: b })).status, 400)
})
test('переключение: ошибка, лимит, деньги, тишина, обрыв. Первый ответивший отвечает', async () => {
  for (const how of ['401', '402', '403', '404', '408', '429', '500', '503', 'silent', 'cut', 'move']) {
    s.app.core.db.exec('DELETE FROM providers'); asked = []; rule = { a: how }; await add('a'); await add('b')
    const t = Date.now(), r = await ask()
    assert.equal(r.text, 'Ответ b', how); assert.deepEqual(asked.map((x) => x.model), ['a', 'b'], how); assert.equal(r.again, how === 'cut', how); assert.ok(Date.now() - t < 3000)
    const x = (await s.call('maxim', 'GET', '/api/providers')).body.list[0]
    assert.ok(x.rest, how); const rest = Date.parse(x.rest) - Date.now(); assert.ok(how === '429' ? rest > 3_500_000 : rest < 310_000, how)
    again()
  }
})
test('400 по кругу не гоняем; никто не ответил: один круг и честный ответ', async () => {
  rule = { a: '400' }; await add('a'); await add('b')
  assert.match((await ask()).error, /a: запрос не принят/); assert.equal(asked.length, 1)
  s.app.core.db.exec('DELETE FROM providers'); asked = []; rule = { a: '500', b: '429' }; await add('a'); await add('b')
  const r = await ask()
  assert.equal(r.status, 503); assert.match(r.error, /никто не ответил.*a: .*b: лимит/); assert.equal(asked.length, 2)
  // отдыхающих сразу не трогаем
  assert.equal((await ask()).status, 503); assert.equal(asked.length, 2)
})
test('данные проекта уходят только провайдеру с галочкой', async () => {
  const a = await add('a', { data: false })
  const r = await ask('О чём экран?', { about: { screen: '34' } })
  assert.deepEqual([r.status, r.code, asked.length], [409, 'no_data', 0])
  const plain = await ask('Как принять экран?', { about: { screen: '34' }, data: false })
  assert.equal(plain.text, 'Ответ a'); assert.equal(asked[0].body.includes('СЕКРЕТ ПРОЕКТА'), false); assert.match(asked[0].body, /Данных проекта у тебя нет/)
  await add('b')
  asked = []; assert.equal((await ask('О чём экран?', { about: { screen: '34' } })).text, 'Ответ b')
  assert.deepEqual([asked.length, asked[0].model, asked[0].body.includes('СЕКРЕТ ПРОЕКТА')], [1, 'b', true])
  void a
})
test('три вида подключения, личный разговор, предел запросов', async () => {
  await add('x', { type: 'anthropic' }); assert.equal((await ask()).text, 'Ответ А'); assert.equal(asked[0].headers['x-api-key'], KEY)
  s.app.core.db.exec('DELETE FROM providers'); await add('g', { type: 'gemini' }); assert.equal((await ask('Раз', {}, 'vitaly')).text, 'Ответ Г'); assert.equal(asked[1].headers['x-goog-api-key'], KEY)
  const mine = async (w: string) => (await s.call(w, 'GET', '/api/assistant')).body.list.map((m: any) => m.text)
  assert.deepEqual(await mine('vitaly'), ['Раз', 'Ответ Г']); assert.equal((await mine('maxim')).includes('Раз'), false); assert.deepEqual(await mine('andrey'), [])
  assert.deepEqual((await s.call('maxim', 'POST', '/api/providers/models', { kind: 'custom', url: `${at}/v1`, key: KEY })).body, { from: 'провайдер', models: ['m-1', 'm-2'] })
  let last = 200; for (let i = 0; i < 10; i++) last = (await ask('Ещё', {}, 'andrey')).status
  assert.equal(last, 429)
})
test('сервис ИИ: один вход, внутри меняются провайдеры; остановили: честный отказ; ИИрис коротко и без данных проекта', async () => {
  const iris = (who = 'vitaly') => s.call(who, 'POST', '/api/iris', { text: 'Сколько пальто?', facts: 'Пальто: 5' })
  rule = { a: '500' }; await add('a', { data: false }); await add('b', { data: false })
  assert.equal((await iris()).body.text, 'Ответ b'); assert.match(asked.at(-1)!.body, /Пальто: 5/); assert.equal(asked.at(-1)!.body.includes('СЕКРЕТ ПРОЕКТА'), false)
  // медленный: рядом спрашиваем следующего, отдыхать его не отправляем
  s.app.core.db.exec('DELETE FROM providers'); rule = { c: 'silent' }; const sp = s.app.spaces.get('main')!; sp.assistant.shortWait = 8000; sp.providers.wait = 9000; await add('c'); await add('d')
  assert.equal((await iris()).body.text, 'Ответ d'); assert.equal((await s.call('maxim', 'GET', '/api/providers')).body.list[0].rest, null); sp.providers.wait = 700; assert.ok(asked.slice(-2).map((x) => x.model).join() === 'c,d')
  assert.equal((await s.call('vitaly', 'POST', '/api/providers/control', { op: 'stop' })).status, 403)
  await s.call('maxim', 'POST', '/api/providers/control', { op: 'stop' }); assert.match((await iris()).body.error, /остановлен/); assert.match((await ask()).error, /остановлен/)
  await s.call('maxim', 'POST', '/api/providers/control', { op: 'start' }); assert.equal((await iris()).status, 200); assert.equal((await iris('agent-maxim')).status, 403)
})
test('модели на старте есть, ключа в них нет; один ключ сразу всем с тем же адресом', async () => {
  const p = s.app.spaces.get('main')!.providers, rows = async () => (await s.call('maxim', 'GET', '/api/providers')).body.list as any[]
  s.app.core.db.exec("DELETE FROM meta WHERE key = 'providers_start'"); p.start()
assert.deepEqual((await rows()).map((x) => [x.model, x.has_key, x.data]), ['glm-5.3-flash-free', 'mistral-medium-free', 'lfm3-1.7b'].map((m) => [m, false, false]))
  s.app.core.db.exec('DELETE FROM providers'); p.start(); assert.equal((await rows()).length, 0)
  const a = await add('a', { key: undefined }), b = await add('b', { key: undefined })
  const other = await add('z', { key: undefined, kind: 'groq' })
  await s.call('maxim', 'PATCH', `/api/providers/${a}`, { key: 'first' }); assert.equal((await rows()).find((x) => x.id === other).has_key, false); await s.call('maxim', 'DELETE', `/api/providers/${other}`); assert.deepEqual((await rows()).map((x) => x.has_key), [true, true])
  await s.call('maxim', 'PATCH', `/api/providers/${b}`, { key: 'second' }); await ask(); assert.equal(asked.at(-1)!.headers.authorization, 'Bearer second')
})
test('перешли на платного: архитектору одно уведомление', async () => {
  rule = { a: '429' }; await add('a', { free: true }); await add('b')
  const told = () => s.app.core.events(0).filter((e) => e.kind === 'provider').length, was = told()
  await ask(); await ask(); assert.equal(told(), was + 1)
})

test('лимиты бесплатного сервиса: пауза и повтор, другая модель, другой сервис, не больше двух сразу', async () => {
  const p = s.app.spaces.get('main')!.providers, k = KINDS.find((x) => x.id === 'nararouter')!, was = { ...k.limits! }, N = { kind: 'nararouter' }, list = async () => (await s.call('maxim', 'GET', '/api/providers')).body
  const clear = () => { s.app.core.db.exec('DELETE FROM providers'); for (const g of ['', '|a', '|b']) p.gates.fine(`nararouter${g}`); asked = []; again() }
  p.retry = 30
  // 5xx: один повтор, потом следующая модель того же сервиса
  rule = { a: '503' }; await add('a', N); await add('b', N); assert.equal((await ask()).text, 'Ответ b'); assert.deepEqual(asked.map((x) => x.model), ['a', 'a', 'b'])
  // 403 и 404: не повторяем, модель отдыхает сутки; 401: весь сервис
  for (const how of ['402', '403', '404']) { clear(); rule = { a: how }; await add('a', N); await add('b', N); assert.equal((await ask()).text, 'Ответ b'); assert.deepEqual(asked.map((x) => x.model), ['a', 'b']); assert.ok(Date.parse((await list()).list[0].rest) - Date.now() > 86_000_000, how) }
  clear(); rule = { a: '401' }; await add('a', N); await add('b', N); await add('c'); assert.equal((await ask()).text, 'Ответ c'); assert.deepEqual(asked.map((x) => x.model), ['a', 'c'])
  // 429: сервис на паузе целиком, отвечает другой сервис
  clear(); rule = { a: '429' }; await add('a', N); await add('b', N); await add('c'); assert.equal((await ask()).text, 'Ответ c'); assert.deepEqual(asked.map((x) => x.model), ['a', 'c']); assert.ok((await list()).limits[0].keys[0].until)
  // пауза 2, 4, 8 секунд, сервис больше не зовём раньше времени
  clear(); const g = [0, 0, 0].map(() => { p.gates.slow('nararouter'); return Math.round(p.gates.wait('nararouter') / 1000) }); assert.deepEqual(g, [2, 4, 8])
  // два сразу: третий ждёт очереди
  clear(); rule = {}; await add('a', N); p.gates.enter('nararouter'); p.gates.enter('nararouter'); setTimeout(() => p.gates.leave('nararouter', 0), 500)
  const t = Date.now(); assert.equal((await ask()).text, 'Ответ a'); assert.ok(Date.now() - t >= 450); p.gates.leave('nararouter', 0)
  // дневной запас кончился: до полуночи не зовём
  clear(); k.limits!.tokens_day = 1; p.gates.enter('nararouter'); p.gates.leave('nararouter', 5); await add('a', N); await add('c'); assert.equal((await ask()).text, 'Ответ c'); assert.deepEqual(asked.map((x) => x.model), ['c'])
  k.limits = was
})

test('несколько ключей: лимит, деньги, плохой ключ меняют ключ, а не модель; лимиты задаёт архитектор', async () => {
  const p = s.app.spaces.get('main')!.providers, N = { kind: 'nararouter' }, call = (who: string, m: string, b: object, path = '') => s.call(who, m, `/api/providers/keys${path}`, b), view = async () => (await s.call('maxim', 'GET', '/api/providers')).body.limits[0].keys as any[]
  const keys = () => asked.map((x) => `${x.model} ${x.headers.authorization.slice(7)}`), bare = () => { for (const g of ['', '|a', '|b']) p.gates.fine(`nararouter${g}`); asked = []; again() }
  bare(); await add('a', N); await add('b', N)
  const two = (await call('maxim', 'POST', { ...N, title: 'Второй', key: 'key-two' })).body.id
  assert.equal((await call('maxim', 'POST', { ...N, key: 'key-two' })).status, 409); for (const who of ['vitaly', 'andrey', 'agent-maxim']) { assert.equal((await call(who, 'POST', { ...N, key: 'x' })).status, 403); assert.equal((await call(who, 'PATCH', { ...N, rpm: 1 })).status, 403) }
  for (const how of ['401', '402', '429']) { bare(); badKey = { [KEY]: how }; assert.equal((await ask()).text, 'Ответ a', how); assert.deepEqual(keys(), [`a ${KEY}`, 'a key-two'], how); again(); asked = []; await ask(); assert.deepEqual(keys(), ['a key-two'], how) }
  badKey = {}; bare()
  // подняли тариф: паузы сняты, новые числа видны
  assert.equal((await call('maxim', 'PATCH', { ...N, id: 0, rpm: 1, together: 0, tokens_day: 5_000_000 })).status, 200); assert.equal((await call('maxim', 'PATCH', { ...N, rpm: -1 })).status, 400)
  p.gates.enter('nararouter'); p.gates.leave('nararouter', 0); await ask(); assert.deepEqual(keys(), ['a key-two'])
  await call('maxim', 'PATCH', { ...N, id: 0, rpm: 0 }); asked = []; await ask(); assert.deepEqual(keys(), [`a ${KEY}`]); assert.deepEqual((await view()).map((x) => [x.title, x.rpm, x.together, x.tokens_day]), [['Ключ 1', 0, 0, 5_000_000], ['Второй', 30, 2, 30_000_000]])
  assert.equal(JSON.stringify((await s.call('maxim', 'GET', '/api/providers')).body).includes('key-two'), false)
  // переименовать можно и первый ключ, лимиты при этом те же
  for (const [id, title] of [[0, 'Основной'], [two, 'Запасной']]) assert.equal((await call('maxim', 'PATCH', { ...N, id, title })).status, 200)
  assert.deepEqual((await view()).map((x) => [x.title, x.tokens_day]), [['Основной', 5_000_000], ['Запасной', 30_000_000]]); assert.equal((await call('maxim', 'PATCH', { ...N, id: 0, title: ' ' })).status, 400)
  assert.equal((await call('maxim', 'DELETE', {}, `/${two}`)).status, 200); assert.equal((await view()).length, 1)
})

test('статистика сервиса: остаток и расход, без почты и ключа, ответ помним, видит только архитектор', async () => {
  const N = { kind: 'nararouter' }, get = (id: number, more = '', who = 'maxim') => s.call(who, 'GET', `/api/providers/keys/${id}/stats?kind=nararouter${more}`)
  await add('a', N); const two = (await s.call('maxim', 'POST', '/api/providers/keys', { ...N, title: 'Второй', key: 'key-two' })).body.id; looked = []; statsBad = 0
  const r = await get(0); assert.equal(r.status, 200)
  assert.deepEqual([r.body.left, r.body.limit, r.body.reset, r.body.requests, r.body.success, r.body.plan, r.body.money], [29_000_000, 30_000_000, '2027-01-02T00:00:00.000Z', 62, 0.98, 'free', 0])
  assert.deepEqual([r.body.models, r.body.days], [[{ title: 'GLM', requests: 62, tokens: 1_000_000 }], [{ day: '2027-01-01', requests: 62, tokens: 1_000_000 }]])
  assert.doesNotMatch(JSON.stringify(r.body), /boss@|secret/); assert.equal(looked.length, 3); assert.ok(looked.every((x) => x.endsWith(KEY)))
  // повтор не ходит к сервису, у другого ключа ответ свой
  await get(0); await get(0, '&fresh=1'); assert.equal(looked.length, 3); await get(two); assert.ok(looked.slice(3).every((x) => x.endsWith('key-two')) && looked.length === 6)
  for (const who of ['vitaly', 'andrey', 'agent-maxim']) assert.equal((await get(0, '', who)).status, 403)
  assert.equal((await get(999)).status, 404); assert.equal((await s.call('maxim', 'GET', '/api/providers/keys/0/stats?kind=openai')).status, 404)
  // сервис замолчал: прошлые данные остаются
  const pr = s.app.spaces.get('main')!.providers, real = Date.now; pr.statsWait = 300; statsBad = -1
  try { Date.now = () => real() + 6 * 60_000; assert.equal((await get(0)).body.left, 29_000_000) } finally { Date.now = real; statsBad = 0; pr.statsWait = 45_000 }
  // ключ не подошёл: понятные слова, помощник и список работают
  s.app.core.db.exec('DELETE FROM providers'); await add('b', { ...N, key: 'key-old' }); statsBad = 401; assert.deepEqual((await get(0)).body, { error: 'ключ не подошёл' }); statsBad = 0
  assert.equal((await s.call('maxim', 'GET', '/api/providers')).status, 200)
})

test('ключ узнаём по началу и концу: целиком его нет, короткий почти скрыт, видит только архитектор', async () => {
  await add('a', { kind: 'nararouter' }); await s.call('maxim', 'POST', '/api/providers/keys', { kind: 'nararouter', title: 'Второй', key: 'key-two' })
  const r = await s.call('maxim', 'GET', '/api/providers'), t = JSON.stringify(r.body)
  assert.deepEqual(r.body.limits[0].keys.map((k: any) => k.hint), ['sk-very-sec…1222', 'k…']); assert.equal(r.body.list[0].hint, 'sk-very-sec…1222')
  assert.ok(!t.includes(KEY) && !t.includes('key-two') && !/"key":/.test(t))
  for (const who of ['vitaly', 'andrey', 'agent-maxim']) assert.equal((await s.call(who, 'GET', '/api/providers')).status, 403)
})

test('помощник читает сам: названное, найденное, просит ещё; просьбу человек не видит, чужой код участник обсуждений не получит', async () => {
  const k = s.app.core, me = k.users.get('maxim')!; await add('a')
  k.createScreen(me, { id: '301', title: 'Продажа курьера', group: 'Г', spec: { goal: 'Курьер продаёт своё', rules: ['Несколько размеров одной модели сразу'] } }); k.createScreen(me, { id: '302', title: 'Возврат денег', group: 'Г', spec: { goal: 'Вернуть деньги' } })
  const n = k.addNote(k.users.get('vitaly')!, '302', 'Тут размеров не хватает', []).note_id, sent = (i = -1) => asked.at(i)!.body
  // названное обсуждение тянет свой экран, слова вопроса находят другой
  let r = await ask(`Что имеет в виду К-${n} про несколько размеров?`, { about: { screen: '34' } }); assert.deepEqual(r.read.slice(0, 3), ['№34', `К-${n}`, '№302']); assert.ok(r.read.includes('№301')); assert.match(sent(), /Несколько размеров одной модели сразу/); assert.match(sent(), /все экраны проекта/)
  // «то же самое» понятно по соседним замечаниям того же человека
  const m = k.addNote(k.users.get('vitaly')!, '301', 'И тут то же самое', []).note_id; again(); r = await ask(`О чём К-${m}?`); assert.ok(r.read.includes(`рядом с К-${m}`)); assert.match(sent(), new RegExp(`К-${n}, №302: Тут размеров не хватает`))
  // просит ещё: первую просьбу не показываем, вторая повторная, потом ответ
  said = ['НУЖНО: №301, №9999', '**НУЖНО:** №301', 'Это уже сделано на №301, подробности там же.']; asked = []; again(); r = await ask('Коротко', { about: { screen: '302' } })
  assert.equal(r.text, 'Это уже сделано на №301, подробности там же.'); assert.equal(asked.length, 3); assert.equal(sent(0).includes('ТЗ экрана №301'), false); assert.match(sent(1), /ТЗ экрана №301/); assert.match(sent(2), /уже прочитал: №301/); assert.ok(r.read.includes('№301'))
  const last = (await s.call('maxim', 'GET', '/api/assistant')).body.list.at(-1); assert.deepEqual([last.text, last.about.read.includes('№301')], [r.text, true])
  // просит без конца: после трёх раз отвечает тем, что есть, просьбы в ответе нет
  said = Array(4).fill('НУЖНО: №9998'); asked = []; again(); r = await ask('Ещё раз'); assert.equal(asked.length, 4); assert.match(sent(), /Больше данных не будет/); assert.match(r.text, /Не хватило данных/)
  // начал отвечать и передумал: начатое убрали
  said = ['Сейчас подробно расскажу, что здесь сделано.\nНУЖНО: №301', 'Готовый ответ, который человек и увидит.']; again(); r = await ask('И ещё', { about: { screen: '34' } }); assert.equal(r.text, 'Готовый ответ, который человек и увидит.')
  // участник обсуждений: про код ему не предлагаем и не отдаём
  const was = k.users.get('vitaly')!; k.users.set('vitaly', { ...was, guest: true }); said = ['НУЖНО: прототип №34', 'Код мне не виден, отвечаю по ТЗ экрана.']; asked = []; again()
  r = await ask('Как сделано?', { about: { screen: '34' } }, 'vitaly'); k.users.set('vitaly', was); assert.doesNotMatch(sent(0), /НУЖНО: прототип/); assert.equal(r.read.some((x: string) => x.startsWith('прототип')), false)
})
