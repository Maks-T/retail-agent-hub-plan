import type { Core } from './core.ts'
import { isOld } from './old.ts'
import type { Scheme, Sheet } from './penpot.ts'
import type { Processes } from './processes.ts'
import { AppError, type SchemePlace, type SchemeSpot, type Shape, type User } from './types.ts'

type Row = Record<string, any>
const HOME = 'общие'
const percent = (x: number) => `${Math.round(x * 100)}%`
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Обсуждение схем. Это обычные комментарии карточки «общие», здесь только их место: прежняя версия платформы покажет текст. */
export class Talks {
  core: Core
  processes: Processes
  private link: string
  constructor(core: Core, processes: Processes, link = '') {
    this.link = link
    this.core = core
    this.processes = processes
    core.schemeMore = (p) => this.more(p)
  }
  private get db() {
    return this.core.db
  }
  /** Место от браузера или агента: вся схема, блок (node), точка (x, y), область (ещё w, h) или стрелка (to). */
  check(v: any): SchemePlace {
    if (typeof v !== 'object' || !v || typeof v.process !== 'string') throw new AppError(400, 'scheme: process, например А1, и одно из: node, id блока; step, код или название шага; x и y, точка на листе; w и h, область; to, конец стрелки; sheet, название листа')
    const s = this.processes.raw(v.process)
    if (v.to !== undefined) return this.arrow(s, v)
    if (v.node !== undefined || v.step !== undefined) {
      const hit = v.node !== undefined ? this.find(s, String(v.node)) : this.step(s, String(v.step), v.sheet)
      if (!hit) throw new AppError(404, `Такого блока на схеме ${s.id} нет: прочитайте её заново`)
      return { process: s.id, sheet: hit.sheet, node: hit.node.id, title: flat(hit.node.title) || null, x: null, y: null }
    }
    const sheet = v.sheet === undefined ? this.main(s) : s.sheets.find((x) => x.title === v.sheet)
    if (!sheet) throw new AppError(404, `Листа «${String(v.sheet).slice(0, 80)}» нет. Есть: ${s.sheets.map((x) => x.title).join(', ')}`)
    if (v.x === undefined && v.y === undefined) return { process: s.id, sheet: sheet.title, node: null, title: null, x: null, y: null }
    if (![v.x, v.y].every((n) => typeof n === 'number' && Number.isFinite(n)) || v.x < 0 || v.y < 0 || v.x > sheet.w || v.y > sheet.h) throw new AppError(400, `Точка за краем листа: x до ${sheet.w}, y до ${sheet.h}`)
    const x = Math.round(v.x), y = Math.round(v.y), area = v.w !== undefined || v.h !== undefined, w = area ? Math.round(v.w) : 0, h = area ? Math.round(v.h) : 0
    if (area && !(w >= 4 && h >= 4 && x + w <= sheet.w + 1 && y + h <= sheet.h + 1)) throw new AppError(400, 'Область: w и h не меньше 4, она не выходит за край листа')
    const n = this.around(sheet, x, y, w, h)
    if (!n && !area) return { process: s.id, sheet: sheet.title, node: null, title: null, x, y }
    return { process: s.id, sheet: sheet.title, node: null, title: (n && flat(n.title)) || null, x, y, shape: { kind: area ? 'area' : 'point', node: n?.id ?? null, x: x - (n?.x ?? 0), y: y - (n?.y ?? 0), w: area ? w : null, h: area ? h : null, to_node: null, to_x: null, to_y: null } }
  }
  /** Самый маленький блок, внутри которого лежит отметка: сдвинут его, поедет и она. */
  private around(sheet: Sheet, x: number, y: number, w = 0, h = 0) {
    return sheet.nodes.filter((n) => x >= n.x && y >= n.y && x + w <= n.x + n.w && y + h <= n.y + n.h).sort((a, b) => a.w * a.h - b.w * b.h)[0] ?? null
  }
  /** Стрелка между двумя местами: концы это точки или блоки. */
  private arrow(s: Scheme, v: any): SchemePlace {
    const block = (e: any) => (e?.node !== undefined || e?.step !== undefined ? this.check({ process: s.id, sheet: v.sheet, node: e.node, step: e.step }) : null)
    const a = block(v), b = block(v.to), sheet = s.sheets.find((x) => x.title === (a?.sheet ?? b?.sheet ?? v.sheet)) ?? (v.sheet === undefined ? this.main(s) : null)
    if (!sheet || (a && b && a.sheet !== b.sheet)) throw new AppError(400, 'Концы стрелки должны быть на одном листе')
    const box = (p: SchemePlace | null, e: any) => { const n = p && sheet.nodes.find((q) => q.id === p.node)!; if (n) return n; const q = this.check({ process: s.id, sheet: sheet.title, x: e?.x, y: e?.y }); if (q.x === null) throw new AppError(400, 'Стрелка: у каждого конца x и y, либо step, либо node'); return { x: q.x, y: q.y!, w: 0, h: 0 } }
    const from = box(a, v), to = box(b, v.to), mid = (q: any) => [q.x + q.w / 2, q.y + q.h / 2]
    // конец у блока ставим на его край, а не в середину
    const edge = (q: any, p: number[]) => { const [cx, cy] = mid(q), dx = p[0] - cx, dy = p[1] - cy, k = Math.min(1, dx ? q.w / 2 / Math.abs(dx) : 9, dy ? q.h / 2 / Math.abs(dy) : 9); return q.w ? [Math.round(cx + dx * k), Math.round(cy + dy * k)] : [q.x, q.y] }
    const [x, y] = edge(from, mid(to)), [tx, ty] = edge(to, mid(from))
    if (Math.hypot(tx - x, ty - y) < 8) throw new AppError(400, 'Концы стрелки слишком близко')
    const n = this.around(sheet, x, y), m = this.around(sheet, tx, ty)
    return { process: s.id, sheet: sheet.title, node: null, title: (n && flat(n.title)) || null, x, y, shape: { kind: 'arrow', node: n?.id ?? null, x: x - (n?.x ?? 0), y: y - (n?.y ?? 0), w: null, h: null, to_node: m?.id ?? null, to_x: tx - (m?.x ?? 0), to_y: ty - (m?.y ?? 0) } }
  }
  private main(s: Scheme) {
    return s.sheets.find((x) => /как будет/i.test(x.title)) ?? s.sheets[0]
  }
  private find(s: Scheme, id: string) {
    for (const x of s.sheets) { const node = x.nodes.find((n) => n.id === id); if (node) return { sheet: x.title, node } }
    return null
  }
  /** Агент называет шаг кодом или названием. Неоднозначное не угадываем. */
  private step(s: Scheme, step: string, sheet?: string) {
    const list = (sheet ? s.sheets.filter((x) => x.title === sheet) : [this.main(s), ...s.sheets.filter((x) => x !== this.main(s))])
    for (const x of list) {
      const hits = x.nodes.filter((n) => n.code === step || n.marks.includes(step) || flat(n.title).toLocaleLowerCase('ru') === flat(step).toLocaleLowerCase('ru'))
      if (hits.length > 1) throw new AppError(409, `«${step}» на схеме несколько раз. Передайте node: ${hits.map((n) => `${n.id} «${flat(n.title)}»`).join(', ')}`)
      if (hits.length) return { sheet: x.title, node: hits[0] }
    }
    return null
  }
  /** Что изменилось с местом после обновления схемы. */
  private more(p: SchemePlace) {
    const s = this.processes.has(p.process)
    const { shape, ...at } = p
    if (shape) return this.shaped(s, at, shape)
    const hit = s && p.node ? this.find(s, p.node) : null
    const sheet = s?.sheets.find((x) => x.title === (hit?.sheet ?? p.sheet))
    const lost = !s ? 'схемы больше нет' : p.node && !hit ? 'этого блока больше нет на схеме' : !p.node && !sheet ? 'этого листа больше нет' : null
    // подсказка: блок с тем же названием. Привязывает человек, одинаковые названия бывают
    const like = s && p.node && !hit && p.title ? s.sheets.flatMap((x) => x.nodes.filter((n) => flat(n.title) === p.title).map((n) => ({ node: n.id, sheet: x.title, title: p.title! }))) : []
    return { ...p, sheet: hit?.sheet ?? p.sheet, title: hit ? flat(hit.node.title) || null : p.title, lost, like, screens: hit ? this.processes.screensOf(hit.node) : [] }
  }

