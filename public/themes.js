import { isScreen } from './refs.js'
/** Общие темы: одно обсуждение и одно решение на несколько экранов. Грузится, когда открыли тему или начинают новую. */
export default function themes(K) {
  const { S, h, ic, api, act, ask, combo, menu, iconBtn, openDialog, shell, toast, plural, full, url, refresh, name, when, avatar, noteView, noteForm, pollView, specView, fieldsOf, copyText, withNames, draft, spotCrop, SPEC, KIT, mine , picOf } = K
  const FIELDS = ['rules', 'screen', 'access', 'accept']
  const no = (s) => (isScreen(s.id) ? `№${s.id}` : `«${s.title}»`)
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} и ${xs.at(-1)}` : xs.join(''))
  const pic = (s) => { const sha = picOf(S.list.find((x) => x.id === s.id) ?? s); return sha ? h('img', { src: `/files/${sha}`, alt: '', loading: 'lazy' }) : h('span', { cls: 'nopic' }, ic('image')) }
  const count = (n) => plural(n, 'экран', 'экрана', 'экранов')
  const close = (d) => h('button', { cls: 'btn', type: 'button', onclick: () => d().close() }, 'Отмена')
  const open = (cls, ...kids) => { const d = h('dialog', { cls, onclose: () => d.remove() }, ...kids); document.body.append(d); openDialog(d); return d }
  const STATE = { open: ['Обсуждаем', 'new'], waiting: ['Решено, ждём согласия', 'ask'], again: ['Проверьте решение', 'no'], closed: ['Закрыта', 'ok'] }

  /** Список экранов с добавлением: в новой теме и при добавлении в готовую. fixed: эти убрать нельзя. */
  function picker(ids, fixed, onchange = () => {}) {
    const el = h('div', { cls: 'thpick' })
    const draw = () => {
      const rest = S.list.filter((s) => s.id !== KIT && !ids.includes(s.id))
      const add = combo([['', ids.length ? 'Добавить экран' : 'Выберите экран'], ...rest.map((s) => [s.id, full(s)])], '', 'Добавить экран', (id) => { if (id) { ids.push(id); draw(); onchange(); el.querySelector('.combo')?.focus() } })
      el.replaceChildren(...ids.map((id) => { const s = S.list.find((x) => x.id === id) ?? { id, title: id }; return h('span', { cls: 'thchip' }, h('span', { cls: 'cut' }, full(s)), !fixed.includes(id) && h('button', { type: 'button', cls: 'icon', 'aria-label': `Убрать ${full(s)}`, onclick: () => { ids.splice(ids.indexOf(id), 1); draw(); onchange() } }, ic('x'))) }), rest.length > 0 && ids.length < 20 ? add.el : '')
    }
    draw()
    return el
  }

  /** Новая тема. Один экран: обычная ветка, два и больше: общая тема с названием. note: готовая ветка, которую делают общей. */
  function start(ids = [], { note, text = '', title = '' } = {}) {
    ids = ids.filter((id) => id !== KIT)
    // ветка схемы может решаться и по одному экрану шага
    const min = note?.scheme ? 1 : 2
    const head = h('input', { maxLength: 200, value: title || null, placeholder: 'Коротко, например «Как передать резерв курьеру»' })
    const area = !note && h('textarea', { required: true, rows: 4, maxLength: 10000, placeholder: 'Опишите вопрос. @ позвать участника, # сослаться на экран', 'aria-label': 'Сообщение' })
    if (area) area.value = text
    const headBox = h('label', { cls: 'f' }, h('span', null, 'Что обсуждаем'), head)
    const hint = h('p', { cls: 'mute small' }), go = h('button', { cls: 'btn pri', type: 'submit' })
    const draw = () => {
      const many = ids.length > 1
      headBox.hidden = !many && !note; head.required = many
      hint.textContent = note?.scheme && ids.length ? 'Решение попадёт в ТЗ этих экранов обычной новой редакцией.' : many ? `Обсуждение и решение будут общими, ссылка появится на ${plural(ids.length, 'экране', 'экранах', 'экранах')}. ТЗ и голоса пока не меняются.` : note ? 'Добавьте хотя бы ещё один экран.' : ids.length ? 'Если вопрос касается нескольких экранов, добавьте их: решение запишете один раз для всех.' : 'Выберите один или несколько экранов.'
      go.textContent = note ? 'Сделать общей' : many ? 'Начать обсуждение' : 'Создать'
      go.disabled = note ? ids.length < min : !ids.length
    }
    const d = open('wide', h('form', { onsubmit: act(async () => {
      if (note) { await api('POST', `/notes/${note.id}/theme`, { title: head.value, screens: ids }); d.close(); location.hash = `#/t/${note.id}`; return }
      if (ids.length > 1) { const r = await api('POST', '/themes', { title: head.value, screens: ids, text: area.value }); d.close(); location.hash = `#/t/${r.topic_id}`; return }
      const r = await api('POST', `/screens/${encodeURIComponent(ids[0])}/notes`, { text: area.value })
      d.close(); location.hash = `${url(ids[0])}/note-${r.note_id}`
    }) }, h('h2', null, note ? 'Обсудить вместе с другими экранами' : 'Новая тема'), h('div', { cls: 'f' }, h('span', null, 'Экраны'), picker(ids, note && !note.scheme ? [ids[0]] : [], draw)), headBox, area && h('label', { cls: 'f' }, h('span', null, 'Сообщение'), withNames(area)), hint, h('div', { cls: 'row dlgend' }, go, close(() => d))))
    draw()
    const first = headBox.hidden ? area : head
    first?.focus()
  }

  function addDialog(t) {
    const can = S.me.canVote || t.author === S.me.id, ids = t.screens.map((s) => s.id), had = [...ids]
    if (can) {
      const go = h('button', { cls: 'btn pri', type: 'submit', disabled: true }, 'Добавить')
      const d = open('wide', h('form', { onsubmit: act(async () => { await api('PATCH', `/themes/${t.id}`, { add: ids.filter((x) => !had.includes(x)) }); d.close(); toast('Экраны добавлены'); await refresh() }) }, h('h2', null, 'Добавить экраны в тему'), picker(ids, had, () => (go.disabled = ids.length === had.length)), h('div', { cls: 'row dlgend' }, go, close(() => d))))
      return
    }
    const sel = combo([['', 'Выберите экран'], ...S.list.filter((s) => s.id !== KIT && !ids.includes(s.id)).map((s) => [s.id, full(s)])], '', 'Экран'), area = h('textarea', { required: true, rows: 3, maxLength: 2000 })
    const d = open('', h('form', { onsubmit: act(async () => { if (!sel.value) return toast('Выберите экран'); await api('POST', `/themes/${t.id}/suggest`, { screen: sel.value, text: area.value }); d.close(); await refresh() }) }, h('h2', null, 'Предложить экран'), h('div', { cls: 'f' }, h('span', null, 'Экран'), sel.el), h('label', { cls: 'f' }, h('span', null, 'Почему он относится к теме'), area), h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Предложить'), close(() => d))))
  }
  function renameDialog(t) {
    const f = h('input', { required: true, maxLength: 200, value: t.title, 'aria-label': 'Название темы' })
    const d = open('', h('form', { onsubmit: act(async () => { await api('PATCH', `/themes/${t.id}`, { title: f.value }); d.close(); await refresh() }) }, h('h2', null, 'Название темы'), h('label', { cls: 'f' }, f), h('div', { cls: 'row dlgend' }, h('button', { cls: 'btn pri', type: 'submit' }, 'Сохранить'), close(() => d))))
  }

  /** Решение одно, а для каждого экрана свой пункт ТЗ. Берём начатое в этом окне, затем черновик агента, затем прежнее решение. */
  function decideDialog(t, fromDraft) {
    const key = `decide:${t.id}`
    const src = (!fromDraft && S.drafts[key]) || (t.draft && { text: t.draft.text, points: t.draft.points }) || (t.decision && { text: t.decision.text, points: t.decision.points }) || { text: '', points: {} }
    const known = 'text' in src && src.text
    const main = h('textarea', { required: true, rows: 2, maxLength: 1000, placeholder: 'Например: резерв можно передать курьеру, доплату берёт курьер' })
    main.value = src.text
    const go = h('button', { cls: 'btn pri', type: 'submit' }), foot = h('span', { cls: 'grow mute small' })
    const rows = t.screens.map((s) => {
      const p = src.points[s.id]
      let on = p ? true : !known
      const area = h('textarea', { rows: 2, maxLength: 1000, placeholder: 'Что записать в ТЗ этого экрана', 'aria-label': `Пункт для экрана ${full(s)}` })
      area.value = p?.text ?? ''
      const to = h('select', { 'aria-label': `Раздел ТЗ экрана ${full(s)}` }, FIELDS.map((f) => h('option', { value: f }, fieldsOf(s.id)[f])))
      to.value = p?.field ?? 'rules'
      const q = s.questions.length > 0 && h('select', { 'aria-label': 'Какой вопрос закрывает' }, h('option', { value: '' }, 'Вопросы не закрывает'), s.questions.map((x) => h('option', { value: x }, `Закрывает: ${x.length > 90 ? `${x.slice(0, 89)}…` : x}`)))
      if (q && p?.ask && s.questions.includes(p.ask)) q.value = p.ask
      const votes = s.open?.votes.length ?? 0
      const warn = [votes > 0 && `Уже есть ${plural(votes, 'голос', 'голоса', 'голосов')}. Появится новая редакция, и отвечать нужно будет заново.`, !s.open && s.accepted_n && 'ТЗ уже действует. Оно продолжит действовать, пока не согласуют новое.'].filter(Boolean).join(' ')
      const off = h('button', { type: 'button', cls: 'btn sm', onclick: () => { on = !on; draw(); if (on) area.focus() } })
      const body = h('div', { cls: 'thedit' }, area, q && h('div', { cls: 'thq' }, q), warn && h('p', { cls: 'thwarn' }, warn))
      const none = h('p', { cls: 'mute small' }, s.placed ? 'Прежний пункт этой темы уйдёт из ТЗ' : 'ТЗ этого экрана не изменится')
      const el = h('div', { cls: 'thscr' }, pic(s), h('div', { cls: 'grow' }, h('div', { cls: 'row' }, h('b', { cls: 'grow' }, full(s)), to, off), body, none))
      return { s, el, area, paint: () => { body.hidden = to.hidden = !on; none.hidden = on; area.required = on; off.textContent = on ? 'Не менять' : 'Записать пункт' }, get on() { return on }, get value() { return on ? { field: to.value, text: area.value, ...(q && q.value ? { ask: q.value } : {}) } : null } }
    })
    const draw = () => {
      for (const r of rows) r.paint()
      const n = rows.filter((r) => r.on || r.s.placed).length
      go.textContent = n ? `Предложить в ${count(n)}` : 'Записать решение'
      foot.textContent = n ? 'Действующее ТЗ пока не изменится: сначала новое согласуют' : 'Тема закроется, ТЗ останется как есть'
    }
    const keep = () => (S.drafts[key] = { text: main.value, points: Object.fromEntries(rows.map((r) => [r.s.id, r.value])) })
    const by = !(!fromDraft && S.drafts[key]) && t.draft
    const d = open('wide thdlg', h('form', { oninput: keep, onclick: () => { if (S.drafts[key]) keep() }, onsubmit: act(async () => {
      const r = await api('POST', `/themes/${t.id}/decide`, { text: main.value, points: Object.fromEntries(rows.map((x) => [x.s.id, x.value])), base_n: Object.fromEntries(t.screens.map((s) => [s.id, s.latest_n])) })
      delete S.drafts[key]; d.close(); toast(r.editions.length ? `Решение записано, предложения: ${r.editions.length}` : 'Решение записано'); await refresh()
    }) }, h('h2', null, t.decision ? 'Изменить решение' : 'Записать решение'), h('p', { cls: 'mute' }, 'Решение одно, а в ТЗ каждого экрана попадёт свой пункт.'),
      by && h('p', { cls: 'thwarn blue' }, `Черновик подготовил ${name(by.by)}, ${when(by.at)}. Проверьте каждый пункт.`),
      h('label', { cls: 'f' }, h('span', null, 'Что решили'), main), h('div', { cls: 'f' }, h('span', null, 'Что изменится в ТЗ')), rows.map((r) => r.el), h('div', { cls: 'row dlgend' }, go, close(() => d), foot)))
    draw(); main.focus()
  }

  /** Экраны темы, которые ещё ждут ответа этого человека. */
  const waits = (t) => (S.me.canVote ? t.screens.filter((s) => s.point && s.open && !s.open.votes.some((v) => v.user_id === S.me.id)) : [])
  /** Показывает ТЗ экранов подряд: голос за каждый отдельный. */
  function agreeDialog(t) {
    const queue = waits(t), box = h('div')
    let i = 0, done = 0
    const d = h('dialog', { cls: 'wide thdlg', onclose: () => { d.remove(); refresh().catch(() => {}) } }, box)
    const next = () => { i++; if (i >= queue.length) { d.close(); toast(done ? `Ваше согласие записано: ${count(done)}` : 'Согласие не записано'); return } show() }
    const show = async () => {
      const it = queue[i]
      try {
        const s = await api('GET', `/screens/${encodeURIComponent(it.id)}`), p = s.proposal
        if (!d.isConnected) return
        if (!p || p.votes.some((v) => v.user_id === S.me.id)) return next()
        const f = fieldsOf(s.id)
        box.replaceChildren(h('div', null, h('p', { cls: 'mute small' }, `Экран ${i + 1} из ${queue.length}`), h('h2', null, full(s)),
          h('div', { cls: 'quote thpoint' }, h('div', null, h('small', null, ic(SPEC[it.point.field]), `Из этой темы, ${f[it.point.field]}`), h('span', null, it.point.text))),
          h('p', { cls: 'mute small' }, s.actual ? 'Зелёным отмечено то, что изменится в действующем ТЗ.' : 'ТЗ этого экрана ещё не согласовано, поэтому вы соглашаетесь со всем текстом.'), specView(p.spec, s.actual?.spec, f),
          p.blocked && h('p', { cls: 'thwarn' }, p.spec.ask.length ? `Сначала ответьте на ${plural(p.spec.ask.length, 'вопрос', 'вопроса', 'вопросов')} в ТЗ этого экрана.` : 'ТЗ этого экрана ещё пустое.'),
          h('div', { cls: 'row dlgend' }, !p.blocked && h('button', { cls: 'btn pri', onclick: act(async () => { await api('POST', `/editions/${p.id}/vote`, { vote: 'yes' }); done++; next() }) }, ic('check'), 'Прочитал и согласен'), h('button', { cls: 'btn', onclick: next }, 'Пропустить'), h('a', { cls: 'btn ghost', href: `${url(s.id)}/spec`, onclick: () => d.close() }, 'Не согласен, открыть экран'))))
        d.scrollTo(0, 0)
      } catch (e) { toast(e.message); d.close() }
    }
    document.body.append(d); openDialog(d); show()
  }

  function agentPrompt(t) {
    const n = t.screens.length
    return copyText([`Помоги с общей темой «${t.title}» на платформе Vistegra, она подключена к тебе как MCP.`, `Ссылка: ${location.origin}/#/t/${t.id}, topic_id ${t.id}`, `Экраны (${n}): ${t.screens.map(full).join('; ')}`, '', 'Как работать:', '1. Прочитай тему: get_topics с topic_id. Затем каждый экран через get_screen, соседние видно в get_flow, поле around.', '2. Коротко скажи, что уже решено, где экраны расходятся и что открыто.', '3. Предложи одно решение и по пункту ТЗ для каждого экрана. Если затронут ещё один экран, назови его.', '4. Задавай мне вопросы по одному. Чего нет в ТЗ, не додумывай.', '5. Ничего не записывай, пока я прямо не попрошу. По моей просьбе: ответ в тему add_note, ещё один экран или черновик решения update_topic. Решение записывают люди.'].join('\n'), 'Промт для агента скопирован')
  }

  function page(t) {
    const s = { id: t.home, title: t.screens.find((x) => x.id === t.home)?.title ?? '', notes: t.notes, polls: t.polls, theme: t }
    const shut = t.state === 'closed', vote = S.me.canVote, own = vote || t.author === S.me.id
    const resolve = async (resolved) => { await api('POST', `/notes/${t.id}/resolve`, { resolved }); await refresh() }
    const stop = act(async () => { if (await ask(t.decision ? 'Закрыть тему?' : 'Закрыть без решения?', t.decision ? 'Предложения в экранах останутся, их согласуют по отдельности.' : 'Обсуждение останется в «Решённых», ТЗ экранов не изменится.', { label: 'Закрыть тему' })) await resolve(true) })
    const again = act(async () => { if (await ask('Открыть тему снова?', 'Прежнее решение останется в истории темы, а записанное в ТЗ не изменится.', { label: 'Открыть снова' })) await resolve(false) })
    const drop = act(async () => { if (await ask('Удалить тему?', 'Она исчезнет у всех, вернуть её будет нельзя.', { label: 'Удалить', danger: true })) { await api('DELETE', `/notes/${t.id}`); location.hash = '#/talk' } })
    const left = t.screens.filter((x) => x.point), ok = left.filter((x) => x.point_state === 'accepted').length
    const tag = h('span', { cls: `tag ${STATE[t.state][1]}` }, t.state === 'waiting' ? `Решено, согласовано ${ok} из ${left.length}` : t.state === 'closed' && !t.decision ? 'Закрыта без решения' : STATE[t.state][0])
    const fresh = t.notes.length === 1 && !t.polls.length && !t.decision && !t.past.length
    const more = menu(iconBtn('more', 'Действия с темой'), [['link', 'Скопировать ссылку', () => copyText(`${location.origin}/#/t/${t.id}`, 'Ссылка скопирована')], own && ['edit', 'Изменить название', () => renameDialog(t)], vote && (shut ? ['undo', 'Открыть снова', again] : ['check', t.decision ? 'Закрыть тему' : 'Закрыть без решения', stop]), fresh && mine(t.author) && '-', fresh && mine(t.author) && ['trash', 'Удалить', drop, 'red']])
    const dec = (x, cls) => h('div', { cls }, h('p', null, x.text), h('small', { cls: 'mute' }, `${name(x.by)}, ${when(x.at)}`))
    const root = t.notes[0]
    const said = (n) => [n === root && n.ref && h('div', { cls: 'quote' }, h('div', null, h('small', null, ic(SPEC[n.ref.field]), `${no(s)}, ${fieldsOf(s.id)[n.ref.field]}`), h('span', null, n.ref.text))), n === root && n.spot && h('div', { cls: 'evq' }, h('small', null, ic('spot'), `Место на снимке ${no(s)}`), spotCrop(n.spot)), noteView(s, n),
      n.suggest && h('div', { cls: 'row small thsug' }, n.suggest.state === 'waiting' ? (vote ? [h('button', { cls: 'btn sm', onclick: act(async () => { await api('POST', `/notes/${n.id}/suggested`, { take: true }); toast('Экран добавлен в тему'); await refresh() }) }, ic('plus'), `Добавить №${n.suggest.suggest}`), h('button', { cls: 'btn ghost sm', onclick: act(async () => { await api('POST', `/notes/${n.id}/suggested`, { take: false }); await refresh() }) }, 'Не нужно')] : h('span', { cls: 'tag new' }, `Предлагает добавить №${n.suggest.suggest}`)) : h('span', { cls: 'tag' }, n.suggest.state === 'added' ? `№${n.suggest.suggest} добавлен` : `№${n.suggest.suggest} не добавляем`))]
    const feed = [...t.notes.map((n) => [n.at, () => said(n)]), ...t.polls.map((p) => [p.at, () => pollView(s, p)])].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    const mineLeft = waits(t)
    const status = (x) => {
      if (x.skip) return 'Решено не делать'
      if (t.decision && !shut) return !x.point ? 'ТЗ не меняем' : x.point_state === 'accepted' ? (t.state === 'again' ? 'Согласован, проверьте ещё раз' : 'Согласован') : x.point_state === 'rejected' ? 'Предложение отклонили' : x.questions.length ? `Ждёт согласия, открытых вопросов: ${x.questions.length}` : 'Ждёт согласия'
      const v = x.open?.votes.filter((y) => y.vote === 'yes').length
      return x.questions.length ? `Вопросов в ТЗ: ${x.questions.length}` : v ? `Уже согласились: ${v}` : x.open ? 'Ждёт согласования' : x.accepted_n ? 'Согласован' : 'Нет ТЗ'
    }
    const people = Object.values(S.users).filter((u) => u.canVote)
    shell('talk', h('div', { cls: 'row nav' }, h('a', { cls: 'btn ghost back', href: '#/talk' }, ic('left'), 'К обсуждениям')),
      h('div', { cls: 'row thhead' }, h('h1', null, t.title), tag, h('span', { cls: 'grow' }), more),
      h('p', { cls: 'mute' }, `Общая тема на ${count(t.screens.length)} · ${name(t.author)}, ${when(t.at)}`),
      h('nav', { cls: 'thmini', 'aria-label': 'Экраны темы' }, t.screens.map((x) => h('a', { href: url(x.id), 'aria-label': full(x) }, pic(x), no(x)))),
      h('div', { cls: 'thwrap' }, h('div', null,
        t.decision && h('section', { cls: `panel thdec ${t.state === 'again' ? 'bad' : ''}` }, h('h2', null, ic(t.state === 'again' ? 'alert' : 'check'), 'Решение'), dec(t.decision, ''), t.state === 'again' && h('p', { cls: 'thwarn' }, `Не приняли на ${list(t.screens.filter((x) => x.point_state === 'rejected').map(no))}. Обсудите ещё раз и измените решение, остальные экраны тоже проверьте.`)),
        t.draft && !shut && h('section', { cls: 'panel aibar ready' }, h('span', { cls: 'media' }, ic('ai')), h('span', { cls: 'grow' }, h('b', null, 'Готов черновик решения'), h('p', { cls: 'mute small' }, `${name(t.draft.by)}: ${t.draft.text}`)), vote && h('button', { cls: 'btn pri', onclick: () => decideDialog(t, true) }, 'Проверить')),
        h('section', { cls: 'panel talk', id: 'at-talk' }, h('h2', null, ic('talk'), 'Обсуждение'), h('div', { cls: 'thread' }, feed.map(([, v]) => v())), noteForm(s),
          vote && !shut && h('div', { cls: 'row thend' }, h('button', { cls: 'btn', onclick: () => decideDialog(t) }, ic('check'), t.decision ? 'Изменить решение' : 'Записать решение'))),
        t.past.length > 0 && h('details', { cls: 'panel thpast' }, h('summary', null, `Прежние решения: ${t.past.length}`), [...t.past].reverse().map((x) => dec(x, 'thold')))),
      h('aside', null, h('section', { cls: 'panel' }, h('h2', null, t.decision ? 'Согласование' : 'Экраны темы'), t.state === 'waiting' && h('p', { cls: 'mute small' }, left.length > 1 ? 'Тема закроется, когда согласуют все экраны.' : 'Тема закроется, когда экран согласуют.'),
        t.screens.map((x) => h('div', { cls: 'thscr' }, h('a', { href: url(x.id), tabIndex: -1, 'aria-hidden': 'true' }, pic(x)), h('div', { cls: 'grow' }, h('a', { href: url(x.id) }, h('b', null, full(x))), h('small', { cls: `mute ${x.point_state === 'rejected' ? 'bad' : ''}` }, status(x)), x.point && h('small', null, `${fieldsOf(x.id)[x.point.field]}: ${x.point.text}`),
          t.decision && x.point_state === 'waiting' && x.open && h('div', { cls: 'faces' }, people.map((u) => { const v = x.open.votes.find((y) => y.user_id === u.id); return h('span', { title: `${u.name}: ${v ? (v.vote === 'yes' ? 'согласие' : 'против') : 'ответа ещё нет'}` }, avatar(u.id, `s ${v ? (v.vote === 'yes' ? 'ok' : 'bad') : 'dim'}`)) }))),
          own && !shut && !x.point && x.id !== t.home && t.screens.length > 2 && iconBtn('x', `Убрать ${no(x)} из темы`, act(async () => { await api('PATCH', `/themes/${t.id}`, { remove: [x.id] }); toast(`${no(x)} убран из темы`, ['Вернуть', () => api('PATCH', `/themes/${t.id}`, { add: [x.id] }).then(refresh).catch((e) => toast(e.message))]); await refresh() })))),
        mineLeft.length > 0 && !shut && h('button', { cls: 'btn pri', onclick: () => agreeDialog(t) }, ic('check'), `Прочитать и согласиться: ${mineLeft.length}`),
        h('div', { cls: 'row' }, !shut && h('button', { cls: 'btn sm', onclick: () => addDialog(t) }, ic('plus'), own ? 'Экран' : 'Предложить экран'), h('a', { cls: 'btn sm', href: `#/screens/i-${t.screens.filter((x) => isScreen(x.id)).map((x) => encodeURIComponent(x.id)).join(',')}` }, ic('map'), 'Все экраны темы'), h('button', { cls: 'btn sm', onclick: () => agentPrompt(t) }, ic('ai'), 'Агенту'))),
        !shut && h('p', { cls: 'mute small thnote' }, t.decision ? 'На каждом экране видно, что его согласуют вместе с остальными.' : 'Пока тема открыта, на каждом её экране видно, что идёт общее обсуждение. Согласовать экран можно, но лучше дождаться решения.'))))
  }
  return { start, page: async (id) => { const t = await api('GET', `/themes/${id}`); return () => page(t) } }
}
