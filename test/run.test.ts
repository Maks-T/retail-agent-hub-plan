import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { clean } from '../src/clean.ts'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { restore } from '../src/hub.ts'
import { readSchemes } from '../src/penpot.ts'
import { walk } from '../src/processes.ts'
import { arrow, penpot, process1, step, txt } from './penpot.ts'
import { builder, chromium, piece, site, type Site, USERS } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'run-'))
const hub = join(tmp, 'hub'), socket = join(tmp, 'b.sock'), P = `/#/schemes/${encodeURIComponent('П1')}`, P1 = `/api/processes/${encodeURIComponent('П1')}`
let s: Site, service: ChildProcess, b: any
const errors: string[] = []
const skip = !chromium
/** Экран 129 принадлежит П3: переход к нему из П1 нужно остановить. */
const pay = () => ({ ...piece('129'), 'screen.json': piece('129')['screen.json'].replace('["П1-И5"]', '["П3.1.1"]') })
const two = (id: string, title: string, list: any[]) => ({ [`${id}. ${title}`]: [{ type: 'frame', name: `${title}: обозначения`, box: [3000, 0, 500, 500] }, { type: 'frame', name: `${title}: как будет`, box: [0, 1000, 2000, 600], kids: [txt('Как будет', 'Как будет', 60, 1010, 32), ...list, arrow('M600,1550L700,1550'), arrow('M600,1570L700,1570')] }] })
before(async () => {
  service = await builder(socket)
  s = await site(hub, join(tmp, 'plan.db'), { buildSocket: socket })
  await s.fill()
  assert.equal((await s.put('129', pay())).status, 201)
  const me = s.app.core.users.get('maxim')!
  s.app.core.createScreen(me, { id: '77', title: 'Пустой', group: 'Все', spec: { goal: 'x' } })
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1(), ...two('П3', 'Касса', [step('Касса', 'Касса', 'П3.1.1', '№129', 100, 1100)]), ...two('П4', 'Курьер', [step('Курьер', 'Курьер', 'П4.1.1', '№77', 100, 1100)]) })).schemes)
  // на схеме П1 у «Отмены» остаётся только №41
  const raw = s.app.processes.raw('П1')
  for (const n of raw.sheets[0].nodes) n.screens = n.screens.filter((x) => x !== '129')
  s.app.processes.save([raw])
  if (!skip) b = await chromium.launch()
})
after(async () => { await b?.close(); service.kill(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const open = async (who: string, w: number, height: number, o = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height }, ...o }), [name, value] = s.heads[who].cookie.split('=')
  await ctx.addCookies([{ name, value, url: s.base }])
  const page = await ctx.newPage()
  page.setDefaultTimeout(9000); page.on('pageerror', (e: Error) => errors.push(e.message))
  return page
}
const inside = (p: any) => p.frameLocator('#run iframe')

test('экраны процесса: по ходу стрелок, потом назвавшие себя сами; чужие отдельно', async () => {
  const r = (await s.call('maxim', 'GET', `${P1}/run`)).body
  assert.deepEqual(r.screens.map((x: any) => [x.id, x.piece]), [['32', true], ['34', true], ['41', false]])
  assert.deepEqual([r.missing, r.other, r.build, r.stale, r.guest], [['41'], { 129: [{ id: 'П3', title: 'Касса' }], 77: [{ id: 'П4', title: 'Курьер' }] }, null, true, false])
  // стрелки важнее положения на листе
  const n = (id: string, x: number, kind = 'step') => ({ id, x, y: 0, w: 1, h: 1, kind }) as any
  assert.deepEqual(walk({ nodes: [n('в', 1), n('б', 5), n('а', 9), n('с', 20, 'start')], edges: [{ from: 'с', to: 'а' }, { from: 'а', to: 'б' }, { from: 'б', to: 'в' }] } as any).map((x) => x.id), ['с', 'а', 'б', 'в'])
  assert.deepEqual((await s.call('maxim', 'GET', '/api/screens/34')).body.processes, [{ id: 'П1', title: 'Заказ' }])
  // отложенный экран в процессе не участвует
  s.app.core.plan.update(s.app.core.users.get('maxim')!, [{ op: 'backlog', screens: ['41'], why: 'потом' }])
  assert.deepEqual((await s.call('maxim', 'GET', `${P1}/run`)).body.missing, [])
  s.app.core.plan.update(s.app.core.users.get('maxim')!, [{ op: 'restore', screens: ['41'] }])
})

