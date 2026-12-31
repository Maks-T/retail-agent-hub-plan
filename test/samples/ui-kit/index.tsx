import './kit.css'
import React from 'react'

type Kids = { children?: React.ReactNode }
/** Экран целиком: шапка, содержимое, кнопка внизу. */
export function Page({ title, back, foot, children }: Kids & { title: string; back?: () => void; foot?: React.ReactNode }) {
  return <section className="page"><header className="bar">{back && <button className="back" aria-label="Назад" onClick={back}>‹</button>}<h1>{title}</h1></header><div className="body">{children}</div>{foot && <footer className="foot">{foot}</footer>}</section>
}
/** Кнопка. Главная на экране одна. */
export function Button({ kind = 'plain', onClick, children }: Kids & { kind?: 'main' | 'plain'; onClick?: () => void }) {
  return <button className={kind === 'main' ? 'btn main' : 'btn'} onClick={onClick}>{children}</button>
}
/** Строка списка с пометкой справа. */
export function Row({ title, text, tag, onClick }: { title: string; text?: string; tag?: string; onClick?: () => void }) {
  return <button className="line" onClick={onClick}><span className="grow"><b>{title}</b>{text && <small>{text}</small>}</span>{tag && <span className="tag">{tag}</span>}</button>
}
/** Лист поверх экрана. */
export function Sheet({ title, close, children }: Kids & { title: string; close: () => void }) {
  return <div className="veil"><div className="sheet" role="dialog" aria-label={title}><h2>{title}</h2>{children}<button className="btn" onClick={close}>Закрыть</button></div></div>
}
