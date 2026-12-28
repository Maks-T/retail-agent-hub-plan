import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Номер и время сборки пишет deploy/pack.sh. build считается по самим файлам: по нему открытая вкладка узнаёт об обновлении. */
export function appVersion(root: string) {
  const p = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string; released?: string }
  const h = createHash('sha256').update(p.version)
  for (const d of ['public', 'src']) for (const f of readdirSync(join(root, d)).sort()) h.update(f).update(readFileSync(join(root, d, f)))
  return { version: p.version, released: p.released ?? null, build: h.digest('hex').slice(0, 12) }
}
