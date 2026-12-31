import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { known, nowAt } from '../public/routes.js'
import { readSchemes } from '../src/penpot.ts'
import { arrow, penpot, process1, step, txt } from './penpot.ts'
import { chromium, site, type Site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'menu-')), skip = !chromium, errors: string[] = []
let s: Site, b: any, note = 0, theme = 0, stage = 0
const me = (id = 'maxim') => s.app.core.users.get(id)!
before(async () => {
  s = await site(join(tmp, 'hub')); await s.fill()
  const c = s.app.core
  for (const id of ['200', '201', '202']) c.createScreen(me(), { id, title: `Экран ${id}`, group: 'Прежняя группа', spec: { goal: 'x' } })
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1(), 'П3. Касса': [{ type: 'frame', name: 'Касса: обозначения', box: [3000, 0, 500, 500] }, { type: 'frame', name: 'Касса: как будет', box: [0, 1000, 2000, 600], kids: [txt('Как будет', 'Как будет', 60, 1010, 32), step('Касса', 'Касса', 'П3.1.1', '№34, 200', 100, 1100), arrow('M600,1550L700,1550'), arrow('M600,1570L700,1570')] }] })).schemes)
  c.plan.update(me(), [{ op: 'add', title: 'Заказы', key: 'orders', gives: 'Выдача', launch: true, screens: ['32', '34', '201'], hours: 10 }, { op: 'add', title: 'Касса', key: 'till', gives: 'Деньги', launch: true, process: ['П3.1'], screens: ['129'], hours: 5 }])
  stage = c.plan.view().stages[0].stage_id
  c.plan.update(me(), [{ op: 'backlog', screens: ['202'], why: 'потом' }])
  note = c.addNote(me(), '34', 'Кнопка мелкая', []).note_id
  theme = c.addNote(me(), '32', 'Общее', []).note_id
  c.themes.turn(me(), theme, { title: 'Как называть резерв', screens: ['34'] })
  assert.equal((await s.call('maxim', 'POST', '/api/issues', { screen_id: '34', text: 'Не печатает чек', type: 'bug' })).status, 201)
  c.links.update(me(), [{ op: 'add', from: '201', action: 'Дальше', to: null }])
  s.app.talks.add(me(), { process: 'П1', step: 'П1-И5' }, { text: 'О шаге' })
  if (!skip) b = await chromium.launch()
})
after(async () => { await b?.close(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const open = async (who: string, w = 1280, height = 900, o = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height }, ...o }), [name, value] = s.heads[who].cookie.split('=')
  await ctx.addCookies([{ name, value, url: s.base }])
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000); p.on('pageerror', (e: Error) => errors.push(e.message))
  return p
}

test('старые адреса: каждый ведёт на новое место, нынешние не меняются', () => {
  const old: Record<string, string> = {
    '/': '/project', '/plan': '/project', '/plan/6': '/project/b-6', '/progress': '/project', '/progress/board': '/project/board', '/issues': '/talk/issues',
    '/flow': '/screens', '/flow/all': '/screens', '/flow/g-3': '/screens', '/flow/g-none': '/screens', '/flow/s-34': '/s/34', '/flow/s-4%D0%B0': '/s/4%D0%B0', '/flow/p-32,34': '/screens/i-32,34',
  }
  for (const [from, to] of Object.entries(old)) { assert.equal(nowAt(from), to, from); assert.ok(known(to), to); assert.equal(nowAt(to), to, `${to} не должен вести дальше`) }
  for (const same of ['/s/34', '/s/34/note-5', '/s/34/poll-2', '/s/34/ed-3', '/s/34/edit', '/s/ui-kit', '/t/12', '/t/12/note-7', '/news', '/tables', '/tables/calendar', '/review', '/talk', '/proto', '/proto/old', '/settings', '/guide', '/new', '/play/', '/play/34?state=paid&build=2', '/schemes', '/schemes/%D0%9F1/note-5', '/schemes/%D0%9F1/p-34?state=paid', '/project/graph', '/screens/f-off']) { assert.equal(nowAt(same), same); assert.ok(known(same), same) }
  assert.equal(known('/nope'), false)
})

