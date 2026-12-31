// Интерфейс без сборки. Текст всегда выводится как текст: innerHTML не используется.
import { isScreen, screenNo, splitRefs } from './refs.js'
const FIELDS = { goal: 'Цель', screen: 'Что на экране', rules: 'Правила', access: 'Права и журнал действий', accept: 'Приёмка', ask: 'Решить' }
const KIT = 'ui-kit'
const KIT_FIELDS = { goal: 'Назначение', screen: 'Значения и компоненты', rules: 'Правила', access: 'Исключения и изменения', accept: 'Проверка экрана', ask: 'Решить' }
const SPEC = { goal: 'target', screen: 'proto', rules: 'rules', access: 'shield', accept: 'tasks', ask: 'help' }
const fieldsOf = (id) => (id === KIT ? KIT_FIELDS : FIELDS)
const sidesOf = (id) => (id === KIT ? [['phone', 'Светлая тема'], ['tablet', 'Тёмная тема']] : [['phone', 'Телефон'], ['tablet', 'Планшет']])
const SIDE = { Телефон: 'proto', Планшет: 'tablet', 'Светлая тема': 'sun', 'Тёмная тема': 'moon' }
const full = (s) => (!isScreen(s.id) ? s.title : `№${s.id}. ${s.title}`)
const DEV = { none: 'Не начато', doing: 'В работе', review: 'На проверке', done: 'Готово' }
const STATUS = { proposed: 'Предложена', accepted: 'Действует', rejected: 'Отклонена', replaced: 'Заменена' }
const $app = document.getElementById('app')
const S = { me: null, users: {}, list: [], seen: 0, last: 0, storage: null, q: '', filter: 'all', prio: '', found: null, picked: new Set(), drafts: {}, tab: {}, scroll: 0, mentions: [], issues: [], issueTab: '', busyFiles: 0, reply: null, open: new Set(), topics: 'open', big: innerWidth >= 700 }
try { S.shut = new Set(JSON.parse(localStorage.getItem('shut') ?? '[]')) } catch { S.shut = new Set() }
try { const b = localStorage.getItem('big'); if (b) S.big = b === '1' } catch {}

