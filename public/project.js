// Страница «Проект»: блоки, график и доска. Порядок меняют здесь, даты считает сервер.
let lib = null
const sortable = () => (lib ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/sortable.min.js'; s.onload = () => ok(window.Sortable); s.onerror = () => { lib = null; no(new Error('Перетаскивание не загрузилось, порядок можно менять в меню блока')) }; document.head.append(s) }))
/** Несохранённая перестановка: правки, номер плана, от которого они сделаны, и ответ сервера. */
let draft = null
/** Набранные, но не записанные часы: живое обновление страницы их не стирает. */
const typed = new Map()
const M = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
export const short = (s) => `${+s.slice(8)} ${M[+s.slice(5, 7) - 1]}`
const span = (a, b) => (a === b ? short(a) : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(8)} – ${short(b)}` : `${short(a)} – ${short(b)}`)
const num = (n) => String(Math.round(n * 10) / 10).replace('.', ',')
const DAY = 864e5, ms = (s) => Date.parse(s), iso = (t) => new Date(t).toISOString().slice(0, 10)
const WHY = 'Этот блок нужен до запуска: его место решают Андрей и Максим. Напишите предложение на схеме процесса или в обсуждении экрана'

export async function projectPage(K, path) {
  const { S, h, ic, api, act, ask, shell, toast, plural, full, url, menu, iconBtn, openDialog, refresh, stageDialog, planRest, boardView, oldPlan } = K
  const p = await api('GET', '/plan'), tab = path.startsWith('/project/graph') ? 'graph' : path.startsWith('/project/board') ? 'board' : 'blocks'
  let open = Number(path.match(/^\/project\/b-(\d+)$/)?.[1]) || null
  const blocks = p.stages.some((s) => s.block), boss = S.owners?.includes(S.me.id) && !S.me.canDev
  const head = (extra) => h('div', { cls: 'row nav phead' }, h('h1', null, 'Проект'), extra, h('nav', { cls: 'seg', 'aria-label': 'Вид' }, [['blocks', 'Блоки', '#/project'], ['graph', 'График', '#/project/graph'], ['board', 'Доска', '#/project/board']].map(([k, l, to]) => h('a', { cls: 'chip', href: to, 'aria-current': tab === k ? 'page' : null }, l))))
  const save = async (ops, why, sent) => { const r = await api('POST', '/plan', { ops, why, base_v: p.v }); sent?.(); toast(r.saved ? r.shift?.launch.days ? r.shift.text : 'Сохранено' : 'Ничего не изменилось'); await refresh() }
  if (tab === 'board') { const view = await boardView(p); return () => shell('project', head(h('span', { cls: 'grow' })), view()) }
  // блоки ещё не завели: прежний план
  if (!blocks && tab === 'blocks') return oldPlan(p, head(h('span', { cls: 'grow' })))
  if (draft && draft.v !== p.v) { draft = null; toast('План изменили, ваша перестановка снята. Посмотрите новый порядок') }
  const Sortable = await sortable().catch((e) => { toast(e.message); return null })
  const canMove = (s) => S.me.canVote && !s.done && !(boss && s.block?.launch !== false && s.block)

  return () => {
    const extra = new Map(p.stages.map((s) => [s.stage_id, s]))
    /** Порядок и даты: из ответа сервера на пробную перестановку или как сохранено. */
    const now = () => (draft?.next ? draft.next.stages.map((s) => ({ ...extra.get(s.stage_id), ...s, screens: extra.get(s.stage_id).screens })) : p.stages)
    const box = h('div', { cls: 'psplit' }), bar = h('div')
    const list = (launch) => now().filter((s) => !s.done && (s.block ? s.block.launch : true) === launch)
    const range = (s, l) => {
      const i = Math.max(-1, ...l.map((x, k) => (s.block?.depends.some((d) => d.stage_id === x.stage_id && !d.done) ? k : -1)))
      const j = l.findIndex((x) => x.block?.depends.some((d) => d.stage_id === s.stage_id))
      return [i + 1, (j < 0 ? l.length : j) - 1]
    }
    /** to: место среди соседей того же раздела. Сервер проверяет правила и считает сдвиг, ничего не сохраняя. */
    const move = async (s, to) => {
      const l = list(s.block ? s.block.launch : true).filter((x) => x.stage_id !== s.stage_id), all = now().filter((x) => x.stage_id !== s.stage_id)
      const next = l[to], prev = l.at(-1), place = next ? all.indexOf(next) + 1 : prev ? all.indexOf(prev) + 2 : 1
      const old = draft, ops = [...(draft?.ops ?? []), { op: 'move', stage_id: s.stage_id, place }]
      try {
        const r = await api('POST', '/plan', { ops, base_v: p.v, dry_run: true })
        const same = r.stages.every((x, i) => x.stage_id === p.stages[i].stage_id)
        draft = same ? null : { v: p.v, ops, next: r, moved: new Set([...(old?.moved ?? []), s.stage_id]) }
      } catch (e) { draft = old; toast(e.message) }
      paint()
      return draft !== old
    }
    const actions = (s) => {
      if (!S.me.canVote) return null
      const l = list(s.block ? s.block.launch : true), i = l.indexOf(s), [a, b] = range(s, l), can = canMove(s)
      return menu(h('button', { type: 'button', cls: 'icon', 'aria-label': `Действия: ${s.title}` }, ic('more')), [can && i > a && ['up', 'Выше', () => move(s, i - 1).then(() => focus(s))], can && i < b && ['dn', 'Ниже', () => move(s, i + 1).then(() => focus(s))], can && l.length > 1 && ['list', 'Поставить после…', () => afterDialog(s, l, a, b)], ['edit', 'Изменить', () => stageDialog(p, extra.get(s.stage_id), save)]])
    }
    const focus = (s) => box.querySelector(`[data-n="${s.stage_id}"] .icon`)?.focus()
    const afterDialog = (s, l, a, b) => {
      const i = l.indexOf(s), rest = l.filter((x) => x !== s)
      const sel = h('select', { 'aria-label': 'После какого блока' }, a === 0 && h('option', { value: '0' }, 'В самое начало'), rest.map((x, k) => { const to = k + 1; return h('option', { value: String(to), disabled: to < a || to > b, selected: to === i }, `${x.n}. ${x.title}`) }))
      const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => { d.close(); await move(s, Number(sel.value)); focus(s) }) }, h('h2', null, `Поставить «${s.title}» после`), sel, (a > 0 || b < l.length - 1) && h('p', { cls: 'mute small' }, 'Серые места закрыты зависимостями блоков.'), h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Поставить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
      document.body.append(d); openDialog(d)
    }
    const hand = (s) => canMove(s) ? h('button', { cls: 'hand', type: 'button', tabIndex: -1, 'aria-hidden': 'true', title: 'Потяните, чтобы переставить' }, ic('grip')) : S.me.canVote && !s.done ? h('button', { cls: 'hand lock', type: 'button', 'aria-label': WHY, title: WHY, onclick: () => toast(WHY) }, ic('lock')) : h('span', { cls: 'hand' })
    const drag = (el, launch) => {
      if (!Sortable || !S.me.canVote) return
      let r = null
      Sortable.create(el, { handle: '.hand:not(.lock)', draggable: '[data-n]', animation: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150, forceFallback: true, fallbackOnBody: true, scrollSensitivity: 60,
        onStart: (e) => { document.body.classList.add('moving2'); const l = list(launch), s = l.find((x) => x.stage_id === Number(e.item.dataset.n)); r = { l, s, at: range(s, l) }; for (const q of el.children) { const i = l.findIndex((x) => x.stage_id === Number(q.dataset.n)), out = l[i] !== s && (i < r.at[0] || i > r.at[1]); q.classList.toggle('off', out) } const need = s.block?.depends.filter((d) => !d.done).map((d) => `«${d.title}»`); if (need?.length) toast(`«${s.title}» ждёт: ${need.join(', ')}`) },
        onMove: (e) => { const i = r.l.findIndex((x) => x.stage_id === Number(e.related.dataset.n)); return i >= r.at[0] && i <= r.at[1] },
        onEnd: (e) => { document.body.classList.remove('moving2'); if (e.newDraggableIndex === e.oldDraggableIndex) return paint(); move(r.s, e.newDraggableIndex) } })
    }
    const pct = (s) => (s.done ? 100 : s.work?.spent ? Math.round((s.work.spent / (s.work.spent + (s.work.left ?? 0) || 1)) * 100) : 0)
    const progress = (s) => { const i = h('i'); i.style.width = `${pct(s)}%`; const old = s.work?.touched && !s.done ? Math.floor((Date.now() - new Date(s.work.touched)) / DAY) : 0; return h('div', { cls: 'prg' }, h('div', { cls: 'pline', role: 'img', 'aria-label': `Сделано ${pct(s)}%` }, i), h('small', { cls: 'mute' }, s.done ? 'готов' : s.work?.spent === null || !s.work ? 'часы не введены' : `${pct(s)}%${old > 2 ? `, часы ${plural(old, 'день', 'дня', 'дней')} назад` : ''}`)) }
    const lagText = (s) => (s.work?.lag ? `${s.work.lag > 0 ? 'позже' : 'раньше'} плана на ${plural(Math.abs(s.work.lag), 'день', 'дня', 'дней')}` : '')
    const pick = (s) => { open = open === s.stage_id ? null : s.stage_id; const to = open ? `#/project/b-${open}` : tab === 'graph' ? '#/project/graph' : '#/project'; if (tab === 'blocks') { history.replaceState(null, '', to); K.moved() } paint(); if (open) box.querySelector('.pside h2')?.focus({ preventScroll: !matchMedia('(max-width: 999px)').matches }) }
    const row = (s) => h('div', { cls: `blk ${open === s.stage_id ? 'on' : ''} ${draft?.moved.has(s.stage_id) ? 'fresh' : ''}`, 'data-n': String(s.stage_id), id: `at-stage-${s.stage_id}` }, hand(s),
      h('button', { cls: 'btitle', type: 'button', 'aria-expanded': String(open === s.stage_id), onclick: () => pick(s) }, h('b', null, `${s.n}. ${s.title}`), (s.block?.gives || s.note) && h('span', { cls: 'gives' }, s.block?.gives || s.note), h('span', null, [s.block?.depends.some((d) => !d.done) && `ждёт: ${s.block.depends.filter((d) => !d.done).map((d) => d.title).join(', ')}`, plural(s.screens.length, 'экран', 'экрана', 'экранов'), s.questions > 0 && plural(s.questions, 'вопрос', 'вопроса', 'вопросов')].filter(Boolean).join(' · '))),
      h('div', { cls: 'bwhen' }, s.block?.launch === false && !s.done ? 'после запуска' : s.work?.start ? span(s.work.start, s.work.end) : s.work?.aside ? 'готовность не подтверждена' : s.due ? `до ${short(s.due)}` : 'без срока', h('small', { cls: s.work?.lag > 0 ? 'nope' : 'mute' }, s.block?.launch === false ? '' : lagText(s)), s.work?.proto && h('small', { cls: 'yes' }, 'прототип готов')),
      h('div', { cls: 'bhours' }, s.work?.hours != null ? `${num(s.work.hours)} ч` : ''), progress(s), actions(s))

    // ---------- блок справа ----------
    const side = (s) => {
      const w = s.work, form = S.me.canDev && s.block && hoursForm(s)
      return h('aside', { cls: 'pside', 'aria-label': s.title }, h('div', { cls: 'row' }, h('h2', { cls: 'grow', tabIndex: -1 }, `${s.n}. ${s.title}`), h('button', { cls: 'icon', type: 'button', 'aria-label': 'Закрыть', onclick: () => pick(s) }, ic('x'))),
        h('div', { cls: 'row' }, s.block && h('span', { cls: `tag ${s.block.launch ? 'new' : ''}` }, s.block.launch ? 'До запуска' : 'После запуска'), w?.start && h('span', { cls: 'tag' }, span(w.start, w.end)), w?.lag > 0 && h('span', { cls: 'tag no' }, lagText(s)), w?.aside && !s.done && h('span', { cls: 'tag ask' }, 'Готовность не подтверждена')),
        s.block?.gives && [h('h3', null, 'Что получит магазин'), h('p', null, s.block.gives)], s.block?.ready && [h('h3', null, 'Уже работает'), h('p', null, s.block.ready)], s.note && h('p', { cls: 'mute' }, s.note),
        s.block?.depends.length > 0 && [h('h3', null, 'Ждёт'), h('p', null, s.block.depends.map((d, i) => [i > 0 && ', ', h('a', { href: `#/project/b-${d.stage_id}` }, `${d.n}. ${d.title}`), d.done && ' (готово)']))],
        s.processes?.length > 0 && [h('h3', null, s.processes.length > 1 ? 'Процессы' : 'Процесс'), h('div', { cls: 'row' }, s.processes.map((x) => h('a', { cls: 'btn sm', href: `#/schemes/${encodeURIComponent(x.id)}` }, ic('schemes'), `${x.id}. ${x.title}`)))],
        w && [h('h3', null, 'Часы'), h('p', null, `По плану ${w.hours === null ? 'не указаны' : `${num(w.hours)} ч`}. ${w.spent === null ? 'Потраченные ещё не вносили.' : `Потрачено ${num(w.spent)}, осталось ${num(w.left)} ч.`}`, w.base && h('span', { cls: 'mute' }, ` Исходный план: ${span(...w.base)}.`))], form,
        h('h3', null, `Экраны: ${s.screens.length}`), S.me.canVote && s.screens.some((x) => S.list.find((y) => y.id === x.id)?.waits_me) && h('p', { cls: 'small' }, h('a', { href: '#/review' }, 'Согласование'), ' идёт по процессам.'), h('ul', { cls: 'pscreens' }, s.screens.map((x) => h('li', { cls: 'row' }, h('a', { cls: 'grow', href: url(x.id) }, full(x)), h('span', { cls: `tag ${x.dev === 'done' || x.state === 'accepted' ? 'ok' : x.questions || (!x.has_spec && !x.do_not_build) ? 'ask' : ''}` }, x.do_not_build ? 'не делаем' : x.questions ? 'есть вопрос' : !x.has_spec ? 'нет ТЗ' : x.dev === 'done' ? 'готов' : x.state === 'accepted' ? 'согласован' : 'ждёт согласия')))),
        S.me.canVote && h('button', { cls: 'btn', type: 'button', onclick: () => stageDialog(p, extra.get(s.stage_id), save) }, ic('edit'), 'Изменить блок'))
    }
    const hoursForm = (s) => {
      const w = s.work ?? {}, was = typed.get(s.stage_id) ?? {}
      const input = (name, value, o) => h('input', { name, value: was[name] ?? value ?? '', 'data-draft': `hours:${s.stage_id}:${name}`, oninput: (e) => typed.set(s.stage_id, { ...typed.get(s.stage_id), [name]: e.target.value }), ...o })
      const f = h('form', { cls: 'phours', onsubmit: act(async () => {
        const v = (n) => (f[n].value === '' ? null : Number(f[n].value)), d = (n) => f[n].value || null
        await save([{ op: 'set', stage_id: s.stage_id, hours: v('hours'), spent: v('spent'), left: v('left'), began: d('began'), ...(s.done ? { ended: d('ended') } : {}) }], undefined, () => typed.delete(s.stage_id))
      }) }, [['hours', 'По плану', w.hours], ['spent', 'Потрачено', w.spent], ['left', 'Осталось', w.left]].map(([n, l, v]) => h('label', { cls: 'f' }, h('span', null, `${l}, ч`), input(n, v, { type: 'number', min: '0', step: '0.25', inputMode: 'decimal' }))),
        h('label', { cls: 'f' }, h('span', null, 'Начали'), input('began', w.began, { type: 'date', max: p.today })), s.done && h('label', { cls: 'f' }, h('span', null, 'Закончили'), input('ended', w.ended, { type: 'date', max: p.today })),
        h('div', { cls: 'row' }, h('button', { cls: 'btn sm pri', type: 'submit' }, 'Записать часы'), h('button', { cls: 'btn sm', type: 'button', onclick: () => doneDialog(s) }, s.done ? 'Вернуть в работу' : 'Блок готов'), h('button', { cls: 'btn sm', type: 'button', 'aria-pressed': String(!!w.proto), onclick: act(() => save([{ op: 'set', stage_id: s.stage_id, proto: !w.proto }])) }, w.proto ? 'Прототип готов' : 'Отметить прототип')))
      return h('details', { open: draft ? null : '' }, h('summary', null, 'Внести часы и ход'), f)
    }
    const doneDialog = act2(async (s) => {
      if (s.done) return save([{ op: 'set', stage_id: s.stage_id, done: false }])
      const w = s.work ?? {}, d = h('dialog', { onclose: () => d.remove() }), f = h('form', { onsubmit: act(async () => { await save([{ op: 'set', stage_id: s.stage_id, done: true, began: f.began.value || null, ended: f.ended.value }]); d.close() }) }, h('h2', null, `Блок «${s.title}» готов`), h('div', { cls: 'two' }, h('label', { cls: 'f' }, h('span', null, 'Начали'), h('input', { name: 'began', type: 'date', max: p.today, value: w.began ?? (w.base?.[0] <= p.today ? w.base[0] : '') })), h('label', { cls: 'f' }, h('span', null, 'Закончили'), h('input', { name: 'ended', type: 'date', required: true, max: p.today, value: p.today }))), h('p', { cls: 'mute small' }, 'Даты готового блока больше не двигаются.'), h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Готов'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
      d.append(f); document.body.append(d); openDialog(d)
    })
    function act2(fn) { return (...a) => Promise.resolve(fn(...a)).catch((e) => toast(e.message)) }

    // ---------- график ----------
    const graph = () => {
      const all = now().filter((s) => s.work?.start), later = all.filter((s) => s.block?.launch === false && !s.done), rows = all.filter((s) => !later.includes(s))
      if (!rows.length) return h('div', { cls: 'empty' }, ic('plan'), 'Дат пока нет: у блоков не указаны часы')
      const pr = draft?.next?.shift ? { ...p.project, launch: draft.next.shift.launch.now } : p.project
      const from = [p.today, ...rows.flatMap((s) => [s.work.start, s.work.base?.[0]])].filter(Boolean).sort()[0], to = [pr.launch, ...rows.flatMap((s) => [s.work.end, s.work.base?.[1]])].filter(Boolean).sort().at(-1)
      const a = ms(from) - ((new Date(from).getUTCDay() + 6) % 7) * DAY, z = ms(to) + 8 * DAY, put = (el, l, w) => { el.style.left = `${((l - a) / (z - a)) * 100}%`; if (w !== undefined) el.style.width = `${(w / (z - a)) * 100}%`; return el }
      const off = new Set(pr.settings.off)
      const grid = () => { const o = []; for (let d = a; d < z; d += DAY) { const w = new Date(d).getUTCDay(); if (w === 0 || w === 6 || off.has(iso(d))) o.push(put(h('i', { cls: 'we' }), d, DAY)) } if (ms(p.today) >= a) o.push(put(h('i', { cls: 'gnow' }), ms(p.today))); if (pr.launch) o.push(put(h('i', { cls: 'glaunch' }), ms(pr.launch) + DAY)); return o }
      const weeks = []
      for (let d = a; d < z - 3 * DAY; d += 7 * DAY) weeks.push(put(h('small', null, short(iso(d))), d))
      const line = (s) => { const w = s.work, done = h('em'), len = ms(w.end) - ms(w.start) + DAY; done.style.width = `${pct(s)}%`; const at = [`${span(w.start, w.end)}, сделано ${pct(s)}%`, w.base && `по плану ${span(...w.base)}`, lagText(s)].filter(Boolean).join(', ')
        return h('div', { cls: `grow2 ${draft?.moved.has(s.stage_id) ? 'fresh' : ''}`, 'data-n': String(s.stage_id) }, hand(s), h('button', { cls: 'gname', type: 'button', 'aria-label': `${s.n}. ${s.title}: ${at}`, onclick: () => pick(s) }, `${s.n}. ${s.title}`), h('div', { cls: 'gcal' }, grid(), put(h('i', { cls: 'gbar', title: at }, done), ms(w.start), len), w.base && put(h('i', { cls: 'gbase' }), ms(w.base[0]), ms(w.base[1]) - ms(w.base[0]) + DAY), w.proto && put(h('i', { cls: 'gproto', title: 'Прототип готов' }), ms(w.start) + len))) }
      const doneRows = h('div', null, rows.filter((s) => s.done).map(line)), live = h('div', null, rows.filter((s) => !s.done).map(line))
      drag(live, true)
      return h('div', null, h('div', { cls: 'gantt' }, h('div', { cls: 'grow2 ghead' }, h('span'), h('b', null, 'Блок'), h('div', { cls: 'gcal' }, grid(), weeks)), doneRows, live),
        h('div', { cls: 'glist' }, rows.map((s) => h('button', { type: 'button', onclick: () => pick(s) }, h('span', { cls: 'grow' }, `${s.n}. ${s.title}`), h('span', { cls: s.work.lag > 0 ? 'nope' : 'mute' }, span(s.work.start, s.work.end))))),
        h('ul', { cls: 'glegend small mute' }, [['gbar', 'расчёт'], ['gdone', 'сделано'], ['gbase', 'исходный план'], ['gproto', 'прототип готов'], ['gnow', 'сегодня'], ['glaunch', 'запуск'], ['we', 'нерабочие дни']].map(([c, t]) => h('li', null, h('i', { cls: c }), t))),
        later.length > 0 && h('p', { cls: 'mute small' }, `После запуска: ${later.map((s) => s.title).join(', ')}`))
    }
    const blocksView = () => {
      const done = now().filter((s) => s.done), A = h('div', null, list(true).map(row)), B = h('div', null, list(false).map(row)), launch = draft?.next?.shift?.launch.now ?? p.project?.launch
      drag(A, true); drag(B, false)
      const free = p.without_priority.map((id) => S.list.find((s) => s.id === id)).filter(Boolean)
      return h('div', null, done.length > 0 && h('details', { id: 'at-done' }, h('summary', null, `Готовые блоки: ${done.length}`), done.map(row)), A, h('div', { cls: 'launchline' }, launch ? `Запуск ${short(launch)}` : 'Запуск'), B, !list(false).length && h('p', { cls: 'mute small' }, 'После запуска блоков нет'),
        S.me.canVote && h('button', { cls: 'btn', type: 'button', onclick: () => stageDialog(p, null, save) }, ic('plus'), 'Добавить блок'),
        free.length > 0 && h('details', { cls: 'panel', id: 'at-free' }, h('summary', null, `Без блока: ${plural(free.length, 'экран', 'экрана', 'экранов')}`), h('p', { cls: 'mute small' }, 'Добавьте их в блок кнопкой «Изменить» или отложите в бэклог.'), h('ul', { cls: 'pscreens' }, free.map((s) => h('li', null, h('a', { href: url(s.id) }, full(s)))))), planRest(p, save))
    }
    const facts = () => {
      const pr = p.project, l = draft?.next?.shift?.launch.now ?? pr?.launch, w = p.progress.week, week = [[w.agreed, 'согласовано'], [w.doing, 'в работу'], [w.review, 'на проверку'], [w.done, 'готово']].filter((x) => x[0]).map(([n, t]) => `${t} ${n}`)
      const untold = now().some((s) => s.block?.launch && !s.done && !s.work?.aside && s.work?.hours != null && s.work.base?.[0] < p.today && s.work.spent === null)
      const one = (t, v, c) => h('div', null, h('small', null, t), h('b', { cls: c }, v))
      return h('div', { cls: 'pfacts' }, pr && [one('Запуск', short(l), pr.lag > 0 ? 'nope' : ''), pr.base_launch && one('По плану', short(pr.base_launch)), pr.lag !== null && one('Отставание', pr.lag > 0 ? plural(pr.lag, 'день', 'дня', 'дней') : 'нет'), one('Осталось', `${num(pr.left)} ч`)], one('Экраны', `${p.progress.percent}%`), week.length > 0 && one('За неделю', week.join(', ')), untold && h('p', { cls: 'tag ask' }, 'По начатым блокам не внесены часы: дата запуска приблизительная'))
    }
    const settings = () => {
      const s = p.project?.settings
      if (!s || !S.me.canDev) return null
      return iconBtn('settings', 'Расчёт дат', () => {
        const f = h('form', { onsubmit: act(async () => { await save([{ op: 'settings', cap: Number(f.cap.value), k: Number(f.k.value), start: f.start.value, off: f.off.value.split(/[\s,;]+/).filter(Boolean) }]); d.close() }) }, h('h2', null, 'Расчёт дат'), h('div', { cls: 'two' }, h('label', { cls: 'f' }, h('span', null, 'Часов в рабочем дне'), h('input', { name: 'cap', type: 'number', min: '1', max: '24', step: '0.5', required: true, value: String(s.cap) })), h('label', { cls: 'f' }, h('span', null, 'Запас на общие работы'), h('input', { name: 'k', type: 'number', min: '1', max: '3', step: '0.01', required: true, value: String(s.k) }))), h('label', { cls: 'f' }, h('span', null, 'Начало'), h('input', { name: 'start', type: 'date', required: true, value: s.start })), h('label', { cls: 'f' }, h('span', null, 'Нерабочие дни, кроме суббот и воскресений'), (() => { const t = h('textarea', { name: 'off', rows: 3 }); t.value = s.off.join(', '); return t })()),
          h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')), h('button', { cls: 'link', type: 'button', onclick: act(async () => { if (await ask('Зафиксировать исходный план заново?', 'Отставание будет считаться от нынешних дат. Прежний исходный план заменится.', { label: 'Зафиксировать' })) { await save([{ op: 'baseline' }]); d.close() } }) }, 'Сделать нынешние даты исходным планом'))
        const d = h('dialog', { onclose: () => d.remove() }, f)
        document.body.append(d); openDialog(d)
      })
    }
    const paint = () => {
      const cur = open && now().find((s) => s.stage_id === open), top = scrollY
      box.className = `psplit ${cur ? 'two' : ''}`
      box.replaceChildren(tab === 'graph' ? graph() : blocksView(), ...(cur ? [side(cur)] : []))
      if (cur?.done) box.querySelector('#at-done')?.setAttribute('open', '')
      bar.replaceChildren(...(draft ? [h('div', { cls: 'applybar', role: 'status' }, h('span', { cls: 'grow' }, draft.next.shift?.text ?? 'Порядок изменён'), h('button', { cls: 'btn pri', type: 'button', onclick: act(async () => { const ops = draft.ops; await api('POST', '/plan', { ops, base_v: p.v }); draft = null; toast('Порядок сохранён'); await refresh() }) }, 'Применить'), h('button', { cls: 'btn', type: 'button', onclick: () => { draft = null; paint() } }, 'Отменить'))] : []))
      const f = factsBox(); factBox.replaceWith(f); factBox = f
      scrollTo(0, top)
    }
    const factsBox = () => facts()
    let factBox = h('div')
    // сначала содержимое, потом страница: она возвращает курсор в поле, где он стоял
    const top = head([factBox, settings()])
    paint()
    shell('project', top, box, bar)
    if (path.startsWith('/project/b-') && !extra.has(open)) { const old = p.archive.find((a) => a.stage_id === open); toast(old ? `Приоритет «${old.title}» в архиве плана` : 'Такого блока нет'); if (old) document.getElementById('at-archive')?.setAttribute('open', '') }
  }
}
