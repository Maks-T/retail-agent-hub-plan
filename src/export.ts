import { readFileSync } from 'node:fs'
import type { Core } from './core.ts'
import type { Files } from './files.ts'
import { toCsv } from './tables.ts'
import { specToMarkdown } from './spec.ts'
import { DEV_LABELS, KIT, SHARED, labelsFor } from './types.ts'
import { zip } from './zip.ts'

export type ExportFilter = { priority?: number; group?: string; all?: boolean }
export const fileKey = (id: string) => id.replace(/^\d+/, (n) => n.padStart(3, '0'))
const STATE = { empty: 'нет редакции', proposed: 'ждёт согласования', changing: 'есть новое предложение', accepted: 'согласовано' }

export function collect(core: Core, f: ExportFilter = {}) {
  const all = core.listScreens()
  const list = all.filter((s) => !SHARED.includes(s.id) && (f.priority === undefined || s.priority === f.priority) && (!f.group || s.group === f.group))
  const screens: any[] = []
  const pending: any[] = []
  const view = (s: (typeof all)[number], full: ReturnType<Core['getScreen']>, ed: any) => ({
    id: s.id, title: s.title, group: s.group, priority: s.priority, accepted: !!full.actual, edition: ed.n, accepted_at: ed.accepted_at,
    do_not_build: ed.skip, backlog: s.backlog ? { why: s.backlog.why, back: s.backlog.back } : null, dev: full.actual ? s.dev : 'none', spec_changed: s.spec_changed, new_proposal: s.state === 'changing', kit_n: ed.kit_n, spec: ed.spec, phone_sha: ed.phone_sha, tablet_sha: ed.tablet_sha, links: full.links,
  })
  const k = all.find((s) => s.id === KIT)
  const kFull = k && core.getScreen(KIT)
  const kEd = kFull && (kFull.actual ?? kFull.proposal)
  for (const s of list) {
    const full = core.getScreen(s.id)
    const ed = full.actual ?? (f.all ? full.proposal : null)
    if (!full.actual) pending.push({ id: s.id, title: s.title, priority: s.priority, backlog: !!s.backlog, state: STATE[s.state], has_spec: s.has_spec, questions: s.questions })
    if (!ed) continue
    screens.push(view(s, full, ed))
  }
  return { generated_at: core.now(), only_accepted: !f.all, plan: f.priority === undefined && !f.group ? core.plan.view().stages.map(({ screens, ...s }) => ({ ...s, screens: screens.map((x) => x.id) })) : undefined, ui_kit: k && kFull && kEd ? view(k, kFull, kEd) : null, screens, not_accepted: pending }
}

export function screenMarkdown(s: any) {
  const meta = [`Группа: ${s.group}`, s.priority ? `Приоритет: ${s.priority}` : 'Без приоритета', s.accepted ? `Редакция ${s.edition}, согласована ${s.accepted_at.slice(0, 10)}` : `**НЕ СОГЛАСОВАНО**, редакция ${s.edition}`, s.accepted && s.id !== KIT ? `Разработка: ${DEV_LABELS[s.dev as 'none']}${s.spec_changed ? ', ТЗ изменилось' : ''}` : '']
  const end = (l: any) => (l.screen ? `№${l.screen.id} ${l.screen.title}` : 'экран не указан') + (l.note ? ` (${l.note})` : '')
  const links = s.links?.from.length || s.links?.to.length ? `\n### Связанные экраны\n\n${[...s.links.from.map((l: any) => `- Откуда: ${end(l)}, «${l.action}»`), ...s.links.to.map((l: any) => `- Куда: «${l.action}» → ${end(l)}`)].join('\n')}\n` : ''
  return `## ${s.id === KIT ? '' : `№${s.id}. `}${s.title}\n\n${meta.filter(Boolean).join(' · ')}\n${s.do_not_build ? '\n**Решено не делать.**\n' : ''}${s.backlog ? `\n**В бэклоге, сейчас не разрабатывать.** ${s.backlog.why}\n` : ''}\n${specToMarkdown(s.spec, 3, labelsFor(s.id)) || 'ТЗ ещё не написано, есть только снимки.\n'}${links}`
}

export function toMarkdown(core: Core, f: ExportFilter = {}) {
  const d = collect(core, f)
  const head = `# ТЗ по экранам\n\nСформировано ${d.generated_at.slice(0, 16).replace('T', ' ')} UTC. ${d.only_accepted ? 'Только согласованное.' : 'Включая несогласованное, оно помечено.'}${d.only_accepted && d.ui_kit && !d.ui_kit.accepted ? ' UI kit ещё не согласован: приложен для справки и помечен.' : ''} Экранов: ${d.screens.length}.\n`
  const wait = d.not_accepted.length ? `\n# Не согласовано: ${d.not_accepted.length}\n\n${d.not_accepted.map((x) => `- №${x.id} ${x.title}: ${x.state}${x.has_spec ? '' : ', без ТЗ'}${x.backlog ? ', в бэклоге' : ''}`).join('\n')}\n` : ''
  return `${head}\n${d.plan ? core.plan.markdown() + '\n' : ''}${d.ui_kit ? screenMarkdown(d.ui_kit) + '\n' : ''}${d.screens.map(screenMarkdown).join('\n')}${wait}`
}

export function toZip(core: Core, files: Files, f: ExportFilter = {}) {
  const d = collect(core, f)
  const out: { name: string; data: Buffer }[] = []
  for (const s of [d.ui_kit, ...d.screens] as any[])
    if (s) for (const side of ['phone', 'tablet'] as const) {
      const ref = s[`${side}_sha`] && core.file(s[`${side}_sha`])
      if (!ref) continue
      const name = `images/${fileKey(s.id)}-${side}.${files.path(ref).split('.').pop()}`
      s[`${side}_image`] = name
      out.push({ name, data: readFileSync(files.path(ref)) })
    }
  const tables = f.priority === undefined && !f.group ? core.tables.files().map((t) => ({ name: `tables/${t.title.replace(/[\\/:*?"<>|]/g, '_')}.csv`, data: Buffer.from(toCsv(t.grid)) })) : []
  return zip([...tables, { name: 'spec.md', data: Buffer.from(toMarkdown(core, f)) }, { name: 'spec.json', data: Buffer.from(JSON.stringify(d, null, 2)) }, ...out])
}
