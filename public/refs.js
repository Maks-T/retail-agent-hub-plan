// Ссылки на экраны в тексте: №118, #118, №4а. Один и тот же разбор в браузере и на сервере.
// «Приоритет №3», «редакция №2» и подобное экраном не считаем.
const RE = /(?<![\p{L}\p{N}_#№&/])(?<!(?:приоритет|редакци|верси|вариант|пункт|шаг|этап|вопрос|ответ|заказ|чек|смен|накладн|опрос|спринт)[а-яё]*\s*)(?:№\s?|#)(\d{1,4}[а-яa]?)(?![\p{L}\p{N}_])/giu
const URL_RE = /https?:\/\/\S+/g
export const screenNo = (x) => x.toLowerCase().replace('a', 'а')
/** Куски текста: строка или { id, text } для ссылки на экран. has: есть ли такой экран. */
export function splitRefs(text, has) {
  const out = []
  let last = 0
  for (const m of text.matchAll(RE)) {
    const id = screenNo(m[1])
    if (!has(id)) continue
    out.push(text.slice(last, m.index), { id, text: m[0] })
    last = m.index + m[0].length
  }
  out.push(text.slice(last))
  return out.filter((x) => x !== '')
}
/** Номера экранов, на которые ссылается текст. */
export const refsIn = (text, has) => [...new Set(splitRefs(text.replace(URL_RE, ' '), has).filter((x) => typeof x !== 'string').map((x) => x.id))]
