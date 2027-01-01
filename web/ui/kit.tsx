import { Menu as BMenu } from '@base-ui/react/menu'
import { Dialog as BDialog } from '@base-ui/react/dialog'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Tooltip } from '@base-ui/react/tooltip'
import { Switch as BSwitch } from '@base-ui/react/switch'
import { Checkbox as BCheckbox } from '@base-ui/react/checkbox'
import { Toast } from '@base-ui/react/toast'
import { PreviewCard } from '@base-ui/react/preview-card'
import { cva, type VariantProps } from 'class-variance-authority'
import { AlertCircle, Check, ChevronDown, CircleHelp, Inbox, LoaderCircle, type LucideIcon, X } from 'lucide-react'
import { cloneElement, type ComponentProps, createContext, type ReactNode, useContext, useId, useRef, useState } from 'react'
import { base } from '../lib/api'
import { cn } from '../lib/util'

/** Компоненты платформы в духе shadcn/ui поверх Base UI. Цвета и скругления свои, из app.css. */
const button = cva('inline-flex shrink-0 select-none items-center justify-center gap-2 rounded-[10px] border text-sm font-semibold whitespace-nowrap transition-[background,border,box-shadow,transform] duration-150 active:scale-[.985] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0', {
  variants: {
    look: { plain: 'border-line bg-card hover:bg-soft', main: 'border-transparent bg-main text-white hover:bg-[color-mix(in_srgb,var(--c-main)_86%,black)]', soft: 'border-transparent bg-soft hover:bg-line', tint: 'border-transparent bg-tint text-main2 hover:bg-on', bad: 'border-line bg-card text-bad hover:bg-badbg', ghost: 'border-transparent hover:bg-soft' },
    size: { md: 'h-10 px-4', sm: 'h-8 px-3 text-[13px]', lg: 'h-11 px-5', icon: 'size-10', icons: 'size-8' },
  }, defaultVariants: { look: 'plain', size: 'md' },
})
type Look = VariantProps<typeof button>
export function Button({ look, size, icon: I, busy, className, children, ...p }: ComponentProps<'button'> & Look & { icon?: LucideIcon; busy?: boolean }) {
  return <button type="button" className={cn(button({ look, size }), className)} disabled={busy || p.disabled} aria-busy={busy || undefined} {...p}>{busy ? <LoaderCircle className="animate-spin1" /> : I && <I aria-hidden />}{children}</button>
}
export function LinkButton({ look, size, icon: I, className, children, ...p }: ComponentProps<'a'> & Look & { icon?: LucideIcon }) {
  return <a className={cn(button({ look, size }), className)} {...p}>{I && <I aria-hidden />}{children}</a>
}
/** Подсказка при наведении. Подпись для читалок уже есть на самой кнопке. */
export function Tip({ text, keys, side = 'top', children }: { text: ReactNode; keys?: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: React.ReactElement<any> }) {
  return <Tooltip.Root><Tooltip.Trigger render={children} /><Tooltip.Portal><Tooltip.Positioner side={side} sideOffset={7} className="z-[90]"><Tooltip.Popup className="flex max-w-64 items-center gap-2 rounded-lg bg-[#0b1930] px-2.5 py-1.5 text-[13px] text-white shadow-two animate-in dark:bg-[#eaf0fa] dark:text-[#0b1930]">{text}{keys && <kbd className="rounded bg-white/15 px-1.5 text-[11px] dark:bg-black/10">{keys}</kbd>}</Tooltip.Popup></Tooltip.Positioner></Tooltip.Portal></Tooltip.Root>
}
/** Логотип: знак и надпись. small: только знак. */
export function Logo({ small, className }: { small?: boolean; className?: string }) {
  return <span className={cn('flex items-center gap-2.5', className)}><img src="/mark.png?v=2" alt={small ? 'Vistegra' : ''} className={cn('w-auto', small ? 'h-7' : 'h-9')} />{!small && <span className="grid gap-1.5"><img src="/wordmark.png" alt="Vistegra" className="wordmark h-4 w-auto" /><small className="text-[11.5px] leading-none font-medium whitespace-nowrap text-mute">Discussion Platform</small></span>}</span>
}
/** Кнопка из одной иконки: подпись и подсказка обязательны. */
export function IconButton({ label, icon: I, keys, side, on, look = 'ghost', size = 'icons', className, ...p }: Omit<ComponentProps<'button'>, 'children'> & Look & { label: string; icon: LucideIcon; keys?: string; side?: 'top' | 'right' | 'bottom' | 'left'; on?: boolean }) {
  return <Tip text={label} keys={keys} side={side}><button type="button" aria-label={label} aria-pressed={on} className={cn(button({ look, size }), 'px-0', on && 'bg-on text-main2 hover:bg-on', className)} {...p}><I aria-hidden /></button></Tip>
}
const badge = cva('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap [&_svg]:size-3', { variants: { tone: { plain: 'bg-soft text-ink', main: 'bg-tint text-main2', good: 'bg-goodbg text-good', warn: 'bg-warnbg text-warn', bad: 'bg-badbg text-bad', solid: 'bg-main text-white min-w-5.5 justify-center', grey: 'bg-line text-ink min-w-5.5 justify-center' } }, defaultVariants: { tone: 'plain' } })
export const Badge = ({ tone, className, ...p }: ComponentProps<'span'> & VariantProps<typeof badge>) => <span className={cn(badge({ tone }), className)} {...p} />
export const Card = ({ className, ...p }: ComponentProps<'div'>) => <div className={cn('rounded-2xl border border-line bg-card shadow-one', className)} {...p} />
export const Skeleton = ({ className }: { className?: string }) => <div className={cn('animate-pulse rounded-lg bg-soft', className)} />
export const Loading = ({ rows = 5 }: { rows?: number }) => <div className="grid gap-3 p-4" role="status" aria-label="Загружаем">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>
export const Note = ({ tone = 'main', icon: I, className, children }: { tone?: 'main' | 'warn' | 'bad' | 'good'; icon?: LucideIcon; className?: string; children: ReactNode }) => <div role={tone === 'bad' ? 'alert' : undefined} className={cn('flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-sm', { main: 'bg-tint text-main2', warn: 'bg-warnbg text-warn', bad: 'bg-badbg text-bad', good: 'bg-goodbg text-good' }[tone], className)}>{I && <I className="mt-0.5 size-4 shrink-0" aria-hidden />}<div className="min-w-0 flex-1">{children}</div></div>
export const Oops = ({ error, retry }: { error: Error; retry?: () => void }) => <div className="grid place-items-center gap-3 p-10 text-center"><AlertCircle className="size-8 text-bad" aria-hidden /><p className="max-w-96">{error.message}</p>{retry && <Button onClick={retry}>Повторить</Button>}</div>
export const Empty = ({ icon: I = Inbox, title, text, children }: { icon?: LucideIcon; title: string; text?: ReactNode; children?: ReactNode }) => <div className="grid justify-items-center gap-2 px-6 py-14 text-center"><span className="grid size-12 place-items-center rounded-2xl bg-soft text-mute"><I className="size-6" aria-hidden /></span><b className="text-[17px]">{title}</b>{text && <p className="max-w-md text-mute">{text}</p>}{children && <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>}</div>

