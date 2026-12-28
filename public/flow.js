// Страница «Схема»: группы экранов, экраны внутри группы и все экраны разом.
import { Graph, layout } from './dagre.js'

const NS = 'http://www.w3.org/2000/svg'
const svg = (tag, props = {}, ...kids) => {
  const el = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(props)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v)
  el.append(...kids)
  return el
}
const GROUP = [250, 148], SCREEN = [198, 88], NEAR = [186, 62]
const TOUCH = matchMedia('(max-width:699px)')
const NONE = 'none'
const low = (s) => s.toLocaleLowerCase('ru')
// положение и выделение переживают живое обновление страницы
const kept = new Map()
let listMode = true, lastFocus = '', again = null, mode = 'select'
// что показывать на схеме: своё у каждого браузера
const prefs = { labels: true, near: true, issues: false, panel: true }
try { Object.assign(prefs, JSON.parse(localStorage.getItem('flow') ?? '{}')) } catch {}
const keep = () => { try { localStorage.setItem('flow', JSON.stringify(prefs)) } catch {} }

/** Расстановка dagre: узлы [{ id, w, h }], линии [{ a, b, text }]. */
function arrange(nodes, edges, gap) {
  const g = new Graph({ multigraph: true })
  g.setGraph({ rankdir: 'LR', nodesep: 22, ranksep: 46, edgesep: 10, marginx: 24, marginy: 24, ...gap })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) g.setNode(n.id, { width: n.w, height: n.h })
  edges.forEach((e, i) => g.setEdge(e.a, e.b, { width: e.text ? Math.min(160, e.text.length * 6.4 + 12) : 0, height: e.text ? 18 : 0, labelpos: 'c', weight: 1 }, `e${i}`))
  layout(g)
  for (const n of nodes) { const p = g.node(n.id); n.x = p.x - n.w / 2; n.y = p.y - n.h / 2 }
  edges.forEach((e, i) => { const p = g.edge({ v: e.a, w: e.b, name: `e${i}` }); e.points = p.points; e.at = p.x === undefined ? null : { x: p.x, y: p.y } })
}
/** Точка, где луч из центра карточки к цели выходит за её край. */
const border = (n, to) => {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2, dx = to.x - cx, dy = to.y - cy
  const k = Math.min(dx ? (n.w / 2) / Math.abs(dx) : Infinity, dy ? (n.h / 2) / Math.abs(dy) : Infinity, 1)
  return { x: cx + dx * k, y: cy + dy * k }
}
const mid = (n) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 })
/** Линия, когда карточки стоят не там, где их поставил dagre: из бока в бок, а если они друг над другом, то дугой. */
function straight(a, b, shift) {
  const right = b.x - (a.x + a.w) > 24, left = a.x - (b.x + b.w) > 24
  if (right || left) {
    const p = { x: right ? a.x + a.w : a.x, y: a.y + a.h / 2 + shift / 4 }, q = { x: right ? b.x : b.x + b.w, y: b.y + b.h / 2 + shift / 4 }
    const m = (p.x + q.x) / 2
    return [p, { x: (p.x + m) / 2, y: p.y }, { x: (m + q.x) / 2, y: q.y }, q]
  }
  const p = mid(a), q = mid(b), len = Math.hypot(q.x - p.x, q.y - p.y) || 1
  const c = { x: (p.x + q.x) / 2 - ((q.y - p.y) / len) * shift, y: (p.y + q.y) / 2 + ((q.x - p.x) / len) * shift }
  return [border(a, c), c, border(b, c)]
}
function curve(p) {
  let d = `M${p[0].x},${p[0].y}`
  for (let i = 1; i < p.length - 1; i++) {
    const end = i === p.length - 2 ? p[i + 1] : { x: (p[i].x + p[i + 1].x) / 2, y: (p[i].y + p[i + 1].y) / 2 }
    d += ` Q${p[i].x},${p[i].y} ${end.x},${end.y}`
  }
  return p.length === 2 ? `${d} L${p[1].x},${p[1].y}` : d
}