// ---------- помощники ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k === 'cls' ? 'class' : k, v === true ? '' : v)
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false))
  return el
}
let waiting = 0
async function api(method, path, body) {
  const raw = body instanceof Blob
  const bar = document.getElementById('busy')
  let shown = false
  const slow = setTimeout(() => { shown = true; waiting++; bar.classList.add('on') }, 300)
  const done = () => { clearTimeout(slow); if (shown && --waiting === 0) bar.classList.remove('on') }
  let r
  try {
    r = await fetch('/api' + path, { method, headers: body && !raw ? { 'content-type': 'application/json' } : {}, body: raw ? body : body && JSON.stringify(body) })
  } catch {
    done()
    throw new Error('Нет связи с сервером')
  }
  const d = await r.json().catch(() => ({}))
  done()
  if (r.status === 401 && path !== '/login') { S.me = null; live?.close(); login() }
  if (!r.ok) throw Object.assign(new Error(d.error ?? 'Ошибка сервера'), { status: r.status })
  return d
}
const ic = (n) => h('i', { cls: `ic ic-${n}`, 'aria-hidden': 'true' })
/** Кнопка-значок с подсказкой. */
const iconBtn = (icon, label, onclick, props) => h('button', { type: 'button', cls: 'icon', 'aria-label': label, 'data-tip': label, onclick, ...props }, ic(icon))
/** Всплывающий слой рядом с кнопкой: закрывается по Esc и нажатию мимо. */
function pop(trigger, layer, wide) {
  layer.setAttribute('popover', 'auto')
  layer.classList.add('pop')
  trigger.popoverTargetElement = layer
  layer.addEventListener('toggle', (e) => {
    trigger.setAttribute('aria-expanded', String(e.newState === 'open'))
    if (e.newState !== 'open') return
    const b = trigger.getBoundingClientRect()
    if (wide) layer.style.width = `${b.width}px`
    const w = layer.offsetWidth, t = layer.offsetHeight
    layer.style.left = `${Math.max(8, Math.min(wide || b.left + w < innerWidth - 8 ? b.left : b.right - w, innerWidth - w - 8))}px`
    layer.style.top = `${b.bottom + t + 12 > innerHeight && b.top > t + 12 ? b.top - t - 6 : Math.min(b.bottom + 6, innerHeight - t - 8)}px`
    layer.querySelector('input,[role^=menuitem]')?.focus({ preventScroll: true })
  })
  return [trigger, layer]
}
/** Выпадающее меню. Пункт: [значок, текст, действие или адрес, вид]. */
function menu(trigger, items) {
  const layer = h('div', { role: 'menu' }, items.filter(Boolean).map((x) => {
    if (x === '-') return h('hr')
    if (x instanceof Node) return x
    const [icon, label, go, kind] = x
    const p = { role: 'menuitem', cls: kind ?? '' }
    return typeof go === 'string' ? h('a', { ...p, href: go, download: go.startsWith('/api') ? true : null, onclick: () => layer.hidePopover() }, ic(icon), label) : h('button', { ...p, type: 'button', onclick: (e) => { layer.hidePopover(); return go(e) } }, ic(icon), label)
  }))
  layer.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = [...layer.querySelectorAll('[role=menuitem]')].filter((x) => x.offsetParent !== null || x.getClientRects().length)
    all[(all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
  })
  trigger.setAttribute('aria-haspopup', 'menu')
  return pop(trigger, layer)
}
/** Список с поиском, когда вариантов много. options: [[значение, подпись]] */
function combo(options, value, label, onpick) {
  const text = h('span', { cls: 'cut' })
  const btn = h('button', { type: 'button', cls: 'combo', role: 'combobox', 'aria-label': label }, text, ic('updown'))
  const find = h('input', { type: 'text', placeholder: 'Найти', 'aria-label': 'Найти', autocomplete: 'off', autofocus: true })
  const list = h('div', { cls: 'combolist', role: 'listbox' })
  const layer = h('div', null, h('div', { cls: 'combofind' }, ic('search'), find), list)
  let cur = 0, shown = []
  const set = (v) => { value = v; text.textContent = options.find((o) => o[0] === v)?.[1] ?? ''; if (layer.matches(':popover-open')) layer.hidePopover() }
  const draw = () => {
    const q = find.value.trim().toLocaleLowerCase('ru')
    shown = options.filter((o) => !q || o[1].toLocaleLowerCase('ru').includes(q)).slice(0, 80)
    cur = Math.max(0, Math.min(cur, shown.length - 1))
    list.replaceChildren(...(shown.length ? shown.map((o, i) => h('button', { type: 'button', tabIndex: -1, role: 'option', 'aria-selected': String(o[0] === value), cls: i === cur ? 'cur' : '', onclick: () => { set(o[0]); btn.focus(); onpick?.(o[0]) } }, h('span', { cls: 'grow' }, o[1]), o[0] === value && ic('check'))) : [h('p', { cls: 'mute' }, 'Ничего не найдено')]))
    list.children[cur]?.scrollIntoView?.({ block: 'nearest' })
  }
  find.addEventListener('input', () => { cur = 0; draw() })
  find.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { cur += e.key === 'ArrowDown' ? 1 : -1; draw() } else if (e.key === 'Enter') { if (shown[cur]) { set(shown[cur][0]); btn.focus(); onpick?.(shown[cur][0]) } } else return
    e.preventDefault()
  })
  layer.addEventListener('beforetoggle', (e) => { if (e.newState === 'open') { find.value = ''; cur = Math.max(0, options.findIndex((o) => o[0] === value)); if (cur >= 80) cur = 0; draw() } })
  set(value)
  return { el: h('div', null, pop(btn, layer, true)), get value() { return value } }
}
/** Открывает окно: крестик, нажатие мимо закрывает, если ничего не введено. */
function openDialog(d) {
  let dirty = false
  d.addEventListener('input', () => (dirty = true))
  d.addEventListener('pointerdown', (e) => {
    const b = d.getBoundingClientRect()
    if (e.target === d && !dirty && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)) d.close('no')
  })
  if (!d.classList.contains('big')) d.append(h('button', { type: 'button', cls: 'icon x', 'aria-label': 'Закрыть', onclick: () => d.close('no') }, ic('x')))
  if (!d.isConnected) document.body.append(d)
  d.showModal()
}
let toastTimer
const toast = (t, more) => {
  const el = document.getElementById('toast')
  el.replaceChildren(t, ...(more ? [h('button', { cls: 'link', onclick: () => { el.classList.remove('on'); more[1]() } }, more[0])] : []))
  el.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('on'), more ? 7000 : 4000)
}
/** Кнопка с защитой от двойного нажатия. */
const act = (fn) => async (e) => {
  e.preventDefault()
  const b = e.submitter ?? (e.currentTarget.tagName === 'FORM' ? e.currentTarget.querySelector('[type=submit]') : e.currentTarget)
  if (b.disabled) return
  b.disabled = true
  try { await fn(e) } catch (x) { toast(x.message) } finally { b.disabled = false }
}
const name = (id) => S.users[id]?.name ?? id
const when = (iso) => {
  const d = new Date(iso)
  const t = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? `сегодня, ${t}` : `${d.toLocaleDateString('ru', { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}, ${t}`
}
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: d.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric' })
const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c}`
const url = (id) => `#/s/${encodeURIComponent(id)}`
/** Ссылка на место экрана: at = shots, spec, spec-rules, dev, talk, note-12, poll-3, ed-2. */
const shareUrl = (s, at) => { const n = at?.startsWith('note-') && s.notes?.find((x) => x.id === Number(at.slice(5))), r = n && (n.parent_id ? s.notes.find((x) => x.id === n.parent_id) : n); return `${location.origin}/${r?.scheme && !s.theme ? schemeUrl(r.scheme, n.id) : `${url(s.id)}${at ? `/${at}` : ''}`}` }
/** Описание к ссылке: зависит от того, куда она ведёт. */
function shareText(s, at, what) {
  const cut = (t, n = 300) => { const x = String(t ?? '').trim(); return x.length > n ? `${x.slice(0, n - 1).trimEnd()}…` : x }
  const now = s.proposal ?? s.actual
  const [kind, id] = [at.split('-')[0], at.slice(at.indexOf('-') + 1)]
  const out = [`${full(s)}${what ? `: ${what}` : ''}`]
  if (!at && now) {
    if (now.spec.goal) out.push(cut(now.spec.goal))
    out.push(`${s.proposal ? 'Ждёт согласования' : 'Действует'}, редакция ${now.n}${now.spec.ask.length ? `. Открытых вопросов: ${now.spec.ask.length}` : ''}`)
  }
  if (kind === 'spec' && id !== at) {
    const ed = S.tab[s.id] === 'now' && s.actual ? s.actual : now
    const v = [].concat(ed?.spec[id] ?? []).filter(Boolean)
    out.push(...(Array.isArray(ed?.spec[id]) ? [...v.slice(0, 5).map((x) => `• ${cut(x, 160)}`), v.length > 5 && `и ещё ${v.length - 5}`] : v.map((x) => cut(x))))
  }
  if (kind === 'note') { const n = s.notes?.find((x) => String(x.id) === id); if (n) out.push(n.ref && `О пункте: ${cut(n.ref.text, 160)}`, n.text ? `«${cut(n.text)}»` : plural(n.files.length, 'файл', 'файла', 'файлов')) }
  if (kind === 'poll') { const p = s.polls?.find((x) => String(x.id) === id); if (p) out.push(cut(p.question), ...p.options.map((o) => `• ${cut(o, 100)}`)) }
  if (kind === 'ed') { const e = s.history?.find((x) => String(x.n) === id); if (e) out.push(`${name(e.author)}, ${when(e.at)}`, e.why && `Почему: ${cut(e.why)}`) }
  return out.filter(Boolean).join('\n')
}
const shareFull = (s, at, what) => copyText(`${shareText(s, at, what)}\n${shareUrl(s, at)}`, 'Скопировано с описанием')
/** Быстрое копирование: сразу ссылка, а описание одним нажатием в подсказке. */
async function shareLink(s, at, what) {
  if (await copyText(shareUrl(s, at), 'Ссылка скопирована')) toast('Ссылка скопирована', ['С описанием', () => shareFull(s, at, what)])
}
/** Окошко «Поделиться»: видно, что именно скопируется. */
function sharePop(s, at, what, btn) {
  const line = (icon, label, view, go) => h('button', { type: 'button', role: 'menuitem', cls: 'shareopt', onclick: () => { layer.hidePopover(); return go() } }, h('span', { cls: 'media' }, ic(icon)), h('span', null, h('b', null, label), h('small', null, view)))
  const text = shareText(s, at, what), link = shareUrl(s, at)
  const layer = h('div', { role: 'menu', cls: 'sharepop' }, line('link', 'Только ссылка', link, () => copyText(link, 'Ссылка скопирована')), line('file', 'С описанием', text, () => shareFull(s, at, what)),
    navigator.share && matchMedia('(pointer: coarse)').matches && line('send', 'Отправить', 'Выбрать приложение на телефоне', async () => { try { await navigator.share({ title: full(s), text, url: link }) } catch (e) { if (e.name !== 'AbortError') toast('Не получилось открыть список приложений') } }))
  btn.setAttribute('aria-haspopup', 'menu')
  return pop(btn, layer)
}
/** Копирует текст, а если браузер не дал, показывает его для копирования вручную. */
async function copyText(t, done) {
  try { await navigator.clipboard.writeText(t); toast(done); return true } catch {
    const f = h('textarea', { readonly: true, rows: 8, 'aria-label': 'Текст для копирования' }); f.value = t
    const d = h('dialog', { onclose: () => d.remove() }, h('h2', null, 'Скопируйте текст'), f, h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', onclick: () => { f.select(); if (document.execCommand('copy')) { toast(done); d.close() } } }, 'Скопировать'), h('button', { cls: 'btn', onclick: () => d.close() }, 'Закрыть')))
    document.body.append(d); openDialog(d); f.select()
  }
}
const shareBtn = (s, at, what, label) => {
  const b = h('button', { type: 'button', cls: label ? 'btn' : 'icon share', 'aria-label': `Поделиться ссылкой: ${what || full(s)}`, 'data-tip': label ? null : 'Скопировать ссылку', onclick: label ? null : () => shareLink(s, at, what) }, ic('link'), label)
  return label ? sharePop(s, at, what, b) : b
}
/** Адреса в тексте становятся ссылками, остальное остаётся текстом. */
const linkify = (t) => links(t).map((x) => (typeof x === 'string' ? splitRefs(x, (id) => S.list.some((s) => s.id === id)).map((y) => (typeof y === 'string' ? atNames(y) : refLink(y))) : x))
/** Номер экрана в тексте: ссылка, при наведении видно название. */
const refLink = ({ id }) => { const s = S.list.find((x) => x.id === id); return h('a', { cls: 'sref', href: url(id), title: full(s) }, `#${id}`) }
/** Имена после @ выделяем, если такой участник есть. */
const atNames = (t) => {
  const all = Object.values(S.users).flatMap((u) => [u.name, u.id]).sort((a, b) => b.length - a.length)
  if (!all.length) return t
  const re = new RegExp(`(?<![\\p{L}\\p{N}_.@-])@(${all.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}_-])`, 'giu')
  return t.split(re).map((x, i) => {
    if (!(i % 2)) return x
    const u = Object.values(S.users).find((v) => [v.name.toLowerCase(), v.id].includes(x.toLowerCase()))
    return h('span', { cls: `at ${u?.id === S.me?.id ? 'me' : ''}` }, `@${u?.name ?? x}`)
  })
}
/** Поле, где после @ появляется список участников, а после # или / список экранов. */
function withNames(area) {
  let list = [], at = 0, cur = 0, screens = false
  const bar = h('div', { cls: 'names', role: 'listbox' })
  bar.hidden = true
  const pick = (u) => { area.setRangeText(screens ? `#${u.id} ` : `@${u.name} `, at, area.selectionStart, 'end'); bar.hidden = true; area.focus(); area.dispatchEvent(new Event('input')) }
  const draw = () => bar.replaceChildren(...list.map((u, i) => h('button', { type: 'button', role: 'option', 'aria-selected': String(i === cur), onmousedown: (e) => e.preventDefault(), onclick: () => pick(u) }, screens ? [h('b', null, `#${u.id}`), h('span', { cls: 'cut' }, u.title)] : [avatar(u.id), u.name])), h('span', null, h('kbd', null, '↑'), ' ', h('kbd', null, '↓'), ' выбрать, ', h('kbd', null, 'Enter'), ' вставить'))
  const look = () => {
    const m = area.selectionStart === area.selectionEnd && area.value.slice(0, area.selectionStart).match(/(?:^|[\s(«])@([^@\n]{0,20})$/)
    const q = m && m[1].toLowerCase()
    const r = !m && area.selectionStart === area.selectionEnd && area.value.slice(0, area.selectionStart).match(/(?:^|[\s(«,])([#/])([^\s#/@][^#/@\n]{0,30})?$/)
    screens = !!r
    bar.classList.toggle('scr', screens)
    bar.setAttribute('aria-label', screens ? 'На какой экран сослаться' : 'Кого позвать')
    if (r) {
      const w = (r[2] ?? '').toLowerCase(), no = screenNo(w), rank = (s) => (s.id === no ? 0 : s.id.startsWith(no) ? 1 : s.title.toLowerCase().startsWith(w) ? 2 : 3)
      list = S.list.filter((s) => isScreen(s.id) && (s.id.startsWith(no) || (!isScreen(w) && s.title.toLowerCase().includes(w)))).sort((a, b) => rank(a) - rank(b)).slice(0, 6)
      // номер уже набран целиком: Enter остаётся переносом строки
      cur = S.list.some((s) => s.id === no) ? -1 : 0
      at = area.selectionStart - (r[2] ?? '').length - 1
      bar.hidden = !list.length
      return draw()
    }
    list = m ? Object.values(S.users).filter((u) => u.id !== S.me.id && u.name.toLowerCase() !== q && (u.name.toLowerCase().startsWith(q) || u.id.startsWith(q))) : []
    cur = 0
    at = m ? area.selectionStart - m[1].length - 1 : 0
    bar.hidden = !list.length
    draw()
  }
  area.addEventListener('input', look)
  area.addEventListener('click', look)
  area.addEventListener('blur', () => (bar.hidden = true))
  area.addEventListener('keydown', (e) => {
    if (bar.hidden || (cur < 0 && (e.key === 'Enter' || e.key === 'Tab'))) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { cur = e.key === 'ArrowDown' ? (cur + 1) % list.length : (cur <= 0 ? list.length : cur) - 1; draw() }
    else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') pick(list[cur])
    else if (e.key === 'Escape') bar.hidden = true
    else return
    e.preventDefault()
  })
  return [area, bar]
}
/** Своё или написанное своим агентом. */
const mine = (author) => author === S.me.id || author === `agent-${S.me.id}`
const doneBtn = (id) => h('button', { cls: 'link small', onclick: act(async () => { await api('POST', `/notes/${id}/done`, {}); await refresh() }) }, 'Ответ не нужен')
const links = (t) => t.split(/(https?:\/\/[^\s<>«»"]*[^\s<>«»".,;:!?)])/).map((x, i) => (i % 2 ? h('a', { href: x, target: '_blank', rel: 'noopener noreferrer' }, x) : x))
const draft = (key, el) => {
  el.dataset.draft = key
  el.value = S.drafts[key] ?? ''
  el.addEventListener('input', () => (S.drafts[key] = el.value))
  return el
}
function ask(title, text, { label, reason, danger } = {}) {
  return new Promise((done) => {
    const area = reason ? h('textarea', { required: true, 'aria-label': reason, placeholder: reason, maxLength: 2000 }) : null
    const d = h('dialog', { onclose: () => { d.remove(); done(d.returnValue === 'ok' ? (area ? area.value.trim() : true) : null) } },
      h('form', { method: 'dialog', onsubmit: (e) => { if (e.submitter?.value === 'ok' && area && !area.value.trim()) { e.preventDefault(); area.focus() } } },
        h('h2', null, title), text && h('p', { cls: 'mute', style: null }, text), area && h('label', { cls: 'f' }, area),
        h('div', { cls: 'row dlgend' }, h('button', { cls: `btn ${danger ? 'kill' : 'pri'}`, value: 'ok' }, label), h('button', { cls: 'btn', value: 'no', formnovalidate: true, autofocus: danger && !reason }, 'Отмена'))))
    document.body.append(d)
    openDialog(d)
  })
}
const zoom = (src, alt) => {
  const d = h('dialog', { cls: 'big', onclose: () => d.remove() }, h('img', { src, alt }), h('div', { cls: 'row' }, h('a', { cls: 'btn grow', href: src, target: '_blank', rel: 'noopener' }, ic('open'), 'Открыть отдельно'), h('button', { cls: 'btn grow', onclick: () => d.close() }, 'Закрыть')))
  document.body.append(d)
  openDialog(d)
}
const shot = (sha, alt) => h('button', { 'aria-label': `Увеличить: ${alt}`, cls: 'plain', onclick: () => zoom(`/files/${sha}`, alt) }, h('img', { src: `/files/${sha}`, alt }))

// ---------- место на снимке ----------
const SHOT = { phone: 'Телефон', tablet: 'Планшет' }
/** Кусочек снимка: показываем нужную часть целой картинки, отдельного файла нет. */
function spotCrop(p) {
  const ar = (p.w * p.r) / p.h
  const img = h('img', { src: `/files/${p.sha}`, alt: '', draggable: 'false' })
  Object.assign(img.style, { width: `${100 / p.w}%`, left: `${(-p.x / p.w) * 100}%`, top: `${(-p.y / p.h) * 100}%` })
  const box = h('span', { cls: 'crop' }, img)
  Object.assign(box.style, { aspectRatio: String(ar), width: `${Math.round(Math.min(260, 150 * ar))}px` })
  return box
}
const spotLive = (s, p) => [s.proposal, s.actual].some((e) => e?.[`${p.side}_sha`] === p.sha)
/** Над веткой: кусочек снимка. Щелчок показывает место на снимке, а если снимок заменили, открывает прежний. */
function spotQuote(s, p, no, extra) {
  const go = () => {
    const el = document.querySelector(no ? `[data-pin="${no.id}"]` : '.spotbox.mine')
    if (!el) return zoom(`/files/${p.sha}`, `${SHOT[p.side]}, прежний снимок`)
    el.scrollIntoView({ block: 'center', inline: 'center' }); el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 3000)
  }
  return h('div', { cls: 'quote spotq' }, h('button', { type: 'button', onclick: go, 'aria-label': `Показать место на снимке: ${SHOT[p.side]}` }, h('small', null, ic(SIDE[SHOT[p.side]]), `Место на снимке: ${SHOT[p.side].toLowerCase()}`, no?.k && h('b', { cls: 'pinno' }, String(no.k)), !spotLive(s, p) && ', снимок с тех пор заменён'), spotCrop(p)), extra)
}
const spotNotes = (s) => s.notes.filter((n) => n.spot && !n.parent_id && !n.resolved_at && !n.issue && spotLive(s, n.spot))
const spotNo = (s, n) => { const k = spotNotes(s).indexOf(n) + 1; return { id: n.id, k: k || null } }
/** Снимок, на котором можно отметить место: рамкой, правой кнопкой мыши или касанием. */
function spotShot(s, side, sha, label) {
  const btn = shot(sha, label), img = btn.querySelector('img')
  const over = h('div', { cls: 'spots' })
  const wrap = h('div', { cls: 'spotwrap' }, btn, over)
  const place = (el, p) => { Object.assign(el.style, { left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%` }); return el }
  spotNotes(s).forEach((n, i) => { if (n.spot.sha === sha && n.spot.side === side) over.append(place(h('button', { type: 'button', cls: 'spotbox', 'data-pin': String(n.id), 'aria-label': `Комментарий ${i + 1} к месту на снимке: ${n.text.slice(0, 80)}`, title: `${name(n.author)}: ${n.text.slice(0, 120)}`, onclick: () => jump(`note-${n.id}`) }, h('b', { cls: 'pinno' }, String(i + 1))), n.spot)) })
  const mine = S.drafts[`note:${s.id}:spot`]
  if (mine?.sha === sha && mine.side === side) over.append(place(h('div', { cls: 'spotbox mine' }), mine))
  // картинка вписана в рамку с сохранением пропорций: слой точно по видимой части
  const fit = () => { if (!img.naturalWidth) return; const k = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight); over.style.width = `${img.naturalWidth * k}px`; over.style.height = `${img.naturalHeight * k}px`; const a = img.getBoundingClientRect(), b = wrap.getBoundingClientRect(); over.style.left = `${a.left - b.left + 1}px`; over.style.top = `${a.top - b.top + 1}px`; over.classList.add('on') }
  img.addEventListener('load', fit); new ResizeObserver(fit).observe(img)
  const at = (e) => { const b = over.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), Math.max(0, Math.min(1, (e.clientY - b.top) / b.height))] }
  const box = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) })
  const near = (a) => { const r = img.naturalWidth / img.naturalHeight, w = r < 1 ? 0.3 : 0.2, t = Math.min(0.5, w * r * 0.6); return { x: Math.max(0, Math.min(1 - w, a[0] - w / 2)), y: Math.max(0, Math.min(1 - t, a[1] - t / 2)), w, h: t } }
  const take = (p) => {
    const key = `note:${s.id}`
    delete S.drafts[`${key}:ref`]
    S.drafts[`${key}:spot`] = { side, sha, ...p, r: img.naturalWidth / img.naturalHeight }
    view.render()
    const el = document.querySelector(`[data-draft="${key}"]`)
    el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true })
  }
  let touch = false
  over.addEventListener('click', (e) => { if (touch && wrap.closest('.marking')) take(near(at(e))) })
  over.addEventListener('pointerdown', (e) => {
    if (!wrap.closest('.marking') || e.button) return
    // пальцем прокручивают, поэтому касание отмечает место вокруг точки: см. click ниже
    touch = e.pointerType === 'touch'
    if (touch) return
    e.preventDefault()
    const a = at(e)
    const el = h('div', { cls: 'spotbox mine' }); let b = a
    over.querySelector('.spotbox.mine')?.remove(); over.append(el); over.setPointerCapture(e.pointerId)
    const move = (x) => { b = at(x); place(el, box(a, b)) }
    const end = (x) => {
      over.removeEventListener('pointermove', move); over.removeEventListener('pointerup', end); over.removeEventListener('pointercancel', end)
      if (x.type === 'pointercancel') return el.remove()
      const p = box(a, b)
      take(p.w < 0.02 || p.h < 0.01 ? near(a) : p)
    }
    over.addEventListener('pointermove', move); over.addEventListener('pointerup', end); over.addEventListener('pointercancel', end)
  })
  wrap.addEventListener('contextmenu', (e) => {
    const a = at(e)
    e.preventDefault()
    const dot = h('button', { cls: 'atcur', tabindex: '-1', 'aria-hidden': 'true' })
    dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`
    const [, layer] = menu(dot, [['pin', 'Комментировать это место', () => take(near(a))], ['spot', 'Выделить рамкой', () => marking(true)], '-', ['image', 'Открыть крупно', () => zoom(`/files/${sha}`, label)]])
    layer.addEventListener('toggle', (x) => { if (x.newState === 'closed') setTimeout(() => { dot.remove(); layer.remove() }) })
    document.body.append(dot, layer); layer.showPopover()
  })
  return wrap
}
/** Режим отметки: следующая рамка или касание на снимке станет местом для комментария. */
function marking(on) {
  const p = document.getElementById('at-shots')
  if (!p) return
  p.classList.toggle('marking', on)
  const b = p.querySelector('.markbtn')
  b?.setAttribute('aria-pressed', String(on))
  const t = p.querySelector('.markhint')
  if (t) t.hidden = !on
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') marking(false) })

// ---------- вход ----------
function login() {
  const err = h('p', { cls: 'nope', role: 'alert' })
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault()
    const b = f.querySelector('button')
    b.disabled = true
    err.textContent = ''
    try { await api('POST', '/login', { login: f.login.value, password: f.password.value }); await start() } catch (x) { err.textContent = x.message } finally { b.disabled = false }
  } },
    h('div', { cls: 'brand big' }, h('img', { cls: 'mark', src: '/mark.png', alt: '' }), h('span', { cls: 'bname' }, h('img', { cls: 'word', src: '/wordmark.png', alt: 'Vistegra' }), h('small', null, 'Discussion Platform'))),
    h('h1', null, 'Вход'), h('p', { cls: 'mute' }, 'Логин и пароль вам отправил Максим'),
    h('label', { cls: 'f' }, h('span', null, 'Логин'), h('input', { name: 'login', autocomplete: 'username', autocapitalize: 'none', required: true })),
    h('label', { cls: 'f' }, h('span', null, 'Пароль'), h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    err, h('p', null, h('button', { cls: 'btn pri', type: 'submit' }, 'Войти', ic('right'))))
  $app.replaceChildren(h('div', { cls: 'login' }, h('div', { cls: 'loginform' }, f), h('div', { cls: 'loginside', 'aria-hidden': 'true' }, h('img', { src: '/mark.png', alt: '' }), h('b', null, 'Discussion Platform'), h('p', null, 'Актуальное ТЗ каждого экрана, обсуждения и решения команды в одном месте'))))
}

// ---------- каркас ----------
let view = null // { key, render }
/** Фото участников: public/ava-<логин>.webp. У остальных первая буква имени. Агент: «ИИ» в квадрате, цвет у каждого свой. */
const PHOTOS = new Set(['anastasia', 'andrey', 'maxim', 'vitaly'])
const avatar = (id, cls = '') => {
  const u = S.users[id]
  const owner = u && !u.human ? id.replace(/^agent-/, '') : id
  const n = Math.max(0, Object.values(S.users).filter((x) => x.human).findIndex((x) => x.id === owner))
  return h('span', { cls: `ava c${n % 4} ${u && !u.human ? 'bot' : ''} ${cls}`, 'aria-hidden': 'true' }, u && !u.human ? 'ИИ' : PHOTOS.has(id) ? h('img', { src: `/ava-${id}.webp`, alt: '' }) : name(id)[0])
}
const role = (id) => (S.users[id]?.human ? S.users[id].role : 'ИИ-агент')
/** Ширина боковой панели: тянуть за край, стрелки с клавиатуры, двойное нажатие сворачивает до значков. */
const RAIL = 68, WIDE = 244
function setSide(w, save) {
  w = w < 150 ? RAIL : Math.max(200, Math.min(380, Math.round(w)))
  document.documentElement.style.setProperty('--sb', `${w}px`)
  document.documentElement.classList.toggle('rail', w === RAIL)
  const grip = document.querySelector('.side .grip')
  grip?.setAttribute('aria-valuenow', String(w))
  S.side = w
  if (save) try { localStorage.setItem('side', String(w)) } catch {}
}
/** Подвижная граница панели. set получает ширину, save: движение закончено. */
const gripView = ({ label, min, max, get, set, step, double, from }) => {
  let moved = false
  const g = h('div', { cls: 'grip', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': label, 'aria-valuemin': String(min), 'aria-valuemax': String(max), 'aria-valuenow': String(get()), title: 'Потяните, чтобы изменить ширину. Двойное нажатие сворачивает',
    onpointerdown: (e) => { e.preventDefault(); moved = false; g.setPointerCapture(e.pointerId); document.documentElement.classList.add('moving') },
    onpointermove: (e) => { if (g.hasPointerCapture(e.pointerId)) { moved = true; set(from(e.clientX)) } },
    onlostpointercapture: () => { document.documentElement.classList.remove('moving'); if (moved) set(get(), true) },
    ondblclick: double,
    onkeydown: (e) => { const d = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (!d) return; e.preventDefault(); step(d) } })
  return g
}
const grip = () => gripView({ label: 'Ширина боковой панели', min: RAIL, max: 380, get: () => S.side, set: setSide, from: (x) => x, double: () => setSide(S.side === RAIL ? WIDE : RAIL, true), step: (d) => setSide(S.side === RAIL ? (d > 0 ? 200 : RAIL) : S.side + d < 200 ? RAIL : S.side + d, true) })
/** Граница панели справа: ширина живёт в --name и запоминается. */
function gripOf({ label, name, min, max, start, fold }) {
  let w = start
  try { w = Number(localStorage.getItem(name)) || start } catch {}
  const set = (v, save) => { w = Math.round(Math.max(min, Math.min(max, innerWidth * 0.7, v))); document.documentElement.style.setProperty(`--${name}`, `${w}px`); g?.setAttribute('aria-valuenow', String(w)); if (save) try { localStorage.setItem(name, String(w)) } catch {} }
  let g = null
  set(w)
  return (g = gripView({ label, min, max, get: () => w, set, from: (x) => innerWidth - x, double: fold, step: (d) => set(w - d, true) }))
}
setSide((() => { try { return Number(localStorage.getItem('side')) || WIDE } catch { return WIDE } })())
function shell(tab, ...content) {
  document.body.classList.toggle('pro', tab === 'schemes' && !!content.find((x) => x?.classList?.contains('pbody')))
  const waits = S.list.filter((s) => s.waits_me).length + S.list.reduce((n, s) => n + s.polls_wait_me + s.theme_polls.length, 0)
  const t = (id, href, label, n, call) => h('a', { cls: `tab i-${id}`, href, 'aria-current': tab === id ? 'page' : null }, ic(id), h('span', null, label), n ? h('b', { cls: `num ${call ? 'call' : ''}`, 'aria-label': call ? `ждут вашего ответа: ${n}` : null }, String(n > 999 ? '999+' : n)) : null)
  const focus = document.activeElement?.dataset?.draft
  const sel = focus && [document.activeElement.selectionStart, document.activeElement.selectionEnd]
  const next = [
    h('header', { cls: 'side' }, h('a', { cls: 'brand', href: '#/', 'aria-label': 'Vistegra Discussion Platform, на карту экранов' }, h('img', { cls: 'mark', src: '/mark.png', alt: '' }), h('span', { cls: 'bname' }, h('img', { cls: 'word', src: '/wordmark.png', alt: '' }), h('small', null, 'Discussion Platform'))),
      h('nav', { 'aria-label': 'Разделы' }, h('small', null, 'Работа'), t('map', '#/', 'Карта'), t('issues', '#/issues', 'Замечания', S.issues.filter((x) => x.waits_me).length, true), t('talk', '#/talk', 'Обсуждения', S.mentions.length, true), S.me.canVote && t('review', '#/review', 'Согласование', waits), t('news', '#/news', 'Новое', S.unread), h('small', null, 'Материалы'), t('proto', '#/proto', 'Прототип'), t('schemes', '#/schemes', 'Процессы'), t('project', '#/project', 'Проект'), t('progress', '#/progress', 'Ход работ'), t('tables', '#/tables', 'Таблицы'), t('kit', `#/s/${KIT}`, 'UI kit')),
      h('div', { cls: 'user' }, menu(h('button', { type: 'button', cls: 'userbtn', 'aria-label': `Меню, ${S.me.name}` }, avatar(S.me.id), h('span', { cls: 'who' }, h('b', null, S.me.name), h('small', null, S.me.role)), ic('updown')), [
        ['plan', 'Проект', '#/project', 'only-s'], ['proto', 'Прототип', '#/proto', 'only-s'], ['flow', 'Процессы', '#/schemes', 'only-s'], ['progress', 'Ход работ', '#/progress', 'only-s'], ['tables', 'Таблицы', '#/tables', 'only-s'], ['kit', 'UI kit', `#/s/${KIT}`, 'only-s'], S.me.canVote && ['plus', 'Добавить экран', '#/new', 'only-s'],
        ['zip', 'Скачать ТЗ и снимки, ZIP', '/api/export?format=zip'], ['file', 'Скачать ТЗ текстом', '/api/export?format=md'], '-',
        ['settings', 'Профиль и уведомления', '#/settings'], ['book', 'Как пользоваться', '#/guide'], ['logout', 'Выйти', act(async () => { await pushOff().catch(() => {}); await api('POST', '/logout'); location.reload() })], verLine()]), verLine()), grip()),
    S.storage?.error ? h('div', { cls: 'warn', role: 'status' }, ic('alert'), S.storage.error) : '',
    h('main', { cls: tab === 'map' && !location.hash.startsWith('#/s/') ? 'wide' : null }, content)]
  // страницу UI kit при живом обновлении не трогаем: иначе она перезагрузится под рукой
  const was = $app.querySelector('main > .kitlive'), now = next[2].querySelector(':scope > .kitlive')
  if (was && now && was.dataset.key === now.dataset.key) {
    const main = was.parentNode
    for (const x of [...main.childNodes]) if (x !== was) x.remove()
    const kids = [...next[2].childNodes], at = kids.indexOf(now)
    was.before(...kids.slice(0, at))
    was.after(...kids.slice(at + 1))
    for (const x of [...$app.childNodes]) if (x !== main) x.remove()
    main.before(next[0], next[1])
  } else $app.replaceChildren(...next)
  if (focus) {
    const el = $app.querySelector(`[data-draft="${CSS.escape(focus)}"]`)
    el?.focus({ preventScroll: true })
    if (el && sel[0] !== null) el.setSelectionRange(...sel)
  }
}

const badge = (s) => s.skip ? h('span', { cls: 'tag no' }, ic('ban'), s.state === 'proposed' ? 'Предлагают не делать' : 'Не делаем')
  : s.backlog ? h('span', { cls: 'tag later', title: s.backlog.why }, ic('archive'), 'Бэклог')
  : s.state === 'accepted' ? h('span', { cls: 'tag ok' }, ic('review'), 'Согласовано')
  : s.state === 'changing' ? h('span', { cls: 'tag new' }, ic('branch'), 'Есть изменение')
  : s.state === 'proposed' ? h('span', { cls: 'tag new' }, ic('users'), `Согласны ${s.open.votes.filter((v) => v.vote === 'yes').length} из ${Object.values(S.users).filter((u) => u.canVote).length}`)
  : h('span', { cls: 'tag' }, ic('x'), 'Отклонено')

// ---------- карта ----------
const FICON = { theme: 'layers', all: 'map', me: 'user', ok: 'review', chg: 'branch', ask: 'help', poll: 'poll', nospec: 'nofile', dev: 'code', later: 'archive', open: 'talk', done: 'check' }
const openMarks = (s) => s.marks.ask + s.marks.fix + s.marks.gap
const FILTERS = [
  ['all', 'Все', () => true],
  ['me', 'Ждут меня', (s) => s.waits_me],
  ['ok', 'Согласованы', (s) => s.state === 'accepted' || s.state === 'changing'],
  ['chg', 'Есть изменение', (s) => s.state === 'changing'],
  ['ask', 'Есть вопросы', (s) => s.questions + openMarks(s) > 0],
  ['poll', 'Опросы', (s) => s.polls > 0],
  ['nospec', 'Без ТЗ', (s) => !s.has_spec && !s.skip && !s.backlog],
  ['dev', 'В разработке', (s) => s.dev === 'doing' || s.dev === 'review'],
  ['later', 'Бэклог', (s) => !!s.backlog],
]
const byPrio = (s) => S.prio === '' || (S.prio === 'any' ? s.priority !== null : s.priority === Number(S.prio))
const filterFn = () => FILTERS.find((f) => f[0] === S.filter)[2]
/** Один раздел, два вида: карточки и схема. Поиск, фильтр и приоритет у них общие. */
const mapSwitch = (flow) => h('nav', { cls: 'seg mapsw', 'aria-label': 'Вид карты' }, [['map', 'Карточки', '#/', !flow], ['flow', 'Схема', '#/flow', flow]].map(([i, t, href, on]) => h('a', { cls: 'chip', href, 'aria-current': on ? 'page' : null }, ic(i), t)))
const prioSelect = (onchange) => {
  const prios = [...new Set(S.list.map((s) => s.priority).filter((p) => p !== null))].sort((a, b) => a - b)
  const sel = h('select', { 'aria-label': 'Приоритет', onchange: () => { S.prio = sel.value; onchange() } }, h('option', { value: '' }, 'Любой приоритет'), h('option', { value: 'any' }, 'Только с приоритетом'), prios.map((p) => h('option', { value: String(p) }, `Приоритет ${p}`)))
  sel.value = S.prio
  return sel
}
/** Для схемы: какие экраны подходят под фильтр (null, если фильтра нет), и сами поля. */
const mapFilter = {
  ids: () => (S.filter === 'all' && S.prio === '' && !S.found ? null : new Set(S.list.filter((s) => (!S.found || S.found.has(s.id)) && byPrio(s) && filterFn()(s)).map((s) => s.id))),
  controls: (onchange) => {
    const base = S.list.filter((s) => isScreen(s.id) && (!S.found || S.found.has(s.id)) && byPrio(s))
    const f = h('select', { 'aria-label': 'Фильтр', onchange: () => { S.filter = f.value; onchange() } }, FILTERS.filter(([id]) => id !== 'me' || S.me.canVote).map(([id, label, fn]) => h('option', { value: id }, id === 'all' ? 'Все экраны' : `${label}: ${base.filter(fn).length}`)))
    f.value = S.filter
    return [f, prioSelect(onchange), S.found && h('span', { cls: 'fq' }, h('span', { cls: 'cut' }, `Поиск: ${S.q.trim()}`), h('button', { type: 'button', 'aria-label': 'Убрать поиск', onclick: () => { S.q = ''; S.found = null; onchange() } }, ic('x')))]
  },
  clear: () => { S.filter = 'all'; S.prio = ''; S.q = ''; S.found = null },
}
let searchTimer
function mapPage() {
  const box = h('div')
  const all = h('button', { type: 'button', cls: 'btn ghost sm foldall' })
  const chips = h('div', { cls: 'chips', role: 'group', 'aria-label': 'Фильтры' })
  const draw = () => {
    const base = S.list.filter((s) => s.id !== KIT && (!S.found || S.found.has(s.id)) && byPrio(s))
    chips.replaceChildren(...FILTERS.filter(([id]) => id !== 'me' || S.me.canVote).map(([id, label, fn]) => h('button', { cls: 'chip', 'aria-pressed': String(S.filter === id), onclick: () => { S.filter = id; draw() } }, ic(FICON[id]), label, h('b', null, String(base.filter(fn).length)))))
    const fn = filterFn()
    const list = base.filter(fn)
    const groups = Map.groupBy(list, (s) => s.group)
    // При поиске и фильтрах разделы раскрыты, чтобы найденное не пряталось
    const free = S.filter === 'all' && S.prio === '' && !S.found
    const keep = () => { try { localStorage.setItem('shut', JSON.stringify([...S.shut])) } catch {} }
    const some = [...groups.keys()].some((g) => !S.shut.has(g))
    all.hidden = !free || groups.size < 2
    all.replaceChildren(ic(some ? 'fold' : 'unfold'), some ? 'Свернуть все' : 'Развернуть все')
    all.onclick = () => { S.shut = new Set(some ? groups.keys() : []); keep(); draw() }
    const section = (g, items) => {
      const [, n, title] = /^(\d+)\.\s*(.+)$/.exec(g) ?? [null, null, g]
      const ok = items.filter((s) => s.state === 'accepted' || s.state === 'changing').length
      const head = h('summary', { cls: 'group' }, h('span', { cls: 'gnum' }, n ?? ic('folder')), h('h2', { cls: 'grow' }, title),
        h('span', { cls: 'gcount' }, plural(items.length, 'экран', 'экрана', 'экранов')), h('span', { cls: `tag gok ${ok === items.length ? 'ok' : ''}`, 'aria-label': `Согласовано ${ok} из ${items.length}` }, ic('review'), `${ok} из ${items.length}`), ic('down'))
      const d = h('details', { cls: 'section' }, head, h('div', { cls: `grid ${S.big ? 'big' : ''}` }, items.map(card)))
      d.open = !free || !S.shut.has(g)
      head.addEventListener('click', () => { if (!free) return; d.open ? S.shut.add(g) : S.shut.delete(g); keep(); setTimeout(() => { if (d.getBoundingClientRect().top < 0) d.scrollIntoView(); const any = [...groups.keys()].some((x) => !S.shut.has(x)); if (any !== some) draw() }) })
      return d
    }
    box.replaceChildren(...(list.length ? [...groups].map(([g, items]) => section(g, items)) : [h('div', { cls: 'empty' }, ic('search'), 'Ничего не найдено')]))
  }
  const search = h('input', { type: 'search', placeholder: 'Номер, название, слова из ТЗ', 'aria-label': 'Поиск', 'data-draft': 'search' })
  search.value = S.q
  search.addEventListener('input', () => {
    S.q = search.value
    clearTimeout(searchTimer)
    searchTimer = setTimeout(async () => {
      const q = S.q.trim()
      try {
        const found = q ? new Set((await api('GET', `/screens?q=${encodeURIComponent(q)}`)).map((s) => s.id)) : null
        if (q === S.q.trim()) { S.found = found; draw() }
      } catch (e) { toast(e.message) }
    }, 250)
  })
  const sel = prioSelect(() => draw())
  const size = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Размер экранов' }, [[true, 'big', 'Крупно'], [false, 'small', 'Мелко']].map(([v, i, l]) => h('button', { 'aria-pressed': String(S.big === v), 'aria-label': l, 'data-tip': l, onclick: () => { S.big = v; try { localStorage.setItem('big', v ? '1' : '0') } catch {} for (const [k, b] of [...size.children].entries()) b.setAttribute('aria-pressed', String((k === 0) === v)); draw() } }, ic(i))))
  draw()
  shell('map', h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Карта экранов'), mapSwitch(false), S.me.canVote && h('a', { cls: 'btn pri addbtn', href: '#/new' }, ic('plus'), 'Добавить экран')), h('div', { cls: 'tools' }, h('div', { cls: 'find' }, ic('search'), search), sel, size), h('div', { cls: 'row filters' }, chips, all), box)
}
/** Этапы экрана по порядку: [ключ, название, процент]. Процент приходит с сервера. */
const STEPS = [['empty', 'ТЗ нет', 0], ['spec', 'ТЗ написано', 10], ['agreed', 'ТЗ согласовано', 25], ['doing', 'В работе', 50], ['review', 'На проверке', 80], ['done', 'Готово', 100]]
const stepName = (k) => STEPS.find((x) => x[0] === k)[1]
const meter = (s) => { const b = h('span', { cls: `st-${s.step}` }); b.style.width = `${s.percent}%`; return h('div', { cls: 'meter' }, h('div', { cls: 'prog', 'aria-hidden': 'true' }, b), h('small', { 'aria-label': `Готовность ${s.percent}%, ${stepName(s.step)}` }, `${s.percent}%`)) }
const card = (s) => h('a', { cls: 'card', href: url(s.id) },
  h('div', { cls: 'thumb' }, s.phone_sha || s.tablet_sha ? h('img', { src: `/files/${s.phone_sha ?? s.tablet_sha}`, alt: '', loading: 'lazy' }) : 'Нет снимка'),
  h('div', { cls: 'plates' }, h('span', { cls: 'plate' }, `№${s.id}`), s.priority !== null && h('span', { cls: 'plate prio' }, `Приоритет ${s.priority}`)),
  h('div', { cls: 'cap' }, h('b', null, s.title), !s.skip && !s.backlog && isScreen(s.id) && meter(s),
    h('div', { cls: 'row' }, badge(s), s.dev !== 'none' && h('span', { cls: 'tag' }, ic('code'), DEV[s.dev]), s.spec_changed && h('span', { cls: 'tag ask' }, ic('alert'), 'ТЗ изменилось'), s.questions > 0 && h('span', { cls: 'tag ask' }, ic('help'), plural(s.questions, 'вопрос', 'вопроса', 'вопросов')), openMarks(s) > 0 && h('span', { cls: 'tag ask', title: 'Вопросы, правки и недостающие экраны, отмеченные в обсуждении' }, ic('talk'), `Не решено: ${openMarks(s)}`), !s.has_spec && !s.skip && h('span', { cls: 'tag' }, ic('nofile'), 'Без ТЗ'), s.issues_open > 0 && h('span', { cls: 'tag no' }, ic('bug'), plural(s.issues_open, 'замечание', 'замечания', 'замечаний')), s.polls > 0 && h('span', { cls: `tag ${s.polls_wait_me ? 'ask' : ''}` }, ic('poll'), s.polls_wait_me ? 'Опрос ждёт ответа' : 'Опрос'), s.notes > 0 && h('span', { cls: 'tag', 'aria-label': `Комментариев: ${s.notes}` }, ic('talk'), String(s.notes)))))

// ---------- ТЗ ----------
/** Рядом с кодом цвета показываем сам цвет. */
const swatch = (t) => t.split(/(#[0-9a-f]{6}\b)/i).map((x, i) => { if (!(i % 2)) return x; const c = h('span', { cls: 'sw', 'aria-hidden': 'true' }); c.style.background = x; return [c, x] })
/** Текст ТЗ, при before отмечает добавленное и убранное. */
/** Подпись «кто изменил» у пункта. Нажатие открывает ту редакцию. */
function by(s, ed, field, text) {
  const o = origin(s, ed, field, text)
  return o && h('button', { type: 'button', cls: 'itemby', 'data-tip': `Изменено ${when(o.at)}`, onclick: () => jump(`ed-${o.n}`) }, `${name(o.author)}, ред. ${o.n}`)
}
const flat = (t) => t.replace(/\s+/g, ' ').trim()
const aboutItem = (s, field, text) => s.notes.filter((n) => n.ref?.field === field && n.ref.text === flat(text) && !n.issue)
/** Значок у пункта ТЗ: открывает его ветку, а если её нет, начинает новую. */
function talkBtn(s, field, text) {
  const list = aboutItem(s, field, text)
  const open = list.filter((n) => !n.resolved_at)
  const count = open.reduce((a, n) => a + 1 + s.notes.filter((x) => x.parent_id === n.id).length, 0)
  // вопрос: ответ в отдельном окне, рядом счётчик уже начатого обсуждения
  if (field === 'ask' && S.me.canVote) return [h('button', { type: 'button', cls: 'itemtalk askbtn', 'aria-label': `Ответить на вопрос: ${text.slice(0, 80)}`, onclick: () => answerDialog(s, text, open[0]) }, ic('edit'), 'Ответить'), count > 0 && h('button', { type: 'button', cls: 'itemtalk askbtn has', onclick: () => jump(`note-${open[0].id}`) }, ic('talk'), `Обсуждение: ${count}`)]
  const label = count ? `Обсуждение пункта: ${plural(count, 'сообщение', 'сообщения', 'сообщений')}` : 'Обсудить пункт'
  return h('button', { type: 'button', cls: `itemtalk ${count ? 'has' : ''} ${field === 'ask' ? 'askbtn' : ''}`, 'aria-label': `${label}: ${text.slice(0, 80)}`, 'data-tip': field === 'ask' ? null : label, onclick: () => {
    if (open.length) return jump(`note-${open[0].id}`)
    S.drafts[`note:${s.id}:ref`] = { field, text: flat(text) }
    delete S.drafts[`note:${s.id}:spot`]
    view.render()
    const el = document.querySelector(`[data-draft="note:${s.id}"]`)
    el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true })
  } }, ic('talk'), field === 'ask' ? (count ? `Обсуждение: ${count}` : 'Ответить') : count > 0 && String(count))
}
/** Цитата пункта над веткой. Щелчок показывает пункт в ТЗ. */
function quote(s, ref, extra) {
  const now = [].concat((s.proposal ?? s.actual)?.spec[ref.field] ?? []).some((x) => flat(x) === ref.text)
  const go = () => { const el = [...document.querySelectorAll('[data-item]')].find((x) => x.dataset.item === `${ref.field}:${ref.text}`); if (!el) return toast('В открытой редакции этого пункта нет'); el.scrollIntoView({ block: 'center' }); el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 3000) }
  return h('div', { cls: `quote ${ref.field === 'ask' ? 'q' : ''}` }, h('button', { type: 'button', onclick: go, 'aria-label': `Показать пункт в ТЗ: ${ref.text}` }, h('small', null, ic(SPEC[ref.field]), fieldsOf(s.id)[ref.field], !now && !extra && (ref.field === 'ask' ? ', вопроса в ТЗ уже нет' : ', пункт с тех пор изменён')), h('span', null, ref.text)), extra)
}
const DECIDED = { waiting: ['Вступит в силу вместе с ТЗ', 'new'], accepted: ['Действует', 'ok'], rejected: ['Не принято', 'no'] }
const decidedTag = (d) => h('span', { cls: `tag ${DECIDED[d.state][1]}` }, DECIDED[d.state][0])
/** Низ окна ответа: писать ли вместе с вопросом, в какой раздел и что в итоге появится в ТЗ. */
function askResult(s, question, area) {
  const to = h('select', { 'aria-label': 'Раздел ТЗ' }, ['rules', 'screen', 'access', 'accept'].map((k) => h('option', { value: k }, fieldsOf(s.id)[k])))
  let own = false
  const both = h('input', { type: 'checkbox', role: 'switch', cls: 'switch', onchange: () => { own = true; draw() } })
  const line = h('p')
  const draw = () => {
    const t = area.value.trim()
    // короткий ответ без вопроса не понять, поэтому сам предлагаем записать их вместе
    if (!own) both.checked = t.length < 60
    line.textContent = t ? (both.checked ? `${flat(question)} Ответ: ${t}` : t) : 'Напишите ответ, и здесь будет видно, что попадёт в ТЗ'
    line.classList.toggle('mute', !t)
  }
  area.addEventListener('input', draw)
  draw()
  const el = h('div', { cls: 'result' }, h('label', { cls: 'setline' }, h('span', { cls: 'grow' }, h('b', null, 'Записать вместе с вопросом'), h('small', { cls: 'mute' }, 'Чтобы короткий ответ был понятен')), both),
    h('div', { cls: 'preview' }, h('div', { cls: 'row' }, h('small', { cls: 'mute' }, 'Появится в ТЗ, раздел'), to), line))
  return { el, get body() { return { field: to.value, with_question: both.checked } } }
}
/** Вопросы, на которые к этой редакции уже ответили. */
const solvedAsk = (s, ed, now) => s.notes.filter((n) => n.decision && n.ref?.field === 'ask' && n.decision.n <= ed.n && n.decision.state !== 'rejected' && !now.some((x) => flat(x) === n.ref.text))
const solvedList = (list) => h('ul', { cls: 'solvedlist' }, list.map((n) => h('li', null, ic('check'), h('div', null, h('p', { cls: 'q' }, n.ref.text), h('p', null, h('b', null, 'Ответ: '), n.decision.text), h('p', { cls: 'small mute' }, `${name(n.decision.by)}, ${when(n.decision.at)} `, h('button', { type: 'button', cls: 'link small', onclick: () => { S.open.add(n.id); jump(`note-${n.id}`) } }, 'Обсуждение'))))))
const solvedBox = (list, title, open) => h('details', { cls: 'solvedq', open }, h('summary', null, ic('check'), `${title}: ${list.length}`), solvedList(list))
/** Последнее, что сказал человек в ветке: обычно это и есть ответ. */
/** Что это за тема. Обычный комментарий без метки. */
const MARK = { ask: ['Вопрос', 'help', 'ask'], fix: ['Исправить', 'edit', 'new'], gap: ['Нет экрана', 'alert', 'ask'] }
const markTag = (m) => m && h('span', { cls: `tag ${m.done ? 'ok' : MARK[m.kind][2]}` }, ic(m.done ? 'check' : MARK[m.kind][1]), m.done ? 'Экран решён' : MARK[m.kind][0])
/** Вопрос, на который отвечает ветка: пункт «Решить» или само сообщение с меткой. */
const askedIn = (n) => n.ref ?? ((n.mark?.kind === 'ask' || n.mark?.kind === 'fix') && n.text ? { field: 'ask', text: flat(n.text) } : null)
const lastSaid = (s, n) => [n, ...s.notes.filter((x) => x.parent_id === n.id)].filter((x) => x.text && S.users[x.author]?.human).at(-1)?.text
/** Ответ на вопрос из «Решить»: сразу решением или комментарием, если ещё не договорились. */
function answerDialog(s, question, thread) {
  const key = `answer:${s.id}:${flat(question)}`
  const area = draft(key, h('textarea', { required: true, rows: 4, maxLength: 1000, placeholder: 'Напишите так, чтобы было понятно без вопроса' }))
  const res = askResult(s, question, area)
  const done = async (text) => { delete S.drafts[key]; d.close(); toast(text); await refresh() }
  const talk = act(async () => {
    if (!area.reportValidity()) return
    await api('POST', `/screens/${encodeURIComponent(s.id)}/notes`, thread ? { text: area.value, reply_to: thread.id } : { text: area.value, about: { field: 'ask', text: flat(question) } })
    await done('Ответ в обсуждении. Вопрос останется, пока не запишете решение')
  })
  const votes = s.proposal?.votes.length
  const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => {
    const r = await api('POST', `/screens/${encodeURIComponent(s.id)}/answer`, { question, text: area.value, ...res.body, base_n: s.latest_n })
    S.tab[s.id] = 'new'
    await done(r.left ? `Решение записано. Осталось: ${plural(r.left, 'вопрос', 'вопроса', 'вопросов')}` : 'Решение записано. Вопросов больше нет, ТЗ можно согласовать')
  }) }, h('h2', null, 'Ответ на вопрос'), h('div', { cls: 'quote q' }, h('div', null, h('span', null, question))),
    h('label', { cls: 'f' }, h('span', null, 'Ваш ответ'), area),
    res.el,
    h('div', { cls: 'pick2' },
      h('button', { cls: 'btn pri', type: 'submit' }, ic('check'), h('span', null, h('b', null, 'Это решение'), h('small', null, 'Записать в ТЗ, вопрос отметится решённым'))),
      h('button', { cls: 'btn', type: 'button', onclick: talk }, ic('talk'), h('span', null, h('b', null, 'Сначала обсудить'), h('small', null, 'Отправить комментарием, вопрос останется')))),
    h('p', { cls: 'mute small' }, `Отдельно за решение голосовать не нужно: все согласуют ТЗ целиком.${votes ? ` Прежние голоса сбросятся: ${votes}.` : ''}`),
    h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn ghost', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d); openDialog(d); area.focus()
}
/** Вопрос этой ветки ещё стоит в ТЗ, и человек может записать на него ответ. */
const openAsk = (s, root) => root?.ref?.field === 'ask' && !root.resolved_at && !root.issue && S.me.canVote && (s.proposal ?? s.actual)?.spec.ask.some((t) => flat(t) === root.ref.text)
/** Из ветки можно записать решение в ТЗ: она про вопрос из «Решить» или сама отмечена вопросом. */
const canDecide = (s, root) => openAsk(s, root) || (root && !root.ref && !root.resolved_at && !root.issue && !s.theme && S.me.canVote && !!askedIn(root) && !!(s.proposal ?? s.actual))
/** said: сообщение из ветки, текст которого берём за основу ответа. */
function decideDialog(s, n, said) {
  const ref = askedIn(n), ask = ref.field === 'ask'
  const area = h('textarea', { required: true, rows: 3, maxLength: ['goal', 'access'].includes(ref.field) ? 4000 : 1000, placeholder: ask ? 'Готовым правилом, чтобы было понятно без вопроса' : '' })
  area.value = ask ? (said ?? '').slice(0, 1000) : ref.text
  const res = ask && askResult(s, ref.text, area)
  const votes = s.proposal?.votes.length
  const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => {
    await api('POST', `/notes/${n.id}/decide`, { text: area.value, ...(res ? res.body : {}), base_n: s.latest_n })
    d.close(); S.tab[s.id] = 'new'; S.open.delete(n.id); toast(ask ? 'Ответ записан в ТЗ. Согласуете всё ТЗ сразу, когда вопросов не останется' : 'Пункт изменён в новой редакции ТЗ'); await refresh()
  }) }, h('h2', null, ask ? 'Записать ответ' : 'Изменить пункт'), h('div', { cls: `quote ${ask ? 'q' : ''}` }, h('div', null, h('small', null, ic(SPEC[ref.field]), fieldsOf(s.id)[ref.field]), h('span', null, ref.text))),
    h('label', { cls: 'f' }, h('span', null, ask ? 'Ответ' : 'Новый текст пункта'), area, said && h('small', { cls: 'mute' }, said.length > 1000 ? 'Сообщение длиннее 1000 знаков, взято начало. Оставьте только итог' : 'Взят из обсуждения, можно поправить')), res && res.el,
    h('p', { cls: 'mute small' }, `Отдельно за ответ голосовать не нужно: все согласуют ТЗ целиком.${votes ? ` Прежние голоса сбросятся: ${votes}.` : ''}`),
    h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Записать'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d); openDialog(d); area.focus()
}
/** Решения по экрану: что спросили, что ответили и чем кончилось. */
function decisionsBox(s) {
  const list = s.notes.filter((n) => n.decision).sort((a, b) => (a.decision.at < b.decision.at ? 1 : -1))
  return list.length > 0 && h('section', { cls: 'panel decisions', id: 'at-decisions' }, h('h2', null, ic('review'), `Решения (${list.length})`), h('ul', null, list.map((n) => h('li', null, h('small', { cls: 'mute' }, askedIn(n)?.field === 'ask' ? askedIn(n).text : n.ref ? `Было: ${n.ref.text}` : ''), h('b', null, n.decision.text),
    h('div', { cls: 'row small mute' }, decidedTag(n.decision), h('span', { cls: 'grow' }, `${name(n.decision.by)}, ${when(n.decision.at)}`), h('button', { cls: 'link small', onclick: () => { S.open.add(n.id); jump(`note-${n.id}`) } }, 'Обсуждение'))))))
}
function specView(spec, before, fields = FIELDS, s = null, ed = null) {
  const out = []
  for (const [k, label] of Object.entries(fields)) {
    const now = [].concat(spec[k]).filter(Boolean)
    const was = before ? [].concat(before[k]).filter(Boolean) : null
    // решённые вопросы не исчезают: остаются здесь с галочкой и ответом
    const solved = k === 'ask' && s && ed ? solvedAsk(s, ed, now) : []
    const gone = was ? was.filter((x) => !now.includes(x) && !solved.some((n) => n.ref.text === flat(x))) : []
    if (!now.length && !gone.length) { if (solved.length) out.push(solvedBox(solved, 'Вопросы решены')); continue }
    const mark = (x) => [was && !was.includes(x) ? h('span', { cls: 'add' }, swatch(x)) : swatch(x), s && talkBtn(s, k, x), s && ed && by(s, ed, k, x)]
    const items = [...now.map(mark), ...gone.map((x) => h('span', { cls: 'del' }, x))]
    const body = Array.isArray(spec[k]) ? h('ul', null, items.map((x, i) => h('li', { 'data-item': now[i] && `${k}:${flat(now[i])}` }, x))) : items.map((x, i) => h('p', { 'data-item': now[i] && `${k}:${flat(now[i])}` }, x))
    out.push(k === 'ask' && now.length ? h('div', { cls: 'questions', id: s && `at-spec-${k}` }, h('h3', null, ic('help'), 'Решить до согласования', s && shareBtn(s, `spec-${k}`, 'Решить')), solved.length > 0 && h('p', { cls: 'small' }, `Решено ${solved.length} из ${solved.length + now.length}`), body, s && S.me.canVote && h('p', { cls: 'small askhow' }, 'Ответ можно сразу записать в ТЗ как решение или сначала обсудить.')) : h('div', { id: s && `at-spec-${k}` }, h('h3', null, ic(SPEC[k] ?? 'file'), label, s && shareBtn(s, `spec-${k}`, label)), body))
    if (now.length && solved.length) out.push(solvedBox(solved, 'Уже решено', true))
  }
  return h('div', { cls: 'spec' }, out.length ? out : h('p', { cls: 'mute' }, 'ТЗ ещё не написано'))
}

