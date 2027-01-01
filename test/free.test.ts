import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { type Site, site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'free-'))
let s: Site
before(async () => { s = await site(join(tmp, 'hub')); await s.screens() })
after(async () => { await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

test('свободная тема: экран не нужен, потом её привязывают вместе с ответами', async () => {
  const id = (await s.call('vitaly', 'POST', '/api/talk', { text: 'Как подписывать пакеты?', source: { from: 'Telegram', url: 'https://t.me/x/1' } })).body.note_id
  const home = s.app.core.noteScreen(id)
  await s.call('maxim', 'POST', `/api/screens/${encodeURIComponent(home)}/notes`, { text: 'Номером заказа', reply_to: id })
  assert.deepEqual((await s.call('maxim', 'GET', '/api/topics')).body.map((t: any) => [t.id, t.replies, t.source?.source]), [[id, 1, 'Telegram']])
  assert.equal((await s.call('vitaly', 'POST', `/api/notes/${id}/bind`, { screen_id: '999' })).status, 404)
  assert.equal((await s.call('vitaly', 'POST', `/api/notes/${id}/bind`, { screen_id: '34' })).body.screen_id, '34')
  assert.deepEqual(s.app.core.notes('34').map((n) => n.text), ['Как подписывать пакеты?', 'Номером заказа'])
  assert.equal((await s.call('vitaly', 'POST', '/api/talk', { text: '  ' })).status, 400)
})
test('закрыть несколько и вернуть', async () => {
  const ids: number[] = []
  for (const t of ['а', 'б', 'в']) ids.push((await s.call('vitaly', 'POST', '/api/talk', { text: t })).body.note_id)
  assert.equal((await s.call('agent-maxim', 'POST', '/api/notes/close', { ids, reason: 'done' })).status, 403)
  assert.deepEqual((await s.call('andrey', 'POST', '/api/notes/close', { ids, reason: 'old' })).body.closed, ids)
  const open = async () => (await s.call('maxim', 'GET', '/api/topics')).body.filter((t: any) => !t.closed).length, was = await open()
  await s.call('vitaly', 'POST', `/api/notes/${ids[0]}/resolve`, { resolved: false })
  assert.equal(await open(), was + 1)
})
