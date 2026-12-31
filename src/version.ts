import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const files = (root: string, d: string): string[] => readdirSync(join(root, d), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((f) => (f.isDirectory() ? files(root, `${d}/${f.name}`) : [`${d}/${f.name}`]))
/** Номер и время сборки пишет deploy/pack.sh. build считается по самим файлам: по нему открытая вкладка узнаёт об обновлении. */
export function appVersion(root: string) {
  const p = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string; released?: string }
  const h = createHash('sha256').update(p.version)
  for (const f of ['public', 'src'].flatMap((d) => files(root, d))) h.update(f).update(readFileSync(join(root, f)))
  return { version: p.version, released: p.released ?? null, build: h.digest('hex').slice(0, 12) }
}
