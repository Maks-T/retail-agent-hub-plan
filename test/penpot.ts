import { createHash } from 'node:crypto'
import { zip } from '../src/zip.ts'

const ROOT = '00000000-0000-0000-0000-000000000000'
/** Маленький файл Penpot с тем же устройством, что у страниц П1–П8. */
export function penpot(pages: Record<string, any[]>) {
  let n = 0
  const files: { name: string; data: Buffer }[] = [{ name: 'files/a.json', data: Buffer.from('{}') }]
  Object.entries(pages).forEach(([name, tops], i) => {
    const dir = `files/a/pages/p${i}`
    const put = (s: any): string => {
      const { kids = [], box: [x, y, w, h] = [0, 0, 0, 0], ...rest } = s
      // номер блока, как в Penpot, не зависит от соседей
      const id = `00000000-0000-0000-0000-${createHash('sha256').update(JSON.stringify([name, s.name, x, y, s.content ?? '', ++n * (kids.length ? 0 : 1)])).digest('hex').slice(0, 12)}`
      const shape = { id, ...rest, selrect: { x, y, width: w, height: h }, shapes: kids.map(put) }
      files.push({ name: `${dir}/${id}.json`, data: Buffer.from(JSON.stringify(shape)) })
      return id
    }
    files.push({ name: `${dir}.json`, data: Buffer.from(JSON.stringify({ id: `p${i}`, name })) })
    files.push({ name: `${dir}/${ROOT}.json`, data: Buffer.from(JSON.stringify({ id: ROOT, type: 'frame', name: 'Root', selrect: { x: 0, y: 0, width: 1, height: 1 }, shapes: tops.map(put) })) })
  })
  return zip(files)
}
const paint = (c: string | null) => (c ? [{ fillColor: c }] : [])
const line = (c: string | null, cap = false) => (c ? [{ strokeColor: c, ...(cap ? { strokeCapEnd: 'triangle-arrow' } : {}) }] : [])
export const txt = (name: string, text: string, x: number, y: number, size = 14, w = 200) => ({ type: 'text', name, box: [x, y, w, 20], content: { type: 'root', children: [{ type: 'paragraph-set', children: [{ type: 'paragraph', children: [{ text, fontSize: String(size), fontWeight: '700', fills: paint('#0b1324') }] }] }] } })
export const step = (name: string, title: string, code: string, screen: string, x: number, y: number) => ({ type: 'frame', name, box: [x, y, 260, 130], fills: paint('#fffbe8'), strokes: line('#d9a400'), kids: [txt('Пояснение', `Что делает ${title}`, x + 14, y + 57), txt('Название', title, x + 14, y + 31, 17), { type: 'frame', name: 'Верх', box: [x + 14, y + 12, 232, 16], kids: [txt('Экран', screen, x + 80, y + 12), txt('Код', code, x + 20, y + 12)] }] })
export const arrow = (d: string, cap = true) => ({ type: 'path', name: 'Стрелка', box: [0, 0, 1, 1], content: d, strokes: line('#556173', cap) })
const mark = (code: string, x: number, y: number) => ({ type: 'frame', name: 'Номер пометки', box: [x, y, 28, 28], fills: paint('#4d7c0f'), kids: [txt('Текст', code, x + 5, y + 6)] })
/** Лист старого прототипа: два шага, непонятая стрелка и пояснение П1-Н1. */
const oldSheet = () => [
  txt('Пояснение', 'Вверху: как в прототипе. Ниже: как будет, решения владельца от 31.12.2026. С заказчиком ещё не согласовано.', 0, 84, 14, 2400),
  { type: 'frame', name: 'Заказ: как в прототипе', box: [0, 160, 2000, 700], kids: [
    txt('Как в прототипе', 'Как в прототипе', 60, 196, 32),
    step('П1.1.1 Резерв', 'Резерв', 'П1.1.1', '№33', 100, 300), step('П1.1.2 Старая отмена', 'Старая отмена', 'П1.1.2', '№41', 600, 300),
    arrow('M360,365L592,365'), arrow('M100,700L200,700'), txt('Н1', 'П1-Н1 Четыре вида заказа', 1200, 300, 14, 400), txt('Текст', 'Продавец путается', 1200, 324, 13, 400)] },
]
/** Процесс с шагами «Заказы», «Выдача и оплата», «Отмена». drop убирает блок, как если бы его удалили в Penpot. */
export const process1 = (drop = '', old = false) => [
  ...(old ? oldSheet() : []),
  { type: 'frame', name: 'Заказ: обозначения', box: [3000, 0, 500, 500], kids: [arrow('M3000,10L3100,10'), arrow('M3000,20L3100,20')] },
  { type: 'frame', name: 'Заказ: как будет', box: [0, 1000, 2000, 600], kids: ([
    txt('Как будет', 'Как будет', 60, 1010, 32),
    step('П1.1.1 Заказы', 'Заказы', 'П1.1.1', '№32', 100, 1100), step('Выдача и оплата', 'Выдача и оплата', 'Меняем', '№34', 600, 1100), step('Отмена', 'Отмена', 'П1.1.1', '№41, 129', 1200, 1100),
    { type: 'frame', name: 'Да?', box: [600, 1400, 260, 130], kids: [{ type: 'path', name: 'Ромб', box: [600, 1400, 260, 130], fills: paint('#eef1f6'), strokes: line('#556173') }, txt('Текст', 'Клиент пришёл?', 640, 1440)] },
    { type: 'frame', name: 'Конец', box: [1600, 1145, 40, 40], strokes: line('#b42318') },
    arrow('M360,1165L592,1165'), arrow('M860,1165L960,1165', false), arrow('M1100,1165L1192,1165'),
    { type: 'frame', name: 'отказался', box: [970, 1154, 120, 22], fills: paint('#ffffff'), kids: [txt('Текст', 'отказался', 980, 1156)] },
    arrow('M1460,1165L1592,1165'), arrow('M730,1392L730,1238'), arrow('M100,1550L200,1550'), mark('И5', 823, 1108)] as any[]).filter((x) => x.name !== drop) },
  { type: 'frame', name: 'Заказ: что меняем и зачем', box: [2100, 1000, 800, 600], kids: [mark('И5', 2139, 1100), txt('Одна выдача', 'Одна выдача и оплата', 2180, 1102), txt('Текст', '№42 входит в №34', 2180, 1128)] },
]