  /** Область, стрелка и точка в блоке: считаем нынешние координаты. */
  private shaped(s: Scheme | null | undefined, p: SchemePlace, g: Shape) {
    const a = s && g.node ? this.find(s, g.node) : null, b = s && g.to_node ? this.find(s, g.to_node) : null, sheet = a?.sheet ?? p.sheet
    const lost = !s ? 'схемы больше нет' : (g.node && !a) || (g.to_node && (!b || b.sheet !== sheet)) ? 'этого блока больше нет на схеме' : !s.sheets.some((x) => x.title === sheet) ? 'этого листа больше нет' : null
    return { ...p, sheet, title: a ? flat(a.node.title) || null : p.title, x: lost ? p.x : g.x + (a?.node.x ?? 0), y: lost ? p.y : g.y + (a?.node.y ?? 0), lost, like: [], screens: a ? this.processes.screensOf(a.node) : [],
      kind: g.kind, ...(g.kind === 'area' ? { w: g.w!, h: g.h! } : {}), ...(g.kind === 'arrow' ? { to: { x: g.to_x! + (b?.node.x ?? 0), y: g.to_y! + (b?.node.y ?? 0), title: b ? flat(b.node.title) || null : null } } : {}) }
  }

  /** Общая карточка без номера: здесь живут ветки схем и свободные темы. */
  private home(me: User) {
      if (!this.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(HOME)) {
        const max = this.db.prepare('SELECT max(sort) s FROM screens').get() as Row
        this.db.prepare('INSERT INTO screens(id, title, grp, sort, base) VALUES (?,?,?,?,?)').run(HOME, 'Общие вопросы', (this.db.prepare("SELECT grp FROM screens WHERE id = 'ui-kit'").get() as Row | undefined)?.grp ?? 'Общее', (max.s ?? 0) + 1, '')
        this.core.log(me, 'screen', HOME, { title: 'Общие вопросы' })
      }
  }
  /** Свободная тема: экран не нужен. */
  free(me: User, p: { text?: any; files?: string[] }) {
    return this.core.tx(() => { this.home(me); return this.core.addNote(me, HOME, p.text, p.files ?? []) })
  }
  /** Тему привязали к экрану: она вместе с ответами переезжает в его карточку. */
  bind(me: User, id: number, screen: unknown) {
    return this.core.tx(() => {
      const n = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as Row | undefined, s = this.core.screenRow(String(screen ?? ''))
      if (!n || n.parent_id || n.theme || n.issue || this.core.schemePlace(id)) throw new AppError(400, 'Привязать можно свободную тему целиком')
      if (!me.canVote && n.author !== me.id) throw new AppError(403, 'Привязать можно свою тему')
      if (n.screen_id === s.id) return { unchanged: true }
      this.db.prepare('UPDATE notes SET screen_id = ? WHERE id = ? OR parent_id = ?').run(s.id, id, id)
      this.core.log(me, 'note_moved', s.id, { note_id: id, to_place: `№${s.id}`, from: n.screen_id })
      return { ok: true, screen_id: s.id }
    })
  }
  add(me: User, scheme: unknown, p: { text?: any; files?: string[]; mark?: unknown }) {
    const place = this.check(scheme)
    return this.core.tx(() => {
      this.home(me)
      return { ...this.core.addNote(me, HOME, p.text, p.files ?? [], null, undefined, undefined, p.mark, undefined, null, place), scheme: this.seen(place) }
    })
  }
  /** Привязать ветку к другому блоку или листу. */
  move(me: User, id: number, scheme: unknown) {
    const place = this.check(scheme)
    return this.core.tx(() => {
      const n = this.db.prepare('SELECT author, parent_id, screen_id FROM notes WHERE id = ?').get(id) as Row | undefined
      if (!n || !this.core.schemePlace(id)) throw new AppError(404, 'Это не ветка схемы')
      if (!me.canVote && n.author !== me.id) throw new AppError(403, 'Перенести можно свою ветку')
      this.core.savePlace(id, place)
      this.core.log(me, 'note_moved', n.screen_id, { note_id: id, to_place: this.core.placeName(place) })
      return { ok: true, scheme: this.seen(place) }
    })
  }
  /** Ответ на запись: у области и стрелки обычные координаты листа. */
  private seen(p: SchemePlace) {
    if (!p.shape) return p
    const { lost: _, like: __, screens: ___, ...r } = this.more(p)
    return r
  }

