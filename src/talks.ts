import type { Core } from './core.ts'
import { isOld } from './old.ts'
import type { Scheme } from './penpot.ts'
import type { Processes } from './processes.ts'
import { AppError, type SchemePlace, type User } from './types.ts'

type Row = Record<string, any>
const HOME = 'общие'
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
  /** Место от браузера или агента: вся схема, блок (node) или точка (x, y). */
  check(v: any): SchemePlace {
    if (typeof v !== 'object' || !v || typeof v.process !== 'string') throw new AppError(400, 'scheme: process, например П1, и одно из: node, id блока; step, код или название шага; x и y, точка на листе; sheet, название листа')
    const s = this.processes.raw(v.process)
    if (v.node !== undefined || v.step !== undefined) {
      const hit = v.node !== undefined ? this.find(s, String(v.node)) : this.step(s, String(v.step), v.sheet)
      if (!hit) throw new AppError(404, `Такого блока на схеме ${s.id} нет: прочитайте её заново`)
      return { process: s.id, sheet: hit.sheet, node: hit.node.id, title: flat(hit.node.title) || null, x: null, y: null }
    }
    const sheet = v.sheet === undefined ? this.main(s) : s.sheets.find((x) => x.title === v.sheet)
    if (!sheet) throw new AppError(404, `Листа «${String(v.sheet).slice(0, 80)}» нет. Есть: ${s.sheets.map((x) => x.title).join(', ')}`)
    if (v.x === undefined && v.y === undefined) return { process: s.id, sheet: sheet.title, node: null, title: null, x: null, y: null }
    if (![v.x, v.y].every((n) => typeof n === 'number' && Number.isFinite(n)) || v.x < 0 || v.y < 0 || v.x > sheet.w || v.y > sheet.h) throw new AppError(400, `Точка за краем листа: x до ${sheet.w}, y до ${sheet.h}`)
    return { process: s.id, sheet: sheet.title, node: null, title: null, x: Math.round(v.x), y: Math.round(v.y) }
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
    const hit = s && p.node ? this.find(s, p.node) : null
    const sheet = s?.sheets.find((x) => x.title === (hit?.sheet ?? p.sheet))
    const lost = !s ? 'схемы больше нет' : p.node && !hit ? 'этого блока больше нет на схеме' : !p.node && !sheet ? 'этого листа больше нет' : null
    // подсказка: блок с тем же названием. Привязывает человек, одинаковые названия бывают
    const like = s && p.node && !hit && p.title ? s.sheets.flatMap((x) => x.nodes.filter((n) => flat(n.title) === p.title).map((n) => ({ node: n.id, sheet: x.title, title: p.title! }))) : []
    return { ...p, sheet: hit?.sheet ?? p.sheet, title: hit ? flat(hit.node.title) || null : p.title, lost, like, screens: hit ? this.processes.screensOf(hit.node) : [] }
  }

  add(me: User, scheme: unknown, p: { text?: any; files?: string[]; mark?: unknown }) {
    const place = this.check(scheme)
    return this.core.tx(() => {
      if (!this.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(HOME)) {
        const max = this.db.prepare('SELECT max(sort) s FROM screens').get() as Row
        this.db.prepare('INSERT INTO screens(id, title, grp, sort, base) VALUES (?,?,?,?,?)').run(HOME, 'Общие вопросы', (this.db.prepare("SELECT grp FROM screens WHERE id = 'ui-kit'").get() as Row | undefined)?.grp ?? 'Общее', (max.s ?? 0) + 1, '')
        this.core.log(me, 'screen', HOME, { title: 'Общие вопросы' })
      }
      return { ...this.core.addNote(me, HOME, p.text, p.files ?? [], null, undefined, undefined, p.mark, undefined, null, place), scheme: place }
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
      return { ok: true, scheme: place }
    })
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
    const rows = this.db.prepare('SELECT p.*, n.text, n.author, n.at, n.resolved_at, (SELECT count(*) FROM notes r WHERE r.parent_id = n.id) replies FROM scheme_places p JOIN notes n ON n.id = p.note_id WHERE p.node IS NOT NULL AND n.resolved_at IS NULL ORDER BY n.id DESC').all() as Row[]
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
    return (this.db.prepare('SELECT p.*, n.text FROM scheme_places p JOIN notes n ON n.id = p.note_id WHERE p.node IS NOT NULL ORDER BY p.note_id').all() as Row[]).filter((r) => { const s = by.get(r.process); return s && !isOld(r.sheet) && !this.find(s, r.node) }).map((r) => `${r.process}, «${r.title ?? r.node}»: ${String(r.text).replace(/\s+/g, ' ').slice(0, 80)}`)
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
    out.push(`\n## Незакрытые ветки: ${notes.length}`, ...notes.map((n) => `note_id ${n.id}, ${n.scheme!.lost ?? (n.scheme!.title ? `шаг «${n.scheme!.title}»` : n.scheme!.x === null ? 'вся схема' : `место на листе «${n.scheme!.sheet}»`)}, ${this.core.users.get(n.author)?.name ?? n.author}: ${flat(n.text)}`))
    const spots = all.cards.flatMap((c) => c.notes.filter((n) => !n.parent_id && !n.resolved_at).map((n) => `note_id ${n.id}, экран №${c.id}${n.place!.state ? `, состояние ${n.place!.state}` : ''}, ${this.core.users.get(n.author)?.name ?? n.author}: ${flat(n.text)}`))
    if (spots.length) out.push(`\n## Незакрытые места в прототипе: ${spots.length}`, ...spots)
    const themes = all.themes.filter((t) => t.state !== 'closed')
    if (themes.length) out.push(`\n## Общие темы: ${themes.length}`, ...themes.map((t) => `topic_id ${t.id}, ${t.title}`))
    if (all.more) out.push(`\nЕщё незакрытых веток в карточках экранов: ${all.more}`)
    return out.filter((x) => x !== '').join('\n')
  }
}
