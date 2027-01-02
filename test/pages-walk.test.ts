// Меню, списки, проект и прежние адреса в браузере: то же, что проверяли на прежних страницах.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { applyMove, readMove } from '../src/move.ts'
import { readSchemes } from '../src/penpot.ts'
import { browser, narrow, skip } from './browser.ts'
import { penpot, process1 } from './penpot.ts'
import { type Site, site, withTables } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'pwalk-')), P = encodeURIComponent('П1')
let s: Site, t: Site, b: Awaited<ReturnType<typeof browser>>, c: Awaited<ReturnType<typeof browser>>, note = 0, theme = 0
before(async () => {
  s = await site(join(tmp, 'hub')); await s.fill(); const k = s.app.core, me = k.users.get('maxim')!
  for (const id of ['200', '201']) k.createScreen(me, { id, title: `Экран ${id}`, group: 'Группа', spec: { goal: 'x' } })
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes)
  note = k.addNote(me, '34', 'Кнопка мелкая', []).note_id; theme = k.addNote(me, '32', 'Общее', []).note_id; k.themes.turn(me, theme, { title: 'Как называть резерв', screens: ['34'] })
  await s.call('maxim', 'POST', '/api/issues', { screen_id: '34', text: 'Не печатает чек', type: 'bug' })
  t = await withTables(join(tmp, 'hub2'))
  if (!skip) [b, c] = await Promise.all([browser(s), browser(t)])
})
after(async () => { for (const x of [b, c]) { if (process.env.SHOTS) await x?.shots(process.env.SHOTS); await x?.b.close() } for (const x of [s, t]) { x.app.server.closeAllConnections(); await x.app.close() } rmSync(tmp, { recursive: true, force: true }) })
const h1 = (p: any, name: string | RegExp) => p.getByRole('heading', { level: 1, name }).first().waitFor()

