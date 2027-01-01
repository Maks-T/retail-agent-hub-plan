import { parentPort } from 'node:worker_threads'
import vm from 'node:vm'

/** Исполняет правила из data прототипа. Здесь нет ни require, ни сети, ни файлов: только чистый язык и предел времени. */
type Data = { dump(): any; load(s: any): void; serve(x: any): { title?: string; text?: string; refused?: string }; summary?(): [string, string][]; scenes?: Record<string, { title: string; text: string; apply(): void }>; tries?: any[]; commandList?(): { name: string; fields: string[] }[] }
let run: ((name: string, arg: unknown) => any) | null = null
const LIMIT = 1500

/** Внутрь и наружу ходят только строки JSON: объекты платформы кусочку недоступны. */
const GLUE = `(() => { const D = module.exports; let first = JSON.stringify(D.dump()); const pick = (s) => D.load(JSON.parse(s ?? first));
globalThis.__go = (name, text) => { const a = JSON.parse(text); if (name === 'info') return JSON.stringify({ scenes: Object.entries(D.scenes ?? {}).map(([id, s]) => ({ id, title: s.title, text: s.text })), tries: D.tries ?? [], commands: D.commandList ? D.commandList() : [] })
pick(a.state ? JSON.stringify(a.state) : null); let r = {}
if (name === 'reset') { pick(null); const s = Object.prototype.hasOwnProperty.call(D.scenes ?? {}, a.scene) ? D.scenes[a.scene] : null; if (a.scene && !s) return JSON.stringify({ refused: 'Такой ситуации нет' }); s?.apply(); r.title = s ? s.title : '' }
if (name === 'run') r = D.serve(a.call) ?? {}
return JSON.stringify({ ...r, state: D.dump(), summary: D.summary ? D.summary() : [] }) } })()`

parentPort!.on('message', (m: { id: number; op: string; arg: any }) => {
  try {
    if (m.op === 'code') {
      const box = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })
      vm.runInContext('globalThis.module = { exports: {} }; globalThis.exports = module.exports', box)
      vm.runInContext(String(m.arg), box, { timeout: LIMIT, filename: 'data.js' })
      vm.runInContext(GLUE, box, { timeout: LIMIT })
      run = (name, arg) => { Object.defineProperty(box, '__arg', { value: JSON.stringify(arg ?? {}), configurable: true, writable: true }); return JSON.parse(vm.runInContext(`__go(${JSON.stringify(name)}, __arg)`, box, { timeout: LIMIT })) }
      return parentPort!.postMessage({ id: m.id, ok: run('info', {}) })
    }
    if (!run) throw new Error('Правила ещё не загружены')
    parentPort!.postMessage({ id: m.id, ok: run(m.op, m.arg) })
  } catch (e: any) { parentPort!.postMessage({ id: m.id, error: e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'Действие не уложилось в отведённое время' : `Правила прототипа сломались: ${String(e.message).slice(0, 200)}` }) }
})
void (0 as unknown as Data)
