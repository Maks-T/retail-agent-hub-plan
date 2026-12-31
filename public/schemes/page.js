// Страница «Процессы»: схема на всё окно, справа обсуждение, шаг и пояснения.
import { show } from './adapter.js'

let CB = null
const library = () => (CB ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/schemes/cad-blueprint.iife.js'; s.onload = () => ok(window.CadBlueprint); s.onerror = () => { CB = null; no(new Error('Библиотека схем не загрузилась')) }; document.head.append(s) }))
/** Рисунок живёт между обновлениями страницы: иначе живое событие сбрасывало бы увеличение. */
let now = null
const phone = () => matchMedia('(max-width: 999px)').matches
/** Что открыто в панели. Не зависит от обновлений страницы. */
const st = { tab: 'talk', shut: null, at: null, spot: null, mark: null, scroll: 0 }
const root = document.documentElement
export const leave = () => { now?.shown?.close(); now = null; st.at = null; full(false) }

/** На весь экран разворачиваем страницу целиком, а не схему: тогда уведомления, меню и окна остаются видны. Где браузер не умеет, схема просто закрывает окно. */
export function full(on) {
  root.classList.toggle('full', on)
  if (on) root.requestFullscreen?.().catch(() => {})
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) root.classList.remove('full') })
addEventListener('keydown', (e) => {
  if (!now || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open],[popover]:popover-open')) return
  if (e.code === 'KeyF') { e.preventDefault(); full(!root.classList.contains('full')) }
  if (e.key === 'Escape') { if (st.mark) now.stop(); else if (root.classList.contains('full')) full(false) }
})
const flat = (s) => s.replace(/\s+/g, ' ').trim()

