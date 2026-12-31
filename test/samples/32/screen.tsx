import { Page, Row } from 'ui-kit'
import { choose, useOrders } from 'data'

export default function Orders({ state, go }: { state: string; go: (button: string) => void }) {
  const orders = useOrders()
  if (state === 'empty') return <Page title="Заказы"><p>Заказов пока нет</p></Page>
  return <Page title="Заказы">{orders.map((o) => <Row key={o.id} title={`№${o.id}. ${o.item}`} text={o.client} tag={o.status} onClick={() => { choose(o.id); go('Открыть заказ') }} />)}</Page>
}
