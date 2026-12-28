import { randomInt } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { Auth } from './auth.ts'
import { config, loadUsers } from './config.ts'
import { Core } from './core.ts'
import { openDb } from './db.ts'
import { guide, guideText } from './guide.ts'
import { load } from './load.ts'

const [cmd, sub, arg] = process.argv.slice(2)
mkdirSync(dirname(config.dbPath), { recursive: true })
const db = openDb(config.dbPath)
const users = new Map(loadUsers(config.usersFile).map((u) => [u.id, u]))
const auth = new Auth(db, users)
const print = (id: string, token?: string) => {
  const u = users.get(id)
  if (!u) throw new Error(`Нет участника ${id}. Есть: ${[...users.keys()].join(', ')}`)
  console.log(guideText(`Vistegra Discussion Platform: ${u.name}`, guide(u, config, token)))
}

try {
  if (cmd === 'password' && sub) {
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789'
    const pass = Array.from({ length: 16 }, () => abc[randomInt(abc.length)]).join('').replace(/(.{4})(?=.)/g, '$1-')
    await auth.setPassword(sub, pass)
    print(sub)
    console.log(`Логин: ${sub}\nПароль: ${pass}\n\nПароль показан один раз. Прежние входы этого человека закрыты.`)
  } else if (cmd === 'token' && sub === 'add' && arg) {
    const token = auth.addToken(arg)
    print(arg, token)
    console.log('Токен уже вписан в команды выше и показан один раз.')
  } else if (cmd === 'plan') {
    console.log(new Core(db, [...users.values()]).plan.markdown() || 'План пуст')
  } else if (cmd === 'load') {
    await load(config, db, auth)
  } else if (cmd === 'guide' && sub) {
    print(sub)
  } else if (cmd === 'token' && sub === 'list') {
    console.table(auth.tokens())
  } else if (cmd === 'token' && sub === 'revoke' && arg) {
    console.log(`Отозвано токенов: ${auth.revoke(arg)}`)
  } else {
    console.log(`Команды:
  npm run cli -- password <логин>          новый пароль и инструкция: ${[...users.values()].filter((u) => u.human).map((u) => u.id).join(', ')}
  npm run cli -- token add <агент>         новый токен и инструкция: ${[...users.values()].filter((u) => !u.human).map((u) => u.id).join(', ')}
  npm run cli -- guide <участник>          инструкция без пароля и токена
  npm run cli -- plan                      план: приоритеты, сроки, готовность
  npm run cli -- load                      занести в платформу файлы из папки inbox хаба
  npm run cli -- token list                список токенов
  npm run cli -- token revoke <агент|id>   отозвать`)
  }
} catch (e: any) {
  console.error(e.message)
  process.exitCode = 1
}
db.close()
