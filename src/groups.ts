import { readFileSync } from 'node:fs'
import type { Core } from './core.ts'
import { isScreen, AppError, isGuest, KIT, type User } from './types.ts'

type Row = Record<string, any>
export type GroupView = { id: number; title: string; parent_id: number | null; x: number | null; y: number | null; screens: string[] }

/** Черновая раскладка по группам. Предлагается кнопкой, пока на схеме нет ни одной группы. */
const DRAFT = JSON.parse(readFileSync(new URL('./groups.json', import.meta.url), 'utf8')) as Record<string, string[]>
class DryRun extends Error {}
const low = (s: string) => s.toLocaleLowerCase('ru')
const STATE = { accepted: 'согласован', changing: 'согласован, есть новое предложение', proposed: 'ждёт согласования', empty: 'нет ТЗ' }

/**
 * Схема: группы экранов и места карточек на ней. С разделами карты, ТЗ и голосами не связана.
 * Экран входит в одну группу, группу можно вложить в другую на один уровень.
 */
export class Groups {
  core: Core
  /** Карточки передвинули: в ленту это не пишем, только обновляем открытые схемы и хаб. */
  onPlace: (by: string) => void = () => {}
  constructor(core: Core) {
    this.core = core
  }
  private get db() {
    return this.core.db
  }
  private screens() {
    return this.db.prepare('SELECT id, title FROM screens ORDER BY sort, id').all().filter((s: any) => s.id !== KIT && isScreen(s.id)) as Row[]
  }
  private draft() {
    const have = new Set(this.screens().map((s) => s.id))
    return Object.entries(DRAFT).map(([title, ids]) => ({ title, ids: ids.filter((id) => have.has(id)) })).filter((g) => g.ids.length)
  }

  view() {
    const at = this.db.prepare('SELECT p.* FROM flow_places p JOIN screens s ON s.id = p.screen_id ORDER BY s.sort, s.id').all() as Row[]
    const groups = (this.db.prepare('SELECT * FROM flow_groups ORDER BY sort, id').all() as Row[]).map((g) => ({
      id: g.id, title: g.title, parent_id: g.parent_id, x: g.x, y: g.y, screens: at.filter((p) => p.group_id === g.id).map((p) => p.screen_id),
    })) as GroupView[]
    const draft = groups.length ? [] : this.draft()
    return {
      groups,
      places: Object.fromEntries(at.filter((p) => p.x !== null).map((p) => [p.screen_id, [p.x, p.y]])) as Record<string, [number, number]>,
      near: Object.fromEntries((this.db.prepare('SELECT * FROM flow_near').all() as Row[]).map((p) => [p.key, [p.x, p.y]])) as Record<string, [number, number]>,
      links: this.core.links.list(),
      draft: draft.length ? { groups: draft.length, screens: draft.reduce((n, g) => n + g.ids.length, 0) } : null,
    }
  }
  dump() {
    return { groups: this.db.prepare('SELECT * FROM flow_groups ORDER BY id').all() as Row[], places: this.db.prepare('SELECT * FROM flow_places ORDER BY screen_id').all() as Row[], near: this.db.prepare('SELECT * FROM flow_near ORDER BY key').all() as Row[] }
  }
  forget(id: string) {
    this.db.prepare('DELETE FROM flow_places WHERE screen_id = ?').run(id)
  }

