import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { readSchemes } from '../src/penpot.ts'
import { zip } from '../src/zip.ts'
import { chromium, root, site, type Site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'schemes-'))
const hub = join(tmp, 'hub'), file = join(tmp, 'схемы.penpot')
const ROOT = '00000000-0000-0000-0000-000000000000'

/** Маленький файл Penpot с тем же устройством, что у страниц П1–П8. */
function penpot(pages: Record<string, any[]>) {
  let n = 0
  const files: { name: string; data: Buffer }[] = [{ name: 'files/a.json', data: Buffer.from('{}') }]
  Object.entries(pages).forEach(([name, tops], i) => {
    const dir = `files/a/pages/p${i}`
    const put = (s: any): string => {
      const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`
      const { kids = [], box: [x, y, w, h] = [0, 0, 0, 0], ...rest } = s
      const shape = { id, ...rest, selrect: { x, y, width: w, height: h }, shapes: kids.map(put) }
      files.push({ name: `${dir}/${id}.json`, data: Buffer.from(JSON.stringify(shape)) })
      return id
    }
    files.push({ name: `${dir}.json`, data: Buffer.from(JSON.stringify({ id: `p${i}`, name })) })
    files.push({ name: `${dir}/${ROOT}.json`, data: Buffer.from(JSON.stringify({ id: ROOT, type: 'frame', name: 'Root', selrect: { x: 0, y: 0, width: 1, height: 1 }, shapes: tops.map(put) })) })
  })
  return zip(files)
}
const paint = (c: string | null) => (c ? [{ fillColor: c }] : [])
const line = (c: string | null, cap = false) => (c ? [{ strokeColor: c, ...(cap ? { strokeCapEnd: 'triangle-arrow' } : {}) }] : [])
const txt = (name: string, text: string, x: number, y: number, size = 14, w = 200) => ({ type: 'text', name, box: [x, y, w, 20], content: { type: 'root', children: [{ type: 'paragraph-set', children: [{ type: 'paragraph', children: [{ text, fontSize: String(size), fontWeight: '700', fills: paint('#0b1324') }] }] }] } })
const step = (name: string, title: string, code: string, screen: string, x: number, y: number) => ({ type: 'frame', name, box: [x, y, 260, 130], fills: paint('#fffbe8'), strokes: line('#d9a400'), kids: [txt('Пояснение', `Что делает ${title}`, x + 14, y + 57), txt('Название', title, x + 14, y + 31, 17), { type: 'frame', name: 'Верх', box: [x + 14, y + 12, 232, 16], kids: [txt('Экран', screen, x + 80, y + 12), txt('Код', code, x + 20, y + 12)] }] })
const arrow = (d: string, cap = true) => ({ type: 'path', name: 'Стрелка', box: [0, 0, 1, 1], content: d, strokes: line('#556173', cap) })
const mark = (code: string, x: number, y: number) => ({ type: 'frame', name: 'Номер пометки', box: [x, y, 28, 28], fills: paint('#4d7c0f'), kids: [txt('Текст', code, x + 5, y + 6)] })
const P1 = [
  { type: 'frame', name: 'Заказ: обозначения', box: [3000, 0, 500, 500], kids: [arrow('M3000,10L3100,10'), arrow('M3000,20L3100,20')] },
  { type: 'frame', name: 'Заказ: как будет', box: [0, 1000, 2000, 600], kids: [
    txt('Как будет', 'Как будет', 60, 1010, 32),
    step('П1.1.1 Заказы', 'Заказы', 'П1.1.1', '№32', 100, 1100), step('Выдача и оплата', 'Выдача и оплата', 'Меняем', '№34', 600, 1100), step('Отмена', 'Отмена', 'П1.1.1', '№41, 129', 1200, 1100),
    { type: 'frame', name: 'Да?', box: [600, 1400, 260, 130], kids: [{ type: 'path', name: 'Ромб', box: [600, 1400, 260, 130], fills: paint('#eef1f6'), strokes: line('#556173') }, txt('Текст', 'Клиент пришёл?', 640, 1440)] },
    { type: 'frame', name: 'Конец', box: [1600, 1145, 40, 40], strokes: line('#b42318') },
    arrow('M360,1165L592,1165'), arrow('M860,1165L960,1165', false), arrow('M1100,1165L1192,1165'),
    { type: 'frame', name: 'отказался', box: [970, 1154, 120, 22], fills: paint('#ffffff'), kids: [txt('Текст', 'отказался', 980, 1156)] },
    arrow('M1460,1165L1592,1165'), arrow('M730,1392L730,1238'), arrow('M100,1550L200,1550'), mark('И5', 823, 1108)] },
  { type: 'frame', name: 'Заказ: что меняем и зачем', box: [2100, 1000, 800, 600], kids: [mark('И5', 2139, 1100), txt('Одна выдача', 'Одна выдача и оплата', 2180, 1102), txt('Текст', '№42 входит в №34', 2180, 1128)] },
]
let s: Site
before(async () => { writeFileSync(file, penpot({ 'UI Kit': [], 'П1. Заказ': P1 })); s = await site(hub, join(tmp, 'plan.db')); await s.fill() })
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

test('в браузере: нажатие на шаг П1-И5 открывает экран 34, с экрана есть путь назад', { skip: !chromium }, async () => {
  // у шага один экран: так на схеме владельца
  await s.put('129', { 'screen.json': JSON.stringify({ id: '129', title: 'Способ оплаты', states: { default: 'Выбор' }, opens: { Готово: '32' } }) })
  const b = await chromium.launch()
  try {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } })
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
    await page.locator('.stepbox').getByRole('link', { name: /№41/ }).waitFor()
    await at('Выдача и оплата').click()
    await page.waitForURL(/#\/s\/34$/)
    await page.getByRole('link', { name: 'П1-И5 Выдача и оплата' }).click()
    await page.waitForURL(/#\/schemes\//)
    await page.locator('.stepbox').getByText('№42 входит в №34').waitFor()
    assert.deepEqual(errors, [])
  } finally { await b.close() }
})
