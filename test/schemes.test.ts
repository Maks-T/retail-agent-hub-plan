import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { readSchemes } from '../src/penpot.ts'
import { penpot, process1 } from './penpot.ts'
import { chromium, root, site, type Site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'schemes-'))
const hub = join(tmp, 'hub'), file = join(tmp, 'схемы.penpot')
let s: Site
before(async () => { writeFileSync(file, penpot({ 'UI Kit': [], 'П1. Заказ': process1() })); s = await site(hub, join(tmp, 'plan.db')); await s.fill() })
after(async () => { await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('чтение: шаги, коды, пометки, стрелка через подпись, непонятое названо', () => {
  const { schemes, warnings } = readSchemes(readFileSync(file))
  assert.deepEqual(schemes.map((x) => [x.id, x.title, x.sheets.map((y) => y.title)]), [['П1', 'Заказ', ['Как будет']]])
  const sh = schemes[0].sheets[0], by = (t: string) => sh.nodes.find((n) => n.title === t)!
  assert.deepEqual([by('Заказы').code, by('Заказы').screens], ['П1.1.1', ['32']])
  // образец «П1.1.1» в поле кода не считается кодом шага
  assert.deepEqual([by('Отмена').code, by('Отмена').tag, by('Отмена').screens], [null, '', ['41', '129']])
  assert.deepEqual([by('Выдача и оплата').marks, by('Выдача и оплата').tag, by('Выдача и оплата').screens], [['П1-И5'], 'Меняем', ['34']])
  const name = (id: string | null) => { const n = sh.nodes.find((x) => x.id === id); return n && (n.title || n.kind) }
  assert.deepEqual(sh.edges.filter((e) => e.to).map((e) => [name(e.from), name(e.to), e.label]).sort(), [['Выдача и оплата', 'Отмена', 'отказался'], ['Заказы', 'Выдача и оплата', ''], ['Клиент пришёл?', 'Выдача и оплата', ''], ['Отмена', 'end', '']])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /П1, «Заказ: как будет»: стрелка 100,550 → 200,550 ни с чем не соединена/)
  assert.deepEqual(schemes[0].notes, [{ code: 'П1-И5', title: 'Одна выдача и оплата', text: '№42 входит в №34' }])
  assert.throws(() => readSchemes(penpot({ 'UI Kit': [] })), /нет страниц/)
  assert.throws(() => readSchemes(Buffer.from('PK')), /не ZIP/)
})

test('команда: сначала показывает, пишет только со словом yes', async () => {
  const env = { ...process.env, PLAN_ENV: join(tmp, 'нет.env'), DB_PATH: join(tmp, 'cli.db'), HUB_DIR: hub, USERS_FILE: join(tmp, 'нет.json') }
  const run = (...a: string[]) => execFileSync(process.execPath, ['--no-warnings', join(root, 'src/cli.ts'), 'processes', file, ...a], { env, encoding: 'utf8' })
  assert.match(run(), /П1\. Заказ: «Как будет» шагов 3, стрелок 5[\s\S]*ни с чем не соединена[\s\S]*ничего не записано/)
  assert.equal(existsSync(join(hub, 'processes')), false)
  assert.match(run('yes'), /Схемы записаны/)
  assert.equal(JSON.parse(readFileSync(join(hub, 'processes/П1.json'), 'utf8')).id, 'П1')
})

test('связь в обе стороны: экраны шага и шаги экрана, вместе с screen.json', async () => {
  const p = (await s.call('agent-vitaly', 'GET', `/api/processes/${encodeURIComponent('П1')}`)).body
  // №129 назвал шаг П1-И5 сам, в своём контракте
  assert.deepEqual(p.sheets[0].nodes.find((n: any) => n.title === 'Выдача и оплата').screens, ['34', '129'])
  const st = (await s.call('maxim', 'GET', '/api/screens/34')).body.steps
  assert.deepEqual(st.map((x: any) => [x.process, x.codes, x.title]), [['П1', ['П1-И5'], 'Выдача и оплата']])
  assert.equal((await s.call('maxim', 'GET', '/api/processes/x')).status, 404)
  assert.equal((await fetch(`${s.base}/schemes/cad-blueprint.iife.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8')
  assert.equal((await fetch(`${s.base}/schemes/..%2f..%2fpackage.json`)).headers.get('content-type'), 'text/html; charset=utf-8')
})

test('обновление базы схемы не трогает: они лежат в хабе', () => {
  s.app.hub.writeAll()
  const copy = join(tmp, 'copy')
  cpSync(hub, copy, { recursive: true })
  assert.ok(existsSync(join(copy, 'processes/П1.json')))
})

test('в браузере: нажатие на шаг показывает его в панели, с экрана есть путь назад', { skip: !chromium }, async () => {
  // у шага один экран: так на схеме владельца
  await s.put('129', { 'screen.json': JSON.stringify({ id: '129', title: 'Способ оплаты', states: { default: 'Выбор' }, opens: { Готово: '32' } }) })
  const b = await chromium.launch()
  try {
    const ctx = await b.newContext({ viewport: { width: 2000, height: 900 } })
    const [name, value] = s.heads.maxim.cookie.split('=')
    await ctx.addCookies([{ name, value, url: s.base }])
    const page = await ctx.newPage()
    page.setDefaultTimeout(8000)
    const errors: string[] = []
    page.on('pageerror', (e: Error) => errors.push(e.message))
    await page.goto(`${s.base}/#/schemes`)
    const at = (t: string) => page.locator('#scheme text', { hasText: t }).first()
    await at('Выдача и оплата').waitFor()
    // стили библиотеки подключены, хотя вставить <style> страница не даёт
    assert.equal(await at('Выдача и оплата').evaluate((e: any) => getComputedStyle(e).fontWeight), '700')
    await at('Отмена').click()
    await page.locator('.ppan').getByRole('link', { name: /№41/ }).waitFor()
    await at('Выдача и оплата').click()
    await page.locator('.ppan').getByText('№42 входит в №34').waitFor()
    assert.match(page.url(), /#\/schemes\/[^/]+\/[0-9a-f]+$/)
    await page.locator('.ppan').getByRole('link', { name: /№34/ }).click()
    await page.waitForURL(/#\/s\/34$/)
    await page.getByRole('link', { name: 'П1-И5 Выдача и оплата' }).click()
    await page.waitForURL(/#\/schemes\//)
    await page.locator('.ppan').getByText('№42 входит в №34').waitFor()
    assert.deepEqual(errors, [])
  } finally { await b.close() }
})
