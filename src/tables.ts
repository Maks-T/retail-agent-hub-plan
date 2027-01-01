import type { Core } from './core.ts'
import { MOVED } from './project.ts'
import { isScreen, AppError, DEV_LABELS, type User } from './types.ts'

type Row = Record<string, any>
type Grid = { columns: string[]; rows: string[][] }
export type TableOp =
  | { op: 'set'; row: number; column: string; value: string | number }
  | { op: 'add'; values: Record<string, string | number>; before?: number }
  | { op: 'remove'; row: number }
  | { op: 'add_column'; column: string }
  | { op: 'rename_column'; column: string; to: string }
  | { op: 'remove_column'; column: string }

const KEEP = 30
const MAX_ROWS = 5000
const MAX_COLS = 60
/** Собираются из плана и карты сами, руками не правятся. */
const AUTO = { priorities: 'Приоритеты', screens: 'Экраны и статусы' } as const

/** Читает CSV и TSV, разделитель определяет сам. Кавычки и переносы внутри ячеек поддерживаются. */
export function parseTable(text: string): Grid {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  let head = ''
  for (let i = 0, q = false; i < t.length; i++) {
    if (t[i] === '"') q = !q
    else if (!q && t[i] === '\n') break
    if (!q && t[i] !== '"') head += t[i]
  }
  const sep = ['\t', ';', ','].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const lines: string[][] = [[]]
  let cell = ''
  let quoted = false
  let start = true
  const end = () => { lines.at(-1)!.push(cell); cell = ''; start = true }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (t[i + 1] === '"') cell += '"', i++
      else quoted = false
    } else if (c === '"' && start) quoted = true, (start = false)
    else if (c === sep) end()
    else if (c === '\n') end(), lines.push([])
    else (cell += c), (start = false)
  }
  if (quoted) throw new AppError(400, 'Файл повреждён: не закрыта кавычка')
  end()
  const rows = lines.filter((r) => r.some((c) => c.trim()))
  if (!rows.length) throw new AppError(400, 'Таблица пустая: нужна хотя бы строка с названиями колонок')
  return check({ columns: rows[0], rows: rows.slice(1) })
}

function check(g: Grid): Grid {
  let width = g.columns.length
  while (width > 1 && !g.columns[width - 1]?.trim() && g.rows.every((r) => !(r[width - 1] ?? '').trim())) width--
  const columns = g.columns.slice(0, width).map((c) => c.replace(/\s+/g, ' ').trim())
  if (columns.some((c) => !c)) throw new AppError(400, 'У каждой колонки должно быть название')
  if (new Set(columns).size !== columns.length) throw new AppError(400, `Колонки не должны повторяться: ${columns.find((c, i) => columns.indexOf(c) !== i)}`)
  if (width > MAX_COLS || g.rows.length > MAX_ROWS) throw new AppError(400, `Не больше ${MAX_ROWS} строк и ${MAX_COLS} колонок`)
  const rows = g.rows.map((r, i) => {
    if (r.slice(width).some((c) => c.trim())) throw new AppError(400, `В строке ${i + 1} больше ячеек, чем колонок`)
    return columns.map((_, k) => (r[k] ?? '').trim())
  })
  if (rows.reduce((n, r) => n + r.reduce((m, c) => m + c.length, 0), 0) > 700_000) throw new AppError(413, 'Таблица слишком большая')
  return { columns, rows }
}

