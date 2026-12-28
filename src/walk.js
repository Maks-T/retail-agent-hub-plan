// Доводит открытый прототип до нужного экрана. Работает внутри изолированной страницы прототипа, сам файл прототипа не меняется.
// Шаги приходят в адресе после #walk=, их набор лежит в walk.json.
(() => {
  const m = location.hash.match(/^#walk=([\w%-]+)\.([\w-]+)$/)
  if (!m) return
  let steps
  try { steps = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[2].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))) } catch { return }
  const id = decodeURIComponent(m[1])
  localStorage.setItem('cashierMode', '0')
  if (id !== '68') { localStorage.setItem('iiris_ask_hint', '1'); localStorage.setItem('logo_ai_hint', '1') }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const all = (css, root = document) => [...root.querySelectorAll(css)].filter(seen)
  const top = () => all('[role=dialog]').at(-1)
  const name = (e) => e.innerText?.trim() || e.getAttribute('aria-label') || ''
  const find = {
    nav: (t) => all('nav button').find((b) => b.innerText.includes(t)),
    click: (t) => { const exact = t[0] === '=', x = t.replace(/^=/, ''); return all('button,a,label,summary,[role=button]', top() ?? document).filter((e) => !e.closest('nav')).sort((a, b) => a.innerText.length - b.innerText.length).find((e) => (exact ? name(e) === x : name(e).includes(x) || (e.getAttribute('aria-label') || '').includes(x))) },
    css: (o) => { const l = all(o.css).filter((e) => !o.has || e.innerText.includes(o.has)).filter((e) => !o.is || e.innerText.trim() === o.is); return o.last ? l.at(-1) : l[0] },
    fill: (o) => all(o.at ? `input[placeholder^="${o.at}"]` : 'input', top() ?? document.querySelector('main') ?? document)[0],
    more: (n) => all('button', top() ?? document.body).filter((e) => /Больше|Добавить|\+|увелич/i.test(name(e)))[n],
    item: (t) => all('button,[role=option],li,span', top() ?? document).filter((e) => name(e).startsWith(t)).at(-1),
  }
  const until = async (get) => { for (let i = 0; i < 50; i++) { const e = get(); if (e) return e; await wait(100) } }
  const type = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })) }
  const login = async (who) => {
    dispatchEvent(new Event('auth:logout'))
    const pass = await until(() => all('input[type=password]')[0])
    if (!pass) return false
    await wait(300)
    if (!who) return true
    const i = all('input')
    type(i[0], who); type(i[1], '1234'); await wait(100)
    pass.form ? pass.form.requestSubmit() : find.click('Войти')?.click()
    await until(() => all('nav button')[0]); await wait(600)
    return true
  }
  const bar = document.createElement('div')
  const say = (text, bad) => {
    bar.style.cssText = `position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);max-width:calc(100vw - 24px);box-sizing:border-box;padding:10px 16px;border-radius:12px;font:500 14px/1.4 system-ui,sans-serif;color:#fff;background:${bad ? '#b42318' : '#0f172a'};box-shadow:0 8px 30px rgb(0 0 0/.3);cursor:${bad ? 'pointer' : 'default'};pointer-events:${bad ? 'auto' : 'none'}`
    bar.textContent = text; bar.onclick = () => bar.remove()
    document.documentElement.append(bar)
  }
  const run = async () => {
    say(`Открываю экран №${id}…`)
    await until(() => all('nav button,input[type=password]')[0]); await wait(500)
    for (const [n, [op, arg]] of steps.entries()) {
      let ok = true
      if (op === 'wait') await wait(arg)
      else if (op === 'go') dispatchEvent(new CustomEvent('app-open', { detail: { section: arg } }))
      else if (op === 'login') ok = await login(arg)
      else {
        const e = await until(() => find[op](arg))
        ok = !!e
        if (e && op === 'fill') type(e, arg.text)
        else if (e) { e.scrollIntoView({ block: 'center' }); e.click() }
      }
      if (!ok) { document.documentElement.dataset.walk = 'stop'; return say(`Прототип изменился, дошли до шага ${n + 1} из ${steps.length}: нет «${typeof arg === 'string' ? arg.replace(/^=/, '') : arg.has ?? arg.is ?? arg.at ?? 'нужной кнопки'}». Нажмите, чтобы закрыть.`, true) }
      if (op !== 'wait') await wait(400)
    }
    bar.remove(); document.documentElement.dataset.walk = 'done'
  }
  addEventListener('load', () => run().catch(() => bar.remove()))
})()
