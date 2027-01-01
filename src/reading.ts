import type { Core } from './core.ts'
import type { Pieces } from './pieces.ts'
import type { Processes } from './processes.ts'
import type { Talks } from './talks.ts'
import { isScreen } from './types.ts'

type Row = Record<string, any>
/** Что прочитал помощник: код для ссылки и сам текст. */
export type Page = { code: string; text: string }
/** Сколько знаков данных отдаём на один вопрос и сколько сразу, до просьб самого помощника. */
export const ROOM = 120_000, FIRST = 60_000
const CODE = 24_000, flat = (s: string) => s.replace(/\s+/g, ' ').trim()
/** Слова без окончаний: «размеров» и «размеры» это одно и то же. */
const stems = (s: string) => (s.toLocaleLowerCase('ru').replace(/ё/g, 'е').match(/[a-zа-я]{4,}|\d{2,}/g) ?? []).map((w) => w.slice(0, w.length > 7 ? 6 : w.length > 5 ? 5 : 4))
const COMMON = new Set(stems('экран экраны какие какой какая этот этого есть нету если только можно нужно надо после перед когда чтобы также сделать сделай скажи объясни расскажи почему имеет виду замечание обсуждение помоги напиши простыми словами правка вопрос'))

/** Находит для вопроса нужные экраны, обсуждения, правки, процессы и код прототипа. Только то, что человек и так видит на платформе. */
export class Reading {
  core: Core
  processes: Processes
  talks: Talks
  pieces: Pieces
  constructor(core: Core, processes: Processes, talks: Talks, pieces: Pieces) { this.core = core; this.processes = processes; this.talks = talks; this.pieces = pieces }
  private get db() { return this.core.db }
  private who(id: string) { return this.core.users.get(id)?.name ?? id }
  private screens() { return this.core.listScreens().filter((s) => isScreen(s.id) && !s.skip) }

  /** Все экраны одной строкой: помощник знает, что вообще есть, и может попросить. */
  index() {
    const goal = new Map((this.db.prepare("SELECT screen_id, spec FROM editions WHERE status IN ('proposed','accepted') ORDER BY id").all() as Row[]).map((r) => [r.screen_id, flat(JSON.parse(r.spec).goal ?? '').slice(0, 110)]))
    return this.screens().map((s) => `№${s.id} ${s.title}${goal.get(s.id) ? `: ${goal.get(s.id)}` : ''}`).join('\n')
  }
  screen(id: string): Page | null {
    if (!this.screens().some((s) => s.id === id)) return null
    const s = this.core.getScreen(id), e = s.proposal ?? s.actual, sp = e?.spec, out = [`ТЗ экрана №${s.id}. ${s.title}. ${s.actual ? `Действует редакция ${s.actual.n}` : 'Ещё ничего не принято'}${s.proposal ? `, ждёт решения редакция ${s.proposal.n}: ${s.proposal.why}` : ''}.`]
    if (sp) out.push(`Зачем: ${sp.goal}`, ...(['screen', 'rules', 'accept', 'ask'] as const).filter((f) => sp[f].length).map((f) => `${{ screen: 'На экране', rules: 'Правила', accept: 'Как проверить', ask: 'Не решено' }[f]}:\n${sp[f].map((x: string) => `- ${x}`).join('\n')}`), sp.access ? `Права: ${sp.access}` : '')
    if (s.proposal?.votes.length) out.push(`Мнения: ${s.proposal.votes.map((v) => `${this.who(v.user_id)}, ${v.vote === 'yes' ? 'хорошо' : 'против'}, ${v.at.slice(0, 16).replace('T', ' ')}`).join('; ')}`)
    const l = this.links(id), t = (this.db.prepare("SELECT id, resolved_at FROM notes WHERE screen_id = ? AND parent_id IS NULL AND text <> '' ORDER BY resolved_at IS NOT NULL, id DESC LIMIT 12").all(id) as Row[]).map((n) => this.thread(n.id))
    if (l.length) out.push(`Переходы: ${l.map((x) => (x.from === id ? `отсюда «${x.action}» на №${x.to}` : `сюда с №${x.from}, «${x.action}»`)).join('; ')}`)
    if (t.length) out.push(`Обсуждения:\n${t.join('\n')}`)
    const steps = this.processes.stepsOf(id)
    if (steps.length) out.push(`На схемах: ${steps.map((x) => `${x.process}, шаг «${x.title}»`).join('; ')}`)
    return { code: `№${id}`, text: out.filter(Boolean).join('\n') }
  }
  /** Переходы экрана в обе стороны. */
  private links(id: string) { return (this.db.prepare('SELECT from_id, to_id, action FROM links WHERE (from_id = ? OR to_id = ?) AND to_id IS NOT NULL ORDER BY sort, id LIMIT 40').all(id, id) as Row[]).map((r) => ({ from: r.from_id as string, to: r.to_id as string, action: r.action as string })) }
  private thread(id: number) {
    const l = this.core.notesIn(id), n = l[0], fixes = ((n as Row).fixes ?? []) as Row[]
    return [`К-${id}${n.resolved_at ? ' (закрыто)' : ''}, ${l.slice(0, 12).map((m) => `${this.who(m.author)} ${m.at.slice(0, 16).replace('T', ' ')}: ${flat(m.text).slice(0, 600) || 'файл'}`).join(' | ')}`, ...fixes.map((f) => `  Правка З-${f.id}, ${STATE[f.state] ?? f.state}: ${flat(f.about ?? f.text).slice(0, 400)}`)].join('\n')
  }
  note(id: number): Page | null {
    const n = this.db.prepare('SELECT id, parent_id, screen_id FROM notes WHERE id = ?').get(id) as Row | undefined
    return n ? { code: `К-${n.parent_id ?? n.id}`, text: `Обсуждение ${isScreen(n.screen_id) ? `на экране №${n.screen_id}` : 'без экрана'}. ${this.thread(n.parent_id ?? n.id)}` } : null
  }
  fix(id: number): Page | null {
    const f = this.db.prepare('SELECT * FROM fixes WHERE id = ?').get(id) as Row | undefined
    return f ? { code: `З-${id}`, text: `Правка З-${id}${f.screen_id ? `, экран №${f.screen_id}` : ''}, ${STATE[f.state] ?? f.state}. Просили: ${flat(f.text).slice(0, 1500)}${f.about ? ` Сделали: ${flat(f.about)}` : ''}` } : null
  }
  process(id: string): Page | null {
    if (!this.processes.has(id)) return null
    const t = this.processes.get(id)
    return { code: id, text: `Процесс ${t.id}. ${t.title}.\nПравила:\n${t.notes.map((n) => `- ${n.code}. ${n.title}. ${n.text}${/-Н\d/.test(n.code) ? ' (так было раньше, могли исправить)' : ''}`).join('\n')}\nСхема:\n${this.talks.text(id)}`.slice(0, 14_000) }
  }
  /** Код экрана прототипа: как он ведёт себя на самом деле. */
  source(id: string): Page | null {
    const p = isScreen(id) ? this.pieces.current(id, true) : null
    return p ? { code: `прототип №${id}`, text: `Прототип экрана №${id}, код:\n${[...this.pieces.read(p.sha)].filter(([f]) => /\.(tsx?|json)$/.test(f)).map(([f, d]) => `--- ${f}\n${d.toString('utf8')}`).join('\n')}`.slice(0, CODE) } : null
  }

