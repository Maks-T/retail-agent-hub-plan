import { ArrowUp, Bot, Eraser, MessageSquare, Settings, Sparkles, Square, X, Zap } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { api, base, refresh, useData } from '../lib/api'
import { can, label, useMe, useScreenMap } from '../lib/model'
import { go, query, useRoute } from '../lib/router'
import { cn, copy, useKeep, usePhone } from '../lib/util'
import { attempt, Button, IconButton, Note, toast } from '../ui/kit'
import { prepare } from './talk'
import { Rich } from './rich'

let show: (q?: string) => void = () => {}
/** Открыть помощника из другого места, можно сразу с вопросом. */
export const askAssistant = (q?: string) => show(q)
type Msg = { id: number | string; role: 'user' | 'assistant'; text: string; about?: { label?: string; read?: string[] } | null; provider?: string | null; bad?: boolean }

/** Ссылки в ответе: [статья:3] ведёт в базу знаний, коды превращает Rich. */
const Answer = ({ text }: { text: string }) => { const arts = useData<any>('/articles').data?.list ?? []; return <>{text.split(/(\[статья:\s*\d+\])/g).map((x, i) => { const id = Number(x.match(/^\[статья:\s*(\d+)\]$/)?.[1]), a = id && arts.find((q: any) => q.id === id); return a ? <a key={i} href={`#/base/${a.id}`} className="mx-0.5 inline-flex rounded-full bg-tint px-2 text-[13px] font-semibold text-main2 no-underline">{a.title}</a> : id ? null : <Fragment key={i}><Rich text={x.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#+\s*/gm, '')} /></Fragment> })}</> }

/** Что помощник прочитал перед ответом. Чего здесь нет, того он не проверял. */
function Read({ list, live }: { list: string[]; live: boolean }) {
  const [all, setAll] = useState(false), show = all || list.length < 7 ? list : list.slice(0, 5)
  return <p className="max-w-[92%] px-1 text-[13px] text-mute">{live ? 'Читает' : 'Прочитал'}: {show.map((x, i) => <Fragment key={x}>{i > 0 && ', '}<Rich text={x} /></Fragment>)}{show.length < list.length && <> <button type="button" className="font-semibold text-main2" onClick={() => setAll(true)}>и ещё {list.length - show.length}</button></>}</p>
}
export function Assistant() {
  const [open, setOpen] = useKeep('assistant.open', false), [text, setText] = useState(''), [live, setLive] = useState<{ q: string; a: string; read?: string[] } | null>(null), [bad, setBad] = useState<{ text: string; code?: string; q: string } | null>(null), d = useData<any>(open ? '/assistant' : null).data, stop = useRef<AbortController | null>(null), list = useRef<HTMLDivElement>(null), stick = useRef(true), area = useRef<HTMLTextAreaElement>(null)
  const { parts, path } = useRoute(), me = useMe()?.me, map = useScreenMap(), phone = usePhone(), process = parts[0] === 'p' ? parts[1] : undefined, screen = parts[0] === 'p' ? parts[3] : parts[0] === 'app' ? parts[1] : undefined
  const here = screen && map.has(screen) ? label(map.get(screen)) : process ? `Процесс ${process}` : null
  show = (q) => { setOpen(true); if (q) setText(q); setTimeout(() => area.current?.focus(), 80) }
  // страница не прыгает: едем вниз, только если человек и так внизу
  useEffect(() => { const el = list.current; if (el && stick.current) el.scrollTop = el.scrollHeight }, [d, live, bad, open])
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && (e.target as Element)?.closest?.('[data-assistant]')) setOpen(false) }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [open])
  const send = async (q: string, data = true) => {
    if (!q.trim() || live) return
    setText(''); setBad(null); stick.current = true; setLive({ q, a: '' }); stop.current = new AbortController(); let out = '', read: string[] = []
    try {
      const r = await fetch(`${base}/api/assistant`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: q, data, about: { process, screen } }), signal: stop.current.signal })
      if (!r.headers.get('content-type')?.includes('event-stream')) { const e = await r.json().catch(() => null); setBad({ text: e?.error ?? 'Не получилось. Попробуйте ещё раз', code: e?.code, q }); setLive(null); return }
      const rd = r.body!.pipeThrough(new TextDecoderStream()).getReader(); let buf = '', fail = ''
      for (;;) { const { done, value } = await rd.read(); if (done) break; buf += value; for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const e = JSON.parse(buf.slice(6, i)); buf = buf.slice(i + 2); if (e.again) out = ''; if (e.text) out += e.text; if (e.reading) read = e.reading; if (e.error) fail = e.error; setLive({ q, a: out, read }) } }
      if (fail) setBad({ text: fail, q })
      await refresh(/^\/assistant/)
    } catch (e: any) { if (e.name !== 'AbortError') setBad({ text: 'Нет связи. Проверьте интернет и повторите', q }) } finally { setLive(null) }
  }
  if (!me) return null
  const ask = ['Что ждёт меня и с чего начать?', ...(here ? [`Объясни простыми словами: ${here}`, 'Какие вопросы здесь ещё не решены?'] : ['Как здесь всё устроено?']), ...(can(me, 'fix') && screen ? ['Помоги сформулировать правку этого экрана для агента'] : screen ? ['Помоги написать замечание к этому экрану'] : [])]
  const all: Msg[] = [...(d?.list ?? []), ...(live ? [{ id: 'q', role: 'user' as const, text: live.q }, { id: 'a', role: 'assistant' as const, text: live.a, about: { read: live.read } }] : [])]
  return <>{open && <section data-assistant aria-label="Помощник" className="fixed right-4 bottom-4 z-[55] flex h-[min(640px,calc(100dvh-32px))] w-[400px] animate-up flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-three max-md:inset-x-2 max-md:bottom-2 max-md:h-[78dvh] max-md:w-auto">
      <header className="flex items-center gap-2.5 border-b border-line px-3.5 py-2.5"><span className="grid size-8 place-items-center rounded-full bg-(image:--brand) text-white"><Sparkles className="size-4" aria-hidden /></span><div className="min-w-0 flex-1 leading-tight"><b className="block">Помощник</b><small className="block truncate text-mute">{here ? `Смотрит: ${here}` : 'Объясняет и готовит черновики'}</small></div>{can(me, 'keys') && <IconButton label="Провайдеры" icon={Settings} onClick={() => go('/settings')} />}{d?.list.length > 0 && <IconButton label="Забыть разговор" icon={Eraser} onClick={() => attempt(async () => { await api('DELETE', '/assistant'); await refresh(/^\/assistant/) })} />}<IconButton label="Закрыть помощника" icon={X} onClick={() => setOpen(false)} /></header>
      <div ref={list} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }} className="grid flex-1 content-start gap-3.5 overflow-auto p-3.5" aria-live="polite">
        {d && !d.ready && <Note tone="warn">{d.may ? <>Помощник ещё не подключён. <a href="#/settings" className="font-semibold text-inherit">Добавить провайдера</a></> : d.off ? 'Сервис ИИ остановлен.' : 'Помощник ещё не подключён: это делает архитектор.'}</Note>}
        {!all.length && <div className="grid gap-2"><p className="text-mute">Спросите о процессе, экране или о самой платформе. Решений я не принимаю: готовлю текст, а кнопку нажимаете вы. Разговор видите только вы.</p></div>}
        {all.map((m) => <div key={m.id} className={cn('grid gap-1', m.role === 'user' ? 'justify-items-end' : 'justify-items-start')}><div className={cn('max-w-[92%] rounded-2xl px-3.5 py-2.5 text-[15px] break-words whitespace-pre-wrap', m.role === 'user' ? 'rounded-br-md bg-on' : 'rounded-bl-md bg-soft')}>{m.text ? m.role === 'user' ? m.text : <Answer text={m.text} /> : <span className="flex gap-1 py-1.5" role="status" aria-label="Думает">{[0, 1, 2].map((i) => <i key={i} className="size-1.5 animate-pulse rounded-full bg-mute" style={{ animationDelay: `${i * .2}s` }} />)}</span>}</div>
          {m.role === 'assistant' && !!m.about?.read?.length && <Read list={m.about.read} live={!m.text} />}
          {m.role === 'assistant' && m.id !== 'a' && <div className="flex flex-wrap gap-1">{screen && <Button size="sm" look="ghost" icon={MessageSquare} onClick={() => { prepare(`s${screen}`, m.text); query({ panel: 'talk' }); if (phone) setOpen(false); toast('Текст в поле замечания: поправьте и отправьте') }}>В замечание</Button>}{can(me, 'fix') && screen && <Button size="sm" look="ghost" icon={Zap} onClick={() => { prepare(`fix${screen}`, m.text); prepare(`task${screen}`, m.text); toast('Текст ждёт в «Быстрой правке» и в «Задании агенту»') }}>В правку</Button>}<Button size="sm" look="ghost" onClick={() => { void copy(m.text); toast('Скопировано') }}>Скопировать</Button>{m.provider && can(me, 'keys') && <small className="self-center text-mute">{m.provider}</small>}</div>}</div>)}
        {bad && <Note tone="bad"><p>{bad.text}</p><div className="mt-2 flex gap-2"><Button size="sm" onClick={() => void send(bad.q)}>Повторить</Button>{bad.code === 'no_data' && <Button size="sm" onClick={() => void send(bad.q, false)}>Спросить без данных проекта</Button>}</div></Note>}
      </div>
      <div className="border-t border-line p-3">{!live && d?.ready && <div className="noscroll mb-2 flex gap-1.5 overflow-x-auto">{ask.map((q) => <button key={q} type="button" onClick={() => void send(q)} className="shrink-0 rounded-full border border-line px-3 py-1 text-[13px] hover:border-main">{q}</button>)}</div>}<form className="flex items-end gap-2 rounded-2xl border border-field p-1.5 pl-3 focus-within:border-main" onSubmit={(e) => { e.preventDefault(); void send(text) }}><textarea ref={area} value={text} rows={Math.min(5, text.split('\n').length + Math.floor(text.length / 46))} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !phone) { e.preventDefault(); void send(text) } }} placeholder="Спросите помощника" aria-label="Вопрос помощнику" disabled={d && !d.ready} className="max-h-36 min-h-8 flex-1 resize-none bg-transparent py-1 outline-none" />{live ? <IconButton label="Остановить" icon={Square} look="soft" onClick={() => stop.current?.abort()} /> : <IconButton label="Отправить" icon={ArrowUp} look="main" type="submit" disabled={!text.trim() || (d && !d.ready)} />}</form></div>
    </section>}</>
}
export { Bot }
