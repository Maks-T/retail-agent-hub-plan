// Страница «Процессы»: схема на всё окно, справа обсуждение, шаг и пояснения.
import { show } from './adapter.js'
import * as run from './run.js'

let CB = null
const library = () => (CB ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/schemes/cad-blueprint.iife.js'; s.onload = () => ok(window.CadBlueprint); s.onerror = () => { CB = null; no(new Error('Библиотека схем не загрузилась')) }; document.head.append(s) }))
/** Рисунок живёт между обновлениями страницы: иначе живое событие сбрасывало бы увеличение. */
let now = null
const phone = () => matchMedia('(max-width: 999px)').matches
/** Что открыто в панели. Не зависит от обновлений страницы. */
const st = { tab: 'talk', shut: null, at: null, spot: null, mark: null, scroll: 0, view: 'scheme', side: 'phone', filter: 'open', place: null, want: null, making: null, failed: null }
const root = document.documentElement
/** Прочитанные ТЗ: пока голосов и редакций не прибавилось, второй раз не спрашиваем. */
const specs = new Map()
export const leave = () => { now?.shown?.close(); now = null; run.stop(); Object.assign(st, { at: null, view: 'scheme', place: null, want: null, failed: null }); root.classList.remove('runs'); full(false) }

/** На весь экран разворачиваем страницу целиком, а не схему: тогда уведомления, меню и окна остаются видны. Где браузер не умеет, схема просто закрывает окно. */
export function full(on) {
  root.classList.toggle('full', on)
  if (on) root.requestFullscreen?.().catch(() => {})
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) root.classList.remove('full') })
addEventListener('keydown', (e) => {
  if ((!now && st.view !== 'proto') || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open],[popover]:popover-open')) return
  if (e.code === 'KeyF') { e.preventDefault(); full(!root.classList.contains('full')) }
  if (e.key === 'Escape') { if (run.running()?.marking) st.unmark?.(); else if (st.mark) now.stop(); else if (root.classList.contains('full')) full(false) }
})
const flat = (s) => s.replace(/\s+/g, ' ').trim()

