import { isScreen, AppError } from './types.ts'
import { cleanAbout, isOld } from './old.ts'
import { unzip } from './zip.ts'

/** Схемы процессов из файла Penpot. Файл это ZIP с JSON: стрелки в нём ни к чему не привязаны, связи восстанавливаются по координатам. */
export type Point = [number, number]
export type SchemeNode = { id: string; kind: 'step' | 'if' | 'start' | 'end' | 'break' | 'process' | 'group'; code: string | null; marks: string[]; title: string; text: string; tag: string; screens: string[]; x: number; y: number; w: number; h: number; fill: string | null; stroke: string | null }
export type SchemeEdge = { from: string | null; to: string | null; label: string; lines: Point[][]; color: string; both: boolean }
export type SchemeText = { x: number; y: number; w: number; text: string; size: number; bold: boolean; color: string }
export type Sheet = { title: string; w: number; h: number; nodes: SchemeNode[]; edges: SchemeEdge[]; texts: SchemeText[]; labels: (SchemeText & { h: number })[]; chips: { x: number; y: number; w: number; h: number; text: string; fill: string | null; stroke: string | null }[] }
export type Scheme = { id: string; title: string; about: string; sheets: Sheet[]; notes: { code: string; title: string; text: string }[] }
type Row = Record<string, any>
type Box = { x: number; y: number; w: number; h: number }

const ROOT = '00000000-0000-0000-0000-000000000000'
const LIMIT = { files: 200_000, bytes: 400 << 20 }
const PAGE = /^([А-ЯA-Z]{1,3}\d{1,2})\.\s*(.+)$/
const SERVICE = /обозначени|коды подпроцессов/i
/** Насколько конец стрелки может не доставать до блока. */
const NEAR = 18

export function readSchemes(file: Buffer): { schemes: Scheme[]; warnings: string[]; skipped: number } {
  const heads = unzip(file, LIMIT, (n) => /\/pages\/[^/]+\.json$/.test(n))
  const pages = [...heads].map(([name, d]) => ({ dir: `${name.slice(0, -5)}/`, name: String(JSON.parse(d.toString('utf8')).name).trim() })).filter((p) => PAGE.test(p.name) || p.name === 'Общая схема')
  if (!pages.length) throw new AppError(400, 'В файле нет страниц «Общая схема» и «А1. …»')
  const twice = pages.find((p, i) => pages.findIndex((q) => key(q.name) === key(p.name)) !== i)
  if (twice) throw new AppError(400, `Страница «${twice.name}» встречается дважды`)
  const all = unzip(file, LIMIT, (n) => pages.some((p) => n.startsWith(p.dir) && n.endsWith('.json')))
  const warnings: string[] = [], old = { n: 0 }
  const schemes = pages.map((p) => {
    const shapes = new Map<string, Row>()
    for (const [n, d] of all) if (n.startsWith(p.dir)) { const s = JSON.parse(d.toString('utf8')) as Row; shapes.set(s.id, s) }
    return page(p.name, shapes, warnings, old)
  })
  return { schemes: schemes.sort((a, b) => order(a.id) - order(b.id)), warnings, skipped: old.n }
}
const key = (name: string) => name.match(PAGE)?.[1] ?? 'Общая'
const order = (id: string) => Number(id.slice(1)) || 0

/** Текст со стилем первого куска. Абзацы с новой строки. */
function textOf(s: Row) {
  let style: Row = {}
  const lines: string[] = []
  const walk = (n: any, line: string[]) => {
    if (typeof n?.text === 'string') { line.push(n.text); if (n.text.trim() && !style.fontSize) style = n }
    for (const c of n?.children ?? []) if (c.type === 'paragraph') { const l: string[] = []; walk(c, l); lines.push(l.join('')) } else walk(c, line)
  }
  walk(s.content, [])
  return { text: lines.join('\n').replace(/\u00a0/g, ' ').trim(), size: Number(style.fontSize) || 14, bold: Number(style.fontWeight) >= 600, color: (style.fills?.[0]?.fillColor as string) ?? '#0b1324' }
}
const box = (s: Row): Box => ({ x: s.selrect.x, y: s.selrect.y, w: s.selrect.width, h: s.selrect.height })
const fill = (s: Row): string | null => s.fills?.[0]?.fillColor ?? null
const stroke = (s: Row): string | null => s.strokes?.[0]?.strokeColor ?? null
const inside = (p: Point, b: Box, gap = 0) => p[0] >= b.x - gap && p[0] <= b.x + b.w + gap && p[1] >= b.y - gap && p[1] <= b.y + b.h + gap
const away = (p: Point, b: Box) => Math.hypot(Math.max(b.x - p[0], 0, p[0] - b.x - b.w), Math.max(b.y - p[1], 0, p[1] - b.y - b.h))
const screensIn = (t: string) => { const m = t.match(/№\s*([\d].*)$/s); return m ? [...new Set((m[1].match(/\d{1,4}[а-яё]?/gi) ?? []).map((x) => x.toLocaleLowerCase('ru')).filter(isScreen))] : [] }

