import { useSyncExternalStore } from 'react'

export type Order = { id: number; client: string; item: string; sum: number; deposit: number; paid: boolean; status: 'Подтверждён' | 'Выдан'; pay?: string }
let orders: Order[] = [
  { id: 101, client: 'Клиент Один', item: 'Дрель', sum: 60, deposit: 100, paid: false, status: 'Подтверждён' },
  { id: 102, client: 'Клиент Два', item: 'Лестница', sum: 40, deposit: 0, paid: true, status: 'Подтверждён' },
]
let current = 101
const watch = new Set<() => void>()
const listen = (f: () => void) => { watch.add(f); return () => { watch.delete(f) } }
export const useOrders = () => useSyncExternalStore(listen, () => orders)
export const useOrder = () => { const list = useOrders(); return list.find((o) => o.id === current)! }
export const choose = (id: number) => { current = id; watch.forEach((f) => f()) }
/** Выдача заказа: меняет его во всех списках. */
export const giveOut = (id: number, pay?: string) => {
  orders = orders.map((o) => (o.id === id ? { ...o, status: 'Выдан', paid: true, pay } : o))
  watch.forEach((f) => f())
}
