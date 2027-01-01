// Общее для браузерных проверок: один вход, ошибки страницы, жесты.
import assert from 'node:assert/strict'
import { chromium, type Site } from './pieces.ts'

export const skip = !chromium
export async function browser(s: Site) {
  const b = await chromium.launch(), errors: string[] = []
  const open = async (who: string, w = 1280, path = '/', o: object = {}) => {
    const ctx = await b.newContext({ viewport: { width: w, height: w < 700 ? 844 : 900 }, ...(w < 700 ? { hasTouch: true, isMobile: true } : {}), ...o }), [name, value] = s.heads[who].cookie.split('=')
    await ctx.addCookies([{ name, value, url: s.base }])
    const p = await ctx.newPage()
    p.setDefaultTimeout(6000); p.on('pageerror', (e: Error) => errors.push(e.message)); p.on('console', (m: any) => m.type() === 'error' && !/\b40[0-9]\b|503/.test(m.text()) && errors.push(m.text()))
    await p.goto(`${s.base}/#${path}`); await p.locator('h1').first().waitFor()
    return p
  }
  /** Упало: последний снимок поможет понять, где. */
  const shots = async (dir: string) => { let i = 0; for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${dir}/fail-${i++}.png` }).catch(() => {}) }
  return { b, errors, shots, open, clean: () => assert.deepEqual(errors.splice(0), []) }
}
export const drag = async (p: any, a: number[], c: number[]) => { await p.mouse.move(a[0], a[1]); await p.mouse.down(); await p.mouse.move((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, { steps: 4 }); await p.mouse.move(c[0], c[1], { steps: 4 }); await p.mouse.up() }
export const narrow = async (p: any) => assert.ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${p.url()} шире окна`)
