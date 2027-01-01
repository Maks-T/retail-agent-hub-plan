import { readFileSync } from 'node:fs'
import type { Core } from './core.ts'
import type { PlanOp } from './plan.ts'
import { DEFAULTS } from './project.ts'
import { schedule, type Settings, type Work } from './schedule.ts'
import { AppError, type User } from './types.ts'

/** Перенос блоков из таблиц «Ведомость» и «Спринты» в план. Делается один раз командой plan blocks. */
type Row = Record<string, any>
export type MoveBlock = { n: number; title: string; code: string; hours: number; launch: boolean; from: string | null; to: string | null; screens: string[]; fresh: boolean; past: boolean }
export type Move = { blocks: MoveBlock[]; settings: Settings; base: Record<number, [string, string]>; needs: { block: number; wait: number; why: string }[]; free: { id: string; title: string }[]; added: { id: string; block: number }[]; warnings: string[] }

/** Тексты блоков, зависимости и очевидные экраны: это данные проекта, а не код. */
const { about: ABOUT, needs: NEEDS, extra: EXTRA } = JSON.parse(readFileSync(new URL('../config/move.json', import.meta.url), 'utf8')) as { about: Record<string, [string, string]>; needs: Record<string, [string, string][]>; extra: Record<string, string[]> }
const hours = (s: string) => Number(s.replace(/[\s\u00a0]/g, '').replace(',', '.'))
const day = (s: string) => (/^20\d\d-\d\d-\d\d$/.test(s) ? s : null)

export function readMove(core: Core): Move {
  const table = (id: string): Row => { try { return core.tables.get(id) as Row } catch { throw new AppError(404, `Таблицы «${id}» нет: переносить не из чего`) } }
  const cells = (id: string, need: string[]) => { const t = table(id); const at = need.map((c) => t.columns.indexOf(c)); if (at.includes(-1)) throw new AppError(409, `В таблице «${t.title}» нет колонки «${need[at.indexOf(-1)]}»`); return (t.rows as string[][]).map((r) => at.map((i) => String(r[i] ?? '').trim())) }
  const warnings: string[] = []
  const known = new Map(core.listScreens().map((s) => [s.id, s]))
  const blocks: MoveBlock[] = cells('vedomost', ['Номер', 'Пункт', 'Часы', 'Начало', 'Окончание', 'Код']).flatMap(([no, title, h, a, b, code]) => {
    const n = Number(no.match(/^Блок (\d+)$/)?.[1])
    return n ? [{ n, title, code, hours: hours(h), launch: !!day(a), from: day(a), to: day(b), screens: [], fresh: false, past: false }] : []
  })
  if (!blocks.length) throw new AppError(409, 'В «Ведомости» нет строк «Блок 1», «Блок 2»…')
  for (const b of blocks) if (!Number.isFinite(b.hours)) throw new AppError(409, `Блок ${b.n}: часы не распознаны`)
  const by = new Map(blocks.map((b) => [b.n, b])), code = new Map(blocks.map((b) => [b.code, b])), own = new Map<string, number>()
  for (const [module, list] of cells('sprints', ['Модуль', 'Экраны №'])) {
    const b = by.get(Number(module.match(/^(\d+)\./)?.[1]))
    if (!b) { warnings.push(`«Спринты»: блока «${module}» нет в ведомости`); continue }
    for (const id of list.split(/[\s,;]+/).filter(Boolean)) {
      if (!known.has(id)) { warnings.push(`Экрана №${id} из блока ${b.n} нет на карте`); continue }
      const was = own.get(id)
      if (was === undefined) { own.set(id, b.n); b.screens.push(id) } else if (was !== b.n) warnings.push(`Экран №${id} указан в блоках ${was} и ${b.n}: оставлен в ${was}`)
    }
  }
  const added: Move['added'] = []
  for (const [c, list] of Object.entries(EXTRA)) for (const id of list) { const b = code.get(c); if (b && known.has(id) && !own.has(id)) { own.set(id, b.n); b.screens.push(id); added.push({ id, block: b.n }) } }

  // дни до начала расчёта прошли по факту, а не по формуле: такие блоки в расчёт не берём
  const settings = { ...DEFAULTS, ...core.plan.project.settings }
  for (const b of blocks) b.past = !!b.to && b.to < settings.start
  const live = blocks.filter((b) => b.launch && !b.past)
  const run = () => schedule(live.map((b): Work => ({ id: b.n, left: b.hours, fresh: b.fresh, done: null, began: null })), settings, settings.start)
  // «начать с нового дня» в таблице не записано: узнаём по датам
  for (const b of live) { const d = run().get(b.n)!; if (d[0] !== b.from) { b.fresh = true; if (run().get(b.n)![0] !== b.from) b.fresh = false } }
  const dates = run(), base: Move['base'] = {}
  for (const b of blocks.filter((x) => x.launch)) {
    const d = dates.get(b.n)
    if (d && (d[0] !== b.from || d[1] !== b.to)) warnings.push(`Блок ${b.n}: по расчёту ${d.join(' – ')}, в ведомости ${b.from} – ${b.to}`)
    base[b.n] = b.past ? [b.from!, b.to!] : d!
  }
  const needs = Object.entries(NEEDS).flatMap(([c, list]) => list.flatMap(([w, why]) => (code.has(c) && code.has(w) ? [{ block: code.get(c)!.n, wait: code.get(w)!.n, why }] : [])))
  const free = [...known.values()].filter((s) => /^\d/.test(s.id) && !own.has(s.id) && !s.skip && !s.backlog).map((s) => ({ id: s.id, title: s.title }))
  return { blocks, settings, base, needs, free, added, warnings }
}

/** Прежние приоритеты уходят в архив, блоки встают на их место. Всё или ничего. */
export function applyMove(core: Core, me: User, m: Move) {
  if (core.plan.project.moved) throw new AppError(409, `Блоки уже перенесены ${core.plan.project.moved.slice(0, 10)}. Дальше меняйте их на странице «Проект»`)
  if (core.plan.blocks().length) throw new AppError(409, 'В плане уже есть блоки. Уберите их или перенесите остальные вручную')
  return core.tx(() => {
    const old = core.plan.view().stages
    if (old.length) core.plan.update(me, [{ op: 'archive' }], 'Вместо приоритетов теперь блоки')
    const ops: PlanOp[] = m.blocks.map((b) => ({ op: 'add', title: b.title, key: ABOUT[b.code]?.[0] ?? null, gives: ABOUT[b.code]?.[1] ?? '', launch: b.launch, screens: b.screens, hours: b.hours, fresh: b.fresh }))
    core.plan.update(me, ops, 'Перенос из «Ведомости» и «Спринтов»')
    const id = new Map(core.plan.view().stages.map((s, i) => [m.blocks[i].n, s.stage_id]))
    const waits = [...new Set(m.needs.map((x) => x.block))].map((n): PlanOp => ({ op: 'set', stage_id: id.get(n)!, depends: m.needs.filter((x) => x.block === n).map((x) => id.get(x.wait)!) }))
    if (waits.length) core.plan.update(me, waits, m.needs.map((x) => `${x.block} ждёт ${x.wait}: ${x.why}`).join('; ').slice(0, 500))
    core.plan.project.start(m.settings, Object.fromEntries(Object.entries(m.base).map(([n, d]) => [id.get(Number(n))!, d])), m.blocks.filter((b) => b.past).map((b) => id.get(b.n)!))
    return { archived: old.length, blocks: m.blocks.length }
  })
}
