import { spawn, spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { AppError } from './types.ts'

export const MAX_VIDEO = 300 * 1024 * 1024
const MINUTES = 10

/** Видео узнаём по содержимому: MP4, MOV, 3GP, WebM, MKV. */
export function isVideo(b: Buffer) {
  if (b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return true
  if (b.toString('latin1', 4, 8) !== 'ftyp') return ['moov', 'mdat', 'wide'].includes(b.toString('latin1', 4, 8))
  return !/^(heic|heix|hevc|mif1|msf1|avif|avis|M4A |M4B )/.test(b.toString('latin1', 8, 12))
}

export const hasFfmpeg = (() => { let ok: boolean | undefined; return () => (ok ??= spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0) })()

/** Та же команда, что в инструкции: длинная сторона до 1280, 30 кадров, H.264. Геометка и прочие данные съёмки убираются. */
const args = (from: string, to: string) => ['-hide_banner', '-nostats', '-nostdin', '-y', '-protocol_whitelist', 'file', '-i', from, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
  '-vf', "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30", '-c:v', 'libx264', '-crf', '28', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-threads', '2',
  '-c:a', 'aac', '-b:a', '64k', '-ac', '1', '-movflags', '+faststart', '-f', 'mp4', to]

let queue: Promise<unknown> = Promise.resolve()
/** Сжимаем по одному и с низким приоритетом: на сервере работают и другие проекты. */
export function compress(from: string, to: string) {
  const job = queue.then(() => run(from, to))
  queue = job.catch(() => {})
  return job
}
function run(from: string, to: string) {
  return new Promise<void>((done, fail) => {
    const p = spawn('nice', ['-n', '15', 'ffmpeg', ...args(from, to)], { stdio: ['ignore', 'ignore', 'pipe'] })
    let log = ''
    let why = ''
    const stop = (t: string) => { why ||= t; p.kill('SIGKILL') }
    const timer = setTimeout(() => stop('Видео сжималось слишком долго. Обрежьте его до нужного момента'), MINUTES * 60_000)
    p.stderr.on('data', (d) => {
      log = (log + d).slice(-8000)
      const m = log.match(/Duration: (\d+):(\d+):/)
      if (m && Number(m[1]) * 60 + Number(m[2]) >= MINUTES) stop(`Видео длиннее ${MINUTES} минут. Обрежьте его до нужного момента`)
    })
    const end = (code: number | null) => {
      clearTimeout(timer)
      if (code === 0 && !why) return done()
      rmSync(to, { force: true })
      if (!why) console.error('ffmpeg:', log.split('\n').filter(Boolean).slice(-3).join(' | '))
      fail(new AppError(400, why || 'Не удалось прочитать видео. Проверьте, что оно открывается, или пришлите в MP4'))
    }
    p.on('error', () => end(-1))
    p.on('close', end)
  })
}