  /** Коды из текста: №2, К-100, З-5, П7, «прототип №1». */
  named(s: string): (() => Page | null)[] {
    return [...s.matchAll(/(прототип|код)\s*(?:экрана\s*)?(?:№|#)\s?(\d{1,4}[а-яa]?)|(?:№|#)\s?(\d{1,4}[а-яa]?)|(?:экран[а-я]*)\s(\d{1,4}[а-я]?)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])([КЗ])-(\d{1,6})|(?<![\p{L}\p{N}])(П\d{1,2})(?!\d)/giu)].map(([, , src, no, word, kind, n, proc]) => {
      const id = (src ?? no ?? word)?.toLowerCase().replace('a', 'а')
      return () => (src ? this.source(id) : id ? this.screen(id) : kind ? (kind.toUpperCase() === 'К' ? this.note(Number(n)) : this.fix(Number(n))) : this.process(proc.toUpperCase()))
    })
  }
  /** Слова вопроса, по которым есть смысл искать. Имена участников есть почти везде. */
  private want(q: string) { const names = new Set(stems([...this.core.users.values()].map((u) => u.name).join(' '))); return [...new Set(stems(q))].filter((w) => !COMMON.has(w) && !names.has(w)).slice(0, 24) }
  /** Экраны, где чаще встречаются редкие слова вопроса. */
  similar(q: string, limit = 6): string[] {
    const want = this.want(q)
    if (!want.length) return []
    const docs = new Map<string, { title: Set<string>; all: Map<string, number> }>()
    for (const s of this.screens()) docs.set(s.id, { title: new Set(stems(s.title)), all: new Map() })
    const put = (id: string, t: string) => { const d = docs.get(id); if (d) for (const w of stems(t)) d.all.set(w, (d.all.get(w) ?? 0) + 1) }
    for (const s of docs.keys()) { const r = this.db.prepare("SELECT spec FROM editions WHERE screen_id = ? AND status IN ('proposed','accepted') ORDER BY id DESC LIMIT 1").get(s) as Row | undefined; if (r) put(s, r.spec) }
    for (const n of this.db.prepare("SELECT screen_id, text FROM notes WHERE text <> ''").all() as Row[]) put(n.screen_id, n.text)
    const rare = new Map(want.map((w) => { const n = [...docs.values()].filter((d) => d.all.has(w) || d.title.has(w)).length; return [w, n ? Math.log(1 + docs.size / n) : 0] }))
    return [...docs].map(([id, d]) => [id, want.reduce((a, w) => a + rare.get(w)! * ((d.title.has(w) ? 2 : 0) + Math.min(1.5, Math.sqrt(d.all.get(w) ?? 0) / 2)), 0)] as const).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id)
  }

