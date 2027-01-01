import { AtSign, Check, CheckCircle2, CircleHelp, CornerDownRight, FileVideo, Forward, History, Image, Link2, MessageSquarePlus, MoreHorizontal, Paperclip, Pencil, Send, Smile, ThumbsDown, ThumbsUp, Trash2, Wrench, X, Zap } from 'lucide-react'
import { createElement, type ReactNode, useEffect, useRef, useState } from 'react'
import { api, base, refresh, upload, useData } from '../lib/api'
import { can, pic, useMe, useName, useUser } from '../lib/model'
import { go } from '../lib/router'
import { cn, copy, size, when } from '../lib/util'
import { ask, attempt, Badge, Button, Check2, Dropdown, Face, IconButton, type Item, Modal, Select, Textarea, toast, useBusy } from '../ui/kit'
import { undoable } from './board'
import { Rich } from './rich'

export type FileRef = { sha: string; name: string; mime: string; size: number }
export type Note = { id: number; screen_id: string; text: string; author: string; at: string; edited_at: string | null; files: FileRef[]; parent_id: number | null; resolved_at: string | null; resolved_by: string | null; issue: string | null; state: string | null; reactions: Record<string, string>; ref: { field: string; text: string } | null; decision: any; spot: any; shots: any; mark: any; quote: number | null; place: any; scheme: any; suggest: any }

/** Файлы сообщения: картинки и видео видно сразу. */
export function Files({ list, drop }: { list: FileRef[]; drop?: (sha: string) => void }) {
  const [big, setBig] = useState<FileRef | null>(null)
  if (!list.length) return null
  return <div className="flex flex-wrap gap-2">{list.map((f) => <span key={f.sha} className="relative">{f.mime.startsWith('image/') ? <button type="button" aria-label={`Открыть ${f.name}`} onClick={() => setBig(f)} className="block overflow-hidden rounded-xl border border-line"><img src={pic(f.sha)} alt={f.name} loading="lazy" className="max-h-40 max-w-52 object-cover" /></button> : f.mime.startsWith('video/') ? <video src={pic(f.sha)} controls preload="metadata" className="max-h-56 max-w-full rounded-xl border border-line" /> : <a href={pic(f.sha)} download={f.name} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm no-underline hover:bg-soft"><Paperclip className="size-4" aria-hidden />{f.name}<small className="text-mute">{size(f.size)}</small></a>}{drop && <button type="button" aria-label={`Убрать ${f.name}`} onClick={() => drop(f.sha)} className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-ink text-bg"><X className="size-3.5" /></button>}</span>)}
    <Modal open={!!big} close={() => setBig(null)} title={big?.name ?? ''} wide>{big && <img src={pic(big.sha)} alt={big.name} className="mx-auto max-h-[74vh]" />}</Modal></div>
}

