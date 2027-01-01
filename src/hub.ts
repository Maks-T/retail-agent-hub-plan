import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Core } from './core.ts'
import type { Db } from './db.ts'
import { dropNotes, oldPlan } from './old.ts'
import type { User } from './types.ts'
import { NEW } from './schema.ts'
import { toTsv } from './tables.ts'
import { fileKey, screenMarkdown } from './export.ts'

const run = promisify(execFile)
type Row = Record<string, any>
const EVENTS = 'events'

/** Хранение в виде обычных файлов и отправка в GitHub. База собирается из этих файлов заново. */
export class Hub {
  core: Core
  db: Db
  dir: string
  push: boolean
  dirty = new Set<string>()
  months = new Set<string>()
  writeTimer: NodeJS.Timeout | null = null
  pushTimer: NodeJS.Timeout | null = null
  busy: Promise<void> = Promise.resolve()
  state: { ok: boolean; pending_since: string | null; error: string | null } = { ok: true, pending_since: null, error: null }
  onState: () => void = () => {}
  /** Файлы новых разделов: имя и что в нём. Прежняя версия их не знает и не трогает. */
  extra = new Map<string, () => string | null>()

  constructor(core: Core, dir: string, push: boolean) {
    this.core = core
    this.db = core.db
    this.dir = dir
    this.push = push
    for (const d of ['screens', 'threads', 'polls', 'tables', 'spec', EVENTS, 'files']) mkdirSync(join(dir, d), { recursive: true })
    const ignore = join(dir, '.gitignore')
    if (!existsSync(ignore)) writeFileSync(ignore, '.git-ignored-tmp/\n')
  }

  private put(rel: string, body: string) {
    const to = join(this.dir, rel)
    if (existsSync(to) && readFileSync(to, 'utf8') === body) return
    writeFileSync(to + '.part', body)
    renameSync(to + '.part', to)
  }

