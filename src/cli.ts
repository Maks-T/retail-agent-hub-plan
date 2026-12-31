import { isScreen } from './types.ts'
import { randomInt } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { Auth } from './auth.ts'
import { backup, clean, dropThreads, summary } from './clean.ts'
import { config, loadUsers } from './config.ts'
import { Core } from './core.ts'
import { openDb } from './db.ts'
import { guide, guideText } from './guide.ts'
import { load } from './load.ts'
import { applyMove, type MoveBlock, readMove } from './move.ts'
import { Files } from './files.ts'
import { dropOld, oldPlan } from './old.ts'
import { readSchemes } from './penpot.ts'
import { Pieces } from './pieces.ts'
import { Processes } from './processes.ts'
import { Talks } from './talks.ts'

const [cmd, sub, arg, ...rest] = process.argv.slice(2)
mkdirSync(dirname(config.dbPath), { recursive: true })
const db = openDb(config.dbPath)
const users = new Map(loadUsers(config.usersFile).map((u) => [u.id, u]))
const auth = new Auth(db, users)
const print = (id: string, token?: string) => {
  const u = users.get(id)
  if (!u) throw new Error(`Нет участника ${id}. Есть: ${[...users.keys()].join(', ')}`)
  console.log(guideText(`Vistegra Discussion Platform: ${u.name}`, guide(u, config, token)))
}