const drafts = new Map<string, { text: string; files: FileRef[] }>(), fed = new EventTarget()
/** Положить готовый текст в поле: его поправит и отправит человек. */
export const prepare = (id: string, text: string) => { drafts.set(id, { text, files: drafts.get(id)?.files ?? [] }); fed.dispatchEvent(new CustomEvent(id)) }
/** Поле сообщения: фото и видео файлом, перетаскиванием или из буфера, @имя, черновик не пропадает. */
export function Composer({ id, send, label = 'Написать', place = 'Напишите сообщение', auto, extra, rows = 2, cancel, look = 'main', icon = Send, need = true }: { id: string; send: (text: string, files: FileRef[]) => Promise<unknown>; label?: string; place?: string; auto?: boolean; extra?: ReactNode; rows?: number; cancel?: () => void; look?: 'main' | 'tint'; icon?: any; need?: boolean }) {
  const d = drafts.get(id) ?? { text: '', files: [] }, [text, setText] = useState(d.text), [files, setFiles] = useState(d.files), [wait, setWait] = useState(0), [busy, run] = useBusy(), [over, setOver] = useState(false)
  const me = useMe(), area = useRef<HTMLTextAreaElement>(null), pickFile = useRef<HTMLInputElement>(null), [names, setNames] = useState<string[] | null>(null)
  useEffect(() => { text || files.length ? drafts.set(id, { text, files }) : drafts.delete(id) }, [id, text, files])
  useEffect(() => { const f = () => setText(drafts.get(id)?.text ?? ''); fed.addEventListener(id, f); return () => fed.removeEventListener(id, f) }, [id])
  useEffect(() => { if (auto) area.current?.focus({ preventScroll: true }) }, [auto])
  const add = async (l: Iterable<File>) => { for (const f of l) { setWait((n) => n + 1); try { const r = await upload(f); setFiles((x) => (x.some((y) => y.sha === r.sha) ? x : [...x, r])) } catch (e: any) { toast(`${f.name}: ${e.message}`, { bad: true }) } finally { setWait((n) => n - 1) } } }
  const go2 = () => run(async () => { if (need && !text.trim() && !files.length) return area.current?.focus(); await send(text.trim(), files); setText(''); setFiles([]); drafts.delete(id) })
  const word = (v: string, pos: number) => { const m = v.slice(0, pos).match(/(?:^|\s)@([\p{L}\d .-]{0,20})$/u); setNames(m ? (me?.users ?? []).filter((u) => !u.off && u.id !== me?.me.id && u.name.toLowerCase().startsWith(m[1].toLowerCase())).map((u) => u.name).slice(0, 6) : null) }
  const insert = (n: string) => { const a = area.current!, p = a.selectionStart, left = text.slice(0, p).replace(/@[\p{L}\d .-]{0,20}$/u, `@${n} `); setText(left + text.slice(p)); setNames(null); a.focus() }
  return <form className={cn('grid gap-2', over && 'rounded-xl outline-2 outline-main outline-dashed')} onSubmit={(e) => { e.preventDefault(); void go2() }} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files) }}>
    <div className="relative"><Textarea ref={area} rows={rows} value={text} placeholder={place} aria-label={place} className="min-h-0" onChange={(e) => { setText(e.target.value); word(e.target.value, e.target.selectionStart) }} onPaste={(e) => { const l = [...e.clipboardData.files]; if (l.length) { e.preventDefault(); void add(l) } }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go2() } if (e.key === 'Escape' && names) { e.stopPropagation(); setNames(null) } }} />
      {!!names?.length && <div role="listbox" aria-label="Кого позвать" className="absolute bottom-full left-0 z-10 mb-1 min-w-44 rounded-xl border border-line bg-card p-1 shadow-two">{names.map((n) => <button key={n} type="button" role="option" aria-selected={false} onClick={() => insert(n)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-soft"><AtSign className="size-3.5 text-mute" />{n}</button>)}</div>}</div>
    <Files list={files} drop={(sha) => setFiles(files.filter((f) => f.sha !== sha))} />
    {extra}
    <div className="flex flex-wrap items-center gap-2"><Button type="submit" look={look} size="sm" icon={icon} busy={busy || wait > 0}>{wait ? 'Загружаем файл' : label}</Button><input ref={pickFile} type="file" multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = '' }} /><IconButton label="Приложить фото, видео или файл" icon={Paperclip} onClick={() => pickFile.current?.click()} />{cancel && <Button size="sm" look="ghost" onClick={cancel}>Отмена</Button>}<span className="ml-auto text-xs text-mute max-md:hidden">Ctrl Enter</span></div>
  </form>
}

export const REASONS = { done: 'Решено', old: 'Неактуально', same: 'Повтор' } as const
export type Reason = keyof typeof REASONS
export const closeThread = async (id: number, reason: Reason, same?: number) => { await api('POST', `/notes/${id}/close`, { reason, ...(same ? { same_as: same } : {}) }); await refresh(); const back = async () => { await api('POST', `/notes/${id}/resolve`, { resolved: false }); await refresh() }; undoable('закрытую тему', back); toast('Обсуждение закрыто', { act: { label: 'Вернуть', run: () => attempt(back) } }) }
export const removeNote = async (id: number) => { await api('DELETE', `/notes/${id}`); await refresh(); const back = async () => { await api('POST', `/notes/${id}/restore`, {}); await refresh() }; undoable('удалённое сообщение', back); toast('Удалено', { act: { label: 'Вернуть', run: () => attempt(back) } }) }

const FACES = { yes: [ThumbsUp, 'Согласен'], no: [ThumbsDown, 'Не согласен'], seen: [Check, 'Принято к сведению'] } as const
const KINDS = { ask: ['Вопрос', CircleHelp, 'warn'], fix: ['Исправить', Wrench, 'bad'], gap: ['Нет экрана', MessageSquarePlus, 'main'] } as const
function Message({ n, root, me, reply, first }: { n: Note; root: Note; me: any; reply: (n: Note) => void; first?: boolean }) {
  const name = useName(), user = useUser(), [edit, setEdit] = useState(false), [text, setText] = useState(n.text), [busy, run] = useBusy()
  const own = n.author === me.id || n.author === `agent-${me.id}`, mine = n.reactions[me.id]
  const react = (k: keyof typeof FACES) => attempt(async () => { await api('POST', `/notes/${n.id}/reaction`, { reaction: mine === k ? null : k }); await refresh(/screens|topics|processes|app|themes/) })
  const count = (k: string) => Object.entries(n.reactions).filter(([, v]) => v === k).map(([u]) => u)
  const items: Item[] = [{ label: 'Ответить', icon: Forward, act: () => reply(n) }, ...(Object.keys(FACES) as (keyof typeof FACES)[]).map((k) => ({ label: FACES[k][1], icon: FACES[k][0], on: mine === k, act: () => void react(k) })), { line: true, label: '' }, { label: `Скопировать ссылку, К-${n.id}`, icon: Link2, act: () => { void copy(`${location.origin}${base}/#/s/${encodeURIComponent(n.screen_id)}?panel=talk&note=${n.id}`); toast('Ссылка скопирована') } }, own && { label: 'Исправить', icon: Pencil, act: () => { setText(n.text); setEdit(true) } }, (own || can(me, 'decide')) && { label: 'Удалить', icon: Trash2, bad: true, act: () => attempt(() => removeNote(n.id)) }]
  return <div id={`note-${n.id}`} className="group/msg flex gap-2.5 scroll-mt-4"><Face who={user(n.author)} size={first ? 32 : 26} className="mt-0.5" /><div className="min-w-0 flex-1">
    <div className="flex items-center gap-2"><b className="truncate text-sm">{name(n.author)}</b><small className="text-xs whitespace-nowrap text-mute">{when(n.at)}{n.edited_at && ', исправлено'}</small><Dropdown items={items} trigger={<IconButton label="Действия с сообщением" icon={MoreHorizontal} className="ml-auto -my-1 opacity-60 group-hover/msg:opacity-100" />} /></div>
    {n.ref && <p className="mt-1 border-l-2 border-main pl-2 text-[13px] text-mute">{n.ref.text}</p>}
    {n.quote && root.id !== n.quote && <p className="mt-0.5 flex items-center gap-1 text-xs text-mute"><CornerDownRight className="size-3" />ответ на К-{n.quote}</p>}
    {edit ? <div className="mt-1 grid gap-2"><Textarea value={text} onChange={(e) => setText(e.target.value)} autoFocus aria-label="Текст сообщения" /><div className="flex gap-2"><Button size="sm" look="main" busy={busy} onClick={() => run(async () => { await api('PATCH', `/notes/${n.id}`, { text }); setEdit(false); await refresh() })}>Сохранить</Button><Button size="sm" onClick={() => setEdit(false)}>Отмена</Button></div></div> : <div className="text-[15px] break-words whitespace-pre-wrap"><Rich text={n.text || (n.files.length ? '' : 'Сообщение удалено')} /></div>}
    {!!n.files.length && <div className="mt-1.5"><Files list={n.files} /></div>}
    {n.shots && <ShotOffer n={n} />}
    {n.decision && <div className="mt-2 rounded-xl bg-goodbg px-3 py-2 text-sm text-good"><b className="flex items-center gap-1.5"><CheckCircle2 className="size-4" />Решение: {name(n.decision.by)}</b>{n.decision.text}<small className="block opacity-80">{n.decision.state === 'accepted' ? 'Действует' : n.decision.state === 'rejected' ? 'Эту редакцию отклонили' : `Записано в редакцию ${n.decision.n}, ждёт принятия`}</small></div>}
    {(Object.keys(FACES) as (keyof typeof FACES)[]).some((k) => count(k).length) && <div className="mt-1 flex gap-1.5">{(Object.keys(FACES) as (keyof typeof FACES)[]).map((k) => { const l = count(k), I = FACES[k][0]; return l.length > 0 && <button key={k} type="button" onClick={() => void react(k)} aria-pressed={mine === k} title={`${FACES[k][1]}: ${l.map(name).join(', ')}`} aria-label={`${FACES[k][1]}: ${l.length}`} className={cn('flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs', mine === k && 'border-main bg-tint text-main2')}><I className="size-3.5" />{l.length}</button> })}</div>}
  </div></div>
}
/** Предложенная картинка экрана: текущая стоит, пока её не заменят. */
function ShotOffer({ n }: { n: Note }) {
  const o = n.shots, m = useMe()! as any, may = m.shot_owners?.includes(m.me.id), set = (take: boolean) => attempt(async () => { const s = await api('GET', `/screens/${encodeURIComponent(n.screen_id)}`); let reason: string | null = ''; if (!take) { reason = await ask({ title: 'Почему не подошло?', input: { label: 'Причина', need: true }, yes: 'Отправить' }); if (!reason) return } await api('POST', `/notes/${n.id}/shots`, { take, base_n: s.latest_n, ...(reason ? { reason } : {}) }); await refresh() })
  return <div className="mt-2 grid gap-2 rounded-xl border border-line p-2.5"><div className="flex flex-wrap gap-2">{[o.phone, o.tablet].filter(Boolean).map((x: string) => <a key={x} href={pic(x)} target="_blank" rel="noopener"><img src={pic(x)} alt="Предложенный вид" loading="lazy" className="max-h-44 rounded-lg border border-line" /></a>)}</div>{o.state !== 'waiting' ? <small className="text-mute">{o.state === 'taken' ? 'Картинку заменили' : `Не подошло: ${o.reason}`}</small> : may ? <div className="flex gap-2"><Button size="sm" look="main" onClick={() => set(true)}>Заменить</Button><Button size="sm" onClick={() => set(false)}>Не подошло</Button></div> : <small className="text-mute">Предложенная картинка ждёт решения</small>}</div>
}
const FIELDS: [string, string][] = [['rules', 'Правила'], ['screen', 'Что на экране'], ['access', 'Права и журнал'], ['accept', 'Приёмка'], ['goal', 'Цель']]
/** Итог ветки уходит в ТЗ новым предложением. Принимает его человек отдельно. */
function Decide({ n, close }: { n: Note; close: () => void }) {
  const [text, setText] = useState(''), [field, setField] = useState(n.ref && n.ref.field !== 'ask' ? n.ref.field : 'rules'), [busy, run] = useBusy(), s = useData<any>(`/screens/${encodeURIComponent(n.screen_id)}`).data
  return <Modal open close={close} title="Записать решение в ТЗ" text="Пункт попадёт в новую редакцию. Действовать он начнёт, когда её примут." foot={<><Button onClick={close}>Отмена</Button><Button look="main" busy={busy} disabled={!text.trim() || !s} onClick={() => run(async () => { await api('POST', `/notes/${n.id}/decide`, { text: text.trim(), field, base_n: s.latest_n }); await refresh(); close(); toast('Решение записано в новую редакцию ТЗ') })}>Записать</Button></>}>
    <Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Решение" placeholder="Одна проверяемая фраза: что и как должно быть" /><Select value={field} onChange={(e) => setField(e.target.value)} aria-label="Раздел ТЗ">{FIELDS.map(([id, t]) => <option key={id} value={id}>{t}</option>)}</Select></Modal>
}
/** Решили: агент получит решение и переписку. Обсуждения закроются, когда правку примут. */
function ToAgent({ n, close }: { n: Note; close: () => void }) {
  const s = useData<any>(`/screens/${encodeURIComponent(n.screen_id)}`).data, more = ((s?.notes ?? []) as any[]).filter((x) => x.id !== n.id && !x.parent_id && !x.resolved_at && !x.issue && x.text && !x.fixes?.some((f: any) => LIVE.includes(f.state)))
  const line = (x: { text: string }) => x.text.replace(/\s+/g, ' ').trim(), [text, setText] = useState(line(n)), [also, setAlso] = useState<number[]>([]), [busy, run] = useBusy()
  const pick = (x: any, on: boolean) => { setAlso(on ? [...also, x.id] : also.filter((i) => i !== x.id)); setText((t) => (on ? `${t.trimEnd()}\n${line(x)}`.trim() : t.split('\n').filter((l) => l !== line(x)).join('\n'))) }
  const send = () => run(async () => { const r = await api('POST', '/fixes', { screen_id: n.screen_id, text: text.trim(), notes: [n.id, ...also] }); try { sessionStorage.setItem(`v2.fix.${r.id}`, r.url) } catch {} await refresh(); close(); go(`/fix/${r.id}`) })
  return <Modal open close={close} title="Что решили?" text="Напишите, что должно стать. Агент увидит это и переписку. Обсуждение закроется, когда вы примете правку." foot={<><Button onClick={close}>Отмена</Button><Button look="main" icon={Zap} busy={busy} disabled={!text.trim()} onClick={send}>Решено, агенту</Button></>}>
    <Textarea autoFocus rows={5} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} aria-label="Что решили" />
    {more.length > 0 && <div className="grid gap-2"><b className="text-sm">Сделать заодно</b>{more.slice(0, 19).map((x) => <Check2 key={x.id} label={`К-${x.id}. ${line(x).slice(0, 110)}${line(x).length > 110 ? '…' : ''}`} on={also.includes(x.id)} set={(v) => pick(x, v)} />)}</div>}</Modal>
}
const LIVE = ['wait', 'work', 'sent'], FIX: Record<string, [string, 'warn' | 'main' | 'good' | 'plain']> = { wait: ['ждёт агента', 'plain'], work: ['агент работает', 'main'], sent: ['агент прислал, посмотрите', 'warn'], accepted: ['принято', 'good'], back: ['вернули как было', 'warn'], dropped: ['отменена', 'plain'] }
/** Правка в обсуждении: состояние и итог. Задание агенту здесь не показываем, оно на странице правки. */
function FixLine({ f }: { f: any }) {
  const name = useName(), [label, tone] = f.asks && ['wait', 'work'].includes(f.state) ? ['агент спрашивает', 'warn'] : FIX[f.state] ?? [f.state, 'plain'], done = f.state === 'accepted', told = ['sent', 'accepted'].includes(f.state)
  return <div className={cn('grid gap-1 rounded-xl px-3 py-2 text-sm', done ? 'bg-goodbg' : 'bg-soft')}><span className="flex flex-wrap items-center gap-1.5"><Zap className="size-4" aria-hidden /><b>Правка З-{f.id}</b><Badge tone={tone as any}>{label}{done && f.done_by && `: ${name(f.done_by)}`}</Badge></span>{told && f.about && <p>{f.about}</p>}{told && f.answers.length > 0 && <ul className="m-0 grid list-none gap-0.5 p-0">{f.answers.map((q: any) => <li key={q.text}><span className="text-mute">{q.text} </span>{q.answer}</li>)}</ul>}<a href={`#/fix/${f.id}`} className="justify-self-start font-semibold text-main2 no-underline">Подробнее</a></div>
}
/** Видна последняя правка, прежние свёрнуты. */
function FixLines({ list }: { list: any[] }) {
  const old = list.slice(0, -1)
  return <>{old.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-mute">Прежние правки: {old.length}</summary><div className="mt-2 grid gap-2">{old.map((f) => <FixLine key={f.id} f={f} />)}</div></details>}<FixLine f={list.at(-1)} /></>
}
/** Ветка: первое сообщение, ответы и поле ответа. */
export function Thread({ list, open, where, flat }: { list: Note[]; open?: boolean; where?: ReactNode; flat?: boolean }) {
  const root = list.find((n) => !n.parent_id) ?? list[0], rest = list.filter((n) => n !== root), me = useMe()!.me, name = useName(), [answer, setAnswer] = useState<Note | null>(null), [decide, setDecide] = useState(false), [agent, setAgent] = useState(false), [show, setShow] = useState(open ?? false), box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) { setShow(true); setTimeout(() => box.current?.scrollIntoView({ block: 'nearest' }), 60) } }, [open])
  const closed = !!root.resolved_at, K = root.mark && KINDS[root.mark.kind as keyof typeof KINDS], more = rest.length - 2, seen = show || more <= 0 ? rest : rest.slice(-2)
  const mark = (kind: string | null) => attempt(async () => { await api('PATCH', `/notes/${root.id}`, { mark: kind && { kind } }); await refresh() })
  const end = (r: Reason) => attempt(async () => { let same: number | undefined; if (r === 'same') { const v = await ask({ title: 'Повтор какого обсуждения?', input: { label: 'Номер', hint: 'Например К-12. Можно оставить пустым' }, yes: 'Закрыть' }); if (v === null) return; same = Number(v.replace(/\D/g, '')) || undefined } await closeThread(root.id, r, same) })
  return <div ref={box} className={cn('grid gap-3', !flat && 'rounded-2xl border border-line bg-card p-3.5', open && !flat && 'border-main shadow-[0_0_0_3px_var(--c-tint)]', closed && 'opacity-80')}>
    {(where || K || closed) && <div className="flex flex-wrap items-center gap-1.5 text-[13px]">{where}{K && <Badge tone={K[2]}>{createElement(K[1], { 'aria-hidden': true })}{K[0]}</Badge>}{closed && <Badge tone="good"><Check aria-hidden />{REASONS[(root as any).closed_as as Reason] ?? 'Решено'}{root.resolved_by && `: ${name(root.resolved_by)}`}</Badge>}</div>}
    <Message n={root} root={root} me={me} reply={setAnswer} first />
    {more > 0 && !show && <button type="button" onClick={() => setShow(true)} className="justify-self-start pl-10.5 text-[13px] font-semibold text-main2">Показать ещё ответов: {more}</button>}
    {!!seen.length && <div className="grid gap-3 border-l-2 border-line pl-3">{seen.map((n) => <Message key={n.id} n={n} root={root} me={me} reply={setAnswer} />)}</div>}
    {(root as any).fixes?.length > 0 && <FixLines list={(root as any).fixes} />}
    {answer || open ? <Composer id={`r${root.id}`} auto={!!answer} place={answer && answer.id !== root.id ? `Ответ: ${name(answer.author)}` : 'Ответить'} label="Ответить" cancel={answer ? () => setAnswer(null) : undefined} send={async (text, files) => { await api('POST', `/screens/${encodeURIComponent(root.screen_id)}/notes`, { text, files: files.map((f) => f.sha), reply_to: root.id, ...(answer && answer.id !== root.id ? { quote: answer.id } : {}) }); setAnswer(null); setShow(true); await refresh() }} /> : null}
    <div className="flex flex-wrap items-center gap-1.5">{!answer && !open && <Button size="sm" look="soft" icon={Forward} onClick={() => setAnswer(root)}>Ответить</Button>}
      {closed ? <Button size="sm" icon={History} onClick={() => attempt(async () => { await api('POST', `/notes/${root.id}/resolve`, { resolved: false }); await refresh() })}>Вернуть в открытые</Button> : !root.issue && me.canVote && <Dropdown align="start" items={[...(Object.keys(REASONS) as Reason[]).map((r) => ({ label: REASONS[r], act: () => void end(r) }))]} trigger={<Button size="sm" icon={CheckCircle2}>Закрыть</Button>} />}
      {!closed && !root.issue && can(me, 'fix') && /^\d/.test(root.screen_id) && !(root as any).theme && !(root as any).fixes?.some((f: any) => LIVE.includes(f.state)) && <Button size="sm" icon={Zap} onClick={() => setAgent(true)}>Агенту</Button>}
      {!closed && !root.issue && <Dropdown align="start" items={[...(['ask', 'fix'] as const).map((k) => ({ label: KINDS[k][0], icon: KINDS[k][1], on: root.mark?.kind === k, act: () => void mark(root.mark?.kind === k ? null : k) })), can(me, 'decide') && /^\d/.test(root.screen_id) && { label: 'Записать решение в ТЗ', icon: CheckCircle2, act: () => setDecide(true) }, /^\d/.test(root.screen_id) && { label: 'Сделать темой на несколько экранов', icon: MessageSquarePlus, act: () => attempt(async () => { const title = await ask({ title: 'Общая тема', input: { label: 'Название', need: true, first: root.text.slice(0, 80) }, yes: 'Сделать' }); if (!title) return; const r = await api('POST', `/notes/${root.id}/theme`, { title }); await refresh(); go(`/t/${r.topic_id ?? root.id}`) }) }]} trigger={<Button size="sm" look="ghost">Ещё</Button>} />}</div>
    {decide && <Decide n={root} close={() => setDecide(false)} />}{agent && <ToAgent n={root} close={() => setAgent(false)} />}
  </div>
}
export const threads = (notes: Note[]) => { const by = new Map<number, Note[]>(); for (const n of notes) { const k = n.parent_id ?? n.id; by.set(k, [...(by.get(k) ?? []), n]) } return [...by.values()].filter((l) => l.some((n) => n.text || n.files.length)).sort((a, b) => Number(!!a[0].resolved_at) - Number(!!b[0].resolved_at) || (a[0].at < b[0].at ? 1 : -1)) }

