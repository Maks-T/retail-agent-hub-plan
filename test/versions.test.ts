import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Scheme } from '../src/penpot.ts'
import { readScheme, schemeKey } from '../src/schemes.ts'
import { readTidy, tidy } from '../src/tidy.ts'
import { browser, narrow, skip } from './browser.ts'
import { type Site, site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'ver-'))
let s: Site
const node = (id: string, title: string, x: number, more = {}) => ({ id, kind: 'step', code: null, marks: [], title, text: 'Пояснение', tag: '', screens: ['34'], x, y: 0, w: 200, h: 90, fill: '#ffffff', stroke: '#0052ff', ...more })
const scheme = (nodes = [node('a', 'Взять', 0), node('b', 'Отдать', 300)]): Scheme => ({ id: 'А1', title: 'Запись', about: '', sheets: [{ title: 'Как будет', w: 800, h: 200, nodes: nodes as any, edges: [{ from: 'a', to: 'b', label: '', lines: [[[200, 45], [300, 45]]], color: '#556173', both: false }], texts: [], labels: [], chips: [] }], notes: [{ code: 'А1-В1', title: 'Правило', text: 'Текст' }] })
before(async () => { s = await site(join(tmp, 'hub'), join(tmp, 'plan.db')); await s.screens() })
after(async () => { await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const draft = (who: string, body: object) => s.call(who, 'POST', '/api/schemes/drafts', { process: 'А1', why: 'уточнили', ...body })
const view = async (id: number) => (await s.call('maxim', 'GET', `/api/schemes/versions/${id}`)).body

test('агент прислал черновик, человек сравнил и опубликовал, потом вернул', async () => {
  const one = await draft('agent-maxim', { scheme: scheme() })
  assert.equal(one.status, 201, JSON.stringify(one.body))
  assert.equal((await s.call('maxim', 'GET', '/api/processes')).body.length ?? 0, 0)
  // агент и те, у кого нет права, опубликовать не могут
  for (const who of ['agent-maxim', 'vitaly', 'andrey']) assert.equal((await s.call(who, 'POST', `/api/schemes/versions/${one.body.version_id}`, { seen: null })).status, 403, who)
  assert.equal((await s.call('maxim', 'POST', `/api/schemes/versions/${one.body.version_id}`, { seen: null })).status, 200)
  const two = await draft('agent-maxim', { ops: [{ node: 'b', title: 'Отдать клиенту' }, { rule: 'А1-В2', title: 'Новое', text: 'Правило' }] })
  assert.match(two.body.changes.join(), /«Отдать клиенту»: название было «Отдать».*новое правило А1-В2/)
  const v = await view(two.body.version_id)
  assert.deepEqual(v.marks, { b: 'edit' })
  // пока сравнивали, человек поправил текст: публикация просит сравнить снова
  assert.equal((await s.call('maxim', 'PATCH', `/api/schemes/${encodeURIComponent('А1')}/text`, { node: 'a', title: 'Взять со склада', text: 'Сам' })).status, 200)
  assert.equal((await s.call('maxim', 'POST', `/api/schemes/versions/${v.id}`, { seen: v.seen })).status, 409)
  const again = await view(v.id)
  assert.match(again.words.join(), /название было «Взять со склада»/)
  await s.call('maxim', 'POST', `/api/schemes/versions/${v.id}`, { seen: again.seen })
  const file = () => JSON.parse(readFileSync(join(tmp, 'hub/processes/А1.json'), 'utf8')) as Scheme
  assert.equal(file().sheets[0].nodes[1].title, 'Отдать клиенту')
  const list = (await s.call('vitaly', 'GET', `/api/schemes/${encodeURIComponent('А1')}/versions`)).body as any[]
  assert.equal(list.filter((x) => x.status === 'live').length, 1)
  const first = list.at(-1), f = await view(first.id)
  await s.call('maxim', 'POST', `/api/schemes/versions/${first.id}`, { seen: f.seen })
  assert.equal(schemeKey(file()), schemeKey(scheme()))
})
test('непонятную схему не принимаем, лишнее отбрасываем', () => {
  const bad = (f: (x: any) => void) => { const x = structuredClone(scheme()) as any; f(x); return () => readScheme(x, 'А1') }
  for (const f of [(x: any) => { x.sheets[0].nodes[1].id = 'a' }, (x: any) => { x.sheets[0].edges[0].to = 'нет' }, (x: any) => { x.sheets[0].nodes[0].fill = 'url(x)' }, (x: any) => { x.sheets[0].nodes[0].kind = 'script' }, (x: any) => { x.sheets[0].nodes[0].x = 'left' }, (x: any) => { x.sheets = [] }, (x: any) => { x.sheets[0].nodes[0].screens = ['../1'] }]) assert.throws(bad(f))
  assert.equal('evil' in readScheme({ ...scheme(), evil: 1 }, 'А1'), false)
})
test('уборка: без согласия ничего, новое и чужое не трогает, закрытое можно открыть', async () => {
  const note = async (screen: string, text: string) => (await s.call('vitaly', 'POST', `/api/screens/${screen}/notes`, { text })).body.note_id as number
  const a = await note('34', 'старое'), b = await note('41', 'другое'), c = await note('32', 'тест'), list = readTidy({ close: [{ id: a, screen: '34', why: 'решено', reason: 'done' }, { id: b, screen: '34', why: 'не там', reason: 'old' }, { id: 9999, screen: '34', why: '', reason: 'old' }], screens: [{ id: '32', title: s.app.core.getScreen('32').title, notes: [c], why: 'тест' }], tables: [] })
  const boss = s.app.core.users.get('maxim')!, log: string[] = [], go = (yes: boolean) => tidy(s.app.core, boss, list, (x) => log.push(x), yes), open = () => (s.app.core.db.prepare('SELECT count(*) c FROM notes WHERE resolved_at IS NULL').get() as any).c, was = open()
  assert.equal(go(false).left.length, 2); assert.equal(open(), was)
  const extra = await note('32', 'новое'); assert.match(go(false).left.join(), /есть новые обсуждения/)
  s.app.core.db.prepare('DELETE FROM notes WHERE id = ?').run(extra)
  assert.deepEqual((({ close, screens }) => [close, screens])(go(true)), [1, 1])
  assert.throws(() => s.app.core.getScreen('32')); assert.equal(s.app.core.getScreen('41').notes.length, 1)
  assert.equal((await s.call('maxim', 'POST', `/api/notes/${a}/resolve`, { resolved: false })).status, 200)
})
test('повтор экрана открывает другой, вернуть можно', async () => {
  const m = async () => (await s.call('vitaly', 'GET', '/api/atlas')).body.moved
  assert.equal((await s.call('vitaly', 'POST', '/api/screens/41/moved', { to: '34' })).status, 403)
  await s.call('andrey', 'POST', '/api/screens/41/moved', { to: '34' }); assert.deepEqual(await m(), { 41: '34' })
  await s.call('maxim', 'POST', '/api/screens/41/moved', { to: null }); assert.deepEqual(await m(), {})
})
test('черновик схемы виден в меню: точка, кнопка, после публикации пропадают', { skip }, async () => {
  const one = (await draft('agent-maxim', { scheme: scheme([node('a', 'Взять', 0), node('b', 'Отдать сразу', 300)]) })).body.version_id, w = await browser(s)
  const dot = (p: any) => p.getByRole('navigation', { name: 'Разделы' }).getByRole('img', { name: 'Черновик схемы ждёт публикации' })
  try {
    const p = await w.open('maxim', 1280, `/p/${encodeURIComponent('А1')}`), link = p.getByRole('link', { name: 'Черновик схемы', exact: true })
    await dot(p).waitFor(); assert.equal(await dot(p).count(), 1)
    // список свёрнут: точка переходит на сам раздел
    await p.getByRole('button', { name: 'Свернуть процессы' }).click(); assert.equal(await dot(p).count(), 1)
    await p.getByRole('button', { name: 'Показать процессы' }).click()
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/dot.png` })
    await link.click(); await p.waitForURL(new RegExp(`#/draft/${one}$`))
    await p.getByRole('button', { name: 'Опубликовать' }).click(); await p.getByText('Схема опубликована').waitFor()
    await dot(p).waitFor({ state: 'detached' }); assert.equal(await link.count(), 0)
    // кто не публикует, точку не видит
    await draft('agent-maxim', { scheme: scheme([node('a', 'Взять', 0), node('b', 'Отдать потом', 300)]) })
    const v = await w.open('vitaly', 1280, `/p/${encodeURIComponent('А1')}`); await v.waitForLoadState('networkidle'); assert.equal(await dot(v).count(), 0)
    const m = await w.open('maxim', 390, `/p/${encodeURIComponent('А1')}`); await m.getByRole('link', { name: 'Черновик схемы', exact: true }).waitFor(); await narrow(m)
    if (process.env.SHOTS) await m.screenshot({ path: `${process.env.SHOTS}/dot-m.png` })
    const z = await w.open('maxim', 1000); await z.getByRole('link', { name: /Процессы.*черновик схемы/ }).first().waitFor()
    w.clean()
  } finally { await w.b.close() }
})
test('схема: код пометки стоит после заголовка, номера без пояснений не показываем', { skip }, async () => {
  const x = scheme([node('a', 'Взять', 0), node('b', 'Отдать', 300)]); Object.assign(x.sheets[0], { texts: [{ x: 0, y: 120, w: 300, text: 'Три состояния', size: 20, bold: true, color: '#000000' }, { x: 260, y: 20, w: 20, text: '8', size: 14, bold: false, color: '#000000' }], labels: [{ x: 290, y: 118, w: 28, h: 28, text: 'И8', size: 12, bold: true, color: '#000000' }] })
  const id = (await draft('agent-maxim', { scheme: x })).body.version_id; await s.call('maxim', 'POST', `/api/schemes/versions/${id}`, { seen: (await view(id)).seen })
  const w = await browser(s)
  try {
    const p = await w.open('maxim', 1280, `/p/${encodeURIComponent('А1')}/scheme`), t = p.getByText('Три состояния'); await t.waitFor()
    assert.equal(await t.textContent(), 'Три состоянияИ8'); assert.equal(await p.getByText('И8', { exact: true }).count(), 1); assert.equal(await p.getByText('8', { exact: true }).count(), 0)
    w.clean()
  } finally { await w.b.close() }
})
