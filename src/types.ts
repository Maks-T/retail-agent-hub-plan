import { isScreen } from '../public/refs.js'
import type { Kind, Right } from './roles.ts'

export type User = { id: string; name: string; role: string; human: boolean; canVote: boolean; canDev: boolean; guest?: boolean; ownsShots?: boolean; /** Роль и права в проекте. */ kind?: Kind; rights?: Right[]; /** Вход закрыт, имя в истории остаётся. */ off?: boolean; photo?: boolean }
/** Участник обсуждений: человек без права голоса или его агент (guest). Читает и пишет комментарии, но ничего не решает, и его ответа никто не ждёт. */
export const isGuest = (u: User) => !!u.guest || (u.human && !u.canVote)

/** ТЗ экрана: один и тот же состав у людей и агентов. */
export type Spec = {
  goal: string
  screen: string[]
  rules: string[]
  access: string
  accept: string[]
  ask: string[]
}

export type EditionStatus = 'proposed' | 'accepted' | 'rejected' | 'replaced'
export type DevStatus = 'none' | 'doing' | 'review' | 'done'

export type Edition = {
  id: number
  screen_id: string
  n: number
  status: EditionStatus
  skip: boolean
  phone_sha: string | null
  tablet_sha: string | null
  /** Живая страница UI kit, один файл HTML. У обычных экранов пусто. */
  page_sha: string | null
  /** Кусочек прототипа: архив с кодом экрана. Есть только у экранов с номером, ui-kit, app и data. */
  piece_sha: string | null
  spec: Spec
  /** По какой редакции UI kit нарисованы снимки. */
  kit_n: number | null
  why: string
  author: string
  at: string
  accepted_at: string | null
  reason: string | null
}

export type Vote = { edition_id: number; user_id: string; vote: 'yes' | 'no'; reason: string | null; at: string }
export type FileRef = { sha: string; name: string; mime: string; size: number }
/** Что это за тема: ask вопрос, fix исправить, gap после кнопки action нет экрана. to: куда кнопка ведёт теперь, done: экран уже указан или не нужен. */
export type Mark = { kind: 'ask' | 'fix' | 'gap'; action?: string; link_id?: number | null; to?: string | null; done?: boolean }
/** Место на экране собранного прототипа: доли ширины и высоты страницы. */
export type Place = { build: number; state: string; x: number; y: number; /** Без side: телефон. */ side?: 'tablet' | 'desktop'; /** Область: ширина и высота долями страницы. */ w?: number; h?: number; /** Конец стрелки. */ to?: { x: number; y: number }; /** Что было открыто: название окна, отпечаток кнопок и нажатия, которые к нему привели. */ view?: PlaceView }
export type PlaceView = { layer: string; sign: string; steps: { t: string; n: number }[] }
/** Место на схеме процесса. node: блок, без него точка x, y или весь лист. title: название блока на день комментария. */
export type SchemePlace = { process: string; sheet: string; node: string | null; title: string | null; x: number | null; y: number | null; shape?: Shape }
/** Отметка на схеме сложнее точки. x и y от угла блока node, без него от угла листа: блок сдвинули, отметка едет с ним. */
export type Shape = { kind: 'point' | 'area' | 'arrow'; node: string | null; x: number; y: number; w: number | null; h: number | null; to_node: string | null; to_x: number | null; to_y: number | null }
export type SchemeSpot = SchemePlace & { lost: string | null; like: { node: string; sheet: string; title: string }[]; screens: string[]; /** Готовые координаты листа. */ kind?: Shape['kind']; w?: number; h?: number; to?: { x: number; y: number; title: string | null } }
export type Note = { id: number; place: Place | null; scheme: SchemeSpot | null; /** На какое сообщение ветки отвечает, если не просто продолжает её. */ quote: number | null; mark: Mark | null; spot: Spot | null; screen_id: string; text: string; author: string; at: string; edited_at: string | null; files: FileRef[]; parent_id: number | null; resolved_at: string | null; resolved_by: string | null; issue: string | null; state: string | null; urgent: number | null; doer: string | null; ed_n: number | null; reactions: Record<string, string>; ref: SpecRef | null; decision: Decision | null; shots: ShotsOffer | null; suggest: { suggest: string; state: 'waiting' | 'added' | 'declined'; by?: string } | null }
/** Предложенный снимок: текущий остаётся на месте, пока не решит владелец прототипа. phone и tablet: только те стороны, что меняют; old: что стояло тогда. */
export type ShotsOffer = { phone?: string; tablet?: string; old: { phone: string | null; tablet: string | null }; kit_n: number | null; state: 'waiting' | 'taken' | 'declined'; by?: string; at?: string; n?: number; reason?: string; changed?: boolean }
/** Пункт ТЗ, о котором идёт ветка: текст запоминаем таким, каким его видели. */
/** Место на снимке: доли от ширины и высоты, r отношение сторон. Сама картинка не копируется. */
export type Spot = { side: 'phone' | 'tablet'; sha: string; x: number; y: number; w: number; h: number; r: number }
export type SpecRef = { field: keyof Spec; text: string }
/** Чем кончилась ветка. state считается по судьбе редакции n. */
export type Decision = { text: string; field: keyof Spec; n: number; by: string; at: string; state?: 'waiting' | 'accepted' | 'rejected' }
export type Poll = {
  id: number; screen_id: string; question: string; options: string[]; multi: boolean; author: string; at: string; closed_at: string | null; closed_by: string | null; theme_id: number | null
  votes: { user_id: string; choices: number[]; at: string }[]
}
export type Event = { id: number; at: string; actor: string; kind: string; screen_id: string | null; data: Record<string, unknown> }

export const SPEC_LABELS: Record<keyof Spec, string> = {
  goal: 'Цель',
  screen: 'Что на экране',
  rules: 'Правила',
  access: 'Права и журнал действий',
  accept: 'Приёмка',
  ask: 'Решить',
}
export const KIT = 'ui-kit'
/** Общие кусочки прототипа: оболочка (меню, шапка, вход) и тестовые данные. */
export const APP = 'app'
export const DATA = 'data'
export const SHARED = [KIT, APP, DATA]
/** Экран приложения, а не общая карточка. Во всех списках проверка одна, она же работает в браузере. */
export { isScreen }
/** UI kit хранится как обычная карточка с тем же согласованием, отличаются только подписи полей. */
export const KIT_LABELS: Record<keyof Spec, string> = {
  goal: 'Назначение',
  screen: 'Значения и компоненты',
  rules: 'Правила',
  access: 'Исключения и изменения',
  accept: 'Проверка экрана',
  ask: 'Решить',
}
export const labelsFor = (id: string) => (id === KIT ? KIT_LABELS : SPEC_LABELS)
export const SPEC_KEYS = Object.keys(SPEC_LABELS) as (keyof Spec)[]
/** Этап экрана и доля готовности. Процент никто не вводит: он следует из ТЗ, решения и статуса разработки. */
export const STEPS = { empty: 0, spec: 10, agreed: 25, doing: 50, review: 80, done: 100 } as const
export type Step = keyof typeof STEPS
export const average = (list: { percent: number }[]) => (list.length ? Math.floor(list.reduce((a, s) => a + s.percent, 0) / list.length) : 0)
export const DEV_LABELS: Record<DevStatus, string> = { none: 'Не начато', doing: 'В работе', review: 'На проверке', done: 'Готово' }

export class AppError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
