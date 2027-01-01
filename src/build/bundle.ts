import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { build, type Message, type Plugin } from 'esbuild'

/** Склейка кусочков в один HTML. Код кусочков здесь не выполняется, настройки из них не читаются. */
export type Item = { id: string; title: string; accepted: boolean }
export type Job = { build: string; items: Item[]; titles: Record<string, string>; files: Map<string, Buffer> }
export type Broken = { id: string; file: string; line: number; text: string }
export type Made = { html: Buffer; broken: Broken[] ; rules: Buffer | null }

const require = createRequire(import.meta.url)
const version = (p: string) => (JSON.parse(readFileSync(join(dirname(require.resolve(`${p}/package.json`)), 'package.json'), 'utf8')) as { version: string }).version
const SHELL = join(import.meta.dirname, 'shell.tsx')
/** От этого зависит результат: сменилось что-то из списка, и сборка считается другой. */
export const VERSIONS = { esbuild: version('esbuild'), react: version('react'), shell: createHash('sha256').update(readFileSync(SHELL)).update(readFileSync(import.meta.filename)).digest('hex').slice(0, 12) }

const SHARED = ['ui-kit', 'app', 'data']
const EXT = ['', '.tsx', '.ts', '/index.tsx', '/index.ts']
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', woff2: 'font/woff2' }
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'"

