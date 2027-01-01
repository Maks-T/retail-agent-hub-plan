import { get, post } from '../lib/api'
import { bus } from '../lib/model'
import { keep } from '../lib/util'

/** Какие данные видит прототип: свои или общий магазин. Выбор этого устройства. */
export const [readStore, writeStore] = keep<'mine' | 'common'>('demo.store', 'mine')
type Port = { send: (m: object) => void; v: number }
const ports = new Set<Port>()
let ids: Record<string, string> = {}
const pull = async (p: Port) => { try { const s = await get(`/demo/state?store=${readStore()}`); p.v = s.v; p.send({ demo: { state: s.state, off: false } }) } catch { p.send({ demo: { off: true } }) } }
/** Письма прототипа демо-серверу. Сам прототип в сеть не ходит. */
export function demoPort(send: (m: object) => void) {
  const p: Port = { send, v: 0 }
  ports.add(p)
  if (!ids.mine) void get('/demo').then((i) => { ids = i.stores ?? {} }, () => {})
  let line: Promise<unknown> = Promise.resolve()
  return {
    link: () => send({ demo: { link: true } }),
    said: (m: any) => {
      if (m.hello) return void pull(p)
      // ИИрис спрашивает сервис ИИ. Молчит или остановлен: она ответит сама по данным магазина
      if (m.ai) return void post('/iris', { text: String(m.text ?? '').slice(0, 500), facts: String(m.facts ?? '').slice(0, 6000) }).then((r) => send({ demo: { ai: m.ai, text: r.text } }), () => send({ demo: { ai: m.ai, text: null } }))
      // по очереди: действия одного окна не обгоняют друг друга
      line = line.then(async () => { try { const r = await post('/demo/run', { store: readStore(), name: m.name, fields: m.fields, session: m.session, patch: m.patch }); p.v = r.v; send({ demo: { n: m.n, state: r.state, refused: r.refused, off: false } }) } catch { send({ demo: { n: m.n, off: true } }) } })
    },
    close: () => { ports.delete(p) },
  }
}
export const switchStore = (s: 'mine' | 'common') => { writeStore(s); for (const p of ports) void pull(p) }
// другой человек или другое окно изменили тот же магазин
bus.addEventListener('demo', (e) => { const d = (e as CustomEvent).detail; for (const p of ports) if (d.store === '*' || (d.store === ids[readStore()] && d.v > p.v)) void pull(p) })
bus.addEventListener('open', () => { for (const p of ports) void pull(p) })
