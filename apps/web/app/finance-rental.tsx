import { MoneyRoute } from './finance-route';
import type { ReactNode } from 'react';
import { cents, decimal, type Payment } from '@salarivo/finance';
import { FinanceAttachments } from './finance-attachments';
import { dateLabel, periodLabel, timestampLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import type { Rental } from './finance-rent';
import type { Workspace } from './finance-controls';
import styles from './finance.module.css';
import ui from './finance-entry.module.css';

export function RentalPayment({payments, workspace:{data,open,summary}}:{payments:Payment[];workspace:Workspace}) {
  const {enabled:hidden} = usePrivacyMode();
  const first = payments[0];
  const ids = new Set(payments.map(p=>p.movementId));
  const items = summary.allItems.filter(m=>ids.has(m.id));
  const account = data.accounts.find(a=>a.id===first.accountId);
  if (!account) return null;
  return <div className={styles.note}>
    {items.length>0 && <MoneyRoute data={data} record={items[0]} payment={first} variant="inline"/>}
    <div className={styles.line}>
      <strong>{first.reversed ? 'Pago de alquiler revertido' : 'Pago de alquiler'}</strong>
      <MoneyValue currency={account.currency} value={decimal(payments.reduce((sum,p)=>sum+cents(p.amount),0n))} />
    </div>
    <small>{timestampLabel(first.at)} · <SensitiveValue value={account.label} />{first.reflected && ' · Ya reflejado'}</small>
    <div className={styles.actions}>
      <FinanceAttachments paymentIds={payments.map(p=>p.id)} label="pago de alquiler" />
      {!hidden && !first.reversed && <>
        <button className="text-button" onClick={()=>open({type:'payment',items,rent:true,corrections:payments})}>Corregir pago</button>
        <button className="text-button" onClick={()=>open({type:'reverse',rentPayments:payments})}>Revertir pago</button>
      </>}
    </div>
  </div>;
}

export function RentalRow({group,workspace,children,filtered}:{group:Rental;workspace:Workspace;children:ReactNode;filtered?:boolean}) {
  const { enabled:hidden } = usePrivacyMode();
  const {open,rentals,data} = workspace;
  const {items,pending,paid,reserved,remaining} = group;
  const first = pending[0] ?? items[0];
  const ids = items.map(m=>m.id);
  const included = new Set(ids);
  const payments = new Set(data.payments.flatMap(p=>p.rent && p.groupId && included.has(p.movementId) ? [p.groupId] : []));
  const amount = (value:string) => <MoneyValue value={value} currency={first.currency}/>;
  const total = items.every(m=>m.amount !== null) ? decimal(items.reduce((sum,m)=>sum+cents(m.amount!),0n)) : null;
  const original = items.every(m=>m.originalAmount || m.amount) ? decimal(items.reduce((sum,m)=>sum+cents(m.originalAmount ?? m.amount!),0n)) : null;
  return <article className={ui.commitment}>
    <div>
      <MoneyRoute data={data} record={first}/>
      <div className={styles.line}>
        <strong><SensitiveValue value={items.length===1 ? first.label : group.label}/></strong>
        <strong>{remaining===null ? first.currency+' · A confirmar' : amount(pending.length ? remaining : paid)}</strong>
      </div>
      <small>{periodLabel(first.period)} · {items.length} {items.length===1 ? 'concepto' : 'conceptos'} · {pending.length ? paid==='0.00' ? 'Pendiente' : 'Resta pagar' : 'Pagado'}</small>
      {!!pending.length && first.due && <small className={first.overdue ? styles.negative : ''}>
        {first.overdue ? 'Venció el ' : 'Vence el '}{dateLabel(first.due)}
      </small>}
      {pending.some(m=>m.certainty!=='confirmed') && <small>Incluye importes por confirmar</small>}
      {paid!=='0.00' && !!pending.length && <small>Ya pagaste {amount(paid)}</small>}
      {reserved!=='0.00' && <small>Reservado {amount(reserved)}</small>}
      {original && original!==total && <small>Total previsto {amount(original)}</small>}
      {filtered && <small>El filtro coincide con parte del alquiler. El total y el pago incluyen el grupo completo.</small>}
    </div>
    <div className={styles.actions}>
      {!hidden && !!pending.length && <button className="button compact" onClick={()=>open({type:'payment',items:pending,rent:true})}>
        Ya lo pagué
      </button>}
      <FinanceAttachments movementIds={ids} label="alquiler" />
    </div>
    {[...payments].map(key=><RentalPayment key={key} payments={rentals.byPayment.get(key)!} workspace={workspace}/>)}
    <details className={styles.extra}>
      <summary>Ver conceptos y facturas</summary>
      {children}
    </details>
  </article>;
}