function pieces(job: Job, entry: string): Plugin {
  const pick = (id: string, path: string) => EXT.map((e) => `${id}/${path}${e}`).find((f) => job.files.has(f))
  const asset = new Map<string, string>()
  return {
    name: 'pieces',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === 'entry-point') return { path: 'entry', namespace: 'made' }
        if (/^(data:|#)/.test(a.path)) return { path: a.path, external: true }
        // сами библиотеки подключают свои файлы как обычно
        if (a.namespace === 'file') return a.path === SHELL ? { path: SHELL } : undefined
        const lib = (p: string) => ({ path: require.resolve(p) })
        if (a.namespace === 'made') {
          if (a.path === 'shell') return { path: SHELL }
          return { path: a.path.slice(6), namespace: 'piece', sideEffects: true }
        }
        if (a.path === 'react' || a.path === 'react/jsx-runtime') return lib(a.path)
        const card = a.importer.split('/')[0]
        let hit: string | undefined
        if (SHARED.includes(a.path)) hit = pick(a.path, 'index')
        else if (a.path.startsWith('.')) {
          const parts = a.importer.split('/').slice(1, -1)
          for (const x of a.path.split('/')) x === '..' ? parts.pop() : x !== '.' && parts.push(x)
          hit = pick(card, parts.join('/'))
        } else return { errors: [{ text: `Нельзя подключить «${a.path}»` }] }
        if (!hit) return { errors: [{ text: SHARED.includes(a.path) ? `Кусочка «${a.path}» ещё нет` : `Файла «${a.path}» нет` }] }
        const ext = hit.split('.').pop()!.toLowerCase()
        if (!MIME[ext]) return { path: hit, namespace: 'piece', sideEffects: true }
        // одинаковые картинки разных экранов входят в сборку один раз
        const sha = createHash('sha256').update(job.files.get(hit)!).digest('hex')
        asset.set(sha, hit)
        return { path: `${sha}.${ext}`, namespace: 'asset' }
      })
      b.onLoad({ filter: /.*/, namespace: 'made' }, () => ({ contents: entry, loader: 'js' }))
      b.onLoad({ filter: /.*/, namespace: 'piece' }, (a) => ({ contents: job.files.get(a.path)!, loader: a.path.split('.').pop() as 'tsx' }))
      b.onLoad({ filter: /.*/, namespace: 'asset' }, (a) => { const [sha, ext] = a.path.split('.'); return { contents: `data:${MIME[ext]};base64,${job.files.get(asset.get(sha)!)!.toString('base64')}`, loader: 'text' } })
    },
  }
}
/** Картинки и шрифты в стилях подставляем сразу: esbuild не умеет брать адрес из модуля. */
function inlineCss(job: Job) {
  for (const [f, d] of job.files) {
    if (!f.endsWith('.css')) continue
    const dir = f.split('/').slice(0, -1)
    job.files.set(f, Buffer.from(d.toString('utf8').replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (all, _q, to: string) => {
      if (/^(data:|#)/.test(to)) return all
      const parts = [...dir]
      for (const x of to.split('/')) x === '..' ? parts.length > 1 && parts.pop() : x !== '.' && parts.push(x)
      const hit = job.files.get(parts.join('/')), mime = MIME[to.split('.').pop()!.toLowerCase()]
      return hit && mime ? `url(data:${mime};base64,${hit.toString('base64')})` : all
    })))
  }
}

export async function bundle(job: Job): Promise<Made> {
  inlineCss(job)
  const broken = new Map<string, Broken>()
  // сломанный экран не должен ронять остальные: убираем его и собираем ещё раз
  for (let i = 0; i < 20; i++) {
    const code: string[] = ["import { start } from 'shell'"]
    if (job.files.has('app/index.tsx') || job.files.has('app/index.ts')) code.push("import * as app from 'piece:app/index.tsx'".replace('index.tsx', job.files.has('app/index.tsx') ? 'index.tsx' : 'index.ts'))
    else code.push('const app = {}')
    const rows = job.items.filter((x) => !SHARED.includes(x.id)).map((x, n) => {
      const bad = broken.get(x.id)
      if (!bad) code.push(`import V${n} from ${JSON.stringify(`piece:${x.id}/screen.tsx`)}`)
      const c = JSON.parse(job.files.get(`${x.id}/screen.json`)!.toString('utf8')) as { states?: object; opens?: object }
      return `${JSON.stringify(x.id)}: { title: ${JSON.stringify(x.title)}, accepted: ${x.accepted}, states: ${JSON.stringify(c.states ?? {})}, opens: ${JSON.stringify(c.opens ?? {})}, view: ${bad ? `null, broken: ${JSON.stringify(`${bad.file}:${bad.line} ${bad.text}`)}` : `V${n}`} }`
    })
    const data = ['data/index.ts', 'data/index.tsx'].find((f) => job.files.has(f))
    code.push(data ? `import * as data from 'piece:${data}'` : 'const data = {}')
    code.push(`start({ data, build: ${JSON.stringify(job.build)}, app, order: ${JSON.stringify(job.items.filter((x) => !SHARED.includes(x.id)).map((x) => x.id))}, titles: ${JSON.stringify(job.titles)}, screens: {\n${rows.join(',\n')}\n} })`)
    try {
      const r = await build({
        entryPoints: ['entry'], outdir: '/out', bundle: true, write: false, minify: true, format: 'iife', target: ['es2022', 'safari16'], jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"' }, tsconfigRaw: '{}', absWorkingDir: import.meta.dirname, logLevel: 'silent', legalComments: 'none', charset: 'utf8', plugins: [pieces(job, code.join('\n'))],
      })
      const get = (ext: string) => r.outputFiles.find((f) => f.path.endsWith(ext))?.text ?? ''
      return { html: page(get('.js'), get('.css')), broken: [...broken.values()], rules: data ? await rules(job, data) : null }
    } catch (e: any) {
      const errors = (e.errors ?? []) as Message[]
      let found = false
      for (const x of errors) {
        const file = x.location?.file.replace(/^piece:/, '') ?? ''
        const id = file.split('/')[0]
        const bad = { id, file: file.split('/').slice(1).join('/'), line: x.location?.line ?? 1, text: x.text }
        if (!job.items.some((y) => y.id === id)) continue
        if (SHARED.includes(id)) throw new BuildError(`Кусочек «${id}» не собрался: ${bad.file}:${bad.line} ${bad.text}`)
        if (!broken.has(id)) { broken.set(id, bad); found = true }
      }
      if (!found) throw new BuildError(errors[0]?.text ?? String(e.message))
    }
  }
  throw new BuildError('Слишком много экранов с ошибками')
}
/** Те же правила из data отдельным файлом для демо-сервера: без страницы и без React. */
async function rules(job: Job, entry: string): Promise<Buffer | null> {
  const own = pieces(job, `export * from 'piece:${entry}'`)
  const bare: Plugin = { name: 'bare', setup(b) { b.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, () => ({ path: 'react', namespace: 'bare' })); b.onLoad({ filter: /.*/, namespace: 'bare' }, () => ({ contents: 'export const useSyncExternalStore = (_, get) => get(); export const useState = (x) => [x, () => {}]; export const useEffect = () => {}', loader: 'js' })) } }
  try {
    const r = await build({ entryPoints: ['entry'], bundle: true, write: false, minify: false, format: 'cjs', target: 'es2022', tsconfigRaw: '{}', absWorkingDir: import.meta.dirname, logLevel: 'silent', charset: 'utf8', plugins: [bare, own] })
    return Buffer.from(r.outputFiles[0].contents)
  } catch { return null } // данные прототипа завязаны на страницу: демо-сервер останется с прежними
}
export class BuildError extends Error {}

/** На телефоне и планшете полосы прокрутки нет. На компьютере тонкая, без стрелок, не заходит на скруглённые углы окон. */
const BARS = '::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track{background:transparent;margin:24px 0}::-webkit-scrollbar-button,::-webkit-scrollbar-corner{display:none}::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:9px;background:#b6c2d1 content-box}@media(max-width:1200px){*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}}'
function page(js: string, css: string) {
  const code = js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
  const hash = createHash('sha256').update(code).digest('base64')
  // политика внутри файла: скачанный прототип тоже не выходит в сеть
  return Buffer.from(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}; script-src 'sha256-${hash}'"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Прототип</title><style>${BARS}</style><style>${css.replace(/<\/(style)/gi, '<\\/$1')}</style></head><body><div id="root"></div><script>${code}</script></body></html>
`)
}
