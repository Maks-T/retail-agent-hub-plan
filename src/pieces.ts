import { type Around, checkCode, describe, isCode, type Problem } from './check.ts'
import type { Core } from './core.ts'
import { hasSpec } from './spec.ts'
import type { Files } from './files.ts'
import { APP, AppError, DATA, isGuest, isScreen, KIT, SHARED, type Edition, type User } from './types.ts'
import { unzip, zip } from './zip.ts'

/** Кусочек прототипа: папка одного экрана или общая папка ui-kit, app, data. Хранится архивом у редакции, своих версий и прав у него нет. */
export type Contract = { id: string; title: string; block?: string; process: string[]; states: Record<string, string>; opens: Record<string, string>; data: string[]; mascot: Record<string, string> }
export type PieceFiles = Map<string, Buffer>
type Row = Record<string, any>

const PART = 20_000
const LIMIT = { files: 200, bytes: 20 << 20 }
const CODE_MAX = 200_000
const NAME = /^[a-z0-9][\w.-]*(\/[a-z0-9][\w.-]*){0,3}$/i
const IMG = /\.(png|jpe?g|webp|gif|svg)$/i
/** Код процесса, шага или правила. Какими буквами его пишут, решает проект. */
export const PROCESS = /^(?![ИНВ]\d)[А-ЯA-Z]{1,3}\d{1,2}((\.\d{1,2}){0,2}|-[А-ЯA-Z]\d{1,2})$/
const list = (v: unknown, name: string, max: number, ok: (x: string) => boolean, how: string, say: (t: string) => void): string[] => {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || !ok(x))) { say(`${name}: ${how}`); return [] }
  return [...new Set(v as string[])]
}
const dict = (v: unknown, name: string, ok: (k: string, x: string) => boolean, how: string, say: (t: string) => void): Record<string, string> => {
  if (v === undefined) return {}
  if (typeof v !== 'object' || !v || Array.isArray(v) || Object.entries(v).length > 60 || Object.entries(v).some(([k, x]) => typeof x !== 'string' || !ok(k, x))) { say(`${name}: ${how}`); return {} }
  return v as Record<string, string>
}

export class Pieces {
  core: Core
  files: Files
  private open = new Map<string, PieceFiles>()
  private heads = new Map<string, Contract | null>()
  constructor(core: Core, files: Files) {
    this.core = core
    this.files = files
  }