function page(name: string, shapes: Map<string, Row>, warnings: string[], old: { n: number }): Scheme {
  const id = key(name)
  const kids = (s: Row) => ((s.shapes ?? []) as string[]).map((x) => shapes.get(x)).filter((x): x is Row => !!x && !x.hidden)
  const out: Scheme = { id, title: name.match(PAGE)?.[2] ?? name, about: '', sheets: [], notes: [] }
  const tops = kids(shapes.get(ROOT) ?? {}).sort((a, b) => a.selrect.y - b.selrect.y || a.selrect.x - b.selrect.x)
  for (const t of tops.filter((x) => x.type === 'text')) { const x = textOf(t).text; if (x !== name && !out.about) out.about = x }
  for (const f of tops.filter((x) => x.type === 'frame')) {
    notes(id, kids(f).map((s) => ({ s, b: box(s) })), kids, out.notes)
    if (!SERVICE.test(f.name) && kids(f).filter((s) => s.type === 'path' && s.name === 'Стрелка').length > 1) {
      // предупреждения о старом листе не нужны: его не показывают
      const said: string[] = [], x = sheet(id, f, kids, said)
      if (isOld(f.name) || isOld(x.title)) { old.n++; continue }
      warnings.push(...said)
      out.sheets.push(x)
    }
  }
  out.about = cleanAbout(out.about)
  if (!out.sheets.length) warnings.push(`${name}: схем на странице нет`)
  const seen = new Set<string>()
  out.notes = out.notes.filter((n) => !seen.has(n.code) && seen.add(n.code)).sort((a, b) => a.code.localeCompare(b.code, 'ru', { numeric: true }))
  return out
}

/** Пояснения к пометкам: «П1-Н1 заголовок» строкой или кружок «И1» слева от заголовка. */
function notes(id: string, list: { s: Row; b: Box }[], kids: (s: Row) => Row[], out: Scheme['notes']) {
  const texts = list.filter((x) => x.s.type === 'text').map((x) => ({ ...x, t: textOf(x.s) }))
  const below = (b: Box) => texts.filter((x) => x.b.y > b.y + 4 && x.b.y < b.y + 60 && Math.abs(x.b.x - b.x) < 4).sort((p, q) => p.b.y - q.b.y)[0]?.t.text ?? ''
  for (const x of texts) {
    // на общей схеме номер пометки: просто цифра слева от заголовка
    if (/^Номер \d+$/.test(x.s.name) && /^\d{1,2}$/.test(x.t.text)) { const t = texts.find((q) => q !== x && q.b.x > x.b.x + x.b.w && q.b.x < x.b.x + x.b.w + 40 && Math.abs(q.b.y - x.b.y) < 16); if (t) out.push({ code: `${id}-${x.t.text}`, title: t.t.text, text: below(t.b) }) }
    const m = x.t.text.match(/^([А-ЯA-Z]{1,3}\d+-[А-ЯA-Z]\d+)\s+(.+)$/s)
    if (m) out.push({ code: m[1], title: m[2].trim(), text: below(x.b) })
  }
  for (const { s, b } of list) {
    if (s.name !== 'Номер пометки') continue
    const code = kids(s).map((c) => textOf(c).text).join('').trim()
    const t = texts.filter((x) => x.b.x > b.x + b.w && x.b.x < b.x + b.w + 40 && Math.abs(x.b.y - b.y) < 16)[0]
    if (t && /^[НИВ]\d+$/.test(code)) out.push({ code: `${id}-${code}`, title: t.t.text, text: below(t.b) })
  }
}