test('старые адреса открывают то же место, нынешние не меняются', { skip }, async () => {
  const p = await b.open('maxim'), at = async (from: string, to: RegExp, seen: string | RegExp) => { await p.goto(`${s.base}/#/news`); await h1(p, 'Новое'); await p.goto(`${s.base}/#${from}`); await p.getByText(seen).first().waitFor(); assert.match(decodeURIComponent(p.url()), to, from) }
  for (const x of ['/plan', '/progress', '/project/graph']) await at(x, /#\/project$/, 'Блоки')
  await at('/progress/board', /#\/project\/board$/, 'Можно брать'); await at('/issues', /#\/talk\/issues$/, 'Не печатает чек')
  for (const x of ['/flow', '/flow/all', '/flow/g-3', '/screens/i-32,34']) await at(x, /#\/screens$/, 'Остальные экраны')
  await at('/flow/s-34', /П1\/proto\/34$/, '№34. Выдача и оплата'); await at('/s/34', /П1\/proto\/34$/, '№34. Выдача и оплата')
  await at(`/s/34/note-${note}`, /panel=talk&note=/, 'Кнопка мелкая'); await at('/s/34/edit', /edit=1/, 'Изменить ТЗ'); await at('/s/34/ed-1', /panel=history/, 'Ещё ничего не принято')
  await at(`/t/${theme}`, new RegExp(`#/t/${theme}$`), 'Как называть резерв'); await at('/review', /#\/waits$/, 'Ждёт меня'); await at('/talk/mine', /#\/talk$/, 'Обсуждения')
  await at('/tables', /#\/project\/tables$/, 'Таблицы'); await at('/schemes/П1', /#\/p\/П1\/scheme$/, 'Версии'); await at('/schemes', /#\/$/, 'Все процессы'); await at('/proto', /#\/app/, 'Всё приложение'); await at('/guide', /#\/base$/, 'База знаний')
  await at('/s/ui-kit', /#\/kit/, 'UI kit'); await at('/nope', /#\/nope$/, 'Адреса «/nope» нет')
  b.clean(); await p.context().close()
})
test('меню: процессы из данных, цифры, сворачивается и помнит; поиск по Ctrl+K находит экран и код', { skip }, async () => {
  const p = await b.open('maxim'), nav = p.locator('aside, nav').first(); await nav.getByText('Заказ', { exact: true }).waitFor()
  for (const x of ['Процессы', 'Ждёт меня', 'Обсуждения', 'Новое', 'Проект', 'Открыть приложение', 'Состав', 'Демо-сервер', 'База знаний', 'Настройки']) assert.ok(await nav.getByText(x, { exact: true }).count(), x)
  await p.keyboard.press('Control+b'); await p.waitForTimeout(300); assert.equal(await nav.getByText('Ждёт меня', { exact: true }).isVisible().catch(() => false), false); await p.reload(); await h1(p, 'Все процессы'); assert.equal(await nav.getByText('Ждёт меня', { exact: true }).isVisible().catch(() => false), false); await p.keyboard.press('Control+b')
  const find = async (w: string, name: RegExp, url: RegExp) => { await p.keyboard.press('Control+k'); await p.getByRole('dialog').getByRole('combobox').or(p.getByRole('dialog').getByRole('textbox')).first().fill(w); await p.getByRole('dialog').getByText(name).first().waitFor(); await p.keyboard.press('Enter'); await p.waitForURL((u: URL) => url.test(decodeURIComponent(u.href))) }
  await find('способ', /Способ оплаты/, /129/); await find('П1-И5', /П1-И5/, /П1/)
  b.clean(); await p.context().close()
})
test('«Все экраны» и «Обсуждения»: поиск, вкладки, закрыть и вернуть', { skip }, async () => {
  const p = await b.open('maxim', 1280, '/screens?all=1'); await p.getByRole('searchbox').first().fill('Способ'); await p.getByText('Способ оплаты').first().waitFor(); await p.getByText('Экран 200').waitFor({ state: 'detached' })
  await p.getByRole('searchbox').first().fill(''); await p.goto(`${s.base}/#/screens`); await p.getByText('Экран 201').first().waitFor()
  await p.goto(`${s.base}/#/talk`); await p.getByText('Кнопка мелкая').first().waitFor(); await p.getByText('Как называть резерв').first().waitFor()
  await p.goto(`${s.base}/#/talk/issues`); await p.getByText('Не печатает чек').first().waitFor(); assert.equal(await p.locator('main').getByText('Кнопка мелкая').count(), 0)
  // свободная тема: без экрана, потом закрыть и вернуть
  await p.goto(`${s.base}/#/talk/free`); await p.getByRole('button', { name: 'Написать' }).first().click(); await p.getByRole('menuitem', { name: 'Свободная тема' }).click(); const d = p.getByRole('dialog'); for (const f of await d.locator('input[type=text], input:not([type]), textarea').all()) await f.fill('О доставке'); await d.getByRole('button', { name: /Начать/ }).last().click(); await p.getByText('О доставке').first().waitFor()
  b.clean(); await p.context().close()
})
test('схема открывает шаг, прежних листов нет, с экрана есть путь назад', { skip }, async () => {
  const p = await b.open('vitaly', 1280, `/p/${P}/scheme`); await p.getByRole('button', { name: /Выдача и оплата/ }).first().click(); await p.getByRole('heading', { name: /№34/ }).first().waitFor()
  assert.doesNotMatch(await p.locator('main').innerText(), /как в прототипе/i); await p.getByText('Вы здесь: Выдача и оплата').waitFor(); await p.getByRole('link', { name: 'Все процессы' }).first().click(); await h1(p, 'Все процессы')
  b.clean(); await p.context().close()
})
test('проект: порядок стрелкой и номером, отмена, часы сдвигают запуск, чужая правка не стирает набранное', { skip }, async () => {
  const k = t.app.core, order = () => k.plan.view().stages.map((x) => x.title), id = (x: string) => k.plan.view().stages.find((q) => q.title === x)!.stage_id
  applyMove(k, k.users.get('maxim')!, readMove(k)); k.now = () => '2026-12-31T09:00:00.000Z'
  const p = await c.open('maxim', 1280, '/project'), place = (x: string) => p.getByLabel(`Место блока «${x}»`), was = order(); await place('Чат команды').waitFor()
  const n = was.indexOf('Чат команды') + 1; await place('Чат команды').selectOption(String(n - 1)); await p.waitForTimeout(700); assert.equal(order()[n - 2], 'Чат команды')
  // раньше того, чего ждёт, блок не встанет
  await place('Заказы').selectOption('1'); await p.waitForTimeout(700); assert.ok(order().indexOf('Заказы') > order().indexOf('Продажи и касса точки'))
  const launch = () => k.plan.view().project!.launch, before2 = launch(); await p.getByRole('button', { name: /Журнал действий/ }).first().click(); const d = p.getByRole('dialog', { name: /Журнал действий/ }); await d.getByLabel('Потрачено').fill('7')
  await t.call('andrey', 'POST', '/api/plan', { ops: [{ op: 'set', stage_id: id('Клиенты'), note: 'чужая' }] }); await p.waitForTimeout(700); assert.equal(await d.getByLabel('Потрачено').inputValue(), '7')
  await d.getByLabel('Осталось').fill('90'); await d.getByRole('button', { name: 'Сохранить' }).click(); await d.waitFor({ state: 'detached' }); assert.notEqual(launch(), before2)
  await p.goto(`${t.base}/#/project/board`); await p.getByRole('combobox', { name: 'Блок', exact: true }).selectOption({ index: 1 }); await p.getByText('Можно брать').waitFor(); await narrow(p)
  await p.goto(`${t.base}/#/project/tables`); await p.getByText('Календарный план').first().waitFor()
  c.clean(); await p.context().close()
})
test('заказчик на телефоне: план читает, но не двигает', { skip }, async () => {
  const p = await c.open('vitaly', 390, '/project'); await p.getByText('Чат команды').first().waitFor(); assert.equal(await p.getByLabel(/^Место блока/).count(), 0); assert.equal(await p.getByRole('button', { name: 'Выше' }).count(), 0); await narrow(p); await p.context().close()
})
test('название экрана открывает плитки, выбранный экран открывается', { skip }, async () => {
  for (const w of [1280, 390]) {
    const p = await b.open('maxim', w, w > 700 ? `/p/${P}/proto/32` : `/p/${P}/proto/32?panel=spec`), card = (id: string) => p.getByRole('region', { name: new RegExp(`Карточка экрана №${id}`) })
    await card('32').getByRole('heading', { level: 2 }).getByRole('button').click()
    const box = p.getByRole('dialog', { name: 'Выберите экран' }); await box.waitFor()
    assert.equal(await box.locator('[aria-current=true]').count(), 1); await narrow(p)
    if (process.env.SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${process.env.SHOTS}/pick-${w}.png` }) }
    await box.getByRole('button', { name: /№34/ }).click(); await box.waitFor({ state: 'detached' }); await p.waitForURL(/proto\/34/); await card('34').waitFor()
  }
})

test('кто согласен: видно в «Ждёт меня», на карточке и в ленте экранов', { skip }, async () => {
  const e = s.app.core.getScreen('34').proposal!; assert.equal((await s.call('vitaly', 'POST', `/api/editions/${e.id}/vote`, { vote: 'yes' })).status, 200)
  const p = await b.open('maxim'); await p.goto(`${s.base}/#/waits`); await h1(p, 'Ждёт меня'); await p.getByRole('img', { name: 'Хорошо: Виталий' }).first().waitFor()
  await p.getByText('Есть согласие').first().click(); await p.getByRole('link', { name: /34/ }).first().waitFor(); assert.equal(await p.getByRole('link', { name: /Экран 200/ }).count(), 0); assert.ok(await p.getByText('Принять эти').count())
  await p.getByText('Ещё без согласия').click(); await p.getByRole('link', { name: /Экран 200/ }).first().waitFor(); assert.equal(await p.getByRole('img', { name: 'Хорошо: Виталий' }).count(), 0)
  await p.goto(`${s.base}/#/s/34`); await p.getByRole('list', { name: 'Кто согласен' }).getByText('хорошо').waitFor(); await p.goto(`${s.base}/#/s/32`); await p.getByText('Виталий: пока без отметки').waitFor()
})

test('«Ответить»: темы без @, даже если экран принят, и только от одного человека', { skip }, async () => {
  const c = s.app.core, who = (x: string) => c.users.get(x)!, say = (x: string, text: string, to?: number) => c.addNote(who(x), '34', text, [], to ?? null)
  const a = say('vitaly', 'Вопрос без обращения'), own = say('maxim', 'Мой вопрос сам себе'), bot = say('agent-maxim', 'Сообщение агента')
  const e = c.getScreen('34').proposal; if (e) c.vote(who('maxim'), e.id, 'yes')
  const p = await b.open('maxim'); await p.goto(`${s.base}/#/waits`); await p.getByText(/^Ответить/).first().click()
  const row = p.getByRole('link', { name: /Вопрос без обращения/ }); await row.waitFor(); assert.match(await row.innerText(), /Экран принят/); assert.equal(await p.getByText('Мой вопрос сам себе').count(), 0)
  await p.getByLabel('Кто написал').selectOption('agent-maxim'); await p.getByText('Сообщение агента').waitFor(); assert.equal(await row.count(), 0)
  await p.getByLabel('Кто написал').selectOption('vitaly'); await row.waitFor(); assert.equal(await p.getByText('Сообщение агента').count(), 0)
  say('maxim', 'Ответил', a.note_id); await p.reload(); await p.getByText(/^Ответить/).first().waitFor(); await p.waitForTimeout(400); assert.equal(await p.getByText('Вопрос без обращения').count(), 0)
  const last = c.topics().find((t) => t.id === a.note_id) as any; assert.deepEqual([last.last_by, last.last_text], ['maxim', 'Ответил'])
  say('vitaly', 'Ещё вопрос', a.note_id); await p.reload(); await p.getByRole('link', { name: /Ещё вопрос/ }).waitFor()
  say('vitaly', '@Максим первое', a.note_id); say('vitaly', '@Максим второе', a.note_id); await p.reload(); await p.getByRole('link', { name: /второе/ }).waitFor(); assert.equal(await p.getByText('@Максим первое').count(), 0)
  await p.getByLabel('Закрыть обсуждение: отвечать не нужно').first().click(); await p.getByRole('link', { name: /второе/ }).waitFor({ state: 'detached' }); assert.equal(c.topics().find((t) => t.id === a.note_id)!.closed, true); await p.getByText('Вернуть', { exact: true }).first().waitFor()
  for (const x of [own, bot]) c.resolveNote(who('maxim'), x.note_id, true)
})

test('обсуждения находятся по метке на экране: точка, область, стрелка', { skip }, async () => {
  const me = s.app.core.users.get('vitaly')!, add = (text: string, x: object) => s.app.core.addNote(me, '32', text, [], null, undefined, undefined, undefined, undefined, { build: 1, state: 'default', x: .2, y: .3, ...x } as any)
  add('Метка точкой', {}); add('Метка областью', { w: .3, h: .1 }); add('Метка стрелкой', { to: { x: .6, y: .6 } })
  const p = await b.open('maxim'), seen = (t: string) => p.getByText(t, { exact: true }).count(); await p.goto(`${s.base}/#/talk/screens`); const pick = p.getByLabel('Метка на экране'); await p.getByText('Метка точкой', { exact: true }).waitFor()
  for (const [k, yes, no] of [['point', 'Метка точкой', 'Метка областью'], ['area', 'Метка областью', 'Метка стрелкой'], ['arrow', 'Метка стрелкой', 'Метка точкой'], ['none', 'Кнопка мелкая', 'Метка точкой']]) { await pick.selectOption(k); await p.getByText(yes, { exact: true }).waitFor(); assert.equal(await seen(no), 0, k); assert.match(p.url(), new RegExp(`spot=${k}$`)) }
  // словом тоже находится
  await pick.selectOption(''); await p.getByLabel('Найти в обсуждениях').fill('область'); await p.getByText('Метка точкой', { exact: true }).waitFor({ state: 'detached' }); assert.equal(await seen('Метка областью'), 1)
})
