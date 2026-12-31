import { crc32, inflateRawSync } from 'node:zlib'
import { AppError } from './types.ts'

/** ZIP без сжатия: внутри почти одни JPG, сжимать нечего. at: null пишет постоянное время, тогда одинаковые файлы дают одинаковый архив. */
export function zip(files: { name: string; data: Buffer }[], at: Date | null = new Date()): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  const time = at ? (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1) : 0
  const date = at ? ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate() : 33
  let offset = 0
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8')
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x0800, 2) // имена в UTF-8
    common.writeUInt16LE(time, 6)
    common.writeUInt16LE(date, 8)
    common.writeUInt32LE(crc32(f.data), 10)
    common.writeUInt32LE(f.data.length, 14)
    common.writeUInt32LE(f.data.length, 18)
    common.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, name, f.data)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, name)
    offset += 30 + name.length + f.data.length
  }
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, dir, end])
}

/** Читает архив целиком в память. Пределы обязательны: маленький архив может раскрыться в гигабайты. */
export function unzip(b: Buffer, max: { files: number; bytes: number }, want: (name: string) => boolean = () => true): Map<string, Buffer> {
  const bad = (why: string) => new AppError(400, `Архив не читается: ${why}`)
  const need = (at: number, n: number) => { if (at < 0 || at + n > b.length) throw bad('файл повреждён') }
  let end = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break }
  if (end < 0) throw bad('это не ZIP')
  const count = b.readUInt16LE(end + 10)
  let at = b.readUInt32LE(end + 16)
  if (count === 0xffff || at === 0xffffffff) throw bad('ZIP64 не поддерживается')
  if (count > max.files) throw bad(`файлов больше ${max.files}`)
  const out = new Map<string, Buffer>()
  let total = 0
  for (let i = 0; i < count; i++) {
    need(at, 46)
    if (b.readUInt32LE(at) !== 0x02014b50) throw bad('файл повреждён')
    const [flags, method, crc, packed, size, nameLen, extra, note, local] = [b.readUInt16LE(at + 8), b.readUInt16LE(at + 10), b.readUInt32LE(at + 16), b.readUInt32LE(at + 20), b.readUInt32LE(at + 24), b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32), b.readUInt32LE(at + 42)]
    need(at + 46, nameLen)
    const name = b.toString('utf8', at + 46, at + 46 + nameLen)
    at += 46 + nameLen + extra + note
    if (name.endsWith('/') || !want(name)) continue
    if (flags & 1) throw bad('он с паролем')
    if (method !== 0 && method !== 8) throw bad('неизвестное сжатие')
    if ((total += size) > max.bytes) throw bad(`внутри больше ${Math.round(max.bytes / 1048576)} МБ`)
    need(local, 30)
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28)
    need(from, packed)
    const raw = b.subarray(from, from + packed)
    let data: Buffer
    try { data = method ? inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : Buffer.from(raw) } catch { throw bad('файл повреждён') }
    if (data.length !== size || crc32(data) !== crc) throw bad('файл повреждён')
    if (out.has(name)) throw bad(`имя «${name}» повторяется`)
    out.set(name, data)
  }
  return out
}