function sheet(id: string, f: Row, kids: (s: Row) => Row[], warnings: string[]): Sheet {
  const o = box(f)
  const at = (b: Box): Box => ({ x: Math.round(b.x - o.x), y: Math.round(b.y - o.y), w: Math.round(b.w), h: Math.round(b.h) })
  const out: Sheet = { title: '', w: Math.round(o.w), h: Math.round(o.h), nodes: [], edges: [], texts: [], labels: [], chips: [] }
  const where = `${id}, «${f.name}»`
  const node = (s: Row, kind: SchemeNode['kind'], x: Partial<SchemeNode>, look: Row = s) => out.nodes.push({ id: s.id.slice(-12), kind, code: null, marks: [], title: '', text: '', tag: '', screens: [], ...at(box(s)), fill: fill(look), stroke: stroke(look), ...x })
  const circles: { b: Box; code: string }[] = []
  const arrows: Row[] = []
  const free: { name: string; b: Box; t: ReturnType<typeof textOf> }[] = []
  const list = kids(f)
  const plates = list.filter((s) => s.type === 'rect' && !stroke(s) && s.name === 'Подложка подписи').map(box)
  for (const s of list) {
    const inner = kids(s), names = new Set(inner.map((c) => c.name))
    const get = (n: string) => { const c = inner.find((q) => q.name === n); return c ? textOf(c).text : '' }
    if (s.type === 'path' && s.name === 'Стрелка') arrows.push(s)
    else if (s.type === 'text') free.push({ name: s.name, b: box(s), t: textOf(s) })
    else if (s.type === 'rect' && stroke(s)) node(s, 'group', {})
    else if (s.type !== 'frame') continue
    else if (names.has('Название') && names.has('Верх')) {
      const top = kids(inner.find((c) => c.name === 'Верх')!)
      const top1 = (n: string) => { const c = top.find((q) => q.name === n); return c ? textOf(c).text : '' }
      const code = top1('Код'), real = s.name.match(/^([А-ЯA-Z]{1,3}\d+(?:\.\d+)+)\s/)?.[1]
      // у новых шагов в поле кода остался образец «П1.1.1»: верим только имени блока
      node(s, 'step', { code: real ?? null, title: get('Название'), text: get('Пояснение'), tag: real ? '' : /^[А-ЯA-Z]{1,3}\d/.test(code) ? '' : code, screens: screensIn(top1('Экран')) })
    } else if (names.has('Ромб')) node(s, 'if', { title: get('Текст') }, inner.find((c) => c.name === 'Ромб'))
    else if (s.name === 'Номер пометки') circles.push({ b: box(s), code: inner.map((c) => textOf(c).text).join('').trim() })
    else if (names.has('Событие процесса')) node(s, 'end', { title: get('Текст') }, inner.find((c) => c.name === 'Событие процесса'))
    else if (/^(Начало|Конец|Обрыв)/.test(s.name) && !names.has('Текст')) node(s, s.name.startsWith('Начало') ? 'start' : s.name.startsWith('Конец') ? 'end' : 'break', {})
    else if (inner.length === 1 && names.has('Текст') && s.name !== 'Код процесса') {
      const t = textOf(inner[0]), b = at(box(s))
      if (stroke(s) && /^([А-ЯA-Z]{1,3}\d+\.|Общая)/.test(t.text)) node(s, 'process', { title: t.text, text: t.text.match(/^[А-ЯA-Z]{1,3}\d+/)?.[0] ?? 'Общая' })
      else if (stroke(s)) out.chips.push({ ...b, text: t.text, fill: fill(s), stroke: stroke(s) })
      else out.labels.push({ ...b, ...t })
    }
  }
  // на общей схеме блок это прямоугольник, а надписи лежат поверх него
  for (const x of free) {
    if (/^Номер \d+$/.test(x.name) && /^\d{1,2}$/.test(x.t.text)) { circles.push({ b: x.b, code: x.t.text }); continue }
    const b = at(x.b), mid: Point = [x.b.x + x.b.w / 2, x.b.y + x.b.h / 2]
    const g = out.nodes.find((n) => n.kind === 'group' && inside([mid[0] - o.x, mid[1] - o.y], n))
    if (g) {
      if (!g.title) g.title = x.t.text
      else if (/№\s*\d/.test(x.t.text) && x.t.text.length < 120) { g.screens = screensIn(x.t.text); g.code = x.t.text.match(/^[А-ЯA-Z]{1,3}\d+/)?.[0] ?? null }
      else g.text = [g.text, x.t.text].filter(Boolean).join('\n')
    } else if (plates.some((p) => inside(mid, p))) out.labels.push({ ...b, ...x.t })
    else if (!out.title && x.t.size >= 24) out.title = x.t.text
    else out.texts.push({ x: b.x, y: b.y, w: b.w, ...x.t })
  }
  out.title ||= f.name
  for (const c of circles) {
    const b = at(c.b), mid: Point = [b.x + b.w / 2, b.y + b.h / 2]
    const n = out.nodes.filter((q) => q.kind !== 'start' && q.kind !== 'end').map((q) => ({ q, d: away(mid, q) })).sort((p, q) => p.d - q.d)[0]
    if (n && n.d <= 30) n.q.marks.push(`${id}-${c.code}`)
    else out.labels.push({ ...b, text: c.code, size: 12, bold: true, color: '#4d7c0f' })
  }
  join(out, arrows, o, where, warnings)
  return out
}

