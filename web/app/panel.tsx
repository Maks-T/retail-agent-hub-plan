import { ArrowLeft, ArrowRight, BadgeRussianRuble, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, FileText, Flag, History, Image, Link2, ListChecks, MessageSquare, MessageSquareWarning, MonitorSmartphone, MoreHorizontal, Pencil, Plus, ScrollText, ShieldCheck, Sparkles, Target, ThumbsUp, Undo2, X } from 'lucide-react'
import { createElement, type ReactNode, useEffect, useRef, useState } from 'react'
import { api, base, refresh, useData } from '../lib/api'
import { can, homes, isScreen, label, likes, pic, type Screen, spotOf, SPOTS, useAtlas, useMe, useName, useScreenMap, useUser } from '../lib/model'
import { at, go, href, query, useRoute } from '../lib/router'
import { cn, copy, plural, when } from '../lib/util'
import { ask, attempt, Badge, Button, Dropdown, Empty, Face, Field, H3, Help, IconButton, Input, type Item, Loading, Modal, Note, Oops, Seg, Textarea, toast, useBusy } from '../ui/kit'
import { undoable } from './board'
import { Rich, ScreenLink } from './rich'
import { pinColor } from './board'
import { DEVICES, showMark, sideOf } from './stage'
import { Composer, NewPoll, PollCard, Thread, threads } from './talk'

export const FIELDS: [string, string, any, string][] = [['goal', 'Зачем', Target, 'Цель'], ['screen', 'Что на экране', MonitorSmartphone, 'Что на экране'], ['rules', 'Правила', ListChecks, 'Правила'], ['access', 'Права и журнал', ShieldCheck, 'Права и журнал действий'], ['accept', 'Как проверить', CheckCheck, 'Приёмка'], ['ask', 'Решить', CircleHelp, 'Решить']]
const list = (v: any): string[] => (Array.isArray(v) ? v : v ? [v] : [])
export const stateOf = (s: any): [string, 'good' | 'main' | 'warn' | 'plain'] => (s.skip ? ['Не делаем', 'plain'] : s.questions ? ['Есть вопросы', 'warn'] : s.state === 'accepted' ? ['Принято', 'good'] : s.state === 'changing' ? ['Есть изменение', 'main'] : s.state === 'proposed' ? ['Ждёт решения', 'main'] : ['Нет ТЗ', 'plain'])

/** Одна карточка экрана везде: прототип, схема, «Ждёт меня», поиск. order: какие экраны листаем стрелками. */
export function Panel({ id, order, close, move, here }: { id: string; order: string[]; close?: () => void; move: (id: string) => void; here?: ReactNode }) {
  const { q } = useRoute(), { data: s, error, reload } = useData<any>(`/screens/${encodeURIComponent(id)}`), me = useMe()!.me, map = useScreenMap()
  const tab = q.get('panel') ?? 'spec', i = order.indexOf(id), near = (d: number) => order[i + d], title = map.get(id)
  const open = s?.notes.filter((n: any) => !n.parent_id && !n.resolved_at && !n.issue && (n.text || n.files.length)).length ?? 0
  const [edit, setEdit] = useState(false), [all, setAll] = useState(false), body = useRef<HTMLDivElement>(null)
  useEffect(() => { body.current?.scrollTo(0, 0); setEdit(false) }, [id, tab])
  useEffect(() => { if (q.get('edit')) setEdit(true) }, [q])
  const link = `${location.origin}${base}/#/s/${encodeURIComponent(id)}`
  const menu: Item[] = [{ label: 'Скопировать ссылку', icon: Link2, act: () => { void copy(link); toast('Ссылка скопирована') } }, me.canDev && { label: 'Изменить ТЗ', icon: Pencil, act: () => setEdit(true) }, { label: 'История и прежние версии', icon: History, act: () => query({ panel: 'history' }) }, { label: 'Открыть во всём приложении', icon: MonitorSmartphone, href: `#${href.app(id)}` }]
  return <section aria-label={`Карточка экрана ${label(title, id)}`} className="flex h-full min-h-0 flex-col bg-card">
    <div className="flex items-start gap-1 px-3.5 pt-3 pb-2">{order.length > 1 && <IconButton label={near(-1) ? `Назад: ${label(map.get(near(-1)))}` : 'Это первый'} icon={ChevronLeft} disabled={!near(-1)} onClick={() => move(near(-1))} />}<h2 className="min-w-0 flex-1 px-1 pt-1 text-[17px] leading-tight font-bold">{order.length > 1 ? <button type="button" aria-haspopup="dialog" title="Выбрать другой экран" onClick={() => setAll(true)} className="-mx-1 rounded-lg px-1 text-left hover:bg-soft hover:text-main2">{label(title ?? s, id)}<ChevronDown className="ml-1 inline size-4 text-mute" aria-hidden /></button> : label(title ?? s, id)}</h2>{order.length > 1 && <IconButton label={near(1) ? `Дальше: ${label(map.get(near(1)))}` : 'Это последний'} icon={ChevronRight} disabled={!near(1)} onClick={() => move(near(1))} />}<Dropdown items={menu} trigger={<IconButton label="Ещё" icon={MoreHorizontal} />} />{close && <IconButton label="Закрыть карточку" icon={X} onClick={close} />}</div>
    <div className="flex flex-wrap items-center gap-2 px-4 pb-2"><Seg label="Карточка" value={tab} set={(v) => query({ panel: v === 'spec' ? null : v, note: null })} items={[['spec', 'ТЗ'], ['talk', 'Обсуждение', open], ['history', 'История']]} />{title && <Badge tone={stateOf(title)[1]}>{stateOf(title)[0]}</Badge>}<Help article="tz" label="Что такое ТЗ экрана" /></div>
    <div ref={body} className="min-h-0 flex-1 overflow-auto px-4 pb-5">{error ? <Oops error={error} retry={reload} /> : !s ? <Loading /> : <>{tab === 'spec' && <SpecView s={s} here={here} />}{tab === 'talk' && <TalkTab s={s} />}{tab === 'history' && <HistoryTab s={s} />}</>}</div>
    {s && tab !== 'history' && <Footer s={s} next={near(1)} order={order} move={move} />}
    {all && <Pick id={id} order={order} close={() => setAll(false)} move={(x) => { setAll(false); if (x !== id) move(x) }} />}
    {s && edit && <SpecForm s={s} close={() => { setEdit(false); query({ edit: null }) }} />}
  </section>
}