const quote = (sep: string) => (c: string) => (c.includes(sep) || /["\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)
export const toTsv = (g: Grid) => [g.columns, ...g.rows].map((r) => r.map(quote('\t')).join('\t')).join('\n') + '\n'
/** CSV для русского Excel: точка с запятой, метка UTF-8. Текст, похожий на формулу, остаётся текстом. */
export const toCsv = (g: Grid) => '\uFEFF' + [g.columns, ...g.rows].map((r) => r.map((c) => quote(';')(/^[=@]|^[+-](?![\d.,\s]*$)/.test(c) ? `'${c}` : c)).join(';')).join('\r\n') + '\r\n'

export class Tables {
  core: Core
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private last(id: string) {
    return this.db.prepare('SELECT * FROM table_versions WHERE table_id = ? ORDER BY n DESC LIMIT 1').get(id) as Row | undefined
  }
  private meta(id: string) {
    const r = this.db.prepare('SELECT * FROM tables WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new AppError(404, `Таблицы ${id} нет`)
    return r
  }
  private auto(id: keyof typeof AUTO): Grid {
    if (id === 'priorities') {
      const label = { done: 'Готово', late: 'Просрочено', now: 'Сейчас', soon: 'Срок скоро', next: 'Дальше' }
      return {
        columns: ['№', 'Приоритет', 'Срок', 'Состояние', 'Экранов', 'ТЗ согласовано', 'Сделано', 'Экраны №', 'Примечание'],
        rows: this.core.plan.view().stages.map((s) => [`${s.n}`, s.title, s.due ?? '', label[s.status], `${s.total}`, `${s.accepted}`, `${s.ready}`, s.screens.map((x) => x.id).join(', '), s.note]),
      }
    }
    const state = { empty: 'Нет', proposed: 'Ждёт согласования', changing: 'Согласовано, есть изменение', accepted: 'Согласовано' }
    return {
      columns: ['№', 'Экран', 'Группа', 'Приоритет', 'Делаем', 'ТЗ', 'Вопросов', 'Разработка', 'ТЗ изменилось'],
      rows: this.core.listScreens().filter((s) => isScreen(s.id)).map((s) => [s.id, s.title, s.group, `${s.priority ?? ''}`, s.skip ? 'нет' : s.backlog ? 'бэклог' : 'да', s.has_spec ? state[s.state] : 'Не написано', `${s.questions}`, DEV_LABELS[s.dev], s.spec_changed ? 'да' : '']),
    }
  }

  list() {
    const rows = this.db.prepare('SELECT * FROM tables ORDER BY archived, sort').all() as Row[]
    return [
      ...Object.entries(AUTO).map(([id, title]) => ({ id, title, auto: true, archived: false, n: null, rows: this.auto(id as keyof typeof AUTO).rows.length, author: null, at: null })),
      ...rows.map((t) => {
        const v = this.last(t.id)!
        return { id: t.id as string, title: t.title as string, auto: false, moved: !!this.core.plan.project.moved && MOVED.includes(t.id), archived: !!t.archived, n: v.n as number, rows: JSON.parse(v.data).rows.length as number, author: v.author as string, at: v.at as string }
      }),
    ]
  }

  get(id: string, n?: number) {
    if (Object.hasOwn(AUTO, id)) return { id, title: AUTO[id as keyof typeof AUTO], auto: true, archived: false, n: null, latest_n: null, author: null, at: null, why: '', ...this.auto(id as keyof typeof AUTO), history: [] }
    const t = this.meta(id)
    const last = this.last(id)!
    const v = n === undefined ? last : (this.db.prepare('SELECT * FROM table_versions WHERE table_id = ? AND n = ?').get(id, n) as Row | undefined)
    if (!v) throw new AppError(404, `Версии ${n} нет: хранятся последние ${KEEP}, более старые есть в истории GitHub`)
    return {
      id, title: t.title as string, auto: false, moved: !!this.core.plan.project.moved && MOVED.includes(id), archived: !!t.archived, n: v.n as number, latest_n: last.n as number, author: v.author as string, at: v.at as string, why: v.why as string, ...(JSON.parse(v.data) as Grid),
      history: (this.db.prepare('SELECT n, author, at, why, summary FROM table_versions WHERE table_id = ? ORDER BY n DESC').all(id) as Row[]).map((r) => ({ ...r })) as { n: number; author: string; at: string; why: string; summary: string }[],
    }
  }

  private may(me: User) {
    if (!me.human && !me.canDev) throw new AppError(403, 'Таблицы меняют люди и агент архитектора. Напишите предложение комментарием к карточке «общие»')
  }
  private title(v: unknown) {
    const s = typeof v === 'string' ? v.trim() : ''
    if (!s || s.length > 120) throw new AppError(400, 'Название таблицы: от 1 до 120 знаков')
    return s
  }

  create(me: User, input: { id?: string; title?: string; text?: string; columns?: string[]; why?: string }) {
    this.may(me)
    const title = this.title(input.title)
    const g = input.text !== undefined ? parseTable(String(input.text)) : check({ columns: Array.isArray(input.columns) ? input.columns.map(String) : [], rows: [] })
    if (!g.columns.length) throw new AppError(400, 'Нужны названия колонок')
    return this.core.tx(() => {
      const count = (this.db.prepare('SELECT count(*) c FROM tables').get() as Row).c as number
      const id = input.id ?? `table-${count + 1}`
      if (!/^[a-z][a-z0-9-]{1,40}$/.test(id)) throw new AppError(400, 'id: латинские буквы, цифры и дефис')
      if (Object.hasOwn(AUTO, id) || this.db.prepare('SELECT 1 FROM tables WHERE id = ?').get(id)) throw new AppError(409, `Таблица ${id} уже есть`)
      this.db.prepare('INSERT INTO tables(id, title, sort) VALUES (?,?,?)').run(id, title, count + 1)
      this.write(me, id, 1, g, String(input.why ?? '').slice(0, 500), `создана, строк ${g.rows.length}`)
      this.core.log(me, 'table', null, { table_id: id, title, n: 1, summary: 'создана' })
      return { id, n: 1 }
    })
  }

  private write(me: User, id: string, n: number, g: Grid, why: string, summary: string) {
    this.db.prepare('INSERT INTO table_versions VALUES (?,?,?,?,?,?,?)').run(id, n, JSON.stringify(g), why, summary, me.id, this.core.now())
    this.db.prepare('DELETE FROM table_versions WHERE table_id = ? AND n <= ?').run(id, n - KEEP)
  }

  /** Новая версия: целиком текстом, точечными правками или возвратом к прежней. */
  update(me: User, id: string, p: { base_n?: number; why?: string; text?: string; ops?: TableOp[]; restore_n?: number; title?: string; archived?: boolean }, dry = false) {
    if (Object.hasOwn(AUTO, id)) throw new AppError(409, 'Эта таблица собирается сама: меняйте план или экраны')
    this.may(me)
    if (this.core.plan.project.moved && MOVED.includes(id)) throw new AppError(409, 'Таблица перенесена в «Проект», здесь она только для чтения. Часы, порядок и сроки меняйте там')
    const cur = this.get(id)
    if (p.base_n !== cur.n) throw new AppError(409, `Таблицу уже изменили или не указан base_n: последняя версия ${cur.n}. Прочитайте её заново`)
    const before: Grid = { columns: cur.columns, rows: cur.rows }
    const parts = [p.text, p.ops, p.restore_n].filter((x) => x !== undefined).length
    if (parts > 1) throw new AppError(400, 'Укажите что-то одно: text, ops или restore_n')
    let after = before
    if (p.text !== undefined) after = parseTable(String(p.text))
    else if (p.restore_n !== undefined) after = (({ columns, rows }) => ({ columns, rows }))(this.get(id, p.restore_n))
    else if (p.ops !== undefined) after = check(this.apply(before, p.ops))
    const title = p.title === undefined ? cur.title : this.title(p.title)
    const archived = p.archived === undefined ? cur.archived : p.archived === true
    const diff = compare(before, after)
    const head = [title !== cur.title && `название «${title}»`, archived !== cur.archived && (archived ? 'в архиве' : 'возвращена из архива'), p.restore_n !== undefined && `возврат к версии ${p.restore_n}`].filter(Boolean)
    const summary = [...head, diff.summary].filter(Boolean).join(', ')
    if (!summary) return { unchanged: true, n: cur.n }
    if (dry) return { saved: false, summary, changes: diff.changes }
    return this.core.tx(() => {
      this.db.prepare('UPDATE tables SET title = ?, archived = ? WHERE id = ?').run(title, archived ? 1 : 0, id)
      const n = (cur.n as number) + 1
      this.write(me, id, n, after, String(p.why ?? '').trim().slice(0, 500), summary)
      this.core.log(me, 'table', null, { table_id: id, title, n, summary, why: p.why || undefined })
      return { saved: true, n, summary, changes: diff.changes }
    })
  }

  /** Номера строк в правках относятся к прочитанной версии и по ходу не сдвигаются. */
  private apply(g: Grid, ops: unknown): Grid {
    if (!Array.isArray(ops) || !ops.length || ops.length > 2000) throw new AppError(400, 'Нужно от 1 до 2000 правок')
    const columns = [...g.columns]
    const source = g.rows.map((r) => [...r])
    const list: string[][] = [...source]
    const col = (name: unknown) => {
      const i = columns.indexOf(String(name))
      if (i < 0) throw new AppError(400, `Нет колонки «${name}». Есть: ${columns.join(', ')}`)
      return i
    }
    const row = (n: unknown) => {
      const r = Number.isInteger(n) ? source[(n as number) - 1] : undefined
      if (!r || !list.includes(r)) throw new AppError(400, `Нет строки ${n}. Строк: ${source.length}`)
      return r
    }
    const value = (v: unknown) => {
      if (typeof v !== 'string' && typeof v !== 'number') throw new AppError(400, 'Значение ячейки: текст или число')
      return String(v)
    }
    for (const o of ops as TableOp[]) {
      if (o?.op === 'set') row(o.row)[col(o.column)] = value(o.value)
      else if (o?.op === 'remove') list.splice(list.indexOf(row(o.row)), 1)
      else if (o?.op === 'add') {
        const r = columns.map(() => '')
        for (const [k, v] of Object.entries(o.values ?? {})) r[col(k)] = value(v)
        if (o.before === undefined) list.push(r)
        else list.splice(list.indexOf(row(o.before)), 0, r)
      } else if (o?.op === 'add_column') {
        columns.push(String(o.column))
        for (const r of new Set([...source, ...list])) r.push('')
      } else if (o?.op === 'rename_column') columns[col(o.column)] = String(o.to)
      else if (o?.op === 'remove_column') {
        const i = col(o.column)
        columns.splice(i, 1)
        for (const r of new Set([...source, ...list])) r.splice(i, 1)
      } else throw new AppError(400, 'op: set, add, remove, add_column, rename_column или remove_column')
    }
    return { columns, rows: list }
  }

  files() {
    const list = this.list().map((t) => this.get(t.id))
    return list.filter((t) => !t.archived).map((t) => ({ id: t.id, title: t.title, grid: { columns: t.columns, rows: t.rows } }))
  }
  dump() {
    return (this.db.prepare('SELECT * FROM tables ORDER BY sort').all() as Row[]).map((t) => ({ ...t, versions: (this.db.prepare('SELECT n, data, why, summary, author, at FROM table_versions WHERE table_id = ? ORDER BY n').all(t.id) as Row[]).map((v) => ({ ...v, data: JSON.parse(v.data) })) }) as Row)
  }
  load({ versions, ...t }: Row) {
    this.db.prepare('INSERT INTO tables(id, title, sort, archived) VALUES (?,?,?,?)').run(t.id, t.title, t.sort, t.archived)
    for (const v of versions) this.db.prepare('INSERT INTO table_versions VALUES (?,?,?,?,?,?,?)').run(t.id, v.n, JSON.stringify(v.data), v.why, v.summary, v.author, v.at)
  }
}

/** Что изменилось: строки сопоставляются по содержимому, затем по первой колонке. */
function compare(a: Grid, b: Grid) {
  const changes: string[] = []
  const cols = [...b.columns.filter((c) => !a.columns.includes(c)).map((c) => `добавлена колонка «${c}»`), ...a.columns.filter((c) => !b.columns.includes(c)).map((c) => `убрана колонка «${c}»`)]
  const common = b.columns.filter((c) => a.columns.includes(c))
  const pick = (g: Grid) => { const at = common.map((c) => g.columns.indexOf(c)); return g.rows.map((r) => at.map((i) => r[i])) }
  const left = new Map<string, string[][]>()
  const bump = (r: string[]) => { const k = JSON.stringify(r); left.set(k, [...(left.get(k) ?? []), r]) }
  const A = pick(a)
  const B = pick(b)
  A.forEach(bump)
  const fresh = B.filter((r) => { const l = left.get(JSON.stringify(r)); return l?.length ? (l.pop(), false) : true })
  const gone = [...left.values()].flat()
  const byKey = new Map<string, string[]>()
  for (const r of gone) if (r[0] && !byKey.has(r[0])) byKey.set(r[0], r)
  let changed = 0
  let added = 0
  for (const r of fresh) {
    const old = byKey.get(r[0])
    if (!old) { added++; changes.push(`+ ${r.filter(Boolean).slice(0, 4).join(' | ')}`); continue }
    byKey.delete(r[0])
    changed++
    changes.push(`${r[0]}: ${common.map((c, i) => (old[i] !== r[i] ? `${c}: ${old[i] || 'пусто'} → ${r[i] || 'пусто'}` : '')).filter(Boolean).join('; ')}`)
  }
  const removed = gone.length - changed
  const still = new Set(byKey.values())
  for (const r of gone) if (still.has(r) || !r[0]) changes.push(`− ${r.filter(Boolean).slice(0, 4).join(' | ')}`)
  const order = !changed && !added && !removed && !cols.length && (JSON.stringify(a.rows) !== JSON.stringify(b.rows) || a.columns.join('\t') !== b.columns.join('\t'))
  const summary = [...cols, changed && `изменено строк ${changed}`, added && `добавлено ${added}`, removed && `убрано ${removed}`, order && 'изменён порядок'].filter(Boolean).join(', ')
  return { summary, changes: changes.slice(0, 200).map((c) => c.slice(0, 500)) }
}
