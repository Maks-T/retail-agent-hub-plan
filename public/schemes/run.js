// Вид «Прототип» на странице процесса. Рамка живёт в отдельном слое: обновление страницы её не перезагружает.
const WIDTH = { phone: 390, tablet: 820 }
let now = null
export const running = () => now
export function stop() {
  if (!now) return
  removeEventListener('message', now.said)
  now.watch.disconnect()
  now.el.remove()
  now = null
}
/** Прячем, не выгружая: экран и введённое остаются. */
export const hide = () => { if (now) { now.el.hidden = true; now.box = null } }

/** Запускает сборку для процесса. on: at, look, ready. Изоляция прежняя: прототип сообщает только экран, состояние, размеры и прокрутку. */
export function start(h, { process, build, first, state, other, later, side, on }) {
  stop()
  const frame = h('iframe', { src: `/builds/${build.n}${first ? `#/s/${encodeURIComponent(first)}${state ? `?state=${encodeURIComponent(state)}` : ''}` : ''}`, title: 'Прототип процесса', sandbox: 'allow-scripts allow-forms allow-modals', referrerpolicy: 'no-referrer' })
  const cover = h('div', { cls: 'rcover', hidden: true })
  const hold = h('div', { cls: 'rhold' }, frame, cover), el = h('div', { id: 'run' }, hold)
  const me = now = {
    process, build, frame, cover, el, side, box: null, look: null, at: { id: first ?? '', state: state ?? '' }, past: [], pin: null, on,
    send: (m) => frame.contentWindow?.postMessage(m, '*'),
    go: (id, to) => { if (id !== me.at.id || (to && to !== me.at.state)) me.send({ go: { id, state: to } }) },
    back: () => { const was = me.at.id, to = me.past.at(-1); me.send({ back: true }); setTimeout(() => { if (now === me && me.at.id === was && to) me.go(to.id, to.state) }, 400) },
    /** Точка на экране: сначала переходим, потом показываем. */
    show: (p) => { me.pin = p; if (me.at.id === p.id && (!p.state || me.at.state === p.state)) { me.point(p); me.pin = null } else me.go(p.id, p.state) },
    /** Подъехать к месту. Прежние сборки не говорят о прокрутке: точку рисуют сами. */
    point: (p) => me.send(me.look ? { show: { x: p.x, y: p.y } } : { pin: { x: p.x, y: p.y } }),
    turn: (to) => { me.side = to; me.fit() },
    /** Слой повторяет место страницы, а рамка уменьшается, если в её ширину не помещается. */
    place: (box) => { me.box = box; el.hidden = false; me.watch.disconnect(); me.watch.observe(box); me.watch.observe(document.documentElement); me.fit() },
    fit: () => {
      if (!me.box?.isConnected) return
      const r = me.box.getBoundingClientRect(), whole = matchMedia('(max-width: 760px)').matches
      for (const [k, v] of Object.entries({ left: r.left, top: r.top, width: r.width, height: r.height })) el.style[k] = `${v}px`
      const w = whole ? r.width : WIDTH[me.side], room = whole ? 0 : 24, k = Math.min(1, (r.width - room) / w), y = r.height - room
      hold.style.width = `${w}px`; hold.style.height = `${y / k}px`
      hold.style.transform = `translate(${Math.max(0, (r.width - w * k) / 2)}px, ${room / 2}px) scale(${k})`
      me.on.look?.()
    },
    said: (e) => {
      // у изолированной рамки нет адреса, поэтому сверяем само окно
      if (e.source !== frame.contentWindow || String(e.data?.proto) !== String(build.n)) return
      const d = e.data
      if (d.ready) { me.send({ other: Object.keys(other), later: later ?? [] }); on.ready?.() }
      if (typeof d.at?.id === 'string') {
        const at = { id: d.at.id, state: String(d.at.state ?? '') }
        if (at.id !== me.at.id && me.at.id) { if (me.past.at(-1)?.id === at.id) me.past.pop(); else me.past.push(me.at) }
        me.at = at
        if (me.pin?.id === at.id) { const p = me.pin; me.pin = null; setTimeout(() => me.point(p), 60) }
        on.at?.(at)
      }
      const v = d.view
      if (v && [v.w, v.h, v.doc, v.top].every(Number.isFinite) && v.w > 0) { me.look = { w: v.w, h: v.h, doc: v.doc, top: v.top, in: v.in && [v.in.x, v.in.y, v.in.w, v.in.h, v.in.top].every(Number.isFinite) ? v.in : null }; me.on.look?.() }
    },
  }
  me.watch = new ResizeObserver(() => me.fit())
  addEventListener('message', me.said)
  document.body.append(el)
  return me
}
