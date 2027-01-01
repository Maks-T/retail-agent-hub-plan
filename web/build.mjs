// Сборка страниц: node web/build.mjs [папка]. Готовые файлы лежат в репозитории, на сервере сборки нет.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..'), out = resolve(process.argv[2] ?? join(root, 'public/ui'))
mkdirSync(out, { recursive: true })
for (const f of readdirSync(out)) if (/\.(js|css)$/.test(f)) rmSync(join(out, f))
await build({ absWorkingDir: root, entryPoints: { app: 'web/main.tsx' }, bundle: true, splitting: true, format: 'esm', outdir: out, chunkNames: 'part-[hash]', minify: true, target: ['es2022', 'safari16'], jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'none', charset: 'utf8', logLevel: 'warning' })
execFileSync(process.execPath, [join(root, 'node_modules/@tailwindcss/cli/dist/index.mjs'), '-i', 'web/app.css', '-o', join(out, 'app.css'), '--minify'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] })