  /** Что тот же человек писал рядом по времени: «тут то же самое» без этого не понять. */
  private beside(id: number): Page | null {
    const n = this.db.prepare('SELECT author, at FROM notes WHERE id = ?').get(id) as Row | undefined
    if (!n) return null
    const t = Date.parse(n.at), d = (x: number) => new Date(x).toISOString(), l = this.db.prepare("SELECT id, screen_id, text, at FROM notes WHERE author = ? AND parent_id IS NULL AND id <> ? AND text <> '' AND at BETWEEN ? AND ? ORDER BY id LIMIT 20").all(n.author, id, d(t - 30 * 60_000), d(t + 30 * 60_000)) as Row[]
    return l.length ? { code: `рядом с К-${id}`, text: `В те же полчаса ${this.who(n.author)} писал(а):\n${l.map((x) => `- К-${x.id}${isScreen(x.screen_id) ? `, №${x.screen_id}` : ''}: ${flat(x.text).slice(0, 300)}`).join('\n')}` } : null
  }
  /** Правила всех процессов, где есть слова вопроса. */
  private rules(q: string): Page | null {
    const want = this.want(q), all = this.processes.list().flatMap((p) => this.processes.get(p.id).notes.filter((n) => !/-Н\d/.test(n.code)).map((n) => ({ line: `- ${n.code}. ${n.title}. ${n.text}`, w: new Set(stems(`${n.title} ${n.text}`)) })))
    const rare = new Map(want.map((w) => { const n = all.filter((x) => x.w.has(w)).length; return [w, n ? Math.log(1 + all.length / n) : 0] })), hit = all.map((x) => ({ ...x, n: want.reduce((a, w) => a + (x.w.has(w) ? rare.get(w)! : 0), 0) })).filter((x) => x.n > 2).sort((a, b) => b.n - a.n).slice(0, 10)
    return hit.length ? { code: 'правила процессов', text: hit.map((x) => x.line).join('\n') } : null
  }
  /** Что прочитать сразу: открытое, названное, экраны названных обсуждений, найденное по словам, соседи. */
  start(q: string, before: string, at: { screen?: string; process?: string }, room = FIRST): Page[] {
    const out = new Map<string, Page>(), put = (p: Page | null) => { const used = [...out.values()].reduce((a, x) => a + x.text.length, 0); if (p && !out.has(p.code) && used + p.text.length <= room) out.set(p.code, p) }
    const here = at.screen && isScreen(at.screen) ? at.screen : null
    if (here) put(this.screen(here))
    for (const f of this.named(q)) put(f())
    // по замечанию понятно, на каком оно экране
    const near = [...out.values()].flatMap((p) => [...p.text.matchAll(/^(?:Обсуждение на экране|Правка З-\d+, экран) №(\d{1,4}[а-я]?)/gm)].map((m) => m[1]))
    for (const id of near) put(this.screen(id))
    const said = [...out.values()].filter((p) => /^[КЗ]-/.test(p.code)).map((p) => p.text).join(' ')
    for (const p of [...out.values()]) if (/^К-/.test(p.code)) put(this.beside(Number(p.code.slice(2))))
    put(this.rules(q))
    for (const id of this.similar(`${q} ${said}`)) put(this.screen(id))
    for (const f of this.named(before).slice(-4)) put(f())
    for (const id of [...new Set([here, ...near].filter(Boolean).flatMap((x) => this.links(x!).map((l) => (l.from === x ? l.to : l.from))))].slice(0, 6)) put(this.screen(id))
    if (at.process && (!here || /процесс|схем|шаг|правил/i.test(q))) put(this.process(at.process))
    return [...out.values()]
  }
  /** Помощник попросил ещё: отдаём, что нашли, и честно говорим, чего нет. */
  more(ask: string, have: Set<string>, room: number): { pages: Page[]; miss: boolean } {
    const pages: Page[] = []; let left = room
    for (const f of this.named(ask).slice(0, 8)) { const p = f(); if (p && !have.has(p.code) && !pages.some((x) => x.code === p.code) && p.text.length <= left) { pages.push(p); left -= p.text.length } }
    const word = ask.match(/найти\s*[:«"]?\s*([^;\n»"]{3,120})/i)
    if (word) for (const id of this.similar(word[1], 5)) { const p = this.screen(id); if (p && !have.has(p.code) && !pages.some((x) => x.code === p.code) && p.text.length <= left) { pages.push(p); left -= p.text.length } }
    return { pages, miss: !pages.length }
  }
}
const STATE: Record<string, string> = { wait: 'ждёт агента', work: 'агент работает', sent: 'агент прислал, ждёт решения', accepted: 'принята', back: 'вернули как было', dropped: 'отменена' }
