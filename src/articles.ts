import { readFileSync } from 'node:fs'
import type { Core } from './core.ts'
import { checkUrl, reach } from './reach.ts'
import { isBoss } from './roles.ts'
import { AppError, type User } from './types.ts'
import { body, json, type Route, text } from './web.ts'

type Row = Record<string, any>
export const SECTIONS = ['Начало', 'Схемы и процессы', 'Требования', 'Интерфейс', 'Проект', 'ИИ и агенты']
const COMMON: Row[] = JSON.parse(readFileSync(new URL('../config/articles.json', import.meta.url), 'utf8'))
const WEEK = 7 * 86_400_000

/** База знаний: ссылка или своя статья. Общие записи приходят с платформой, остальные добавляют участники проекта. */
export class Articles {
  core: Core
  local: string[]
  constructor(core: Core, local: string[]) { this.core = core; this.local = local; this.seed() }
  private get db() { return this.core.db }
  /** Общие записи обновляются вместе с платформой. Убранную человеком обратно не кладём. */
  private seed() {
    const gone = new Set((JSON.parse((this.db.prepare("SELECT value FROM meta WHERE key = 'articles_gone'").get() as Row | undefined)?.value ?? '[]')) as string[])
    for (const a of COMMON) {
      const old = this.db.prepare('SELECT * FROM articles WHERE key = ?').get(a.key) as Row | undefined
      if (gone.has(a.key) || old?.edited) continue
      if (!old) this.db.prepare('INSERT INTO articles(key, title, section, who, lang, url, text, about, author, at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(a.key, a.title, a.section, '', a.lang, a.url, a.text, a.who, 'platform', this.core.now())
      else this.db.prepare('UPDATE articles SET title = ?, section = ?, lang = ?, url = ?, text = ?, about = ? WHERE id = ?').run(a.title, a.section, a.lang, a.url, a.text, a.who, old.id)
    }
  }
  private row(id: number) { const r = this.db.prepare('SELECT * FROM articles WHERE id = ?').get(id) as Row | undefined; if (!r) throw new AppError(404, 'Такой статьи нет'); return r }
  list(me: User) {
    const read = new Set((this.db.prepare('SELECT article_id FROM article_reads WHERE user_id = ?').all(me.id) as Row[]).map((r) => r.article_id))
    return { sections: SECTIONS, list: (this.db.prepare('SELECT * FROM articles ORDER BY id').all() as Row[]).map((r) => ({ ...r, common: !!r.key, read: read.has(r.id), may: this.may(me, r) })) }
  }
  private may(me: User, r: Row) { return me.human && (isBoss(me) || r.author === me.id) }
  save(me: User, p: Row, id?: number) {
    if (!me.human) throw new AppError(403, 'Базу знаний пополняют люди')
    const old = id === undefined ? null : this.row(id)
    if (old && !this.may(me, old)) throw new AppError(403, 'Править может автор или архитектор')
    const title = text(p.title ?? old?.title, 'Название', 120), section = p.section ?? old?.section ?? SECTIONS[0], about = text(p.about ?? old?.about ?? '', 'Пояснение', 200, false), who = text(p.who ?? old?.who ?? '', 'Для кого', 60, false), lang = p.lang ?? old?.lang ?? 'ru'
    if (!SECTIONS.includes(section)) throw new AppError(400, `Раздел: ${SECTIONS.join(', ')}`)
    if (!['ru', 'en', 'de', 'be'].includes(lang)) throw new AppError(400, 'Язык: ru, en, de или be')
    const url = p.url === undefined ? (old?.url ?? null) : p.url ? link(p.url) : null, words = text(p.text ?? old?.text ?? '', 'Текст', 20_000, false)
    if (!url && !words) throw new AppError(400, 'Дайте ссылку или напишите текст')
    return this.core.tx(() => {
      const r = old ? (this.db.prepare('UPDATE articles SET title = ?, section = ?, who = ?, lang = ?, url = ?, text = ?, about = ?, edited = ?, broken = NULL, checked = NULL WHERE id = ?').run(title, section, who, lang, url, words, about, this.core.now(), old.id), old.id as number) : Number(this.db.prepare('INSERT INTO articles(title, section, who, lang, url, text, about, author, at) VALUES (?,?,?,?,?,?,?,?,?)').run(title, section, who, lang, url, words, about, me.id, this.core.now()).lastInsertRowid)
      this.core.log(me, 'article', null, { article_id: r, title, fresh: !old })
      return { id: r }
    })
  }
  remove(me: User, id: number) {
    const r = this.row(id)
    if (!this.may(me, r)) throw new AppError(403, 'Удалить может автор или архитектор')
    return this.core.tx(() => {
      if (r.key) { const gone = JSON.parse((this.db.prepare("SELECT value FROM meta WHERE key = 'articles_gone'").get() as Row | undefined)?.value ?? '[]'); this.db.prepare("INSERT INTO meta VALUES ('articles_gone', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(JSON.stringify([...gone, r.key])) }
      this.db.prepare('DELETE FROM article_reads WHERE article_id = ?').run(id); this.db.prepare('DELETE FROM articles WHERE id = ?').run(id)
      this.core.log(me, 'article_deleted', null, { title: r.title })
      return { ok: true }
    })
  }
  read(me: User, id: number, on: unknown) {
    this.row(id)
    if (on === false) this.db.prepare('DELETE FROM article_reads WHERE article_id = ? AND user_id = ?').run(id, me.id)
    else this.db.prepare('INSERT OR IGNORE INTO article_reads VALUES (?,?,?)').run(id, me.id, this.core.now())
    return { ok: true }
  }
  /** Раз в неделю проверяем ссылки. Неработающие помечаем, не удаляем. */
  async checkLinks(all = false) {
    const edge = new Date(Date.parse(this.core.now()) - WEEK).toISOString()
    for (const r of this.db.prepare('SELECT id, url FROM articles WHERE url IS NOT NULL AND (checked IS NULL OR checked < ? OR ?)').all(edge, all ? 1 : 0) as Row[]) {
      let bad: string | null = null
      try { const x = await reach(r.url, { headers: { 'user-agent': 'link-check', accept: 'text/html' }, wait: 15_000, local: this.local }); x.body.destroy(); if (x.status === 404 || x.status === 410 || x.status >= 500) bad = `ответ ${x.status}` } catch (e: any) { bad = e.code === 'REDIRECT' ? null : e.code === 'ENOTFOUND' ? 'адрес не найден' : e instanceof AppError ? e.message : 'не открывается' }
      this.db.prepare('UPDATE articles SET broken = ?, checked = ? WHERE id = ?').run(bad, this.core.now(), r.id)
    }
  }
}
const link = (v: unknown) => { let u: URL; try { u = new URL(String(v)) } catch { throw new AppError(400, 'Ссылка должна начинаться с https://') } if (u.protocol !== 'https:' || u.username || u.href.length > 1000) throw new AppError(400, 'Ссылка должна начинаться с https://'); checkUrl(u.origin); return u.href }
export const articleRoutes = (x: Articles): Route => async ({ key, p, me, req, res }) => {
  const say = (v: unknown, s = 200) => { json(res, s, v); return true }
  if (key === 'GET /articles') return say(x.list(me))
  if (key === 'POST /articles') return say(x.save(me, await body(req)), 201)
  const m = p.match(/^\/articles\/(\d+)(\/read)?$/)
  if (!m) return
  if (m[2] && req.method === 'POST') return say(x.read(me, Number(m[1]), (await body(req)).on))
  if (!m[2] && req.method === 'PATCH') return say(x.save(me, await body(req), Number(m[1])))
  if (!m[2] && req.method === 'DELETE') return say(x.remove(me, Number(m[1])))
}