  private old(process: string, r: Row) {
    return isOld(r.sheet) && !!(r.node || r.x !== null) && !(r.node && this.find(this.processes.raw(process), r.node))
  }
  /** Ветки одной схемы: вид тот же, что у карточки экрана. */
  of(process: string) {
    this.processes.raw(process)
    // ветки листов, которых больше нет, не показываем и до того, как их сотрёт команда
    const ids = new Set((this.db.prepare('SELECT note_id, sheet, node, x FROM scheme_places WHERE process = ?').all(process) as Row[]).filter((r) => !this.old(process, r)).map((r) => r.note_id as number))
    return { id: HOME, title: 'Схема', notes: ids.size ? this.core.getScreen(HOME).notes.filter((n) => ids.has(n.parent_id ?? n.id)) : [], polls: [], themes: this.themes(process), ...this.proto(process) }
  }
  /** Всё приложение: места в прототипе на любых экранах. */
  whole(ids: string[]) {
    return { id: HOME, title: 'Всё приложение', notes: [], polls: [], themes: [], ...this.spots(ids) }
  }
  /** Места в прототипе на экранах процесса: обычные ветки карточек. Прочие незакрытые ветки только считаем. */
  private proto(process: string) {
    return this.spots(process === 'Общая' ? [] : this.processes.screensIn(process).map((x) => x.id))
  }
  private spots(ids: string[]) {
    const cards = []
    let more = 0
    for (const id of ids) {
      const n = this.db.prepare('SELECT count(*) c, (SELECT count(*) FROM notes q JOIN note_places p ON p.note_id = q.id WHERE q.screen_id = ?) at FROM notes WHERE screen_id = ? AND parent_id IS NULL AND resolved_at IS NULL AND theme IS NULL').get(id, id) as Row
      if (!n.c && !n.at) continue
      const card = this.core.getScreen(id), roots = new Set(card.notes.filter((x) => !x.parent_id && x.place).map((x) => x.id))
      if (roots.size) cards.push({ ...card, notes: card.notes.filter((x) => roots.has(x.parent_id ?? x.id)) })
      more += card.notes.filter((x) => !x.parent_id && !x.resolved_at && !roots.has(x.id)).length
    }
    return { cards, more }
  }
  /** Общие темы: начатые на схеме и те, где есть экраны процесса. */
  private themes(process: string) {
    const mine = new Set(process === 'Общая' ? [] : this.processes.screensIn(process).map((x) => x.id))
    return this.core.themes.list().flatMap((t) => { const scheme = this.core.schemeOf(t.id); return (scheme?.process === process && !this.old(process, scheme)) || t.screens.some((x) => mine.has(x.id)) ? [{ ...t, scheme: scheme?.process === process ? scheme : null, note_ids: this.core.notesIn(t.id).map((n) => n.id) }] : [] })
  }
  /** Незакрытые ветки, чьи блоки ведут на этот экран. */
  forScreen(id: string) {
    const rows = this.db.prepare('SELECT p.process, p.title, p.note_id, coalesce(p.node, g.node) node, n.text, n.author, n.at, n.resolved_at, (SELECT count(*) FROM notes r WHERE r.parent_id = n.id) replies FROM scheme_places p JOIN notes n ON n.id = p.note_id LEFT JOIN scheme_shapes g ON g.note_id = p.note_id WHERE coalesce(p.node, g.node) IS NOT NULL AND n.resolved_at IS NULL ORDER BY n.id DESC').all() as Row[]
    if (!rows.length) return []
    const cache = new Map<string, ReturnType<Processes['get']> | null>()
    return rows.filter((r) => {
      if (!cache.has(r.process)) cache.set(r.process, this.processes.has(r.process) ? this.processes.get(r.process) : null)
      return cache.get(r.process)?.sheets.some((x) => x.nodes.some((n) => n.id === r.node && n.screens.includes(id)))
    }).map((r) => ({ note_id: r.note_id as number, process: r.process as string, title: r.title as string | null, text: (r.text as string).slice(0, 200), author: r.author as string, at: r.at as string, replies: r.replies as number }))
  }
  /** Какие ветки потеряют блок, если записать новые схемы. */
  losses(next: Scheme[]) {
    const by = new Map(next.map((s) => [s.id, s]))
    return (this.db.prepare('SELECT p.process, p.sheet, p.title, coalesce(p.node, g.node) node, n.text FROM scheme_places p JOIN notes n ON n.id = p.note_id LEFT JOIN scheme_shapes g ON g.note_id = p.note_id WHERE coalesce(p.node, g.node) IS NOT NULL ORDER BY p.note_id').all() as Row[]).filter((r) => { const s = by.get(r.process); return s && !isOld(r.sheet) && !this.find(s, r.node) }).map((r) => `${r.process}, «${r.title ?? r.node}»: ${String(r.text).replace(/\s+/g, ' ').slice(0, 80)}`)
  }

