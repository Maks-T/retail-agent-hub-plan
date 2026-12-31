// Первое обновление ставит прежний install.sh: он ещё не знает, что платформе нужны пакеты.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { root } from './pieces.ts'

test('без node_modules платформа запускается, а кусочки объясняют, что делать', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bare-'))
  try {
    for (const f of ['src', 'public', 'config', 'package.json', 'test/pieces.ts', 'test/samples']) cpSync(join(root, f), join(dir, f), { recursive: true })
    writeFileSync(join(dir, 'go.ts'), `import { site } from './test/pieces.ts'
const s = await site('${join(dir, 'hub')}')
await s.screens()
const out = []
for (const p of ['/health', '/', '/api/screens', '/api/screens/34', '/api/plan', '/api/pieces']) out.push((await s.call('maxim', 'GET', p)).status)
const r = await s.put('34')
console.log(JSON.stringify([out, r.status, r.body.error]))
await s.app.close()
`)
    const [codes, status, error] = JSON.parse(execFileSync(process.execPath, ['--no-warnings', 'go.ts'], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } }))
    assert.deepEqual([codes, status], [[200, 200, 200, 200, 200, 200], 503])
    assert.match(error, /plan update ещё раз/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