  private group(id: unknown): Row {
    const g = this.db.prepare('SELECT * FROM flow_groups WHERE id = ?').get(Number(id)) as Row | undefined
    if (!g) throw new AppError(404, `Группы ${id} уже нет, обновите схему`)
    return g
  }
  private title(v: unknown, except?: number) {
    const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
    if (!s || s.length > 60) throw new AppError(400, 'Название группы: от 1 до 60 знаков')
    if ((this.db.prepare('SELECT id, title FROM flow_groups').all() as Row[]).some((g) => g.id !== except && low(g.title) === low(s))) throw new AppError(409, `Группа «${s}» уже есть`)
    return s
  }
  private parent(v: unknown, self?: number): number | null {
    if (v === null || v === undefined) return null
    const p = this.group(v)
    if (p.id === self) throw new AppError(400, 'Группу нельзя вложить саму в себя')
    if (p.parent_id !== null) throw new AppError(400, `«${p.title}» уже лежит в другой группе, глубже вкладывать нельзя`)
    if (self !== undefined && this.db.prepare('SELECT 1 FROM flow_groups WHERE parent_id = ?').get(self)) throw new AppError(400, 'В этой группе есть свои группы, поэтому вложить её нельзя')
    return p.id
  }
  /** Переносит экраны, возвращает только тех, кто сменил группу. */
  private put(ids: unknown, to: number | null): string[] {
    if (!Array.isArray(ids) || !ids.length) throw new AppError(400, 'screens: список номеров экранов')
    const have = new Map(this.screens().map((s) => [low(s.id), s.id as string]))
    const moved: string[] = []
    for (const raw of new Set(ids.map((x) => low(String(x).trim().replace(/^№\s*/, ''))))) {
      const id = have.get(raw)
      if (!id) throw new AppError(404, `Экрана №${raw} нет`)
      const now = (this.db.prepare('SELECT group_id FROM flow_places WHERE screen_id = ?').get(id) as Row | undefined)?.group_id ?? null
      if (now === to) continue
      this.forget(id)
      if (to !== null) this.db.prepare('INSERT INTO flow_places(screen_id, group_id) VALUES (?, ?)').run(id, to)
      moved.push(id)
    }
    return moved
  }

  /** Правки групп: все или ни одной. */
  update(me: User, ops: unknown, dry = false) {
    if (isGuest(me)) throw new AppError(403, 'Схему меняют Виталий, Андрей, Максим и их агенты')
    if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw new AppError(400, 'ops: от 1 до 200 правок')
    const changes: string[] = []
    const ids: (number | null)[] = []
    const nums = (x: string[]) => x.map((id) => `№${id}`).join(', ')
    const add = (title: string, parent: number | null) => {
      const sort = ((this.db.prepare('SELECT max(sort) m FROM flow_groups').get() as Row).m ?? 0) + 1
      return Number(this.db.prepare('INSERT INTO flow_groups(title, parent_id, sort, author, at) VALUES (?,?,?,?,?)').run(title, parent, sort, me.id, this.core.now()).lastInsertRowid)
    }
    const one = (o: Row): number | null => {
      if (typeof o !== 'object' || !o) throw new AppError(400, 'нужен объект')
      if (o.op === 'draft') {
        if (this.db.prepare('SELECT 1 FROM flow_groups').get()) throw new AppError(409, 'Группы уже созданы')
        const list = this.draft()
        if (!list.length) throw new AppError(400, 'Готовой раскладки для этих экранов нет')
        for (const g of list) this.put(g.ids, add(this.title(g.title), null))
        changes.push(`экраны разложены по группам: ${list.map((g) => `«${g.title}» ${g.ids.length}`).join(', ')}`)
        return null
      }
      if (o.op === 'add') {
        const title = this.title(o.title), parent = this.parent(o.parent_id)
        const id = add(title, parent)
        const moved = o.screens?.length ? this.put(o.screens, id) : []
        const kids = Array.isArray(o.groups) ? o.groups.map((x: unknown) => this.group(x)) : []
        for (const k of kids) {
          this.parent(id, k.id)
          this.db.prepare('UPDATE flow_groups SET parent_id = ?, x = NULL, y = NULL WHERE id = ?').run(id, k.id)
        }
        if (kids.length) moved.push(...kids.map((k) => k.title as string))
        changes.push(`новая группа «${title}»${parent ? ` в группе «${this.group(parent).title}»` : ''}${moved.length ? `: ${moved.map((x) => (isScreen(x) && !kids.some((k) => k.title === x) ? `№${x}` : `«${x}»`)).join(', ')}` : ''}`)
        return id
      }
      if (o.op === 'move') {
        const to = o.group_id === null ? null : this.group(o.group_id)
        const moved = this.put(o.screens, to?.id ?? null)
        if (moved.length) changes.push(`${nums(moved)}: ${to ? `в группу «${to.title}»` : 'без группы'}`)
        return to?.id ?? null
      }
      const g = this.group(o.group_id)
      if (o.op === 'delete') {
        // экраны не пропадают: переходят в группу выше или остаются без группы
        if (g.parent_id === null) this.db.prepare('DELETE FROM flow_places WHERE group_id = ?').run(g.id)
        else this.db.prepare('UPDATE flow_places SET group_id = ?, x = NULL, y = NULL WHERE group_id = ?').run(g.parent_id, g.id)
        this.db.prepare('UPDATE flow_groups SET parent_id = NULL, x = NULL, y = NULL WHERE parent_id = ?').run(g.id)
        this.db.prepare('DELETE FROM flow_near WHERE group_id = ? OR near_id = ?').run(g.id, g.id)
        this.db.prepare('DELETE FROM flow_groups WHERE id = ?').run(g.id)
        changes.push(`удалена группа «${g.title}»`)
        return null
      }
      if (o.op !== 'set') throw new AppError(400, 'op: add, set, move или delete')
      const title = o.title === undefined ? g.title : this.title(o.title, g.id)
      const parent = o.parent_id === undefined ? g.parent_id : this.parent(o.parent_id, g.id)
      if (title !== g.title) changes.push(`«${g.title}» теперь «${title}»`)
      if (parent !== g.parent_id) {
        this.db.prepare('UPDATE flow_groups SET x = NULL, y = NULL WHERE id = ?').run(g.id)
        changes.push(parent ? `«${title}» вложена в «${this.group(parent).title}»` : `«${title}» вынесена на общую схему`)
      }
      this.db.prepare('UPDATE flow_groups SET title = ?, parent_id = ? WHERE id = ?').run(title, parent, g.id)
      return g.id
    }
    try {
      this.core.tx(() => {
        ops.forEach((o, i) => {
          try { ids.push(one(o)) } catch (e) { throw e instanceof AppError && ops.length > 1 ? new AppError(e.status, `Правка ${i + 1}: ${e.message}`) : e }
        })
        if (dry) throw new DryRun()
        if (changes.length) this.core.log(me, 'groups', null, { changes: changes.slice(0, 20), total: changes.length })
      })
    } catch (e) {
      if (!(e instanceof DryRun)) throw e
    }
    return { saved: !dry && changes.length > 0, changes, ...(dry ? {} : { group_ids: ids }) }
  }

