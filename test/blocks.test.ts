import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openDb } from '../src/db.ts'
import { Hub, restore } from '../src/hub.ts'
import { Core } from '../src/core.ts'
import { builder, chromium, piece, site, type Site, USERS } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'blocks-'))
const hub = join(tmp, 'hub')
let s: Site
const plan = async (who: string, ops: object[], dry_run = false) => s.call(who, 'POST', '/api/plan', { ops, dry_run })
const view = async () => (await s.call('maxim', 'GET', '/api/plan')).body
const id = async (title: string) => (await view()).stages.find((x: any) => x.title === title).stage_id as number
const titles = async () => (await view()).stages.map((x: any) => x.title)
let service: ChildProcess
before(async () => { service = await builder(join(tmp, 'b.sock')); s = await site(hub, join(tmp, 'plan.db'), { buildSocket: join(tmp, 'b.sock') }); await s.fill() })
after(async () => { service.kill(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('пока блоков нет, план прежний и заказчик двигает приоритеты', async () => {
  assert.equal((await plan('maxim', [{ op: 'add', title: 'Старый 1', screens: ['32', '34'] }, { op: 'add', title: 'Старый 2', screens: ['34'] }])).status, 200)
  assert.equal((await plan('vitaly', [{ op: 'move', stage_id: await id('Старый 2'), place: 1 }])).status, 200)
  assert.deepEqual((await view()).stages.map((x: any) => x.block), [null, null])
  assert.equal(s.app.core.plan.afterLaunch(), null)
})

test('архив: проверка ничего не меняет, перенос сохраняет связи, вернуть можно', async () => {
  const was = (await view()).stages.map((x: any) => [x.title, x.screens.map((y: any) => y.id)])
  const dry = await plan('agent-maxim', [{ op: 'archive' }], true)
  assert.equal(dry.body.saved, false)
  assert.match(dry.body.changes[0], /«Старый 2», «Старый 1»/)
  assert.equal((await view()).stages.length, 2)
  assert.equal((await plan('vitaly', [{ op: 'archive' }])).status, 403)
  assert.equal((await plan('maxim', [{ op: 'archive' }])).status, 200)
  const v = await view()
  assert.deepEqual([v.stages.length, v.archive.map((a: any) => [a.title, a.screens])], [0, [...was].sort()])
  assert.equal((await s.call('maxim', 'GET', '/api/screens/34')).body.priority, null)
  assert.equal((await plan('maxim', [{ op: 'unarchive', stage_id: v.archive[0].stage_id }])).status, 200)
  assert.deepEqual(await titles(), [v.archive[0].title])
  await plan('maxim', [{ op: 'archive' }])
})

test('блоки: поля, один блок на экран, зависимость сильнее порядка', async () => {
  const r = await plan('maxim', [
    { op: 'add', title: 'Каталог', key: 'catalog', gives: 'Товары\nи остатки', launch: true, screens: ['32'] },
    { op: 'add', title: 'Заказы', key: 'orders', gives: 'Выдача и возврат', ready: 'Список', launch: true, process: ['П1', 'П1-И5'], screens: ['34', '129'] },
    { op: 'add', title: 'Отчёты', key: 'reports', launch: false, screens: ['41'] }, { op: 'add', title: 'Скидки', key: 'sales', launch: false }, { op: 'add', title: 'Бонусы', key: 'bonus', launch: false }])
  assert.equal(r.status, 200, JSON.stringify(r.body))
  await plan('maxim', [{ op: 'set', stage_id: await id('Заказы'), depends: [await id('Каталог')] }, { op: 'set', stage_id: await id('Бонусы'), depends: [await id('Скидки')] }])
  const b = (await view()).stages.find((x: any) => x.title === 'Заказы').block
  assert.deepEqual([b.key, b.launch, b.depends[0].title, b.process], ['orders', true, 'Каталог', ['П1', 'П1-И5']])
  const no = async (who: string, op: object, status: number, re: RegExp) => { const was = await titles(); const x = await plan(who, [op]); assert.equal(x.status, status, JSON.stringify(x.body)); assert.match(x.body.error, re); assert.deepEqual(await titles(), was) }
  await no('maxim', { op: 'move', stage_id: await id('Заказы'), place: 1 }, 409, /«Заказы» нельзя поставить раньше, чем «Каталог»/)
  await no('maxim', { op: 'set', stage_id: await id('Каталог'), depends: [await id('Заказы')] }, 409, /Круг зависимостей/)
  await no('maxim', { op: 'remove', stage_id: await id('Каталог') }, 409, /Сначала уберите зависимость/)
  await no('maxim', { op: 'screens', stage_id: await id('Каталог'), add: ['34'] }, 409, /сразу в двух блоках/)
  await no('maxim', { op: 'set', stage_id: await id('Скидки'), key: 'orders' }, 409, /уже у другого блока/)
  await no('maxim', { op: 'set', stage_id: await id('Скидки'), process: ['И5'] }, 400, /коды со схем/)
})

test('заказчик переставляет только блоки «после запуска»', async () => {
  assert.equal((await plan('vitaly', [{ op: 'move', stage_id: await id('Скидки'), place: 3 }])).status, 200)
  assert.deepEqual(await titles(), ['Каталог', 'Заказы', 'Скидки', 'Отчёты', 'Бонусы'])
  assert.match((await plan('vitaly', [{ op: 'move', stage_id: await id('Бонусы'), place: 3 }])).body.error, /«Бонусы» нельзя поставить раньше, чем «Скидки»/)
  for (const op of [{ op: 'move', stage_id: await id('Отчёты'), place: 1 }, { op: 'move', stage_id: await id('Каталог'), place: 5 }, { op: 'remove', stage_id: await id('Каталог') }, { op: 'set', stage_id: await id('Заказы'), launch: false }, { op: 'set', stage_id: await id('Бонусы'), depends: [] }]) {
    const r = await plan('vitaly', [op])
    assert.ok([403, 409].includes(r.status), `${JSON.stringify(op)} ${r.status}`)
  }
  // в обход: сначала «после запуска», потом передвинуть
  assert.equal((await plan('vitaly', [{ op: 'set', stage_id: await id('Каталог'), launch: false }, { op: 'move', stage_id: await id('Каталог'), place: 2 }])).status, 403)
  assert.equal((await plan('andrey', [{ op: 'move', stage_id: await id('Отчёты'), place: 1 }])).status, 200)
  await plan('andrey', [{ op: 'move', stage_id: await id('Отчёты'), place: 4 }])
})

test('этап для прототипа и расхождение блока в кусочке', async () => {
  assert.deepEqual(s.app.core.plan.afterLaunch(), ['41'])
  const c = JSON.parse(piece('32')['screen.json'])
  const r = await s.put('32', { 'screen.json': JSON.stringify({ ...c, title: 'Заказы' }) })
  assert.match(r.body.link_notes[0], /в плане экран стоит в блоке «catalog», в кусочке «orders»/)
})

test('блоки и архив восстанавливаются, номера архива не повторяются', async () => {
  s.app.hub.writeAll()
  const copy = join(tmp, 'copy')
  cpSync(hub, copy, { recursive: true })
  const db = openDb(':memory:')
  restore(db, copy)
  const c = new Core(db, USERS)
  assert.deepEqual([c.plan.blocks(), c.plan.archive(), c.plan.markdown()], [s.app.core.plan.blocks(), s.app.core.plan.archive(), s.app.core.plan.markdown()])
  const db2 = openDb(':memory:'), only = join(tmp, 'only')
  new Hub(new Core(db2, USERS), only, false)
  new Core(db2, USERS).plan.loadBlocks([], [{ stage_id: 40, n: 1, title: 'x', due: null, note: '', done_at: null, screens: [], author: 'maxim', at: '2026-12-31' }])
  const k = new Core(db2, USERS)
  k.plan.update(k.users.get('maxim')!, [{ op: 'add', title: 'Новый' }])
  assert.equal(k.plan.view().stages[0].stage_id, 41)
})

test('в браузере: согласовать блок, экран с вопросом показан отдельно', { skip: !chromium }, async () => {
  await s.call('andrey', 'POST', '/api/screens/129/editions', { base_n: await s.latest('129'), spec: { ask: ['Какие способы?'] }, why: 'вопрос' })
  const b = await chromium.launch()
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } })
    const [name, value] = s.heads.vitaly.cookie.split('=')
    await ctx.addCookies([{ name, value, url: s.base }])
    const page = await ctx.newPage()
    page.setDefaultTimeout(8000)
    const errors: string[] = []
    page.on('pageerror', (e: Error) => errors.push(e.message))
    await page.goto(`${s.base}/#/plan`)
    const row = (t: string) => page.locator('.blk', { hasText: t })
    await row('2. Заказы').locator('.btitle').click()
    const card = page.locator('.pside')
    await card.getByText('№129 есть открытый вопрос').waitFor()
    assert.equal(await row('2. Заказы').locator('.hand.lock').count(), 1)
    await card.getByRole('button', { name: 'Согласовать блок: 1 экран' }).click()
    await page.getByRole('button', { name: 'Прочитал и согласен' }).click()
    await page.getByText('Согласовано: 1').waitFor()
    assert.deepEqual(s.app.core.getScreen('34').proposal!.votes.map((v: any) => v.user_id), ['vitaly'])
    assert.equal(s.app.core.getScreen('129').proposal!.votes.length, 0)
    // форма показывает прежний текст: иначе сохранение его сотрёт
    await card.getByRole('button', { name: 'Изменить блок' }).click()
    assert.deepEqual([await page.locator('dialog [name=gives]').inputValue(), await page.locator('dialog [name=ready]').inputValue()], ['Выдача и возврат', 'Список'])
    await page.getByRole('button', { name: 'Отмена' }).click()
    await row('Бонусы').locator('.btitle').click()
    await card.getByRole('button', { name: 'Изменить блок' }).click()
    assert.equal(await page.locator('dialog [name=launch]').isDisabled(), true)
    await page.locator('dialog [name=gives]').fill('Баллы за покупки')
    await page.getByRole('button', { name: 'Сохранить' }).click()
    await page.getByText('Сохранено').waitFor()
    assert.equal((await view()).stages.at(-1).block.gives, 'Баллы за покупки')
    // «Первый запуск» прячет экран блока «после запуска», сборка та же
    await plan('maxim', [{ op: 'screens', stage_id: await id('Заказы'), remove: ['129'] }, { op: 'screens', stage_id: await id('Скидки'), add: ['129'] }])
    assert.equal((await s.call('agent-maxim', 'POST', '/api/builds', {})).status, 200)
    await page.goto(`${s.base}/#/play/129`)
    const f = page.frameLocator('#play iframe')
    await f.getByText('Способ оплаты').waitFor()
    await page.getByRole('button', { name: 'Показать панель' }).click()
    await page.getByRole('button', { name: 'Первый запуск' }).click()
    await f.getByText('Экран №129 появится после запуска').waitFor()
    await page.getByRole('button', { name: 'Всё', exact: true }).click()
    await f.getByRole('button', { name: 'Наличные' }).waitFor()
    assert.deepEqual(errors, [])
  } finally { await b.close() }
})
