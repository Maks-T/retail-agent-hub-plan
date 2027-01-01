import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { toMarkdown } from '../src/export.ts'
import { openDb } from '../src/db.ts'
import { Hub, restore } from '../src/hub.ts'
import { Core } from '../src/core.ts'
import { Pieces } from '../src/pieces.ts'
import { unzip, zip } from '../src/zip.ts'
import { ORDER, piece, PNG, site, type Site, USERS } from './pieces.ts'

const tmp = mkdtempSync(join(tmpdir(), 'piece-'))
const hub = join(tmp, 'hub')
let s: Site
before(async () => { s = await site(hub); await s.fill() })
after(async () => { await s.app.close(); rmSync(tmp, { recursive: true, force: true }) })

const try34 = async (patch: Record<string, unknown>) => s.put('34', patch)
const bad = async (patch: Record<string, unknown>, re: RegExp, id = '34') => {
  const r = await s.put(id, patch)
  assert.equal(r.status, 422, JSON.stringify(r.body))
  assert.ok(r.body.problems.some((p: any) => re.test(p.text) && p.line >= 1), `${re}\n${r.body.error}`)
  return r.body.problems as { file: string; line: number; text: string }[]
}
const jsx = (inner: string, top = '') => ({ 'screen.tsx': `import { Page } from 'ui-kit'\n${top}\nexport default function A() {\n  return <Page title="x">${inner}</Page>\n}\n` })
const code = (line: string) => ({ 'screen.tsx': `import { Page } from 'ui-kit'\nexport default function A() {\n  ${line}\n  return <Page title="x" />\n}\n` })

test('пробные экраны проходят проверку, список и поиск по шагу', async () => {
  const list = (await s.call('agent-vitaly', 'GET', '/api/pieces')).body
  assert.deepEqual(list.find((x: any) => x.id === '34'), { id: '34', title: 'Выдача и оплата', block: 'orders', piece: true, accepted: false })
  assert.deepEqual(list.find((x: any) => x.id === '41'), { id: '41', title: 'Отмена заказа', block: null, piece: false, accepted: false })
  const find = async (p: string) => (await s.call('agent-vitaly', 'GET', `/api/pieces?process=${encodeURIComponent(p)}`)).body.map((x: any) => x.id).sort()
  assert.deepEqual(await find('П1-И5'), ['129', '34'])
  assert.deepEqual(await find('П1.2'), ['34'])
  assert.deepEqual(await find('П9-И1'), [])
  assert.equal((await s.call('agent-vitaly', 'GET', '/api/pieces?process=x')).status, 400)
})

test('чтение: файлы, текст, части длинного файла', async () => {
  const p = (await s.call('agent-vitaly', 'GET', '/api/screens/34/piece')).body
  assert.deepEqual(p.files.map((f: any) => f.file), ['screen.json', 'screen.tsx', 'sheets/Confirm.tsx'])
  assert.equal(p.contract.opens['Выдать'], '32')
  const f = (await s.call('agent-vitaly', 'GET', '/api/screens/34/piece?file=screen.tsx')).body
  assert.equal(f.text, piece('34')['screen.tsx'])
  assert.equal((await s.call('agent-vitaly', 'GET', '/api/screens/34/piece?file=нет.tsx')).status, 404)
  const long = `${piece('34')['screen.tsx']}${Array.from({ length: 1500 }, (_, i) => `// строка номер ${i}`).join('\n')}\n`
  assert.equal((await try34({ 'screen.tsx': long })).status, 201)
  const a = (await s.call('agent-vitaly', 'GET', '/api/screens/34/piece?file=screen.tsx')).body
  assert.ok(a.parts > 1 && a.text.length <= 20_000)
  let all = ''
  for (let i = 1; i <= a.parts; i++) all += (await s.call('agent-vitaly', 'GET', `/api/screens/34/piece?file=screen.tsx&part=${i}`)).body.text
  assert.equal(all, long)
  await try34({ 'screen.tsx': piece('34')['screen.tsx'] })
})

test('точечная правка: ровно одно место, свежая редакция, остальные файлы целы', async () => {
  const n = await s.latest('34')
  const edit = (edits: unknown, base_n = n) => s.call('agent-vitaly', 'POST', '/api/screens/34/piece', { base_n, edits })
  assert.equal((await edit([{ file: 'screen.tsx', old: 'Депозит', new: 'Залог' }], n - 1)).status, 409)
  assert.match((await edit([{ file: 'screen.tsx', old: 'нет такого', new: 'x' }])).body.error, /текста old нет/)
  assert.match((await edit([{ file: 'screen.tsx', old: 'order', new: 'x' }])).body.error, /встречается/)
  const r = await edit([{ file: 'screen.tsx', old: 'Заказ уже оплачен', new: 'Оплата получена' }])
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.deepEqual(r.body.changed_files, ['screen.tsx'])
  const one = (await s.call('agent-vitaly', 'GET', '/api/screens/34/piece?file=sheets/Confirm.tsx')).body.text
  assert.equal(one, piece('34')['sheets/Confirm.tsx'])
})

