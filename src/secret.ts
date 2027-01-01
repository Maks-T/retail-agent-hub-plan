import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { AppError } from './types.ts'

/** Ключи провайдеров шифруем. Чем шифровать, записано в настройках сервера: одной базы для чтения мало. */
export class Secret {
  private key: Buffer | null
  constructor(hex: string | undefined) { this.key = hex && /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : null }
  get ready() { return !!this.key }
  private need() { if (!this.key) throw new AppError(409, 'На сервере ещё нет ключа шифрования. Выполните на нём plan update ещё раз: он появится сам'); return this.key }
  close(text: string) {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', this.need(), iv), d = Buffer.concat([c.update(text, 'utf8'), c.final()])
    return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64')
  }
  open(box: string) {
    const b = Buffer.from(box, 'base64'), d = createDecipheriv('aes-256-gcm', this.need(), b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    try { return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8') } catch { throw new AppError(409, 'Ключ провайдера не читается: на сервере сменился ключ шифрования. Введите ключ заново') }
  }
}
