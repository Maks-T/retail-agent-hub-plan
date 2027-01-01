import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { Hub, restore } from '../src/hub.ts'
import { applyMove, readMove } from '../src/move.ts'
import { DEFAULTS } from '../src/project.ts'
import { plan as plot, schedule, type Work } from '../src/schedule.ts'
import { type Site, USERS, withTables } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'project-'))
const hub = join(tmp, 'hub')
let s: Site
const plan = (who: string, ops: object[], more: object = {}) => s.call(who, 'POST', '/api/plan', { ops, ...more })
const view = async () => (await s.call('maxim', 'GET', '/api/plan')).body
const get = async (n: number) => (await view()).stages[n - 1]
const at = (d: string) => { s.app.core.now = () => `${d}T09:00:00.000Z` }
before(async () => { s = await withTables(hub, join(tmp, 'plan.db')) })
after(async () => { await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const w = (id: number, left: number, x: Partial<Work> = {}): Work => ({ id, left, fresh: false, done: null, began: null, ...x })

test('расчёт: остаток дня, выходные, новый день, факт', () => {
  const S = { ...DEFAULTS, k: 1, cap: 10 }
  assert.deepEqual([...schedule([w(1, 15), w(2, 5), w(3, 1)], S, '2026-12-28').values()], [['2026-12-28', '2026-12-29'], ['2026-12-29', '2026-12-29'], ['2026-12-30', '2026-12-30']])
  assert.deepEqual(schedule([w(1, 3), w(2, 5, { fresh: true })], S, '2026-12-28').get(2), ['2026-12-29', '2026-12-29'])
  // начало с нового дня не сдвигает, если день и так новый
  assert.deepEqual(schedule([w(1, 10), w(2, 5, { fresh: true })], S, '2026-12-28').get(2), ['2026-12-29', '2026-12-29'])
  assert.deepEqual(schedule([w(1, 11)], S, '2026-12-31').get(1), ['2026-12-31', '2027-01-04'])
  assert.deepEqual(schedule([w(1, 1)], S, '2027-01-01').get(1), ['2027-01-04', '2027-01-04'])
  assert.deepEqual([...schedule([w(1, 9, { done: ['2026-12-20', '2026-12-24'] }), w(2, 5, { began: '2026-12-22' })], S, '2026-12-28').values()], [['2026-12-20', '2026-12-24'], ['2026-12-22', '2026-12-28']])
  assert.deepEqual(schedule([w(1, 0), w(2, 1)], S, '2026-12-28').get(2), ['2026-12-28', '2026-12-28'])
})

test('перенос: даты блоков 3–14 совпали с ведомостью день в день', () => {
  const m = readMove(s.app.core)
  assert.deepEqual(m.warnings, [])
  assert.deepEqual([m.blocks.length, m.blocks.filter((b) => b.launch).reduce((a, b) => a + b.hours, 0), m.blocks.filter((b) => !b.launch).reduce((a, b) => a + b.hours, 0)], [19, 407.5, 91.5])
  for (const b of m.blocks.filter((x) => x.launch)) assert.deepEqual(m.base[b.n], [b.from, b.to], b.title)
  assert.equal(m.base[14][1], '2027-02-17')
  assert.deepEqual([m.blocks.filter((b) => b.fresh).map((b) => b.n), m.blocks.filter((b) => b.past).map((b) => b.n)], [[9], [1, 2]])
  assert.equal(m.blocks.flatMap((b) => b.screens).length, 97 + 6)
  assert.deepEqual(m.free.map((x) => x.id), ['4а', '9а', '44а', '102', '103', '130', '131'])
  // показ ничего не записал
  assert.equal(s.app.core.plan.view().stages.length, 24)
})

test('перенос записан: приоритеты в архиве, второй раз нельзя, таблицы закрыты', async () => {
  const c = s.app.core, me = c.users.get('andrey')!
  assert.deepEqual(applyMove(c, me, readMove(c)), { archived: 24, blocks: 19 })
  assert.throws(() => applyMove(c, me, readMove(c)), /уже перенесены/)
  const v = await view()
  assert.deepEqual([v.stages.length, v.archive.length, v.archive[0].screens], [19, 24, ['4', '34']])
  assert.deepEqual([v.project.launch, v.project.base_launch, v.project.lag, v.project.left], ['2027-02-17', '2027-02-17', 0, 359.5])
  for (const b of v.stages.slice(2, 14)) assert.deepEqual([b.work.start, b.work.end], b.work.base, b.title)
  // 1 и 2: готовность не подтверждена, в расчёт не входят
  assert.deepEqual(v.stages.slice(0, 2).map((b: any) => [b.work.aside, b.work.end, b.work.base[1]]), [[true, null, '2026-12-19'], [true, null, '2026-12-26']])
  assert.deepEqual(v.stages[8].block.depends.map((d: any) => d.title), ['Продажи и касса точки'])
  assert.match((await s.call('maxim', 'POST', '/api/tables/vedomost', { base_n: 2, ops: [{ op: 'set', row: 1, column: 'Часы', value: '1' }] })).body.error, /перенесена в «Проект»/)
  assert.equal((await s.call('maxim', 'GET', '/api/tables/vedomost')).body.moved, true)
})

test('перестановка: проверка показывает сдвиг и ничего не сохраняет', async () => {
  const id = (await get(9)).stage_id, was = JSON.stringify((await view()).stages)
  const r = (await plan('maxim', [{ op: 'move', stage_id: id, place: 5 }], { dry_run: true })).body
  assert.equal(r.saved, false)
  assert.deepEqual([r.shift.launch.days, r.shift.blocks.find((b: any) => b.stage_id === id).days < -15, r.shift.blocks.length > 4], [0, true, true])
  assert.match(r.shift.text, /«Заказы» раньше на \d+ д.*Запуск прежний, 17\.02\./)
  assert.equal(JSON.stringify((await view()).stages), was)
  assert.match((await plan('maxim', [{ op: 'move', stage_id: id, place: 4 }], { dry_run: true })).body.error, /«Продажи и касса точки»/)
  assert.equal((await plan('vitaly', [{ op: 'move', stage_id: id, place: 5 }], { dry_run: true })).status, 403)
})

test('двое правят сразу: устаревший порядок отклоняется', async () => {
  const v = (await view()).v, id = (await get(13)).stage_id
  assert.equal((await plan('maxim', [{ op: 'move', stage_id: id, place: 12 }], { base_v: v })).status, 200)
  assert.equal((await plan('andrey', [{ op: 'move', stage_id: id, place: 13 }], { base_v: v })).status, 409)
  assert.equal((await plan('andrey', [{ op: 'move', stage_id: id, place: 13 }], { base_v: (await view()).v })).status, 200)
})

test('от факта: незаконченное не стоит в прошлом, готовое не двигается', async () => {
  at('2026-12-31')
  assert.deepEqual([(await view()).project.launch, (await view()).project.lag], ['2027-02-22', 5])
  const three = (await get(3)).stage_id, four = (await get(4)).stage_id
  assert.equal((await plan('agent-maxim', [{ op: 'set', stage_id: three, done: true, began: '2026-12-28', ended: '2026-12-29' }])).status, 200)
  assert.deepEqual([(await get(3)).work.start, (await get(3)).work.end, (await view()).project.launch], ['2026-12-28', '2026-12-29', '2027-02-19'])
  const r = await plan('agent-maxim', [{ op: 'set', stage_id: four, spent: 20, left: 27, began: '2026-12-29' }])
  assert.equal(r.body.shift.launch.days < 0, true)
  const b = await get(4)
  assert.deepEqual([b.work.start, b.work.spent, b.work.left, b.work.by], ['2026-12-29', 20, 27, 'agent-maxim'])
  at('2027-03-01')
  assert.equal((await get(3)).work.end, '2026-12-29')
  assert.equal((await get(4)).work.end > '2027-03-01', true)
  at('2026-12-31')
  // вернули в работу: фактический конец снят
  await plan('maxim', [{ op: 'set', stage_id: three, done: false }])
  assert.equal((await get(3)).work.ended, null)
  await plan('maxim', [{ op: 'set', stage_id: three, done: true, ended: '2026-12-29' }])
})

test('отказы: права, догадки, ручной срок, будущее', async () => {
  const id = (await get(5)).stage_id
  const no = async (who: string, op: object, status: number, re: RegExp) => { const r = await plan(who, [op]); assert.equal(r.status, status, JSON.stringify(r.body)); assert.match(r.body.error, re) }
  await no('vitaly', { op: 'set', stage_id: id, left: 1 }, 403, /План и блоки/)
  await no('vitaly', { op: 'settings', cap: 5 }, 403, /План и блоки/)
  await no('maxim', { op: 'set', stage_id: id, spent: 5 }, 400, /укажите, сколько осталось/)
  await no('maxim', { op: 'set', stage_id: id, spent: -1, left: 1 }, 400, /число от 0/)
  await no('maxim', { op: 'set', stage_id: id, due: '2027-01-15' }, 409, /считается из часов/)
  await no('maxim', { op: 'shift', days: 3 }, 409, /Сдвигать нечего/)
  await no('maxim', { op: 'set', stage_id: id, began: '2027-05-01' }, 400, /ещё не наступил/)
  await no('maxim', { op: 'settings', off: ['завтра'] }, 400, /дата вида/)
  await no('maxim', { op: 'settings', week: [0, 0, 0, 0, 0, 0, 0] }, 400, /хотя бы один рабочий/)
  await no('maxim', { op: 'settings', week: [8, 8] }, 400, /семь чисел/)
  await no('maxim', { op: 'settings', people: 0 }, 400, /от 1 до 20/)
})

test('блок 1 внесли в расчёт часами, прототип отмечен отдельно, настройки меняют даты', async () => {
  const one = (await get(1)).stage_id, was = (await view()).project.launch
  await plan('maxim', [{ op: 'set', stage_id: one, done: true, ended: '2026-12-19' }])
  assert.equal((await view()).project.launch, was)
  assert.deepEqual((await get(1)).work.end, '2026-12-19')
  const two = (await get(2)).stage_id
  const r = await plan('maxim', [{ op: 'set', stage_id: two, spent: 40, left: 21 }])
  assert.equal(r.body.shift.launch.days > 0, true)
  await plan('maxim', [{ op: 'set', stage_id: two, done: true, ended: '2026-12-26' }])
  await plan('maxim', [{ op: 'set', stage_id: (await get(9)).stage_id, proto: true }])
  assert.equal((await get(9)).work.proto, '2026-12-31')
  const slow = await plan('maxim', [{ op: 'settings', cap: 5 }], { dry_run: true })
  assert.equal(slow.body.shift.launch.days > 30, true)
  // «после запуска» в дату запуска не входят
  const last = (await view()).stages.find((x: any) => x.title.startsWith('Аналитика'))
  assert.equal((await plan('maxim', [{ op: 'set', stage_id: last.stage_id, hours: 900 }])).body.shift.launch.days, 0)
})

test('восстановление из хаба: часы, порядок и исходный план', async () => {
  s.app.hub.writeAll()
  const copy = join(tmp, 'copy')
  cpSync(hub, copy, { recursive: true })
  const db = openDb(':memory:')
  restore(db, copy)
  const c = new Core(db, USERS)
  c.now = s.app.core.now
  assert.deepEqual(c.plan.project.dump(), s.app.core.plan.project.dump())
  assert.deepEqual(c.plan.view().stages.map((x) => [x.title, x.work]), s.app.core.plan.view().stages.map((x) => [x.title, x.work]))
  const out = join(tmp, 'out')
  new Hub(c, out, false).writeAll()
  assert.equal(readFileSync(join(out, 'project.json'), 'utf8'), readFileSync(join(hub, 'project.json'), 'utf8'))
})

test('мастер: пробный расчёт ничего не сохраняет, часы бывают у любого приоритета, срок сверяется с графиком', async () => {
  const add = (await plan('maxim', [{ op: 'add', title: 'Из мастера', screens: [], due: '2027-01-11' }])).body.stages.at(-1).stage_id, before = JSON.stringify((await view()).project)
  const ops = [{ op: 'settings', week: [8, 8, 8, 8, 8, 4, 0], people: 2, k: 1.1 }, { op: 'set', stage_id: add, hours: 30 }, { op: 'baseline' }]
  const r = await s.call('maxim', 'POST', '/api/plan', { ops, dry_run: true }), x = r.body.stages.find((q: any) => q.stage_id === add)
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.saved, false); assert.ok(x.work.end > '2027-01-11' && x.missed && x.deadline === '2027-01-11')
  const load = r.body.project.load; assert.ok(load.every((d: any) => d.hours <= d.room + 0.01) && load.some((d: any) => d.hours > 0)); assert.equal(r.body.project.end, load.at(-1).day)
  assert.equal(JSON.stringify((await view()).project), before)
  await plan('maxim', ops); const now = await view(); assert.deepEqual([now.project.settings.people, now.project.settings.week[5]], [2, 4])
  await plan('maxim', [{ op: 'set', stage_id: add, deadline: '2027-12-31' }]); assert.equal((await view()).stages.find((q: any) => q.stage_id === add).missed, false)
  await plan('maxim', [{ op: 'remove', stage_id: add }])
})

test('график: без выходных, своя суббота, двое сразу, ожидание чужого блока, часы по дням', () => {
  const w = (id: number, left: number, after: number[] = []): Work => ({ id, left, fresh: false, done: null, began: null, after }), base = { k: 1, cap: 8, off: [], start: '2027-01-04' }
  const at = (l: Work[], s: object) => Object.fromEntries([...schedule(l, { ...base, ...s }, '2027-01-07')].map(([id, d]) => [id, d.map((x) => x.slice(8)).join('-')]))
  // четверг 7 января: по старым правилам суббота и воскресенье пропускаются
  assert.deepEqual(at([w(1, 24)], {}), { 1: '07-11' })
  assert.deepEqual(at([w(1, 24)], { week: [8, 8, 8, 8, 8, 8, 8] }), { 1: '07-09' })
  assert.deepEqual(at([w(1, 24)], { week: [8, 8, 8, 8, 8, 4, 0] }), { 1: '07-11' })
  assert.deepEqual(at([w(1, 16), w(2, 16), w(3, 8)], { people: 2 }), { 1: '07-08', 2: '07-08', 3: '11-11' })
  assert.deepEqual(at([w(1, 16), w(2, 8, [1])], { people: 2 }), { 1: '07-08', 2: '11-11' })
  assert.deepEqual([...plot([w(1, 10)], { ...base, k: 1.1 }, '2027-01-07').days.get(1)!].map(([d, h]) => [d.slice(8), Math.round(h * 10) / 10]), [['07', 8], ['08', 3]])
})

test('имя своему агенту даёт человек: видно всем, чужим именем не назваться', async () => {
  const name = async () => (await s.call('vitaly', 'GET', '/api/me')).body.users.find((u: any) => u.id === 'agent-maxim').name, set = (who: string, n: unknown) => s.call(who, 'PATCH', '/api/me/agent', { name: n }), was = await name()
  assert.equal((await set('maxim', '  Агент Максима  (DeepSeek) ')).status, 200); assert.equal(await name(), 'Агент Максима (DeepSeek)')
  for (const bad of ['', '(', '<b>x</b>', 'я'.repeat(41)]) assert.equal((await set('maxim', bad)).status, 400, String(bad))
  for (const taken of ['Виталий', 'виталий.', (await s.call('maxim', 'GET', '/api/me')).body.users.find((u: any) => u.id === 'agent-vitaly').name]) assert.equal((await set('maxim', taken)).status, 409, taken)
  assert.equal((await set('agent-maxim', 'Сам себя')).status, 403)
  await set('vitaly', 'Помощник Виталия'); assert.equal(await name(), 'Агент Максима (DeepSeek)'); await set('maxim', was); assert.equal(await name(), was)
})