/** Собирает стрелки: куски через подпись становятся одной, концы привязываются к ближайшим блокам. */
function join(out: Sheet, arrows: Row[], o: Box, where: string, warnings: string[]) {
  type Part = { pts: Point[]; color: string; head: boolean; both: boolean; label: string }
  const parts: Part[] = arrows.map((s) => {
    const raw = typeof s.content === 'string' ? s.content : ((s.content ?? []) as Row[]).map((c) => (c.params?.x === undefined ? '' : `L${c.params.x},${c.params.y}`)).join('')
    const nums = (raw.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number)
    const pts: Point[] = []
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([Math.round(nums[i] - o.x), Math.round(nums[i + 1] - o.y)])
    const k = s.strokes?.[0] ?? {}
    return { pts, color: k.strokeColor ?? '#556173', head: !!k.strokeCapEnd, both: !!k.strokeCapStart, label: '' }
  }).filter((p) => p.pts.length > 1)
  // подпись стоит на линии или у места, где стрелку прервали
  const on = (p: Point[], b: Box) => p.slice(1).some((q, i) => { const a = p[i]; for (let t = 0; t <= 1; t += 0.05) if (inside([a[0] + (q[0] - a[0]) * t, a[1] + (q[1] - a[1]) * t], b, 6)) return true; return false })
  for (const l of out.labels) { if (/^[НИВ]?\d{1,2}$/.test(l.text)) continue; const hit = parts.filter((p) => on(p.pts, l)); for (const p of hit) p.label = [p.label, l.text].filter(Boolean).join(', ') }
  const nearest = (p: Point) => out.nodes.map((n) => ({ n, d: away(p, n) })).filter((x) => x.d <= NEAR).sort((a, b) => a.d - b.d)[0]?.n ?? null
  const used = new Set<Part>()
  for (const p of parts) {
    if (used.has(p) || (!p.head && nearest(p.pts.at(-1)!) === null)) continue
    used.add(p)
    const chain = [p]
    let from = nearest(p.pts[0])
    // начало висит в воздухе: ищем кусок, который кончается у той же подписи
    for (let i = 0; !from && i < 5; i++) {
      const s = chain[0].pts[0]
      const l = out.labels.find((b) => inside(s, b, NEAR))
      const prev = parts.find((q) => !used.has(q) && !q.head && (l ? inside(q.pts.at(-1)!, l, NEAR) : Math.hypot(q.pts.at(-1)![0] - s[0], q.pts.at(-1)![1] - s[1]) <= NEAR))
      if (!prev) break
      used.add(prev)
      chain.unshift(prev)
      if (l && !p.label) p.label = l.text
      from = nearest(prev.pts[0])
    }
    const to = nearest(p.pts.at(-1)!)
    // стрелка может отходить от другой стрелки: берём её начало
    if (!from) { const s = chain[0].pts[0]; const q = parts.find((x) => !chain.includes(x) && on(x.pts, { x: s[0] - 3, y: s[1] - 3, w: 6, h: 6 })); if (q) from = nearest(q.pts[0]) }
    if (!from || !to) warnings.push(`${where}: стрелка ${p.pts[0].join(',')} → ${p.pts.at(-1)!.join(',')} ${!from && !to ? 'ни с чем не соединена' : from ? `идёт от «${from.title || from.kind}» в никуда` : `приходит в «${to!.title || to!.kind}» неизвестно откуда`}`)
    out.edges.push({ from: from?.id ?? null, to: to?.id ?? null, label: [...new Set(chain.map((c) => c.label).filter(Boolean))].join(', '), lines: chain.map((c) => c.pts), color: p.color, both: p.both })
  }
  for (const p of parts) if (!used.has(p)) { warnings.push(`${where}: линия без стрелки ${p.pts[0].join(',')} → ${p.pts.at(-1)!.join(',')}`); out.edges.push({ from: null, to: null, label: p.label, lines: [p.pts], color: p.color, both: false }) }
}