  /** Пустой экран для действия, которому некуда вести: создаёт его, соединяет и кладёт в ту же группу. */
  stub(me: User, link: unknown, title: unknown, at?: unknown) {
    if (isGuest(me)) throw new AppError(403, 'Экраны добавляют Виталий, Андрей, Максим и их агенты')
    return this.core.tx(() => {
      // вместо номера связи можно прислать { from, action }: действие добавится сразу вместе с экраном
      if (typeof link === 'object' && link) link = this.core.links.update(me, [{ op: 'add', from: (link as Row).from, action: (link as Row).action, to: null }]).link_ids![0]
      const l = this.db.prepare('SELECT l.*, s.grp, s.title FROM links l JOIN screens s ON s.id = l.from_id WHERE l.id = ?').get(Number(link)) as Row | undefined
      if (!l) throw new AppError(404, 'Этой связи уже нет, обновите схему')
      if (l.to_id) throw new AppError(409, `Экран уже указан: №${l.to_id}`)
      const from = `№${l.from_id} «${l.title}», действие «${l.action}»`
      const { id } = this.core.createScreen(me, { title: title as string, group: l.grp, spec: { ask: [`Что должно быть на экране? Он открывается с ${from}`] }, why: `Пустой экран создан со схемы: ${from}` })
      this.core.links.update(me, [{ op: 'set', link_id: l.id, to: id, no_screen: false }])
      const g = this.db.prepare('SELECT group_id FROM flow_places WHERE screen_id = ?').get(l.from_id) as Row | undefined
      if (g) this.put([id], g.group_id)
      // at = { x, y, spots }: место нового экрана и места остальных карточек этого полотна
      if (g && at && typeof at === 'object') { const a = at as Row; this.place(me, g.group_id, { ...(a.spots as Row), [id]: [a.x, a.y] }) }
      return { id }
    })
  }

