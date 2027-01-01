import { AppError, type User } from './types.ts'

/** Роли и права участника проекта. Имён людей здесь нет: кто есть кто, записано в данных проекта. */
export const RIGHTS = { decide: 'Решать и возвращать', fix: 'Быстрые правки', talk: 'Замечания и заявки', plan: 'План и блоки', schemes: 'Схемы процессов', keys: 'Провайдеры и ключи', people: 'Участники' } as const
export type Right = keyof typeof RIGHTS
export const KINDS = { architect: 'Архитектор', manager: 'Менеджер проекта', client: 'Заказчик', guest: 'Участник обсуждений', agent: 'ИИ' } as const
export type Kind = keyof typeof KINDS
export const DEFAULTS: Record<Kind, Right[]> = { architect: Object.keys(RIGHTS) as Right[], manager: ['decide', 'fix', 'talk', 'plan'], client: ['talk'], guest: ['talk'], agent: ['talk'] }
/** Чего агенту не дать никакой галочкой. */
export const CLOSED: Right[] = ['decide', 'keys', 'people']

/** Роль участника из прежнего списка, где были только два признака. */
export const kindOf = (u: Pick<User, 'human' | 'role' | 'canVote' | 'canDev' | 'guest'>): Kind => (!u.human ? 'agent' : !u.canVote ? 'guest' : u.canDev ? (/архит/i.test(u.role) ? 'architect' : 'manager') : 'client')

/** Участник с ролью и правами. Прежние признаки считаются из них: по ним работают остальные модули. */
export function seat(u: User): User {
  const kind = u.kind ?? kindOf(u)
  const base = kind === 'agent' && u.canDev ? (['talk', 'fix', 'plan', 'schemes'] as Right[]) : DEFAULTS[kind]
  const rights = (u.rights ?? base).filter((r) => kind !== 'agent' || !CLOSED.includes(r))
  return { ...u, kind, rights, canVote: u.human && kind !== 'guest' && (kind === 'client' || rights.includes('decide')), canDev: u.rights ? rights.includes('fix') || rights.includes('plan') : u.canDev }
}
export const can = (u: User, r: Right) => (u.rights ?? seat(u).rights!).includes(r)
/** Право проверяет сервер. who: кто это может, подставляется в отказ. */
export function must(u: User, r: Right, who = 'архитектор или менеджер') {
  if (!can(u, r)) throw new AppError(403, `Нужно право «${RIGHTS[r]}»: его даёт архитектор. Обычно это делает ${who}`)
}
export const isBoss = (u: User) => u.human && (u.kind ?? kindOf(u)) === 'architect'
