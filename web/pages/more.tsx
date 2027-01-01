import { BellRing, KeyRound, LogIn, Palette as PaletteIcon, Smartphone } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, ApiError, base, get, refresh, useData } from '../lib/api'
import { label, pic, useMe, useScreens, useTheme } from '../lib/model'
import { go, query, useRoute } from '../lib/router'
import { cn, useKeep, useMedia, useTitle } from '../lib/util'
import { attempt, Button, Card, Check2, Empty, Face, Field, H3, Input, Loading, Logo, Note, Seg, toast, useBusy } from '../ui/kit'
import { Panel } from '../app/panel'
import { Body, Head, themes } from '../app/shell'
import { Stage, useMarkShown } from '../app/stage'
import { Grip } from './process'
import { Side } from '../ui/kit'
import { FileText } from 'lucide-react'
import { IconButton } from '../ui/kit'

/** Всё приложение: прототип целиком, справа карточка открытого экрана. */
export function Whole({ screen }: { screen?: string }) {
  const info = useData<any>('/app').data, { q } = useRoute(), wide = useMedia('(min-width: 1024px)'), [w, setW] = useKeep('panel.w', 390), [full, setFull] = useState(false), [shut, setShut] = useKeep('panel.app.shut', true), [sheet, setSheet] = useState(false), [state, setState] = useState(q.get('state') ?? '')
  const first = info?.screens.find((s: any) => s.piece)?.id, start = info && !info.screens.length ? '' : (screen ?? (() => { try { return sessionStorage.getItem('v2.app') } catch { return null } })() ?? '5'), cur = info?.screens.some((s: any) => s.id === start) ? start : (first ?? '')
  useTitle('Всё приложение')
  useEffect(() => { if (cur) try { sessionStorage.setItem('v2.app', cur) } catch {} }, [cur])
  const shown = useMarkShown(() => { if (!wide) setSheet(false) })
  useEffect(() => { if (q.get('panel') || q.get('note') || q.get('point') || q.get('edit')) { setShut(false); if (!wide && !shown()) setSheet(true) } }, [q])
  if (!info) return <Loading />
  const open = (id: string) => { const p = q.get('panel'); go(`/app/${encodeURIComponent(id)}${p ? `?panel=${p}` : ''}`) }, card = cur ? <Panel key={cur} id={cur} order={info.screens.map((s: any) => s.id)} move={open} close={() => { wide ? setShut(true) : setSheet(false); query({ panel: null, note: null, point: null }) }} /> : null
  return <>{!full && <Head title="Всё приложение" right={cur && <Button size="sm" icon={FileText} onClick={() => (wide ? setShut(!shut) : setSheet(true))}>{wide && !shut ? 'Скрыть ТЗ' : 'ТЗ экрана'}</Button>} />}<div className="flex min-h-0 flex-1 border-t border-line"><div className="min-w-0 flex-1"><Stage at={{ id: cur, state }} onAt={(x) => { setState(x.state); if (x.id !== cur) open(x.id) }} full={full} setFull={setFull} note={Number(q.get('note')) || null} force={Number(q.get('build')) || null} /></div>{wide && !shut && !full && card && <><Grip w={w} set={setW} /><div className="shrink-0 border-l border-line" style={{ width: w }}>{card}</div></>}</div>{!wide && card && <Side open={sheet} close={() => { setSheet(false); query({ panel: null, note: null, point: null, edit: null }) }} side="bottom" label="ТЗ экрана" className="h-[82dvh]">{card}</Side>}</>
}
/** UI kit: живая страница и правила оформления. */
export function Kit() {
  const s = useData<any>(`/screens/ui-kit`), cur = s.data?.proposal ?? s.data?.actual, [what, setWhat] = useState<'page' | 'rules'>('rules')
  useTitle('UI kit')
  if (s.error) return <><Head title="UI kit" /><Body><Empty icon={PaletteIcon} title="Карточки UI kit нет" text="Её создаёт агент вместе с первым прототипом." /></Body></>
  if (!s.data) return <Loading />
  return <><Head title="UI kit"><Seg label="Вид" value={what} set={setWhat} items={[['rules', 'Правила и обсуждение'], cur?.page_sha && ['page', 'Живая страница']]} /></Head><div className="min-h-0 flex-1 border-t border-line">{what === 'page' && cur?.page_sha ? <iframe title="UI kit" src={pic(cur.page_sha)} className="size-full border-0 bg-white" /> : <div className="mx-auto h-full max-w-2xl"><Panel id="ui-kit" order={[]} move={() => {}} /></div>}</div></>
}
export function Code({ code }: { code: string }) {
  const [bad, setBad] = useState<string | null>(null)
  useEffect(() => { get(`/codes/${encodeURIComponent(code)}`).then((r) => go(r.to, true), (e) => setBad(e.message)) }, [code])
  return bad ? <><Head title={code} /><Body><Empty title="Такой записи нет" text={bad} /></Body></> : <Loading />
}

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
export function Profile() {
  const me = useMe()!.me, [theme, setTheme] = useTheme(), d = useData<any>('/push').data, [sub, setSub] = useState<PushSubscription | null | undefined>(undefined), [busy, run] = useBusy(), may = 'serviceWorker' in navigator && 'PushManager' in window && isSecureContext
  useTitle('Профиль')
  useEffect(() => { if (may) navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription() ?? null).then((s) => setSub(s ?? null), () => setSub(null)) }, [])
  const on = () => run(async () => { if ((await Notification.requestPermission()) !== 'granted') throw new Error('Браузер запретил уведомления. Разрешите их в настройках сайта'); const r = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; const s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(d.key) }); await api('POST', '/push', { sub: s.toJSON(), label: `${/iPhone|iPad|Android|Mac|Windows|Linux/.exec(navigator.userAgent)?.[0] ?? 'Устройство'}` }); setSub(s); await refresh(/^\/push/); toast('Уведомления включены на этом устройстве') })
  const off = () => run(async () => { await api('DELETE', '/push', { endpoint: sub!.endpoint }); await sub!.unsubscribe(); setSub(null); await refresh(/^\/push/) })
  const groups = d ? [...Map.groupBy(d.types as any[], (t) => t.group)] : []
  return <><Head title="Профиль и уведомления" /><Body className="max-w-3xl"><div className="grid gap-4"><Card className="flex items-center gap-3.5 p-4"><Face who={me} size={52} /><div><b className="text-lg">{me.name}</b><p className="text-mute">{me.role}, логин {me.id}</p></div></Card><AgentName /><Card className="grid gap-3 p-4"><H3>Оформление</H3><Seg label="Тема" value={theme} set={setTheme} items={(Object.keys(themes) as (keyof typeof themes)[]).map((k) => { const I = themes[k][1]; return [k, <><I aria-hidden />{themes[k][0]}</>] as [typeof k, any] })} /></Card>
    <Card className="grid gap-3 p-4"><H3 className="flex items-center gap-2"><BellRing className="size-4" />Уведомления</H3>{!may ? <Note>Этот браузер уведомления не показывает. На iPhone сначала добавьте сайт на экран «Домой» и откройте его оттуда.</Note> : <div className="flex flex-wrap gap-2">{sub ? <><Button icon={Smartphone} busy={busy} onClick={off}>Выключить на этом устройстве</Button><Button onClick={() => attempt(async () => { const r = await api('POST', '/push/test', {}); toast(r.ok ? 'Отправили пробное' : 'Не дошло, попробуйте включить заново') })}>Проверить</Button></> : <Button look="main" icon={BellRing} busy={busy || !d} onClick={on}>Включить на этом устройстве</Button>}</div>}{d?.devices.length > 0 && <p className="text-sm text-mute">Устройств: {d.devices.length}</p>}
      {groups.map(([g, l]) => <div key={g} className="grid gap-1.5"><b className="text-sm">{g}</b>{l.map((t: any) => <div key={t.id} className="grid"><Check2 on={t.on} set={(v) => attempt(async () => { await api('PUT', '/push', { types: { [t.id]: v } }); await refresh(/^\/push/) })} label={t.label} /><small className="pl-7 text-mute">{t.hint}</small></div>)}</div>)}</Card></div></Body></>
}
/** Подпись своего агента: её видят все, в обсуждениях и правках. */
function AgentName() {
  const m = useMe()!, now = m.users.find((u) => u.id === `agent-${m.me.id}`)?.name, [v, setV] = useState<string | null>(null), [busy, run] = useBusy(), text = v ?? now ?? ''
  if (!now) return null
  return <Card className="p-4"><form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('PATCH', '/me/agent', { name: text.trim() }); await refresh(); setV(null); toast('Имя агента сохранено') }) }}><Field label="Как подписан мой агент" hint="Видят все: в обсуждениях, правках и истории. Прежние записи тоже поменяются"><Input value={text} maxLength={40} onChange={(e) => setV(e.target.value)} /></Field><Button type="submit" look="main" className="justify-self-start" busy={busy} disabled={!text.trim() || text.trim() === now}>Сохранить</Button></form></Card>
}
export function Login({ done }: { done: () => void }) {
  const [v, setV] = useState({ login: '', password: '' }), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), box = useRef<HTMLInputElement>(null)
  useTitle('Вход')
  return <main className="grid h-full place-items-center overflow-auto bg-side p-4"><Card className="w-full max-w-sm p-7"><Logo className="justify-center" /><h1 className="mt-5 mb-4 text-center text-xl font-bold">Вход</h1><form className="grid gap-3.5" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setBad(''); try { await api('POST', '/login', v); done() } catch (x) { setBad((x as ApiError).message); box.current?.select() } finally { setBusy(false) } }}><Field label="Логин"><Input autoFocus autoComplete="username" autoCapitalize="none" value={v.login} onChange={(e) => setV({ ...v, login: e.target.value })} required /></Field><Field label="Пароль" error={bad}><Input ref={box} type="password" autoComplete="current-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} required /></Field><Button type="submit" look="main" size="lg" icon={LogIn} busy={busy}>Войти</Button></form><p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[13px] text-mute"><KeyRound className="size-3.5" aria-hidden />Забыли пароль: напишите архитектору проекта</p></Card></main>
}
export function NoProject({ list }: { list: any[] }) { return <main className="grid h-full place-items-center p-6"><Empty title="Этот проект вам не открыт" text={list.length ? 'Вас пригласили в другие проекты:' : 'Попросите архитектора пригласить вас.'}>{list.map((p) => <a key={p.id} href={p.id === 'main' ? '/' : `/p/${p.id}/`} className="rounded-xl border border-line px-4 py-2 font-semibold text-main2 no-underline">{p.title}</a>)}<Button onClick={() => attempt(async () => { await fetch(`${base}/api/logout`, { method: 'POST' }); location.href = '/' })}>Выйти</Button></Empty></main> }
export { cn, label, useScreens }