/** Экраны плитками: выбрать другой, не листая по одному. */
function Pick({ id, order, close, move }: { id: string; order: string[]; close: () => void; move: (id: string) => void }) {
  const map = useScreenMap(), [find, setFind] = useState(''), q = find.trim().toLowerCase().replace(/^[№#]/, '')
  const list = order.flatMap((x) => map.get(x) ?? []).filter((s) => !q || s.id.startsWith(q) || s.title.toLowerCase().includes(q))
  return <Modal open close={close} wide title="Выберите экран" text={plural(order.length, 'экран', 'экрана', 'экранов')}>
    {order.length > 8 && <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Номер или название" aria-label="Найти экран" />}
    {!list.length && <p className="py-6 text-center text-mute">Такого экрана здесь нет</p>}
    <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-2.5 pb-2">{list.map((s) => { const sha = s.cover ?? s.phone_sha, now = s.id === id; return <button key={s.id} type="button" aria-current={now || undefined} ref={(el) => { if (now && !q) el?.scrollIntoView({ block: 'nearest' }) }} onClick={() => move(s.id)} className={cn('flex flex-col overflow-hidden rounded-xl border border-line bg-card text-left hover:border-main hover:shadow-two', now && 'border-main ring-2 ring-main/30')}>
      <span className="grid h-32 w-full shrink-0 place-items-center overflow-hidden bg-stage">{sha ? <img src={pic(sha)} alt="" loading="lazy" className="w-full self-start" /> : <b className="text-xl text-ink/50">№{s.id}</b>}</span>
      <span className="grid gap-1 px-2.5 py-2 text-[13px] leading-tight font-semibold"><small className="text-xs font-normal text-mute">№{s.id}{now && ', открыт сейчас'}</small>{s.title}<Badge tone={stateOf(s)[1]} className="justify-self-start">{stateOf(s)[0]}</Badge></span></button> })}</div>
  </Modal>
}
/** Пункт ТЗ: код, «обсудить» и «ссылка». */
function Point({ text, n, id, field, hot, tone, notes }: { text: string; n?: number; id: string; field: string; hot?: boolean; tone?: 'add' | 'cut'; notes: number }) {
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => { if (hot) ref.current?.scrollIntoView({ block: 'center' }) }, [hot])
  return <li ref={ref} className={cn('group/p relative -mx-1.5 rounded-lg px-1.5 py-1 pl-5 before:absolute before:top-[15px] before:left-2 before:size-1.5 before:rounded-full before:bg-main/50', hot && 'bg-tint', tone === 'add' && 'bg-goodbg', tone === 'cut' && 'bg-badbg line-through opacity-80')}>{tone && <span className="sr-only">{tone === 'add' ? 'Добавлено: ' : 'Убрано: '}</span>}<Rich text={text} />
    {n !== undefined && tone !== 'cut' && <span className="ml-1.5 inline-flex items-center gap-0.5 align-middle whitespace-nowrap"><button type="button" onClick={() => query({ panel: 'talk', about: `${field}:${n}` })} aria-label={`Обсудить пункт ${n}${notes ? `, обсуждений: ${notes}` : ''}`} title="Обсудить" className={cn('inline-flex h-6 items-center gap-0.5 rounded-md px-1 text-xs text-mute/70 hover:bg-soft hover:text-main2', notes > 0 && 'text-main2')}><MessageSquare className="size-3.5" />{notes || null}</button><button type="button" onClick={() => { void copy(`№${id}-п${n}`); toast(`Код №${id}-п${n} скопирован. В любом тексте он станет ссылкой`) }} aria-label={`Скопировать код пункта ${n}`} title={`№${id}-п${n}`} className="grid size-6 place-items-center rounded-md text-mute/70 hover:bg-soft hover:text-main2"><Link2 className="size-3.5" /></button></span>}</li>
}
function SpecView({ s, here }: { s: any; here?: ReactNode }) {
  const { q } = useRoute(), codes = useData<any[]>(isScreen(s.id) ? `/points/${encodeURIComponent(s.id)}` : null).data ?? [], a = useAtlas(), cur = s.proposal ?? s.actual, old = s.proposal && s.actual ? s.actual.spec : null, name = useName()
  if (!cur || !FIELDS.some(([f]) => list(cur.spec[f]).length)) return <Empty icon={FileText} title="ТЗ ещё нет" text="Напишите, что должно быть на экране и по каким правилам он работает." />
  const num = (f: string, t: string) => codes.find((c) => c.field === f && c.text === t)?.n, ref = (f: string, t: string) => s.notes.filter((n: any) => !n.parent_id && !n.resolved_at && n.ref?.field === f && n.ref.text === t).length, hot = Number(q.get('point'))
  return <div className="grid gap-4 text-[15px]">
    {here}
    {s.off_process?.map((x: any) => <Note key={x.note_id} tone="warn" icon={Flag}><a href={x.path} className="font-semibold text-inherit">Процесс {x.process} не соответствует экрану{x.step && `, шаг «${x.step}»`}</a><span className="block">{x.text}</span></Note>)}
    {s.proposal && s.actual && <Note icon={Flag}>Есть изменение, редакция {s.proposal.n}: {s.proposal.why}. <span className="text-good">Зелёным</span> добавлено, <span className="text-bad">красным</span> убрано.</Note>}
    {s.proposal?.money && <Note tone="warn" icon={BadgeRussianRuble}>Про деньги или правила: решает архитектор</Note>}
    {FIELDS.map(([f, title, I]) => { const now = list(cur.spec[f]), was = old ? list(old[f]) : now, gone = was.filter((t) => !now.includes(t)); if (!now.length && !gone.length) return null
      if (f === 'goal' || f === 'access') return <div key={f}><H3 className="mb-1 flex items-center gap-1.5"><I className="size-4" aria-hidden />{title}</H3><p className={cn(old && gone.length > 0 && 'rounded-lg bg-goodbg px-2 py-1')}><Rich text={now[0] ?? ''} /></p>{gone.map((t) => <p key={t} className="mt-1 rounded-lg bg-badbg px-2 py-1 line-through opacity-80">{t}</p>)}</div>
      return <div key={f}><H3 className={cn('mb-1 flex items-center gap-1.5', f === 'ask' && 'text-warn')}><I className="size-4" aria-hidden />{title}</H3><ul className="m-0 grid list-none gap-0.5 p-0">{now.map((t) => f === 'ask' ? <Question key={t} s={s} text={t} notes={ref(f, t)} /> : <Point key={t} id={s.id} field={f} text={t} n={num(f, t)} hot={num(f, t) === hot} tone={old && !was.includes(t) ? 'add' : undefined} notes={ref(f, t)} />)}{gone.map((t) => <Point key={t} id={s.id} field={f} text={t} tone="cut" notes={0} />)}</ul></div> })}
    {a && isScreen(s.id) && <Links id={s.id} />}
    {s.themes?.length > 0 && <div><H3 className="mb-1">Общие темы</H3>{s.themes.map((t: any) => <a key={t.id} href={`#/t/${t.id}`} className="block py-1 font-medium text-main2 no-underline hover:underline">{t.title}</a>)}</div>}
    <p className="text-[13px] text-mute">Редакция {cur.n}, {name(cur.author)}, {when(cur.at)}{cur.why && <>: {cur.why}</>}</p>
  </div>
}
function Question({ s, text, notes }: { s: any; text: string; notes: number }) {
  const me = useMe()!.me, [open, setOpen] = useState(false)
  return <li className="rounded-xl bg-warnbg px-3 py-2"><Rich text={text} /><div className="mt-1.5 flex flex-wrap gap-1.5">{can(me, 'decide') && <Button size="sm" onClick={() => setOpen(true)}>Ответить</Button>}<Button size="sm" look="ghost" icon={MessageSquare} onClick={() => query({ panel: 'talk', about: `ask:${text}` })}>Обсудить{notes ? ` ${notes}` : ''}</Button></div>{open && <Answer s={s} text={text} close={() => setOpen(false)} />}</li>
}
function Answer({ s, text, close }: { s: any; text: string; close: () => void }) {
  const [v, setV] = useState(''), [full, setFull] = useState(true), [busy, run] = useBusy()
  return <Modal open close={close} title="Ответить на вопрос" text={text} foot={<><Button onClick={close}>Отмена</Button><Button look="main" busy={busy} disabled={!v.trim()} onClick={() => run(async () => { await api('POST', `/screens/${encodeURIComponent(s.id)}/answer`, { question: text, text: v.trim(), with_question: full, base_n: s.latest_n }); await refresh(); close(); toast('Ответ записан в правила, вопрос закрыт') })}>Записать в правила</Button></>}><Textarea autoFocus value={v} onChange={(e) => setV(e.target.value)} aria-label="Ответ" placeholder="Коротко: как должно быть" /><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />Записать вместе с вопросом</label></Modal>
}
/** Переходы экрана: откуда приходят и куда ведёт. */
export function Links({ id }: { id: string }) {
  const a = useAtlas()!, from = Object.entries(a.opens).flatMap(([f, o]) => Object.entries(o).filter(([, t]) => t === id).map(([b]) => [f, b])), to = Object.entries(a.opens[id] ?? {})
  if (!from.length && !to.length) return null
  const row = (x: string, b: string, k: string) => <li key={k} className="flex items-baseline gap-2 py-0.5"><ScreenLink id={x} className="min-w-0 truncate text-main2 no-underline hover:underline" /><small className="ml-auto shrink-0 text-mute">«{b}»</small></li>
  return <details className="group rounded-xl border border-line px-3 py-2"><summary className="cursor-pointer list-none text-sm font-semibold"><span className="flex items-center gap-2"><ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />Переходы: сюда {from.length}, отсюда {to.length}</span></summary><div className="mt-2 grid gap-3 text-sm">{from.length > 0 && <div><small className="flex items-center gap-1 text-mute"><ArrowRight className="size-3.5" />Сюда приходят</small><ul className="m-0 list-none p-0">{from.map(([f, b]) => row(f, b, f + b))}</ul></div>}{to.length > 0 && <div><small className="flex items-center gap-1 text-mute"><ArrowLeft className="size-3.5 rotate-180" />Отсюда ведёт</small><ul className="m-0 list-none p-0">{to.map(([b, t]) => row(t, b, t + b))}</ul></div>}</div></details>
}

