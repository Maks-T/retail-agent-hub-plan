import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { AppError, type FileRef } from './types.ts'
import { compress, hasFfmpeg, isVideo, MAX_VIDEO } from './video.ts'

export const MAX_FILE = 50 * 1024 * 1024

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'text/html': 'html', 'application/zip': 'zip', 'application/pdf': 'pdf', 'video/mp4': 'mp4' }

/** Тип определяем по содержимому, а не по словам отправителя. */
function sniff(b: Buffer, name: string): string {
  const s = b.toString('latin1')
  if (s.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'image/webp'
  if (s.startsWith('GIF8')) return 'image/gif'
  if (s.startsWith('PK\x03\x04')) return 'application/zip'
  if (s.startsWith('%PDF-')) return 'application/pdf'
  if (/\.html?$/i.test(name) && /<(!doctype|html|head|body|script|div)/i.test(s)) return 'text/html'
  return 'application/octet-stream'
}

export class Files {
  dir: string
  constructor(hubDir: string) {
    this.dir = join(hubDir, 'files')
    mkdirSync(this.dir, { recursive: true })
  }
  rel(f: { sha: string; mime: string }) {
    return join(f.sha.slice(0, 2), `${f.sha}.${EXT[f.mime] ?? 'bin'}`)
  }
  path(f: { sha: string; mime: string }) {
    return join(this.dir, this.rel(f))
  }

  /** Файл, который собрала сама платформа. */
  store(data: Buffer, name: string, mime: string): FileRef {
    const ref = { sha: createHash('sha256').update(data).digest('hex'), name, mime, size: data.length }
    const to = this.path(ref)
    if (existsSync(to)) return ref
    mkdirSync(join(to, '..'), { recursive: true })
    writeFileSync(`${to}.part`, data)
    renameSync(`${to}.part`, to)
    return ref
  }
  read(f: { sha: string; mime: string }) {
    try { return readFileSync(this.path(f)) } catch { throw new AppError(404, 'Файл есть в списке, но не найден в хранилище') }
  }

  async receive(req: IncomingMessage, rawName: string): Promise<FileRef> {
    const name = rawName.replace(/[\x00-\x1f/\\]/g, '_').trim().slice(0, 200) || 'файл'
    const max = hasFfmpeg() ? MAX_VIDEO : MAX_FILE
    const tooBig = () => new AppError(413, max > MAX_FILE ? 'Файл больше 50 МБ. Видео можно до 300 МБ, мы его сожмём' : 'Файл больше 50 МБ')
    if (Number(req.headers['content-length'] ?? 0) > max) throw tooBig()
    // временные файлы вне папки files, чтобы не попали в GitHub
    const tmpDir = join(this.dir, '..', '.git-ignored-tmp')
    mkdirSync(tmpDir, { recursive: true })
    const tmp = join(tmpDir, randomUUID())
    const hash = createHash('sha256')
    let size = 0
    let video: boolean | undefined
    let start = Buffer.alloc(0)
    const small = `${tmp}.mp4`
    try {
      await pipeline(
        req,
        new Transform({
          transform(chunk, _enc, cb) {
            size += chunk.length
            if (video === undefined) {
              start = Buffer.concat([start, chunk])
              if (start.length >= 12) video = max > MAX_FILE && isVideo(start)
            }
            if (size > (video ? MAX_VIDEO : MAX_FILE)) return cb(tooBig())
            hash.update(chunk)
            cb(null, chunk)
          },
        }),
        createWriteStream(tmp),
      )
      if (!size) throw new AppError(400, 'Файл пустой')
      if (video) {
        // в хранилище попадает только сжатая версия, исходник сразу удаляется
        await compress(tmp, small)
        const h = createHash('sha256')
        for await (const c of createReadStream(small)) h.update(c)
        const bytes = statSync(small).size
        if (bytes > MAX_FILE) throw new AppError(413, 'Даже после сжатия видео больше 50 МБ. Обрежьте его до нужного момента')
        return this.keep(small, { sha: h.digest('hex'), name: `${name.replace(/\.[^.]{1,5}$/, '')}.mp4`, mime: 'video/mp4', size: bytes })
      }
      const fh = await open(tmp)
      const head = Buffer.alloc(1024)
      const { bytesRead } = await fh.read(head, 0, 1024, 0)
      await fh.close()
      const ref = { sha: hash.digest('hex'), name, mime: sniff(head.subarray(0, bytesRead), name), size }
      return this.keep(tmp, ref)
    } finally {
      rmSync(tmp, { force: true })
      rmSync(small, { force: true })
    }
  }
  private keep(tmp: string, ref: FileRef) {
    const to = this.path(ref)
    mkdirSync(join(to, '..'), { recursive: true })
    if (!existsSync(to)) renameSync(tmp, to)
    return ref
  }
}