  /** Кусочки, которые меняются вместе: проверяем их друг с другом, а не с прежними. */
  private beside: Map<string, PieceFiles> | null = null
  checkAll(list: Map<string, PieceFiles>): Problem[] {
    this.beside = list
    try { return [...list].flatMap(([id, files]) => this.check(id, files).map((p) => ({ ...p, piece: id }))) } finally { this.beside = null }
  }
  pack(files: PieceFiles) {
    return zip([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, d]) => ({ name, data: d })), null)
  }

  read(sha: string): PieceFiles {
    let x = this.open.get(sha)
    if (!x) {
      const f = this.core.file(sha)
      if (!f) throw new AppError(404, 'Архива кусочка нет в хранилище')
      x = unzip(this.files.read(f), LIMIT)
      if (this.open.size >= 40) this.open.delete(this.open.keys().next().value!)
    } else this.open.delete(sha)
    this.open.set(sha, x)
    return x
  }
  contract(sha: string): Contract | null {
    if (!this.heads.has(sha)) {
      // потерянный архив не должен закрывать карту и карточку экрана
      try {
        const raw = this.read(sha).get('screen.json')
        this.heads.set(sha, raw ? (JSON.parse(raw.toString('utf8')) as Contract) : null)
      } catch (e: any) { console.error('Кусочек:', e.message); return null }
    }
    return this.heads.get(sha)!
  }
  /** Кусочек карточки: draft берёт предложение, иначе согласованный, а пока его нет, предложенный. */
  current(id: string, draft = false): { n: number; sha: string; accepted: boolean } | null {
    if (!this.core.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(id)) return null
    const s = this.core.editionsNow(id)
    const ed = [draft ? s.open : s.actual, draft ? s.actual : s.open].find((e) => e?.piece_sha)
    return ed ? { n: ed.n, sha: ed.piece_sha!, accepted: ed.status === 'accepted' } : null
  }
  /** Общие кусочки, рядом с которыми проверяется этот. */
  around(card: string, mine?: PieceFiles, opens?: Record<string, string>): Around {
    const get = (id: string) => {
      const files = id === card ? mine : this.beside?.get(id) ?? (this.current(id, true) && this.read(this.current(id, true)!.sha))
      return files ? describe(files) : null
    }
    return { kit: get(KIT), app: get(APP), data: get(DATA), opens }
  }

  list(q: { process?: string } = {}) {
    if (q.process !== undefined && !PROCESS.test(q.process)) throw new AppError(400, 'process: код со схемы, например А1-И5 или А1.2')
    const out: Row[] = []
    for (const s of this.core.listScreens()) {
      if (!isScreen(s.id) && !SHARED.includes(s.id)) continue
      if (q.process && !isScreen(s.id)) continue
      const p = this.current(s.id)
      const c = p && this.contract(p.sha)
      // П1.2 находит и П1.2.3: это шаг внутри него
      if (q.process && !c?.process.some((x) => x === q.process || x.startsWith(`${q.process}.`) || (/^[А-ЯA-Z]{1,3}\d+$/.test(q.process!) && x.startsWith(`${q.process}-`)))) continue
      out.push({ id: s.id, title: s.title, block: c?.block ?? null, piece: !!p, accepted: !!p?.accepted, ...(q.process ? { process: c!.process } : {}) })
    }
    return out
  }

  view(id: string, q: { file?: string; part?: number; n?: number; draft?: boolean } = {}) {
    if ((id === APP || id === DATA) && !this.core.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(id)) return { id, latest_n: 0, piece: false, hint: 'Карточки ещё нет: put_piece с base_n = 0 создаст её' }
    const now = this.core.editionsNow(id)
    const eds = this.core.editionsOf(id)
    const last = eds[0]
    const ed: Edition | undefined = q.n === undefined ? (last?.piece_sha && last.status !== 'rejected' ? last : ([now.open, now.actual].find((e) => e?.piece_sha) ?? undefined)) : eds.find((e) => e.n === q.n)
    if (q.n !== undefined && !ed) throw new AppError(404, `Редакции ${q.n} нет`)
    const head = { id, latest_n: last?.n ?? 0 }
    if (!ed?.piece_sha) {
      if (q.file) throw new AppError(404, `У карточки «${id}» ещё нет кусочка`)
      return { ...head, piece: false, hint: 'Кусочка ещё нет. Добавьте его через put_piece с base_n = latest_n' }
    }
    const files = this.read(ed.piece_sha)
    if (q.file !== undefined) {
      const data = files.get(q.file)
      if (!data) throw new AppError(404, `Файла «${q.file}» нет. Есть: ${[...files.keys()].join(', ')}`)
      if (!text(q.file)) return { ...head, file: q.file, size: data.length, binary: true, sha: null, hint: 'Это картинка или шрифт, текстом не отдаём' }
      return { ...head, n: ed.n, file: q.file, ...parts(data.toString('utf8'), q.part) }
    }
    return {
      ...head, piece: true, n: ed.n, state: ed.status, accepted: ed.status === 'accepted', contract: this.contract(ed.piece_sha) ?? undefined,
      files: [...files].map(([file, d]) => ({ file, size: d.length })),
    }
  }

  /** Проверяет папку целиком. Пустой список значит, что её можно сохранять. */
  check(card: string, files: PieceFiles): Problem[] {
    const out: Problem[] = []
    const say = (file: string, t: string) => out.push({ file, line: 1, text: t })
    let total = 0
    for (const [f, d] of files) {
      total += d.length
      if (!NAME.test(f) || f.includes('..')) say(f, 'Имя файла: латинские буквы, цифры, точка, дефис, не глубже трёх папок')
      const font = card === KIT && /\.woff2$/i.test(f), css = card === KIT && f.endsWith('.css')
      if (!isCode(f) && !IMG.test(f) && !font && !css && !/\.(json|md)$/.test(f)) say(f, /\.css$/.test(f) ? 'Стили бывают только в ui-kit. Нужного нет: предложите его изменение' : 'Такой файл положить нельзя. Можно: .tsx, .ts, .json, картинки')
      if (/(^|\/)(package|tsconfig|jsconfig)[^/]*\.json$/i.test(f)) say(f, 'Настройки сборки из кусочка не берутся. Уберите файл')
      if (text(f) && d.length > CODE_MAX) say(f, `Файл больше ${CODE_MAX / 1000} КБ. Разбейте его, картинки кладите отдельными файлами`)
      if (IMG.test(f) && !/\.svg$/i.test(f) && !picture(d)) say(f, 'Внутри не картинка PNG, JPG, WebP или GIF')
      if (f.endsWith('.json')) try { JSON.parse(d.toString('utf8')) } catch (e: any) { say(f, `Неверный JSON: ${e.message}`) }
    }
    if (files.size > LIMIT.files) say('', `Файлов больше ${LIMIT.files}`)
    if (total > LIMIT.bytes) say('', `Кусочек больше ${LIMIT.bytes >> 20} МБ`)
    if (out.length) return out
    let opens: Record<string, string> | undefined
    if (isScreen(card)) {
      if (!files.has('screen.tsx')) say('screen.tsx', 'Нужен файл screen.tsx: сам экран')
      if (!files.has('screen.json')) say('screen.json', 'Нужен файл screen.json: контракт')
      else opens = this.checkContract(card, JSON.parse(files.get('screen.json')!.toString('utf8')), (t) => say('screen.json', t))
    } else if (!files.has('index.tsx') && !files.has('index.ts')) say('index.tsx', 'Нужен файл index.tsx: что кусочек отдаёт остальным')
    return [...out, ...checkCode(card, files, this.around(card, files, opens))]
  }
  private checkContract(card: string, c: Row, say: (t: string) => void) {
    if (typeof c !== 'object' || !c || Array.isArray(c)) { say('Контракт: объект с полями id, title, states, opens'); return {} }
    const extra = Object.keys(c).filter((k) => !['id', 'title', 'block', 'process', 'states', 'opens', 'data', 'mascot'].includes(k))
    if (extra.length) say(`Неизвестные поля: ${extra.join(', ')}`)
    if (c.id !== card) say(`id: должно быть "${card}"`)
    if (typeof c.title !== 'string' || !c.title.trim() || c.title.length > 200) say('title: название экрана')
    if (c.block !== undefined && !/^[a-z][a-z0-9-]{0,39}$/.test(String(c.block))) say('block: короткий ключ блока, например orders')
    list(c.process, 'process', 40, (x) => PROCESS.test(x), 'список кодов со схем, например "А1-И5" или "А1.2.3"', say)
    const states = dict(c.states, 'states', (k, x) => /^[a-z][\w-]{0,39}$/.test(k) && !!x.trim(), 'хотя бы одно состояние, ключ латиницей: { "default": "Обычный вид" }', say)
    if (c.states === undefined || !Object.keys(states).length) say('states: нужно хотя бы одно состояние, например { "default": "Обычный вид" }')
    list(c.data, 'data', 40, (x) => /^[a-z][\w-]{0,39}$/i.test(x), 'список разделов тестовых данных, например "orders"', say)
    const mascot = dict(c.mascot, 'mascot', (_k, x) => !!x, 'поза для состояния: { "offline": "offline" }', say)
    for (const k of Object.keys(mascot)) if (!Object.hasOwn(states, k)) say(`mascot: состояния «${k}» нет в states`)
    const opens = dict(c.opens, 'opens', (k) => !!k.trim(), 'кнопка и номер экрана: { "Назад": "32" }', say)
    for (const [k, to] of Object.entries(opens)) if (!isScreen(to) || !this.core.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(to)) say(`opens: кнопка «${k}» ведёт на №${to}, такого экрана нет`)
    return opens
  }
  /** Переходы хранит платформа, а не контракт: показываем, где они разошлись. */
  private linkNotes(id: string, opens: Record<string, string>) {
    const low = (x: string) => x.replace(/\s+/g, ' ').trim().toLocaleLowerCase('ru')
    const mine = this.core.links.list().filter((l) => l.from === id)
    const key = this.core.plan.blockOf(id)
    const block = this.contract(this.current(id, true)!.sha)?.block
    const apart = key && block !== key ? [`block: в плане экран стоит в блоке «${key}», в кусочке ${block ? `«${block}»` : 'не указан'}. Главный план`] : []
    return apart.concat(Object.entries(opens).flatMap(([k, to]) => {
      const same = mine.filter((l) => low(l.action) === low(k))
      if (!same.length || same.some((l) => l.to === to)) return []
      return [`Кнопка «${k}»: в связях платформы ведёт ${same[0].to ? `на №${same[0].to}` : 'никуда'}, в кусочке на №${to}. Поправьте одно из двух`]
    }))
  }

  /** Новая редакция с изменённым кусочком. files меняет файлы целиком (null удаляет), edits правит текст точечно. */
  save(me: User, id: string, p: { base_n?: number; files?: Row; edits?: Row[]; replace?: boolean; spec?: unknown; why?: string; dry_run?: boolean }) {
    if (isGuest(me)) throw new AppError(403, 'Кусочки меняют участники проекта. Напишите предложение комментарием')
    if (!isScreen(id) && !SHARED.includes(id)) throw new AppError(400, 'Кусочки бывают у экранов с номером, ui-kit, app и data')
    const own = id === APP || id === DATA
    if (own && !me.canDev) throw new AppError(403, 'Общие кусочки app и data меняют архитектор, менеджер и их агенты')
    if ((p.files === undefined) === (p.edits === undefined)) throw new AppError(400, 'Передайте одно из двух: files или edits')
    const made = own && !this.core.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(id)
    if (made && p.base_n !== undefined && p.base_n !== 0) throw new AppError(409, 'Карточки ещё нет: base_n должен быть 0')
    const eds = made ? [] : this.core.editionsOf(id)
    const last = eds[0]
    if (!made && p.base_n !== (last?.n ?? 0)) throw new AppError(409, p.base_n === undefined ? `Укажите base_n: номер редакции, которую вы прочитали. Сейчас последняя ${last?.n ?? 0}` : `Карточку уже изменили: последняя редакция ${last?.n ?? 0}, вы читали ${p.base_n}. Прочитайте кусочек заново`)
    const from = last?.status === 'rejected' ? eds.find((e) => e.status === 'accepted') : last
    const old: PieceFiles = from?.piece_sha ? this.read(from.piece_sha) : new Map()
    const next = p.files ? this.put(old, p.files, p.replace === true) : this.edit(old, p.edits!)
    const problems = this.check(id, next)
    if (problems.length) throw new PieceError(problems)
    const data = this.pack(next)
    const changed = [...new Set([...old.keys(), ...next.keys()])].filter((f) => !old.has(f) || !next.has(f) || !old.get(f)!.equals(next.get(f)!))
    if (p.dry_run === true) return { dry_run: true, ok: true, changed_files: changed }
    if (!changed.length && p.spec === undefined) return { unchanged: true, n: last?.n ?? 0 }
    const ref = this.files.store(data, `${id}.zip`, 'application/zip')
    const why = p.why?.trim() || `Кусочек прототипа: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` и ещё ${changed.length - 5}` : ''}`
    return this.core.tx(() => {
      if (made) {
        const max = this.core.db.prepare('SELECT max(sort) s FROM screens').get() as Row
        const title = id === APP ? 'Оболочка прототипа' : 'Тестовые данные прототипа'
        this.core.db.prepare('INSERT INTO screens(id, title, grp, sort, base) VALUES (?,?,?,?,?)').run(id, title, (this.core.db.prepare("SELECT grp FROM screens WHERE id IN ('ui-kit','общие')").get() as Row | undefined)?.grp ?? 'Общее', (max.s ?? 0) + 1, '')
        this.core.log(me, 'screen', id, { title })
      }
      this.core.addFile(me, ref)
      const open = eds.find((e) => e.status === 'proposed')
      const lost = open ? this.core.votes(open.id).length : 0
      const r = this.core.proposeIn(me, id, { base_n: made ? 0 : p.base_n, piece_sha: ref.sha, ...(p.spec === undefined ? {} : { spec: p.spec }), why }, made)
      const c = this.contract(ref.sha)
      const ed = this.core.editionsNow(id).open
      return { ...r, changed_files: changed, votes_reset: lost, needs_spec: ed && !hasSpec(ed.spec) ? 'ТЗ пустое: согласовать экран нельзя. Передайте spec вместе с кусочком' : undefined, link_notes: c ? this.linkNotes(id, c.opens ?? {}) : [] }
    })
  }
  put(old: PieceFiles, files: Row, replace: boolean): PieceFiles {
    if (typeof files !== 'object' || !files || Array.isArray(files) || !Object.keys(files).length) throw new AppError(400, 'files: { "screen.tsx": "текст", "фото.webp": { "sha": "…" }, "лишний.tsx": null }')
    const out: PieceFiles = new Map(replace ? [] : old)
    for (const [f, v] of Object.entries(files)) {
      if (v === null) { if (!old.has(f)) throw new AppError(404, `Удалить нельзя: файла «${f}» нет`); out.delete(f) }
      else if (typeof v === 'string') out.set(f, Buffer.from(v.replace(/\r\n/g, '\n'), 'utf8'))
      else if (typeof v === 'object' && typeof v.sha === 'string') {
        const x = this.core.file(v.sha)
        if (!x) throw new AppError(400, `«${f}»: файл не найден, сначала загрузите его`)
        out.set(f, this.files.read(x))
      } else throw new AppError(400, `«${f}»: нужен текст, { sha } загруженного файла или null`)
    }
    return out
  }
  edit(old: PieceFiles, edits: Row[]): PieceFiles {
    if (!old.size) throw new AppError(404, 'Кусочка ещё нет: сначала put_piece')
    if (!Array.isArray(edits) || !edits.length || edits.length > 100) throw new AppError(400, 'edits: от 1 до 100 замен { file, old, new }')
    const out: PieceFiles = new Map(old)
    edits.forEach((e, i) => {
      const no = `Замена ${i + 1}`
      if (typeof e?.file !== 'string' || typeof e.old !== 'string' || typeof e.new !== 'string' || !e.old) throw new AppError(400, `${no}: нужны file, old и new`)
      if (!out.has(e.file)) throw new AppError(404, `${no}: файла «${e.file}» нет`)
      if (!text(e.file)) throw new AppError(400, `${no}: «${e.file}» не текст`)
      const s = out.get(e.file)!.toString('utf8')
      const n = s.split(e.old).length - 1
      if (n !== 1) throw new AppError(409, `${no}: ${n ? `old встречается ${n} раза, а нужно ровно один. Возьмите больше соседнего текста` : `текста old нет в «${e.file}». Прочитайте файл заново`}`)
      const at = s.indexOf(e.old)
      out.set(e.file, Buffer.from(s.slice(0, at) + e.new + s.slice(at + e.old.length), 'utf8'))
    })
    return out
  }

  /** Компоненты UI kit: без имени список со свойствами, с именем пример и код. */
  kit(name?: string) {
    const p = this.current(KIT)
    if (!p) return { n: null, components: [], hint: 'У ui-kit ещё нет кода компонентов' }
    const files = this.read(p.sha)
    const d = describe(files)
    if (name === undefined) return { n: p.n, accepted: p.accepted, components: d.components.map((c) => ({ name: c.name, props: c.props, about: c.about.split('\n')[0] })), classes: [...d.classes].sort() }
    const c = d.components.find((x) => x.name === name)
    if (!c) throw new AppError(404, `Компонента «${name}» нет. Есть: ${d.components.map((x) => x.name).join(', ') || 'пусто'}`)
    return { n: p.n, accepted: p.accepted, ...c, ...(c.code.length > PART ? { code: undefined, hint: `Код длинный: get_piece с id "ui-kit" и file "${c.file}"` } : {}) }
  }
}