  /** Место словами: агенту и команде сервера. */
  where(p: SchemeSpot) {
    const at = `x ${p.x}, y ${p.y}`, inside = p.title ? ` в шаге «${p.title}»` : ` на листе «${p.sheet}»`
    if (p.lost) return p.lost
    if (p.kind === 'area') return `область${inside}: ${at}, ширина ${p.w}, высота ${p.h}`
    if (p.kind === 'arrow') return `стрелка от ${p.title ? `«${p.title}»` : at} к ${p.to!.title ? `«${p.to!.title}»` : `x ${p.to!.x}, y ${p.to!.y}`}`
    if (p.kind === 'point') return `точка${inside}: ${at}`
    return p.title ? `шаг «${p.title}»` : p.x === null ? 'вся схема' : `место на листе «${p.sheet}»`
  }
  /** Ветки процесса строками для команды plan talks: и на схеме, и в прототипе. */
  rows(process: string) {
    const all = this.of(process), who = (id: string) => this.core.users.get(id)?.name ?? id
    return [all, ...all.cards].flatMap((c) => c.notes.filter((n) => !n.parent_id).map((n) => ({ id: n.id, author: who(n.author), where: n.scheme ? this.where(n.scheme) : `прототип, экран №${c.id}`, text: flat(n.text).slice(0, 60) || 'комментарий удалён', replies: c.notes.filter((r) => r.parent_id === n.id).length, done: !!n.resolved_at, keep: n.issue ? 'это замечание' : n.decision ? 'есть решение' : null }))).sort((a, b) => a.id - b.id)
  }
  /** Схема текстом для агента. */
  text(id: string) {
    const s = this.processes.get(id), all = this.of(id), notes = all.notes.filter((n) => !n.parent_id && !n.resolved_at)
    const out = [`# ${s.id}. ${s.title}`, s.about]
    for (const x of s.sheets) {
      const name = new Map(x.nodes.map((n) => [n.id, flat(n.title) || { start: 'Начало', end: 'Конец', break: 'Обрыв' }[n.kind as 'start'] || n.kind]))
      out.push(`\n## Лист «${x.title}»`, '\nШаги (node | код | название | экраны | что происходит):')
      for (const n of x.nodes) if (!['start', 'end', 'break'].includes(n.kind)) out.push(`${n.id} | ${[n.code, ...n.marks].filter(Boolean).join(' ') || '-'} | ${n.kind === 'if' ? 'Условие: ' : ''}${name.get(n.id)} | ${n.screens.map((q) => `№${q}`).join(' ') || '-'} | ${flat(n.text)}`)
      out.push('\nПереходы:', ...x.edges.map((e) => `${name.get(e.from ?? '') ?? '?'} ${e.both ? '↔' : '→'} ${name.get(e.to ?? '') ?? '?'}${e.label ? ` [${flat(e.label)}]` : ''}`))
    }
    if (id !== 'Общая') {
      const ids = this.processes.screensIn(id), by = new Map(this.core.listScreens().map((x) => [x.id, x]))
      out.push(`\n## Экраны процесса: ${ids.length}, в прототипе ${ids.filter((x) => this.processes.pieces.current(x.id)).length}`, 'По ходу схемы (№ | название | в прототипе | ТЗ):',
        ...ids.map((x) => `${x.id} | ${by.get(x.id)?.title} | ${this.processes.pieces.current(x.id) ? 'есть' : 'нет'} | ${by.get(x.id)?.state === 'accepted' ? 'согласовано' : by.get(x.id)?.has_spec ? 'не согласовано' : 'нет ТЗ'}`), `Запуск процесса: ${this.link}/#/schemes/${encodeURIComponent(id)}/p-`)
    }
    if (s.notes.length) out.push('\n## Пояснения', ...s.notes.map((n) => `${n.code}. ${n.title}. ${n.text}`))
    out.push(`\n## Незакрытые ветки: ${notes.length}`, ...notes.map((n) => `note_id ${n.id}, ${this.where(n.scheme!)}, ${this.core.users.get(n.author)?.name ?? n.author}: ${flat(n.text)}`))
    const spots = all.cards.flatMap((c) => c.notes.filter((n) => !n.parent_id && !n.resolved_at).map((n) => `note_id ${n.id}, экран №${c.id}${n.place!.state ? `, состояние ${n.place!.state}` : ''}, ${n.place!.w ? 'область' : 'точка'} ${percent(n.place!.x)} по ширине, ${n.place!.y >= 10 ? `${Math.round((n.place!.y - 10) * 1000)} px от верха окна` : `${percent(n.place!.y)} по высоте`}, ${this.core.users.get(n.author)?.name ?? n.author}: ${flat(n.text)}`))
    if (spots.length) out.push(`\n## Незакрытые места в прототипе: ${spots.length}`, ...spots)
    const themes = all.themes.filter((t) => t.state !== 'closed')
    if (themes.length) out.push(`\n## Общие темы: ${themes.length}`, ...themes.map((t) => `topic_id ${t.id}, ${t.title}`))
    if (all.more) out.push(`\nЕщё незакрытых веток в карточках экранов: ${all.more}`)
    return out.filter((x) => x !== '').join('\n')
  }
}