// ---------- экран ----------
/** Колонка выше окна прилипает нижним краем, иначе её низ не увидеть, пока не прокрутишь всё ТЗ. */
const pinned = (el) => { const fit = () => { el.style.top = `${Math.min(12, innerHeight - el.offsetHeight - 12)}px` }; new ResizeObserver(fit).observe(el); return el }
// ---------- связанные экраны ----------
const LSTATE = { accepted: ['Согласован', 'ok'], changing: ['Есть новое предложение', 'new'], proposed: ['Ждёт согласования', ''], empty: ['Нет ТЗ', ''] }
const saveLinks = async (ops, text) => { await api('POST', '/flow', { ops }); toast(text); await refresh() }
/** Снимок крупно рядом с маленьким: наведением, с клавиатуры или касанием картинки. Мышь на него не попадает, список под ним остаётся рабочим. */
const peek = (() => {
  const img = h('img', { alt: '' }), text = h('p'), box = h('div', { cls: 'peek', popover: 'manual', 'aria-hidden': 'true' }, img, text)
  let at = null, timer
  const hide = () => { clearTimeout(timer); at = null; if (box.isConnected && box.matches(':popover-open')) box.hidePopover() }
  const place = () => {
    if (!at) return
    const b = at.getBoundingClientRect(), w = box.offsetWidth, t = box.offsetHeight
    const x = b.right + 12 + w < innerWidth ? b.right + 12 : b.left - 12 - w > 0 ? b.left - 12 - w : (innerWidth - w) / 2
    box.style.left = `${Math.max(8, x)}px`
    box.style.top = `${Math.max(8, Math.min(b.top + b.height / 2 - t / 2, innerHeight - t - 8))}px`
  }
  img.addEventListener('load', place)
  addEventListener('hashchange', hide); addEventListener('scroll', hide, { passive: true, capture: true })
  document.addEventListener('pointerdown', hide); document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide() })
  document.addEventListener('pointermove', () => { if (at && !at.isConnected) hide() })
  const show = (el, src, lines, wait) => { hide(); at = el; timer = setTimeout(() => {
    if (!el.isConnected) return
    if (img.getAttribute('src') !== src) img.src = src
    text.replaceChildren(...lines.filter(Boolean).map((x, i) => h(i ? 'small' : 'b', null, x)))
    if (!box.isConnected) document.body.append(box)
    box.showPopover(); place()
  }, wait) }
  /** el показывает снимок, картинка внутри него открывает его касанием. */
  return (el, src, lines) => {
    if (!src) return el
    el.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && show(el, src, lines, 120)); el.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hide())
    el.addEventListener('focus', () => el.matches(':focus-visible') && show(el, src, lines, 0)); el.addEventListener('blur', hide)
    let touch = false
    const pic = el.querySelector('.lpic')
    pic?.addEventListener('pointerdown', (e) => { touch = e.pointerType !== 'mouse' })
    pic?.addEventListener('click', (e) => { if (touch) { e.preventDefault(); show(el, src, lines, 0) } })
    return el
  }
})()
function linksBox(s) {
  const { from, to } = s.links, can = S.me.canVote
  const shot = (id) => { const x = S.list.find((e) => e.id === id), sha = x?.phone_sha ?? x?.tablet_sha; return sha ? `/files/${sha}` : null }
  const thumb = (src) => h('span', { cls: 'lpic' }, src ? h('img', { src, alt: '', loading: 'lazy' }) : h('span', { cls: 'no' }, ic('image')))
  const card = (l, back) => {
    const x = l.screen
    if (!x) return h('span', { cls: 'lcard none' }, h('span', { cls: 'lpic' }, h('span', { cls: 'no' }, ic('help'))), h('span', { cls: 'grow' }, h('b', null, l.action), h('small', null, `${l.no_screen ? 'Экран не нужен' : 'Экран не указан'}${l.note ? `: ${l.note}` : ''}`)))
    const [t, c] = x.do_not_build ? ['Не делаем', 'no'] : LSTATE[x.state], src = shot(x.id)
    const near = l.near.length > 0 && `${back ? 'До этого' : 'Дальше'}: ${l.near.slice(0, 3).map((n) => full(n)).join(', ')}${l.near.length > 3 ? ` и ещё ${l.near.length - 3}` : ''}`
    // действие пишем, только когда оно не повторяет название экрана
    const act = l.action.replace(/^[⋯+]\s*→\s*/, ''), same = x.title.toLowerCase().includes(act.toLowerCase())
    return peek(h('a', { cls: 'lcard', href: url(x.id) }, thumb(src), h('span', { cls: 'grow' }, h('b', null, full(x)), !same && h('small', { cls: 'lact' }, ic('right'), act)), h('i', { cls: `dot ${c}`, role: 'img', 'aria-label': t, title: t })), src, [full(x), `«${l.action}»${l.note ? `: ${l.note}` : ''}`, t, near])
  }
  const row = (back) => (l, i, all) => h('li', { cls: 'lrow', id: `at-link-${back ? 'in' : 'out'}-${l.link_id}` }, card(l, back),
    can && menu(iconBtn('more', 'Действия', null, { 'aria-label': `Действия со связью «${l.action}»` }), [['edit', 'Изменить', () => linkDialog(s, l, back)], !back && !l.screen && [l.no_screen ? 'undo' : 'ban', l.no_screen ? 'Экран нужен' : 'Экран не нужен', act2(() => saveLinks([{ op: 'set', link_id: l.link_id, no_screen: !l.no_screen }], 'Сохранено'))], !back && i > 0 && ['up', 'Выше', act2(() => saveLinks([{ op: 'set', link_id: l.link_id, position: i }], 'Порядок изменён'))], !back && i < all.length - 1 && ['dn', 'Ниже', act2(() => saveLinks([{ op: 'set', link_id: l.link_id, position: i + 2 }], 'Порядок изменён'))],
      '-', ['trash', 'Удалить', act2(async () => { if (await ask('Удалить связь?', `«${l.action}». ТЗ и голоса не изменятся.`, { label: 'Удалить', danger: true })) await saveLinks([{ op: 'delete', link_id: l.link_id }], 'Связь удалена') }), 'red']]))
  const side = (title, list, back) => h('div', { cls: back ? 'lin' : 'lout' }, h('h3', null, title), list.length ? h('ul', null, list.map(row(back))) : h('p', { cls: 'mute' }, back ? 'Переходы сюда не указаны' : 'Переходы отсюда не указаны'))
  const some = from.length + to.length > 0
  return h('section', { cls: 'panel links', id: 'at-links' }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, ic('branch'), 'Связанные экраны'),
    h('a', { cls: 'icon', href: `#/flow/s-${encodeURIComponent(s.id)}`, 'aria-label': 'Показать на схеме', 'data-tip': 'Показать на схеме' }, ic('flow')), some && can && iconBtn('plus', 'Добавить связь', () => linkDialog(s))),
    some ? h('div', { cls: 'lk' }, side('Откуда', from, true), h('div', { cls: 'lmid' }, h('span', { cls: 'lcard cur', 'aria-current': 'page' }, thumb(shot(s.id)), h('b', null, full(s)))), side('Куда', to, false))
      : [h('p', { cls: 'mute small' }, 'Пока не указано, откуда попадают на этот экран и куда он ведёт.'), can && h('button', { type: 'button', cls: 'btn sm', onclick: () => linkDialog(s) }, ic('plus'), 'Добавить связь')])
}
function linkDialog(s, l, back = false) {
  const action = h('input', { required: true, maxLength: 200, value: l?.action ?? null, placeholder: 'Как на кнопке, например «Резерв в магазине»' })
  const note = h('input', { maxLength: 200, value: l?.note ?? null, placeholder: 'Необязательно, например «через окно выбора срока»' })
  const all = S.list.filter((x) => isScreen(x.id) && x.id !== s.id).map((x) => [x.id, full(x)])
  let dir = back ? 'in' : 'out', sel
  const slot = h('div'), label = h('span')
  // у входящей связи меняется только её конец «куда», а он и есть этот экран
  const pick = () => { sel = combo(dir === 'out' ? [['', 'Экран не указан'], ...all] : [['', 'Выберите экран'], ...all], sel?.value ?? (dir === 'out' ? (l?.screen?.id ?? '') : ''), 'Экран'); slot.replaceChildren(sel.el); label.textContent = dir === 'out' ? 'Куда ведёт' : 'Откуда попадают' }
  pick()
  const seg = !l && h('div', { cls: 'seg', role: 'group', 'aria-label': 'Направление' }, [['out', 'С этого экрана'], ['in', 'На этот экран']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === dir), onclick: (e) => { dir = k; for (const b of seg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); pick() } }, t)))
  const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => {
    const v = { action: action.value, note: note.value }
    if (!l && dir === 'in' && !sel.value) return toast('Выберите экран, с которого сюда попадают')
    const op = l ? { op: 'set', link_id: l.link_id, ...v, ...(back ? {} : { to: sel.value || null }) } : dir === 'out' ? { op: 'add', from: s.id, to: sel.value || null, ...v } : { op: 'add', from: sel.value, to: s.id, ...v }
    await api('POST', '/flow', { ops: [op] })
    d.close(); toast(l ? 'Связь изменена' : 'Связь добавлена'); await refresh()
  }) }, h('h2', null, l ? 'Изменить связь' : 'Новая связь'), seg, back && h('p', { cls: 'mute small' }, `Откуда: ${full(l.screen)}`),
    h('label', { cls: 'f' }, h('span', null, 'Действие'), action), !back && h('div', { cls: 'f' }, label, slot), h('label', { cls: 'f' }, h('span', null, 'Пояснение'), note),
    h('p', { cls: 'mute small' }, 'Редакция ТЗ и голоса от этого не меняются.'),
    h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, l ? 'Сохранить' : 'Добавить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d); openDialog(d); action.focus()
}