function TalkTab({ s }: { s: any }) {
  const { q } = useRoute(), about = q.get('about'), codes = useData<any[]>(`/points/${encodeURIComponent(s.id)}`).data ?? [], [poll, setPoll] = useState(false), [all, setAll] = useState(false), note = Number(q.get('note'))
  const list2 = threads(s.notes.filter((n: any) => !n.issue)), closed = list2.filter((l) => l.find((n) => !n.parent_id)?.resolved_at), hit = list2.find((l) => l.some((n) => n.id === note)), show = list2.filter((l) => !closed.includes(l) || all || l === hit)
  const [f, rest] = about ? [about.slice(0, about.indexOf(':')), about.slice(about.indexOf(':') + 1)] : ['', ''], point = f === 'ask' ? rest : codes.find((c) => c.field === f && c.n === Number(rest))?.text
  return <div className="grid gap-3">
    <div className="rounded-2xl bg-soft p-3">{point && <p className="mb-2 flex items-start gap-2 border-l-2 border-main pl-2 text-[13px]"><span className="flex-1">{point}</span><IconButton label="Убрать пункт" icon={X} className="-my-1" onClick={() => query({ about: null })} /></p>}<Composer id={`s${s.id}${about ?? ''}`} auto={!!about} label={point ? 'Обсудить пункт' : 'Написать'} place={point ? 'Что не так с этим пунктом' : 'Замечание или вопрос. @имя позовёт человека'} send={async (text, files) => { const r = await api('POST', `/screens/${encodeURIComponent(s.id)}/notes`, { text, files: files.map((x) => x.sha), ...(point ? { about: { field: f, text: point } } : {}) }); undoable('сообщение', async () => { await api('DELETE', `/notes/${r.note_id}`); await refresh() }); query({ about: null }); await refresh() }} extra={null} /><button type="button" className="mt-2 text-[13px] font-semibold text-main2" onClick={() => setPoll(true)}>Сделать опрос</button></div>
    {s.polls.filter((p: any) => !p.theme_id).map((p: any) => <PollCard key={p.id} p={p} />)}
    {show.map((l) => <Thread key={l[0].id} list={l} open={l === hit} where={l[0].source && placeBadge({ source: l[0].source })} spot={placeLink(l[0])} />)}
    {!list2.length && !s.polls.length && <p className="py-6 text-center text-mute">Здесь пока тихо. Замечание можно поставить и прямо на экран: «Точка» внизу.</p>}
    {closed.length > 0 && !all && <Button look="ghost" onClick={() => setAll(true)}>Закрытые обсуждения: {closed.length}</Button>}
    {s.issues_open > 0 && <a className="text-sm font-semibold text-main2" href="#/talk/issues">Заявки по приложению: {s.issues_open}</a>}
    {poll && <NewPoll screen={s.id} close={() => setPoll(false)} />}
  </div>
}
/** Отметка в обсуждении: тот же значок и номер, что на экране. Нажали: экран открывается на этом месте. */
export const placeLink = (n: any) => { const text = n.place && `Показать на экране: ${SPOTS[spotOf(n.place)!].toLowerCase()}, ${DEVICES[sideOf(n.place)][2].toLowerCase()}${n.place.view?.layer ? `, окно «${n.place.view.layer}»` : ''}`; return <>{n.place && <a href={`#/s/${encodeURIComponent(n.screen_id)}?panel=talk&note=${n.id}`} title={text} aria-label={text} onClick={(e) => { if (showMark(n.id)) e.preventDefault() }} className="relative -top-px ml-1 inline-grid h-5.5 min-w-5.5 place-items-center rounded-full rounded-bl-sm px-1 align-middle text-[10px] font-bold text-white no-underline transition-transform before:absolute before:-inset-2 hover:scale-110" style={{ background: pinColor({ done: !!n.resolved_at, kind: n.mark?.kind }) }}>{n.id}</a>}</> }
export const placeBadge = (n: any) => <>{n.place && <Badge tone="main">{createElement(DEVICES[sideOf(n.place)][3], { 'aria-hidden': true })}{SPOTS[spotOf(n.place)!].toLowerCase()}, {DEVICES[sideOf(n.place)][2].toLowerCase()}</Badge>}{n.source && <Badge>{n.source.url ? <a href={n.source.url} target="_blank" rel="noopener noreferrer" className="text-inherit">из {n.source.source}</a> : `из ${n.source.source}`}</Badge>}</>

