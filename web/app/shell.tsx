import { Bell, Bot, BookOpen, ChevronRight, ChevronsUpDown, CircleCheck, Columns3, LogOut, Menu, MessagesSquare, Monitor, MoonStar, MoreHorizontal, Newspaper, PanelLeft, Plus, Puzzle, Search, Server, Settings, Smartphone, Sparkles, Sun, SunMoon, UserRound, Workflow } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { api, base, useData } from '../lib/api'
import { talkCounts, type TalkKind, TALKS, can, type Screen, useAtlas, useMe, useScreens, useTheme } from '../lib/model'
import { go, useRoute } from '../lib/router'
import { cn, useKeep, usePhone } from '../lib/util'
import { Badge, Button, Dropdown, Face, IconButton, Logo, Side, Tip } from '../ui/kit'
import { Palette, palette } from './palette'
import { AgentBanner } from './agent'
import { Assistant, askAssistant } from './assistant'

type Row = { to: string; icon: any; label: string; n?: number; tone?: 'solid' | 'grey'; on: (p: string[]) => boolean; sub?: string; title?: string; draft?: boolean }
const NAV = { work: 'Работа', proto: 'Прототип', tools: 'Инструменты' }

/** Черновики схем, которые может опубликовать этот человек. */
export function useDrafts(): { id: number; process: string; why: string }[] {
  const list = useData<any[]>('/schemes/drafts').data, me = useMe()?.me
  return can(me, 'schemes') ? (list ?? []) : []
}
/** Оранжевая точка: схема процесса ждёт публикации. */
export const DraftDot = ({ className }: { className?: string }) => <Tip text="Черновик схемы ждёт публикации" side="right"><i role="img" aria-label="Черновик схемы ждёт публикации" className={cn('size-2 shrink-0 rounded-full bg-warn', className)} /></Tip>

/** Сколько ждёт меня: принять и ответить. */
export function useWaits() {
  const list = useScreens(), me = useMe()?.me, asked = useData<any[]>('/mentions').data ?? [], issues = useData<any[]>('/issues').data ?? [], fixes = useData<any[]>('/fixes').data ?? []
  const schemes = useDrafts(), topics = useData<any[]>('/topics').data ?? []
  const accept = list.filter((s) => s.waits_me), polls = list.filter((s) => s.polls_wait_me > 0)
  const bugs = issues.filter((x) => x.waits_me), ready = fixes.filter((f) => (f.state === 'sent' && me?.rights.includes('decide')) || (f.asks > 0 && ['wait', 'work'].includes(f.state) && me?.rights.includes('fix')))
  // последним написал не я: тема ждёт меня, даже если экран уже приняли. Обращение через @ стоит в списке само
  // два обращения в одной теме это одна строка: остаётся последнее
  const mentions = [...new Map(asked.map((m) => { const topic = topics.find((t) => t.kind !== 'poll' && t.note_ids.includes(m.note_id)); return [topic?.id ?? m.note_id, { ...m, topic }] })).values()], called = new Set(mentions.map((m) => m.note_id)), talks = !me ? [] : topics.filter((t) => t.kind !== 'poll' && !t.closed && !t.issue && t.last_by !== me.id && (me.canVote || t.people.includes(me.id)) && !t.note_ids.some((x: number) => called.has(x)))
  return { accept, answer: mentions.length + polls.length + bugs.length + ready.length + schemes.length + talks.length, mentions, polls, bugs, ready, schemes, talks }
}
const useTalks = () => talkCounts(useData<any[]>('/topics').data ?? [], useData<any[]>('/fixes').data ?? [])
function useRows(): { work: Row[]; proto: Row[]; tools: Row[] } {
  const w = useWaits(), talks = useTalks(), parts = useData<any>('/parts').data
  const open = Object.values(talks).reduce((a, x) => a + x, 0)
  return {
    work: [
      { to: '/', icon: Workflow, label: 'Процессы', on: (p) => !p.length || p[0] === 'p' || p[0] === 'screens' },
      { to: '/waits', icon: CircleCheck, label: 'Ждёт меня', n: w.accept.length + w.answer, tone: 'solid', on: (p) => p[0] === 'waits' },
      { to: '/talk', icon: MessagesSquare, label: 'Обсуждения', n: open, tone: 'grey', on: (p) => ['talk', 't', 'fix'].includes(p[0]) },
      { to: '/news', icon: Newspaper, label: 'Новое', on: (p) => p[0] === 'news' },
      { to: '/project', icon: Columns3, label: 'Проект', on: (p) => p[0] === 'project' },
    ],
    proto: [{ to: '/app', icon: Smartphone, label: 'Открыть приложение', on: (p) => p[0] === 'app' }],
    tools: [
      { to: '/parts', icon: Puzzle, label: 'Состав', sub: parts?.now, on: (p) => p[0] === 'parts' },
      { to: '/demo', icon: Server, label: 'Демо-сервер', on: (p) => p[0] === 'demo' },
      { to: '/base', icon: BookOpen, label: 'База знаний', on: (p) => p[0] === 'base' },
      { to: '/settings', icon: Settings, label: 'Настройки', on: (p) => p[0] === 'settings' || p[0] === 'kit' },
    ],
  }
}
const item = 'group flex min-h-10 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[15px] font-medium text-ink no-underline transition-colors hover:bg-soft aria-[current=page]:bg-on aria-[current=page]:text-main2 [&>svg]:size-[18px] [&>svg]:shrink-0'