export class PieceError extends AppError {
  problems: Problem[]
  constructor(problems: Problem[]) {
    super(422, `Кусочек не принят:\n${problems.slice(0, 20).map((p) => `${p.file}${p.file ? `:${p.line}` : ''} ${p.text}`).join('\n')}${problems.length > 20 ? `\nи ещё ${problems.length - 20}` : ''}`)
    this.problems = problems
  }
}
const text = (f: string) => isCode(f) || /\.(json|css|md|svg)$/i.test(f)
const picture = (b: Buffer) => { const s = b.toString('latin1', 0, 12); return s.startsWith('\xff\xd8\xff') || s.startsWith('\x89PNG') || s.startsWith('GIF8') || (s.startsWith('RIFF') && s.slice(8) === 'WEBP') }
/** Длинный файл отдаётся частями по строкам: part от 1. */
function parts(s: string, part = 1) {
  if (s.length <= PART) return { text: s }
  const out: string[] = ['']
  for (const l of s.split(/(?<=\n)/)) {
    if (out.at(-1)!.length + l.length > PART && out.at(-1)) out.push('')
    out[out.length - 1] += l
  }
  if (!Number.isInteger(part) || part < 1 || part > out.length) throw new AppError(400, `part: от 1 до ${out.length}`)
  return { text: out[part - 1], part, parts: out.length }
}