// ---------- предложенный снимок ----------
/** Стоящие снимки меняет владелец прототипа, остальные предлагают. */
const ownsShots = () => S.owners.includes(S.me.id)
const ownersText = () => S.owners.map(name).join(', ')
const OFFER = { waiting: ['Ждёт решения', 'ask'], taken: ['Снимок заменён', 'ok'], declined: ['Не подошёл', 'no'] }
const offerTag = (x) => h('span', { cls: `tag ${OFFER[x.state][1]}` }, OFFER[x.state][0])
const offerSides = (x) => sidesOf('').filter(([k]) => x[k])
/** Сравнение: пока не решили, слева то, что стоит сейчас, потом то, что стояло тогда. */
function offerPairs(s, x) {
  const cur = s.proposal ?? s.actual
  const pic = (sha, label) => h('figure', null, h('figcaption', null, label), sha ? shot(sha, label) : h('p', { cls: 'mute small nopic' }, 'Снимка нет'))
  return offerSides(x).map(([k, l]) => h('div', { cls: 'pair' }, h('b', { cls: 'side-l' }, ic(SIDE[l]), l), h('div', { cls: 'pair2' },
    x.state === 'waiting' ? pic(cur?.[`${k}_sha`], 'Сейчас') : pic(x.old[k], 'Было'), pic(x[k], 'Предложено'))))
}
function offerDialog(s, n) {
  const x = n.shots, own = ownsShots() && x.state === 'waiting'
  const votes = s.proposal?.votes.length
  const why = h('textarea', { rows: 2, required: true, maxLength: 2000, placeholder: 'Что поправить', 'aria-label': 'Почему не подходит' })
  const send = async (b, text) => { await api('POST', `/notes/${n.id}/shots`, b); d.close(); if (b.take) S.tab[s.id] = 'new'; toast(text); await refresh() }
  const no = h('form', { cls: 'offerend', hidden: true, onsubmit: act(() => send({ take: false, reason: why.value }, 'Ответ записан в обсуждение, снимок остался прежним')) }, h('label', { cls: 'f' }, h('span', null, 'Почему не подходит'), why), h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Отправить'), h('button', { cls: 'btn', type: 'button', onclick: () => { no.hidden = true; yes.hidden = false } }, 'Назад')))
  const hint = own && h('p', { cls: 'mute small' }, `Получится новая редакция ТЗ с этим снимком, текст ТЗ не изменится.${votes ? ` Прежние голоса сбросятся: ${votes}.` : ''} В файл прототипа правку перенесите сами.`)
  const yes = h('div', { cls: 'offerend' },
    h('div', { cls: 'row dlgend' }, own && [h('button', { cls: 'btn pri', type: 'button', onclick: act(() => send({ take: true, base_n: s.latest_n }, 'Снимок заменён. Не забудьте обновить прототип')) }, ic('check'), 'Заменить'), h('button', { cls: 'btn danger', type: 'button', onclick: () => { yes.hidden = true; no.hidden = false; why.focus() } }, ic('x'), 'Не подходит')], h('button', { cls: 'btn', type: 'button', onclick: () => { d.close(); S.open.add(n.id); jump(`note-${n.id}`) } }, ic('talk'), 'Обсудить')))
  const d = h('dialog', { cls: 'wide offerdlg', onclose: () => d.remove() }, h('h2', null, 'Предложен новый снимок'), h('p', { cls: 'mute small' }, `${name(n.author)}, ${when(n.at)}`), h('p', null, linkify(n.text)),
    x.changed && x.state === 'waiting' && h('p', { cls: 'warnline' }, ic('alert'), 'Снимок на экране с тех пор изменился. Проверьте, что замена не вернёт старый вид'),
    h('div', { cls: 'pairs' }, offerPairs(s, x)), x.state === 'waiting' && !own && h('p', { cls: 'mute small' }, `Решает ${ownersText()}. До этого на экране остаётся текущий снимок`), hint, yes, no)
  document.body.append(d); openDialog(d)
}
/** Плашка под снимками: предложение видно, но на место снимка оно не встаёт. */
const offerBars = (s) => s.notes.filter((n) => n.shots?.state === 'waiting').map((n) => h('button', { type: 'button', cls: 'offerbar', onclick: () => offerDialog(s, n) },
  offerSides(n.shots).map(([k]) => h('img', { src: `/files/${n.shots[k]}`, alt: '' })), h('span', { cls: 'grow' }, h('b', null, 'Предложен новый снимок'), h('small', null, `${name(n.author)}: ${n.text}`), h('small', { cls: 'mute' }, ownsShots() ? 'Ждёт вашего решения' : `Решает ${ownersText()}`)), h('span', { cls: 'btn sm' }, 'Сравнить')))
/** То же в ветке обсуждения. */
const offerCard = (s, n) => h('div', { cls: 'offer' }, h('div', { cls: 'row small' }, h('b', null, ic('image'), 'Предложенный снимок'), offerTag(n.shots), n.shots.changed && n.shots.state === 'waiting' && h('span', { cls: 'tag ask' }, 'Снимок с тех пор изменился')),
  h('div', { cls: 'offerpics' }, offerSides(n.shots).map(([k, l]) => h('button', { type: 'button', cls: 'plain', 'aria-label': `Сравнить: ${l}`, onclick: () => offerDialog(s, n) }, h('img', { src: `/files/${n.shots[k]}`, alt: l }))), h('button', { type: 'button', cls: 'btn sm', onclick: () => offerDialog(s, n) }, 'Сравнить')),
  n.shots.state !== 'waiting' && h('p', { cls: 'small' }, `${name(n.shots.by)}, ${when(n.shots.at)}. `, n.shots.state === 'taken' ? `Стоит с редакции ${n.shots.n}.${ownsShots() ? ' Не забудьте обновить прототип' : ''}` : `Причина: ${n.shots.reason}`))
function suggestDialog(s) {
  const cur = s.proposal ?? s.actual, shots = {}
  let busy = 0
  const send = h('button', { cls: 'btn pri', type: 'submit', disabled: true }, ic('send'), 'Предложить')
  const sync = () => (send.disabled = busy > 0 || !Object.keys(shots).length)
  const side = ([k, label]) => {
    const key = `${k}_sha`, pic = h('div')
    const undo = h('button', { type: 'button', cls: 'link', onclick: () => { delete shots[key]; show() } }, 'Убрать')
    const pick = h('button', { type: 'button', cls: 'link', onclick: () => input.click() })
    const show = () => { pic.replaceChildren(shots[key] ? h('img', { src: `/files/${shots[key]}`, alt: label }) : h('span', { cls: 'mute small' }, 'Без изменений')); pick.textContent = shots[key] ? 'Другой файл' : 'Выбрать'; undo.hidden = !shots[key]; sync() }
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true, 'data-side': k, onchange: async () => {
      if (!input.files[0]) return
      busy++; sync(); pick.textContent = 'Загружается'
      try {
        const f = await upload(input.files[0])
        if (!f.mime.startsWith('image/')) throw new Error('Нужна картинка JPG, PNG, WebP или GIF')
        if (f.sha === cur?.[key]) throw new Error('Этот снимок уже стоит на экране')
        shots[key] = f.sha
      } catch (e) { toast(e.message) } finally { busy--; input.value = ''; show() }
    } })
    show()
    return h('div', { cls: 'drop' }, pic, h('div', null, h('b', { cls: 'side-l' }, ic(SIDE[label]), label), h('div', null, pick, undo), input))
  }
  const area = draft(`offer:${s.id}`, h('textarea', { required: true, rows: 3, maxLength: 2000, placeholder: 'Например: добавлено фото товара, как в приложении' }))
  const d = h('dialog', { cls: 'metadlg', onclose: () => d.remove() }, h('form', { onsubmit: act(async () => {
    const r = await api('POST', `/screens/${encodeURIComponent(s.id)}/shots`, { ...shots, text: area.value })
    delete S.drafts[`offer:${s.id}`]
    d.close(); toast(`Снимок предложен. Решает ${r.waiting.join(', ')}`); await refresh()
  }) }, h('h2', null, 'Предложить снимок'), h('p', { cls: 'mute small' }, `Текущий снимок останется на месте, пока ${ownersText()} не нажмёт «Заменить».`),
    h('div', { cls: 'uploads' }, sidesOf(s.id).map(side)), h('label', { cls: 'f' }, h('span', null, 'Что изменилось'), withNames(area)),
    h('div', { cls: 'row dlgend' }, send, h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d); openDialog(d)
}
/** Живая страница UI kit в изолированном окне. Ширину можно примерить под телефон и планшет. */
function kitPage(ed, before) {
  if (!ed?.page_sha) return null
  const frame = h('iframe', { src: `/files/${ed.page_sha}`, title: `UI kit, редакция ${ed.n}` })
  const wide = [['', 'Вся ширина', 'open'], ['390px', 'Телефон', 'proto'], ['768px', 'Планшет', 'tablet']]
  const size = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Ширина' }, wide.map(([w, l, i]) => h('button', { 'aria-pressed': String(!w), 'aria-label': l, 'data-tip': l, onclick: (e) => { frame.style.maxWidth = w || 'none'; for (const b of size.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)) } }, ic(i === 'open' ? 'desktop' : i))))
  return h('section', { cls: 'panel kitlive', id: 'at-page', 'data-key': `${ed.n}:${ed.page_sha}:${before?.n ?? ''}` }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, ic('kit'), 'Живая страница'), before && before.page_sha !== ed.page_sha && h('span', { cls: 'tag new' }, 'Страница изменилась'), size,
    h('a', { cls: 'btn', href: `/files/${ed.page_sha}`, target: '_blank', rel: 'noopener' }, ic('open'), 'Открыть отдельно'), iconLink('download', 'Скачать HTML', `/files/${ed.page_sha}/raw`, `vistegra-ui-kit-v${ed.n}.html`)), h('div', { cls: 'kitframe' }, frame))
}
const iconLink = (icon, label, href, file) => h('a', { cls: 'icon', href, download: file, 'aria-label': label, 'data-tip': label }, ic(icon))
async function screenPage(id) {
  const s = await api('GET', `/screens/${encodeURIComponent(id)}`)
  const draw = () => {
    const { actual, proposal } = s
    const both = actual && proposal
    const tab = both ? (S.tab[id] ?? 'new') : proposal ? 'new' : 'now'
    const ed = tab === 'new' ? proposal : actual
    const before = tab === 'new' && both ? actual : null
    const order = S.list.filter((x) => x.id !== KIT)
    const i = order.findIndex((x) => x.id === id)
    const go = (d, label) => id !== KIT && order[i + d] ? h('a', { cls: 'btn sq', href: url(order[i + d].id), 'aria-label': `${label}: ${order[i + d].title}` }, ic(d < 0 ? 'left' : 'right')) : null
    const shots = []
    for (const [side, label] of sidesOf(id)) {
      const cur = ed?.[`${side}_sha`]
      const old = before?.[`${side}_sha`]
      if (before && old !== cur && old) shots.push(h('figure', null, h('figcaption', null, ic(SIDE[label]), `${label}: было`), shot(old, `${label}, было`)))
      if (cur) shots.push(h('figure', null, h('figcaption', null, ic(SIDE[label]), before && old !== cur ? `${label}: стало` : label), spotShot(s, side, cur, label)))
    }
    const choice = both && h('div', { cls: 'seg', role: 'group', 'aria-label': 'Редакция' }, [['new', 'Предложение'], ['now', 'Действует сейчас']].map(([t, l]) => h('button', { 'aria-pressed': String(tab === t), onclick: () => { S.tab[id] = t; view.render() } }, l)))
    const live = id === KIT && kitPage(ed, before)
    const meta = [s.group, s.base].filter(Boolean).join(' · ')
    shell(id === KIT ? 'kit' : 'map',
      id !== KIT && h('div', { cls: 'row nav' }, h('a', { cls: 'btn ghost back', href: '#/' }, ic('left'), 'К карте'), h('span', { cls: 'grow' }), go(-1, 'Предыдущий'), go(1, 'Следующий')), themeBars(s), id !== KIT && markBar(s),
      h('div', { cls: 'row' }, h('h1', { cls: 'grow' }, full(s)), shareBtn(s, '', '', 'Поделиться')),
      id === KIT ? h('p', { cls: 'mute' }, 'Единые правила оформления. Все экраны рисуют только по ним.') : h('p', { cls: 'mute' }, meta, ' ', S.me.canVote && h('button', { cls: 'link small', onclick: () => metaDialog(s) }, 'Изменить'), S.me.canVote && isScreen(id) && !s.backlog && s.dev !== 'done' && [' · ', h('button', { cls: 'link small', onclick: () => laterDialog([id]) }, 'В бэклог')]),
      s.backlog && h('section', { cls: 'panel laterbar' }, ic('archive'), h('div', { cls: 'grow' }, h('b', null, 'В бэклоге: сейчас не делаем'), h('p', null, s.backlog.why), h('p', { cls: 'mute small' }, [s.backlog.back && `Вернуться: ${s.backlog.back}`, `${name(s.backlog.by)}, ${when(s.backlog.at)}`].filter(Boolean).join('. '))), S.me.canVote && h('button', { cls: 'btn', onclick: () => backDialog([id]) }, ic('undo'), 'Вернуть в план')),
      s.plan.length > 0 && h('p', { cls: 'small' }, 'План: ', s.plan.map((p, i) => [i > 0 && '; ', h('a', { href: `#/project/b-${p.stage_id}` }, `${p.n}. ${p.title}`), p.done_at ? ', готово' : p.due ? `, до ${day(p.due)}` : ''])),
      s.steps?.length > 0 && h('p', { cls: 'small' }, 'Шаги процессов: ', s.steps.map((x, i) => [i > 0 && '; ', h('a', { href: `#/schemes/${encodeURIComponent(x.process)}/${x.node}` }, x.kind === 'group' ? `Общая схема, «${x.title}»` : `${x.codes.join(', ') || x.process} ${x.title}`)])),
      s.off_schemes && h('p', { cls: 'small mute' }, 'На схемах этого экрана нет'),
      live && [choice, live],
      h('div', { cls: `screen ${live ? 'kit' : ''}` },
        !live && pinned(h('div', { cls: 'shotcol' }, choice,
          h('div', { cls: 'panel', id: 'at-shots' }, id !== KIT && offerBars(s), shots.length ? h('div', { cls: 'shots' }, shots) : h('p', { cls: 'mute' }, 'Снимков нет'),
            shots.length > 0 && h('p', { cls: 'markhint small', role: 'status', hidden: true }, matchMedia('(pointer: coarse)').matches ? 'Коснитесь нужного места на снимке' : 'Обведите место на снимке мышью. Отменить: Esc'),
            shots.length > 0 && h('button', { cls: 'btn ghost sm markbtn', 'aria-pressed': 'false', onclick: (e) => marking(e.currentTarget.getAttribute('aria-pressed') !== 'true') }, ic('spot'), 'Отметить место'),
            id !== KIT && S.me.canVote && (ownsShots() || !shots.length) && h('button', { cls: 'btn ghost sm', onclick: () => metaDialog(s, true) }, ic('image'), shots.length ? 'Заменить снимки' : 'Добавить снимки'),
            !isGuestMe() && ed?.piece_sha && tab === 'new' && h('button', { cls: 'btn ghost sm', onclick: act(async () => { toast('Собираю предложение'); const r = await api('POST', '/builds', { draft: id }); location.hash = `#/play/${encodeURIComponent(id)}?build=${r.build.n}` }) }, ic('proto'), 'Посмотреть предложение'),
            s.walk && h('a', { cls: 'btn ghost sm', href: s.walk, target: '_blank', rel: 'noopener' }, ic('open'), 'Открыть в прототипе'),
            id !== KIT && !ownsShots() && shots.length > 0 && h('button', { cls: 'btn ghost sm', onclick: () => suggestDialog(s) }, ic('image'), 'Предложить снимок')), looksBox(s), isScreen(id) && linksBox(s))),
        h('div', null,
          s.draft && h('a', { cls: `panel aibar ${s.draft.status === 'waiting' ? 'wait' : 'ready'}`, href: `${url(id)}/edit` }, s.draft.status === 'waiting' ? h('span', { cls: 'spin' }) : h('span', { cls: 'media' }, ic('ai')), h('span', { cls: 'grow' }, h('b', null, s.draft.status === 'waiting' ? 'Ждём агента' : 'Агент заполнил черновик'), h('p', { cls: 'mute small' }, s.draft.status === 'waiting' ? 'Он заполняет поля ТЗ' : 'Прочитайте поля и предложите ТЗ. Черновик видите только вы')), s.draft.status === 'waiting' ? ic('right') : h('span', { cls: 'btn pri' }, 'Проверить', ic('right'))),
          h('section', { cls: 'panel', id: 'at-spec' }, editionHead(s, ed, tab), ed ? specView(ed.spec, before?.spec, fieldsOf(id), s, ed) : null,
            tab === 'new' ? voteBox(s, proposal) : null,
            tab !== 'new' && S.me.canVote && h('p', null, h('a', { cls: 'btn', href: `${url(id)}/edit` }, ic('edit'), ed ? 'Предложить изменение' : 'Написать ТЗ'))),
          actual && !actual.skip && id !== KIT && devBox(s),
          decisionsBox(s), notesBox(s), historyBox(s))))
  }
  return Object.assign(draw, { themes: s.themes })
}
function editionHead(s, ed, tab) {
  if (!ed) return h('p', { cls: 'mute' }, 'Действующей редакции нет. Последнее предложение отклонили.')
  const was = tab === 'new' ? s.actual?.piece_sha : ed.piece_sha
  return [h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, ic(s.id === KIT ? 'kit' : 'file'), `${s.id === KIT ? 'UI kit' : 'ТЗ'}, редакция ${ed.n}`), h('span', { cls: `tag ${tab === 'new' ? 'new' : 'ok'}` }, tab === 'new' ? 'Ждёт согласования' : 'Действует')),
    h('p', { cls: 'mute small' }, `${name(ed.author)}, ${when(ed.at)}${ed.accepted_at ? `. Согласовано ${when(ed.accepted_at)}` : ''}`),
    ed.why && h('p', null, 'Почему: ', ed.why),
    ed.piece_sha && h('p', { cls: 'small' }, ic('proto'), ed.piece_sha === was ? ' Кусочек прототипа есть' : h('span', { cls: 'tag new' }, was ? 'Кусочек прототипа изменён' : 'Новый кусочек прототипа')),
    ed.kit_n && h('p', { cls: 'small' }, h('a', { href: url(KIT) }, `Нарисован по UI kit, редакция ${ed.kit_n}`), s.kit && s.kit.n > ed.kit_n && [' ', h('span', { cls: 'tag ask' }, `UI kit обновился до ${s.kit.n}`)]),
    ed.skip && h('p', null, h('span', { cls: 'tag no' }, tab === 'new' ? 'Предлагают не делать этот экран' : 'Решено не делать'))]
}
/** «Не согласен»: выбираем разделы и к каждому пишем, что не так. Замечания становятся ветками. */
function objectDialog(s, p) {
  const ids = Object.entries(fieldsOf(s.id)).filter(([k]) => k !== 'ask').map(([k, l]) => [k, l, SPEC[k]]).concat([['shots', 'Снимки', 'image'], ['other', 'Другое', 'talk']])
  const rows = new Map()
  const box = h('div', { cls: 'objs' })
  const hint = h('p', { cls: 'mute small' }, 'Нажмите раздел, с которым не согласны. Можно несколько.')
  const send = h('button', { cls: 'btn pri', type: 'submit', disabled: true }, 'Отправить')
  const sync = () => { hint.hidden = rows.size > 0; send.disabled = !rows.size; send.textContent = rows.size > 1 ? `Отправить (${rows.size})` : 'Отправить' }
  const add = (k, label, icon) => {
    const items = [].concat(p.spec[k] ?? []).filter(Boolean)
    const area = h('textarea', { rows: 2, required: true, maxLength: 1000, placeholder: 'Что не так и как должно быть', 'aria-label': `${label}: что не так` })
    // один пункт выбран сразу, из нескольких выбирает человек
    let item = items.length === 1 ? items[0] : null
    const pick = items.length > 1 ? h('div', { cls: 'objitems', role: 'group', 'aria-label': `${label}: какой пункт` }, [null, ...items].map((x) => h('button', { type: 'button', 'aria-pressed': String(x === item), onclick: (e) => { item = x; for (const b of pick.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); area.focus() } }, x ?? 'Весь раздел'))) : items.length === 1 && h('p', { cls: 'mute small' }, items[0])
    const el = h('div', { cls: 'obj' }, h('b', null, ic(icon), label), pick, area)
    rows.set(k, { el, value: () => ({ field: k, item: item ?? undefined, text: area.value }) })
    box.append(el); area.focus()
  }
  const chips = h('div', { cls: 'objchips', role: 'group', 'aria-label': 'Разделы' }, ids.map(([k, l, i]) => h('button', { type: 'button', 'aria-pressed': 'false', onclick: async (e) => {
    const b = e.currentTarget
    if (rows.has(k)) {
      if (rows.get(k).value().text.trim() && !(await ask('Убрать замечание?', `К разделу «${l}» уже написан текст.`, { label: 'Убрать', danger: true }))) return
      rows.get(k).el.remove(); rows.delete(k); b.setAttribute('aria-pressed', 'false')
    } else { add(k, l, i); b.setAttribute('aria-pressed', 'true') }
    sync()
  } }, ic(i), l)))
  const d = h('dialog', { cls: 'wide', onclose: () => d.remove() }, h('form', { onsubmit: act(async () => {
    await api('POST', `/editions/${p.id}/vote`, { vote: 'no', objections: [...rows.values()].map((x) => x.value()) })
    d.close(); toast('Возражение записано, замечания добавлены в обсуждение'); await refresh()
  }) }, h('h2', null, 'С чем не согласны?'), chips, hint, box, h('div', { cls: 'row dlgend' }, send, h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d); openDialog(d)
}
/** Показывает вопросы, которые мешают согласовать, и подсвечивает их. */
function showAsk() {
  const el = document.getElementById('at-spec-ask')
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash')
  setTimeout(() => el.classList.remove('flash'), 3500)
  el.querySelector('.itemtalk')?.focus({ preventScroll: true })
}
function voteBox(s, p) {
  const mine = p.votes.find((v) => v.user_id === S.me.id)
  const send = (vote, reason) => api('POST', `/editions/${p.id}/vote`, { vote, reason }).then((r) => toast(r.accepted ? 'Согласовали все: ТЗ действует' : vote === 'yes' ? 'Ваше согласие записано' : 'Возражение записано'))
  return [h('h3', { cls: 'votes-h' }, ic('users'), 'Согласование'), h('div', { cls: 'votes' }, Object.values(S.users).filter((u) => u.canVote).map((u) => {
    const v = p.votes.find((x) => x.user_id === u.id)
    return h('div', null, avatar(u.id, v ? (v.vote === 'yes' ? 'ok' : 'bad') : ''), h('span', null, h('b', null, u.name), v ? `: ${v.vote === 'yes' ? 'согласие' : 'против'}, ${when(v.at)}` : ': ответа ещё нет', v?.reason && h('p', { cls: 'why' }, v.reason)))
  })),
  S.me.canVote && h('div', { cls: 'votebar' },
    // вместо серой кнопки, на которую жмут без толку: что мешает и переход туда
    p.blocked && (p.spec.ask.length
      ? h('button', { type: 'button', cls: 'btn todo', onclick: showAsk }, ic('help'), h('span', null, h('b', null, `Сначала ответьте на ${plural(p.spec.ask.length, 'вопрос', 'вопроса', 'вопросов')}`), h('small', null, 'Потом ТЗ можно согласовать. Показать вопросы')), ic('up'))
      : h('a', { cls: 'btn todo', href: `${url(s.id)}/edit` }, ic('edit'), h('span', null, h('b', null, 'Сначала заполните ТЗ'), h('small', null, 'Сейчас оно пустое, согласовать нечего')), ic('right'))),
    !p.blocked && mine?.vote !== 'yes' && h('button', { cls: 'btn pri', onclick: act(async () => { await send('yes'); await refresh() }) }, ic('check'), 'Прочитал и согласен'),
    mine?.vote !== 'no' && h('button', { cls: 'btn danger', onclick: () => objectDialog(s, p) }, ic('x'), 'Не согласен'),
    mine && h('button', { cls: 'btn', onclick: act(async () => { await api('DELETE', `/editions/${p.id}/vote`); toast('Голос отозван'); await refresh() }) }, ic('undo'), 'Отозвать голос'),
    h('a', { cls: 'btn', href: `${url(s.id)}/edit` }, ic('edit'), s.id === KIT ? 'Изменить UI kit' : 'Изменить ТЗ'),
    h('button', { cls: 'link small', onclick: act(async () => { const r = await ask('Отклонить предложение?', s.actual ? 'Продолжит действовать прежняя редакция.' : 'Экран останется без ТЗ, пока не предложат новое.', { label: 'Отклонить', reason: 'Причина', danger: true }); if (r) { await api('POST', `/editions/${p.id}/reject`, { reason: r }); await refresh() } }) }, ic('ban'), 'Отклонить предложение'))]
}
const steps = (s) => {
  const x = S.list.find((e) => e.id === s.id)
  if (!x || x.skip) return null
  const at = STEPS.findIndex((e) => e[0] === x.step)
  return [h('ol', { cls: 'steps', 'aria-label': 'Этапы' }, STEPS.slice(1).map(([k, name, pc], i) => h('li', { cls: i + 1 < at || x.step === 'done' ? 'past' : i + 1 === at ? 'now' : '', 'aria-current': i + 1 === at ? 'step' : null }, h('i', { 'aria-hidden': 'true' }, i + 1 < at || x.step === 'done' ? ic('check') : String(i + 1)), h('span', null, name), h('small', null, `${pc}%`)))),
    x.talks > 0 && h('p', { cls: 'small mute' }, `Обсуждения: решено ${x.talks_done} из ${x.talks}`),
    x.bugs > 0 && h('p', { cls: 'small mute' }, `Ошибки: исправлено ${x.bugs_done} из ${x.bugs}`)]
}
const devBox = (s) => h('section', { cls: 'panel', id: 'at-dev' }, h('h2', null, ic('code'), 'Разработка'), isScreen(s.id) && steps(s),
  s.spec_changed && h('p', null, h('span', { cls: 'tag ask' }, ic('alert'), 'ТЗ изменилось после начала работы')),
  S.me.canDev ? (() => {
    const sel = h('select', { 'aria-label': 'Статус разработки', onchange: async () => { try { await api('POST', `/screens/${encodeURIComponent(s.id)}/dev`, { status: sel.value }); toast('Статус сохранён') } catch (e) { toast(e.message) } await refresh() } }, Object.entries(DEV).map(([k, v]) => h('option', { value: k }, v)))
    sel.value = s.dev
    return [h('label', { cls: 'f' }, sel), s.spec_changed && h('button', { cls: 'link', onclick: act(async () => { await api('POST', `/screens/${encodeURIComponent(s.id)}/dev`, { status: s.dev }); await refresh() }) }, 'Изменения учтены')]
  })() : null)

const fileLink = (f) => { if (f.mime === 'video/mp4') return h('div', { cls: 'clip' }, h('video', { src: `/files/${f.sha}`, controls: true, preload: 'metadata', playsInline: true }), h('small', { cls: 'mute' }, `${f.name}, ${mb(f.size)}`)); const img = f.mime.startsWith('image/'); return h('a', { cls: `file ${img ? 'pic' : ''}`, href: `/files/${f.sha}`, target: '_blank', rel: 'noopener' }, h('span', { cls: 'media' }, img ? h('img', { src: `/files/${f.sha}`, alt: '', loading: 'lazy' }) : ic(f.mime === 'application/zip' ? 'zip' : 'file')), h('span', { cls: 'grow' }, h('b', { cls: 'cut' }, f.name), h('small', null, f.size < 1048576 ? `${Math.max(1, Math.round(f.size / 1024))} КБ` : mb(f.size)))) }
/** step получает подпись хода: видео с телефона грузится и сжимается не сразу. */
async function upload(file, step = () => {}) {
  const video = /^video\//.test(file.type) || /\.(mp4|mov|webm|mkv|3gp|m4v)$/i.test(file.name)
  if (file.size > (video ? 300 : 50) * 1048576) throw new Error(video ? `${file.name}: видео больше 300 МБ. Обрежьте его до нужного момента` : `${file.name}: больше 50 МБ`)
  S.busyFiles++
  try {
    return await new Promise((done, fail) => {
      const x = new XMLHttpRequest()
      x.open('PUT', `/api/files?name=${encodeURIComponent(file.name)}`)
      x.upload.onprogress = (e) => { const p = Math.floor((100 * e.loaded) / e.total); step(p < 100 ? `${p}%` : video ? 'сжимаем' : '') }
      x.onload = () => { let r = {}; try { r = JSON.parse(x.responseText) } catch {} ; x.status < 300 ? done(r) : fail(new Error(r.error ?? 'Файл не загрузился')) }
      x.onerror = () => fail(new Error('Связь прервалась, попробуйте ещё раз'))
      x.send(file)
    })
  } finally { S.busyFiles-- }
}
/** Кнопка «Приложить» со списком файлов. files: массив, который переживает перерисовку. */
function attach(files, accept) {
  const list = h('div', { cls: 'files' })
  const draw = () => list.replaceChildren(...files.map((f) => h('button', { type: 'button', cls: 'chipfile', 'aria-label': `Убрать ${f.name}`, onclick: () => { files.splice(files.indexOf(f), 1); draw() } }, f.name, ic('x'))))
  draw()
  let busy = 0
  const add = async (picked) => {
    for (const f of [...picked]) {
      const step = h('b', null, '')
      const wait = h('span', { cls: 'chipfile wait', role: 'status' }, h('span', { cls: 'cut' }, f.name), step)
      list.append(wait)
      busy++
      try { files.push(await upload(f, (t) => (step.textContent = t))) } catch (e) { toast(e.message) }
      busy--
      wait.remove()
      const more = [...list.querySelectorAll('.wait')]
      draw()
      list.append(...more)
    }
  }
  const pick = h('input', { type: 'file', multiple: true, hidden: true, accept, onchange: async () => { const p = [...pick.files]; pick.value = ''; await add(p) } })
  return { list, pick, get busy() { return busy > 0 } }
}
const REACT = [['yes', 'Согласен', 'thumbup'], ['no', 'Не согласен', 'thumbdown'], ['seen', 'Принято к сведению', 'eye']]
/** Реакции: пустые видны при наведении, на своём сообщении их нет. */
const reacts = (n) => {
  const my = n.reactions?.[S.me.id]
  return h('div', { cls: 'reacts', role: 'group', 'aria-label': 'Реакции' }, REACT.map(([k, label, icon]) => {
    const who = Object.keys(n.reactions ?? {}).filter((u) => n.reactions[u] === k)
    if (!who.length && n.author === S.me.id) return null
    return h('button', { type: 'button', cls: `react r-${k} ${who.length ? 'has' : ''}`, 'aria-pressed': String(my === k), disabled: n.author === S.me.id, 'aria-label': who.length ? `${label}: ${who.map(name).join(', ')}` : label, 'data-tip': who.length ? `${label}: ${who.map(name).join(', ')}` : label, onclick: act(async () => { await api('POST', `/notes/${n.id}/reaction`, { reaction: my === k ? null : k }); await refresh() }) }, ic(icon), who.length > 0 && h('span', { cls: 'faces', 'aria-hidden': 'true' }, who.map((u) => avatar(u, 's'))))
  }))
}
/** На какое сообщение отвечают: автор и начало текста, по нажатию переход к нему. */
const quoted = (s, id, close) => {
  const q = s.notes.find((x) => x.id === id && !gone(x))
  return h('div', { cls: 'quote reply' }, h('button', { type: 'button', disabled: !q, onclick: () => jump(`note-${id}`) }, h('small', null, ic('reply'), q ? `${name(q.author)}, ${when(q.at)}` : 'Сообщение удалено'), q && h('span', { cls: 'cut2' }, q.text || q.files[0].name)), close)
}
/** Ответ на это сообщение. На своё: дополнение. */
const replyTo = (s, n) => h('button', { type: 'button', cls: 'react replybtn', onclick: async () => {
  const root = n.parent_id ?? n.id, key = s.theme ? `theme:${s.theme.id}` : `reply:${root}`
  S.drafts[`${key}:quote`] = n.id
  if (!s.theme) S.reply = root
  try { await refresh() } catch (e) { return toast(e.message) }
  const area = document.querySelector(`[data-draft="${key}"]`)
  area?.focus({ preventScroll: true }); area?.closest('form').scrollIntoView({ block: 'center' })
} }, ic('reply'), n.author === S.me.id ? 'Дополнить' : 'Ответить')
const gone = (n) => !n.text && !n.files.length
const who = (id, at, extra) => h('div', { cls: 'msghead' }, h('b', null, name(id)), h('span', { cls: 'role' }, role(id)), h('span', { cls: 'mute' }, when(at) + (extra ?? '')))
/** Сменить вид уже написанной темы. */
const markMenu = (s, n) => {
  if (s.theme || n.parent_id || n.issue || n.shots || n.resolved_at || (n.author !== S.me.id && !S.me.canVote)) return []
  const set = (mark, text) => act(async () => { await api('PATCH', `/notes/${n.id}`, { mark }); toast(text); await refresh() })
  return ['-', ...Object.entries(MARK).filter(([k]) => k !== n.mark?.kind && (k !== 'gap' || isScreen(s.id))).map(([k, [label, icon]]) => [icon, k === 'gap' ? 'Это: нет экрана' : k === 'fix' ? 'Это: нужно исправить' : 'Это: вопрос', k === 'gap' ? act(async () => { const a = await ask('После какой кнопки нет экрана?', 'Кнопка станет жёлтой на схеме, пока экран не укажут.', { label: 'Отметить', reason: 'Как на кнопке, например «Фильтры»' }); if (a) await set({ kind: 'gap', action: a.slice(0, 200) }, 'Отмечено: нет экрана')() }) : set({ kind: k }, `Отмечено: ${label.toLowerCase()}`)]), n.mark && ['talk', 'Это: просто комментарий', set(null, 'Метка снята')]].filter(Boolean)
}
const markLine = (s, n) => n.mark && h('div', { cls: 'markline small' }, markTag(n.mark), n.mark.kind === 'gap' && h('span', { cls: 'mute' }, `Кнопка «${n.mark.action}»`, n.mark.to ? [' ведёт на ', h('a', { href: url(n.mark.to) }, `№${n.mark.to}`)] : n.mark.done ? ': экран не нужен' : ''), n.mark.kind === 'gap' && !n.mark.done && n.mark.link_id && h('a', { href: `#/flow/s-${encodeURIComponent(s.id)}` }, 'Решить на схеме'))
/** Перед согласованием напоминаем о том, что ещё не решили в обсуждении. */
const markBar = (s) => {
  const c = { ask: 0, fix: 0, gap: 0 }
  for (const n of s.notes) if (n.mark && !n.parent_id && !n.resolved_at && !n.mark.done && !gone(n)) c[n.mark.kind]++
  const text = [c.ask && plural(c.ask, 'вопрос', 'вопроса', 'вопросов'), c.fix && plural(c.fix, 'правка', 'правки', 'правок'), c.gap && `нет экрана: ${c.gap}`].filter(Boolean).join(', ')
  return text && h('button', { type: 'button', cls: 'thbar', onclick: () => jump(`note-${s.notes.find((n) => n.mark && !n.parent_id && !n.resolved_at && !n.mark.done && !gone(n)).id}`) }, ic('help'), h('span', { cls: 'grow' }, h('b', null, `Ещё не решено: ${text}`), h('small', null, 'Отмечено в обсуждении. Перед согласованием лучше решить.')), h('span', { cls: 'btn' }, 'Посмотреть'))
}
function noteView(s, n) {
  if (gone(n)) return h('article', { cls: 'msg', id: `at-note-${n.id}` }, h('span', { cls: 'ava none', 'aria-hidden': 'true' }), h('div', { cls: 'msgbody' }, h('p', { cls: 'mute small' }, 'Комментарий удалён')))
  const what = `комментарий, ${name(n.author)}`
  const root = n.parent_id ? s.notes.find((x) => x.id === n.parent_id) : n
  const del = act(async () => { if (await ask('Удалить комментарий?', s.notes.some((x) => x.parent_id === n.id) ? 'Текст исчезнет у всех, вернуть его будет нельзя. Ответы останутся.' : 'Он исчезнет у всех, вернуть его будет нельзя.', { label: 'Удалить', danger: true })) { await api('DELETE', `/notes/${n.id}`); await refresh() } })
  return h('article', { cls: `msg ${n.author === S.me.id ? 'my' : S.users[n.author]?.human ? '' : 'bot'}`, id: `at-note-${n.id}` }, avatar(n.author), h('div', { cls: 'msgbody' },
    h('div', { cls: 'msgtop' }, who(n.author, n.at, n.edited_at ? ', изменён' : ''), menu(iconBtn('more', 'Действия'), [n.text && canDecide(s, root) && ['review', 'Записать как решение', () => decideDialog(s, root, n.text)], ['link', 'Скопировать ссылку', () => shareLink(s, `note-${n.id}`, what)], !s.theme && s.id !== KIT && !n.parent_id && !n.issue && !n.shots && !n.decision && (S.me.canVote || n.author === S.me.id) && ['layers', n.scheme ? 'Сделать общей темой' : 'Обсудить вместе с другими экранами', () => startTheme(n.scheme ? n.scheme.screens : [s.id], { note: n })], n.author === S.me.id && n.text && ['edit', 'Править', () => editNote(n)], ...markMenu(s, n), mine(n.author) && '-', mine(n.author) && ['trash', 'Удалить', del, 'red']])),
    n.quote && quoted(s, n.quote), n.text && h('p', { cls: 'bubble' }, linkify(n.text)), n.files.length > 0 && h('div', { cls: 'files' }, n.files.map(fileLink)), h('div', { cls: 'msgacts' }, reacts(n), replyTo(s, n)),
    S.mentions.some((x) => x.note_id === n.id) && h('div', { cls: 'row small' }, h('span', { cls: 'tag no' }, ic('at'), n.shots?.state === 'waiting' && ownsShots() ? 'Ждёт вашего решения' : 'Ждёт вашего ответа'), !(n.shots?.state === 'waiting' && ownsShots()) && doneBtn(n.id))))
}
/** Ветка: первый комментарий, ответы и кнопки. Решённая свёрнута. */
const ended = (n) => (n.shots === 'declined' || n.shots?.state === 'declined' ? 'Не подошёл' : n.ref && !n.decision ? 'Закрыто' : 'Решено')
/** Место на схеме процесса. */
const schemeName = (p) => `${p.process === 'Общая' ? 'Общая схема' : p.process}, ${p.title ? `«${p.title}»` : p.x === null ? 'вся схема' : 'место на схеме'}`
const schemeUrl = (p, note) => `#/schemes/${encodeURIComponent(p.process)}/note-${note}`
const schemeQuote = (n) => h('div', { cls: 'quote' }, h('a', { href: schemeUrl(n.scheme, n.id) }, h('small', null, ic('schemes'), schemeName(n.scheme), n.scheme.lost && `: ${n.scheme.lost}`)))
/** Место в собранном прототипе: открывает тот же экран в том же состоянии. */
const placeQuote = (s, n) => h('div', { cls: 'quote' }, h('a', { href: `#/play/${encodeURIComponent(s.id)}?${n.place.state ? `state=${n.place.state}&` : ''}build=${n.place.build}&note=${n.id}` }, h('small', null, ic('proto'), `Место в прототипе, сборка ${n.place.build}`)))
/** Снимки кусочка по состояниям: было и стало. */
function looksBox(s) {
  const l = s.looks
  if (!l) return null
  const one = (sha, t, r) => h('figure', null, h('figcaption', null, t), sha ? shot(sha, `${r.title}, ${t.toLowerCase()}`) : h('p', { cls: 'mute small' }, 'Снимка нет'))
  return h('section', { cls: 'panel', id: 'at-looks' }, h('h2', null, ic('proto'), l.changed ? 'Прототип: было и стало' : 'Прототип по состояниям'),
    l.rows.length ? h('div', { cls: 'looks' }, l.rows.map((r) => h('div', null, h('b', null, r.title), h('small', { cls: 'mute' }, ` ${r.side === 'phone' ? 'телефон' : 'планшет'}, ${r.theme === 'light' ? 'светлая тема' : 'тёмная тема'}`), h('div', { cls: 'pair' }, l.changed ? [one(r.was, 'Было', r), one(r.now, 'Стало', r)] : one(r.now ?? r.was, 'Сейчас', r))))) : h('p', { cls: 'mute small' }, 'Снимков по состояниям ещё нет. Их присылает агент, посмотреть вживую можно кнопкой «Посмотреть предложение».'))
}
function threadView(s, n) {
  const replies = s.notes.filter((x) => x.parent_id === n.id)
  const reply = async () => { S.reply = n.id; await refresh(); document.querySelector(`[data-draft="reply:${n.id}"]`)?.focus() }
  const x = n.issue && S.issues.find((i) => i.id === n.id)
  const mark = (resolved) => act(async () => { await api('POST', `/notes/${n.id}/resolve`, { resolved }); S.open.delete(n.id); await refresh() })
  const can = n.ref && !n.resolved_at && !x && S.me.canVote && [].concat((s.proposal ?? s.actual)?.spec[n.ref.field] ?? []).some((t) => flat(t) === n.ref.text)
  const loose = !can && canDecide(s, n)
  const body = [x && issueBar(s, x), markLine(s, n), n.ref && quote(s, n.ref), n.spot && spotQuote(s, n.spot, spotNo(s, n)), n.place && !document.body.classList.contains('pro') && placeQuote(s, n), n.scheme && !document.body.classList.contains('pro') && schemeQuote(n), noteView(s, n), n.shots && offerCard(s, n), h('div', { cls: 'replies' }, replies.map((r) => noteView(s, r)),
    S.reply === n.id ? noteForm(s, n.id) : h('div', { cls: 'row' }, h('button', { cls: 'btn ghost sm', onclick: act(reply) }, ic('reply'), 'Ответить'), can && h('button', { cls: 'btn sm', onclick: () => decideDialog(s, n, n.ref.field === 'ask' ? lastSaid(s, n) : undefined) }, ic(n.ref.field === 'ask' ? 'review' : 'edit'), n.ref.field === 'ask' ? 'Записать ответ' : 'Изменить пункт'), loose && h('button', { cls: 'btn sm', onclick: () => decideDialog(s, n, s.notes.some((r) => r.parent_id === n.id) || n.mark.kind === 'fix' ? lastSaid(s, n) : undefined) }, ic('review'), 'Записать в ТЗ'), S.me.canVote && !x && !openAsk(s, n) && n.shots?.state !== 'waiting' && h('button', { cls: 'btn ghost sm', onclick: mark(!n.resolved_at) }, ic(n.resolved_at ? 'undo' : 'check'), n.resolved_at ? 'Открыть снова' : can && n.ref.field !== 'ask' ? 'Оставить как есть' : n.ref ? 'Закрыть обсуждение' : 'Решено'))),
    n.decision && h('div', { cls: 'outcome' }, h('div', { cls: 'row small' }, h('b', null, 'Решение'), decidedTag(n.decision)), h('p', null, n.decision.text))]
  if (!n.resolved_at) return h('div', { cls: `thread ${x ? 'issue' : ''}` }, body)
  const d = h('details', { cls: 'thread solved', ontoggle: () => (d.open ? S.open.add(n.id) : S.open.delete(n.id)) },
    h('summary', null, x ? stateTag(x) : h('span', { cls: 'tag ok' }, ic('check'), ended(n)), h('span', { cls: 'grow cut' }, gone(n) ? 'Комментарий удалён' : n.text || n.files[0].name), h('span', { cls: 'mute small' }, replies.length ? plural(replies.length, 'ответ', 'ответа', 'ответов') : '')),
    body, h('p', { cls: 'marker' }, h('span', null, `${x ? ISSUE[x.state][0] : ended(n)}: ${name(n.resolved_by)}, ${when(n.resolved_at)}`)))
  d.open = S.open.has(n.id)
  return d
}
// ---------- замечания ----------
const ISSUE = { new: ['Новое', ''], doing: ['В работе', 'new'], check: ['Проверить', 'ask'], done: ['Закрыто', 'ok'], spec: ['В ТЗ', 'ok'], dropped: ['Не делаем', ''] }
const ITYPE = { new: 'Не разобрано', bug: 'Ошибка', change: 'Изменение', idea: 'Идея' }
const IICON = { new: 'flag', doing: 'play', check: 'help', done: 'check', spec: 'file', dropped: 'ban' }
const stateTag = (x) => h('span', { cls: `tag ${ISSUE[x.state][1]}` }, ic(IICON[x.state]), ISSUE[x.state][0])
const patchIssue = async (id, b) => { await api('PATCH', `/issues/${id}`, b); await refresh() }
/** Состояние замечания и только те действия, которые сейчас доступны этому человеку. */
function issueBar(s, x) {
  const go = (state, text) => act(async () => { await patchIssue(x.id, { state }); toast(text) })
  const why = (state, title, reason, label) => act(async () => { const r = await ask(title, '', { label, reason }); if (r) await patchIssue(x.id, { state, comment: r }) })
  const pick = (label, value, options, save) => { const e = h('select', { 'aria-label': label, onchange: async () => { try { await save(e.value) } catch (err) { toast(err.message); await refresh() } } }, options.map(([v, t]) => h('option', { value: v }, t))); e.value = value; return e }
  const devs = Object.values(S.users).filter((u) => u.canDev)
  const c = x.can
  const move = () => {
    const sel = combo(S.list.filter((e) => e.id !== KIT).map((e) => [e.id, full(e)]), x.screen_id, 'Экран')
    const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => { const to = sel.value; d.close(); if (to === x.screen_id) return; await api('PATCH', `/issues/${x.id}`, { screen_id: to }); await loadList(); location.hash = `${url(to)}/note-${x.id}` }) }, h('h2', null, 'Перенести замечание'), h('div', { cls: 'f' }, h('span', null, 'Экран'), sel.el), h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Перенести'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
    document.body.append(d)
    openDialog(d)
  }
  return h('div', { cls: 'issuebar' }, h('div', { cls: 'row' }, h('b', null, ic('bug'), `Замечание ${x.id}`), stateTag(x), x.urgent && h('span', { cls: 'tag no' }, ic('alert'), 'Срочно'), !c.sort && x.type !== 'new' && h('span', { cls: 'tag' }, ITYPE[x.type]), !c.sort && x.doer && h('span', { cls: 'mute small' }, `Делает ${name(x.doer)}`), x.edition_n && h('span', { cls: 'mute small' }, `редакция ${x.edition_n}`)),
    c.sort && h('div', { cls: 'issuectl' }, pick('Вид', x.type, Object.entries(ITYPE), (type) => patchIssue(x.id, { type })), pick('Исполнитель', x.doer ?? '', [['', 'Исполнитель не назначен'], ...devs.map((u) => [u.id, u.name])], (v) => patchIssue(x.id, { doer: v || null })), h('label', { cls: 'check' }, h('input', { type: 'checkbox', checked: x.urgent, onchange: act2(() => patchIssue(x.id, { urgent: !x.urgent })) }), 'Срочно')),
    c.sort && x.type === 'new' && h('p', { cls: 'mute small' }, 'Работает не так, как задумано: «Ошибка». Работает, но хочется иначе: «Изменение».'),
    c.sort && x.type === 'idea' && h('p', { cls: 'mute small' }, 'Идея ждёт. Решили делать: смените вид на «Изменение».'),
    h('div', { cls: 'row' }, c.start && h('button', { cls: 'btn pri sm', onclick: go('doing', 'Взято в работу') }, ic('play'), 'Взять в работу'), c.ready && h('button', { cls: 'btn pri sm', onclick: go('check', 'Отдано на проверку') }, ic('check'), 'Исправлено, проверить'),
      c.close && h('button', { cls: 'btn pri sm', onclick: go('done', 'Замечание закрыто') }, ic('check'), 'Работает, закрыть'), c.back && h('button', { cls: 'btn sm', onclick: why('doing', 'Вернуть в работу?', 'Что осталось не так', 'Вернуть') }, ic('undo'), 'Не исправлено'),
      c.spec && S.me.canVote && h('a', { cls: 'btn pri sm', href: `${url(x.screen_id)}/edit`, onclick: () => (S.fromIssue = x) }, ic('file'), 'Внести в ТЗ'), c.reopen && h('button', { cls: 'btn sm', onclick: go('new', 'Замечание снова открыто') }, ic('undo'), 'Открыть снова'),
      c.move && h('button', { cls: 'btn ghost sm', onclick: move }, ic('map'), 'Другой экран'), c.drop && h('button', { cls: 'btn ghost sm', onclick: why('dropped', 'Не делаем?', 'Почему не делаем', 'Не делаем') }, ic('ban'), 'Не делаем')))
}
const act2 = (fn) => async () => { try { await fn() } catch (e) { toast(e.message); await refresh() } }
/** Окно «Сообщить о проблеме»: файл, одна фраза и экран, если он известен. */
function issueDialog(screen = '') {
  const files = (S.drafts['issue:files'] ??= [])
  const up = attach(files, 'image/*,video/*,.pdf')
  const area = draft('issue', h('textarea', { required: true, rows: 3, maxLength: 10000, placeholder: 'Например: нажал «Продать», ничего не произошло', 'aria-label': 'Что не так' }))
  const sel = combo([['', 'Не знаю, выберет команда'], ...S.list.filter((s) => s.id !== KIT && s.id !== 'общие').map((s) => [s.id, full(s)])], isScreen(screen) ? screen : '', 'Экран')
  const urgent = h('input', { type: 'checkbox' })
  const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => {
    if (up.busy) return toast('Подождите, файл ещё загружается')
    const r = await api('POST', '/issues', { text: area.value, files: files.map((f) => f.sha), screen_id: sel.value || null, urgent: urgent.checked })
    delete S.drafts.issue
    delete S.drafts['issue:files']
    d.close()
    toast('Замечание записано')
    await loadList()
    location.hash = `${url(r.screen_id)}/note-${r.issue_id}`
  }) }, h('h2', null, 'Сообщить о проблеме'), h('p', { cls: 'mute small' }, 'О приложении, которое уже работает.'),
    h('div', { cls: 'f' }, h('span', null, 'Видео или снимок экрана'), h('button', { type: 'button', cls: 'btn drop', onclick: () => up.pick.click() }, ic('upload'), 'Выбрать файл'), up.list, up.pick, h('small', { cls: 'mute' }, 'Снимайте только сам момент, до минуты. Видео до 300 МБ сожмём сами.')),
    h('label', { cls: 'f' }, h('span', null, 'Что не так'), withNames(area)), h('div', { cls: 'f' }, h('span', null, 'Экран'), sel.el), h('label', { cls: 'check' }, urgent, 'Срочно: мешает работать'),
    h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, ic('send'), 'Отправить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d)
  openDialog(d)
}
const ITABS = [
  ['me', 'Ждут меня', 'user', (x) => x.waits_me], ['sort', 'Разобрать', 'flag', (x) => x.type === 'new' && !x.closed], ['bugs', 'Ошибки', 'bug', (x) => x.type === 'bug' && !x.closed], ['check', 'Проверить', 'help', (x) => x.state === 'check'],
  ['change', 'Изменения и идеи', 'branch', (x) => (x.type === 'change' || x.type === 'idea') && !x.closed], ['closed', 'Закрытые', 'check', (x) => x.closed], ['all', 'Все', 'list', () => true],
]
function issuesPage() {
  const list = [...S.issues].sort((a, b) => a.closed - b.closed || (a.closed ? 0 : b.urgent - a.urgent) || (a.last_at < b.last_at ? 1 : -1))
  const at = S.issueTab || (list.some((x) => x.waits_me) ? 'me' : 'all')
  const bugs = list.filter((x) => x.type === 'bug' && x.state !== 'dropped')
  const ready = bugs.filter((x) => x.state === 'done').length
  const show = list.filter(ITABS.find((x) => x[0] === at)[3])
  shell('issues', h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Замечания'), h('button', { cls: 'btn pri', onclick: () => issueDialog() }, ic('plus'), 'Сообщить о проблеме')),
    h('p', { cls: 'mute' }, 'Что исправить в приложении, которое уже работает. ', bugs.length > 0 && h('b', null, `Исправлено ошибок: ${ready} из ${bugs.length}`)),
    h('div', { cls: 'chips', role: 'group', 'aria-label': 'Фильтры' }, ITABS.map(([id, label, icon, fn]) => h('button', { cls: 'chip', 'aria-pressed': String(at === id), onclick: () => { S.issueTab = id; issuesPage() } }, ic(icon), label, h('b', null, String(list.filter(fn).length))))),
    show.length ? h('div', { cls: 'panel topics' }, show.map(issueRow)) : h('div', { cls: 'empty' }, ic('bug'), at === 'me' ? 'От вас сейчас ничего не ждут' : list.length ? 'Здесь пусто' : 'Замечаний пока нет. Пришлите видео или снимок, если что-то работает не так'))
}
const issueRow = (x) => {
  const f = x.files.find((e) => e.mime.startsWith('image/'))
  const v = x.files.some((e) => e.mime.startsWith('video/'))
  return h('a', { cls: 'topic irow', href: `${url(x.screen_id)}/note-${x.id}` }, h('span', { cls: 'ithumb' }, f ? h('img', { src: `/files/${f.sha}`, alt: '', loading: 'lazy' }) : ic(v ? 'video' : 'bug')),
    h('div', { cls: 'grow' }, h('b', { cls: 'subj' }, x.text), h('div', { cls: 'row small mute' }, stateTag(x), h('span', { cls: 'tag' }, ITYPE[x.type]), x.urgent && !x.closed && h('span', { cls: 'tag no' }, ic('alert'), 'Срочно'), h('span', { cls: 'where' }, x.screen_id === 'общие' ? 'Экран не указан' : full({ id: x.screen_id, title: x.title })))),
    h('div', { cls: 'last small' }, h('b', null, name(x.author)), h('span', { cls: 'mute' }, when(x.at)), x.doer && !x.closed && h('span', { cls: 'mute' }, `делает ${name(x.doer)}`)))
}
/** Форма нового комментария или ответа в ветке. */
function noteForm(s, parent = null) {
  const T = s.theme
  if (T) parent = T.id
  const key = T ? `theme:${T.id}` : parent ? `reply:${parent}` : `note:${s.draft ?? s.id}`
  const files = (S.drafts[`${key}:files`] ??= [])
  const up = attach(files)
  const { list, pick } = up
  const label = T ? 'Сообщение' : parent ? 'Ответ' : 'Новая тема'
  const mark = !parent && (S.drafts[`${key}:mark`] ??= { kind: '', action: '' })
  const area = draft(key, h('textarea', { placeholder: `${label}. @ позвать участника, # сослаться на экран`, 'aria-label': label, rows: parent ? 2 : 3, maxLength: 10000 }))
  const ref = !parent && S.drafts[`${key}:ref`]
  const spot = !parent && S.drafts[`${key}:spot`]
  const quote_id = parent && S.drafts[`${key}:quote`]
  const btn = mark && h('input', { cls: 'kindact', maxLength: 200, value: mark.action, placeholder: 'После какой кнопки? Например «Фильтры»', 'aria-label': 'Название кнопки', oninput: () => (mark.action = btn.value) }), hint = mark && h('p', { cls: 'mute small kindhint' })
  const kinds = mark && [['', 'Комментарий', 'talk'], ...Object.entries(MARK).filter(([k]) => k !== 'gap' || isScreen(s.id)).map(([k, [t, i]]) => [k, t, i])]
  const showMark = () => {
    for (const b of picker.children) b.setAttribute('aria-pressed', String(b.dataset.kind === mark.kind))
    btn.hidden = mark.kind !== 'gap'; hint.hidden = !mark.kind
    hint.textContent = { ask: 'Попадёт в список вопросов: его видят все участники и их агенты.', fix: 'Что поменять на снимке или в ТЗ. Об ошибке в работающем приложении: «Сообщить о проблеме».', gap: 'Кнопка станет жёлтой на схеме, пока экран не создадут или не укажут. Текст можно не писать.' }[mark.kind] ?? ''
    area.placeholder = { ask: 'Что непонятно или не решено', fix: 'Что и как исправить', gap: 'Что должно открыться, необязательно' }[mark.kind] ?? `${label}. @ позвать участника, # сослаться на экран`
  }
  const picker = mark && h('div', { cls: 'kinds', role: 'group', 'aria-label': 'Что это' }, kinds.map(([k, t, i]) => h('button', { type: 'button', 'data-kind': k, 'aria-pressed': 'false', onclick: () => { mark.kind = k; showMark(); (k === 'gap' && !btn.value ? btn : area).focus() } }, ic(i), t)))
  if (mark) showMark()
  const clear = () => { delete S.drafts[`${key}:mark`]; delete S.drafts[key]; delete S.drafts[`${key}:ref`]; delete S.drafts[`${key}:spot`]; delete S.drafts[`${key}:files`]; delete S.drafts[`${key}:quote`]; if (parent) S.reply = null }
  return h('form', { cls: 'composer', onsubmit: act(async () => {
    if (up.busy) return toast('Подождите, файл ещё загружается')
    const gap = mark?.kind === 'gap'
    if (gap && !btn.value.trim()) { toast('Напишите, после какой кнопки нет экрана'); return btn.focus() }
    if (!gap && !area.value.trim() && !files.length) return area.focus()
    // ветка места в прототипе уходит в карточку экрана, остальное туда, где открыта форма
    const to = !parent && s.target?.()
    await api('POST', `/screens/${encodeURIComponent(to?.id ?? s.id)}/notes`, { mark: mark?.kind ? { kind: mark.kind, action: gap ? btn.value : undefined } : undefined, text: area.value, files: files.map((f) => f.sha), reply_to: quote_id || parent, quote: quote_id ? true : undefined, about: ref || undefined, spot: spot || undefined, scheme: !parent && !to && s.place ? s.place() : undefined, place: to?.place })
    clear()
    if (!parent) s.sent?.()
    await refresh()
  }) }, quote_id && quoted(s, quote_id, h('button', { type: 'button', cls: 'icon', 'aria-label': 'Не ссылаться на сообщение', onclick: () => { delete S.drafts[`${key}:quote`]; view.render() } }, ic('x'))), spot && spotQuote(s, spot, null, h('button', { type: 'button', cls: 'icon', 'aria-label': 'Убрать место', onclick: () => { delete S.drafts[`${key}:spot`]; view.render() } }, ic('x'))), ref && quote(s, ref, h('button', { type: 'button', cls: 'icon', 'aria-label': 'Убрать ссылку на пункт', onclick: () => { delete S.drafts[`${key}:ref`]; view.render() } }, ic('x'))), picker, btn, withNames(area), hint, list, h('div', { cls: 'composebar' }, iconBtn('clip', 'Приложить файл', () => pick.click()), iconBtn('at', 'Позвать участника', () => { area.focus(); area.setRangeText(/(^|\s)$/.test(area.value.slice(0, area.selectionStart)) ? '@' : ' @', area.selectionStart, area.selectionEnd, 'end'); area.dispatchEvent(new Event('input')) }), iconBtn('hash', 'Сослаться на экран', () => { area.focus(); area.setRangeText(/(^|\s)$/.test(area.value.slice(0, area.selectionStart)) ? '#' : ' #', area.selectionStart, area.selectionEnd, 'end'); area.dispatchEvent(new Event('input')) }), (!parent || (T && T.state !== 'closed')) && !s.place && iconBtn('poll', 'Создать опрос', () => pollDialog(s)), !parent && !s.place && s.id !== KIT && iconBtn('layers', 'Обсудить вместе с другими экранами', () => startTheme([s.id], { text: area.value })),
    h('span', { cls: 'grow' }), parent && !T && h('button', { cls: 'btn ghost sm', type: 'button', onclick: act(async () => { clear(); await refresh() }) }, 'Отмена'), h('button', { cls: 'btn pri sm', type: 'submit' }, ic('send'), parent && !T ? 'Ответить' : 'Отправить'), pick))
}
const NAMES = (xs) => { const n = xs.map((x) => (isScreen(x.id) ? `№${x.id}` : `«${x.title}»`)); return n.length > 1 ? `${n.slice(0, -1).join(', ')} и ${n.at(-1)}` : n[0] }
/** Экран обсуждают или согласуют вместе с другими: предупреждаем, но не запрещаем. */
const themeBars = (s) => s.themes.filter((t) => t.state !== 'closed').map((t) => {
  const rest = t.screens.filter((x) => x.id !== s.id), me = t.screens.find((x) => x.id === s.id), left = rest.filter((x) => x.point === 'waiting'), bad = rest.filter((x) => x.point === 'rejected')
  const [head, text] = t.state === 'open' ? [`Обсуждаем вместе с ${NAMES(rest)}`, 'Решение может изменить и это ТЗ. Перед согласованием лучше его дождаться.']
    : t.state === 'again' ? ['Проверьте этот экран ещё раз', bad.length ? `На ${NAMES(bad)} общее решение не приняли.` : 'Общее решение здесь не приняли, его нужно обсудить снова.']
    : me.point === 'same' ? [`Решение уже есть, этот экран не меняем`, `Ждём согласия по ${NAMES(left)}.`]
    : left.length ? [`Согласуйте вместе с ${NAMES(left)}`, `${me.point === 'accepted' ? 'Этот экран уже согласован. ' : ''}${left.length > 1 ? 'Те экраны ещё не согласованы: если их' : 'Тот экран ещё не согласован: если его'} изменят, этот тоже придётся менять.`] : ['Осталось согласовать этот экран', 'Остальные экраны темы уже согласованы.']
  return h('a', { cls: 'thbar', href: `#/t/${t.id}` }, ic('talk'), h('span', { cls: 'grow' }, h('b', null, head), h('small', null, `Общая тема «${t.title}». ${text}`)), h('span', { cls: 'btn' }, 'Открыть тему'))
})
const TSTATE = { open: ['Обсуждаем', 'new'], waiting: ['Ждём согласия', 'ask'], again: ['Проверить решение', 'no'], closed: ['Закрыта', 'ok'] }
const themeLinks = (s) => s.themes.length > 0 && h('div', { cls: 'thlinks' }, h('h3', null, 'Общие темы'), s.themes.map((t) => h('a', { href: `#/t/${t.id}` }, h('span', { cls: 'grow' }, h('b', null, t.title), h('small', { cls: 'mute' }, t.decision ? `Решили: ${t.decision}` : `Вместе с ${NAMES(t.screens.filter((x) => x.id !== s.id))}`)), h('span', { cls: `tag ${TSTATE[t.state][1]}` }, TSTATE[t.state][0]))))
/** Страница общей темы и окно новой темы лежат отдельно и грузятся по необходимости. */
let themesKit
const themeKit = async () => (themesKit ??= (await import('/themes.js')).default({ S, h, ic, api, act, ask, combo, menu, iconBtn, openDialog, shell, toast, plural, full, url, refresh, name, when, avatar, noteView, noteForm, pollView, specView, fieldsOf, copyText, withNames, draft, spotCrop, SPEC, KIT, mine }))
const startTheme = (ids, o) => themeKit().then((k) => k.start(ids, o)).catch((e) => toast(e.message))
/** Другие обсуждения, где на этот экран сослались номером. */
const citedBox = (s) => s.cited?.length > 0 && h('details', { cls: 'thlinks cited', open: s.cited.length <= 3 }, h('summary', null, h('h3', null, `На этот экран сослались: ${s.cited.length}`)), s.cited.map((c) => h('a', { href: c.theme_id ? `#/t/${c.theme_id}${c.kind === 'note' ? `/note-${c.id}` : ''}` : `${url(c.screen_id)}/${c.kind}-${c.id}` }, avatar(c.author, 's'), h('span', { cls: 'grow' }, h('span', { cls: 'cut2' }, c.text), h('small', { cls: 'mute' }, `${name(c.author)}, ${when(c.at)}. ${c.theme ? `Общая тема «${c.theme}»` : full(S.list.find((x) => x.id === c.screen_id) ?? { id: c.screen_id, title: '' })}`)), c.closed && h('span', { cls: 'tag ok' }, 'Закрыто'))))
/** Незакрытые ветки схем, где стоит этот экран. */
const schemeTalks = (s) => s.scheme_talks?.length > 0 && h('div', { cls: 'cited' }, h('b', { cls: 'small' }, 'Обсуждают на схемах'), s.scheme_talks.map((t) => h('a', { cls: 'topic', href: schemeUrl(t, t.note_id) }, ic('schemes'), h('span', { cls: 'grow' }, h('b', null, t.text || 'Приложены файлы'), h('small', { cls: 'mute' }, ` ${schemeName(t)}`)), h('small', { cls: 'mute' }, plural(t.replies, 'ответ', 'ответа', 'ответов')))))
function notesBox(s) {
  const all = [...s.notes.filter((n) => !n.parent_id).map((n) => [n.at, () => threadView(s, n)]), ...s.polls.map((p) => [p.at, () => pollView(s, p)])].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const label = (iso) => { const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString() ? 'Сегодня' : d.toDateString() === new Date(n - 864e5).toDateString() ? 'Вчера' : d.toLocaleDateString('ru', { day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' }) }
  let last = ''
  return h('section', { cls: 'panel talk', id: 'at-talk' }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, ic('talk'), 'Обсуждение'), h('button', { cls: 'btn ghost sm', onclick: () => issueDialog(s.id) }, ic('bug'), 'Сообщить о проблеме'), shareBtn(s, 'talk', 'обсуждение')),
    themeLinks(s), citedBox(s), schemeTalks(s), !all.length && !s.themes.length && h('p', { cls: 'mute' }, 'Пока никто не писал. Начните первую тему.'),
    all.map(([at, view]) => { const d = label(at), sep = d !== last && h('p', { cls: 'marker' }, h('span', null, d)); last = d; return [sep, view()] }), noteForm(s))
}
function pollView(s, p) {
  const my = p.votes.find((v) => v.user_id === S.me.id)
  const own = mine(p.author) && !p.votes.some((v) => v.user_id !== S.me.id)
  const key = `poll:${p.id}`
  const picked = new Set(S.drafts[key] ?? my?.choices ?? [])
  const people = Object.values(S.users).filter((u) => u.canVote)
  const wait = people.filter((u) => !p.votes.some((v) => v.user_id === u.id))
  const send = async (choices) => { await api('POST', `/polls/${p.id}/vote`, { choices }); delete S.drafts[key]; toast('Ответ записан'); await refresh() }
  const row = (o, i) => {
    const who = p.votes.filter((v) => v.choices.includes(i))
    const input = !p.closed_at && S.me.canVote && h('input', { type: p.multi ? 'checkbox' : 'radio', name: key, checked: picked.has(i), onchange: async () => {
      if (p.multi) { input.checked ? picked.add(i) : picked.delete(i); S.drafts[key] = [...picked]; return }
      try { await send([i]) } catch (e) { toast(e.message); await refresh() }
    } })
    const bar = h('span', { cls: 'bar', 'aria-hidden': 'true' })
    bar.style.width = `${people.length ? (100 * who.length) / people.length : 0}%`
    return h('label', { cls: 'opt' }, bar, input, h('span', { cls: 'grow' }, o, who.length > 0 && h('small', null, who.map((v) => name(v.user_id)).join(', '))), h('b', null, String(who.length)))
  }
  const what = 'опрос'
  const items = [['link', 'Скопировать ссылку', () => shareLink(s, `poll-${p.id}`, what)], own && !p.closed_at && ['edit', 'Править', () => pollDialog(s, p)],
    !p.closed_at && (S.me.canVote || mine(p.author)) && ['check', 'Закрыть опрос', act(async () => { if (await ask('Закрыть опрос?', 'Ответы сохранятся, изменить их будет нельзя.', { label: 'Закрыть опрос' })) { await api('POST', `/polls/${p.id}/close`, {}); await refresh() } })],
    own && '-', own && ['trash', 'Удалить', act(async () => { if (await ask('Удалить опрос?', 'Он исчезнет у всех, вернуть его будет нельзя.', { label: 'Удалить', danger: true })) { await api('DELETE', `/polls/${p.id}`); await refresh() } }), 'red']]
  return h('div', { cls: 'thread' }, h('article', { cls: 'msg poll', id: `at-poll-${p.id}` }, avatar(p.author), h('div', { cls: 'msgbody' }, h('div', { cls: 'msgtop' }, who(p.author, p.at), menu(iconBtn('more', 'Действия'), items)),
    h('div', { cls: 'pollcard' }, h('div', { cls: 'row small' }, h('span', { cls: 'tag new' }, ic('poll'), p.closed_at ? 'Опрос закрыт' : 'Опрос'), p.multi && !p.closed_at && h('span', { cls: 'mute' }, 'Можно выбрать несколько')), h('h3', null, p.question),
      h('div', { cls: 'opts', role: p.multi ? 'group' : 'radiogroup', 'aria-label': p.question }, p.options.map(row)),
      h('div', { cls: 'row' }, h('span', { cls: 'mute small grow' }, p.closed_at ? `Закрыл: ${name(p.closed_by)}, ${when(p.closed_at)}. Итог внесите в ТЗ` : wait.length ? `Ждём: ${wait.map((u) => u.name).join(', ')}` : 'Ответили все. Внесите итог в ТЗ'),
        p.multi && !p.closed_at && S.me.canVote && h('button', { cls: 'btn pri sm', onclick: act(async () => { if (!picked.size) return toast('Выберите вариант'); await send([...picked]) }) }, my ? 'Изменить ответ' : 'Ответить'))))))
}
function pollDialog(s, p) {
  const opts = h('div', { cls: 'optlist' })
  const add = () => { if (opts.children.length < 10) opts.append(h('input', { maxLength: 200, placeholder: `Вариант ${opts.children.length + 1}`, 'aria-label': `Вариант ${opts.children.length + 1}` })); more.hidden = opts.children.length >= 10 }
  const more = h('button', { type: 'button', cls: 'link', onclick: () => { add(); opts.lastChild.focus() } }, 'Ещё вариант')
  for (let i = 0; i < Math.max(2, p?.options.length ?? 0); i++) { add(); if (p) opts.lastChild.value = p.options[i] }
  const f = h('form', { onsubmit: act(async () => {
    const options = [...opts.children].map((i) => i.value.trim()).filter(Boolean)
    if (options.length < 2) return toast('Нужно хотя бы два варианта')
    const b = { question: f.question.value, options, multi: f.multi.checked, topic_id: s.theme?.id }
    await (p ? api('PATCH', `/polls/${p.id}`, b) : api('POST', `/screens/${encodeURIComponent(s.id)}/polls`, b))
    if (p) delete S.drafts[`poll:${p.id}`]
    d.close(); await refresh()
  }) }, h('h2', null, p ? 'Правка опроса' : 'Новый опрос'), p?.votes.length > 0 && h('p', { cls: 'mute small' }, 'Ваш ответ сбросится, выберите заново.'), h('label', { cls: 'f' }, h('span', null, 'Вопрос'), h('input', { name: 'question', required: true, maxLength: 500, value: p?.question })), h('label', { cls: 'f' }, h('span', null, 'Варианты')), opts, more,
    h('label', { cls: 'check' }, h('input', { type: 'checkbox', name: 'multi', checked: p?.multi }), 'Можно выбрать несколько'),
    h('div', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, p ? 'Сохранить' : 'Создать'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
  const d = h('dialog', { onclose: () => d.remove() }, f)
  document.body.append(d)
  openDialog(d)
}
function editNote(n) {
  const area = h('textarea', { 'aria-label': 'Комментарий', maxLength: 10000 })
  area.value = n.text
  const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => { await api('PATCH', `/notes/${n.id}`, { text: area.value }); d.close(); await refresh() }) }, h('h2', null, 'Правка комментария'), h('label', { cls: 'f' }, withNames(area)), h('div', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d)
  openDialog(d)
}
const fixedShot = (sha, label) => h('div', { cls: 'drop' }, h('div', null, h('img', { src: `/files/${sha}`, alt: label })), h('div', null, h('b', { cls: 'side-l' }, ic(SIDE[label]), label), h('p', { cls: 'mute small' }, `Меняет ${ownersText()}. Свой вариант: «Предложить снимок» на странице экрана`)))
/** Название, группа и быстрая замена снимков. Снимки меняют ТЗ, поэтому это новая редакция. */
function metaDialog(s, focus) {
  const cur = s.proposal ?? s.actual
  const shots = {}
  const had = sidesOf(s.id).some(([k]) => cur?.[`${k}_sha`])
  const votes = s.proposal?.votes.length
  let busy = 0
  const why = h('input', { name: 'why', maxLength: 2000 })
  why.value = had ? 'Заменили снимки' : 'Добавили снимки'
  const note = h('div', { hidden: true }, h('label', { cls: 'f' }, h('span', null, 'Почему меняем снимки'), why), h('p', { cls: 'mute small' }, `Со снимками получится новая редакция ТЗ, её согласуют все.${votes ? ` Прежние голоса сбросятся: ${votes}.` : ''}`))
  const save = h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить')
  const side = ([k, label]) => {
    const key = `${k}_sha`, old = cur?.[key] ?? null
    if (old && !ownsShots()) return fixedShot(old, label)
    const pic = h('div'), undo = h('button', { type: 'button', cls: 'link', onclick: () => { delete shots[key]; show() } }, 'Вернуть')
    const pick = h('button', { type: 'button', cls: 'link', onclick: () => input.click() })
    const show = () => {
      const sha = shots[key] ?? old
      pic.replaceChildren(sha ? h('img', { src: `/files/${sha}`, alt: label }) : h('span', { cls: 'mute' }, 'Нет снимка'))
      pick.textContent = sha ? 'Заменить' : 'Выбрать'
      undo.hidden = !shots[key]
      note.hidden = !Object.keys(shots).length
      why.required = !note.hidden
    }
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      if (!input.files[0]) return
      busy++; save.disabled = true; pick.textContent = 'Загружается'
      try {
        const f = await upload(input.files[0])
        if (!f.mime.startsWith('image/')) throw new Error('Нужна картинка JPG, PNG, WebP или GIF')
        if (f.sha === old) delete shots[key]; else shots[key] = f.sha
      } catch (e) { toast(e.message) } finally { busy--; save.disabled = busy > 0; input.value = ''; show() }
    } })
    show()
    return h('div', { cls: 'drop' }, pic, h('div', null, h('b', { cls: 'side-l' }, ic(SIDE[label]), label), h('div', null, pick, undo), input))
  }
  const f = h('form', { onsubmit: act(async () => {
    const title = f.t.value.trim(), group = f.g.value.trim()
    if (Object.keys(shots).length) { await api('POST', `/screens/${encodeURIComponent(s.id)}/editions`, { base_n: s.latest_n, spec: {}, ...shots, why: why.value }); S.tab[s.id] = 'new' }
    if (title !== s.title || group !== s.group) await api('PATCH', `/screens/${encodeURIComponent(s.id)}`, { title, group })
    d.close(); toast(Object.keys(shots).length ? 'Снимки отправлены на согласование' : 'Сохранено'); await refresh()
  }) },
    h('h2', null, `Экран №${s.id}`),
    h('label', { cls: 'f' }, h('span', null, 'Название'), h('input', { name: 't', required: true, maxLength: 200, value: s.title })),
    h('label', { cls: 'f' }, h('span', null, 'Группа'), groupInput('g', s.group)),
    h('div', { cls: 'f' }, h('span', null, 'Снимки'), h('div', { cls: 'uploads' }, sidesOf(s.id).map(side))), note,
    h('p', { cls: 'mute small' }, 'Приоритет и срок меняются на странице «План».'),
    h('div', { cls: 'row dlgend' }, save, h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
  const d = h('dialog', { cls: 'metadlg', onclose: () => d.remove() }, f)
  document.body.append(d)
  openDialog(d)
  if (focus) f.querySelector('.uploads .link')?.focus()
}
/** Все группы списком, последней строкой новая. */
const groupInput = (n, v = '') => {
  const box = h('div')
  const typed = () => {
    const el = h('input', { name: n, required: true, maxLength: 200, placeholder: 'Название новой группы', 'aria-label': 'Новая группа' })
    box.replaceChildren(el, h('button', { type: 'button', cls: 'link small', onclick: () => { listed(); box.querySelector('select').focus() } }, 'Выбрать из списка'))
    el.focus()
  }
  const listed = () => {
    const all = [...new Set([...S.list.map((s) => s.group), v].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }))
    const el = h('select', { name: n, id: n === 'group' ? 'f-group' : null, required: true, 'aria-label': 'Группа', onchange: () => { if (el.value === '+') typed() } }, !v && h('option', { value: '' }, 'Выберите группу'), all.map((g) => h('option', { value: g }, g)), h('option', { value: '+' }, 'Новая группа…'))
    el.value = v
    box.replaceChildren(el)
  }
  listed()
  return box
}

