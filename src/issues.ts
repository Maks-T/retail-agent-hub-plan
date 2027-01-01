import type { Core } from './core.ts'
import { AppError, type FileRef, type User } from './types.ts'

type Row = Record<string, any>
/** new: ещё не разобрано, bug: сломано, change: хочется иначе, idea: на будущее. */
export const ISSUE_TYPES = { new: 'Не разобрано', bug: 'Ошибка', change: 'Изменение', idea: 'Идея' } as const
/** Состояния замечания. spec: перенесено в предложение к ТЗ. */
export const ISSUE_STATES = { new: 'Новое', doing: 'В работе', check: 'Проверить', done: 'Закрыто', spec: 'В ТЗ', dropped: 'Не делаем' } as const
export type IssueType = keyof typeof ISSUE_TYPES
export type IssueState = keyof typeof ISSUE_STATES
const CLOSED = ['done', 'spec', 'dropped']
export type IssuePatch = { type?: string; state?: string; urgent?: boolean; doer?: string | null; screen_id?: string; comment?: string }

/** Замечания к работающему приложению. Каждое замечание: ветка обсуждения экрана с видом и состоянием. */
export class Issues {
  core: Core
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private row(id: number) {
    const n = this.db.prepare('SELECT * FROM notes WHERE id = ? AND issue IS NOT NULL').get(id) as Row | undefined
    if (!n) throw new AppError(404, `Замечания ${id} нет`)
    return n
  }
  /** Закрывает тот, кто сообщил (или хозяин агента), либо заказчик. Разработчик сам себе работу не принимает. */
  private closer(me: User, author: string) {
    return me.human && (author === me.id || author === `agent-${me.id}` || (me.canVote && !me.canDev))
  }
  private can(me: User, n: Row) {
    const closed = CLOSED.includes(n.state)
    return {
      sort: me.canDev && !closed,
      move: !closed && (me.canDev || n.author === me.id || (me.human && n.author === `agent-${me.id}`)),
      start: me.canDev && n.issue === 'bug' && n.state === 'new',
      ready: me.canDev && n.state === 'doing',
      drop: me.human && me.canDev && !closed,
      close: this.closer(me, n.author) && n.state === 'check',
      back: (me.canVote || (me.human && n.author === me.id)) && (n.state === 'check' || n.state === 'done'),
      reopen: me.canVote && n.state === 'dropped',
      spec: n.issue === 'change' && !closed,
    }
  }

  list(me: User, f: { type?: string; state?: string; screen?: string } = {}) {
    const titles = new Map((this.db.prepare('SELECT id, title FROM screens').all() as Row[]).map((s) => [s.id, s.title as string]))
    const kids = Map.groupBy(this.db.prepare('SELECT parent_id, author, at FROM notes WHERE parent_id IS NOT NULL ORDER BY id').all() as Row[], (r) => r.parent_id)
    return (this.db.prepare('SELECT * FROM notes WHERE issue IS NOT NULL ORDER BY id DESC').all() as Row[])
      .filter((n) => (!f.type || n.issue === f.type) && (!f.state || n.state === f.state || (f.state === 'open' && !CLOSED.includes(n.state))) && (!f.screen || n.screen_id === f.screen))
      .map((n) => {
        const k = kids.get(n.id) ?? []
        const can = this.can(me, n)
        return {
          id: n.id as number, screen_id: n.screen_id as string, title: titles.get(n.screen_id)!, text: n.text as string, files: JSON.parse(n.files) as FileRef[], author: n.author as string, at: n.at as string,
          type: n.issue as IssueType, state: n.state as IssueState, urgent: !!n.urgent, doer: n.doer as string | null, edition_n: n.ed_n as number | null, replies: k.length, last_at: (k.at(-1)?.at ?? n.at) as string,
          closed: CLOSED.includes(n.state), waits_me: me.human && ((n.issue === 'new' && !CLOSED.includes(n.state) && me.canDev) || can.close || (n.state === 'doing' && n.doer === me.id)), can,
        }
      })
  }