export async function flowPage(kit, path) {
  const { startTheme, mapSwitch, mapFilter, copyText, S, h, ic, api, act, act2, ask, combo, menu, iconBtn, openDialog, shell, toast, plural, full, url, refresh, linkDialog } = kit
  const D = await api('GET', '/map')
  const can = S.me.canVote
  const by = new Map(S.list.filter((s) => /^\d/.test(s.id)).map((s) => [s.id, s]))
  const groups = new Map(D.groups.map((g) => [String(g.id), g]))
  const home = new Map(D.groups.flatMap((g) => g.screens.map((id) => [id, g])))
  const free = [...by.keys()].filter((id) => !home.has(id))
  if (free.length) groups.set(NONE, { id: NONE, title: 'Без группы', parent_id: null, x: null, y: null, screens: free })
  const kidsOf = (g) => D.groups.filter((x) => x.parent_id === g.id)
  const inside = (g) => [g, ...kidsOf(g)].flatMap((x) => x.screens)
  const topOf = (id) => { const g = home.get(id); return !g ? groups.get(NONE) : g.parent_id ? groups.get(String(g.parent_id)) : g }
  const links = D.links.filter((l) => by.has(l.from))

  // адрес: /flow, /flow/all, /flow/g-3, /flow/g-none, /flow/s-24
  let part = path.slice(6), focus = null, picked = null
  if (part.startsWith('p-')) {
    // ссылка с выбором: экраны и группы через запятую, 32,45,g3. Открываем там, где видно всё выбранное
    const items = decodeURIComponent(part.slice(2)).split(',').filter((x) => by.has(x) || groups.has(x.replace(/^g/, '')))
    if (!items.length) throw new Error('Выбранных экранов и групп больше нет')
    const gs = items.filter((x) => !by.has(x)).map((x) => groups.get(x.slice(1))), ids = items.filter((x) => by.has(x))
    const homes = new Set([...ids.map((id) => home.get(id) ?? groups.get(NONE)), ...gs.map((g) => (g.parent_id ? groups.get(String(g.parent_id)) : null))])
    const one = homes.size === 1 && [...homes][0]
    part = !ids.length && one === null ? '' : one ? `g-${one.id}` : 'all'
    picked = part === 'all' ? [...new Set([...ids, ...gs.flatMap(inside)])] : items
  }
  if (part.startsWith('s-')) {
    focus = decodeURIComponent(part.slice(2))
    if (!by.has(focus)) throw new Error(`Экрана №${focus} нет`)
    part = `g-${home.get(focus)?.id ?? NONE}`
  }
  const open = part.startsWith('g-') ? groups.get(part.slice(2)) : null
  if (part.startsWith('g-') && !open) throw new Error('Этой группы больше нет')
  const all = part === 'all'
  const key = open ? `g-${open.id}` : all ? 'all' : 'top'
  const st = kept.get(key) ?? { sel: new Set(), view: null }
  kept.set(key, st)
  if (focus && lastFocus !== location.hash) { st.sel = new Set([focus]); st.view = null }
  if (picked && lastFocus !== location.hash) { st.sel = new Set(picked); st.view = null }
  lastFocus = focus || picked ? location.hash : ''
  const gurl = (g) => `#/flow/g-${g.id}`
  const go = (href) => { location.hash = href }
  const save = async (ops, text) => { const r = await api('POST', '/map', { ops }); toast(text); await refresh(); return r }

  // ---------- карточки ----------
  let fits = null
  const fit1 = (ids) => (fits ? ids.filter((id) => fits.has(id)).length : ids.length)
  const shot = (id) => { const s = by.get(id), sha = s?.phone_sha ?? s?.tablet_sha; return sha ? h('img', { src: `/files/${sha}`, alt: '', loading: 'lazy', draggable: 'false' }) : h('span', { cls: 'nop' }, ic('image')) }
  const agreed = (ids) => ids.filter((id) => ['accepted', 'changing'].includes(by.get(id)?.state)).length
  const talksOf = (ids) => ids.reduce((n, id) => n + (by.get(id)?.talks ?? 0) - (by.get(id)?.talks_done ?? 0), 0)
  const missing = (ids) => links.filter((l) => !l.to && !l.no_screen && ids.includes(l.from))
  /** Значки того, что ждёт внимания: действия без экрана, вопросы ТЗ, открытые обсуждения. */
  const pills = (ids) => {
    const gaps = missing(ids).length, asks = ids.reduce((n, id) => n + (by.get(id)?.questions ?? 0), 0), talks = talksOf(ids)
    const p = (cls, icon, n, label, props) => n > 0 && h(props ? 'button' : 'span', { cls: `pill ${cls}`, title: `${label}: ${n}`, 'aria-label': `${label}: ${n}`, ...props }, ic(icon), String(n))
    return [p('gap', 'alert', gaps, 'Кнопок, у которых не указано, что открывается', { type: 'button', onclick: (e) => { e.preventDefault(); e.stopPropagation(); gapsDialog(ids) } }), p('', 'help', asks, 'Вопросов в ТЗ'), p('', 'talk', talks, 'Открытых обсуждений')].filter(Boolean)
  }
  const groupBody = (g) => {
    const ids = inside(g), marks = pills(ids), room = marks.length ? 3 : 4
    return [h('b', null, ic('folder'), h('span', { cls: 'cut' }, g.title)), h('small', { cls: fits ? 'fitn' : null }, fits ? `Подходит ${fit1(ids)} из ${ids.length}` : `${plural(ids.length, 'экран', 'экрана', 'экранов')} · согласовано ${agreed(ids)}`),
      h('span', { cls: 'th' }, (fits ? [...ids].sort((a, b) => fits.has(b) - fits.has(a)) : ids).slice(0, room).map(shot), ids.length > room && h('i', null, `+${ids.length - room}`), !ids.length && h('i', null, 'Пока пусто'), marks.length > 0 && h('span', { cls: 'pills' }, marks))]
  }
  const eye = (id) => iconBtn('eye', 'Посмотреть', (e) => { e.preventDefault(); look(id) }, { cls: 'icon eyeb', 'data-tip': null, title: 'Посмотреть, не уходя со схемы' })
  const screenBody = (id) => { const marks = pills([id]); return [shot(id), h('span', { cls: `grow${marks.length ? ' has' : ''}` }, h('b', null, full(by.get(id))), marks.length > 0 && h('span', { cls: 'pills' }, marks))] }

  // ---------- что рисуем ----------
  const nodes = [], edges = [], boxes = []
  let pinned = false
  if (all) {
    const list = [...groups.values()].filter((g) => !g.parent_id && inside(g).length)
    const inner = list.map((g) => {
      const ids = inside(g), ns = ids.map((id) => ({ id, w: SCREEN[0], h: SCREEN[1], kind: 'screen' }))
      const es = links.filter((l) => l.to && ids.includes(l.from) && ids.includes(l.to)).map((l) => ({ a: l.from, b: l.to, links: [l] }))
      arrange(ns, es, { nodesep: 12, ranksep: 34 })
      return { id: `g${g.id}`, g, ns, es, w: Math.max(...ns.map((n) => n.x + n.w)) + 24, h: Math.max(...ns.map((n) => n.y + n.h)) + 24 }
    })
    // коробки групп ставим рядами, чтобы всё полотно было близко к форме экрана
    const width = Math.max(...inner.map((b) => b.w), Math.sqrt(inner.reduce((n, b) => n + (b.w + 50) * (b.h + 60), 0) * 1.7))
    let x = 24, y = 34, row = 0
    for (const b of inner) {
      if (x > 24 && x + b.w > width) { x = 24; y += row + 60; row = 0 }
      boxes.push({ title: b.g.title, href: gurl(b.g), x, y, w: b.w, h: b.h })
      for (const n of b.ns) { n.x += x; n.y += y; nodes.push(n) }
      for (const e of b.es) { e.points = e.points.map((p) => ({ x: p.x + x, y: p.y + y })); edges.push(e) }
      x += b.w + 50; row = Math.max(row, b.h)
    }
    for (const l of links) if (l.to && topOf(l.from) !== topOf(l.to)) edges.push({ a: l.from, b: l.to, links: [l], quiet: true })
  } else {
    const cards = open ? kidsOf(open) : [...groups.values()].filter((g) => !g.parent_id)
    for (const g of cards) nodes.push({ id: `g${g.id}`, g, w: GROUP[0], h: GROUP[1], kind: 'group', px: g.x, py: g.y })
    for (const id of open?.screens ?? []) nodes.push({ id, w: SCREEN[0], h: SCREEN[1], kind: 'screen', px: D.places[id]?.[0] ?? null, py: D.places[id]?.[1] ?? null })
    // к какой карточке этого полотна относится экран
    const spot = (id, side) => {
      const g = home.get(id)
      if (!open) return `g${topOf(id).id}`
      if (g === open || (!g && open.id === NONE)) return id
      if (g?.parent_id === open.id) return `g${g.id}`
      return `${side}${topOf(id).id}`
    }
    const found = new Map()
    for (const l of links) {
      if (!l.to) continue
      const a = spot(l.from, '<'), b = spot(l.to, '>')
      if (a === b || (/^[<>]/.test(a) && /^[<>]/.test(b))) continue
      const k = `${a}|${b}`
      if (!found.has(k)) found.set(k, { a, b, links: [] })
      found.get(k).links.push(l)
    }
    edges.push(...found.values())
    for (const e of edges) {
      if (open) e.text = e.links.length > 1 ? plural(e.links.length, 'действие', 'действия', 'действий') : e.links[0].action.replace(/^[⋯+]\s*→\s*/, '').replace(/^(.{26}).{3,}$/, '$1…')
      e.near = /^[<>]/.test(e.a) || /^[<>]/.test(e.b)
    }
    pinned = nodes.some((n) => n.px !== null)
    const near = [...new Set(edges.flatMap((e) => [e.a, e.b]).filter((k) => /^[<>]/.test(k)))].map((id) => ({ id, g: groups.get(id.slice(1)), w: NEAR[0], h: NEAR[1], kind: 'near' }))
    if (!pinned) arrange(nodes, edges.filter((e) => !e.near), open ? { nodesep: 18 } : { nodesep: 34 })
    else {
      const fixed = nodes.filter((n) => n.px !== null), rest = nodes.filter((n) => n.px === null)
      for (const n of fixed) { n.x = n.px; n.y = n.py }
      const left = Math.min(...fixed.map((n) => n.x)), under = Math.max(...fixed.map((n) => n.y + n.h)) + 40
      // новое, чему места ещё не выбрали, встаёт рядами снизу
      rest.forEach((n, i) => { n.x = left + (i % 5) * (n.w + 30); n.y = under + Math.floor(i / 5) * (GROUP[1] + 24) })
    }
    // соседние группы стоят снаружи рамки: слева те, откуда приходят, справа те, куда уходят
    const box = bounds(nodes), gap = 40 + Math.max(60, ...edges.filter((e) => e.near).map((e) => Math.min(170, (e.text?.length ?? 0) * 6.4 + 12)))
    for (const side of ['<', '>']) {
      const col = near.filter((n) => n.id[0] === side)
      for (const n of col) { const p = edges.filter((e) => e.a === n.id || e.b === n.id).map((e) => nodes.find((x) => x.id === (e.a === n.id ? e.b : e.a))).filter(Boolean); n.want = p.reduce((s, x) => s + x.y + x.h / 2, 0) / (p.length || 1) }
      col.sort((a, b) => a.want - b.want)
      let y = -Infinity
      for (const n of col) { n.y = Math.max(n.want - n.h / 2, y); y = n.y + n.h + 24; n.x = side === '<' ? box.x - n.w - gap : box.x + box.w + gap }
    }
    nodes.push(...near)
    if (open) boxes.push({ title: open.title, own: true })
  }
  const at = new Map(nodes.map((n) => [n.id, n]))
  st.sel = new Set([...st.sel].filter((id) => at.has(id)))
  function bounds(list) {
    if (!list.length) return { x: 0, y: 0, w: 400, h: 240 }
    const x = Math.min(...list.map((n) => n.x)), y = Math.min(...list.map((n) => n.y))
    return { x, y, w: Math.max(...list.map((n) => n.x + n.w)) - x, h: Math.max(...list.map((n) => n.y + n.h)) - y }
  }

  // ---------- окна ----------
  const groupOptions = (skip) => [...groups.values()].filter((g) => g.id !== NONE && g !== skip).map((g) => [String(g.id), g.parent_id ? `${groups.get(String(g.parent_id)).title} → ${g.title}` : g.title])
  function dialog(title, submit, onsubmit, ...body) {
    const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => { if (await onsubmit() !== false) d.close() }) }, h('h2', null, title), body,
      h('div', { cls: 'row dlgend' }, submit && h('button', { cls: 'btn pri', type: 'submit' }, submit), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, submit ? 'Отмена' : 'Закрыть'))))
    document.body.append(d); openDialog(d)
    return d
  }
  function groupDialog(g, screens = [], within = []) {
    const name = h('input', { required: true, maxLength: 60, value: g?.title ?? null, placeholder: 'Например «Возвраты»' })
    const tops = D.groups.filter((x) => !x.parent_id && x !== g)
    const nest = !within.length && (!g || !kidsOf(g).length) && tops.length > 0
    const parent = nest && combo([['', 'На общей схеме'], ...tops.map((x) => [String(x.id), `Внутри «${x.title}»`])], String((g ? g.parent_id : open && open.id !== NONE && !open.parent_id ? open.id : '') || ''), 'Где лежит')
    dialog(g ? 'Изменить группу' : 'Новая группа', g ? 'Сохранить' : 'Создать', async () => {
      const v = { title: name.value, ...(parent ? { parent_id: parent.value ? Number(parent.value) : null } : {}) }
      await save([g ? { op: 'set', group_id: g.id, ...v } : { op: 'add', ...v, screens, groups: within.map((x) => x.id) }], g ? 'Группа изменена' : 'Группа создана')
      st.sel.clear()
    }, h('label', { cls: 'f' }, h('span', null, 'Название'), name), nest && h('div', { cls: 'f' }, h('span', null, 'Где лежит'), parent.el),
    screens.length + within.length > 0 && h('p', { cls: 'mute small' }, `В неё перейдут: ${[...within.map((x) => `«${x.title}»`), ...screens.map((id) => `№${id}`)].join(', ')}`), h('p', { cls: 'mute small' }, 'ТЗ, голоса и разделы карты от этого не меняются.'))
    name.focus()
  }
  function moveDialog(ids) {
    const to = combo([...groupOptions(open), [NONE, 'Без группы']], String(groupOptions(open)[0]?.[0] ?? NONE), 'Группа')
    dialog(ids.length > 1 ? `Перенести ${plural(ids.length, 'экран', 'экрана', 'экранов')}` : `Перенести №${ids[0]}`, 'Перенести', async () => {
      await save([{ op: 'move', screens: ids, group_id: to.value === NONE ? null : Number(to.value) }], 'Перенесено')
      st.sel.clear()
    }, h('div', { cls: 'f' }, h('span', null, 'В какую группу'), to.el), can && h('button', { type: 'button', cls: 'link', onclick: (e) => { e.target.closest('dialog').close(); groupDialog(null, ids) } }, 'Создать новую группу'))
  }
  function addDialog(g) {
    const boxes = [...by.values()].filter((s) => home.get(s.id) !== g).map((s) => ({ s, el: h('input', { type: 'checkbox', value: s.id }) }))
    const rows = boxes.map(({ s, el }) => h('label', { cls: 'pickrow' }, el, h('span', { cls: 'grow' }, full(s)), h('small', { cls: 'mute' }, home.get(s.id)?.title ?? 'Без группы')))
    const find = h('input', { type: 'search', placeholder: 'Найти экран', 'aria-label': 'Найти экран', oninput: () => { const q = low(find.value.trim()); rows.forEach((r, i) => (r.hidden = !low(full(boxes[i].s)).includes(q))) } })
    dialog(`Добавить в «${g.title}»`, 'Добавить', async () => {
      const ids = boxes.filter((b) => b.el.checked).map((b) => b.s.id)
      if (!ids.length) { toast('Отметьте экраны'); return false }
      await save([{ op: 'move', screens: ids, group_id: g.id }], 'Экраны добавлены')
    }, find, h('div', { cls: 'picklist' }, rows), h('p', { cls: 'mute small' }, 'Экран входит в одну группу, из прежней он уйдёт.'))
  }
  /** Переходы одной линии: посмотреть, исправить, добавить ещё. */
  function linksDialog(title, list) {
    const row = (l) => h('li', null, h('a', { href: url(l.from) }, full(by.get(l.from))), h('p', null, ic('right'), `«${l.action}»`), h('a', { href: url(l.to) }, full(by.get(l.to))), l.note && h('small', { cls: 'mute' }, l.note),
      can && h('button', { type: 'button', cls: 'link small', onclick: () => { d.close(); editLink(l) } }, 'Изменить'))
    const d = dialog(title, null, () => {}, h('ul', { cls: 'fllinks' }, list.map(row)))
    d.addEventListener('click', (e) => { if (e.target.closest('a')) d.close() })
  }
  const editLink = (l) => linkDialog(by.get(l.from), { link_id: l.link_id, action: l.action, note: l.note, screen: l.to ? { id: l.to } : null })
  /** Концы связи: экран или группа. У группы экран выбирают в окне. */
  function connect(a, b) {
    const pick = (x, label) => {
      if (by.has(x)) return { get id() { return x }, el: h('p', { cls: 'dirone' }, full(by.get(x))) }
      const ids = inside(groups.get(x.replace(/^[g<>]/, '')) ?? { id: -1, screens: [] })
      const c = combo([['', 'Выберите экран'], ...ids.map((id) => [id, full(by.get(id))])], '', label)
      return { get id() { return c.value }, el: c.el }
    }
    const action = h('input', { required: true, maxLength: 200, placeholder: 'Как на кнопке, например «Резерв в магазине»' }), note = h('input', { maxLength: 200, placeholder: 'Необязательно' })
    let from = pick(a, 'Откуда'), to = pick(b, 'Куда')
    const ends = h('div'), draw = () => ends.replaceChildren(h('div', { cls: 'f' }, h('span', null, 'Откуда'), from.el), h('div', { cls: 'f' }, h('span', null, 'Куда'), to.el))
    draw()
    dialog('Соединить экраны', 'Соединить', async () => {
      if (!from.id || !to.id) { toast('Выберите оба экрана'); return false }
      await api('POST', '/flow', { ops: [{ op: 'add', from: from.id, to: to.id, action: action.value, note: note.value }] })
      st.sel.clear(); toast('Связь добавлена'); await refresh()
    }, ends, h('button', { type: 'button', cls: 'link', onclick: () => { [from, to] = [to, from]; draw() } }, 'Поменять направление'),
    h('label', { cls: 'f' }, h('span', null, 'Действие'), action), h('label', { cls: 'f' }, h('span', null, 'Пояснение'), note), h('p', { cls: 'mute small' }, 'Связь появится и на страницах обоих экранов. ТЗ и голоса не изменятся.'))
    action.focus()
  }
  function screenDialog() {
    const name = h('input', { required: true, maxLength: 200, placeholder: 'Например «Возврат: выбор причины»' }), into = open && open.id !== NONE ? open : null
    dialog('Новый экран', 'Создать', async () => {
      const grp = by.get(into?.screens[0])?.group ?? into?.title ?? 'Без раздела'
      const r = await api('POST', '/screens', { title: name.value, group: grp, spec: { ask: ['Что должно быть на экране?'] }, why: 'Пустой экран создан со схемы' })
      if (into) await api('POST', '/map', { ops: [{ op: 'move', screens: [r.id], group_id: into.id }] })
      toast(`Создан экран №${r.id}`, ['Открыть', () => go(url(r.id))]); await refresh()
    }, h('label', { cls: 'f' }, h('span', null, 'Название экрана'), name), h('p', { cls: 'mute small' }, `Он получит следующий номер${into ? ` и встанет в группу «${into.title}»` : ''}. ТЗ будет пустым, с одним вопросом, поэтому случайно согласовать его нельзя.`))
    name.focus()
  }
  const keysDialog = () => dialog('Управление схемой', null, () => {}, h('dl', { cls: 'keys' }, [
    ['V', 'Выбор: нажать, выделить, двигать карточки'], ['H', 'Рука: двигать полотно. Можно просто держать пробел'], can && ['L', 'Связь: провести от одной карточки к другой'], ['M', 'Рамка: выделить несколько карточек'], ['Shift + нажатие', 'Добавить карточку к выделению'],
    can && ['Стрелки', 'Сдвинуть выделенное, с Shift дальше'], can && ['G', 'Новая группа из выделенного'], ['Пробел', 'Посмотреть выделенный экран'], ['F', 'Показать всё'], ['+ и −', 'Масштаб, ещё колесо мыши'], can && ['Ctrl + Z', 'Отменить, с Shift вернуть'], ['Esc', 'Снять выделение'],
  ].filter(Boolean).flatMap(([k, t]) => [h('dt', null, k), h('dd', null, t)])))

  /** Промт для своего агента: что выбрано на схеме, как экраны связаны, что обсудить, и ссылка с тем же выбором. */
  function agentDialog(ids) {
    const picks = ids.map((id) => (by.has(id) ? { id } : { g: groups.get(id.slice(1)) }))
    const screens = [...new Set(picks.flatMap((x) => (x.g ? inside(x.g) : [x.id])))]
    if (!screens.length) return toast('В группе пока нет экранов')
    const href = `${location.origin}/#/flow/p-${ids.map(encodeURIComponent).join(',')}`
    const between = links.filter((l) => l.to && screens.includes(l.from) && screens.includes(l.to))
    const state = { accepted: 'согласован', changing: 'согласован, есть новое предложение', proposed: 'ждёт согласования', empty: 'нет ТЗ' }
    const wish = h('textarea', { maxLength: 2000, rows: 3, placeholder: 'Например: как передать резерв курьеру' }), out = h('pre', { cls: 'prompt', tabIndex: 0 })
    const line = (id) => { const s = by.get(id), n = [s.skip ? 'решили не делать' : state[s.state === 'proposed' && !s.has_spec ? 'empty' : s.state], s.questions > 0 && `вопросов: ${s.questions}`, s.talks > s.talks_done && `открытых веток: ${s.talks - s.talks_done}`].filter(Boolean); return `- ${full(s)} (${n.join(', ')})` }
    const text = () => [
      screens.length > 1 ? 'Обсудим вместе связанные экраны. ТЗ лежат на платформе Vistegra, она подключена к тебе как MCP.' : 'Обсудим экран. ТЗ лежит на платформе Vistegra, она подключена к тебе как MCP.',
      '', `Что обсудить: ${wish.value.trim() || (screens.length > 1 ? 'сходятся ли ТЗ этих экранов между собой и чего в них не хватает.' : 'чего не хватает в ТЗ и сходится ли оно с соседними экранами.')}`,
      '', ...picks.filter((x) => x.g).map((x) => `Группа «${x.g.title}»${x.g.id === NONE ? '' : `, group_id ${x.g.id}`}`), `Экраны (${screens.length}):`, ...screens.map(line),
      ...(between.length ? ['', 'Переходы между ними:', ...between.map((l) => `- №${l.from} → №${l.to}: «${l.action}»`)] : []),
      '', `На схеме: ${href}`, '', 'Как работать:',
      `1. Прочитай ${screens.length > 12 ? 'нужные из этих экранов' : 'каждый экран'} через get_screen вместе с комментариями. Соседние экраны: get_flow, поле around.`,
      '2. Сначала коротко скажи, что уже решено, где экраны расходятся и что открыто. Номер экрана называй всегда.',
      '3. Предложи решение и перечисли по экранам, какие пункты ТЗ меняются. Если меняется один экран, проверь остальные из списка.',
      '4. Задавай мне вопросы по одному. Чего нет в ТЗ, не додумывай.',
      `5. На платформу ничего не записывай, пока я прямо не попрошу.${can ? '' : ' ТЗ я не меняю: моё предложение можно записать только комментарием.'}`,
    ].join('\n')
    const draw = () => (out.textContent = text())
    wish.addEventListener('input', draw)
    draw()
    const d = dialog('Обсудить с агентом', 'Скопировать промт', () => copyText(text(), 'Промт скопирован'), h('p', { cls: 'mute small' }, `Выбрано: ${plural(screens.length, 'экран', 'экрана', 'экранов')}. Вставьте промт в чат со своим агентом.`),
      h('label', { cls: 'f' }, h('span', null, 'Что обсудить'), wish), out, h('button', { type: 'button', cls: 'link', onclick: () => copyText(href, 'Ссылка скопирована') }, 'Скопировать только ссылку на выбранное'))
    wish.focus()
    return d
  }
  /** Действия, у которых не указан экран: создать пустой, выбрать готовый или отметить, что экран не нужен. */
  function gapsDialog(ids) {
    const next = () => { again = ids }
    const row = (l) => h('li', null, h('p', { cls: 'gapname' }, h('b', null, l.action), h('span', { cls: 'mute' }, 'Кнопка на экране ', h('a', { href: url(l.from) }, `«${by.get(l.from).title}»`))), l.note && h('small', { cls: 'mute' }, l.note),
      can && h('div', { cls: 'row' }, h('button', { type: 'button', cls: 'btn sm', onclick: () => { d.close(); stubDialog(l, next) } }, ic('plus'), 'Создать экран'),
        h('button', { type: 'button', cls: 'btn sm', onclick: () => { d.close(); editLink(l) } }, 'Указать готовый'),
        h('button', { type: 'button', cls: 'btn sm', onclick: act(async () => { await api('POST', '/flow', { ops: [{ op: 'set', link_id: l.link_id, no_screen: true }] }); d.close(); next(); toast(`«${l.action}»: экран не нужен`, ['Вернуть', act2(async () => { await api('POST', '/flow', { ops: [{ op: 'set', link_id: l.link_id, no_screen: false }] }); await refresh() })]); await refresh() }) }, 'Экран не нужен')))
    const d = dialog('Куда ведут эти кнопки?', null, () => {}, h('p', { cls: 'mute small' }, 'Кнопки есть в прототипе или ТЗ, но не указано, что после них открывается. Если это только сообщение или вопрос «Да или нет», отдельный экран не нужен.'), h('ul', { cls: 'fllinks' }, missing(ids).map(row)))
    d.addEventListener('click', (e) => { if (e.target.closest('a')) d.close() })
  }
  const noNeed = async (l) => { await api('POST', '/flow', { ops: [{ op: 'set', link_id: l.link_id, no_screen: true }] }); toast(`«${l.action}»: экран не нужен`, ['Вернуть', act2(async () => { await api('POST', '/flow', { ops: [{ op: 'set', link_id: l.link_id, no_screen: false }] }); await refresh() })]); await refresh() }
  /** Все способы решить пробел в одном месте. */
  const fixMenu = (l) => menu(h('button', { type: 'button', cls: 'btn sm' }, 'Решить', ic('down')), [can && ['plus', 'Создать новый экран', () => stubDialog(l, () => {})], can && ['link', 'Указать готовый экран', () => editLink(l)], can && ['ban', 'Экран не нужен', act2(() => noNeed(l))], can && '-', ['talk', 'Обсудить', () => startTheme([l.from], { text: `Что откроется после «${l.action}»?` })]])
  /** Пробел, который заметил человек: не хватает экрана или что-то неясно. */
  function lackDialog(id = only1()) {
    const ids = open ? inside(open) : [...by.keys()], rest = [...by.keys()].filter((x) => !ids.includes(x))
    const where = combo([['', 'Выберите экран'], ...[...ids, ...rest].map((x) => [x, full(by.get(x))])], id ?? '', 'На каком экране')
    const action = h('input', { maxLength: 200, placeholder: 'Как на кнопке, например «Напомнить»' }), note = h('input', { maxLength: 200, placeholder: 'Необязательно, например «выбор даты и времени»' }), text = h('textarea', { rows: 3, maxLength: 10000, placeholder: 'Что неясно или не сходится' })
    const a = h('div', null, h('label', { cls: 'f' }, h('span', null, 'После какой кнопки или действия'), action), h('label', { cls: 'f' }, h('span', null, 'Что должно открыться'), note), h('p', { cls: 'mute small' }, 'Пробел станет жёлтым на схеме. Экран потом можно создать или указать готовый через «Решить».')), b = h('div', null, h('label', { cls: 'f' }, h('span', null, 'Вопрос'), text), h('p', { cls: 'mute small' }, 'Вопрос появится в обсуждении этого экрана.'))
    let kind = can ? 'screen' : 'ask'
    const seg = can && h('div', { cls: 'seg', role: 'group', 'aria-label': 'Чего не хватает' }, [['screen', 'Нужен экран'], ['ask', 'Есть вопрос']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === kind), onclick: (e) => { kind = k; for (const x of seg.children) x.setAttribute('aria-pressed', String(x === e.currentTarget)); draw() } }, t)))
    const draw = () => { a.hidden = kind !== 'screen'; b.hidden = !a.hidden; action.required = !a.hidden; text.required = a.hidden }
    draw()
    dialog('Чего не хватает?', 'Добавить', async () => {
      if (!where.value) { toast('Выберите экран'); return false }
      if (kind === 'screen') await api('POST', '/flow', { ops: [{ op: 'add', from: where.value, to: null, action: action.value, note: note.value }] })
      else await api('POST', `/screens/${encodeURIComponent(where.value)}/notes`, { text: text.value })
      toast(kind === 'screen' ? 'Пробел отмечен на схеме' : 'Вопрос добавлен в обсуждение', ['Открыть экран', () => go(url(where.value) + (kind === 'screen' ? '/links' : '/talk'))]); await refresh()
    }, seg, h('div', { cls: 'f' }, h('span', null, 'На каком экране'), where.el), a, b)
    ;(kind === 'screen' ? action : text).focus()
  }
  const only1 = () => { const x = [...st.sel].filter((k) => by.has(k)); return x.length === 1 ? x[0] : undefined }
  const pickedScreens = () => [...new Set([...st.sel].flatMap((k) => (by.has(k) ? [k] : inside(groups.get(k.slice(1))))))]
  function together() {
    const ids = pickedScreens()
    if (!ids.length) return toast('Сначала выделите экраны или группы')
    if (ids.length > 20) return toast('В одной теме не больше 20 экранов: выделите меньше')
    startTheme(ids)
  }
  function stubDialog(l, next) {
    const name = h('input', { required: true, maxLength: 200, value: l.action })
    dialog('Создать пустой экран', 'Создать', async () => {
      const r = await api('POST', '/map/stub', { link_id: l.link_id, title: name.value })
      next(); toast(`Создан экран №${r.id}`, ['Открыть', () => go(url(r.id))]); await refresh()
    }, h('label', { cls: 'f' }, h('span', null, 'Название экрана'), name), h('p', { cls: 'mute small' }, `Он получит следующий номер, встанет в эту же группу и соединится с экраном «${by.get(l.from).title}». ТЗ будет пустым, с вопросом «Что должно быть на экране?», поэтому согласовать его раньше времени не получится.`))
    name.select()
  }
  /** Просмотр экрана поверх схемы. По связям внутри можно пройти дальше, не закрывая окно. */
  function look(id) {
    const box = h('div', { cls: 'lookin' }), trail = []
    const d = h('dialog', { cls: 'look', 'aria-label': 'Просмотр экрана', onclose: () => d.remove() }, box)
    const show = act2(async () => {
      const at = id, s = await api('GET', `/screens/${encodeURIComponent(id)}`)
      if (at !== id) return
      const ed = s.proposal ?? s.actual, info = by.get(id), src = ed?.phone_sha ?? ed?.tablet_sha
      const list = (title, xs) => xs?.length > 0 && [h('h3', null, title), h('ul', { cls: 'plain' }, xs.map((x) => h('li', null, x)))]
      const move = (x) => { trail.push(id); id = x; show() }
      const side = (title, ls) => ls.length > 0 && [h('h3', null, title), h('div', { cls: 'hops' }, ls.map((l) => (l.screen ? h('button', { type: 'button', onclick: () => move(l.screen.id) }, h('b', null, full(l.screen)), h('small', null, l.action)) : h('span', { cls: 'nohop' }, h('b', null, l.action), h('small', null, l.no_screen ? 'Экран не нужен' : 'Экран не указан')))))]
      const state = ed?.skip ? 'Решено не делать' : !info.has_spec ? 'Нет ТЗ' : { accepted: 'Согласован', changing: 'Согласован, есть новое предложение', proposed: 'Ждёт согласования', empty: 'Нет ТЗ' }[info.state]
      box.replaceChildren(h('div', { cls: 'lookpic' }, src ? h('img', { src: `/files/${src}`, alt: `Снимок экрана ${full(s)}` }) : h('span', { cls: 'nop' }, ic('image'), 'Снимка нет')),
        h('div', { cls: 'looktx' }, h('h2', null, full(s)), h('p', { cls: 'mute small' }, [state, home.get(id)?.title].filter(Boolean).join(' · ')),
          h('div', { cls: 'row lookact' }, h('a', { cls: 'btn sm pri', href: url(id), onclick: () => d.close() }, 'Открыть экран'), s.walk && h('a', { cls: 'btn sm', href: s.walk, target: '_blank', rel: 'noopener' }, ic('proto'), 'В прототипе'), trail.length > 0 && h('button', { type: 'button', cls: 'btn sm', onclick: () => { id = trail.pop(); show() } }, ic('left'), 'Назад')),
          ed?.spec.goal && h('p', null, ed.spec.goal), side('Откуда', s.links.from), side('Куда', s.links.to), list('Решить', ed?.spec.ask), list('Что на экране', ed?.spec.screen), list('Правила', ed?.spec.rules)))
      d.scrollTo(0, 0); box.querySelector('.looktx').scrollTo(0, 0)
    })
    openDialog(d)
    show()
  }
  const dropGroup = (g) => act2(async () => {
    const up = g.parent_id && groups.get(String(g.parent_id))
    if (!(await ask(`Удалить группу «${g.title}»?`, up ? `Её экраны перейдут в «${up.title}». Экраны и связи не удаляются.` : 'Её экраны окажутся в «Без группы». Экраны и связи не удаляются.', { label: 'Удалить', danger: true }))) return
    await api('POST', '/map', { ops: [{ op: 'delete', group_id: g.id }] })
    toast('Группа удалена')
    kept.delete(`g-${g.id}`)
    if (open === g) go(up ? gurl(up) : '#/flow')
    await refresh()
  })
  // ---------- отмена ----------
  const undoBtn = iconBtn('undo', 'Отменить', () => step(false), { cls: 'icon' }), redoBtn = iconBtn('undo', 'Вернуть', () => step(true), { cls: 'icon redo' })
  const undoState = (x) => { for (const [b, t, k] of [[undoBtn, x.undo, 'Отменить'], [redoBtn, x.redo, 'Вернуть']]) { b.disabled = !t; const s = t ? `${k}: ${t.length > 60 ? `${t.slice(0, 59)}…` : t}` : `${k} нечего`; b.dataset.tip = s; b.setAttribute('aria-label', s) } }
  if (D.history) undoState(D.history)
  let stepping = false
  async function step(redo) {
    if (stepping) return
    stepping = true
    try {
      const r = await api('POST', '/map/undo', { redo })
      toast(r.done ? `${redo ? 'Возвращено' : 'Отменено'}: ${r.label}` : r.reason)
      await refresh()
    } catch (e) { toast(e.message) } finally { stepping = false }
  }
  /** Ctrl+Z, Ctrl+Shift+Z и Ctrl+Y в любой раскладке. В полях ввода работает обычная отмена текста. */
  const keys = (e) => {
    if (!undoBtn.isConnected) return removeEventListener('keydown', keys)
    if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.code !== 'KeyZ' && e.code !== 'KeyY') || document.querySelector('dialog[open],:popover-open,.cv.busy') || e.target.closest?.('input,textarea,select')) return
    e.preventDefault()
    if (!e.repeat) step(e.code === 'KeyY' || e.shiftKey)
  }
  const groupMenu = (g) => can && g.id !== NONE && menu(iconBtn('more', 'Действия', null, { 'aria-label': `Действия с группой «${g.title}»` }), [['edit', 'Название и место', () => groupDialog(g)], ['plus', 'Добавить экраны', () => addDialog(g)], '-', ['trash', 'Удалить группу', dropGroup(g), 'red']])

  // ---------- поиск ----------
  function finder() {
    const input = h('input', { type: 'search', placeholder: 'Найти экран или группу', 'aria-label': 'Найти экран или группу', autocomplete: 'off' })
    const list = h('div', { cls: 'combolist fres', hidden: true })
    let cur = 0, hits = []
    const draw = () => {
      const q = low(input.value.trim())
      hits = !q ? [] : [...[...groups.values()].filter((g) => low(g.title).includes(q)).map((g) => [g.title, 'группа', gurl(g)]), ...[...by.values()].filter((s) => low(full(s)).includes(q)).map((s) => [full(s), home.get(s.id)?.title ?? 'Без группы', `#/flow/s-${encodeURIComponent(s.id)}`])].slice(0, 40)
      cur = Math.max(0, Math.min(cur, hits.length - 1))
      list.hidden = !q
      list.replaceChildren(...(hits.length ? hits.map(([t, sub, href], i) => h('button', { type: 'button', cls: i === cur ? 'cur' : '', onclick: () => go(href) }, h('span', { cls: 'grow' }, t), h('small', { cls: 'mute' }, sub))) : [h('p', { cls: 'mute small' }, 'Ничего не нашли')]))
      list.children[cur]?.scrollIntoView({ block: 'nearest' })
    }
    input.addEventListener('input', () => { cur = 0; draw() })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { cur += e.key === 'ArrowDown' ? 1 : -1; draw() } else if (e.key === 'Enter' && hits[cur]) go(hits[cur][2]); else if (e.key === 'Escape') { input.value = ''; draw() } else return
      e.preventDefault()
    })
    const box = h('div', { cls: 'ffind' }, input, list)
    box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) list.hidden = true })
    input.addEventListener('focus', draw)
    return box
  }

  // ---------- полупрозрачное окно поверх схемы ----------
  /** Что открыто рядом: { id } экран или { theme } общая тема. Живёт в st.peek, поэтому переживает обновление страницы. */
  let peekShow = () => {}
  const samePeek = (x) => !!st.peek && st.peek.id === x.id && st.peek.theme === x.theme
  const peekRow = (x, ...kids) => h('button', { type: 'button', cls: 'ln', 'data-peek': x.theme ? `t${x.theme}` : x.id, 'aria-pressed': String(samePeek(x)), onclick: () => peekShow(samePeek(x) ? null : x) }, kids)
  const cutTo = (t, n) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t)
  async function peekBody(x) {
    if (x.theme) {
      const t = await api('GET', `/themes/${x.theme}`), last = t.notes.filter((n) => n.text).at(-1)
      return { title: t.title, screens: t.screens.map((s) => s.id), href: `#/t/${t.id}`, go: 'Открыть тему', kids: [
        h('div', { cls: 'pkpics' }, t.screens.map((s) => h('button', { type: 'button', 'aria-label': full(s), title: full(s), onclick: () => peekShow({ id: s.id }) }, shot(s.id), h('small', null, /^\d/.test(s.id) ? `№${s.id}` : s.title)))),
        t.decision ? [h('h3', null, 'Решение'), h('p', null, cutTo(t.decision.text, 200))] : last && [h('h3', null, 'Последнее сообщение'), h('p', null, cutTo(last.text, 200))]] }
    }
    const s = await api('GET', `/screens/${encodeURIComponent(x.id)}`), ed = s.proposal ?? s.actual, src = ed?.phone_sha ?? ed?.tablet_sha
    const talks = s.notes.filter((n) => !n.parent_id && !n.resolved_at && !n.issue && (n.text || n.files.length)), asks = ed?.spec.ask ?? [], themes = s.themes.filter((t) => t.state !== 'closed'), polls = s.polls.filter((p) => !p.closed_at)
    const some = (title, list, row) => list.length > 0 && [h('h3', null, title), h('ul', null, list.slice(0, 4).map((v) => h('li', null, row(v)))), list.length > 4 && h('p', { cls: 'mute small' }, `и ещё ${list.length - 4}`)]
    return { title: full(s), screens: [s.id], href: `${url(s.id)}${talks.length || polls.length ? '/talk' : asks.length ? '/spec-ask' : ''}`, go: talks.length || polls.length ? 'Открыть обсуждение' : asks.length ? 'Ответить на вопросы' : 'Открыть экран', more: s.id, kids: [
      src ? h('button', { type: 'button', cls: 'pkpic', 'aria-label': 'Показать крупно', onclick: () => look(s.id) }, h('img', { src: `/files/${src}`, alt: `Снимок экрана ${full(s)}`, draggable: 'false' })) : h('p', { cls: 'mute small' }, 'Снимка пока нет'),
      some('Вопросы в ТЗ', asks, (v) => cutTo(v, 160)), some('Обсуждают', talks, (n) => cutTo(n.text || 'Приложен файл', 160)), some('Опросы', polls, (v) => cutTo(v.question, 160)),
      some('Общие темы', themes, (t) => h('button', { type: 'button', cls: 'link', onclick: () => peekShow({ theme: t.id }) }, t.title))] }
  }

  // ---------- полотно ----------
  function board() {
    const lines = svg('g'), world = h('div', { cls: 'wd' }), cv = h('div', { cls: 'cv', 'aria-label': 'Схема экранов', role: 'group' })
    const mark = (id, color) => svg('marker', { id, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto' }, svg('path', { d: 'M0,0L8,4L0,8z', fill: color }))
    const wires = svg('svg', { 'aria-hidden': 'true' }, svg('defs', {}, mark('fa', '#9aa8bd'), mark('fb', '#0052ff')), lines)
    const labels = h('div'), frames = h('div'), bar = h('div', { cls: 'fsel', hidden: true }), pct = h('button', { type: 'button', cls: 'pct', 'aria-label': 'Показать в натуральную величину', onclick: () => zoomAt(1, cv.clientWidth / 2, cv.clientHeight / 2) })
    let v = st.view ?? { x: 0, y: 0, k: 1 }
    const paint = () => { world.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.k})`; cv.style.backgroundPosition = `${v.x}px ${v.y}px`; pct.textContent = `${Math.round(v.k * 100)}%`; world.style.setProperty('--z', Math.max(1, Math.min(3.4, 0.85 / v.k))); st.view = v; st.auto = false }
    const zoomAt = (k, x, y) => { k = Math.max(0.12, Math.min(2.5, k)); v = { k, x: x - ((x - v.x) * k) / v.k, y: y - ((y - v.y) * k) / v.k }; paint() }
    const zoomBy = (f) => zoomAt(v.k * f, cv.clientWidth / 2, cv.clientHeight / 2)
    const fit = (list = nodes, max = 1.1) => {
      const b = bounds(list.filter((n) => prefs.near || n.kind !== 'near')), W = cv.clientWidth, H = cv.clientHeight - tb.offsetHeight - 24
      const k = Math.min((W - 40) / b.w, (H - 50) / b.h, max)
      v = { k, x: (W - b.w * k) / 2 - b.x * k, y: 30 + (H - b.h * k) / 2 - b.y * k }
      paint()
      st.auto = true // сам человек масштаб не трогал: при изменениях показываем всё заново
    }
    const hot = (e) => st.sel.has(e.a) || st.sel.has(e.b)
    const pairs = Map.groupBy(edges, (e) => [e.a, e.b].sort().join('|'))
    const free = new Set()
    const route = (e) => {
      if (e.points && !free.has(e.a) && !free.has(e.b)) return e.points
      const same = pairs.get([e.a, e.b].sort().join('|'))
      const i = same.indexOf(e), shift = same.length > 1 ? (e.a < e.b ? 1 : -1) * (24 + i * 22) : 0
      return straight(at.get(e.a), at.get(e.b), shift)
    }
    const drawFrames = () => {
      for (const b of boxes) if (b.own) { const r = bounds(nodes.filter((n) => n.kind !== 'near')); Object.assign(b, { x: r.x - 18, y: r.y - 26, w: r.w + 36, h: r.h + 44 }) }
      frames.replaceChildren(...boxes.map((b) => { const el = h('div', { cls: 'gb' }, b.href ? h('a', { href: b.href }, b.title) : h('span', null, b.title)); Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` }); return el }))
    }
    const drawLines = () => {
      const list = edges.filter((e) => !e.quiet || hot(e)).sort((a, b) => hot(a) - hot(b)), tags = []
      lines.replaceChildren(...list.map((e) => {
        const on = hot(e), p = route(e)
        const text = open ? e.text : on ? (all ? e.links[0].action : String(e.links.length)) : null
        if (text) {
          // у соседней группы подпись стоит рядом с ней, иначе ляжет на карточки внутри рамки
          const end = e.near && p.length === 4 && (/^[<>]/.test(e.a) ? [p[0], 1] : [p[3], -1]), way = end && Math.sign(p[3].x - p[0].x)
          const c = end ? { x: end[0].x + way * end[1] * (Math.min(170, text.length * 6.4 + 12) / 2 + 16), y: end[0].y } : e.points === p && e.at ? e.at : p.length === 3 ? { x: (p[0].x + 2 * p[1].x + p[2].x) / 4, y: (p[0].y + 2 * p[1].y + p[2].y) / 4 } : p.length === 4 ? { x: (p[1].x + p[2].x) / 2, y: (p[1].y + p[2].y) / 2 } : p[Math.floor(p.length / 2)]
          const name = (id) => { const n = at.get(id); return n.kind === 'screen' ? `№${id}` : n.g.title }
          const t = h('button', { type: 'button', cls: `lb${on ? ' h' : ''}${open || all ? '' : ' n'}${e.near ? ' en' : ''}`, title: e.links.length === 1 ? e.links[0].action : null, 'aria-label': `${name(e.a)} → ${name(e.b)}: ${text}`, onclick: () => (e.links.length === 1 && can && !e.near ? editLink(e.links[0]) : linksDialog(`${name(e.a)} → ${name(e.b)}`, e.links)) }, text)
          t.style.left = `${c.x}px`; t.style.top = `${c.y}px`
          tags.push(t)
        }
        return svg('path', { d: curve(p), class: `${on ? 'on' : ''}${e.near ? ' en' : ''}`, 'stroke-dasharray': e.near ? '5 4' : null, 'marker-end': `url(#${on ? 'fb' : 'fa'})` })
      }))
      labels.replaceChildren(...tags)
    }
    const drawSel = () => {
      const near = new Set(edges.filter(hot).flatMap((e) => [e.a, e.b]))
      for (const n of nodes) { const on = st.sel.has(n.id); n.el.classList.toggle('on', on); n.el.classList.toggle('near', !on && near.has(n.id)); if (n.kind !== 'near') n.el.setAttribute('aria-pressed', String(on)) }
      cv.classList.toggle('some', st.sel.size > 0)
      drawLines()
      const ids = [...st.sel], one = ids.length === 1 && at.get(ids[0]), screens = ids.filter((id) => at.get(id).kind === 'screen')
      bar.hidden = !ids.length
      bar.replaceChildren(...(!ids.length ? [] : [h('b', { cls: 'cut' }, one ? (one.kind === 'group' ? one.g.title : full(by.get(one.id))) : `Выбрано: ${ids.length}`), h('button', { type: 'button', 'aria-label': 'Снять выделение', onclick: () => { st.sel.clear(); drawSel() } }, ic('x'))]))
      for (const t of tools) t()
    }
    const pick = (n, more) => {
      // на общей схеме смотрят пути одной группы. Несколько групп: Shift, рамка или «Выбирать несколько»
      if (st.sel.has(n.id)) st.sel.delete(n.id)
      else if (st.peek && !more && !st.more && n.kind === 'screen') return show({ id: n.id })
      else { if (!more && !st.more && (n.kind === 'group' || [...st.sel].some((id) => at.get(id).kind === 'group'))) st.sel.clear(); st.sel.add(n.id) }
      drawSel()
    }

    // ---------- инструменты ----------
    const tools = [], hot2 = new Map()
    const chosen = () => [...st.sel].map((id) => at.get(id))
    const only = (kind) => { const c = chosen(); return c.length > 0 && c.every((n) => n.kind === kind) ? c : [] }
    const movable = (n) => can && !all && n.kind !== 'near' && n.g?.id !== NONE && open?.id !== NONE
    /** Значок с подсказкой. off возвращает, чего не хватает: тогда значок серый и подсказка это говорит. */
    const tool = (icon, label, fn, { key, off, on, cls = '' } = {}) => {
      const run = () => { const why = off?.(); if (why) toast(why); else fn() }
      const b = iconBtn(icon, label, run, { cls: `icon ${cls}` })
      tools.push(() => {
        const why = off?.(), tip = why ? `${label}: ${why}` : key ? `${label} · ${key}` : label
        b.classList.toggle('off', !!why); b.setAttribute('aria-disabled', String(!!why))
        b.dataset.tip = tip; b.setAttribute('aria-label', tip)
        if (on) b.setAttribute('aria-pressed', String(!!on()))
      })
      if (key) hot2.set(key, run)
      return b
    }
    const setMode = (m) => () => { mode = m; cv.dataset.mode = m; for (const t of tools) t() }
    const flip = (k, after) => () => { prefs[k] = !prefs[k]; keep(); look2(); for (const t of tools) t(); after?.() }
    const look2 = () => { cv.classList.toggle('nolb', !prefs.labels); cv.classList.toggle('nonear', !prefs.near); cv.classList.toggle('issues', prefs.issues); cv.closest('.rw')?.classList.toggle('nopan', !prefs.panel) }
    const savePlaces = () => {
      // место запоминаем у всех карточек сразу: иначе остальные разойдутся при следующем открытии
      const spots = Object.fromEntries(nodes.filter((n) => n.kind !== 'near' && n.g?.id !== NONE).map((n) => [n.id, [Math.round(n.x), Math.round(n.y)]]))
      placed = true
      for (const t of tools) t()
      return api('POST', '/map/places', { group_id: open?.id ?? null, at: spots }).then(undoState).catch((x) => { toast(x.message); refresh() })
    }
    const shift = (list, fn) => { for (const n of list) { const [x, y] = fn(n); n.x = Math.round(x); n.y = Math.round(y); free.add(n.id); put(n) } drawFrames(); drawLines() }
    const line = (kind) => () => {
      const c = chosen().filter(movable), b = bounds(c)
      if (c.length < (kind[0] === 'd' ? 3 : 2)) return toast(kind[0] === 'd' ? 'Выделите хотя бы три карточки' : 'Выделите хотя бы две карточки')
      if (kind[0] === 'd') {
        const [p, z] = kind === 'dh' ? ['x', 'w'] : ['y', 'h'], sorted = [...c].sort((a, q) => a[p] - q[p])
        const room = b[z] - sorted.reduce((n, x) => n + x[z], 0), step = Math.max(12, room / (sorted.length - 1)), to = new Map()
        let pos = b[p]
        for (const n of sorted) { to.set(n, pos); pos += n[z] + step }
        shift(c, (n) => (p === 'x' ? [to.get(n), n.y] : [n.x, to.get(n)]))
      } else {
        shift(c, (n) => ({ al: [b.x, n.y], acx: [b.x + (b.w - n.w) / 2, n.y], at: [n.x, b.y], acy: [n.x, b.y + (b.h - n.h) / 2] })[kind])
        // легли друг на друга: раздвигаем вдоль ряда или столбика
        const [p, z] = kind === 'al' || kind === 'acx' ? ['y', 'h'] : ['x', 'w'], to = new Map()
        let end = -Infinity
        for (const n of [...c].sort((q, r) => q[p] - r[p])) { const x = Math.max(n[p], end); to.set(n, x); end = x + n[z] + 24 }
        shift(c, (n) => (p === 'x' ? [to.get(n), n.y] : [n.x, to.get(n)]))
      }
      savePlaces()
    }
    const unlink = act2(async () => {
      const ids = chosen().flatMap((n) => (n.kind === 'group' ? inside(n.g) : [n.id])), list = between()
      if (!(await ask('Убрать связи?', `${list.slice(0, 6).map((l) => `№${l.from} → №${l.to} «${l.action}»`).join('; ')}${list.length > 6 ? ` и ещё ${list.length - 6}` : ''}. Сами экраны и ТЗ останутся.`, { label: `Убрать: ${list.length}`, danger: true })) || !ids.length) return
      await api('POST', '/flow', { ops: list.map((l) => ({ op: 'delete', link_id: l.link_id })) })
      toast('Связи убраны', ['Отменить', () => step(false)]); await refresh()
    })
    const between = () => {
      const c = chosen(), of = (id) => c.findIndex((n) => (n.kind === 'group' ? inside(n.g).includes(id) : n.id === id))
      return c.length < 2 ? [] : links.filter((l) => { if (!l.to) return false; const a = of(l.from), b = of(l.to); return a >= 0 && b >= 0 && a !== b })
    }
    const reset = act2(async () => {
      if (!(await ask('Расставить карточки заново?', 'Нынешняя расстановка сменится у всех. Группы и связи останутся, а вернуть всё можно кнопкой «Отменить».', { label: 'Расставить' }))) return
      await api('POST', '/map/places', { group_id: open?.id ?? null, at: null })
      st.view = null
      await refresh()
    })
    const sel1 = (kind, text) => () => (only(kind).length === 1 ? null : text)
    const scr = () => (only('screen').length ? null : 'выделите экраны')
    const oneAny = () => (st.sel.size === 1 ? null : 'выделите одну карточку')
    const own = (cls, ...kids) => h('span', { cls: `tg ${cls}` }, kids)
    const alignBtn = can && !all && tool('al', 'Выровнять', () => {}, { off: () => (chosen().filter(movable).length > 1 ? null : 'выделите несколько карточек') })
    let placed = pinned
    const opt = (k, label, after) => h('label', { cls: 'vopt' }, h('span', { cls: 'grow' }, label), h('input', { type: 'checkbox', role: 'switch', cls: 'switch', checked: prefs[k], onchange: flip(k, after) }))
    const viewMenu = menu(iconBtn('layers', 'Что показывать', null), [opt('labels', 'Подписи на линиях'), open && opt('near', 'Соседние группы', () => fit()), open && opt('panel', 'Панель справа', () => fit()), opt('issues', 'Выделить вопросы и пробелы')])
    const tb = h('div', { cls: 'ftb', role: 'toolbar', 'aria-label': 'Инструменты схемы' },
      own('seg2 desk', tool('cursor', 'Выбор', setMode('select'), { key: 'V', on: () => mode === 'select' }), tool('hand', 'Рука: двигать полотно', setMode('hand'), { key: 'H', on: () => mode === 'hand' }), tool('frame', 'Рамка: выделить несколько', setMode('frame'), { key: 'M', on: () => mode === 'frame' }), can && tool('cable', 'Связь: провести от карточки к карточке', setMode('link'), { key: 'L', on: () => mode === 'link' })),
      own('', tool('eye', 'Посмотреть', () => look(only('screen')[0].id), { key: 'Пробел', off: sel1('screen', 'выделите один экран') }), tool('open', 'Открыть', () => enter(chosen()[0]), { key: 'Enter', off: oneAny }), menu(iconBtn('talk', 'Обсудить', null), [['talk', 'Обсудить вместе', together], ['ai', 'Обсудить с агентом', () => (st.sel.size ? agentDialog([...st.sel]) : toast('Сначала выделите экраны или группы'))], '-', ['help', 'Указать, чего не хватает', () => lackDialog()]]), tool('multi', 'Выбирать несколько', () => { st.more = !st.more; for (const t of tools) t() }, { on: () => st.more, cls: open || all ? 'gone' : '' })),
      can && own('', tool('branch', 'Соединить', () => connect(...st.sel), { off: () => (st.sel.size === 2 ? null : 'выделите две карточки') }), tool('unlink', 'Убрать связи между выделенными', unlink, { off: () => (between().length ? null : 'выделите связанные карточки') })),
      can && own('', tool('gadd', 'Новая группа из выделенного', () => { const c = chosen(); groupDialog(null, c.filter((n) => n.kind === 'screen').map((n) => n.id), c.filter((n) => n.kind === 'group' && n.g.id !== NONE).map((n) => n.g)) }, { key: 'G', off: () => (open && only('group').length ? 'группы внутри группы дальше не вкладываются' : null) }),
        tool('gin', 'Перенести в группу', () => moveDialog(only('screen').map((n) => n.id)), { off: scr }), tool('gout', 'Убрать из группы', act2(() => save([{ op: 'move', screens: only('screen').map((n) => n.id), group_id: open?.parent_id ?? null }], 'Убрано из группы')), { off: () => scr() ?? (only('screen').some((n) => home.has(n.id)) ? null : 'эти экраны и так без группы') }),
        tool('edit', 'Название и место группы', () => groupDialog(only('group')[0].g), { off: () => (only('group').length === 1 && only('group')[0].g.id !== NONE ? null : 'выделите одну группу') }), tool('trash', 'Удалить группу', () => dropGroup(only('group')[0].g)(), { off: () => (only('group').length === 1 && only('group')[0].g.id !== NONE ? null : 'выделите одну группу') }), tool('sadd', 'Новый экран', screenDialog)),
      can && !all && own('desk', menu(alignBtn, [['al', 'По левому краю', line('al')], ['acx', 'По центру, в столбик', line('acx')], ['atop', 'По верхнему краю', line('at')], ['acy', 'По середине, в ряд', line('acy')], '-', ['dh', 'Равные промежутки по ширине', line('dh')], ['dv', 'Равные промежутки по высоте', line('dv')]]),
        tool('magic', 'Расставить заново', reset, { off: () => (placed ? null : 'карточки и так стоят автоматически') })),
      own('desk', viewMenu),
      can && own('', undoBtn, redoBtn),
      own('', h('span', { cls: 'desk' }, tool('minus', 'Мельче', () => zoomBy(1 / 1.25), { key: '−' })), h('span', { cls: 'desk' }, pct), h('span', { cls: 'desk' }, tool('plus', 'Крупнее', () => zoomBy(1.25), { key: '+' })), tool('fit', 'Показать всё', () => fit(), { key: 'F' }), h('span', { cls: 'desk' }, tool('keys', 'Клавиши и подсказки', keysDialog))))
    // выравнивание открывает меню, поэтому без выделения его само нажатие отключаем
    if (alignBtn) alignBtn.addEventListener('click', (e) => { if (alignBtn.classList.contains('off')) { e.preventDefault(); e.stopImmediatePropagation() } }, true)

    let space = false, nudge
    const press = (e) => {
      if (!cv.isConnected) { removeEventListener('keydown', press); removeEventListener('keyup', release); return }
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open],:popover-open') || e.target.closest?.('input,textarea,select')) return
      const card = e.target.closest?.('.wd [data-id]'), button = !card && e.target.closest?.('button,a,summary')
      if (e.code === 'Space') { if (button) return; e.preventDefault(); if (!e.repeat && !card) { space = Date.now(); cv.classList.add('hold') } return }
      if (e.key === 'Escape') { if (st.peek) peekShow(null); else if (mode !== 'select') setMode('select')(); else if (st.sel.size) { st.sel.clear(); drawSel() } return }
      if (/^Arrow/.test(e.key)) {
        const c = chosen().filter(movable)
        if (!c.length || button) return
        e.preventDefault()
        const d = e.shiftKey ? 40 : 8, dx = { ArrowLeft: -d, ArrowRight: d }[e.key] ?? 0, dy = { ArrowUp: -d, ArrowDown: d }[e.key] ?? 0
        shift(c, (n) => [n.x + dx, n.y + dy])
        cv.classList.add('busy'); clearTimeout(nudge); nudge = setTimeout(() => { cv.classList.remove('busy'); savePlaces() }, 500)
        return
      }
      // буквы по месту на клавиатуре: в русской раскладке работают те же клавиши
      const k = { KeyV: 'V', KeyH: 'H', KeyM: 'M', KeyL: 'L', KeyG: 'G', KeyF: 'F', Equal: '+', NumpadAdd: '+', Minus: '−', NumpadSubtract: '−' }[e.code]
      if (k && hot2.has(k)) { e.preventDefault(); hot2.get(k)() }
    }
    // короткий пробел показывает экран, удержанный двигает полотно
    const release = (e) => { if (e.code !== 'Space' || !space) return; const quick = Date.now() - space < 250 && !cv.classList.contains('held'); space = false; cv.classList.remove('hold', 'held'); if (quick && only('screen').length === 1 && !document.querySelector('dialog[open]')) look(only('screen')[0].id) }
    const enter = (n) => go(n.kind === 'screen' ? url(n.id) : gurl(n.g))
    const put = (n) => { n.el.style.left = `${n.x}px`; n.el.style.top = `${n.y}px` }

    for (const n of nodes) {
      n.el = h('div', { cls: n.kind === 'group' ? 'gc' : n.kind === 'near' ? 'ex' : 'sc', tabIndex: 0, role: 'button', 'data-id': n.id }, n.kind === 'group' ? groupBody(n.g) : n.kind === 'near' ? [ic('folder'), h('span', { cls: 'grow' }, h('b', { cls: 'cut' }, n.g.title), h('small', null, `Группа, ${plural(inside(n.g).length, 'экран', 'экрана', 'экранов')}`)), ic('right')] : screenBody(n.id),
        n.kind === 'screen' && eye(n.id), can && open && n.kind === 'screen' && h('i', { cls: 'wire', title: 'Потяните к другому экрану, чтобы соединить' }))
      if (n.kind !== 'near' && !pills(n.kind === 'group' ? inside(n.g) : [n.id]).length) n.el.classList.add('calm')
      if (fits && n.kind !== 'near' && !fit1(n.kind === 'group' ? inside(n.g) : [n.id])) n.el.classList.add('miss')
      n.el.style.width = `${n.w}px`; n.el.style.height = `${n.h}px`
      put(n)
      n.el.addEventListener('keydown', (e) => { if (e.target !== n.el || (e.key !== 'Enter' && e.key !== ' ')) return; e.preventDefault(); if (n.kind === 'near' || (e.key === 'Enter' && st.sel.has(n.id))) enter(n); else if (e.key === ' ' && n.kind === 'screen' && st.sel.has(n.id)) look(n.id); else pick(n) })
    }

    // мышь и пальцы: полотно двигаем, карточки носим мышью или пером, двумя пальцами меняем масштаб
    const fingers = new Map()
    let job = null, from = null, lastTap = { id: null, t: 0 }
    const here = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
    const inWorld = (p) => ({ x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k })
    const under = (e) => at.get(document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest?.('.wd [data-id]')).find(Boolean)?.dataset.id)
    const stop = () => { job?.temp?.remove(); job?.box?.remove(); job = null; cv.classList.remove('busy', 'pan') }
    cv.addEventListener('dragstart', (e) => e.preventDefault())
    cv.addEventListener('pointerdown', (e) => {
      if ((e.button && e.button !== 1) || e.target.closest('.lb,.fsel,.ftb,.gb a,button.pill,.eyeb')) return
      if (e.button === 1) e.preventDefault()
      const p = here(e)
      fingers.set(e.pointerId, p)
      cv.setPointerCapture(e.pointerId)
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()]
        job?.temp?.remove(); job?.box?.remove()
        job = { kind: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: v.k }
        return
      }
      if (fingers.size > 2) return
      const n = at.get(e.target.closest('[data-id]')?.dataset.id)
      const hand = e.button === 1 || space || mode === 'hand'
      if (space) cv.classList.add('held')
      if (hand) job = { kind: 'pan', n: e.button === 1 || space ? null : n, quiet: true, p, x: v.x, y: v.y }
      else if (mode === 'frame') job = { kind: 'frame', n, p, was: e.shiftKey ? new Set(st.sel) : new Set(), box: h('div', { cls: 'fr' }) }
      else if (n && (e.target.classList.contains('wire') || mode === 'link')) job = { kind: 'wire', n, p, temp: svg('path', { class: 'on', 'marker-end': 'url(#fb)' }) }
      else if (n && movable(n) && e.pointerType !== 'touch') { const list = st.sel.has(n.id) ? chosen().filter(movable) : [n]; job = { kind: 'card', n, p, list: list.map((c) => ({ c, x: c.x, y: c.y })) } }
      else job = { kind: 'pan', n, p, x: v.x, y: v.y }
      job.moved = false
    })
    cv.addEventListener('pointermove', (e) => {
      if (!job || !fingers.has(e.pointerId)) return
      const p = here(e)
      if (job.kind === 'pinch') {
        const was = [...fingers.values()]
        fingers.set(e.pointerId, p)
        const [a, b] = [...fingers.values()], c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        v = { ...v, x: v.x + c.x - (was[0].x + was[1].x) / 2, y: v.y + c.y - (was[0].y + was[1].y) / 2 }
        zoomAt((job.k * Math.hypot(a.x - b.x, a.y - b.y)) / job.d, c.x, c.y)
        return
      }
      const dx = p.x - job.p.x, dy = p.y - job.p.y
      if (!job.moved && Math.hypot(dx, dy) < 6) return
      if (!job.moved) { job.moved = true; cv.classList.add('busy'); if (job.kind === 'pan') cv.classList.add('pan'); if (job.temp) lines.append(job.temp); if (job.box) cv.append(job.box) }
      if (job.kind === 'pan') { v = { ...v, x: job.x + dx, y: job.y + dy }; paint() }
      if (job.kind === 'card') { const to = new Map(job.list.map((x) => [x.c, x])); shift([...to.keys()], (n) => [to.get(n).x + dx / v.k, to.get(n).y + dy / v.k]) }
      if (job.kind === 'frame') {
        const x = Math.min(p.x, job.p.x), y = Math.min(p.y, job.p.y), w = Math.abs(dx), hh = Math.abs(dy), a = inWorld({ x, y }), z = inWorld({ x: x + w, y: y + hh })
        Object.assign(job.box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` })
        st.sel = new Set([...job.was, ...nodes.filter((n) => n.kind !== 'near' && n.x < z.x && n.x + n.w > a.x && n.y < z.y && n.y + n.h > a.y).map((n) => n.id)])
        for (const n of nodes) n.el.classList.toggle('on', st.sel.has(n.id))
      }
      if (job.kind === 'wire') { const q = inWorld(p); job.temp.setAttribute('d', curve([border(job.n, q), q])); const t = under(e); for (const n of nodes) n.el.classList.toggle('drop', n === t && n !== job.n) }
    })
    const up = (e) => {
      if (!fingers.delete(e.pointerId) || !job) return
      const j = job
      if (j.kind === 'pinch') { if (!fingers.size) stop(); else { const [[, p]] = fingers; job = { kind: 'pan', p, x: v.x, y: v.y, moved: true } } return }
      stop()
      for (const n of nodes) n.el.classList.remove('drop')
      if (e.type === 'pointercancel') { if (j.kind === 'card' && j.moved) { const to = new Map(j.list.map((x) => [x.c, x])); shift([...to.keys()], (n) => [to.get(n).x, to.get(n).y]) } return }
      if (j.kind === 'frame' && j.moved) return drawSel()
      if (j.quiet && (!j.n || j.moved)) return
      if (!j.moved) {
        if (!j.n) { if (st.sel.size) { st.sel.clear(); drawSel() } return }
        j.n.el.focus({ preventScroll: true })
        if (mode === 'link' && can) {
          // двумя нажатиями: сначала откуда, потом куда
          if (from && from !== j.n) { const a = from; from = null; for (const n of nodes) n.el.classList.remove('from'); return connect(a.id, j.n.id) }
          from = from ? null : j.n
          for (const n of nodes) n.el.classList.toggle('from', n === from)
          return
        }
        if (j.n.kind === 'near') return enter(j.n)
        const twice = lastTap.id === j.n.id && e.timeStamp - lastTap.t < 400
        lastTap = { id: j.n.id, t: e.timeStamp }
        return twice ? enter(j.n) : pick(j.n, e.shiftKey || e.ctrlKey || e.metaKey)
      }
      if (j.kind === 'wire') { const t = under(e); if (t && t !== j.n) connect(j.n.id, t.id) }
      if (j.kind === 'card') savePlaces()
    }
    cv.addEventListener('pointerup', up)
    cv.addEventListener('pointercancel', up)
    cv.addEventListener('wheel', (e) => {
      e.preventDefault()
      const p = here(e), unit = e.deltaMode ? 30 : 1
      // щипок на тачпаде приходит как Ctrl и колесо
      if (e.ctrlKey || e.metaKey || (!e.deltaX && Math.abs(e.deltaY * unit) >= 80)) zoomAt(v.k * Math.exp(-Math.max(-120, Math.min(120, e.deltaY * unit)) * (e.ctrlKey ? 0.01 : 0.0018)), p.x, p.y)
      else { v = { ...v, x: v.x - e.deltaX * unit, y: v.y - e.deltaY * unit }; paint() }
    }, { passive: false })
    // карточка под клавиатурой должна быть видна
    cv.addEventListener('focusin', (e) => {
      cv.scrollTo(0, 0)
      const n = at.get(e.target.dataset?.id)
      if (!n || !n.el.matches(':focus-visible')) return
      const x = v.x + n.x * v.k, y = v.y + n.y * v.k
      if (x < 0 || y < 0 || x + n.w * v.k > cv.clientWidth || y + n.h * v.k > cv.clientHeight - 60) { v = { ...v, x: cv.clientWidth / 2 - (n.x + n.w / 2) * v.k, y: cv.clientHeight / 2 - (n.y + n.h / 2) * v.k }; paint() }
    })

    world.append(frames, wires, ...nodes.map((n) => n.el), labels)
    cv.append(world, h('div', { cls: 'fdock' }, bar, tb))
    const box = h('section', { cls: 'fpeek', hidden: true, 'aria-label': 'Выбранное обсуждение' })
    for (const t of ['pointerdown', 'pointerup', 'wheel', 'focusin']) box.addEventListener(t, (e) => e.stopPropagation())
    cv.append(box)
    let turn = 0
    const nodeOf = (id) => at.get(id) ?? (home.has(id) ? at.get(`g${home.get(id).id}`) ?? at.get(`g${topOf(id).id}`) : undefined)
    /** x: что показать, null: закрыть. still: обновилась страница, полотно не двигаем. */
    const show = async (x, still) => {
      const my = ++turn
      st.peek = x
      for (const b of document.querySelectorAll('.fpan [data-peek]')) b.setAttribute('aria-pressed', String(!!x && b.dataset.peek === (x.theme ? `t${x.theme}` : x.id)))
      if (!x) { box.hidden = true; return }
      try {
        const d = await peekBody(x)
        if (my !== turn || !cv.isConnected) return
        const top = box.scrollTop
        box.replaceChildren(h('div', { cls: 'row pkhead' }, h('b', { cls: 'grow' }, d.title), h('button', { type: 'button', cls: 'icon', 'aria-label': 'Закрыть окно', onclick: () => show(null) }, ic('x'))), h('div', { cls: 'pkbody' }, ...d.kids.flat(9).filter(Boolean)),
          h('div', { cls: 'row pkend' }, h('a', { cls: 'btn pri sm', href: d.href }, d.go), d.more && h('button', { type: 'button', cls: 'btn sm', onclick: () => look(d.more) }, ic('eye'), 'Всё ТЗ')))
        box.hidden = false
        if (still) { box.scrollTop = top; return }
        const list = [...new Set(d.screens.map(nodeOf).filter(Boolean))]
        if (!list.length) return
        st.sel = new Set(list.map((n) => n.id)); drawSel()
        if (box.offsetWidth < cv.clientWidth * 0.7) {
          // карточки должны быть видны рядом с окном
          const b = bounds(list), W = cv.clientWidth - box.offsetWidth - 24, H = cv.clientHeight - tb.offsetHeight - 24
          const sx = v.x + b.x * v.k, sy = v.y + b.y * v.k
          if (sx < 10 || sy < 10 || sx + b.w * v.k > W || sy + b.h * v.k > H) { const k = Math.min(v.k, (W - 40) / b.w, (H - 40) / b.h); v = { k, x: W / 2 - (b.x + b.w / 2) * k, y: H / 2 - (b.y + b.h / 2) * k }; paint() }
        }
        const c = cv.getBoundingClientRect()
        if (c.top < 0 || c.top > innerHeight * 0.6) cv.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      } catch (e) { if (my === turn) { st.peek = null; box.hidden = true; toast(e.message) } }
    }
    const mount = () => {
      peekShow = show
      if (st.peek) show(st.peek, true)
      cv.dataset.mode = mode
      look2()
      addEventListener('keydown', press); addEventListener('keyup', release)
      drawFrames()
      if (st.view && !st.auto) paint()
      else if (focus || (st.sel.size && all)) {
        // к выбранному экрану подходим близко, вместе с его соседями
        const ids = new Set(edges.filter(hot).flatMap((e) => [e.a, e.b]).concat([...st.sel]))
        fit(nodes.filter((n) => ids.has(n.id)))
      } else {
        fit()
        // на телефоне вся схема разом нечитаема: начинаем крупнее, остальное двигают пальцем
        if (TOUCH.matches && v.k < 0.55) { const r = bounds(nodes); v = { k: 0.55, x: 16 - r.x * 0.55, y: cv.clientHeight / 2 - (r.y + r.h / 2) * 0.55 }; paint(); st.auto = true }
      }
      drawSel()
    }
    return { el: cv, mount }
  }

  // ---------- панель группы ----------
  function panel() {
    const ids = inside(open), talks = ids.map((id) => by.get(id)).filter((s) => s.talks > s.talks_done || s.questions > 0), gaps = missing(ids), near = new Map(), shared = [...new Map(ids.flatMap((id) => by.get(id).themes ?? []).map((t) => [t.id, t])).values()]
    for (const l of links) {
      if (!l.to || ids.includes(l.from) === ids.includes(l.to)) continue
      const g = topOf(ids.includes(l.from) ? l.to : l.from), x = near.get(g) ?? { in: [], out: [] }
      x[ids.includes(l.from) ? 'out' : 'in'].push(l)
      near.set(g, x)
    }
    const kids = kidsOf(open)
    return h('aside', { cls: 'fpan' }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, open.title), groupMenu(open)), h('p', { cls: 'mute small' }, `${plural(ids.length, 'экран', 'экрана', 'экранов')}, согласовано ${agreed(ids)}`),
      can && open.id !== NONE && h('div', { cls: 'row' }, h('button', { type: 'button', cls: 'btn sm', onclick: () => addDialog(open) }, ic('plus'), 'Экраны'), !open.parent_id && h('button', { type: 'button', cls: 'btn sm', onclick: () => groupDialog(null) }, ic('folder'), 'Группа внутри')),
      kids.length > 0 && [h('h3', null, 'Группы внутри'), kids.map((g) => h('a', { cls: 'ln', href: gurl(g) }, h('span', null, g.title), h('span', { cls: 'mute' }, String(g.screens.length))))],
      h('h3', null, 'Что обсуждают'), shared.map((t) => peekRow({ theme: t.id }, h('span', null, ic('layers'), ' ', t.title), h('span', { cls: 'mute' }, { open: 'общая тема', waiting: 'ждёт согласия', again: 'проверьте' }[t.state]))), talks.length ? talks.map((s) => peekRow({ id: s.id }, h('span', null, full(s)), h('span', { cls: 'mute' }, [s.talks > s.talks_done && `веток: ${s.talks - s.talks_done}`, s.questions > 0 && `вопросов: ${s.questions}`].filter(Boolean).join(', ')))) : !shared.length && h('p', { cls: 'mute small' }, 'Открытых обсуждений и вопросов нет'),
      h('h3', null, gaps.length ? `Чего не хватает: ${gaps.length}` : 'Чего не хватает'), gaps.length > 0 && h('p', { cls: 'mute small' }, 'Эти кнопки есть, но не указано, что после них откроется.'), gaps.map((l) => h('div', { cls: 'gapbox' }, h('button', { type: 'button', cls: 'grow', title: 'Показать экран на схеме', onclick: () => peekShow({ id: l.from }) }, h('b', null, l.action), h('small', null, `Кнопка на экране «${by.get(l.from).title}»`), l.note && h('small', null, l.note)), fixMenu(l))), h('button', { type: 'button', cls: 'btn sm', onclick: () => lackDialog() }, ic('plus'), 'Указать, чего не хватает'),
      near.size > 0 && [h('h3', null, 'Связана с группами'), [...near].map(([g, x]) => h('button', { type: 'button', cls: 'ln', onclick: () => linksDialog(`${open.title} и ${g.title}`, [...x.in, ...x.out]) }, h('span', null, g.title), h('span', { cls: 'mute' }, [x.in.length && `${x.in.length} сюда`, x.out.length && `${x.out.length} отсюда`].filter(Boolean).join(', '))))])
  }

  // ---------- телефон, списком ----------
  function asList() {
    const to = (ids, name, href) => { const m = new Map(); for (const l of links) if (l.to && ids.includes(l.from) && !ids.includes(l.to)) m.set(name(l.to), href(l.to)); return m.size > 0 && h('div', { cls: 'mm' }, h('span', { cls: 'mute small' }, 'Ведёт в:'), [...m].map(([t, u]) => h('a', { href: u }, t))) }
    if (!open) return h('div', { cls: 'mc' }, [...groups.values()].filter((g) => !g.parent_id && (!fits || fit1(inside(g)))).map((g) => h('div', { cls: 'mcard' }, h('a', { cls: 'gc', href: gurl(g) }, groupBody(g)), to(inside(g), (id) => topOf(id).title, (id) => gurl(topOf(id))))))
    return h('div', { cls: 'mc' }, kidsOf(open).filter((g) => !fits || fit1(inside(g))).map((g) => h('div', { cls: 'mcard' }, h('a', { cls: 'gc', href: gurl(g) }, groupBody(g)))),
      open.screens.filter((id) => !fits || fits.has(id)).map((id) => h('div', { cls: `mcard${id === focus ? ' on' : ''}`, id: id === focus ? 'fhit' : null }, h('div', { cls: 'row lrow2' }, h('a', { cls: 'sc grow', href: url(id) }, screenBody(id)), eye(id)), to([id], (x) => full(by.get(x)), (x) => `#/flow/s-${encodeURIComponent(x)}`))))
  }

  return () => {
    fits = mapFilter.ids()
    const phone = TOUCH.matches, list = phone && listMode && !all
    const b = list ? null : board()
    const parent = open?.parent_id && groups.get(String(open.parent_id))
    const seg = (items, label) => h('div', { cls: 'seg', role: 'group', 'aria-label': label }, items.map(([t, on, fn]) => h('button', { type: 'button', 'aria-pressed': String(on), onclick: fn }, t)))
    const flip = (x) => () => { listMode = x; st.view = null; if (all && x) go('#/flow'); else page() }
    const page = () => kit.redraw()
    const hint = list ? null : !can ? 'Нажмите карточку, чтобы увидеть её пути' : all ? 'Нажмите экран, чтобы увидеть все его пути' : open ? 'Нажмите экран, чтобы выделить. Двойное нажатие откроет.' : 'Нажмите группу, чтобы увидеть её пути. Двойное нажатие откроет экраны внутри.'
    const total = fits && fit1([...by.keys()]), here = fits && open && fit1(inside(open))
    shell('map', h('div', { cls: `sx${list ? ' asl' : ''}` },
      h('div', { cls: 'row' }, h('h1', { cls: 'grow' }, open ? open.title : 'Карта экранов'), mapSwitch(true), list && can && h('button', { type: 'button', cls: `btn${open ? '' : ' pri'}`, onclick: () => groupDialog(null) }, ic('plus'), open && open.id !== NONE && !open.parent_id ? 'Группа внутри' : 'Группа')),
      h('div', { cls: 'sxb' }, open && h('a', { cls: 'btn', href: parent ? gurl(parent) : '#/flow' }, ic('left'), parent ? parent.title : 'Все группы'), finder(),
        phone && seg([['Список', list, flip(true)], ['Полотно', !list, flip(false)]], 'Вид схемы'), !open && !list && seg([['Группы', !all, () => go('#/flow')], ['Все экраны', all, () => go('#/flow/all')]], 'Что показать'), h('div', { cls: 'fflt' }, mapFilter.controls(page)), fits ? h('span', { cls: 'fres2' }, open ? `Подходит здесь ${here}, всего ${total}` : `Подходит: ${total}`, h('button', { type: 'button', cls: 'link', onclick: () => { mapFilter.clear(); page() } }, 'Сбросить')) : hint && h('span', { cls: 'mute small fhint' }, hint)),
      D.draft && can && h('div', { cls: 'fdraft' }, h('span', { cls: 'grow' }, `Групп пока нет. Есть готовая раскладка: ${plural(D.draft.groups, 'группа', 'группы', 'групп')}, ${plural(D.draft.screens, 'экран', 'экрана', 'экранов')}. Потом всё можно перенести и переименовать.`), h('button', { type: 'button', cls: 'btn pri', onclick: act(() => save([{ op: 'draft' }], 'Экраны разложены по группам')) }, 'Разложить')),
      list ? [open && panelShort(), asList()] : h('div', { cls: 'rw' }, b.el, open && panel())))
    if (can) { removeEventListener('keydown', keys); addEventListener('keydown', keys) }
    b?.mount()
    if (again) { const ids = again.filter((id) => missing([id]).length); again = null; if (ids.length) gapsDialog(ids) }
    if (list && focus) document.getElementById('fhit')?.scrollIntoView({ block: 'center' })
  }
  function panelShort() {
    return h('div', { cls: 'row' }, h('p', { cls: 'mute small grow' }, `${plural(inside(open).length, 'экран', 'экрана', 'экранов')}, согласовано ${agreed(inside(open))}`), groupMenu(open))
  }
}
