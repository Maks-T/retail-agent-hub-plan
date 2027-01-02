import type { Core } from './core.ts'
import { can, isBoss, must } from './roles.ts'
import { emptySpec, hasSpec } from './spec.ts'
import { AppError, type Edition, type User } from './types.ts'

type Row = Record<string, any>

/** Решения: принять, вернуть, история. Решает один человек, вернуть можно всё принятое. */
export class Decisions {
  core: Core
  constructor(core: Core) { this.core = core }
  private get db() { return this.core.db }

  private one(id: number): Edition {
    const e = this.core.edition(this.db.prepare('SELECT * FROM editions WHERE id = ?').get(id) as Row)
    if (!e) throw new AppError(404, 'Редакции нет')
    return e
  }
  /** Решение про деньги или правила проекта. */
  weighty(edition: number) {
    return !!this.db.prepare('SELECT 1 FROM weighty WHERE edition_id = ?').get(edition)
  }
  /** Кто это может принять: право «Решать», а про деньги и правила только архитектор. */
  allow(me: User, e: Edition) {
    must(me, 'decide')
    if (this.weighty(e.id) && !isBoss(me)) throw new AppError(403, 'Это решение про деньги или правила: его принимает архитектор')
  }
  setWeighty(me: User, id: number, on: unknown) {
    if (typeof on !== 'boolean') throw new AppError(400, 'money: true или false')
    const e = this.one(id)
    if (e.status !== 'proposed') throw new AppError(409, 'Эта редакция уже закрыта')
    if (!on && !isBoss(me)) throw new AppError(403, 'Снять пометку может архитектор')
    return this.core.tx(() => {
      if (on) this.db.prepare('INSERT OR IGNORE INTO weighty VALUES (?,?,?)').run(id, me.id, this.core.now())
      else this.db.prepare('DELETE FROM weighty WHERE edition_id = ?').run(id)
      this.core.log(me, 'money', e.screen_id, { n: e.n, on })
      return { ok: true }
    })
  }

  accept(me: User, id: number) {
    return this.core.vote(me, id, 'yes')
  }
  /** Сразу несколько: весь процесс. Что принять нельзя, остаётся, причина видна. */
  acceptMany(me: User, ids: unknown) {
    must(me, 'decide')
    if (!Array.isArray(ids) || !ids.length || ids.length > 300) throw new AppError(400, 'editions: список редакций, до 300')
    const done: string[] = [], left: { screen: string; why: string }[] = []
    for (const id of new Set(ids.map(Number))) {
      const e = this.one(id)
      try { this.accept(me, id); done.push(e.screen_id) } catch (x) { if (!(x instanceof AppError)) throw x; left.push({ screen: e.screen_id, why: x.message }) }
    }
    return { done, left }
  }

