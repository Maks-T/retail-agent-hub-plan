import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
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

test('обзор: блоки, процессы, остаток, кнопки без экрана', async () => {
  const o = (await s.call('maxim', 'GET', '/api/overview')).body
  assert.deepEqual(o.processes.map((p: any) => [p.id, p.screens, p.talks]), [['П1', ['32', '34', '129', '41'], 2], ['П3', ['34', '200'], 1]])
  assert.deepEqual([o.rest, o.gaps, o.missing, o.blocks.map((x: any) => x.screens)], [['201'], ['201'], ['201'], [['32', '34', '201'], ['129']]])
  // процессы блока: названные в поле, иначе по экранам
  assert.deepEqual((await s.call('maxim', 'GET', '/api/plan')).body.stages.map((x: any) => x.processes.map((p: any) => p.id)), [['П1', 'П3'], ['П3']])
  assert.equal((await s.call(null, 'GET', '/api/overview')).status, 401)
})


test('логотип и заставка: в меню, на входе, на телефоне', { skip }, async () => {
  const p = await open('maxim'), logo = (q: any) => q.getByRole('link', { name: /Vistegra Discussion Platform/ })
  const dir = process.env.SHOTS
  await p.goto(s.base, { waitUntil: 'commit' }); await p.locator('#splash .word').waitFor()
  if (dir) { await p.waitForTimeout(250); await p.screenshot({ path: `${dir}/splash.png` }) }
  await p.locator('#splash').waitFor({ state: 'detached' }); await logo(p).waitFor()
  assert.ok(await p.evaluate(() => [...document.images].every((i) => i.naturalWidth > 0)))
  if (dir) await p.screenshot({ path: `${dir}/logo.png` })
  await p.getByRole('button', { name: 'Свернуть или развернуть меню' }).click(); await logo(p).waitFor()
  if (dir) { await p.waitForTimeout(300); await p.screenshot({ path: `${dir}/logo-s.png` }) }
  const m = await open('maxim', 390, 844); await m.goto(s.base); await m.locator('#splash').waitFor({ state: 'detached' })
  await m.getByRole('button', { name: 'Открыть меню' }).click(); await logo(m).waitFor()
  if (dir) { await m.waitForTimeout(400); await m.screenshot({ path: `${dir}/logo-m.png` }) }
  // без входа заставка тоже уходит
  const ctx = await b.newContext(), q = await ctx.newPage(); await q.goto(s.base); await q.locator('#splash').waitFor({ state: 'detached' }); await q.getByLabel('Логин').waitFor()
  if (dir) await q.screenshot({ path: `${dir}/login.png` })
})
