// Страница «Процессы»: схема на всё окно, справа обсуждение, шаг и пояснения.
import { show } from './adapter.js'
import * as run from './run.js'
import * as marks from './marks.js'

let CB = null
const library = () => (CB ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/schemes/cad-blueprint.iife.js'; s.onload = () => ok(window.CadBlueprint); s.onerror = () => { CB = null; no(new Error('Библиотека схем не загрузилась')) }; document.head.append(s) }))
/** Рисунок живёт между обновлениями страницы: иначе живое событие сбрасывало бы увеличение. */
let now = null
const phone = () => matchMedia('(max-width: 999px)').matches
/** Что открыто в панели. Не зависит от обновлений страницы. */
const st = { tab: 'talk', shut: null, at: null, bind: null, scroll: 0, view: 'scheme', side: 'phone', filter: 'open', find: '', wide: null, shift: false, want: null, making: null, failed: null }
const root = document.documentElement
/** Прочитанные ТЗ: пока голосов и редакций не прибавилось, второй раз не спрашиваем. */
const specs = new Map()
let S_ = null
export const leave = () => { if (S_) marks.leave(S_); now?.shown?.close(); now = null; run.stop(); Object.assign(st, { at: null, view: 'scheme', bind: null, want: null, failed: null }); root.classList.remove('runs'); full(false) }

/** На весь экран разворачиваем страницу целиком, а не схему: тогда уведомления, меню и окна остаются видны. Где браузер не умеет, схема просто закрывает окно. */
export function full(on) {
  root.classList.toggle('full', on)
  if (on) root.requestFullscreen?.().catch(() => {})
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) root.classList.remove('full') })
addEventListener('keydown', (e) => {
  if ((!now && st.view !== 'proto') || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open],[popover]:popover-open')) return
  if (e.key === 'Escape') { if (st.bind) now.stop(); else if (root.classList.contains('full')) full(false) }
})
const flat = (s) => s.replace(/\s+/g, ' ').trim()

