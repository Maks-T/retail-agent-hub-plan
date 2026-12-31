// Возврат на прежнюю версию: OLD_PLAN=папка с прежним кодом node --test test/rollback.test.ts
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { dropOld } from '../src/old.ts'
import { readSchemes } from '../src/penpot.ts'
import { penpot, process1 } from './penpot.ts'
import { ORDER, site, USERS } from './pieces.ts'

const old = process.env.OLD_PLAN && resolve(process.env.OLD_PLAN)
const skip = !old && 'не задан OLD_PLAN'
const tmp = mkdtempSync(join(tmpdir(), 'rollback-'))
after(() => rmSync(tmp, { recursive: true, force: true }))

/** Запускает прежний код на этой базе и проходит по нему обычным путём. */
async function run(dbPath: string, hubDir: string) {
  const { openDb } = await import(join(old!, 'src/db.ts')), { createApp } = await import(join(old!, 'src/http.ts')), { restore } = await import(join(old!, 'src/hub.ts'))
  const db = openDb(dbPath)
  if (!db.prepare('SELECT count(*) c FROM screens').get().c) restore(db, hubDir)
  const app = createApp({ root: old, port: 0, host: '127.0.0.1', publicUrl: 'http://plan.test', mcpUrl: 'x', dbPath, hubDir, gitPush: false, usersFile: '' }, db, USERS)
  app.hub.writeAll()
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, authorization = `Bearer ${app.auth.addToken('agent-maxim')}`
  for (const p of ['/health', '/api/screens', '/api/screens/34', '/api/screens/data', '/api/plan', '/api/prototype', '/api/export', '/api/events', '/api/topics']) assert.equal((await fetch(base + p, { headers: { authorization } })).status, 200, p)
  const u = (id: string) => app.core.users.get(id)
  assert.equal(app.core.getScreen('общие').notes.some((n: any) => n.text === 'О старом листе'), false)
  assert.equal(app.processes.get('П1').sheets.length, 1)
  assert.ok(app.core.getScreen('общие').notes.some((n: any) => n.text === 'Ветка схемы'))
  assert.deepEqual(app.core.getScreen('общие').notes.filter((n: any) => ['Область', 'Стрелка'].includes(n.text)).map((n: any) => typeof n.scheme.x), ['number', 'number'])
  const r = app.core.propose(u('andrey'), '41', { base_n: app.core.getScreen('41').latest_n, spec: { goal: `Правка из прежней версии ${Date.now()}` }, why: 'проверка' })
  for (const id of ['vitaly', 'andrey', 'maxim']) app.core.vote(u(id), r.edition_id, 'yes')
  assert.ok(app.core.getScreen('41').actual)
  const n = app.core.listScreens().length
  app.hub.writeAll()
  await app.close()
  db.close()
  return n
}

test('прежняя версия работает на новой базе и восстанавливается из нового хаба', { skip }, async () => {
  const db = join(tmp, 'plan.db'), hub = join(tmp, 'hub')
  let s = await site(hub, db)
  await s.fill()
  await s.agree('32', '34')
  const parts = JSON.stringify(s.app.builds.compose())
  s.app.core.db.prepare("INSERT INTO builds VALUES (1, 'main', NULL, 'k', ?, '{}', '[]', 1, 1, 'maxim', '2026-12-31T00:00:00.000Z')").run(parts)
  s.app.core.addNote(s.app.core.users.get('maxim')!, '34', 'Место', [], null, undefined, undefined, undefined, undefined, { build: 1, state: 'paid', x: 0.5, y: 0.5 })
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes)
  const talk = s.app.talks.add(s.app.core.users.get('maxim')!, { process: 'П1', step: 'П1-И5' }, { text: 'Ветка схемы' }).note_id
  // новые отметки: прежняя версия покажет точку и текст
  s.app.talks.add(s.app.core.users.get('maxim')!, { process: 'П1', x: 20, y: 20, w: 50, h: 30 }, { text: 'Область' }); s.app.talks.add(s.app.core.users.get('maxim')!, { process: 'П1', step: 'Заказы', to: { step: 'Отмена' } }, { text: 'Стрелка' })
  // листы старого прототипа и комментарии на них уже убраны
  const raw = s.app.processes.raw('П1')
  writeFileSync(join(hub, 'processes/П1.json'), JSON.stringify({ ...raw, sheets: [{ ...raw.sheets[0], title: 'Как в прототипе', nodes: raw.sheets[0].nodes.map((x) => ({ ...x, id: `${x.id}x` })) }, ...raw.sheets] }))
  s.app.core.addNote(s.app.core.users.get('maxim')!, 'общие', 'О старом листе', [], null, undefined, undefined, undefined, undefined, null, { process: 'П1', sheet: 'Как в прототипе', node: 'нет', title: 'x', x: null, y: null })
  assert.equal(dropOld(s.app.core, s.app.core.users.get('maxim')!, hub).notes.length, 1)
  const plan = (ops: object[]) => s.app.core.plan.update(s.app.core.users.get('maxim')!, ops)
  plan([{ op: 'add', title: 'Прежний', screens: ['34'] }])
  plan([{ op: 'archive' }])
  plan([{ op: 'add', title: 'Заказы', key: 'orders', gives: 'Выдача', launch: false, screens: ['34'], hours: 12 }])
  plan([{ op: 'baseline' }])
  s.app.hub.writeAll()
  const n = s.app.core.listScreens().length
  await s.app.close()
  cpSync(hub, join(tmp, 'hub2'), { recursive: true })
  assert.equal(await run(db, hub), n)
  assert.equal(await run(join(tmp, 'empty.db'), join(tmp, 'hub2')), n)
  // вернулись на новую: кусочки на месте, правка прежней версии тоже
  s = await site(hub, db)
  for (const id of ORDER) assert.ok(s.app.pieces.current(id), id)
  assert.deepEqual([s.app.core.plan.view().stages.find((x) => x.title === 'Заказы')!.work!.hours, !!s.app.core.plan.project.base], [12, true])
  assert.equal(s.app.core.schemeOf(talk)!.title, 'Выдача и оплата')
  assert.deepEqual([s.app.core.plan.blocks()[0].key, s.app.core.plan.archive()[0].title, s.app.builds.last()!.n, s.app.core.getScreen('34').notes[0].place!.state], ['orders', 'Прежний', 1, 'paid'])
  assert.match(s.app.core.getScreen('41').actual!.spec.goal, /прежней версии/)
  await s.app.close()
})
