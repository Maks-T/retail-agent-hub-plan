import { createHash } from 'node:crypto'
import type { Core } from './core.ts'
import { readSchemes, type Scheme, type SchemeNode, type Sheet } from './penpot.ts'
import type { Processes } from './processes.ts'
import { can, must } from './roles.ts'
import type { Talks } from './talks.ts'
import { AppError, isScreen, type User } from './types.ts'
import { body, json, raw, type Route, text } from './web.ts'

type Row = Record<string, any>
type Status = 'draft' | 'live' | 'old' | 'no'
const KINDS = ['step', 'if', 'start', 'end', 'break', 'process', 'group']
const MAX_FILE = 60 << 20

/** Порядок полей в файле роли не играет. */
const stable = (v: any): string => (Array.isArray(v) ? `[${v.map(stable).join()}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${stable(v[k])}`).join()}}` : JSON.stringify(v) ?? 'null')
export const schemeKey = (s: Scheme) => createHash('sha256').update(stable([s.title, s.about, s.sheets, s.notes])).digest('hex').slice(0, 16)

/** Присланную схему собираем заново по полям: лишнее отбрасываем, непонятное не принимаем. */
export function readScheme(v: unknown, id: string): Scheme {
  const bad = (t: string): never => { throw new AppError(400, `Схема ${id}: ${t}`) }
  const obj = (x: unknown, at: string): Row => (typeof x === 'object' && x && !Array.isArray(x) ? (x as Row) : bad(`${at}: нужен объект`))
  const arr = (x: unknown, at: string, max: number): unknown[] => (x === undefined ? [] : Array.isArray(x) && x.length <= max ? x : bad(`${at}: список до ${max}`))
  const str = (x: unknown, at: string, max = 2000) => (x === undefined || x === null ? '' : typeof x === 'string' && x.length <= max ? x.trim() : bad(`${at}: текст до ${max} знаков`))
  const num = (x: unknown, at: string) => (typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 50_000 ? Math.round(x) : bad(`${at}: нужно число`))
  const color = (x: unknown, at: string) => (x === null || x === undefined ? null : typeof x === 'string' && /^#[0-9a-f]{3,8}$/i.test(x) ? x : bad(`${at}: цвет вида #aabbcc`))
  const box = (x: Row, at: string) => ({ x: num(x.x, `${at}.x`), y: num(x.y, `${at}.y`), w: num(x.w, `${at}.w`), h: num(x.h, `${at}.h`) })
  const words = (x: Row, at: string) => ({ text: str(x.text, `${at}.text`), size: num(x.size ?? 14, `${at}.size`), bold: x.bold === true, color: color(x.color, `${at}.color`) ?? '#0b1324' })
  const s = obj(v, 'схема')
  const sheets = arr(s.sheets, 'sheets', 12).map((q, i): Sheet => {
    const x = obj(q, `лист ${i + 1}`), at = `лист ${i + 1}`, ids = new Set<string>()
    const nodes = arr(x.nodes, `${at}, nodes`, 300).map((y, j): SchemeNode => {
      const n = obj(y, `${at}, блок ${j + 1}`), w = `${at}, блок ${n.title || j + 1}`
      if (typeof n.id !== 'string' || !/^[\w-]{1,60}$/.test(n.id) || ids.has(n.id)) bad(`${w}: свой id, латиницей, без повторов`)
      if (!KINDS.includes(n.kind)) bad(`${w}: kind один из ${KINDS.join(', ')}`)
      const screens = arr(n.screens, `${w}, screens`, 60).map((z) => String(z).trim()); for (const z of screens) if (!isScreen(z)) bad(`${w}: «${z}» не похоже на номер экрана`)
      ids.add(n.id)
      return { id: n.id, kind: n.kind, code: n.code ? str(n.code, `${w}, code`, 40) : null, marks: arr(n.marks, `${w}, marks`, 20).map((z) => str(z, `${w}, marks`, 40)), title: str(n.title, `${w}, title`, 200), text: str(n.text, `${w}, text`), tag: str(n.tag, `${w}, tag`, 60), screens, ...box(n, w), fill: color(n.fill, w), stroke: color(n.stroke, w) }
    })
    const edges = arr(x.edges, `${at}, edges`, 600).map((y, j) => {
      const e = obj(y, `${at}, стрелка ${j + 1}`), w = `${at}, стрелка ${j + 1}`
      for (const k of ['from', 'to']) if (e[k] !== null && !ids.has(e[k])) bad(`${w}: ${k} не ведёт ни к одному блоку`)
      const lines = arr(e.lines, `${w}, lines`, 20).map((l) => { const pts = arr(l, `${w}, lines`, 60).map((p) => (Array.isArray(p) && p.length === 2 ? [num(p[0], w), num(p[1], w)] as [number, number] : bad(`${w}: точка это [x, y]`))); return pts.length > 1 ? pts : bad(`${w}: в линии нужны две точки`) })
      return { from: e.from as string | null, to: e.to as string | null, label: str(e.label, `${w}, label`, 200), lines, color: color(e.color, w) ?? '#556173', both: e.both === true }
    })
    return { title: str(x.title, `${at}, title`, 200), w: num(x.w, `${at}.w`), h: num(x.h, `${at}.h`), nodes, edges, texts: arr(x.texts, `${at}, texts`, 200).map((t) => { const o = obj(t, `${at}, texts`); return { x: num(o.x, at), y: num(o.y, at), w: num(o.w, at), ...words(o, at) } }), labels: arr(x.labels, `${at}, labels`, 400).map((t) => { const o = obj(t, `${at}, labels`); return { ...box(o, at), ...words(o, at) } }), chips: arr(x.chips, `${at}, chips`, 200).map((t) => { const o = obj(t, `${at}, chips`); return { ...box(o, at), text: str(o.text, at, 200), fill: color(o.fill, at), stroke: color(o.stroke, at) } }) }
  })
  if (!sheets.length || !sheets.some((x) => x.nodes.length)) bad('нужен хотя бы один лист с блоками')
  const seen = new Set<string>()
  const notes = arr(s.notes, 'notes', 200).map((q) => { const n = obj(q, 'notes'), code = str(n.code, 'notes.code', 40); if (!code || seen.has(code)) bad(`правило «${code}»: свой код, без повторов`); seen.add(code); return { code, title: str(n.title, `${code}, title`, 300), text: str(n.text, `${code}, text`, 3000) } })
  return { id, title: str(s.title, 'title', 200) || bad('нужно название'), about: str(s.about, 'about', 2000), sheets, notes }
}

