// Страница «Процессы»: схема, выбор шага, его экраны и пояснения.
import { show } from './adapter.js'

let CB = null
const library = () => (CB ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/schemes/cad-blueprint.iife.js'; s.onload = () => ok(window.CadBlueprint); s.onerror = () => { CB = null; no(new Error('Библиотека схем не загрузилась')) }; document.head.append(s) }))
/** Рисунок живёт между обновлениями страницы: иначе живое событие сбрасывало бы увеличение. */
let now = null
export const leave = () => { now?.shown?.close(); now = null }

export async function schemesPage(K, path) {
  const { S, h, ic, api, shell, full, url } = K
  const [, , id, at] = path.split('/').map(decodeURIComponent)
  const [list, cb] = await Promise.all([api('GET', '/processes'), library()])
  if (!list.length) { leave(); return () => shell('schemes', h('h1', null, 'Процессы'), h('div', { cls: 'empty' }, ic('flow'), 'Схем пока нет. Их заносит владелец сервера командой plan processes')) }
  const s = await api('GET', `/processes/${encodeURIComponent(id || list[0].id)}`)
  const known = (n) => n.screens.map((x) => S.list.find((y) => y.id === x)).filter(Boolean)
  const find = (node) => { for (let i = s.sheets.length - 1; i >= 0; i--) { const n = s.sheets[i].nodes.find((x) => x.id === node); if (n) return { i, n } } return null }
  const hit = at ? find(at) : null
  const first = Math.max(0, s.sheets.findIndex((x) => /как будет/i.test(x.title)))
  // тот же процесс: оставляем лист, который выбрал человек
  let sheet = hit ? hit.i : now?.id === s.id ? now.sheet : first
  let node = hit?.n ?? null

  return () => {
    const box = h('div', { cls: 'stepbox', role: 'status' }), draw = h('div', { id: 'scheme' })
    const seg = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Схема' }, s.sheets.map((x, i) => h('button', { type: 'button', 'aria-pressed': String(i === sheet), onclick: () => { sheet = i; node = null; for (const [j, b] of [...seg.children].entries()) b.setAttribute('aria-pressed', String(j === i)); paint(); card() } }, x.title)))
    const steps = h('details', { cls: 'steplist' })
    const pick = (nid) => {
      const n = s.sheets[sheet].nodes.find((x) => x.id === nid)
      if (!n || ['start', 'end', 'break'].includes(n.kind)) return
      if (n.kind === 'process') { location.hash = `#/schemes/${encodeURIComponent(n.text)}`; return }
      const to = known(n)
      // один экран у шага: открываем сразу
      if (n.kind === 'step' && to.length === 1) { location.hash = url(to[0].id); return }
      node = n
      card()
      box.scrollIntoView({ block: 'nearest' })
    }
    const card = () => {
      const x = s.sheets[sheet]
      steps.replaceChildren(h('summary', null, 'Шаги списком'), ...x.nodes.filter((n) => n.kind === 'step').map((n) => h('div', { cls: 'row small' }, h('button', { cls: 'link', type: 'button', onclick: () => { node = n; card(); box.scrollIntoView({ block: 'nearest' }) } }, [n.code, ...n.marks].filter(Boolean).concat(n.title).join(' · ')), known(n).map((q) => h('a', { href: url(q.id) }, `№${q.id}`)))))
      if (!node) return box.replaceChildren(h('p', { cls: 'mute small' }, 'Нажмите шаг: откроется его экран. Колесо или два пальца увеличивают, двойное нажатие показывает схему целиком.'))
      const to = known(node), lost = node.screens.filter((q) => !to.some((y) => y.id === q))
      const codes = [node.code, ...node.marks].filter(Boolean)
      box.replaceChildren(h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, node.title), codes.map((c) => h('span', { cls: 'tag new' }, c))), node.text && h('p', null, node.text) || '',
        to.length ? h('ul', { cls: 'nowlist' }, to.map((q) => h('li', null, h('a', { href: url(q.id) }, full(q))))) : h('p', { cls: 'mute' }, node.kind === 'group' ? '' : 'Экрана у этого шага нет'),
        lost.length ? h('p', { cls: 'mute small' }, `На карте нет: ${lost.map((q) => `№${q}`).join(', ')}`) : '',
        ...s.notes.filter((q) => codes.includes(q.code)).map((q) => h('p', { cls: 'small' }, h('b', null, `${q.code}. ${q.title}. `), q.text)),
        node.kind === 'group' && list.some((q) => q.id === node.code) ? h('a', { cls: 'btn', href: `#/schemes/${encodeURIComponent(node.code)}` }, ic('flow'), 'Подробная схема') : '')
    }
    const paint = () => {
      const key = `${s.id}:${sheet}:${JSON.stringify(s.sheets[sheet]).length}`
      if (now?.key === key) { document.getElementById('scheme').replaceWith(now.el); now.pick = pick; return }
      leave()
      const el = h('div', { id: 'scheme' })
      document.getElementById('scheme').replaceWith(el)
      now = { id: s.id, sheet, key, el, pick }
      now.shown = show(cb, el, s.sheets[sheet], (n) => now?.pick(n))
    }
    const zoom = (icon, label, fn) => h('button', { cls: 'btn sq sm', type: 'button', 'aria-label': label, onclick: () => fn(now.shown.viewer) }, ic(icon))
    shell('schemes', h('h1', null, 'Процессы'),
      h('div', { cls: 'chips', role: 'group', 'aria-label': 'Процесс' }, list.map((x) => h('a', { cls: 'chip', href: `#/schemes/${encodeURIComponent(x.id)}`, 'aria-current': x.id === s.id ? 'page' : null }, x.id === 'Общая' ? 'Общая схема' : `${x.id}. ${x.title}`))),
      h('div', { cls: 'row schemehead' }, seg, h('span', { cls: 'grow' }), zoom('plus', 'Увеличить', (v) => v.zoomBy(1.4)), zoom('minus', 'Уменьшить', (v) => v.zoomBy(1 / 1.4)), h('button', { cls: 'btn sm', type: 'button', onclick: () => now.shown.viewer.fitToView() }, 'Целиком')),
      draw, box, steps,
      s.notes.length > 0 && h('details', { cls: 'steplist' }, h('summary', null, `Пояснения: ${s.notes.length}`), s.notes.map((n) => h('p', { cls: 'small' }, h('b', null, `${n.code}. ${n.title}. `), n.text))),
      s.about && h('p', { cls: 'mute small' }, s.about))
    paint()
    card()
  }
}