  /** Экран неизвестен: замечание ложится на карточку «общие», потом его переносят. */
  add(me: User, p: { screen_id?: string | null; text?: string; files?: string[]; urgent?: boolean }) {
    if (p.urgent !== undefined && typeof p.urgent !== 'boolean') throw new AppError(400, 'urgent: true или false')
    if (typeof p.text !== 'string' || !p.text.trim()) throw new AppError(400, 'Напишите хотя бы одной фразой, что не так')
    return this.core.tx(() => {
      const known = !!p.screen_id
      if (!known && !this.db.prepare("SELECT 1 FROM screens WHERE id = 'общие'").get()) throw new AppError(400, 'Укажите экран')
      const r = this.core.noteIn(me, known ? String(p.screen_id) : 'общие', p.text!, p.files ?? [], null, true)
      this.db.prepare("UPDATE notes SET issue = 'new', state = 'new', urgent = ? WHERE id = ?").run(p.urgent ? 1 : 0, r.note_id)
      const n = this.row(r.note_id)
      this.core.log(me, 'issue', n.screen_id, { note_id: n.id, text: n.text.slice(0, 200), files: JSON.parse(n.files).length, to: r.to.length ? r.to : undefined, urgent: p.urgent || undefined })
      return { issue_id: n.id as number, screen_id: n.screen_id as string, mentioned: r.mentioned }
    })
  }

  update(me: User, id: number, p: IssuePatch) {
    return this.core.tx(() => {
      const n = this.row(id)
      const can = this.can(me, n)
      const changes: string[] = []
      const say = p.comment === undefined ? '' : String(p.comment).trim()
      const set = (k: string, v: string | number | null) => { this.db.prepare(`UPDATE notes SET ${k} = ? WHERE id = ?`).run(v, id); n[k] = v }
      const no = (t: string): never => { throw new AppError(403, t) }
      const closed = CLOSED.includes(n.state)

      if (p.type !== undefined && p.type !== n.issue) {
        if (!Object.hasOwn(ISSUE_TYPES, p.type)) throw new AppError(400, `type: ${Object.keys(ISSUE_TYPES).join(', ')}`)
        if (!me.canDev) no('Вид замечания определяют архитектор, менеджер и их агенты')
        if (closed) throw new AppError(409, 'Замечание закрыто')
        changes.push(`${ISSUE_TYPES[n.issue as IssueType]} → ${ISSUE_TYPES[p.type as IssueType]}`)
        set('issue', p.type)
        // начатая работа относится только к ошибкам: изменение сначала согласуют
        if (p.type !== 'bug' && n.state !== 'new') set('state', 'new')
      }
      if (p.urgent !== undefined && p.urgent !== !!n.urgent) {
        if (typeof p.urgent !== 'boolean') throw new AppError(400, 'urgent: true или false')
        if (!me.canDev) no('Срочность меняют архитектор, менеджер и их агенты')
        set('urgent', p.urgent ? 1 : 0)
        changes.push(p.urgent ? 'срочно' : 'не срочно')
      }
      if (p.doer !== undefined && p.doer !== n.doer) {
        if (!me.canDev) no('Исполнителя назначают архитектор, менеджер и их агенты')
        if (p.doer !== null && !this.core.users.get(String(p.doer))?.canDev) throw new AppError(400, `Исполнитель: ${[...this.core.users.values()].filter((u) => u.canDev && !u.off).map((u) => u.id).join(', ')}`)
        set('doer', p.doer)
        changes.push(p.doer ? `исполнитель ${this.core.users.get(p.doer)!.name}` : 'исполнитель снят')
      }
      if (p.screen_id !== undefined && p.screen_id !== n.screen_id) {
        if (closed) throw new AppError(409, 'Замечание закрыто')
        if (!can.move) no('Перенести замечание может автор, архитектор, менеджер и их агенты')
        const to = this.db.prepare('SELECT id FROM screens WHERE id = ?').get(String(p.screen_id)) as Row | undefined
        if (!to) throw new AppError(404, `Экрана №${p.screen_id} нет`)
        const from = n.screen_id
        this.db.prepare('UPDATE notes SET screen_id = ? WHERE id = ? OR parent_id = ?').run(to.id, id, id)
        n.screen_id = to.id
        changes.push(`экран №${from} → №${to.id}`)
        // прежний экран тоже нужно переписать в хранилище
        this.core.log(me, 'issue_moved', from, { note_id: id, to: to.id })
      }
      if (p.state !== undefined && p.state !== n.state) this.move(me, n, p.state, say, set, changes)
      const reply = say ? this.core.noteIn(me, n.screen_id, say, [], id, true) : null
      if (!changes.length && !reply) return { unchanged: true }
      this.core.log(me, 'issue_set', n.screen_id, { note_id: id, text: n.text.slice(0, 200), changes, comment: say ? say.slice(0, 200) : undefined, to: reply?.to.length ? reply.to : undefined })
      return { ok: true, type: n.issue as IssueType, state: n.state as IssueState, screen_id: n.screen_id as string, changes }
    })
  }