  /** Вызывается на каждое событие. */
  touch(screen: string | null, at: string, urgent = false) {
    if (screen) this.dirty.add(screen)
    this.months.add(at.slice(0, 7))
    this.state.pending_since ??= this.core.now()
    this.writeTimer ??= setTimeout(() => this.write(), 500)
    this.schedule(urgent ? 1500 : 60_000)
  }
  private due = 0
  private schedule(ms: number) {
    if (!this.push) return
    const due = Date.now() + ms
    if (this.pushTimer && this.due <= due) return
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.due = due
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null
      void this.sync()
    }, ms)
  }

  /** Записывает изменённое в файлы. */
  write() {
    if (this.writeTimer) clearTimeout(this.writeTimer)
    this.writeTimer = null
    for (const id of this.dirty) this.writeScreen(id)
    for (const m of this.months) this.put(join(EVENTS, `${m}.jsonl`), this.lines(this.db.prepare('SELECT * FROM events WHERE substr(at,1,7) = ? ORDER BY id').all(m) as Row[], ['data']))
    const plan = this.core.plan.dump()
    this.put('plan.json', JSON.stringify(plan, null, 2) + '\n')
    this.put('plan.md', this.core.plan.markdown())
    for (const t of this.core.tables.files()) this.put(`tables/${t.id}.tsv`, toTsv(t.grid))
    for (const t of this.core.tables.dump()) this.put(`tables/${t.id}.json`, JSON.stringify(t) + '\n')
    for (const [file, list] of [['blocks.json', this.core.plan.blocks()], ['plan-archive.json', this.core.plan.archive()]] as const) if (list.length || existsSync(join(this.dir, file))) this.put(file, JSON.stringify(list, null, 1) + '\n')
    const project = this.core.plan.project.dump()
    if (project || existsSync(join(this.dir, 'project.json'))) this.put('project.json', JSON.stringify(project ?? {}, null, 1) + '\n')
    const later = this.core.plan.backlog()
    if (later.length || existsSync(join(this.dir, 'backlog.jsonl'))) this.put('backlog.jsonl', this.lines(later))
    const links = this.core.links.dump()
    if (links.length || existsSync(join(this.dir, 'links.jsonl'))) this.put('links.jsonl', this.lines(links))
    const map = this.core.groups.dump()
    if (map.groups.length || existsSync(join(this.dir, 'groups.json'))) this.put('groups.json', JSON.stringify(map, null, 1) + '\n')
    // отдельным файлом: прежняя версия платформы его не знает и восстанавливается без него
    const pieces = this.db.prepare('SELECT * FROM pieces ORDER BY edition_id').all() as Row[]
    if (pieces.length || existsSync(join(this.dir, 'pieces.jsonl'))) this.put('pieces.jsonl', this.lines(pieces))
    const builds = this.db.prepare('SELECT * FROM builds ORDER BY n').all() as Row[]
    if (builds.length) this.put('builds.jsonl', this.lines(builds, ['parts', 'versions', 'broken']))
    for (const [file, sql] of [['places.jsonl', 'SELECT p.* FROM note_places p JOIN notes n ON n.id = p.note_id ORDER BY p.note_id'], ['wide-places.jsonl', 'SELECT p.* FROM wide_places p JOIN notes n ON n.id = p.note_id ORDER BY p.note_id'], ['area-places.jsonl', 'SELECT p.* FROM area_places p JOIN notes n ON n.id = p.note_id ORDER BY p.note_id'], ['scheme-shapes.jsonl', 'SELECT p.* FROM scheme_shapes p JOIN notes n ON n.id = p.note_id ORDER BY p.note_id'], ['scheme-places.jsonl', 'SELECT p.* FROM scheme_places p JOIN notes n ON n.id = p.note_id ORDER BY p.note_id'], ['views.jsonl', 'SELECT * FROM views ORDER BY screen_id, piece, state, side, theme']]) {
      const rows = this.db.prepare(sql).all() as Row[]
      if (rows.length || existsSync(join(this.dir, file))) this.put(file, this.lines(rows))
    }
    const protos = this.db.prepare('SELECT * FROM prototypes ORDER BY n').all() as Row[]
    if (protos.length) this.put('prototypes.jsonl', this.lines(protos))
    for (const { file, table } of NEW) {
      if (!file) continue
      const rows = this.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() as Row[]
      if (rows.length || existsSync(join(this.dir, file))) this.put(file, this.lines(rows))
    }
    for (const [file, text] of this.extra) { const t = text(); if (t !== null) this.put(file, t) }
    this.put('files/index.jsonl', this.lines(this.db.prepare('SELECT * FROM files ORDER BY at, sha').all() as Row[]))
    this.dirty.clear()
    this.months.clear()
    if (!this.push) this.state.pending_since = null
  }
  markAll() {
    for (const s of this.db.prepare('SELECT id FROM screens').all() as Row[]) this.dirty.add(s.id)
    for (const m of this.db.prepare('SELECT DISTINCT substr(at,1,7) m FROM events').all() as Row[]) this.months.add(m.m)
  }
  writeAll() {
    this.markAll()
    // экран удалили на сервере: его файлы тоже уходят
    for (const f of readdirSync(join(this.dir, 'screens'))) if (f.endsWith('.json')) this.dirty.add(JSON.parse(readFileSync(join(this.dir, 'screens', f), 'utf8')).id)
    this.write()
    if (this.push) {
      this.state.pending_since ??= this.core.now()
      this.schedule(5000)
    }
  }
  private lines(rows: Row[], json: string[] = []) {
    return rows.map((r) => JSON.stringify({ ...r, ...Object.fromEntries(json.map((k) => [k, JSON.parse(r[k])])) }) + '\n').join('')
  }
  private writeScreen(id: string) {
    const s = this.db.prepare('SELECT * FROM screens WHERE id = ?').get(id) as Row
    if (!s) {
      const k = fileKey(id)
      for (const f of [`screens/${k}.json`, `threads/${k}.jsonl`, `polls/${k}.jsonl`, `spec/${k}.md`]) rmSync(join(this.dir, f), { force: true })
      return
    }
    const editions = (this.db.prepare('SELECT * FROM editions WHERE screen_id = ? ORDER BY n').all(id) as Row[]).map(({ screen_id: _, ...e }) => ({ ...e, spec: JSON.parse(e.spec), votes: this.core.votes(e.id).map(({ edition_id: __, ...v }) => v) }))
    const key = fileKey(id)
    this.put(`screens/${key}.json`, JSON.stringify({ ...s, editions }, null, 2) + '\n')
    const notes = this.db.prepare('SELECT * FROM notes WHERE screen_id = ? ORDER BY id').all(id) as Row[]
    if (notes.length) this.put(`threads/${key}.jsonl`, this.lines(notes, ['files', 'reactions', 'ref', 'decision', 'spot', 'shots', 'theme', 'mark']))
    else rmSync(join(this.dir, `threads/${key}.jsonl`), { force: true })
    const polls = this.db.prepare('SELECT * FROM polls WHERE screen_id = ? ORDER BY id').all(id) as Row[]
    if (polls.length) this.put(`polls/${key}.jsonl`, polls.map((p) => JSON.stringify({ ...p, options: JSON.parse(p.options), votes: this.core.pollVotes(p.id) }) + '\n').join(''))
    else rmSync(join(this.dir, `polls/${key}.jsonl`), { force: true })
    const full = this.core.getScreen(id)
    const ed = full.actual ?? full.proposal ?? full.history[0]
    if (!ed) return
    const pic = (side: 'phone' | 'tablet') => {
      const f = ed[`${side}_sha`] && this.core.file(ed[`${side}_sha`]!)
      return f ? `![${side === 'phone' ? 'Телефон' : 'Планшет'}](../files/${f.sha.slice(0, 2)}/${f.sha}.${f.mime.split('/')[1].replace('jpeg', 'jpg')})\n` : ''
    }
    this.put(`spec/${key}.md`, `${screenMarkdown({ ...full, backlog: null, accepted: !!full.actual, edition: ed.n, accepted_at: ed.accepted_at, do_not_build: ed.skip, spec: ed.spec }).replace(/^## /, '# ')}\n${pic('phone')}${pic('tablet')}`)
  }

  private git(...args: string[]) {
    return run('git', ['-C', this.dir, '-c', 'user.name=plan', '-c', 'user.email=plan@localhost', ...args], { timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 16 << 20 })
  }
  /** Отправки идут строго по очереди: две одновременные команды git мешают друг другу. */
  sync() {
    return (this.busy = this.busy.then(() => this.syncNow()))
  }
  private async syncNow() {
    if (!this.push) return
    const since = this.core.now()
    try {
      this.write()
      await this.git('add', '-A')
      const { stdout } = await this.git('status', '--porcelain')
      if (stdout.trim()) await this.git('commit', '-q', '-m', `Обновление ${since.slice(0, 16).replace('T', ' ')} UTC`)
      try {
        await this.git('push', '-q', 'origin', 'HEAD')
      } catch {
        // в репозиторий что-то добавили руками: забираем, но данные платформы главнее
        const branch = (await this.git('rev-parse', '--abbrev-ref', 'HEAD')).stdout.trim()
        await this.git('fetch', '-q', 'origin', branch)
        try {
          await this.git('merge', '-q', '--no-edit', '-X', 'ours', 'FETCH_HEAD')
        } catch (e) {
          await this.git('merge', '--abort').catch(() => {})
          throw e
        }
        this.markAll()
        this.write()
        await this.git('add', '-A')
        if ((await this.git('status', '--porcelain')).stdout.trim()) await this.git('commit', '-q', '-m', 'Данные платформы восстановлены после ручной правки')
        await this.git('push', '-q', 'origin', 'HEAD')
      }
      const more = this.dirty.size || this.months.size
      this.state = { ok: true, pending_since: more ? since : null, error: null }
    } catch (e: any) {
      const msg = String(e.stderr || e.message).split('\n').filter(Boolean).pop() ?? 'ошибка'
      console.error('GitHub:', msg)
      this.state = { ok: false, pending_since: this.state.pending_since ?? since, error: 'Не удалось отправить в GitHub, повторю через минуту' }
      this.schedule(60_000)
    }
    this.onState()
  }
  async close() {
    if (this.writeTimer || this.dirty.size) this.write()
    if (this.pushTimer) {
      clearTimeout(this.pushTimer)
      this.pushTimer = null
      void this.sync()
    }
    await this.busy
    if (this.pushTimer) clearTimeout(this.pushTimer)
  }
}

