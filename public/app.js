// Интерфейс без сборки. Текст всегда выводится как текст: innerHTML не используется.
const FIELDS = { goal: 'Цель', screen: 'Что на экране', rules: 'Правила', access: 'Права и журнал действий', accept: 'Приёмка', ask: 'Решить' }
const KIT = 'ui-kit'
const KIT_FIELDS = { goal: 'Назначение', screen: 'Значения и компоненты', rules: 'Правила', access: 'Исключения и изменения', accept: 'Проверка экрана', ask: 'Решить' }
const fieldsOf = (id) => (id === KIT ? KIT_FIELDS : FIELDS)
const sidesOf = (id) => (id === KIT ? [['phone', 'Светлая тема'], ['tablet', 'Тёмная тема']] : [['phone', 'Телефон'], ['tablet', 'Планшет']])
const full = (s) => (s.id === KIT ? s.title : `№${s.id}. ${s.title}`)
const DEV = { none: 'Не начато', doing: 'В работе', review: 'На проверке', done: 'Готово' }
const STATUS = { proposed: 'Предложена', accepted: 'Действует', rejected: 'Отклонена', replaced: 'Заменена' }
const $app = document.getElementById('app')
const S = { me: null, users: {}, list: [], seen: 0, last: 0, storage: null, q: '', filter: 'all', prio: '', found: null, picked: new Set(), drafts: {}, tab: {}, scroll: 0 }

// ---------- помощники ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k === 'cls' ? 'class' : k, v === true ? '' : v)
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false))
  return el
}
async function api(method, path, body) {
  const raw = body instanceof Blob
  let r
  try {
    r = await fetch('/api' + path, { method, headers: body && !raw ? { 'content-type': 'application/json' } : {}, body: raw ? body : body && JSON.stringify(body) })
  } catch {
    throw new Error('Нет связи с сервером')
  }
  const d = await r.json().catch(() => ({}))
  if (r.status === 401 && path !== '/login') { S.me = null; live?.close(); login() }
  if (!r.ok) throw Object.assign(new Error(d.error ?? 'Ошибка сервера'), { status: r.status })
  return d
}
let toastTimer
const toast = (t) => {
  const el = document.getElementById('toast')
  el.textContent = t
  el.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('on'), 4000)
}
/** Кнопка с защитой от двойного нажатия. */
const act = (fn) => async (e) => {
  e.preventDefault()
  const b = e.submitter ?? (e.currentTarget.tagName === 'FORM' ? e.currentTarget.querySelector('[type=submit]') : e.currentTarget)
  if (b.disabled) return
  b.disabled = true
  try { await fn(e) } catch (x) { toast(x.message) } finally { b.disabled = false }
}
const name = (id) => S.users[id]?.name ?? id
const when = (iso) => {
  const d = new Date(iso)
  const t = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? `сегодня, ${t}` : `${d.toLocaleDateString('ru', { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}, ${t}`
}
const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c}`
const url = (id) => `#/s/${encodeURIComponent(id)}`
/** Адреса в тексте становятся ссылками, остальное остаётся текстом. */
const linkify = (t) => t.split(/(https?:\/\/[^\s<>«»"]*[^\s<>«»".,;:!?)])/).map((x, i) => (i % 2 ? h('a', { href: x, target: '_blank', rel: 'noopener noreferrer' }, x) : x))
const draft = (key, el) => {
  el.dataset.draft = key
  el.value = S.drafts[key] ?? ''
  el.addEventListener('input', () => (S.drafts[key] = el.value))
  return el
}
function ask(title, text, { label, reason, danger } = {}) {
  return new Promise((done) => {
    const area = reason ? h('textarea', { required: true, 'aria-label': reason, placeholder: reason, maxLength: 2000 }) : null
    const d = h('dialog', { onclose: () => { d.remove(); done(d.returnValue === 'ok' ? (area ? area.value.trim() : true) : null) } },
      h('form', { method: 'dialog', onsubmit: (e) => { if (e.submitter?.value === 'ok' && area && !area.value.trim()) { e.preventDefault(); area.focus() } } },
        h('h2', null, title), text && h('p', { cls: 'mute', style: null }, text), area && h('label', { cls: 'f' }, area),
        h('div', { cls: 'row' , id: 'dlg-actions' }, h('button', { cls: `btn grow ${danger ? 'danger' : 'pri'}`, value: 'ok' }, label), h('button', { cls: 'btn', value: 'no', formnovalidate: true }, 'Отмена'))))
    d.querySelector('#dlg-actions').style.marginTop = '18px'
    document.body.append(d)
    d.showModal()
  })
}
const zoom = (src, alt) => {
  const d = h('dialog', { cls: 'big', onclose: () => d.remove() }, h('img', { src, alt }), h('div', { cls: 'row' }, h('a', { cls: 'btn grow', href: src, target: '_blank', rel: 'noopener' }, 'Открыть отдельно'), h('button', { cls: 'btn grow', onclick: () => d.close() }, 'Закрыть')))
  document.body.append(d)
  d.showModal()
}
const shot = (sha, alt) => h('button', { 'aria-label': `Увеличить: ${alt}`, cls: 'plain', onclick: () => zoom(`/files/${sha}`, alt) }, h('img', { src: `/files/${sha}`, alt }))

// ---------- вход ----------
function login() {
  const err = h('p', { cls: 'nope', role: 'alert' })
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault()
    const b = f.querySelector('button')
    b.disabled = true
    err.textContent = ''
    try { await api('POST', '/login', { login: f.login.value, password: f.password.value }); await start() } catch (x) { err.textContent = x.message } finally { b.disabled = false }
  } },
    h('h1', null, 'ТЗ по экранам'),
    h('label', { cls: 'f' }, h('span', null, 'Логин'), h('input', { name: 'login', autocomplete: 'username', autocapitalize: 'none', required: true })),
    h('label', { cls: 'f' }, h('span', null, 'Пароль'), h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    err, h('p', null, h('button', { cls: 'btn pri', type: 'submit' }, 'Войти')))
  f.querySelector('.btn').style.cssText = 'width:100%;margin-top:18px'
  $app.replaceChildren(h('div', { cls: 'login' }, f))
}

