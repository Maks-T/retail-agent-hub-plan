import { randomInt } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from './db.ts'
import { CLOSED, DEFAULTS, KINDS, kindOf, RIGHTS, type Kind, type Right, seat } from './roles.ts'
import { AppError, type User } from './types.ts'
import { text } from './web.ts'

type Row = Record<string, any>
export type Project = { id: string; title: string; at: string }
export const FIRST = 'main'
const tables = `
  CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL, human INTEGER NOT NULL, photo BLOB);
  CREATE TABLE IF NOT EXISTS members (project_id TEXT NOT NULL REFERENCES projects(id), user_id TEXT NOT NULL REFERENCES people(id), kind TEXT NOT NULL, role TEXT NOT NULL, rights TEXT NOT NULL, shots INTEGER, off INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL, PRIMARY KEY (project_id, user_id));`

/** Проекты и их участники. Лежат в главной базе рядом с паролями: человек один, а роль в каждом проекте своя. */
export class People {
  db: Db
  /** Все, у кого есть вход: общий список для Auth. */
  all = new Map<string, User>()
  onChange: (project: string) => void = () => {}
  /** file: список участников из хаба, по нему права возвращаются, если базу собирают заново. */
  constructor(db: Db, seed: User[], title: string, photos?: string, file?: string) {
    this.db = db
    const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'members'").get()
    db.exec(tables)
    const now = new Date().toISOString()
    db.prepare('INSERT OR IGNORE INTO projects VALUES (?,?,?)').run(FIRST, title, now)
    // прежний список участников: новых добавляем, правки прав из базы не трогаем
    for (const u of seed) this.seed(u, photos)
    if (fresh && file && existsSync(file)) this.load(JSON.parse(readFileSync(file, 'utf8')))
    this.read()
  }
  seed(u: User, photos?: string) {
    const s = seat(u), file = photos && join(photos, `${u.id}.webp`)
    this.db.prepare('INSERT OR IGNORE INTO people VALUES (?,?,?,?)').run(u.id, u.name, u.human ? 1 : 0, file && existsSync(file) ? readFileSync(file) : null)
    this.db.prepare('INSERT OR IGNORE INTO members VALUES (?,?,?,?,?,?,0,?)').run(FIRST, u.id, kindOf(u), u.role, JSON.stringify(s.rights), u.ownsShots === undefined ? null : u.ownsShots ? 1 : 0, new Date().toISOString())
  }
  /** Для хаба: кто в проекте и с какими правами. Паролей и фото здесь нет. */
  dump(project: string) {
    const p = this.projects().find((x) => x.id === project)!
    return JSON.stringify({ title: p.title, members: this.db.prepare('SELECT m.user_id id, p.name, p.human, m.kind, m.role, m.rights, m.shots, m.off FROM members m JOIN people p ON p.id = m.user_id WHERE m.project_id = ? ORDER BY m.rowid').all(project) }, null, 1) + '\n'
  }
  private load(d: { title: string; members: Row[] }) {
    this.db.prepare('UPDATE projects SET title = ? WHERE id = ?').run(d.title, FIRST)
    for (const r of d.members) {
      this.db.prepare('INSERT OR IGNORE INTO people VALUES (?,?,?,NULL)').run(r.id, r.name, r.human)
      this.db.prepare('INSERT INTO members VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET kind = excluded.kind, role = excluded.role, rights = excluded.rights, shots = excluded.shots, off = excluded.off').run(FIRST, r.id, r.kind, r.role, r.rights, r.shots, r.off, new Date().toISOString())
    }
  }
  private read() {
    this.all.clear()
    for (const r of this.db.prepare('SELECT id, name, human FROM people').all() as Row[]) this.all.set(r.id, { id: r.id, name: r.name, role: '', human: !!r.human, canVote: false, canDev: false })
  }
  projects(): Project[] {
    return this.db.prepare('SELECT * FROM projects ORDER BY rowid').all() as unknown as Project[]
  }
  /** Проекты, куда человека пустили. */
  of(user: string) {
    return this.db.prepare('SELECT p.* FROM projects p JOIN members m ON m.project_id = p.id WHERE m.user_id = ? AND m.off = 0 ORDER BY p.rowid').all(user) as unknown as Project[]
  }
  members(project: string): User[] {
    return (this.db.prepare('SELECT m.*, p.name, p.human, p.photo IS NOT NULL AS has FROM members m JOIN people p ON p.id = m.user_id WHERE m.project_id = ? ORDER BY m.rowid').all(project) as Row[]).map((r) => {
      const rights = JSON.parse(r.rights) as Right[]
      return seat({ id: r.user_id, name: r.name, role: r.role, human: !!r.human, canVote: false, canDev: false, kind: r.kind, rights: r.off ? [] : rights, guest: r.kind === 'guest' || (r.kind === 'agent' && !rights.includes('fix') && !rights.includes('plan') && this.guestAgent(project, r.user_id)) || undefined, ...(r.shots === null ? {} : { ownsShots: !!r.shots }), off: !!r.off, photo: !!r.has })
    })
  }
  /** Агент участника обсуждений получает те же ограничения, что и его человек. */
  private guestAgent(project: string, id: string) {
    const r = this.db.prepare('SELECT kind FROM members WHERE project_id = ? AND user_id = ?').get(project, id.replace(/^agent-/, '')) as Row | undefined
    return !r || r.kind === 'guest'
  }
  photo(id: string): Buffer | null {
    const r = this.db.prepare('SELECT photo FROM people WHERE id = ?').get(id) as Row | undefined
    return r?.photo ? Buffer.from(r.photo) : null
  }

