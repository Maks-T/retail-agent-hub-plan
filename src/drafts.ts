import type { Core } from './core.ts'
import { cleanSpec, emptySpec } from './spec.ts'
import { AppError, SPEC_KEYS, isGuest, type Spec, type User } from './types.ts'

type Row = Record<string, any>
export type Draft = { draft_id: number; screen_id: string; title: string; user_id: string; at: string; wish: string; fields: Spec; status: 'waiting' | 'filled'; spec: Partial<Spec>; why: string; note: string; agent: string | null; filled_at: string | null }

/**
 * Человек просит агента заполнить форму. Ответ попадает только в эту форму: редакции, голоса и журнал не меняются,
 * пока человек сам не нажмёт «Предложить». В хранилище черновики не пишутся.
 */
export class Drafts {
  core: Core
  onChange: (d: { draft_id: number; screen_id: string; user_id: string; status: string }) => void = () => {}
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private view(r: Row | undefined): Draft | null {
    if (!r) return null
    const { id, ...x } = r
    return { draft_id: id, ...x, title: (this.db.prepare('SELECT title FROM screens WHERE id = ?').get(r.screen_id) as Row).title, fields: JSON.parse(r.fields), spec: JSON.parse(r.spec) } as unknown as Draft
  }
  private row(id: number) {
    const r = this.db.prepare('SELECT * FROM drafts WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new AppError(404, `Просьбы ${id} уже нет: человек отменил её или предложил ТЗ сам`)
    return r
  }

  ask(me: User, p: { screen_id?: unknown; wish?: unknown; fields?: unknown }) {
    if (!me.human || isGuest(me)) throw new AppError(403, 'Просить агента заполнить ТЗ могут заказчик, менеджер и архитектор')
    const s = this.db.prepare('SELECT id FROM screens WHERE id = ?').get(String(p.screen_id ?? '')) as Row | undefined
    if (!s) throw new AppError(404, `Экрана №${p.screen_id} нет`)
    const wish = String(p.wish ?? '').trim()
    if (wish.length > 2000) throw new AppError(400, 'Пожелание: не больше 2000 знаков')
    const fields = { ...emptySpec(), ...cleanSpec(p.fields) }
    const old = this.mine(me, s.id)
    this.db.prepare('DELETE FROM drafts WHERE (screen_id = ? AND user_id = ?) OR at < ?').run(s.id, me.id, new Date(Date.parse(this.core.now()) - 7 * 86_400_000).toISOString())
    const id = Number(this.db.prepare("INSERT INTO drafts(screen_id, user_id, at, wish, fields, status, spec, why, note) VALUES (?,?,?,?,?,'waiting','{}','','')").run(s.id, me.id, this.core.now(), wish, JSON.stringify(fields)).lastInsertRowid)
    if (old) this.onChange({ draft_id: old.draft_id, screen_id: s.id, user_id: me.id, status: 'gone' })
    return this.view(this.row(id))!
  }
  mine(me: User, screen: string) {
    return this.view(this.db.prepare('SELECT * FROM drafts WHERE screen_id = ? AND user_id = ? ORDER BY id DESC').get(screen, me.id) as Row | undefined)
  }
  /** Агенту: сначала просьбы его человека. */
  list(me: User, id?: number) {
    if (id !== undefined) return [this.view(this.row(id))!]
    const own = me.human ? me.id : me.id.replace(/^agent-/, '')
    const all = (this.db.prepare("SELECT * FROM drafts WHERE status = 'waiting' ORDER BY id").all() as Row[]).map((r) => this.view(r)!)
    return me.human ? all.filter((d) => d.user_id === own) : all.sort((a, b) => Number(b.user_id === own) - Number(a.user_id === own))
  }
  fill(me: User, id: number, p: { spec?: unknown; why?: unknown; note?: unknown }) {
    if (me.human || isGuest(me)) throw new AppError(403, 'Черновик заполняет агент')
    const r = this.row(id)
    const spec = cleanSpec(p.spec)
    if (!SPEC_KEYS.some((k) => k in spec)) throw new AppError(400, 'Пришлите хотя бы одно поле ТЗ')
    const why = String(p.why ?? '').trim()
    const note = String(p.note ?? '').trim()
    if (why.length > 2000 || note.length > 2000) throw new AppError(400, 'why и note: не больше 2000 знаков')
    this.db.prepare("UPDATE drafts SET status = 'filled', spec = ?, why = ?, note = ?, agent = ?, filled_at = ? WHERE id = ?").run(JSON.stringify(spec), why, note, me.id, this.core.now(), id)
    this.onChange({ draft_id: id, screen_id: r.screen_id, user_id: r.user_id, status: 'filled' })
    return { ok: true, screen_id: r.screen_id as string, saved_to_spec: false }
  }
  drop(me: User, id: number) {
    const r = this.row(id)
    if (r.user_id !== me.id) throw new AppError(403, 'Это просьба другого человека')
    this.db.prepare('DELETE FROM drafts WHERE id = ?').run(id)
    return { ok: true }
  }
  /** Человек предложил ТЗ: просьба выполнена. */
  done(me: User, screen: string) {
    this.db.prepare('DELETE FROM drafts WHERE screen_id = ? AND user_id = ?').run(screen, me.id)
  }
}