// ---------- каркас ----------
let view = null // { key, render }
function shell(tab, ...content) {
  const waits = S.list.filter((s) => s.waits_me).length + S.list.reduce((n, s) => n + s.polls_wait_me, 0)
  const t = (id, href, label, n) => h('a', { cls: 'tab', href, 'aria-current': tab === id ? 'page' : null }, label, n ? h('span', { cls: 'num' }, String(n > 99 && id === 'news' ? '99+' : n)) : null)
  const focus = document.activeElement?.dataset?.draft
  const sel = focus && [document.activeElement.selectionStart, document.activeElement.selectionEnd]
  $app.replaceChildren(
    h('header', { cls: 'top' }, h('div', null, t('map', '#/', 'Карта'), S.me.canVote && t('review', '#/review', 'Согласование', waits), t('kit', `#/s/${KIT}`, 'UI kit'), t('news', '#/news', 'Новое', S.unread),
      h('details', { cls: 'menu' }, h('summary', { 'aria-label': `Меню, ${S.me.name}` }, h('span', { cls: 'who' }, S.me.name), h('span', { cls: 'dots', 'aria-hidden': 'true' }, '⋮')), h('div', null,
        h('a', { href: '/api/export?format=zip', download: true }, 'Скачать ТЗ и снимки, ZIP'),
        h('a', { href: '/api/export?format=md', download: true }, 'Скачать ТЗ текстом'),
        h('a', { href: '#/new' }, 'Добавить экран'),
        h('a', { href: `#/s/${KIT}` }, 'UI kit'),
        h('a', { href: '#/guide' }, 'Как пользоваться'),
        h('button', { onclick: act(async () => { await api('POST', '/logout'); location.reload() }) }, 'Выйти'))))),
    S.storage?.error ? h('div', { cls: 'warn', role: 'status' }, S.storage.error) : '',
    h('main', null, content))
  if (focus) {
    const el = $app.querySelector(`[data-draft="${CSS.escape(focus)}"]`)
    el?.focus({ preventScroll: true })
    if (el && sel[0] !== null) el.setSelectionRange(...sel)
  }
}

const badge = (s) => s.skip ? h('span', { cls: 'tag no' }, s.state === 'proposed' ? 'Предлагают не делать' : 'Не делаем')
  : s.state === 'accepted' ? h('span', { cls: 'tag ok' }, 'Согласовано')
  : s.state === 'changing' ? h('span', { cls: 'tag new' }, 'Есть изменение')
  : s.state === 'proposed' ? h('span', { cls: 'tag new' }, `Согласны ${s.open.votes.filter((v) => v.vote === 'yes').length} из ${Object.values(S.users).filter((u) => u.canVote).length}`)
  : h('span', { cls: 'tag' }, 'Отклонено')

// ---------- карта ----------
const FILTERS = [
  ['all', 'Все', () => true],
  ['me', 'Ждут меня', (s) => s.waits_me],
  ['ok', 'Согласованы', (s) => s.state === 'accepted' || s.state === 'changing'],
  ['chg', 'Есть изменение', (s) => s.state === 'changing'],
  ['ask', 'Есть вопросы', (s) => s.questions > 0],
  ['poll', 'Опросы', (s) => s.polls > 0],
  ['nospec', 'Без ТЗ', (s) => !s.has_spec && !s.skip],
  ['dev', 'В разработке', (s) => s.dev === 'doing' || s.dev === 'review'],
]
let searchTimer
function mapPage() {
  const box = h('div')
  const chips = h('div', { cls: 'chips', role: 'group', 'aria-label': 'Фильтры' })
  const draw = () => {
    const base = S.list.filter((s) => s.id !== KIT && (!S.found || S.found.has(s.id)) && (S.prio === '' || (S.prio === 'any' ? s.priority !== null : s.priority === Number(S.prio))))
    chips.replaceChildren(...FILTERS.filter(([id]) => id !== 'me' || S.me.canVote).map(([id, label, fn]) => h('button', { cls: 'chip', 'aria-pressed': String(S.filter === id), onclick: () => { S.filter = id; draw() } }, label, h('b', null, String(base.filter(fn).length)))))
    const fn = FILTERS.find((f) => f[0] === S.filter)[2]
    const list = base.filter(fn)
    const groups = Map.groupBy(list, (s) => s.group)
    box.replaceChildren(...(list.length ? [...groups].map(([g, items]) => h('section', null, h('div', { cls: 'group' }, h('h2', null, g), h('span', { cls: 'mute' }, String(items.length))), h('div', { cls: 'grid' }, items.map(card)))) : [h('p', { cls: 'empty' }, 'Ничего не найдено')]))
  }
  const search = h('input', { type: 'search', placeholder: 'Номер, название, слова из ТЗ', 'aria-label': 'Поиск', 'data-draft': 'search' })
  search.value = S.q
  search.addEventListener('input', () => {
    S.q = search.value
    clearTimeout(searchTimer)
    searchTimer = setTimeout(async () => {
      const q = S.q.trim()
      try {
        const found = q ? new Set((await api('GET', `/screens?q=${encodeURIComponent(q)}`)).map((s) => s.id)) : null
        if (q === S.q.trim()) { S.found = found; draw() }
      } catch (e) { toast(e.message) }
    }, 250)
  })
  const prios = [...new Set(S.list.map((s) => s.priority).filter((p) => p !== null))].sort((a, b) => a - b)
  const sel = h('select', { 'aria-label': 'Приоритет', onchange: () => { S.prio = sel.value; draw() } }, h('option', { value: '' }, 'Любой приоритет'), h('option', { value: 'any' }, 'Только с приоритетом'), prios.map((p) => h('option', { value: String(p) }, `Приоритет ${p}`)))
  sel.value = S.prio
  draw()
  shell('map', h('div', { cls: 'tools' }, search, sel, h('a', { cls: 'btn kitbtn', href: `#/s/${KIT}` }, 'UI kit'), h('a', { cls: 'btn addbtn', href: '#/new' }, 'Добавить экран'), chips), box)
}
const card = (s) => h('a', { cls: 'card', href: url(s.id) },
  h('div', { cls: 'thumb' }, s.phone_sha || s.tablet_sha ? h('img', { src: `/files/${s.phone_sha ?? s.tablet_sha}`, alt: '', loading: 'lazy' }) : 'Нет снимка'),
  h('div', null, h('span', { cls: 'mute small' }, `№${s.id}${s.priority !== null ? ` · приоритет ${s.priority}` : ''}`), h('b', null, s.title),
    h('div', { cls: 'row' }, badge(s), s.dev !== 'none' && h('span', { cls: 'tag' }, DEV[s.dev]), s.spec_changed && h('span', { cls: 'tag ask' }, 'ТЗ изменилось'), s.questions > 0 && h('span', { cls: 'tag ask' }, plural(s.questions, 'вопрос', 'вопроса', 'вопросов')), !s.has_spec && !s.skip && h('span', { cls: 'tag' }, 'Без ТЗ'), s.polls > 0 && h('span', { cls: `tag ${s.polls_wait_me ? 'ask' : ''}` }, s.polls_wait_me ? 'Опрос ждёт ответа' : 'Опрос'), s.notes > 0 && h('span', { cls: 'tag', 'aria-label': `Комментариев: ${s.notes}` }, `💬 ${s.notes}`))))

