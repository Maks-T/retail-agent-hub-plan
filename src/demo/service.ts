/** Демо-сервер: отдельный процесс и отдельный пользователь. Хранит тестовые данные магазинов, про платформу ничего не знает. */
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

const socket = process.env.DEMO_SOCKET ?? '/run/plan-demo/demo.sock', dir = process.env.DEMO_DIR ?? '/var/lib/plan-demo', WAIT = Number(process.env.DEMO_TIME ?? 4000)
type Store = { v: number; at: string; state: any; summary: [string, string][]; log: { at: string; who: string; title: string; text?: string; refused?: string }[] }
mkdirSync(dir, { recursive: true, mode: 0o700 })

let worker: Worker | null = null, seq = 0, info: any = null, code: { sha: string; text: string } | null = null, running = true
const wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; timer: NodeJS.Timeout }>(), stores = new Map<string, Store>()
const file = (id: string) => join(dir, `${id}.json`), codeFile = join(dir, 'data.js'), stopFile = join(dir, 'stopped')
const save = (path: string, d: string) => { writeFileSync(`${path}.part`, d, { mode: 0o600 }); renameSync(`${path}.part`, path) }

/** Правила живут в отдельном потоке с пределом памяти. Завис или упал: поток меняем, данные целы. */
function spawn() {
  const w = new Worker(new URL('./worker.ts', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 }, env: {}, execArgv: [] })
  w.on('message', (m: any) => { const x = wait.get(m.id); if (!x) return; wait.delete(m.id); clearTimeout(x.timer); m.error ? x.no(new Error(m.error)) : x.ok(m.ok) })
  const dead = () => { if (worker === w) { worker = null; for (const [, x] of wait) { clearTimeout(x.timer); x.no(new Error('Правила прототипа не уложились в память или время')) } wait.clear() } }
  w.on('error', dead); w.on('exit', dead)
  return w
}
const call = (op: string, arg: unknown) => new Promise<any>((ok, no) => {
  const id = ++seq, w = worker!
  const timer = setTimeout(() => { wait.delete(id); no(new Error('Действие не уложилось в отведённое время')); void w.terminate() }, WAIT)
  wait.set(id, { ok, no, timer }); w.postMessage({ id, op, arg })
})
async function ready() {
  if (!code) throw Object.assign(new Error('Правила прототипа ещё не загружены'), { status: 409 })
  if (!worker) { worker = spawn(); info = await call('code', code.text) }
}
const store = async (id: string): Promise<Store> => {
  let s = stores.get(id)
  if (s) return s
  if (existsSync(file(id))) try { s = JSON.parse(readFileSync(file(id), 'utf8')) as Store } catch {}
  if (!s) { await ready(); const r = await call('reset', { scene: '' }); s = { v: 1, at: new Date().toISOString(), state: r.state, summary: r.summary, log: [{ at: new Date().toISOString(), who: 'Сервер', title: 'Данные загружены: обычный день' }] }; save(file(id), JSON.stringify(s)) }
  // в памяти держим последние, остальные лежат на диске
  if (stores.size >= 12) stores.delete(stores.keys().next().value!)
  stores.set(id, s)
  return s
}
const note = (s: Store, x: Store['log'][number]) => { s.log = [x, ...s.log].slice(0, 200) }
/** Действия одного магазина идут строго по очереди: двое не продадут последнюю вещь. */
let queue: Promise<unknown> = Promise.resolve()
const turn = <T>(f: () => Promise<T>) => { const r = queue.then(f, f); queue = r.catch(() => {}); return r }

const server = createServer(async (req, res) => {
  const say = (status: number, v: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)) }
  try {
    const parts: Buffer[] = []
    let size = 0
    for await (const c of req) { if ((size += c.length) > 8 << 20) return say(413, { error: 'Слишком большой запрос' }); parts.push(c) }
    const path = (req.url ?? '/').split('?')[0], data = Buffer.concat(parts)
    // после перезапуска код есть, а правила ещё не запущены: без них не видно готовых ситуаций
    if (path === '/info' && code && !info) await turn(ready).catch(() => {})
    if (path === '/info') return say(200, { running, code: code?.sha ?? null, memory: process.memoryUsage().rss, ...(info ?? {}) })
    if (path === '/code' && req.method === 'PUT') {
      const text = data.toString('utf8'), old = { code, worker, info }
      return say(200, await turn(async () => { code = { sha: createHash('sha256').update(text).digest('hex'), text }; worker = null; try { await ready() } catch (e) { ({ code, worker, info } = old); throw e } void old.worker?.terminate(); save(codeFile, text); return { code: code.sha } }))
    }
    const b = data.length ? JSON.parse(data.toString('utf8')) : {}
    if (path === '/control') {
      if (b.op === 'stop') { running = false; save(stopFile, '') } else if (b.op === 'start' || b.op === 'restart') { running = true; rmSync(stopFile, { force: true }); if (b.op === 'restart') { void worker?.terminate(); worker = null; stores.clear() } } else return say(400, { error: 'op: stop, start или restart' })
      return say(200, { running })
    }
    if (!running) return say(503, { error: 'Демо-сервер остановлен' })
    const id = String(b.store ?? '')
    if (!/^[a-z0-9-]{1,60}$/.test(id)) return say(400, { error: 'store' })
    if (path === '/state') { const s = await turn(() => store(id)); return say(200, s) }
    if (path === '/run') return say(200, await turn(async () => {
      const s = await store(id); await ready()
      const r = await call('run', { state: s.state, call: b.call })
      if (r.refused) { if (r.title) { note(s, { at: new Date().toISOString(), who: b.who ?? '', title: r.title, refused: r.refused }); save(file(id), JSON.stringify(s)) } return { v: s.v, refused: r.refused, state: s.state, summary: s.summary } }
      Object.assign(s, { v: s.v + 1, at: new Date().toISOString(), state: r.state, summary: r.summary }); note(s, { at: s.at, who: b.who ?? '', title: r.title, text: r.text }); save(file(id), JSON.stringify(s))
      return { v: s.v, title: r.title, state: s.state, summary: s.summary }
    }))
    if (path === '/reset') return say(200, await turn(async () => { const s = await store(id); await ready(); const r = await call('reset', { scene: String(b.scene ?? '') }); if (r.refused) return r; Object.assign(s, { v: s.v + 1, at: new Date().toISOString(), state: r.state, summary: r.summary, log: [{ at: new Date().toISOString(), who: b.who ?? '', title: `Начали заново${r.title ? `: ${r.title.toLowerCase()}` : ''}` }] }); save(file(id), JSON.stringify(s)); return { v: s.v } }))
    say(404, { error: 'Нет такого адреса' })
  } catch (e: any) { if (!res.headersSent) say(e.status ?? 500, { error: String(e.message).slice(0, 300) }) }
})
if (existsSync(codeFile)) { const text = readFileSync(codeFile, 'utf8'); code = { sha: createHash('sha256').update(text).digest('hex'), text } }
running = !existsSync(stopFile)
if (existsSync(socket)) rmSync(socket)
server.listen(socket, () => { chmodSync(socket, 0o660); console.log(`Демо-сервер: ${socket}, магазинов ${readdirSync(dir).filter((f) => f.endsWith('.json')).length}`) })
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => { server.close(); process.exit(0) })
