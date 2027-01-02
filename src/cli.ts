import { isScreen } from './types.ts'
import { createInterface } from 'node:readline/promises'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Auth } from './auth.ts'
import { backup, clean, dropThreads, summary } from './clean.ts'
import { config, loadUsers } from './config.ts'
import { Core } from './core.ts'
import { openDb } from './db.ts'
import { guide, guideText } from './guide.ts'
import { keepLoad } from './loads.ts'
import { inbox, load } from './load.ts'
import { applyMove, type MoveBlock, readMove } from './move.ts'
import { Files } from './files.ts'
import { dropOld, oldPlan } from './old.ts'
import { readSchemes } from './penpot.ts'
import { schemeDiff, Schemes } from './schemes.ts'
import { readTidy, tidy } from './tidy.ts'
import { FIRST, newPassword, People } from './people.ts'
import { Providers } from './providers.ts'
import { can } from './roles.ts'
import { Secret } from './secret.ts'
import { Pieces } from './pieces.ts'
import { Processes } from './processes.ts'
import { Talks } from './talks.ts'

const [cmd, sub, arg, ...rest] = process.argv.slice(2)
mkdirSync(dirname(config.dbPath), { recursive: true })
const db = openDb(config.dbPath)
const people = new People(db, loadUsers(config.usersFile), config.title, join(config.root, 'config/photos'))
const users = new Map(people.members(FIRST).map((u) => [u.id, u]))
const auth = new Auth(db, people.all)
/** От чьего имени команда пишет в ленту: архитектор, он и запускает её на сервере. */
const boss = () => [...users.values()].find((u) => u.kind === 'architect' && !u.off)!
const print = (id: string, token?: string) => {
  const u = users.get(id)
  if (!u) throw new Error(`Нет участника ${id}. Есть: ${[...users.keys()].join(', ')}`)
  console.log(guideText(`Vistegra Discussion Platform: ${u.name}`, guide(u, config, token)))
}

const password = async (id: string) => {
  const pass = newPassword()
  await auth.setPassword(id, pass)
  print(id)
  console.log(`Логин: ${id}\nПароль: ${pass}\n\nПароль показан один раз. Прежние входы этого человека закрыты.`)
}
const person = (id: string) => {
  const u = users.get(id ?? '')
  if (!u?.human) throw new Error(`Нет такого человека: ${id}`)
  return u
}

