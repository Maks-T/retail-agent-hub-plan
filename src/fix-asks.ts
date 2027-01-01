import type { Fixes } from './fixes.ts'
import type { Scheme } from './penpot.ts'
import { must } from './roles.ts'
import type { Schemes } from './schemes.ts'
import type { Talks } from './talks.ts'
import { AppError, type User } from './types.ts'
import { clean } from './diff.ts'
import { text } from './web.ts'

type Row = Record<string, any>
/** Что делать, если правка расходится с бизнес-процессом. */
const WAYS: Record<string, string> = { scheme: 'Сначала поправить бизнес-процесс', mark: 'Править экран, на процессе оставить пометку' }
/** Правка задела другой экран: что с ним делать. */
const NEAR: Record<string, string> = { with: 'Поправить вместе', apart: 'Поправим отдельно, обсуждение останется', no: 'Не трогать' }
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Вопросы агента и сверка с бизнес-процессом. Пока человек не ответил, вариант не принимаем. */
export class Asks {
  fixes: Fixes
  talks: Talks
  schemes: Schemes
  constructor(fixes: Fixes, talks: Talks, schemes: Schemes) { this.fixes = fixes; this.talks = talks; this.schemes = schemes; fixes.asks = this }
  private get core() { return this.fixes.core }
  private get db() { return this.core.db }
  private rows(fix: number) { return this.db.prepare('SELECT * FROM fix_questions WHERE fix_id = ? ORDER BY id').all(fix) as Row[] }
  private set(id: number, v: Row) { const k = Object.entries(v); this.db.prepare(`UPDATE fix_questions SET ${k.map(([x]) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map(([, x]) => x), id) }
  /** Процессы правки: выбранный или те, где стоит экран. */
  processes(r: Row) { return r.process ? [{ id: r.process as string, title: this.fixes.processes.raw(r.process).title }] : r.screen_id ? this.fixes.processes.of(r.screen_id) : [] }

  // ---------- агент
  ask(r: Row, p: { questions?: unknown }) {
    const list = Array.isArray(p.questions) ? p.questions : []
    if (!list.length || list.length > 10) throw new AppError(400, 'questions: от 1 до 10 вопросов [{ "text": "…", "options": ["…", "…"] }]')
    if (this.rows(r.id).length + list.length > 40) throw new AppError(429, 'Слишком много вопросов: сделайте вариант по тому, что уже ясно')
    const linked = this.fixes.notes(r.id).filter((n) => n.screen_id === r.screen_id).map((n) => n.id as number)
    const ready = list.map((q: Row) => {
      const options = Array.isArray(q?.options) ? q.options.slice(0, 6).map((x: unknown) => clean(text(x, 'options', 300))) : []
      if (q.note !== undefined && !linked.includes(Number(q.note))) throw new AppError(400, `note: одно из обсуждений этой правки: ${linked.join(', ') || 'их нет'}`)
      return { text: clean(text(q?.text, 'Вопрос', 1000)), options, note: q.note !== undefined ? Number(q.note) : linked[0] ?? null }
    })
    this.core.tx(() => { for (const q of ready) this.db.prepare("INSERT INTO fix_questions(fix_id, kind, text, options, note_id, at) VALUES (?,'ask',?,?,?,?)").run(r.id, q.text, JSON.stringify(q.options), q.note, this.core.now()) })
    this.stop(r, `Есть вопросы: ${ready.length}`, ready.map((q) => q.text).join('\n'))
    return { ok: true, message: 'Вопросы у человека. Ответы: GET /answers. Долго ждать не нужно: скажите человеку, что ждёте ответа, и остановитесь.' }
  }
  /** Правка задевает другой экран: агент предлагает, решает человек. До решения чужие файлы закрыты. */
  near(r: Row, p: { screen?: unknown; why?: unknown; suggest?: unknown }) {
    const id = text(p.screen, 'screen, номер экрана', 20).replace(/^№/, ''), why = clean(text(p.why, 'why, чем правка его задевает', 1000)), suggest = clean(text(p.suggest, 'suggest, что там поправить', 1000))
    if (!/^\d/.test(id) || !this.core.listScreens().some((s) => s.id === id && !s.skip) || !this.fixes.pieces.current(id, true)) throw new AppError(404, `Экрана №${id} в прототипе нет`)
    if (this.fixes.scope(r).includes(id)) throw new AppError(409, `Экран №${id} уже можно менять в этой правке`)
    if (this.rows(r.id).some((q) => q.kind === 'screen' && q.node === id)) throw new AppError(409, `Про экран №${id} уже спрашивали. Ответ: GET /answers`)
    if (this.rows(r.id).filter((q) => q.kind === 'screen').length >= 10) throw new AppError(429, 'Слишком много экранов для одной правки: предложите отдельную')
    this.db.prepare("INSERT INTO fix_questions(fix_id, kind, text, options, node, suggest, at) VALUES (?,'screen',?,'[]',?,?,?)").run(r.id, why, id, suggest, this.core.now())
    this.stop(r, `Задевает экран №${id}`, `${why}\nПредлагает: ${suggest}`)
    return { ok: true, message: 'Решает человек. Ответ: GET /answers. with: файлы этого экрана откроются, пришлите их вместе с вариантом. apart и no: этот экран не меняйте.' }
  }
  /** Экраны, которые человек разрешил поправить вместе. */
  allowed(fix: number) { return this.rows(fix).filter((q) => q.kind === 'screen' && q.answer === 'with').map((q) => q.node as string) }
  /** Сверка: не противоречит процессу или расходится с ним. Расходится: решает человек. */
  check(r: Row, p: { fits?: unknown; process?: unknown; step?: unknown; node?: unknown; why?: unknown; suggest?: unknown }) {
    if (typeof p.fits !== 'boolean') throw new AppError(400, 'fits: true, правка не противоречит процессу, или false, расходится с ним')
    const why = clean(text(p.why, 'why, что сверили или что расходится', 1500)), busy = this.rows(r.id).find((q) => q.kind === 'process' && !q.answer)
    if (busy) throw new AppError(409, 'О расхождении уже спросили: дождитесь решения')
    if (p.fits) {
      this.fixes.resume(r)
      this.db.prepare("INSERT INTO fix_questions(fix_id, kind, text, options, answer, at, done_at) VALUES (?,'fits',?,'[]','fits',?,?)").run(r.id, why, this.core.now(), this.core.now())
      this.fixes.event(r.id, { kind: 'process', title: 'Сверил с бизнес-процессом: не расходится', text: why })
      return { ok: true }
    }
    // у шага без кода в задании стоит его id: понимаем и его
    const id = text(p.process, 'process, код процесса', 20), node = p.node ?? (this.fixes.processes.raw(id).sheets.some((x) => x.nodes.some((n) => n.id === p.step)) ? p.step : undefined), place = this.talks.check({ process: id, ...(node !== undefined ? { node } : p.step !== undefined ? { step: p.step } : {}) }), suggest = clean(text(p.suggest, 'suggest, как поправить процесс', 1500))
    // решение по этому же процессу уже есть: новое расхождение спрашиваем отдельно
    this.db.prepare("INSERT INTO fix_questions(fix_id, kind, text, options, process, node, step, suggest, at) VALUES (?,'process',?,'[]',?,?,?,?,?)").run(r.id, why, place.process, place.node, place.title, suggest, this.core.now())
    this.stop(r, `Расходится с бизнес-процессом ${place.process}`, why)
    return { ok: true, message: 'Что править, решает человек. Ответ: GET /answers. scheme: сначала пришлите черновик процесса в POST /scheme, потом вариант. mark: пришлите вариант, пометку на процессе платформа поставит сама.' }
  }
  private stop(r: Row, title: string, body: string) {
    this.fixes.resume(r)
    this.fixes.event(r.id, { kind: 'ask', title, text: body, own: true })
    this.core.tx(() => this.core.log(this.agent(r), 'fix_ask', r.screen_id, { fix_id: r.id, text: r.text.slice(0, 200), about: body.slice(0, 200), to: [...new Set([r.author as string, ...this.core.deciders().map((u) => u.id)])] }))
  }
  private agent(r: Row): User { return this.core.users.get(`agent-${r.author}`) ?? ({ ...this.core.users.get(r.author)!, human: false, kind: 'agent', rights: ['talk'] } as User) }
  /** Черновик процесса: только если человек так решил. Публикует человек. */
  scheme(r: Row, p: { process?: unknown; why?: unknown; ops?: unknown; scheme?: unknown }) {
    const q = this.rows(r.id).filter((x) => x.kind === 'process' && x.answer === 'scheme' && (p.process === undefined || x.process === p.process))
    if (!q.length) throw new AppError(403, 'Черновик процесса присылают, когда человек решил сначала поправить процесс')
    const id = q[0].process as string, me = this.agent(r), own = q.map((x) => x.draft)
    const other = this.db.prepare("SELECT id FROM scheme_versions WHERE process = ? AND author = ? AND status = 'draft'").all(id, me.id).find((x) => !own.includes((x as Row).id)) as Row | undefined
    if (other) throw new AppError(409, `У схемы ${id} уже есть другой черновик, №${other.id}. Попросите человека сначала решить по нему`)
    const d = this.schemes.propose(me, { process: id, why: p.why ?? r.text.slice(0, 300), ...(p.scheme !== undefined ? { scheme: p.scheme } : { ops: p.ops }) })
    for (const x of q.filter((y) => y.process === id)) this.set(x.id, { draft: d.version_id })
    this.fixes.event(r.id, { kind: 'scheme', title: `Прислал черновик процесса ${id}`, text: d.changes.slice(0, 12).join('\n'), own: true })
    return d
  }
  answers(r: Row) {
    const l = this.rows(r.id).filter((q) => q.kind !== 'fits')
    return { waiting: l.filter((q) => !q.answer).length, questions: l.map((q) => ({ id: q.id, kind: q.kind, text: q.text, answer: q.answer, ...(q.kind === 'process' ? { process: q.process, means: WAYS[q.answer] ?? null } : q.kind === 'screen' ? { screen: q.node, suggest: q.suggest, means: NEAR[q.answer] ?? null } : {}) })) }
  }
  /** Можно ли уже присылать вариант. */
  ready(r: Row) {
    const l = this.rows(r.id), open = l.filter((q) => !q.answer).length
    if (open) throw new AppError(409, `Сначала нужны ответы человека, осталось: ${open}. Посмотреть: GET /answers`)
    if (!l.some((q) => q.kind === 'fits' || q.kind === 'process') && this.processes(r).length) throw new AppError(409, 'Сначала сверьте правку с бизнес-процессом: POST /process с {"fits": true, "why": "…"} или {"fits": false, …}')
    const need = l.find((q) => q.kind === 'process' && q.answer === 'scheme' && !q.draft)
    if (need) throw new AppError(409, `Человек решил сначала поправить процесс ${need.process}: пришлите черновик, POST /scheme`)
  }
  /** Процесс словами: шаги, стрелки и правила. Координаты агенту по ссылке не нужны. */
  process(r: Row, id: string) {
    if (!this.processes(r).some((x) => x.id === id)) throw new AppError(403, 'Эта ссылка открывает только процессы своей правки')
    const s = this.fixes.processes.get(id)
    return { id: s.id, title: s.title, about: s.about, sheets: s.sheets.map((x) => ({ title: x.title, steps: x.nodes.map((n) => ({ node: n.id, kind: n.kind, code: n.code, marks: n.marks, title: flat(n.title), text: n.text, screens: n.screens })), arrows: x.edges.filter((e) => e.from && e.to).map((e) => ({ from: e.from, to: e.to, label: e.label })) })), rules: s.notes }
  }
  /** Коротко в задание: на каких шагах стоит экран, откуда и куда ведут стрелки. */
  brief(r: Row): string[] {
    return this.processes(r).slice(0, 4).flatMap((p) => {
      const s = this.fixes.processes.get(p.id) as Scheme, out = [`Процесс ${p.id}. ${p.title}`]
      for (const x of s.sheets) for (const n of x.nodes) {
        if (!r.screen_id || !n.screens.includes(r.screen_id) || out.length > 14) continue
        const name = (id: string | null) => flat(x.nodes.find((y) => y.id === id)?.title ?? '') || '…', way = (l: typeof x.edges, k: 'from' | 'to') => l.map((e) => `«${name(e[k])}»${e.label ? ` (${flat(e.label)})` : ''}`).join(', ') || 'нет'
        out.push(`- ${[n.code, ...n.marks].filter(Boolean).join(', ') || n.id}. ${flat(n.title)}${n.text ? `: ${flat(n.text)}` : ''}. До: ${way(x.edges.filter((e) => e.to === n.id), 'from')}. После: ${way(x.edges.filter((e) => e.from === n.id), 'to')}`)
      }
      return out
    })
  }

  // ---------- человек
  view(fix: number) {
    return this.rows(fix).filter((q) => q.kind !== 'fits').map((q) => {
      const root = q.note_id ? (this.db.prepare('SELECT author, resolved_at FROM notes WHERE id = ?').get(q.note_id) as Row | undefined) : undefined
      const d = q.draft ? (this.db.prepare('SELECT status FROM scheme_versions WHERE id = ?').get(q.draft) as Row | undefined) : undefined, seen = q.asked ? (this.db.prepare('SELECT author FROM notes WHERE id = ?').get(q.asked) as Row | undefined) : undefined
      const replies = seen ? (this.db.prepare("SELECT author, text FROM notes WHERE parent_id = ? AND id > ? AND author <> ? AND text <> '' ORDER BY id").all(q.note_id, q.asked, seen.author) as Row[]).map((n) => ({ author: n.author as string, text: n.text as string })) : []
      return { id: q.id, kind: q.kind, text: q.text, options: JSON.parse(q.options) as string[], answer: q.answer as string | null, by: q.by, screen: q.kind === 'screen' ? q.node : null, process: q.process, step: q.step, suggest: q.suggest, draft: q.draft ? { id: q.draft, status: d?.status ?? 'no' } : null, mark: q.mark, note: root ? q.note_id : null, author: root?.author ?? null, asked: q.asked, replies }
    })
  }
  private one(fix: number, id: number) { const q = this.db.prepare('SELECT * FROM fix_questions WHERE id = ? AND fix_id = ?').get(id, fix) as Row | undefined; if (!q || q.kind === 'fits') throw new AppError(404, 'Такого вопроса нет'); return q }
  answer(me: User, fix: number, id: number, v: unknown) {
    if (!me.human) throw new AppError(403, 'Отвечает человек')
    const r = this.fixes.row(fix), q = this.one(fix, id)
    must(me, q.kind === 'process' ? 'decide' : 'fix')
    if (!['wait', 'work', 'sent'].includes(r.state)) throw new AppError(409, 'Правка закрыта')
    if (q.kind !== 'process' && q.answer && r.state === 'sent') throw new AppError(409, 'Вариант уже готов: нажмите «Поправить ещё»')
    const t = text(v, 'Ответ', 2000)
    if (q.kind === 'process' && !WAYS[t]) throw new AppError(400, 'answer: scheme, сначала процесс, или mark, править экран и оставить пометку')
    if (q.kind === 'screen' && !NEAR[t]) throw new AppError(400, 'answer: with, поправить вместе, apart, отдельно, или no, не трогать')
    const said = q.kind === 'process' ? WAYS[t] : q.kind === 'screen' ? NEAR[t] : null
    this.core.tx(() => {
      if (q.kind === 'screen' && t !== q.answer) this.place(me, r, q, t)
      this.set(id, { answer: t, by: me.id, done_at: this.core.now() })
      this.core.log(me, 'fix_answer', r.screen_id, { fix_id: fix, text: (said ?? t).slice(0, 200) })
    })
    const left = this.rows(fix).filter((x) => !x.answer).length
    this.fixes.event(fix, { kind: 'answer', title: said ? `${me.name}: ${q.kind === 'screen' ? `экран №${q.node}, ` : ''}${said.toLowerCase()}` : `${me.name} ответил(а)`, text: said ? '' : `${q.text}\n${t}`, own: true })
    return { ok: true, left }
  }
  /** След на задетом экране: обсуждение со ссылкой на правку. Правим вместе: оно закроется после «Принять». */
  private place(me: User, r: Row, q: Row, t: string) {
    if (q.mark) { this.db.prepare('DELETE FROM fix_notes WHERE fix_id = ? AND note_id = ?').run(r.id, q.mark); this.shut(me, q.mark) }
    if (q.answer === 'with') this.fixes.forget(r.id, q.node)
    const note = t === 'no' ? null : this.core.addNote(me, q.node, `Этот экран задела правка З-${r.id}${r.screen_id ? `, экран №${r.screen_id}` : ''}: ${q.text}\nЧто поправить здесь: ${q.suggest}`, [], null, undefined, undefined, { kind: 'fix' }).note_id as number
    if (note && t === 'with') this.db.prepare('INSERT INTO fix_notes(note_id, fix_id) VALUES (?,?)').run(note, r.id)
    this.db.prepare('UPDATE fix_questions SET mark = ? WHERE id = ?').run(note, q.id)
  }
  private shut(me: User, note: number) { const n = this.db.prepare('SELECT author, resolved_at FROM notes WHERE id = ?').get(note) as Row | undefined; if (n && !n.resolved_at && (me.canVote || n.author === me.id)) this.core.closeNotes(me, [note], { reason: 'old' }) }
  /** Переспросить автора замечания: вопросы уходят в его же обсуждение от имени человека. */
  forward(me: User, fix: number, p: { ids?: unknown; text?: unknown }) {
    if (!me.human) throw new AppError(403, 'Спрашивает человек')
    must(me, 'fix')
    const r = this.fixes.row(fix), ids = Array.isArray(p.ids) ? p.ids.map(Number) : [], l = ids.map((x) => this.one(fix, x)), note = l[0]?.note_id as number | undefined
    if (!['wait', 'work', 'sent'].includes(r.state)) throw new AppError(409, 'Правка закрыта')
    if (!l.length || !note || l.some((q) => q.kind !== 'ask' || q.note_id !== note)) throw new AppError(400, 'ids: вопросы одного обсуждения')
    return this.core.tx(() => {
      const n = this.core.addNote(me, this.core.noteScreen(note), text(p.text, 'Сообщение', 8000), [], note)
      for (const q of l) this.set(q.id, { asked: n.note_id })
      return { ok: true, note_id: n.note_id }
    })
  }
  /** До «Принять»: процесс, который решили править первым, должен быть опубликован. */
  settled(fix: number) {
    for (const q of this.rows(fix).filter((x) => x.kind === 'process')) {
      if (!q.answer) throw new AppError(409, `Сначала решите, что делать с процессом ${q.process}`)
      if (q.answer !== 'scheme') continue
      const s = q.draft ? (this.db.prepare('SELECT status FROM scheme_versions WHERE id = ?').get(q.draft) as Row | undefined)?.status : null
      if (!s) throw new AppError(409, `Агент ещё не прислал черновик процесса ${q.process}`)
      if (s === 'draft') throw new AppError(409, `Сначала опубликуйте процесс ${q.process}: экран правим после него`)
      if (s === 'no') throw new AppError(409, `Черновик процесса ${q.process} отклонили. Выберите, что делать: прислать новый или оставить пометку`)
    }
  }
  /** Приняли: расхождение остаётся видно на самой схеме открытым обсуждением. */
  mark(me: User, r: Row) {
    for (const q of this.rows(r.id).filter((x) => x.kind === 'process' && x.answer === 'mark' && !x.mark)) {
      const s = this.fixes.processes.has(q.process)
      if (!s) continue
      const node = s.sheets.some((x) => x.nodes.some((n) => n.id === q.node)) ? q.node : undefined
      const n = this.talks.add(me, { process: q.process, ...(node ? { node } : {}) }, { text: `Процесс не соответствует ${r.screen_id ? `экрану №${r.screen_id}` : 'экранам'}: ${q.text}\nКак поправить процесс: ${q.suggest}\nЭкран уже изменили, правка З-${r.id}.`, mark: { kind: 'fix' } })
      this.set(q.id, { mark: n.note_id })
    }
  }
  /** Вернули как было: расхождения больше нет, пометку закрываем. */
  unmark(me: User, fix: number) {
    for (const q of this.rows(fix).filter((x) => x.mark)) {
      this.shut(me, q.mark)
      // у соседнего экрана ссылка на обсуждение остаётся: видно, чем кончилось
      if (q.kind === 'process') this.set(q.id, { mark: null })
    }
  }
  /** Где экран расходится с процессом прямо сейчас: пометка на схеме ещё открыта. */
  off(screen: string) {
    return (this.db.prepare('SELECT q.process, q.step, q.text, q.mark note_id FROM fix_questions q JOIN fixes f ON f.id = q.fix_id JOIN notes n ON n.id = q.mark WHERE q.process IS NOT NULL AND f.screen_id = ? AND n.resolved_at IS NULL ORDER BY q.id').all(screen) as Row[]).map((x) => ({ ...x, path: this.core.schemeLink(x.note_id)?.path ?? null }))
  }
}