export async function schemesPage(K, path) {
  const { S, h, ic, api, act, shell, full: title, url, menu, combo, toast, threadView, noteForm, gripOf, plural, refresh } = K
  const [, , id, at] = path.split('/').map(decodeURIComponent)
  const [list, cb] = await Promise.all([api('GET', '/processes'), library()])
  if (!list.length) { leave(); return () => shell('schemes', h('h1', null, 'Процессы'), h('div', { cls: 'empty' }, ic('flow'), 'Схем пока нет. Их заносит владелец сервера командой plan processes')) }
  const pid = encodeURIComponent(id || list[0].id)
  const [s, talk] = await Promise.all([api('GET', `/processes/${pid}`), api('GET', `/processes/${pid}/notes`)])
  const roots = talk.notes.filter((n) => !n.parent_id), live = roots.filter((n) => !n.resolved_at)
  const known = (n) => n.screens.map((x) => S.list.find((y) => y.id === x)).filter(Boolean)
  const find = (node) => { for (const [i, x] of s.sheets.entries()) { const n = x.nodes.find((q) => q.id === node); if (n) return { i, n } } return null }
  const first = Math.max(0, s.sheets.findIndex((x) => /как будет/i.test(x.title)))
  if (st.shut === null) st.shut = phone()
  let sheet = now?.id === s.id ? now.sheet : first, node = now?.id === s.id ? now.node : null, show_note = null
  if (now?.id !== s.id) { st.spot = null; if (st.at === null || !at) st.tab = 'talk' }
  // адрес применяем один раз: дальше человек сам решает, что открыто
  if (at && st.at !== path) {
    const note = at.match(/^note-(\d+)$/), tab = at.match(/^l-(.+)$/)
    if (note) {
      const n = talk.notes.find((x) => x.id === Number(note[1])), r = n && (roots.find((x) => x.id === (n.parent_id ?? n.id)))
      const theme = talk.themes.find((t) => t.note_ids.includes(Number(note[1])))
      if (theme) { location.replace(`#/t/${theme.id}/${at}`); return () => {} }
      if (r) { show_note = n.id; const f = r.scheme.node && find(r.scheme.node), i = s.sheets.findIndex((x) => x.title === r.scheme.sheet); if (f) { sheet = f.i; node = f.n.id } else if (i >= 0) sheet = i; st.tab = 'talk'; st.shut = false; if (r.resolved_at) S.open.add(r.id) }
      else toast('Этого комментария больше нет')
    } else if (tab) { const i = s.sheets.findIndex((x) => x.title === tab[1]); sheet = i < 0 ? first : i }
    else { const f = find(at); if (f) { sheet = f.i; node = f.n.id; st.tab = 'step'; st.shut = false } else toast('Этого блока больше нет на схеме') }
  }
  st.at = path
  const move = (to) => { const p = `#/schemes/${encodeURIComponent(s.id)}${to ? `/${encodeURIComponent(to)}` : ''}`; if (location.hash === p) return; history.replaceState(null, '', p); st.at = p.slice(1); K.moved() }

  return () => {
    const x = () => s.sheets[sheet]
    const wrap = h('div', { id: 'wrap' }, h('div', { id: 'scheme' }))
    const panel = h('aside', { cls: 'ppan', 'aria-label': 'Обсуждение схемы', onscroll: () => { st.scroll = panel.scrollTop } })
    const body = h('div', { cls: 'pbody' })
    const badge = h('span', { cls: 'small mute zoomed', 'aria-live': 'off' })
    const fold = (on) => { st.shut = on; body.classList.toggle('shut', on); talkBtn.setAttribute('aria-expanded', String(!on)) }
    const talkBtn = h('button', { cls: 'btn sm', type: 'button', onclick: () => { fold(!st.shut); if (!st.shut) panel.querySelector('button')?.focus() } }, ic('talk'), `Обсуждение${live.length ? `: ${live.length}` : ''}`)
    const choose = (n) => { node = n?.id ?? null; if (now) now.node = node; move(node ?? (sheet === first ? '' : `l-${x().title}`)) }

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
      for (const n of [...live, ...talk.themes.filter((t) => t.state !== 'closed')]) {
        const p = n.scheme, q = p.node && x().nodes.find((y) => y.id === p.node)
        if (q) put(q.id, [q.x + q.w - 34, q.y + q.h], n)
        else if (!p.node && p.x !== null && p.sheet === x().title) put(`n${n.id}`, [p.x, p.y], n)
      }
      const pin = (cls, xy, text, label, go) => { const b = h('button', { cls: `pin ${cls}`, type: 'button', 'aria-label': label, onclick: go }, text), [px, py] = now.shown.at(...xy); b.style.left = `${px}px`; b.style.top = `${py}px`; wrap.append(b) }
      for (const [key, o] of by) pin('', o.xy, String(o.list.length), `Незакрытых веток: ${o.list.length}`, () => { const q = x().nodes.find((y) => y.id === key); if (q) { choose(q); st.tab = 'step' } else st.tab = 'talk'; fold(false); card(); pins(); if (!q) reveal(o.list[0].id) })
      if (st.spot?.sheet === x().title) pin('new', [st.spot.x, st.spot.y], '+', 'Новое место', () => {})
      for (const q of wrap.querySelectorAll('.picked')) q.classList.remove('picked')
      if (node) for (const q of wrap.querySelectorAll(`[data-id="${CSS.escape(node)}"]`)) q.classList.add('picked')
    }
    const reveal = (note) => { const el = document.getElementById(`at-note-${note}`); if (!el) return; for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; el.scrollIntoView({ block: 'nearest' }); el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 3000) }
    /** Ветка показывает своё место. */
    const goTo = (n) => {
      const p = n.scheme, f = p.node && find(p.node), i = f ? f.i : s.sheets.findIndex((y) => y.title === p.sheet)
      if (p.lost || i < 0) return
      if (i !== sheet) { sheet = i; tabs(); paint() }
      if (f) { choose(f.n); now.shown.center(f.n.x + f.n.w / 2, f.n.y + f.n.h / 2) } else if (p.x !== null) now.shown.center(p.x, p.y)
      if (phone()) fold(true)
      pins()
    }

    const place = (p) => ({ process: s.id, ...p })
    const threads = (all) => all.map((n) => h('div', { cls: `sthread ${n.scheme.lost ? 'lost' : ''}` },
      h('div', { cls: 'row small' }, h('button', { cls: 'link', type: 'button', disabled: !!n.scheme.lost || (!n.scheme.node && n.scheme.x === null), onclick: () => goTo(n) }, ic(n.scheme.node ? 'flow' : 'pin'), n.scheme.title ?? (n.scheme.x === null ? `Вся схема, «${n.scheme.sheet}»` : `Место на листе «${n.scheme.sheet}»`)),
        n.scheme.lost && [h('span', { cls: 'tag ask' }, `${n.scheme.lost[0].toUpperCase()}${n.scheme.lost.slice(1)}`), (S.me.canVote || n.author === S.me.id) && menu(h('button', { cls: 'btn sm', type: 'button' }, 'Привязать'), [...n.scheme.like.map((q) => ['flow', `К блоку «${q.title}», ${q.sheet}`, () => rebind(n.id, { process: s.id, node: q.node })]), ['pin', 'Указать блок на схеме', () => start({ rebind: n.id }, 'Нажмите блок, к которому относится ветка')], ['talk', 'Ко всей схеме', () => rebind(n.id, { process: s.id, sheet: x().title })]])]),
      threadView(talk, n)))
    const form = (key, p) => noteForm({ ...talk, draft: `scheme:${s.id}:${key}`, place: () => { const v = place(p()); return v }, sent: () => { st.spot = null } })
    const themes = (all) => all.map((t) => h('a', { cls: 'topic', href: `#/t/${t.id}` }, ic('layers'), h('span', { cls: 'grow' }, h('b', null, t.title), h('small', { cls: 'mute' }, ` Общая тема${t.scheme.title ? `, ${t.scheme.title}` : ''}`)), h('span', { cls: 'tag' }, plural(t.screens.length, 'экран', 'экрана', 'экранов'))))
    const card = () => {
      const n = node && x().nodes.find((q) => q.id === node)
      const seg = h('div', { cls: 'row ptabs' }, h('div', { cls: 'seg grow', role: 'group', 'aria-label': 'Панель' }, [['talk', `Обсуждение${live.length ? ` ${live.length}` : ''}`], ['step', s.id === 'Общая' ? 'Часть' : 'Шаг'], ['notes', 'Пояснения']].map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(st.tab === k), onclick: () => { st.tab = k; st.scroll = 0; card() } }, l))), h('button', { cls: 'icon', type: 'button', 'aria-label': 'Свернуть обсуждение', onclick: () => { fold(true); talkBtn.focus() } }, ic('x')))
      let c
      if (st.tab === 'talk') {
        const done = roots.filter((q) => q.resolved_at)
        c = [threads(live), themes(talk.themes), !live.length && !talk.themes.length && h('p', { cls: 'mute' }, 'Пока никто не писал. Напишите о схеме целиком, о шаге или о месте на ней.'),
          done.length > 0 && h('details', null, h('summary', null, `Решено: ${done.length}`), threads(done)),
          h('div', { cls: 'row' }, st.spot ? [h('span', { cls: 'tag new' }, ic('pin'), 'Место выбрано'), h('button', { cls: 'btn ghost sm', type: 'button', onclick: () => { st.spot = null; card(); pins() } }, 'Убрать')] : h('button', { cls: 'btn sm', type: 'button', onclick: () => start({ spot: true }, 'Нажмите место на схеме. Отменить: Esc') }, ic('pin'), 'Указать место')),
          form('all', () => st.spot ?? { sheet: x().title })]
      } else if (st.tab === 'step') c = n ? stepView(n) : [h('p', { cls: 'mute' }, 'Нажмите блок на схеме или выберите из списка.'), steps()]
      else c = s.notes.length ? s.notes.map((q) => h('p', { cls: 'small' }, h('b', null, `${q.code}. ${q.title}. `), q.text)) : h('p', { cls: 'mute' }, 'Пояснений к этой схеме нет')
      if (st.tab === 'notes' && s.about) c = [c, h('p', { cls: 'mute small' }, s.about)]
      panel.replaceChildren(...[seg, c].flat(9).filter(Boolean))
      panel.scrollTop = st.scroll
    }
    const steps = () => h('div', { cls: 'steplist' }, x().nodes.filter((n) => n.kind === 'step' || n.kind === 'if' || n.kind === 'group').map((n) => h('button', { cls: 'link steprow', type: 'button', onclick: () => { choose(n); now.shown.center(n.x + n.w / 2, n.y + n.h / 2); st.scroll = 0; card(); pins() } }, [n.code, ...n.marks].filter(Boolean).concat(flat(n.title)).join(' · '))))
    const stepView = (n) => {
      const to = known(n), lost = n.screens.filter((q) => !to.some((y) => y.id === q)), codes = [n.code, ...n.marks].filter(Boolean), mine = roots.filter((q) => q.scheme.node === n.id)
      const other = n.kind === 'process' ? n.text : n.kind === 'group' ? n.code : null
      return [h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, flat(n.title)), codes.map((c) => h('span', { cls: 'tag new' }, c))), n.kind !== 'process' && n.text && h('p', null, n.text),
        other && list.some((q) => q.id === other) && h('p', null, h('a', { cls: 'btn', href: `#/schemes/${encodeURIComponent(other)}` }, ic('flow'), 'Открыть эту схему')),
        n.kind !== 'process' && [h('h3', null, 'Экраны'), to.length ? h('ul', { cls: 'nowlist' }, to.map((q) => h('li', null, h('a', { href: url(q.id) }, title(q))))) : h('p', { cls: 'mute small' }, 'Экрана у этого шага нет')],
        lost.length > 0 && h('p', { cls: 'mute small' }, `На карте нет: ${lost.map((q) => `№${q}`).join(', ')}`),
        s.notes.filter((q) => codes.includes(q.code)).map((q) => h('p', { cls: 'small' }, h('b', null, `${q.code}. ${q.title}. `), q.text)),
        h('h3', null, 'Обсуждение'), threads(mine.filter((q) => !q.resolved_at)), themes(talk.themes.filter((t) => t.scheme.node === n.id)), threads(mine.filter((q) => q.resolved_at)), form(n.id, () => ({ node: n.id }))]
    }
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
    body.append(wrap, grip, panel)
    shell('schemes', h('div', { cls: 'ptop' }, h('h1', null, 'Процессы'), h('div', { cls: 'pchoice' }, combo(list.map((q) => [q.id, name(q)]), s.id, 'Процесс', (v) => { if (v && v !== s.id) location.hash = `#/schemes/${encodeURIComponent(v)}` }).el), s.sheets.length > 1 && seg, h('span', { cls: 'grow' }),
      zoom('minus', 'Уменьшить', 1 / 1.3), badge, zoom('plus', 'Увеличить', 1.3), h('button', { cls: 'btn sm wideonly', type: 'button', onclick: () => now.shown.viewer.fitToView() }, 'Целиком'),
      h('button', { cls: 'btn sm', type: 'button', title: 'Клавиша F, выход Esc', onclick: () => full(!root.classList.contains('full')) }, h('span', { cls: 'notfull' }, 'Весь экран'), h('span', { cls: 'isfull' }, 'Свернуть')), talkBtn), body)
    fold(st.shut)
    paint()
    card()
    pins()
    if (show_note) { const n = show_note; show_note = null; const r = roots.find((q) => q.id === n || talk.notes.find((y) => y.id === n)?.parent_id === q.id); if (r && !r.scheme.lost && !phone()) { const f = r.scheme.node && find(r.scheme.node); if (f) now.shown.center(f.n.x + f.n.w / 2, f.n.y + f.n.h / 2); else if (r.scheme.x !== null) now.shown.center(r.scheme.x, r.scheme.y) } reveal(n) }
  }
  function act2(fn) { return (...a) => fn(...a).catch((e) => toast(e.message)) }
}
