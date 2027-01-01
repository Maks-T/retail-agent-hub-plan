/** Построчная разница двух текстов: что убрано и что добавлено, с соседними строками. */
export type Line = { t: ' ' | '-' | '+'; s: string; n: number | null }
export type Hunk = { from: number; lines: Line[] }
export function diff(a: string, b: string, near = 3): Hunk[] {
  const x = a.split('\n'), y = b.split('\n')
  let p = 0
  while (p < x.length && p < y.length && x[p] === y[p]) p++
  let e = 0
  while (e < x.length - p && e < y.length - p && x[x.length - 1 - e] === y[y.length - 1 - e]) e++
  const m = x.slice(p, x.length - e), n = y.slice(p, y.length - e), mid: Line[] = []
  // большие куски целиком: таблица на миллионы ячеек ни к чему
  if (m.length * n.length > 4_000_000) { m.forEach((s, i) => mid.push({ t: '-', s, n: p + i + 1 })); n.forEach((s, i) => mid.push({ t: '+', s, n: p + i + 1 })) } else {
    const w = n.length + 1, t = new Uint32Array((m.length + 1) * w)
    for (let i = m.length - 1; i >= 0; i--) for (let j = n.length - 1; j >= 0; j--) t[i * w + j] = m[i] === n[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    let i = 0, j = 0
    while (i < m.length || j < n.length) {
      if (i < m.length && j < n.length && m[i] === n[j]) { mid.push({ t: ' ', s: m[i], n: p + j + 1 }); i++; j++ }
      else if (i < m.length && (j === n.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) { mid.push({ t: '-', s: m[i], n: p + i + 1 }); i++ }
      else { mid.push({ t: '+', s: n[j], n: p + j + 1 }); j++ }
    }
  }
  const all: Line[] = [...x.slice(Math.max(0, p - near), p).map((s, k): Line => ({ t: ' ', s, n: Math.max(0, p - near) + k + 1 })), ...mid, ...y.slice(y.length - e, y.length - e + near).map((s, k): Line => ({ t: ' ', s, n: y.length - e + k + 1 }))]
  const out: Hunk[] = []
  let cur: Line[] = [], gap = 0
  const flush = () => { const last = cur.findLastIndex((l) => l.t !== ' '); if (last >= 0) out.push({ from: cur[0].n ?? 1, lines: cur.slice(0, last + 1 + near) }); cur = [] }
  for (const l of all) {
    if (l.t === ' ') { gap++; if (gap > near * 2 && cur.some((q) => q.t !== ' ')) { flush(); cur = [] } } else gap = 0
    cur.push(l)
    if (!cur.some((q) => q.t !== ' ') && cur.length > near) cur.shift()
  }
  flush()
  return out
}
/** Вырезаем ключи, токены и пароли из всего, что прислал агент. */
const SECRETS = [/\b(sk|pk|rk|ghp|gho|ghs|github_pat|xox[abprs]|plan|glpat|AIza|AKIA)[-_A-Za-z0-9]{12,}/g, /\bBearer\s+[\w.~+/=-]{8,}/gi, /\beyJ[\w-]{8,}\.[\w-]{6,}\.[\w-]*/g, /((?:api[_-]?key|token|secret|password|passwd|пароль|ключ|authorization)["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi, /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(-----END [^-]*-----|$)/g, /([a-z]+:\/\/[^\s:/@]+:)[^\s@/]+(?=@)/gi, /(\/fix\/)[\w-]{20,}/g]
export const clean = (t: string) => SECRETS.reduce((s, re) => s.replace(re, (_, pre) => `${typeof pre === 'string' && /[:=/]/.test(pre) ? pre : ''}[скрыто]`), t)
