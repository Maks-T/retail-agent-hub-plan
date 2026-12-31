// Адреса прежних страниц уже разосланы людям и агентам: каждый ведёт на новое место.
const OLD = [
  [/^\/$/, () => '/proto'],
  [/^\/plan$/, () => '/project'],
  [/^\/plan\/(\d+)$/, (m) => `/project/b-${m[1]}`],
  // «Хода работ» больше нет: готовность и доска в «Проекте»
  [/^\/progress$/, () => '/project'],
  [/^\/progress\/board$/, () => '/project/board'],
  [/^\/issues$/, () => '/talk/issues'],
  // карту-схему заменили схемы процессов, экраны открываются карточками
  [/^\/flow\/s-([^/]+)$/, (m) => `/s/${m[1]}`],
  [/^\/flow\/p-([^/]+)$/, (m) => `/screens/i-${m[1]}`],
  [/^\/flow(\/.*)?$/, () => '/screens'],
]
/** Нынешний адрес страницы. Не старый: возвращает его же. */
export const nowAt = (path) => { for (const [re, to] of OLD) { const m = path.match(re); if (m) return to(m) } return path }
/** Страницы, которые есть. Остальное ведёт на главную с пояснением. */
export const PAGES = [/^\/project(\/(graph|board|b-\d+))?$/, /^\/schemes(\/[^/]+){0,2}$/, /^\/screens(\/[if]-[^/]+)?$/, /^\/s\/[^/]+(\/(edit|[a-z]+(-[a-z0-9]+)?))?$/, /^\/new$/, /^\/proto(\/(old|builds|p-[^/]*))?$/, /^\/play(\/.*)?$/, /^\/talk(\/[a-z]+)?$/, /^\/t\/\d+(\/(note|poll)-\d+)?$/, /^\/review$/, /^\/news$/, /^\/tables(\/[a-z0-9-]+)?$/, /^\/settings$/, /^\/guide$/]
export const known = (path) => PAGES.some((re) => re.test(path))