test('обзор: блоки, процессы, остаток, кнопки без экрана', async () => {
  const o = (await s.call('maxim', 'GET', '/api/overview')).body
  assert.deepEqual(o.processes.map((p: any) => [p.id, p.screens, p.talks]), [['П1', ['32', '34', '129', '41'], 2], ['П3', ['34', '200'], 1]])
  assert.deepEqual([o.rest, o.gaps, o.missing, o.blocks.map((x: any) => x.screens)], [['201'], ['201'], ['201'], [['32', '34', '201'], ['129']]])
  // процессы блока: названные в поле, иначе по экранам
  assert.deepEqual((await s.call('maxim', 'GET', '/api/plan')).body.stages.map((x: any) => x.processes.map((p: any) => p.id)), [['П1', 'П3'], ['П3']])
  assert.equal((await s.call(null, 'GET', '/api/overview')).status, 401)
})

test('старые ссылки в браузере открывают нужное место', { skip }, async () => {
  const p = await open('maxim')
  const at = async (from: string, to: RegExp, what: any) => { await p.goto(`${s.base}/#/guide`); await p.goto(`${s.base}/#${from}`); await what.first().waitFor(); assert.match(decodeURIComponent(p.url()), to, from) }
  const head = (t: string) => p.getByRole('heading', { name: t, exact: true })
  await at('/', /#\/project$/, p.locator('.blk'))
  await at('/plan', /#\/project$/, p.locator('.blk'))
  await at(`/plan/${stage}`, new RegExp(`#/project/b-${stage}$`), p.locator('.pside').getByText('Выдача'))
  await at('/progress', /#\/project$/, p.locator('.blk'))
  await at('/progress/board', /#\/project\/board$/, p.locator('.board'))
  await at('/issues', /#\/talk\/issues$/, p.locator('.irow', { hasText: 'Не печатает чек' }))
  for (const x of ['/flow', '/flow/all', '/flow/g-3']) await at(x, /#\/screens$/, head('Экраны'))
  await at('/flow/s-34', /#\/s\/34$/, p.getByRole('heading', { name: '№34. Выдача и оплата' }))
  await at('/flow/p-32,34', /#\/screens\/i-32,34$/, p.getByText('Выбраны: №32, №34'))
  assert.equal(await p.locator('.card').count(), 2)
  await at(`/s/34/note-${note}`, new RegExp(`#/s/34/note-${note}$`), p.locator(`#at-note-${note}.hit`))
  await at(`/t/${theme}`, new RegExp(`#/t/${theme}$`), p.getByText('Как называть резерв'))
  await at('/news', /#\/news$/, head('Что нового'))
  await at('/tables', /#\/tables$/, head('Таблицы'))
  await at('/s/ui-kit', /#\/s\/ui-kit$/, head('Прототип'))
  await at('/proto', /#\/proto$/, head('Прототип'))
  await at('/review', /#\/review$/, head('Согласование'))
  await at('/settings', /#\/settings$/, head('Профиль и уведомления'))
  await at('/new', /#\/new$/, head('Новый экран'))
  await at('/schemes/П1', /#\/schemes\/П1$/, p.locator('#scheme text'))
  await p.goto(`${s.base}/#/nope`)
  await p.getByText('Такой страницы нет, открыли проект').waitFor()
  assert.match(p.url(), /#\/project$/)
  await p.context().close()
})

test('меню: пять пунктов, колокольчик, поиск; карты-схемы и «Хода работ» нет', { skip }, async () => {
  const p = await open('maxim'), nav = p.getByRole('navigation', { name: 'Разделы' })
  await p.goto(`${s.base}/`)
  await p.locator('.blk').first().waitFor()
  assert.deepEqual(await nav.locator('a > span:not(.num)').allInnerTexts(), ['Проект', 'Процессы', 'Прототип', 'Обсуждения', 'Согласование'])
  await p.getByRole('link', { name: 'Найти экран' }).click()
  await p.getByRole('searchbox', { name: 'Поиск' }).waitFor()
  assert.equal(await p.evaluate(() => (document.activeElement as any).dataset.draft), 'search')
  await p.keyboard.type('Способ')
  await p.locator('.card', { hasText: 'Способ оплаты' }).waitFor()
  await p.waitForFunction(() => document.querySelectorAll('.card').length === 1)
  await p.getByRole('link', { name: /^Новое/ }).click()
  await p.getByRole('heading', { name: 'Что нового' }).waitFor()
  await p.getByRole('button', { name: /^Меню, / }).click()
  assert.deepEqual((await p.locator('.user [role=menuitem]:visible').allInnerTexts()).slice(0, 3), ['Экраны', 'Таблицы', 'Добавить экран'])
  for (const x of ['/screens', '/project', '/s/34', `/t/${theme}`]) { await p.goto(`${s.base}/#${x}`); await p.waitForTimeout(250); assert.equal(await p.locator('a[href*="#/flow"], a[href*="#/progress"], a[href="#/issues"]').count(), 0, x) }
  await p.context().close()
})

test('«Экраны»: по блокам, в конце без блока и бэклог, новые фильтры, прежних групп нет', { skip }, async () => {
  const p = await open('maxim')
  await p.goto(`${s.base}/#/screens`)
  const groups = () => p.locator('summary.group h2').allInnerTexts()
  await p.locator('.card').first().waitFor()
  assert.deepEqual(await groups(), ['Заказы', 'Касса', 'Без блока', 'Бэклог', 'Общее'])
  assert.equal(await p.getByText('Прежняя группа').count(), 0)
  await p.getByRole('button', { name: /^Экран не указан/ }).click()
  assert.deepEqual([await p.locator('.card').count(), await p.locator('.card b').first().innerText()], [1, 'Экран 201'])
  await p.getByRole('button', { name: /^Нет на схемах/ }).click()
  assert.deepEqual([await p.locator('.card').count(), await groups()], [1, ['Заказы']])
  await p.getByRole('button', { name: /^Все/ }).click()
  await p.getByLabel('Блок').selectOption({ label: 'Бэклог' })
  assert.equal(await p.locator('.card').count(), 1)
  await p.locator('.card').click()
  await p.goto(`${s.base}/#/s/34`)
  await p.getByText('Входит в процессы').getByRole('link', { name: 'П3. Касса' }).waitFor()
  await p.goto(`${s.base}/#/s/32`)
  await p.getByText('Входит в процесс ').getByRole('link', { name: 'П1. Заказ' }).click()
  await p.locator('.ppan').getByRole('heading', { name: /Заказы/ }).waitFor()
  await p.context().close()
})

test('«Обсуждения»: ошибки рядом с темами, адрес хранит фильтр', { skip }, async () => {
  const p = await open('vitaly')
  await p.goto(`${s.base}/#/talk`)
  await p.locator('.topic', { hasText: 'Кнопка мелкая' }).waitFor()
  assert.equal(await p.locator('.topic', { hasText: 'Не печатает чек' }).count(), 0)
  await p.getByRole('button', { name: /^Ошибки/ }).first().click()
  await p.locator('.irow', { hasText: 'Не печатает чек' }).or(p.getByText('От вас сейчас ничего не ждут')).first().waitFor()
  await p.getByRole('group', { name: 'Какие замечания' }).getByRole('button', { name: /^Все/ }).click()
  await p.locator('.irow', { hasText: 'Не печатает чек' }).waitFor()
  assert.match(p.url(), /#\/talk\/issues$/)
  await p.reload()
  await p.getByText('Что исправить в приложении').waitFor()
  await p.getByRole('button', { name: 'Сообщить о проблеме' }).waitFor()
  await p.context().close()
})

test('«Согласование»: процесс целиком, что мешает, экран из двух процессов один раз', { skip }, async () => {
  await s.call('andrey', 'POST', '/api/screens/41/editions', { base_n: await s.latest('41'), spec: { goal: 'x', ask: ['Кому вернуть?'] }, why: 'вопрос' })
  const e129 = s.app.core.getScreen('129').proposal!.id
  await s.call('andrey', 'POST', `/api/editions/${e129}/vote`, { vote: 'no', reason: 'Не так' })
  s.app.core.createScreen(s.app.core.users.get('maxim')!, { id: '300', title: 'Лишний', group: 'Все', skip: true, why: 'Пока не нужен' })
  const p = await open('vitaly'), part = (t: string) => p.locator('.panel', { has: p.getByRole('heading', { name: t, exact: true }) })
  await p.goto(`${s.base}/#/review`)
  const one = part('П1. Заказ')
  await one.getByText('Согласовано 0 из 4').waitFor()
  // счётчик обещает ровно то, за что здесь можно проголосовать: технических data и app в нём нет
  await part('Предложено не делать').getByText('№300').waitFor()
  const picks = await p.locator('[data-pick]:not([disabled])').evaluateAll((all: any[]) => [...new Set(all.map((x) => x.dataset.pick))].length)
  await p.getByText(new RegExp(`Вашего ответа ждут: ${picks}\\. Нужны все трое\\. Ещё 1 экран пока не согласовать`)).waitFor()
  assert.equal(await p.getByRole('link', { name: /Согласование/ }).locator('.num').innerText(), String(picks))
  await one.getByText('Вопросов: 1').waitFor(); await one.getByText('Открытых веток: 2').waitFor(); await one.getByText('С возражением: 1').waitFor()
  await one.getByText('Осталось согласовать: 4').click()
  await one.locator('.rev', { hasText: '№41' }).getByText('1 открытый вопрос').waitFor()
  assert.equal(await one.getByRole('checkbox', { name: 'Выбрать №41' }).isDisabled(), true)
  await one.locator('.rev', { hasText: '№129' }).getByText(/Возражает: Андрей/).waitFor()
  await one.locator('.rev', { hasText: '№32' }).getByText('Прочитать ТЗ').click()
  await one.getByText('Проверка 32').waitFor()
  // без процесса: по блокам
  await p.getByRole('heading', { name: 'Остальные' }).waitFor()
  await part('1. Заказы').getByText('Согласовано 0 из 1').waitFor()
  await one.getByRole('button', { name: 'Согласовать процесс' }).click()
  const d = p.locator('dialog[open]')
  await d.getByText(/№32, №34.*Не войдут: №41, есть открытый вопрос.*Открытых веток: 2/).waitFor()
  await d.getByRole('button', { name: 'Прочитал и согласен' }).click()
  await p.getByText(/Согласовано: 3/).waitFor()
  const votes = (id: string) => s.app.core.getScreen(id).proposal!.votes.filter((v: any) => v.user_id === 'vitaly').length
  assert.deepEqual([votes('32'), votes('34'), votes('41')], [1, 1, 0])
  // №34 входит и в П3: там за него голосовать уже не нужно
  await part('П3. Касса').getByRole('button', { name: 'Согласовать процесс' }).click()
  await p.locator('dialog[open]').getByText(/Экранов: 1 \(№200\)/).waitFor()
  await p.locator('dialog[open]').getByRole('button', { name: 'Отмена' }).click()
  for (const u of ['andrey', 'maxim']) for (const id of ['32', '34']) await s.call(u, 'POST', `/api/editions/${s.app.core.getScreen(id).proposal!.id}/vote`, { vote: 'yes' })
  await one.getByText('Согласовано 2 из 4').waitFor()
  await part('П3. Касса').getByText('Согласовано 1 из 2').waitFor()
  await p.context().close()
})

test('телефон: внизу пять пунктов, вверху колокольчик и поиск, ничего не шире окна', { skip }, async () => {
  const p = await open('vitaly', 390, 844, { hasTouch: true, isMobile: true })
  await p.goto(`${s.base}/#/project`)
  await p.locator('#splash').waitFor({ state: 'detached' })
  const tabs = p.locator('.side nav .tab'), size = await tabs.evaluateAll((l: any[]) => l.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.height) >= 44, r.right <= innerWidth + 1, e.querySelector('span').scrollWidth <= e.querySelector('span').clientWidth + 1] }))
  assert.deepEqual(size, Array(5).fill([true, true, true]))
  for (const x of ['screens', 'talk', 'talk/issues', 'review', 'proto', 's/ui-kit', 's/34', 'news']) { await p.goto(`${s.base}/#/${x}`); await p.waitForTimeout(300); assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, x) }
  await p.getByRole('link', { name: 'Найти экран' }).tap()
  await p.getByRole('heading', { name: 'Экраны', exact: true }).waitFor()
  // с клавиатуры: меню пользователя
  await p.getByRole('button', { name: /^Меню, / }).focus(); await p.keyboard.press('Enter')
  await p.getByRole('menuitem', { name: 'Таблицы' }).waitFor()
  assert.deepEqual(errors, [])
  await p.context().close()
})