// ---------- ТЗ ----------
/** Рядом с кодом цвета показываем сам цвет. */
const swatch = (t) => t.split(/(#[0-9a-f]{6}\b)/i).map((x, i) => { if (!(i % 2)) return x; const c = h('span', { cls: 'sw', 'aria-hidden': 'true' }); c.style.background = x; return [c, x] })
/** Текст ТЗ, при before отмечает добавленное и убранное. */
function specView(spec, before, fields = FIELDS) {
  const out = []
  for (const [k, label] of Object.entries(fields)) {
    const now = [].concat(spec[k]).filter(Boolean)
    const was = before ? [].concat(before[k]).filter(Boolean) : null
    const gone = was ? was.filter((x) => !now.includes(x)) : []
    if (!now.length && !gone.length) continue
    const mark = (x) => (was && !was.includes(x) ? h('span', { cls: 'add' }, swatch(x)) : swatch(x))
    const items = [...now.map(mark), ...gone.map((x) => h('span', { cls: 'del' }, x))]
    const body = Array.isArray(spec[k]) ? h('ul', null, items.map((x) => h('li', null, x))) : items.map((x) => h('p', null, x))
    out.push(k === 'ask' && now.length ? h('div', { cls: 'questions' }, h('h3', null, 'Решить до согласования'), body) : [h('h3', null, label), body])
  }
  return h('div', { cls: 'spec' }, out.length ? out : h('p', { cls: 'mute' }, 'ТЗ ещё не написано'))
}

// ---------- экран ----------
async function screenPage(id) {
  const s = await api('GET', `/screens/${encodeURIComponent(id)}`)
  return () => {
    const { actual, proposal } = s
    const both = actual && proposal
    const tab = both ? (S.tab[id] ?? 'new') : proposal ? 'new' : 'now'
    const ed = tab === 'new' ? proposal : actual
    const before = tab === 'new' && both ? actual : null
    const order = S.list.filter((x) => x.id !== KIT)
    const i = order.findIndex((x) => x.id === id)
    const go = (d, label) => id !== KIT && order[i + d] ? h('a', { cls: 'btn', href: url(order[i + d].id), 'aria-label': `${label}: ${order[i + d].title}` }, d < 0 ? '←' : '→') : null
    const shots = []
    for (const [side, label] of sidesOf(id)) {
      const cur = ed?.[`${side}_sha`]
      const old = before?.[`${side}_sha`]
      if (before && old !== cur && old) shots.push(h('figure', null, h('figcaption', null, `${label}: было`), shot(old, `${label}, было`)))
      if (cur) shots.push(h('figure', null, h('figcaption', null, before && old !== cur ? `${label}: стало` : label), shot(cur, label)))
    }
    const meta = [s.group, s.priority !== null && `приоритет ${s.priority}`, s.base].filter(Boolean).join(' · ')
    shell(id === KIT ? 'kit' : 'map',
      id !== KIT && h('div', { cls: 'row nav' }, h('a', { cls: 'btn', href: '#/' }, 'К карте'), h('span', { cls: 'grow' }), go(-1, 'Предыдущий'), go(1, 'Следующий')),
      h('div', { cls: 'row' }, h('h1', { cls: 'grow' }, full(s))),
      id === KIT ? h('p', { cls: 'mute' }, 'Единые правила оформления. Все экраны рисуют только по ним.') : h('p', { cls: 'mute' }, meta, ' ', h('button', { cls: 'link small', onclick: () => metaDialog(s) }, 'Изменить')),
      h('div', { cls: 'screen' },
        h('div', { cls: 'shotcol' }, both && h('div', { cls: 'seg', role: 'group', 'aria-label': 'Редакция' }, [['new', 'Предложение'], ['now', 'Действует сейчас']].map(([t, l]) => h('button', { 'aria-pressed': String(tab === t), onclick: () => { S.tab[id] = t; view.render() } }, l))),
          h('div', { cls: 'panel' }, shots.length ? h('div', { cls: 'shots' }, shots) : h('p', { cls: 'mute' }, 'Снимков нет'))),
        h('div', null,
          h('section', { cls: 'panel' }, editionHead(s, ed, tab), ed ? specView(ed.spec, before?.spec, fieldsOf(id)) : null,
            tab === 'new' ? voteBox(s, proposal) : null,
            !(tab === 'new' && S.me.canVote) && h('p', null, h('a', { cls: 'btn', href: `${url(id)}/edit` }, ed ? 'Предложить изменение' : 'Написать ТЗ'))),
          actual && !actual.skip && id !== KIT && devBox(s),
          notesBox(s), historyBox(s))))
  }
}
function editionHead(s, ed, tab) {
  if (!ed) return h('p', { cls: 'mute' }, 'Действующей редакции нет. Последнее предложение отклонили.')
  return [h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, `${s.id === KIT ? 'UI kit' : 'ТЗ'}, редакция ${ed.n}`), h('span', { cls: `tag ${tab === 'new' ? 'new' : 'ok'}` }, tab === 'new' ? 'Ждёт согласования' : 'Действует')),
    h('p', { cls: 'mute small' }, `${name(ed.author)}, ${when(ed.at)}${ed.accepted_at ? `. Согласовано ${when(ed.accepted_at)}` : ''}`),
    ed.why && h('p', null, 'Почему: ', ed.why),
    ed.kit_n && h('p', { cls: 'small' }, h('a', { href: url(KIT) }, `Нарисован по UI kit, редакция ${ed.kit_n}`), s.kit && s.kit.n > ed.kit_n && [' ', h('span', { cls: 'tag ask' }, `UI kit обновился до ${s.kit.n}`)]),
    ed.skip && h('p', null, h('span', { cls: 'tag no' }, tab === 'new' ? 'Предлагают не делать этот экран' : 'Решено не делать'))]
}
function voteBox(s, p) {
  const mine = p.votes.find((v) => v.user_id === S.me.id)
  const send = (vote, reason) => api('POST', `/editions/${p.id}/vote`, { vote, reason }).then((r) => toast(r.accepted ? 'Согласовали все: ТЗ действует' : vote === 'yes' ? 'Ваше согласие записано' : 'Возражение записано'))
  return [h('h3', null, 'Согласование'), h('div', { cls: 'votes' }, Object.values(S.users).filter((u) => u.canVote).map((u) => {
    const v = p.votes.find((x) => x.user_id === u.id)
    return h('div', null, h('i', { cls: v ? (v.vote === 'yes' ? 'yes' : 'nope') : 'mute', 'aria-hidden': 'true' }, v ? (v.vote === 'yes' ? '✓' : '✕') : '·'), h('span', null, h('b', null, u.name), v ? `: ${v.vote === 'yes' ? 'согласие' : 'против'}, ${when(v.at)}` : ': ответа ещё нет', v?.reason && h('p', null, v.reason)))
  })),
  S.me.canVote && h('div', { cls: 'votebar' },
    p.blocked && h('p', { cls: 'small mute' }, 'Согласовать нельзя, пока в ТЗ есть вопросы. Ответьте на них через «Изменить ТЗ».'),
    mine?.vote !== 'yes' && h('button', { cls: 'btn pri', disabled: p.blocked, onclick: act(async () => { await send('yes'); await refresh() }) }, 'Прочитал и согласен'),
    mine?.vote !== 'no' && h('button', { cls: 'btn danger', onclick: act(async () => { const r = await ask('Что не так?', 'Причину увидят все участники.', { label: 'Отправить', reason: 'Что нужно изменить' }); if (r) { await send('no', r); await refresh() } }) }, 'Не согласен'),
    h('a', { cls: 'btn', href: `${url(s.id)}/edit` }, s.id === KIT ? 'Изменить UI kit' : 'Изменить ТЗ'),
    h('button', { cls: 'link small', onclick: act(async () => { const r = await ask('Отклонить предложение?', s.actual ? 'Продолжит действовать прежняя редакция.' : 'Экран останется без ТЗ, пока не предложат новое.', { label: 'Отклонить', reason: 'Причина', danger: true }); if (r) { await api('POST', `/editions/${p.id}/reject`, { reason: r }); await refresh() } }) }, 'Отклонить предложение'))]
}
const devBox = (s) => h('section', { cls: 'panel' }, h('h2', null, 'Разработка'),
  s.spec_changed && h('p', null, h('span', { cls: 'tag ask' }, 'ТЗ изменилось после начала работы')),
  S.me.canDev ? (() => {
    const sel = h('select', { 'aria-label': 'Статус разработки', onchange: async () => { try { await api('POST', `/screens/${encodeURIComponent(s.id)}/dev`, { status: sel.value }); toast('Статус сохранён') } catch (e) { toast(e.message) } await refresh() } }, Object.entries(DEV).map(([k, v]) => h('option', { value: k }, v)))
    sel.value = s.dev
    return [h('label', { cls: 'f' }, sel), s.spec_changed && h('button', { cls: 'link', onclick: act(async () => { await api('POST', `/screens/${encodeURIComponent(s.id)}/dev`, { status: s.dev }); await refresh() }) }, 'Изменения учтены')]
  })() : h('p', null, DEV[s.dev]))

