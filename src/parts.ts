import type { Core } from './core.ts'
import { can, must } from './roles.ts'
import type { Talks } from './talks.ts'
import { AppError, isScreen, type User } from './types.ts'
import { body, json, type Route, text } from './web.ts'

type Row = Record<string, any>
export type PartState = 'on' | 'later' | 'off'
const STATES: PartState[] = ['on', 'later', 'off'], WORD = { on: 'включена', later: 'позже', off: 'скрыта' }

/** Состав прототипа: части, которые человек собрал сам, и три состояния каждой. По умолчанию видно всё. */
export class Parts {
  core: Core
  talks: Talks
  site: string
  constructor(core: Core, talks: Talks, site: string) { this.core = core; this.talks = talks; this.site = site }
  private get db() { return this.core.db }
  private rows() { return (this.db.prepare('SELECT * FROM parts ORDER BY sort, id').all() as Row[]).map((r) => ({ id: r.id as number, title: r.title as string, about: r.about as string, screens: JSON.parse(r.screens) as string[], blocks: JSON.parse(r.blocks) as string[], state: r.state as PartState })) }
  private sets() { return (this.db.prepare('SELECT * FROM part_sets ORDER BY id DESC LIMIT 30').all() as Row[]).map((r) => ({ id: r.id as number, title: r.title as string, states: JSON.parse(r.states) as Record<string, PartState>, state: r.state as 'wait' | 'taken' | 'back' | 'no', note_id: r.note_id as number | null, by: r.by as string, at: r.at as string, done_by: r.done_by as string | null })) }
  private clean(v: unknown): Record<string, PartState> {
    const ids = new Set(this.rows().map((p) => String(p.id)))
    if (typeof v !== 'object' || !v || Array.isArray(v) || Object.entries(v).some(([k, s]) => !ids.has(k) || !STATES.includes(s as PartState))) throw new AppError(400, 'states: { номер части: on, later или off }')
    return v as Record<string, PartState>
  }
  view(me: User) {
    const parts = this.rows(), r = this.db.prepare('SELECT states FROM part_mine WHERE user_id = ?').get(me.id) as Row | undefined, mine = r ? (JSON.parse(r.states) as Record<string, PartState>) : {}
    const list = parts.map((p) => ({ ...p, mine: mine[p.id] ?? p.state })), own = list.some((p) => p.mine !== p.state), all = list.every((p) => p.mine === 'on')
    return { parts: list, own, now: !list.length ? undefined : all ? 'Всё' : own ? 'Мой состав' : 'Принятый состав', sets: this.sets(), may: can(me, 'fix') }
  }
  /** Переключил: меняется только свой просмотр. */
  mine(me: User, states: unknown) {
    const s = this.clean(states)
    if (!Object.keys(s).length) this.db.prepare('DELETE FROM part_mine WHERE user_id = ?').run(me.id)
    else this.db.prepare('INSERT INTO part_mine VALUES (?,?) ON CONFLICT DO UPDATE SET states = excluded.states').run(me.id, JSON.stringify(s))
    return this.view(me)
  }
  save(me: User, p: Row, id?: number) {
    must(me, 'fix')
    const old = id === undefined ? null : this.rows().find((x) => x.id === id)
    if (old === undefined) throw new AppError(404, 'Такой части нет')
    const title = p.title === undefined && old ? old.title : text(p.title, 'Название', 60), about = p.about === undefined ? (old?.about ?? '') : text(p.about, 'Пояснение', 300, false)
    const list = (v: unknown, was: string[]) => (v === undefined ? was : Array.isArray(v) && v.length <= 200 ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : (() => { throw new AppError(400, 'Списком, до 200') })())
    const screens = list(p.screens, old?.screens ?? []), blocks = list(p.blocks, old?.blocks ?? [])
    for (const s of screens) if (!isScreen(s) || !this.db.prepare('SELECT 1 FROM screens WHERE id = ?').get(s)) throw new AppError(400, `Экрана №${s} нет`)
    if (this.rows().some((x) => x.id !== id && x.title.toLowerCase() === title.toLowerCase())) throw new AppError(409, 'Часть с таким названием уже есть')
    const state = old || p.state === undefined ? 'on' : p.state
    if (!STATES.includes(state)) throw new AppError(400, 'state: on, later или off')
    return this.core.tx(() => {
      const r = old ? (this.db.prepare('UPDATE parts SET title = ?, about = ?, screens = ?, blocks = ? WHERE id = ?').run(title, about, JSON.stringify(screens), JSON.stringify(blocks), id!), id!) : Number(this.db.prepare('INSERT INTO parts(title, about, screens, blocks, state, sort) VALUES (?,?,?,?,?,(SELECT coalesce(max(sort), 0) + 1 FROM parts))').run(title, about, JSON.stringify(screens), JSON.stringify(blocks), state).lastInsertRowid)
      this.core.log(me, 'parts', null, { text: old ? `часть «${title}» изменена` : `новая часть «${title}»` })
      return { id: r }
    })
  }
  remove(me: User, id: number) {
    must(me, 'decide')
    return this.core.tx(() => { const p = this.rows().find((x) => x.id === id); if (!p) throw new AppError(404, 'Такой части нет'); this.db.prepare('DELETE FROM parts WHERE id = ?').run(id); this.core.log(me, 'parts', null, { text: `часть «${p.title}» убрана, экраны остались` }); return { ok: true } })
  }
  /** Предложить состав: появляется обсуждение со ссылкой, по ней прототип открывается в этом виде. */
  offer(me: User, p: Row) {
    const parts = this.rows(), s = this.clean(p.states), title = text(p.title, 'Название состава', 80), full = Object.fromEntries(parts.map((x) => [x.id, s[x.id] ?? x.state]))
    const diff = parts.filter((x) => full[x.id] !== x.state)
    if (!diff.length) throw new AppError(400, 'Такой состав уже действует')
    const id = Number(this.db.prepare("INSERT INTO part_sets(title, states, state, by, at) VALUES (?,?,'wait',?,?)").run(title, JSON.stringify(full), me.id, this.core.now()).lastInsertRowid)
    const n = this.talks.free(me, { text: `Предлагаю состав «${title}»: ${diff.map((x) => `${x.title} ${WORD[full[x.id] as PartState]}`).join(', ')}.\nПосмотреть: ${this.site}/#/app?set=${id}` })
    this.db.prepare('UPDATE part_sets SET note_id = ? WHERE id = ?').run(n.note_id, id)
    return { id, note_id: n.note_id }
  }
  decide(me: User, id: number, what: unknown) {
    must(me, 'decide')
    const s = this.db.prepare('SELECT * FROM part_sets WHERE id = ?').get(id) as Row | undefined
    if (!s) throw new AppError(404, 'Такого состава нет')
    const now = Object.fromEntries(this.rows().map((p) => [p.id, p.state])), put = (x: Record<string, PartState>) => { for (const [k, v] of Object.entries(x)) this.db.prepare('UPDATE parts SET state = ? WHERE id = ?').run(v, Number(k)) }
    return this.core.tx(() => {
      if (what === 'take') { if (s.state === 'taken') throw new AppError(409, 'Этот состав уже принят'); put(JSON.parse(s.states)); this.db.prepare("UPDATE part_sets SET state = 'taken', was = ?, done_by = ? WHERE id = ?").run(JSON.stringify(now), me.id, id); this.db.prepare('DELETE FROM part_mine WHERE user_id = ?').run(me.id) }
      else if (what === 'back') { if (s.state !== 'taken') throw new AppError(409, 'Вернуть можно принятый состав'); put(JSON.parse(s.was)); this.db.prepare("UPDATE part_sets SET state = 'back', done_by = ? WHERE id = ?").run(me.id, id) }
      else if (what === 'no') this.db.prepare("UPDATE part_sets SET state = 'no', done_by = ? WHERE id = ? AND state = 'wait'").run(me.id, id)
      else throw new AppError(400, 'do: take, back или no')
      this.core.log(me, 'parts', null, { text: `состав «${s.title}» ${{ take: 'принят', back: 'вернули как было', no: 'не подошёл' }[what as string]}` })
      return { ok: true }
    })
  }
}
export const partRoutes = (parts: Parts): Route => async ({ key, p, me, req, res }) => {
  const say = (v: unknown, s = 200) => { json(res, s, v); return true }
  if (key === 'GET /parts') return say(parts.view(me))
  if (key === 'PUT /parts/mine') return say(parts.mine(me, (await body(req)).states))
  if (key === 'POST /parts') return say(parts.save(me, await body(req)), 201)
  if (key === 'POST /parts/sets') return say(parts.offer(me, await body(req)), 201)
  let m = p.match(/^\/parts\/sets\/(\d+)$/)
  if (m && req.method === 'POST') return say(parts.decide(me, Number(m[1]), (await body(req)).do))
  m = p.match(/^\/parts\/(\d+)$/)
  if (m && req.method === 'PATCH') return say(parts.save(me, await body(req), Number(m[1])))
  if (m && req.method === 'DELETE') return say(parts.remove(me, Number(m[1])))
}
