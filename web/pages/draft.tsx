import { ArrowLeftRight, Check, History, Pencil, Undo2, Upload, X } from 'lucide-react'
import { useState } from 'react'
import { api, base, refresh, useData } from '../lib/api'
import { type Scheme2 as S, can, useMe, useName } from '../lib/model'
import { go, href } from '../lib/router'
import { cn, plural, useMedia, useTitle, when } from '../lib/util'
import { ask, Badge, Button, Card, Empty, Field, Input, Loading, Modal, Note, Seg, Textarea, toast, useBusy } from '../ui/kit'
import { SchemeView } from '../app/scheme'
import { Body, Head } from '../app/shell'

const main = (s: S | null) => s && (s.sheets.find((x) => /как будет/i.test(x.title)) ?? s.sheets[0])
/** Черновик схемы или прежняя версия рядом с действующей. Публикует человек. */
export function Draft({ id }: { id: number }) {
  const d = useData<any>(`/schemes/versions/${id}`), me = useMe()!.me, name = useName(), wide = useMedia('(min-width: 1100px)'), [side, setSide] = useState<'was' | 'now'>('now'), [busy, run] = useBusy(), x = d.data
  useTitle(x ? `Схема ${x.process}` : 'Схема')
  if (d.error) return <><Head title="Схема" /><Body><Empty title="Такой версии нет" text={d.error.message} /></Body></>
  if (!x) return <><Head title="Схема" /><Loading /></>
  const draft = x.status === 'draft', live = x.status === 'live', may = can(me, 'schemes') && !live, to = x.process === 'Общая' ? '/' : href.process(x.process, 'scheme'), was = main(x.was), now = main(x.scheme)
  const put = () => run(async () => { if (x.losses.length && (await ask({ title: 'Опубликовать?', text: `Обсуждений без своего шага станет: ${x.losses.length}. Сами обсуждения останутся.`, yes: 'Опубликовать' })) === null) return; await api('POST', `/schemes/versions/${id}`, { seen: x.seen }); await refresh(); toast(draft ? 'Схема опубликована, прежняя осталась в версиях' : `Вернули версию ${x.n}`); go(to) })
  const pane = (which: 'was' | 'now') => { const s = which === 'was' ? was : now; return <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-2xl border border-line">{s ? <SchemeView key={which} sheet={s} marks={which === 'now' ? x.marks : { ...Object.fromEntries(Object.entries(x.marks).filter(([, v]) => v === 'edit')), ...Object.fromEntries(x.gone.map((g: string) => [g, 'gone'])) }} /> : <Empty title="Схемы ещё не было" />}<Badge tone={which === 'was' ? 'plain' : 'good'} className="absolute top-3 left-3">{which === 'was' ? 'Было' : 'Стало'}</Badge></div> }
  return <><Head title={`${x.process}. ${x.title}`} badge={<Badge tone={draft ? 'warn' : live ? 'good' : 'plain'}>{{ draft: 'Черновик', live: 'Действует', old: `Версия ${x.n}`, no: 'Отклонён' }[x.status as string]}</Badge>} right={<>{!wide && <Seg label="Сравнение" value={side} set={setSide} items={[['was', 'Было'], ['now', 'Стало']]} />}{draft && (may || x.author === me.id) && <Button icon={X} busy={busy} onClick={() => run(async () => { if ((await ask({ title: 'Отклонить черновик?', text: 'Он останется в версиях.', yes: 'Отклонить', bad: true })) === null) return; await api('DELETE', `/schemes/versions/${id}`); await refresh(); go(to) })}>Отклонить</Button>}{may && x.words.length > 0 && <Button look="main" icon={draft ? Check : Undo2} busy={busy} onClick={put}>{draft ? 'Опубликовать' : 'Вернуть эту версию'}</Button>}</>} />
    <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3 px-4 pb-4 max-md:px-3"><div className="flex min-h-0 gap-3">{wide ? <>{pane('was')}{pane('now')}</> : pane(side)}</div><Card className="max-h-[32dvh] overflow-auto p-3.5"><p className="text-sm text-mute">{name(x.author)}, {when(x.at)}. {x.why}</p>{x.words.length ? <><b className="mt-1 block">{plural(x.words.length, 'отличие', 'отличия', 'отличий')} от действующей</b><ul className="mt-1 grid gap-1 pl-4 text-[15px]">{x.words.map((w: string) => <li key={w} className="list-disc">{w}</li>)}</ul></> : <p className="mt-1 font-semibold">От действующей не отличается</p>}{x.losses.length > 0 && <Note tone="warn" className="mt-2">Эти обсуждения останутся без своего шага: {x.losses.join('; ')}</Note>}</Card></div></>
}
/** Версии схемы: черновики сверху, любую прежнюю можно посмотреть и вернуть. */
export function Versions({ process, close }: { process: string; close: () => void }) {
  const d = useData<any[]>(`/schemes/${encodeURIComponent(process)}/versions`).data, me = useMe()!.me, name = useName()
  return <Modal open close={close} title={`Версии схемы ${process}`} text="Агент присылает черновик, действует только опубликованное." foot={can(me, 'schemes') && <PenpotFile done={close} />}>{!d ? <Loading rows={3} /> : !d.length ? <p className="text-mute">Схему ещё не меняли на платформе.</p> : <div className="grid gap-2">{d.map((x) => <a key={x.id} href={`#/draft/${x.id}`} onClick={close} className={cn('grid gap-0.5 rounded-xl border border-line px-3.5 py-2.5 text-ink no-underline hover:border-main', x.status === 'draft' && 'border-warn bg-warnbg/40')}><span className="flex items-center gap-2"><b>Версия {x.n}</b><Badge tone={x.status === 'live' ? 'good' : x.status === 'draft' ? 'warn' : 'plain'}>{{ draft: 'Черновик', live: 'Действует', old: 'Прежняя', no: 'Отклонён' }[x.status as string]}</Badge></span><span className="line-clamp-2 text-sm">{x.why}</span><small className="text-mute">{x.author === 'platform' ? 'до правок' : name(x.author)}, {when(x.at)}</small></a>)}</div>}</Modal>
}
/** Файл Penpot ничего не затирает: отличия станут черновиками. */
export function PenpotFile({ done }: { done?: () => void }) {
  const [busy, run] = useBusy(), me = useMe()!.me
  if (!can(me, 'schemes')) return null
  const send = (f: File) => run(async () => {
    const r = await fetch(`${base}/api/schemes/file`, { method: 'POST', body: f }), x = await r.json().catch(() => null)
    if (!r.ok) throw new Error(x?.error ?? 'Файл не загрузился')
    await refresh(); done?.()
    await ask({ title: x.drafts.length ? `Черновиков: ${x.drafts.length}` : 'Отличий нет', text: [x.drafts.map((q: any) => `${q.process}: ${plural(q.changes.length, 'отличие', 'отличия', 'отличий')}`).join('\n'), x.same.length && `Без изменений: ${x.same.join(', ')}`, x.warnings.length && `Не поняли, проверьте в Penpot: ${x.warnings.slice(0, 5).join('; ')}`, x.drafts.length && 'Ничего не затёрто: сравните и опубликуйте каждый. Они ждут в «Ждёт меня».'].filter(Boolean).join('\n\n'), yes: 'Понятно' })
  })
  return <label className={cn('inline-flex h-10 cursor-pointer items-center gap-2 rounded-[10px] border border-line bg-card px-3.5 text-[15px] font-semibold focus-within:shadow-[0_0_0_3px_var(--c-tint)] hover:bg-soft', busy && 'pointer-events-none opacity-60')}><Upload className="size-4" aria-hidden />{busy ? 'Читаем файл' : 'Загрузить .penpot'}<input type="file" accept=".penpot" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void send(f) }} /></label>
}
/** Текст шага или правила: сохраняется сразу, прежний остаётся в версиях. */
export function EditText({ process, item, close }: { process: string; item: { node?: string; rule?: string; title: string; text: string }; close: () => void }) {
  const [v, setV] = useState({ title: item.title, text: item.text }), [busy, run] = useBusy()
  return <Modal open close={close} title={item.rule ? `Правило ${item.rule}` : 'Текст шага'} text="Изменится сразу у всех. Прежний текст останется в версиях схемы." foot={<><Button onClick={close}>Отмена</Button><Button look="main" busy={busy} disabled={!v.title.trim()} onClick={() => run(async () => { await api('PATCH', `/schemes/${encodeURIComponent(process)}/text`, { ...(item.rule ? { rule: item.rule } : { node: item.node }), ...v }); await refresh(); close(); toast('Сохранено') })}>Сохранить</Button></>}><Field label="Название"><Input autoFocus value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field><Field label="Текст"><Textarea rows={4} value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })} /></Field></Modal>
}
export { ArrowLeftRight, History, Pencil }
