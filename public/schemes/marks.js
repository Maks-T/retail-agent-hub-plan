// Отметки: точка, область и стрелка. Одна и та же панель, окно и слой отметок у схемы и у прототипа.
// Место под слоем знает поверхность: at переводит её координаты в точки слоя, from обратно.
const KEYS = { KeyV: 'pick', KeyH: 'hand', KeyM: 'many', KeyC: 'point', KeyR: 'area', KeyA: 'arrow' }
const TOOLS = { pick: ['cursor', 'Выбор', 'V'], hand: ['hand', 'Рука', 'H'], many: ['multi', 'Выделить несколько', 'M'], point: ['pin', 'Комментарий к точке', 'C'], area: ['spot', 'Комментарий к области', 'R'], arrow: ['cable', 'Стрелка', 'A'] }
const TONE = { ask: 'ask', fix: 'fix' }
/** Живёт дольше страницы: чужое событие перерисовывает её, а инструмент, черновик и открытое окно остаются. */
const m = { of: null, tool: 'pick', drafts: new Map(), open: null, edit: null, sel: new Set(), undo: [], redo: [], show: null, names: false, hold: false, drag: false, after: null }
let now = null
export const state = m
const held = () => { m.drag = true }, freed = () => { m.drag = false; const f = m.after; m.after = null; f?.() }
export const current = () => now
const small = () => matchMedia('(max-width: 999px)').matches
const typing = (t) => !!t?.closest?.('input,textarea,select,[contenteditable]')
/** Где стоял курсор в окне: страница перерисуется, вернём его туда же. */
let caret = null
export const keep = () => { const e = document.activeElement; caret = e?.closest('.mwin') && e.dataset.draft ? { key: e.dataset.draft, at: [e.selectionStart, e.selectionEnd], el: e } : null }
/** Перерисовка подождёт, пока открыто меню панели или человек ведёт отметку. */
export function hold(render) {
  const pop = document.querySelector('.mdock :popover-open,.mwin :popover-open,.mrow :popover-open')
  if (!m.drag && !pop) return false
  m.after = render
  if (!m.drag) pop.addEventListener('toggle', () => setTimeout(() => !m.drag && freed(), 50), { once: true })
  return true
}
/** Ушли со страницы: пустой черновик не нужен, набранный текст ждёт вместе с местом. */
export function leave(S) {
  for (const k of m.drafts.keys()) if (!said(S, k)) m.drafts.delete(k)
  Object.assign(m, { open: null, edit: null, tool: 'pick', of: null }); m.sel.clear()
  now?.close(); now = null
}
const said = (S, of) => !!(S.drafts[`note:mark:${of}`]?.trim() || S.drafts[`note:mark:${of}:files`]?.length)

/** Место поверх рамки прототипа. Доли страницы переводим в точки по размеру и прокрутке, о которых он сообщает. get: { look, frame, el }. */
export function overFrame(get) {
  const o = {
    edge: () => { const r = get(), a = r.frame.getBoundingClientRect(), b = r.el.getBoundingClientRect(); return [a.left - b.left, a.top - b.top, a.right - b.left, a.bottom - b.top] },
    has: ([a, b]) => { const l = o.edge(); return a >= l[0] && b >= l[1] && a <= l[2] && b <= l[3] },
    /** В шторке y считаем от её верха в пикселях: 10 + px / 1000. Высота окна у всех разная, а шторка одинаковая. */
    at: (a, b) => { const l = get().look, f = o.edge(), k = (f[2] - f[0]) / l.w; return [f[0] + a * l.w * k, f[1] + (b >= 10 ? (l.in ? l.in.y - l.in.top + (b - 10) * 1000 : -1e5) : b * l.doc - l.top) * k] },
    from: (a, b) => { const l = get().look, f = o.edge(), k = (f[2] - f[0]) / l.w, x = (a - f[0]) / k, y = (b - f[1]) / k, q = l.in, own = q && x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h; return [Math.min(1, Math.max(0, x / l.w)), own ? 10 + (y - q.y + q.top) / 1000 : Math.max(0, (y + l.top) / l.doc)] },
    size: (y) => { const l = get().look, f = o.edge(), k = (f[2] - f[0]) / l.w; return [f[2] - f[0], (y >= 10 ? 1000 : l.doc) * k] },
    seen: (q) => { const l = get().look, [a, b] = o.at(q.x, q.y), f = o.edge(), top = q.y >= 10 && l.in ? l.in.y * ((f[2] - f[0]) / l.w) : 0; return b >= f[1] + top - 2 && b <= f[3] + 2 && a >= f[0] - 2 },
  }
  return o
}

/**
 * of: чей это черновик. list: отметки поверхности. face: at, from, shown, wheel, look, zoom… Подробности в page.js.
 */