/** Прежний вид: картинки до прототипа из кусочков. */
function Shots({ s }: { s: any }) {
  const [side, setSide] = useState<'phone' | 'tablet'>('phone'), cur = s.actual ?? s.proposal ?? s.history.find((h: any) => h.phone_sha || h.tablet_sha), sha = cur?.[`${side}_sha`]
  if (!cur?.phone_sha && !cur?.tablet_sha) return null
  return <details className="rounded-xl border border-line px-3 py-2"><summary className="cursor-pointer text-sm font-semibold">Как было в старом прототипе</summary><div className="mt-2 grid justify-items-center gap-2"><Seg small label="Сторона" value={side} set={setSide} items={[['phone', 'Телефон'], ['tablet', 'Планшет']]} />{sha ? <a href={pic(sha)} target="_blank" rel="noopener"><img src={pic(sha)} alt={`Старый вид, ${side === 'phone' ? 'телефон' : 'планшет'}`} loading="lazy" className="max-h-[60vh] rounded-xl border border-line" /></a> : <p className="text-sm text-mute">Такой картинки нет</p>}</div></details>
}
function HistoryTab({ s }: { s: any }) {
  const { data } = useData<any[]>(`/screens/${encodeURIComponent(s.id)}/history`), me = useMe()!.me, name = useName(), user = useUser(), [open, setOpen] = useState<number | null>(null)
  if (!data) return <Loading />
  const back = (h: any) => attempt(async () => { const why = await ask({ title: `Вернуть редакцию ${h.n}?`, text: 'Вернётся всё содержимое той редакции: ТЗ, экран прототипа и картинки. История останется, передумать можно.', input: { label: 'Почему возвращаем', need: true }, yes: 'Вернуть' }); if (!why) return; await api('POST', `/screens/${encodeURIComponent(s.id)}/revert`, { to: h.n, why, base_n: s.latest_n }); await refresh(); toast(`Вернули редакцию ${h.n}`) })
  const undo = (h: any) => attempt(async () => { const why = await ask({ title: `Снять согласование с №${s.id}?`, text: 'ТЗ и экран не изменятся. Редакция снова будет ждать решения, ваш голос снимется.', input: { label: 'Почему снимаем', need: true }, yes: 'Снять' }); if (!why) return; await api('POST', `/screens/${encodeURIComponent(s.id)}/unaccept`, { why, base_n: h.n }); await refresh(); toast('Согласование снято, экран снова ждёт решения') })
  const please = (h: any) => attempt(async () => { const why = await ask({ title: 'Попросить вернуть', text: 'Просьбу увидят архитектор и менеджер в «Ждёт меня».', input: { label: 'Что не понравилось', need: true }, yes: 'Попросить' }); if (!why) return; await api('POST', `/screens/${encodeURIComponent(s.id)}/back`, { why, ...(h ? { to: h.n } : {}) }); await refresh(); toast('Просьба отправлена') })
  const old = s.history.filter((e: any) => !data.some((h) => h.id === e.id))
  return <div className="grid gap-3">
    {!data.length && <p className="py-4 text-mute">Ещё ничего не принято. Первое решение появится здесь.</p>}
    {data.length === 1 && <p className="text-[13px] text-mute">Это первое принятое. Когда примут следующее, сюда можно будет вернуться.</p>}
    {data.map((h) => <div key={h.id} className={cn('rounded-2xl border border-line p-3.5', h.now && 'border-good')}><div className="flex flex-wrap items-center gap-2"><b>Редакция {h.n}</b>{h.now && <Badge tone="good"><Check aria-hidden />Действует</Badge>}{h.to && <Badge><Undo2 aria-hidden />вернули редакцию {h.to}</Badge>}{h.money && <Badge tone="warn">деньги и правила</Badge>}<small className="ml-auto text-mute" title={`Р-${h.id}`}>{when(h.at)}</small></div>
      <p className="mt-1 flex items-center gap-2 text-sm"><Face who={user(h.by ?? h.author)} size={22} />{h.by ? `${name(h.by)}: ` : ''}{h.why}</p>
      {h.votes.length > 0 && <p className="mt-1 text-[13px] text-mute">Голоса: {h.votes.map((v: any) => `${name(v.user_id)}, ${v.vote === 'yes' ? 'хорошо' : 'против'}`).join('; ')}</p>}
      {open === h.id && <Old e={s.history.find((e: any) => e.id === h.id)} now={s.actual} />}
      <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" look="soft" onClick={() => setOpen(open === h.id ? null : h.id)}>{open === h.id ? 'Свернуть' : 'Что в ней'}</Button>{!h.now && can(me, 'decide') && <Button size="sm" icon={Undo2} onClick={() => back(h)}>Вернуть</Button>}{h.now && data.length === 1 && !s.proposal && can(me, 'decide') && <Button size="sm" icon={Undo2} onClick={() => undo(h)}>Снять согласование</Button>}{h.now && !can(me, 'decide') && me.human && <Button size="sm" icon={Undo2} onClick={() => please(null)}>Попросить вернуть как было</Button>}{!h.now && !can(me, 'decide') && me.human && <Button size="sm" icon={Undo2} onClick={() => please(h)}>Попросить вернуть эту</Button>}</div></div>)}
    {old.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-semibold text-mute">Предложения, которые не приняли: {old.length}</summary>{old.map((e: any) => <p key={e.id} className="mt-2 border-l-2 border-line pl-2">Редакция {e.n}, {name(e.author)}, {when(e.at)}: {e.why}{e.reason && <span className="block text-mute">Отклонили: {e.reason}</span>}</p>)}</details>}
    <Shots s={s} />
  </div>
}
function Old({ e, now }: { e: any; now: any }) {
  if (!e) return null
  return <div className="mt-2 grid gap-2 rounded-xl bg-soft p-3 text-sm">{FIELDS.map(([f, t]) => { const l = list(e.spec[f]), n = now && now.id !== e.id ? list(now.spec[f]) : l; return l.length > 0 && <div key={f}><b>{t}</b><ul className="m-0 pl-4">{l.map((x) => <li key={x} className={cn(!n.includes(x) && 'bg-goodbg')}>{x}</li>)}</ul></div> })}{e.piece_sha && <small className="text-mute">Вместе с экраном прототипа</small>}</div>
}

/** Кто согласовал действующую редакцию: строка с лицами над «Принято». */
function Agreed({ ids }: { ids: string[] }) {
  const user = useUser(), name = useName()
  return ids.length ? <ul aria-label="Кто согласовал" className="m-0 mb-2.5 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0 text-sm"><li className="text-mute">Согласовали:</li>{ids.map((x) => <li key={x} className="flex items-center gap-1.5"><Face who={user(x)} size={22} />{name(x)}</li>)}</ul> : null
}
/** Кто уже отметил «хорошо»: лица рядом с названием экрана. Тесно: size 0, только палец. */
export function Likes({ s, size = 18 }: { s: Screen | undefined; size?: number }) {
  const user = useUser(), l = likes(s), who = l.map((x) => user(x)?.name).join(', ')
  return l.length ? <span role="img" aria-label={`Хорошо: ${who}`} title={`Хорошо: ${who}`} className="inline-flex shrink-0 items-center gap-0.5 text-good"><ThumbsUp className="size-3.5" aria-hidden />{size > 0 && l.slice(0, 3).map((x) => <Face key={x} who={user(x)} size={size} />)}</span> : null
}
/** Кто что сказал о предложении и кто из заказчиков ещё не смотрел. */
function Said({ p }: { p: any }) {
  const user = useUser(), name = useName(), wait = (p.waiting as string[]).filter((x) => user(x)?.kind === 'client')
  if (!p.votes.length && !wait.length) return null
  return <ul aria-label="Кто согласен" className="m-0 mb-2.5 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-sm">{p.votes.map((v: any) => <li key={v.user_id} className="flex items-center gap-1.5"><Face who={user(v.user_id)} size={22} /><span>{name(v.user_id)}: <b className={v.vote === 'yes' ? 'text-good' : 'text-bad'}>{v.vote === 'yes' ? 'хорошо' : 'против'}</b> <small className="text-mute">{when(v.at)}</small></span></li>)}{wait.map((x) => <li key={x} className="flex items-center gap-1.5 text-mute"><Face who={user(x)} size={22} className="opacity-60" />{name(x)}: пока без отметки</li>)}</ul>
}
function Footer({ s, next, order, move }: { s: any; next?: string; order: string[]; move: (id: string) => void }) {
  const me = useMe()!.me, map = useScreenMap(), [busy, run] = useBusy(), p = s.proposal, mine = p?.votes.find((v: any) => v.user_id === me.id), boss = can(me, 'decide'), [no, setNo] = useState(false)
  const waiting = order.slice(order.indexOf(s.id) + 1).concat(order.slice(0, Math.max(0, order.indexOf(s.id)))).find((x) => map.get(x)?.waits_me && x !== s.id)
  const say = () => run(async () => {
    await api('POST', `/editions/${p.id}/vote`, { vote: 'yes' }); const back = async () => { boss ? await api('POST', `/screens/${encodeURIComponent(s.id)}/revert`, { why: 'Приняли по ошибке' }) : await api('DELETE', `/editions/${p.id}/vote`); await refresh() }
    await refresh(); if (s.actual || !boss) undoable(boss ? 'решение' : 'отметку', back)
    toast(boss ? `Принято: ${label(s)}` : 'Отметили: всё хорошо', s.actual || !boss ? { act: { label: 'Вернуть', run: () => attempt(back) } } : {}); if (waiting) move(waiting)
  })
  const more: Item[] = [boss && { label: p?.money ? 'Снять «про деньги и правила»' : 'Пометить «про деньги и правила»', icon: BadgeRussianRuble, act: () => attempt(async () => { await api('POST', `/editions/${p.id}/money`, { on: !p.money }); await refresh() }) }, boss && { label: 'Отклонить предложение', icon: X, bad: true, act: () => attempt(async () => { const why = await ask({ title: 'Отклонить предложение?', input: { label: 'Почему', need: true }, yes: 'Отклонить', bad: true }); if (!why) return; await api('POST', `/editions/${p.id}/reject`, { reason: why }); await refresh(); toast('Предложение отклонено, действует прежнее') }) }]
  return <div className="shrink-0 border-t border-line px-4 py-3">
    {p && !p.blocked && <Said p={p} />}
    {!p && s.actual && <Agreed ids={s.agreed} />}
    {!p ? <div className="flex items-center gap-2">{s.actual ? <span className="flex flex-1 items-center gap-2 text-sm font-semibold text-good"><Check className="size-4" />Принято, редакция {s.actual.n}</span> : <span className="flex-1 text-sm text-mute">Принимать пока нечего</span>}{waiting ? <Button look="main" onClick={() => move(waiting)}>Следующий<ChevronRight /></Button> : next && <Button onClick={() => move(next)}>Дальше<ChevronRight /></Button>}<IconButton label="Замечание" icon={MessageSquareWarning} size="icon" look="plain" onClick={() => query({ panel: 'talk' })} /></div>
      : p.blocked ? <Note tone="warn" icon={CircleHelp}>Принять нельзя: {s.proposal.spec.ask.length ? `сначала ответьте на вопросы, их ${s.proposal.spec.ask.length}` : 'ТЗ пустое'}</Note>
      : <div className="flex gap-2"><Button look="main" size="lg" className="min-w-0 flex-1 px-3" icon={boss ? Check : ThumbsUp} busy={busy} disabled={!me.canVote || (!boss && mine?.vote === 'yes')} onClick={say}>{boss ? 'Принять' : mine?.vote === 'yes' ? 'Вы отметили: хорошо' : 'Всё хорошо'}{waiting && !mine ? ', дальше' : ''}</Button><Button size="lg" look="bad" className="px-3" icon={MessageSquareWarning} onClick={() => (boss ? query({ panel: 'talk' }) : setNo(true))}>Замечание</Button>{boss && <Dropdown side="top" items={more} trigger={<IconButton label="Ещё действия с предложением" icon={MoreHorizontal} size="icon" look="plain" className="h-11 w-9" />} />}</div>}
    {no && <Object2 s={s} close={() => setNo(false)} />}
  </div>
}
/** Возражение заказчика: причина становится веткой обсуждения. */
function Object2({ s, close }: { s: any; close: () => void }) {
  const [v, setV] = useState(''), [busy, run] = useBusy()
  return <Modal open close={close} title="Что не так?" text="Замечание увидят все. Экран не примут молча: ответ придёт сюда же." foot={<><Button onClick={close}>Отмена</Button><Button look="main" busy={busy} disabled={!v.trim()} onClick={() => run(async () => { await api('POST', `/editions/${s.proposal.id}/vote`, { vote: 'no', objections: [{ text: v.trim() }] }); await refresh(); close(); query({ panel: 'talk' }) })}>Отправить</Button></>}><Textarea autoFocus value={v} onChange={(e) => setV(e.target.value)} aria-label="Замечание" /></Modal>
}

/** Правка ТЗ: новая редакция ждёт решения. Поля может заполнить агент человека. */
export function SpecForm({ s, close }: { s: any; close: () => void }) {
  const from = s.proposal ?? s.actual, key = `spec${s.id}`, first = () => { try { const d = sessionStorage.getItem(key); if (d) return JSON.parse(d) } catch {} return { ...Object.fromEntries(FIELDS.map(([f]) => [f, list(from?.spec[f]).join('\n')])), why: '' } }
  const [v, setV] = useState<Record<string, string>>(first), [money, setMoney] = useState(false), [busy, run] = useBusy(), draft = useData<any>(`/screens/${encodeURIComponent(s.id)}`).data?.draft, me = useMe()!.me
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(v)) } catch {} }, [v])
  const wipe = () => { try { sessionStorage.removeItem(key) } catch {} }
  const spec = () => Object.fromEntries(FIELDS.map(([f]) => [f, f === 'goal' || f === 'access' ? v[f].trim() : v[f].split('\n').map((x) => x.trim()).filter(Boolean)]))
  const save = () => run(async () => { const r = await api('POST', `/screens/${encodeURIComponent(s.id)}/editions`, { base_n: s.latest_n, spec: spec(), why: v.why.trim() }); if (r.unchanged) return toast('Ничего не изменилось'); if (money) await api('POST', `/editions/${r.edition_id}/money`, { on: true }); wipe(); await refresh(); close(); toast('Новая редакция ждёт решения') })
  const agent = () => attempt(async () => { const wish = await ask({ title: 'Попросить агента', text: 'Агент заполнит поля в этой форме. В ТЗ ничего не попадёт, пока вы не нажмёте «Предложить».', input: { label: 'Что нужно', hint: 'Например: добавь правило про скидку' }, yes: 'Попросить' }); if (wish === null) return; const r = await api('POST', '/drafts', { screen_id: s.id, wish, fields: spec() }); await copy(`Заполни черновик ТЗ ${r.draft_id} экрана №${s.id} на платформе: list_draft_requests, затем fill_draft`); await refresh(); toast('Просьба скопирована: вставьте её своему агенту', { long: true }) })
  return <Modal open wide close={() => { wipe(); close() }} title={`Изменить ТЗ: ${label(s)}`} text="Каждый пункт с новой строки, короткой проверяемой фразой." foot={<><Button icon={Sparkles} onClick={agent} className="mr-auto">Попросить агента</Button><Button onClick={() => { wipe(); close() }}>Отмена</Button><Button look="main" busy={busy} disabled={!v.why.trim()} onClick={save}>Предложить</Button></>}>
    {draft?.status === 'waiting' && <Note icon={Sparkles}>Ждём агента. Поля заполнятся сами.</Note>}
    {draft?.status === 'filled' && <Note tone="good" icon={Sparkles}>Агент заполнил черновик{draft.note ? `: ${draft.note}` : ''}. <button type="button" className="font-semibold underline" onClick={() => setV({ ...v, ...Object.fromEntries(Object.entries(draft.spec).map(([f, x]) => [f, list(x).join('\n')])), why: draft.why || v.why })}>Взять в форму</button></Note>}
    <div className="grid gap-4 md:grid-cols-2">{FIELDS.map(([f, , , t]) => <Field key={f} label={t} hint={f === 'ask' ? 'Пока здесь есть вопросы, принять ТЗ нельзя' : undefined}><Textarea rows={f === 'goal' || f === 'access' ? 2 : 6} value={v[f]} onChange={(e) => setV({ ...v, [f]: e.target.value })} /></Field>)}</div>
    <Field label="Почему меняем"><Textarea rows={2} value={v.why} onChange={(e) => setV({ ...v, why: e.target.value })} /></Field>{can(me, 'decide') && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={money} onChange={(e) => setMoney(e.target.checked)} />Про деньги или правила: решает архитектор, заказчик получит отдельное уведомление</label>}
  </Modal>
}
export { go, at, homes, Image, Plus, ScrollText, plural }
