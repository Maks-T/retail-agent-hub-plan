import type { Builds } from './builds.ts'
import type { Core } from './core.ts'
import type { Files } from './files.ts'
import type { Pieces } from './pieces.ts'
import { AppError, isGuest, isScreen, type User } from './types.ts'
import { unzip, zip } from './zip.ts'

/** Снимки кусочка по состояниям: «было и стало». Делает их агент командой shots.mjs, платформа принимает и показывает. */
export type View = { state: string; side: 'phone' | 'tablet'; theme: 'light' | 'dark'; sha: string; at: string }
type Row = Record<string, any>
const NAME = /^([a-z][\w-]{0,39})\.(phone|tablet)\.(light|dark)\.(jpg|png|webp)$/

export class Views {
  core: Core
  files: Files
  pieces: Pieces
  builds: Builds
  constructor(core: Core, files: Files, pieces: Pieces, builds: Builds) {
    this.core = core
    this.files = files
    this.pieces = pieces
    this.builds = builds
  }
  private get db() {
    return this.core.db
  }
  private of(piece: string | null | undefined): View[] {
    return piece ? (this.db.prepare('SELECT state, side, theme, sha, at FROM views WHERE piece = ? ORDER BY side, theme DESC').all(piece) as Row[]).map((r) => ({ ...r }) as View) : []
  }
  /** Картинка карточки: первое состояние, телефон, светлая тема. Нет такого: любой снимок этого кусочка. */
  cover(sha: string): string | null {
    const l = this.of(sha), first = Object.keys(this.pieces.contract(sha)?.states ?? {})[0]
    return (l.find((v) => v.state === first && v.side === 'phone' && v.theme === 'light') ?? l.find((v) => v.side === 'phone') ?? l[0])?.sha ?? null
  }
  /** Пары по состояниям. Было: действующая редакция, стало: предложение. */
  pairs(id: string) {
    if (!isScreen(id)) return null
    const { actual, open } = this.core.editionsNow(id)
    const was = actual?.piece_sha ?? null, now = open?.piece_sha ?? null
    if (!was && !now) return null
    const names = { ...(was && this.pieces.contract(was)?.states), ...(now && this.pieces.contract(now)?.states) } as Record<string, string>
    const a = this.of(was), b = now === was ? [] : this.of(now)
    const kinds = [...new Set([...a, ...b].map((v) => `${v.side}.${v.theme}`))]
    const pick = (l: View[], state: string, kind: string) => l.find((v) => v.state === state && `${v.side}.${v.theme}` === kind)?.sha ?? null
    return {
      changed: !!was && !!now && was !== now, total: Object.keys(names).length,
      rows: Object.entries(names).flatMap(([state, title]) => kinds.map((kind) => ({ state, title, side: kind.split('.')[0], theme: kind.split('.')[1], was: pick(a, state, kind), now: pick(b, state, kind) }))).filter((r) => r.was || r.now),
    }
  }
  /** Архив снимков одного экрана из сборки n: имена вида deposit.phone.light.jpg. */
  take(me: User, n: number, id: string, archive: Buffer) {
    if (isGuest(me)) throw new AppError(403, 'Снимки прототипа присылают агенты участников')
    const part = this.builds.get(n).parts.find((p) => p.id === id)
    if (!part) throw new AppError(404, `В сборке ${n} нет экрана №${id}`)
    const { actual, open } = this.core.editionsNow(id)
    if (![actual?.piece_sha, open?.piece_sha].includes(part.sha)) throw new AppError(409, 'Кусочек с тех пор изменился: соберите прототип заново')
    const states = this.pieces.contract(part.sha)!.states
    const got = unzip(archive, { files: 120, bytes: 40 << 20 })
    if (!got.size) throw new AppError(400, 'В архиве нет снимков')
    const list = [...got].map(([name, data]) => {
      const m = name.match(NAME)
      if (!m || !Object.hasOwn(states, m[1])) throw new AppError(400, `«${name}»: нужно имя вида состояние.phone.light.jpg. Состояния: ${Object.keys(states).join(', ')}`)
      const s = data.toString('latin1', 0, 12)
      const mime = s.startsWith('\xff\xd8\xff') ? 'image/jpeg' : s.startsWith('\x89PNG') ? 'image/png' : s.startsWith('RIFF') && s.slice(8) === 'WEBP' ? 'image/webp' : null
      if (!mime) throw new AppError(400, `«${name}»: внутри не картинка`)
      if (data.length > 3 << 20) throw new AppError(413, `«${name}» больше 3 МБ`)
      return { state: m[1], side: m[2], theme: m[3], ref: this.files.store(data, name, mime) }
    })
    this.core.tx(() => {
      for (const v of list) {
        this.core.addFile(me, v.ref)
        this.db.prepare('INSERT OR REPLACE INTO views(piece, screen_id, state, side, theme, sha, author, at) VALUES (?,?,?,?,?,?,?,?)').run(part.sha, id, v.state, v.side, v.theme, v.ref.sha, me.id, this.core.now())
      }
      this.tidy(id)
      this.core.log(me, 'views', id, { n: part.n, count: list.length })
    })
    return { ok: true, saved: list.length, screen: id, n: part.n }
  }
  /** Картинки карточек одним архивом: экран/состояние.phone.light.jpg. Кусочек успел измениться: экран пропускаем. */
  takeAll(me: User, n: number, archive: Buffer) {
    const by = new Map<string, { name: string; data: Buffer }[]>()
    for (const [name, data] of unzip(archive, { files: 400, bytes: 40 << 20 })) { const m = name.match(/^([^/]{1,20})\/([^/]+)$/); if (!m) throw new AppError(400, `«${name}»: нужно имя вида 34/default.phone.light.jpg`); by.set(m[1], [...(by.get(m[1]) ?? []), { name: m[2], data }]) }
    if (!by.size) throw new AppError(400, 'В архиве нет снимков')
    let saved = 0
    const late: string[] = []
    for (const [id, list] of by) try { saved += this.take(me, n, id, zip(list, null)).saved } catch (e: any) { if (e.status !== 409) throw e; late.push(id) }
    return { ok: true, saved, late }
  }
  /** Храним снимки только действующего и предложенного кусочка: остальные агент сделает заново. */
  private tidy(id: string) {
    const { actual, open } = this.core.editionsNow(id)
    this.db.prepare('DELETE FROM views WHERE screen_id = ? AND piece NOT IN (?, ?)').run(id, actual?.piece_sha ?? '', open?.piece_sha ?? '')
  }
}