export function board(K, o) {
  const { S, h, ic, api, toast, menu, iconBtn, noteForm, threadView, name, when, ask, refresh, startTheme, prefs, openDialog, plural, url } = K
  if (m.of !== o.of) { m.of = o.of; m.open = m.edit = null; m.tool = 'pick'; m.sel.clear() }
  m.show ??= prefs.get('marks', 'open'); m.names = prefs.get('marknames', false)
  now?.close()
  const face = o.face, proto = o.proto, layer = h('div', { cls: 'mboard' }), dock = h('div', { cls: `mdock ${proto ? 'flow' : ''}`, role: 'toolbar', 'aria-label': 'Инструменты' }), hint = h('div', { cls: 'mtip', hidden: true })
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'mlines')
  const top = h('div', { cls: 'mtop' }), rubber = h('div', { cls: 'mrub', hidden: true })
  layer.append(svg, top, rubber, hint)
  let win = null, winFor = null
  const draft = () => m.edit?.at ?? m.drafts.get(o.of) ?? null
  const seenDraft = () => { const d = draft(); return d && d.proto === proto && face.holds(d) ? d : null }
  const mine = (n) => n.author === S.me.id || n.author === `agent-${S.me.id}`
  const mayMove = (n) => S.me.canVote || n.author === S.me.id
  const words = (n) => (n.text || n.files[0]?.name || 'Комментарий удалён').replace(/\s+/g, ' ').slice(0, 90)

  // ---------- слой отметок
  const line = (cls, d) => { const p = document.createElementNS(svg.namespaceURI, 'path'); p.setAttribute('class', cls); p.setAttribute('d', d); svg.append(p); return p }
  const arrowPath = ([x, y], [a, b]) => { const n = Math.hypot(a - x, b - y) || 1, u = [(a - x) / n, (b - y) / n], s = 13, w = 6; return `M${x} ${y}L${a} ${b}M${a - u[0] * s - u[1] * w} ${b - u[1] * s + u[0] * w}L${a} ${b}L${a - u[0] * s + u[1] * w} ${b - u[1] * s - u[0] * w}` }
  const rect = (p) => { const [x, y] = face.at(p.x, p.y), [a, b] = face.size(p.y); return { x, y, w: (p.w ?? 0) * a, h: (p.h ?? 0) * b } }
  const spot = (p) => (p.kind === 'area' ? (({ x, y, w }) => [x + w, y])(rect(p)) : face.at(p.x, p.y))
  const tone = (q) => (q.n.resolved_at ? 'done' : (TONE[q.n.mark?.kind] ?? ''))
  const visible = () => o.list().filter((q) => face.holds(q) && (m.open === q.n.id || m.show === 'done' ? true : m.show === 'hide' ? false : !q.n.resolved_at && (m.show !== 'mine' || mine(q.n) || S.mentions.some((x) => x.note_id === q.n.id)))).filter((q) => m.edit?.n.id !== q.n.id)
  const groups = (list) => {
    const out = []
    for (const q of list) {
      const p = spot(q), near = m.open !== q.n.id && out.find((g) => g.list[0].n.id !== m.open && Math.hypot(g.p[0] - p[0], g.p[1] - p[1]) < 32)
      if (near) near.list.push(q); else out.push({ p, list: [q] })
    }
    return out
  }
  const paint = () => {
    if (!face.ready()) { layer.hidden = true; return }
    layer.hidden = false
    svg.replaceChildren(); const pins = [], list = visible(), W = layer.clientWidth, H = layer.clientHeight
    const inside = ([x, y]) => x > -40 && y > -40 && x < W + 40 && y < H + 40
    for (const q of list) {
      if (q.kind === 'area') { const r = rect(q); if (r.x < W && r.y < H && r.x + r.w > 0 && r.y + r.h > 0 && face.seen(q)) { const p = line(`marea ${tone(q)} ${m.open === q.n.id ? 'on' : ''}`, `M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}z`); p.dataset.note = q.n.id } }
      if (q.kind === 'arrow') { const p = line(`marrow ${tone(q)} ${m.open === q.n.id ? 'on' : ''}`, arrowPath(face.at(q.x, q.y), face.at(q.to.x, q.to.y))); p.dataset.note = q.n.id }
    }
    for (const g of groups(list.filter((q) => face.seen(q)))) {
      if (!inside(g.p)) continue
      const q = g.list[0], many = g.list.length > 1, id = q.n.id
      const b = h('button', { type: 'button', cls: `mpin ${many ? 'many' : tone(q)} ${!many && m.open === id ? 'on' : ''} ${g.list.some((x) => m.sel.has(`t${x.n.id}`)) ? 'sel' : ''} ${m.blink === id ? 'blink' : ''}`, 'data-note': many ? null : id, 'aria-label': many ? `Отметок рядом: ${g.list.length}` : `Ветка ${id}, ${name(q.n.author)}: ${words(q.n)}` }, many ? String(g.list.length) : [String(id), m.names && h('span', { cls: 'mname' }, words(q.n).slice(0, 34))])
      b.style.left = `${g.p[0]}px`; b.style.top = `${g.p[1]}px`
      b.onclick = (e) => {
        if (e.shiftKey || m.tool === 'many') { for (const x of g.list) flip(`t${x.n.id}`); return }
        if (many) return apart(g, b)
        m.open === id ? shut() : openThread(q)
      }
      b.oncontextmenu = (e) => { e.preventDefault(); if (!many) context(e.clientX, e.clientY, actions(q)) }
      b.onpointerenter = b.onfocus = () => { if (!many && m.open === id) return; hint.replaceChildren(...g.list.slice(0, 4).map((x) => h('p', null, h('b', null, `${name(x.n.author)}. `), words(x.n)))); hint.hidden = false; hint.style.left = `${Math.max(6, Math.min(g.p[0] + 16, W - 250))}px`; hint.style.top = `${g.p[1] + 18}px` }
      b.onpointerleave = b.onblur = () => { hint.hidden = true }
      pins.push(b)
    }
    top.replaceChildren(...pins); drawDraft(); put()
    for (const p of svg.querySelectorAll('[data-note]')) { const q = list.find((x) => x.n.id === Number(p.dataset.note)); p.onclick = () => openThread(q); p.oncontextmenu = (e) => { e.preventDefault(); context(e.clientX, e.clientY, actions(q)) } }
    layer.classList.toggle('busy', ['many', 'point', 'area', 'arrow'].includes(m.tool) && !m.hold)
    layer.dataset.tool = m.tool; pct.textContent = face.scale ? `${Math.round(face.scale() * 100)}%` : ''
  }
  /** Кружок с числом: приближаем, пока отметки не разойдутся. Дальше некуда: даём выбрать из списка. */
  const apart = (g, b) => {
    const xs = g.list.map((q) => face.at(q.x, q.y)), gap = Math.max(...xs.map((a) => Math.max(...xs.map((c) => Math.hypot(a[0] - c[0], a[1] - c[1])))))
    if (face.zoom && gap > 3 && face.scale() * (40 / gap) < 12) { const q = g.list[0]; face.center(q.x, q.y); face.zoom(Math.max(1.6, 40 / gap)); return }
    const r = b.getBoundingClientRect(); context(r.left, r.bottom, g.list.map((q) => ['talk', `${q.n.id}. ${words(q.n).slice(0, 50)}`, () => openThread(q)]))
  }
  const context = (x, y, items) => {
    const t = h('button', { type: 'button', cls: 'mctx', tabIndex: -1, 'aria-hidden': 'true' }); t.style.left = `${x}px`; t.style.top = `${y}px`
    const [, pop] = menu(t, items), box = h('div', null, t, pop)
    o.host.append(box); pop.addEventListener('toggle', (e) => e.newState === 'closed' && setTimeout(() => box.remove(), 200)); t.click()
  }

  // ---------- черновик и правка места
  const px = (e) => { const r = layer.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const grab = (el, step, end) => { el.addEventListener('pointerdown', (e) => {
    if (e.button) return
    e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId); el.focus?.({ preventScroll: true }); held()
    const a = px(e), go = (x) => { const b = px(x); step(b[0] - a[0], b[1] - a[1], false) }
    const up = () => { el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); step(0, 0, true); end?.(); freed() }
    el.addEventListener('pointermove', go); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }) }
  /** Собирает место из точек слоя и не выпускает его за край. */
  const shape = (kind, a, b) => {
    if (kind === 'area') { const [x, y] = face.from(Math.min(a[0], b[0]), Math.min(a[1], b[1])), [k, q] = face.size(y); return { kind, x, y, w: Math.abs(a[0] - b[0]) / k, h: Math.abs(a[1] - b[1]) / q } }
    const [x, y] = face.from(...a)
    if (kind === 'point') return { kind, x, y }
    const [c, d] = face.from(...b)
    return { kind, x, y, to: { x: c, y: d } }
  }
  let holder = null
  const drawDraft = () => {
    const d = seenDraft()
    if (!d) { holder?.remove(); holder = null; return }
    if (holder?.d !== d) { holder?.remove(); holder = h('div', { cls: `mdraft ${d.kind}` }); holder.d = d; layer.append(holder); handles(d) }
    const r = d.kind === 'area' ? rect(d) : { x: face.at(d.x, d.y)[0], y: face.at(d.x, d.y)[1], w: 0, h: 0 }, to = d.to && face.at(d.to.x, d.to.y)
    if (d.kind === 'arrow') line('marrow new', arrowPath([r.x, r.y], to))
    Object.assign(holder.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` })
    const end = holder.querySelector('.mend'); if (end) { end.style.left = `${to[0] - r.x}px`; end.style.top = `${to[1] - r.y}px` }
  }
  const handles = (d) => {
    let was = null
    const at0 = () => { const [x, y] = face.at(d.x, d.y), r = d.kind === 'area' ? rect(d) : null; return { a: [x, y], b: d.kind === 'area' ? [r.x + r.w, r.y + r.h] : d.to ? face.at(d.to.x, d.to.y) : null } }
    const pull = (fn) => (dx, dy, stop) => { if (stop) { was = null; return } was ??= at0(); const a = [...was.a], b = was.b && [...was.b]; fn(a, b, dx, dy); if (face.has(a) && (!b || face.has(b))) { const next = shape(d.kind, a, b); if (d.kind !== 'area' || Math.min(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) > 8) Object.assign(d, next) } paint() }
    const all = (a, b, dx, dy) => { a[0] += dx; a[1] += dy; if (b) { b[0] += dx; b[1] += dy } }
    const body = h('button', { type: 'button', cls: 'mbody', 'aria-label': 'Новая отметка. Двигать: стрелки, убрать: Delete' }, d.kind === 'area' ? null : ic(d.kind === 'arrow' ? 'cable' : 'plus'))
    grab(body, pull(d.kind === 'arrow' ? (a, b, dx, dy) => { a[0] += dx; a[1] += dy } : all))
    body.addEventListener('keydown', (e) => { const s = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key]; if (s) { e.preventDefault(); const f = pull(all); f(...s); f(0, 0, true) } })
    holder.append(body)
    if (d.kind === 'arrow') { const end = h('button', { type: 'button', cls: 'mend', 'aria-label': 'Конец стрелки' }); grab(end, pull((a, b, dx, dy) => { b[0] += dx; b[1] += dy })); holder.append(end) }
    if (d.kind === 'area') for (const k of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) { const q = h('span', { cls: `mh ${k}` }); grab(q, pull((a, b, dx, dy) => { if (k.includes('w')) a[0] = Math.min(a[0] + dx, b[0] - 10); if (k.includes('e')) b[0] = Math.max(b[0] + dx, a[0] + 10); if (k.includes('n')) a[1] = Math.min(a[1] + dy, b[1] - 10); if (k.includes('s')) b[1] = Math.max(b[1] + dy, a[1] + 10) })); holder.append(q) }
    holder.append(h('button', { type: 'button', cls: 'mx', 'aria-label': m.edit ? 'Оставить как было' : 'Убрать отметку', onclick: drop }, ic('x')))
  }
  const drop = () => { if (m.edit) m.edit = null; else m.drafts.delete(o.of); shutWin(); setTool('pick') }
  const started = (d) => { m.open = null; m.drafts.set(o.of, { ...d, ...face.where(), proto }); setTool('pick'); drawWin(true) }
  layer.addEventListener('pointerdown', (e) => {
    if (!layer.classList.contains('busy') || e.button || e.target.closest('button,.mh')) return
    e.preventDefault()
    const a = px(e), tool = m.tool; let b = a, moved = false
    if (tool !== 'many' && !face.has(a)) return toast(proto ? 'Отметьте место на самом экране' : 'Это за краем схемы')
    layer.setPointerCapture(e.pointerId); held()
    const go = (x) => {
      b = px(x); moved ||= Math.hypot(b[0] - a[0], b[1] - a[1]) > 6
      if (!moved || tool === 'point') return
      if (tool === 'arrow') { svg.querySelector('.tmp')?.remove(); line('marrow new tmp', arrowPath(a, b)); return }
      rubber.hidden = false; Object.assign(rubber.style, { left: `${Math.min(a[0], b[0])}px`, top: `${Math.min(a[1], b[1])}px`, width: `${Math.abs(b[0] - a[0])}px`, height: `${Math.abs(b[1] - a[1])}px` })
    }
    const up = (x) => { off(null); b = px(x); done(x); freed() }
    const done = (x) => {
      if (tool === 'many') return moved ? pickIn(a, b, x.shiftKey) : pickAt(a)
      if (tool === 'point') return started(shape('point', b && face.has(b) ? b : a))
      // область без рисования: палец просто коснулся места
      if (tool === 'area' && !moved) { const [x0, y0] = a, l = face.edge(); return started(shape('area', [Math.max(l[0], x0 - 60), Math.max(l[1], y0 - 35)], [Math.min(l[2], x0 + 60), Math.min(l[3], y0 + 35)])) }
      if (!moved) return toast('Проведите от одного места к другому')
      const l = face.edge(); b = [Math.max(l[0], Math.min(l[2], b[0])), Math.max(l[1], Math.min(l[3], b[1]))]
      if (tool === 'area' && Math.min(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) < 8) return toast('Слишком узкая область, обведите ещё раз')
      started(shape(tool, a, b))
    }
    const off = (x) => { layer.removeEventListener('pointermove', go); layer.removeEventListener('pointerup', up); layer.removeEventListener('pointercancel', off); rubber.hidden = true; svg.querySelector('.tmp')?.remove(); if (x) freed() }
    layer.addEventListener('pointermove', go); layer.addEventListener('pointerup', up); layer.addEventListener('pointercancel', off)
  })
  layer.addEventListener('wheel', (e) => { if (layer.classList.contains('busy')) { e.preventDefault(); face.wheel(e) } }, { passive: false })

  // ---------- выделение
  const flip = (k) => { m.sel.has(k) ? m.sel.delete(k) : m.sel.add(k); chosen() }
  const pickAt = (a) => { const b = face.blocks?.().find((n) => { const [x, y] = face.at(n.x, n.y), [c, d] = face.at(n.x + n.w, n.y + n.h); return a[0] >= x && a[0] <= c && a[1] >= y && a[1] <= d }); if (b) flip(`b${b.id}`) }
  const pickIn = (a, b, add) => {
    if (!add) m.sel.clear()
    const [x, y, c, d] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
    for (const n of face.blocks?.() ?? []) { const p = face.at(n.x, n.y), q = face.at(n.x + n.w, n.y + n.h); if (p[0] < c && q[0] > x && p[1] < d && q[1] > y) m.sel.add(`b${n.id}`) }
    for (const q of visible()) { const p = spot(q); if (p[0] >= x && p[0] <= c && p[1] >= y && p[1] <= d) m.sel.add(`t${q.n.id}`) }
    chosen(); setTool('pick')
  }
  const chosen = () => { o.picked?.(new Set([...m.sel].filter((k) => k[0] === 'b').map((k) => k.slice(1)))); tools(); paint() }
  const selBar = () => {
    const blocks = (face.blocks?.() ?? []).filter((n) => m.sel.has(`b${n.id}`)), marks = o.list().filter((q) => m.sel.has(`t${q.n.id}`)), screens = [...new Set(blocks.flatMap((n) => n.screens))].filter((id) => S.list.some((x) => x.id === id))
    if (!blocks.length && !marks.length) return null
    const each = (list, fn, text) => async () => { const done = []; for (const q of list) { try { done.push(await fn(q)) } catch (e) { toast(e.message); break } } remember(text, async () => { for (const f of [...done].reverse()) await f.undo() }, async () => { for (const f of done) await f.redo() }); m.sel.clear(); toast(`${text}: ${done.length}`, ['Вернуть', () => back(m.undo, m.redo)]); await refresh() }
    const open = marks.filter((q) => !q.n.resolved_at && !q.n.issue), placed = marks.filter((q) => mayMove(q.n)), own = marks.filter((q) => mine(q.n))
    return h('div', { cls: 'mselbar', role: 'group', 'aria-label': 'Выделено' }, h('span', null, [blocks.length && plural(blocks.length, 'блок', 'блока', 'блоков'), marks.length && plural(marks.length, 'отметка', 'отметки', 'отметок')].filter(Boolean).join(', ')),
      blocks.length > 0 && h('button', { type: 'button', onclick: () => (screens.length ? startTheme(screens) : toast('У этих блоков нет экранов на платформе')) }, 'Обсудить вместе'),
      S.me.canVote && open.length > 0 && h('button', { type: 'button', onclick: each(open, solve(true), 'Решено') }, 'Решить'),
      placed.length > 0 && h('button', { type: 'button', onclick: async () => { if (await ask('Убрать отметки?', `Отметок: ${placed.length}. Текст и ответы останутся.`, { label: 'Убрать' })) await each(placed, (q) => moveTo(q, null), 'Отметок убрано')() } }, 'Убрать отметки'),
      own.length > 0 && h('button', { type: 'button', onclick: async () => { if (await ask('Удалить ваши комментарии?', `Комментариев: ${own.length}. Чужие ответы останутся. Сразу после удаления можно вернуть.`, { label: 'Удалить', danger: true })) await each(own, wipe, 'Удалено')() } }, 'Удалить мои'),
      iconBtn('x', 'Снять выделение', () => { m.sel.clear(); chosen() }, { 'data-tip': null }))
  }

  // ---------- действия и отмена
  const remember = (text, undo, redo) => { m.undo.push({ text, undo, redo }); m.undo.splice(0, m.undo.length - 50); m.redo.length = 0 }
  const back = async (from, to) => {
    const a = from.pop()
    if (!a) return toast(from === m.undo ? 'Отменять нечего' : 'Возвращать нечего')
    try { await (from === m.undo ? a.undo() : a.redo()); to.push(a); toast(`${from === m.undo ? 'Отменено' : 'Возвращено'}: ${a.text.toLowerCase()}`) } catch (e) { toast(e.message) }
    await refresh()
  }
  const body = (q) => (q === null ? null : q.block ? { process: o.process, node: q.block } : o.payload(q))
  const send = (id, inProto, to) => api('PATCH', `/notes/${id}`, inProto ? { place: to } : { scheme: to ?? { process: o.process, sheet: o.sheet() } })
  const moveTo = async (q, to) => { const id = q.n.id, was = body(q), next = to && o.payload(to); await send(id, q.proto, next); return { undo: () => send(id, q.proto, was), redo: () => send(id, q.proto, next) } }
  const wipe = async (q) => { const id = q.n.id; await api('DELETE', `/notes/${id}`); return { undo: () => api('POST', `/notes/${id}/restore`, {}), redo: () => api('DELETE', `/notes/${id}`) } }
  const solve = (on) => async (q) => { const go = (v) => api('POST', `/notes/${q.n.id}/resolve`, { resolved: v }); await go(on); return { undo: () => go(!on), redo: () => go(on) } }
  const one = (text, fn, q) => async () => { try { const f = await fn(q); remember(text, f.undo, f.redo); if (m.open === q.n.id && fn === wipe) m.open = null; toast(text, ['Вернуть', () => back(m.undo, m.redo)]) } catch (e) { toast(e.message) } await refresh() }
  const place = (q) => { m.open = null; m.edit = { n: q.n, q, at: { kind: q.kind ?? 'point', x: q.x, y: q.y, w: q.w, h: q.h, to: q.to && { ...q.to }, ...face.where(), proto } }; drawWin(true); tools(); paint() }
  const actions = (q) => [
    mayMove(q.n) && !q.block && [q.kind === 'area' ? 'spot' : 'grip', q.kind === 'area' ? 'Изменить область' : 'Передвинуть', () => place(q)],
    mayMove(q.n) && ['unlink', 'Убрать отметку, оставить текст', async () => { if (await ask('Убрать отметку?', proto ? 'Текст и ответы останутся в карточке экрана.' : 'Текст и ответы останутся, ветка станет общей для схемы.', { label: 'Убрать' })) await one('Отметка убрана', (x) => moveTo(x, null), q)() }],
    S.me.canVote && !q.n.issue && [q.n.resolved_at ? 'undo' : 'check', q.n.resolved_at ? 'Открыть снова' : 'Решено', one(q.n.resolved_at ? 'Открыто снова' : 'Решено', solve(!q.n.resolved_at), q)],
    ['link', 'Скопировать ссылку', () => K.copyText(`${location.origin}/${o.link(q)}`, 'Ссылка скопирована')],
    mine(q.n) && '-', mine(q.n) && ['trash', 'Удалить комментарий', async () => { if (await ask('Удалить комментарий?', q.card.notes.some((r) => r.parent_id === q.n.id) ? 'Текст исчезнет у всех, ответы останутся.' : 'Он исчезнет у всех.', { label: 'Удалить', danger: true })) await one('Удалено', wipe, q)() }, 'red'],
  ].filter(Boolean)

  // ---------- окно рядом с отметкой
  const shutWin = () => { win?.remove(); win = null; winFor = null }
  const shut = () => { m.open = null; shutWin(); o.opened?.(null); paint() }
  const openThread = (q, focus = true) => { m.open = q.n.id; read(q); drawWin(); o.opened?.(q.n.id); paint(); if (focus) win?.querySelector('.x')?.focus({ preventScroll: true }) }
  const read = (q) => { const seen = prefs.get('readmarks', {}), last = Math.max(q.n.id, ...q.card.notes.filter((r) => r.parent_id === q.n.id).map((r) => r.id)); if (seen[q.n.id] !== last) { seen[q.n.id] = last; prefs.set('readmarks', seen) } }
  const drawWin = (focus) => {
    const d = draft(), q = !d && m.open && o.list().find((x) => x.n.id === m.open)
    if (!d && !q) return shutWin()
    if (d && !seenDraft()) return shutWin()
    const key = m.edit ? `edit${m.edit.n.id}` : d ? 'new' : `t${q.n.id}`
    const head = (t, more) => h('div', { cls: 'mhead' }, h('b', { cls: 'grow cut' }, t), more, iconBtn('x', m.edit ? 'Оставить как было' : d ? 'Убрать отметку' : 'Закрыть', d ? drop : shut, { cls: 'icon x', 'data-tip': null }))
    const kind = { point: 'Точка', area: 'Область', arrow: 'Стрелка' }
    const next = h('section', { cls: `mwin ${m.edit ? 'thin' : ''}`, role: 'dialog', 'aria-label': m.edit ? 'Новое место отметки' : d ? 'Новый комментарий' : `Ветка ${q.n.id}` })
    if (m.edit) {
      const e = m.edit
      next.append(head('Поставьте отметку на новое место'), h('div', { cls: 'row' }, h('button', { cls: 'btn pri sm', type: 'button', onclick: async () => { const to = e.at; m.edit = null; shutWin(); await one('Отметка передвинута', (x) => moveTo(x, to), e.q)() } }, ic('check'), 'Сохранить место'), h('button', { cls: 'btn sm', type: 'button', onclick: drop }, 'Отмена')))
    } else if (d) {
      next.append(head(`${kind[d.kind]}${o.near(d) ? `, ${o.near(d)}` : ''}`), noteForm({ ...o.card(d), draft: `mark:${o.of}`, place: proto ? undefined : () => o.payload(draft()), target: proto ? () => ({ id: draft().id, place: o.payload(draft()) }) : undefined, cancel: drop, sent: (r) => { m.drafts.delete(o.of); shutWin(); setTool('pick'); m.open = null; const id = r?.note_id; if (id) remember('Комментарий', () => api('DELETE', `/notes/${id}`), () => api('POST', `/notes/${id}/restore`, {})) } }))
    } else next.append(head(`№${q.n.id}${q.title ? `, ${q.title}` : ''}`, menu(iconBtn('more', 'Действия с отметкой', null, { 'data-tip': null }), actions(q))), h('div', { cls: 'mthread' }, threadView(q.card, q.n)))
    const scroll = win && winFor === key ? win.scrollTop : 0
    win?.remove(); win = next; winFor = key; o.host.append(win); win.scrollTop = scroll; put()
    if (focus) (win.querySelector('textarea') ?? win.querySelector('.btn'))?.focus({ preventScroll: true })
  }
  /** Окно встаёт рядом с отметкой и не вылезает за край. На телефоне оно внизу. */
  const put = () => {
    if (!win || small()) return
    const d = draft() ?? o.list().find((x) => x.n.id === m.open)
    if (!d) return
    const a = layer.getBoundingClientRect(), b = o.host.getBoundingClientRect(), r = d.kind === 'area' ? rect(d) : { x: face.at(d.x, d.y)[0], y: face.at(d.x, d.y)[1], w: 0, h: 0 }
    const x = r.x + a.left - b.left, y = r.y + a.top - b.top, w = win.offsetWidth, t = win.offsetHeight, W = o.host.clientWidth, H = o.host.clientHeight - (proto ? dock.offsetHeight : 66), mid = Math.max(8, Math.min(y - 16, H - t - 8)), over = Math.max(8, Math.min(x, W - w - 8))
    // справа, слева, снизу, сверху; нигде не помещается: справа поверх панели обсуждения
    const to = [[x + r.w + 26, mid, x + r.w + 26 + w < W - 8], [x - w - 26, mid, x - w - 26 > 8], [over, y + r.h + 26, y + r.h + 26 + t < H - 8], [over, y - t - 40, y - t - 40 > 8]].find((q) => q[2]) ?? [Math.max(8, Math.min(x + r.w + 26, b.right - b.left + innerWidth - b.right - w - 8)), mid]
    win.style.left = `${to[0]}px`; win.style.top = `${to[1]}px`
  }

  // ---------- панель
  const pct = h('button', { cls: 'pct', type: 'button', 'aria-label': 'Масштаб 100%', 'data-tip': '100% · 0', onclick: () => face.zoomTo(1) })
  const setTool = (t) => { m.tool = t; tools(); paint() }
  const tool = (k) => { const [icon, label, key] = TOOLS[k]; return iconBtn(icon, label, () => { if (['point', 'area', 'arrow'].includes(k) && draft()) { toast('Сначала отправьте или уберите начатую отметку'); return } setTool(m.tool === k ? 'pick' : k) }, { 'data-tip': `${label} · ${key}`, 'aria-pressed': String(m.tool === k), 'data-tool': k }) }
  const act = (icon, label, key, fn, p) => iconBtn(icon, label, fn, { 'data-tip': key ? `${label} · ${key}` : label, ...p })
  const showMenu = () => {
    const set = (k) => () => { m.show = k; prefs.set('marks', k); tools(); paint() }
    const btn = act(m.show === 'hide' ? 'ban' : 'eye', 'Показать отметки', 'O', null, { cls: `icon ${m.show === 'open' ? '' : 'lit'}`, 'data-eye': '' })
    return menu(btn, [...[['open', 'Открытые'], ['mine', 'Мои и где ждут меня'], ['done', 'Вместе с решёнными'], ['hide', 'Скрыть все']].map(([k, l]) => [m.show === k ? 'check' : 'none', l, set(k)]), '-', [m.names ? 'check' : 'none', 'С подписями', () => { m.names = !m.names; prefs.set('marknames', m.names); paint(); tools() }]])
  }
  const keys = () => {
    const l = [...Object.values(TOOLS).filter(([, , k]) => !proto || ['V', 'C', 'R'].includes(k)).map(([, t, k]) => [k, t]), !proto && ['Пробел', 'Двигать схему, пока нажат'], ['O', 'Какие отметки показать'], ['N, P', 'Следующая и предыдущая открытая ветка'], ['Ctrl+Z', 'Отменить, с Shift вернуть'], ['Delete', 'Убрать начатую отметку'], ['Esc', 'Отменить, закрыть окно'], !proto && ['−, 0, +, F', 'Мельче, 100%, крупнее, целиком'], ['Shift+F', 'Весь экран']].filter(Boolean)
    const d = h('dialog', { onclose: () => d.remove() }, h('h2', null, 'Клавиши'), h('dl', { cls: 'keys' }, l.map(([k, t]) => [h('dt', null, k), h('dd', null, t)])), h('p', { cls: 'mute small' }, 'Работают и в русской раскладке. В полях ввода не срабатывают.')); openDialog(d)
  }
  const tools = () => {
    // пришли свежие данные, а меню открыто: не закрываем его, перерисуем после
    const shown = dock.querySelector(':popover-open')
    if (shown) { if (!shown.later) { shown.later = true; shown.addEventListener('toggle', () => { shown.later = false; tools() }, { once: true }) } return }
    const undo = act('undo', m.undo.length ? `Отменить: ${m.undo.at(-1).text.toLowerCase()}` : 'Отменить', 'Ctrl+Z', () => back(m.undo, m.redo), { disabled: !m.undo.length }), redo = act('undo', m.redo.length ? `Вернуть: ${m.redo.at(-1).text.toLowerCase()}` : 'Вернуть', 'Ctrl+Shift+Z', () => back(m.redo, m.undo), { disabled: !m.redo.length, cls: 'icon redo' })
    const g = (...x) => h('span', { cls: 'tg' }, x), full = act('desktop', 'Весь экран', 'Shift+F', o.full)
    const rows = small()
      ? [g(proto ? null : tool('hand'), tool('point'), tool('area')), g(showMenu(), !proto && act('fit', 'Целиком', 'F', face.fit)), g(menu(act('more', 'Ещё инструменты', ''), [!proto && ['cable', 'Стрелка', () => setTool('arrow')], !proto && ['multi', 'Выделить несколько', () => setTool('many')], m.undo.length > 0 && ['undo', 'Отменить', () => back(m.undo, m.redo)], m.redo.length > 0 && ['undo', 'Вернуть', () => back(m.redo, m.undo)], ['right', 'Следующая открытая', () => step(1)], !proto && ['plus', 'Крупнее', () => face.zoom(1.3)], !proto && ['minus', 'Мельче', () => face.zoom(1 / 1.3)], ...(o.phone?.() ?? [])]))]
      : [g(...(proto ? ['pick'] : ['pick', 'hand', 'many']).map(tool)), g(...(proto ? ['point', 'area'] : ['point', 'area', 'arrow']).map(tool)), g(showMenu()), g(undo, redo), proto ? g(...o.sides()) : g(act('minus', 'Мельче', '−', () => face.zoom(1 / 1.3)), pct, act('plus', 'Крупнее', '+', () => face.zoom(1.3)), act('fit', 'Целиком', 'F', face.fit)), g(full, act('keys', 'Клавиши', '?', keys))]
    const s = selBar(), say = { point: 'Нажмите место', area: 'Обведите место', arrow: 'Проведите от одного места к другому', many: 'Обведите блоки или нажимайте их по одному' }[m.tool]
    dock.replaceChildren(...[s ?? (say && h('p', { cls: 'msay', role: 'status' }, `${say}. Отменить: Esc`)), h('div', { cls: 'mtb' }, rows)].filter(Boolean).flat())
    if (!small()) paintPct()
  }
  const paintPct = () => { pct.textContent = face.scale && face.ready() ? `${Math.round(face.scale() * 100)}%` : '' }
  const step = (by) => {
    const l = o.open(), i = l.findIndex((q) => q.n.id === (m.open ?? m.last)), q = l[(i + by + l.length) % l.length] ?? l[0]
    if (!q) return toast('Открытых веток нет')
    m.last = q.n.id; o.goTo(q)
  }
  /** Подъехать к отметке и мигнуть ею. */
  const reveal = (q) => { m.last = m.blink = q.n.id; openThread(q, false); setTimeout(() => { if (m.blink === q.n.id) { m.blink = null; paint() } }, 1800) }
  const key = (e) => {
    if (!layer.isConnected || document.querySelector('dialog[open],[popover]:popover-open')) return false
    if (e.key === 'Escape') {
      if (draft() && seenDraft()) { drop(); return true }
      if (m.tool !== 'pick') { setTool('pick'); return true }
      if (m.open) { shut(); return true }
      if (m.sel.size) { m.sel.clear(); chosen(); return true }
      return false
    }
    if (typing(e.target) || e.altKey) return false
    if (e.ctrlKey || e.metaKey) { if (e.code !== 'KeyZ') return false; e.shiftKey ? back(m.redo, m.undo) : back(m.undo, m.redo); return true }
    if ((e.key === 'Delete' || e.key === 'Backspace') && draft() && seenDraft()) { drop(); return true }
    if (e.shiftKey && e.code === 'KeyF') { o.full(); return true }
    if (e.key === '?' || (e.shiftKey && e.code === 'Slash') || e.key === ',' && e.shiftKey) { keys(); return true }
    if (e.shiftKey && e.code !== 'Equal') return false
    if (KEYS[e.code] && (!proto || ['pick', 'point', 'area'].includes(KEYS[e.code]))) { const b = dock.querySelector(`[data-tool=${KEYS[e.code]}]`); if (b) b.click(); else setTool(KEYS[e.code]); return true }
    if (e.code === 'KeyO') { dock.querySelector('[data-eye]')?.click(); return true }
    if (e.code === 'KeyN' || e.code === 'KeyP') { step(e.code === 'KeyN' ? 1 : -1); return true }
    if (proto) return false
    if (e.code === 'Space' && !e.target.closest?.('button,a')) { if (!m.hold) { m.hold = true; paint(); addEventListener('keyup', function up(x) { if (x.code !== 'Space') return; m.hold = false; removeEventListener('keyup', up); now?.paint() }) } return true }
    const z = { Equal: () => face.zoom(1.3), NumpadAdd: () => face.zoom(1.3), Minus: () => face.zoom(1 / 1.3), NumpadSubtract: () => face.zoom(1 / 1.3), Digit0: () => face.zoomTo(1), Numpad0: () => face.zoomTo(1), KeyF: face.fit }[e.code]
    if (z) { z(); return true }
    return false
  }
  /** Непрочитанное: чужое сообщение новее того, что человек видел в этой ветке. */
  const fresh = (q) => { const seen = prefs.get('readmarks', {}), last = q.card.notes.filter((r) => (r.parent_id === q.n.id || r.id === q.n.id) && !mine(r)).at(-1); return !!last && last.id > (seen[q.n.id] ?? 0) }

  now = { layer, dock, paint, key, step, reveal, openThread, shut, actions, fresh, read, setTool, chosen, tool: () => m.tool, drawWin, put, close: () => { layer.remove(); dock.remove(); shutWin() }, flip }
  face.under(layer); o.host.append(dock); tools(); paint()
  if (m.open || draft()) drawWin()
  if (caret && win) { const e = win.querySelector(`[data-draft="${CSS.escape(caret.key)}"]`); e?.focus({ preventScroll: true }); if (caret.at[0] != null) e?.setSelectionRange(...caret.at); caret = null }
  if (m.sel.size) chosen()
  return now
}
addEventListener('keydown', (e) => { if (!e.defaultPrevented && now?.key(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