  private save(project: string, id: string, f: () => void) {
    this.db.exec('BEGIN')
    try {
      f()
      const left = this.members(project).filter((u) => !u.off)
      if (!left.some((u) => u.kind === 'architect' && u.rights!.includes('people'))) throw new AppError(409, 'Последнего архитектора убрать нельзя: некому будет раздавать права')
      if (!left.some((u) => u.rights!.includes('decide'))) throw new AppError(409, 'Должен остаться хотя бы один, кто решает')
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
    this.read()
    this.onChange(project)
    return this.members(project).find((u) => u.id === id)!
  }
  private rights(kind: Kind, v: unknown): Right[] {
    if (!Array.isArray(v) || v.some((r) => !Object.hasOwn(RIGHTS, String(r)))) throw new AppError(400, `rights: список из ${Object.keys(RIGHTS).join(', ')}`)
    const bad = kind === 'agent' && v.find((r) => CLOSED.includes(r))
    if (bad) throw new AppError(403, `Агенту нельзя дать «${RIGHTS[bad as Right]}»`)
    return (Object.keys(RIGHTS) as Right[]).filter((r) => v.includes(r))
  }
  private kind(v: unknown, human: boolean): Kind {
    if (typeof v !== 'string' || !Object.hasOwn(KINDS, v) || (v === 'agent') === human) throw new AppError(400, `Роль: ${Object.keys(KINDS).join(', ')}`)
    return v as Kind
  }
  set(project: string, id: string, p: { kind?: unknown; rights?: unknown; role?: unknown; off?: unknown }) {
    const now = this.members(project).find((u) => u.id === id)
    if (!now) throw new AppError(404, 'Такого участника в проекте нет')
    const kind = p.kind === undefined ? now.kind! : this.kind(p.kind, now.human)
    const rights = p.rights !== undefined ? this.rights(kind, p.rights) : kind !== now.kind ? DEFAULTS[kind] : (JSON.parse((this.db.prepare('SELECT rights FROM members WHERE project_id = ? AND user_id = ?').get(project, id) as Row).rights) as Right[])
    const role = p.role !== undefined ? text(p.role, 'Кто это', 40) : kind !== now.kind ? KINDS[kind] : now.role
    if (p.off !== undefined && typeof p.off !== 'boolean') throw new AppError(400, 'off: true или false')
    return this.save(project, id, () => this.db.prepare('UPDATE members SET kind = ?, role = ?, rights = ?, off = ? WHERE project_id = ? AND user_id = ?').run(kind, role, JSON.stringify(rights), (p.off ?? now.off) ? 1 : 0, project, id))
  }
  /** Новый участник и его агент. Человек уже есть в другом проекте: даём доступ и сюда. */
  add(project: string, p: { id?: unknown; name?: unknown; kind?: unknown; role?: unknown }) {
    const id = text(p.id, 'Логин', 30).toLowerCase()
    if (!/^[a-z][a-z0-9]{1,29}$/.test(id)) throw new AppError(400, 'Логин: латинские буквы и цифры, например anna')
    if (this.members(project).some((u) => u.id === id)) throw new AppError(409, 'Такой участник уже есть')
    const old = this.all.get(id), kind = this.kind(p.kind ?? 'client', true), name = old?.name ?? text(p.name, 'Имя', 30)
    if (!old && [...this.all.values()].some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new AppError(409, 'Это имя занято: добавьте букву фамилии')
    if (!/^[\p{L}\d][\p{L}\d .-]*$/u.test(name)) throw new AppError(400, 'Имя: буквы, цифры, пробел и точка')
    const now = new Date().toISOString(), agent = `agent-${id}`
    const u = this.save(project, id, () => {
      if (!old) { this.db.prepare('INSERT INTO people VALUES (?,?,1,NULL)').run(id, name); this.db.prepare('INSERT OR IGNORE INTO people VALUES (?,?,0,NULL)').run(agent, `Агент: ${name}`) }
      const put = this.db.prepare('INSERT INTO members VALUES (?,?,?,?,?,NULL,0,?)')
      put.run(project, id, kind, p.role === undefined ? KINDS[kind] : text(p.role, 'Кто это', 40), JSON.stringify(DEFAULTS[kind]), now)
      put.run(project, agent, 'agent', KINDS.agent, JSON.stringify(DEFAULTS.agent), now)
    })
    return { user: u, fresh: !old }
  }
  /** Новый проект: пустой, создатель в нём архитектор. Чужих данных в нём нет и быть не может: база своя. */
  create(me: User, p: { id?: unknown; title?: unknown }) {
    const id = text(p.id, 'Адрес проекта', 30).toLowerCase(), title = text(p.title, 'Название', 60)
    if (!/^[a-z][a-z0-9-]{1,29}$/.test(id)) throw new AppError(400, 'Адрес проекта: латинские буквы, цифры и дефис')
    if (this.projects().some((x) => x.id === id)) throw new AppError(409, 'Такой адрес занят')
    const now = new Date().toISOString(), put = this.db.prepare('INSERT INTO members VALUES (?,?,?,?,?,NULL,0,?)')
    this.db.exec('BEGIN')
    try {
      this.db.prepare('INSERT INTO projects VALUES (?,?,?)').run(id, title, now)
      put.run(id, me.id, 'architect', KINDS.architect, JSON.stringify(DEFAULTS.architect), now)
      if (this.all.has(`agent-${me.id}`)) put.run(id, `agent-${me.id}`, 'agent', KINDS.agent, JSON.stringify(['talk', 'fix', 'plan', 'schemes']), now)
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
    return { id, title, at: now }
  }
  /** Человек сам решает, как подписан его агент: хоть «Агент Максима (ночной)». Имя общее для всех проектов и для прежних сообщений. */
  nameAgent(me: User, v: unknown) {
    const id = `agent-${me.id}`, name = text(v, 'Имя агента', 40).replace(/\s+/g, ' ').trim(), flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
    if (!me.human || !this.all.has(id)) throw new AppError(403, 'Имя агенту даёт его человек')
    if (!/^[\p{L}\d][\p{L}\p{N} .,:+()/-]*$/u.test(name) || flat(name).length < 2) throw new AppError(400, 'Имя агента: буквы, цифры, пробел, скобки, точка, запятая и дефис')
    // чужим именем, даже с точкой на конце, не назваться
    if ([...this.all.values()].some((u) => u.id !== id && flat(u.name) === flat(name))) throw new AppError(409, 'Так уже зовут другого участника')
    this.db.prepare('UPDATE people SET name = ? WHERE id = ?').run(name, id)
    this.read()
    for (const p of this.projects()) if (this.members(p.id).some((u) => u.id === id)) this.onChange(p.id)
    return { ok: true, name }
  }
  rename(id: string, title: unknown) {
    this.db.prepare('UPDATE projects SET title = ? WHERE id = ?').run(text(title, 'Название', 60), id)
    this.onChange(id)
  }
}
/** Пароль, который удобно продиктовать. Показываем один раз. */
export const newPassword = () => { const abc = 'abcdefghjkmnpqrstuvwxyz23456789'; return Array.from({ length: 16 }, () => abc[randomInt(abc.length)]).join('').replace(/(.{4})(?=.)/g, '$1-') }