try {
  if (cmd === 'password' && sub) await password(sub)
  else if (cmd === 'user' && sub === 'add' && arg) {
    const [name, role] = rest
    if (!name || !role?.trim()) throw new Error('Пример: plan user add anna Анна Дизайнер')
    users.set(arg, people.add(FIRST, { id: arg, name, kind: 'guest', role }).user)
    // прежняя история не показывается новому участнику как непрочитанная
    db.prepare('INSERT OR IGNORE INTO seen SELECT ?, max(id) FROM events HAVING max(id) IS NOT NULL').run(arg)
    await password(arg)
    console.log('\nУчастник обсуждений: читает всё и пишет комментарии, права голоса нет.')
    console.log(`Подключить агента с теми же правами: plan token add agent-${arg}`)
  } else if (cmd === 'user' && sub === 'vote' && arg && ['on', 'off'].includes(rest[0])) {
    const u = people.set(FIRST, person(arg).id, { kind: rest[0] === 'on' ? 'client' : 'guest' })
    console.log(u.canVote ? `${u.name} теперь отмечает «Всё хорошо» и просит вернуть. Кто решает, настраивает архитектор: «Настройки», «Участники и права».` : `${u.name} участвует только в обсуждениях.`)
  } else if (cmd === 'user' && sub === 'off' && arg) {
    const u = person(arg)
    people.set(FIRST, arg, { off: true })
    db.prepare('DELETE FROM passwords WHERE user_id = ?').run(arg)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(arg)
    db.prepare('DELETE FROM push_subs WHERE user_id = ?').run(arg)
    auth.revoke(`agent-${arg}`)
    console.log(`Вход закрыт, агент отключён: ${u.name}. Комментарии остались. Вернуть: «Настройки», «Участники и права», затем plan password ${arg}`)
  } else if (cmd === 'token' && sub === 'add' && arg) {
    const token = auth.addToken(arg)
    print(arg, token)
    console.log('Токен уже вписан в команды выше и показан один раз.')
  } else if ((cmd === 'screen' && sub === 'delete' && arg) || (cmd === 'clean' && sub)) {
    const whole = cmd === 'screen'
    const core = new Core(db, [...users.values()])
    const id = whole ? arg : sub
    if (whole && !isScreen(id)) throw new Error('Удалить можно только экран с номером. Обсуждения общей карточки и UI kit: plan clean')
    const s = summary(core, id)
    console.log(`${whole ? 'УДАЛИТЬ ЭКРАН' : 'ОЧИСТИТЬ ОБСУЖДЕНИЯ'}: №${s.id} «${s.title}»`)
    console.log(`Будет удалено: ${[whole && `редакций ТЗ ${s.editions}`, `комментариев ${s.notes}`, `опросов ${s.polls}`, whole && `замечаний ${s.issues}`, whole && `переходов с экрана ${s.links}`, `черновиков агента ${s.drafts}`].filter(Boolean).join(', ')}`)
    if (!whole) console.log(`Останется: ТЗ, голоса, замечания (${s.issues})${s.decisions ? `. Исчезнет список решений (${s.decisions}), в ТЗ они останутся` : ''}`)
    if (whole && s.links_in) console.log(`Переходов на этот экран: ${s.links_in}. Они останутся с пометкой «Экран не указан»`)
    if (whole && s.accepted) console.log('ВНИМАНИЕ: у экрана есть согласованное ТЗ')
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await new Promise<string>((ok) => { rl.once('close', () => ok('')); rl.question(`Для подтверждения введите номер ${s.id}: `).then(ok, () => ok('')) })
    rl.close()
    if (answer.trim() !== s.id) throw new Error('Отменено, ничего не удалено')
    const copy = backup(core, config.dbPath)
    clean(core, boss(), s.id, whole)
    console.log(`Готово. Копия базы до удаления: ${copy}`)
    console.log(`Вернуть всё, как было до удаления (более поздняя работа пропадёт):\nsystemctl stop plan-app && cat ${copy} > ${config.dbPath} && systemctl start plan-app`)
  } else if (cmd === 'ai' && (sub === 'key' || sub === 'more')) {
    const core = new Core(db, [...users.values()]), x = new Providers(core, new Secret(config.secretKey), config.aiLocal), rl = createInterface({ input: process.stdin, output: process.stdout })
    x.start()
    const key = (await new Promise<string>((ok) => { rl.once('close', () => ok('')); rl.question('Вставьте ключ и нажмите Enter: ').then(ok, () => ok('')) })).trim(); rl.close()
    if (sub === 'more') console.log(`\n${x.putKey(arg ?? 'nararouter', key).title}: сохранён зашифрованным. Закончится лимит у прежнего, ответит этот`)
    else console.log(`\nКлюч сохранён зашифрованным: ${x.setKey(arg ?? 'nararouter', key).join(', ')}. Проверить: «Настройки», «Помощник и провайдеры»`)
  } else if (cmd === 'tidy') {
    const core = new Core(db, [...users.values()]), list = await (await inbox(config.hubDir)).json('inbox/tidy.json')
    if (!list) throw new Error('В репозитории хаба нет inbox/tidy.json')
    const go = sub === 'yes', copy = go ? backup(core, config.dbPath) : '', r = tidy(core, boss(), readTidy(list), console.log, go)
    if (!go) console.log(r.close + r.screens + r.tables ? '\nЭто проверка, ничего не изменилось. Убрать: plan tidy yes' : '\nУбирать нечего')
    else console.log(`\nГотово. Закрыто обсуждений: ${r.close}, удалено экранов: ${r.screens}, таблиц в архиве: ${r.tables}. Закрытые можно открыть снова\nКопия базы до уборки: ${copy}\nВернуть всё, как было (более поздняя работа пропадёт):\nsystemctl stop plan-app && cat ${copy} > ${config.dbPath} && systemctl start plan-app`)
  } else if ((cmd === 'accept' || cmd === 'unaccept') && sub) {
    const off = cmd === 'unaccept', core = new Core(db, [...users.values()]), who = users.get(sub), all = [arg, ...rest].filter(Boolean), go = all.at(-1) === 'yes', ids = [...new Set(go ? all.slice(0, -1) : all)], sample = `plan ${cmd} ${boss().id} 3 6 9а`
    if (!who?.human) throw new Error(`Сначала логин, потом номера: ${sample}\nЛогины: ${[...users.values()].filter((u) => u.human && can(u, 'decide')).map((u) => u.id).join(', ')}`)
    // согласие заказчика ставит только он сам
    if (!can(who, 'decide')) throw new Error(`${who.name} не принимает решения, а отмечает согласие. Это можно только под своим входом`)
    if (!ids.length) throw new Error(`Перечислите номера: ${sample}`)
    const bad: string[] = [], list = new Map<string, number>()
    for (const id of ids) try {
      const e = off ? core.decisions.canUnaccept(who, id) : core.decisions.canAccept(who, id), by = off ? core.decisions.by(e.screen_id, e.n) : null
      if (by && by !== who.id) throw new Error(`№${e.screen_id}: принял не ${who.name}, а ${users.get(by)?.name ?? by}`)
      const yes = core.votes(e.id).filter((v) => v.vote === 'yes' && v.user_id !== who.id).map((v) => users.get(v.user_id)?.name ?? v.user_id), no = core.votes(e.id).filter((v) => v.vote === 'no').map((v) => users.get(v.user_id)?.name ?? v.user_id)
      list.set(e.screen_id, e.id)
      console.log(`  №${e.screen_id} ${core.screenRow(e.screen_id).title}, редакция ${e.n}${e.skip ? ', не делать' : ''}${off ? '' : `. ${yes.length ? `Согласны: ${yes.join(', ')}` : 'СОГЛАСИЯ НЕТ'}${no.length ? `. ПРОТИВ: ${no.join(', ')}` : ''}`}`)
    } catch (e: any) { bad.push(e.message) }
    if (bad.length) throw new Error(`\nНичего не изменилось, мешает:\n${bad.map((x) => `  ${x}`).join('\n')}`)
    if (!go) console.log(`\nЭкранов: ${list.size}, от имени: ${who.name}. Это проверка, ничего не изменилось. ${off ? 'Снять согласование' : 'Принять'}: plan ${cmd} ${who.id} ${[...list.keys()].join(' ')} yes`)
    else {
      const copy = backup(core, config.dbPath)
      core.byCommand = true
      for (const [id, edition] of list) if (off) core.decisions.unaccept(who, id, { why: 'Приняли рано' }); else core.decisions.accept(who, edition)
      console.log(`\n${off ? 'Согласование снято' : 'Принято'} от имени: ${who.name}, экранов: ${list.size}. ТЗ и обсуждения не изменились\nКопия базы до этого: ${copy}`)
    }
  } else if (cmd === 'plan') {
    console.log(new Core(db, [...users.values()]).plan.markdown() || 'План пуст')
  } else if (cmd === 'archive') {
    const core = new Core(db, [...users.values()])
    const who = boss()
    const r = core.plan.update(who, [{ op: 'archive' }], 'Вместо приоритетов теперь блоки', sub !== 'yes')
    console.log(r.changes.join('\n').replaceAll(', «', '\n  «'))
    console.log(sub === 'yes' ? '\nПеренесено. Экраны, ТЗ и обсуждения не изменились. Вернуть: страница «План», «Архив»' : '\nЭто проверка, ничего не изменилось. Перенести: plan archive yes')
  } else if (cmd === 'blocks') {
    const core = new Core(db, [...users.values()])
    const m = readMove(core), sum = (l: MoveBlock[]) => String(l.reduce((a, b) => a + b.hours, 0)).replace('.', ',')
    if (core.plan.project.moved) throw new Error(`Блоки уже перенесены ${core.plan.project.moved.slice(0, 10)}`)
    for (const b of m.blocks) console.log(`${b.n}. ${b.title}: ${String(b.hours).replace('.', ',')} ч, ${b.launch ? `${m.base[b.n].join(' – ')}${b.fresh ? ', с нового дня' : ''}${b.past ? ', срок прошёл: в расчёт не входит, пока не отметите готовность или часы' : ''}` : 'после запуска'}. Экраны: ${b.screens.join(', ') || 'нет'}`)
    console.log(`\nДо запуска ${sum(m.blocks.filter((b) => b.launch))} ч, после запуска ${sum(m.blocks.filter((b) => !b.launch))} ч`)
    console.log(`\nЗависимости:\n${m.needs.map((x) => `  ${x.block} ждёт ${x.wait}: ${x.why}`).join('\n')}`)
    if (m.added.length) console.log(`\nНет в «Спринтах», блок понятен по названию: ${m.added.map((x) => `№${x.id} в ${x.block}`).join(', ')}`)
    console.log(`\nБез блока, распределите сами: ${m.free.length}\n${m.free.map((x) => `  №${x.id} ${x.title}`).join('\n')}`)
    if (m.warnings.length) console.log(`\nПроверьте:\n${m.warnings.map((x) => `  ${x}`).join('\n')}`)
    const old = core.plan.view().stages
    if (sub === 'yes') { const r = applyMove(core, boss(), m); console.log(`\nПеренесено блоков: ${r.blocks}. Прежних приоритетов в архиве: ${r.archived}. ТЗ, голоса и обсуждения не изменились`) }
    else console.log(`\nВ архив уйдут прежние приоритеты: ${old.length}. Это проверка, ничего не записано. Перенести: plan blocks yes`)
  } else if (cmd === 'processes' && sub === 'clean') {
    const core = new Core(db, [...users.values()])
    const p = oldPlan(core, config.hubDir)
    if (!p.sheets.length && !p.notes.length && !p.unpin.length && !p.whole.length) console.log('Старых листов нет, убирать нечего')
    else {
      console.log(`Листов «Как в прототипе»: ${p.sheets.length}${p.sheets.length ? ` (${p.sheets.map((x) => x.process).join(', ')})` : ''}\nКомментариев к их блокам и местам: ${p.notes.length}, ответов: ${p.replies}`)
      if (p.unpin.length) console.log(`Останутся без места на схеме общие темы, замечания и решения: ${p.unpin.length}`)
      if (p.whole.length) console.log(`Останутся у схемы процесса ветки обо всём листе: ${p.whole.length}`)
      if (arg === 'yes') { dropOld(core, boss(), config.hubDir); console.log('\nУбрано. ТЗ, голоса, обсуждения экранов и действующих листов не изменились') }
      else console.log('\nЭто проверка, ничего не изменилось. Убрать: plan processes clean yes')
    }
  } else if (cmd === 'processes' && sub) {
    const { schemes, warnings, skipped } = readSchemes(readFileSync(sub))
    for (const s of schemes) console.log(`${s.id}. ${s.title}: ${s.sheets.map((x) => `«${x.title}» шагов ${x.nodes.filter((n) => n.kind === 'step').length}, стрелок ${x.edges.length}`).join('; ')}`)
    if (skipped) console.log(`\nПропущено листов «Как в прототипе»: ${skipped}`)
    if (warnings.length) console.log(`\nНе понял, проверьте в Penpot:\n${warnings.map((w) => `  ${w}`).join('\n')}`)
    const core = new Core(db, [...users.values()])
    const processes = new Processes(core, new Pieces(core, new Files(config.hubDir)), config.hubDir)
    const lost = new Talks(core, processes).losses(schemes)
    if (lost.length) console.log(`\nЭти ветки потеряют свой блок. Они останутся, привязать их к другому можно на странице «Процессы»:\n${lost.map((x) => `  ${x}`).join('\n')}`)
    for (const s of schemes) { const d = schemeDiff(processes.has(s.id), s).words; if (d.length) console.log(`\n${s.id}, что изменится:\n${d.slice(0, 40).map((x) => `  ${x}`).join('\n')}${d.length > 40 ? `\n  и ещё ${d.length - 40}` : ''}`) }
    if (arg === 'yes') new Schemes(core, processes, new Talks(core, processes)).saveAll(boss(), schemes)
    console.log(arg === 'yes' ? '\nСхемы записаны. Прежние остались в «Версиях» процесса, вернуть можно там' : '\nЭто проверка, ничего не записано. Записать: та же команда и слово yes в конце')
  } else if (cmd === 'talks' && sub) {
    const core = new Core(db, [...users.values()]), talks = new Talks(core, new Processes(core, new Pieces(core, new Files(config.hubDir)), config.hubDir))
    const list = talks.rows(sub), show = (l: typeof list) => l.map((x) => `  ${x.id}  ${x.author}, ${x.where}: ${x.text}${x.replies ? `. Ответов: ${x.replies}` : ''}${x.done ? '. Решена' : ''}`).join('\n')
    const go = rest.at(-1) === 'yes', names = go ? rest.slice(0, -1) : rest
    if (!arg) console.log(list.length ? `Веток: ${list.length}\n${show(list)}\n\nУдалить: plan talks ${sub} remove номера через пробел` : 'Веток нет')
    else if (arg !== 'remove' || !names.length || names.some((x) => !/^\d+$/.test(x))) throw new Error(`Перечислите номера: plan talks ${sub} remove 91 92`)
    else {
      const pick = [...new Set(names.map(Number))].map((n) => { const x = list.find((q) => q.id === n); if (!x) throw new Error(`Ветки ${n} в ${sub} нет. Ничего не удалено`); if (x.keep) throw new Error(`Ветку ${n} эта команда не удаляет: ${x.keep}. Ничего не удалено`); return x })
      console.log(`${go ? 'Удалено' : 'Будет удалено'} веток: ${pick.length}, ответов: ${pick.reduce((a, x) => a + x.replies, 0)}\n${show(pick)}`)
      if (!go) console.log(`\nНичего не изменилось. Удалить: plan talks ${sub} remove ${pick.map((x) => x.id).join(' ')} yes`)
      else {
        const copy = backup(core, config.dbPath)
        dropThreads(core, boss(), pick.map((x) => x.id))
        console.log(`\nКопия базы до удаления: ${copy}\nВернуть всё, как было (более поздняя работа пропадёт):\nsystemctl stop plan-app && cat ${copy} > ${config.dbPath} && systemctl start plan-app`)
      }
    }
  } else if (cmd === 'load') {
    const go = arg === 'yes' || sub === 'yes', lines: string[] = [], keep = (b?: Parameters<typeof keepLoad>[3]) => { if (go && keepLoad(new Core(db, [...users.values()]), boss(), lines, b)) console.log('\nВернуть загрузку: «Настройки», «Загрузка»') }
    try { keep(await load(config, db, auth, (x) => { lines.push(x); console.log(x) }, go)) } catch (e: any) { keep(e.back); throw e }
  } else if (cmd === 'guide' && sub) {
    print(sub)
  } else if (cmd === 'token' && sub === 'list') {
    console.table(auth.tokens())
  } else if (cmd === 'token' && sub === 'revoke' && arg) {
    console.log(`Отозвано токенов: ${auth.revoke(arg)}`)
  } else {
    console.log(`Команды:
  npm run cli -- password <логин>          новый пароль и инструкция: ${[...users.values()].filter((u) => u.human).map((u) => u.id).join(', ')}
  npm run cli -- user add <логин> <Имя> <Роль>   участник обсуждений без права голоса
  npm run cli -- user vote <логин> on|off  сделать заказчиком или только участником обсуждений
  npm run cli -- user off <логин>          закрыть вход, комментарии останутся
  npm run cli -- token add <агент>         новый токен и инструкция: ${[...users.values()].filter((u) => !u.human).map((u) => u.id).join(', ')}
  npm run cli -- guide <участник>          инструкция без пароля и токена
  npm run cli -- plan                      план: приоритеты, сроки, готовность
  npm run cli -- archive                   что уйдёт в архив плана, archive yes: перенести
  npm run cli -- processes <файл.penpot>   схемы процессов из Penpot: проверить, с yes в конце записать
  npm run cli -- blocks                    блоки из «Ведомости» и «Спринтов» в план: показать, с yes перенести
  npm run cli -- processes clean           убрать листы «Как в прототипе» и комментарии на них: показать, с yes убрать
  npm run cli -- load [yes]                показать, чьи предложения и голоса заменит папка inbox; с yes занести в платформу файлы из папки inbox хаба: таблицы, ui-kit.html, кусочки pieces/34/…, ТЗ specs/34.json
  npm run cli -- talks А1                  ветки схемы и прототипа: номер, автор, место; talks А1 remove 91 92: что удалится, с yes удалить
  npm run cli -- accept <логин> 3 6 9а     принять экраны от имени того, кто решает: показать, с yes принять
  npm run cli -- unaccept <логин> 3 6 9а   снять его согласование, экраны снова ждут решения: показать, с yes снять
  npm run cli -- screen delete <номер>     удалить тестовый экран со всем содержимым
  npm run cli -- clean <номер>             очистить обсуждения экрана, ТЗ останется
  npm run cli -- token list                список токенов
  npm run cli -- token revoke <агент|id>   отозвать`)
  }
} catch (e: any) {
  console.error(e.message)
  process.exitCode = 1
}
db.close()
