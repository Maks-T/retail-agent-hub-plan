import { useState } from 'react'
import { Button, Page } from 'ui-kit'
import { choose, giveOut, useOrder } from 'data'
import Confirm from './sheets/Confirm'

type Props = { state: string; go: (button: string) => void; back: () => void }
export default function GiveOut({ state, go, back }: Props) {
  const order = useOrder()
  const [ask, setAsk] = useState(false)
  const paid = state === 'paid' || order.paid
  const deposit = state === 'deposit' ? 100 : order.deposit
  const done = () => { giveOut(order.id); go('Выдать') }
  return (
    <Page title="Выдача заказа" back={back} foot={<Button kind="main" onClick={() => setAsk(true)}>Выдать</Button>}>
      <p>№{order.id}. {order.item}, {order.client}</p>
      <p>{paid ? 'Заказ уже оплачен' : `К оплате ${order.sum} BYN`}</p>
      {deposit > 0 && <p>Депозит {deposit} BYN</p>}
      {!paid && <Button onClick={() => { choose(order.id); go('Способ оплаты') }}>Способ оплаты</Button>}
      {ask && <Confirm close={() => setAsk(false)} done={done} />}
    </Page>
  )
}