function Link({ r, small, parts }: { r: Row; small: boolean; parts: string[] }) {
  const on = r.on(parts), a = <a href={`#${r.to}`} aria-current={on ? 'page' : undefined} aria-label={small ? `${r.label}${r.n ? `, ${r.n}` : ''}${r.draft ? ', черновик схемы ждёт публикации' : ''}` : undefined} className={cn(item, small && 'relative size-10 justify-center px-0')}><r.icon aria-hidden />{small ? (!!r.n || r.draft) && <i className={cn('absolute top-1.5 right-1.5 size-2 rounded-full', r.draft ? 'bg-warn' : r.tone === 'solid' ? 'bg-main' : 'bg-field')} /> : <><span className="min-w-0 flex-1 leading-tight">{r.label}{r.sub && <small className="block truncate text-xs font-normal text-mute">{r.sub}</small>}</span>{!!r.n && <Badge tone={r.tone ?? 'grey'}>{r.n}</Badge>}</>}</a>
  return small ? <Tip text={r.label} side="right">{a}</Tip> : a
}
/** Процессы внутри пункта «Процессы»: число это экраны, которые ждут меня. */
export const procTabs = (a: ReturnType<typeof useAtlas>, list: Screen[]) => { const wait = new Set(list.filter((s) => s.waits_me).map((s) => s.id)); return (a?.processes ?? []).map((p) => ({ id: p.id, title: p.title, n: p.screens.filter((x) => wait.has(x)).length, total: p.screens.length })) }