/** Собирает пустую базу из файлов хранилища. */
export function restore(db: Db, dir: string, who?: User) {
  if ((db.prepare('SELECT count(*) c FROM screens').get() as Row).c) throw new Error('База не пустая: восстановление возможно только в новую базу')
  const core = new Core(db, [{ id: '-', name: '-', role: '', human: true, canVote: true, canDev: true }])
  const read = (d: string, ext: string) => (existsSync(join(dir, d)) ? readdirSync(join(dir, d)).filter((f) => f.endsWith(ext)).sort().map((f) => readFileSync(join(dir, d, f), 'utf8')) : [])
  const jsonl = (t: string) => t.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row)
  const ins = (table: string, r: Row) => {
    const k = Object.keys(r)
    if (!k.every((x) => /^[a-z_]+$/.test(x))) throw new Error(`Неверное поле в ${table}`)
    db.prepare(`INSERT INTO ${table}(${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map((x) => (r[x] !== null && typeof r[x] === 'object' ? JSON.stringify(r[x]) : r[x])))
  }
  const count = { screens: 0, editions: 0, votes: 0, notes: 0, polls: 0, tables: 0, events: 0, files: 0, links: 0, old_notes: 0 }
  db.exec('BEGIN')
  try {
    for (const t of read('screens', '.json')) {
      const { editions, ...s } = JSON.parse(t) as Row
      ins('screens', s)
      count.screens++
      for (const { votes, ...e } of editions) {
        ins('editions', { ...e, screen_id: s.id })
        count.editions++
        for (const v of votes) ins('votes', { ...v, edition_id: e.id }), count.votes++
      }
    }
    for (const t of read('threads', '.jsonl')) for (const n of jsonl(t)) ins('notes', n), count.notes++
    for (const t of read('polls', '.jsonl'))
      for (const { votes, ...p } of jsonl(t)) {
        ins('polls', p)
        count.polls++
        for (const v of votes) ins('poll_votes', { ...v, poll_id: p.id })
      }
    for (const t of read(EVENTS, '.jsonl')) for (const e of jsonl(t)) ins('events', e), count.events++
    for (const t of read('tables', '.json')) core.tables.load(JSON.parse(t)), count.tables++
    const plan = join(dir, 'plan.json')
    if (existsSync(plan)) core.plan.load(JSON.parse(readFileSync(plan, 'utf8')))
    const extra = (f: string) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), 'utf8')) : [])
    core.plan.loadBlocks(extra('blocks.json'), extra('plan-archive.json'))
    if (existsSync(join(dir, 'project.json'))) core.plan.project.load(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')))
    const later = join(dir, 'backlog.jsonl')
    if (existsSync(later)) for (const b of jsonl(readFileSync(later, 'utf8'))) ins('backlog', b)
    const links = join(dir, 'links.jsonl')
    if (existsSync(links)) for (const l of jsonl(readFileSync(links, 'utf8'))) ins('links', l), count.links++
    const map = join(dir, 'groups.json')
    if (existsSync(map)) {
      const m = JSON.parse(readFileSync(map, 'utf8')) as { groups: Row[]; places: Row[]; near?: Row[] }
      for (const g of [...m.groups].sort((a, b) => Number(a.parent_id !== null) - Number(b.parent_id !== null))) ins('flow_groups', g)
      for (const x of m.places) ins('flow_places', x)
      for (const x of m.near ?? []) ins('flow_near', x)
    }
    const protos = join(dir, 'prototypes.jsonl')
    if (existsSync(protos)) for (const p of jsonl(readFileSync(protos, 'utf8'))) ins('prototypes', p)
    const pieces = join(dir, 'pieces.jsonl')
    // редакции могло не стать, если экран удалили из прежней версии
    if (existsSync(pieces)) for (const p of jsonl(readFileSync(pieces, 'utf8'))) if (db.prepare('SELECT 1 FROM editions WHERE id = ? AND screen_id = ? AND n = ?').get(p.edition_id, p.screen_id, p.n)) ins('pieces', p)
    const builds = join(dir, 'builds.jsonl')
    if (existsSync(builds)) for (const b of jsonl(readFileSync(builds, 'utf8'))) ins('builds', b)
    for (const [file, table] of [['places.jsonl', 'note_places'], ['wide-places.jsonl', 'wide_places'], ['area-places.jsonl', 'area_places'], ['scheme-shapes.jsonl', 'scheme_shapes'], ['scheme-places.jsonl', 'scheme_places'], ['views.jsonl', 'views']]) if (existsSync(join(dir, file))) for (const r of jsonl(readFileSync(join(dir, file), 'utf8'))) ins(table, r)
    for (const { file, table } of NEW) if (file && existsSync(join(dir, file))) for (const r of jsonl(readFileSync(join(dir, file), 'utf8'))) ins(table, r)
    const index = join(dir, 'files/index.jsonl')
    if (existsSync(index)) for (const f of jsonl(readFileSync(index, 'utf8'))) ins('files', f), count.files++
    db.exec('COMMIT')
    // в хабе ещё лежат комментарии листов «Как в прототипе»: в базу их не возвращаем
    const old = oldPlan(core, dir)
    if (old.notes.length + old.unpin.length + old.whole.length) { dropNotes(core, who ?? core.users.get('-')!, dir, old); count.old_notes = old.notes.length + old.replies }
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return count
}
