import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { clean, diff } from '../src/diff.ts'
import { merge } from '../src/fixes.ts'
import { builder, PNG, type Site, site } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'fixes-'))
let s: Site, service: ChildProcess
before(async () => { service = await builder(join(tmp, 'b.sock')); s = await site(join(tmp, 'hub'), join(tmp, 'plan.db'), { buildSocket: join(tmp, 'b.sock') }); await s.fill(); await s.call('maxim', 'POST', '/api/builds', { quiet: true }) })
after(async () => { service.kill(); await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })
/** Агент по ссылке: без входа и токена. */
const link = (url: string) => { const at = url.replace(/^https?:\/\/[^/]+/, s.base); return async (method: string, path = '', body?: unknown) => { const r = await fetch(at + path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(path === '/variant' ? { spec: {}, ...body } : body) : undefined }); const t = await r.text(); let b: any = t; try { b = JSON.parse(t) } catch {} return { status: r.status, body: b, headers: r.headers } } }
const state = async (id: number) => (await s.call('maxim', 'GET', `/api/fixes/${id}`)).body
const css = (id = 'ui-kit') => s.app.pieces.read(s.app.pieces.current(id)!.sha).get(id === 'ui-kit' ? 'kit.css' : 'screen.tsx')!.toString()

test('разница и слияние: только изменённое, чужая правка рядом цела, спор виден', () => {
  const a = ['а', 'б', 'в', 'г', 'д', 'е', 'ж', 'з', 'и', 'к'].join('\n')
  assert.deepEqual(diff(a, a.replace('г', 'Г'), 1).map((h) => h.lines.map((l) => l.t + l.s)), [[' в', '-г', '+Г', ' д']])
  assert.equal(merge(a, a.replace('г', 'Г'), a.replace('к', 'К')), a.replace('г', 'Г').replace('к', 'К'))
  assert.equal(merge(a, a.replace('г', 'Г'), a.replace('г', 'другое')), null)
})
test('ключи и токены из вывода вырезаются', () => {
  for (const t of ['ключ sk-abcdefghijklmnop1234', 'Authorization: Bearer abcdef0123456789', 'password=qwerty123', 'https://user:pass1234@host/x', 'plan_AbCdEfGhIjKlMnOpQrSt', `http://x/fix/${'a'.repeat(43)}`]) { const c = clean(t); assert.match(c, /\[скрыто\]/, t); assert.doesNotMatch(c, /abcdefghij|qwerty123|pass1234|AbCdEfGh|a{43}/) }
  assert.equal(clean('ui-kit/kit.css, строка 154'), 'ui-kit/kit.css, строка 154')
})