const password = async (id: string) => {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'
  const pass = Array.from({ length: 16 }, () => abc[randomInt(abc.length)]).join('').replace(/(.{4})(?=.)/g, '$1-')
  await auth.setPassword(id, pass)
  print(id)
  console.log(`Логин: ${id}\nПароль: ${pass}\n\nПароль показан один раз. Прежние входы этого человека закрыты.`)
}
const genitive = (n: string) => (/[А-Яа-яЁё]$/.test(n) ? n.replace(/ия$/, 'ии').replace(/([гкхжшщч])а$/, '$1и').replace(/а$/, 'ы').replace(/[ья]$/, (x) => (x === 'ь' ? 'я' : 'и')).replace(/й$/, 'я').replace(/([бвгджзклмнпрстфхцчшщ])$/, '$1а') : n)
const saveUsers = () => {
  const tmp = `${config.usersFile}.new`
  writeFileSync(tmp, `[\n${[...users.values()].map((u) => `  ${JSON.stringify(u)}`).join(',\n')}\n]\n`, { mode: 0o600 })
  renameSync(tmp, config.usersFile)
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
    if (!/^[a-z][a-z0-9]{1,30}$/.test(arg)) throw new Error('Логин: латинские буквы и цифры, например anastasia')
    if (!/^[А-ЯЁа-яёA-Za-z]{2,30}$/.test(name ?? '') || !role?.trim() || role.length > 40) throw new Error('Пример: plan user add anastasia Анастасия Дизайнер')
    if (users.has(arg) || [...users.values()].some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new Error('Такой участник уже есть')
    users.set(arg, { id: arg, name, role: role.trim(), human: true, canVote: false, canDev: false })
    users.set(`agent-${arg}`, { id: `agent-${arg}`, name: `Агент ${genitive(name)}`, role: 'ИИ', human: false, canVote: false, canDev: false, guest: true })
    saveUsers()
    // прежняя история не показывается новому участнику как непрочитанная
    db.prepare('INSERT OR IGNORE INTO seen SELECT ?, max(id) FROM events HAVING max(id) IS NOT NULL').run(arg)
    await password(arg)
    console.log('\nУчастник обсуждений: читает всё и пишет комментарии, права голоса нет.')
    console.log(`Подключить агента с теми же правами: plan token add agent-${arg}`)
  } else if (cmd === 'user' && sub === 'vote' && arg && ['on', 'off'].includes(rest[0])) {
    const u = person(arg)
    u.canVote = rest[0] === 'on'
    // агент получает те же ограничения, что и его человек
    const a = users.get(`agent-${arg}`)
    if (a) a.guest = u.canVote ? undefined : true
    if (![...users.values()].some((x) => x.canVote)) throw new Error('Должен остаться хотя бы один человек с правом голоса')
    saveUsers()
    console.log(u.canVote ? `${u.name} теперь согласует ТЗ: без этого ответа новое ТЗ не примут.` : `${u.name} больше не согласует ТЗ.`)
  } else if (cmd === 'user' && sub === 'off' && arg) {
    const u = person(arg)
    if (u.canVote) throw new Error(`Сначала заберите право голоса: plan user vote ${arg} off`)
    db.prepare('DELETE FROM passwords WHERE user_id = ?').run(arg)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(arg)
    db.prepare('DELETE FROM push_subs WHERE user_id = ?').run(arg)
    auth.revoke(`agent-${arg}`)
    console.log(`Вход закрыт, агент отключён: ${u.name}. Комментарии остались. Вернуть: plan password ${arg}`)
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
    clean(core, users.get('maxim') ?? core.voters()[0], s.id, whole)
    console.log(`Готово. Копия базы до удаления: ${copy}`)
    console.log(`Вернуть всё, как было до удаления (более поздняя работа пропадёт):\nsystemctl stop plan-app && cat ${copy} > ${config.dbPath} && systemctl start plan-app`)
  } else if (cmd === 'plan') {
    console.log(new Core(db, [...users.values()]).plan.markdown() || 'План пуст')
  } else if (cmd === 'archive') {
    const core = new Core(db, [...users.values()])
    const who = [...users.values()].find((u) => u.human && u.canDev)!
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
    if (sub === 'yes') { const r = applyMove(core, [...users.values()].find((u) => u.human && u.canDev)!, m); console.log(`\nПеренесено блоков: ${r.blocks}. Прежних приоритетов в архиве: ${r.archived}. ТЗ, голоса и обсуждения не изменились`) }
    else console.log(`\nВ архив уйдут прежние приоритеты: ${old.length}. Это проверка, ничего не записано. Перенести: plan blocks yes`)
  } else if (cmd === 'processes' && sub === 'clean') {
    const core = new Core(db, [...users.values()])
    const p = oldPlan(core, config.hubDir)
    if (!p.sheets.length && !p.notes.length && !p.unpin.length && !p.whole.length) console.log('Старых листов нет, убирать нечего')
    else {
      console.log(`Листов «Как в прототипе»: ${p.sheets.length}${p.sheets.length ? ` (${p.sheets.map((x) => x.process).join(', ')})` : ''}\nКомментариев к их блокам и местам: ${p.notes.length}, ответов: ${p.replies}`)
      if (p.unpin.length) console.log(`Останутся без места на схеме общие темы, замечания и решения: ${p.unpin.length}`)
      if (p.whole.length) console.log(`Останутся у схемы процесса ветки обо всём листе: ${p.whole.length}`)
      if (arg === 'yes') { dropOld(core, [...users.values()].find((u) => u.human && u.canDev)!, config.hubDir); console.log('\nУбрано. ТЗ, голоса, обсуждения экранов и действующих листов не изменились') }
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
    if (arg === 'yes') processes.save(schemes)
    console.log(arg === 'yes' ? '\nСхемы записаны' : '\nЭто проверка, ничего не записано. Записать: та же команда и слово yes в конце')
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
        dropThreads(core, users.get('maxim') ?? core.voters()[0], pick.map((x) => x.id))
        console.log(`\nКопия базы до удаления: ${copy}\nВернуть всё, как было (более поздняя работа пропадёт):\nsystemctl stop plan-app && cat ${copy} > ${config.dbPath} && systemctl start plan-app`)
      }
    }
  } else if (cmd === 'load') {
    await load(config, db, auth, console.log, arg === 'yes' || sub === 'yes')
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
  npm run cli -- user vote <логин> on|off  дать или забрать право голоса
  npm run cli -- user off <логин>          закрыть вход, комментарии останутся
  npm run cli -- token add <агент>         новый токен и инструкция: ${[...users.values()].filter((u) => !u.human).map((u) => u.id).join(', ')}
  npm run cli -- guide <участник>          инструкция без пароля и токена
  npm run cli -- plan                      план: приоритеты, сроки, готовность
  npm run cli -- archive                   что уйдёт в архив плана, archive yes: перенести
  npm run cli -- processes <файл.penpot>   схемы процессов из Penpot: проверить, с yes в конце записать
  npm run cli -- blocks                    блоки из «Ведомости» и «Спринтов» в план: показать, с yes перенести
  npm run cli -- processes clean           убрать листы «Как в прототипе» и комментарии на них: показать, с yes убрать
  npm run cli -- load [yes]                показать, чьи предложения и голоса заменит папка inbox; с yes занести в платформу файлы из папки inbox хаба: таблицы, ui-kit.html, кусочки pieces/34/…, ТЗ specs/34.json
  npm run cli -- talks П1                  ветки схемы и прототипа: номер, автор, место; talks П1 remove 91 92: что удалится, с yes удалить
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
