import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { penpot, process1 } from './penpot.ts'
import { readSchemes } from '../src/penpot.ts'
import { builder, chromium, PNG, root, site, type Site } from './pieces.ts'

// живой экран в карточке, картинки экранов и блоки «после запуска»
const tmp = mkdtempSync(join(tmpdir(), 'live-')), socket = join(tmp, 'b.sock'), skip = !chromium, errors: string[] = []
let s: Site, service: any, b: any
const me = (id = 'maxim') => s.app.core.users.get(id)!
before(async () => {
  service = await builder(socket)
  s = await site(join(tmp, 'hub'), join(tmp, 'plan.db'), { buildSocket: socket })
  await s.fill()
  const pic = await s.call('maxim', 'PUT', '/api/files?name=old.png', PNG)
  for (const id of ['34', '41']) await s.call('maxim', 'POST', `/api/screens/${id}/editions`, { base_n: await s.latest(id), phone_sha: pic.body.sha, spec: { goal: `Цель ${id}` }, why: 'снимок' })
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes)
  if (!skip) b = await chromium.launch()
})
after(async () => { await b?.close(); service.kill(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
const open = async (who: string, w: number, height: number, o = {}) => {
  const ctx = await b.newContext({ viewport: { width: w, height }, ...o }), [name, value] = s.heads[who].cookie.split('=')
  await ctx.addCookies([{ name, value, url: s.base }])
  const p = await ctx.newPage()
  p.setDefaultTimeout(9000); p.on('pageerror', (e: Error) => errors.push(e.message))
  return p
}
const win = (p: any, i: number) => p.frameLocator('.livelayer iframe').nth(i)

test('блок «до запуска» не зависит от блока «после запуска»; прежнее нарушение план не запирает', () => {
  const c = s.app.core, plan = c.plan, id = (t: string) => plan.view().stages.find((x) => x.title === t)!.stage_id
  plan.update(me(), [{ op: 'add', title: 'ИИ', key: 'ai', gives: 'x', launch: false }, { op: 'add', title: 'Касса', key: 'till', gives: 'x', launch: true }] as any)
  assert.throws(() => plan.update(me(), [{ op: 'set', stage_id: id('Касса'), depends: [id('ИИ')] }] as any), /«Касса» нужен до запуска, а «ИИ» после запуска/)
  plan.update(me(), [{ op: 'set', stage_id: id('ИИ'), launch: true }, { op: 'set', stage_id: id('Касса'), depends: [id('ИИ')] }] as any)
  assert.throws(() => plan.update(me(), [{ op: 'set', stage_id: id('ИИ'), launch: false }] as any), /перенесите «ИИ» до запуска или уберите зависимость/)
  // такое сочетание уже лежит в базе: другие правки проходят
  c.db.prepare('UPDATE blocks SET launch = 0 WHERE stage_id = ?').run(id('ИИ'))
  plan.update(me(), [{ op: 'set', stage_id: id('Касса'), gives: 'Деньги' }] as any)
  plan.update(me(), [{ op: 'set', stage_id: id('Касса'), depends: [] }] as any)
})

