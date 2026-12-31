// Собранный прототип во весь экран: рамка без доступа к платформе и панель над ней.
export default function play(K) {
  const { S, h, ic, api, act, toast, full, url, name } = K
  let now = null, from = '#/proto'
  const small = () => matchMedia('(max-width: 760px)').matches
  const parse = (path) => { const [p, q] = path.split('?'); const u = new URLSearchParams(q); return { id: decodeURIComponent(p.split('/')[2] ?? ''), state: u.get('state') ?? '', build: Number(u.get('build')) || null, note: Number(u.get('note')) || null } }
  const close = () => { if (!now) return; removeEventListener('message', now.said); now.el.remove(); document.documentElement.classList.remove('playing'); now = null }

  async function open(path) {
    const want = parse(path)
    if (!now) from = K.back()
    // прототип сам сообщил, где он: рамку не трогаем
    if (now && !want.note && (!want.build || want.build === now.build.n)) { if (want.id && (want.id !== now.at.id || (want.state && want.state !== now.at.state))) now.send({ go: { id: want.id, state: want.state } }); return }
    close()
    const build = want.build ? await api('GET', `/builds/${want.build}`) : (await api('GET', '/builds')).last
    if (!build) throw new Error('Прототип из кусочков ещё не собирали')
    const byId = new Map(build.screens.map((s) => [s.id, s]))
    const frame = h('iframe', { src: `/builds/${build.n}${want.id ? `#/s/${encodeURIComponent(want.id)}${want.state ? `?state=${want.state}` : ''}` : ''}`, title: 'Прототип', sandbox: 'allow-scripts allow-forms allow-modals', referrerpolicy: 'no-referrer' })
    const title = h('b', { cls: 'ptitle' }), mark = h('span', { cls: 'tag ask', hidden: true }, 'Не согласовано'), states = h('select', { 'aria-label': 'Состояние экрана', onchange: () => me.send({ go: { id: me.at.id, state: states.value } }) })
    const card = h('a', { cls: 'btn sm' }, ic('file'), 'Карточка экрана')
    const pick = h('select', { 'aria-label': 'Экран', onchange: () => me.send({ go: { id: pick.value } }) }, build.screens.map((s) => h('option', { value: s.id }, `№${s.id}. ${s.title}`)))
    const tools = h('div', { cls: 'row ptools' })
    const bar = h('div', { cls: 'pbar', role: 'toolbar', 'aria-label': 'Прототип' },
      h('div', { cls: 'row' }, h('a', { cls: 'btn sq sm', href: from, 'aria-label': 'Закрыть прототип' }, ic('x')), h('span', { cls: 'grow' }, title, h('small', { cls: 'mute' }, `Сборка ${build.n}${build.kind === 'draft' ? `, предложение по №${build.screen}` : ''}`)), mark, h('button', { cls: 'btn sq sm', type: 'button', 'aria-label': 'Свернуть панель', onclick: () => fold(true) }, ic('up'))),
      h('div', { cls: 'row' }, pick, states, card, tools))
    const pull = h('button', { cls: 'ppull', type: 'button', 'aria-label': 'Показать панель', onclick: () => fold(false) }, ic('left'))
    const fold = (on) => { me.el.classList.toggle('folded', on); (on ? pull : pick).focus?.({ preventScroll: true }) }
    const me = {
      build, frame, tools, at: { id: want.id, state: want.state }, el: h('div', { id: 'play' }, bar, pull, h('div', { cls: 'pframe' }, frame)),
      send: (m) => frame.contentWindow?.postMessage(m, '*'),
      said: (e) => {
        // у изолированной рамки нет адреса, поэтому сверяем само окно
        if (e.source !== frame.contentWindow || String(e.data?.proto) !== String(build.n)) return
        if (e.data.ready) { me.start?.(); me.ready?.() }
        if (e.data.at && typeof e.data.at.id === 'string') place(e.data.at)
        me.more?.(e.data)
      },
    }
    const place = (at) => {
      const s = byId.get(at.id), known = S.list.find((x) => x.id === at.id)
      me.at = { id: at.id, state: String(at.state ?? '') }
      title.textContent = known ? full(known) : `Экран №${at.id}`
      mark.hidden = !s || s.accepted
      states.replaceChildren(...Object.entries(s?.states ?? {}).map(([k, v]) => h('option', { value: k, selected: k === at.state }, v)))
      states.hidden = Object.keys(s?.states ?? {}).length < 2
      pick.value = s ? at.id : ''
      card.hidden = !known
      card.href = known ? url(at.id) : '#/'
      const q = new URLSearchParams({ ...(at.state && { state: at.state }), ...(want.build && { build: String(build.n) }) })
      history.replaceState(null, '', `#/play/${encodeURIComponent(at.id)}${q.size ? `?${q}` : ''}`)
      K.moved()
    }
    now = me
    addEventListener('message', me.said)
    stages(me, build.later)
    talk(me)
    if (want.note) me.ready = () => showNote(me, want.id, want.note).catch((e) => toast(e.message))
    document.documentElement.classList.add('playing')
    document.body.append(me.el)
    if (small()) me.el.classList.add('folded')
  }

  /** «Первый запуск» прячет экраны блоков «после запуска». Пока блоков в плане нет, переключателя тоже нет. */
  let first = false
  function stages(me, later) {
    if (!later?.length) return
    const tell = () => me.send({ later: first ? later : [] })
    const seg = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Какие экраны показать' }, [[true, 'Первый запуск'], [false, 'Всё']].map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(first === v), onclick: (e) => { first = v; for (const b of seg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); tell() } }, t)))
    me.tools.append(seg)
    me.start = tell
  }
  /** Комментарий к месту на экране: прототип присылает только экран, состояние и точку. */
  function talk(me) {
    const box = h('form', { cls: 'pnote', hidden: true })
    const text = h('textarea', { rows: 3, required: true, maxLength: 4000, 'aria-label': 'Комментарий', placeholder: 'Что здесь не так или что изменить' })
    const where = h('small', { cls: 'mute' })
    let at = null
    const stop = () => { at = null; box.hidden = true; start.setAttribute('aria-pressed', 'false'); me.send({ mark: false }) }
    const start = h('button', { cls: 'btn sm', type: 'button', 'aria-pressed': 'false', onclick: () => { if (start.getAttribute('aria-pressed') === 'true') return stop(); start.setAttribute('aria-pressed', 'true'); me.send({ mark: true }); if (small()) me.el.classList.add('folded'); toast('Коснитесь места на экране или обведите его') } }, ic('pin'), 'Комментировать')
    me.tools.append(start)
    box.append(where, text, h('div', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Отправить'), h('button', { cls: 'btn', type: 'button', onclick: stop }, 'Отмена')))
    box.addEventListener('submit', act(async () => {
      const r = await api('POST', `/screens/${encodeURIComponent(at.id)}/notes`, { text: text.value, place: { build: me.build.n, state: at.state, x: at.x, y: at.y, w: at.w, h: at.h } })
      text.value = ''; stop(); toast(`Комментарий записан: №${at?.id ?? me.at.id}`)
      return r
    }))
    me.el.append(box)
    me.more = (d) => {
      if (!d.mark || typeof d.mark.id !== 'string' || ![d.mark.x, d.mark.y].every((x) => typeof x === 'number' && x >= 0 && x <= 20)) return
      if (start.getAttribute('aria-pressed') !== 'true') return
      if (!S.list.some((s) => s.id === d.mark.id)) return toast('Такого экрана на платформе нет')
      at = { id: d.mark.id, state: String(d.mark.state ?? ''), x: d.mark.x, y: d.mark.y, w: d.mark.w, h: d.mark.h }
      where.textContent = `№${at.id}${byName(me, at)}. Сборка ${me.build.n}`
      box.hidden = false
      text.focus()
    }
  }
  const byName = (me, at) => { const t = me.build.screens.find((s) => s.id === at.id)?.states[at.state]; return t ? `, ${t}` : '' }
  /** Показать место комментария. */
  async function showNote(me, id, note) {
    const s = await api('GET', `/screens/${encodeURIComponent(id)}`)
    const n = s.notes.find((x) => x.id === note)
    if (!n?.place) return toast('Этого комментария больше нет')
    me.send({ pin: { x: n.place.x, y: n.place.y, w: n.place.w, h: n.place.h } })
    me.el.append(h('div', { cls: 'pnote' }, h('small', { cls: 'mute' }, `${name(n.author)}, ${K.when(n.at)}`), h('p', null, n.text), h('div', { cls: 'row' }, h('a', { cls: 'btn sm', href: `${url(id)}/note-${n.id}` }, ic('talk'), 'К обсуждению'), h('button', { cls: 'btn sm', type: 'button', onclick: (e) => { e.currentTarget.closest('.pnote').remove(); me.send({ mark: false }) } }, 'Скрыть'))))
  }

  /** Раздел «Собранный прототип» на странице прототипа. */
  function panel(d, refresh) {
    const b = d.last, go = d.ready && !d.guest
    const make = h('button', { cls: 'btn pri', disabled: !go, onclick: act(async () => { make.disabled = true; make.textContent = 'Собираю…'; try { const r = await api('POST', '/builds', {}); toast(r.fresh ? `Сборка ${r.build.n} готова` : 'Изменений нет: это та же сборка'); } finally { await refresh() } }) }, ic('proto'), 'Собрать прототип')
    const what = (id) => { const s = S.list.find((x) => x.id === id); return s ? h('a', { href: url(id) }, full(s)) : `№${id}` }
    return [h('section', { cls: 'panel proto built' }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, 'Собранный прототип'), b && h('span', { cls: 'tag ok' }, `Сборка ${b.n}`), b?.published && h('span', { cls: 'tag' }, 'Опубликована')),
      b ? [h('p', { cls: 'mute small' }, `${name(b.author)}, ${K.when(b.at)}. Экранов: ${b.screens.length}, не согласовано: ${b.screens.filter((s) => !s.accepted).length}`),
        b.changed.length > 0 && h('details', null, h('summary', null, `Изменилось: ${b.changed.length}`), h('ul', null, b.changed.map((id) => h('li', null, what(id))))),
        b.broken.length > 0 && h('div', { cls: 'warn' }, ic('alert'), h('span', null, 'Не собрались: ', b.broken.map((x, i) => [i > 0 && ', ', what(x.id), ` (${x.file}:${x.line} ${x.text})`])))]
        : h('p', { cls: 'mute' }, 'Прототип из кусочков ещё не собирали. Кусочки экранов присылают агенты.'),
      !d.ready && h('p', { cls: 'warn', role: 'status' }, ic('alert'), 'Сборка сейчас недоступна: служба сборки не отвечает. Обсуждения, согласование и готовые сборки работают.'),
      h('div', { cls: 'row' }, b && h('a', { cls: 'btn pri', href: '#/play/' }, ic('open'), 'Открыть'), !d.guest && make, b && h('a', { cls: 'btn', href: `/builds/${b.n}/raw`, download: `vistegra-prototype-b${b.n}.html` }, ic('download'), 'Скачать'),
        b && S.me.canVote && h('button', { cls: 'btn ghost', onclick: act(async () => { await api('POST', `/builds/${b.n}/publish`, { on: !b.published }); await refresh() }) }, b.published ? 'Снять с публикации' : 'Опубликовать'))),
      d.list.length > 1 && h('section', { cls: 'panel' }, h('details', null, h('summary', null, `Прежние сборки: ${d.list.length - 1}`), d.list.slice(1).map((x) => h('div', { cls: 'row small' }, h('a', { href: `#/play/?build=${x.n}` }, `Сборка ${x.n}`), h('span', { cls: 'mute grow' }, `${name(x.author)}, ${K.when(x.at)}, экранов: ${x.screens}`), x.published && h('span', { cls: 'tag' }, 'Опубликована')))))]
  }
  return { open, close, panel, get now() { return now } }
}