/** Переключатель видов: как Tabs в shadcn. */
export function Seg<T extends string>({ value, set, items, label, className, small }: { value: T; set: (v: T) => void; items: ([T, ReactNode, (number | null)?] | false | null | undefined)[]; label: string; className?: string; small?: boolean }) {
  return <div role="group" aria-label={label} className={cn('noscroll inline-flex max-w-full shrink-0 overflow-x-auto rounded-[11px] bg-soft p-[3px]', className)}>{items.filter((x): x is [T, ReactNode, (number | null)?] => !!x).map(([id, text, n]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => set(id)} className={cn('flex shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-[background,color] [&_svg]:size-4', small ? 'h-7 text-[13px]' : 'h-8.5', value === id ? 'bg-card text-main2 shadow-[0_1px_3px_rgb(11_25_48/.16)] dark:bg-line' : 'hover:text-main2')}>{text}{n ? <span className="text-xs text-mute">{n}</span> : null}</button>)}</div>
}

// ---------- поля
export const field = 'w-full rounded-[10px] border border-field bg-card px-3 py-2 text-[15px] outline-none transition-[border,box-shadow] placeholder:text-mute/80 focus:border-main focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--c-main)_18%,transparent)] disabled:opacity-60'
export const Input = ({ className, ...p }: ComponentProps<'input'>) => <input className={cn(field, 'h-10', className)} {...p} />
export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => <textarea className={cn(field, 'min-h-20 resize-y', className)} {...p} />
export const Select = ({ className, children, ...p }: ComponentProps<'select'>) => <span className={cn('relative inline-flex w-full', className)}><select className={cn(field, 'h-10 appearance-none pr-9')} {...p}>{children}</select><ChevronDown className="pointer-events-none absolute top-3 right-2.5 size-4 text-mute" aria-hidden /></span>
const Label = createContext<string | undefined>(undefined)
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: React.ReactElement<any> }) {
  const id = useId()
  return <div className="grid gap-1.5"><label htmlFor={id} className="text-sm font-semibold">{label}</label><Label.Provider value={id}>{cloneElement(children, { id, 'aria-describedby': hint || error ? `${id}-h` : undefined, 'aria-invalid': error ? true : undefined })}</Label.Provider>{(error || hint) && <p id={`${id}-h`} className={cn('text-[13px]', error ? 'text-bad' : 'text-mute')}>{error || hint}</p>}</div>
}
export const useLabel = () => useContext(Label)
export function Switch({ on, set, label, disabled, hide }: { on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean; hide?: boolean }) {
  return <label className={cn('inline-flex items-center gap-2 text-sm', disabled ? 'opacity-50' : 'cursor-pointer')}><BSwitch.Root checked={on} onCheckedChange={set} disabled={disabled} aria-label={label} className="relative h-6 w-10 shrink-0 cursor-pointer rounded-full bg-field transition-colors data-checked:bg-main"><BSwitch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-checked:translate-x-[18px]" /></BSwitch.Root>{!hide && label}</label>
}
export function Check2({ on, set, label, disabled, hide, title }: { on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean; hide?: boolean; title?: string }) {
  return <label title={title} className={cn('inline-flex items-center gap-2 text-sm', disabled ? 'opacity-45' : 'cursor-pointer')}><BCheckbox.Root checked={on} onCheckedChange={set} disabled={disabled} aria-label={label} className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-md border border-field bg-card data-checked:border-main data-checked:bg-main"><BCheckbox.Indicator className="text-white"><Check className="size-3.5" strokeWidth={3} /></BCheckbox.Indicator></BCheckbox.Root>{!hide && label}</label>
}

