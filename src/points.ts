import type { Core } from './core.ts'
import { LISTS } from './spec.ts'
import { AppError, isScreen, type Spec } from './types.ts'

type Row = Record<string, any>
export type Point = { n: number; field: keyof Spec; text: string }
const words = (t: string) => new Set(t.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [])
/** Насколько похожи два пункта: доля общих слов. */
const like = (a: string, b: string) => { const x = words(a), y = words(b); if (!x.size || !y.size) return 0; let n = 0; for (const w of x) if (y.has(w)) n++; return n / Math.max(x.size, y.size) }

/** Постоянные коды пунктов ТЗ: №44-п2. Пункт переписали, номер остался. Пункт убрали, номер другому не отдаём. */
export class Points {
  core: Core
  constructor(core: Core) { this.core = core }
  private get db() { return this.core.db }

  /** Сверяем номера с тем, что сейчас на экране: действующее ТЗ и предложение. */
  of(screen: string): Point[] {
    const s = this.core.screenRow(screen), eds = [this.core.byStatus(s.id, 'accepted'), this.core.byStatus(s.id, 'proposed')].filter((e) => e !== null)
    const have = this.db.prepare('SELECT * FROM points WHERE screen_id = ? ORDER BY n').all(s.id) as Row[]
    if (!eds.length) return have.filter((r) => !r.gone).map(view)
    const now: { field: keyof Spec; text: string }[] = []
    for (const e of eds) for (const f of LISTS) if (f !== 'ask') for (const text of e.spec[f] as string[]) if (!now.some((x) => x.field === f && x.text === text)) now.push({ field: f, text })
    const same = new Map<string, Row>(have.map((r) => [`${r.field}\n${r.text}`, r])), left = new Set(have.filter((r) => !now.some((x) => x.field === r.field && x.text === r.text)))
    let max = have.at(-1)?.n ?? 0
    const put = this.db.prepare('INSERT INTO points VALUES (?,?,?,?,0)'), set = this.db.prepare('UPDATE points SET field = ?, text = ?, gone = 0 WHERE screen_id = ? AND n = ?'), out: Point[] = []
    this.core.tx(() => {
      for (const x of now) {
        const r = same.get(`${x.field}\n${x.text}`)
        if (r) { if (r.gone) set.run(x.field, x.text, s.id, r.n); out.push({ n: r.n, ...x }); continue }
        const [best, k] = [...left].filter((q) => !q.gone).map((q) => [q, like(q.text, x.text) + (q.field === x.field ? 0.1 : 0)] as const).sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
        // пока рядом живут действующий и предложенный текст, номер держит действующий
        if (best && k >= 0.5) { left.delete(best); set.run(x.field, x.text, s.id, best.n); out.push({ n: best.n, ...x }) } else { put.run(s.id, ++max, x.field, x.text); out.push({ n: max, ...x }) }
      }
      for (const q of left) if (!q.gone) this.db.prepare('UPDATE points SET gone = 1 WHERE screen_id = ? AND n = ?').run(s.id, q.n)
    })
    return out
  }
  /** Коды шагов схемы: П3-Ш5. Держатся за сам блок, а не за его место или название. */
  steps(process: string, nodes: { id: string; kind: string }[]): Record<string, string> {
    const have = this.db.prepare("SELECT n, text FROM points WHERE screen_id = ? AND field = 'step' ORDER BY n").all(process) as Row[], by = new Map(have.map((r) => [r.text as string, r.n as number]))
    let max = have.at(-1)?.n ?? 0
    const fresh = nodes.filter((n) => n.kind === 'step' && !by.has(n.id))
    if (fresh.length) this.core.tx(() => { for (const n of fresh) { by.set(n.id, ++max); this.db.prepare("INSERT INTO points VALUES (?,?,'step',?,0)").run(process, max, n.id) } })
    return Object.fromEntries(nodes.filter((n) => by.has(n.id)).map((n) => [n.id, `${process}-Ш${by.get(n.id)}`]))
  }
  one(screen: string, n: number): (Point & { gone: boolean }) | null {
    this.of(screen)
    const r = this.db.prepare('SELECT * FROM points WHERE screen_id = ? AND n = ?').get(screen, n) as Row | undefined
    return r ? { ...view(r), gone: !!r.gone } : null
  }
}
const view = (r: Row): Point => ({ n: r.n, field: r.field, text: r.text })

