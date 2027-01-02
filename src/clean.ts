/** plan screen delete 130 и plan clean 41: убрать тестовое. Запускает только хозяин сервера, на сайте и у агентов этого нет. */
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Core } from './core.ts'
import { isScreen, AppError, SHARED, type User } from './types.ts'

type Row = Record<string, any>
/** Места комментариев. Лежат рядом с комментариями, поэтому убирать их нужно вместе. */
export const PLACES = ['note_places', 'wide_places', 'desk_places', 'area_places', 'scheme_places', 'scheme_shapes', 'arrow_places', 'note_views', 'closes']
const one = (core: Core, sql: string, ...a: any[]) => (core.db.prepare(sql).get(...a) as Row).c as number
// замечания о работающем приложении очистка обсуждений не трогает
const TALK = 'screen_id = ? AND issue IS NULL AND (parent_id IS NULL OR parent_id NOT IN (SELECT id FROM notes WHERE issue IS NOT NULL))'

export function summary(core: Core, id: string) {
  const s = core.db.prepare('SELECT id, title FROM screens WHERE id = ?').get(id) as Row | undefined
  if (!s) throw new AppError(404, `Экрана №${id} нет`)
  return {
    id: s.id as string, title: s.title as string,
    editions: one(core, 'SELECT count(*) c FROM editions WHERE screen_id = ?', id),
    accepted: one(core, "SELECT count(*) c FROM editions WHERE screen_id = ? AND status = 'accepted'", id) > 0,
    notes: one(core, `SELECT count(*) c FROM notes WHERE ${TALK}`, id),
    decisions: one(core, `SELECT count(*) c FROM notes WHERE ${TALK} AND decision IS NOT NULL`, id),
    issues: one(core, 'SELECT count(*) c FROM notes WHERE screen_id = ? AND issue IS NOT NULL', id),
    polls: one(core, 'SELECT count(*) c FROM polls WHERE screen_id = ?', id),
    links: one(core, 'SELECT count(*) c FROM links WHERE from_id = ?', id),
    links_in: one(core, 'SELECT count(*) c FROM links WHERE to_id = ?', id),
    drafts: one(core, 'SELECT count(*) c FROM drafts WHERE screen_id = ?', id),
  }
}

export function clean(core: Core, me: User, id: string, whole: boolean) {
  const { db } = core
  if (whole && !isScreen(id)) throw new AppError(400, SHARED.includes(id) ? 'UI kit и общие кусочки удалить нельзя' : 'Общую карточку удалить нельзя, можно очистить обсуждения: plan clean')
  return core.tx(() => {
    const s = summary(core, id)
    // номера удалённых запоминаем: старая ссылка не должна открыть чужой комментарий
    const last = { note_id: core.nextId('notes', 'note_id') - 1, poll_id: core.nextId('polls', 'poll_id') - 1 }
    // событие пишем до удаления: его номер не должен повториться
    if (whole) core.log(me, 'screen_deleted', null, { id, title: s.title, ...last })
    else core.log(me, 'talk_deleted', id, { notes: s.notes, polls: s.polls, ...last })
    const run = (sql: string) => db.prepare(sql).run(id)
    if (whole) run('DELETE FROM events WHERE screen_id = ?')
    else {
      run(`DELETE FROM events WHERE kind <> 'talk_deleted' AND json_extract(data, '$.note_id') IN (SELECT id FROM notes WHERE ${TALK})`)
      run("DELETE FROM events WHERE screen_id = ? AND kind IN ('note_deleted', 'poll_deleted')")
      run("DELETE FROM events WHERE kind <> 'talk_deleted' AND json_extract(data, '$.poll_id') IN (SELECT id FROM polls WHERE screen_id = ?)")
    }
    run('DELETE FROM drafts WHERE screen_id = ?')
    run('DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE screen_id = ?)')
    run('DELETE FROM polls WHERE screen_id = ?')
    run(`DELETE FROM notes WHERE ${whole ? 'screen_id = ?' : TALK}`)
    for (const t of PLACES) db.exec(`DELETE FROM ${t} WHERE note_id NOT IN (SELECT id FROM notes)`)
    if (whole) {
      run('DELETE FROM views WHERE screen_id = ?')
      run('DELETE FROM votes WHERE edition_id IN (SELECT id FROM editions WHERE screen_id = ?)')
      run('DELETE FROM pieces WHERE screen_id = ?')
      run('DELETE FROM editions WHERE screen_id = ?')
      run('DELETE FROM stage_screens WHERE screen_id = ?')
      run('DELETE FROM backlog WHERE screen_id = ?')
      run('DELETE FROM points WHERE screen_id = ?')
      run('DELETE FROM moved WHERE screen_id = ?')
      core.links.forget(id, s.title)
      core.groups.forget(id)
      core.themes.forget(id)
      run('DELETE FROM screens WHERE id = ?')
    }
    return s
  })
}

/** Копия базы целиком: в ней пароли в виде отпечатков, поэтому читает её только служба. */
export function backup(core: Core, dbPath: string) {
  const dir = join(dirname(dbPath), 'backups')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const name = `plan-${core.now().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}`
  // две команды в одну секунду: прежнюю копию не затираем
  let to = join(dir, `${name}.db`)
  for (let i = 2; existsSync(to); i++) to = join(dir, `${name}-${i}.db`)
  core.db.prepare('VACUUM INTO ?').run(to)
  chmodSync(to, 0o600)
  return to
}

/** Удаляет ветки целиком, с ответами. Номера запоминаем: старая ссылка не должна открыть чужой комментарий. */
export function dropThreads(core: Core, me: User, roots: number[], more: object = {}) {
  const { db } = core
  if (!roots.length) return
  core.tx(() => {
    const all = roots.flatMap((root) => db.prepare('SELECT id, screen_id FROM notes WHERE id = ? OR parent_id = ? ORDER BY parent_id IS NULL').all(root, root) as Row[]), last = core.nextId('notes', 'note_id') - 1
    for (const id of new Set(all.map((x) => x.screen_id))) core.log(me, 'talk_deleted', id, { notes: all.filter((x) => x.screen_id === id).length, note_id: last, ...more })
    for (const { id } of all) {
      db.prepare("DELETE FROM events WHERE json_extract(data, '$.note_id') = ? AND kind <> 'talk_deleted'").run(id)
      for (const t of ['mentions', ...PLACES]) db.prepare(`DELETE FROM ${t} WHERE note_id = ?`).run(id)
      db.prepare('DELETE FROM notes WHERE id = ?').run(id)
    }
  })
}