// ---------- меню, окна
export type Item = { label: ReactNode; icon?: LucideIcon; act?: () => void; href?: string; bad?: boolean; off?: string | boolean; on?: boolean; line?: boolean } | null | false | undefined
export function Dropdown({ trigger, items, align = 'end', side = 'bottom', head }: { trigger: React.ReactElement<any>; items: Item[]; align?: 'start' | 'center' | 'end'; side?: 'top' | 'bottom' | 'right'; head?: ReactNode }) {
  const row = 'flex w-full min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none data-highlighted:bg-soft data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0'
  return <BMenu.Root><BMenu.Trigger render={trigger} /><BMenu.Portal><BMenu.Positioner side={side} align={align} sideOffset={6} className="z-[80] outline-none"><BMenu.Popup className="max-h-[70vh] min-w-52 max-w-80 overflow-auto rounded-xl border border-line bg-card p-1.5 text-ink shadow-two outline-none animate-in">{head}{items.map((x, i) => x && (x.line ? <div key={i} className="mx-1 my-1.5 h-px bg-line" /> : x.href ? <BMenu.LinkItem key={i} href={x.href} closeOnClick className={row}>{x.icon && <x.icon aria-hidden />}<span className="min-w-0 flex-1">{x.label}</span></BMenu.LinkItem> : <BMenu.Item key={i} disabled={!!x.off} onClick={x.act} className={cn(row, x.bad && 'text-bad')}>{x.icon && <x.icon aria-hidden />}<span className="min-w-0 flex-1">{x.label}{typeof x.off === 'string' && <small className="block text-mute">{x.off}</small>}</span>{x.on && <Check aria-hidden />}</BMenu.Item>))}</BMenu.Popup></BMenu.Positioner></BMenu.Portal></BMenu.Root>
}
export function Modal({ open, close, title, text, children, foot, wide }: { open: boolean; close: () => void; title: ReactNode; text?: ReactNode; children?: ReactNode; foot?: ReactNode; wide?: boolean }) {
  return <BDialog.Root open={open} onOpenChange={(o) => !o && close()}><BDialog.Portal><BDialog.Backdrop className="fixed inset-0 z-[60] bg-[#0b1930]/45 animate-in" /><BDialog.Popup className={cn('fixed z-[61] flex max-h-[calc(100dvh-24px)] flex-col rounded-2xl border border-line bg-card text-ink shadow-three outline-none animate-up max-md:inset-x-2 max-md:bottom-2 md:top-1/2 md:left-1/2 md:-translate-1/2', wide ? 'md:w-[min(880px,calc(100vw-48px))]' : 'md:w-[min(520px,calc(100vw-48px))]')}>
    <div className="flex items-start gap-3 px-5 pt-4 pb-2"><div className="min-w-0 flex-1"><BDialog.Title className="text-lg font-bold">{title}</BDialog.Title>{text && <BDialog.Description className="mt-0.5 text-sm text-mute">{text}</BDialog.Description>}</div><BDialog.Close render={<IconButton label="Закрыть" icon={X} />} /></div>
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-auto px-5 py-2">{children}</div>{foot && <div className="flex flex-wrap justify-end gap-2 px-5 pt-3 pb-4">{foot}</div>}{!foot && <div className="h-3" />}
  </BDialog.Popup></BDialog.Portal></BDialog.Root>
}
/** Боковое окно: меню на телефоне и карточка экрана поверх страницы. */
export function Side({ open, close, side = 'left', label, children, className }: { open: boolean; close: () => void; side?: 'left' | 'bottom' | 'right'; label: string; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  return <BDialog.Root open={open} onOpenChange={(o) => !o && close()}><BDialog.Portal><BDialog.Backdrop className="fixed inset-0 z-[50] bg-[#0b1930]/45 animate-in" /><BDialog.Popup ref={box} initialFocus={box} tabIndex={-1} aria-label={label} data-theme={side === 'left' ? 'dark' : undefined} className={cn('fixed z-[51] flex flex-col bg-card text-ink shadow-three outline-none animate-in', { left: 'inset-y-0 left-0 w-72 bg-side', right: 'inset-y-0 right-0 w-[min(420px,92vw)]', bottom: 'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-3xl animate-up' }[side], className)}>{children}</BDialog.Popup></BDialog.Portal></BDialog.Root>
}

type Ask = { title: string; text?: ReactNode; yes: string; bad?: boolean; input?: { label: string; hint?: string; first?: string; need?: boolean } }
let asker: ((a: Ask) => Promise<string | null>) | null = null
/** Вопрос перед важным действием. Ответ: null, если передумали, иначе введённый текст или пустая строка. */
export const ask = (a: Ask) => asker!(a)
export function Asker() {
  const [s, set] = useState<(Ask & { done: (v: string | null) => void }) | null>(null), [text, setText] = useState('')
  asker = (a) => new Promise((done) => { setText(a.input?.first ?? ''); set({ ...a, done }) })
  const end = (v: string | null) => { s?.done(v); set(null) }
  return <AlertDialog.Root open={!!s} onOpenChange={(o) => !o && end(null)}><AlertDialog.Portal><AlertDialog.Backdrop className="fixed inset-0 z-[70] bg-[#0b1930]/45 animate-in" /><AlertDialog.Popup className="fixed z-[71] grid gap-3 rounded-2xl border border-line bg-card p-5 text-ink shadow-three outline-none animate-up max-md:inset-x-2 max-md:bottom-2 md:top-1/2 md:left-1/2 md:w-[440px] md:-translate-1/2">{s && <form className="contents" onSubmit={(e) => { e.preventDefault(); if (!s.input?.need || text.trim()) end(text.trim()) }}><AlertDialog.Title className="text-lg font-bold">{s.title}</AlertDialog.Title>{s.text && <AlertDialog.Description className="text-mute" render={<div />}>{s.text}</AlertDialog.Description>}{s.input && <Field label={s.input.label} hint={s.input.hint}><Textarea value={text} onChange={(e) => setText(e.target.value)} autoFocus /></Field>}<div className="mt-1 flex flex-wrap justify-end gap-2"><Button onClick={() => end(null)}>Отмена</Button><Button type="submit" look={s.bad ? 'bad' : 'main'} disabled={s.input?.need && !text.trim()}>{s.yes}</Button></div></form>}</AlertDialog.Popup></AlertDialog.Portal></AlertDialog.Root>
}

const toasts = Toast.createToastManager()
/** Сообщение внизу. undo: кнопка «Вернуть». */
export const toast = (title: string, o: { bad?: boolean; act?: { label: string; run: () => void }; long?: boolean } = {}) => { toasts.add({ title, type: o.bad ? 'bad' : undefined, timeout: o.bad || o.act || o.long ? 9000 : 4000, actionProps: o.act ? { children: o.act.label, onClick: o.act.run } : undefined }) }
/** Действие с сервером: ошибку показываем словами, кнопка занята, пока идёт. */
export function useBusy() {
  const [busy, set] = useState(false)
  return [busy, async (f: () => Promise<unknown>) => { if (busy) return; set(true); try { await f() } catch (e: any) { toast(e.message, { bad: true }) } finally { set(false) } }] as const
}
export const attempt = async (f: () => Promise<unknown>) => { try { await f() } catch (e: any) { toast(e.message, { bad: true }) } }
function ToastList() {
  const { toasts: list } = Toast.useToastManager()
  return <Toast.Portal><Toast.Viewport className="fixed bottom-20 left-1/2 z-[95] grid w-[min(440px,calc(100vw-24px))] -translate-x-1/2 gap-2 md:bottom-6">{list.map((t) => <Toast.Root key={t.id} toast={t} className={cn('flex items-center gap-3 rounded-xl bg-[#0b1930] px-4 py-3 text-sm text-white shadow-two animate-up dark:bg-[#22304c]', t.type === 'bad' && 'bg-[#8c1c22] dark:bg-[#6d1b20]')}><Toast.Title className="min-w-0 flex-1" />{t.actionProps && <Toast.Action className="rounded-lg bg-white/15 px-3 py-1.5 font-semibold" />}<Toast.Close aria-label="Закрыть сообщение" className="opacity-70"><X className="size-4" /></Toast.Close></Toast.Root>)}</Toast.Viewport></Toast.Portal>
}
export const Providers = ({ children }: { children: ReactNode }) => <Tooltip.Provider delay={350}><Toast.Provider toastManager={toasts}>{children}<Asker /><ToastList /></Toast.Provider></Tooltip.Provider>

export function Hover({ card, children }: { card: ReactNode; children: React.ReactElement<any> }) {
  return <PreviewCard.Root><PreviewCard.Trigger delay={300} render={children} /><PreviewCard.Portal><PreviewCard.Positioner sideOffset={8} className="z-[85]"><PreviewCard.Popup className="overflow-hidden rounded-2xl border border-line bg-card shadow-two animate-in">{card}</PreviewCard.Popup></PreviewCard.Positioner></PreviewCard.Portal></PreviewCard.Root>
}
export const Progress = ({ value, max, label }: { value: number; max: number; label: string }) => <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemax={max} className="h-1.5 w-full overflow-hidden rounded-full bg-soft"><div className="h-full rounded-full bg-good transition-[width]" style={{ width: `${max ? (100 * value) / max : 0}%` }} /></div>
const TONES = ['#1d4ed8', '#b45309', '#0f766e', '#7c3aed', '#be185d', '#334155']
export type Who = { id: string; name: string; human: boolean; photo?: boolean }
export function Face({ who, size = 32, className }: { who?: Who; size?: number; className?: string }) {
  const s = { width: size, height: size, fontSize: size * 0.42 }, n = who?.name ?? '?'
  if (who && !who.human) return <span title={n} style={s} className={cn('grid shrink-0 place-items-center rounded-full bg-agent text-white', className)}><svg viewBox="0 0 24 24" width={size * 0.58} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" /></svg></span>
  if (who?.photo) return <img src={`${base}/photo/${who.id}`} alt="" title={n} style={s} className={cn('shrink-0 rounded-full object-cover', className)} />
  return <span title={n} style={{ ...s, background: TONES[[...(who?.id ?? '')].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length] }} className={cn('grid shrink-0 place-items-center rounded-full font-bold text-white', className)}>{n[0]}</span>
}
export const Faces = ({ list }: { list: (Who | undefined)[] }) => <span className="flex shrink-0">{list.slice(0, 3).map((w, i) => <Face key={w?.id ?? i} who={w} className={cn(i && '-ml-2.5', 'ring-2 ring-card')} />)}</span>
/** «?» рядом со сложным местом: открывает статью базы знаний. */
export const Help = ({ article, label }: { article: string; label: string }) => <Tip text={label}><a href={`#/base/${article}`} aria-label={label} className="inline-grid size-6 place-items-center rounded-full text-mute hover:bg-soft hover:text-main2"><CircleHelp className="size-4" /></a></Tip>
export const H3 = ({ className, ...p }: ComponentProps<'h3'>) => <h3 className={cn('text-sm font-bold text-main2', className)} {...p} />
