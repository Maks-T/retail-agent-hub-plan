import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Core } from '../src/core.ts'
import { openDb } from '../src/db.ts'
import { eventText } from '../src/push.ts'
import type { User } from '../src/types.ts'

const root = join(import.meta.dirname, '..'), tmp = mkdtempSync(join(tmpdir(), 'plan-accept-')), file = join(tmp, 'plan.db')
after(() => rmSync(tmp, { recursive: true, force: true }))
const USERS = JSON.parse(readFileSync(join(root, 'config/users.example.json'), 'utf8')) as User[]
writeFileSync(join(tmp, 'users.json'), JSON.stringify(USERS)); writeFileSync(join(tmp, 'app.env'), '')
const open = <T>(f: (c: Core, u: (id: string) => User) => T) => { const db = openDb(file), c = new Core(db, USERS); try { return f(c, (id) => c.users.get(id)!) } finally { db.close() } }
const run = (...a: string[]) => { try { return execFileSync(process.execPath, ['--no-warnings', join(root, 'src/cli.ts'), ...a], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, PLAN_ENV: join(tmp, 'app.env'), DB_PATH: file, HUB_DIR: join(tmp, 'hub'), USERS_FILE: join(tmp, 'users.json') } }) } catch (e: any) { return `ОТКАЗ ${e.stdout}${e.stderr}` } }
const done = () => open((c) => c.listScreens().filter((s) => s.state === 'accepted').map((s) => s.id).sort())

test('plan accept и unaccept: логин, показ без yes, всё или ничего, за заказчика нельзя', () => {
  open((c, u) => {
    for (const id of ['1', '2', '3']) { const s = c.createScreen(u('andrey'), { id, title: `Экран ${id}`, group: 'Г', spec: { goal: 'Ц' } }); if (id === '1') c.vote(u('vitaly'), s.edition_id!, 'yes') }
    c.createScreen(u('andrey'), { id: '4', title: 'С вопросом', group: 'Г', spec: { goal: 'Ц', ask: ['Как?'] } })
  })
  // без логина, с чужой ролью, с агентом и без номеров ничего не делает
  assert.match(run('accept', '1', '2', 'yes'), /^ОТКАЗ[\s\S]*Сначала логин/)
  assert.match(run('accept', 'vitaly', '1', 'yes'), /^ОТКАЗ[\s\S]*под своим входом/)
  assert.match(run('accept', 'agent-maxim', '1', 'yes'), /^ОТКАЗ[\s\S]*Сначала логин/)
  assert.match(run('accept', 'maxim', 'yes'), /^ОТКАЗ[\s\S]*Перечислите/)
  const show = run('accept', 'maxim', '1', '2')
  assert.match(show, /№1 Экран 1, редакция 1\. Согласны: Виталий[\s\S]*№2[^\n]*СОГЛАСИЯ НЕТ[\s\S]*ничего не изменилось/)
  assert.match(run('accept', 'maxim', '1', '4', '77', 'yes'), /^ОТКАЗ[\s\S]*Ничего не изменилось[\s\S]*№4: в ТЗ есть вопросы[\s\S]*77/)
  assert.deepEqual(done(), [])
  assert.match(run('accept', 'maxim', '1', '2', 'yes'), /Принято от имени: Максим, экранов: 2/)
  assert.match(run('accept', 'andrey', '3', 'yes'), /Принято от имени: Андрей, экранов: 1/)
  assert.deepEqual(done(), ['1', '2', '3'])
  assert.match(run('accept', 'maxim', '1', 'yes'), /^ОТКАЗ[\s\S]*уже принят/)
  // снять можно только своё
  assert.match(run('unaccept', 'maxim', '1', '3', 'yes'), /^ОТКАЗ[\s\S]*№3: принял не Максим, а Андрей/)
  assert.deepEqual(done(), ['1', '2', '3'])
  assert.match(run('unaccept', 'maxim', '1', 'yes'), /Согласование снято от имени: Максим, экранов: 1/)
  assert.deepEqual(done(), ['2', '3'])
  open((c) => {
    assert.deepEqual(c.getScreen('1').proposal!.votes.map((v) => v.user_id), ['vitaly'])
    const e = c.db.prepare("SELECT kind, actor, data FROM events WHERE kind IN ('accepted','unaccepted') ORDER BY id").all() as any[]
    assert.deepEqual(e.map((x) => [x.kind, x.actor]), [['accepted', 'maxim'], ['accepted', 'maxim'], ['accepted', 'andrey'], ['unaccepted', 'maxim']])
    for (const x of e) assert.match(eventText(x.kind, JSON.parse(x.data)), /\(командой на сервере\)$/)
  })
  assert.equal(readdirSync(join(tmp, 'backups')).length, 3)
})
