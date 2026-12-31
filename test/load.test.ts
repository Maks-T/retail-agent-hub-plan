import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { load, specKey } from '../src/load.ts'
import { ORDER, piece, PNG, site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'load-'))
after(() => rmSync(tmp, { recursive: true, force: true }))
const git = (dir: string, ...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: ['ignore', 'pipe', 'pipe'] })

test('plan load: кусочки из inbox/pieces, общие раньше экранов, повтор не затирает правки', async () => {
  const hub = join(tmp, 'hub'), far = join(tmp, 'far.git'), work = join(tmp, 'work')
  mkdirSync(hub); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', far]); execFileSync('git', ['clone', '-q', far, work], { stdio: 'ignore' })
  const put = (f: string, d: string | Buffer) => { mkdirSync(dirname(join(work, f)), { recursive: true }); writeFileSync(join(work, f), d) }
  for (const id of ORDER) for (const [f, d] of Object.entries(piece(id))) put(`inbox/pieces/${id}/${f}`, d.replace(/\n/g, '\r\n'))
  put('inbox/pieces/32/photo.png', PNG)
  put('inbox/pieces/999/screen.tsx', 'x')
  const empty = { goal: '', screen: [], rules: [], access: '', accept: [], ask: [] }
  // 32: ТЗ вместе с кусочком, 41: только ТЗ, 129: черновик писали с другого ТЗ
  const draft = (id: string, base: string) => put(`inbox/specs/${id}.json`, JSON.stringify({ base, why: `По схеме П1, ${id}`, spec: { ...empty, goal: `Новая цель ${id}`, rules: ['Правило'] } }))
  draft('32', specKey({ ...empty, goal: 'Цель 32' })); draft('41', specKey({ ...empty, goal: 'Цель 41' })); draft('129', specKey({ ...empty, goal: 'другое' }))
  git(work, 'checkout', '-q', '-B', 'main'); git(work, 'add', '-A'); git(work, 'commit', '-qm', 'x'); git(work, 'push', '-q', 'origin', 'main')
  const s = await site(hub, join(tmp, 'plan.db'))
  try {
    await s.screens()
    for (const id of ['32', '41', '129']) await s.call('andrey', 'POST', `/api/screens/${id}/editions`, { base_n: await s.latest(id), spec: { ...empty, goal: `Цель ${id}` }, why: 'начало' })
    const before = Object.fromEntries(['32', '41', '129'].map((id) => [id, s.app.core.getScreen(id).latest_n]))
    try { git(hub, 'rev-parse', '--git-dir') } catch { git(hub, 'init', '-q', '-b', 'main') }
    try { git(hub, 'remote', 'add', 'origin', far) } catch {}
    git(hub, 'commit', '-q', '--allow-empty', '-m', 'x'); git(hub, 'branch', '-M', 'main')
    const log: string[] = [], cfg = { hubDir: hub, publicUrl: s.base, port: Number(new URL(s.base).port) } as any
    const go = (yes = true) => { log.length = 0; return load(cfg, s.app.core.db, s.app.auth, (x) => log.push(x), yes) }
    // без yes: чьё предложение уйдёт и чьи голоса сбросятся, на платформе ничего не меняется
    await s.call('vitaly', 'POST', `/api/editions/${s.app.core.getScreen('32').proposal!.id}/vote`, { vote: 'yes' })
    const same = () => JSON.stringify([s.app.core.db.prepare('SELECT count(*) c FROM editions').get(), s.app.core.db.prepare('SELECT count(*) c FROM votes').get(), s.app.core.db.prepare('SELECT count(*) c FROM files').get()]), was = same()
    await go(false)
    assert.equal(same(), was)
    assert.match(log.join('\n'), /32: кусочек и ТЗ, будет предложена новая редакция\. Заменит предложение: Андрей, редакция \d+\. Сбросит голоса: Виталий/)
    assert.match(log.join('\n'), /Сбросятся голоса: 1, экранов: 1 \(№32\)[\s\S]*Ничего не записано\. Занести: plan load yes/)
    await assert.rejects(go(), /Не загружено файлов: 1/)
    assert.deepEqual(log.slice(0, 3).map((x) => x.split(':')[0]), ['ui-kit', 'data', 'app'])
    assert.match(log.join('\n'), /999: не загружено/)
    for (const id of ORDER) assert.ok(s.app.pieces.current(id), id)
    assert.deepEqual([...s.app.pieces.read(s.app.pieces.current('32')!.sha).keys()].sort(), ['photo.png', 'screen.json', 'screen.tsx'])
    const goal = (id: string) => s.app.core.getScreen(id).proposal!.spec.goal
    assert.deepEqual([goal('32'), goal('41'), goal('129')], ['Новая цель 32', 'Новая цель 41', 'Цель 129'])
    // ТЗ и кусочек одной редакцией: голосовать один раз
    assert.deepEqual([s.app.core.getScreen('32').latest_n - before['32'], s.app.core.getScreen('41').latest_n - before['41']], [1, 1])
    // автор агент, временный токен команда за собой убрала
    assert.equal(s.app.core.getScreen('32').proposal!.author, 'agent-maxim')
    assert.equal(s.app.auth.tokens().filter((x) => x.user_id === 'agent-maxim').length, 1)
    assert.match(s.app.core.getScreen('32').proposal!.why, /По схеме П1, 32\. Кусочек прототипа/)
    assert.match(log.join('\n'), /Кусочков: 6, ТЗ: 2, без изменений: 0[\s\S]*поменяли после черновика, их не трогал: №129/)
    // после загрузки человек поправил и ТЗ: повтор не возвращает черновик
    await s.call('andrey', 'POST', '/api/screens/41/editions', { base_n: s.app.core.getScreen('41').latest_n, spec: { goal: 'Поправил человек' }, why: 'уточнил' })
    // человек поправил кусочек на платформе: старая папка его не откатывает
    await s.put('34', { 'screen.tsx': piece('34')['screen.tsx'].replace('Выдача заказа', 'Выдать') })
    const n = s.app.pieces.current('34')!.n
    await assert.rejects(go())
    assert.equal(s.app.pieces.current('34')!.n, n)
    assert.equal(goal('41'), 'Поправил человек')
    assert.match(log.join('\n'), /Кусочков: 0, ТЗ: 0, без изменений: 7/)
  } finally { s.app.server.closeAllConnections(); await s.app.close() }
})
