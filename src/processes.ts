import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Core } from './core.ts'
import type { Scheme } from './penpot.ts'
import type { Pieces } from './pieces.ts'
import { AppError } from './types.ts'

/** Схемы, записанные раньше: номер пометки на «Общей» прилип к тексту блока. */
function numbers(s: Scheme) {
  for (const x of s.sheets) for (const n of x.nodes) {
    const m = n.kind === 'group' && !n.marks.length && n.text.match(/\n(\d{1,2})$/)
    if (m) { n.text = n.text.slice(0, m.index); n.marks = [`${s.id}-${m[1]}`] }
  }
  return s
}
/** Схемы процессов: файлы processes/П1.json в хабе. Рисуют их в Penpot, сюда заносит команда plan processes. */
export class Processes {
  core: Core
  pieces: Pieces
  dir: string
  private seen = new Map<string, { at: number; scheme: Scheme }>()
  constructor(core: Core, pieces: Pieces, hubDir: string) {
    this.core = core
    this.pieces = pieces
    this.dir = join(hubDir, 'processes')
  }
  private all(): Scheme[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      const path = join(this.dir, f), at = statSync(path).mtimeMs
      const old = this.seen.get(f)
      if (old?.at === at) return old.scheme
      try {
        const scheme = numbers(JSON.parse(readFileSync(path, 'utf8')) as Scheme)
        this.seen.set(f, { at, scheme })
        return scheme
      } catch (e: any) { console.error(`Схема ${f}:`, e.message); return [] }
    }).sort((a, b) => (Number(a.id.slice(1)) || 0) - (Number(b.id.slice(1)) || 0))
  }
  list() {
    return this.all().map((s) => ({ id: s.id, title: s.title, steps: s.sheets.at(-1)?.nodes.filter((n) => n.kind === 'step').length ?? 0 }))
  }
  /** Экраны шага: названные на схеме и те, что сами назвали этот шаг в screen.json. */
  private names: { at: number; by: Map<string, string[]> } | null = null
  private named() {
    const at = (this.core.db.prepare('SELECT max(id) m FROM events').get() as { m: number | null }).m ?? 0
    if (this.names?.at === at) return this.names.by
    const by = new Map<string, string[]>()
    // не listScreens: он сам читает комментарии, а им нужны экраны шага
    for (const s of this.core.db.prepare('SELECT id FROM screens ORDER BY sort').all() as { id: string }[]) {
      const p = this.pieces.current(s.id)
      for (const code of (p && this.pieces.contract(p.sha)?.process) ?? []) by.set(code, [...(by.get(code) ?? []), s.id])
    }
    this.names = { at, by }
    return by
  }
  screensOf(n: { code: string | null; marks: string[]; screens: string[] }) {
    const by = this.named()
    return [...new Set([...n.screens, ...[n.code, ...n.marks].flatMap((c) => (c && by.get(c)) || [])])]
  }
  has(id: string) {
    return this.all().find((x) => x.id === id) ?? null
  }
  raw(id: string): Scheme {
    const s = this.has(id)
    if (!s) throw new AppError(404, `Схемы «${id}» нет. Есть: ${this.all().map((x) => x.id).join(', ') || 'пусто'}`)
    return s
  }
  get(id: string) {
    const s = this.raw(id)
    return { ...s, sheets: s.sheets.map((x) => ({ ...x, nodes: x.nodes.map((n) => ({ ...n, screens: this.screensOf(n) })) })) }
  }
  /** Шаги, на которых стоит экран. Сначала схема «как будет». */
  stepsOf(id: string) {
    const list = this.all()
    if (!list.length) return []
    const p = this.pieces.current(id)
    const codes = new Set((p && this.pieces.contract(p.sha)?.process) ?? [])
    const out: { process: string; sheet: number; node: string; codes: string[]; title: string; next: boolean }[] = []
    for (const s of list) s.sheets.forEach((x, i) => {
      for (const n of x.nodes) if (n.kind === 'step' && (n.screens.includes(id) || [n.code, ...n.marks].some((c) => c && codes.has(c)))) out.push({ process: s.id, sheet: i, node: n.id, codes: [n.code, ...n.marks].filter((c): c is string => !!c), title: n.title, next: !/в прототипе/i.test(x.title) })
    })
    // «как в прототипе» нужно, только если в новой схеме экрана нет
    const next = out.filter((x) => x.next)
    return (next.length ? next : out).slice(0, 12)
  }
  save(schemes: Scheme[]) {
    mkdirSync(this.dir, { recursive: true })
    for (const s of schemes) {
      const to = join(this.dir, `${s.id}.json`)
      writeFileSync(`${to}.part`, JSON.stringify(s, null, 1) + '\n')
      renameSync(`${to}.part`, to)
    }
  }
}
