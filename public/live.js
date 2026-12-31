// Живой экран в карточке: два окна, телефон и планшет, показывают одно и то же. Рамки лежат отдельным слоем, обновление страницы их не перезагружает.
import { overFrame } from './schemes/marks.js'
const SIZE = { phone: [390, 844], tablet: [820, 1180] }, NAME = { phone: 'Телефон', tablet: 'Планшет' }
let now = null, side = 'phone'
const small = () => matchMedia('(max-width: 760px)').matches, narrow = () => matchMedia('(max-width: 1100px)').matches
const fit = () => now?.frames.forEach((f) => f.fit())
export function leave() {
  if (!now) return
  removeEventListener('message', now.said); removeEventListener('scroll', fit); removeEventListener('resize', fit)
  now.watch.disconnect()
  for (const f of now.frames) f.el.remove()
  now = null
}
export const running = () => now

/** Какую сборку показать. Предложение отличается от согласованного: своя сборка этого экрана. */
async function buildOf(api, id, draft, guest) {
  const d = await api('GET', '/builds')
  if (draft && d.ready && !guest) return (await api('POST', '/builds', { draft: id, quiet: true })).build
  if ((!d.last || d.stale) && d.ready && !guest) return (await api('POST', '/builds', { quiet: true })).build
  return d.last
}
/** Рамка одной ширины поверх своего места на странице. */
function frame(h, me, kind) {
  const [w, hh] = SIZE[kind], q = me.at.state ? `?state=${encodeURIComponent(me.at.state)}` : ''
  const el = h('iframe', { src: `/builds/${me.build.n}#/s/${encodeURIComponent(me.at.id)}${q}`, title: `Живой экран, ${NAME[kind].toLowerCase()}`, sandbox: 'allow-scripts allow-forms allow-modals', referrerpolicy: 'no-referrer' })
  const box = h('div', { cls: 'livelayer' }, el), f = { kind, el: box, frame: el, box: null, ready: false, look: null, send: (m) => el.contentWindow?.postMessage(m, '*') }
  f.fit = () => {
    if (!f.box?.isConnected) return void (box.hidden = true)
    const r = f.box.getBoundingClientRect(), k = r.width / w
    box.hidden = !r.width || r.bottom < 0 || r.top > innerHeight
    Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
    Object.assign(el.style, { width: `${w}px`, height: `${Math.max(hh, r.height / k)}px`, transform: `scale(${k})` })
  }
  document.body.append(box)
  return f
}
/**
 * Окна карточки. s: экран, draft: показать предложение, mark: человек отметил место.
 * Возвращает элемент страницы: рамки сами встанут поверх него.
 */