/** Отличия словами, для человека, и id изменённых блоков, чтобы подсветить их на схеме. */
export function schemeDiff(was: Scheme | null, now: Scheme) {
  const words: string[] = [], marks: Record<string, 'new' | 'edit'> = {}, gone: string[] = []
  if (!was) return { words: [`новая схема «${now.title}»: ${now.sheets.reduce((n, x) => n + x.nodes.filter((q) => q.kind === 'step').length, 0)} шагов`], marks, gone }
  const name = (n: SchemeNode) => `«${n.title || { start: 'Начало', end: 'Конец', if: 'Выбор' }[n.kind as string] || 'блок'}»`, all = (s: Scheme) => s.sheets.flatMap((x) => x.nodes), a = new Map(all(was).map((n) => [n.id, n])), b = new Map(all(now).map((n) => [n.id, n]))
  if (was.title !== now.title) words.push(`название: было «${was.title}», стало «${now.title}»`)
  for (const n of b.values()) {
    const o = a.get(n.id)
    if (!o) { marks[n.id] = 'new'; words.push(`новый блок ${name(n)}`); continue }
    const d = [o.title !== n.title && `название было «${o.title}»`, o.text !== n.text && `пояснение: было «${o.text || 'пусто'}», стало «${n.text || 'пусто'}»`, o.screens.join() !== n.screens.join() && `экраны: было ${o.screens.map((x) => `№${x}`).join(', ') || 'нет'}, стало ${n.screens.map((x) => `№${x}`).join(', ') || 'нет'}`, o.kind !== n.kind && 'другой вид блока', o.tag !== n.tag && `пометка: «${o.tag}» → «${n.tag}»`, o.marks.join() !== n.marks.join() && `правила: было ${o.marks.join(', ') || 'нет'}, стало ${n.marks.join(', ') || 'нет'}`].filter(Boolean)
    if (d.length) { marks[n.id] = 'edit'; words.push(`${name(n)}: ${d.join('; ')}`) }
  }
  for (const n of a.values()) if (!b.has(n.id)) { gone.push(n.id); words.push(`убран блок ${name(n)}`) }
  const ways = (s: Scheme, by: Map<string, SchemeNode>) => s.sheets.flatMap((x) => x.edges.map((e) => `${e.from ? name(by.get(e.from)!) : '…'} → ${e.to ? name(by.get(e.to)!) : '…'}${e.label ? ` (${e.label})` : ''}`)), wa = ways(was, a), wb = ways(now, b)
  for (const x of wb) if (!wa.includes(x)) words.push(`новая стрелка ${x}`)
  for (const x of wa) if (!wb.includes(x)) words.push(`убрана стрелка ${x}`)
  const na = new Map(was.notes.map((n) => [n.code, n])), nb = new Map(now.notes.map((n) => [n.code, n]))
  for (const n of nb.values()) { const o = na.get(n.code); if (!o) words.push(`новое правило ${n.code}. ${n.title}`); else if (o.title !== n.title || o.text !== n.text) words.push(`правило ${n.code}: было «${o.title}. ${o.text}», стало «${n.title}. ${n.text}»`) }
  for (const n of na.values()) if (!nb.has(n.code)) words.push(`убрано правило ${n.code}. ${n.title}`)
  if (was.about !== now.about) words.push('изменено описание')
  // стрелку повернули, блок подвинули: смысл тот же
  if (!words.length && schemeKey(was) !== schemeKey(now)) words.push('изменилось только расположение')
  return { words, marks, gone }
}

