import { useState } from 'react';
import {
  addMonths, cardStatistics, cashStatistics, loanStatus, ratio, type Currency, type Movement,
} from '@salarivo/finance';
import { dateLabel, periodLabel, timestampLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { Empty, Progress, categoryName, currencies, type Workspace } from './finance-controls';
import { CurrencyChoice } from './finance-ledger';
import styles from './finance.module.css';

export function Accounts({ data, summary, open, navigate }: Workspace) {
  const { enabled: hidden } = usePrivacyMode();
  const account = (id: string) => data.accounts.find(a => a.id === id);
  const payments = currencies.flatMap(c => cashStatistics(data, summary, c).flows)
    .sort((a, b) => b.at.localeCompare(a.at));
  const [limit, setLimit] = useState(25);
  return <>
    {!hidden && <div className={styles.actions}>
      <button className="button primary" onClick={() => open({ type: 'account' })}>+ Cuenta</button>
      {data.accounts.filter(a => !a.archived).length > 1 && <button className="button secondary" onClick={() => open({ type: 'transfer' })}>Transferencia propia</button>}
    </div>}
    {!data.accounts.length && <Empty>Agregá una cuenta por moneda para registrar saldos y pagos.</Empty>}
    <div className={styles.grid}>
      {data.accounts.map(a => {
        const current = summary.accounts.find(s => s.id === a.id)!;
        const cuts = data.balances.filter(b => b.accountId === a.id).sort((a,b) => b.at.localeCompare(a.at));
        return <section className="panel" key={a.id}>
          <div className="panel-heading"><h2><SensitiveValue value={a.label} /></h2><span className={styles.badge}>{a.currency}{a.archived && ' · Archivada'}</span></div>
          {a.bank && <SensitiveValue value={a.bank} />}
          <div className={styles.metric}><span>Saldo real</span><strong>{current.amount === null ? 'Sin corte' : <MoneyValue value={current.amount} currency={a.currency} />}</strong></div>
          <small>Último corte · {timestampLabel(current.at)}</small>
          <div className={styles.line}>Movimientos posteriores<MoneyValue value={current.delta} currency={a.currency} /></div>
          <details className={styles.extra}>
            <summary>Historial de saldos ({cuts.length})</summary>
            {cuts.map(b => <div className={styles.line} key={b.id}><small>{timestampLabel(b.at)}</small><MoneyValue value={b.amount} currency={a.currency} /></div>)}
            <p className={styles.hint}>Cada corte reemplaza la base de cálculo. Una diferencia de saldo no genera un movimiento.</p>
          </details>
          {!hidden && <div className={styles.actions}>
            {!a.archived && <button className="button secondary" onClick={() => open({ type: 'balance', account: a })}>Actualizar saldo</button>}
            <button className="text-button" onClick={() => open({ type: 'account', account: a })}>Editar cuenta</button>
          </div>}
        </section>;
      })}
    </div>
    <section className="panel">
      <div className="panel-heading"><h2>Flujo de caja · {periodLabel(summary.period)}</h2></div>
      {!payments.length && <Empty>Sin cobros ni pagos registrados en este período.</Empty>}
      {payments.slice(0, limit).map(p => {
        const movement = data.movements.find(m => m.id === p.movementId)!;
        const a = account(p.accountId)!;
        return <button key={p.id} type="button" className={styles.listButton} onClick={() => navigate('movements', { ids: [movement.id] }, movement.period)}>
          <span><SensitiveValue value={movement.label} /><small><SensitiveValue value={a.label} /> · {timestampLabel(p.at)}{p.reflected && ' · Ya incluido en saldo'}</small></span>
          <span>{movement.kind === 'income' ? 'Cobro' : 'Pago'} · <MoneyValue value={p.debit ?? p.amount} currency={a.currency} /></span>
        </button>;
      })}
      {payments.length > limit && <button className="button secondary" onClick={() => setLimit(limit + 25)}>Ver más</button>}
    </section>
    {!!data.transfers.length && <section className="panel"><div className="panel-heading"><h2>Transferencias propias</h2></div>
      {data.transfers.slice().sort((a,b) => b.at.localeCompare(a.at)).slice(0, limit).map(t => {
        const from = account(t.fromId)!, to = account(t.toId)!;
        return <div className={styles.row} key={t.id}>
          <span><SensitiveValue value={from.label} /> · <MoneyValue value={t.amount} currency={from.currency} /> → <SensitiveValue value={to.label} /> · <MoneyValue value={t.received} currency={to.currency} />
            <small>{timestampLabel(t.at)}{t.reversed && ' · Revertida'}</small></span>
          {!t.reversed && !hidden && <button className="text-button" onClick={() => open({ type: 'reverse', transfer: t })}>Revertir</button>}
        </div>;
      })}
      {data.transfers.length > limit && <button className="button secondary" onClick={() => setLimit(limit + 25)}>Ver más</button>}
    </section>}
  </>;
}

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

export function Cards({ data, summary, open, navigate, period }: Workspace) {
  const { enabled: hidden } = usePrivacyMode();
  const [currency, setCurrency] = useState<Currency>('ARS');
  const totals = summary[currency];
  const money = (value?: string | null) => <MoneyValue value={value} currency={currency} />;
  const openRow = (m: Movement) => open({ type: 'entry', item: data.movements.find(r => r.id === m.id), kind: m.kind });
  return <>
    <div className={styles.line}><CurrencyChoice value={currency} change={setCurrency} />
      {!hidden && <button className="button primary" onClick={() => open({ type: 'card' })}>+ Tarjeta</button>}</div>
    {!data.cards.length && <Empty>Agregá tu tarjeta por alias para registrar consumos, cuotas y resúmenes.</Empty>}
    {!!data.cards.length && <section className="panel">
      <div className="panel-heading"><h2>Compras en cuotas · {currency}</h2></div>
      <div className={styles.metrics}>
        <button className={styles.metric} onClick={() => navigate('movements', { kind: 'installment', currency })}>Cuotas del período<strong>{money(totals.installments)}</strong></button>
        <button className={styles.metric} onClick={() => navigate('movements', { kind: 'installment', currency }, addMonths(period, 1))}>Próximo ciclo<strong>{money(totals.nextInstallments)}</strong></button>
        <button className={styles.metric} onClick={() => navigate('plan')}>Total nominal futuro<strong>{money(totals.futureInstallments)}</strong></button>
      </div>
      <p className={styles.hint}>Solo importes conocidos o estimados. Las cuotas del período se excluyen del total futuro. Estar en el resumen no implica haber pagado.</p>
    </section>}
    <div className={styles.grid}>{data.cards.map(card => {
      const stats = cardStatistics(summary, card.id, currency);
      const bill = stats.statement;
      const historical = bill?.status === 'control';
      const detail = (ids: string[]) => navigate('movements', { ids, currency });
      return <article key={card.id} className="panel">
        <div className="panel-heading"><h2><SensitiveValue value={card.label} />{card.archived && ' · Archivada'}</h2>
          {!hidden && <button className="text-button" onClick={() => open({ type: 'card', card })}>Editar tarjeta</button>}</div>
        {card.bank && <small><SensitiveValue value={card.bank} /></small>}
        {stats.partial && <p className={styles.amber}>Período parcial · pendiente de conciliación</p>}
        {bill && <div className={styles.note}>
          <div className={styles.line}>{historical ? 'Resumen histórico' : 'Total a pagar'}<strong>{money(bill.amount)}</strong></div>
          <small>{bill.certainty === 'confirmed' ? 'Confirmado' : 'Provisorio'} · {bill.reconciled ? 'Conciliado' : 'Sin conciliar'}</small>
          <div className={styles.line}>Liquidado{money(bill.billed)}</div>
          <div className={styles.line}>Pagos registrados{money(bill.paid)}</div>
          {historical ? <small>Excluido de la proyección y los avisos de pago.</small>
            : <div className={styles.line}>Pendiente<strong>{money(bill.remaining)}</strong></div>}
          <small>Cierre {dateLabel(bill.close)} · Vencimiento {dateLabel(bill.due)}</small>
          {!hidden && <div className={styles.actions}>
            {bill.payable && <button className="button primary" onClick={() => open({ type: 'payment', items: [bill] })}>Registrar pago</button>}
            <button className="text-button" onClick={() => openRow(bill)}>Editar resumen</button>
          </div>}
          <button className="text-button" onClick={() => detail([bill.id])}>Ver pagos y detalle</button>
        </div>}
        {!!stats.items.length && <>
          <div className={styles.line}>Consumos según el resumen{money(stats.observed)}</div>
          <div className={styles.line}>Consumos netos identificados{money(stats.billed)}</div>
          {stats.gap !== null && <div className={styles.line}>Diferencia de consumos{money(stats.gap)}</div>}
          <small>Comparamos compras y cuotas menos reintegros. Los cargos y los movimientos sin liquidar quedan fuera de ese control.</small>
          <div className={styles.line}>Gasto total identificado{money(stats.total)}</div>
          {stats.unbilled && <div className={styles.line}>Del total, sin liquidar{money(stats.unbilled)}</div>}
          <div className={styles.line}>Compras nuevas{money(stats.purchases)}</div>
          <div className={styles.line}>Reintegros{money(stats.refunds)}</div>
          <div className={styles.line}>Cuotas del período{money(stats.installmentAmount)}</div>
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
        </>}
        {!bill && <Empty>Sin resumen a pagar en {currency}. Los consumos sin liquidar se proyectan por separado.</Empty>}
        <div className={styles.actions}>
          {!hidden && !card.archived && <>
            <button className="button secondary" onClick={() => open({ type: 'entry', kind: 'purchase', cardId: card.id, currency })}>+ Compra</button>
            <button className="button secondary" onClick={() => open({ type: 'entry', kind: 'installment', cardId: card.id, currency })}>+ Cuotas</button>
            {!bill && <button className="button secondary" onClick={() => open({ type: 'entry', kind: 'statement', cardId: card.id, currency })}>+ Resumen</button>}
          </>}
          <button className="text-button" onClick={() => navigate('movements', { cardId: card.id, currency })}>Ver movimientos</button>
        </div>
      </article>;
    })}</div>
    {!hidden && <button className="button secondary" onClick={() => navigate('import')}>Importar Excel o resumen PDF</button>}
  </>;
}

export function Loans({ data, summary, open, navigate }: Workspace) {
  const { enabled: hidden } = usePrivacyMode();
  return <>
    {!hidden && <div className={styles.actions}><button className="button primary" onClick={() => open({ type: 'loan' })}>+ Préstamo</button></div>}
    {!data.loans.length && <Empty>Agregá un préstamo tradicional, variable o UVA. Podés cargar solo las cuotas y fechas que conozcas.</Empty>}
    <div className={styles.grid}>{data.loans.map(loan => {
      const status = loanStatus(data, loan, summary.asOf);
      const rows = data.movements.filter(m => m.loanId === loan.id && !m.cancelled);
      const installments = rows.filter(m => m.kind === 'loan').sort((a,b) => a.installment! - b.installment!);
      const payoff = rows.find(m => m.kind === 'payoff');
      const money = (value?: string | null) => <MoneyValue currency={loan.currency} value={value} />;
      const edit = (m: Movement) => open({ type: 'entry', item: m, kind: m.kind });
      const detail = (m: Movement) => navigate('movements', { ids: [m.id] }, m.period);
      const next = status.next;
      return <article className="panel" key={loan.id}>
        <div className="panel-heading">
          <h2><SensitiveValue value={loan.label} /> · {loan.type === 'uva' ? 'UVA' : loan.type === 'fixed' ? 'Tradicional' : 'Variable'}</h2>
          <span className={styles.badge}>{status.closed ? 'Cancelado' : loan.archived ? 'Archivado' : 'Activo'}</span>
        </div>
        {loan.bank && <small><SensitiveValue value={loan.bank} /></small>}
        <div className={styles.line}>{status.paid} de {loan.total} cuotas pagadas<strong>{status.pending} pendientes</strong></div>
        <Progress percent={ratio(String(status.paid), String(loan.total))} />
        <div className={styles.line}>Capital original{money(loan.principal)}</div>
        <div className={styles.line}>Deuda informada{money(loan.debt)}</div>
        <div className={styles.line}>Última cuota informada{money(loan.lastPaid)}</div>
        <small>Referencia · {dateLabel(loan.referenceDate)}</small>
        <div className={styles.line}>Cuotas confirmadas pendientes{money(status.known)}</div>
        {!!status.unknown && <small>Sin importe confirmado en {status.unknown} cuotas. El subtotal conocido no equivale al capital adeudado.</small>}
        {next && <div className={styles.note}>
          <strong>Próxima cuota contractual · {next.installment}</strong>
          <div className={styles.line}>Vence {next.due ? dateLabel(next.due) : periodLabel(next.dueMonth)}
            {next.amount === null ? 'A confirmar' : money(next.amount)}</div>
          {next.reference && <small>Referencia estimada · {money(next.reference)}</small>}
          <small>Presupuestada en {periodLabel(next.period)}</small>
          <div className={styles.actions}>
            {!hidden && <button className="text-button" onClick={() => edit(next)}>Actualizar cuota</button>}
            <button className="text-button" onClick={() => detail(next)}>Ver pagos y detalle</button>
          </div>
        </div>}
        {payoff && <div className={styles.note}>
          <div className={styles.line}>Cancelación {status.closed ? 'registrada' : payoff.excluded ? 'descartada' : 'prevista'}{money(payoff.amount)}</div>
          <small>{periodLabel(payoff.period)} · {payoff.certainty === 'confirmed' ? 'Confirmada' : 'Estimada'}</small>
          {!status.closed && !payoff.excluded && <p>El préstamo sigue activo hasta registrar el pago total. Las cuotas desde ese período quedan fuera de la proyección.</p>}
          <div className={styles.actions}>
            {!hidden && !status.closed && <button type="button" className="text-button" onClick={() => edit(payoff)}>Cambiar decisión o importe</button>}
            <button type="button" className="text-button" onClick={() => detail(payoff)}>Ver cancelación y pagos</button>
          </div>
        </div>}
        {!!installments.length && <details className={styles.extra}><summary>Cronograma · {installments.length} cuotas registradas</summary>
          {installments.map(m => <button className={styles.listButton} key={m.id} onClick={() => detail(m)}>
            <span>Cuota {m.installment} · {periodLabel(m.period)}
              <small>Vence {m.due ? dateLabel(m.due) : periodLabel(m.dueMonth)}{m.certainty !== 'confirmed' && ' · A confirmar'}</small></span>
            {money(m.amount)}</button>)}
        </details>}
        {!hidden && <div className={styles.actions}>
          <button className="button secondary" onClick={() => open({ type: 'loan', loan })}>Editar préstamo</button>
          {!payoff && !status.closed && !loan.archived && <button className="text-button" onClick={() => open({ type: 'entry', kind: 'payoff', loanId: loan.id })}>Prever cancelación</button>}
        </div>}
      </article>;
    })}</div>
  </>;
}