/** Что стоит за кодом: одна запись и её адрес на платформе. Понимает и агента, и ссылку в тексте. */
export function resolve(core: Core, points: Points, schemes: { id: string; title: string; notes: { code: string; title: string; text: string }[]; sheets: { nodes: { id: string; code: string | null; marks: string[]; title: string; text: string }[] }[] }[], raw: string) {
  const code = raw.trim().replace(/^#/, '№'), enc = encodeURIComponent
  const none = () => { throw new AppError(404, `Кода «${raw.slice(0, 40)}» нет. Примеры: №44, №44-п2, А3-В1, К-12, Р-7, З-3, Б-2, Т-5`) }
  let m = code.match(/^№?(\d{1,4}[а-яa]?)(?:-п(\d{1,3}))?$/i)
  if (m) {
    const id = m[1].toLowerCase().replace('a', 'а'), s = core.db.prepare('SELECT id, title FROM screens WHERE id = ?').get(id) as Row | undefined
    if (!s || !isScreen(s.id)) return none()
    if (!m[2]) return { code: `№${s.id}`, kind: 'Экран', title: s.title as string, to: `/s/${enc(s.id)}`, screen: s.id as string }
    const p = points.one(s.id, Number(m[2])) ?? none()
    return { code: `№${s.id}-п${p!.n}`, kind: 'Пункт ТЗ', title: p!.text, to: `/s/${enc(s.id)}?point=${p!.n}`, screen: s.id as string, field: p!.field, ...(p!.gone ? { gone: true } : {}) }
  }
  m = code.match(/^([КРЗБСТ])-(\d{1,7})$/i)
  if (m) {
    const k = m[1].toUpperCase(), n = Number(m[2]), q = (sql: string) => core.db.prepare(sql).get(n) as Row | undefined
    if (k === 'К' || k === 'Т') { const r = q('SELECT id, parent_id, screen_id, text, theme FROM notes WHERE id = ?'); if (r) return r.theme ? { code: `Т-${n}`, kind: 'Тема', title: JSON.parse(r.theme).title as string, to: `/t/${n}` } : { code: `К-${n}`, kind: 'Комментарий', title: (r.text as string).slice(0, 200), to: core.schemeLink(n)?.path.slice(1) ?? `/s/${enc(r.screen_id)}?panel=talk&note=${n}`, screen: r.screen_id as string } }
    if (k === 'Р') { const r = q("SELECT e.screen_id, e.n, e.why, s.title, e.accepted_at FROM editions e JOIN screens s ON s.id = e.screen_id WHERE e.id = ? AND e.accepted_at IS NOT NULL"); if (r) return { code: `Р-${n}`, kind: 'Решение', title: `${isScreen(r.screen_id) ? `№${r.screen_id}. ` : ''}${r.title}, редакция ${r.n}: ${r.why}`.slice(0, 200), to: `/s/${enc(r.screen_id)}?panel=history`, screen: r.screen_id as string } }
    if (k === 'З') { const r = q('SELECT text, screen_id FROM fixes WHERE id = ?'); if (r) return { code: `З-${n}`, kind: 'Правка', title: (r.text as string).slice(0, 200), to: `/fix/${n}`, screen: r.screen_id as string | null } }
    if (k === 'Б') { const r = q('SELECT title FROM stages WHERE id = ?'); if (r) return { code: `Б-${n}`, kind: 'Блок плана', title: r.title as string, to: `/project?block=${n}` } }
    return none()
  }
  const up = code.toUpperCase()
  for (const p of schemes) {
    if (up === p.id.toUpperCase()) return { code: p.id, kind: 'Процесс', title: p.title, to: `/p/${enc(p.id)}` }
    const r = p.notes.find((x) => x.code.toUpperCase() === up)
    if (r) return { code: r.code, kind: 'Правило', title: r.title, text: r.text, to: `/p/${enc(p.id)}/rules?code=${enc(r.code)}` }
    const at = points.steps(p.id, p.sheets.flatMap((s) => s.nodes as { id: string; kind: string }[]))
    for (const s of p.sheets) { const n = s.nodes.find((x) => x.code?.toUpperCase() === up || at[x.id] === up); if (n) return { code: n.code ?? at[n.id], kind: 'Шаг', title: n.title, text: n.text, to: `/p/${enc(p.id)}/scheme?node=${enc(n.id)}` } }
  }
  return none()
}