/** Версии схем. Главная лежит на платформе, новая сначала черновик: человек сравнивает и публикует. */
export class Schemes {
  core: Core
  processes: Processes
  talks: Talks
  site: string
  onChange: () => void = () => {}
  constructor(core: Core, processes: Processes, talks: Talks, site = '') { this.core = core; this.processes = processes; this.talks = talks; this.site = site }
  private get db() { return this.core.db }
  private live(id: string) { return this.processes.has(id) }
  private row(id: number) { const r = this.db.prepare('SELECT * FROM scheme_versions WHERE id = ?').get(id) as Row | undefined; if (!r) throw new AppError(404, 'Такой версии схемы нет'); return r }
  private next(p: string) { return ((this.db.prepare('SELECT max(n) n FROM scheme_versions WHERE process = ?').get(p) as Row).n ?? 0) + 1 }
  private head(r: Row) { return { id: r.id as number, process: r.process as string, n: r.n as number, status: r.status as Status, why: r.why as string, author: r.author as string, at: r.at as string, by: r.by as string | null, done_at: r.done_at as string | null, title: (JSON.parse(r.data) as Scheme).title } }
  private add(p: Scheme, status: Status, why: string, author: string, by: string | null = null) { return Number(this.db.prepare('INSERT INTO scheme_versions(process, n, status, data, why, author, at, by, done_at) VALUES (?,?,?,?,?,?,?,?,?)').run(p.id, this.next(p.id), status, JSON.stringify(p), why, author, this.core.now(), by, by && this.core.now()).lastInsertRowid) }
  /** То, что действует сейчас, сохраняем перед первой правкой и после правки мимо платформы. */
  private keep(id: string) {
    const now = this.live(id)
    if (!now) return
    const r = this.db.prepare("SELECT * FROM scheme_versions WHERE process = ? AND status = 'live'").get(id) as Row | undefined
    if (r && schemeKey(JSON.parse(r.data)) === schemeKey(now)) return
    if (r) this.db.prepare("UPDATE scheme_versions SET status = 'old' WHERE id = ?").run(r.id)
    this.add(now, 'live', 'Действовала до правок на платформе', 'platform')
  }
  private put(s: Scheme) { this.processes.save([s]); this.onChange() }

