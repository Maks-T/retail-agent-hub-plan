// Чертёж схемы для cad-blueprint: координаты в пикселях Penpot, ось Y вниз.
const FONT = 'Arial, Helvetica, sans-serif'
const pen = document.createElement('canvas').getContext('2d')
/** Библиотека не переносит текст сама. */
export function wrap(text, size, bold, width) {
  pen.font = `${bold ? 700 : 400} ${size}px ${FONT}`
  const out = []
  for (const part of String(text).split('\n')) {
    let line = ''
    for (const word of part.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (line && pen.measureText(next).width > width) { out.push(line); line = word } else line = next
    }
    out.push(line)
  }
  return out
}
const INK = '#0b1324', SOFT = '#556173'
const CAP = 0.716 // высота прописной буквы к размеру шрифта

export function drawing(CB, sheet) {
  const doc = new CB.CadDocument({ settings: { units: 'mm', scale: '1:1', coordinateSystem: 'screen' } })
  doc.layers.create('Линии', { color: SOFT, lineWeight: 2 })
  doc.layers.create('Блоки', { color: INK, lineWeight: 1.5 })
  doc.layers.create('Текст', { color: INK })
  doc.layers.create('Жирный', { color: INK })
  const list = []
  const write = (lines, x, y, size, o = {}) => lines.forEach((l, i) => l && list.push(CB.text([x, y + size * (0.95 + i * 1.3)], l, { height: size * CAP, anchor: o.mid ? 'bottom-center' : 'bottom-left', layer: o.bold ? 'Жирный' : 'Текст', color: o.color ?? null, id: o.id ?? null })))
  const arrow = (a, b, color) => {
    const n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / n, (b[1] - a[1]) / n], s = 11, w = 5
    list.push(CB.polygon([[b[0] + u[0] * 6, b[1] + u[1] * 6], [b[0] - u[0] * (s - 6) - u[1] * w, b[1] - u[1] * (s - 6) + u[0] * w], [b[0] - u[0] * (s - 6) + u[1] * w, b[1] - u[1] * (s - 6) - u[0] * w]], { layer: 'Линии', color, fill: color }))
  }
  for (const e of sheet.edges) {
    for (const l of e.lines) list.push(CB.polyline(l, { layer: 'Линии', color: e.color }))
    arrow(...e.lines.at(-1).slice(-2), e.color)
    if (e.both) arrow(e.lines[0][1], e.lines[0][0], e.color)
  }
  for (const l of sheet.labels) {
    list.push(CB.rect(l.x, l.y, l.w, l.h, { layer: 'Блоки', color: '#ffffff', fill: '#ffffff' }))
    const lines = wrap(l.text, l.size, l.bold, l.w + 6)
    write(lines, l.x + l.w / 2, l.y + (l.h - lines.length * l.size * 1.3) / 2 + 1, l.size, { mid: true, bold: l.bold, color: l.color })
  }
  for (const c of sheet.chips) {
    list.push(CB.rect(c.x, c.y, c.w, c.h, { layer: 'Блоки', cornerRadius: 8, color: c.stroke, fill: c.fill ?? '#ffffff' }))
    write([c.text], c.x + c.w / 2, c.y + c.h / 2 - 9, 14, { mid: true })
  }
  for (const n of sheet.nodes) {
    const id = n.id, base = { layer: 'Блоки', color: n.stroke ?? INK, fill: n.fill ?? '#ffffff', id }
    if (n.kind === 'if') {
      list.push(CB.polygon([[n.x + n.w / 2, n.y], [n.x + n.w, n.y + n.h / 2], [n.x + n.w / 2, n.y + n.h], [n.x, n.y + n.h / 2]], base))
      const t = wrap(n.title, 15, true, n.w * 0.6)
      write(t, n.x + n.w / 2, n.y + (n.h - t.length * 19.5) / 2, 15, { mid: true, bold: true, id })
      continue
    }
    if (['start', 'end', 'break'].includes(n.kind)) {
      const r = Math.min(n.w, n.h) / 2
      list.push(CB.circle([n.x + r, n.y + r], r - 1, { ...base, lineWeight: n.kind === 'start' ? 2 : 4 }))
      if (n.kind === 'break') write(['!'], n.x + r, n.y + r - 13, 20, { mid: true, bold: true, color: n.stroke, id })
      if (n.title) write(wrap(n.title, 14, false, n.w - 2 * r - 10), n.x + 2 * r + 12, n.y + r - 9, 14, { id })
      continue
    }
    list.push(CB.rect(n.x, n.y, n.w, n.h, { ...base, cornerRadius: 10 }))
    if (n.kind === 'process') { write(wrap(n.title, 14, true, n.w - 12), n.x + n.w / 2, n.y + n.h / 2 - 9, 14, { mid: true, bold: true, id }); continue }
    const top = [n.code, n.tag].filter(Boolean).join(' '), nums = n.screens.length ? `№${n.screens.join(', ')}` : ''
    let y = n.y + 12
    if (top || nums) { write([[top, nums].filter(Boolean).join('   ')], n.x + 14, y, 12, { color: '#0657d6', bold: true, id }); y += 20 }
    const title = wrap(n.title, 16, true, n.w - 28)
    write(title, n.x + 14, y, 16, { bold: true, id })
    y += title.length * 21 + 3
    const room = Math.max(0, Math.floor((n.y + n.h - y - 4) / 16.9))
    const rest = wrap(n.text, 13, false, n.w - 24)
    if (rest.length > room && room) rest[room - 1] += '…'
    write(rest.slice(0, room), n.x + 14, y, 13, { color: SOFT, id })
    n.marks.forEach((m, i) => {
      const cx = n.x + n.w - 6 - i * 32, cy = n.y - 2
      list.push(CB.circle([cx, cy], 14, { layer: 'Блоки', color: '#4d7c0f', fill: '#4d7c0f', id }))
      write([m.split('-')[1]], cx, cy - 7.5, 12, { mid: true, bold: true, color: '#ffffff', id })
    })
  }
  for (const t of sheet.texts) write(wrap(t.text, t.size, t.bold, t.w + 4), t.x, t.y, t.size, { bold: t.bold, color: t.color })
  doc.addSheet('Схема', list)
  return doc
}