test('ТЗ вместе с кусочком: одна редакция. Правка ТЗ кусочек не теряет', async () => {
  const n = await s.latest('32')
  const r = await s.put('32', { 'screen.tsx': `${piece('32')['screen.tsx']}\n` }, { spec: { rules: ['Новые сверху'] }, why: 'Порядок списка' })
  assert.equal(r.body.n, n + 1)
  const g = (await s.call('maxim', 'GET', '/api/screens/32')).body
  assert.deepEqual([g.proposal.spec.rules, g.proposal.why, !!g.proposal.piece_sha], [['Новые сверху'], 'Порядок списка', true])
  const q = await s.call('andrey', 'POST', '/api/screens/32/editions', { base_n: n + 1, spec: { goal: 'Найти заказ' }, why: 'Цель' })
  assert.equal(q.status, 201)
  assert.equal((await s.call('maxim', 'GET', '/api/screens/32')).body.proposal.piece_sha, g.proposal.piece_sha)
  assert.match((await s.call('andrey', 'POST', '/api/screens/32/editions', { base_n: n + 2, piece_sha: 'a'.repeat(64), why: 'мимо' })).body.error, /put_piece/)
})

test('повтор без изменений не создаёт редакцию, одинаковые файлы дают один архив', async () => {
  const n = await s.latest('129')
  assert.deepEqual((await s.put('129')).body.unchanged, true)
  assert.equal(await s.latest('129'), n)
  assert.deepEqual(zip([{ name: 'a', data: PNG }], null), zip([{ name: 'a', data: PNG }], null))
})

test('чужие импорты и файлы', async () => {
  await bad(jsx('', "import _ from 'lodash'"), /Нельзя подключить «lodash»/)
  await bad(jsx('', "import x from '../32/screen'"), /в этом кусочке нет/)
  await bad(jsx('', "export { x } from 'node:fs'"), /Нельзя подключить/)
  await bad(jsx('', "import { Badge } from 'ui-kit'"), /нет «Badge»/)
  await bad(code("const x = import('ui-kit')"), /Подключение на ходу/)
  await bad(code("const x = require('fs')"), /«require» запрещён/)
  await bad({ 'my.css': '.a{}' }, /Стили бывают только в ui-kit/)
  await bad({ 'package.json': '{}' }, /Настройки сборки/)
  await bad({ '../x.tsx': '' }, /Имя файла/)
  await bad({ 'run.sh': 'x' }, /Такой файл положить нельзя/)
  await bad({ 'screen.tsx': 'export default function A( {' }, /Ошибка в коде/)
  await bad({ 'index.tsx': `import { Page } from 'ui-kit'\nexport default 1` }, /Нельзя подключить/, 'data')
})