test('весь путь: обвёл → ссылка → агент прислал → было и стало → принял → вернул', async () => {
  for (const who of ['vitaly', 'agent-maxim']) assert.equal((await s.call(who, 'POST', '/api/fixes', { screen_id: '34', text: 'x' })).status, 403)
  const build = s.app.builds.last()!.n, was = css()
  const made = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '34', text: 'Кнопку сделать скруглённой', place: { build, state: 'default', x: .1, y: .8, w: .5, h: .05 } })).body
  assert.match(made.url, /\/fix\/[\w-]{43}$/)
  const go = link(made.url), token = made.url.slice(-43)
  // в базе только отпечаток
  assert.equal(JSON.stringify(s.app.core.db.prepare('SELECT * FROM fix_links').all()).includes(token), false)
  assert.equal(JSON.stringify(await state(made.id)).includes(token), false)
  const t = await go('GET')
  assert.match(t.body, /Кнопку сделать скруглённой[\s\S]*№34[\s\S]*область 50% ширины[\s\S]*Чего не ломать[\s\S]*\/variant/)
  assert.equal((await state(made.id)).state, 'work')
  assert.equal((await go('GET', '/file/ui-kit/kit.css')).body, was)
  await go('POST', '/step', { title: 'Нашёл нужное место', text: 'ui-kit/kit.css. token=abcdef123456' })
  // чужой файл, запрещённый код и битая сборка не проходят
  assert.equal((await go('POST', '/variant', { about: 'x', files: { '32/screen.tsx': 'x' } })).status, 403)
  const bad = await go('POST', '/variant', { about: 'x', files: { '34/screen.tsx': 'export default () => { fetch("x"); return null }' } })
  assert.equal(bad.status, 422); assert.ok(bad.body.problems.length)
  const rule = was.match(/\.btn[^{]*\{[^}]*\}/)![0]
  const ok = await go('POST', '/variant', { about: 'У кнопки скруглены углы', edits: { 'ui-kit/kit.css': [{ old: rule, new: rule.replace('}', ' border-radius: 99px; }') }] } })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.ok(ok.body.screens.includes('34'))
  let f = await state(made.id)
  assert.equal(f.state, 'sent')
  assert.deepEqual(f.events.map((e: any) => [e.kind, e.state, e.own]), [['open', 'done', true], ['step', 'done', false], ['code', 'done', true], ['check', 'bad', true], ['code', 'done', true], ['check', 'done', true], ['build', 'done', true], ['spec', 'done', true], ['sent', 'done', true]])
  assert.match(f.events[1].text, /\[скрыто\]/)
  assert.ok(f.diff[0].hunks[0].lines.some((l: any) => l.t === '+' && /99px/.test(l.s)))
  assert.ok(f.after > build)
  // до «Принять» прототип прежний
  assert.equal(css(), was)
  assert.equal((await s.call('vitaly', 'POST', `/api/fixes/${made.id}/accept`, {})).status, 403)
  assert.equal((await s.call('agent-maxim', 'POST', `/api/fixes/${made.id}/accept`, {})).status, 403)
  // поправить ещё: следующий круг по той же ссылке, правка ложится поверх присланной
  await s.call('andrey', 'POST', `/api/fixes/${made.id}/again`, { text: 'Не так сильно' })
  assert.match((await go('GET')).body, /Не так сильно/)
  await go('POST', '/variant', { about: 'Меньше', edits: { 'ui-kit/kit.css': [{ old: '99px', new: '12px' }] } })
  assert.equal((await s.call('maxim', 'POST', `/api/fixes/${made.id}/accept`, {})).status, 200)
  assert.match(css(), /border-radius: 12px/)
  assert.equal((await go('GET')).status, 404) // ссылка закрылась вместе с правкой
  // пока правка жила, кто-то поменял другое место: вернуть её можно, чужое остаётся
  const files = Buffer.from(css().trimEnd() + '\n.extra { color: red; }\n').toString()
  await s.call('maxim', 'POST', '/api/screens/ui-kit/piece', { base_n: await s.latest('ui-kit'), files: { 'kit.css': files }, why: 'x' }); await s.agree('ui-kit')
  assert.equal((await s.call('andrey', 'POST', `/api/fixes/${made.id}/back`, {})).status, 403)
  const back = await s.call('maxim', 'POST', `/api/fixes/${made.id}/back`, { why: 'Было лучше' })
  assert.equal(back.status, 200, JSON.stringify(back.body))
  assert.equal(css(), was.trimEnd() + '\n.extra { color: red; }\n')
  assert.equal((await state(made.id)).state, 'back')
})

test('ссылка: сутки, отозвать, продлить, новая гасит старую, чужие адреса закрыты', async () => {
  const a = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Раз' })).body, go = link(a.url)
  assert.equal((await go('GET')).status, 200)
  for (const p of ['/..%2fapi/me', '/variant', '/files/..%2f..%2fapi/screens', '/shot/0', '/x']) assert.notEqual((await go('GET', p)).status, 200, p)
  assert.equal((await go('GET', '/file/129/screen.tsx')).status, 403)
  // ссылка не даёт входа в API
  assert.equal((await fetch(`${s.base}/api/me`, { headers: { authorization: `Bearer ${a.url.slice(-43)}` } })).status, 401)
  const now = s.app.core.now
  s.app.core.now = () => new Date(Date.now() + 25 * 3600_000).toISOString()
  assert.equal((await go('GET')).status, 404)
  s.app.core.now = now
  assert.equal((await s.call('maxim', 'PATCH', `/api/fixes/${a.id}/link`, {})).status, 200)
  const b = (await s.call('maxim', 'POST', `/api/fixes/${a.id}/link`, {})).body
  assert.equal((await go('GET')).status, 404)
  assert.equal((await link(b.url)('GET')).status, 200)
  await s.call('maxim', 'DELETE', `/api/fixes/${a.id}/link`)
  assert.equal((await link(b.url)('GET')).status, 404)
  assert.equal((await fetch(`${s.base}/fix/${'x'.repeat(43)}`)).status, 404)
})

