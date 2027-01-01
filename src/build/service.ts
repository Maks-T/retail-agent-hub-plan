/** Служба сборки: отдельный процесс без сети, базы и токенов. Слушает файл-сокет, принимает архив, отдаёт HTML. */
import { chmodSync, existsSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { zip, unzip } from '../zip.ts'
import { BuildError, bundle, VERSIONS } from './bundle.ts'

export const LIMIT = { files: 5000, bytes: 150 << 20 }
const TIME = Number(process.env.BUILD_TIME ?? 60_000)
const socket = process.env.BUILD_SOCKET ?? '/run/plan-build/build.sock'

const server = createServer(async (req, res) => {
  const json = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  if (req.method === 'GET') return json(200, VERSIONS)
  // esbuild на середине не остановить: выходим, служба запустится заново
  const timer = setTimeout(() => { json(504, { error: `Сборка не уложилась в ${Math.round(TIME / 1000)} с` }); setTimeout(() => process.exit(1), 100) }, TIME)
  try {
    const parts: Buffer[] = []
    let size = 0
    for await (const c of req) { if ((size += c.length) > LIMIT.bytes) return json(413, { error: 'Кусочки вместе больше 150 МБ' }); parts.push(c) }
    const files = unzip(Buffer.concat(parts), LIMIT)
    const job = JSON.parse(files.get('job.json')!.toString('utf8'))
    files.delete('job.json')
    const r = await bundle({ ...job, files })
    if (!res.headersSent) { res.writeHead(200, { 'content-type': 'application/zip' }); res.end(zip([{ name: 'result.json', data: Buffer.from(JSON.stringify({ broken: r.broken, versions: VERSIONS })) }, { name: 'index.html', data: r.html }, ...(r.rules ? [{ name: 'data.js', data: r.rules }] : [])], null)) }
  } catch (e: any) {
    if (!(e instanceof BuildError)) console.error('Сборка:', e.message)
    if (!res.headersSent) json(422, { error: e instanceof BuildError ? e.message : 'Сборщик не справился с кусочками' })
  } finally { clearTimeout(timer) }
})
if (existsSync(socket)) rmSync(socket)
server.listen(socket, () => { chmodSync(socket, 0o600); console.log(`Служба сборки: ${socket}, esbuild ${VERSIONS.esbuild}, React ${VERSIONS.react}`) })
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => { server.close(); process.exit(0) })
