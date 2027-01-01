import { Dialog } from '@base-ui/react/dialog'
import { BookOpen, CornerDownLeft, FileText, ListChecks, MessageSquare, type LucideIcon, Search, Smartphone, Workflow } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../lib/api'
import { homes, isScreen, useAtlas, useScreens } from '../lib/model'
import { go, href } from '../lib/router'
import { cn } from '../lib/util'

type Hit = { id: string; icon: LucideIcon; kind: string; title: string; text?: string; to: string; find: string }
let show: (v: boolean) => void = () => {}
export const palette = (v: boolean) => show(v)
const PAGES: [string, string, string][] = [['/', 'Все процессы', 'общая схема карта'], ['/waits', 'Ждёт меня', 'согласование принять'], ['/talk', 'Обсуждения', 'комментарии темы'], ['/talk/issues', 'Заявки по приложению', 'ошибки замечания баги'], ['/news', 'Новое', 'лента события история'], ['/project', 'Проект', 'план блоки сроки'], ['/project/tables', 'Таблицы', ''], ['/screens', 'Все экраны', ''], ['/app', 'Открыть приложение', 'прототип'], ['/parts', 'Состав', 'части'], ['/demo', 'Демо-сервер', 'данные'], ['/base', 'База знаний', 'инструкция справка помощь'], ['/settings', 'Настройки', 'провайдеры участники права загрузка'], ['/kit', 'UI kit', 'компоненты стиль'], ['/profile', 'Профиль и уведомления', 'тема пароль']]

/** Ctrl+K: экран, процесс, правило, статья или код из любого места. */
export function Palette() {
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [at, setAt] = useState(0), list = useRef<HTMLDivElement>(null)
  show = (v) => { setQ(''); setAt(0); setOpen(v) }
  const a = useAtlas(), screens = useScreens(), articles = useData<any>(open ? '/articles' : null).data?.list ?? [], code = useData<any>(open && /^[№А-ЯA-Zа-яa-z]{1,3}-?\d/.test(q.trim()) ? `/codes/${encodeURIComponent(q.trim())}` : null).data
  const all = useMemo<Hit[]>(() => [
    ...(a?.processes ?? []).map((p) => ({ id: p.id, icon: Workflow, kind: 'Процесс', title: `${p.id}. ${p.title}`, to: `/p/${encodeURIComponent(p.id)}`, find: `${p.id} ${p.title}` })),
    ...screens.filter((s) => isScreen(s.id)).map((s) => ({ id: s.id, icon: Smartphone, kind: 'Экран', title: `№${s.id}. ${s.title}`, text: homes(a, s.id).map((p) => p.title).join(', '), to: href.screen(s.id), find: `№${s.id} ${s.id} ${s.title} ${s.group}` })),
    ...PAGES.map(([to, title, more]) => ({ id: to, icon: FileText, kind: 'Раздел', title, to, find: `${title} ${more}` })),
    ...(a?.processes ?? []).flatMap((p) => p.notes.filter((n) => !/-Н\d/.test(n.code)).map((n) => ({ id: n.code, icon: ListChecks, kind: 'Правило', title: n.title, text: n.code, to: `/p/${encodeURIComponent(p.id)}/rules?code=${encodeURIComponent(n.code)}`, find: `${n.code} ${n.title} ${n.text}` }))),
    ...articles.map((x: any) => ({ id: `a${x.id}`, icon: BookOpen, kind: 'Статья', title: x.title, text: x.section, to: `/base/${x.id}`, find: `${x.title} ${x.about}` })),
  ], [a, screens, articles])
  const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const hits = useMemo(() => {
    const score = (h: Hit) => { const f = h.find.toLowerCase(); if (!words.every((w) => f.includes(w))) return -1; const w = words.join(' '); return h.id.toLowerCase() === w.replace('№', '') ? 100 : h.title.toLowerCase().includes(w) ? 50 - h.title.length / 100 : 10 }
    const r = words.length ? all.map((h) => [score(h), h] as const).filter(([s]) => s >= 0).sort((x, y) => y[0] - x[0]).slice(0, 40).map(([, h]) => h) : all.filter((h) => h.kind === 'Раздел' || h.kind === 'Процесс').slice(0, 24)
    return code?.to ? [{ id: 'code', icon: MessageSquare, kind: code.kind, title: code.title, text: code.code, to: code.to, find: '' }, ...r] : r
  }, [q, all, code])
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }) }, [at])
  const pick = (h?: Hit) => { if (!h) return; setOpen(false); go(h.to) }
  return <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Portal><Dialog.Backdrop className="fixed inset-0 z-[60] bg-[#0b1930]/45 animate-in" /><Dialog.Popup aria-label="Найти" className="fixed top-[10vh] left-1/2 z-[61] flex max-h-[70vh] w-[min(620px,calc(100vw-20px))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-line bg-card text-ink shadow-three outline-none animate-up">
    <div className="flex items-center gap-2.5 border-b border-line px-4"><Search className="size-5 text-mute" aria-hidden /><input autoFocus value={q} role="combobox" aria-expanded aria-controls="found" aria-activedescendant={hits[at] ? `hit-${at}` : undefined} onChange={(e) => { setQ(e.target.value); setAt(0) }} placeholder="Экран, процесс, правило, статья или код" aria-label="Что найти" className="h-13 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-mute" onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)) } if (e.key === 'Enter') { e.preventDefault(); pick(hits[at]) } }} /></div>
    <div ref={list} id="found" role="listbox" aria-label="Найдено" className="min-h-0 overflow-auto p-2">{hits.map((h, i) => <button key={h.kind + h.id} id={`hit-${i}`} data-i={i} type="button" role="option" aria-selected={i === at} tabIndex={-1} onClick={() => pick(h)} onPointerMove={() => setAt(i)} className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', i === at && 'bg-tint')}><h.icon className="size-4.5 shrink-0 text-mute" aria-hidden /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{h.title}</span>{h.text && <small className="block truncate text-[13px] text-mute">{h.text}</small>}</span><span className="text-xs text-mute">{h.kind}</span>{i === at && <CornerDownLeft className="size-4 text-mute" aria-hidden />}</button>)}{!hits.length && <p className="p-8 text-center text-mute">Ничего не нашли. Попробуйте номер экрана или слово из названия</p>}</div>
  </Dialog.Popup></Dialog.Portal></Dialog.Root>
}