test('экран ждёт решения по ТЗ: правка его не принимает, голос заказчика цел', async () => {
  if (!s.app.core.getScreen('32').actual) { const e = s.app.core.getScreen('32').proposal!; await s.call('maxim', 'POST', '/api/screens/32/editions', { base_n: e.n, spec: { goal: 'Цель' }, why: 'x' }); await s.agree('32') }
  await s.call('maxim', 'POST', '/api/screens/32/editions', { base_n: await s.latest('32'), spec: { goal: 'Новая цель' }, why: 'x' })
  await s.call('vitaly', 'POST', `/api/editions/${s.app.core.getScreen('32').proposal!.id}/vote`, { vote: 'yes' })
  const a = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Два' })).body, go = link(a.url)
  const src = s.app.pieces.read(s.app.pieces.current('32', true)!.sha).get('screen.tsx')!.toString(), line = src.split('\n').find((l) => l.startsWith('import'))!
  assert.equal((await go('POST', '/variant', { about: 'x', edits: { '32/screen.tsx': [{ old: line, new: `${line}\n// правка` }] } })).body.ok, true)
  await s.call('maxim', 'POST', `/api/fixes/${a.id}/accept`, {})
  const x = s.app.core.getScreen('32')
  assert.deepEqual([x.actual!.spec.goal === 'Новая цель', x.proposal!.spec.goal, x.proposal!.votes.map((v) => v.user_id)], [false, 'Новая цель', ['vitaly']])
  for (const d of [false, true]) assert.match(s.app.pieces.read(s.app.pieces.current('32', d)!.sha).get('screen.tsx')!.toString(), /\/\/ правка/)
})
void PNG