  /** Места карточек: at[ключ] = [x, y], ключ «g12» для группы и номер для экрана. at = null: расставить заново. */
  place(me: User, scope: unknown, at: unknown) {
    if (isGuest(me)) throw new AppError(403, 'Схему меняют Виталий, Андрей, Максим и их агенты')
    const g = scope === null ? null : (this.group(scope).id as number)
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 50_000
    this.core.tx(() => {
      if (at === null) {
        this.db.prepare('UPDATE flow_groups SET x = NULL, y = NULL WHERE parent_id IS ?').run(g)
        if (g !== null) this.db.prepare('UPDATE flow_places SET x = NULL, y = NULL WHERE group_id = ?').run(g)
        if (g !== null) this.db.prepare('DELETE FROM flow_near WHERE group_id = ?').run(g)
        return
      }
      if (typeof at !== 'object' || at === undefined || Array.isArray(at)) throw new AppError(400, 'at: места карточек')
      for (const [k, p] of Object.entries(at as Row)) {
        if (!Array.isArray(p) || p.length !== 2 || !p.every(num)) throw new AppError(400, 'at: нужны числа x и y')
        const [x, y] = p.map(Math.round)
        // карточку могли тем временем унести в другую группу: её пропускаем
        if (/^g\d+$/.test(k)) this.db.prepare('UPDATE flow_groups SET x = ?, y = ? WHERE id = ? AND parent_id IS ?').run(x, y, Number(k.slice(1)), g)
        else if (/^[<>]\d+$/.test(k)) {
          const near = Number(k.slice(1))
          if (g !== null && this.db.prepare('SELECT 1 FROM flow_groups WHERE id = ?').get(near)) this.db.prepare('INSERT INTO flow_near(key, group_id, near_id, x, y) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET x = excluded.x, y = excluded.y').run(`${g}${k}`, g, near, x, y)
        }
        else if (g !== null) this.db.prepare('UPDATE flow_places SET x = ?, y = ? WHERE screen_id = ? AND group_id = ?').run(x, y, k, g)
      }
    })
    this.onPlace(me.id)
    return { ok: true }
  }

