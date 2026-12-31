import type React from 'react'

/** Оболочка: сюда придут вход, меню и шапка. */
export default function App({ children }: { children: React.ReactNode }) {
  return <main>{children}</main>
}
