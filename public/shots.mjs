#!/usr/bin/env node
// Снимки экрана собранного прототипа по состояниям. Команду целиком отдаёт build_prototype.
// node shots.mjs <ссылка на сборку> <ссылка для отправки> <экран> <состояния через запятую> [--tablet] [--dark]
// Картинки всех карточек сразу: вместо экрана и состояний --covers и список 34:default,38:order
// Нужен Node 22 и Playwright с Chromium: npm i playwright && npx playwright install chromium
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { crc32 } from 'node:zlib'

const args = process.argv.slice(2), on = (f) => args.includes(f)
const covers = on('--covers'), [from, to, ...rest] = args.filter((x) => !x.startsWith('--'))
// --covers 34:default,38:order: по одному снимку на экран, для картинок карточек
const [screen, list] = covers ? [null, rest[0]] : rest
const want = covers ? (list ?? '').split(',').map((x) => x.split(':')) : null
if (!list) { console.error('Нужны: ссылка на сборку, ссылка для отправки, номер экрана, состояния через запятую'); process.exit(1) }
const find = () => { for (const at of [join(process.cwd(), 'x.js'), import.meta.url]) try { return createRequire(at)('playwright') } catch {} console.error('Нет Playwright. Установите: npm i playwright && npx playwright install chromium'); process.exit(1) }
const { chromium } = find()

/** ZIP без сжатия: снимки уже сжаты. */
function zip(files) {
  const parts = [], central = []
  let offset = 0
  for (const f of files) {
    const name = Buffer.from(f.name), c = Buffer.alloc(26), tail = Buffer.alloc(14)
    c.writeUInt16LE(20, 0); c.writeUInt16LE(0x0800, 2); c.writeUInt16LE(33, 8); c.writeUInt32LE(crc32(f.data), 10); c.writeUInt32LE(f.data.length, 14); c.writeUInt32LE(f.data.length, 18); c.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), c, name, f.data)
    tail.writeUInt32LE(offset, 10)
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), c, tail, name)
    offset += 30 + name.length + f.data.length
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, dir, end])
}

const tmp = mkdtempSync(join(tmpdir(), 'shots-'))
let code = 0
try {
  const r = await fetch(from)
  if (!r.ok) throw new Error(`Сборка не скачалась: ${r.status}. Ссылка живёт час, запросите новую`)
  const file = join(tmp, 'index.html')
  writeFileSync(file, Buffer.from(await r.arrayBuffer()))
  const browser = await chromium.launch()
  const out = []
  try {
    for (const [side, width, height] of [['phone', 390, 844], ...(on('--tablet') ? [['tablet', 820, 1180]] : [])]) for (const theme of ['light', ...(on('--dark') ? ['dark'] : [])]) {
      const c = await browser.newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion: 'reduce', deviceScaleFactor: 1.5, offline: true })
      for (const [id, state] of want ?? list.split(',').map((x) => [screen, x])) {
        const page = await c.newPage()
        await page.goto(`${pathToFileURL(file)}#/s/${encodeURIComponent(id)}?state=${state}&theme=${theme}&bare=1`)
        await page.waitForFunction(() => document.getElementById('root')?.childElementCount > 0)
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(150)
        const h = Math.min(3000, await page.evaluate(() => document.documentElement.scrollHeight))
        if (h > height && !covers) await page.setViewportSize({ width, height: h })
        out.push({ name: `${covers ? `${id}/` : ''}${state}.${side}.${theme}.jpg`, data: await page.screenshot({ type: 'jpeg', quality: 80 }) })
        await page.close()
      }
      await c.close()
    }
  } finally { await browser.close() }
  const u = await fetch(to, { method: 'PUT', body: zip(out) })
  const said = await u.json().catch(() => ({}))
  if (!u.ok) throw new Error(said.error ?? `Не отправилось: ${u.status}`)
  console.log(covers ? `Картинок отправлено: ${said.saved}${said.late?.length ? `. Успели измениться: ${said.late.join(', ')}` : ''}` : `Экран №${screen}: снимков отправлено ${said.saved}`)
} catch (e) { console.error(e.message); code = 1 } finally { rmSync(tmp, { recursive: true, force: true }) }
process.exit(code)
