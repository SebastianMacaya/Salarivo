import { useState } from 'react';
import { type Movement, type FinanceChanges, cents } from '@salarivo/finance';
import { correctPayment, correctionSummary, simplePayment } from './finance-correction-data';
import { id, type Workspace } from './finance-controls';
import { SourcePicker } from './finance-source-picker';
import { money, periodLabel, timestampLabel } from './format';
import { MoneyRoute } from './finance-route';
import { usePrivacyMode } from './privacy-mode';
import styles from './finance.module.css';

function ConfirmCorrection({workspace,changes}:{workspace:Workspace;changes:FinanceChanges}) {
  const {data,summary,period,save}=workspace;
  const next=correctionSummary(data,changes,period,summary.asOf);
  const transfer=changes.transfers?.[0], payment=changes.payments?.find(p=>!p.reversed);
  const record=transfer ?? next.allItems.find(m=>m.id===payment?.movementId)!;
  const currency=changes.movements![0].currency;
  const ids=new Set(transfer?[transfer.fromId,transfer.toId]:[payment!.accountId]);
  const isPair=changes.movements!.length>1;
  return <div className={styles.note}>
    <strong>Así quedaría el registro</strong>
    <MoneyRoute data={data} record={record} payment={payment} variant="inline"/>
    <p>{money((transfer ?? payment)!.amount,currency)} · {timestampLabel((transfer ?? payment)!.at)}</p>
    {summary.accounts.filter(a=>ids.has(a.id)).map(a=><div key={a.id} className={styles.line}>
      {data.accounts.find(row=>row.id===a.id)?.label}
      <span>{money(a.amount,currency)} → {money(next.accounts.find(b=>b.id===a.id)!.amount,currency)}</span>
    </div>)}
    <div className={styles.line}>Disponible hoy<span>{money(summary[currency].available,currency)} → {money(next[currency].available,currency)}</span></div>
    <small>{isPair?'Se anulan el gasto y el ingreso y se registra una transferencia con la hora de la salida.':
      transfer?'Se anula el movimiento anterior y se registra una sola transferencia. Si ya cargaste la otra parte, conciliá ambas desde el recorrido.':
      'Se anula el gasto separado y se imputa su pago al compromiso seleccionado.'} Los originales y sus adjuntos siguen en el historial. Las cuentas sin saldo inicial no tienen una estimación de saldo.</small>
    <button type="button" className="button primary" disabled={workspace.busy} onClick={()=>void save(changes,'Corrección guardada con su historial')}>
      {transfer?'Confirmar conversión a transferencia':'Confirmar pago vinculado'}</button>
  </div>;
}

export function PairTransfer({workspace,expense,income}:{workspace:Workspace;expense:Movement;income:Movement}) {
  const [show,toggle]=useState(false);
  const {enabled}=usePrivacyMode();
  if (enabled || !simplePayment(workspace.data,expense) || !simplePayment(workspace.data,income)) return null;
  const changes=show && correctPayment(workspace.data,expense.id,{pair:income.id},id);
  const payment=workspace.data.payments.find(p=>p.movementId===income.id && !p.reversed);
  return <>
    <button type="button" className="text-button" aria-expanded={show} onClick={()=>toggle(!show)}>{show?'Cancelar conversión':'Convertir ambos en una transferencia'}</button>
    {changes && payment && <small>Hora del ingreso anterior · {timestampLabel(payment.at)}. Si hubo un corte de saldo entre ambas horas, revisá los saldos resultantes.</small>}
    {changes && <ConfirmCorrection workspace={workspace} changes={changes}/>}
  </>;
}

export function CorrectMovement({workspace,record}:{workspace:Workspace;record:Movement}) {
  const [account,choose]=useState('');
  const [obligation,link]=useState('');
  const {data,summary,rentals}=workspace;
  const {enabled}=usePrivacyMode();
  if (enabled) return null;
  const paid=simplePayment(data,record);
  if (!paid) return null;
  const accounts=data.accounts.filter(a=>a.id!==paid.accountId && !a.archived && a.currency===record.currency);
  const candidates=record.kind==='expense'?summary.allItems.filter(m=>m.payable && !rentals.byItem.has(m.id) &&
    m.id!==record.id && m.currency===record.currency && m.certainty==='confirmed' && ['statement','loan','expense'].includes(m.kind)
    && m.remaining && cents(m.remaining)>=cents(paid.amount)):[];
  if (!accounts.length && !candidates.length) return null;
  const changes=(account || obligation) && correctPayment(data,record.id,{account,obligation},id);
  return <details className={styles.extra}>
    <summary>Corregir el tipo de operación</summary>
    {!!accounts.length && <SourcePicker workspace={workspace} accounts={accounts} value={account}
      label={record.kind==='income'?'Convertir en transferencia desde':'Convertir en transferencia hacia'}
      empty="Elegir otra cuenta propia" onChange={value=>{choose(value);link('');}}/>}
    {!!candidates.length && <label>Asociar este pago con una obligación
      <select value={obligation} onChange={e=>{link(e.target.value);choose('');}}>
        <option value="">Elegir compromiso</option>
        {candidates.map(m=><option key={m.id} value={m.id}>{m.label} · {periodLabel(m.period)} · {money(m.remaining,m.currency)}</option>)}
      </select></label>}
    {changes && <ConfirmCorrection workspace={workspace} changes={changes}/>}
  </details>;
}