/** Опрос: один или несколько ответов, виден расклад. */
export function PollCard({ p }: { p: any }) {
  const me = useMe()!.me, name = useName(), mine = p.votes.find((v: any) => v.user_id === me.id), [pick, setPick] = useState<number[]>(mine?.choices ?? []), [busy, run] = useBusy(), own = p.author === me.id || p.author === `agent-${me.id}`
  const vote = (c: number[]) => run(async () => { await api('POST', `/polls/${p.id}/vote`, { choices: c }); await refresh() }), all = Math.max(1, p.votes.length)
  return <div id={`poll-${p.id}`} className="grid gap-2 rounded-2xl border border-line bg-card p-3.5"><div className="flex items-start gap-2"><Badge tone="main">Опрос</Badge><small className="flex-1 text-mute">{name(p.author)}, {when(p.at)}</small>{own && <IconButton label="Удалить опрос" icon={Trash2} onClick={() => attempt(async () => { if ((await ask({ title: 'Удалить опрос?', text: 'Ответы тоже пропадут.', yes: 'Удалить', bad: true })) === null) return; await api('DELETE', `/polls/${p.id}`); await refresh() })} />}</div><b>{p.question}</b>
    {p.options.map((o: string, i: number) => { const l = p.votes.filter((v: any) => v.choices.includes(i)); return <button key={i} type="button" disabled={!!p.closed_at || busy || !me.canVote} aria-pressed={pick.includes(i)} onClick={() => { const c = p.multi ? (pick.includes(i) ? pick.filter((x) => x !== i) : [...pick, i]) : [i]; setPick(c); if (c.length) void vote(c) }} className={cn('relative overflow-hidden rounded-xl border border-line px-3 py-2 text-left text-sm', pick.includes(i) && 'border-main')}><span className="absolute inset-y-0 left-0 bg-tint" style={{ width: `${(100 * l.length) / all}%` }} /><span className="relative flex justify-between gap-2"><span>{o}</span><small className="text-mute">{l.map((v: any) => name(v.user_id)).join(', ')}</small></span></button> })}
    <div className="flex gap-2">{p.closed_at ? <small className="text-mute">Опрос закрыт</small> : (own || can(me, 'decide')) && <Button size="sm" onClick={() => run(async () => { await api('POST', `/polls/${p.id}/close`, {}); await refresh() })}>Закрыть опрос</Button>}</div></div>
}
export function NewPoll({ screen, theme, close }: { screen: string; theme?: number; close: () => void }) {
  const [q, setQ] = useState(''), [opts, setOpts] = useState(['', '']), [multi, setMulti] = useState(false), [busy, run] = useBusy(), ok = q.trim() && opts.filter((x) => x.trim()).length > 1
  return <Modal open close={close} title="Опрос" foot={<><Button onClick={close}>Отмена</Button><Button look="main" disabled={!ok} busy={busy} onClick={() => run(async () => { await api('POST', `/screens/${encodeURIComponent(screen)}/polls`, { question: q.trim(), options: opts.map((x) => x.trim()).filter(Boolean), multi, ...(theme ? { topic_id: theme } : {}) }); await refresh(); close() })}>Создать</Button></>}><Textarea autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Вопрос" aria-label="Вопрос" rows={2} />{opts.map((o, i) => <input key={i} value={o} onChange={(e) => setOpts(opts.map((x, k) => (k === i ? e.target.value : x)))} placeholder={`Ответ ${i + 1}`} aria-label={`Ответ ${i + 1}`} className="h-10 rounded-[10px] border border-field bg-card px-3" />)}<div className="flex flex-wrap items-center gap-3">{opts.length < 8 && <Button size="sm" onClick={() => setOpts([...opts, ''])}>Добавить ответ</Button>}<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} />Можно несколько</label></div></Modal>
}
export { FileVideo, Image, Smile }
