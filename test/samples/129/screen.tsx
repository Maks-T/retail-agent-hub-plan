import { Button, Sheet } from 'ui-kit'
import { giveOut, useOrder } from 'data'

export default function Pay({ go, back }: { go: (button: string) => void; back: () => void }) {
  const order = useOrder()
  const pay = (how: string) => { giveOut(order.id, how); go('Готово') }
  return <Sheet title="Способ оплаты" close={back}>{['Наличные', 'Карта'].map((x) => <Button key={x} onClick={() => pay(x)}>{x}</Button>)}</Sheet>
}
