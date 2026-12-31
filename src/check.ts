import { createRequire } from 'node:module'
import { APP, AppError, DATA, KIT } from './types.ts'

/** Проверка запретов в кусочке. Код только читается, никогда не выполняется. */
export type Problem = { file: string; line: number; text: string }
export type Kit = { names: Set<string>; classes: Set<string> }
export type Around = { kit: Kit | null; app: Kit | null; data: Kit | null; opens?: Record<string, string> }
type Node = Record<string, any>

export const isCode = (f: string) => /\.tsx?$/.test(f)
const EXT = ['', '.tsx', '.ts', '/index.tsx', '/index.ts']
/** Что кому можно подключать. Экрану всё, общим кусочкам только то, что ниже их. */
const MAY: Record<string, string[]> = { [KIT]: ['react'], [DATA]: ['react'], [APP]: ['react', KIT, DATA], screen: ['react', KIT, APP, DATA] }

/** Сеть, выход из рамки и выполнение текста: нельзя нигде, даже объявить своё имя таким же. */
const NEVER = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'Worker', 'SharedWorker', 'ServiceWorker', 'importScripts', 'eval', 'Function', 'require', 'postMessage', 'BroadcastChannel', 'indexedDB', 'caches', 'Image', 'Audio'])
/** Объекты браузера, если в файле нет своей переменной с таким именем. */
const GLOBALS = new Set(['window', 'globalThis', 'self', 'top', 'parent', 'frames', 'opener', 'document', 'location', 'history', 'navigator', 'open', 'close', 'external', 'localStorage', 'sessionStorage', 'cookieStore'])
/** Общим кусочкам окно и документ нужны для клавиатуры и прокрутки, но только эти части. */
const SAFE: Record<string, Set<string>> = {
  window: new Set(['addEventListener', 'removeEventListener', 'innerWidth', 'innerHeight', 'matchMedia', 'scrollTo', 'scrollY', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'getComputedStyle', 'visualViewport']),
  document: new Set(['addEventListener', 'removeEventListener', 'body', 'documentElement', 'activeElement', 'getElementById', 'querySelector', 'querySelectorAll', 'hidden', 'visibilityState']),
}
const MEMBERS = new Set(['sendBeacon', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcdoc', 'constructor', '__proto__', 'defaultView', 'ownerDocument', 'contentWindow', 'cssText', 'setAttribute', 'setAttributeNS', 'createElementNS', 'write', 'writeln', 'requestSubmit', 'submit'])
const TAGS = new Set(['script', 'iframe', 'frame', 'object', 'embed', 'link', 'meta', 'base', 'style', 'portal'])
const LINKS = new Set(['href', 'src', 'srcSet', 'poster', 'data', 'xlinkHref', 'xlink:href', 'background', 'manifest'])
const DEAD = new Set(['action', 'formAction', 'target', 'ping', 'srcDoc', 'dangerouslySetInnerHTML', 'download'])
const PAINT = new Set(['fill', 'stroke', 'color', 'bgcolor', 'bgColor', 'fontSize', 'fontFamily', 'fontWeight', 'font-size', 'stopColor', 'floodColor'])
const COLOR = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$|\b(rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/i
const OUTSIDE = /(^|[\s"'(=])(https?:|wss?:|ftp:|file:|blob:|javascript:|\/\/[\w-]+\.)/i
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY|\b(sk|pk|ghp|gho|ghs|glpat|xox[abp])[-_][A-Za-z0-9_-]{16,}|\bBearer\s+[\w.-]{20,}|\bAKIA[A-Z0-9]{16}\b/

const line = (n: Node) => n.loc?.start.line ?? 1
function each(n: any, fn: (n: Node, up: Node[]) => void, up: Node[] = []) {
  if (!n || typeof n !== 'object') return
  if (Array.isArray(n)) { for (const x of n) each(x, fn, up); return }
  if (typeof n.type !== 'string') return
  fn(n, up)
  const next = [...up, n]
  for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'extra' && !k.endsWith('Comments')) each(n[k], fn, next)
}
let parser: ((code: string, o: object) => { program: Node }) | null = null
/** Пакет подключаем при первой проверке: без него платформа работает, недоступны только кусочки. */
function ready() {
  try { return (parser ??= createRequire(import.meta.url)('@babel/parser').parse as NonNullable<typeof parser>) } catch { throw new AppError(503, 'Кусочки прототипа пока недоступны: пакеты не установлены. Владельцу сервера: выполните plan update ещё раз') }
}
export function tree(file: string, code: string): Node {
  return ready()(code, { sourceType: 'module', plugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'] }).program as Node
}
/** Имя, на которое указывает импорт из своей папки, или null. */
export function resolveIn(files: Iterable<string>, from: string, to: string): string | null {
  const parts = from.split('/').slice(0, -1)
  for (const x of to.split('/')) {
    if (x === '..') { if (!parts.length) return null; parts.pop() } else if (x && x !== '.') parts.push(x)
  }
  const has = new Set(files)
  return EXT.map((e) => parts.join('/') + e).find((f) => has.has(f)) ?? null
}
const TYPE = /^TS(TypeAnnotation|TypeReference|InterfaceDeclaration|TypeAliasDeclaration|TypeLiteral|PropertySignature|MethodSignature|QualifiedName|TypeQuery)/
/** Имя здесь переменная, а не свойство, ключ, подпись или тип. */
function isRef(n: Node, up: Node[]) {
  const p = up.at(-1)
  if (!p) return false
  if (up.some((x) => TYPE.test(x.type))) return false
  if (/^(Optional)?MemberExpression$/.test(p.type)) return p.object === n || p.computed
  if (/^(Object|Class)(Property|Method)$|^ClassAccessorProperty$/.test(p.type)) return p.computed || p.value === n || p.shorthand
  if (/^(Import|Export)\w*Specifier$|^LabeledStatement$|^(Break|Continue)Statement$/.test(p.type)) return p.type === 'ExportSpecifier' && p.local === n
  return true
}
function declared(ast: Node) {
  const names = new Set<string>()
  const pat = (p: any): void => {
    if (!p) return
    if (p.type === 'Identifier') names.add(p.name)
    else if (p.type === 'ObjectPattern') p.properties.forEach((x: any) => pat(x.type === 'RestElement' ? x.argument : x.value))
    else if (p.type === 'ArrayPattern') p.elements.forEach(pat)
    else if (p.type === 'AssignmentPattern') pat(p.left)
    else if (p.type === 'RestElement') pat(p.argument)
    else if (p.type === 'TSParameterProperty') pat(p.parameter)
  }
  each(ast, (n) => {
    if (n.type === 'VariableDeclarator') pat(n.id)
    else if (n.type === 'CatchClause') pat(n.param)
    else if (/^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/.test(n.type)) { n.params.forEach(pat); if (n.id && /^Function/.test(n.type)) pat(n.id) }
    else if (/^Class(Declaration|Expression)$/.test(n.type)) pat(n.id)
    else if (/^Import\w*Specifier$/.test(n.type)) names.add(n.local.name)
  })
  return names
}
/** Все варианты строки, если они видны в коде: 'a', cond ? 'a' : 'b', on && 'a'. Иначе null. */
function words(v: any): string[] | null {
  if (!v) return []
  if (v.type === 'StringLiteral') return [v.value]
  if (v.type === 'TemplateLiteral' && !v.expressions.length) return [v.quasis[0].value.cooked]
  if (v.type === 'JSXExpressionContainer') return words(v.expression)
  if (v.type === 'ConditionalExpression') { const a = words(v.consequent), b = words(v.alternate); return a && b ? [...a, ...b] : null }
  if (v.type === 'LogicalExpression' && v.operator === '&&') return words(v.right)
  if (/^(NullLiteral|BooleanLiteral)$/.test(v.type) || (v.type === 'Identifier' && v.name === 'undefined')) return []
  return null
}

export function checkCode(card: string, files: Map<string, Buffer>, around: Around): Problem[] {
  ready()
  const out: Problem[] = []
  const role = MAY[card] ? card : 'screen'
  const strict = role === 'screen' || role === APP
  const attr = (tag: string, a: Node, say: (l: number, t: string) => void) => {
    const name = a.name.type === 'JSXNamespacedName' ? `${a.name.namespace.name}:${a.name.name.name}` : a.name.name
    const html = /^[a-z]/.test(tag)
    const v = words(a.value)
    if (DEAD.has(name) && (html || /^(dangerouslySetInnerHTML|srcDoc)$/.test(name))) say(line(a), `«${name}» запрещён${/ction$/.test(name) ? ': форму обрабатывает onSubmit' : name === 'target' ? ': новое окно прототип не откроет' : ''}`)
    if (html && LINKS.has(name)) {
      if (/^(href|xlink:?href)$/i.test(name) && (!v || v.some((x) => x && !x.startsWith('#')))) say(line(a), `Ссылка «${name}» может вести только внутрь страницы, на #место. Переход между экранами: go('Кнопка')`)
      else if (v?.some((x) => x && !/^(#|data:image\/)/.test(x))) say(line(a), `«${name}»: картинку подключите файлом: import фото from './фото.webp'`)
    }
    if (!strict) return
    if (name === 'style') return say(line(a), 'Свой style запрещён. Берите компонент или класс из ui-kit')
    if (html && PAINT.has(name) && !v?.every((x) => /^(none|currentColor|)$/.test(x))) say(line(a), `Свой цвет или шрифт в «${name}» запрещён: только none или currentColor`)
    if (name === 'className') {
      if (!v) return say(line(a), "Класс собран выражением, его не проверить. Пишите строкой или выбором: on ? 'a' : 'b'")
      for (const c of v.flatMap((x) => x.split(/\s+/)).filter(Boolean)) if (!around.kit?.classes.has(c)) say(line(a), `Класса «${c}» нет в ui-kit. Нужного нет: предложите изменение ui-kit`)
    }
  }
  for (const [file, data] of files) {
    const say = (l: number, text: string) => { if (out.length < 60 && !out.some((x) => x.file === file && x.line === l && x.text === text)) out.push({ file, line: l, text }) }
    if (file.endsWith('.css')) { checkCss(data.toString('utf8'), say, files, file); continue }
    if (!isCode(file)) continue
    let ast: Node
    const code = data.toString('utf8')
    try { ast = tree(file, code) } catch (e: any) { say(e.loc?.line ?? 1, `Ошибка в коде: ${String(e.message).replace(/\s*\(\d+:\d+\)/, '')}`); continue }
    const own = declared(ast)
    for (const n of own) if (NEVER.has(n)) say(1, `Переменную нельзя назвать «${n}»: так называется запрещённая функция браузера`)
    const from = (n: Node, src: string, what: string[]) => {
      if (src.startsWith('.')) {
        const hit = resolveIn(files.keys(), file, src)
        if (!hit) say(line(n), `Файла «${src}» в этом кусочке нет`)
        return
      }
      if (!MAY[role].includes(src)) return say(line(n), `Нельзя подключить «${src}». Можно: ${MAY[role].join(', ')} и файлы своей папки`)
      if (src === 'react') return
      const lib = src === KIT ? around.kit : src === APP ? around.app : around.data
      if (!lib) return say(line(n), `Кусочка «${src}» ещё нет: сначала добавьте его через put_piece`)
      for (const w of what) if (!lib.names.has(w)) say(line(n), `В «${src}» нет «${w}»${src === KIT ? '. Список компонентов: get_ui_kit. Нужного нет: предложите изменение ui-kit' : ''}`)
    }
    each(ast, (n, up) => {
      const p = up.at(-1)
      switch (n.type) {
        case 'ImportDeclaration':
          from(n, n.source.value, n.specifiers.flatMap((s: Node) => (s.type === 'ImportSpecifier' ? [s.imported.name ?? s.imported.value] : s.type === 'ImportDefaultSpecifier' && !n.source.value.startsWith('.') && n.source.value !== 'react' ? ['default'] : [])))
          if (n.attributes?.length) say(line(n), 'Параметры у import не поддерживаются')
          break
        case 'ExportNamedDeclaration': case 'ExportAllDeclaration':
          if (n.source) from(n, n.source.value, [])
          break
        case 'ImportExpression': case 'Import': say(line(n), 'Подключение на ходу, import(…), запрещено. Напишите import в начале файла'); break
        case 'MetaProperty': if (n.meta?.name === 'import') say(line(n), 'import.meta запрещён'); break
        case 'TSImportEqualsDeclaration': say(line(n), 'Подключайте файлы обычным import'); break
        case 'Directive': break
        case 'Identifier': {
          if (!isRef(n, up)) break
          if (NEVER.has(n.name)) { say(line(n), `«${n.name}» запрещён: прототип не обращается в сеть и не выполняет текст как код. Данные берите из data`); break }
          if (!GLOBALS.has(n.name) || own.has(n.name)) break
          const safe = !strict || role === APP ? SAFE[n.name] : undefined
          const prop = p && /MemberExpression$/.test(p.type) && p.object === n && !p.computed ? p.property.name : null
          if (safe && prop && safe.has(prop)) break
          if (/^(location|history|open)$/.test(n.name)) say(line(n), `«${n.name}» запрещён. Переход между экранами: go('Кнопка') или back() из свойств экрана`)
          else if (safe) say(line(n), `«${n.name}${prop ? `.${prop}` : ''}» запрещён. Можно: ${[...safe].slice(0, 8).join(', ')} и подобное`)
          else say(line(n), `«${n.name}» в экране запрещён. Нужно поведение браузера: возьмите компонент из ui-kit`)
          break
        }
        case 'MemberExpression': case 'OptionalMemberExpression': {
          const name = n.computed ? (n.property.type === 'StringLiteral' ? n.property.value : null) : n.property.name
          if (name && (MEMBERS.has(name) || NEVER.has(name))) say(line(n), `«.${name}» запрещён`)
          break
        }
        case 'CallExpression': {
          if (n.callee.type === 'Identifier' && n.callee.name === 'go' && around.opens && n.arguments[0]?.type === 'StringLiteral' && !Object.hasOwn(around.opens, n.arguments[0].value)) say(line(n), `Кнопки «${n.arguments[0].value}» нет в opens файла screen.json. Добавьте её и номер экрана`)
          const c = n.callee.property?.name ?? n.callee.name
          if (/^(createElement|cloneElement)$/.test(c ?? '')) say(line(n), `«${c}» запрещён: пишите разметку тегами, иначе её не проверить`)
          break
        }
        case 'StringLiteral': case 'TemplateElement': case 'JSXText': {
          const v = String(n.type === 'TemplateElement' ? n.value.cooked ?? n.value.raw : n.value)
          if (/^(Import|Export)/.test(p?.type ?? '')) break
          if (OUTSIDE.test(v)) say(line(n), 'Внешний адрес запрещён: картинки и шрифты кладите файлом, ссылку пишите без https://')
          if (SECRET.test(v)) say(line(n), 'Похоже на ключ или токен. Уберите его и замените у владельца')
          if (strict && n.type !== 'JSXText' && COLOR.test(v.trim())) say(line(n), `Свой цвет «${v.trim().slice(0, 30)}» запрещён. Берите компонент или класс из ui-kit`)
          break
        }
        case 'JSXSpreadAttribute':
          if (strict && /^[a-z]/.test(up.at(-1)?.name?.name ?? '')) say(line(n), 'Свойства через {...} у обычных тегов запрещены: перечислите их, чтобы было видно стили')
          break
        case 'JSXOpeningElement': {
          const tag = n.name.name ?? ''
          if (TAGS.has(tag)) say(line(n), `Тег <${tag}> запрещён`)
          for (const a of n.attributes) if (a.type === 'JSXAttribute') attr(tag, a, say)
          break
        }
      }
    })
    if (file === 'screen.tsx' && !ast.body.some((x: Node) => x.type === 'ExportDefaultDeclaration')) say(1, 'Нужен export default: сам экран')
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

/** Стили бывают только в ui-kit. Комментарии убираем, но номера строк сохраняем. */
function checkCss(css: string, say: (l: number, t: string) => void, files: Map<string, Buffer>, file: string) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (x) => x.replace(/[^\n]/g, ' '))
  const at = (i: number) => clean.slice(0, i).split('\n').length
  for (const m of clean.matchAll(/@import\b/gi)) say(at(m.index), '@import запрещён: подключите файл стилей в index.tsx')
  for (const m of clean.matchAll(/url\(\s*(["']?)([^"')]*)\1\s*\)/gi)) {
    if (/^(data:(image|font)\/|#)/i.test(m[2])) continue
    if (/^[a-z]+:|^\/\//i.test(m[2])) say(at(m.index), 'Внешний адрес запрещён: положите файл в кусочек')
    else if (!resolveIn(files.keys(), file, m[2])) say(at(m.index), `Файла «${m[2]}» в этом кусочке нет`)
  }
  for (const m of clean.matchAll(/\bimage-set\(|\bexpression\(|\bbehavior\s*:|-moz-binding/gi)) say(at(m.index), `«${m[0]}» запрещён`)
}

/** Что отдаёт общий кусочек: имена, классы и описание компонентов для агента. */
export type Component = { name: string; props: string; about: string; file: string; code: string }
export function describe(files: Map<string, Buffer>): Kit & { components: Component[] } {
  ready()
  const asts = new Map<string, { ast: Node; code: string }>()
  const open = (f: string) => {
    if (!asts.has(f)) { const code = files.get(f)!.toString('utf8'); try { asts.set(f, { ast: tree(f, code), code }) } catch { asts.set(f, { ast: { body: [] }, code }) } }
    return asts.get(f)!
  }
  const names = (f: string | null, seen = new Set<string>()): Set<string> => {
    const out = new Set<string>()
    if (!f || seen.has(f) || !isCode(f)) return out
    seen.add(f)
    for (const n of open(f).ast.body as Node[]) {
      if (n.type === 'ExportDefaultDeclaration') out.add('default')
      if (n.type === 'ExportAllDeclaration') for (const x of names(resolveIn(files.keys(), f, n.source.value), seen)) if (x !== 'default') out.add(x)
      if (n.type !== 'ExportNamedDeclaration') continue
      for (const s of n.specifiers ?? []) out.add(s.exported.name ?? s.exported.value)
      const d = n.declaration
      if (d?.id) out.add(d.id.name)
      for (const v of d?.declarations ?? []) if (v.id.type === 'Identifier') out.add(v.id.name)
    }
    return out
  }
  const classes = new Set<string>()
  for (const [f, data] of files) if (f.endsWith('.css')) for (const m of data.toString('utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, '').matchAll(/\.(-?[a-zA-Z_][\w-]*)(?=[^{}]*\{)/g)) classes.add(m[1])
  const all = names(resolveIn(files.keys(), 'x', './index'))
  const components: Component[] = []
  for (const f of files.keys()) {
    if (!isCode(f)) continue
    const { ast, code } = open(f)
    const types = new Map<string, Node>()
    for (const n of ast.body as Node[]) { const d = n.declaration ?? n; if (/^TS(TypeAlias|Interface)Declaration$/.test(d.type)) types.set(d.id.name, d.typeAnnotation ?? d.body) }
    for (const n of ast.body as Node[]) {
      const d = n.type === 'ExportNamedDeclaration' ? n.declaration : null
      const fn = d?.type === 'FunctionDeclaration' ? d : d?.type === 'VariableDeclaration' && /Function/.test(d.declarations[0].init?.type ?? '') ? { ...d.declarations[0].init, id: d.declarations[0].id } : null
      if (!fn || !/^[A-Z]/.test(fn.id?.name ?? '') || !all.has(fn.id.name)) continue
      const t = fn.params[0]?.typeAnnotation?.typeAnnotation
      const shape = t && (t.type === 'TSTypeReference' ? (types.get(t.typeName.name) ?? t) : t)
      const note = (n.leadingComments ?? []).filter((c: Node) => c.type === 'CommentBlock').at(-1)?.value ?? ''
      components.push({ name: fn.id.name, file: f, props: shape ? code.slice(shape.start, shape.end).replace(/\s+/g, ' ') : '', about: note.split('\n').map((x: string) => x.replace(/^\s*\*+ ?/, '')).join('\n').trim(), code: code.slice(n.start, n.end) })
    }
  }
  return { names: all, classes, components: components.sort((a, b) => a.name.localeCompare(b.name)) }
}