test('обсуждение → агенту: переписка в задании, «Принять» закрывает ветки, возврат открывает', async () => {
  const note = async (who: string, text: string, more: object = {}, at = '32') => (await s.call(who, 'POST', `/api/screens/${at}/notes`, { text, ...more })).body.note_id as number
  const seen = async (id: number) => (await s.call('vitaly', 'GET', '/api/screens/32')).body.notes.find((n: any) => n.id === id)
  const build = s.app.builds.last()!.n, a = await note('vitaly', 'Выручку сделать зелёной?', { place: { build, state: 'default', x: .2, y: .3 } }), b = await note('vitaly', 'Добавить фото'), c = await note('vitaly', 'Другое'), far = await note('vitaly', 'Чужой экран', {}, '34')
  const reply = await note('maxim', 'Да, как в отчёте', { reply_to: a })
  const make = (notes: unknown, who = 'maxim') => s.call(who, 'POST', '/api/fixes', { screen_id: '32', text: 'Выручка зелёная, добавить фото', notes })
  assert.equal((await make([a], 'vitaly')).status, 403)
  for (const bad of [[far], [reply], [99999], 'x']) assert.equal((await make(bad)).status, 400, String(bad))
  const f = (await make([a, b])).body, go = link(f.url)
  assert.match((await go('GET')).body, /Выручка зелёная[\s\S]*## Обсуждение[\s\S]*слева 20%[\s\S]*Виталий: Выручку сделать зелёной\?[\s\S]*Да, как в отчёте[\s\S]*Добавить фото/)
  assert.doesNotMatch((await go('GET')).body, /Другое|Чужой экран/)
  // пока правка идёт, вторую по той же ветке не начать, ветка открыта и показывает ход
  assert.equal((await make([a])).status, 409); assert.deepEqual([(await seen(a)).resolved_at, (await seen(a)).fixes[0].state], [null, 'work'])
  const was = css('32')
  const sent = await go('POST', '/variant', { about: 'Выручка зелёная', edits: { '32/screen.tsx': [{ old: was, new: `${was}\n// выручка\n` }] } })
  assert.equal(sent.status, 200, JSON.stringify(sent.body)); assert.equal((await seen(a)).resolved_at, null)
  // видно, чей агент работает. Название программы не показываем и не храним, даже если агент его прислал
  await go('POST', '/step', { title: 'Смотрю', agent: 'Моя Программа' }); assert.deepEqual((await state(f.id)).agent, { name: 'Агент Максима' }); assert.doesNotMatch(JSON.stringify([await state(f.id), s.app.core.db.prepare('SELECT * FROM fix_agents').all()]), /Моя Программа/); assert.doesNotMatch((await go('GET')).body, /назвать себя/)
  await s.call('agent-vitaly', 'POST', `/api/fixes/${f.id}/step`, { title: 'Чужой' }); assert.ok(['Агент Максима', 'Агент Виталия'].includes((await state(f.id)).agent.name)); assert.equal((await s.call('maxim', 'GET', '/api/fixes')).body.find((x: any) => x.id === f.id).agent, (await state(f.id)).agent.name)
  // показали на телефоне: агент это знает
  assert.match((await go('GET')).body, /Показали на ширине телефона, 390 px/)
  // одну ветку человек закрыл сам: возврат её не тронет
  await s.call('maxim', 'POST', `/api/notes/${b}/close`, { reason: 'done' })
  const ok = await s.call('maxim', 'POST', `/api/fixes/${f.id}/accept`, {}); assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.deepEqual(ok.body.closed, [a])
  const n = await seen(a); assert.deepEqual([!!n.resolved_at, n.resolved_by, n.closed_as, n.fixes[0].state, n.fixes[0].about, n.fixes[0].done_by], [true, 'maxim', 'done', 'accepted', 'Выручка зелёная', 'maxim'])
  assert.equal((await seen(c)).resolved_at, null)
  // итог в обсуждении человек может поправить, заказчик и агент нет
  for (const who of ['vitaly', 'agent-maxim']) assert.equal((await s.call(who, 'PATCH', `/api/fixes/${f.id}`, { about: 'x' })).status, 403)
  assert.equal((await s.call('maxim', 'PATCH', `/api/fixes/${f.id}`, { about: ' ' })).status, 400); await s.call('maxim', 'PATCH', `/api/fixes/${f.id}`, { about: 'Выручка теперь зелёная' }); assert.equal((await seen(a)).fixes[0].about, 'Выручка теперь зелёная')
  assert.equal((await make([a])).status, 409)
  assert.equal((await s.call('maxim', 'POST', `/api/fixes/${f.id}/back`, {})).status, 200)
  assert.equal((await seen(a)).resolved_at, null); assert.ok((await seen(b)).resolved_at)
  // отменили: ветка остаётся открытой, можно начать заново
  const g = (await make([a])).body; await s.call('maxim', 'POST', `/api/fixes/${g.id}/drop`, {}); assert.equal((await seen(a)).resolved_at, null); assert.equal((await make([a])).status, 201)
})

test('агент спрашивает и сверяет с процессом: без ответов вариант не принять, расхождение решает человек', async () => {
  const node = (id: string, kind: string, title: string, screens: string[], y: number, code: string | null = null) => ({ id, kind, code, marks: [], title, text: '', tag: '', screens, x: 0, y, w: 200, h: 80, fill: null, stroke: null })
  mkdirSync(join(tmp, 'hub/processes'), { recursive: true })
  writeFileSync(join(tmp, 'hub/processes/П1.json'), JSON.stringify({ id: 'П1', title: 'Заказ', about: '', sheets: [{ title: 'Как будет', w: 900, h: 900, nodes: [node('n1', 'step', 'Оплата', ['32'], 0, 'П1-Ш1'), node('n2', 'step', 'Выдача', ['34'], 200, 'П1-Ш2')], edges: [{ from: 'n1', to: 'n2', label: 'оплачено', lines: [[[100, 80], [100, 200]]], color: '#556173', both: false }], texts: [], labels: [] }], notes: [{ code: 'П1-В1', title: 'Сначала деньги', text: 'Выдаём после оплаты' }] }))
  const talk = (await s.call('vitaly', 'POST', '/api/screens/32/notes', { text: 'Сделать иначе' })).body.note_id, src = () => s.app.pieces.read(s.app.pieces.current('32', true)!.sha).get('screen.tsx')!.toString()
  const start = async (notes: number[] = []) => { const f = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Сделать иначе', notes })).body; return { id: f.id as number, go: link(f.url) } }
  const variant = (go: ReturnType<typeof link>) => { const line = src().split('\n').find((l) => l.startsWith('import'))!; return go('POST', '/variant', { about: 'Иначе', edits: { '32/screen.tsx': [{ old: line, new: `${line}\n// ещё ${Math.random()}` }] } }) }
  const q = async (id: number) => (await state(id)).questions as any[], reply = (id: number, x: number, answer: string, who = 'maxim') => s.call(who, 'POST', `/api/fixes/${id}/questions/${x}`, { answer })
  const a = await start([talk]), task = (await a.go('GET')).body
  assert.match(task, /## Бизнес-процесс[\s\S]*П1-Ш1\. Оплата\. До: нет\. После: «Выдача» \(оплачено\)[\s\S]*не угадывайте, спросите/)
  const whole = await a.go('GET', `/process/${encodeURIComponent('П1')}`); assert.equal(whole.body.rules[0].code, 'П1-В1'); assert.equal((await a.go('GET', `/process/${encodeURIComponent('П9')}`)).status, 403)
  // без сверки не принимаем
  assert.match((await variant(a.go)).body.error, /сверьте правку с бизнес-процессом/)
  for (const bad of [{}, { questions: [] }, { questions: [{ text: '' }] }, { questions: [{ text: 'x', note: 1e6 }] }]) assert.equal((await a.go('POST', '/question', bad)).status, 400)
  assert.equal((await a.go('POST', '/question', { questions: [{ text: 'Какой цвет?', options: ['Зелёный', 'Синий'] }, { text: 'Где поставить?' }] })).status, 200)
  assert.equal((await s.call('maxim', 'GET', '/api/fixes')).body.find((x: any) => x.id === a.id).label, 'Агент спрашивает'); assert.match((await variant(a.go)).body.error, /осталось: 2/)
  // переспросили автора в его же ветке, он ответил, ответ виден под вопросом
  let [one, two] = await q(a.id); assert.deepEqual([one.author, one.note, one.options], ['vitaly', talk, ['Зелёный', 'Синий']])
  assert.equal((await s.call('vitaly', 'POST', `/api/fixes/${a.id}/forward`, { ids: [one.id], text: 'x' })).status, 403)
  const said = (await s.call('maxim', 'POST', `/api/fixes/${a.id}/forward`, { ids: [one.id, two.id], text: '@Виталий, какой цвет и где?' })).body.note_id
  assert.ok((await s.call('vitaly', 'GET', '/api/mentions')).body.some((m: any) => m.note_id === said))
  await s.call('vitaly', 'POST', '/api/screens/32/notes', { text: 'Зелёный, справа', reply_to: talk }); [one, two] = await q(a.id); assert.deepEqual(one.replies, [{ author: 'vitaly', text: 'Зелёный, справа' }])
  assert.equal((await reply(a.id, one.id, 'Синий', 'vitaly')).status, 403); await reply(a.id, one.id, 'Зелёный'); assert.equal((await reply(a.id, two.id, 'Справа', 'andrey')).body.left, 0)
  assert.deepEqual((await a.go('GET', '/answers')).body.questions.map((x: any) => x.answer), ['Зелёный', 'Справа']); assert.match((await a.go('GET')).body, /Какой цвет\? Ответ: Зелёный/)
  // расходится: решили оставить пометку. До «Принять» на схеме её нет
  assert.equal((await a.go('POST', '/process', { fits: false, process: 'П1', step: 'нет такого', why: 'x', suggest: 'y' })).status, 404)
  await a.go('POST', '/process', { fits: false, process: 'П1', step: 'П1-Ш1', why: 'Экран выдаёт до оплаты', suggest: 'Поменять шаги местами' }); assert.equal((await a.go('POST', '/scheme', { ops: [] })).status, 403)
  const odd = (await q(a.id))[2]; assert.deepEqual([odd.kind, odd.step], ['process', 'Оплата']); assert.equal((await reply(a.id, odd.id, 'как-нибудь')).status, 400); await reply(a.id, odd.id, 'mark')
  const sent = await variant(a.go); assert.equal(sent.status, 200, JSON.stringify(sent.body)); const off = async () => (await s.call('vitaly', 'GET', '/api/screens/32')).body.off_process
  assert.deepEqual(await off(), []); assert.equal((await s.call('maxim', 'POST', `/api/fixes/${a.id}/accept`, {})).status, 200)
  const [m] = await off(); assert.deepEqual([m.process, m.step, m.text], ['П1', 'Оплата', 'Экран выдаёт до оплаты']); assert.match(m.path, new RegExp(`note-${m.note_id}$`))
  const n = s.app.core.notesIn(m.note_id)[0]; assert.match(n.text, /не соответствует экрану №32[\s\S]*Поменять шаги местами/); assert.deepEqual([n.mark!.kind, n.scheme!.node], ['fix', 'n1'])
  await s.call('maxim', 'POST', `/api/fixes/${a.id}/back`, {}); assert.deepEqual(await off(), [])
  // решили сначала процесс: черновик, публикация и только потом экран
  const b = await start(); await b.go('POST', '/process', { fits: false, process: 'П1', step: 'n1', why: 'Порядок другой', suggest: 'Переименовать' }); const w = (await q(b.id))[0]; await reply(b.id, w.id, 'scheme')
  assert.match((await variant(b.go)).body.error, /POST \/scheme/)
  const d = (await b.go('POST', '/scheme', { why: 'Порядок', ops: [{ node: 'n1', title: 'Оплата при выдаче' }] })).body; assert.equal(d.status, 'draft', JSON.stringify(d)); assert.equal((await variant(b.go)).status, 200)
  const accept = () => s.call('maxim', 'POST', `/api/fixes/${b.id}/accept`, {}); assert.match((await accept()).body.error, /Сначала опубликуйте процесс П1/)
  const v = (await s.call('maxim', 'GET', `/api/schemes/versions/${d.version_id}`)).body
  const pub = await s.call('maxim', 'POST', `/api/schemes/versions/${d.version_id}`, { seen: v.seen }); assert.equal(pub.status, 200, JSON.stringify(pub.body)); assert.equal((await accept()).status, 200); assert.deepEqual(await off(), [])
  // сходится: вопросов нет, вариант принят сразу
  const c = await start(); await c.go('POST', '/process', { fits: true, why: 'Порядок тот же' }); assert.equal((await variant(c.go)).status, 200); assert.deepEqual(await q(c.id), [])
})

test('экран берёт новое из общей части той же правки: «Принять» и возврат проходят, экран стоит в списке первым', async () => {
  const src = (id: string, f: string) => s.app.pieces.read(s.app.pieces.current(id, true)!.sha).get(f)!.toString(), kit = src('ui-kit', 'index.tsx'), was = src('32', 'screen.tsx'), imp = was.split('\n').find((l) => l.includes("from 'ui-kit'"))!
  const f = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Новая общая часть' })).body, go = link(f.url); await go('POST', '/process', { fits: true, why: 'x' })
  const r = await go('POST', '/variant', { about: 'x', files: { '32/screen.tsx': was.replace(imp, imp.replace('import { ', 'import { Fresh, ')).replace(/return \(?\s*<[A-Z]\w*[^>]*>/, (x) => `${x}<Fresh />`), 'ui-kit/index.tsx': `${kit}\nexport function Fresh() { return <b>Новое</b> }\n` } })
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(Object.keys(JSON.parse((s.app.core.db.prepare('SELECT files FROM fixes WHERE id = ?').get(f.id) as any).files))[0], '32')
  const ok = await s.call('maxim', 'POST', `/api/fixes/${f.id}/accept`, {}); assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.match(src('32', 'screen.tsx'), /<Fresh \/>/); assert.match(src('ui-kit', 'index.tsx'), /function Fresh/)
  const back = await s.call('maxim', 'POST', `/api/fixes/${f.id}/back`, {}); assert.equal(back.status, 200, JSON.stringify(back.body)); assert.equal(src('32', 'screen.tsx'), was); assert.equal(src('ui-kit', 'index.tsx'), kit)
})

test('правка задевает другой экран: агент предлагает, человек решает, след в обоих обсуждениях', async () => {
  const src = (id: string) => s.app.pieces.read(s.app.pieces.current(id, true)!.sha).get('screen.tsx')!.toString(), was = src('34'), talk = (await s.call('vitaly', 'POST', '/api/screens/32/notes', { text: 'Передать размер дальше' })).body.note_id
  const start = async (notes: number[] = []) => { const f = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Передать размер', notes })).body, go = link(f.url); return { id: f.id as number, go } }
  const near = { screen: '34', why: 'Размер теряется при переходе', suggest: 'Открывать с этим размером' }, q = async (id: number) => (await state(id)).questions.find((x: any) => x.kind === 'screen'), reply = (id: number, x: number, answer: string) => s.call('maxim', 'POST', `/api/fixes/${id}/questions/${x}`, { answer })
  const add = (id: string) => ({ files: { [`${id}/screen.tsx`]: `${src(id)}\n// вместе\n` } }), note = (id: number) => s.app.core.notesIn(id)[0]
  const a = await start([talk]); assert.match((await a.go('GET')).body, /\/screen с/)
  assert.match((await a.go('POST', '/variant', { about: 'x', ...add('34') })).body.error, /./)
  for (const [bad, code] of [[{}, 400], [{ ...near, screen: '9999' }, 404], [{ ...near, screen: 'data' }, 404], [{ ...near, screen: '32' }, 409]] as const) assert.equal((await a.go('POST', '/screen', bad)).status, code, JSON.stringify(bad))
  assert.equal((await a.go('POST', '/screen', near)).status, 200); assert.equal((await a.go('POST', '/screen', near)).status, 409)
  // до решения чужие файлы закрыты, одна сверка с процессом вопрос не заменяет
  assert.equal((await a.go('GET', '/file/34/screen.tsx')).status, 403); await a.go('POST', '/process', { fits: true, why: 'x' }); assert.match((await a.go('POST', '/variant', { about: 'x', ...add('32') })).body.error, /осталось: 1/)
  assert.equal((await s.call('vitaly', 'POST', `/api/fixes/${a.id}/questions/${(await q(a.id)).id}`, { answer: 'with' })).status, 403); assert.equal((await reply(a.id, (await q(a.id)).id, 'да')).status, 400)
  // передумали: прежнее обсуждение закрылось, открылось новое
  await reply(a.id, (await q(a.id)).id, 'apart'); const first = (await q(a.id)).mark; await reply(a.id, (await q(a.id)).id, 'with'); const k = (await q(a.id)).mark
  assert.ok(note(first).resolved_at); assert.match(note(k).text, new RegExp(`правка З-${a.id}, экран №32[\\s\\S]*Открывать с этим размером`)); assert.equal(note(k).author, 'maxim')
  assert.deepEqual((note(talk) as any).fixes[0].also, [{ screen: '34', answer: 'with', note: k }]); assert.equal((note(k) as any).fixes[0].id, a.id)
  assert.equal((await a.go('GET', '/file/34/screen.tsx')).status, 200); assert.equal((await a.go('GET', '/file/35/screen.tsx')).status, 403); assert.equal((await a.go('GET', '/answers')).body.questions[0].means, 'Поправить вместе')
  const sent = await a.go('POST', '/variant', { about: 'Размер идёт дальше', files: { ...add('32').files, ...add('34').files } }); assert.equal(sent.status, 200, JSON.stringify(sent.body)); assert.equal((await reply(a.id, (await q(a.id)).id, 'no')).status, 409)
  const ok = await s.call('maxim', 'POST', `/api/fixes/${a.id}/accept`, {}); assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.match(src('34'), /вместе/); assert.deepEqual(ok.body.closed, [talk, k])
  const back = await s.call('maxim', 'POST', `/api/fixes/${a.id}/back`, {}); assert.equal(back.status, 200, JSON.stringify(back.body)); assert.equal(src('34'), was); assert.ok(note(k).resolved_at); assert.ok(!note(talk).resolved_at)
  // отдельно: файлы закрыты, обсуждение ждёт своей правки. Отменили правку: закрылось и оно
  const b = await start(); await b.go('POST', '/screen', near); assert.equal((await b.go('POST', '/process', { fits: true, why: 'x' })).status, 200); await reply(b.id, (await q(b.id)).id, 'apart'); const m = (await q(b.id)).mark
  assert.equal((await b.go('POST', '/variant', { about: 'x', ...add('34') })).status, 403); assert.equal((await b.go('POST', '/variant', { about: 'x', ...add('32') })).status, 200); assert.ok(!note(m).resolved_at)
  await s.call('maxim', 'POST', `/api/fixes/${b.id}/drop`, {}); assert.ok(note(m).resolved_at)
  // не трогать: обсуждения нет
  const c = await start(); await c.go('POST', '/screen', near); await reply(c.id, (await q(c.id)).id, 'no'); assert.equal((await q(c.id)).mark, null); await s.call('maxim', 'POST', `/api/fixes/${c.id}/drop`, {})
})

test('«работает» только когда агент на связи: после ответа и после долгой тишины ждём его', async () => {
  const f = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Статус' })).body, go = link(f.url), row = async () => { const x = (await s.call('maxim', 'GET', '/api/fixes')).body.find((y: any) => y.id === f.id); return [x.label, x.on] }
  assert.deepEqual(await row(), ['Ждёт агента', false]); await go('GET'); assert.deepEqual(await row(), ['Агент работает', true])
  await go('POST', '/question', { questions: [{ text: 'Какой?', options: ['А', 'Б'] }] }); assert.deepEqual(await row(), ['Агент спрашивает', false])
  await s.call('maxim', 'POST', `/api/fixes/${f.id}/questions/${(await state(f.id)).questions[0].id}`, { answer: 'А' }); assert.deepEqual(await row(), ['Ждёт агента', false]); assert.equal((await state(f.id)).on, false)
  await new Promise((r) => setTimeout(r, 5)); await go('GET', '/answers'); assert.deepEqual(await row(), ['Агент работает', true])
  const now = s.app.core.now; s.app.core.now = () => new Date(Date.now() + 11 * 60_000).toISOString(); assert.deepEqual(await row(), ['Ждёт агента', false]); await go('POST', '/step', { title: 'Вернулся' }); assert.deepEqual(await row(), ['Агент работает', true]); s.app.core.now = now
  await s.call('maxim', 'POST', `/api/fixes/${f.id}/drop`, {})
})

test('в задании видно, какое окно было открыто под отметкой', async () => {
  const b = s.app.spaces.get('main')!.builds.last()!.n, f = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Тут', place: { build: b, state: Object.keys(JSON.parse(s.app.pieces.read(s.app.pieces.current('32', true)!.sha).get('screen.json')!.toString()).states)[0], x: .5, y: 10.2, view: { layer: 'Выбор', sign: 'a', steps: [{ t: 'Открыть', n: 0 }] } } })).body
  assert.match((await link(f.url)('GET')).body, /Было открыто: «Выбор», нажимали: «Открыть»\./); await s.call('maxim', 'POST', `/api/fixes/${f.id}/drop`, {})
})

test('ТЗ меняется вместе с экраном: без него вариант не примут, «Принять» делает предложение, возврат возвращает и ТЗ', async () => {
  const src = () => s.app.pieces.read(s.app.pieces.current('32', true)!.sha).get('screen.tsx')!.toString(), cur = () => { const x = s.app.core.getScreen('32'); return (x.proposal ?? x.actual)! }
  await s.call('maxim', 'POST', '/api/screens/32/editions', { base_n: await s.latest('32'), spec: { goal: 'Цель', rules: ['Остаётся', 'Уходит'], ask: ['Объединить?'] }, why: 'x' })
  const f = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Объединить' })).body, go = link(f.url), edit = () => ({ about: 'Объединили', files: { '32/screen.tsx': `${src()}\n// тз\n` } })
  assert.match((await go('GET')).body, /Открытые вопросы:\n- Объединить\?[\s\S]*## ТЗ меняется вместе с экраном/); await go('POST', '/process', { fits: true, why: 'x' })
  assert.deepEqual((await go('GET', '/spec')).body['32'].rules, ['Остаётся', 'Уходит'])
  const none = await go('POST', '/variant', { ...edit(), spec: undefined }); assert.equal(none.status, 400); assert.match(none.body.error, /GET \/spec/)
  for (const [spec, code] of [[{ 34: { goal: 'x' } }, 403], [{ 'ui-kit': { goal: 'x' } }, 403], [{ 32: { rules: 'x' } }, 400], [{ 32: { nope: 'x' } }, 400], [{ 32: { do_not_build: 'x' } }, 400], [[], 400]] as const) assert.equal((await go('POST', '/variant', { ...edit(), spec })).status, code, JSON.stringify(spec))
  assert.equal((await state(f.id)).specs, null)
  const ok = await go('POST', '/variant', { ...edit(), spec: { 32: { rules: ['Остаётся', 'Новое'], ask: [], do_not_build: true } } }); assert.equal(ok.status, 200, JSON.stringify(ok.body))
  // в этом же круге ТЗ второй раз не просим, после «Поправить ещё» просим снова
  assert.equal((await go('POST', '/variant', { ...edit(), spec: undefined })).status, 200)
  await s.call('maxim', 'POST', `/api/fixes/${f.id}/again`, { text: 'Делаем' }); assert.equal((await go('POST', '/variant', { ...edit(), spec: undefined })).status, 400)
  assert.equal((await go('POST', '/variant', { ...edit(), spec: { 32: { do_not_build: false } } })).status, 200)
  const [x] = (await state(f.id)).specs; assert.deepEqual([x.screen, x.skip, x.changes.map((c: any) => [c.field, c.added, c.removed])], ['32', null, [['rules', ['Новое'], ['Уходит']], ['ask', [], ['Объединить?']]]])
  assert.deepEqual(cur().spec.ask, ['Объединить?']) // до «Принять» ТЗ прежнее
  // пока правка жила, человек добавил своё правило: оно цело
  await s.call('maxim', 'POST', '/api/screens/32/editions', { base_n: await s.latest('32'), spec: { rules: ['Остаётся', 'Уходит', 'Чужое'] }, why: 'x' })
  const yes = await s.call('maxim', 'POST', `/api/fixes/${f.id}/accept`, {}); assert.equal(yes.status, 200, JSON.stringify(yes.body)); assert.deepEqual(yes.body.waits, ['32'])
  assert.deepEqual([cur().status, cur().author, cur().spec.rules, cur().spec.ask, cur().spec.goal], ['proposed', 'agent-maxim', ['Остаётся', 'Чужое', 'Новое'], [], 'Цель']); assert.match(cur().why, new RegExp(`З-${f.id}: Объединили`)); assert.match(src(), /\/\/ тз/)
  const back = await s.call('maxim', 'POST', `/api/fixes/${f.id}/back`, {}); assert.equal(back.status, 200, JSON.stringify(back.body))
  assert.deepEqual([cur().spec.rules, cur().spec.ask], [['Остаётся', 'Чужое', 'Уходит'], ['Объединить?']]); assert.doesNotMatch(src(), /\/\/ тз/)
  // одну и ту же фразу поменяли двое: честно говорим, ничего не ложится
  const g = (await s.call('maxim', 'POST', '/api/fixes', { screen_id: '32', text: 'Цель' })).body, to = link(g.url); await to('POST', '/process', { fits: true, why: 'x' }); await to('POST', '/variant', { ...edit(), spec: { 32: { goal: 'Агент' } } })
  await s.call('maxim', 'POST', '/api/screens/32/editions', { base_n: await s.latest('32'), spec: { goal: 'Человек' }, why: 'x' })
  assert.equal((await s.call('maxim', 'POST', `/api/fixes/${g.id}/accept`, {})).status, 409); assert.equal(cur().spec.goal, 'Человек'); assert.doesNotMatch(src(), /\/\/ тз/)
  await to('POST', '/variant', { ...edit(), spec: { 32: { goal: 'Вместе' } } }); assert.equal((await s.call('maxim', 'POST', `/api/fixes/${g.id}/accept`, {})).status, 200); assert.equal(cur().spec.goal, 'Вместе')
})