test('сборка процесса: общая, из кэша, в «Новое» не пишется', async () => {
  const events = () => (s.app.core.db.prepare("SELECT count(*) c FROM events WHERE kind = 'prototype'").get() as any).c, was = events()
  const r = await s.call('agent-maxim', 'POST', '/api/builds', { process: 'П1' })
  assert.deepEqual([r.status, r.body.fresh, r.body.build.kind, r.body.process.missing, events() - was], [200, true, 'main', ['41'], 0])
  assert.match(r.body.process.url, /#\/schemes\/%D0%9F1\/p-$/)
  assert.equal((await s.call('maxim', 'POST', '/api/builds', { process: 'П3' })).body.fresh, false)
  assert.equal((await s.call('maxim', 'GET', `${P1}/run`)).body.stale, false)
  assert.equal((await s.call('agent-anna', 'POST', '/api/builds', { process: 'П1' })).status, 403)
  assert.equal((await s.call('maxim', 'POST', '/api/builds', { process: 'П9' })).status, 404)
  await s.call('maxim', 'POST', '/api/builds', {})
  assert.equal(events() - was, 0, 'та же сборка')
})

test('одно обсуждение: схема, место в прототипе и тема; прочее только числом; ширина переживает хаб', async () => {
  const n = s.app.builds.last()!.n, note = (id: string, body: object) => s.call('maxim', 'POST', `/api/screens/${encodeURIComponent(id)}/notes`, body)
  const spot = (await note('34', { text: 'Кнопка не видна', place: { build: n, state: 'deposit', x: 0.5, y: 0.5, side: 'tablet' } })).body.note_id
  assert.equal((await note('34', { text: 'x', place: { build: n, state: 'deposit', x: 0.5, y: 0.5, side: 'watch' } })).status, 400)
  const plain = (await note('34', { text: 'К снимку' })).body.note_id, theme = (await note('32', { text: 'Общее' })).body.note_id
  s.app.core.themes.turn(s.app.core.users.get('maxim')!, theme, { title: 'Как называть резерв', screens: ['32', '129'] })
  await note('общие', { text: 'О шаге', scheme: { process: 'П1', step: 'П1-И5' } })
  const t = (await s.call('maxim', 'GET', `${P1}/notes`)).body
  assert.deepEqual([t.notes.map((x: any) => x.text), t.cards.map((c: any) => [c.id, c.notes.map((x: any) => x.id)]), t.themes.map((x: any) => x.title), t.more], [['О шаге'], [['34', [spot]]], ['Как называть резерв'], 1])
  // экран темы входит и в П3: тема видна в обоих процессах
  assert.deepEqual((await s.call('maxim', 'GET', `/api/processes/${encodeURIComponent('П3')}/notes`)).body.themes.map((x: any) => x.title), ['Как называть резерв'])
  const text = (await s.call('agent-vitaly', 'GET', `${P1}/text`)).body.text
  assert.match(text, /Экраны процесса: 3, в прототипе 2[\s\S]*34 \| Выдача и оплата \| есть \| не согласовано[\s\S]*Запуск процесса: http[\s\S]*Незакрытые места в прототипе: 1\nnote_id \d+, экран №34, состояние deposit[\s\S]*Как называть резерв[\s\S]*Ещё незакрытых веток в карточках экранов: 1/)
  s.app.hub.writeAll()
  const db = openDb(':memory:'); restore(db, hub)
  assert.deepEqual(new Core(db, USERS).getScreen('34').notes.find((x) => x.id === spot)!.place, { build: n, state: 'deposit', x: 0.5, y: 0.5, side: 'tablet' })
  cpSync(hub, join(tmp, 'hub2'), { recursive: true })
  assert.ok(plain > spot && clean)
})

test('путь по процессу: шаг, чужой процесс остановлен, назад, место и заново', { skip }, async () => {
  const p = await open('maxim', 1280, 900)
  await p.goto(s.base + P)
  await p.locator('#scheme text').first().waitFor()
  // отметка на шагах, у которых экран готов, и запуск с блока
  assert.equal(await p.locator('.pin.got').count(), 2)
  await p.locator('#scheme text', { hasText: 'Выдача и оплата' }).first().click()
  await p.getByRole('button', { name: 'Открыть в прототипе', exact: true }).click()
  await inside(p).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  assert.match(decodeURIComponent(p.url()), /П1\/p-34\?state=default$/)
  await p.getByRole('button', { name: 'Шаг', exact: true }).click()
  await p.locator('.ppan').getByRole('heading', { name: /Выдача и оплата.*П1-И5/ }).waitFor()
  await p.getByRole('toolbar', { name: 'Инструменты' }).getByRole('button', { name: 'Комментарий к точке' }).waitFor()
  // кнопка ведёт в П3
  await inside(p).getByRole('button', { name: 'Способ оплаты' }).click()
  await p.getByRole('heading', { name: 'Это процесс П3. Касса' }).waitFor()
  await p.getByRole('button', { name: 'Назад', exact: true }).click()
  await inside(p).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await p.locator('.rcover').waitFor({ state: 'hidden' })
  // введённое и набранный комментарий переживают переключение и чужое событие
  await inside(p).getByRole('button', { name: 'Выдать' }).click()
  await inside(p).getByRole('dialog').waitFor()
  await p.locator('.ppan').getByRole('button', { name: /^Обсуждение \d|^Обсуждение$/ }).first().click()
  await p.locator('.ppan textarea').last().fill('Недописанное')
  await p.getByRole('button', { name: 'Схема', exact: true }).click()
  await p.locator('#scheme text').first().waitFor()
  assert.equal(await p.locator('.ppan textarea').last().inputValue(), 'Недописанное')
  await s.call('andrey', 'POST', '/api/screens/129/notes', { text: 'Чужое событие' })
  await p.waitForTimeout(700)
  await p.getByRole('button', { name: 'Прототип', exact: true }).click()
  await inside(p).getByRole('dialog').waitFor()
  assert.equal(await p.locator('.ppan textarea').last().inputValue(), 'Недописанное')
  // место на экране: комментарий уходит в карточку №34
  await p.getByRole('button', { name: 'Комментарий к точке' }).click()
  await p.waitForTimeout(150)
  const f = await p.locator('#run iframe').boundingBox()
  await p.mouse.click(f.x + f.width / 2, f.y + f.height * 0.3)
  const win = p.getByRole('dialog', { name: 'Новый комментарий' })
  await win.getByText('Точка, №34, К оплате').waitFor()
  await win.locator('textarea').fill('Кнопку выше')
  await win.getByRole('button', { name: 'Отправить' }).click()
  await p.locator('.ppan .mrow', { hasText: 'Кнопку выше' }).waitFor()
  const n = s.app.core.getScreen('34').notes.find((x) => x.text === 'Кнопку выше')!
  assert.deepEqual([n.place!.state, n.place!.side, Math.abs(n.place!.x - 0.5) < 0.02], ['default', undefined, true])
  // рамка та же: окно «Выдать?» всё ещё открыто
  assert.equal(await inside(p).getByRole('dialog').count(), 1)
  await p.getByRole('button', { name: 'Начать заново' }).click()
  await inside(p).getByText('№101. Дрель').waitFor()
  await p.waitForURL((u: URL) => /П1\/p-32/.test(decodeURIComponent(u.href)))
  await p.context().close()
})

test('ветка открывает своё место: экран, состояние и ширину; ссылка на место работает', { skip }, async () => {
  const p = await open('andrey', 1280, 900), n = s.app.core.getScreen('34').notes.find((x) => x.text === 'Кнопка не видна')!
  await p.goto(`${s.base}${P}/note-${n.id}`)
  await inside(p).getByText('Депозит 100 BYN').waitFor()
  assert.equal(await p.getByRole('button', { name: 'Планшет', exact: true }).getAttribute('aria-pressed'), 'true')
  const win = p.getByRole('dialog', { name: `Ветка ${n.id}` })
  await win.getByText('Кнопка не видна').waitFor()
  await p.locator(`.mpin[data-note="${n.id}"]`).waitFor()
  assert.equal(Math.round((await p.locator('#run iframe').evaluate((e: any) => e.clientWidth))), 820 - 2)
  await p.getByRole('button', { name: /^Показать место: ветка \d+, №34/ }).last().click()
  await inside(p).getByText('К оплате 60 BYN').waitFor()
  assert.equal(await p.getByRole('button', { name: 'Телефон', exact: true }).getAttribute('aria-pressed'), 'true')
  // фильтр
  await p.getByRole('button', { name: /^Решённые/ }).click()
  await p.getByText('Решённых веток ещё нет').waitFor()
  await p.context().close()
})

test('состояния больше нет: открывается та сборка, к которой писали', { skip }, async () => {
  const n = s.app.core.getScreen('34').notes.find((x) => x.text === 'Кнопка не видна')!, was = s.app.builds.last()!.n
  const p34 = piece('34')
  assert.equal((await s.put('34', { 'screen.json': p34['screen.json'].replace(/"deposit": "[^"]+", /, '') })).status, 201)
  const p = await open('maxim', 1280, 900)
  await p.goto(`${s.base}${P}/p-32`)
  // состав изменился: собралось само
  await inside(p).getByText('№101. Дрель').waitFor()
  assert.equal(s.app.builds.last()!.n, was + 1)
  await p.locator('.sthread', { hasText: 'Кнопка не видна' }).getByText(`писали к сборке ${was}`).waitFor()
  await p.locator('.sthread', { hasText: 'Кнопка не видна' }).getByRole('button', { name: /Показать место/ }).click()
  await p.getByText(`Открыта сборка ${was}, есть новее.`).waitFor()
  await inside(p).getByText('Депозит 100 BYN').waitFor()
  await p.getByRole('button', { name: 'Обновить' }).click()
  await p.locator('.rnote').waitFor({ state: 'detached' })
  await s.put('34', { 'screen.json': p34['screen.json'] })
  assert.ok(n.id)
  await p.context().close()
})

test('согласовать процесс: номера экранов, вопросы отдельно, об открытых ветках предупреждает', { skip }, async () => {
  const p = await open('vitaly', 1600, 900)
  await s.call('maxim', 'POST', '/api/screens/41/editions', { base_n: s.app.core.getScreen('41').latest_n, spec: { goal: 'Отмена', ask: ['Кому вернуть?'] }, why: 'вопрос' })
  await p.goto(s.base + P)
  await p.getByText('Согласовано 0 из 3').waitFor()
  await p.getByRole('button', { name: 'Согласовать процесс' }).click()
  const d = p.locator('dialog[open]')
  await d.getByText(/Экранов: 2 \(№32, №34\).*Не войдут: №41, есть открытый вопрос.*Открытых веток: [1-9]/).waitFor()
  await d.getByRole('button', { name: 'Прочитал и согласен' }).click()
  await p.getByText('Согласовано: 2').waitFor()
  for (const id of ['32', '34']) assert.ok(s.app.core.getScreen(id).proposal!.votes.some((v: any) => v.user_id === 'vitaly'), id)
  await p.context().close()
})

test('согласовать рядом с прототипом: ТЗ экрана, «Согласен, дальше», остальные по порядку', { skip }, async () => {
  const p = await open('andrey', 1280, 900), votes = (id: string) => s.app.core.getScreen(id).proposal!.votes.filter((v: any) => v.user_id === 'andrey').length
  await p.goto(`${s.base}/#/review`)
  await p.locator('.agr', { hasText: 'П1. Заказ' }).getByRole('link', { name: 'Смотреть по одному' }).click()
  await inside(p).getByText('№101. Дрель').waitFor()
  await p.locator('.pspec').getByRole('heading', { name: '№32. Список заказов' }).waitFor()
  await p.locator('.pspec').getByText('Проверка 32').waitFor()
  await p.locator('.pspec').getByText(/Согласны: Виталий/).waitFor()
  await p.getByRole('button', { name: 'Согласен, дальше №34' }).click()
  await inside(p).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await p.locator('.pspec').getByRole('heading', { name: '№34. Выдача и оплата' }).waitFor()
  assert.deepEqual([votes('32'), votes('34')], [1, 0])
  // №41 с открытым вопросом в очередь не попал
  await p.getByRole('button', { name: 'Согласен', exact: true }).click()
  await p.getByText('В этом процессе вашего ответа ничего не ждёт.').waitFor()
  assert.equal(votes('34'), 1)
  // не согласен: то же окно возражения, что на карточке
  await p.context().close()
  const m = await open('maxim', 390, 844, { hasTouch: true, isMobile: true })
  await m.goto(`${s.base}${P}/p-34?spec=1`)
  await m.locator('.pspec').getByRole('button', { name: 'Не согласен' }).tap()
  await m.locator('dialog[open]').waitFor()
  assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await m.context().close()
})

test('телефон: прототип на всё окно, обсуждение снизу, с клавиатуры тоже', { skip }, async () => {
  const p = await open('maxim', 390, 844, { hasTouch: true, isMobile: true })
  await p.goto(`${s.base}${P}/p-34`)
  await inside(p).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await p.locator('#splash').waitFor({ state: 'detached' })
  // под прототипом только панель инструментов
  const f = await p.locator('#run iframe').boundingBox(), d = await p.getByRole('toolbar', { name: 'Инструменты' }).boundingBox()
  assert.deepEqual([Math.round(f.width), f.y < 60, Math.abs(f.y + f.height - d.y) < 2, Math.round(d.y + d.height), d.height < 80], [390, true, true, 844, true])
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.ok((await p.locator('.rbar .cut').boundingBox()).width > 80, 'номер экрана виден')
  await p.locator('.rtalk').tap()
  const box = await p.locator('.ppan').boundingBox()
  assert.ok(box.y > 200 && Math.round(box.y + box.height) === 844, JSON.stringify(box))
  await p.getByRole('button', { name: 'Свернуть обсуждение' }).tap()
  // назад к схеме: «⋯», с клавиатуры тоже
  await p.getByRole('button', { name: 'Ещё действия' }).first().focus(); await p.keyboard.press('Enter')
  await p.getByRole('menuitem', { name: 'Схема процесса' }).focus(); await p.keyboard.press('Enter')
  await p.locator('#scheme text').first().waitFor()
  await p.goto(`${s.base}${P}/p-34`); await inside(p).getByRole('heading', { name: 'Выдача заказа' }).waitFor()
  await p.goto(s.base + P)
  await p.locator('#scheme text').first().waitFor()
  await p.context().close()
})

test('нет кусочков и нет службы: страница объясняет, схема и обсуждение работают', { skip }, async () => {
  const p = await open('maxim', 820, 1000)
  await p.goto(`${s.base}/#/schemes/${encodeURIComponent('П4')}/p-`)
  await p.getByRole('heading', { name: 'Прототипа этого процесса ещё нет' }).waitFor()
  await p.locator('#stage').getByRole('link', { name: '№77. Пустой' }).waitFor()
  service.kill(); await new Promise((r) => service.once('exit', r))
  ;(s.app.builds as any).seen.at = 0
  await s.put('32', { 'screen.tsx': `${piece('32')['screen.tsx']}\n` })
  await p.goto(`${s.base}${P}/p-`)
  // готовая сборка открывается и без службы, рядом причина
  await inside(p).getByText('№101. Дрель').waitFor()
  await p.getByText(/экраны с тех пор изменились. Служба сборки сейчас не отвечает/).waitFor()
  s.app.core.db.prepare('DELETE FROM builds').run()
  await p.goto(`${s.base}/#/news`); await p.goto(`${s.base}${P}/p-`)
  await p.getByRole('heading', { name: 'Прототип сейчас не открыть' }).waitFor()
  await p.getByText('Служба сборки сейчас не отвечает. Схема и обсуждение работают.').waitFor()
  // без прототипа ТЗ всё равно читают и согласуют
  await p.goto(`${s.base}/#/schemes/${encodeURIComponent('П4')}/p-77?spec=1`)
  await p.locator('.pspec').getByRole('heading', { name: '№77. Пустой' }).waitFor()
  await p.locator('.pspec').getByRole('button', { name: 'Согласен', exact: true }).click()
  await p.locator('.pspec').getByText('Ждёт остальных').waitFor()
  assert.equal(s.app.core.getScreen('77').proposal!.votes.length, 1)
  await p.goto(`${s.base}${P}/p-`)
  await p.getByRole('button', { name: 'Схема', exact: true }).click()
  await p.locator('#scheme text').first().waitFor()
  await p.getByRole('button', { name: /^Обсуждение: \d/ }).click()
  await p.locator('.ppan').getByRole('button', { name: /^Обсуждение \d/ }).first().click()
  await p.locator('.ppan .mrow', { hasText: 'О шаге' }).waitFor({ state: 'attached' })
  assert.deepEqual(errors, [])
  await p.context().close()
})
