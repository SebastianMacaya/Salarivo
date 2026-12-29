import { useEffect, useRef, useState } from 'react';
import { cashStatistics, cents, decimal, type Account, type Balance } from '@salarivo/finance';
import { dateLabel, periodLabel, timestampLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { currencies, type Workspace } from './finance-controls';
import styles from './finance.module.css';
import view from './finance-accounts.module.css';

export const accountTypes = {
  bank: 'Cuenta bancaria', wallet: 'Billetera virtual', cash: 'Efectivo', investment: 'Inversión', other: 'Otro',
};
export const liquidityLabels = {
  immediate: 'Disponible ahora', delayed: 'Después de un plazo', locked: 'Al vencimiento', excluded: 'No incluir por ahora',
};
const treatmentLabels = {
  correction: 'Solo saldo', review: 'Para revisar', income: 'Ingreso registrado',
  expense: 'Gasto registrado', linked: 'Movimiento vinculado',
};

export function Accounts(workspace: Workspace & { focusId?:string }) {
  const { data, summary, open } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const active = data.accounts.filter(a => !a.archived);
  const archived = data.accounts.filter(a => a.archived);
  const cash = active.filter(a => a.type !== 'investment');
  const investments = active.filter(a => a.type === 'investment');
  const groups = currencies.filter(c => active.some(a => a.currency === c));
  const balances = new Map<string, Balance[]>();
  for (const b of data.balances) {
    if (!balances.has(b.accountId)) balances.set(b.accountId, []);
    balances.get(b.accountId)!.push(b);
  }
  const state = new Map(summary.accounts.map(a => [a.id, a]));
  const render = (account: Account) => <AccountRow key={account.id} workspace={workspace} account={account} focused={workspace.focusId === account.id}
    current={state.get(account.id)!} canTransfer={active.length > 1} cuts={balances.get(account.id) ?? []} />;
  return <>
    {!hidden && <div className={styles.actions}>
      <button className="button primary" onClick={() => open({ type: 'account' })}>Agregar cuenta</button>
      <button className="button secondary" onClick={() => open({ type: 'account', investment: true })}>Agregar inversión</button>
      {active.length > 1 && <button className="text-button" onClick={() => open({ type: 'transfer' })}>Transferir</button>}
    </div>}
    {!active.length && <section className="panel">
      <div className="panel-heading"><h2>¿Dónde tenés tu dinero?</h2></div>
      <p>Agregá tu banco, una billetera o efectivo. Podés registrar un saldo por moneda sin contar ese dinero como ingreso.</p>
    </section>}
    {active.length > 1 && <section className="panel">
      <div className="panel-heading"><h2>Tu dinero hoy</h2></div>
      {groups.map(currency => {
        const total = summary[currency];
        const hasInvestment = investments.some(a => a.currency === currency);
        const partial = summary.accounts.some(a => a.currency === currency && !a.archived && a.amount === null);
        return <div key={currency} className={view.totals}>
          <div className={styles.metric}>Total de activos<strong>{total.assets === null ? 'Sin saldo' : <MoneyValue currency={currency} value={total.assets} />}</strong></div>
          {hasInvestment && <div>Del total, invertido<strong>{summary.accounts.some(a => a.currency === currency && a.investment && !a.archived && a.amount !== null)
            ? <MoneyValue currency={currency} value={total.invested} /> : 'Sin valor registrado'}</strong></div>}
          <div>Antes de pagos<strong><MoneyValue currency={currency} value={total.liquid} /></strong></div>
          {partial && <small>Subtotal en {currency}. Faltan saldos por registrar.</small>}
        </div>;
      })}
      <small>Los activos incluyen cuentas e inversiones. Para calcular cuánto podés gastar, tomamos solo los saldos que elegiste y restamos tus compromisos.</small>
    </section>}
    {!!cash.length && <section className="panel"><div className="panel-heading"><h2>Tus cuentas</h2></div>{cash.map(render)}</section>}
    {!!investments.length && <section className="panel"><div className="panel-heading"><h2>Inversiones</h2></div>{investments.map(render)}</section>}
    {!!archived.length && <details className={'panel ' + styles.extra}><summary>Archivadas ({archived.length})</summary>{archived.map(render)}</details>}
    <CashHistory {...workspace} />
  </>;
}

function AccountRow({ workspace: { open, summary, navigate }, account, cuts, current, canTransfer, focused }: {
  workspace: Workspace; account: Account; focused:boolean; cuts: Balance[]; current: Workspace['summary']['accounts'][number]; canTransfer: boolean;
}) {
  const { enabled: hidden } = usePrivacyMode();
  const row = useRef<HTMLElement>(null);
  useEffect(() => { if (focused) row.current?.scrollIntoView({block: 'center'}); }, [focused]);
  const [expanded, setExpanded] = useState(focused);
  const [limit, setLimit] = useState(20);
  const { currency, investment, archived } = account;
  const withdrawable = current.amount !== null && investment?.withdrawable && cents(investment.withdrawable) < cents(current.amount)
    ? investment.withdrawable : current.amount;
  const amount = (value: string | null) => <MoneyValue value={value} currency={currency} />;
  const adjust = () => open({ type: 'balance', account });
  const pending = cuts.filter(b => b.treatment === 'review');
  const review = (b: Balance) => open({ type: 'balance', account, review: b });
  const go = (movementId: string) => navigate('movements', { ids: [movementId], allPeriods: true });
  return <article className={view.account} ref={row}>
    <button type="button" className={view.heading} onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
      <span><strong><SensitiveValue value={account.label} /></strong>
        <small>{account.type ? accountTypes[account.type] : 'Cuenta'} · {currency}
          {account.bank && account.bank !== account.label && <> · <SensitiveValue value={account.bank} /></>}</small>
      </span>
      <span>{current.amount === null ? 'Sin saldo registrado' : <strong>{amount(current.amount)}</strong>}
        <small>{archived ? 'Archivada' : current.included ? 'Incluida en el disponible' : 'Fuera del disponible'}</small></span>
    </button>
    {investment && <div className={styles.line}>
      {investment.liquidity && investment.liquidity !== 'excluded' && <span>{liquidityLabels[investment.liquidity]}</span>}
      {investment.maturity && <span>Vence {dateLabel(investment.maturity)}</span>}
    </div>}
    {!archived && current.habitHeld !== '0.00' && <button className={styles.listButton} onClick={()=>navigate('habits')}>Separado por hábitos {amount(current.habitHeld)}</button>}
    {!archived && current.reserved !== '0.00' && <div className={styles.line}>Reservado{amount(current.reserved)}</div>}
    {current.included && current.available !== null && (current.reserved !== '0.00' || current.habitHeld !== '0.00' || investment) &&
      <div className={styles.line}>Disponible en esta cuenta<strong>{amount(current.available)}</strong></div>}
    <div className={styles.line}>
      <small>{current.at ? 'Actualizado el ' + timestampLabel(current.at) : 'Falta el saldo inicial'}</small>
      {!hidden && !archived && <button className="button compact" onClick={adjust}>{investment ? 'Actualizar inversión' : 'Ajustar saldo'}</button>}
    </div>
    {!hidden && !archived && pending.length > 0 && <button className="text-button" onClick={() => review(pending[0])}>Revisar diferencia de saldo ({pending.length})</button>}
    <div className={styles.actions}>
      <button className="text-button" onClick={() => navigate('movements', { accountId: account.id, allPeriods: true })}>Ver movimientos</button>
      <button className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Ver menos' : 'Más opciones'}</button>
    </div>
    {expanded && <div className={view.detail}>
      {!hidden && <div className={styles.actions}>
        {!archived && <>
          {!investment && <>
            <button className="button compact" onClick={() => open({ type: 'entry', kind: 'expense', accountId: account.id, currency })}>Agregar gasto</button>
            <button className="button compact" onClick={() => open({ type: 'entry', kind: 'income', accountId: account.id, currency })}>Agregar ingreso</button>
          </>}
          {canTransfer && <button className="button compact" onClick={() => open({ type: 'transfer', account })}>{investment ? 'Retirar a otra cuenta' : 'Transferir'}</button>}
          {current.included && <button className="button compact" onClick={() => open({ type: 'reserve', accountId: account.id })}>Reservar dinero</button>}
        </>}
        <button className="text-button" onClick={() => open({ type: 'account', account })}>{investment ? 'Editar inversión' : 'Editar cuenta'}</button>
      </div>}
      {investment && <>
        <div className={styles.line}>Capital aportado{current.capital === null ? 'Sin confirmar' : amount(current.capital)}</div>
        {current.gain !== null && <div className={styles.line}>Variación sin realizar{amount(current.gain)}</div>}
        {investment.liquidity === 'immediate' && <div className={styles.line}>Para retirar ahora{amount(withdrawable)}</div>}
        <small>La variación compara el valor actual con el capital que sigue invertido. Actualizar el valor no registra un ingreso.</small>
      </>}
      {current.reserved !== '0.00' && <>
        <strong>Dinero reservado</strong>
        {current.reservations.map(r =>
          <button className={styles.listButton} key={r.movementId} onClick={() => go(r.movementId)}>
            <SensitiveValue value={summary.allItems.find(m => m.id === r.movementId)?.label} />{amount(r.amount)}
          </button>)}
        <button className="text-button" onClick={() => navigate('commitments', { accountId: account.id })}>Compromisos de la cuenta</button>
      </>}
      {current.delta !== '0.00' && <div className={styles.line}>Movimientos posteriores al saldo{amount(current.delta)}</div>}
      {!!cuts.length && <details className={styles.extra}>
        <summary>Historial de saldos ({cuts.length})</summary>
        <small>El último saldo y los movimientos posteriores determinan el valor actual. Para corregirlo, registrá un nuevo saldo.</small>
        {cuts.slice().sort((a,b) => b.at.localeCompare(a.at)).slice(0, limit).map(b => <div className={styles.row} key={b.id}>
          <span><small>{timestampLabel(b.at)}</small>{amount(b.amount)}
            {b.difference && <small>Diferencia {amount(b.difference)}{b.treatment && ' · ' + treatmentLabels[b.treatment]}</small>}
          </span>
          {b.movementId ? <button className="text-button" onClick={() => go(b.movementId!)}>Ver movimiento</button>
            : !hidden && !archived && b.difference && cents(b.difference) !== 0n &&
              <button className="text-button" onClick={() => review(b)}>Revisar diferencia</button>}
        </div>)}
        {cuts.length > limit && <button className="text-button" onClick={() => setLimit(limit + 20)}>Ver más saldos</button>}
      </details>}
    </div>}
  </article>;
}

function CashHistory({ data, summary, open, navigate, rentals }: Workspace) {
  const { enabled: hidden } = usePrivacyMode();
  const account = (id: string) => data.accounts.find(a => a.id === id);
  const payments = currencies.flatMap(c => cashStatistics(data, summary, c).flows)
    .filter(p=>!p.rent || rentals.byPayment.get(p.groupId!)?.[0]?.id===p.id)
    .sort((a, b) => b.at.localeCompare(a.at));
  const [limit, setLimit] = useState(25);
  return <>
    {!!payments.length && <details className={'panel ' + styles.extra}>
      <summary>Cobros y pagos · {periodLabel(summary.period)}</summary>
      {payments.slice(0, limit).map(p => {
        const movement = data.movements.find(m => m.id === p.movementId)!;
        const batch = p.rent && p.groupId ? rentals.byPayment.get(p.groupId) : undefined;
        const a = account(p.accountId)!;
        return <button key={p.id} type="button" className={styles.listButton} onClick={() => navigate('movements', { ids: batch?.map(x=>x.movementId) ?? [movement.id] }, movement.period)}>
          <span><SensitiveValue value={batch ? "Alquiler" : movement.label} /><small><SensitiveValue value={a.label} /> · {timestampLabel(p.at)}{p.reflected && ' · Ya incluido en saldo'}</small></span>
          <span>{movement.kind === 'income' ? 'Cobro' : movement.kind === 'refund' ? 'Reintegro' : 'Pago'} · <MoneyValue value={batch ? decimal(batch.reduce((sum,x)=>sum+cents(x.amount),0n)) : p.debit ?? p.amount} currency={a.currency} /></span>
        </button>;
      })}
      {payments.length > limit && <button className="button secondary" onClick={() => setLimit(limit + 25)}>Ver más</button>}
    </details>}
    {!!data.transfers.length && <details className={'panel ' + styles.extra}><summary>Transferencias entre mis cuentas</summary>
      {data.transfers.slice().sort((a,b) => b.at.localeCompare(a.at)).slice(0, limit).map(t => {
        const from = account(t.fromId)!, to = account(t.toId)!;
        return <div className={styles.row} key={t.id}>
          <span><SensitiveValue value={from.label} /> · <MoneyValue value={t.amount} currency={from.currency} /> → <SensitiveValue value={to.label} /> · <MoneyValue value={t.received} currency={to.currency} />
            <small>{timestampLabel(t.at)}{t.reversed && ' · Revertida'}</small>
            {t.rate && <small>Pesos por dólar · <SensitiveValue value={t.rate.replace('.', ',')} /></small>}
            {t.fee && <small>Comisión · <MoneyValue value={t.fee} currency={from.currency} /></small>}
            {t.capital && <small>Capital retirado · <MoneyValue value={t.capital} currency={from.currency} /> · Resultado antes de comisión <MoneyValue value={decimal(cents(t.amount) - cents(t.capital))} currency={from.currency} /></small>}
          </span>
          {!t.reversed && !hidden && <button className="text-button" onClick={() => open({ type: 'reverse', transfer: t })}>Revertir</button>}
        </div>;
      })}
      {data.transfers.length > limit && <button className="button secondary" onClick={() => setLimit(limit + 25)}>Ver más</button>}
    </details>}
  </>;
}