const sub = 'flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-sm text-ink no-underline hover:bg-soft aria-[current=page]:bg-on aria-[current=page]:font-semibold aria-[current=page]:text-main2'
/** Стрелка у пункта меню: раскрыть его список. */
const Fold = ({ open, set, what }: { open: boolean; set: (v: boolean) => void; what: string }) => <button type="button" aria-expanded={open} aria-label={`${open ? 'Свернуть' : 'Показать'} ${what}`} onClick={(e) => { e.stopPropagation(); set(!open) }} className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-[10px] text-mute hover:text-ink"><ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} /></button>
function Nav({ small, done }: { small: boolean; done?: () => void }) {
  const { parts } = useRoute(), rows = useRows(), a = useAtlas(), list = useScreens(), drafts = useDrafts()
  const [open, setOpen] = useKeep('nav.processes', true), [tools, setTools] = useKeep('nav.tools', true), [talk, setTalk] = useKeep('nav.talks', true), talks = useTalks()
  // какой вид открыт: вкладка обсуждений, общая тема или сама правка
  const kind = parts[0] === 'fix' ? 'fixes' : parts[0] === 't' ? 'screens' : parts[0] === 'talk' && Object.hasOwn(TALKS, parts[1] ?? '') ? parts[1] : null
  const at = parts[0] === 'p' ? parts[1] : parts[0] === 'screens' ? '-' : null
  // у процесса из списка точка своя, у общей схемы и нового процесса строки нет
  const hidden = (x: string) => small || !open || !a?.processes.some((p) => p.id === x), up = drafts.some((d) => hidden(d.process))
  return <nav aria-label="Разделы" className="noscroll flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-3" onClick={(e) => (e.target as Element).closest('a') && done?.()}>
    {!small && <div className="px-2.5 pt-2 pb-1 text-xs font-semibold text-mute">{NAV.work}</div>}
    {rows.work.map((r) => r.to === '/talk' && !small ? <div key="t">
      <div className="relative"><Link r={{ ...r, n: 0 }} small={false} parts={kind && talk ? ['-'] : parts} />{!!r.n && <Badge tone="grey" className="pointer-events-none absolute top-1/2 right-10 -translate-y-1/2">{r.n}</Badge>}<Fold open={talk} set={setTalk} what="виды обсуждений" /></div>
      {talk && <div className="my-1 ml-4.5 grid grid-cols-[minmax(0,1fr)] gap-0.5 border-l border-line pl-2">{(Object.keys(TALKS) as TalkKind[]).map((k) => <a key={k} href={`#/talk/${k}`} aria-current={kind === k ? 'page' : undefined} className={sub}><span className="min-w-0 flex-1 truncate">{TALKS[k]}</span>{talks[k] > 0 && <span className="text-xs text-mute" title={`Открытых: ${talks[k]}`}>{talks[k]}</span>}</a>)}</div>}
    </div> : r.to !== '/' || small || !a?.processes.length ? <Link key={r.to} r={r.to === '/' ? { ...r, draft: up } : r} small={small} parts={parts} /> : <div key="p">
      <div className="relative"><Link r={r} small={false} parts={at ? ['-'] : parts} />{up && <DraftDot className="absolute top-1/2 right-11 -translate-y-1/2" />}<Fold open={open} set={setOpen} what="процессы" /></div>
      {open && <div className="my-1 ml-4.5 grid grid-cols-[minmax(0,1fr)] gap-0.5 border-l border-line pl-2">{procTabs(a, list).map((p) => <a key={p.id} href={`#/p/${encodeURIComponent(p.id)}`} aria-current={at === p.id ? 'page' : undefined} className={sub}><span className="text-xs text-mute">{p.id}</span><span className="min-w-0 flex-1 truncate">{p.title}</span>{drafts.some((d) => d.process === p.id) && <DraftDot />}{p.n > 0 && <span className="text-xs text-mute" title={`Ждут вас: ${p.n}`}>{p.n}</span>}</a>)}
        {!!a.rest.length && <a href="#/screens" aria-current={at === '-' ? 'page' : undefined} className={sub}><span className="flex-1">Остальные экраны</span><span className="text-xs text-mute">{a.rest.length}</span></a>}</div>}
    </div>)}
    {small ? <div className="mx-1 my-2 h-px bg-line" /> : <div className="px-2.5 pt-3 pb-1 text-xs font-semibold text-mute">{NAV.proto}</div>}
    {rows.proto.map((r) => <Link key={r.to} r={r} small={small} parts={parts} />)}
    {small ? <div className="mx-1 my-2 h-px bg-line" /> : <button type="button" aria-expanded={tools} onClick={() => setTools(!tools)} className="mt-2 flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-mute hover:text-ink"><ChevronRight className={cn('size-3.5 transition-transform', tools && 'rotate-90')} />{NAV.tools}</button>}
    {(small || tools) && rows.tools.map((r) => <Link key={r.to} r={r} small={small} parts={parts} />)}
  </nav>
}
function Projects({ small }: { small: boolean }) {
  const d = useData<any>('/project').data, title = d?.title ?? ''
  const mark = <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-main text-base font-extrabold text-white">{(title.match(/[\p{L}\d]/u)?.[0] ?? 'V').toUpperCase()}</span>
  const items = [...(d?.projects ?? []).map((p: any) => ({ label: p.title, icon: Workflow, on: p.id === d.id, act: () => { location.href = `${p.id === 'main' ? '' : `/p/${p.id}`}/` } })), { line: true, label: '' }, { label: 'Настройки проекта', icon: Settings, href: '#/settings/project' }]
  return <Dropdown align="start" items={items} trigger={<button type="button" aria-label={`Проект ${title}. Выбрать другой`} className={cn('flex items-center gap-2.5 rounded-xl p-1.5 text-left hover:bg-soft', small ? 'mx-auto' : 'w-full')}>{mark}{!small && <><span className="min-w-0 flex-1 leading-tight"><b className="block truncate text-[15px]">{title}</b><small className="text-xs text-mute">Проект</small></span><ChevronsUpDown className="size-4 text-mute" aria-hidden /></>}</button>} />
}
export const themes = { light: ['Светлая', Sun], dark: ['Тёмная', MoonStar], auto: ['Как в системе', SunMoon] } as const
function Person({ small }: { small: boolean }) {
  const m = useMe(), [theme, setTheme] = useTheme()
  if (!m) return null
  const next = theme === 'light' ? 'dark' : theme === 'dark' ? 'auto' : 'light'
  return <Dropdown side="top" align="start" items={[{ label: 'Профиль и уведомления', icon: UserRound, href: '#/profile' }, { label: `Тема: ${themes[theme][0].toLowerCase()}`, icon: themes[theme][1], act: () => setTheme(next) }, { label: 'Как здесь всё устроено', icon: BookOpen, href: '#/base' }, { line: true, label: '' }, { label: 'Скачать ТЗ и снимки, ZIP', icon: Monitor, act: () => { location.href = `${base}/api/export?format=zip&all=1` } }, { label: 'Выйти', icon: LogOut, act: async () => { await api('POST', '/logout', {}); location.reload() } }]}
    head={<div className="px-2.5 pt-1 pb-2 text-xs text-mute">Версия {m.app.version}</div>}
    trigger={<button type="button" aria-label={`${m.me.name}, ${m.me.role}. Меню`} className={cn('flex items-center gap-2.5 rounded-xl p-1.5 text-left hover:bg-soft', small ? 'mx-auto' : 'w-full')}><Face who={m.me} size={34} />{!small && <><span className="min-w-0 flex-1 leading-tight"><b className="block truncate text-[15px] font-semibold">{m.me.name}</b><small className="text-xs text-mute">{m.me.role}</small></span><MoreHorizontal className="size-4 text-mute" aria-hidden /></>}</button>} />
}
const Find = ({ small }: { small?: boolean }) => small ? <IconButton label="Найти" keys="Ctrl K" icon={Search} side="right" size="icon" className="mx-auto" onClick={() => palette(true)} /> : <button type="button" onClick={() => palette(true)} className="flex h-10 w-full items-center gap-2 rounded-[10px] border border-field bg-card px-3 text-[15px] text-mute hover:border-main"><Search className="size-4" aria-hidden /><span className="flex-1 text-left">Найти</span><kbd className="rounded border border-line px-1.5 text-[11px]">Ctrl K</kbd></button>