test('стили: свой цвет, style, класс', async () => {
  const p = await bad(jsx('<p style={{ color: 1 }}>x</p>'), /Свой style запрещён/)
  assert.deepEqual([p[0].file, p[0].line], ['screen.tsx', 4])
  await bad(jsx('<p className="mine">x</p>'), /Класса «mine» нет в ui-kit/)
  await bad(jsx('<p className={"a" + 1}>x</p>'), /Класс собран выражением/)
  await bad(code("const c = '#ff0000'"), /Свой цвет «#ff0000»/)
  await bad(code("const c = 'rgb(1, 2, 3)'"), /Свой цвет/)
  await bad(jsx('<svg><path fill="red" /></svg>'), /Свой цвет или шрифт/)
  await bad(jsx('<p {...{ style: {} }}>x</p>'), /\{\.\.\.\} у обычных тегов/)
  assert.equal((await try34(jsx('<p className="grow">Заказ #118</p>'))).status, 201)
  assert.equal((await try34(jsx('<p className={1 ? "grow" : "tag"}>x</p>'))).status, 201)
})

test('сеть, выход из рамки и выполнение текста', async () => {
  for (const x of ["fetch('/a')", 'new XMLHttpRequest()', "new WebSocket('x')", "new EventSource('x')", 'new RTCPeerConnection()', "eval('1')", "new Function('1')"]) await bad(code(`const q = ${x}`), /запрещён/)
  await bad(code("navigator.sendBeacon('/x')"), /запрещён/)
  await bad(code("window.open('/x')"), /запрещён/)
  await bad(code("window['fet' + 'ch']('/x')"), /«window» в экране запрещён/)
  await bad(code("location.href = '/x'"), /«location» запрещён/)
  await bad(code("const w = globalThis"), /запрещён/)
  await bad(code("(() => {}).constructor('1')()"), /«\.constructor» запрещён/)
  await bad(code("const fetch = 1"), /нельзя назвать/)
  await bad(jsx('<a href="https://example.com">x</a>'), /Внешний адрес|только внутрь страницы/)
  await bad(jsx('<a href="/x">x</a>'), /только внутрь страницы/)
  await bad(jsx('<form action="/x" />'), /«action» запрещён/)
  await bad(jsx('<img src="//example.com/a.png" />'), /Внешний адрес|картинку подключите/)
  await bad(jsx('<iframe />'), /Тег <iframe>/)
  await bad(jsx('<p dangerouslySetInnerHTML={{ __html: "x" }} />'), /dangerouslySetInnerHTML/)
  await bad(jsx('', "import React from 'react'\nconst q = React.createElement('p')"), /createElement/)
  await bad({ 'kit.css': "@import 'https://example.com/a.css';" }, /@import/, 'ui-kit')
  await bad({ 'kit.css': '.a { background: url(https://example.com/a.png) }' }, /Внешний адрес/, 'ui-kit')
  // своё имя, похожее на объект браузера, не ошибка
  assert.equal((await try34(code("const open = true; const top = open ? 1 : 2; const o = { fetch: 1, location: top }; void o"))).status, 201)
})

test('контракт, картинка и секрет', async () => {
  const c = JSON.parse(piece('34')['screen.json'])
  const j = (x: object) => ({ 'screen.json': JSON.stringify({ ...c, ...x }) })
  await bad(j({ id: '35' }), /id: должно быть/)
  await bad(j({ opens: { Назад: '777' } }), /такого экрана нет/)
  await bad(j({ states: {} }), /хотя бы одно состояние/)
  await bad(j({ process: ['И5'] }), /список кодов/)
  await bad(j({ mascot: { offline: 'x' } }), /нет в states/)
  await bad(j({ лишнее: 1 }), /Неизвестные поля/)
  await bad({ 'screen.tsx': piece('34')['screen.tsx'].replace("go('Выдать')", "go('Мимо')") }, /Кнопки «Мимо» нет в opens/)
  await bad({ 'photo.png': 'текст' }, /не картинка/)
  await bad(code(`const k = '${['ghp', 'a'.repeat(30)].join('_')}'`), /ключ или токен/)
  const f = (await s.call('agent-maxim', 'PUT', '/api/files?name=a.png', PNG)).body
  assert.equal((await try34({ 'photo.png': { sha: f.sha }, 'screen.tsx': `import photo from './photo.png'\n${jsx('<img src={photo} alt="" />')['screen.tsx']}` })).status, 201)
  assert.equal((await s.call('agent-maxim', 'GET', '/api/screens/34/piece?file=photo.png')).body.binary, true)
  assert.equal((await try34({ 'photo.png': null, 'screen.tsx': piece('34')['screen.tsx'] })).status, 201)
})

test('права: гость не видит, app и data меняют только разработчики', async () => {
  for (const [m, p] of [['GET', '/api/pieces'], ['GET', '/api/screens/34/piece'], ['POST', '/api/screens/34/piece'], ['GET', '/api/kit']]) assert.equal((await s.call('agent-anna', m, p, m === 'POST' ? {} : undefined)).status, 403, p)
  assert.equal((await s.put('data', piece('data'), {}, 'agent-vitaly')).status, 403)
  assert.equal((await s.call('vitaly', 'POST', '/api/screens/data/editions', { base_n: await s.latest('data'), spec: { goal: 'x' }, why: 'x' })).status, 403)
  assert.equal((await s.put('34', { 'screen.tsx': `${piece('34')['screen.tsx']}\n` }, {}, 'agent-vitaly')).status, 201)
  const e = (await s.call('maxim', 'GET', '/api/screens/34')).body.proposal
  assert.equal((await s.call('agent-maxim', 'POST', `/api/editions/${e.id}/vote`, { vote: 'yes' })).status, 403)
})

test('app и data не попадают в план, темы и выгрузку ТЗ', async () => {
  assert.doesNotMatch(toMarkdown(s.app.core, { all: true }), /Тестовые данные прототипа|Оболочка прототипа/)
  assert.throws(() => s.app.core.plan.update(s.app.core.users.get('maxim')!, { base_v: s.app.core.plan.view().v, ops: [{ op: 'add', title: 'x', screens: ['app'] }] }))
  assert.equal((await s.call('maxim', 'GET', '/api/screens/app')).status, 200)
})

test('принятый кусочек не сбрасывает разработку, если ТЗ прежнее', async () => {
  await s.agree('129')
  assert.equal((await s.call('maxim', 'POST', '/api/screens/129/dev', { status: 'doing' })).status, 200)
  const r = await s.put('129', { 'screen.tsx': `${piece('129')['screen.tsx']}\n` })
  assert.equal(r.body.votes_reset, 0)
  await s.agree('129')
  const g = (await s.call('maxim', 'GET', '/api/screens/129')).body
  assert.deepEqual([g.dev, g.spec_changed], ['doing', false])
  await s.put('129', { 'screen.tsx': piece('129')['screen.tsx'] }, { spec: { goal: 'Другое' } })
  await s.agree('129')
  assert.equal((await s.call('maxim', 'GET', '/api/screens/129')).body.spec_changed, true)
})

test('кусочек без ТЗ согласовать нельзя, агент об этом узнаёт', async () => {
  const files = { 'screen.json': JSON.stringify({ id: '41', title: 'Отмена', states: { default: 'x' } }), ...jsx('') }
  const r = await s.put('41', files)
  assert.match(r.body.needs_spec, /согласовать экран нельзя/)
  const e = (await s.call('maxim', 'GET', '/api/screens/41')).body.proposal
  assert.match((await s.call('maxim', 'POST', `/api/editions/${e.id}/vote`, { vote: 'yes' })).body.error, /ТЗ пустое/)
})

test('компоненты UI kit: список и один подробно', async () => {
  const k = (await s.call('agent-vitaly', 'GET', '/api/kit')).body
  assert.deepEqual(k.components.map((c: any) => c.name), ['Button', 'Page', 'Row', 'Sheet'])
  assert.ok(k.classes.includes('grow'))
  const b = (await s.call('agent-vitaly', 'GET', '/api/kit?name=Button')).body
  assert.match(b.props, /'main' \| 'plain'/)
  assert.match(b.about, /Главная на экране одна/)
  assert.match((await s.call('agent-vitaly', 'GET', '/api/kit?name=X')).body.error, /Есть: Button/)
})

test('архив кусочка пропал: карта, карточка экрана и список открываются', async () => {
  const sha = s.app.core.getScreen('32').proposal!.piece_sha!, path = s.app.files.path({ sha, mime: 'application/zip' })
  const data = readFileSync(path)
  const fresh = new Pieces(s.app.core, s.app.files)
  rmSync(path)
  assert.equal(fresh.contract(sha), null)
  assert.ok(fresh.list().some((x) => x.id === '32' && x.piece))
  assert.throws(() => fresh.view('32', { file: 'screen.tsx' }), /не найден в хранилище/)
  writeFileSync(path, data)
})

test('архивы: чужой ZIP не роняет платформу', () => {
  const max = { files: 3, bytes: 1000 }
  assert.throws(() => unzip(Buffer.from('PK'), max), /не ZIP/)
  assert.throws(() => unzip(zip([{ name: 'a', data: Buffer.alloc(2000) }]), max), /больше/)
  assert.throws(() => unzip(zip(['a', 'b', 'c', 'd'].map((name) => ({ name, data: PNG }))), max), /файлов больше 3/)
  const broken = zip([{ name: 'a', data: PNG }])
  broken[40] ^= 1
  assert.throws(() => unzip(broken, max), /повреждён/)
})

const tree = (d: string, at = ''): Record<string, string> => Object.assign({}, ...readdirSync(join(d, at)).filter((f) => f !== '.git-ignored-tmp').map((f) => (statSync(join(d, at, f)).isDirectory() ? tree(d, join(at, f)) : { [join(at, f)]: readFileSync(join(d, at, f)).toString('base64') })))
test('восстановление в пустую папку: хранилище совпадает до байта', async () => {
  s.app.hub.writeAll()
  const copy = join(tmp, 'copy')
  cpSync(hub, copy, { recursive: true })
  const db = openDb(':memory:')
  restore(db, copy)
  const out = join(tmp, 'out')
  cpSync(join(hub, 'files'), join(out, 'files'), { recursive: true })
  new Hub(new Core(db, USERS), out, false).writeAll()
  // людей пишет сама платформа, не хаб одного проекта
  const { 'people.json': people, ...was } = tree(hub)
  assert.ok(people); assert.deepEqual(tree(out), was)
  const p = (await s.call('maxim', 'GET', '/api/screens/34')).body.proposal.piece_sha
  assert.equal(new Core(db, USERS).getScreen('34').proposal!.piece_sha, p)
  for (const id of ORDER) assert.ok(new Core(db, USERS).editionsOf(id)[0].piece_sha, id)
})