  drafts() { return (this.db.prepare("SELECT * FROM scheme_versions WHERE status = 'draft' ORDER BY id").all() as Row[]).map((r) => this.head(r)) }
  history(process: string) { this.processes.raw(process); return (this.db.prepare('SELECT * FROM scheme_versions WHERE process = ? ORDER BY n DESC').all(process) as Row[]).map((r) => this.head(r)) }
  /** Версия рядом с действующей. seen: отпечаток того, с чем сравнили. */
  view(id: number) {
    const r = this.row(id), scheme = JSON.parse(r.data) as Scheme, was = this.live(r.process)
    return { ...this.head(r), scheme, was, seen: was && schemeKey(was), ...schemeDiff(was, scheme), losses: this.talks.losses([scheme]) }
  }
  /** Чем присланная схема отличается. known: такая уже действует, уже была или ждёт: снова не присылаем. */
  compare(p: Row) {
    const id = text(p.process, 'process', 20), s = readScheme(p.scheme, id), k = schemeKey(s), was = this.live(id)
    const known = (was && schemeKey(was) === k) || (this.db.prepare('SELECT data FROM scheme_versions WHERE process = ?').all(id) as Row[]).some((r) => schemeKey(JSON.parse(r.data)) === k)
    return { known: !!known, changes: schemeDiff(was, s).words }
  }
  /** Черновик. Прежний черновик того же автора к этой схеме заменяется. */
  propose(me: User, p: Row) {
    if (me.human) must(me, 'schemes', 'архитектор')
    else if (!can(me, 'schemes') && !can(me, 'talk')) must(me, 'talk')
    const id = text(p.process, 'process', 20), why = text(p.why, 'Что изменили', 500)
    if (!/^([А-ЯЁA-Z]{1,3}\d{1,2}|Общая)$/.test(id)) throw new AppError(400, 'process: код процесса, например А1')
    const was = this.live(id), draft = p.scheme !== undefined ? readScheme(p.scheme, id) : this.edit(was, id, p.ops), d = schemeDiff(was, draft)
    if (was && schemeKey(was) === schemeKey(draft)) throw new AppError(400, 'Схема не изменилась')
    return this.core.tx(() => {
      this.keep(id)
      this.db.prepare("UPDATE scheme_versions SET status = 'no', done_at = ? WHERE process = ? AND author = ? AND status = 'draft'").run(this.core.now(), id, me.id)
      const v = this.add(draft, 'draft', why, me.id)
      this.core.log(me, 'scheme', null, { process: id, title: draft.title, version_id: v, text: `прислал черновик схемы ${id}: ${why}` })
      return { version_id: v, status: 'draft', changes: d.words, losses: this.talks.losses([draft]), link: `${this.site}/#/draft/${v}`, next: 'Опубликует человек, когда сравнит' }
    })
  }
  /** Правки текстов без пересылки всей схемы. */
  private edit(was: Scheme | null, id: string, ops: unknown): Scheme {
    if (!was) throw new AppError(404, `Схемы ${id} ещё нет: пришлите её целиком в scheme`)
    if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw new AppError(400, 'scheme целиком или ops: [{ node, title, text, screens, marks, tag }] и [{ rule, title, text }]')
    const s = structuredClone(was)
    for (const o of ops as Row[]) {
      if (o.rule !== undefined) { const r = s.notes.find((n) => n.code === o.rule); if (r) { if (o.title !== undefined) r.title = o.title; if (o.text !== undefined) r.text = o.text } else s.notes.push({ code: o.rule, title: o.title ?? '', text: o.text ?? '' }); continue }
      const n = s.sheets.flatMap((x) => x.nodes).find((x) => x.id === o.node || (x.code && x.code === o.node))
      if (!n) throw new AppError(404, `Блока «${o.node}» на схеме ${id} нет`)
      for (const k of ['title', 'text', 'screens', 'marks', 'tag'] as const) if (o[k] !== undefined) (n as Row)[k] = o[k]
    }
    return readScheme(s, id)
  }
  /** Опубликовать черновик или вернуть прежнюю версию. Действующая с тех пор изменилась: сначала сравнить снова. */
  publish(me: User, id: number, seen: unknown) {
    if (!me.human) throw new AppError(403, 'Схему публикует человек')
    must(me, 'schemes', 'архитектор')
    const r = this.row(id), s = JSON.parse(r.data) as Scheme, was = this.live(r.process)
    if (r.status === 'live') throw new AppError(409, 'Эта версия уже действует')
    if ((was && schemeKey(was)) !== (seen ?? null)) throw new AppError(409, 'Схема изменилась, пока вы сравнивали. Посмотрите отличия ещё раз')
    return this.core.tx(() => {
      this.keep(r.process)
      this.db.prepare("UPDATE scheme_versions SET status = 'old' WHERE process = ? AND status = 'live'").run(r.process)
      if (r.status === 'draft') this.db.prepare("UPDATE scheme_versions SET status = 'live', by = ?, done_at = ? WHERE id = ?").run(me.id, this.core.now(), id)
      else this.add(s, 'live', `Вернули версию ${r.n}`, r.author, me.id)
      this.put(s)
      this.core.log(me, 'scheme', null, { process: r.process, title: s.title, text: r.status === 'draft' ? `схема ${r.process} опубликована: ${r.why}` : `схема ${r.process}: вернули версию ${r.n}` })
      return { ok: true }
    })
  }
  drop(me: User, id: number) {
    const r = this.row(id)
    if (r.author !== me.id) must(me, 'schemes', 'архитектор')
    if (r.status !== 'draft') throw new AppError(409, 'Это уже не черновик')
    return this.core.tx(() => { this.db.prepare("UPDATE scheme_versions SET status = 'no', by = ?, done_at = ? WHERE id = ?").run(me.id, this.core.now(), id); this.core.log(me, 'scheme', null, { process: r.process, text: `черновик схемы ${r.process} отклонён` }); return { ok: true } })
  }
  /** Текст шага или правила человек правит сразу, без черновика. Прежний остаётся в версиях. */
  fix(me: User, process: string, p: Row) {
    if (!me.human) throw new AppError(403, 'Агент присылает черновик, сразу правит человек')
    must(me, 'schemes', 'архитектор')
    const was = this.processes.raw(process), op = p.rule !== undefined ? { rule: p.rule, title: text(p.title, 'Название', 300), text: p.text ?? '' } : { node: p.node, title: text(p.title, 'Название', 200), text: p.text ?? '' }, s = this.edit(was, process, [op]), d = schemeDiff(was, s)
    if (!d.words.length) return { ok: true }
    return this.core.tx(() => {
      this.keep(process)
      this.db.prepare("UPDATE scheme_versions SET status = 'old' WHERE process = ? AND status = 'live'").run(process)
      const last = this.db.prepare("SELECT * FROM scheme_versions WHERE process = ? ORDER BY n DESC LIMIT 1").get(process) as Row
      // подряд правит один человек: одна версия, а не десять
      const more = last.by === me.id && String(last.why).startsWith('Тексты: ') && Date.parse(this.core.now()) - Date.parse(last.at) < 600_000
      if (more) this.db.prepare("UPDATE scheme_versions SET status = 'live', data = ?, why = ? WHERE id = ?").run(JSON.stringify(s), `${last.why}; ${d.words.join('; ')}`.slice(0, 1500), last.id)
      else this.add(s, 'live', `Тексты: ${d.words.join('; ')}`.slice(0, 1500), me.id, me.id)
      this.put(s)
      this.core.log(me, 'scheme', null, { process, title: s.title, text: `схема ${process}: ${d.words[0]}`.slice(0, 300) })
      return { ok: true }
    })
  }
  /** Файл Penpot ничего не затирает: что отличается, становится черновиками. */
  fromFile(me: User, file: Buffer) {
    must(me, 'schemes', 'архитектор')
    const r = readSchemes(file), made: { process: string; version_id: number; changes: string[] }[] = [], same: string[] = []
    for (const s of r.schemes) {
      const was = this.live(s.id)
      if (was && schemeKey(was) === schemeKey(s)) { same.push(s.id); continue }
      const x = this.propose(me, { process: s.id, scheme: s, why: 'Из файла Penpot' })
      made.push({ process: s.id, version_id: x.version_id, changes: x.changes })
    }
    return { drafts: made, same, skipped: r.skipped, warnings: r.warnings }
  }
  /** Команда на сервере: записать сразу, прежние оставить в версиях. */
  saveAll(me: User, list: Scheme[]) {
    return this.core.tx(() => { for (const s of list) { const was = this.live(s.id); if (was && schemeKey(was) === schemeKey(s)) continue; this.keep(s.id); this.db.prepare("UPDATE scheme_versions SET status = 'old' WHERE process = ? AND status = 'live'").run(s.id); this.add(s, 'live', 'Из файла Penpot', me.id, me.id); this.processes.save([s]) } })
  }
}
export const schemeRoutes = (x: Schemes): Route => async ({ key, p, me, req, res }) => {
  const say = (v: unknown, s = 200) => { json(res, s, v); return true }
  if (key === 'GET /schemes/drafts') return say(x.drafts())
  if (key === 'POST /schemes/compare') return say(x.compare(await body(req)))
  if (key === 'POST /schemes/drafts') return say(x.propose(me, await body(req)), 201)
  if (key === 'POST /schemes/file') return say(x.fromFile(me, await raw(req, MAX_FILE)))
  let m = p.match(/^\/schemes\/versions\/(\d+)$/)
  if (m && req.method === 'GET') return say(x.view(Number(m[1])))
  if (m && req.method === 'POST') return say(x.publish(me, Number(m[1]), (await body(req)).seen))
  if (m && req.method === 'DELETE') return say(x.drop(me, Number(m[1])))
  m = p.match(/^\/schemes\/([^/]{1,40})$/)
  // как в файле, без экранов, которые назвали шаг сами: такую же схему можно прислать обратно
  if (m && req.method === 'GET') return say(x.processes.raw(decodeURIComponent(m[1])))
  m = p.match(/^\/schemes\/([^/]{1,40})\/(versions|text)$/)
  if (m && m[2] === 'versions' && req.method === 'GET') return say(x.history(decodeURIComponent(m[1])))
  if (m && m[2] === 'text' && req.method === 'PATCH') return say(x.fix(me, decodeURIComponent(m[1]), await body(req)))
}