  /** Схема короткими строками для агентов: вся, одна группа, вокруг экрана или путь между двумя. */
  text(q: { group?: string; around?: string; depth?: number; from?: string; to?: string; all?: boolean }) {
    const v = this.view()
    const info = new Map(this.core.listScreens().map((s) => [s.id, s]))
    const idOf = (raw: string) => {
      const id = low(raw.trim().replace(/^№\s*/, ''))
      if (!info.has(id) || !isScreen(id)) throw new AppError(404, `Экрана №${raw} нет`)
      return id
    }
    const gOf = new Map(v.groups.flatMap((g) => g.screens.map((s) => [s, g] as const)))
    const top = (id: string) => { const g = gOf.get(id); return g ? (g.parent_id ? v.groups.find((x) => x.id === g.parent_id)! : g) : null }
    const out = Map.groupBy(v.links, (l) => l.from), into = Map.groupBy(v.links.filter((l) => l.to), (l) => l.to!)
    const mark = (id: string) => { const s = info.get(id)!; return s.skip ? 'не делаем' : s.backlog ? 'в бэклоге' : STATE[s.state === 'proposed' && !s.has_spec ? 'empty' : s.state] }
    const row = (id: string) => `№${id} ${info.get(id)!.title} [${mark(id)}]${(out.get(id) ?? []).map((l) => ` → ${l.to ? `№${l.to}` : l.no_screen ? '-' : '?'} «${l.action}»`).join(';')}`
    const legend = 'Строка: №экран название [состояние] → №куда «действие». «?»: экран для действия не указан. «-»: экран не нужен.'
    if (q.from || q.to) {
      if (!q.from || !q.to) throw new AppError(400, 'Для пути нужны оба экрана: from и to')
      const a = idOf(q.from), b = idOf(q.to)
      const prev = new Map<string, { from: string; action: string } | null>([[a, null]])
      for (const queue = [a]; queue.length && !prev.has(b);) {
        const x = queue.shift()!
        for (const l of out.get(x) ?? []) if (l.to && !prev.has(l.to)) prev.set(l.to, { from: x, action: l.action }), queue.push(l.to)
      }
      if (!prev.has(b)) return `Пути от №${a} до №${b} по записанным связям нет.`
      const steps: string[] = []
      let at = b
      for (let p = prev.get(at); p; p = prev.get(at)) steps.unshift(`№${p.from} ${info.get(p.from)!.title} → «${p.action}»`), (at = p.from)
      return `Кратчайший путь, шагов: ${steps.length}\n${[...steps, `№${b} ${info.get(b)!.title}`].join('\n')}`
    }
    if (q.around) {
      const id = idOf(q.around), depth = Math.min(Math.max(q.depth ?? 1, 1), 4)
      const seen = new Map([[id, 0]])
      for (const queue = [id]; queue.length;) {
        const x = queue.shift()!, d = seen.get(x)!
        if (d === depth) continue
        for (const n of [...(out.get(x) ?? []).map((l) => l.to), ...(into.get(x) ?? []).map((l) => l.from)]) if (n && !seen.has(n)) seen.set(n, d + 1), queue.push(n)
      }
      const g = gOf.get(id)
      return [legend, `Группа: ${g ? `${g.title} (group_id ${g.id})` : 'нет'}`, ...Array.from({ length: depth + 1 }, (_, d) => [d ? `Шагов до экрана: ${d}` : 'Экран', ...[...seen].filter(([, n]) => n === d).map(([x]) => row(x))]).filter((x) => x.length > 1).flat()].join('\n')
    }
    const free = [...info.keys()].filter((id) => isScreen(id) && !gOf.has(id))
    const block = (g: GroupView): string[] => [`${g.parent_id ? '### ' : '## '}${g.title} (group_id ${g.id}, экранов ${g.screens.length})`, ...g.screens.map(row), ...v.groups.filter((x) => x.parent_id === g.id).flatMap(block)]
    if (q.all) return [legend, ...v.groups.filter((g) => !g.parent_id).flatMap(block), ...(free.length ? ['## Без группы', ...free.map(row)] : [])].join('\n')
    if (q.group) {
      const g = v.groups.find((x) => String(x.id) === q.group!.trim() || low(x.title) === low(q.group!.trim()))
      if (!g) throw new AppError(404, `Группы «${q.group}» нет. Есть: ${v.groups.map((x) => x.title).join(', ') || 'ни одной'}`)
      const mine = new Set([g, ...v.groups.filter((x) => x.parent_id === g.id)].flatMap((x) => x.screens))
      const from = v.links.filter((l) => l.to && mine.has(l.to) && !mine.has(l.from))
      return [legend, ...block(g), ...(from.length ? ['Сюда ведут из других групп:', ...from.map((l) => `№${l.from} ${info.get(l.from)!.title} → №${l.to} «${l.action}»`)] : [])].join('\n')
    }
    const count = (g: GroupView) => {
      const mine = [g, ...v.groups.filter((x) => x.parent_id === g.id)].flatMap((x) => x.screens)
      const to = new Map<string, number>()
      for (const l of mine.flatMap((id) => out.get(id) ?? [])) { const t = l.to && top(l.to); if (t && t.id !== g.id) to.set(t.title, (to.get(t.title) ?? 0) + 1) }
      const kids = v.groups.filter((x) => x.parent_id === g.id).map((x) => x.title)
      return `${g.title} (group_id ${g.id}): экранов ${mine.length}, согласовано ${mine.filter((id) => ['accepted', 'changing'].includes(info.get(id)!.state)).length}${kids.length ? `, внутри группы: ${kids.join(', ')}` : ''}${to.size ? ` → ${[...to].map(([t, n]) => `${t} ${n}`).join(', ')}` : ''}`
    }
    return ['Группы схемы. После стрелки: куда ведут и сколько переходов.', ...v.groups.filter((g) => !g.parent_id).map(count), ...(free.length ? [`Без группы: ${free.map((id) => `№${id}`).join(', ')}`] : [])].join('\n')
  }
}
