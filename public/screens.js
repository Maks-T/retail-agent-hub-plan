// Страница «Экраны»: карточки по блокам, поиск и фильтры. Из меню убрана: сюда ведут поиск и меню пользователя.
let blocks = null, shut = null
const REST = 'Без блока', LATER = 'Бэклог', NO = 'Не делаем', COMMON = 'Общее'
export async function screensPage(K, path) {
  const { S, h, ic, api, shell, toast, plural, isScreen, KIT, card, prefs, moved } = K
  const over = await api('GET', '/overview'), gaps = new Set(over.gaps), off = new Set(over.missing)
  blocks = over.blocks
  shut ??= new Set(prefs.get('shutblocks', []))
  const [, , at] = path.split('/'), only = at?.startsWith('i-') ? new Set(decodeURIComponent(at.slice(2)).split(',')) : null
  const FILTERS = [
    ['all', 'Все', 'map', () => true], ['me', 'Ждут меня', 'user', (s) => s.waits_me], ['ok', 'Согласованы', 'review', (s) => s.state === 'accepted' || s.state === 'changing'], ['chg', 'Есть изменение', 'branch', (s) => s.state === 'changing'],
    ['made', 'Есть в прототипе', 'proto', (s) => s.piece], ['todo', 'Ещё не сделан', 'clock', (s) => !s.piece && isScreen(s.id) && !s.skip && !s.backlog], ['ask', 'Есть вопросы', 'help', (s) => s.questions + s.marks.ask + s.marks.fix + s.marks.gap > 0], ['nospec', 'Без ТЗ', 'nofile', (s) => !s.has_spec && !s.skip && !s.backlog],
    ['gap', 'Экран не указан', 'link', (s) => gaps.has(s.id) || s.marks.gap > 0], ['off', 'Нет на схемах', 'schemes', (s) => off.has(s.id)],
    ['poll', 'Опросы', 'poll', (s) => s.polls > 0], ['dev', 'В разработке', 'code', (s) => s.dev === 'doing' || s.dev === 'review'], ['later', LATER, 'archive', (s) => !!s.backlog],
  ]
  if (at?.startsWith('f-') && FILTERS.some((f) => f[0] === at.slice(2))) S.filter = at.slice(2)
  if (!FILTERS.some((f) => f[0] === S.filter)) S.filter = 'all'
  const inBlock = new Map(blocks.flatMap((b) => b.screens.map((id) => [id, b])).reverse())
  /** Отложенное и общее не прячется в блоке: у них свои группы в конце. Блоков ещё нет: прежние группы. */
  const groupOf = (s) => (!isScreen(s.id) ? COMMON : s.backlog ? LATER : s.skip ? NO : !blocks.length ? s.group : inBlock.has(s.id) ? inBlock.get(s.id).stage_id : REST)
  const order = [...(blocks.length ? blocks.map((b) => b.stage_id) : [...new Set(S.list.map((s) => s.group))]), REST, LATER, NO, COMMON]
  const nameOf = (g) => { const b = blocks.find((x) => x.stage_id === g); return b ? [String(b.n), b.title, b.done] : [null, g, false] }
  return () => {
    const box = h('div'), all = h('button', { type: 'button', cls: 'btn ghost sm foldall' }), chips = h('div', { cls: 'chips', role: 'group', 'aria-label': 'Фильтры' })
    const keep = () => prefs.set('shutblocks', [...shut])
    const draw = () => {
      const base = S.list.filter((s) => s.id !== KIT && (!only || only.has(s.id)) && (!S.found || S.found.has(s.id)) && (!S.prio || String(groupOf(s)) === S.prio))
      chips.replaceChildren(...FILTERS.filter(([id]) => id !== 'me' || S.me.canVote).map(([id, label, icon, fn]) => h('button', { cls: 'chip', type: 'button', 'aria-pressed': String(S.filter === id), onclick: () => { S.filter = id; draw(); chips.querySelector('[aria-pressed=true]')?.focus() } }, ic(icon), label, h('b', null, String(base.filter(fn).length)))))
      const list = base.filter(FILTERS.find((f) => f[0] === S.filter)[3]), groups = Map.groupBy(list, groupOf)
      // при поиске и фильтрах разделы раскрыты, чтобы найденное не пряталось
      const free = S.filter === 'all' && !S.prio && !S.found && !only, keys = order.filter((g) => groups.has(g)), some = keys.some((g) => !shut.has(g))
      all.hidden = !free || keys.length < 2
      all.replaceChildren(ic(some ? 'fold' : 'unfold'), some ? 'Свернуть все' : 'Развернуть все')
      all.onclick = () => { shut = new Set(some ? keys : []); keep(); draw() }
      const section = (g) => {
        const items = groups.get(g), [n, title, done] = nameOf(g), ok = items.filter((s) => s.state === 'accepted' || s.state === 'changing').length
        const head = h('summary', { cls: 'group' }, h('span', { cls: 'gnum' }, n ?? ic('folder')), h('h2', { cls: 'grow' }, title), done && h('span', { cls: 'tag ok' }, 'Блок готов'),
          h('span', { cls: 'gcount' }, plural(items.length, 'экран', 'экрана', 'экранов')), g !== COMMON && h('span', { cls: `tag gok ${ok === items.length ? 'ok' : ''}`, 'aria-label': `Согласовано ${ok} из ${items.length}` }, ic('review'), `${ok} из ${items.length}`), ic('down'))
        const d = h('details', { cls: 'section' }, head, h('div', { cls: `grid ${S.big ? 'big' : ''}` }, items.map((s) => card(s, !blocks.length))))
        d.open = !free || !shut.has(g)
        head.addEventListener('click', () => { if (!free) return; d.open ? shut.add(g) : shut.delete(g); keep(); setTimeout(() => { if (d.getBoundingClientRect().top < 0) d.scrollIntoView(); if (keys.some((x) => !shut.has(x)) !== some) draw() }) })
        return d
      }
      box.replaceChildren(...(list.length ? keys.map(section) : [h('div', { cls: 'empty' }, ic('search'), 'Ничего не найдено')]))
    }
    const search = h('input', { type: 'search', placeholder: 'Номер, название, слова из ТЗ', 'aria-label': 'Поиск', 'data-draft': 'search' })
    let timer
    search.value = S.q
    search.addEventListener('input', () => {
      S.q = search.value
      clearTimeout(timer)
      timer = setTimeout(async () => {
        const q = S.q.trim()
        try { const found = q ? new Set((await api('GET', `/screens?q=${encodeURIComponent(q)}`)).map((s) => s.id)) : null; if (q === S.q.trim()) { S.found = found; draw() } } catch (e) { toast(e.message) }
      }, 250)
    })
    const sel = h('select', { 'aria-label': 'Блок', onchange: () => { S.prio = sel.value; draw() } }, h('option', { value: '' }, 'Все блоки'), order.filter((g) => S.list.some((s) => s.id !== KIT && groupOf(s) === g)).map((g) => { const [n, t] = nameOf(g); return h('option', { value: String(g) }, n ? `${n}. ${t}` : t) }))
    sel.value = S.prio
    if (sel.value !== S.prio) S.prio = sel.value = ''
    const size = h('div', { cls: 'seg', role: 'group', 'aria-label': 'Размер экранов' }, [[true, 'big', 'Крупно'], [false, 'small', 'Мелко']].map(([v, i, l]) => h('button', { type: 'button', 'aria-pressed': String(S.big === v), 'aria-label': l, 'data-tip': l, onclick: () => { S.big = v; prefs.big(v); for (const [k, b] of [...size.children].entries()) b.setAttribute('aria-pressed', String((k === 0) === v)); draw() } }, ic(i))))
    draw()
    shell('map', h('div', { cls: 'row nav' }, h('h1', { cls: 'grow' }, 'Все экраны'), S.me.canVote && h('a', { cls: 'btn pri addbtn', href: '#/new' }, ic('plus'), 'Добавить экран')),
      h('div', { cls: 'tools' }, h('div', { cls: 'find' }, ic('search'), search), sel, size),
      only && h('p', { cls: 'row' }, h('span', { cls: 'tag new' }, `Выбраны: ${[...only].map((x) => `№${x}`).join(', ')}`), h('a', { href: '#/screens' }, 'Показать все')),
      h('div', { cls: 'row filters' }, chips, all), box)
    if (S.seek) { S.seek = false; search.focus() }
  }
}