let toggle: () => void = () => {}
/** Кнопка меню в шапке страницы: на компьютере сворачивает, на телефоне открывает. */
export function NavButton() {
  const phone = usePhone()
  return <IconButton label={phone ? 'Открыть меню' : 'Свернуть или развернуть меню'} keys={phone ? undefined : 'Ctrl B'} side="bottom" icon={phone ? Menu : PanelLeft} size={phone ? 'icon' : 'icons'} onClick={() => toggle()} />
}
/** Границы ширины меню, пиксели. */
const NARROW = 220, WIDE = 420, fit = (x: number) => Math.round(Math.min(WIDE, Math.max(NARROW, x)))
/** Свёрнуто ли меню: тогда процессы показывает ряд вкладок сверху. */
export const useSmallNav = () => { const [small] = useKeep('nav.small', innerWidth < 1100), phone = usePhone(); return small || phone }

export function Shell({ children }: { children: ReactNode }) {
  const [wide, setWide] = useKeep('nav.wide', 264), [drag, setDrag] = useState(false), from = useRef(0)
  const phone = usePhone(), { parts } = useRoute(), [small, setSmall] = useKeep('nav.small', innerWidth < 1100), [open, setOpen] = useState(false), rows = useRows(), m = useMe()
  toggle = () => (phone ? setOpen(!open) : setSmall(!small))
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || e.altKey) return; if (e.code === 'KeyB' && !(e.target as Element)?.closest?.('input,textarea')) { e.preventDefault(); toggle() } if (e.code === 'KeyK') { e.preventDefault(); palette(true) } }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  }, [])
  const inside = (mini: boolean, done?: () => void) => <><div className={cn('grid gap-2.5 px-2.5 pt-3 pb-1.5', mini && 'px-1.5')}><a href="#/" onClick={done} aria-label="Vistegra Discussion Platform, на главную" className={cn('rounded-xl p-1.5 no-underline', mini && 'mx-auto')}><Logo small={mini} /></a><Projects small={mini} /><Find small={mini} /></div><Nav small={mini} done={done} />{m && !m.storage.ok && !mini && <p className="mx-3 mb-2 rounded-lg bg-warnbg p-2 text-xs text-warn">{m.storage.error}</p>}<div className="border-t border-line p-2"><Person small={mini} /></div></>
  const bottom = [rows.work[0], rows.proto[0], rows.work[1], rows.work[2]]
  return <div className="flex h-full max-md:flex-col">
    {!phone && <aside data-theme="dark" className={cn('relative flex shrink-0 flex-col border-r border-line bg-side text-ink transition-[width] duration-200', drag && 'transition-none')} style={{ width: small ? 60 : wide }}>{inside(small)}<div role="separator" aria-orientation="vertical" aria-label="Ширина меню" aria-valuemin={NARROW} aria-valuemax={WIDE} aria-valuenow={small ? NARROW : wide} tabIndex={small ? -1 : 0} className="absolute inset-y-0 -right-1 z-10 w-2 touch-none cursor-col-resize hover:bg-main/20 focus-visible:bg-main/40"
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); from.current = e.clientX; setDrag(true) }} onPointerMove={(e) => { if (drag && !small && Math.abs(e.clientX - from.current) > 3) { from.current = -99; setWide(fit(e.clientX)) } }} onPointerUp={() => { if (drag && from.current !== -99) setSmall(!small); setDrag(false) }} onPointerCancel={() => setDrag(false)}
      onKeyDown={(e) => { const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (d) { e.preventDefault(); setWide(fit(wide + d)) } }} /></aside>}
    {phone && <Side open={open} close={() => setOpen(false)} label="Меню">{inside(false, () => setOpen(false))}</Side>}
    <main className="relative flex min-h-0 min-w-0 flex-1 flex-col"><AgentBanner />{children}</main>
    {phone && <nav aria-label="Главное" data-theme="dark" className="grid shrink-0 grid-cols-4 border-t border-line bg-side pb-[env(safe-area-inset-bottom)]">{bottom.map((r) => <a key={r.to} href={`#${r.to}`} aria-current={r.on(parts) ? 'page' : undefined} className="relative grid min-h-14 content-center justify-items-center gap-0.5 text-[11px] text-mute no-underline aria-[current=page]:text-main2"><r.icon className="size-5.5" aria-hidden />{r.label === 'Открыть приложение' ? 'Приложение' : r.label}{!!r.n && <Badge tone={r.tone} className="absolute top-1 left-1/2 ml-1.5 px-1.5 py-0 text-[11px]">{r.n > 99 ? '99+' : r.n}</Badge>}</a>)}</nav>}
    <Palette /><Assistant />
  </div>
}
/** Шапка страницы. */
export function Head({ title, children, right, badge }: { title: ReactNode; children?: ReactNode; right?: ReactNode; badge?: ReactNode }) {
  const m = useMe(), news = m ? m.last_event > m.seen : false
  return <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 pb-3 max-md:gap-x-2 max-md:px-3"><NavButton /><h1 className="min-w-0 text-[22px] leading-tight font-bold tracking-[-.01em] max-md:flex-1 max-md:text-[17px]">{title}</h1>{badge}<div className="flex min-w-0 items-center gap-3 max-md:order-last max-md:basis-full max-md:flex-wrap max-md:empty:hidden">{children}</div><div className="ml-auto flex flex-wrap items-center gap-2 max-md:flex-nowrap">{right}<Tip text="Помощник" side="bottom"><button type="button" aria-label="Открыть помощника" onClick={() => askAssistant()} className="grid size-9 place-items-center rounded-full bg-(image:--brand) text-white transition-transform hover:scale-105"><Sparkles className="size-[18px]" aria-hidden /></button></Tip><Tip text={news ? 'Есть новое' : 'Нового нет'} side="bottom"><a href="#/news" aria-label={news ? 'Есть новое' : 'Нового нет'} className="relative grid size-9 place-items-center rounded-[10px] hover:bg-soft"><Bell className="size-[18px]" aria-hidden />{news && <i className="absolute top-1.5 right-1.5 size-2 rounded-full bg-bad ring-2 ring-bg" />}</a></Tip></div></header>
}
export const Body = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cn('min-h-0 flex-1 overflow-auto px-4 pb-24 max-md:px-3', className)}>{children}</div>
export { Bot, Plus, Sparkles, Button, go }