  /** Кто принял эту редакцию. Записано в ленте, отдельно не храним. */
  by(screen: string, n: number): string | null {
    return (this.db.prepare("SELECT actor FROM events WHERE screen_id = ? AND kind IN ('accepted','reverted') AND json_extract(data, '$.n') = ? ORDER BY id DESC LIMIT 1").get(screen, n) as Row | undefined)?.actor ?? null
  }
  /** Кто согласен с принятой редакцией: отметившие «хорошо» и тот, кто принял. */
  agreed(e: Edition): string[] {
    const by = this.by(e.screen_id, e.n)
    return [...new Set([...this.core.votes(e.id).filter((v) => v.vote === 'yes').map((v) => v.user_id), ...(by ? [by] : [])])]
  }
  /** Что действовало: каждая принятая редакция, последняя сверху. */
  history(screen: string) {
    const s = this.core.screenRow(screen)
    const list = (this.db.prepare('SELECT * FROM editions WHERE screen_id = ? AND accepted_at IS NOT NULL ORDER BY accepted_at DESC, n DESC').all(s.id) as Row[]).map((r) => this.core.edition(r)!)
    return list.map((e) => {
      const back = this.db.prepare("SELECT data FROM events WHERE kind = 'reverted' AND screen_id = ? AND json_extract(data, '$.n') = ?").get(s.id, e.n) as Row | undefined
      return { id: e.id, n: e.n, now: e.status === 'accepted', at: e.accepted_at, by: this.by(s.id, e.n), author: e.author, why: e.why, money: this.weighty(e.id), to: back ? (JSON.parse(back.data).to as number) : null, votes: this.core.votes(e.id) }
    })
  }
  /** Вернуть как было: содержимое прежней редакции становится новой, история остаётся целиком. */
  revert(me: User, screen: string, p: { to?: unknown; why?: unknown; base_n?: unknown }) {
    must(me, 'decide')
    const why = typeof p.why === 'string' ? p.why.trim() : ''
    if (!why || why.length > 1000) throw new AppError(400, 'Почему возвращаем: от 1 до 1000 знаков')
    return this.core.tx(() => {
      const s = this.core.screenRow(screen), now = this.core.byStatus(s.id, 'accepted'), last = this.core.latest(s.id)!
      if (!now) throw new AppError(409, 'Здесь ещё ничего не принято, возвращать нечего')
      if (p.base_n !== undefined && Number(p.base_n) !== last.n) throw new AppError(409, 'Экран изменился, обновите страницу')
      const list = this.history(s.id), to = p.to === undefined ? list.find((x) => !x.now && x.n !== now.n && x.n !== list.find((y) => y.now)?.to)?.n : Number(p.to)
      const old = to === undefined ? null : this.core.edition(this.db.prepare('SELECT * FROM editions WHERE screen_id = ? AND n = ? AND accepted_at IS NOT NULL').get(s.id, to) as Row)
      if (!old || old.id === now.id) throw new AppError(409, to === undefined ? 'Прежней принятой редакции нет' : `Редакцию ${to} не принимали или она и так действует`)
      const boss = this.core.users.get(this.by(s.id, now.n) ?? '')
      if (boss && isBoss(boss) && boss.id !== me.id && !isBoss(me)) throw new AppError(403, 'Это решил архитектор, вернуть может только он')
      if ((this.weighty(now.id) || this.weighty(old.id)) && !isBoss(me)) throw new AppError(403, 'Это решение про деньги или правила: его возвращает архитектор')
      this.db.prepare("UPDATE editions SET status = 'rejected', reason = ? WHERE screen_id = ? AND status = 'proposed'").run(`Вернули редакцию ${old.n}`, s.id)
      this.db.prepare("UPDATE editions SET status = 'replaced' WHERE id = ?").run(now.id)
      const n = last.n + 1, at = this.core.now()
      const id = Number(this.db.prepare("INSERT INTO editions(screen_id, n, status, skip, phone_sha, tablet_sha, page_sha, spec, kit_n, why, author, at, accepted_at) VALUES (?,?,'accepted',?,?,?,?,?,?,?,?,?,?)")
        .run(s.id, n, old.skip ? 1 : 0, old.phone_sha, old.tablet_sha, old.page_sha, JSON.stringify(old.spec), old.kit_n, why, me.id, at, at).lastInsertRowid)
      if (old.piece_sha) this.db.prepare('INSERT INTO pieces VALUES (?,?,?,?)').run(id, s.id, n, old.piece_sha)
      if (this.weighty(old.id)) this.db.prepare('INSERT INTO weighty VALUES (?,?,?)').run(id, me.id, at)
      if (s.dev !== 'none' && JSON.stringify(old.spec) !== JSON.stringify(now.spec)) this.db.prepare('UPDATE screens SET spec_changed = 1, dev = ? WHERE id = ?').run(s.dev === 'done' ? 'none' : s.dev, s.id)
      this.core.log(me, 'reverted', s.id, { n, to: old.n, was: now.n, why })
      return { n, to: old.n, was: now.n }
    })
  }
  /** Приняли рано, а прежней принятой нет: та же редакция снова ждёт решения. Голос принявшего снимаем, мнения остальных остаются. */
  unaccept(me: User, screen: string, p: { why?: unknown; base_n?: unknown }) {
    must(me, 'decide')
    const why = typeof p.why === 'string' ? p.why.trim() : ''
    if (!why || why.length > 1000) throw new AppError(400, 'Почему снимаем согласование: от 1 до 1000 знаков')
    return this.core.tx(() => {
      const now = this.canUnaccept(me, screen), by = this.by(now.screen_id, now.n)
      if (p.base_n !== undefined && Number(p.base_n) !== now.n) throw new AppError(409, 'Экран изменился, обновите страницу')
      this.db.prepare("UPDATE editions SET status = 'proposed', accepted_at = NULL WHERE id = ?").run(now.id)
      if (by) this.db.prepare('DELETE FROM votes WHERE edition_id = ? AND user_id = ?').run(now.id, by)
      this.core.log(me, 'unaccepted', now.screen_id, { n: now.n, why })
      return { n: now.n }
    })
  }
  /** Можно ли принять. Возвращает предложение или объясняет, что мешает. */
  canAccept(me: User, screen: string): Edition {
    must(me, 'decide')
    const s = this.core.screenRow(screen), { actual, open } = this.core.editionsNow(s.id)
    if (!open) throw new AppError(409, `№${s.id}: ${actual ? 'уже принят' : 'принимать нечего, предложения нет'}`)
    if (open.spec.ask.length) throw new AppError(409, `№${s.id}: в ТЗ есть вопросы без ответа, ${open.spec.ask.length}`)
    if (!open.skip && !hasSpec(open.spec)) throw new AppError(409, `№${s.id}: ТЗ пустое`)
    this.allow(me, open)
    return open
  }
  /** Можно ли снять согласование. Возвращает действующую редакцию или объясняет, что мешает. */
  canUnaccept(me: User, screen: string): Edition {
    const s = this.core.screenRow(screen), { actual: now, open } = this.core.editionsNow(s.id)
    if (!now) throw new AppError(409, `№${s.id}: ещё не принят`)
    if (open) throw new AppError(409, `№${s.id}: уже есть новое предложение, решите сначала по нему`)
    if (this.history(s.id).length > 1) throw new AppError(409, `№${s.id}: раньше принимали другую редакцию, её можно вернуть в «Истории»`)
    if (s.dev !== 'none') throw new AppError(409, `№${s.id}: экран уже в разработке, сначала снимите этот статус`)
    const boss = this.core.users.get(this.by(s.id, now.n) ?? '')
    if (((boss && isBoss(boss) && boss.id !== me.id) || this.weighty(now.id)) && !isBoss(me)) throw new AppError(403, 'Это решил архитектор, снять может только он')
    return now
  }
  /** Меняется только кусочек прототипа: действующая редакция остаётся действующей, предложение предложением, ТЗ прежнее. */
  patch(me: User, screen: string, bare: string | null, open: string | null, why: string) {
    must(me, 'decide')
    const s = this.core.screenRow(screen), now = this.core.byStatus(s.id, 'accepted'), prop = this.core.byStatus(s.id, 'proposed'), at = this.core.now(), made: { n: number; was: number | null }[] = []
    let n = this.core.latest(s.id)?.n ?? 0
    const add = (from: Edition | null, status: string, sha: string, by: string, text: string) => {
      const id = Number(this.db.prepare('INSERT INTO editions(screen_id, n, status, skip, phone_sha, tablet_sha, page_sha, spec, kit_n, why, author, at, accepted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(s.id, ++n, status, from?.skip ? 1 : 0, from?.phone_sha ?? null, from?.tablet_sha ?? null, from?.page_sha ?? null, JSON.stringify(from?.spec ?? emptySpec()), from?.kit_n ?? null, text, by, at, status === 'accepted' ? at : null).lastInsertRowid)
      this.db.prepare('INSERT INTO pieces VALUES (?,?,?,?)').run(id, s.id, n, sha)
      made.push({ n, was: from?.n ?? null })
      return id
    }
    if (bare) {
      if (now) this.db.prepare("UPDATE editions SET status = 'replaced' WHERE id = ?").run(now.id)
      const id = add(now, 'accepted', bare, me.id, why)
      if (now) this.db.prepare('INSERT INTO votes SELECT ?, user_id, vote, reason, at FROM votes WHERE edition_id = ?').run(id, now.id)
      this.core.log(me, 'accepted', s.id, { n, skip: false, was: now?.n ?? null, fix: true })
    }
    if (open) {
      // ждёт решения по ТЗ: голоса за то же самое ТЗ остаются
      if (prop) this.db.prepare("UPDATE editions SET status = 'replaced' WHERE id = ?").run(prop.id)
      const id = add(prop, 'proposed', open, prop?.author ?? me.id, prop ? prop.why : why)
      if (prop) { this.db.prepare('INSERT INTO votes SELECT ?, user_id, vote, reason, at FROM votes WHERE edition_id = ?').run(id, prop.id); if (this.weighty(prop.id)) this.db.prepare('INSERT OR IGNORE INTO weighty VALUES (?,?,?)').run(id, me.id, at) }
    }
    return { n, made }
  }
  /** Заказчик вернуть не может: он просит, и просьба ждёт ответа у тех, кто решает. */
  askBack(me: User, screen: string, p: { to?: unknown; why?: unknown }) {
    if (!me.human) throw new AppError(403, 'Вернуть просят люди')
    if (can(me, 'decide')) throw new AppError(400, 'Вы можете вернуть сами')
    const why = typeof p.why === 'string' ? p.why.trim() : ''
    if (!why) throw new AppError(400, 'Напишите, что не понравилось')
    const who = this.core.deciders().map((u) => `@${u.name}`).join(', ')
    return this.core.addNote(me, screen, `${who} Прошу вернуть${p.to === undefined ? ' как было' : ` редакцию ${Number(p.to)}`}: ${why}`)
  }
}