const fileLink = (f) => h('a', { cls: 'file', href: `/files/${f.sha}`, target: '_blank', rel: 'noopener' }, f.mime.startsWith('image/') ? h('img', { src: `/files/${f.sha}`, alt: f.name, loading: 'lazy' }) : f.name)
async function upload(file) {
  if (file.size > 50 * 1024 * 1024) throw new Error(`${file.name}: больше 50 МБ`)
  return api('PUT', `/files?name=${encodeURIComponent(file.name)}`, file)
}
const noteView = (n) => h('article', { cls: 'note' }, h('div', { cls: 'row small' }, h('b', null, name(n.author)), h('span', { cls: 'mute' }, when(n.at) + (n.edited_at ? ', изменён' : '')),
      n.author === S.me.id && n.text && h('button', { cls: 'link small', onclick: () => editNote(n) }, 'Править')), n.text && h('p', null, linkify(n.text)), n.files.map(fileLink))
function notesBox(s) {
  const key = `note:${s.id}`
  const files = (S.drafts[`${key}:files`] ??= [])
  const list = h('div')
  const drawFiles = () => list.replaceChildren(...files.map((f) => h('button', { type: 'button', cls: 'file', 'aria-label': `Убрать ${f.name}`, onclick: () => { files.splice(files.indexOf(f), 1); drawFiles() } }, `${f.name}  ✕`)))
  drawFiles()
  const area = draft(key, h('textarea', { placeholder: 'Комментарий', 'aria-label': 'Комментарий', maxLength: 10000 }))
  const pick = h('input', { type: 'file', multiple: true, hidden: true, onchange: async () => { for (const f of pick.files) try { files.push(await upload(f)); drawFiles() } catch (e) { toast(e.message) } pick.value = '' } })
  return h('section', { cls: 'panel' }, h('h2', null, 'Обсуждение'),
    [...s.notes.map((n) => [n.at, noteView(n)]), ...s.polls.map((p) => [p.at, pollView(p)])].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map((x) => x[1]),
    h('form', { onsubmit: act(async () => {
      if (!area.value.trim() && !files.length) return area.focus()
      await api('POST', `/screens/${encodeURIComponent(s.id)}/notes`, { text: area.value, files: files.map((f) => f.sha) })
      delete S.drafts[key]; delete S.drafts[`${key}:files`]
      await refresh()
    }) }, h('label', { cls: 'f' }, area), list, h('div', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Отправить'), h('button', { cls: 'btn', type: 'button', onclick: () => pick.click() }, 'Приложить файл'), h('button', { cls: 'btn', type: 'button', onclick: () => pollDialog(s) }, 'Создать опрос'), pick)))
}
function pollView(p) {
  const mine = p.votes.find((v) => v.user_id === S.me.id)
  const key = `poll:${p.id}`
  const picked = new Set(S.drafts[key] ?? mine?.choices ?? [])
  const people = Object.values(S.users).filter((u) => u.human)
  const wait = people.filter((u) => !p.votes.some((v) => v.user_id === u.id))
  const send = async (choices) => { await api('POST', `/polls/${p.id}/vote`, { choices }); delete S.drafts[key]; toast('Ответ записан'); await refresh() }
  const row = (o, i) => {
    const who = p.votes.filter((v) => v.choices.includes(i))
    const input = !p.closed_at && h('input', { type: p.multi ? 'checkbox' : 'radio', name: key, checked: picked.has(i), onchange: async () => {
      if (p.multi) { input.checked ? picked.add(i) : picked.delete(i); S.drafts[key] = [...picked]; return }
      try { await send([i]) } catch (e) { toast(e.message); await refresh() }
    } })
    const bar = h('span', { cls: 'bar', 'aria-hidden': 'true' })
    bar.style.width = `${people.length ? (100 * who.length) / people.length : 0}%`
    return h('label', { cls: 'opt' }, bar, input, h('span', { cls: 'grow' }, o, who.length > 0 && h('small', null, who.map((v) => name(v.user_id)).join(', '))), h('b', null, String(who.length)))
  }
  return h('article', { cls: 'note poll' }, h('div', { cls: 'row small' }, h('b', null, name(p.author)), h('span', { cls: 'mute' }, `опрос, ${when(p.at)}`), p.closed_at && h('span', { cls: 'tag' }, 'Закрыт')),
    h('p', null, h('b', null, p.question)), p.multi && !p.closed_at && h('p', { cls: 'mute small' }, 'Можно выбрать несколько'),
    h('div', { cls: 'opts', role: p.multi ? 'group' : 'radiogroup', 'aria-label': p.question }, p.options.map(row)),
    h('div', { cls: 'row' }, p.multi && !p.closed_at && h('button', { cls: 'btn pri', onclick: act(async () => { if (!picked.size) return toast('Выберите вариант'); await send([...picked]) }) }, mine ? 'Изменить ответ' : 'Ответить'),
      h('span', { cls: 'mute small grow' }, p.closed_at ? `Закрыт: ${name(p.closed_by)}, ${when(p.closed_at)}. Итог внесите в ТЗ` : wait.length ? `Ждём: ${wait.map((u) => u.name).join(', ')}` : 'Ответили все. Внесите итог в ТЗ'),
      !p.closed_at && h('button', { cls: 'link small', onclick: act(async () => { if (await ask('Закрыть опрос?', 'Ответы сохранятся, изменить их будет нельзя.', { label: 'Закрыть опрос' })) { await api('POST', `/polls/${p.id}/close`, {}); await refresh() } }) }, 'Закрыть')))
}
function pollDialog(s) {
  const opts = h('div', { cls: 'optlist' })
  const add = () => { if (opts.children.length < 10) opts.append(h('input', { maxLength: 200, placeholder: `Вариант ${opts.children.length + 1}`, 'aria-label': `Вариант ${opts.children.length + 1}` })); more.hidden = opts.children.length >= 10 }
  const more = h('button', { type: 'button', cls: 'link', onclick: () => { add(); opts.lastChild.focus() } }, 'Ещё вариант')
  add(); add()
  const f = h('form', { onsubmit: act(async () => {
    const options = [...opts.children].map((i) => i.value.trim()).filter(Boolean)
    if (options.length < 2) return toast('Нужно хотя бы два варианта')
    await api('POST', `/screens/${encodeURIComponent(s.id)}/polls`, { question: f.question.value, options, multi: f.multi.checked })
    d.close(); await refresh()
  }) }, h('h2', null, 'Новый опрос'), h('label', { cls: 'f' }, h('span', null, 'Вопрос'), h('input', { name: 'question', required: true, maxLength: 500 })), h('label', { cls: 'f' }, h('span', null, 'Варианты')), opts, more,
    h('label', { cls: 'check' }, h('input', { type: 'checkbox', name: 'multi' }), 'Можно выбрать несколько'),
    h('div', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Создать'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
  const d = h('dialog', { onclose: () => d.remove() }, f)
  document.body.append(d)
  d.showModal()
}
function editNote(n) {
  const area = h('textarea', { 'aria-label': 'Комментарий', maxLength: 10000 })
  area.value = n.text
  const d = h('dialog', { onclose: () => d.remove() }, h('form', { onsubmit: act(async () => { await api('PATCH', `/notes/${n.id}`, { text: area.value }); d.close(); await refresh() }) }, h('h2', null, 'Правка комментария'), h('label', { cls: 'f' }, area), h('div', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена'))))
  document.body.append(d)
  d.showModal()
}
function metaDialog(s) {
  const f = h('form', { onsubmit: act(async () => { await api('PATCH', `/screens/${encodeURIComponent(s.id)}`, { title: f.t.value, group: f.g.value, priority: f.p.value ? Number(f.p.value) : null }); d.close(); await refresh() }) },
    h('h2', null, `Экран №${s.id}`),
    h('label', { cls: 'f' }, h('span', null, 'Название'), h('input', { name: 't', required: true, maxLength: 200, value: s.title })),
    h('label', { cls: 'f' }, h('span', null, 'Группа'), groupInput('g', s.group)),
    h('label', { cls: 'f' }, h('span', null, 'Приоритет'), h('input', { name: 'p', type: 'number', min: '1', max: '999', value: s.priority === null ? '' : String(s.priority) })),
    h('p', { cls: 'row' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), h('button', { cls: 'btn', type: 'button', onclick: () => d.close() }, 'Отмена')))
  const d = h('dialog', { onclose: () => d.remove() }, f)
  document.body.append(d)
  d.showModal()
}
const groupInput = (n, v = '') => [h('input', { name: n, list: 'groups', required: true, maxLength: 200, value: v }), h('datalist', { id: 'groups' }, [...new Set(S.list.map((s) => s.group))].map((g) => h('option', { value: g })))]

const historyBox = (s) => s.history.length > 1 && h('section', { cls: 'panel' }, h('h2', null, 'История редакций'), s.history.map((e, i) => {
  const d = h('details', { cls: 'note' }, h('summary', null, `Редакция ${e.n}: ${STATUS[e.status].toLowerCase()}, ${name(e.author)}, ${when(e.at)}`))
  d.addEventListener('toggle', () => {
    if (!d.open || d.children.length > 1) return
    d.append(h('div', null, e.why && h('p', null, 'Почему: ', e.why), e.reason && h('p', null, 'Отклонено: ', e.reason), e.votes.map((v) => h('p', { cls: 'small' }, `${name(v.user_id)}: ${v.vote === 'yes' ? 'за' : `против. ${v.reason}`}`)), specView(e.spec, s.history[i + 1]?.spec, fieldsOf(s.id)),
      h('div', { cls: 'shots' }, sidesOf(s.id).filter(([k]) => e[`${k}_sha`]).map(([k, l]) => h('figure', null, h('figcaption', null, l), shot(e[`${k}_sha`], l))))))
  })
  return d
}))

// ---------- форма ТЗ ----------
async function editPage(id) {
  const s = id === null ? null : await api('GET', `/screens/${encodeURIComponent(id)}`)
  const cur = s?.proposal ?? s?.actual ?? null
  const shots = { phone_sha: cur?.phone_sha ?? null, tablet_sha: cur?.tablet_sha ?? null }
  let busy = 0
  const text = (k, hint, list) => {
    const el = h('textarea', { name: k, rows: list ? '4' : '2' })
    el.value = cur ? [].concat(cur.spec[k]).join('\n') : ''
    return h('label', { cls: 'f' }, h('span', null, fieldsOf(id)[k]), id !== KIT && h('small', null, hint), el)
  }
  const drop = (k, label) => {
    const pic = h('div')
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      if (!input.files[0]) return
      busy++; save.disabled = true
      try {
        const f = await upload(input.files[0])
        if (!f.mime.startsWith('image/')) throw new Error('Нужна картинка JPG, PNG, WebP или GIF')
        shots[k] = f.sha; show()
      } catch (e) { toast(e.message) } finally { busy--; save.disabled = busy > 0; input.value = '' }
    } })
    const show = () => pic.replaceChildren(shots[k] ? h('img', { src: `/files/${shots[k]}`, alt: label }) : h('span', { cls: 'mute' }, 'Нет снимка'))
    show()
    return h('div', { cls: 'drop' }, pic, h('div', null, h('b', null, label), h('div', null, h('button', { type: 'button', cls: 'link', onclick: () => input.click() }, 'Выбрать'), h('button', { type: 'button', cls: 'link', onclick: () => { shots[k] = null; show() } }, 'Убрать')), input))
  }
  const save = h('button', { cls: 'btn pri', type: 'submit' }, 'Предложить')
  const lines = (v) => v.split('\n').map((x) => x.replace(/^\s*[-•*]\s+/, '').trim()).filter(Boolean)
  const form = h('form', { onsubmit: act(async () => {
    const spec = { goal: form.goal.value, access: form.access.value }
    for (const k of ['screen', 'rules', 'accept', 'ask']) spec[k] = lines(form[k].value)
    const body = { base_n: s?.latest_n ?? 0, spec, ...shots, skip: form.skip.checked, why: form.why.value }
    if (s) {
      const r = await api('POST', `/screens/${encodeURIComponent(id)}/editions`, body)
      if (r.unchanged) return toast('Ничего не изменилось')
      S.tab[id] = 'new'
      formDirty = false
      location.hash = url(id)
    } else {
      const r = await api('POST', '/screens', { ...body, title: form.title.value, group: form.group.value, priority: form.priority.value ? Number(form.priority.value) : null })
      formDirty = false
      location.hash = url(r.id)
    }
    toast('Предложение отправлено на согласование')
  }), oninput: () => (formDirty = true) },
    !s && [h('label', { cls: 'f' }, h('span', null, 'Название'), h('input', { name: 'title', required: true, maxLength: 200 })), h('label', { cls: 'f' }, h('span', null, 'Группа'), groupInput('group')), h('label', { cls: 'f' }, h('span', null, 'Приоритет'), h('input', { name: 'priority', type: 'number', min: '1', max: '999' }))],
    text('goal', 'Зачем нужен экран'), text('screen', 'Каждый пункт с новой строки', true), text('rules', 'Каждое правило с новой строки', true), text('access', 'Кому доступно и что записывается'), text('accept', 'Проверки, по которым работа готова', true), text('ask', 'Открытые вопросы. Чтобы согласовать ТЗ, список должен быть пустым', true),
    h('h3', null, 'Снимки'), h('div', { cls: 'uploads' }, sidesOf(id).map(([k, l]) => drop(`${k}_sha`, l))),
    id !== KIT && h('p', { cls: 'small' }, h('a', { href: url(KIT), target: '_blank' }, 'Снимки должны соответствовать UI kit')),
    h('label', { cls: 'check', hidden: id === KIT }, h('input', { type: 'checkbox', name: 'skip', checked: !!cur?.skip }), 'Этот экран не делаем'),
    s && h('label', { cls: 'f' }, h('span', null, 'Почему меняем'), h('input', { name: 'why', required: true, maxLength: 2000 })), !s && h('input', { name: 'why', type: 'hidden', value: 'Новый экран' }),
    h('p', { cls: 'row' }, save, h('a', { cls: 'btn', href: s ? url(id) : '#/' }, 'Отмена')))
  form.querySelector('p.row').style.marginTop = '20px'
  formDirty = false
  return () => {
    if (form.isConnected) return
    shell('map', h('h1', null, s ? `${full(s)}: новая редакция` : 'Новый экран'), s?.proposal && s.proposal.votes.length > 0 && h('p', { cls: 'mute' }, 'Уже есть согласия. После правки все отвечают заново.'), h('div', { cls: 'panel' }, form))
  }
}
let formDirty = false

// ---------- согласование ----------
function reviewPage() {
  const list = S.list.filter((s) => s.waits_me)
  const can = (s) => s.questions === 0
  for (const id of S.picked) if (!list.some((s) => s.open.id === id && can(s))) S.picked.delete(id)
  const count = () => { bar.hidden = !S.picked.size; bar.querySelector('button').textContent = `Согласен с выбранными (${S.picked.size})` }
  const bar = h('div', { cls: 'sticky' }, h('button', { cls: 'btn pri', onclick: act(async () => {
    const n = S.picked.size
    if (!(await ask(`Согласовать ${plural(n, 'экран', 'экрана', 'экранов')}?`, 'Вы подтверждаете, что прочитали ТЗ каждого из них.', { label: 'Прочитал и согласен' }))) return
    const r = await api('POST', '/votes', { editions: [...S.picked] })
    S.picked.clear()
    toast(r.failed.length ? `Согласовано: ${r.done.length}. Не удалось: ${r.failed.length}. ${r.failed[0].error}` : `Согласовано: ${r.done.length}`)
    await refresh()
  }) }, ''))
  const groups = Map.groupBy(list, (s) => s.group)
  const polls = S.list.filter((s) => s.polls_wait_me)
  shell('review', h('h1', null, 'Ждут вашего ответа'), polls.length > 0 && h('section', { cls: 'panel' }, h('h2', null, 'Опросы'), polls.map((s) => h('a', { cls: 'note pollink', href: url(s.id) }, h('b', null, full(s)), ` · ${plural(s.polls_wait_me, 'опрос', 'опроса', 'опросов')}`))), !list.length && !polls.length ? h('p', { cls: 'empty' }, 'Всё согласовано, новых предложений нет') : [...groups].map(([g, items]) => {
    const free = items.filter(can)
    return h('section', { cls: 'panel' }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, g), free.length > 1 && h('button', { cls: 'link', onclick: () => { const all = free.every((s) => S.picked.has(s.open.id)); for (const s of free) all ? S.picked.delete(s.open.id) : S.picked.add(s.open.id); view.render() } }, free.every((s) => S.picked.has(s.open.id)) ? 'Снять' : `Выбрать ${free.length}`)),
      items.map((s) => {
        const box = h('input', { type: 'checkbox', 'aria-label': `Выбрать №${s.id}`, disabled: !can(s), checked: S.picked.has(s.open.id), onchange: () => { box.checked ? S.picked.add(s.open.id) : S.picked.delete(s.open.id); count() } })
        const det = h('details', null, h('summary', null, 'Прочитать ТЗ'))
        det.addEventListener('toggle', async () => {
          if (!det.open || det.children.length > 1) return
          try { const f = await api('GET', `/screens/${encodeURIComponent(s.id)}`); if (f.proposal && det.children.length < 2) det.append(h('div', null, f.proposal.why && h('p', null, 'Почему: ', f.proposal.why), specView(f.proposal.spec, f.actual?.spec, fieldsOf(s.id)))) } catch (e) { toast(e.message) }
        })
        const sha = s.phone_sha ?? s.tablet_sha
        return h('div', { cls: 'rev' }, h('label', { cls: 'check' }, box), sha && h('img', { cls: 'pic', src: `/files/${sha}`, alt: '', loading: 'lazy', onclick: () => zoom(`/files/${sha}`, s.title) }),
          h('div', { cls: 'grow' }, h('a', { href: url(s.id) }, h('b', null, full(s))), h('div', { cls: 'row' }, badge(s), s.state === 'changing' && h('span', { cls: 'tag' }, `редакция ${s.open.n}`), s.questions > 0 && h('span', { cls: 'tag ask' }, 'Сначала ответьте на вопросы'), !s.has_spec && !s.skip && h('span', { cls: 'tag' }, 'Только снимки, без ТЗ')), det))
      }))
  }), bar)
  count()
}

// ---------- новое ----------
const EV = {
  screen: () => 'новый экран',
  proposed: (d) => `предложение, редакция ${d.n}${d.why ? `: ${d.why}` : ''}${d.votes_reset ? '. Согласия сброшены' : ''}`,
  vote: (d) => (d.vote === 'yes' ? `согласие с редакцией ${d.n}` : `против редакции ${d.n}: ${d.reason}`),
  accepted: (d) => (d.skip ? 'Все согласились: экран не делаем' : `Все согласились: действует редакция ${d.n}`),
  rejected: (d) => `отклонена редакция ${d.n}: ${d.reason}`,
  dev: (d) => `разработка: ${DEV[d.to].toLowerCase()}`,
  note: (d) => d.text || plural(d.files, 'файл', 'файла', 'файлов'),
  poll: (d) => `новый опрос: ${d.question}`,
  poll_vote: (d) => `ответ на опрос «${d.question}»: ${d.answer.join(', ')}`,
  poll_closed: (d) => `опрос закрыт: ${d.question}`,
  note_edit: () => 'комментарий исправлен',
  meta: () => 'изменены название, группа или приоритет',
}
async function newsPage() {
  const list = (await api('GET', '/events?after=0')).reverse()
  const from = S.seen
  if (list[0] && list[0].id > S.seen) { await api('POST', '/seen', { event_id: list[0].id }); S.seen = list[0].id }
  S.unread = 0
  const titles = Object.fromEntries(S.list.map((s) => [s.id, s.title]))
  return () => shell('news', h('h1', null, 'Что нового'), h('div', { cls: 'panel' }, list.length ? list.map((e) => h('div', { cls: `ev ${e.id > from && e.actor !== S.me.id ? 'un' : ''}` }, h('div', { cls: 'grow' },
    e.screen_id && h('a', { href: url(e.screen_id) }, h('b', null, full({ id: e.screen_id, title: titles[e.screen_id] ?? '' }))),
    h('p', null, e.kind === 'accepted' ? '' : h('b', null, `${name(e.actor)}: `), (EV[e.kind] ?? (() => e.kind))(e.data)), h('span', { cls: 'mute small' }, when(e.at))))) : h('p', { cls: 'empty' }, 'Пока ничего не происходило')))
}

// ---------- инструкция ----------
async function guidePage() {
  const { sections } = await api('GET', '/guide')
  return () => shell('', h('h1', null, 'Как пользоваться'), h('div', { cls: 'panel spec guide' }, sections.map((s) => [h('h2', null, s.title), s.text && h('p', null, linkify(s.text)), s.steps && h('ol', null, s.steps.map((t) => h('li', null, t)))])))
}

// ---------- маршруты и обновления ----------
async function loadList() { S.list = await api('GET', '/screens') }
async function loadMe() {
  const d = await api('GET', '/me')
  Object.assign(S, { me: d.me, users: Object.fromEntries(d.users.map((u) => [u.id, u])), seen: d.seen, storage: d.storage })
  S.unread = (await api('GET', `/events?after=${d.seen}`)).filter((e) => e.actor !== d.me.id).length
}
let run = 0
async function route(keep = false) {
  if (!S.me) return
  const my = ++run
  const path = location.hash.replace(/^#/, '') || '/'
  const m = path.match(/^\/s\/([^/]+)(\/edit)?$/)
  const y = scrollY
  if (!keep && view?.key === '/') S.scroll = y
  let render
  try {
    if (m) render = await (m[2] ? editPage : screenPage)(decodeURIComponent(m[1]))
    else if (path === '/new') render = await editPage(null)
    else if (path === '/review' && S.me.canVote) render = reviewPage
    else if (path === '/guide') render = await guidePage()
    else if (path === '/news') render = await newsPage()
    else render = mapPage
  } catch (e) {
    if (!S.me) return
    render = () => shell('map', h('p', { cls: 'empty' }, e.message, h('br'), h('a', { href: '#/' }, 'К карте')))
  }
  if (my !== run) return
  const editing = /\/(edit|new)$/.test(path)
  view = { key: path, editing, render: () => { const at = scrollY; render(); scrollTo(0, at) } }
  render()
  scrollTo(0, keep ? y : path === '/' ? S.scroll : 0)
}
async function refresh() {
  await loadList()
  if (view?.editing) return
  await route(true)
}
let live, liveTimer
function connect() {
  live?.close()
  live = new EventSource('/api/live')
  let first = true
  // после обрыва связи догоняем пропущенное
  live.onopen = () => { if (!first) loadMe().then(refresh).catch(() => {}); first = false }
  live.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.type === 'storage') { S.storage = d.storage; if (!view?.editing) view?.render(); return }
    const e = d.event
    if (e.actor !== S.me.id) {
      S.unread++
      if (view?.editing && view.key.startsWith(`/s/${encodeURIComponent(e.screen_id)}/`) && ['proposed', 'accepted', 'rejected'].includes(e.kind)) toast(`${name(e.actor)}: ТЗ этого экрана изменилось. Скопируйте свой текст и откройте экран заново`)
    }
    clearTimeout(liveTimer)
    liveTimer = setTimeout(() => { if (!document.querySelector('dialog[open]')) refresh().catch(() => {}); else liveTimer = setTimeout(() => refresh().catch(() => {}), 5000) }, 300)
  }
}
let oldHash = location.hash
addEventListener('hashchange', () => {
  if (location.hash === oldHash) return
  if (formDirty && !confirm('Уйти без сохранения? Введённый текст пропадёт.')) return void (location.hash = oldHash)
  formDirty = false
  oldHash = location.hash
  route()
})
addEventListener('beforeunload', (e) => { if (formDirty) e.preventDefault() })
document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('.menu[open]')) if (!d.contains(e.target) || e.target.closest('a')) d.open = false })
async function start() {
  await loadMe()
  await loadList()
  await route()
  connect()
}
start().catch((e) => { if (S.me !== null || e.status !== 401) $app.replaceChildren(h('p', { cls: 'empty' }, e.message)) })
