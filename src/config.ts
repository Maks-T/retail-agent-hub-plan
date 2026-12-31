import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { User } from './types.ts'

const root = resolve(import.meta.dirname, '..')
const envFile = process.env.PLAN_ENV ?? join(root, '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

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
  usersFile: resolve(root, env.USERS_FILE ?? 'config/users.json'),
}
export type Config = typeof config

export function loadUsers(file: string): User[] {
  const path = existsSync(file) ? file : join(root, 'config/users.example.json')
  return JSON.parse(readFileSync(path, 'utf8')) as User[]
}
