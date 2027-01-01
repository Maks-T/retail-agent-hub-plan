import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { root } from './pieces.ts'

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(d, f.name)) : [join(d, f.name)]))
test('собранные страницы соответствуют исходникам', { skip: !existsSync(join(root, 'node_modules/@tailwindcss/cli')) && 'нет средств сборки: npm ci' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ui-'))
  try {
    execFileSync(process.execPath, ['web/build.mjs', tmp], { cwd: root })
    const now = readdirSync(join(root, 'public/ui')).sort()
    assert.deepEqual(readdirSync(tmp).sort(), now, 'выполните npm run web')
    for (const f of now) assert.ok(readFileSync(join(tmp, f)).equals(readFileSync(join(root, 'public/ui', f))), `${f}: выполните npm run web`)
  } finally { rmSync(tmp, { recursive: true, force: true }) }
})
test('код общий: ни имён людей, ни слов и кодов одного проекта', () => {
  const names = (JSON.parse(readFileSync(join(root, 'config/users.example.json'), 'utf8')) as { name: string; human: boolean }[]).filter((u) => u.human).map((u) => u.name), bad: string[] = []
  const no = new RegExp(`${names.join('|')}|[Кк]асс[аыуе]|[Кк]урьер|(?<![№А-Яа-я])П[1-8](?!\\d)`)
  for (const f of [...files(join(root, 'src')), ...files(join(root, 'web'))]) for (const [i, l] of readFileSync(f, 'utf8').split('\n').entries()) if (no.test(l.replace(/\/\*.*?\*\/|\/\/.*$/g, ''))) bad.push(`${f.slice(root.length + 1)}:${i + 1} ${l.match(no)![0]}`)
  assert.deepEqual(bad, [])
})
test('из браузера только свои адреса', () => {
  const css = readFileSync(join(root, 'public/ui/app.css'), 'utf8'), html = readFileSync(join(root, 'public/index.html'), 'utf8')
  assert.doesNotMatch(css, /url\(["']?https?:/); assert.doesNotMatch(html, /(src|href)="https?:/)
})
