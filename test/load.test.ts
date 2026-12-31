import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { load } from '../src/load.ts'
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
  git(work, 'checkout', '-q', '-B', 'main'); git(work, 'add', '-A'); git(work, 'commit', '-qm', 'x'); git(work, 'push', '-q', 'origin', 'main')
  const s = await site(hub, join(tmp, 'plan.db'))
  try {
    await s.screens()
    try { git(hub, 'rev-parse', '--git-dir') } catch { git(hub, 'init', '-q', '-b', 'main') }
    try { git(hub, 'remote', 'add', 'origin', far) } catch {}
    git(hub, 'commit', '-q', '--allow-empty', '-m', 'x'); git(hub, 'branch', '-M', 'main')
    const log: string[] = [], cfg = { hubDir: hub, publicUrl: s.base, port: Number(new URL(s.base).port) } as any
    const go = () => { log.length = 0; return load(cfg, s.app.core.db, s.app.auth, (x) => log.push(x)) }
    await assert.rejects(go(), /Не загружено файлов: 1/)
    assert.deepEqual(log.slice(0, 3).map((x) => x.split(':')[0]), ['Кусочек ui-kit', 'Кусочек data', 'Кусочек app'])
    assert.match(log.join('\n'), /Кусочек 999: не загружен/)
    for (const id of ORDER) assert.ok(s.app.pieces.current(id), id)
    assert.deepEqual([...s.app.pieces.read(s.app.pieces.current('32')!.sha).keys()].sort(), ['photo.png', 'screen.json', 'screen.tsx'])
    // человек поправил кусочек на платформе: старая папка его не откатывает
    await s.put('34', { 'screen.tsx': piece('34')['screen.tsx'].replace('Выдача заказа', 'Выдать') })
    const n = s.app.pieces.current('34')!.n
    await assert.rejects(go())
    assert.equal(s.app.pieces.current('34')!.n, n)
    assert.match(log.join('\n'), /Кусочек 34: уже загружен раньше, пропускаю/)
  } finally { s.app.server.closeAllConnections(); await s.app.close() }
})
