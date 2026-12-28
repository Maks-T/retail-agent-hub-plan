import { AppError, SPEC_KEYS, SPEC_LABELS, type Spec } from './types.ts'

export const LISTS = new Set<keyof Spec>(['screen', 'rules', 'accept', 'ask'])
export const emptySpec = (): Spec => ({ goal: '', screen: [], rules: [], access: '', accept: [], ask: [] })
export const hasSpec = (s: Spec) => SPEC_KEYS.some((k) => k !== 'ask' && s[k].length > 0)

/** Проверяет и приводит к общему виду только присланные поля. */
export function cleanSpec(input: unknown): Partial<Spec> {
  if (input === undefined || input === null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) throw new AppError(400, 'ТЗ должно быть объектом с полями goal, screen, rules, access, accept, ask')
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!SPEC_KEYS.includes(key as keyof Spec)) throw new AppError(400, `Неизвестное поле ТЗ: ${key}`)
    if (LISTS.has(key as keyof Spec)) {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new AppError(400, `Поле «${SPEC_LABELS[key as keyof Spec]}» должно быть списком строк`)
      const list = value.map((v: string) => v.replace(/\s+/g, ' ').trim()).filter(Boolean)
      if (list.length > 60 || list.some((v) => v.length > 1000)) throw new AppError(400, `«${SPEC_LABELS[key as keyof Spec]}»: не больше 60 пунктов по 1000 знаков`)
      out[key] = [...new Set(list)]
    } else {
      if (typeof value !== 'string') throw new AppError(400, `Поле «${SPEC_LABELS[key as keyof Spec]}» должно быть текстом`)
      if (value.length > 4000) throw new AppError(400, `«${SPEC_LABELS[key as keyof Spec]}»: не больше 4000 знаков`)
      out[key] = value.trim()
    }
  }
  return out as Partial<Spec>
}

export type FieldDiff = { field: keyof Spec; label: string; added: string[]; removed: string[]; moved: boolean }

export function diffSpec(before: Spec, after: Spec): FieldDiff[] {
  const out: FieldDiff[] = []
  for (const field of SPEC_KEYS) {
    const a = ([] as string[]).concat(before[field]).filter(Boolean)
    const b = ([] as string[]).concat(after[field]).filter(Boolean)
    const added = b.filter((x) => !a.includes(x))
    const removed = a.filter((x) => !b.includes(x))
    const moved = !added.length && !removed.length && a.join('\n') !== b.join('\n')
    if (added.length || removed.length || moved) out.push({ field, label: SPEC_LABELS[field], added, removed, moved })
  }
  return out
}

export function specToMarkdown(spec: Spec, level = 3, labels: Record<keyof Spec, string> = SPEC_LABELS): string {
  const h = '#'.repeat(level)
  return SPEC_KEYS.map((k) => {
    const v = spec[k]
    if (!v.length) return ''
    return `${h} ${labels[k]}\n\n${Array.isArray(v) ? v.map((x) => `- ${x}`).join('\n') : v}\n`
  })
    .filter(Boolean)
    .join('\n')
}