export function live(K, s, { draft, cover, mark, old }) {
  const { S, h, ic, api, toast, full, url, menu, jump } = K, key = `${s.id}:${draft ? 'd' : 'm'}:${(s.proposal ?? s.actual)?.piece_sha}:${s.actual?.piece_sha}`
  const seg = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Ширина' }), pair = h('div', { cls: 'livepair' }), away = h('div', { cls: 'liveaway', hidden: true, role: 'status' }), tools = h('div', { cls: 'row livetools' })
  const title = (id) => { const x = S.list.find((q) => q.id === id); return x ? full(x) : `№${id}` }
  if (small()) {
    leave()
    return h('div', { cls: 'livebig' }, h('a', { cls: 'livetap', href: `#/play/${encodeURIComponent(s.id)}`, 'aria-label': `Открыть живой экран №${s.id}` }, cover ? h('img', { src: `/files/${cover}`, alt: '' }) : h('span', { cls: 'newpic' }, h('b', null, `№${s.id}`), h('small', null, 'Новый экран')), h('span', { cls: 'btn pri' }, ic('proto'), 'Открыть живой экран')), h('div', { cls: 'row livetools' }, inProcess(), was()))
  }
  function inProcess() {
    const list = s.processes ?? [], to = (p) => `#/schemes/${encodeURIComponent(p.id)}/p-${encodeURIComponent(s.id)}`
    if (!list.length) return h('a', { cls: 'btn sm', href: `#/proto/p-${encodeURIComponent(s.id)}` }, ic('proto'), 'Показать в прототипе')
    if (list.length === 1) return h('a', { cls: 'btn sm', href: to(list[0]) }, ic('schemes'), `Показать в процессе ${list[0].id}`)
    return menu(h('button', { cls: 'btn sm', type: 'button' }, ic('schemes'), 'Показать в процессе'), list.map((p) => ['schemes', `${p.id}. ${p.title}`, to(p)]))
  }
  function was() { return old && h('button', { cls: 'btn sm', type: 'button', 'aria-expanded': String(!old.hidden), onclick: (e) => { old.hidden = !old.hidden; e.currentTarget.setAttribute('aria-expanded', String(!old.hidden)); fit() } }, ic('history'), 'Как было') }
  /** Отметки обсуждения поверх окна: нажал, справа открылась ветка. */
  const pins = (f) => {
    f.el.querySelectorAll('.mpin,.mzone').forEach((x) => x.remove())
    if (!f.look || !now || now.at.id !== s.id) return
    const o = overFrame(() => ({ look: f.look, frame: f.frame, el: f.el }))
    for (const n of now.notes()) {
      const p = n.place
      if ((p.state && p.state !== now.at.state) || (p.side === 'tablet') !== (f.kind === 'tablet') || !o.seen(p)) continue
      const [x, y] = o.at(p.x, p.y), [w, hh] = o.size(p.y), tone = n.mark?.kind === 'ask' ? 'ask' : n.mark?.kind === 'fix' ? 'fix' : ''
      if (p.w) { const z = h('i', { cls: `mzone ${tone}` }); Object.assign(z.style, { left: `${x}px`, top: `${y}px`, width: `${p.w * w}px`, height: `${p.h * hh}px` }); f.el.append(z) }
      const b = h('button', { type: 'button', cls: `mpin ${tone}`, 'aria-label': `Ветка ${n.id}: ${n.text.slice(0, 80)}`, onclick: () => jump(`note-${n.id}`) }, String(n.id)); b.style.left = `${x + (p.w ?? 0) * w}px`; b.style.top = `${y}px`; f.el.append(b)
    }
  }
  const notes = () => s.notes.filter((n) => !n.parent_id && n.place && !n.resolved_at)
  const draw = () => {
    const kinds = narrow() ? [side] : ['phone', 'tablet'], me = now
    seg.replaceChildren(...['phone', 'tablet'].map((k) => h('button', { type: 'button', 'aria-pressed': String(side === k), onclick: () => { side = k; draw() } }, NAME[k])))
    seg.hidden = kinds.length > 1
    const places = Object.fromEntries(kinds.map((k) => [k, h('div', { cls: `livebox ${k}` })]))
    pair.classList.toggle('one', kinds.length < 2)
    pair.replaceChildren(...kinds.map((k) => h('figure', null, h('figcaption', null, ic(k === 'phone' ? 'proto' : k), NAME[k]), places[k])))
    if (!me) return void pair.querySelectorAll('.livebox').forEach((b) => b.append(h('p', { cls: 'mute', role: 'status' }, 'Открываю экран…')))
    // второе окно ждёт первого: карточка не тормозит
    const put = (k) => { let f = me.frames.find((x) => x.kind === k); if (!f) { f = frame(h, me, k); me.frames.push(f) } f.box = places[k]; me.watch.observe(places[k]); requestAnimationFrame(f.fit); return f }
    for (const f of me.frames) f.box = null
    put(kinds[0])
    if (kinds[1]) { if (me.frames.some((f) => f.ready)) put(kinds[1]); else me.next = () => put(kinds[1]) }
    fit(); bar(); me.frames.forEach(pins)
  }
  const bar = () => {
    const me = now, here = me?.build.screens.find((x) => x.id === me.at.id), states = Object.entries(here?.states ?? {})
    away.hidden = !me || me.at.id === s.id
    if (me && !away.hidden) away.replaceChildren(h('span', { cls: 'grow' }, `Вы на ${title(me.at.id)}`), h('a', { cls: 'btn sm', href: url(me.at.id) }, `Открыть карточку №${me.at.id}`), h('button', { cls: 'btn sm', type: 'button', onclick: () => go({ id: s.id, state: '' }) }, ic('undo'), `Вернуться к №${s.id}`))
    tools.replaceChildren(...[
      states.length > 1 && h('select', { 'aria-label': 'Состояние экрана', onchange: (e) => go({ id: me.at.id, state: e.target.value }) }, states.map(([k, t]) => h('option', { value: k, selected: k === me.at.state }, t))),
      me && h('button', { cls: 'btn sm', type: 'button', 'aria-pressed': String(!!me.marking), onclick: () => { me.marking = !me.marking; for (const f of me.frames) f.send({ mark: me.marking ? 'area' : false }); if (me.marking) toast('Нажмите место или обведите его на любом из окон. Отменить: Esc'); bar() } }, ic('spot'), 'Отметить место'),
      me && h('a', { cls: 'btn sm', href: `#/play/${encodeURIComponent(me.at.id)}?${new URLSearchParams({ ...(me.at.state && { state: me.at.state }), ...(draft && { build: String(me.build.n) }) })}` }, ic('fit'), 'Весь экран'),
      inProcess(), was()].flat().filter(Boolean))
  }
  const go = (at) => { for (const f of now.frames) f.send({ go: at }) }
  if (now?.key === key) { Object.assign(now, { bar, mark, notes, pins, stop: () => { now.marking = false; for (const f of now.frames) f.send({ mark: false }); bar() } }); queueMicrotask(draw) }
  else {
    leave()
    const my = (now = { key: `ждём:${key}`, frames: [], said() {}, watch: { disconnect() {}, observe() {} } })
    now = null
    draw(); bar()
    live.wait = my
    buildOf(api, s.id, draft, S.me.guest || (S.me.human && !S.me.canVote)).then((b) => {
      if (live.wait !== my || !pair.isConnected) return
      if (!b?.screens.some((x) => x.id === s.id)) throw new Error('Этот экран сейчас не собирается. Ниже прежний снимок')
      const first = Object.keys(b.screens.find((x) => x.id === s.id).states)[0] ?? ''
      const me = now = { key, build: b, at: { id: s.id, state: first }, frames: [], marking: false, bar, mark, notes, pins, watch: new ResizeObserver(fit) }
      me.said = (e) => {
        // у изолированной рамки нет адреса, поэтому сверяем само окно
        const f = me.frames.find((x) => x.frame.contentWindow === e.source), d = e.data
        if (!f || String(d?.proto) !== String(b.n)) return
        if (d.ready) { f.ready = true; const next = me.next; me.next = null; next?.(); if (f !== me.frames[0]) f.send({ go: me.at }) }
        if (typeof d.at?.id === 'string') { const at = { id: d.at.id, state: String(d.at.state ?? '') }; if (at.id !== me.at.id || at.state !== me.at.state) { me.at = at; for (const x of me.frames) if (x !== f) x.send({ go: at }); me.bar(); me.frames.forEach((x) => me.pins(x)) } }
        const v = d.view
        if (v && [v.w, v.h, v.doc, v.top].every(Number.isFinite) && v.w > 0) { f.look = { w: v.w, h: v.h, doc: v.doc, top: v.top, in: v.in && [v.in.x, v.in.y, v.in.w, v.in.h, v.in.top].every(Number.isFinite) ? v.in : null }; me.pins(f) }
        if (me.marking && typeof d.mark?.id === 'string') { me.marking = false; for (const x of me.frames) x.send({ mark: false }); me.bar(); me.mark?.({ ...d.mark, side: f.kind, build: b.n }) }
      }
      me.stop = () => { me.marking = false; for (const f of me.frames) f.send({ mark: false }); me.bar() }
      addEventListener('message', me.said); addEventListener('scroll', fit, { passive: true }); addEventListener('resize', fit)
      draw()
    }).catch((e) => { if (live.wait === my && pair.isConnected) { pair.replaceChildren(h('p', { cls: 'warn', role: 'status' }, ic('alert'), e.message)); if (old) old.hidden = false } })
  }
  return h('div', { cls: 'livecard' }, seg, away, pair, tools)
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && now?.marking) now.stop() })
matchMedia('(max-width: 1100px)').addEventListener('change', () => { if (now) document.dispatchEvent(new Event('live-width')) })
