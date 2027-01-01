import { useData } from '../lib/api'
import { useRoute } from '../lib/router'

/** У всех вверху: агент правит прямо сейчас. Нажал и попал к правке. */
export function AgentBanner() {
  const list = useData<any[]>('/fixes').data, { path } = useRoute(), f = list?.find((x) => x.state === 'work' && !x.asks && x.last && Date.now() - Date.parse(x.last.at) < 30 * 60_000)
  if (!f || path.startsWith(`/fix/${f.id}`)) return null
  return <a href={`#/fix/${f.id}`} role="status" className="absolute top-2 left-1/2 z-[45] flex max-w-[calc(100%-24px)] -translate-x-1/2 animate-up items-center gap-2 rounded-xl bg-[#0b1930] px-4 py-2 text-sm text-white no-underline shadow-two"><i className="size-2 shrink-0 animate-pulse rounded-full bg-[#a58bff]" /><span className="truncate">{f.agent} правит {f.screen_id ? `№${f.screen_id}` : f.process}: {(f.last?.title ?? 'работает').toLowerCase()}</span></a>
}
