import type { Fixes } from './fixes.ts'
import { cleanSpec, diffSpec, emptySpec, LISTS } from './spec.ts'
import { AppError, isScreen, SPEC_KEYS, type Spec, type User } from './types.ts'

type Row = Record<string, any>
/** Присланные поля ТЗ: как было у агента перед глазами и как станет. */
type Part = Partial<Spec> & { skip?: boolean }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** ТЗ в быстрой правке: меняется вместе с экраном. До «Принять» лежит отдельно, потом становится предложением. */
export class FixSpecs {
  fixes: Fixes
  constructor(fixes: Fixes) { this.fixes = fixes }
  private get core() { return this.fixes.core }
  private get db() { return this.core.db }
  private rows(fix: number) { return (this.db.prepare('SELECT * FROM fix_specs WHERE fix_id = ? ORDER BY rowid').all(fix) as Row[]).map((r) => ({ screen: r.screen_id as string, was: JSON.parse(r.was) as Part, next: JSON.parse(r.next) as Part })) }
  /** Редакция, с которой работаем: последняя, если её не отклонили. */
  private now(screen: string) {
    const last = this.core.latest(screen), e = last && last.status !== 'rejected' ? last : this.core.editionsNow(screen).actual
    return { n: last?.n ?? 0, spec: { ...emptySpec(), ...e?.spec }, skip: !!e?.skip }
  }
  /** ТЗ экранов правки для агента, вместе с тем, что он уже прислал. */
  read(r: Row) {
    const sent = new Map(this.rows(r.id).map((x) => [x.screen, x.next]))
    return Object.fromEntries(this.fixes.scope(r).filter(isScreen).map((id) => { const { spec, skip } = this.now(id), { skip: s = skip, ...more } = sent.get(id) ?? {}; return [id, { ...spec, ...more, do_not_build: s }] }))
  }
  /** Проверяем до сборки: забытое ТЗ и ошибки в нём агент узнаёт сразу. null: в этом круге уже решили. */
  check(r: Row, v: unknown): [string, Part][] | null {
    if (v === undefined) {
      if (this.db.prepare("SELECT 1 FROM fix_events WHERE fix_id = ? AND round = ? AND kind = 'spec'").get(r.id, this.fixes.round(r.id))) return null
      throw new AppError(400, 'Передайте spec: что меняется в ТЗ вместе с экраном, { "номер экрана": { "rules": ["весь список"] } }. Прочитать ТЗ: GET /spec. ТЗ уже подходит: spec: {}')
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new AppError(400, 'spec: { "номер экрана": { "rules": ["весь список"] } } или {}')
    const ok = this.fixes.scope(r).filter(isScreen)
    return Object.entries(v as Row).map(([id, x]) => {
      if (!ok.includes(id)) throw new AppError(403, `spec «${id.slice(0, 20)}»: можно менять ТЗ только у ${ok.map((s) => `№${s}`).join(', ')}. Правка задевает другой экран: предложите, POST /screen`)
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw new AppError(400, `spec «${id}»: поля goal, screen, rules, access, accept, ask`)
      const { do_not_build: skip, ...rest } = x as Row
      if (skip !== undefined && typeof skip !== 'boolean') throw new AppError(400, 'do_not_build: true или false')
      return [id, { ...cleanSpec(rest), ...(skip === undefined ? {} : { skip }) }]
    })
  }
  /** Вариант собрался: запоминаем ТЗ. Поля из прошлого варианта остаются, если их не прислали снова. */
  save(r: Row, list: [string, Part][] | null) {
    if (!list) return
    const old = new Map(this.rows(r.id).map((x) => [x.screen, x.next]))
    for (const [id, p] of list) {
      const cur = this.now(id), all: Row = { ...cur.spec, skip: cur.skip }, next = Object.fromEntries(Object.entries({ ...old.get(id), ...p }).filter(([k, x]) => !same(x, all[k]))), was = Object.fromEntries(Object.keys(next).map((k) => [k, all[k]]))
      this.forget(r.id, id)
      if (Object.keys(next).length) this.db.prepare('INSERT INTO fix_specs(fix_id, screen_id, was, next) VALUES (?,?,?,?)').run(r.id, id, JSON.stringify(was), JSON.stringify(next))
    }
    const now = this.rows(r.id).map((x) => `№${x.screen}`)
    this.fixes.event(r.id, { kind: 'spec', title: now.length ? 'Поправил ТЗ вместе с экраном' : 'Сверил ТЗ: менять не нужно', text: now.join(', '), own: true })
  }
  forget(fix: number, screen: string) { this.db.prepare('DELETE FROM fix_specs WHERE fix_id = ? AND screen_id = ?').run(fix, screen) }
  /** Для страницы правки. null: агент про ТЗ ещё не говорил, так было у прежних правок. */
  view(fix: number) {
    if (!this.db.prepare("SELECT 1 FROM fix_events WHERE fix_id = ? AND kind = 'spec'").get(fix)) return null
    return this.rows(fix).map((x) => { const full = (p: Part) => { const { skip: _, ...s } = p; return { ...emptySpec(), ...s } }; return { screen: x.screen, skip: x.next.skip ?? null, changes: diffSpec(full(x.was), full(x.next)) } })
  }
  /** Приняли или вернули: предложение поверх нынешнего ТЗ. Чужие свежие пункты не теряются. */
  apply(me: User, r: Row, why: string, back = false) {
    const by = this.core.users.get(`agent-${r.author}`) ?? me, out: string[] = []
    for (const x of this.rows(r.id)) {
      const cur = this.now(x.screen), from = (back ? x.next : x.was) as Row, to = (back ? x.was : x.next) as Row, spec: Row = {}
      for (const k of SPEC_KEYS) {
        if (!(k in to)) continue
        const now = cur.spec[k]
        if (same(now, from[k])) spec[k] = to[k]
        else if (LISTS.has(k)) spec[k] = [...(now as string[]).filter((s) => !from[k].includes(s) || to[k].includes(s)), ...to[k].filter((s: string) => !from[k].includes(s))]
        // возврат чужой новый текст не затирает
        else if (!same(now, to[k]) && !back) throw new AppError(409, `ТЗ экрана №${x.screen} с тех пор меняли в этом же месте. Попросите агента прислать вариант заново`)
      }
      const skip = to.skip !== undefined && cur.skip === from.skip ? { skip: to.skip as boolean } : {}
      const made = this.core.proposeIn(by, x.screen, { base_n: cur.n, spec, ...skip, why })
      if (!('unchanged' in made)) out.push(x.screen)
    }
    return out
  }
}
