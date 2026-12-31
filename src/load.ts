/** plan load: забирает из GitHub папку inbox и заносит её в платформу через обычный API, от имени Максима. */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import type { Auth } from './auth.ts'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { parseTable } from './tables.ts'
import { zip } from './zip.ts'

const run = promisify(execFile)
const REF = 'refs/plan/inbox'
const OWNER = 'maxim'
/** Общие кусочки раньше экранов: без них экран не пройдёт проверку. */
const FIRST = ['ui-kit', 'data', 'app']

export async function load(cfg: Config, db: Db, auth: Auth, log: (s: string) => void = console.log) {
  const git = async (...a: string[]) => (await run('git', ['-C', cfg.hubDir, ...a], { encoding: 'buffer', timeout: 120_000, maxBuffer: 64 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout
  const branch = (await git('rev-parse', '--abbrev-ref', 'HEAD')).toString().trim()
  // отдельная ссылка: рабочие файлы хаба и отправку платформы не трогаем
  for (let i = 1; ; i++) {
    try { await git('fetch', '-q', '--no-write-fetch-head', 'origin', `+${branch}:${REF}`); break } catch (e: any) {
      if (i === 4) throw new Error(`GitHub не отвечает: ${String(e.stderr || e.message).trim().split('\n').pop()}`)
      log(`GitHub не ответил, попытка ${i + 1} из 4`)
      await new Promise((r) => setTimeout(r, i * 2000))
    }
  }
  const files = (await git('ls-tree', '-r', '-z', '--name-only', REF, '--', 'inbox')).toString().split('\0').filter(Boolean)
  if (!files.length) throw new Error('В репозитории хаба нет папки inbox')

  const token = auth.session(OWNER)
  const cookie = cfg.publicUrl.startsWith('https:') ? '__Host-plan' : 'plan'
  const api = async (method: string, path: string, body?: unknown) => {
    const raw = Buffer.isBuffer(body)
    let r: Response
    try {
      r = await fetch(`http://127.0.0.1:${cfg.port}/api${path}`, { method, headers: { cookie: `${cookie}=${token}`, origin: new URL(cfg.publicUrl).origin, ...(body && !raw ? { 'content-type': 'application/json' } : {}) }, body: raw ? new Uint8Array(body as Buffer) : body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) })
    } catch { throw new Error('Платформа не отвечает. Проверьте: systemctl status plan-app') }
    const d: any = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(d.error ?? `ошибка ${r.status}`)
    return d
  }
  let failed = 0
  try {
    for (const f of files) {
      const table = f.match(/^inbox\/tables\/([\w-]+)\.(tsv|csv)$/)?.[1]
      const kit = f === 'inbox/ui-kit.html'
      if (!table && !kit) continue
      try {
        const data = await git('show', `${REF}:${f}`)
        if (table) {
          const t = await api('GET', `/tables/${table}`)
          const grid = JSON.stringify(parseTable(data.toString('utf8')))
          // этот файл уже был одной из версий: повторный запуск не затирает более поздние правки
          const known = (db.prepare('SELECT data FROM table_versions WHERE table_id = ?').all(table) as { data: string }[]).some((v) => JSON.stringify(JSON.parse(v.data)) === grid)
          if (known) { log(`${t.title}: уже загружено раньше, пропускаю`); continue }
          const r = await api('POST', `/tables/${table}`, { base_n: t.n, text: data.toString('utf8'), why: 'Загружено из хаба, папка inbox' })
          log(`${t.title}: ${r.summary ?? 'сохранено'}`)
        } else {
          const sha = createHash('sha256').update(data).digest('hex')
          if (db.prepare("SELECT 1 FROM editions WHERE screen_id = 'ui-kit' AND page_sha = ?").get(sha)) { log('Страница UI kit: уже загружена раньше, пропускаю'); continue }
          const s = await api('GET', '/screens/ui-kit')
          const up = await api('PUT', '/files?name=ui-kit.html', data)
          const r = await api('POST', '/screens/ui-kit/editions', { base_n: s.latest_n, page_sha: up.sha, why: 'Живая страница UI kit' })
          log(`Страница UI kit: предложена редакция ${r.n}, ждёт согласования`)
        }
      } catch (e: any) { failed++; log(`${f}: не загружено. ${e.message}`) }
    }
    // кусочки прототипа: inbox/pieces/34/screen.tsx. Папка экрана заменяет его кусочек целиком и становится предложением
    const pieces = new Map<string, string[]>()
    for (const f of files) { const id = f.match(/^inbox\/pieces\/([^/]+)\/./)?.[1]; if (id) pieces.set(id, [...(pieces.get(id) ?? []), f]) }
    const place = (id: string) => (FIRST.indexOf(id) + 1 || 9)
    for (const [id, list] of [...pieces].sort(([a], [b]) => place(a) - place(b) || a.localeCompare(b, 'ru', { numeric: true }))) {
      try {
        const at = `/screens/${encodeURIComponent(id)}/piece`, body: Record<string, unknown> = {}, data: { name: string; data: Buffer }[] = []
        for (const f of list) {
          const name = f.slice(`inbox/pieces/${id}/`.length), raw = await git('show', `${REF}:${f}`), pic = /\.(png|jpe?g|webp|gif|woff2)$/i.test(name)
          const d = pic ? raw : Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'))
          data.push({ name, data: d })
          body[name] = pic ? { sha: (await api('PUT', `/files?name=${encodeURIComponent(name.split('/').pop()!)}`, d)).sha } : d.toString('utf8')
        }
        // такой кусочек уже был одной из редакций: повторный запуск не затирает более поздние правки
        const sha = createHash('sha256').update(zip(data.sort((a, b) => (a.name < b.name ? -1 : 1)), null)).digest('hex')
        if (db.prepare('SELECT 1 FROM pieces WHERE screen_id = ? AND sha = ?').get(id, sha)) { log(`Кусочек ${id}: уже загружен раньше, пропускаю`); continue }
        const now = db.prepare('SELECT 1 FROM screens WHERE id = ?').get(id) ? await api('GET', at) : { latest_n: 0 }
        const r = await api('POST', at, { base_n: now.latest_n, files: body, replace: true, why: 'Кусочек прототипа из хаба, папка inbox' })
        log(`Кусочек ${id}: ${r.unchanged ? 'не изменился' : `предложена редакция ${r.n}`}`)
      } catch (e: any) { failed++; log(`Кусочек ${id}: не загружен. ${e.message}`) }
    }
  } finally { auth.logout(token) }
  if (failed) throw new Error(`Не загружено файлов: ${failed}`)
}