const madeFrom = (s, e) => { const b = s.history.filter((x) => x.n < e.n); return b[0]?.status === 'rejected' ? b.find((x) => x.accepted_at) : b[0] }
/** Кто внёс пункт: идём назад по редакциям, пока он там был. У пунктов первой редакции подписи нет. */
function origin(s, ed, field, text) {
  let at = ed
  for (let p = madeFrom(s, at); p; p = madeFrom(s, at)) { if (![].concat(p.spec[field]).some((x) => flat(x) === flat(text))) return at; at = p }
  return null
}
const historyBox = (s) => s.history.length > 1 && h('section', { cls: 'panel' }, h('h2', null, ic('history'), 'История редакций'), s.history.map((e) => {
  const d = h('details', { cls: 'note', id: `at-ed-${e.n}` }, h('summary', null, `Редакция ${e.n}: ${STATUS[e.status].toLowerCase()}, ${name(e.author)}, ${when(e.at)}`))
  const key = `ed:${s.id}:${e.n}`
  d.addEventListener('toggle', () => {
    if (d.open) S.open.add(key); else S.open.delete(key)
    if (!d.open || d.children.length > 1) return
    d.append(h('div', null, shareBtn(s, `ed-${e.n}`, `редакция ${e.n}`, 'Поделиться'), e.why && h('p', null, 'Почему: ', e.why), e.reason && h('p', null, 'Отклонено: ', e.reason), e.votes.map((v) => h('p', { cls: 'small' }, `${name(v.user_id)}: ${v.vote === 'yes' ? 'за' : `против. ${v.reason}`}`)), specView(e.spec, madeFrom(s, e)?.spec, fieldsOf(s.id)), e.page_sha && h('a', { cls: 'btn', href: `/files/${e.page_sha}`, target: '_blank', rel: 'noopener' }, ic('open'), 'Открыть страницу'),
      h('div', { cls: 'shots' }, sidesOf(s.id).filter(([k]) => e[`${k}_sha`]).map(([k, l]) => h('figure', null, h('figcaption', null, ic(SIDE[l]), l), shot(e[`${k}_sha`], l))))))
  })
  // живое обновление не сворачивает раскрытую редакцию
  d.open = S.open.has(key)
  return d
}))

