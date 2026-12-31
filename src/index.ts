import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { config, loadUsers } from './config.ts'
import { openDb } from './db.ts'
import { restore } from './hub.ts'
import { createApp } from './http.ts'

mkdirSync(dirname(config.dbPath), { recursive: true })
const db = openDb(config.dbPath)
// новая установка: база собирается из хранилища сама
if (!(db.prepare('SELECT count(*) c FROM screens').get() as { c: number }).c) {
  const n = restore(db, config.hubDir, loadUsers(config.usersFile).find((u) => u.human && u.canDev))
  // восстановленная история никому не показывается как новая
  for (const u of loadUsers(config.usersFile)) if (u.human) db.prepare('INSERT OR IGNORE INTO seen SELECT ?, max(id) FROM events HAVING max(id) IS NOT NULL').run(u.id)
  if (n.screens) console.log(`Восстановлено из хранилища: экранов ${n.screens}, редакций ${n.editions}, комментариев ${n.notes}`)
}
const app = createApp(config, db, loadUsers(config.usersFile))
app.hub.writeAll()
app.server.listen(config.port, config.host, () => console.log(`Платформа: http://${config.host}:${config.port}, адрес ${config.publicUrl}, GitHub ${config.gitPush ? 'включён' : 'выключен'}`))
for (const s of ['SIGTERM', 'SIGINT'] as const)
  process.once(s, async () => {
    setTimeout(() => process.exit(1), 20_000).unref()
    await app.close()
    db.close()
    process.exit(0)
  })
