import { Fragment, type ReactNode } from 'react'
import { base, peek, useData } from '../lib/api'
import { type Atlas, isScreen, label, pic, useScreenMap } from '../lib/model'
import { Hover } from '../ui/kit'

/** Код в тексте сам становится ссылкой: №44, #44, №44-п2, П3-В1, К-123, Р-45, З-7, Б-3, С-9. Номер вещи без такого экрана остаётся текстом. */
const RE = /(https?:\/\/[^\s<>«»]+[^\s<>«».,;:!?)])|(?<![\p{L}\p{N}_/&])((?:№|#)(\d{1,4}[а-яa]?)(-п\d{1,3})?|([А-ЯA-Z]{1,3}\d{1,2})(-[А-ЯA-Z]\d{1,2}|(?:\.\d{1,2}){1,2})?|([КРЗБСТ])-(\d{1,6}))(?![\p{L}\p{N}_])/giu
const TO: Record<string, string> = { К: 'note', Р: 'edition', З: 'fix', Б: 'block', Т: 'topic', С: 'step' }
export function Rich({ text }: { text: string }) {
  const map = useScreenMap(), a = useData<Atlas>('/atlas').data, out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(RE)) {
    const [all, url, code, no, point, proc, tail, kind, num] = m, id = no?.toLowerCase().replace('a', 'а')
    let el: ReactNode = null
    if (url) { const own = url.startsWith(`${location.origin}${base}/#/`); el = <a href={own ? url.slice(location.origin.length + base.length + 1) : url} {...(own ? {} : { target: '_blank', rel: 'noopener noreferrer' })} className="break-all text-main2 underline">{url.replace(/^https?:\/\//, '').slice(0, 60)}</a> }
    else if (id && map.has(id)) el = <ScreenLink id={id} text={code} point={point} />
    else if (proc && code === code.toUpperCase() && a?.processes.some((p) => p.id === proc) && (!tail || tail.startsWith('.') || a.processes.find((p) => p.id === proc)!.notes.some((n) => n.code === code))) el = <a className="font-semibold text-main2 no-underline hover:underline" href={`#/p/${encodeURIComponent(proc)}${tail ? `/rules?code=${encodeURIComponent(code)}` : ''}`}>{code}</a>
    else if (kind && TO[kind]) el = <a className="font-semibold text-main2 no-underline hover:underline" href={`#/code/${encodeURIComponent(`${kind}-${num}`)}`}>{code}</a>
    if (!el) continue
    out.push(text.slice(last, m.index), el)
    last = m.index + all.length
  }
  out.push(text.slice(last))
  return <>{out.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>
}
/** Номер экрана с картинкой при наведении. */
export function ScreenLink({ id, text, point, className }: { id: string; text?: ReactNode; point?: string; className?: string }) {
  const s = useScreenMap().get(id), sha = s?.cover ?? s?.phone_sha, a = <a href={`#/s/${encodeURIComponent(id)}${point ? `?point=${point.slice(2)}` : ''}`} className={className ?? 'font-semibold text-main2 no-underline hover:underline'}>{text ?? label(s, id)}</a>
  if (!s || !isScreen(id)) return a
  return <Hover card={<div className="w-48">{sha ? <div className="h-64 overflow-hidden bg-stage"><img src={pic(sha)} alt="" className="w-full" /></div> : <div className="grid h-24 place-items-center bg-stage text-sm text-mute">Картинки ещё нет</div>}<p className="p-2.5 text-[13px] font-semibold text-ink">{label(s)}</p></div>}>{a}</Hover>
}