  private move(me: User, n: Row, to: string, say: string, set: (k: string, v: string | number | null) => void, changes: string[]) {
    if (!Object.hasOwn(ISSUE_STATES, to)) throw new AppError(400, 'state: new, doing, check, done или dropped')
    if (to === 'spec') throw new AppError(400, 'В ТЗ замечание переходит само: предложите новую редакцию экрана и передайте issue_id')
    const can = this.can(me, n)
    const from = n.state as IssueState
    const need = (t: string) => { if (!say) throw new AppError(400, t) }
    if (to === 'doing' && (from === 'check' || from === 'done')) {
      if (!can.back) throw new AppError(403, 'Вернуть в работу могут только люди')
      need('Напишите, что осталось не так')
    } else if (to === 'doing') {
      if (!me.canDev) throw new AppError(403, 'В работу берут архитектор, менеджер и их агенты')
      if (n.issue === 'new') throw new AppError(409, 'Сначала решите, что это: ошибка, изменение или идея')
      if (n.issue !== 'bug') throw new AppError(409, 'Это не ошибка: сначала внесите в ТЗ и согласуйте')
      if (!can.start) throw new AppError(409, 'Замечание закрыто')
      if (!n.doer) set('doer', me.id)
    } else if (to === 'check') {
      if (!me.canDev) throw new AppError(403, 'Об исправлении сообщают архитектор, менеджер и их агенты')
      if (!can.ready) throw new AppError(409, 'На проверку отдают то, что было в работе')
    } else if (to === 'done') {
      if (from !== 'check') throw new AppError(409, 'Закрыть можно после исправления, когда состояние «Проверить»')
      if (!can.close) throw new AppError(403, 'Закрывает тот, кто сообщил, или заказчик: разработчик свою работу не принимает')
    } else if (to === 'dropped') {
      if (!can.drop) throw new AppError(CLOSED.includes(from) ? 409 : 403, CLOSED.includes(from) ? 'Замечание уже закрыто' : 'Отказаться от замечания могут архитектор и менеджер')
      need('Напишите, почему не делаем')
    } else if (to === 'new') {
      if (from !== 'dropped' && !(from === 'doing' && me.canDev)) throw new AppError(409, 'Вернуть в новые можно из «Не делаем» или «В работе»')
      if (from === 'dropped' && !can.reopen) throw new AppError(403, 'Открыть снова могут заказчик, менеджер и архитектор')
    }
    set('state', to)
    const shut = CLOSED.includes(to)
    set('resolved_at', shut ? this.core.now() : null)
    set('resolved_by', shut ? me.id : null)
    changes.push(`${ISSUE_STATES[from]} → ${ISSUE_STATES[to as IssueState]}`)
  }

  /** Предложение ТЗ по замечанию: вызывается внутри propose. */
  toSpec(me: User, id: unknown, screen: string, ed: number) {
    const n = this.row(Number(id))
    if (n.screen_id !== screen) throw new AppError(400, `Замечание ${n.id} относится к экрану №${n.screen_id}`)
    if (CLOSED.includes(n.state)) throw new AppError(409, `Замечание ${n.id} уже закрыто`)
    if (n.issue !== 'change') throw new AppError(409, 'В ТЗ переносят только замечания вида «Изменение»')
    this.db.prepare("UPDATE notes SET state = 'spec', ed_n = ?, resolved_at = ?, resolved_by = ? WHERE id = ?").run(ed, this.core.now(), me.id, n.id)
    this.core.log(me, 'issue_set', screen, { note_id: n.id, text: n.text.slice(0, 200), changes: [`${ISSUE_STATES[n.state as IssueState]} → В ТЗ, редакция ${ed}`] })
  }
  /** Предложение отклонили: замечание снова ждёт решения, иначе оно потеряется. */
  back(me: User, screen: string, ed: number) {
    for (const n of this.db.prepare("SELECT * FROM notes WHERE screen_id = ? AND state = 'spec' AND ed_n = ?").all(screen, ed) as Row[]) {
      this.db.prepare("UPDATE notes SET state = 'new', ed_n = NULL, resolved_at = NULL, resolved_by = NULL WHERE id = ?").run(n.id)
      this.core.log(me, 'issue_set', screen, { note_id: n.id, text: n.text.slice(0, 200), changes: ['В ТЗ → Новое: предложение отклонили'] })
    }
  }
}
