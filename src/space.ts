import { createReadStream, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import type { Auth } from './auth.ts'
import type { Config } from './config.ts'
import { Core } from './core.ts'
import type { Db } from './db.ts'
import { collect, toMarkdown, toZip } from './export.ts'
import { Demo, demoRoutes } from './demo.ts'
import { Articles, articleRoutes } from './articles.ts'
import { Assistant, assistantRoutes } from './assistant.ts'
import { Reading } from './reading.ts'
import { Providers, providerRoutes } from './providers.ts'
import { Secret } from './secret.ts'
import { Loads, loadRoutes } from './loads.ts'
import { Schemes, schemeRoutes } from './schemes.ts'
import { Files } from './files.ts'
import { fixLink, fixRoutes } from './fix-link.ts'
import { Asks } from './fix-asks.ts'
import { Fixes } from './fixes.ts'
import { guide, guideText } from './guide.ts'
import { Hub } from './hub.ts'
import { type Build, Builds } from './builds.ts'
import { Pieces } from './pieces.ts'
import { Parts, partRoutes } from './parts.ts'
import { eventText, Push } from './push.ts'
import { Points, resolve } from './points.ts'
import { Views } from './views.ts'
import { Processes } from './processes.ts'
import { Talks } from './talks.ts'
import { atlas } from './atlas.ts'
import { board } from './board.ts'
import type { appVersion } from './version.ts'
import { body, cookies, int, json, raw, type Route, type Via } from './web.ts'
import { toCsv, toTsv } from './tables.ts'
import { AppError, isGuest, isScreen, type User } from './types.ts'
import { can, must, type Right } from './roles.ts'

// прототипы открываются в изоляции: без доступа к платформе, вместо localStorage даём временную память
/** Что может менять участник обсуждений. Новое действие закрыто для него, пока его не добавят сюда. */
/** Код прототипа гостям не показываем: они видят собранный прототип. */
const CODE = /^GET \/(pieces|kit|screens\/[^/]+\/piece)$/
const GUEST = /^((PUT|POST|DELETE) \/push|PUT \/parts\/mine|POST \/(logout|seen|talk|demo\/(run|reset)|parts\/sets|assistant|iris|articles(\/\d+\/read)?|push\/test|links|issues|themes|themes\/\d+\/suggest|notes\/\d+\/theme|screens\/[^/]+\/(notes|polls|shots)|notes\/\d+\/(done|reaction|restore)|polls\/\d+\/close)|PUT \/files|(PATCH|DELETE) \/articles\/\d+|DELETE \/assistant|PATCH \/(notes|polls|issues|themes)\/\d+|DELETE \/(notes|polls)\/\d+)$/

/** Голос человека без права решать: «Всё хорошо» или возражение, и просьба вернуть. */
const SAY = /^((POST|DELETE) \/editions\/\d+\/vote|POST \/(screens\/[^/]+\/back|notes\/\d+\/(resolve|close|bind)|notes\/close|polls\/\d+\/vote))$/
/** Какое право нужно для записи. Чего здесь нет, проверяет сам раздел. */
const NEED: [RegExp, Right[]][] = [
  [/^POST \/(plan|tables.*)$/, ['plan']],
  [/^(POST \/(screens|flow|map.*|drafts|prototype|builds)|PATCH \/screens\/.*|POST \/screens\/[^/]+\/(editions|piece|dev|moved))$/, ['fix', 'plan', 'decide']],
  [/^POST \/builds\/\d+\/publish$/, ['decide']],
]
/** Раздел ещё не знает о правах агентов: предлагать ТЗ, кусочки и связи агент может всегда, принимает всё равно человек. */
const offer = /^POST \/(schemes\/(drafts|compare)|screens(\/[^/]+\/(editions|piece))?|flow|map|builds|drafts\/\d+\/fill)$/

/** Прототип из кусочков: только свой код и свои картинки. Вторая политика лежит в самом файле. */
const BUILD_CSP = "sandbox allow-scripts allow-forms allow-modals; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'"
const SHIM = `<script>(()=>{const mk=()=>{const m=new Map;return{getItem:k=>m.has(String(k))?m.get(String(k)):null,setItem:(k,v)=>{m.set(String(k),String(v))},removeItem:k=>{m.delete(String(k))},clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}};for(const n of['localStorage','sessionStorage'])Object.defineProperty(window,n,{value:mk(),configurable:true});const w=()=>new Promise(()=>{});try{Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{controller:null,ready:w(),register:w,getRegistration:async()=>undefined,getRegistrations:async()=>[],addEventListener(){},removeEventListener(){}}})}catch{}})()</script>`

/** Путь к экрану внутри прототипа: walk.js нажимает кнопки за человека, walk.json хранит шаги для каждого экрана. */
const WALK = `<script>${readFileSync(new URL('./walk.js', import.meta.url), 'utf8')}</script>`
const STEPS = JSON.parse(readFileSync(new URL('../config/walk.json', import.meta.url), 'utf8')) as Record<string, unknown[]>

export type Space = ReturnType<typeof createSpace>
/** Один проект целиком: своя база, свои файлы, свои участники. Про другие проекты он не знает. */
export function createSpace(cfg: Config, db: Db, users: User[], auth: Auth, app: ReturnType<typeof appVersion>) {
  const core = new Core(db, users)
  const files = new Files(cfg.hubDir)
  const pieces = new Pieces(core, files)
  const builds = new Builds(core, pieces, cfg.dbPath && cfg.dbPath !== ':memory:' ? join(dirname(cfg.dbPath), 'builds') : join(cfg.hubDir, '.git-ignored-tmp', 'builds'), cfg.buildSocket ?? '')
  const views = new Views(core, files, pieces, builds)
  const processes = new Processes(core, pieces, cfg.hubDir)
  const talks = new Talks(core, processes, cfg.publicUrl)
  const hub = new Hub(core, cfg.hubDir, cfg.gitPush)
  const points = new Points(core)
  const push = new Push(core, cfg.publicUrl)
  const fixes = new Fixes(core, pieces, builds, processes)
  const providers = new Providers(core, new Secret(cfg.secretKey), cfg.aiLocal ?? []), articles = new Articles(core, cfg.aiLocal ?? []), assistant = new Assistant(core, processes, talks, articles, providers, new Reading(core, processes, talks, pieces))
  const demo = new Demo(core, builds, cfg.demoSocket ?? '', new URL(cfg.publicUrl).pathname.match(/^\/p\/(.+)$/)?.[1] ?? 'main')
  const live = new Set<ServerResponse>()
  const jar = cookies(cfg)
  /** Временная ссылка подходит только этому проекту. */
  const home = new URL(cfg.publicUrl).pathname.replace(/^\/$/, '')
  const sign = (method: 'GET' | 'PUT', path: string, user: User, minutes?: number) => auth.sign(method, path, user, minutes, home)
  const schemes = new Schemes(core, processes, talks, cfg.publicUrl), loads = new Loads(core, schemes, cfg, auth), asks = new Asks(fixes, talks, schemes)
  /** Разделы, которые добавляют себя сами. */
  const more: Route[] = [fixRoutes(fixes, cfg.publicUrl), demoRoutes(demo), partRoutes(new Parts(core, talks, cfg.publicUrl)), providerRoutes(providers), articleRoutes(articles), assistantRoutes(assistant), schemeRoutes(schemes), loadRoutes(loads)]
  const byLink = fixLink(fixes, cfg.publicUrl)
  schemes.onChange = () => hub.touch(null, core.now())
  loads.onChange = () => say({ type: 'loads' })
  providers.start()
  providers.onChange = () => say({ type: 'providers' })
  // раз в день смотрим, не пора ли проверить ссылки базы знаний
  const links = setInterval(() => void articles.checkLinks().catch(() => {}), 86_400_000); links.unref()
  demo.onChange = (store, v) => say({ type: 'demo', store, v })
  fixes.onChange = (id) => { hub.touch(null, core.now()); say({ type: 'fix', id }) }

  const say = (data: unknown) => {
    for (const r of live) r.write(`data: ${JSON.stringify(data)}\n\n`)
  }
  core.plan.upgrade()
  core.adoptPrototype()
  core.onEvent = (e) => {
    // правка плана меняет приоритеты сразу у многих экранов
    if (e.kind === 'plan' || e.kind === 'links' || e.kind === 'groups') hub.markAll()
    // текст удалённого уходит и из прошлых месяцев журнала
    if (e.kind.endsWith('_deleted')) hub.markAll()
    hub.touch(e.screen_id, e.at, e.kind === 'accepted' || e.kind === 'plan')
    say({ type: 'event', event: e })
    push.event(e)
  }
  // содержимое черновика не рассылаем: форма владельца запросит его сама
  core.drafts.onChange = (d) => { say({ type: 'draft', ...d }); push.draft(d) }
  core.groups.onPlace = (by) => { hub.touch(null, core.now()); say({ type: 'places', by }) }
  hub.onState = () => say({ type: 'storage', storage: hub.state })
  const beat = setInterval(() => { for (const r of live) r.write(': ok\n\n') }, 25_000)
  beat.unref()

  /** Адрес, по которому прототип сам дойдёт до экрана. w меняется вместе с walk.js: старую страницу браузер держит в памяти. */
  const walkTo = (id: string) => {
    // в собранном прототипе экран открывается прямой ссылкой, шаги нужны только старому
    if (builds.last()?.parts.some((x) => x.id === id)) return `/#/play/${encodeURIComponent(id)}`
    const p = STEPS[id] && core.prototypes()[0]
    return p ? `/files/${p.sha}?w=1#walk=${encodeURIComponent(id)}.${Buffer.from(JSON.stringify(STEPS[id])).toString('base64url')}` : null
  }

  const sendFile = (req: IncomingMessage, res: ServerResponse, sha: string, raw = false) => {
    const f = core.file(sha)
    if (!f) throw new AppError(404, 'Файла нет')
    const path = files.path(f)
    let size: number
    try { size = statSync(path).size } catch { throw new AppError(404, 'Файл есть в списке, но не найден в хранилище') }
    const etag = `"${sha}"`
    const head: Record<string, string | number> = { etag, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-type': f.mime }
    if (req.headers['if-none-match'] === etag) return void res.writeHead(304, head).end()
    // исходный файл без наших вставок, только на скачивание
    if (raw) Object.assign(head, { etag: `"${sha}-raw"`, 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' })
    else if (f.mime === 'text/html') {
      const html = readFileSync(path, 'utf8')
      const at = html.match(/<head[^>]*>/i)
      const out = Buffer.from(at ? html.slice(0, at.index! + at[0].length) + SHIM + WALK + html.slice(at.index! + at[0].length) : SHIM + WALK + html)
      return void res.writeHead(200, { ...head, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': 'sandbox allow-scripts allow-forms allow-modals', 'content-length': out.length }).end(out)
    }
    if (!raw && !f.mime.startsWith('image/') && f.mime !== 'video/mp4') head['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`
    // видео просят частями: без этого Safari его не покажет, а перемотка не работает
    head['accept-ranges'] = 'bytes'
    const r = String(req.headers.range ?? '').match(/^bytes=(\d*)-(\d*)$/)
    if (r && (r[1] || r[2]) && (!req.headers['if-range'] || req.headers['if-range'] === head.etag)) {
      const from = r[1] ? Number(r[1]) : Math.max(0, size - Number(r[2]))
      const to = r[1] && r[2] ? Math.min(Number(r[2]), size - 1) : size - 1
      if (from > to) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end()
      res.writeHead(206, { ...head, 'content-range': `bytes ${from}-${to}/${size}`, 'content-length': to - from + 1 })
      return void createReadStream(path, { start: from, end: to }).on('error', () => res.destroy()).pipe(res)
    }
    res.writeHead(200, { ...head, 'content-length': size })
    createReadStream(path).on('error', () => res.destroy()).pipe(res)
  }

  /** Команда, которой агент снимает экран по всем состояниям и отправляет снимки. Токен в ней не нужен. */
  const shotsCommand = (b: Build, id: string, me: User) => {
    const link = (path: string, method: 'GET' | 'PUT') => `'${cfg.publicUrl}${sign(method, path, me)}'`
    const states = Object.keys(pieces.contract(b.parts.find((p) => p.id === id)!.sha)?.states ?? {}).join(',')
    return `curl -fsSo shots.mjs ${cfg.publicUrl}/shots.mjs && node shots.mjs ${link(`/builds/${b.n}/raw`, 'GET')} ${link(`/api/views?build=${b.n}&screen=${encodeURIComponent(id)}`, 'PUT')} ${id} ${states}`
  }
  /** Картинки карточек: первое состояние каждого экрана, у которого снимка ещё нет. */
  const coversCommand = (b: Build, me: User) => {
    const list = b.parts.filter((p) => isScreen(p.id) && !views.cover(p.sha)).map((p) => `${p.id}:${Object.keys(pieces.contract(p.sha)?.states ?? {})[0] ?? 'default'}`)
    if (!list.length) return 'Снимки есть у всех экранов этой сборки'
    return `curl -fsSo shots.mjs ${cfg.publicUrl}/shots.mjs && node shots.mjs '${cfg.publicUrl}${sign('GET', `/builds/${b.n}/raw`, me)}' '${cfg.publicUrl}${sign('PUT', `/api/views?build=${b.n}&all=1`, me)}' --covers ${list.join(',')}`
  }
  /** Запуск процесса: его экраны, какие есть в прототипе и куда ведут чужие. */
  const runOf = (id: string) => {
    const mine = processes.screensIn(id), titles = new Map(core.listScreens().map((s) => [s.id, s.title]))
    const screens = mine.map((x) => ({ ...x, title: titles.get(x.id) ?? '', piece: !!pieces.current(x.id) }))
    const own = new Set(mine.map((x) => x.id)), other: Record<string, { id: string; title: string }[]> = {}
    for (const p of processes.list()) if (p.id !== 'Общая' && p.id !== id) for (const x of processes.screensIn(p.id)) if (!own.has(x.id)) (other[x.id] ??= []).push({ id: p.id, title: p.title })
    return { id, screens, missing: screens.filter((x) => !x.piece).map((x) => x.id), other }
  }
  /** Всё приложение: сначала экраны по процессам, потом остальные. */
  const wholeRun = () => {
    const live = core.listScreens().filter((s) => isScreen(s.id) && !s.skip), by = new Map(live.map((s) => [s.id, s.title]))
    const order = [...new Set([...processes.list().filter((p) => p.id !== 'Общая').flatMap((p) => processes.screensIn(p.id).map((x) => x.id)), ...by.keys()])].filter((id) => by.has(id))
    const screens = order.map((id) => ({ id, title: by.get(id)!, piece: !!pieces.current(id) }))
    return { id: 'Всё', screens, missing: screens.filter((x) => !x.piece).map((x) => x.id), other: {} }
  }
  const runInfo = async (me: User, via: string) => { const b = builds.last(); return { ready: await builds.ready(), guest: isGuest(me), stale: await builds.stale(), build: b && buildView(b, me, via), before: !!db.prepare('SELECT 1 FROM prototypes LIMIT 1').get() } }
  /** Каждому событию готовая фраза: страница сама их не сочиняет. */
  const said2 = <T extends { items: { kind: string; data: unknown }[] }>(r: T) => ({ ...r, items: r.items.map((e) => ({ ...e, say: eventText(e.kind, e.data) })) })
  /** Есть ли экран в новом прототипе и какая у него картинка. Только для страниц: агентам список прежний. */
  const inProto = <T extends { id: string }>(s: T) => { const p = isScreen(s.id) ? pieces.current(s.id) : null; return { ...s, piece: !!p, cover: p ? views.cover(p.sha) : null } }
  /** Что где собрано: процессы с экранами, блоки и всё, что не попало никуда. Для «Экранов» и «Согласования». */
  const overview = () => {
    const live = core.listScreens().filter((s) => isScreen(s.id) && !s.skip && !s.backlog).map((s) => s.id), list = processes.list().filter((p) => p.id !== 'Общая')
    const all = list.map(({ id, title }) => { const t = talks.of(id); return { id, title, screens: processes.screensIn(id).map((x) => x.id), talks: [t, ...t.cards].flatMap((c) => c.notes.filter((n) => !n.parent_id && !n.resolved_at)).length + t.themes.filter((x) => x.state !== 'closed').length } })
    const used = new Set(all.flatMap((p) => p.screens)), stages = core.plan.view().stages
    return { live, processes: all, rest: live.filter((id) => !used.has(id)), missing: processes.missing(), gaps: [...new Set(core.links.list().filter((l: any) => !l.to && !l.no_screen).map((l: any) => l.from as string))], blocks: stages.map((s) => ({ stage_id: s.stage_id, n: s.n, title: s.title, done: !!s.done, screens: s.screens.map((x: any) => x.id as string) })) }
  }
  const buildView = (b: Build, me: User, via: string) => {
    const url = `${cfg.publicUrl}/#/play/${b.screen ? encodeURIComponent(b.screen) : ''}?build=${b.n}`
    return { ...builds.view(b), later: core.plan.afterLaunch(), url, ...(via === 'token' ? { download_url: cfg.publicUrl + sign('GET', `/builds/${b.n}/raw`, me), ...(b.screen && isScreen(b.screen) ? { shots: shotsCommand(b, b.screen, me) } : {}) } : {}) }
  }
  /** Собранный прототип отдаём только в рамку на странице платформы: без неё переход на чужой адрес не остановить. */
  const sendBuild = async (req: IncomingMessage, res: ServerResponse, n: number, raw: boolean) => {
    if (!raw && req.headers['sec-fetch-dest'] !== 'iframe') { builds.get(n); return void res.writeHead(302, { location: `/#/play/?build=${n}`, 'cache-control': 'no-store', vary: 'Sec-Fetch-Dest' }).end() }
    const path = await builds.html(n)
    const st = statSync(path)
    const etag = `"b${n}-${Math.round(st.mtimeMs)}"`
    const head = { etag, vary: 'Sec-Fetch-Dest', 'cache-control': 'private, no-cache', ...(raw ? { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="vistegra-prototype-b${n}.html"` } : { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': BUILD_CSP }) }
    if (req.headers['if-none-match'] === etag) return void res.writeHead(304, head).end()
    res.writeHead(200, { ...head, 'content-length': st.size })
    createReadStream(path).on('error', () => res.destroy()).pipe(res)
  }

  const linkTo = (id: string, at = '') => `${cfg.publicUrl}/#/s/${encodeURIComponent(id)}${at && `/${at}`}`
  const noteLink = (id: string, note: number) => { const l = core.schemeLink(note); return l ? `${cfg.publicUrl}/${l.path}` : linkTo(id, `note-${note}`) }
  /** Где упомянули экран. Агенту хватит последних двадцати. */
  const citedLinks = (id: string) => core.cited(core.getScreen(id).id).slice(0, 20).map((c) => ({ ...c, link: c.theme_id ? `${cfg.publicUrl}/#/t/${c.theme_id}` : linkTo(c.screen_id, `${c.kind}-${c.id}`) }))
  const placeUrl = (id: string, n: any) => `${cfg.publicUrl}/#/play/${encodeURIComponent(id)}?${n.place.state ? `state=${n.place.state}&` : ''}build=${n.place.build}&note=${n.id}`
  /** Агенту добавляем временные ссылки на картинки и файлы. */
  const withLinks = (user: User, screen: any) => {
    const link = (sha: string | null) => (sha ? cfg.publicUrl + sign('GET', `/files/${sha}`, user) : null)
    const ed = (e: any) => e && { ...e, phone_url: link(e.phone_sha), tablet_url: link(e.tablet_sha), page_url: link(e.page_sha), page_download_url: e.page_sha ? cfg.publicUrl + sign('GET', `/files/${e.page_sha}/raw`, user) : null }
    return { ...screen, link: linkTo(screen.id), polls: screen.polls.map((p: any) => ({ ...p, link: linkTo(screen.id, `poll-${p.id}`) })), actual: ed(screen.actual), proposal: ed(screen.proposal), notes: screen.notes.map((n: any) => ({ ...n, place: n.place && { ...n.place, url: placeUrl(screen.id, n) }, link: linkTo(screen.id, `note-${n.id}`), shots: n.shots && { ...n.shots, phone_url: link(n.shots.phone ?? null), tablet_url: link(n.shots.tablet ?? null) }, files: n.files.map((f: any) => ({ ...f, url: link(f.sha) })) })) }
  }

  const api = async (req: IncomingMessage, res: ServerResponse, url: URL, me: User, via: Via) => {
    const p = url.pathname.slice(4)
    const q = url.searchParams
    const said = (list: string[], pre = '') => `${pre}${list[0] ?? ''}${list.length > 1 ? `, всего правок ${list.length}` : ''}`
    const key = `${req.method} ${p}`
    // временная ссылка годится только для выгрузки и загрузки файла
    if (via === 'link' && key !== 'GET /export' && key !== 'PUT /files' && key !== 'PUT /views') throw new AppError(403, 'Ссылка для другого действия')

    if (isGuest(me) && CODE.test(key)) throw new AppError(403, 'Код прототипа открыт только участникам проекта. Смотрите собранный прототип')
    if (req.method !== 'GET') {
      if (isGuest(me) && !GUEST.test(key)) throw new AppError(403, 'Вы участвуете в обсуждениях. ТЗ, прототип, план и таблицы меняют другие участники: напишите предложение комментарием')
      const need = NEED.find(([re]) => re.test(key))?.[1]
      if (need && !need.some((r) => can(me, r)) && !(!me.human && offer.test(key))) must(me, need[0])
      if (!GUEST.test(key) && !SAY.test(key) && !can(me, 'talk') && need === undefined) must(me, 'talk')
    }

    if (key === 'POST /logout') {
      auth.logout(jar.read(req) ?? '')
      jar.set(res, '', 0)
      return json(res, 200, { ok: true })
    }
    if (key === 'GET /me') return json(res, 200, { me, users: [...core.users.values()], shot_owners: core.shotOwners().map((u) => u.id), seen: core.seen(me), last_event: core.events(0, 1).at(-1)?.id ?? 0, storage: hub.state, app })
    if (key === 'GET /plan') {
      const v = core.plan.view(me), all = processes.list().filter((p) => p.id !== 'Общая'), ids = new Map(all.map((p) => [p.id, new Set(processes.screensIn(p.id).map((x) => x.id))]))
      // процессы блока: названные в нём, а пока их не указали, те, где есть его экраны
      return json(res, 200, { ...v, stages: v.stages.map((s) => { const own = new Set((s.block?.process ?? []).map((c) => c.split(/[-.]/)[0])); return { ...s, processes: all.filter((p) => (own.size ? own.has(p.id) : s.screens.some((x: any) => ids.get(p.id)!.has(x.id)))).map(({ id, title }) => ({ id, title })) } }) })
    }
    if (key === 'GET /atlas') return json(res, 200, atlas(core, processes, pieces, points))
    const code = p.match(/^\/codes\/([^/]{1,40})$/)
    if (code && req.method === 'GET') { const r = resolve(core, points, processes.list().map((x) => processes.get(x.id)), decodeURIComponent(code[1])); return json(res, 200, { ...r, link: `${cfg.publicUrl}/#${r.to}` }) }
    const pn = p.match(/^\/points\/([^/]{1,20})$/)
    if (pn && req.method === 'GET') return json(res, 200, points.of(decodeURIComponent(pn[1])))
    if (key === 'POST /talk') { const b = await body(req), r = talks.free(me, b); core.setSource('note', r.note_id, b.source); return json(res, 201, { ...r, link: `${cfg.publicUrl}/#/talk/free?open=${r.note_id}` }) }
    const bd = p.match(/^\/notes\/(\d+)\/bind$/)
    if (bd && req.method === 'POST') return json(res, 200, talks.bind(me, Number(bd[1]), (await body(req)).screen_id))
    if (key === 'POST /notes/close') { const b = await body(req); return json(res, 200, core.closeNotes(me, b.ids, b)) }
    if (key === 'GET /overview') return json(res, 200, overview())
    if (key === 'POST /plan') { const b = await body(req); return json(res, 200, core.plan.update(me, b.ops, b.why, b.dry_run === true, b.base_v)) }
    if (key === 'GET /tables') return json(res, 200, core.tables.list())
    if (key === 'POST /tables') return json(res, 201, core.tables.create(me, await body(req)))
    const tab = p.match(/^\/tables\/([a-z0-9-]+)(\/file)?$/)
    if (tab) {
      const n = q.get('n') ? int(q.get('n'), 'n') : undefined
      if (req.method === 'POST' && !tab[2]) { const b = await body(req); return json(res, 200, core.tables.update(me, tab[1], b, b.dry_run === true)) }
      if (req.method === 'GET') {
        const t = core.tables.get(tab[1], n)
        if (!tab[2]) return json(res, 200, { ...t, link: `${cfg.publicUrl}/#/tables/${t.id}` })
        const csv = q.get('format') !== 'tsv'
        const name = encodeURIComponent(`${t.title} ${core.now().slice(0, 10)}.${csv ? 'csv' : 'tsv'}`)
        return void res.writeHead(200, { 'content-type': csv ? 'text/csv; charset=utf-8' : 'text/tab-separated-values; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename*=UTF-8''${name}` }).end(csv ? toCsv(t) : toTsv(t))
      }
    }
    if (key === 'GET /guide') {
      const sections = guide(me, cfg)
      return json(res, 200, { sections, text: guideText(`Инструкция: ${me.name}`, sections) })
    }
    if (key === 'GET /live') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
      res.write('retry: 3000\n\n')
      live.add(res)
      res.on('close', () => live.delete(res))
      return
    }
    if (key === 'GET /screens') {
      let list = core.listScreens(me)
      if (q.get('q')) { const ids = new Set(core.search(q.get('q')!)); list = list.filter((s) => ids.has(s.id)) }
      if (q.get('state')) list = list.filter((s) => s.state === q.get('state'))
      if (q.get('priority')) list = list.filter((s) => s.priority === int(q.get('priority'), 'priority'))
      return json(res, 200, via === 'token' ? list : list.map(inProto))
    }
    if (key === 'POST /screens') { const r = core.createScreen(me, await body(req)); return json(res, 201, { ...r, link: linkTo(r.id) }) }
    if (key === 'GET /events') return json(res, 200, q.get('since') ? core.eventsSince(q.get('since')!) : q.get('view') ? said2(core.news({ before: q.get('before') ? int(q.get('before'), 'before') : undefined, limit: q.get('limit') ? int(q.get('limit'), 'limit') : undefined, kind: q.get('kind') || undefined, who: q.get('who') || undefined, q: q.get('q') || undefined })) : core.events(int(q.get('after') ?? 0, 'after')))
    if (key === 'POST /seen') { core.markSeen(me, (await body(req)).event_id); return json(res, 200, { ok: true }) }
    if (key === 'POST /votes') return json(res, 200, core.voteMany(me, (await body(req)).editions))
    if (key === 'PUT /files') {
      const ref = await files.receive(req, q.get('name') ?? 'файл')
      core.addFile(me, ref)
      return json(res, 201, { ...core.file(ref.sha), author: undefined })
    }
    if (key === 'POST /links') {
      const b = await body(req)
      if (b.kind === 'upload') return json(res, 200, { url: cfg.publicUrl + sign('PUT', '/api/files', me), minutes: 60 })
      if (b.kind === 'export') {
        const s = new URLSearchParams({ format: 'zip' })
        for (const k of ['priority', 'group', 'all']) if (b[k] !== undefined) s.set(k, String(b[k]))
        return json(res, 200, { url: cfg.publicUrl + sign('GET', `/api/export?${s}`, me), minutes: 60 })
      }
      throw new AppError(400, 'kind: upload или export')
    }
    if (key === 'GET /export') {
      const f = { priority: q.get('priority') ? int(q.get('priority'), 'priority') : undefined, group: q.get('group') ?? undefined, all: ['1', 'true'].includes(q.get('all') ?? '') }
      const day = core.now().slice(0, 10)
      const send = (type: string, ext: string, data: string | Buffer) => void res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-disposition': `attachment; filename="tz-${day}.${ext}"` }).end(data)
      const format = q.get('format') ?? 'json'
      if (format === 'md') return send('text/markdown; charset=utf-8', 'md', toMarkdown(core, f))
      if (format === 'json') return send('application/json; charset=utf-8', 'json', JSON.stringify(collect(core, f), null, 2))
      if (format === 'zip') return send('application/zip', 'zip', toZip(core, files, f))
      throw new AppError(400, 'format: md, json или zip')
    }

    if (key === 'GET /builds') { const b = builds.last(); return json(res, 200, { ready: await builds.ready(), guest: isGuest(me), last: b && buildView(b, me, via), list: builds.list(), later: core.plan.afterLaunch() }) }
    if (key === 'POST /builds') { const b = await body(req); if (b.check !== undefined) return json(res, 200, await builds.check(me, String(b.check))); 
      const run = b.process === undefined ? null : processes.raw(String(b.process)).id
      if (b.quiet !== undefined && typeof b.quiet !== 'boolean') throw new AppError(400, 'quiet: true или false')
      const r = await builds.make(me, b.draft === undefined ? undefined : String(b.draft), !!run || b.quiet === true)
      return json(res, 200, { fresh: r.fresh, build: buildView(r.build, me, via), ...(run ? { process: { ...runOf(run), url: `${cfg.publicUrl}/#/schemes/${encodeURIComponent(run)}/p-` } } : {}) }) }
    const bm = p.match(/^\/builds\/(\d+)(\/publish)?$/)
    const bs = p.match(/^\/builds\/(\d+)\/shots$/)
    // без screen: снимки для картинок карточек, сразу всех экранов сборки
    if (bs && req.method === 'GET' && !q.get('screen')) { const b = builds.get(Number(bs[1])); return json(res, 200, { command: coversCommand(b, me), minutes: 60 }) }
    if (bs && req.method === 'GET') { const b = builds.get(Number(bs[1])), id = q.get('screen') ?? ''; if (!b.parts.some((x) => x.id === id && isScreen(id))) throw new AppError(404, `В сборке ${b.n} нет экрана №${id}`); return json(res, 200, { command: shotsCommand(b, id, me), minutes: 60 }) }
    if (bm && req.method === 'GET' && !bm[2]) return json(res, 200, buildView(builds.get(Number(bm[1])), me, via))
    if (bm?.[2] && req.method === 'POST') return json(res, 200, buildView(builds.publish(me, Number(bm[1]), (await body(req)).on !== false), me, via))
    if (key === 'PUT /views' && q.get('all')) return json(res, 201, views.takeAll(me, int(q.get('build'), 'build'), await raw(req, 41 << 20)))
    if (key === 'PUT /views') return json(res, 201, views.take(me, int(q.get('build'), 'build'), q.get('screen') ?? '', await raw(req, 41 << 20)))
    if (key === 'GET /processes/missing') return json(res, 200, processes.missing())
    if (key === 'GET /processes') return json(res, 200, processes.list())
    const pm = p.match(/^\/processes\/([^/]{1,40})$/)
    const pr = p.match(/^\/processes\/([^/]{1,40})\/run$/)
    if (pr && req.method === 'GET') return json(res, 200, { ...runOf(processes.raw(decodeURIComponent(pr[1])).id), ...(await runInfo(me, via)) })
    if (key === 'GET /app') { const w = wholeRun(); return json(res, 200, { ...w, ...(await runInfo(me, via)), talk: talks.whole(w.screens.map((x) => x.id)) }) }
    const pt = p.match(/^\/processes\/([^/]{1,40})\/(notes|text)$/)
    if (pt && req.method === 'GET') { const id = decodeURIComponent(pt[1]); return json(res, 200, pt[2] === 'notes' ? talks.of(id) : { text: talks.text(id) }) }
    if (pm && req.method === 'GET') return json(res, 200, processes.get(decodeURIComponent(pm[1])))
    if (key === 'GET /pieces') return json(res, 200, pieces.list({ process: q.get('process') ?? undefined }))
    if (key === 'GET /kit') return json(res, 200, pieces.kit(q.get('name') ?? undefined))

    let m = p.match(/^\/screens\/([^/]+)(\/editions|\/answer|\/notes|\/polls|\/dev|\/shots|\/piece|\/moved)?$/)
    if (m) {
      let id: string
      try { id = decodeURIComponent(m[1]) } catch { throw new AppError(400, 'Неверный номер экрана') }
      const k = `${req.method} ${m[2] ?? ''}`
      if (k === 'GET ') return json(res, 200, via === 'token' ? { ...withLinks(me, core.getScreen(id)), cited: citedLinks(id), off_process: asks.off(core.getScreen(id).id), scheme_talks: talks.forScreen(core.getScreen(id).id).map((x) => ({ ...x, link: noteLink('', x.note_id) })) } : { ...core.getScreen(id), notes: core.getScreen(id).notes.map((n) => { const moved = n.place && !n.parent_id ? builds.moved(n.screen_id, n.place.build) : null; return moved ? { ...n, moved } : n }), cited: core.cited(core.getScreen(id).id), draft: core.drafts.mine(me, id), looks: views.pairs(core.getScreen(id).id), steps: processes.stepsOf(core.getScreen(id).id), processes: processes.of(core.getScreen(id).id), off_schemes: processes.missing().includes(core.getScreen(id).id), off_process: asks.off(core.getScreen(id).id), scheme_talks: talks.forScreen(core.getScreen(id).id), walk: walkTo(id) })
      if (k === 'PATCH ') return json(res, 200, core.updateScreen(me, id, await body(req)))
      if (k === 'POST /editions') return json(res, 201, { ...core.propose(me, id, await body(req)), link: linkTo(id) })
      if (k === 'GET /piece') return json(res, 200, { ...pieces.view(id, { file: q.get('file') ?? undefined, part: q.get('part') ? int(q.get('part'), 'part') : undefined, n: q.get('n') ? int(q.get('n'), 'n') : undefined }), link: linkTo(id) })
      if (k === 'POST /piece') return json(res, 201, { ...pieces.save(me, id, await body(req)), link: linkTo(id) })
      if (k === 'POST /answer') { const r = core.answer(me, id, await body(req)); return json(res, 200, { ...r, link: linkTo(id, `note-${r.note_id}`) }) }
      if (k === 'POST /moved') { const b = await body(req); return json(res, 200, core.moveScreen(me, id, b.to)) }
      if (k === 'POST /notes') { const b = await body(req); if (b.scheme && !b.reply_to) { const r = talks.add(me, b.scheme, b); core.setSource('note', r.note_id, b.source); return json(res, 201, { ...r, link: noteLink(id, r.note_id) }) } const r = core.addNote(me, id, b.text, b.files ?? [], b.reply_to, b.about, b.spot, b.mark, b.quote, builds.place(b.place, id)); core.setSource('note', r.note_id, b.source); return json(res, 201, { ...r, link: noteLink(id, r.note_id) }) }
      if (k === 'POST /shots') { const r = core.suggestShots(me, id, await body(req)); return json(res, 201, { ...r, link: linkTo(id, `note-${r.note_id}`) }) }
      if (k === 'POST /polls') { const r = core.createPoll(me, id, await body(req)); return json(res, 201, { ...r, link: linkTo(id, `poll-${r.poll_id}`) }) }
      if (k === 'POST /dev') return json(res, 200, core.setDev(me, id, (await body(req)).status))
    }
    m = p.match(/^\/editions\/(\d+)\/(vote|reject)$/)
    if (m && req.method === 'POST') {
      const b = await body(req)
      return json(res, 200, m[2] === 'vote' ? b.vote === 'no' && b.objections ? core.object(me, Number(m[1]), b.objections) : core.vote(me, Number(m[1]), b.vote, b.reason) : core.reject(me, Number(m[1]), b.reason))
    }
    if (key === 'POST /accept') return json(res, 200, core.decisions.acceptMany(me, (await body(req)).editions))
    m = p.match(/^\/editions\/(\d+)\/money$/)
    if (m && req.method === 'POST') return json(res, 200, core.decisions.setWeighty(me, Number(m[1]), (await body(req)).on))
    m = p.match(/^\/screens\/([^/]+)\/(history|revert|unaccept|back)$/)
    if (m) {
      const id = decodeURIComponent(m[1])
      if (m[2] === 'history' && req.method === 'GET') return json(res, 200, core.decisions.history(id))
      if (m[2] === 'revert' && req.method === 'POST') return json(res, 200, core.decisions.revert(me, id, await body(req)))
      if (m[2] === 'unaccept' && req.method === 'POST') return json(res, 200, core.decisions.unaccept(me, id, await body(req)))
      if (m[2] === 'back' && req.method === 'POST') return json(res, 201, core.decisions.askBack(me, id, await body(req)))
    }
    m = p.match(/^\/editions\/(\d+)\/vote$/)
    if (m && req.method === 'DELETE') return json(res, 200, core.unvote(me, Number(m[1])))
    m = p.match(/^\/notes\/(\d+)\/reaction$/)
    if (m && req.method === 'POST') return json(res, 200, core.react(me, Number(m[1]), (await body(req)).reaction ?? null))
    m = p.match(/^\/notes\/(\d+)\/decide$/)
    if (m && req.method === 'POST') return json(res, 201, core.decide(me, Number(m[1]), await body(req)))
    m = p.match(/^\/notes\/(\d+)\/shots$/)
    if (m && req.method === 'POST') return json(res, 200, core.decideShots(me, Number(m[1]), await body(req)))
    if (key === 'GET /flow') return json(res, 200, core.links.list())
    if (key === 'POST /flow') { const b = await body(req); const run = () => core.links.update(me, b.ops, b.dry_run === true); return json(res, 200, b.dry_run === true ? run() : core.history.track(me, (r) => said(r.changes, 'связь '), run)) }
    if (key === 'GET /map') return json(res, 200, { ...core.groups.view(), ...(via === 'token' ? {} : { history: core.history.view(me) }) })
    if (key === 'POST /map/undo') { const b = await body(req); return json(res, 200, core.history.step(me, b.redo === true)) }
    if (key === 'GET /map/text') return json(res, 200, { text: core.groups.text({ group: q.get('group') || undefined, around: q.get('around') || undefined, depth: q.get('depth') ? int(q.get('depth'), 'depth') : undefined, from: q.get('from') || undefined, to: q.get('to') || undefined, all: q.get('all') === '1' }) })
    if (key === 'POST /map') { const b = await body(req); const run = () => core.groups.update(me, b.ops, b.dry_run === true); return json(res, 200, b.dry_run === true ? run() : core.history.track(me, (r) => said(r.changes), run)) }
    if (key === 'POST /map/stub') { const b = await body(req); return json(res, 201, core.history.track(me, (r) => `экран №${r.id} на схеме (сам экран остаётся)`, () => core.groups.stub(me, b.link_id ?? { from: b.from, action: b.action }, b.title, b.at))) }
    if (key === 'POST /map/places') { const b = await body(req); core.history.track(me, () => (b.at === null ? 'расстановка заново' : 'перемещение карточек'), () => core.groups.place(me, b.group_id ?? null, b.at)); return json(res, 200, core.history.view(me)) }
    if (key === 'GET /board') return json(res, 200, board(core, me))
    if (key === 'GET /push') return json(res, 200, push.view(me))
    if (key === 'PUT /push') return json(res, 200, push.set(me, (await body(req)).types))
    if (key === 'POST /push') { const b = await body(req); return json(res, 200, push.add(me, b.sub, b.label)) }
    if (key === 'DELETE /push') return json(res, 200, push.remove(me, await body(req)))
    if (key === 'POST /push/test') return json(res, 200, await push.test(me))
    if (key === 'GET /drafts') return json(res, 200, core.drafts.list(me, q.get('id') ? int(q.get('id'), 'id') : undefined))
    if (key === 'POST /drafts') return json(res, 201, core.drafts.ask(me, await body(req)))
    m = p.match(/^\/drafts\/(\d+)(\/fill)?$/)
    if (m && m[2] && req.method === 'POST') { const r = core.drafts.fill(me, Number(m[1]), await body(req)); return json(res, 200, { ...r, link: linkTo(r.screen_id, 'edit') }) }
    if (m && !m[2] && req.method === 'DELETE') return json(res, 200, core.drafts.drop(me, Number(m[1])))
    if (key === 'GET /prototype') return json(res, 200, core.prototypes().map((p) => (via === 'token' ? { ...p, view_url: cfg.publicUrl + sign('GET', `/files/${p.sha}`, me), download_url: cfg.publicUrl + sign('GET', `/files/${p.sha}/raw`, me) } : p)))
    if (key === 'POST /prototype') return json(res, 201, { ...core.publishPrototype(me, await body(req)), link: `${cfg.publicUrl}/#/proto` })
    const issue = (x: any) => (via === 'token' ? { ...x, can: undefined, waits_me: undefined, link: linkTo(x.screen_id, `note-${x.id}`), files: x.files.map((f: any) => ({ ...f, url: cfg.publicUrl + sign('GET', `/files/${f.sha}`, me) })) } : x)
    if (key === 'GET /issues') return json(res, 200, core.issues.list(me, { type: q.get('type') ?? undefined, state: q.get('state') ?? undefined, screen: q.get('screen') ?? undefined }).map(issue))
    if (key === 'POST /issues') { const r = core.issues.add(me, await body(req)); return json(res, 201, { ...r, link: linkTo(r.screen_id, `note-${r.issue_id}`) }) }
    m = p.match(/^\/issues\/(\d+)$/)
    if (m && req.method === 'PATCH') return json(res, 200, core.issues.update(me, Number(m[1]), await body(req)))
    const themeLink = (id: number) => `${cfg.publicUrl}/#/t/${id}`
    if (key === 'GET /themes') return json(res, 200, core.themes.list(q.get('state') || undefined).map((t) => (via === 'token' ? { ...t, link: themeLink(t.id) } : t)))
    if (key === 'POST /themes') { const r = core.themes.add(me, await body(req)); return json(res, 201, { ...r, link: themeLink(r.topic_id) }) }
    m = p.match(/^\/themes\/(\d+)(\/suggest|\/draft|\/decide)?$/)
    if (m) {
      const id = Number(m[1]), k = `${req.method} ${m[2] ?? ''}`
      if (k === 'GET ') {
        const t = core.themes.get(id)
        if (via !== 'token') return json(res, 200, t)
        const file = (sha: string) => cfg.publicUrl + sign('GET', `/files/${sha}`, me)
        return json(res, 200, { ...t, link: themeLink(id), notes: t.notes.map((n) => ({ ...n, files: n.files.map((f) => ({ ...f, url: file(f.sha) })) })) })
      }
      if (k === 'PATCH ') return json(res, 200, core.themes.set(me, id, await body(req)))
      if (k === 'POST /suggest') return json(res, 201, { ...core.themes.suggest(me, id, await body(req)), link: themeLink(id) })
      if (k === 'POST /draft') return json(res, 200, { ...core.themes.draft(me, id, await body(req)), link: themeLink(id) })
      if (k === 'POST /decide') return json(res, 201, core.themes.decide(me, id, await body(req)))
    }
    m = p.match(/^\/notes\/(\d+)\/(theme|suggested)$/)
    if (m && req.method === 'POST') { const b = await body(req); return json(res, 200, m[2] === 'theme' ? core.themes.turn(me, Number(m[1]), b) : core.themes.accept(me, Number(m[1]), b.take)) }
    if (key === 'GET /marks') {
      const kind = q.get('kind') || undefined, screen = q.get('screen') || undefined
      const list = core.marks({ kind, screen, author: q.get('author') || undefined }).map((x) => ({ ...x, link: noteLink(x.screen_id, x.note_id) }))
      const spec = q.get('spec') === '1' && (!kind || kind === 'ask') ? core.listScreens().filter((s) => s.questions > 0 && (!screen || s.id === screen)).map((s) => ({ screen_id: s.id, title: s.title, questions: core.baseOf(s.id)!.spec.ask })) : undefined
      return json(res, 200, { marks: list, spec_questions: spec })
    }
    if (key === 'GET /topics') return json(res, 200, core.topics(q.get('q') ?? ''))
    if (key === 'GET /mentions') return json(res, 200, core.mentions(me).map((x) => (via === 'token' ? { ...x, path: undefined, link: noteLink(x.screen_id, x.note_id) } : x)))
    m = p.match(/^\/notes\/(\d+)\/resolve$/)
    if (m && req.method === 'POST') return json(res, 200, core.resolveNote(me, Number(m[1]), (await body(req)).resolved))
    m = p.match(/^\/notes\/(\d+)\/close$/)
    if (m && req.method === 'POST') return json(res, 200, core.closeNotes(me, [Number(m[1])], await body(req)))
    m = p.match(/^\/notes\/(\d+)\/restore$/)
    if (m && req.method === 'POST') return json(res, 200, core.restoreNote(me, Number(m[1])))
    m = p.match(/^\/notes\/(\d+)\/done$/)
    if (m && req.method === 'POST') return json(res, 200, core.mentionDone(me, Number(m[1])))
    m = p.match(/^\/(notes|polls)\/(\d+)$/)
    if (m && req.method === 'DELETE') return json(res, 200, m[1] === 'notes' ? core.deleteNote(me, Number(m[2])) : core.deletePoll(me, Number(m[2])))
    if (m && m[1] === 'polls' && req.method === 'PATCH') return json(res, 200, core.editPoll(me, Number(m[2]), await body(req)))
    m = p.match(/^\/polls\/(\d+)\/(vote|close)$/)
    if (m && req.method === 'POST') {
      const b = await body(req)
      return json(res, 200, m[2] === 'vote' ? core.answerPoll(me, Number(m[1]), b.choices) : core.closePoll(me, Number(m[1])))
    }
    m = p.match(/^\/notes\/(\d+)$/)
    if (m && req.method === 'PATCH') { const b = await body(req); return json(res, 200, b.scheme !== undefined ? talks.move(me, Number(m[1]), b.scheme) : b.place !== undefined ? core.movePlace(me, Number(m[1]), builds.place(b.place, core.noteScreen(Number(m[1])))) : b.mark !== undefined ? core.markNote(me, Number(m[1]), b.mark) : core.editNote(me, Number(m[1]), b.text)) }
    for (const f of more) if (await f({ key, p, q, me, via, req, res, url })) return
    throw new AppError(404, 'Нет такого адреса')
  }

  const close = async () => {
    push.close()
    clearInterval(beat); clearInterval(links)
    for (const r of live) r.end()
    await hub.close()
  }
  return { core, files, pieces, builds, views, processes, talks, hub, push, points, fixes, demo, providers, articles, assistant, schemes, loads, byLink, more, say, sign, api, sendFile, sendBuild, close }
}
