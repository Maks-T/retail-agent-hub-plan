import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { User } from './types.ts'

const root = resolve(import.meta.dirname, '..')
const envFile = process.env.PLAN_ENV ?? join(root, '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)
/** Ключ шифрования лежит в настройках сервера рядом с остальными. Его ещё нет: дописываем сами, один раз. */
if (process.env.PLAN_ENV && existsSync(envFile) && !process.env.SECRET_KEY) try {
  appendFileSync(envFile, `\n# чем зашифрованы ключи провайдеров. Потеряете: ключи введут заново\nSECRET_KEY=${randomBytes(32).toString('hex')}\n`)
  process.loadEnvFile(envFile)
} catch (e: any) { console.error('Не смог записать ключ шифрования:', e.message) }

const env = process.env
export const config = {
  root,
  port: Number(env.PORT ?? 8790),
  host: env.HOST ?? '127.0.0.1',
  publicUrl: (env.PUBLIC_URL ?? 'http://127.0.0.1:8790').replace(/\/$/, ''),
  mcpUrl: env.MCP_URL ?? 'http://127.0.0.1:8791/mcp',
  dbPath: resolve(root, env.DB_PATH ?? 'data/plan.db'),
  hubDir: resolve(root, env.HUB_DIR ?? 'data/hub'),
  gitPush: env.GIT_PUSH === '1',
  /** Файл-сокет службы сборки. Службы нет: платформа работает без сборки. */
  buildSocket: env.BUILD_SOCKET ?? '/run/plan-build/build.sock',
  /** Файл-сокет демо-сервера. Службы нет: прототип хранит данные сам. */
  demoSocket: env.DEMO_SOCKET ?? '/run/plan-demo/demo.sock',
  /** Чем шифруем ключи провайдеров: 64 знака, создаёт установщик. */
  secretKey: env.SECRET_KEY,
  /** Внутренние адреса, которые можно провайдерам, например http://127.0.0.1:11434. Задают только здесь. */
  aiLocal: (env.AI_LOCAL ?? '').split(',').map((x) => x.trim().replace(/\/$/, '')).filter(Boolean),
  /** Название первого проекта, пока его не поменяли в настройках. */
  title: env.PROJECT_TITLE ?? (JSON.parse(readFileSync(join(root, 'config/project.json'), 'utf8')).title as string),
  usersFile: resolve(root, env.USERS_FILE ?? 'config/users.json'),
}
export type Config = typeof config

export function loadUsers(file: string): User[] {
  const path = existsSync(file) ? file : join(root, 'config/users.example.json')
  return JSON.parse(readFileSync(path, 'utf8')) as User[]
}