export async function schemesPage(K, path) {
  const { S, h, ic, api, act, shell, full: title, url, menu, combo, toast, threadView, noteForm, gripOf, plural, refresh, agreeSet, canAgree, specView, fieldsOf, objectDialog, name: who, prefs, phoneMenu, protoMore, iconBtn, when } = K
  S_ = S
  // «Всё приложение»: та же страница без схемы, с экранами всех процессов
  const app = path.startsWith('/proto'), part = path.split('/').map(decodeURIComponent), id = app ? null : part[2], at = app ? part[2] : part[3]
  const [list, cb, whole_] = await Promise.all(app ? [[], null, api('GET', '/app')] : [api('GET', '/processes'), library()])
  if (!app && !list.length) { leave(); return () => shell('schemes', h('h1', null, 'Процессы'), h('div', { cls: 'empty' }, ic('flow'), 'Схем пока нет. Их заносит владелец сервера командой plan processes')) }
  // без номера открываем тот процесс, где человек был в прошлый раз
  const last = app ? null : prefs.get('process', null), pid = app ? null : encodeURIComponent(id || (list.some((q) => q.id === last) ? last : list[0].id))
  const [s, talk] = app ? [{ id: 'Всё', title: 'Всё приложение', about: '', notes: [], sheets: [{ title: 'Прототип', nodes: [], edges: [], w: 1, h: 1 }] }, whole_.talk] : await Promise.all([api('GET', `/processes/${pid}`), api('GET', `/processes/${pid}/notes`)])
  if (!app) prefs.set('process', s.id)
  const whole = s.id === 'Общая'
  const play = app ? whole_ : whole ? null : await api('GET', `/processes/${pid}/run`)
  const piece = new Set(play?.screens.filter((x) => x.piece).map((x) => x.id)), own = new Set(play?.screens.map((x) => x.id))
  const roots = talk.notes.filter((n) => !n.parent_id)
  /** Один список: схема, места в прототипе и общие темы. Записи прежние, здесь только собраны. */
  const all = [...roots.map((n) => ({ card: talk, n })), ...talk.cards.flatMap((card) => card.notes.filter((n) => !n.parent_id).map((n) => ({ card, n })))].sort((a, b) => a.n.id - b.n.id)
  const mine = (o) => (o.t ? o.t.note_ids : [o.n.id, ...o.card.notes.filter((r) => r.parent_id === o.n.id).map((r) => r.id)]).some((q) => S.mentions.some((m) => m.note_id === q))
  const topics = talk.themes.map((t) => ({ t })), shut = (o) => (o.t ? o.t.state === 'closed' : !!o.n.resolved_at)
  const live = [...all, ...topics].filter((o) => !shut(o))
  const known = (n) => n.screens.map((x) => S.list.find((y) => y.id === x)).filter(Boolean)
  const find = (node) => { for (const [i, x] of s.sheets.entries()) { const n = x.nodes.find((q) => q.id === node); if (n) return { i, n } } return null }
  const first = Math.max(0, s.sheets.findIndex((x) => /как будет/i.test(x.title)))
  if (st.shut === null) st.shut = phone()
  let sheet = now?.id === s.id ? now.sheet : first, node = now?.id === s.id ? now.node : null, show_note = null, show_spot = null
  if (now?.id !== s.id && st.of !== s.id) { st.bind = st.want = st.failed = st.wide = null; st.filter = 'open'; st.find = ''; if (!at?.startsWith('p-')) st.view = 'scheme'; if (st.at === null || !at) st.tab = 'talk' }
  if (run.running() && run.running().process !== s.id) run.stop()
  st.of = s.id
  // адрес применяем один раз: дальше человек сам решает, что открыто
  // адрес без экрана и блока: это схема
  if (!app && !at && st.at && st.at !== path) st.view = 'scheme'
  if (app) { if (st.view !== 'proto' || !st.at) { st.tab = 'spec'; st.shut = phone() } st.view = 'proto' }
  if (at && st.at !== path) {
    const note = at.match(/^note-(\d+)$/), tab = at.match(/^l-(.+)$/), pro = at.match(/^p-([^?]*)(?:\?(.*))?$/)
    const spot = note && talk.cards.map((card) => ({ card, n: card.notes.find((q) => q.id === Number(note[1])) })).find((o) => o.n)
    if (pro) { if (!whole) { st.view = 'proto'; const q = new URLSearchParams(pro[2]); st.want = { id: pro[1], state: q.get('state') ?? '' }; if (q.has('spec')) { st.tab = 'spec'; st.shut = false } else if (!pro[1]) { st.tab = 'spec'; st.shut = phone(); if (run.running()?.process === s.id) st.want = null } } }
    else if (spot) { const r = spot.card.notes.find((q) => q.id === (spot.n.parent_id ?? spot.n.id)); st.view = 'proto'; st.want = { ...r.place, id: spot.card.id, note: spot.n.id }; show_spot = { n: r, card: spot.card, proto: true, kind: 'point', id: spot.card.id, state: r.place.state, side: r.place.side, x: r.place.x, y: r.place.y }; st.tab = 'talk'; st.shut = phone(); if (r.resolved_at) st.filter = 'done' }
    else if (note) {
      const n = talk.notes.find((x) => x.id === Number(note[1])), r = n && (roots.find((x) => x.id === (n.parent_id ?? n.id)))
      const theme = talk.themes.find((t) => t.note_ids.includes(Number(note[1])))
      if (theme) { location.replace(`#/t/${theme.id}/${at}`); return () => {} }
      if (r) { show_note = r.id; const f = r.scheme.node && find(r.scheme.node), i = s.sheets.findIndex((x) => x.title === r.scheme.sheet); if (f) { sheet = f.i; node = f.n.id } else if (i >= 0) sheet = i; st.view = 'scheme'; st.tab = 'talk'; st.shut = false; st.filter = r.resolved_at ? 'done' : 'open' }
      else toast('Этого комментария больше нет')
    } else if (tab) { const i = s.sheets.findIndex((x) => x.title === tab[1]); sheet = i < 0 ? first : i; st.view = 'scheme' }
    else { st.view = 'scheme'; const f = find(at); if (f) { sheet = f.i; node = f.n.id; st.tab = 'step'; st.shut = false } else toast('Этого блока больше нет на схеме') }
  }
  // адрес считаем применённым, когда страница показана: загрузку могла обогнать следующая
  let applied = false
  const move = (to, raw = '') => { const p = `${app ? '#/proto' : `#/schemes/${encodeURIComponent(s.id)}`}${to && !(app && to === 'p-') ? `/${encodeURIComponent(to)}` : ''}${raw}`; if (location.hash === p) return; history.replaceState(null, '', p); st.at = p.slice(1); K.moved() }

  return function render() {
    // человек как раз ведёт отметку или выбирает в меню: перерисуем, когда закончит
    if (marks.hold(render)) return
    marks.keep()
    if (!applied) { applied = true; st.at = path }
    const x = () => s.sheets[sheet]
    const wrap = h('div', { id: 'wrap' }, h('div', { id: 'scheme' }))
    const panel = h('aside', { cls: 'ppan', 'aria-label': 'Обсуждение схемы', onscroll: () => { st.scroll = panel.scrollTop } })
    const body = h('div', { cls: 'pbody' }), stage = h('div', { id: 'stage' })
    const proto = () => st.view === 'proto'
    const fold = (on) => { st.shut = on; body.classList.toggle('shut', on); talkBtn.setAttribute('aria-expanded', String(!on)) }
    const talkBtn = h('button', { cls: 'btn sm', type: 'button', onclick: () => { fold(!st.shut); if (!st.shut) panel.querySelector('button')?.focus() } }, ic('talk'), `Обсуждение${live.length ? `: ${live.length}` : ''}`)
    const choose = (n) => { node = n?.id ?? null; if (now) now.node = node; if (!proto()) move(node ?? (sheet === first ? '' : `l-${x().title}`)) }

    const pick = (nid) => {
      const n = x().nodes.find((q) => q.id === nid)
      if (!n || ['start', 'end', 'break'].includes(n.kind)) return
      if (st.bind) return rebind(st.bind, { process: s.id, node: n.id })
      if (st.shift || marks.state.tool === 'many') return brd?.flip(`b${n.id}`)
      if (marks.state.tool === 'hand' && !phone()) return
      choose(n); st.tab = 'step'; st.scroll = 0
      // палец ещё на экране: без паузы нажатие досталось бы ссылке в открывшейся панели
      setTimeout(() => { fold(false); card(); pins() }, phone() ? 120 : 0)
    }
    const rebind = act2(async (note, to) => { await api('PATCH', `/notes/${note}`, { scheme: to }); stop(); toast('Ветка привязана'); await refresh() })
    const stop = () => { st.bind = null; wrap.classList.remove('mark') }
    const bind = (note) => { if (proto()) show_scheme(); st.bind = note; wrap.classList.add('mark'); if (phone()) fold(true); toast('Нажмите блок, к которому относится ветка. Отменить: Esc') }
    wrap.addEventListener('pointerdown', (e) => { st.shift = e.shiftKey }, true)
    /** Поверх схемы: общие темы, готовые экраны и отметки. */
    const pins = () => {
      if (!now?.shown || proto()) return
      wrap.querySelectorAll('.pin').forEach((q) => q.remove())
      const pin = (cls, xy, text, label, go) => { const b = h('button', { cls: `pin ${cls}`, type: 'button', 'aria-label': label, onclick: go }, text), [px, py] = now.shown.at(...xy); b.style.left = `${px}px`; b.style.top = `${py}px`; wrap.append(b); return b }
      for (const t of talk.themes.filter((q) => q.state !== 'closed' && q.scheme?.node)) { const q = x().nodes.find((y) => y.id === t.scheme.node); if (q) pin('theme', [q.x + q.w - 66, q.y + q.h], '', `Общая тема: ${t.title}`, () => { location.hash = `#/t/${t.id}` }).append(ic('layers')) }
      for (const q of x().nodes) if (q.kind === 'step' && q.screens.some((y) => piece.has(y))) pin('got', [q.x + 16, q.y + q.h], '', `«${flat(q.title)}»: экран есть в прототипе, открыть`, () => runStep(q)).append(ic('proto'))
      light()
      brd?.paint()
    }
    const light = (set) => {
      if (set) picked = set
      for (const q of wrap.querySelectorAll('.picked')) q.classList.remove('picked')
      for (const id of new Set([node, ...picked].filter(Boolean))) for (const q of wrap.querySelectorAll(`[data-id="${CSS.escape(id)}"]`)) q.classList.add('picked')
    }
    let brd = null, picked = new Set()
    /** Отметка на схеме: своя координата или угол блока. */
    const onSheet = (n) => {
      const p = n.scheme, f = p.node && !p.lost && find(p.node)
      if (p.lost) return null
      if (f) return { card: talk, n, kind: 'point', block: f.n.id, sheet: s.sheets[f.i].title, x: f.n.x + f.n.w - 34, y: f.n.y + f.n.h, title: p.title }
      return p.x === null ? null : { card: talk, n, kind: p.kind ?? 'point', x: p.x, y: p.y, w: p.w, h: p.h, to: p.to, sheet: p.sheet, title: p.title }
    }
    const onProto = ({ card, n }) => ({ card, n, proto: true, kind: n.place.w ? 'area' : 'point', id: card.id, state: n.place.state, side: n.place.side, x: n.place.x, y: n.place.y, w: n.place.w, h: n.place.h, title: `экран №${card.id}${stateName(card.id, n.place.state)}` })
    const item = (o) => (o.card === talk ? onSheet(o.n) : onProto(o))
    const linkOf = (q) => (app ? `${url(q.card.id)}/note-${q.n.id}` : `#/schemes/${encodeURIComponent(s.id)}/note-${q.n.id}`)
    const opened = (id) => { for (const q of panel.querySelectorAll('.mrow')) { q.classList.toggle('on', q.dataset.row === String(id)); if (q.dataset.row === String(id)) { q.querySelector('.dot')?.remove(); q.scrollIntoView({ block: 'nearest' }) } } }
    const base = { of: s.id, process: s.id, host: null, sheet: () => (proto() ? undefined : x().title), link: linkOf, full: () => full(!root.classList.contains('full')), opened, open: () => live.filter((o) => o.n).map((o) => item(o) ?? { ...o, bare: true }), goTo: (q) => goTo(q) }
    const lay = {
      ready: () => !!now?.shown && !wrap.hidden, at: (a, b) => now.shown.at(a, b), from: (a, b) => now.shown.from(a, b), size: () => [now.shown.scale(), now.shown.scale()], scale: () => now.shown.scale(),
      edge: () => [...now.shown.at(0, 0), ...now.shown.at(x().w, x().h)], has: ([a, b]) => { const l = lay.edge(); return a >= l[0] && b >= l[1] && a <= l[2] && b <= l[3] },
      holds: (d) => !d.proto && d.sheet === x().title, seen: () => true, where: () => ({ sheet: x().title }), under: (el) => wrap.append(el),
      zoom: (f) => now.shown.viewer.zoomBy(f), zoomTo: (k) => now.shown.viewer.zoomBy(k / now.shown.scale()), fit: () => now.shown.viewer.fitToView(), center: (a, b) => now.shown.center(a, b),
      wheel: (e) => { const r = wrap.getBoundingClientRect(); now.shown.viewer.zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, { x: e.clientX - r.left, y: e.clientY - r.top }) },
      blocks: () => x().nodes.filter((q) => ['step', 'if', 'process'].includes(q.kind)),
    }
    /** Поверх рамки: доли страницы переводим в точки по размеру и прокрутке, о которых сообщает прототип. */
    const over = {
      ...marks.overFrame(() => run.running()),
      ready: () => { const r = run.running(); return !!r?.look && !r.el.hidden && r.cover.hidden },
      holds: (d) => { const r = run.running(); return !!d.proto && d.id === r?.at.id && (!d.state || d.state === r.at.state) && (d.side === 'tablet') === (st.side === 'tablet' && !phone()) },
      where: () => { const r = run.running(); return { id: r.at.id, state: r.at.state, side: st.side === 'tablet' && !phone() ? 'tablet' : undefined } },
      under: (el) => run.running().el.append(el), wheel: (e) => run.running().send({ scroll: e.deltaY }),
    }
    const near = (d) => { const q = x().nodes.filter((n) => d.x >= n.x && d.y >= n.y && d.x + (d.w ?? 0) <= n.x + n.w && d.y + (d.h ?? 0) <= n.y + n.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]; return q && flat(q.title) ? `«${flat(q.title)}»` : '' }
    const make = () => {
      const on = proto()
      if (on && !run.running()?.look) { if (brd) { brd.close(); brd = null } return }
      const int = Math.round
      brd = marks.board(K, { ...base, host: main, proto: on, face: on ? over : lay, picked: (q) => light(q),
        list: () => (on ? all.filter((o) => o.card !== talk) : all.filter((o) => o.card === talk)).map(item).filter(Boolean),
        card: () => talk, near: on ? (d) => `№${d.id}${stateName(d.id, d.state)}` : near,
        payload: on ? (d) => ({ build: d.n?.place?.build ?? run.running().build.n, state: d.state ?? '', x: d.x, y: d.y, side: d.side, ...(d.kind === 'area' ? { w: Math.min(d.w, 1 - d.x), h: d.h } : {}) })
          : (d) => ({ process: s.id, sheet: d.sheet, x: int(d.x), y: int(d.y), ...(d.kind === 'area' ? { w: int(d.w), h: int(d.h) } : {}), ...(d.to ? { to: { x: int(d.to.x), y: int(d.to.y) } } : {}) }),
        sides: () => [['phone', 'proto', 'Телефон'], ['tablet', 'tablet', 'Планшет']].map(([k, i, l]) => iconBtn(i, l, () => { st.side = k; run.running().turn(k); make() }, { 'aria-pressed': String(st.side === k) })).concat(iconBtn('history', 'Начать заново', again)),
        phone: () => [on && ['history', 'Начать заново', again]] })
    }
    const reveal = (note) => { const el = document.getElementById(`at-note-${note}`); if (!el) return; for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; el.scrollIntoView({ block: 'nearest' }); el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 3000) }
    /** Ветка показывает своё место: схема или прототип подъезжает к отметке, рядом открывается окно. Без места раскрывается в панели. */
    const goTo = (q) => {
      if (q.bare || !q.kind) { brd?.shut(); st.tab = 'talk'; st.wide = q.n.id; if (!panel.querySelector(`[data-row="${q.n.id}"]`)) st.filter = 'open'; fold(false); card(); marks.state.last = q.n.id; return reveal(q.n.id) }
      if (phone()) fold(true)
      if (q.proto) { show_spot = q; st.want = { ...q.n.place, id: q.card.id }; st.view = 'proto'; return view() }
      if (proto()) show_scheme()
      const i = s.sheets.findIndex((y) => y.title === q.sheet)
      if (i !== sheet) { sheet = i; tabs(); paint() }
      now.shown.center(q.x + (q.w ?? 0) / 2, q.y + (q.h ?? 0) / 2 + (phone() ? now.shown.viewer.view.height / 4 : 0))
      if (q.block) { node = q.block; now.node = node; light() }
      make(); brd.reveal(q)
    }

    const place = (p) => ({ process: s.id, ...p })
    const KIND = { point: 'pin', area: 'spot', arrow: 'cable' }
    /** Строка ветки: где, кто, когда и сколько ответов. Есть отметка: откроется рядом с ней, нет: раскроется здесь. */
    const row = (o) => {
      const { card, n } = o, q = item(o), p = n.scheme, lost = p?.lost, wide = st.wide === n.id && (!q || (!p && !run.running()?.look)), old = !p && play.build && n.place.build !== play.build.n, count = card.notes.filter((y) => y.parent_id === n.id).length
      const where = !p ? `№${card.id}${stateName(card.id, n.place.state)}${n.place.side ? ', планшет' : ''}` : p.title ? `${p.title}${p.to?.title && p.to.title !== p.title ? ` → ${p.to.title}` : ''}` : p.x === null ? (app ? 'Весь прототип' : 'Вся схема') : `Лист «${p.sheet}»`
      const mark = n.mark && { ask: ['ask', 'Вопрос'], fix: ['no', 'Исправить'] }[n.mark.kind], shown = q ?? { ...o, bare: true }
      return h('div', { cls: `sthread mrow ${lost ? 'lost' : ''} ${marks.state.open === n.id ? 'on' : ''}`, 'data-row': String(n.id) },
        h('div', { cls: 'row' }, h('button', { cls: 'mgo', type: 'button', 'aria-label': `${q ? 'Показать место' : wide ? 'Свернуть' : 'Открыть'}: ветка ${n.id}, ${where}`, 'aria-expanded': q ? null : String(wide), onclick: () => { if (q) return goTo(q); st.wide = wide ? null : n.id; st.scroll = panel.scrollTop; card_() } },
          h('small', { cls: 'mute' }, ic(!p ? 'proto' : p.node ? 'flow' : p.x === null ? 'schemes' : KIND[p.kind ?? 'point']), h('span', { cls: 'cut grow' }, where), mark && h('span', { cls: `tag ${mark[0]}` }, mark[1]), h('span', null, `№${n.id}`)),
          !wide && h('span', { cls: 'mtext' }, brd?.fresh({ card, n }) && h('i', { cls: 'dot', 'aria-label': 'Есть новое' }), n.text || n.files[0]?.name || 'Комментарий удалён'),
          old && h('small', { cls: 'mute' }, `писали к сборке ${n.place.build}`),
          h('small', { cls: 'mute' }, `${who(n.author)}, ${when(n.at)}${count ? `, ${plural(count, 'ответ', 'ответа', 'ответов')}` : ''}${n.resolved_at ? '. Решено' : ''}`)),
          menu(iconBtn('more', `Действия с веткой ${n.id}`, null, { 'data-tip': null }), [...(brd?.actions({ ...shown, proto: !p }) ?? []).filter((y) => q || !y[1] || !/отметку|Передвинуть/.test(y[1])), !p && ['file', 'Открыть в карточке экрана', `${url(card.id)}/note-${n.id}`]].filter(Boolean))),
        lost && h('div', { cls: 'row small' }, h('span', { cls: 'tag ask' }, `${lost[0].toUpperCase()}${lost.slice(1)}`), (S.me.canVote || n.author === S.me.id) && menu(h('button', { cls: 'btn sm', type: 'button' }, 'Привязать'), [...p.like.map((y) => ['flow', `К блоку «${y.title}», ${y.sheet}`, () => rebind(n.id, { process: s.id, node: y.node })]), ['pin', 'Указать блок на схеме', () => bind(n.id)], ['talk', 'Ко всей схеме', () => rebind(n.id, { process: s.id, sheet: x().title })]])),
        wide && threadView(card, n))
    }
    const threads = (list) => list.map((n) => row({ card: talk, n }))
    const stateName = (id, k) => { const all = play.build?.screens.find((q) => q.id === id)?.states ?? {}; return k && Object.keys(all).length > 1 && all[k] ? `, ${all[k]}` : '' }
    const form = (key, p) => noteForm({ ...talk, draft: `scheme:${s.id}:${key}`, place: () => place(p()), target: () => key === 'all' && app && run.running()?.at.id && { id: run.running().at.id } })
    const themes = (all) => all.map((t) => h('a', { cls: 'topic', href: `#/t/${t.id}` }, ic('layers'), h('span', { cls: 'grow' }, h('b', null, t.title), h('small', { cls: 'mute' }, ` Общая тема${t.scheme?.title ? `, ${t.scheme.title}` : ''}`)), h('span', { cls: 'tag' }, plural(t.screens.length, 'экран', 'экрана', 'экранов'))))
    const card_ = () => { card(); panel.scrollTop = st.scroll }
    const card = () => {
      const n = proto() ? null : node && x().nodes.find((q) => q.id === node)
      if (st.tab === 'spec' && !proto()) st.tab = 'step'
      if (app && !['talk', 'spec'].includes(st.tab)) st.tab = 'spec'
      const seg = h('div', { cls: 'row ptabs' }, h('div', { cls: 'seg grow', role: 'group', 'aria-label': 'Панель' }, [proto() && ['spec', 'ТЗ'], ['talk', `Обсуждение${live.length ? ` ${live.length}` : ''}`], !app && ['step', s.id === 'Общая' ? 'Часть' : 'Шаг'], !app && ['notes', 'Пояснения']].filter(Boolean).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(st.tab === k), onclick: () => { st.tab = k; st.scroll = 0; card() } }, l))), h('button', { cls: 'icon', type: 'button', 'aria-label': 'Свернуть обсуждение', onclick: () => { fold(true); talkBtn.focus() } }, ic('x')))
      let c
      if (st.tab === 'talk') {
        const every = [...all, ...topics], kind = (k) => (o) => !shut(o) && o.n?.mark?.kind === k, by = { open: (o) => !shut(o), me: (o) => !shut(o) && mine(o), ask: kind('ask'), fix: kind('fix'), done: shut }
        const empty = { open: every.length ? 'Открытых веток нет.' : app ? 'Пока никто не писал о местах в прототипе.' : 'Пока никто не писал. Выберите внизу «Комментарий к точке» или «к области» либо напишите обо всём процессе.', me: 'Ваш ответ нигде не нужен.', ask: 'Открытых вопросов нет.', fix: 'Исправлять нечего.', done: 'Решённых веток ещё нет.' }
        const box = h('div', { cls: 'mlist' }), words = (o) => (o.t ? o.t.title : [o.n, ...o.card.notes.filter((y) => y.parent_id === o.n.id)].map((y) => `${y.text} ${who(y.author)}`).join(' ') + ` ${o.n.id} ${o.n.scheme?.title ?? ''} №${o.card.id}`).toLocaleLowerCase('ru')
        const fill = () => { const f = st.find.trim().toLocaleLowerCase('ru'), l = every.filter(by[st.filter]).filter((o) => !f || words(o).includes(f)); box.replaceChildren(...(l.length ? l.map((o) => (o.t ? themes([o.t])[0] : row(o))) : [h('p', { cls: 'mute' }, f ? 'Ничего не нашлось.' : empty[st.filter])])) }
        fill()
        c = [h('div', { cls: 'chips', role: 'group', 'aria-label': 'Какие ветки показать' }, [['open', 'Открытые'], ['me', 'Ждут меня'], ['ask', 'Вопросы'], ['fix', 'Исправить'], ['done', 'Решённые']].map(([k, l]) => h('button', { cls: 'chip', type: 'button', 'aria-pressed': String(st.filter === k), onclick: () => { st.filter = k; card(); panel.querySelector('.chip[aria-pressed=true]')?.focus() } }, `${l} ${every.filter(by[k]).length}`))),
          every.length > 3 && h('input', { cls: 'mfind', type: 'search', value: st.find, 'data-draft': 'talkfind', placeholder: 'Найти в обсуждении', 'aria-label': 'Найти в обсуждении', oninput: (e) => { st.find = e.target.value; fill() } }), box,
          talk.more > 0 && h('p', { cls: 'small mute' }, menu(h('button', { cls: 'link', type: 'button' }, `Ещё ${talk.more} в карточках экранов`), play.screens.filter((q) => S.list.some((y) => y.id === q.id && y.talks > y.talks_done)).map((q) => ['talk', `№${q.id}. ${q.title}`, url(q.id)]))),
          h('h3', null, app ? 'Об открытом экране' : 'Обо всём процессе'), form('all', () => ({ sheet: x().title }))]
      } else if (st.tab === 'spec') c = specSide()
      else if (st.tab === 'step' && proto()) c = screenView()
      else if (st.tab === 'step') c = n ? stepView(n) : [h('p', { cls: 'mute' }, 'Нажмите блок на схеме или выберите из списка.'), steps()]
      else c = s.notes.length ? s.notes.map((q) => h('p', { cls: 'small' }, h('b', null, `${q.code}. ${q.title}. `), q.text)) : h('p', { cls: 'mute' }, 'Пояснений к этой схеме нет')
      if (st.tab === 'notes' && s.about) c = [c, h('p', { cls: 'mute small' }, s.about)]
      panel.replaceChildren(...[seg, c].flat(9).filter(Boolean))
      panel.scrollTop = st.scroll
    }
    const steps = () => h('div', { cls: 'steplist' }, x().nodes.filter((n) => n.kind === 'step' || n.kind === 'if' || n.kind === 'group').map((n) => h('button', { cls: 'link steprow', type: 'button', onclick: () => { choose(n); now.shown.center(n.x + n.w / 2, n.y + n.h / 2); st.scroll = 0; card(); pins() } }, [n.code, ...n.marks].filter(Boolean).concat(flat(n.title)).join(' · '))))
    const stepView = (n) => {
      const to = known(n), lost = n.screens.filter((q) => !to.some((y) => y.id === q)), codes = [n.code, ...n.marks].filter(Boolean), mine = roots.filter((q) => (q.scheme.node ?? null) === n.id || (!q.scheme.lost && q.scheme.kind && q.scheme.sheet === x().title && q.scheme.x >= n.x && q.scheme.x <= n.x + n.w && q.scheme.y >= n.y && q.scheme.y <= n.y + n.h))
      const other = n.kind === 'process' ? n.text : n.kind === 'group' ? n.code : null
      return [h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, flat(n.title)), codes.map((c) => h('span', { cls: 'tag new' }, c))), n.kind !== 'process' && n.text && h('p', null, n.text), runBtn(n),
        other && list.some((q) => q.id === other) && h('p', null, h('a', { cls: 'btn', href: `#/schemes/${encodeURIComponent(other)}` }, ic('flow'), 'Открыть эту схему')),
        n.kind !== 'process' && [h('h3', null, 'Экраны'), to.length ? h('ul', { cls: 'nowlist' }, to.map((q) => h('li', null, h('a', { href: url(q.id) }, title(q))))) : h('p', { cls: 'mute small' }, 'Экрана у этого шага нет')],
        lost.length > 0 && h('p', { cls: 'mute small' }, `На платформе нет: ${lost.map((q) => `№${q}`).join(', ')}`),
        s.notes.filter((q) => codes.includes(q.code)).map((q) => h('p', { cls: 'small' }, h('b', null, `${q.code}. ${q.title}. `), q.text)),
        h('h3', null, 'Обсуждение'), threads(mine.filter((q) => !q.resolved_at)), themes(talk.themes.filter((t) => t.scheme?.node === n.id)), threads(mine.filter((q) => q.resolved_at)), form(n.id, () => ({ node: n.id }))]
    }
    /** «Открыть в прототипе»: экран один, открываем сразу, несколько, даём выбрать. */
    const runBtn = (n) => {
      const to = n.screens.filter((q) => piece.has(q))
      if (!to.length) return null
      const btn = h('button', { cls: 'btn pri sm', type: 'button', onclick: to.length === 1 ? () => runAt(to[0]) : null }, ic('proto'), 'Открыть в прототипе')
      return h('p', null, to.length === 1 ? btn : menu(btn, to.map((q) => ['proto', `№${q}. ${play.screens.find((y) => y.id === q)?.title ?? ''}`, () => runAt(q)])))
    }
    const runStep = (n) => { const to = n.screens.filter((q) => piece.has(q)); if (to.length === 1) return runAt(to[0]); choose(n); st.tab = 'step'; fold(false); card(); pins(); panel.querySelector('.btn.pri')?.focus() }
    const runAt = (id, state = '') => { st.want = { id, state }; st.view = 'proto'; if (phone()) fold(true); view() }
    const show_scheme = () => { st.view = 'scheme'; view(); move(node ?? (sheet === first ? '' : `l-${x().title}`)) }
    /** Шаг, на котором стоит экран прототипа. */
    const stepsOf = (id) => s.sheets.flatMap((q, i) => q.nodes.filter((n) => n.kind === 'step' && n.screens.includes(id)).map((n) => ({ i, n }))).sort((a, b) => (b.n.id === node) - (a.n.id === node) || (b.i === sheet) - (a.i === sheet))
    const screenView = () => {
      const r = run.running(), id = r?.at.id, known = S.list.find((q) => q.id === id), on = id ? stepsOf(id) : []
      if (!r) return h('p', { cls: 'mute' }, 'Здесь будет шаг того экрана, который открыт в прототипе.')
      return [h('h2', null, known ? title(known) : `Экран №${id}`), h('div', { cls: 'row' }, known && h('a', { cls: 'btn sm', href: url(id) }, ic('file'), 'Карточка экрана'), r.build.screens.some((q) => q.id === id && !q.accepted) && h('span', { cls: 'tag ask' }, 'Не согласовано')),
        on.length ? on.map(({ i, n }) => h('div', { cls: 'stepof' }, h('h3', null, flat(n.title), ' ', [n.code, ...n.marks].filter(Boolean).map((c) => h('span', { cls: 'tag new' }, c))), n.text && h('p', null, n.text),
          h('button', { cls: 'btn sm', type: 'button', onclick: () => { if (i !== sheet) { sheet = i; tabs() } node = n.id; show_scheme(); now.shown.center(n.x + n.w / 2, n.y + n.h / 2); pins() } }, ic('flow'), 'Показать на схеме'),
          s.notes.filter((q) => [n.code, ...n.marks].includes(q.code)).map((q) => h('p', { cls: 'small' }, h('b', null, `${q.code}. ${q.title}. `), q.text)))) : h('p', { cls: 'mute' }, own.has(id) ? 'Экран сам назвал этот процесс, но своего шага на схеме у него нет.' : 'На этой схеме экрана нет.')]
    }
    /** ТЗ открытого экрана и голос за него: смотрим прототип и согласуем, не уходя со страницы. */
    const mineLeft = () => (S.me.canVote ? play.screens.map((q) => S.list.find((y) => y.id === q.id)).filter((y) => y && canAgree(y)) : [])
    const jumpTo = (id) => { if (run.running()) return run.running().go(id); st.want = { id, state: '' }; view() }
    const specSide = () => {
      // прототипа ещё нет или сборка не удалась: читать и согласовывать ТЗ всё равно можно
      const id = run.running() ? run.running().at.id : st.want?.id || (app ? null : play.screens[0]?.id), box = h('div', { cls: 'pspec' }), known = S.list.find((q) => q.id === id)
      if (!known) return h('p', { cls: 'mute' }, 'Здесь будет ТЗ того экрана, который открыт в прототипе.')
      const fill = (c) => {
        const p = c.proposal ?? c.actual, votes = c.proposal?.votes ?? [], left = mineLeft(), at = left.findIndex((y) => y.id === id), next = left[at + 1] ?? left.find((y) => y.id !== id), people = Object.values(S.users).filter((u) => u.canVote)
        const names = (v) => votes.filter((x) => x.vote === v).map((x) => who(x.user_id)).join(', '), wait = people.filter((u) => !votes.some((x) => x.user_id === u.id)).map((u) => u.name).join(', ')
        const yes = act(async () => { const r = await api('POST', `/editions/${c.proposal.id}/vote`, { vote: 'yes' }); toast(r.accepted ? 'Согласовали все: ТЗ действует' : 'Ваше согласие записано'); if (next) st.want = { id: next.id, state: '' }; specs.clear(); await refresh() })
        box.replaceChildren(...[h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, title(known)), h('span', { cls: `tag ${c.proposal ? 'new' : c.actual ? 'ok' : 'ask'}` }, c.proposal ? (known.waits_me ? 'Ждёт вас' : 'Ждёт остальных') : c.actual ? 'Согласовано' : 'Нет ТЗ')),
          known.has_spec ? [p.why && h('p', { cls: 'small mute' }, p.why), specView(p.spec, c.proposal ? c.actual?.spec : null, fieldsOf(id))] : h('p', { cls: 'mute' }, 'ТЗ этого экрана ещё не написано.'),
          c.proposal && known.has_spec && h('p', { cls: 'small mute' }, [names('yes') && `Согласны: ${names('yes')}`, names('no') && `Против: ${names('no')}`, wait && `Ждём: ${wait}`].filter(Boolean).join('. ')),
          h('div', { cls: 'pvote' }, S.me.canVote && c.proposal && known.waits_me && (known.questions ? h('a', { cls: 'btn', href: url(id) }, ic('help'), 'Сначала ответьте на вопросы') : known.has_spec && [h('button', { cls: 'btn pri', type: 'button', onclick: yes }, ic('check'), next ? `Согласен, дальше №${next.id}` : 'Согласен'), h('button', { cls: 'btn', type: 'button', onclick: () => objectDialog(c, c.proposal) }, 'Не согласен')]),
            !known.waits_me && next && h('button', { cls: 'btn pri', type: 'button', onclick: () => jumpTo(next.id) }, `Дальше: №${next.id}`), h('a', { cls: 'btn ghost', href: url(id) }, 'Карточка экрана')),
          S.me.canVote && h('p', { cls: 'small mute' }, left.length ? `${app ? 'В прототипе' : 'В этом процессе'} ждут вас: ${left.length}` : `${app ? 'В прототипе' : 'В этом процессе'} вашего ответа ничего не ждёт.`)].flat(9).filter(Boolean))
      }
      const key = `${id}:${JSON.stringify(known.open ?? '')}:${known.state}`
      if (specs.has(key)) fill(specs.get(key))
      else { box.append(h('p', { cls: 'mute', role: 'status' }, 'Открываю ТЗ…')); api('GET', `/screens/${encodeURIComponent(id)}`).then((c) => { specs.set(key, c); if (box.isConnected) fill(c) }, (e) => box.replaceChildren(h('p', { cls: 'nope' }, e.message))) }
      return box
    }
    const bar = h('div', { cls: 'rbar' }), say = (...c) => stage.replaceChildren(h('div', { cls: 'rsay' }, c))
    const again = () => { st.want = { id: app ? '' : play.screens.find((q) => q.piece)?.id, state: '' }; run.stop(); launch() }
    const drawBar = () => {
      const r = run.running(), n = play.screens.length, here = r?.build.screens.find((q) => q.id === r.at.id), all = Object.entries(here?.states ?? {})
      const got = h('button', { cls: 'btn ghost sm', type: 'button' }, `В прототипе ${piece.size} из ${n}`)
      bar.replaceChildren(...[
        phone() && menu(h('button', { cls: 'btn sm sq rback', type: 'button', 'aria-label': 'Меню' }, ic('list')), phoneMenu()),
        r && h('b', { cls: 'cut grow', 'aria-live': 'polite' }, r.at.id ? `№${r.at.id}. ${S.list.find((q) => q.id === r.at.id)?.title ?? ''}` : 'Открываю прототип…'), !r && h('span', { cls: 'grow' }),
        r && all.length > 1 && h('select', { 'aria-label': 'Состояние экрана', onchange: (e) => r.go(r.at.id, e.target.value) }, all.map(([k, v]) => h('option', { value: k, selected: k === r.at.state }, v))),
        app && piece.size < n ? h('a', { cls: 'btn ghost sm', href: '#/screens/f-todo' }, `В прототипе ${piece.size} из ${n}`) : piece.size < n && n ? menu(got, play.missing.map((q) => ['file', `№${q}. ${play.screens.find((y) => y.id === q).title}`, url(q)])) : n > 0 && h('span', { cls: 'small mute' }, `В прототипе все ${n}`),
        here && !here.accepted && h('span', { cls: 'tag ask wideonly' }, 'Не согласовано'),
        phone() && !whole && menu(h('button', { cls: 'btn sm sq rmore', type: 'button', 'aria-label': 'Ещё действия' }, ic('more')), [!app && ['schemes', 'Схема процесса', show_scheme], ...(app ? protoMore(play) : [])]),
        phone() && h('button', { cls: 'btn sm rtalk', type: 'button', 'aria-label': 'Обсуждение', onclick: () => fold(!st.shut) }, ic('talk'), live.length ? String(live.length) : '')].flat().filter(Boolean))
    }
    /** Кнопка привела на экран другого процесса: прототип стоит, выбирает человек. */
    const cover = (r) => {
      const to = play.other[r.at.id]
      r.cover.hidden = !to
      if (!to) return r.cover.replaceChildren()
      const t = S.list.find((q) => q.id === r.at.id)
      r.cover.replaceChildren(h('div', { cls: 'rsay', role: 'alertdialog', 'aria-label': 'Другой процесс' }, h('h2', null, `Это процесс ${to.map((p) => `${p.id}. ${p.title}`).join(' или ')}`), h('p', { cls: 'mute' }, t ? title(t) : `Экран №${r.at.id}`),
        h('div', { cls: 'row' }, h('button', { cls: 'btn', type: 'button', onclick: () => r.back() }, ic('left'), 'Назад'), to.map((p, i) => h('a', { cls: `btn ${i ? '' : 'pri'}`, href: `#/schemes/${encodeURIComponent(p.id)}/p-${encodeURIComponent(r.at.id)}${r.at.state ? `?state=${encodeURIComponent(r.at.state)}` : ''}` }, `Открыть ${p.id}`)))))
      if (!r.el.hidden) r.cover.querySelector('button').focus({ preventScroll: true })
    }
    const listAll = () => h('ul', { cls: 'nowlist' }, play.screens.map((q) => h('li', null, h('a', { href: url(q.id) }, `№${q.id}. ${q.title}`), piece.has(q.id) && h('span', { cls: 'tag ok' }, 'есть'))))
    const old = () => play.before && h('a', { cls: 'btn', href: '#/proto/old' }, ic('history'), 'Прежний прототип')
    const why = () => (play.guest ? 'Собирают прототип участники проекта.' : !play.ready ? 'Служба сборки сейчас не отвечает. Схема и обсуждение работают.' : st.failed)
    /** Готовую сборку открываем сразу. Состав изменился: сначала собираем. */
    const launch = async () => {
      if (!proto()) return
      const r = run.running()
      // страница перерисована: ответы прототипа идут в новую
      if (r) Object.assign(r.on, { at: moved, look: looked })
      if (r && !st.want?.build) { stage.replaceChildren(); r.place(stage); if (st.want) use(r); drawBar(); make(); return note() }
      if (!piece.size) { drawBar(); return say(h('h2', null, app ? 'Прототип ещё не собрали' : 'Прототипа этого процесса ещё нет'), h('p', { cls: 'mute' }, app ? 'Кусочки экранов присылают агенты.' : play.screens.length ? 'Экраны процесса:' : 'На схеме не названо ни одного экрана.'), !app && listAll(), h('div', { cls: 'row' }, old())) }
      if (play.stale && play.ready && !play.guest && !st.failed) {
        drawBar(); say(h('p', { role: 'status' }, ic('proto'), ' Собираю прототип, это несколько секунд…'))
        st.making ??= api('POST', '/builds', app ? { quiet: true } : { process: s.id }).then(() => (st.failed = null), (e) => { st.failed = e.message }).finally(() => { st.making = null })
        await st.making
        if (st.of === s.id) await refresh()
        return
      }
      const b = play.build, can = b?.screens.filter((q) => own.has(q.id)) ?? []
      if (!can.length) { drawBar(); return say(h('h2', null, 'Прототип сейчас не открыть'), h('p', { cls: 'warn', role: 'status' }, ic('alert'), why() ?? 'Готовой сборки с экранами этого процесса ещё нет.'), listAll(), h('div', { cls: 'row' }, old())) }
      mount(b)
    }
    const mount = (b, w = st.want) => {
      const has = (id) => b.screens.some((q) => q.id === id), begin = app ? '' : play.screens.find((q) => has(q.id))?.id
      const id = w?.id || begin, on = { at: moved, look: looked }
      stage.replaceChildren()
      if (w?.side) st.side = w.side; else if (w?.note || w?.build) st.side = 'phone'
      const r = run.start(h, { process: s.id, build: b, first: id, state: w?.state, other: play.other, later: null, side: st.side, on })
      if (w?.x !== undefined) r.pin = { id, state: w.state, x: w.x, y: w.y }
      st.want = null
      r.place(stage); drawBar(); note()
      // прежняя сборка не сообщает размеры: отметок поверх неё нет, ветку раскрываем в панели
      setTimeout(() => { if (show_spot && run.running() === r && !r.look) { st.wide = show_spot.n.id; show_spot = null; st.tab = 'talk'; card() } }, 2500)
    }
    /** Открыта другая ветка или экран: рамку не перезагружаем. */
    const use = async (r) => {
      const w = st.want; st.want = null
      if (w.x === undefined) return w.id && r.go(w.id, w.state)
      if ((w.side ?? 'phone') !== st.side) { st.side = w.side ?? 'phone'; r.turn(st.side) }
      r.show(w); looked()
    }
    /** Прототип сказал, какая часть экрана видна: отметки встают на места. Ждали ветку: открываем её. */
    const looked = () => {
      if (!proto()) return
      if (!brd || !brd.layer.isConnected) make(); else brd.paint()
      const q = show_spot
      if (q && brd && over.ready() && over.holds(q)) { show_spot = null; setTimeout(() => { if (proto()) { make(); brd?.reveal(q) } }, 120) }
    }
    const note = () => {
      const r = run.running(), t = !r ? null : play.build && r.build.n !== play.build.n ? 'fresh' : play.stale ? 'stale' : null
      bar.parentNode?.querySelector('.rnote')?.remove()
      if (!t) return
      bar.after(h('div', { cls: 'rnote', role: 'status' }, h('span', { cls: 'grow' }, t === 'fresh' ? (r.build.n > play.build.n ? '' : `Открыта сборка ${r.build.n}, есть новее.`) : why() ? `Это сборка ${r.build.n}, экраны с тех пор изменились. ${why()}` : `Экраны изменились, открыта сборка ${r.build.n}.`),
        (t === 'fresh' || !why()) && h('button', { cls: 'btn sm', type: 'button', onclick: () => { st.want = { ...r.at }; run.stop(); launch() } }, 'Обновить')))
      r.fit()
    }
    const moved = (at) => {
      const r = run.running()
      if (!proto()) return
      cover(r); drawBar(); brd?.drawWin(); brd?.paint()
      const q = new URLSearchParams(at.state && { state: at.state })
      move(`p-${at.id}`, q.size ? `?${q}` : '')
      const f = stepsOf(at.id)[0]
      if (f && !(node && find(node)?.n.screens.includes(at.id))) node = f.n.id
      if (st.tab === 'step' || st.tab === 'spec') { st.scroll = 0; card() }
    }
    /** Переключатель: схема и прототип по очереди занимают одно место, панель общая. */
    const view = () => {
      const on = proto()
      wrap.hidden = on; stage.hidden = !on; bar.hidden = !on
      root.classList.toggle('runs', on)
      for (const b of sides.children) b.setAttribute('aria-pressed', String((b.dataset.k === 'proto') === on))
      seg.hidden = on
      if (brd) { brd.close(); brd = null }
      if (on) { move(st.want?.id || run.running() ? `p-${st.want?.id ?? run.running().at.id}` : 'p-', (st.want?.id ? st.want : run.running()?.at)?.state ? `?state=${encodeURIComponent((st.want?.id ? st.want : run.running().at).state)}` : ''); if (st.want?.build && missingState(st.want)) openOld(st.want); else { if (st.want) delete st.want.build; launch() } } else { run.hide(); bar.parentNode?.querySelector('.rnote')?.remove(); if (!now) paint(); make(); requestAnimationFrame(() => pins()) }
      card()
    }
    const missingState = (w) => w.state && play.build && w.build !== play.build.n && !Object.hasOwn(play.build.screens.find((q) => q.id === w.id)?.states ?? {}, w.state)
    const openOld = act2(async (w) => { const b = await api('GET', `/builds/${w.build}`); run.stop(); mount(b, w) })
    const sides = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Вид' }, [['scheme', 'Схема'], ['proto', 'Прототип']].map(([k, l]) => h('button', { type: 'button', 'data-k': k, onclick: () => { if (st.view === k) return; if (k === 'scheme') return show_scheme(); st.view = k; view() } }, l)))
    const paint = () => {
      const key = `${s.id}:${sheet}:${JSON.stringify(x()).length}`
      if (now?.key === key) { wrap.querySelector('#scheme').replaceWith(now.el); Object.assign(now, { pick, pins, stop, node }); return }
      now?.shown?.close()
      const el = h('div', { id: 'scheme' })
      wrap.querySelector('#scheme').replaceWith(el)
      now = { id: s.id, sheet, key, el, pick, pins, stop, node }
      now.shown = show(cb, el, x(), (n) => now?.pick(n), () => now?.pins())
    }
    const seg = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Лист схемы' })
    const tabs = () => seg.replaceChildren(...s.sheets.map((q, i) => h('button', { type: 'button', 'aria-pressed': String(i === sheet), onclick: () => { sheet = i; node = null; choose(null); tabs(); paint(); make(); card(); pins() } }, q.title)))
    tabs()
    const name = (q) => (q.id === 'Общая' ? 'Общая схема' : `${q.id}. ${q.title}`)
    const grip = gripOf({ label: 'Ширина обсуждения', name: 'panel', min: 300, max: 760, start: 400, side: 'right', fold: () => fold(true) })
    const main = h('div', { cls: 'pmain' }, bar, wrap, stage)
    body.append(main, grip, panel)
    const vote = play && !app && agreeSet({ title: `${s.id}. ${s.title}`, what: 'процесс', screens: play.screens, talks: live.length, asks: live.filter((o) => ['ask', 'fix'].includes(o.n?.mark?.kind)).map((o) => ({ fix: o.n.mark.kind === 'fix', text: o.n.text.replace(/\s+/g, ' ').slice(0, 90), href: linkOf(o) })) })
    // на телефоне сверху две строки: процесс и вид, остальное в «⋯»
    const more = app ? protoMore(play) : phone() ? [vote && ['review', 'Согласовать процесс', () => vote.querySelector('button')?.click()], ...(s.sheets.length > 1 ? s.sheets.map((q, i) => ['flow', q.title, () => seg.children[i].click()]) : []), ['fit', 'Весь экран', () => full(!root.classList.contains('full'))]].filter((q) => q && (q[1] !== 'Согласовать процесс' || vote.querySelector('button'))) : []
    const dots = more.length > 0 && menu(h('button', { cls: 'btn sm sq', type: 'button', 'aria-label': 'Ещё действия' }, ic('more')), more)
    shell('schemes', h('div', { cls: 'ptop' }, h('h1', { cls: app ? 'keep' : null }, app ? 'Всё приложение' : 'Процессы'), !app && h('div', { cls: 'pchoice' }, combo(list.map((q) => [q.id, name(q)]), s.id, 'Процесс', (v) => { if (v && v !== s.id) location.hash = `#/schemes/${encodeURIComponent(v)}${proto() ? '/p-' : ''}` }).el), app ? null : whole ? h('a', { cls: 'btn sm', href: '#/proto' }, ic('proto'), 'Весь прототип') : sides, !phone() && s.sheets.length > 1 && seg, h('span', { cls: 'grow' }), !phone() && vote, talkBtn, dots), body)
    fold(st.shut)
    if (!proto()) paint()
    view()
    if (show_note) { const n = roots.find((q) => q.id === show_note); show_note = null; if (n) goTo(onSheet(n) ?? { card: talk, n, bare: true }) }
  }
  function act2(fn) { return (...a) => fn(...a).catch((e) => toast(e.message)) }
}