// ---------- форма ТЗ ----------
async function editPage(id) {
  const s = id === null ? null : await api('GET', `/screens/${encodeURIComponent(id)}`)
  const cur = s?.proposal ?? s?.actual ?? null
  // пришли из замечания «Изменение»: предложение закроет его
  const issue = S.fromIssue?.screen_id === id ? S.fromIssue : null
  S.fromIssue = null
  const stages = s ? [] : (await api('GET', '/plan')).stages.filter((p) => !p.done)
  const shots = { phone_sha: cur?.phone_sha ?? null, tablet_sha: cur?.tablet_sha ?? null, ...(id === KIT && { page_sha: cur?.page_sha ?? null }) }
  let busy = 0
  const lines = (v) => v.split('\n').map((x) => x.replace(/^\s*[-•*]\s+/, '').trim()).filter(Boolean)
  /** Раздел формы: слева значок, название и подсказка, справа поле. */
  const part = (icon, title, hint, body, o = {}) => h('div', { cls: `fr ${o.cls ?? ''}` }, h('div', { cls: 'frl' }, h('span', { cls: 'media' }, ic(icon)), h('div', { cls: 'grow' }, h(o.for ? 'label' : 'b', o.for ? { for: o.for } : null, title), hint && h('small', null, hint), o.extra)), h('div', { cls: 'frb' }, body))
  const text = (k, hint, list) => {
    const el = h('textarea', { name: k, rows: '2', id: `f-${k}` })
    el.value = cur ? [].concat(cur.spec[k]).join('\n') : ''
    // у списков видно, сколько получилось пунктов
    const count = list && h('span', { cls: 'tag' })
    const show = () => { const n = lines(el.value).length; count.textContent = plural(n, 'пункт', 'пункта', 'пунктов'); count.hidden = !n; if (k === 'ask') el.closest('.fr')?.classList.toggle('open', n > 0) }
    const row = part(SPEC[k], fieldsOf(id)[k], id === KIT && k !== 'ask' ? (list ? 'Каждый пункт с новой строки' : '') : hint, el, { cls: k === 'ask' ? 'ask' : '', for: el.id, extra: count })
    if (list) { el.addEventListener('input', show); show() }
    return row
  }
  const drop = (k, label) => {
    if (id !== KIT && cur?.[k] && !ownsShots()) return fixedShot(cur[k], label)
    const pic = h('div')
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      if (!input.files[0]) return
      busy++; save.disabled = true
      try {
        const f = await upload(input.files[0])
        if (!f.mime.startsWith('image/')) throw new Error('Нужна картинка JPG, PNG, WebP или GIF')
        shots[k] = f.sha; show()
      } catch (e) { toast(e.message) } finally { busy--; save.disabled = busy > 0; input.value = '' }
    } })
    const show = () => pic.replaceChildren(shots[k] ? h('img', { src: `/files/${shots[k]}`, alt: label }) : h('span', { cls: 'mute' }, 'Нет снимка'))
    show()
    return h('div', { cls: 'drop' }, pic, h('div', null, h('b', { cls: 'side-l' }, ic(SIDE[label]), label), h('div', null, h('button', { type: 'button', cls: 'link', onclick: () => input.click() }, 'Выбрать'), h('button', { type: 'button', cls: 'link', onclick: () => { shots[k] = null; show() } }, 'Убрать')), input))
  }
  const pageDrop = () => {
    const state = h('span', { cls: 'mute small' })
    const show = (t) => (state.textContent = t ?? (shots.page_sha ? 'Страница загружена' : 'Страницы ещё нет'))
    const input = h('input', { type: 'file', accept: '.html,.htm', hidden: true, onchange: async () => {
      if (!input.files[0]) return
      busy++; save.disabled = true
      try {
        const f = await upload(input.files[0])
        if (f.mime !== 'text/html') throw new Error('Страница UI kit: один файл HTML')
        shots.page_sha = f.sha; formDirty = true; show(`Новая страница: ${input.files[0].name}`)
      } catch (e) { toast(e.message) } finally { busy--; save.disabled = busy > 0; input.value = '' }
    } })
    show()
    return part('kit', 'Живая страница', 'Один файл HTML. Согласуется вместе с правилами', h('div', { cls: 'drop' }, h('div', { cls: 'grow' }, state), h('button', { type: 'button', cls: 'btn', onclick: () => input.click() }, ic('upload'), 'Загрузить HTML'), input))
  }
  const save = h('button', { cls: 'btn pri', type: 'submit' }, ic('send'), 'Предложить')
  const form = h('form', { onsubmit: act(async () => {
    const spec = { goal: form.goal.value, access: form.access.value }
    for (const k of ['screen', 'rules', 'accept', 'ask']) spec[k] = lines(form[k].value)
    const body = { base_n: s?.latest_n ?? 0, spec, ...shots, skip: form.skip.checked, why: form.why.value, issue_id: issue?.id }
    if (s) {
      const r = await api('POST', `/screens/${encodeURIComponent(id)}/editions`, body)
      if (r.unchanged) return toast('Ничего не изменилось')
      S.tab[id] = 'new'
      formDirty = false
      location.hash = url(id)
    } else {
      const r = await api('POST', '/screens', { ...body, title: form.title.value, group: form.group.value, priority: form.priority.value ? Number(form.priority.value) : null })
      formDirty = false
      location.hash = url(r.id)
    }
    toast('Предложение отправлено на согласование')
  }), oninput: () => (formDirty = true) },
    !s && [part('file', 'Название', 'Как экран называется в приложении', h('input', { name: 'title', id: 'f-title', required: true, maxLength: 200 }), { for: 'f-title' }), part('folder', 'Группа', 'Раздел карты', groupInput('group')),
      part('plan', 'Приоритет', 'Необязательно', h('select', { name: 'priority', id: 'f-prio' }, h('option', { value: '' }, 'Без приоритета'), stages.map((p) => h('option', { value: String(p.n) }, `${p.n}. ${p.title}`))), { for: 'f-prio' })],
    text('goal', 'Зачем нужен экран'), text('screen', 'Каждый пункт с новой строки', true), text('rules', 'Каждое правило с новой строки', true), text('access', 'Кому доступно и что записывается'), text('accept', 'Проверки, по которым работа готова', true), text('ask', 'Открытые вопросы. Чтобы согласовать ТЗ, список должен быть пустым', true),
    id === KIT && pageDrop(), part('image', 'Снимки', id === KIT ? 'Обе темы' : h('a', { href: url(KIT), target: '_blank' }, 'Должны соответствовать UI kit'), h('div', { cls: 'uploads' }, sidesOf(id).map(([k, l]) => drop(`${k}_sha`, l)))),
    id !== KIT && part('ban', 'Не делаем', 'Экран останется на карте с пометкой', h('label', { cls: 'check' }, h('input', { type: 'checkbox', name: 'skip', checked: !!cur?.skip }), 'Этот экран не делаем')),
    id === KIT && h('input', { type: 'checkbox', name: 'skip', hidden: true }),
    h('div', { cls: 'formbar' }, s ? h('input', { name: 'why', required: true, maxLength: 2000, placeholder: 'Почему меняем, обязательно', 'aria-label': 'Почему меняем', value: issue ? `Замечание ${issue.id}: ${issue.text.replace(/\s+/g, ' ').slice(0, 300)}` : null }) : h('input', { name: 'why', type: 'hidden', value: 'Новый экран' }), h('a', { cls: 'btn', href: s ? url(id) : '#/' }, 'Отмена'), save))
  formDirty = false
  const ai = s && aiBar(s, form, lines)
  return () => {
    if (form.isConnected) return
    shell('map', h('h1', null, s ? `${full(s)}: новая редакция` : 'Новый экран'), s?.proposal && s.proposal.votes.length > 0 && h('p', { cls: 'mute' }, 'Уже есть согласия. После правки все отвечают заново.'), ai, h('div', { cls: 'panel editform' }, form))
  }
}
/** Просьба агенту: он заполняет поля этой формы, а сохраняет их только человек. */
function aiBar(s, form, lines) {
  const KEYS = Object.keys(fieldsOf(s.id))
  const LIST = ['screen', 'rules', 'accept', 'ask']
  const str = (v) => [].concat(v ?? '').join('\n')
  const get = () => Object.fromEntries(KEYS.map((k) => [k, LIST.includes(k) ? lines(form[k].value) : form[k].value.trim()]))
  const put = (k, v) => { form[k].value = v; form[k].dispatchEvent(new Event('input', { bubbles: true })) }
  const same = (a, b) => str(a).trim() === str(b).trim()
  const box = h('section', { cls: 'panel aibar', 'aria-live': 'polite' })
  let d = s.draft
  let before = null
  const prompt = () => `Заполни черновик ТЗ на платформе Vistegra: просьба ${d.draft_id}, экран №${s.id} «${s.title}».
1. list_draft_requests с draft_id ${d.draft_id}: моё пожелание и то, что я уже ввёл.
2. get_screen с images: true, get_ui_kit и, если нужно, get_prototype. Посмотри, что на снимках.
3. fill_draft с draft_id ${d.draft_id}: пиши коротко, проверяемыми пунктами. Чего не знаешь, запиши вопросом в ask, не придумывай.
Через propose_spec ничего не отправляй: я прочитаю поля и предложу сам.${d.wish ? `\nПожелание: ${d.wish}` : ''}`
  const copy = () => copyText(prompt(), 'Просьба скопирована. Вставьте её в чат своего агента')
  const dialog = () => {
    const wish = h('textarea', { rows: 3, maxLength: 2000, placeholder: 'Необязательно. Например: заполни всё по снимкам, коротко', 'aria-label': 'Пожелание' })
    const dlg = h('dialog', { onclose: () => dlg.remove() }, h('form', { onsubmit: act(async () => {
      d = await api('POST', '/drafts', { screen_id: s.id, wish: wish.value, fields: get() })
      before = null
      dlg.close(); draw(); await copy()
    }) }, h('h2', null, 'Попросить агента'), h('p', { cls: 'mute small' }, 'Агент заполнит поля этой формы. В ТЗ ничего не попадёт, пока вы не нажмёте «Предложить».'), h('label', { cls: 'f' }, h('span', null, 'Пожелание'), wish),
      h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, ic('ai'), 'Скопировать просьбу'), h('button', { cls: 'btn', type: 'button', onclick: () => dlg.close() }, 'Отмена'))))
    document.body.append(dlg); openDialog(dlg)
  }
  let filled = [], kept = []
  /** Поля, которые человек успел изменить после просьбы, не трогаем. */
  const apply = () => {
    before ??= { ...Object.fromEntries(KEYS.map((k) => [k, form[k].value])), why: form.why.value }
    filled = []; kept = []
    for (const k of KEYS) {
      if (!(k in d.spec) || same(d.spec[k], get()[k])) continue
      if (!same(get()[k], d.fields[k])) { kept.push(k); continue }
      put(k, str(d.spec[k])); filled.push(k)
      const row = form[k].closest('.fr')
      row.classList.add('ai')
      form[k].addEventListener('input', () => row.classList.remove('ai'), { once: true })
    }
    if (d.why && !form.why.value) form.why.value = d.why
    d.fields = get()
    if (filled.length) formDirty = true
  }
  const names = (a) => a.map((k) => `«${fieldsOf(s.id)[k]}»`).join(', ')
  const undo = () => { for (const k of KEYS) { put(k, before[k]); form[k].closest('.fr').classList.remove('ai') } form.why.value = before.why; drop() }
  const drop = act2(async () => { await api('DELETE', `/drafts/${d.draft_id}`).catch(() => {}); d = null; before = null; draw() })
  const draw = () => {
    box.classList.toggle('wait', d?.status === 'waiting')
    box.classList.toggle('ready', d?.status === 'filled')
    box.replaceChildren(...(!d ? [h('div', { cls: 'grow' }, h('b', null, 'Помощь агента'), h('p', { cls: 'mute small' }, 'Он посмотрит снимки и заполнит поля. Сохранять или нет, решаете вы.')), h('button', { type: 'button', cls: 'btn', onclick: dialog }, ic('ai'), 'Попросить агента')]
      : d.status === 'waiting' ? [h('span', { cls: 'spin', 'aria-hidden': 'true' }), h('div', { cls: 'grow' }, h('b', null, 'Ждём агента'), h('p', { cls: 'mute small' }, 'Вставьте просьбу в чат своего агента. Поля заполнятся здесь сами.')), h('button', { type: 'button', cls: 'btn', onclick: copy }, ic('clip'), 'Скопировать ещё раз'), h('button', { type: 'button', cls: 'btn ghost', onclick: drop }, 'Отменить')]
      : [h('span', { cls: 'media' }, ic('ai')), h('div', { cls: 'grow' }, h('b', null, filled.length ? `${name(d.agent)} заполнил поля. Проверьте и нажмите «Предложить»` : `${name(d.agent)}: новых правок нет`), filled.length > 0 && h('p', { cls: 'small' }, names(filled)), kept.length > 0 && h('p', { cls: 'small' }, `Не тронуты, вы их меняли: ${names(kept)}`), d.note && h('p', { cls: 'mute small' }, linkify(d.note))),
        before && h('button', { type: 'button', cls: 'btn', onclick: undo }, ic('undo'), 'Вернуть как было'), h('button', { type: 'button', cls: 'btn', onclick: dialog }, ic('ai'), 'Попросить доработать')]).filter(Boolean))
  }
  if (d) {
    // страницу открыли заново: возвращаем то, что человек успел ввести до просьбы
    for (const k of KEYS) if (!same(get()[k], d.fields[k])) { put(k, str(d.fields[k])); formDirty = true }
    if (d.status === 'filled') apply()
  }
  S.onDraft = (e) => take(e).catch((x) => toast(x.message))
  const take = async (e) => {
    if (!box.isConnected || e.draft_id !== d?.draft_id) return
    if (e.status === 'gone') { d = null; return draw() }
    const fresh = (await api('GET', `/drafts?id=${e.draft_id}`))[0]
    d = { ...fresh, fields: d.fields }
    apply(); draw(); toast('Агент заполнил поля')
  }
  draw()
  return box
}
let formDirty = false

// ---------- согласование ----------
function reviewPage() {
  const list = S.list.filter((s) => s.waits_me)
  const can = (s) => s.questions === 0 && (s.has_spec || s.skip)
  for (const id of S.picked) if (!list.some((s) => s.open.id === id && can(s))) S.picked.delete(id)
  const count = () => { bar.hidden = !S.picked.size; bar.querySelector('button').textContent = `Согласен с выбранными (${S.picked.size})` }
  const bar = h('div', { cls: 'sticky' }, h('button', { cls: 'btn pri', onclick: act(async () => {
    const n = S.picked.size
    if (!(await ask(`Согласовать ${plural(n, 'экран', 'экрана', 'экранов')}?`, 'Вы подтверждаете, что прочитали ТЗ каждого из них.', { label: 'Прочитал и согласен' }))) return
    const r = await api('POST', '/votes', { editions: [...S.picked] })
    S.picked.clear()
    toast(r.failed.length ? `Согласовано: ${r.done.length}. Не удалось: ${r.failed.length}. ${r.failed[0].error}` : `Согласовано: ${r.done.length}`)
    await refresh()
  }) }, ''))
  const groups = Map.groupBy(list, (s) => s.group)
  const polls = S.list.filter((s) => s.polls_wait_me)
  const themed = S.list.flatMap((s) => s.theme_polls)
  shell('review', h('h1', null, 'Ждут вашего ответа'), polls.length + themed.length > 0 && h('section', { cls: 'panel' }, h('h2', null, ic('poll'), 'Опросы'), themed.map((t) => h('a', { cls: 'note pollink', href: `#/t/${t.id}/poll-${t.poll_id}` }, h('b', null, t.title), ' · общая тема')), polls.map((s) => h('a', { cls: 'note pollink', href: url(s.id) }, h('b', null, full(s)), ` · ${plural(s.polls_wait_me, 'опрос', 'опроса', 'опросов')}`))), !list.length && !polls.length && !themed.length ? h('div', { cls: 'empty' }, ic('review'), 'Всё согласовано, новых предложений нет') : [...groups].map(([g, items]) => {
    const free = items.filter(can)
    return h('section', { cls: 'panel' }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, g), free.length > 1 && h('button', { cls: 'link', onclick: () => { const all = free.every((s) => S.picked.has(s.open.id)); for (const s of free) all ? S.picked.delete(s.open.id) : S.picked.add(s.open.id); view.render() } }, free.every((s) => S.picked.has(s.open.id)) ? 'Снять' : `Выбрать ${free.length}`)),
      items.map((s) => {
        const box = h('input', { type: 'checkbox', 'aria-label': `Выбрать №${s.id}`, disabled: !can(s), checked: S.picked.has(s.open.id), onchange: () => { box.checked ? S.picked.add(s.open.id) : S.picked.delete(s.open.id); count() } })
        const det = h('details', null, h('summary', null, 'Прочитать ТЗ'))
        det.addEventListener('toggle', async () => {
          if (!det.open || det.children.length > 1) return
          try { const f = await api('GET', `/screens/${encodeURIComponent(s.id)}`); if (f.proposal && det.children.length < 2) det.append(h('div', null, f.proposal.why && h('p', null, 'Почему: ', f.proposal.why), specView(f.proposal.spec, f.actual?.spec, fieldsOf(s.id)))) } catch (e) { toast(e.message) }
        })
        const sha = s.phone_sha ?? s.tablet_sha
        return h('div', { cls: 'rev' }, h('label', { cls: 'check' }, box), sha && h('img', { cls: 'pic', src: `/files/${sha}`, alt: '', loading: 'lazy', onclick: () => zoom(`/files/${sha}`, s.title) }),
          h('div', { cls: 'grow' }, h('a', { href: url(s.id) }, h('b', null, full(s))), h('div', { cls: 'row' }, badge(s), s.state === 'changing' && h('span', { cls: 'tag' }, `редакция ${s.open.n}`), s.questions > 0 && h('span', { cls: 'tag ask' }, 'Сначала ответьте на вопросы'), openMarks(s) > 0 && h('span', { cls: 'tag ask' }, `В обсуждении не решено: ${openMarks(s)}`), !s.has_spec && !s.skip && h('span', { cls: 'tag' }, 'Только снимки, без ТЗ'), s.themes.map((t) => h('a', { cls: 'tag new', href: `#/t/${t.id}` }, ic('layers'), `Вместе с другими: ${t.title}`))), det))
      }))
  }), bar)
  count()
}

