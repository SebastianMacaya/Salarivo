import { MoneyRoute } from './finance-route';
import { useState } from 'react';
import {
  addMonths, amountOf, cardStatistics, isCardLine, isCreditCard, loanStatus, ratio, type Card, type Currency, type Movement,
} from '@salarivo/finance';
import { dateLabel, periodLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { Empty, Progress, categoryName, statusLabels, type Item, type Workspace } from './finance-controls';
import { CurrencyChoice } from './finance-ledger';
import { BrandMark, institutionOf, orderedProducts } from './finance-identity';
import { CardFace, CreditLimit, statuses } from './finance-card-face';
import ui from './finance-card.module.css';
import styles from './finance.module.css';
import view from './finance-accounts.module.css';

export { Accounts } from './finance-accounts';

export function Categories({ data, open, save, navigate }: Workspace) {
  const { enabled: hidden } = usePrivacyMode();
  return <div className={styles.grid}>
    <section className="panel">
      <div className="panel-heading"><h2>Tus categorías</h2>
        {!hidden && <button type="button" className="button primary" onClick={() => open({ type: 'category' })}>+ Categoría</button>}</div>
      <p className={styles.hint}>Cada categoría pertenece solo a tu cuenta. Desde Movimientos podés seleccionar varias filas para clasificarlas juntas.</p>
      {data.categories.map(c => <div className={styles.row} key={c.id}>
        <button type="button" className="text-button" onClick={() => navigate('movements', { categoryId: c.id })}>
          <SensitiveValue value={categoryName(data, c.id)} />{c.archived && ' · Archivada'}</button>
        {!hidden && <button type="button" className="button compact" onClick={() => open({ type: 'category', category: c })}>Editar</button>}
      </div>)}
      <button className="text-button" onClick={() => navigate('movements', { status: 'unclassified' })}>Ver sin clasificar →</button>
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Reglas personales</h2>
        {!hidden && data.categories.some(c => !c.archived) && <button className="button secondary" onClick={() => open({ type: 'rule' })}>+ Regla</button>}</div>
      <p className={styles.hint}>Una regla sugiere una categoría para descripciones nuevas. Podés cambiarla en cada operación. Los movimientos anteriores conservan su clasificación.</p>
      {!data.rules.length && <Empty>No hay reglas. Creá una categoría y una regla para sugerirla.</Empty>}
      {data.rules.map(r => <div className={styles.row} key={r.id}>
        <span><SensitiveValue value={r.pattern} /> → <SensitiveValue value={categoryName(data, r.categoryId)} />{r.archived && ' · Pausada'}</span>
        {!hidden && <button type="button" className="button compact" onClick={() => void save({ rules: [{ ...r, archived: !r.archived }] })}>{r.archived ? 'Reactivar' : 'Pausar'}</button>}
      </div>)}
    </section>
  </div>;
}

function dueLabel(item: Item) {
  if (item.due) return (item.overdue ? 'Venció el ' : 'Vence el ') + dateLabel(item.due);
  return item.dueMonth ? 'Vence en ' + periodLabel(item.dueMonth) : 'Vencimiento por confirmar';
}

function PaymentActions({ item, workspace: { open, data } }: { item: Item; workspace: Workspace }) {
  const { enabled: hidden } = usePrivacyMode();
  if (hidden || !item.included || (item.status !== 'pending' && item.status !== 'partial')) return null;
  return <div className={styles.actions}>
    <button className="button primary" onClick={() => open({ type: 'payment', items: [item] })}>
      {item.kind === 'statement' ? 'Registrar pago' : 'Ya lo pagué'}
    </button>
    <button className="button secondary" onClick={() => open({ type: 'reserve', item: data.movements.find(m => m.id === item.id) })}>
      {item.reserved && !item.released ? 'Editar reserva' : 'Reservar dinero'}
    </button>
  </div>;
}

function active(card: Card) {
  return !card.archived && (!card.status || card.status === 'active');
}

function LinkedCard({ card, workspace, currency }: { card: Card; workspace: Workspace; currency: Currency }) {
  const { summary, data, open, navigate } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const primary = data.cards.find(c => c.id === card.additionalOf);
  if (primary) {
    const holder = card.holder || card.label;
    return <>
      <div>Resumen de <strong><SensitiveValue value={primary.label} /></strong>
        <small>Los consumos de la adicional se pagan con la titular.</small></div>
      <div className={styles.actions}>
        {!hidden && active(card) && active(primary) && <>
          <button className="button compact" onClick={() => open({ type: 'entry', kind: 'purchase', cardId: primary.id, holder, currency })}>Agregar consumo</button>
          <button className="button compact" onClick={() => open({ type: 'entry', kind: 'installment', cardId: primary.id, holder, currency })}>+ Cuotas</button>
        </>}
        <button className="text-button" onClick={() => navigate('movements', { cardId: primary.id, currency })}>Ver consumos de la titular</button>
      </div>
    </>;
  }
  const account = summary.accounts.find(a => a.id === card.accountId);
  if (!account) return <Empty>Revisá la cuenta asociada.</Empty>;
  const money = (value: string | null) => value === null ? 'Sin saldo registrado' : <MoneyValue currency={account.currency} value={value} />;
  return <>
    <div>Cuenta asociada · <strong><SensitiveValue value={data.accounts.find(item => item.id === account.id)?.label} /></strong>
      <small>{account.archived ? 'Cuenta archivada' : 'Comparte el saldo de la cuenta.'}</small></div>
    <div className={ui.metrics}>
      <div>Saldo · {account.currency}<strong>{money(account.amount)}</strong></div>
      {account.included && account.available !== null && <div>Disponible<strong>{money(account.available)}</strong></div>}
    </div>
    <div className={styles.actions}>
      {!hidden && active(card) && !account.archived && <button className="button primary" onClick={() =>
        open({ type: 'entry', kind: 'expense', accountId: account.id, currency: account.currency })}>Agregar gasto</button>}
      <button className="text-button" onClick={() => navigate('movements', { accountId: account.id, allPeriods: true })}>Ver movimientos de la cuenta</button>
    </div>
  </>;
}

export function Cards(workspace: Workspace) {
  const { data, summary, open, navigate, period } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const [currency, setCurrency] = useState<Currency>(() => summary.items.find(m => m.cardId && !m.cancelled)?.currency ?? 'ARS');
  const [drag, setDrag] = useState<string>();
  const cards = orderedProducts(data.cards);
  const owners = cards.filter(isCreditCard);
  function canMove(from: number, to: number) {
    return !!cards[from] && !!cards[to] && !!cards[from].favorite === !!cards[to].favorite;
  }
  function move(from: number, to: number) {
    if (workspace.busy || from === to || !canMove(from, to)) return;
    const ordered = [...cards];
    ordered.splice(to, 0, ...ordered.splice(from, 1));
    const changes = ordered.flatMap((card, order) => card.order === order ? [] : [{ ...card, order }]);
    void workspace.save({ cards: changes }, 'Orden de tarjetas guardado');
  }
  const money = (value?: string | null) => value == null ? 'Por confirmar' : <MoneyValue value={value} currency={currency} />;
  const openRow = (m: Movement) => open({ type: 'entry', item: data.movements.find(r => r.id === m.id), kind: m.kind });
  const next = addMonths(period, 1);
  const rows = summary.allItems.filter(m => m.cardId && m.currency === currency && !m.cancelled && !m.historical);
  const detail = (ids: string[], allPeriods = false) => navigate('movements', { ids, currency, allPeriods });
  const group = (label: string, items: Item[]) => !!items.length && <button className={styles.line} onClick={() => detail(items.map(m => m.id), true)}>
    <span>{label}{items.some(m => m.certainty !== 'confirmed') && <small>Con importes por confirmar</small>}</span>
    <strong>{money(amountOf(items))}</strong>
  </button>;
  return <>
    <div className={styles.line}>
      {!!owners.length && <CurrencyChoice value={currency} change={setCurrency} />}
      {!hidden && <div className={styles.actions}>
        <button className="button primary" onClick={() => open({ type: 'card' })}>Agregar tarjeta</button>
        <button className="button secondary" onClick={() => navigate('import')}>Importar resumen</button>
      </div>}
    </div>
    {!data.cards.length && <Empty>Agregá tu tarjeta por alias para registrar consumos, cuotas y resúmenes.</Empty>}
    <div className={styles.grid}>{cards.map((card, index) => {
      const product = <>
        <div draggable={!hidden && !workspace.busy && cards.length > 1}
          onDragStart={event => { event.dataTransfer.setData('text/plain', ''); setDrag(card.id); }}
          onDragEnd={() => setDrag(undefined)}>
          <CardFace card={card} hideLast4={data.settings[0]?.hideLast4} />
        </div>
        {!hidden && <div className={ui.toolbar}>
          <button type="button" aria-label="Favorita" aria-pressed={!!card.favorite} disabled={workspace.busy}
            onClick={() => void workspace.save({ cards: [{ ...card, favorite: !card.favorite }] })}>{card.favorite ? '★' : '☆'}</button>
          {cards.length > 1 && <>
            <button type="button" aria-label="Subir tarjeta" disabled={workspace.busy || !canMove(index, index - 1)}
              onClick={() => move(index, index - 1)}>↑</button>
            <button type="button" aria-label="Bajar tarjeta" disabled={workspace.busy || !canMove(index, index + 1)}
              onClick={() => move(index, index + 1)}>↓</button>
          </>}
          <button type="button" onClick={() => open({ type: 'card', card })}>Editar tarjeta</button>
        </div>}
        {(card.archived || card.hidden || card.sharedLimit || card.status && card.status !== 'active') && <div className={styles.actions}>
          {card.archived && <span className={styles.badge}>Archivada</span>}
          {card.hidden && <span className={styles.badge}>Oculta del inicio</span>}
          {card.sharedLimit && <span className={styles.badge}>Límite compartido</span>}
          {card.status && card.status !== 'active' && <span className={styles.amber}>{statuses[card.status]}</span>}
        </div>}
      </>;
      const actions = {
        onDragOver: (event: React.DragEvent) => { if (drag && canMove(cards.findIndex(c => c.id === drag), index)) event.preventDefault(); },
        onDrop: (event: React.DragEvent) => {
          if (!drag || hidden) return;
          event.preventDefault();
          move(cards.findIndex(c => c.id === drag), index); setDrag(undefined);
        },
      };
      if (!isCreditCard(card)) return <article key={card.id} className={'panel ' + ui.listing} {...actions}>
        {product}<LinkedCard card={card} workspace={workspace} currency={currency} />
      </article>;
      const stats = cardStatistics(summary, card.id, currency);
      const other = currency === 'ARS' ? 'USD' : 'ARS';
      const secondary = cardStatistics(summary, card.id, other);
      const alternate = secondary.statement;
      const bill = stats.statement;
      const historical = bill?.status === 'control';
      const cardRows = rows.filter(m => m.cardId === card.id);
      const otherBills = cardRows.filter(m => m.kind === 'statement' && m.included && m.id !== bill?.id &&
        (m.status === 'pending' || m.status === 'partial')).sort((a, b) => (a.due ?? a.period).localeCompare(b.due ?? b.period));
      const nearest = !bill || historical || bill.status === 'paid' ? otherBills[0] : undefined;
      const lines = cardRows.filter(m => isCardLine(m) && !m.excluded);
      // A confirmed statement owns its lines. Only show purchases outside it
      // as upcoming, using the same cycle and unbilled flags as the engine.
      const upcoming = lines.filter(m => m.included && (m.period === period || !!bill && m.period === next && !m.unbilled));
      const later = lines.filter(m => m.kind === 'installment' && m.period > period);
      const nextInstallments = later.filter(m => m.period === next);
      const purchases = upcoming.filter(m => m.kind === 'purchase' || m.kind === 'installment' && m.installment === 1);
      const earlier = upcoming.filter(m => m.kind === 'installment' && m.installment !== 1);
      const adjustments = upcoming.filter(m => m.kind === 'adjustment' || m.kind === 'refund');
      return <article key={card.id} className={'panel ' + ui.listing} {...actions}>
        {product}
        {(stats.total || secondary.total) && <div className={ui.metrics}>
          {stats.total && <div>Consumos · {currency}<strong>{money(stats.total)}</strong></div>}
          {secondary.total && <div>Consumos · {other}<strong><MoneyValue value={secondary.total} currency={other} /></strong></div>}
        </div>}
        {(card.close && card.close !== bill?.close || card.due && card.due !== bill?.due) && <div className={ui.metrics}>
          {card.close && card.close !== bill?.close && <div>Cierre informado<strong>{dateLabel(card.close)}</strong></div>}
          {card.due && card.due !== bill?.due && <div>Vencimiento informado<strong>{dateLabel(card.due)}</strong></div>}
        </div>}
        {bill && <div className={styles.note}>
          <strong>{historical ? 'Resumen histórico' : bill.status === 'paid' ? 'Resumen pagado' : 'Próximo pago'} · {periodLabel(period)}</strong>
          <strong className={view.amount}>{money(historical || bill.status === 'paid' || bill.amount === null ? bill.amount : bill.remaining)}</strong>
          {bill.certainty !== 'confirmed' && <small>{bill.amount === null && bill.reference ? <>Última referencia · {money(bill.reference)}</> : 'Importe estimado'}</small>}
          {historical ? <small>Sin efecto en tus pagos pendientes.</small> : bill.status !== 'paid' && <>
            <strong className={bill.overdue ? styles.negative : ''}>{dueLabel(bill)}</strong>
            {bill.excluded && <small>Fuera de tu proyección.</small>}
            <div className={styles.line}>Ya pagaste{money(bill.paid)}</div>
            <div className={styles.line}>Reservado{money(bill.reservedRemaining)}</div>
            {bill.amount !== null && <div className={styles.line}>Pendiente{money(bill.remaining)}</div>}
            {bill.status === 'partial' && <small>Total del resumen · {money(bill.amount)}</small>}
            <PaymentActions item={bill} workspace={workspace} />
          </>}
          <small>{bill.close ? 'Cierre · ' + dateLabel(bill.close) : 'Cierre por confirmar'}</small>
          <div className={styles.actions}>
            {!hidden && <button className="text-button" onClick={() => openRow(bill)}>Editar resumen y fechas</button>}
            <button className="text-button" onClick={() => detail([bill.id])}>Ver pagos</button>
          </div>
        </div>}
        {!bill && <Empty>Todavía no cargaste el resumen de {periodLabel(period)} en {currency}.</Empty>}
        {nearest && <div className={styles.note}>
          <strong>Pendiente de {periodLabel(nearest.period)} · {money(nearest.amount === null ? null : nearest.remaining)}</strong>
          <small>{dueLabel(nearest)}{nearest.certainty === 'estimated' && ' · Estimado'}</small>
          <div className={styles.line}>Reservado{money(nearest.reservedRemaining)}</div>
          <PaymentActions item={nearest} workspace={workspace} />
        </div>}
        {alternate && alternate.included && (alternate.status === 'pending' || alternate.status === 'partial') &&
          <button className={styles.line} onClick={() => setCurrency(other)}>
            <span>Pendiente · {other}<small>{dueLabel(alternate)}{alternate.certainty === 'estimated' && ' · Estimado'}</small></span>
            <strong>{alternate.amount === null ? 'Por confirmar' : <MoneyValue value={alternate.remaining} currency={other} />} →</strong>
          </button>}
        {!!otherBills.length && <button className="text-button" onClick={() => navigate('commitments', { ids: otherBills.map(m => m.id) })}>
          Ver resúmenes pendientes de otros períodos ({otherBills.length})
        </button>}
        <div className={styles.actions}>
          {!hidden && active(card) && <>
            <button className="button compact" onClick={() => open({ type: 'entry', kind: 'purchase', cardId: card.id, currency })}>Agregar consumo</button>
            <button className="button compact" onClick={() => open({ type: 'entry', kind: 'installment', cardId: card.id, currency })}>+ Cuotas</button>
          </>}
          {!hidden && !bill && !card.archived && <button className="button compact" onClick={() => open({ type: 'entry', kind: 'statement', cardId: card.id, currency })}>Cargar resumen</button>}
          <button className="text-button" onClick={() => navigate('movements', { cardId: card.id, currency })}>Ver consumos</button>
        </div>
        {!!upcoming.length && <div className={view.section}>
          <h3>Consumos del próximo resumen</h3>
          {group('Compras nuevas', purchases)}
          {group('Cuotas anteriores', earlier)}
          {group('Cargos y reintegros', adjustments)}
          {[purchases, earlier, adjustments].filter(g => g.length).length > 1 && group('Total sin liquidar', upcoming)}
          <small>El banco todavía puede ajustar este total. Las compras con tarjeta no debitan el saldo de tus cuentas.</small>
        </div>}
        {!!later.length && <div className={view.section}>
          <h3>Cuotas futuras</h3>
          {group('Desde ' + periodLabel(next), later)}
          {nextInstallments.length < later.length && group('De ese total, en ' + periodLabel(next), nextInstallments)}
          <small>Incluyen las del próximo período. No las sumes al pago actual.</small>
          <button className="text-button" onClick={() => detail(later.map(m => m.id), true)}>Ver cuotas</button>
        </div>}
        <CreditLimit card={card} confirmed={currency === card.limitCurrency ? stats.total : secondary.total} />
        {!!stats.items.length && <details className={styles.extra}>
          <summary>Detalle de {periodLabel(period)}{stats.partial && ' · Para revisar'}</summary>
          {bill && <MoneyRoute data={data} record={bill} variant="inline"/>}
          {bill && <small>{bill.reconciled ? 'Revisado con el resumen' : 'Falta revisar el resumen'}</small>}
          {bill?.billed && <div className={styles.line}>Total liquidado{money(bill.billed)}</div>}
          {stats.observed && <div className={styles.line}>Consumos según el resumen{money(stats.observed)}</div>}
          {stats.billed && <div className={styles.line}>Consumos netos identificados{money(stats.billed)}</div>}
          {stats.gap !== null && <div className={styles.line}>Diferencia de consumos{money(stats.gap)}</div>}
          <small>Comparamos compras y cuotas menos reintegros. Los cargos y los movimientos sin liquidar quedan fuera de ese control.</small>
          {stats.total && <div className={styles.line}>Gasto total identificado{money(stats.total)}</div>}
          {stats.unbilled && <div className={styles.line}>Del total, sin liquidar{money(stats.unbilled)}</div>}
          {stats.purchases && <div className={styles.line}>Compras nuevas{money(stats.purchases)}</div>}
          {stats.refunds && <div className={styles.line}>Reintegros{money(stats.refunds)}</div>}
          {!!stats.installments.length && <div className={styles.line}>Cuotas del período{money(stats.installmentAmount)}</div>}
          {stats.adjustments && <div className={styles.line}>Impuestos, cargos y ajustes{money(stats.adjustments)}</div>}
          <small>El consumo y el importe a pagar pueden diferir. Las cuotas y los consumos dentro del resumen no vuelven a descontarse.</small>
          {stats.installments.map(m => <button className={styles.listButton} key={m.id} onClick={() => detail([m.id])}>
            <span><SensitiveValue value={m.label} /> · {m.installment}/{m.total}
              <small>{m.certainty === 'confirmed' ? 'Confirmada' : 'Estimada'} · Termina {periodLabel(addMonths(period, m.total! - m.installment!))}</small></span>
            {money(m.amount)}</button>)}
          {(['merchants', 'holders'] as const).map(group => !!stats[group].length && <details className={styles.extra} key={group}>
            <summary>{group === 'merchants' ? 'Por comercio' : 'Por titular o adicional'}</summary>
            {stats[group].map(g => <button className={styles.listButton} key={g.label ?? ''} onClick={() => detail(g.ids)}>
              <SensitiveValue value={g.label} missing="Sin identificar" />{money(g.amount)}</button>)}
          </details>)}
        </details>}
      </article>;
    })}</div>
    {owners.length > 1 && rows.some(m => m.kind === 'installment' && m.period >= period) && <section className="panel">
      <div className="panel-heading"><h2>Cuotas de todas tus tarjetas · {currency}</h2></div>
      {group('Cuotas del período', rows.filter(m => m.kind === 'installment' && m.period === period))}
      {group('Cuotas futuras', rows.filter(m => m.kind === 'installment' && m.period > period))}
      {group('De ese total, en ' + periodLabel(next), rows.filter(m => m.kind === 'installment' && m.period === next))}
      <button className="text-button" onClick={() => navigate('plan')}>Ver proyecciones</button>
    </section>}
  </>;
}

export function Loans(workspace: Workspace) {
  const { data, summary, open, navigate } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  return <>
    {!hidden && <div className={styles.actions}><button className="button primary" onClick={() => open({ type: 'loan' })}>Agregar préstamo</button></div>}
    {!data.loans.length && <Empty>Agregá un préstamo tradicional, variable o UVA. Podés cargar solo las cuotas y fechas que conozcas.</Empty>}
    <div className={styles.grid}>{data.loans.map(loan => {
      const status = loanStatus(data, loan, summary.asOf);
      const rows = summary.allItems.filter(m => m.loanId === loan.id && !m.cancelled);
      const installments = rows.filter(m => m.kind === 'loan').sort((a,b) => a.installment! - b.installment!);
      const payoff = rows.find(m => m.kind === 'payoff');
      const money = (value?: string | null) => <MoneyValue currency={loan.currency} value={value} />;
      const edit = (m: Movement) => open({ type: 'entry', item: data.movements.find(item => item.id === m.id), kind: m.kind });
      const detail = (m: Movement) => navigate('movements', { ids: [m.id] }, m.period);
      const next = installments.find(m => m.id === status.next?.id);
      const lastPaid = installments.filter(m => m.status === 'paid').at(-1)?.amount ?? loan.lastPaid;
      const planned = payoff && !payoff.excluded && !status.closed;
      return <article className="panel" key={loan.id}>
        <div className="panel-heading">
          <div className={ui.issuerTitle}>
            <BrandMark entity={loan} size={40} />
            <h2><SensitiveValue value={loan.label} /> · {loan.type === 'uva' ? 'UVA' : loan.type === 'fixed' ? 'Tradicional' : 'Variable'}</h2>
          </div>
          <span className={styles.badge}>{status.closed ? 'Cancelado' : loan.archived ? 'Archivado' : 'Activo'}</span>
        </div>
        {(loan.bank || loan.institutionId) && <small><SensitiveValue value={loan.bank || institutionOf(loan)?.name} /></small>}
        <div className={styles.line}>{status.paid} de {loan.total} cuotas pagadas<strong>{status.pending} pendientes</strong></div>
        <Progress percent={ratio(String(status.paid), String(loan.total))} />
        {next && <div className={styles.note}>
          <strong>Próxima cuota · {next.installment} de {loan.total}</strong>
          {next.amount === null ? <strong>Importe por confirmar · {loan.currency}</strong> :
            <strong className={view.amount}>{money(next.remaining)}</strong>}
          <strong className={next.overdue ? styles.negative : ''}>{dueLabel(next)}</strong>
          {next.certainty === 'estimated' && <small>Importe estimado</small>}
          {next.amount === null && next.reference && <small>Referencia estimada · {money(next.reference)}</small>}
          {next.amount === null && lastPaid && <small>Última cuota pagada · {money(lastPaid)}</small>}
          {next.status === 'partial' && <div className={styles.line}>Ya pagaste{money(next.paid)}</div>}
          {next.included ? <div className={styles.line}>Reservado{money(next.reservedRemaining)}</div> : <small>{next.reason}</small>}
          <PaymentActions item={next} workspace={workspace} />
          <div className={styles.actions}>
            {!hidden && <button className="text-button" onClick={() => edit(next)}>Actualizar cuota</button>}
            <button className="text-button" onClick={() => detail(next)}>Ver pagos y detalle</button>
          </div>
        </div>}
        {!next && !status.closed && !loan.archived && <div className={styles.note}>
          <strong>Próxima cuota por confirmar · {loan.currency}</strong>
          {lastPaid && <small>Última cuota pagada · {money(lastPaid)}</small>}
          {!hidden && <button className="button secondary" onClick={() => open({ type: 'loan', loan, addInstallment: true })}>Cargar próxima cuota</button>}
        </div>}
        {payoff && <div className={styles.note}>
          <div className={styles.line}>Cancelación {payoff.status === 'paid' ? 'pagada' : payoff.excluded ? 'descartada' : 'prevista'}
            <strong>{payoff.amount === null ? 'Por confirmar' : money(payoff.status === 'partial' ? payoff.remaining : payoff.amount)}</strong>
          </div>
          <small>{periodLabel(payoff.period)} · {loan.payoffStatus === 'quoted' ? 'Cotización recibida' :
            loan.payoffStatus === 'requested' ? 'Solicitada al banco' : payoff.certainty === 'confirmed' ? 'Importe confirmado' : 'Importe estimado'}</small>
          {planned && <>
            <p>El préstamo sigue activo hasta registrar el pago total. Las cuotas desde {periodLabel(payoff.period)} quedan fuera de la proyección mientras mantengas esta decisión.</p>
            <div className={styles.line}>Reservado{money(payoff.reservedRemaining)}</div>
            <PaymentActions item={payoff} workspace={workspace} />
          </>}
          <div className={styles.actions}>
            {!hidden && !status.closed && <button type="button" className="text-button" onClick={() => edit(payoff)}>Cambiar decisión o importe</button>}
            <button type="button" className="text-button" onClick={() => detail(payoff)}>Ver cancelación y pagos</button>
          </div>
        </div>}
        <details className={styles.extra}>
          <summary>Capital, deuda e intereses</summary>
          <div className={styles.line}>Capital original{money(loan.principal)}</div>
          {loan.debt && <div className={styles.line}>Deuda informada{money(loan.debt)}</div>}
          {loan.interest && <div className={styles.line}>Intereses informados{money(loan.interest)}</div>}
          {loan.lastPaid && <div className={styles.line}>Última cuota informada{money(loan.lastPaid)}</div>}
          {loan.referenceDate && <small>Referencia · {dateLabel(loan.referenceDate)}</small>}
          {!status.closed && status.pending > status.unknown && <div className={styles.line}>Cuotas pendientes confirmadas{money(status.known)}</div>}
          {!!status.unknown && <small>Quedan {status.unknown} cuotas sin importe confirmado. El total de cuotas puede incluir intereses y diferir de tu deuda de capital.</small>}
          {loan.notes && <small><SensitiveValue value={loan.notes} /></small>}
        </details>
        {!!installments.length && <details className={styles.extra}><summary>Cronograma · {installments.length} {installments.length === 1 ? 'cuota registrada' : 'cuotas registradas'}</summary>
          {installments.map(m => <button className={styles.listButton} key={m.id} onClick={() => detail(m)}>
            <span><MoneyRoute data={data} record={m}/>Cuota {m.installment} · {periodLabel(m.period)}
              <small>{m.status === 'paid' ? 'Pagada' : (m.reason ?? statusLabels[m.status]) + ' · ' + dueLabel(m)}
                {m.certainty === 'estimated' && ' · Estimada'}</small></span>
            {m.amount === null ? 'Por confirmar' : money(m.amount)}</button>)}
        </details>}
        {!hidden && <div className={styles.actions}>
          <button className="button secondary" onClick={() => open({ type: 'loan', loan })}>Editar préstamo</button>
          {!payoff && !status.closed && !loan.archived && <button className="text-button" onClick={() => open({ type: 'entry', kind: 'payoff', loanId: loan.id })}>Prever cancelación</button>}
        </div>}
      </article>;
    })}</div>
  </>;
}