/** При этом масштабе мелкий текст блока ещё читается. */
const READ = 0.72
/**
 * Показывает схему. pick получает id блока, moved зовётся при каждом сдвиге и увеличении.
 * Стили библиотеки страница вставить не даёт, поэтому подключаем их листом стилей.
 * Поставить вид библиотека не умеет: меняем её поле view. Версия закреплена, проверка в test/schemes.test.ts.
 */
export function show(CB, el, sheet, pick, moved) {
  const styles = new CSSStyleSheet()
  // политика страницы не пускает <style> из библиотеки: забираем правила по дороге и вешаем сами, без ошибок в консоли
  const make = document.createElement, take = document.importNode, rules = []
  document.createElement = function (t, ...o) { return make.call(this, t === 'style' ? 'template' : t, ...o) }
  document.importNode = function (n, ...o) { for (const x of n.querySelectorAll?.('style') ?? []) { rules.push(x.textContent); x.remove() } return take.call(this, n, ...o) }
  let viewer
  try { viewer = new CB.CadViewer(el, drawing(CB, sheet), { fitMargin: 16, maxZoom: 14 }) } finally { delete document.createElement; delete document.importNode }
  const css = [...el.querySelectorAll('template')].map((s) => s.textContent).concat(rules).join('\n').replace(/@(import|font-face)[^;{]*(\{[^}]*\}|;)/g, '')
  const bold = viewer.result?.layerClasses?.get?.('Жирный')
  styles.replaceSync(`#scheme{${css}${bold ? `.${bold}{font-weight:700}` : ''} [data-id]{cursor:pointer}}`)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, styles]
  const scale = () => viewer.size.width / viewer.view.width
  const set = (v) => { viewer.view = v; viewer.applyView() }
  /** Схема не помещается так, чтобы её прочесть: открываем с начала пути. */
  const open = () => {
    if (scale() >= READ) return
    const s = viewer.size, a = sheet.nodes.find((n) => n.kind === 'start') ?? sheet.nodes[0]
    if (a) set({ x: Math.max(0, a.x - 40), y: Math.max(0, a.y + a.h / 2 - s.height / READ / 2), width: s.width / READ, height: s.height / READ })
  }
  open()
  // при новом размере библиотека держит середину, а нам нужно прежнее место у левого верхнего края
  let size = viewer.size, kept = viewer.view
  viewer.on((e) => {
    if (e.type === 'select' && e.id) return pick(e.id)
    if (e.type !== 'view') return
    if (viewer.size.width !== size.width || viewer.size.height !== size.height) {
      size = viewer.size
      return set({ ...viewer.view, x: kept.x, y: kept.y })
    }
    kept = viewer.view
    moved?.()
  })
  return {
    viewer, scale,
    /** Точка листа на экране и обратно. */
    at: (x, y) => [(x - viewer.view.x) * scale(), (y - viewer.view.y) * scale()],
    from: (px, py) => [Math.round(viewer.view.x + px / scale()), Math.round(viewer.view.y + py / scale())],
    center: (x, y) => set({ ...viewer.view, x: x - viewer.view.width / 2, y: y - viewer.view.height / 2 }),
    close() { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== styles); viewer.destroy() },
  }
}