// ---------- новое ----------
const EV = {
  note_moved: (d) => `ветка перенесена: ${d.to_place}`,
  screen: () => 'новый экран',
  table: (d) => `таблица, версия ${d.n}: ${d.summary}${d.why ? `. Почему: ${d.why}` : ''}`,
  plan: (d) => `план: ${d.changes.join('; ')}${d.why ? `. Почему: ${d.why}` : ''}`,
  proposed: (d) => `предложение, редакция ${d.n}${d.why ? `: ${d.why}` : ''}${d.votes_reset ? '. Согласия сброшены' : ''}`,
  vote: (d) => (d.vote === 'yes' ? `согласие с ТЗ, редакция ${d.n}` : `против редакции ${d.n}: ${d.reason}`),
  accepted: (d) => (d.skip ? 'Все согласились: экран не делаем' : `Все согласились: действует редакция ${d.n}`),
  rejected: (d) => `отклонена редакция ${d.n}: ${d.reason}`,
  views: (d) => `снимки прототипа «было и стало»: ${d.count}`,
  prototype: (d) => `прототип, версия ${d.proto_n}: ${d.why}`,
  dev: (d) => `разработка: ${DEV[d.to].toLowerCase()}`,
  note: (d) => (d.reply_to ? 'ответ: ' : '') + (d.text || plural(d.files, 'файл', 'файла', 'файлов')),
  theme: (d) => `общая тема на ${plural(d.screens.length, 'экран', 'экрана', 'экранов')}${d.text ? `: ${d.text}` : ''}`,
  theme_set: (d) => `в теме ${d.changes.join(', ')}`,
  theme_draft: (d) => `черновик решения: ${d.text}`,
  theme_decided: (d) => `решение: ${d.text}`,
  theme_closed: () => 'тема закрыта: всё согласовано',
  issue: (d) => `новое замечание${d.urgent ? ', срочно' : ''}: ${d.text}`,
  issue_set: (d) => `замечание «${d.text}»: ${[...d.changes, d.comment].filter(Boolean).join(', ')}`,
  issue_moved: (d) => `замечание перенесено на экран №${d.to}`,
  note_resolved: (d) => `обсуждение закрыто: ${d.text || 'комментарий'}`,
  note_reopened: (d) => `обсуждение снова открыто: ${d.text || 'комментарий'}`,
  react: (d) => (d.reaction ? `${REACT.find((r) => r[0] === d.reaction)[1].toLowerCase()}: «${d.text}»` : `реакция убрана: «${d.text}»`),
  vote_back: (d) => `голос отозван, редакция ${d.n}`,
  shots: (d) => `предложен новый снимок: ${d.text}`,
  shots_set: (d) => (d.take ? `снимок заменён, редакция ${d.edition}: ${d.text}` : `снимок не подошёл: ${d.reason}`),
  groups: (d) => (d.total > 1 ? `схема: ${plural(d.total, 'правка', 'правки', 'правок')}` : `схема: ${d.changes[0]}`),
  links: (d) => (d.total > 1 ? `связи экранов: ${plural(d.total, 'правка', 'правки', 'правок')}${d.screens > 1 ? `, ${plural(d.screens, 'экран', 'экрана', 'экранов')}` : ''}` : `связь ${d.changes[0]}`),
  poll: (d) => `новый опрос: ${d.question}`,
  poll_vote: (d) => `ответ на опрос «${d.question}»: ${d.answer.join(', ')}`,
  poll_closed: (d) => `опрос закрыт: ${d.question}`,
  note_edit: () => 'комментарий исправлен',
  note_deleted: () => 'комментарий удалён',
  poll_edit: (d) => `опрос исправлен: ${d.question}`,
  poll_deleted: () => 'опрос удалён',
  screen_deleted: (d) => `удалён экран №${d.id} «${d.title}»`,
  talk_deleted: (d) => (d.old_sheets ? `убраны комментарии листов «Как в прототипе»: ${d.notes}` : 'обсуждения экрана очищены'),
  meta: () => 'изменены название, группа или приоритет',
}
const EVI = { theme: 'layers', theme_set: 'layers', theme_draft: 'ai', theme_decided: 'check', theme_closed: 'check', groups: 'flow', links: 'branch', shots: 'image', shots_set: 'image', screen_deleted: 'trash', talk_deleted: 'trash', react: 'thumbup', vote_back: 'undo', issue: 'bug', issue_set: 'bug', issue_moved: 'bug', screen: 'plus', table: 'tables', plan: 'plan', proposed: 'file', vote: 'users', accepted: 'review', rejected: 'ban', prototype: 'proto', dev: 'code', note: 'talk', note_resolved: 'check', note_reopened: 'undo', poll: 'poll', poll_vote: 'poll', poll_closed: 'poll', note_deleted: 'trash', poll_deleted: 'trash' }
/** Значок события и его цвет: зелёный согласие и готово, красный несогласие и ошибки, жёлтый ждёт действия, серый отмена и удаление. */
function evMark(e) {
  const d = e.data
  if (e.kind === 'react') return { yes: ['thumbup', 'good'], no: ['thumbdown', 'bad'], seen: ['eye', 'dim'] }[d.reaction] ?? ['undo', 'dim']
  if (e.kind === 'vote') return d.vote === 'yes' ? ['thumbup', 'good'] : ['thumbdown', 'bad']
  if (e.kind === 'shots') return ['image', 'wait']
  if (e.kind === 'shots_set') return ['image', d.take ? 'good' : 'bad']
  if (e.kind === 'accepted') return [EVI.accepted, d.skip ? 'dim' : 'good']
  if (e.kind === 'dev') return { done: ['check', 'good'], review: ['code', 'wait'], none: ['code', 'dim'] }[d.to] ?? ['code', '']
  if (e.kind === 'issue_set') { const to = d.changes?.find((x) => x.includes('→')) ?? ''; return / → (Закрыто|В ТЗ.*)$/.test(to) ? ['check', 'good'] : to.endsWith('Проверить') ? ['bug', 'wait'] : to.endsWith('Не делаем') ? ['ban', 'dim'] : ['bug', ''] }
  return [EVI[e.kind] ?? 'edit', { rejected: 'bad', issue: 'bad', note_resolved: 'good', theme_decided: 'good', theme_closed: 'good', vote_back: 'dim', screen_deleted: 'dim', talk_deleted: 'dim', note_deleted: 'dim', poll_deleted: 'dim', poll_closed: 'dim' }[e.kind] ?? '']
}
// ---------- прототип ----------
const mb = (n) => `${(n / 1048576).toFixed(1).replace('.', ',')} МБ`
/** only: прежний прототип одним файлом. Без сборок он показан сразу. */
async function protoPage(only = false) {
  const [[last, ...old], built, kit] = await Promise.all([api('GET', '/prototype'), api('GET', '/builds'), playKit()])
  const base_n = last?.n ?? 0
  const links = (p, main) => [h('a', { cls: main ? 'btn pri' : 'btn ghost sm', href: `/files/${p.sha}`, target: '_blank', rel: 'noopener' }, ic('open'), main ? 'Открыть прототип' : 'Открыть'), h('a', { cls: main ? 'btn' : 'btn ghost sm', href: `/files/${p.sha}/raw`, download: `vistegra-prototype-v${p.n}.html` }, ic('download'), main ? `Скачать, ${mb(p.size)}` : 'Скачать')]
  const publish = (sha, title, preset) => new Promise((done) => {
    const f = h('form', { onsubmit: act(async () => { await api('POST', '/prototype', { sha, base_n, why: f.why.value }); d.close(); toast('Новая версия сохранена'); await refresh() }) }, h('h2', null, title), h('label', { cls: 'f' }, h('span', null, 'Что изменилось'), h('textarea', { name: 'why', required: true, maxLength: 1000, placeholder: 'Например: №41, причина отмены стала обязательной' })),
      h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
    const d = h('dialog', { onclose: () => { d.remove(); done() } }, f)
    if (preset) f.why.value = preset
    document.body.append(d)
    openDialog(d)
  })
  const choose = () => { const i = h('input', { type: 'file', accept: '.html,.htm', onchange: async () => { if (!i.files[0]) return; try { toast('Загружаю файл'); const f = await upload(i.files[0]); if (f.mime !== 'text/html') throw new Error('Прототип: один файл HTML'); await publish(f.sha, `Версия ${base_n + 1}`) } catch (e) { toast(e.message) } } }); i.click() }
  const load = () => S.me.canVote && h('button', { cls: 'btn', onclick: choose }, ic('upload'), 'Загрузить новую версию')
  if (built.last && !only) return () => shell('proto', h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Прототип'), last && h('a', { cls: 'btn ghost', href: '#/proto/old' }, ic('history'), 'Прежний')), kit.panel(built, refresh))
  return () => shell('proto', only ? h('div', { cls: 'row nav' }, h('a', { cls: 'btn ghost back', href: '#/proto' }, ic('left'), 'Прототип'), h('h1', { cls: 'grow' }, 'Прежний прототип'), load()) : h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Прототип'), load()),
    !only && kit.panel(built, refresh),
    last ? h('section', { cls: 'panel proto' }, h('div', { cls: 'row' }, h('h2', null, `Версия ${last.n}`), h('span', { cls: 'tag ok' }, ic('check'), 'Последняя')), h('div', { cls: 'post' }, avatar(last.author), h('div', { cls: 'row small' }, h('b', null, name(last.author)), h('span', { cls: 'role' }, role(last.author)), h('span', { cls: 'mute' }, when(last.at))), h('p', null, linkify(last.why))),
      h('div', { cls: 'row' }, links(last, true)), h('p', { cls: 'mute small' }, 'Прототип показывает вид и поведение. Разрабатывают по согласованному ТЗ.')) : h('div', { cls: 'empty' }, ic('proto'), 'Прототип ещё не загрузили'),
    old.length > 0 && h('section', { cls: 'panel' }, h('h2', null, ic('history'), 'Прежние версии'), old.map((p) => h('div', { cls: 'post' }, avatar(p.author), h('div', { cls: 'row small' }, h('b', null, `Версия ${p.n}`), h('span', { cls: 'mute' }, `${name(p.author)}, ${when(p.at)}`)), h('p', null, linkify(p.why)),
      h('div', { cls: 'row small' }, links(p), p.sha !== last.sha && S.me.canVote && h('button', { cls: 'btn ghost sm', onclick: () => publish(p.sha, `Вернуть версию ${p.n}`, `Вернули версию ${p.n}`) }, ic('undo'), 'Вернуть'))))))
}

// ---------- обсуждения ----------
const TOPICS = [
  ['open', 'Открытые', (t) => !t.closed && !t.issue],
  ['me', 'Ждут меня', (t) => !t.closed && (t.kind === 'poll' ? S.me.canVote && !t.voted.includes(S.me.id) : t.note_ids.some((id) => S.mentions.some((m) => m.note_id === id)))],
  ['theme', 'Общие', (t) => t.kind === 'theme'],
  ['ask', 'Вопросы и правки', (t) => !t.closed && t.mark && !t.mark.done],
  ['poll', 'Опросы', (t) => t.kind === 'poll'],
  ['done', 'Решённые', (t) => t.closed && !t.issue],
  ['all', 'Все', (t) => !t.issue],
]
async function talkPage() {
  let list = await api('GET', `/topics?q=${encodeURIComponent(S.topicQ ?? '')}`), timer, turn = 0
  return () => {
    const search = h('input', { type: 'search', placeholder: 'Номер экрана или слова', 'aria-label': 'Поиск по обсуждениям', 'data-draft': 'topics', value: S.topicQ ?? '', oninput: () => { S.topicQ = search.value; clearTimeout(timer); timer = setTimeout(async () => { const my = ++turn; try { const got = await api('GET', `/topics?q=${encodeURIComponent(S.topicQ)}`); if (my === turn) { list = got; draw() } } catch (e) { toast(e.message) } }, 250) } })
    const chips = h('div', { cls: 'chips', role: 'group', 'aria-label': 'Фильтры' }), box = h('div')
    const draw = () => {
      chips.replaceChildren(...TOPICS.map(([id, label, fn]) => h('button', { cls: 'chip', 'aria-pressed': String(S.topics === id), onclick: () => { S.topics = id; draw() } }, ic(id === 'all' ? 'list' : FICON[id]), label, h('b', null, String(list.filter(fn).length)))))
      const show = list.filter(TOPICS.find((x) => x[0] === S.topics)[2])
      box.replaceChildren(show.length ? h('div', { cls: 'panel topics' }, show.map(topicRow)) : h('div', { cls: 'empty' }, ic(S.topicQ ? 'search' : 'talk'), S.topicQ ? 'Здесь ничего не нашлось. Посмотрите на вкладке «Все»' : S.topics === 'me' ? 'Вашего ответа никто не ждёт' : 'Здесь пока нет тем'))
    }
    draw()
    shell('talk', h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Обсуждения'), h('button', { cls: 'btn pri', onclick: () => startTheme([]) }, ic('plus'), 'Новая тема')), search, chips, box)
  }
}
const topicRow = (t) => {
  const wait = TOPICS[1][2](t)
  const word = t.kind === 'poll' ? ['голос', 'голоса', 'голосов'] : ['ответ', 'ответа', 'ответов']
  return h('a', { cls: 'topic', href: t.theme ? `#/t/${t.id}` : t.scheme ? schemeUrl(t.scheme, t.id) : `${url(t.screen_id)}/${t.kind}-${t.id}` }, avatar(t.author),
    h('div', { cls: 'grow' }, h('b', { cls: 'subj' }, t.theme?.title || t.text || (t.files ? plural(t.files, 'файл', 'файла', 'файлов') : 'Комментарий удалён')),
      h('div', { cls: 'row small mute' }, t.theme ? h('span', { cls: 'where' }, ic('layers'), `Общая тема: ${t.theme.screens.map((x) => (isScreen(x) ? `№${x}` : S.list.find((y) => y.id === x)?.title ?? x)).join(', ')}`) : t.scheme ? h('span', { cls: 'where' }, ic('schemes'), schemeName(t.scheme)) : h('span', { cls: 'where' }, full({ id: t.screen_id, title: t.title })), t.theme && !t.closed && h('span', { cls: `tag ${TSTATE[t.theme.state][1]}` }, TSTATE[t.theme.state][0]), t.mark && markTag(t.mark), t.ref && !t.theme && h('span', { cls: 'where cut about' }, `${fieldsOf(t.screen_id)[t.ref.field]}: ${t.ref.text}`), t.spot && h('span', { cls: 'where about' }, `Место на снимке: ${SHOT[t.spot.side].toLowerCase()}`), t.refs?.length > 0 && h('span', { cls: 'where' }, ic('hash'), `Упомянуты: ${t.refs.slice(0, 5).map((x) => `#${x}`).join(', ')}${t.refs.length > 5 ? ` и ещё ${t.refs.length - 5}` : ''}`), t.kind === 'poll' && h('span', { cls: 'tag new' }, ic('poll'), 'Опрос'), t.shots && h('span', { cls: 'tag new' }, ic('image'), 'Новый снимок'), wait && h('span', { cls: 'tag no' }, ic('at'), 'Ждёт вас'), t.closed && h('span', { cls: 'tag ok' }, ic('check'), t.kind === 'poll' ? 'Закрыт' : ended(t)))),
    h('div', { cls: 'faces', 'aria-hidden': 'true' }, t.people.slice(0, 4).map((id) => avatar(id, 's'))),
    h('div', { cls: 'last small' }, h('b', null, plural(t.replies, ...word)), h('span', { cls: 'mute' }, t.replies ? `${name(t.last_by)}, ${when(t.last_at)}` : when(t.at))))
}
/** Подробности события: о каком пункте, что изменилось, и куда перейти. */
function newsMore(e) {
  if (e.kind === 'links' || e.kind === 'groups') return [e.data.total > 1 && h('ul', { cls: 'evl small' }, e.data.changes.slice(0, 5).map((t) => h('li', null, t))), e.data.total > 5 && h('p', { cls: 'mute small' }, `и ещё ${e.data.total - 5}`), e.screen_id && h('a', { cls: 'small', href: `${url(e.screen_id)}/links` }, 'Открыть связи')]
  const a = e.about
  if (!a) return null
  const f = fieldsOf(e.screen_id)
  const line = (cls, sign, t) => h('li', { cls }, h('span', { 'aria-label': sign === '+' ? 'добавлено' : 'убрано' }, sign), h('span', null, t))
  const link = (at, t) => h('a', { cls: 'small', href: `${url(e.screen_id)}/${at}` }, t)
  if ('topic' in a) return [
    a.offer && h('div', { cls: 'offerpics' }, offerSides(a.offer).map(([k, l]) => h('img', { src: `/files/${a.offer[k]}`, alt: l, loading: 'lazy' }))),
    a.ref ? h('div', { cls: 'evq' }, h('small', null, ic(SPEC[a.ref.field]), f[a.ref.field]), a.ref.text) : a.spot ? h('div', { cls: 'evq' }, h('small', null, ic('spot'), `Место на снимке: ${SHOT[a.spot.side].toLowerCase()}`), spotCrop(a.spot)) : a.topic && !a.theme && h('div', { cls: 'evq' }, h('small', null, ic('reply'), 'В теме'), a.topic),
    e.kind === 'note_resolved' && a.ref && h('p', { cls: 'small' }, a.decision ? ['Решили: ', h('b', null, a.decision)] : 'Пункт оставили как есть'),
    a.theme ? h('a', { cls: 'small', href: `#/t/${a.theme_id}` }, 'Открыть тему') : a.scheme ? h('a', { cls: 'small', href: a.scheme.path }, 'Открыть на схеме') : link(`note-${e.data.note_id}`, 'Открыть обсуждение')]
  const rows = (a.diff ?? []).flatMap((d) => [...d.removed.map((t) => [d.field, 'del', '−', t]), ...d.added.map((t) => [d.field, 'add', '+', t]), ...(d.moved ? [[d.field, '', '', 'изменён порядок']] : [])])
  const show = rows.slice(0, 6)
  return [
    a.empty ? h('p', { cls: 'mute small' }, 'ТЗ в этой редакции ещё не написано') : a.first && a.goal && h('div', { cls: 'evq' }, h('small', null, ic('target'), f.goal), a.goal),
    show.length > 0 && h('div', { cls: 'evd' }, [...new Set(show.map((r) => r[0]))].map((k) => [h('small', null, ic(SPEC[k]), f[k]), h('ul', null, show.filter((r) => r[0] === k).map(([, cls, sign, t]) => line(cls, sign, t)))])),
    rows.length > show.length && h('p', { cls: 'mute small' }, `и ещё ${rows.length - show.length}`),
    a.shots && h('p', { cls: 'small' }, 'Изменены снимки'), a.piece && h('p', { cls: 'small' }, 'Изменён кусочек прототипа'),
    link(a.many ? `ed-${e.data.n}` : 'spec', `Открыть редакцию ${e.data.n}`)]
}
const NEWS = [['', 'Всё', 'list'], ['spec', 'ТЗ и голоса', 'file'], ['talk', 'Обсуждения', 'talk'], ['other', 'План и прочее', 'plan']]
/** Лента частями: следующая подгружается при прокрутке, кнопка остаётся на всякий случай. */
async function newsPage() {
  const PAGE = 30
  const st = (S.news ??= { kind: '', who: '', q: '', shown: PAGE })
  const load = (o) => api('GET', `/events?${new URLSearchParams({ view: 1, kind: st.kind, who: st.who, q: st.q, ...o })}`)
  // живое обновление возвращает столько же, сколько уже было открыто
  let r = await load({ limit: Math.min(st.shown, 300) })
  let list = r.items
  const from = S.seen
  if (r.last > S.seen) { await api('POST', '/seen', { event_id: r.last }); S.seen = r.last }
  S.unread = 0
  const titles = Object.fromEntries(S.list.map((s) => [s.id, s.title]))
  const row = (e) => h('div', { cls: `ev ${e.id > from && e.actor !== S.me.id ? 'un' : ''}` }, h('span', { cls: 'evava' }, avatar(e.actor), ((m) => h('span', { cls: m[1] }, ic(m[0])))(evMark(e))), h('div', { cls: 'grow evbody' },
    e.kind === 'prototype' && h('a', { href: e.data.build ? '#/proto' : '#/proto/old' }, h('b', null, 'Прототип')),
    e.kind === 'plan' && h('a', { href: '#/project' }, h('b', null, 'План')),
    e.kind === 'table' && h('a', { href: `#/tables/${e.data.table_id}` }, h('b', null, e.data.title)),
    e.about?.theme ? h('a', { href: `#/t/${e.about.theme_id}/note-${e.data.note_id}` }, h('b', null, `Общая тема «${e.about.theme}»`)) : e.about?.scheme ? h('a', { href: e.about.scheme.path }, h('b', null, e.about.scheme.title)) : e.screen_id && h('a', { href: url(e.screen_id) + (e.kind.endsWith('_deleted') ? '' : e.data.note_id ? `/note-${e.data.note_id}` : e.data.poll_id ? `/poll-${e.data.poll_id}` : '') }, h('b', null, full({ id: e.screen_id, title: titles[e.screen_id] ?? '' }))),
    h('p', null, e.kind === 'accepted' ? '' : h('b', null, `${name(e.actor)}: `), (EV[e.kind] ?? (() => e.kind))(e.data)), newsMore(e), h('span', { cls: 'mute small' }, when(e.at))))
  return () => {
    const box = h('div', { cls: 'panel' }), foot = h('div', { cls: 'more' })
    let ask = 0, busy = false, eye = null
    const footer = () => {
      eye?.disconnect()
      foot.replaceChildren(...(r.more ? [h('button', { cls: 'btn', onclick: next }, 'Показать ещё')] : list.length > PAGE ? [h('span', { cls: 'mute small' }, 'Это вся история')] : []))
      if (r.more) { eye = new IntersectionObserver((x) => { if (x.some((y) => y.isIntersecting)) next() }, { rootMargin: '300px' }); eye.observe(foot) }
    }
    const next = async () => {
      if (busy || !r.more) return
      busy = true
      const mine = ask
      try {
        const n = await load({ before: list.at(-1).id, limit: PAGE })
        // пока грузили, фильтр могли поменять
        if (mine !== ask || !box.isConnected) return
        r = n; list = [...list, ...n.items]; st.shown = list.length
        box.append(...n.items.map(row)); footer()
      } catch (e) { toast(e.message); eye?.disconnect() } finally { busy = false }
    }
    const fill = () => {
      box.replaceChildren(...(list.length ? list.map(row) : [h('div', { cls: 'empty' }, ic('news'), st.q || st.kind || st.who ? 'Ничего не нашлось' : 'Пока ничего не происходило')]))
      footer()
    }
    const again = async () => {
      const mine = ++ask
      st.shown = PAGE
      try { const n = await load({ limit: PAGE }); if (mine !== ask || !box.isConnected) return; r = n; list = n.items; fill() } catch (e) { toast(e.message) }
    }
    const chips = h('div', { cls: 'chips', role: 'group', 'aria-label': 'Что показать' }, NEWS.map(([k, l, i]) => h('button', { cls: 'chip', 'aria-pressed': String(st.kind === k), onclick: (e) => { st.kind = k; for (const b of chips.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); again() } }, ic(i), l)))
    const who = h('select', { 'aria-label': 'Чьи события', onchange: () => { st.who = who.value; again() } }, h('option', { value: '' }, 'Все участники'), Object.values(S.users).map((u) => h('option', { value: u.id }, u.name)))
    who.value = st.who
    let timer
    const search = h('input', { type: 'search', placeholder: 'Экран, текст, имя', 'aria-label': 'Поиск по событиям', 'data-draft': 'news', value: st.q, oninput: () => { st.q = search.value; clearTimeout(timer); timer = setTimeout(again, 250) } })
    fill()
    shell('news', h('h1', null, 'Что нового'), h('div', { cls: 'newsbar' }, chips, who, h('div', { cls: 'find' }, ic('search'), search)), box, foot)
  }
}

// ---------- план ----------
const STAGE = { now: ['Сейчас', 'new'], late: ['Просрочен', 'no'], soon: ['Срок скоро', 'ask'], done: ['Готово', 'ok'], next: ['Дальше', ''] }
const workHead = (board) => h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Ход работ'), h('nav', { cls: 'seg', 'aria-label': 'Вид' }, [['#/progress', 'Готовность', 'progress', !board], ['#/progress/board', 'Доска', 'board', board]].map(([href, l, i, on]) => h('a', { cls: 'chip', href, 'aria-current': on ? 'page' : null, 'aria-pressed': null }, ic(i), l))))
const COLS = [['ready', 'Можно брать', 'ТЗ согласовано'], ['doing', 'В работе', 'Взяли в разработку'], ['review', 'На проверке', 'Нужно посмотреть'], ['done', 'Готово', 'Принято']]
/** Доска: согласованные экраны и ошибки по ходу работы. Передвинуть карточку то же самое, что сменить статус. */
let boardBlock = ''
/** Доска: содержимое без шапки. Фильтр по блоку. */
async function boardView(p) {
  const b = await api('GET', '/board')
  const DEVS = { ready: 'none', doing: 'doing', review: 'review', done: 'done' }
  const BUGS = { ready: 'new', doing: 'doing', review: 'check', done: 'done' }
  const label = (k) => COLS.find((c) => c[0] === k)[1]
  const move = async (c, to) => {
    try {
      if (c.kind === 'screen') await api('POST', `/screens/${encodeURIComponent(c.id)}/dev`, { status: DEVS[to] })
      else {
        let comment
        if (to === 'doing' && c.column !== 'ready') { comment = await ask('Вернуть в работу?', '', { label: 'Вернуть', reason: 'Что осталось не так' }); if (!comment) return }
        await api('PATCH', `/issues/${c.id}`, { state: BUGS[to], comment })
      }
      toast(`${label(to)}: ${c.kind === 'screen' ? `№${c.id}` : 'замечание'}`)
    } catch (e) { toast(e.message) }
    await refresh()
  }
  const days = (iso) => Math.floor((Date.now() - new Date(iso)) / 864e5)
  return () => {
    let held = null
    const on = p.stages.find((x) => String(x.stage_id) === boardBlock), mine = on && new Set(on.screens.map((x) => x.id))
    const cardView = (c) => {
      const n = days(c.since)
      const slow = n >= 7 && (c.column === 'doing' || c.column === 'review')
      const title = c.kind === 'screen' ? full({ id: c.id, title: c.title }) : c.text
      const el = h('article', { cls: `bcard ${c.kind === 'issue' ? 'bug' : ''}`, draggable: c.to.length ? 'true' : null, ondragstart: (e) => { held = c; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', title); setTimeout(() => { el.classList.add('drag'); for (const x of cols) x.el.classList.toggle('can', c.to.includes(x.k)) }) }, ondragend: () => { held = null; el.classList.remove('drag'); for (const x of cols) x.el.classList.remove('can', 'over') } },
        h('div', { cls: 'btop' }, h('a', { cls: 'cut3', draggable: 'false', href: url(c.screen_id) + (c.kind === 'issue' ? `/note-${c.id}` : '') }, title), c.to.length > 0 && menu(iconBtn('more', 'Переместить'), c.to.map((k) => ['right', label(k), () => move(c, k)]))),
        c.kind === 'issue' && h('small', { cls: 'mute' }, full({ id: c.screen_id, title: c.title })),
        h('div', { cls: 'row small' }, c.kind === 'issue' && h('span', { cls: 'tag no' }, ic('bug'), c.urgent ? 'Ошибка, срочно' : 'Ошибка'), c.spec_changed && h('span', { cls: 'tag ask' }, 'ТЗ изменилось'), c.stage && h('span', { cls: 'tag' }, `${c.stage.n}. ${p.stages.find((x) => x.n === c.stage.n)?.title ?? ''}`), c.stage?.due && c.column !== 'done' && h('span', { cls: `tag ${c.stage.late ? 'no' : ''}` }, ic(c.stage.late ? 'alert' : 'clock'), `до ${day(c.stage.due)}`)),
        h('div', { cls: 'bfoot small mute' }, c.who && [avatar(c.who, 's'), h('span', null, name(c.who))], h('span', { cls: slow ? 'slow' : '' }, n < 1 ? 'сегодня' : plural(n, 'день', 'дня', 'дней'))))
      return el
    }
    const cols = COLS.map(([k, l, hint]) => {
      const list = b.cards.filter((c) => c.column === k && (!mine || mine.has(c.screen_id)))
      const el = h('section', { cls: `bcol b-${k}`, 'aria-label': l, ondragover: (e) => { if (held?.to.includes(k)) { e.preventDefault(); el.classList.add('over') } }, ondragleave: (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over') }, ondrop: (e) => { e.preventDefault(); const c = held; if (c?.to.includes(k)) { document.querySelector('.bcard.drag')?.classList.remove('drag'); move(c, k) } } },
        h('header', null, h('h2', null, l), h('b', null, String(list.length))),
        list.length ? list.map(cardView) : h('p', { cls: 'mute small bempty' }, k === 'ready' && b.waiting ? 'Появятся после согласования ТЗ' : hint),
        k === 'done' && b.hidden > 0 && h('p', { cls: 'mute small' }, `Раньше ${b.done_days} дней назад: ${b.hidden}`))
      return { k, el }
    })
    return h('div', null,
      h('div', { cls: 'row boardfilter' }, h('label', { cls: 'f' }, h('span', { cls: 'mute small' }, 'Блок'), h('select', { onchange: (e) => { boardBlock = e.target.value; view.render() } }, [['', 'Все'], ...p.stages.map((x) => [String(x.stage_id), `${x.n}. ${x.title}`])].map(([v, t]) => h('option', { value: v, selected: v === boardBlock }, t))))),
      (b.waiting > 0 || b.unsorted > 0) && h('div', { cls: 'bnote' }, b.waiting > 0 && h('a', { href: '#/review' }, ic('review'), `Ждут согласования ТЗ: ${b.waiting}`), b.unsorted > 0 && h('a', { href: '#/issues' }, ic('bug'), `Неразобранных замечаний: ${b.unsorted}`)),
      h('div', { cls: 'board' }, cols.map((c) => c.el)))
  }
}
async function boardPage() { const v = await boardView(await api('GET', '/plan')); return () => shell('progress', workHead(true), v()) }
/** Ход работ: все экраны, закрашенные по этапу. */
async function progressPage() {
  const p = await api('GET', '/plan')
  let by = localStorage.getItem('progress') === 'group' ? 'group' : 'plan'
  const draw = () => {
    const all = S.list.filter((s) => isScreen(s.id) && !s.skip && !s.backlog)
    const get = new Map(all.map((s) => [s.id, s]))
    const avg = (l) => (l.length ? Math.floor(l.reduce((a, s) => a + s.percent, 0) / l.length) : 0)
    const n = (l, k) => l.filter((s) => s.step === k).length
    const strip = (l) => h('div', { cls: 'strip', 'aria-hidden': 'true' }, [...STEPS].reverse().map(([k]) => { const c = n(l, k); if (!c) return null; const e = h('span', { cls: `st-${k}` }); e.style.flexGrow = c; return e }))
    const cell = (s) => h('a', { cls: `cell st-${s.step}`, href: url(s.id), title: `${full(s)}: ${stepName(s.step)}, ${s.percent}%`, 'aria-label': `${full(s)}: ${stepName(s.step)}, ${s.percent}%${s.questions ? ', есть вопросы' : ''}` }, s.id, s.questions > 0 && h('i', { 'aria-hidden': 'true' }))
    const rows = by === 'plan'
      ? [...p.stages.map((x) => ({ title: `${x.n}. ${x.title}`, href: `#/project/b-${x.stage_id}`, due: x.due, late: x.status === 'late', list: x.screens.map((e) => get.get(e.id)).filter(Boolean) })), { title: 'Вне приоритетов', list: p.without_priority.map((id) => get.get(id)).filter(Boolean) }]
      : [...new Set(all.map((s) => s.group))].map((g) => ({ title: g, list: all.filter((s) => s.group === g) }))
    const pick = (k, label) => h('button', { type: 'button', 'aria-pressed': String(by === k), onclick: () => { by = k; localStorage.setItem('progress', k); draw() } }, label)
    const talks = all.reduce((a, s) => a + s.talks, 0)
    const bugs = all.reduce((a, s) => a + s.bugs, 0)
    const w = p.progress.week
    const week = [[w.agreed, 'согласовано'], [w.doing, 'взято в работу'], [w.review, 'отдано на проверку'], [w.done, 'готово']].filter((x) => x[0]).map(([c, t]) => `${t} ${c}`)
    shell('progress', workHead(false),
      h('section', { cls: 'panel total' }, h('div', { cls: 'row' }, h('b', { cls: 'big' }, `${avg(all)}%`), h('div', { cls: 'grow' }, h('b', null, `Готово ${n(all, 'done')} из ${plural(all.length, 'экрана', 'экранов', 'экранов')}`), h('p', { cls: 'small mute' }, week.length ? `За 7 дней: ${week.join(', ')}` : 'За 7 дней этапы не менялись'), talks > 0 && h('p', { cls: 'small mute' }, `Обсуждения: решено ${all.reduce((a, s) => a + s.talks_done, 0)} из ${talks}`), bugs > 0 && h('p', { cls: 'small' }, h('a', { href: '#/issues' }, `Ошибки: исправлено ${all.reduce((a, s) => a + s.bugs_done, 0)} из ${bugs}`)))),
        strip(all), h('ul', { cls: 'legend' }, STEPS.map(([k, name, pc]) => h('li', null, h('i', { cls: `st-${k}`, 'aria-hidden': 'true' }), h('span', null, name), h('b', null, String(n(all, k))), h('small', null, `${pc}%`))))),
      h('div', { cls: 'seg', role: 'group', 'aria-label': 'Группировка' }, pick('plan', 'По приоритетам'), pick('group', 'По разделам')),
      h('div', { cls: 'heat' }, rows.filter((x) => x.list.length).map((x) => h('section', null, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, x.href ? h('a', { href: x.href }, x.title) : x.title), x.due && h('span', { cls: `tag ${x.late ? 'no' : ''}` }, ic(x.late ? 'alert' : 'clock'), `до ${day(x.due)}`), h('b', { cls: 'pc' }, `${avg(x.list)}%`)), strip(x.list), h('div', { cls: 'cells' }, x.list.map(cell))))),
      h('p', { cls: 'small mute' }, 'Процент экрана зависит от этапа, вручную его не вводят. Общий процент — среднее по экранам, без учёта часов. Жёлтая точка: в ТЗ есть вопросы.'))
  }
  return draw
}
const blockInfo = (s) => { const b = s.block; return h('div', { cls: 'blockinfo' }, h('span', { cls: `tag ${b.launch ? 'new' : ''}` }, b.launch ? 'До запуска' : 'После запуска'),
  b.gives && h('p', null, h('b', null, 'Что получит магазин: '), b.gives), b.ready && h('p', null, h('b', null, 'Уже работает: '), b.ready),
  b.depends.length > 0 && h('p', { cls: 'small' }, 'Зависит от: ', b.depends.map((d, i) => [i > 0 && ', ', h('a', { href: `#/project/b-${d.stage_id}` }, `${d.n}. ${d.title}`), d.done && ' (готово)'])), b.process.length > 0 && h('p', { cls: 'small' }, 'Схемы: ', b.process.join(', '))) }
/** Согласовать блок: все готовые экраны одним решением. С вопросом или без ТЗ показаны отдельно. */
/** Общее согласие: голоса уходят за редакции экранов, отдельного голоса за блок или процесс нет. */
function agreeSet({ title, what, screens, talks = 0 }) {
  const list = screens.map((x) => S.list.find((y) => y.id === x.id)).filter((x) => x && !x.skip), all = list.filter((x) => S.me.canVote && x.waits_me)
  const can = all.filter((x) => x.questions === 0 && x.has_spec), not = all.filter((x) => !can.includes(x)), why = (x) => (x.questions ? 'есть открытый вопрос' : 'нет ТЗ')
  const done = list.filter((x) => x.state === 'accepted').length
  const go = act(async () => {
    if (!(await ask(`Согласовать ${what} «${title}»?`, `Экранов: ${can.length} (${can.map((x) => `№${x.id}`).join(', ')}). Вы подтверждаете, что прочитали их ТЗ и посмотрели прототип.${not.length ? ` Не войдут: ${not.map((x) => `№${x.id}, ${why(x)}`).join('; ')}.` : ''}${talks ? ` Открытых веток: ${talks}. Согласию они не мешают, но посмотрите их.` : ''}`, { label: 'Прочитал и согласен' }))) return
    const r = await api('POST', '/votes', { editions: can.map((x) => x.open.id) })
    toast(r.failed.length ? `Согласовано: ${r.done.length}. Не удалось: ${r.failed.length}. ${r.failed[0].error}` : `Согласовано: ${r.done.length}`)
    await refresh()
  })
  const said = h('small', { cls: 'mute' }, `Согласовано ${done} из ${list.length}`)
  if (what === 'процесс') return h('span', { cls: 'row agreeset' }, list.length > 0 && said, can.length > 0 && h('button', { cls: 'btn pri sm', type: 'button', 'aria-label': `Согласовать ${what}`, onclick: go }, ic('check'), 'Согласовать', h('span', { cls: 'wideonly' }, ` ${what}`)))
  if (!all.length) return null
  return h('div', { cls: 'blockvote' }, can.length > 0 && h('button', { cls: 'btn pri', onclick: go }, ic('check'), `Согласовать ${what}: ${plural(can.length, 'экран', 'экрана', 'экранов')}`),
    not.length > 0 && h('p', { cls: 'small' }, h('span', { cls: 'tag ask' }, 'Не войдут'), ' ', not.map((x, i) => [i > 0 && ', ', h('a', { href: url(x.id) }, `№${x.id}`), ` ${why(x)}`])))
}
const agreeBlock = (s) => (S.me.canVote ? agreeSet({ title: s.title, what: 'блок', screens: s.screens }) : null)
/** Бэклог, архив и последние правки. */
function planRest(p, save) {
  return [h('section', { cls: 'panel laterlist', id: 'at-backlog' }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, ic('archive'), `Бэклог${p.backlog.length ? `: ${p.backlog.length}` : ''}`), S.me.canVote && h('button', { cls: 'btn', onclick: () => laterDialog([]) }, ic('plus'), 'Отложить экраны')),
        h('p', { cls: 'mute small' }, 'Сейчас не делаем, но и не отказались. ТЗ и обсуждение сохраняются, в готовность эти экраны не входят.'),
        p.backlog.map((b) => h('div', { cls: 'laterrow' }, h('div', { cls: 'grow' }, h('a', { href: url(b.screen_id) }, h('b', null, full({ id: b.screen_id, title: b.title }))), h('p', null, b.why), h('p', { cls: 'mute small' }, [b.back && `Вернуться: ${b.back}`, b.was && `Был в приоритете ${b.was}`, `${name(b.by)}, ${when(b.at)}`].filter(Boolean).join('. '))),
          S.me.canVote && h('button', { cls: 'btn', onclick: () => backDialog([b.screen_id]) }, ic('undo'), 'Вернуть')))),
      p.archive.length > 0 && h('section', { cls: 'panel' }, h('details', { id: 'at-archive' }, h('summary', null, `Архив плана: ${p.archive.length}`), p.archive.map((a) => h('div', { cls: 'laterrow' }, h('div', { cls: 'grow' }, h('b', null, a.title), h('p', { cls: 'mute small' }, `Был ${a.n}-м. Экраны: ${a.screens.join(', ') || 'нет'}`)), S.me.canDev && h('button', { cls: 'btn', onclick: act(() => save([{ op: 'unarchive', stage_id: a.stage_id }])) }, ic('undo'), 'Вернуть'))))),
      p.changes.length > 0 && h('section', { cls: 'panel' }, h('h2', null, ic('history'), 'Последние правки'), p.changes.map((c) => h('div', { cls: 'note' }, h('p', null, c.changes.join('; ')), h('span', { cls: 'mute small' }, `${name(c.actor)}, ${when(c.at)}${c.why ? `. ${c.why}` : ''}`))))]
}
/** План без блоков: приоритеты как раньше. */
function oldPlan(p, head) {
  const save = async (ops, why) => { const r = await api('POST', '/plan', { ops, why }); toast(r.saved ? 'План сохранён' : 'Ничего не изменилось'); await refresh() }
  const last = p.stages.length
  const open = p.stages.filter((s) => !s.done)
  // порядок блоков «до запуска» заказчик не меняет
  const boss = S.owners?.includes(S.me.id) && !S.me.canDev
  const card = (s) => {
    const [label, cls] = STAGE[s.status]
    const date = h('input', { type: 'date', 'aria-label': `Срок: ${s.title}`, value: s.due ?? '', onchange: async () => { if (date.value === (s.due ?? '') || (date.value && date.value < '2020')) return; try { await save([{ op: 'set', stage_id: s.stage_id, due: date.value || null }]) } catch (e) { toast(e.message); await refresh() } } })
    const move = (to, sign, text) => h('button', { cls: 'btn sq', 'aria-label': `${text}: ${s.title}`, disabled: to < 1 || to > last, onclick: act(() => save([{ op: 'move', stage_id: s.stage_id, place: to }])) }, ic(sign === '↑' ? 'up' : 'dn'))
    const list = h('details', { cls: 'stagelist' }, h('summary', null, s.screens.length ? `Экраны: ${s.screens.map((x) => x.id).join(', ')}` : 'Экранов нет'), s.screens.map((x) => h('div', { cls: 'row' }, h('a', { cls: 'grow', href: url(x.id) }, full(x)),
      h('span', { cls: `tag ${x.dev === 'done' ? 'ok' : ''}` }, x.do_not_build ? 'Не делаем' : x.dev !== 'none' ? DEV[x.dev] : x.state === 'accepted' || x.state === 'changing' ? 'ТЗ согласовано' : x.questions ? 'Есть вопросы' : 'ТЗ не согласовано'), S.me.canVote && x.dev !== 'done' && iconBtn('archive', 'В бэклог', () => laterDialog([x.id])))))
    const bar = h('span')
    bar.style.width = `${s.percent}%`
    return h('section', { cls: `panel stage ${s.status}`, id: `at-stage-${s.stage_id}` },
      h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, `${s.n}. ${s.title}`), h('span', { cls: `tag ${cls}` }, ic({ now: 'play', late: 'alert', soon: 'clock', done: 'check', next: 'plan' }[s.status]), label)),
      s.note && h('p', { cls: 'mute' }, s.note), s.block && blockInfo(s),
      h('div', { cls: 'row stagectl' }, !S.me.canVote ? h('span', { cls: 'mute small' }, s.due ? `Срок ${day(s.due)}` : 'Без срока') : [h('label', { cls: 'due' }, h('span', { cls: 'mute small' }, ic('plan'), ' Срок'), date), !(boss && s.block?.launch) && move(s.n - 1, '↑', 'Важнее'), !(boss && s.block?.launch) && move(s.n + 1, '↓', 'Менее важно'), h('button', { cls: 'btn', onclick: () => stageDialog(p, s, save) }, ic('edit'), 'Изменить')]),
      s.due_before_priority && h('p', { cls: 'small' }, h('span', { cls: 'tag ask' }, `Срок раньше, чем у приоритета ${s.due_before_priority}`)),
      s.total > 0 && [h('div', { cls: 'prog', 'aria-hidden': 'true' }, bar), h('p', { cls: 'small mute' }, `Готовность ${s.percent}%. Сделано ${s.ready} из ${s.total}, ТЗ согласовано ${s.accepted} из ${s.total}`)], s.block && agreeBlock(s), list)
  }
  return () => {
    const late = open.filter((s) => s.status === 'late')
    const soon = open.filter((s) => s.status === 'soon')
    const now = open[0]
    shell('project', head, h('div', { cls: 'row' }, S.me.canVote && h('button', { cls: 'btn', onclick: () => stageDialog(p, null, save) }, ic('plus'), 'Добавить приоритет')),
      now && h('section', { cls: 'panel' }, h('h2', null, ic('flag'), 'Важно сейчас'), h('ul', { cls: 'nowlist' },
        h('li', null, 'Первый по важности: ', h('a', { href: `#/project/b-${now.stage_id}` }, `${now.n}. ${now.title}`), now.due && `, до ${day(now.due)}`),
        late.length > 0 && h('li', { cls: 'nope' }, 'Просрочено: ', late.map((s) => `${s.n}. ${s.title}`).join('; ')),
        soon.length > 0 && h('li', null, 'Срок в течение недели: ', soon.map((s) => `${s.n}. ${s.title}`).join('; ')),
        open.some((s) => !s.due) && h('li', null, `Без срока: ${plural(open.filter((s) => !s.due).length, 'приоритет', 'приоритета', 'приоритетов')}`),
        p.without_priority.length > 0 && h('li', null, `Не входят в план: ${plural(p.without_priority.length, 'экран', 'экрана', 'экранов')}`))),
      open.map(card), last > open.length && h('details', null, h('summary', { cls: 'link donehead' }, `Готовые: ${last - open.length}`), p.stages.filter((s) => s.done).map(card)),
      !last && h('p', { cls: 'empty' }, 'Приоритетов пока нет'),
      planRest(p, save))
  }
}
const planOps = async (ops, done) => { await api('POST', '/plan', { ops }); toast(done); await refresh() }
/** Отложить экраны: причина обязательна, чтобы потом было понятно, почему. stage: приоритет целиком. */
function laterDialog(list, stage) {
  const f = h('form', { onsubmit: act(async () => {
    const screens = stage ? undefined : f.screens.value.split(/[\s,;]+/).map((x) => x.replace(/^[№#]/, '').toLocaleLowerCase('ru')).filter(Boolean)
    await planOps([{ op: 'backlog', screens, stage_id: stage?.stage_id, why: f.why.value, back: f.back.value }], 'Перенесено в бэклог')
    d.close()
  }) }, h('h2', null, 'Перенести в бэклог'),
    stage ? h('p', null, `Приоритет «${stage.title}» уйдёт из плана, а его экраны ${stage.screens.map((x) => `№${x.id}`).join(', ')} в бэклог. Экраны, которые стоят и в других приоритетах, останутся там.`)
      : h('label', { cls: 'f' }, h('span', null, 'Номера экранов через запятую'), h('input', { name: 'screens', required: true, value: list.join(', ') || null, placeholder: '116, 117, 118' })),
    h('label', { cls: 'f' }, h('span', null, 'Почему откладываем'), h('textarea', { name: 'why', required: true, maxLength: 500, rows: 2, placeholder: 'Например: магазины пока настраиваем сами' })),
    h('label', { cls: 'f' }, h('span', null, 'Когда вернуться, необязательно'), h('input', { name: 'back', maxLength: 200, placeholder: 'Например: когда магазинов станет больше 10' })),
    h('p', { cls: 'mute small' }, 'ТЗ, снимки, голоса и обсуждение останутся. Вернуть экран можно в любой момент.'),
    h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, ic('archive'), 'Перенести'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
  const d = h('dialog', { onclose: () => d.remove() }, f)
  document.body.append(d); openDialog(d); (list.length || stage ? f.why : f.screens).focus()
}
async function backDialog(list) {
  let stages
  try { ({ stages } = await api('GET', '/plan')) } catch (e) { return toast(e.message) }
  const sel = h('select', { name: 'to' }, h('option', { value: '' }, 'Без приоритета'), stages.filter((s) => !s.done).map((s) => h('option', { value: String(s.stage_id) }, `${s.n}. ${s.title}`)))
  const f = h('form', { onsubmit: act(async () => { await planOps([{ op: 'restore', screens: list, stage_id: Number(sel.value) || null }], 'Возвращено из бэклога'); d.close() }) }, h('h2', null, `Вернуть ${list.map((x) => `№${x}`).join(', ')} из бэклога`), h('label', { cls: 'f' }, h('span', null, 'В какой приоритет'), sel),
    h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Вернуть'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
  const d = h('dialog', { onclose: () => d.remove() }, f)
  document.body.append(d); openDialog(d)
}
function stageDialog(p, s, save) {
  const ids = (v) => v.split(/[\s,;]+/).map((x) => x.replace(/^№/, '').toLocaleLowerCase('ru')).filter(Boolean)
  const had = s ? s.screens.map((x) => x.id) : []
  const wrap = (fn) => act(async () => { await fn(); d.close() })
  const b = s?.block, boss = S.owners?.includes(S.me.id) && !S.me.canDev
  const field = (name, label, el, attrs) => h('label', { cls: 'f' }, h('span', null, label), el === 'textarea' ? h(el, { name, ...attrs, value: null }, attrs.value) : h(el, { name, ...attrs }))
  const fields = h('div', { cls: 'blockform', hidden: !b },
    field('gives', 'Что получит магазин', 'textarea', { rows: 2, maxLength: 400, value: b?.gives ?? '' }), field('ready', 'Что уже работает', 'textarea', { rows: 2, maxLength: 1000, value: b?.ready ?? '' }),
    h('label', { cls: 'check' }, h('input', { type: 'checkbox', name: 'launch', checked: b ? b.launch : true, disabled: boss }), h('span', null, 'Нужен до запуска')),
    field('depends', 'Зависит от приоритетов, номера через запятую', 'input', { disabled: boss, value: (b?.depends ?? []).map((x) => x.n).join(', ') }), field('process', 'Шаги схем, например П1-И5', 'input', { value: (b?.process ?? []).join(', ') }), S.me.canDev && field('hours', 'Часы по плану', 'input', { type: 'number', min: '0', step: '0.25', value: s?.work?.hours ?? '' }), S.me.canDev && h('label', { cls: 'check' }, h('input', { type: 'checkbox', name: 'fresh', checked: !!s?.work?.fresh }), h('span', null, 'Начать с нового дня')), field('key', 'Ключ для кусочков, латиницей', 'input', { maxLength: 40, placeholder: 'orders', value: b?.key ?? '' }))
  const isBlock = h('input', { type: 'checkbox', checked: !!b, disabled: !!b, onchange: () => { fields.hidden = !isBlock.checked } })
  const words = (v) => v.split(/[\s,;]+/).filter(Boolean)
  const block = () => isBlock.checked && { gives: f.gives.value, ready: f.ready.value, key: f.key.value.trim() || null, process: words(f.process.value), ...(S.me.canDev && (f.hours.value !== '' || s?.work) ? { hours: f.hours.value === '' ? null : Number(f.hours.value), fresh: f.fresh.checked } : {}), ...(boss ? {} : { launch: f.launch.checked, depends: words(f.depends.value).map((n) => { const x = p.stages.find((y) => y.n === Number(n)); if (!x) throw new Error(`Приоритета ${n} в плане нет`); return x.stage_id }) }) }
  const f = h('form', { onsubmit: wrap(async () => {
    const now = ids(f.screens.value)
    const why = f.why.value.trim() || undefined
    if (!s) return save([{ op: 'add', ...block(), title: f.t.value, due: f.due.value || null, note: f.note.value, place: f.place.value ? Number(f.place.value) : undefined, screens: now }], why)
    const ops = [{ op: 'set', ...block(), stage_id: s.stage_id, title: f.t.value, due: f.due.value || null, note: f.note.value }, { op: 'screens', stage_id: s.stage_id, add: now.filter((x) => !had.includes(x)), remove: had.filter((x) => !now.includes(x)) }]
    if (f.place.value && Number(f.place.value) !== s.n) ops.push({ op: 'move', stage_id: s.stage_id, place: Number(f.place.value) })
    await save(ops, why)
  }) }, h('h2', null, s ? `Приоритет ${s.n}` : 'Новый приоритет'),
    h('label', { cls: 'f' }, h('span', null, 'Название'), h('input', { name: 't', required: true, maxLength: 200, value: s?.title ?? '' })),
    h('div', { cls: 'two' }, h('label', { cls: 'f' }, h('span', null, 'Срок'), h('input', { name: 'due', type: 'date', value: s?.due ?? '' })), h('label', { cls: 'f' }, h('span', null, 'Место в плане'), h('input', { name: 'place', type: 'number', min: '1', max: String(p.stages.length + (s ? 0 : 1)), value: String(s?.n ?? p.stages.length + 1) }))),
    h('label', { cls: 'f' }, h('span', null, 'Номера экранов через запятую'), h('input', { name: 'screens', value: had.join(', ') })),
    h('label', { cls: 'f' }, h('span', null, 'Примечание'), h('input', { name: 'note', maxLength: 2000, value: s?.note ?? '' })),
    h('label', { cls: 'check' }, isBlock, h('span', null, 'Это блок')), fields,
    h('label', { cls: 'f' }, h('span', null, 'Почему меняем, необязательно'), h('input', { name: 'why', maxLength: 500 })),
    h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')),
    s && !s.done && s.due && h('div', { cls: 'shift' }, h('label', { cls: 'f' }, h('span', null, 'Сдвинуть этот и следующие, дней'), h('input', { name: 'days', type: 'number', min: '-365', max: '365', value: '7' })), h('button', { cls: 'btn', type: 'button', onclick: wrap(() => save([{ op: 'shift', from_stage_id: s.stage_id, days: Number(f.days.value) }], f.why.value.trim() || undefined)) }, 'Сдвинуть')),
    s && h('div', { cls: 'row' }, S.me.canDev && h('button', { cls: 'link', type: 'button', onclick: wrap(() => save([{ op: 'set', stage_id: s.stage_id, done: !s.done }], f.why.value.trim() || undefined)) }, s.done ? 'Вернуть в работу' : 'Отметить готовым'),
      !s.done && s.screens.length > 0 && h('button', { cls: 'link', type: 'button', onclick: () => { d.close(); laterDialog([], s) } }, 'Весь приоритет в бэклог'),
      h('button', { cls: 'link nope', type: 'button', onclick: wrap(async () => { if (!(await ask(`Убрать «${s.title}» из плана?`, 'Экраны останутся на карте.', { label: 'Убрать', danger: true }))) throw new Error('Не убрано'); await save([{ op: 'remove', stage_id: s.stage_id }], f.why.value.trim() || undefined) }) }, 'Убрать из плана')))
  const d = h('dialog', { cls: 'sheet', onclose: () => d.remove() }, f)
  document.body.append(d)
  openDialog(d)
}

// ---------- таблицы ----------
/** Файл из Excel бывает в UTF-8 или в старой русской кодировке. */
async function readText(file) {
  if (file.size > 3 * 1024 * 1024) throw new Error('Файл больше 3 МБ')
  const b = new Uint8Array(await file.arrayBuffer())
  if (b[0] === 0x50 && b[1] === 0x4b) throw new Error('Это файл Excel. Сохраните лист как CSV и загрузите его')
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('windows-1251').decode(b) }
}
const chooseFile = (fn) => { const i = h('input', { type: 'file', accept: '.csv,.tsv,.txt', onchange: async () => { try { if (i.files[0]) await fn(await readText(i.files[0]), i.files[0]) } catch (e) { toast(e.message) } } }); i.click() }
async function tablesPage() {
  const list = await api('GET', '/tables')
  const row = (t) => h('a', { cls: 'panel tablerow', href: `#/tables/${t.id}` }, h('span', { cls: 'media' }, ic(t.auto ? 'plan' : 'tables')), h('span', { cls: 'grow' }, h('b', null, t.title), h('span', { cls: 'mute small' }, t.auto ? 'Собирается сама' : `Версия ${t.n}, ${name(t.author)}, ${when(t.at)}`)), h('span', { cls: 'tag' }, plural(t.rows, 'строка', 'строки', 'строк')))
  const old = list.filter((t) => t.archived)
  return () => shell('tables', h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Таблицы'), S.me.canVote && h('button', { cls: 'btn', onclick: () => newTable() }, ic('plus'), 'Новая таблица')),
    list.filter((t) => !t.archived).map(row), old.length > 0 && h('details', null, h('summary', { cls: 'donehead' }, `Архив: ${old.length}`), old.map(row)))
}
function newTable() {
  let text
  const pick = h('button', { cls: 'btn', type: 'button', onclick: () => chooseFile((t, file) => { text = t; pick.textContent = file.name; if (!f.t.value) f.t.value = file.name.replace(/\.\w+$/, ''); f.cols.required = false }) }, 'Взять из файла CSV или TSV')
  const f = h('form', { onsubmit: act(async () => {
    const r = await api('POST', '/tables', { title: f.t.value, ...(text ? { text } : { columns: f.cols.value.split('\n').map((x) => x.trim()).filter(Boolean) }) })
    d.close(); location.hash = `#/tables/${r.id}`
  }) }, h('h2', null, 'Новая таблица'), h('label', { cls: 'f' }, h('span', null, 'Название'), h('input', { name: 't', required: true, maxLength: 120 })), h('label', { cls: 'f' }, h('span', null, 'Колонки, каждая с новой строки'), h('textarea', { name: 'cols', required: true })), h('p', null, pick),
    h('div', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Создать'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
  const d = h('dialog', { onclose: () => d.remove() }, f)
  document.body.append(d); openDialog(d)
}
async function tablePage(id) {
  const t = await api('GET', `/tables/${id}`)
  const ro = t.auto || !S.me.canVote
  const st = (S.tab[`t:${id}`] ??= { q: '', max: 200 })
  const save = async (body) => { const r = await api('POST', `/tables/${id}`, { base_n: t.n, ...body }); toast(r.unchanged ? 'Ничего не изменилось' : `Сохранено: ${r.summary}`); await refresh() }
  const isNum = t.columns.map((_, i) => { const v = t.rows.map((r) => r[i]).filter(Boolean); return v.length > 0 && v.every((x) => /^[-−]?[\d\s.,]+%?$/.test(x) && !/^\d+\.\d+\.|, /.test(x)) })
  const dates = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) ? v.split('-').reverse().join('.') : v)
  const box = h('div')
  const draw = () => {
    const q = st.q.trim().toLocaleLowerCase('ru')
    const all = t.rows.map((r, i) => [r, i]).filter(([r]) => !q || r.join(' ').toLocaleLowerCase('ru').includes(q))
    if (st.sort) {
      const [k, dir] = st.sort
      const key = (v) => (isNum[k] ? parseFloat(v.replace(/[\s%]/g, '').replace('−', '-').replace(',', '.')) : v)
      all.sort(([a], [b]) => { const x = a[k], y = b[k]; if (!x || !y) return x ? -1 : y ? 1 : 0; return dir * (isNum[k] ? key(x) - key(y) : x.localeCompare(y, 'ru', { numeric: true })) })
    }
    const left = box.firstChild?.scrollLeft ?? 0
    box.replaceChildren(h('div', { cls: 'gridbox', tabIndex: 0, role: 'region', 'aria-label': t.title }, h('table', null, h('thead', null, h('tr', null, t.columns.map((c, i) => { const on = st.sort?.[0] === i; return h('th', { cls: isNum[i] ? 'n' : '', 'aria-sort': on ? (st.sort[1] > 0 ? 'ascending' : 'descending') : 'none' }, h('button', { type: 'button', onclick: () => { st.sort = !on ? [i, 1] : st.sort[1] > 0 ? [i, -1] : null; draw() } }, c, on && ic(st.sort[1] > 0 ? 'up' : 'dn'))) }))),
      h('tbody', null, all.slice(0, st.max).map(([r, i]) => h('tr', ro ? null : { tabIndex: 0, onkeydown: (e) => { if (e.key === 'Enter') rowDialog(i, 0) } }, r.map((c, k) => h('td', { cls: isNum[k] ? 'n' : '', onclick: ro ? null : () => rowDialog(i, k) }, dates(c)))))))),
      all.length > st.max ? h('button', { cls: 'btn', onclick: () => { st.max += 500; draw() } }, `Показать ещё, всего ${all.length}`) : h('p', { cls: 'mute small' }, all.length ? plural(all.length, 'строка', 'строки', 'строк') : t.rows.length ? 'Ничего не найдено' : 'Строк пока нет'))
    box.firstChild.scrollLeft = left
  }
  const rowDialog = (i, k) => {
    const src = i === null ? t.columns.map(() => '') : t.rows[i]
    const inputs = src.map((v, x) => { const e = h('textarea', { rows: 1, 'aria-label': t.columns[x] }); e.value = v; return e })
    const f = h('form', { onsubmit: act(async () => {
      const ops = i === null ? [{ op: 'add', values: Object.fromEntries(t.columns.map((c, x) => [c, inputs[x].value])) }] : inputs.map((e, x) => [e.value.trim(), x]).filter(([v, x]) => v !== src[x]).map(([v, x]) => ({ op: 'set', row: i + 1, column: t.columns[x], value: v }))
      if (ops.length) await save({ ops, why: f.why.value })
      d.close()
    }) }, h('h2', null, i === null ? 'Новая строка' : `Строка ${i + 1}`), t.columns.map((c, x) => h('label', { cls: 'f' }, h('span', null, c), inputs[x])), h('label', { cls: 'f' }, h('span', null, 'Почему меняем, необязательно'), h('input', { name: 'why', maxLength: 500 })),
      h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')),
      i !== null && h('button', { cls: 'link nope', type: 'button', onclick: act(async () => { if (!(await ask('Убрать строку?', 'Прежняя версия таблицы останется в истории.', { label: 'Убрать', danger: true }))) return; await save({ ops: [{ op: 'remove', row: i + 1 }], why: f.why.value }); d.close() }) }, 'Убрать строку'))
    const d = h('dialog', { cls: 'rowdlg sheet', onclose: () => d.remove() }, f)
    document.body.append(d); openDialog(d); inputs[k ?? 0].focus()
  }
  const replace = async (body, title) => {
    const r = await api('POST', `/tables/${id}`, { base_n: t.n, ...body, dry_run: true })
    if (r.unchanged) return toast('Отличий нет')
    const d = h('dialog', { onclose: () => d.remove() }, h('h2', null, title), h('p', null, r.summary), h('div', { cls: 'changes' }, r.changes.map((c) => h('p', { cls: 'small' }, c))),
      h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', onclick: act(async () => { await save(body); d.close() }) }, 'Сохранить'), h('button', { cls: 'btn', onclick: () => d.close() }, 'Отмена')))
    document.body.append(d); openDialog(d)
  }
  const setup = () => {
    const cols = t.columns.map((c) => h('input', { value: c, maxLength: 120, 'aria-label': `Колонка ${c}` }))
    const f = h('form', { onsubmit: act(async () => {
      const ops = []
      cols.forEach((e, i) => { const v = e.value.trim(); if (!v) ops.push({ op: 'remove_column', column: t.columns[i] }); else if (v !== t.columns[i]) ops.push({ op: 'rename_column', column: t.columns[i], to: v }) })
      if (f.add.value.trim()) ops.push({ op: 'add_column', column: f.add.value.trim() })
      if (ops.some((o) => o.op === 'remove_column') && !(await ask('Убрать колонки?', 'Колонки с пустым названием будут убраны вместе с данными.', { label: 'Убрать', danger: true }))) return
      await save({ title: f.t.value, ...(ops.length ? { ops } : {}) }); d.close()
    }) }, h('h2', null, 'Настройка таблицы'), h('label', { cls: 'f' }, h('span', null, 'Название'), h('input', { name: 't', required: true, maxLength: 120, value: t.title })), h('div', { cls: 'optlist' }, h('b', null, 'Колонки'), h('small', { cls: 'mute' }, 'Чтобы убрать колонку, очистите её название'), cols, h('input', { name: 'add', maxLength: 120, placeholder: 'Новая колонка', 'aria-label': 'Новая колонка' })),
      h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')), h('button', { cls: 'link', type: 'button', onclick: act(async () => { await save({ archived: !t.archived }); d.close() }) }, t.archived ? 'Вернуть из архива' : 'Убрать в архив'))
    const d = h('dialog', { onclose: () => d.remove() }, f)
    document.body.append(d); openDialog(d)
  }
  const search = h('input', { type: 'search', placeholder: 'Найти в таблице', 'aria-label': 'Найти в таблице', 'data-draft': `find:${id}`, value: st.q })
  search.addEventListener('input', () => { st.q = search.value; draw() })
  draw()
  const file = (fmt) => `/api/tables/${id}/file?format=${fmt}`
  return () => shell('tables', h('div', { cls: 'row nav' }, h('a', { cls: 'btn ghost back', href: '#/tables' }, ic('left'), 'Все таблицы')), h('h1', null, t.title), h('p', { cls: 'mute small' }, t.auto ? 'Собирается сама из плана и карты' : `Версия ${t.n}, ${name(t.author)}, ${when(t.at)}${t.why ? `. ${t.why}` : ''}`),
    h('div', { cls: 'row tabtools' }, search, !ro && h('button', { cls: 'btn pri', onclick: () => rowDialog(null, 0) }, ic('plus'), 'Добавить строку'), h('a', { cls: 'btn', href: file('csv'), download: true }, ic('download'), 'Скачать для Excel'),
      h('a', { cls: 'btn', href: file('tsv'), download: true }, ic('download'), 'TSV'), !ro && [h('button', { cls: 'btn', onclick: () => chooseFile((text) => replace({ text }, 'Заменить таблицу?')) }, ic('upload'), 'Загрузить файл'), h('button', { cls: 'btn', onclick: setup }, ic('settings'), 'Настроить')]), box,
    t.history.length > 1 && h('section', { cls: 'panel' }, h('h2', null, ic('history'), 'Версии'), t.history.map((v) => h('div', { cls: 'note row' }, h('div', { cls: 'grow' }, h('b', null, `Версия ${v.n}: `), v.summary, h('div', { cls: 'mute small' }, `${name(v.author)}, ${when(v.at)}${v.why ? `. ${v.why}` : ''}`)), v.n !== t.n && S.me.canVote && h('button', { cls: 'btn', onclick: act(() => replace({ restore_n: v.n }, `Вернуть версию ${v.n}?`)) }, 'Вернуть')))))
}

// ---------- инструкция ----------
// ---------- профиль и уведомления ----------
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const isIos = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const device = () => {
  const a = navigator.userAgent
  const os = /iPhone/.test(a) ? 'iPhone' : isIos ? 'iPad' : /Android/.test(a) ? 'Android' : /Windows/.test(a) ? 'Windows' : /Mac/.test(a) ? 'Mac' : 'Linux'
  const br = /YaBrowser/.test(a) ? 'Яндекс Браузер' : /Edg/.test(a) ? 'Edge' : /OPR/.test(a) ? 'Opera' : /Firefox|FxiOS/.test(a) ? 'Firefox' : /Chrome|CriOS/.test(a) ? 'Chrome' : 'Safari'
  return `${br}, ${os}`
}
const keyBytes = (k) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const pushSub = async () => (canPush ? (await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()) ?? null : null)
async function pushOn(key) {
  await navigator.serviceWorker.register('/sw.js')
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  const want = keyBytes(key)
  // ключ сервера сменился: старая подписка больше не подойдёт
  if (sub && String(new Uint8Array(sub.options.applicationServerKey ?? [])) !== String(want)) { await sub.unsubscribe(); sub = null }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want })
  await api('POST', '/push', { sub: sub.toJSON(), label: device() })
  return sub
}
async function pushOff() {
  const sub = await pushSub()
  if (!sub) return
  await api('DELETE', '/push', { endpoint: sub.endpoint }).catch(() => {})
  await sub.unsubscribe()
}
/** При входе обновляем подписку: в этом браузере мог войти другой человек. */
async function pushSync() {
  if (canPush && Notification.permission === 'granted' && (await pushSub())) await pushOn((await api('GET', '/push')).key)
}
if (canPush) navigator.serviceWorker.addEventListener('message', (e) => { if (typeof e.data?.go === 'string' && e.data.go.startsWith('#/')) location.hash = e.data.go })
async function settingsPage() {
  let p = await api('GET', '/push')
  let sub = await pushSub().catch(() => null)
  return () => {
    const dev = h('section', { cls: 'panel' }), list = h('section', { cls: 'panel' })
    const again = async () => { p = await api('GET', '/push'); sub = await pushSub().catch(() => null); draw() }
    const on = act(async () => {
      const ok = await Notification.requestPermission()
      if (ok !== 'granted') { draw(); return toast(ok === 'denied' ? 'Браузер запретил уведомления' : 'Разрешение не выдано') }
      try { await pushOn(p.key) } catch (e) { throw new Error(e.status ? e.message : 'Браузер не смог подключиться к своей службе уведомлений. Проверьте сеть, VPN или попробуйте другой браузер') }
      await again(); toast('Уведомления включены')
    })
    const draw = () => {
      const denied = canPush && Notification.permission === 'denied'
      const state = !canPush ? [isIos ? 'Добавьте сайт на экран «Домой»: кнопка «Поделиться», затем «На экран „Домой“». Откройте его оттуда и вернитесь сюда.' : 'Этот браузер не умеет показывать уведомления. Откройте сайт в Chrome, Edge, Firefox или Safari.', null]
        : denied ? ['Уведомления запрещены в браузере. Нажмите значок слева от адреса сайта, разрешите уведомления и обновите страницу.', null]
        : sub && p.devices.length ? ['Приходят и когда вкладка закрыта.', [h('button', { cls: 'btn', onclick: act(async () => { await api('POST', '/push/test'); toast('Отправлено. Если не пришло, проверьте уведомления в настройках компьютера или телефона') }) }, ic('news'), 'Проверить'), h('button', { cls: 'btn ghost', onclick: act(async () => { await pushOff(); await again(); toast('На этом устройстве выключены') }) }, 'Выключить')]]
        : ['Браузер спросит разрешение. Включать нужно на каждом устройстве отдельно.', [h('button', { cls: 'btn pri', onclick: on }, ic('news'), 'Включить уведомления')]]
      dev.replaceChildren(h('h2', null, ic('news'), 'Это устройство'), h('div', { cls: 'setrow' }, h('div', { cls: 'grow' }, h('b', null, sub && p.devices.length ? 'Уведомления включены' : 'Уведомления выключены'), h('p', { cls: 'mute small' }, state[0])), state[1]),
        ...(p.devices.length ? [h('h3', null, 'Подключённые устройства'), h('ul', { cls: 'devs' }, p.devices.map((d) => h('li', null, h('span', { cls: 'grow' }, d.label, h('small', { cls: 'mute' }, ` с ${when(d.at)}`)), h('button', { cls: 'link small', onclick: act(async () => { await api('DELETE', '/push', { id: d.id }); await again() }) }, 'Отключить'))))] : []))
      list.replaceChildren(h('h2', null, ic('settings'), 'О чём уведомлять'), h('p', { cls: 'mute small' }, 'Настройка общая для всех ваших устройств и сохраняется сразу.'),
        ...[...new Set(p.types.map((t) => t.group))].map((g) => h('fieldset', null, h('legend', null, g), p.types.filter((t) => t.group === g).map((t) => {
          const box = h('input', { type: 'checkbox', role: 'switch', cls: 'switch', checked: t.on, onchange: async () => { box.disabled = true; try { p = await api('PUT', '/push', { types: { [t.id]: box.checked } }) } catch (e) { box.checked = !box.checked; toast(e.message) } finally { box.disabled = false } } })
          return h('label', { cls: 'setline' }, h('span', { cls: 'grow' }, h('b', null, t.label), h('small', { cls: 'mute' }, t.hint)), box)
        }))))
    }
    draw()
    shell('', h('h1', null, 'Профиль и уведомления'), h('section', { cls: 'panel setrow' }, avatar(S.me.id), h('div', { cls: 'grow' }, h('b', null, S.me.name), h('p', { cls: 'mute small' }, `${S.me.role}. Логин: ${S.me.id}. ${S.me.canVote ? 'Согласует ТЗ' : 'Участник обсуждений'}`))), dev, list)
  }
}
async function guidePage() {
  const { sections } = await api('GET', '/guide')
  return () => shell('', h('h1', null, 'Как пользоваться'), h('div', { cls: 'panel spec guide' }, sections.map((s) => [h('h2', null, s.title), s.text && h('p', null, linkify(s.text)), s.steps && h('ol', null, s.steps.map((t) => h('li', null, t)))])))
}

// ---------- маршруты и обновления ----------
async function loadList() { [S.list, S.mentions, S.issues] = await Promise.all([api('GET', '/screens'), api('GET', '/mentions'), api('GET', '/issues')]) }
const verName = (a) => `Версия ${a.version}`
const verLine = () => S.app && h('p', { cls: 'ver', title: `Сборка ${S.app.build}` }, verName(S.app), S.app.released && `, ${when(S.app.released)}`)
/** Сервер обновили, а вкладка открыта на прежней версии. Набранные комментарии переживут обновление, форма ТЗ нет. */
function freshBar(a) {
  if (document.getElementById('fresh')) return
  const go = async () => {
    if (formDirty && !(await ask('Обновить страницу?', 'В форме есть несохранённый текст, он пропадёт. Можно сначала сохранить, а потом обновить.', { label: 'Обновить', danger: true }))) return
    try { sessionStorage.setItem('drafts', JSON.stringify({ me: S.me.id, at: Date.now(), drafts: S.drafts })) } catch {}
    formDirty = false
    location.reload()
  }
  const bar = h('div', { id: 'fresh', role: 'status' }, ic('news'), h('span', null, h('b', null, 'Платформа обновилась'), h('small', null, verName(a))), h('button', { type: 'button', cls: 'btn pri sm', onclick: go }, 'Обновить'), h('button', { type: 'button', cls: 'icon', 'aria-label': 'Позже', onclick: () => bar.remove() }, ic('x')))
  document.body.append(bar)
}
function keptDrafts() {
  try {
    const k = JSON.parse(sessionStorage.getItem('drafts'))
    sessionStorage.removeItem('drafts')
    if (k?.me === S.me.id && Date.now() - k.at < 6e5) S.drafts = k.drafts
  } catch {}
}
async function loadMe() {
  const d = await api('GET', '/me')
  S.owners = d.shot_owners
  Object.assign(S, { me: d.me, users: Object.fromEntries(d.users.map((u) => [u.id, u])), seen: d.seen, storage: d.storage })
  if (!S.app) { S.app = d.app; keptDrafts() } else if (d.app && S.app.build !== d.app.build) freshBar(d.app)
  S.unread = (await api('GET', `/events?after=${d.seen}`)).filter((e) => e.actor !== d.me.id).length
}
/** Переход к месту экрана из ссылки. */
function jump(at) {
  const el = document.getElementById(`at-${at}`)
  if (!el) return toast('Этого места больше нет, открыт весь экран')
  for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true
  el.scrollIntoView({ block: 'start' })
  el.classList.add('hit')
  setTimeout(() => el.classList.remove('hit'), 3000)
}
/** Чем пользуется страница «Схема»: она лежит отдельно и грузится, только когда её открыли. */
const FLOW = { startTheme, mapSwitch, mapFilter, copyText, S, h, ic, api, act, act2, ask, combo, menu, iconBtn, openDialog, shell, toast, plural, full, url, refresh, linkDialog, redraw: () => view.render() }
const isGuestMe = () => !!S.me.guest || (S.me.human && !S.me.canVote)
/** Собранный прототип: грузится, когда его открыли. */
let playing = null
const playKit = async () => (playing ??= (await import('/play.js')).default({ S, h, ic, api, act, toast, full, url, name, when, moved: () => { oldHash = location.hash; if (view) view.key = location.hash.slice(1) } }))
let project = null
const projectKit = async () => (project ??= await import('/project.js'))
const PROJECT = { S, h, ic, api, act, ask, shell, toast, plural, full, url, menu, iconBtn, openDialog, refresh, agreeBlock, stageDialog, planRest, boardView, oldPlan, moved: () => { oldHash = location.hash; if (view) view.key = location.hash.slice(1) } }
/** Адреса прежних страниц: ссылки уже разосланы. */
const moveOld = (path) => { const m = path.match(/^\/plan(?:\/(\d+))?$/); return m ? `/project${m[1] ? `/b-${m[1]}` : ''}` : path }
let schemes = null
const schemesKit = async () => (schemes ??= await import('/schemes/page.js'))
let run = 0
async function route(keep = false) {
  if (!S.me) return
  const my = ++run
  const asked = location.hash.replace(/^#/, '') || '/', path = moveOld(asked)
  if (path !== asked) { history.replaceState(null, '', `#${path}`); oldHash = location.hash }
  const m = path.match(/^\/s\/([^/]+)(?:\/(edit|[a-z]+(?:-[a-z0-9]+)?))?$/)
  const y = scrollY
  if (!keep && view?.key === '/') S.scroll = y
  let render
  if (!path.startsWith('/play')) playing?.close()
  if (!path.startsWith('/schemes')) schemes?.leave()
  try {
    if (m) render = await (m[2] === 'edit' && S.me.canVote ? editPage : screenPage)(decodeURIComponent(m[1]))
    else if (path === '/new' && S.me.canVote) render = await editPage(null)
    else if (path === '/review' && S.me.canVote) render = reviewPage
    else if (/^\/project(\/(graph|board|b-\d+))?$/.test(path)) render = await (await projectKit()).projectPage(PROJECT, path)
    else if (path === '/issues') render = issuesPage
    else if (path === '/progress/board') render = await boardPage()
    else if (path === '/progress') render = await progressPage()
    else if (path === '/tables') render = await tablesPage()
    else if (/^\/tables\/[a-z0-9-]+$/.test(path)) render = await tablePage(path.slice(8))
    else if (path === '/guide') render = await guidePage()
    else if (path === '/settings') render = await settingsPage()
    else if (/^\/flow(\/(all|g-(\d+|none)|s-[^/]+|p-[^/]+))?$/.test(path)) render = await (await import('/flow.js')).flowPage(FLOW, path)
    else if (/^\/play(\/|$)/.test(path)) { await (await playKit()).open(path); render = await protoPage() }
    else if (/^\/schemes(\/[^/]+){0,2}$/.test(path)) render = await (await schemesKit()).schemesPage({ S, h, ic, api, act, shell, full, url, menu, combo, toast, threadView, noteForm, gripOf, plural, refresh, agreeSet, moved: () => { oldHash = location.hash; if (view) view.key = location.hash.slice(1) } }, path)
    else if (path === '/proto' || path === '/proto/old') render = await protoPage(path === '/proto/old')
    else if (/^\/t\/\d+(\/(note|poll)-\d+)?$/.test(path)) render = await (await themeKit()).page(path.split('/')[2])
    else if (path === '/talk') render = await talkPage()
    else if (path === '/news') render = await newsPage()
    else render = mapPage
  } catch (e) {
    if (!S.me) return
    render = () => shell('map', h('p', { cls: 'empty' }, e.message, h('br'), h('a', { href: '#/' }, 'К карте')))
  }
  if (my !== run) return
  // комментарий из общей темы: старые и общие ссылки ведут на экран, а показать нужно тему
  const [kind, at] = m?.[2]?.split('-') ?? []
  const inside = at && render.themes?.find((t) => t[`${kind}_ids`]?.includes(Number(at)))
  if (inside) { history.replaceState(null, '', `#/t/${inside.id}/${m[2]}`); oldHash = location.hash; return route(keep) }
  const editing = /\/(edit|new)$/.test(path)
  view = { key: path, editing, render: () => { const at = scrollY; render(); scrollTo(0, at) } }
  render()
  scrollTo(0, keep ? y : path === '/' ? S.scroll : 0)
  if (!keep && /^\/project\/b-\d+$/.test(path) && document.getElementById(`at-stage-${path.slice(11)}`)) jump(`stage-${path.slice(11)}`)
  if (m?.[2] && m[2] !== 'edit' && !keep) jump(m[2])
  if (/^\/t\/\d+\//.test(path) && !keep) jump(path.split('/')[3])
}
async function refresh() {
  await loadList()
  if (view?.editing) return
  await route(true)
}
// вернулись на вкладку спустя время: телефон мог усыпить связь
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me && Date.now() - checked > 60000) { if (live?.readyState === EventSource.CLOSED) connect(true); else catchUp() } })
let live, liveTimer, retryTimer, checked = Date.now()
const catchUp = () => { checked = Date.now(); return loadMe().then(refresh).catch(() => {}) }
function connect(again) {
  live?.close()
  clearTimeout(retryTimer)
  live = new EventSource('/api/live')
  let first = !again
  // после обрыва связи догоняем пропущенное
  live.onopen = () => { if (!first) catchUp(); first = false }
  // пока сервер перезапускается, приходит 502, и браузер сам больше не пробует
  live.onerror = () => { if (live.readyState === EventSource.CLOSED && S.me) { clearTimeout(retryTimer); retryTimer = setTimeout(() => S.me && connect(true), 4000) } }
  live.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.type === 'draft') {
      if (d.user_id !== S.me.id) return
      if (view?.editing && view.key === `${url(d.screen_id).slice(1)}/edit`) return void S.onDraft?.(d)
      if (d.status === 'filled') { toast(`Агент заполнил черновик экрана №${d.screen_id}`); if (!view?.editing) refresh().catch(() => {}) }
      return
    }
    if (d.type === 'places') { if (d.by === S.me.id || !view?.key.startsWith('/flow') || document.querySelector('dialog[open],:popover-open,.cv.busy,.fpop,.finl:focus-within')) return; route(true); return }
    if (d.type === 'storage') { S.storage = d.storage; if (!view?.editing) view?.render(); return }
    const e = d.event
    if (e.actor !== S.me.id) {
      S.unread++
      if (view?.editing && view.key.startsWith(`/s/${encodeURIComponent(e.screen_id)}/`) && ['proposed', 'accepted', 'rejected'].includes(e.kind)) toast(`${name(e.actor)}: ТЗ этого экрана изменилось. Скопируйте свой текст и откройте экран заново`)
    }
    clearTimeout(liveTimer)
    // пока на схеме отвечают на вопрос рядом с карточкой, страницу не перерисовываем совсем
    const live = () => { if (document.querySelector('.fpop,.finl:focus-within')) liveTimer = setTimeout(live, 1500); else if (!document.querySelector('dialog[open],:popover-open,.bcard.drag,.marking,.cv.busy') && !S.busyFiles && ![...document.querySelectorAll('video')].some((v) => !v.paused)) refresh().catch(() => {}); else liveTimer = setTimeout(() => refresh().catch(() => {}), 5000) }
    liveTimer = setTimeout(live, 300)
  }
}
let oldHash = location.hash
addEventListener('hashchange', () => {
  if (location.hash === oldHash) return
  if (formDirty) {
    const to = location.hash
    location.hash = oldHash
    return void ask('Уйти без сохранения?', 'Введённый текст пропадёт.', { label: 'Уйти', danger: true }).then((ok) => { if (ok) { formDirty = false; location.hash = to } })
  }
  formDirty = false
  oldHash = location.hash
  route()
})
addEventListener('beforeunload', (e) => { if (formDirty) e.preventDefault() })
document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('.menu[open]')) if (!d.contains(e.target) || e.target.closest('a')) d.open = false })
async function start() {
  await loadMe()
  await loadList()
  await route()
  connect()
  pushSync().catch(() => {})
}
/** Заставка держится, пока грузятся данные, а при первом открытии вкладки не меньше секунды. */
function hideSplash() {
  const el = document.getElementById('splash')
  let first = true
  try { first = !sessionStorage.getItem('splash'); sessionStorage.setItem('splash', '1') } catch {}
  setTimeout(() => { el.classList.add('off'); setTimeout(() => el.remove(), 350) }, first ? Math.max(0, 1000 - performance.now()) : 0)
}
start().catch((e) => { if (S.me !== null || e.status !== 401) $app.replaceChildren(h('p', { cls: 'empty' }, e.message)) }).finally(hideSplash)
