// Страница «Согласование»: процессы, внутри экраны и что мешает. Отдельного голоса за процесс нет.
const opened = new Set()
export async function agreePage(K) {
  const { S, h, ic, api, act, ask, shell, toast, plural, full, url, refresh, zoom, badge, specView, fieldsOf, openMarks, agreeSet, canAgree: can, name } = K
  const over = await api('GET', '/overview'), by = new Map(S.list.map((s) => [s.id, s])), voters = Object.values(S.users).filter((u) => u.canVote)
  const good = (s) => s.state === 'accepted'
  /** Почему экран нельзя согласовать, или кого ещё ждём. */
  const stops = (s) => {
    const no = s.open?.votes.filter((v) => v.vote === 'no').map((v) => name(v.user_id)) ?? []
    return [!s.has_spec && !s.skip && ['ask', 'Нет ТЗ'], s.questions > 0 && ['ask', plural(s.questions, 'открытый вопрос', 'открытых вопроса', 'открытых вопросов')], no.length > 0 && ['no', `Возражает: ${no.join(', ')}`]].filter(Boolean)
  }
  const wait = (s) => (!s.open || s.waits_me ? '' : `Ждём: ${voters.filter((u) => !s.open.votes.some((v) => v.user_id === u.id)).map((u) => name(u.id)).join(', ')}`)
  return () => {
    const mine = S.list.filter(can), held = S.list.filter((s) => s.waits_me && !can(s)).length, drop = S.list.filter((s) => s.skip && s.open)
    for (const id of S.picked) if (!mine.some((s) => s.open.id === id)) S.picked.delete(id)
    const count = () => { bar.hidden = !S.picked.size; bar.querySelector('button').textContent = `Согласен с выбранными (${S.picked.size})`; for (const b of document.querySelectorAll('[data-pick]')) b.checked = S.picked.has(Number(b.dataset.pick)) }
    const bar = h('div', { cls: 'sticky' }, h('button', { cls: 'btn pri', type: 'button', onclick: act(async () => {
      if (!(await ask(`Согласовать ${plural(S.picked.size, 'экран', 'экрана', 'экранов')}?`, 'Вы подтверждаете, что прочитали ТЗ каждого из них.', { label: 'Прочитал и согласен' }))) return
      const r = await api('POST', '/votes', { editions: [...S.picked] })
      S.picked.clear()
      toast(r.failed.length ? `Согласовано: ${r.done.length}. Не удалось: ${r.failed.length}. ${r.failed[0].error}` : `Согласовано: ${r.done.length}`)
      await refresh()
    }) }, ''))
    const row = (s) => {
      const det = h('details', null, h('summary', null, 'Прочитать ТЗ'))
      det.addEventListener('toggle', async () => {
        if (!det.open || det.children.length > 1) return
        try { const f = await api('GET', `/screens/${encodeURIComponent(s.id)}`); if (f.proposal && det.children.length < 2) det.append(h('div', null, f.proposal.why && h('p', null, 'Почему: ', f.proposal.why), specView(f.proposal.spec, f.actual?.spec, fieldsOf(s.id)))) } catch (e) { toast(e.message) }
      })
      const sha = s.phone_sha ?? s.tablet_sha, bad = stops(s), rest = wait(s)
      return h('div', { cls: 'rev' }, h('label', { cls: 'check' }, h('input', { type: 'checkbox', 'aria-label': `Выбрать №${s.id}`, 'data-pick': s.open ? String(s.open.id) : null, disabled: !can(s), checked: !!s.open && S.picked.has(s.open.id), onchange: (e) => { e.target.checked ? S.picked.add(s.open.id) : S.picked.delete(s.open.id); count() } })),
        sha && h('img', { cls: 'pic', src: `/files/${sha}`, alt: '', loading: 'lazy', onclick: () => zoom(`/files/${sha}`, s.title) }),
        h('div', { cls: 'grow' }, h('a', { href: url(s.id) }, h('b', null, full(s))),
          h('div', { cls: 'row' }, bad.map(([c, t]) => h('span', { cls: `tag ${c}` }, t)), !bad.length && (s.waits_me ? h('span', { cls: 'tag new' }, 'Ждёт вас') : badge(s)), rest && h('small', { cls: 'mute' }, rest), s.state === 'changing' && h('span', { cls: 'tag' }, `редакция ${s.open.n}`), openMarks(s) > 0 && h('span', { cls: 'tag ask' }, `В обсуждении не решено: ${openMarks(s)}`),
            (s.themes ?? []).map((t) => h('a', { cls: 'tag new', href: `#/t/${t.id}` }, ic('layers'), t.title))), s.open && s.has_spec && det))
    }
    /** Процесс или остаток: факты сверху, экраны внутри. */
    const part = (key, title, href, ids, talks, what) => {
      const list = ids.map((id) => by.get(id)).filter((s) => s && !s.skip), left = list.filter((s) => !good(s)), done = list.length - left.length, q = list.reduce((a, s) => a + s.questions, 0), no = left.filter((s) => stops(s).some((x) => x[0] === 'no')).length, none = left.filter((s) => !s.has_spec).length
      if (!list.length) return null
      // первый экран, который ждёт меня: прототип и его ТЗ рядом
      const first = what === 'процесс' && list.find(can)
      const line = h('i')
      line.style.width = `${Math.round((done / list.length) * 100)}%`
      const d = h('details', { cls: 'agrlist', ontoggle: () => (d.open ? opened.add(key) : opened.delete(key)) }, h('summary', null, left.length ? `Осталось согласовать: ${left.length}` : 'Все экраны согласованы'), left.map(row), done > 0 && h('p', { cls: 'small mute' }, 'Согласованы: ', list.filter(good).map((s, i) => [i > 0 && ', ', h('a', { href: url(s.id) }, `№${s.id}`)])))
      d.open = opened.has(key)
      return h('section', { cls: 'panel agr', id: `at-agree-${key}` }, h('div', { cls: 'row' }, h('h2', { cls: 'grow' }, href ? h('a', { href }, title) : title), first && h('a', { cls: 'btn sm', href: `${href}/p-${encodeURIComponent(first.id)}?spec=1` }, ic('proto'), 'Смотреть по одному'), agreeSet({ title, what, screens: list, talks, quiet: true })),
        h('div', { cls: 'pline', role: 'img', 'aria-label': `Согласовано ${done} из ${list.length}` }, line),
        h('p', { cls: 'row small' }, h('b', null, `Согласовано ${done} из ${list.length}`), none > 0 && h('span', { cls: 'tag ask' }, `Без ТЗ: ${none}`), q > 0 && h('span', { cls: 'tag ask' }, `Вопросов: ${q}`), no > 0 && h('span', { cls: 'tag no' }, `С возражением: ${no}`), talks > 0 && h('a', { cls: 'tag', href }, `Открытых веток: ${talks}`)), d)
    }
    const polls = S.list.filter((s) => s.polls_wait_me), themed = S.list.flatMap((s) => s.theme_polls), free = new Set(over.rest)
    const rest = [...over.blocks.map((b) => [`b${b.stage_id}`, `${b.n}. ${b.title}`, `#/project/b-${b.stage_id}`, b.screens.filter((id) => free.has(id) && free.delete(id))]), ['none', 'Без блока', '#/screens', null]].map(([k, t, href, ids]) => part(k, t, href, ids ?? [...free], 0, 'экраны')).filter(Boolean)
    const every = S.list.filter((s) => s.id !== 'ui-kit' && over.live.includes(s.id)), kit = by.get('ui-kit')
    shell('review', h('h1', null, 'Согласование'), h('p', { cls: 'mute' }, `Согласовано ${every.filter(good).length} из ${plural(every.length, 'экрана', 'экранов', 'экранов')}. `, mine.length ? `Вашего ответа ждут: ${mine.length}.` : 'Вашего ответа ничего не ждёт.', ' Нужны все трое.', held > 0 && ` Ещё ${plural(held, 'экран', 'экрана', 'экранов')} пока не согласовать: нет ТЗ или есть вопросы.`),
      polls.length + themed.length > 0 && h('section', { cls: 'panel' }, h('h2', null, ic('poll'), 'Опросы'), themed.map((t) => h('a', { cls: 'note pollink', href: `#/t/${t.id}/poll-${t.poll_id}` }, h('b', null, t.title), ' · общая тема')), polls.map((s) => h('a', { cls: 'note pollink', href: url(s.id) }, h('b', null, full(s)), ` · ${plural(s.polls_wait_me, 'опрос', 'опроса', 'опросов')}`))),
      kit?.waits_me && h('section', { cls: 'panel' }, h('h2', null, 'Правила оформления'), row(kit)),
      over.processes.map((p) => part(p.id, `${p.id}. ${p.title}`, `#/schemes/${encodeURIComponent(p.id)}`, p.screens, p.talks, 'процесс')),
      drop.length > 0 && h('section', { cls: 'panel' }, h('h2', null, 'Предложено не делать'), drop.map(row)),
      rest.length > 0 && [h('h2', { cls: 'sub' }, over.processes.length ? 'Остальные' : 'Экраны'), over.processes.length > 0 && h('p', { cls: 'mute small' }, 'Эти экраны не названы ни в одном процессе.'), rest], bar)
    count()
  }
}
