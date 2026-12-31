import { Button, Sheet } from 'ui-kit'

export default function Confirm({ close, done }: { close: () => void; done: () => void }) {
  return <Sheet title="Выдать заказ?" close={close}><Button kind="main" onClick={done}>Да, выдать</Button></Sheet>
}