export async function schemesPage(K, path) {
  const { S, h, ic, api, act, shell, full: title, url, menu, combo, toast, threadView, noteForm, gripOf, plural, refresh, agreeSet, canAgree, specView, fieldsOf, objectDialog, name: who, prefs, phoneMenu, protoMore } = K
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
  if (now?.id !== s.id && st.of !== s.id) { st.spot = st.place = st.want = st.failed = null; st.filter = 'open'; if (!at?.startsWith('p-')) st.view = 'scheme'; if (st.at === null || !at) st.tab = 'talk' }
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
    else if (spot) { const r = spot.card.notes.find((q) => q.id === (spot.n.parent_id ?? spot.n.id)); st.view = 'proto'; st.want = { ...r.place, id: spot.card.id, note: spot.n.id }; show_spot = spot.n.id; st.tab = 'talk'; st.shut = phone(); if (r.resolved_at) { S.open.add(r.id); st.filter = 'done' } }
    else if (note) {
      const n = talk.notes.find((x) => x.id === Number(note[1])), r = n && (roots.find((x) => x.id === (n.parent_id ?? n.id)))
      const theme = talk.themes.find((t) => t.note_ids.includes(Number(note[1])))
      if (theme) { location.replace(`#/t/${theme.id}/${at}`); return () => {} }
      if (r) { show_note = n.id; const f = r.scheme.node && find(r.scheme.node), i = s.sheets.findIndex((x) => x.title === r.scheme.sheet); if (f) { sheet = f.i; node = f.n.id } else if (i >= 0) sheet = i; st.view = 'scheme'; st.tab = 'talk'; st.shut = false; st.filter = r.resolved_at ? 'done' : 'open'; if (r.resolved_at) S.open.add(r.id) }
      else toast('Этого комментария больше нет')
    } else if (tab) { const i = s.sheets.findIndex((x) => x.title === tab[1]); sheet = i < 0 ? first : i; st.view = 'scheme' }
    else { st.view = 'scheme'; const f = find(at); if (f) { sheet = f.i; node = f.n.id; st.tab = 'step'; st.shut = false } else toast('Этого блока больше нет на схеме') }
  }
  st.at = path
  const move = (to, raw = '') => { const p = `${app ? '#/proto' : `#/schemes/${encodeURIComponent(s.id)}`}${to && !(app && to === 'p-') ? `/${encodeURIComponent(to)}` : ''}${raw}`; if (location.hash === p) return; history.replaceState(null, '', p); st.at = p.slice(1); K.moved() }

  return () => {
    const x = () => s.sheets[sheet]
    const wrap = h('div', { id: 'wrap' }, h('div', { id: 'scheme' }))
    const panel = h('aside', { cls: 'ppan', 'aria-label': 'Обсуждение схемы', onscroll: () => { st.scroll = panel.scrollTop } })
    const body = h('div', { cls: 'pbody' }), stage = h('div', { id: 'stage' })
    const proto = () => st.view === 'proto'
    const badge = h('span', { cls: 'small mute zoomed', 'aria-live': 'off' })
    const fold = (on) => { st.shut = on; body.classList.toggle('shut', on); talkBtn.setAttribute('aria-expanded', String(!on)) }
    const talkBtn = h('button', { cls: 'btn sm', type: 'button', onclick: () => { fold(!st.shut); if (!st.shut) panel.querySelector('button')?.focus() } }, ic('talk'), `Обсуждение${live.length ? `: ${live.length}` : ''}`)
    const choose = (n) => { node = n?.id ?? null; if (now) now.node = node; if (!proto()) move(node ?? (sheet === first ? '' : `l-${x().title}`)) }

    const pick = (nid) => {
      const n = x().nodes.find((q) => q.id === nid)
      if (!n || ['start', 'end', 'break'].includes(n.kind)) return
      if (st.mark?.rebind) return rebind(st.mark.rebind, { process: s.id, node: n.id })
      if (st.mark) return
      choose(n); st.tab = 'step'; st.scroll = 0
      // палец ещё на экране: без паузы нажатие досталось бы ссылке в открывшейся панели
      setTimeout(() => { fold(false); card(); pins() }, phone() ? 120 : 0)
    }
    const rebind = act2(async (note, to) => { await api('PATCH', `/notes/${note}`, { scheme: to }); stop(); toast('Ветка привязана'); await refresh() })
    const stop = () => { st.mark = null; wrap.classList.remove('mark') }
    const start = (m, text) => { st.mark = m; wrap.classList.add('mark'); if (phone()) fold(true); toast(text) }
    wrap.addEventListener('click', (e) => {
      if (!st.mark?.spot || e.target.closest('.pin')) return
      const r = wrap.getBoundingClientRect(), [px, py] = now.shown.from(e.clientX - r.left, e.clientY - r.top)
      stop()
      st.spot = { sheet: x().title, x: Math.max(0, Math.min(x().w, px)), y: Math.max(0, Math.min(x().h, py)) }
      setTimeout(() => { st.tab = 'talk'; fold(false); card(); pins(); panel.querySelector('textarea')?.focus() }, phone() ? 120 : 0)
    })

    /** Счётчики незакрытых веток поверх схемы. */
    const pins = () => {
      if (!now?.shown) return
      wrap.querySelectorAll('.pin').forEach((q) => q.remove())
      badge.textContent = `${Math.round(now.shown.scale() * 100)}%`
      const by = new Map(), put = (key, xy, n) => { const o = by.get(key) ?? { xy, list: [] }; o.list.push(n); by.set(key, o) }
      for (const n of [...roots.filter((r) => !r.resolved_at), ...talk.themes.filter((t) => t.state !== 'closed' && t.scheme)]) {
        const p = n.scheme, q = p.node && x().nodes.find((y) => y.id === p.node)
        if (q) put(q.id, [q.x + q.w - 34, q.y + q.h], n)
        else if (!p.node && p.x !== null && p.sheet === x().title) put(`n${n.id}`, [p.x, p.y], n)
      }
      const pin = (cls, xy, text, label, go) => { const b = h('button', { cls: `pin ${cls}`, type: 'button', 'aria-label': label, onclick: go }, text), [px, py] = now.shown.at(...xy); b.style.left = `${px}px`; b.style.top = `${py}px`; wrap.append(b) }
      for (const [key, o] of by) pin('', o.xy, String(o.list.length), `Незакрытых веток: ${o.list.length}`, () => { const q = x().nodes.find((y) => y.id === key); if (q) { choose(q); st.tab = 'step' } else st.tab = 'talk'; fold(false); card(); pins(); if (!q) reveal(o.list[0].id) })
      for (const q of x().nodes) if (q.kind === 'step' && q.screens.some((y) => piece.has(y))) { pin('got', [q.x + 16, q.y + q.h], '', `«${flat(q.title)}»: экран есть в прототипе, открыть`, () => runStep(q)); wrap.lastChild.append(ic('proto')) }
      if (st.spot?.sheet === x().title) pin('new', [st.spot.x, st.spot.y], '+', 'Новое место', () => {})
      for (const q of wrap.querySelectorAll('.picked')) q.classList.remove('picked')
      if (node) for (const q of wrap.querySelectorAll(`[data-id="${CSS.escape(node)}"]`)) q.classList.add('picked')
    }
    const reveal = (note) => { const el = document.getElementById(`at-note-${note}`); if (!el) return; for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; el.scrollIntoView({ block: 'nearest' }); el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 3000) }
    /** Ветка показывает своё место. */
    const goTo = (n) => {
      if (proto()) show_scheme()
      const p = n.scheme, f = p.node && find(p.node), i = f ? f.i : s.sheets.findIndex((y) => y.title === p.sheet)
      if (p.lost || i < 0) return
      if (i !== sheet) { sheet = i; tabs(); paint() }
      if (f) { choose(f.n); now.shown.center(f.n.x + f.n.w / 2, f.n.y + f.n.h / 2) } else if (p.x !== null) now.shown.center(p.x, p.y)
      if (phone()) fold(true)
      pins()
    }

    const place = (p) => ({ process: s.id, ...p })
    const threads = (all) => all.map((n) => !n.scheme ? spotThread(n) : h('div', { cls: `sthread ${n.scheme.lost ? 'lost' : ''}` },
      h('div', { cls: 'row small' }, h('button', { cls: 'link', type: 'button', disabled: !!n.scheme.lost || (!n.scheme.node && n.scheme.x === null), onclick: () => goTo(n) }, ic(n.scheme.node ? 'flow' : 'pin'), n.scheme.title ?? (n.scheme.x === null ? `Вся схема, «${n.scheme.sheet}»` : `Место на листе «${n.scheme.sheet}»`)),
        n.scheme.lost && [h('span', { cls: 'tag ask' }, `${n.scheme.lost[0].toUpperCase()}${n.scheme.lost.slice(1)}`), (S.me.canVote || n.author === S.me.id) && menu(h('button', { cls: 'btn sm', type: 'button' }, 'Привязать'), [...n.scheme.like.map((q) => ['flow', `К блоку «${q.title}», ${q.sheet}`, () => rebind(n.id, { process: s.id, node: q.node })]), ['pin', 'Указать блок на схеме', () => start({ rebind: n.id }, 'Нажмите блок, к которому относится ветка')], ['talk', 'Ко всей схеме', () => rebind(n.id, { process: s.id, sheet: x().title })]])]),
      threadView(talk, n)))
    /** Ветка места в прототипе: обычный комментарий карточки экрана. */
    const spotThread = ({ card, n }) => { const old = play.build && n.place.build !== play.build.n
      return h('div', { cls: 'sthread' }, h('div', { cls: 'row small' }, h('button', { cls: 'link', type: 'button', 'aria-label': `Показать место: экран №${card.id}`, onclick: () => showSpot(card, n) }, ic('proto'), `№${card.id}${stateName(card.id, n.place.state)}`),
        n.place.side && h('span', { cls: 'tag' }, 'Планшет'), old && h('small', { cls: 'mute' }, `писали к сборке ${n.place.build}`), h('a', { cls: 'small', href: `${url(card.id)}/note-${n.id}` }, 'В карточке')), threadView(card, n)) }
    const stateName = (id, k) => { const all = play.build?.screens.find((q) => q.id === id)?.states ?? {}; return k && Object.keys(all).length > 1 && all[k] ? `, ${all[k]}` : '' }
    /** Одна форма на оба вида: набранный текст не теряется, меняется только то, к чему он относится. */
    const target = () => (st.place ? { id: st.place.id, place: { build: run.running()?.build.n ?? play.build.n, state: st.place.state, x: st.place.x, y: st.place.y, side: st.place.side } } : app && run.running()?.at.id ? { id: run.running().at.id } : null)
    const form = (key, p) => noteForm({ ...talk, draft: `scheme:${s.id}:${key}`, place: () => place(p()), target: () => key === 'all' && target(), sent: () => { st.spot = st.place = null; run.running()?.mark(false) } })
    const themes = (all) => all.map((t) => h('a', { cls: 'topic', href: `#/t/${t.id}` }, ic('layers'), h('span', { cls: 'grow' }, h('b', null, t.title), h('small', { cls: 'mute' }, ` Общая тема${t.scheme?.title ? `, ${t.scheme.title}` : ''}`)), h('span', { cls: 'tag' }, plural(t.screens.length, 'экран', 'экрана', 'экранов'))))
    const card = () => {
      const n = proto() ? null : node && x().nodes.find((q) => q.id === node)
      if (st.tab === 'spec' && !proto()) st.tab = 'step'
      if (app && !['talk', 'spec'].includes(st.tab)) st.tab = 'spec'
      const seg = h('div', { cls: 'row ptabs' }, h('div', { cls: 'seg grow', role: 'group', 'aria-label': 'Панель' }, [proto() && ['spec', 'ТЗ'], ['talk', `Обсуждение${live.length ? ` ${live.length}` : ''}`], !app && ['step', s.id === 'Общая' ? 'Часть' : 'Шаг'], !app && ['notes', 'Пояснения']].filter(Boolean).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(st.tab === k), onclick: () => { st.tab = k; st.scroll = 0; card() } }, l))), h('button', { cls: 'icon', type: 'button', 'aria-label': 'Свернуть обсуждение', onclick: () => { fold(true); talkBtn.focus() } }, ic('x')))
      let c
      if (st.tab === 'talk') {
        const every = [...all, ...topics], by = { open: (o) => !shut(o), me: (o) => !shut(o) && mine(o), done: shut }, list = every.filter(by[st.filter])
        const empty = { open: every.length ? 'Открытых веток нет.' : app ? 'Пока никто не писал о местах в прототипе.' : 'Пока никто не писал. Напишите о процессе целиком, о шаге или о месте на схеме и в прототипе.', me: 'Ваш ответ нигде не нужен.', done: 'Решённых веток ещё нет.' }
        c = [h('div', { cls: 'chips', role: 'group', 'aria-label': 'Какие ветки показать' }, [['open', 'Открытые'], ['me', 'Ждут меня'], ['done', 'Решённые']].map(([k, l]) => h('button', { cls: 'chip', type: 'button', 'aria-pressed': String(st.filter === k), onclick: () => { st.filter = k; card(); panel.querySelector('.chip[aria-pressed=true]')?.focus() } }, `${l} ${every.filter(by[k]).length}`))),
          list.length ? list.map((o) => (o.t ? themes([o.t]) : threads([o.card === talk ? o.n : o]))) : h('p', { cls: 'mute' }, empty[st.filter]),
          talk.more > 0 && h('p', { cls: 'small mute' }, menu(h('button', { cls: 'link', type: 'button' }, `Ещё ${talk.more} в карточках экранов`), play.screens.filter((q) => S.list.some((y) => y.id === q.id && y.talks > y.talks_done)).map((q) => ['talk', `№${q.id}. ${q.title}`, url(q.id)]))),
          h('div', { cls: 'row' }, st.place ? [h('span', { cls: 'tag new' }, ic('pin'), `№${st.place.id}${stateName(st.place.id, st.place.state)}: место выбрано`), h('button', { cls: 'btn ghost sm', type: 'button', onclick: () => { st.place = null; run.running()?.mark(false); card() } }, 'Убрать')]
            : proto() ? [run.running() && h('button', { cls: 'btn sm', type: 'button', onclick: markSpot }, ic('pin'), 'Указать место на экране'), h('small', { cls: 'mute' }, app ? 'Без места комментарий будет об открытом экране' : 'Без места комментарий будет о процессе целиком')] : st.spot ? [h('span', { cls: 'tag new' }, ic('pin'), 'Место выбрано'), h('button', { cls: 'btn ghost sm', type: 'button', onclick: () => { st.spot = null; card(); pins() } }, 'Убрать')] : h('button', { cls: 'btn sm', type: 'button', onclick: () => start({ spot: true }, 'Нажмите место на схеме. Отменить: Esc') }, ic('pin'), 'Указать место')),
          form('all', () => st.spot ?? { sheet: x().title })]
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
      const to = known(n), lost = n.screens.filter((q) => !to.some((y) => y.id === q)), codes = [n.code, ...n.marks].filter(Boolean), mine = roots.filter((q) => q.scheme.node === n.id)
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
    /** Место ветки: тот же экран, состояние и ширина. Состояния больше нет: открываем ту сборку, к которой писали. */
    const showSpot = (c, n) => { st.want = { ...n.place, id: c.id }; st.view = 'proto'; if (phone()) fold(true); view() }
    const markSpot = () => { st.place = null; run.running().mark(true); st.tab = 'talk'; if (phone()) fold(true); toast('Нажмите место на экране. Отменить: Esc') }
    st.unmark = () => { run.running()?.mark(false); toast('Отменено') }
    /** Шаг, на котором стоит экран прототипа. */
    const stepsOf = (id) => s.sheets.flatMap((q, i) => q.nodes.filter((n) => n.kind === 'step' && n.screens.includes(id)).map((n) => ({ i, n }))).sort((a, b) => (b.n.id === node) - (a.n.id === node) || (b.i === sheet) - (a.i === sheet))
    const screenView = () => {
      const r = run.running(), id = r?.at.id, known = S.list.find((q) => q.id === id), on = id ? stepsOf(id) : []
      if (!r) return h('p', { cls: 'mute' }, 'Здесь будет шаг того экрана, который открыт в прототипе.')
      return [h('h2', null, known ? title(known) : `Экран №${id}`), h('div', { cls: 'row' }, known && h('a', { cls: 'btn sm', href: url(id) }, ic('file'), 'Карточка экрана'), h('button', { cls: 'btn sm', type: 'button', onclick: markSpot }, ic('pin'), 'Указать место на экране'), r.build.screens.some((q) => q.id === id && !q.accepted) && h('span', { cls: 'tag ask' }, 'Не согласовано')),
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
        r && h('div', { cls: 'seg wideonly', role: 'group', 'aria-label': 'Ширина' }, [['phone', 'Телефон'], ['tablet', 'Планшет']].map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(st.side === k), onclick: () => { st.side = k; r.turn(k); drawBar() } }, l))),
        r && !phone() && h('button', { cls: 'btn sm', type: 'button', 'aria-label': 'Начать заново', onclick: again }, ic('undo'), h('span', { cls: 'wideonly' }, 'Начать заново')),
        here && !here.accepted && h('span', { cls: 'tag ask wideonly' }, 'Не согласовано'),
        phone() && !whole && menu(h('button', { cls: 'btn sm sq rmore', type: 'button', 'aria-label': 'Ещё действия' }, ic('more')), [!app && ['schemes', 'Схема процесса', show_scheme], r && ['spot', 'Указать место на экране', markSpot], r && ['undo', 'Начать заново', again], ...(app ? protoMore(play) : [])]),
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
      if (r) Object.assign(r.on, { at: moved, mark: marked })
      if (r && !st.want?.build) { stage.replaceChildren(); r.place(stage); if (st.want) use(r); drawBar(); return note() }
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
      const id = w?.id || begin, on = { at: moved, mark: marked }
      stage.replaceChildren()
      if (w?.side) st.side = w.side; else if (w?.note || w?.build) st.side = 'phone'
      const r = run.start(h, { process: s.id, build: b, first: id, state: w?.state, other: play.other, later: null, side: st.side, on })
      if (w?.x !== undefined) r.pin = { id, state: w.state, x: w.x, y: w.y }
      st.want = null
      r.place(stage); drawBar(); note()
    }
    /** Открыта другая ветка или экран: рамку не перезагружаем. */
    const use = async (r) => {
      const w = st.want; st.want = null
      if (w.x === undefined) return w.id && r.go(w.id, w.state)
      if ((w.side ?? 'phone') !== st.side) { st.side = w.side ?? 'phone'; r.turn(st.side) }
      r.show(w)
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
      cover(r); drawBar()
      const q = new URLSearchParams(at.state && { state: at.state })
      move(`p-${at.id}`, q.size ? `?${q}` : '')
      const f = stepsOf(at.id)[0]
      if (f && !(node && find(node)?.n.screens.includes(at.id))) node = f.n.id
      if (st.tab === 'step' || st.tab === 'spec') { st.scroll = 0; card() }
    }
    const marked = (p) => { if (!own.has(p.id) && !S.list.some((q) => q.id === p.id)) return toast('Такого экрана на платформе нет'); st.place = { ...p, side: phone() ? undefined : st.side === 'tablet' ? 'tablet' : undefined }; st.tab = 'talk'; fold(false); card(); panel.querySelector('textarea')?.focus() }
    /** Переключатель: схема и прототип по очереди занимают одно место, панель общая. */
    const view = () => {
      const on = proto()
      wrap.hidden = on; stage.hidden = !on; bar.hidden = !on
      root.classList.toggle('runs', on)
      for (const b of sides.children) b.setAttribute('aria-pressed', String((b.dataset.k === 'proto') === on))
      for (const q of tools) q.hidden = on
      if (on) { move(st.want?.id || run.running() ? `p-${st.want?.id ?? run.running().at.id}` : 'p-', (st.want?.id ? st.want : run.running()?.at)?.state ? `?state=${encodeURIComponent((st.want?.id ? st.want : run.running().at).state)}` : ''); if (st.want?.build && missingState(st.want)) openOld(st.want); else { if (st.want) delete st.want.build; launch() } } else { run.hide(); bar.parentNode?.querySelector('.rnote')?.remove(); if (!now) paint(); requestAnimationFrame(() => pins()) }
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
    const zoom = (icon, label, f) => h('button', { cls: 'btn sq sm wideonly', type: 'button', 'aria-label': label, onclick: () => now.shown.viewer.zoomBy(f) }, ic(icon))
    const seg = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Лист схемы' })
    const tabs = () => seg.replaceChildren(...s.sheets.map((q, i) => h('button', { type: 'button', 'aria-pressed': String(i === sheet), onclick: () => { sheet = i; node = null; choose(null); tabs(); paint(); card(); pins() } }, q.title)))
    tabs()
    const name = (q) => (q.id === 'Общая' ? 'Общая схема' : `${q.id}. ${q.title}`)
    const grip = gripOf({ label: 'Ширина обсуждения', name: 'panel', min: 300, max: 760, start: 400, side: 'right', fold: () => fold(true) })
    body.append(h('div', { cls: 'pmain' }, bar, wrap, stage), grip, panel)
    const tools = [zoom('minus', 'Уменьшить', 1 / 1.3), badge, zoom('plus', 'Увеличить', 1.3), h('button', { cls: 'btn sm wideonly', type: 'button', onclick: () => now.shown.viewer.fitToView() }, 'Целиком'), s.sheets.length > 1 && seg].filter(Boolean)
    const vote = play && !app && agreeSet({ title: `${s.id}. ${s.title}`, what: 'процесс', screens: play.screens, talks: live.length })
    const wide = h('button', { cls: 'btn sm', type: 'button', title: 'Клавиша F, выход Esc', onclick: () => full(!root.classList.contains('full')) }, h('span', { cls: 'notfull' }, 'Весь экран'), h('span', { cls: 'isfull' }, 'Свернуть'))
    // на телефоне сверху две строки: процесс и вид, остальное в «⋯»
    const more = app ? protoMore(play) : phone() ? [vote && ['review', 'Согласовать процесс', () => vote.querySelector('button')?.click()], ...(s.sheets.length > 1 ? s.sheets.map((q, i) => ['flow', q.title, () => seg.children[i].click()]) : []), ['fit', 'Весь экран', () => full(!root.classList.contains('full'))]].filter((q) => q && (q[1] !== 'Согласовать процесс' || vote.querySelector('button'))) : []
    const dots = more.length > 0 && menu(h('button', { cls: 'btn sm sq', type: 'button', 'aria-label': 'Ещё действия' }, ic('more')), more)
    shell('schemes', h('div', { cls: 'ptop' }, h('h1', { cls: app ? 'keep' : null }, app ? 'Всё приложение' : 'Процессы'), !app && h('div', { cls: 'pchoice' }, combo(list.map((q) => [q.id, name(q)]), s.id, 'Процесс', (v) => { if (v && v !== s.id) location.hash = `#/schemes/${encodeURIComponent(v)}${proto() ? '/p-' : ''}` }).el), app ? null : whole ? h('a', { cls: 'btn sm', href: '#/proto' }, ic('proto'), 'Весь прототип') : sides, !phone() && s.sheets.length > 1 && seg, h('span', { cls: 'grow' }), !phone() && vote, !app && tools.filter((q) => q !== seg), !phone() && wide, talkBtn, dots), body)
    fold(st.shut)
    if (!proto()) paint()
    view()
    if (show_spot) { const n = show_spot; show_spot = null; if (!phone()) reveal(n) }
    if (show_note) { const n = show_note; show_note = null; const r = roots.find((q) => q.id === n || talk.notes.find((y) => y.id === n)?.parent_id === q.id); if (r && !r.scheme.lost && !phone()) { const f = r.scheme.node && find(r.scheme.node); if (f) now.shown.center(f.n.x + f.n.w / 2, f.n.y + f.n.h / 2); else if (r.scheme.x !== null) now.shown.center(r.scheme.x, r.scheme.y) } reveal(n) }
  }
  function act2(fn) { return (...a) => fn(...a).catch((e) => toast(e.message)) }
}
