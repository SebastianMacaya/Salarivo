import { cents, nextLeaseUpdate, type Lease } from '@salarivo/finance';
import { dateLabel, money, periodLabel } from './format';
import { MoneyValue, PercentageValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { type Workspace } from './finance-controls';
import { housingBook, housingMetrics, mainLease, type HousingMonth } from './finance-housing';
import type { LeaseProps } from './finance-lease-forms';
import styles from './finance.module.css';
import ui from './finance-lease.module.css';

export function SeparateBills({month,currency}:{month:HousingMonth;currency:Lease['currency']}) {
  return month.settlement.separate.map(item=><small className={ui.row} key={item.id}>
    <span><strong><SensitiveValue value={item.label}/>{!item.estimated && item.remaining!==null && ' pendiente'}</strong>
      {item.remaining===null ? ' · Importe por confirmar' : <>
        {item.estimated && ' · Estimado'} · <MoneyValue value={item.remaining} currency={currency}/>
      </>}
      {!item.estimated && item.due && ' · Vencimiento '+dateLabel(item.due)}
      {!item.included && ' · Fuera del costo mensual'}</span>
  </small>);
}

function salaryTarget(workspace:Workspace,lease:Lease,history:HousingMonth[]) {
  if(!lease.reserve) return;
  const salaries = new Set(workspace.data.movements.filter(m=>!m.cancelled && m.kind==='income' && m.currency===lease.currency &&
    (m.incomeType==='salary'||m.documentId) && m.certainty==='confirmed').map(m=>m.id));
  const gotPaid = workspace.data.payments.some(p=>!p.reversed && salaries.has(p.movementId) &&
    p.at<=workspace.summary.asOf && (!lease.updatedAt || p.at>=lease.updatedAt || p.createdAt && p.createdAt>=lease.updatedAt));
  if(!gotPaid) return;
  const next = history.find(m=>m.period>=workspace.summary.livePeriod && m.pending!=='0.00');
  return next?.reserved==='0.00' ? next.period : undefined;
}
export function housingNotices(workspace:Workspace,lease:Lease,month:HousingMonth) {
  const {today}=workspace.summary;
  const next = nextLeaseUpdate(lease,workspace.data.quotes,today);
  const list = new Set<string>();
  const near = (day:string|undefined,before:number)=>day && (Date.parse(day)-Date.parse(today))/86400000<=before;
  for(const r of lease.reminders??[]){
    if (r.event==='update' && near(next.date??undefined,r.days)) list.add('Actualización del alquiler · '+dateLabel(next.date!));
    if (r.event==='index' && near(next.date??undefined,r.days)) list.add(next.pending.length?
      'Faltan índices para el próximo ajuste.':'Revisá los índices y el próximo ajuste.');
    if ((r.event==='end'||r.event==='renewal') && near(lease.end,r.days)) list.add(
      (r.event==='end'?'Fin del contrato':'Revisar renovación')+' · '+dateLabel(lease.end!));
    if (r.event==='deposit' && lease.deposit?.status!=='returned' && near(lease.deposit?.due,r.days))
      list.add('Revisar devolución del depósito · '+dateLabel(lease.deposit!.due!));
    for (const m of month.items) {
      if (!near(m.due,r.days) || m.status==='paid' || m.excluded) continue;
      if (r.event==='invoice' && m.certainty!=='confirmed') list.add(m.housing!.joint || m.housing!.part==='rent'
        ? 'Pedí la liquidación de este mes.' : 'Revisá la factura de '+m.label+'.');
      if (r.event==='rent'&&m.housing!.part==='rent' || r.event==='fees'&&m.housing!.part==='fee' ||
        r.event==='service'&&m.housing!.part==='service') list.add(m.label+' · '+dateLabel(m.due!));
    }
  }
  if(next.amount&&!next.pending.length && next.stored?.estimated && next.amount!==next.stored.amount)
    list.add('Hay índices nuevos. Revisá la estimación guardada.');
  if(month.reserved!=='0.00'&&month.pending && cents(month.pending)>cents(month.reserved))
    list.add('La reserva todavía no cubre el total pendiente.');
  return [...list];
}

export function UpcomingUpdate({workspace:{summary,data},lease,go}:Omit<LeaseProps,'month'> & {go:()=>void}) {
  const next = nextLeaseUpdate(lease,data.quotes,summary.today);
  return <section className="panel">
    <div className={styles.line}><h2>Próximo aumento</h2><button className="text-button" onClick={go}>Ver cálculo</button></div>
    <strong>{next.date?dateLabel(next.date):'Fecha por confirmar'}</strong>
    {next.days!==null && <small>{next.days>0?'Faltan '+next.days+' días':next.days===0?'Hoy':'Fecha de ajuste cumplida'}</small>}
    <small>{lease.index==='manual'?'Ajuste manual':lease.customIndex??lease.index.toUpperCase()}
      {lease.frequency?' · Cada '+lease.frequency+' meses':' · Frecuencia por confirmar'}</small>
    {next.amount&&<p>{next.estimated?'Estimación':'Confirmado'} · {money(next.amount,lease.currency)}
      {next.difference&&' · Diferencia '+money(next.difference,lease.currency)}</p>}
    {next.reason && <p className={styles.hint}>{next.reason}</p>}
    {!!next.pending.length && <p className={ui.notice}>Falta confirmar · {next.pending.join(', ')}</p>}
  </section>;
}

export function HousingHighlight({workspace,currency}:{workspace:Workspace;currency:Lease['currency']}) {
  const {enabled:hidden}=usePrivacyMode();
  const lease = mainLease(workspace.data);
  if (!lease || currency!==lease.currency || hidden) return null;
  const {current,history}=housingBook(workspace,lease);
  const {share}=housingMetrics(current.total,current.income);
  const next=nextLeaseUpdate(lease,workspace.data.quotes,workspace.summary.today);
  const group = current.items.find(m=>m.housing?.joint && m.status!=='paid');
  const items = group && workspace.rentals.byItem.get(group.id)?.pending;
  const target = salaryTarget(workspace,lease,history);
  const alerts = housingNotices(workspace,lease,current);
  return <section aria-label="Mi vivienda" className="panel">
    <div className={styles.line}><h2>Vivienda</h2><span className={styles.badge}>{current.settlement.status}</span></div>
    <div className={styles.line}><SensitiveValue value={lease.label}/><strong>
      {current.total===null?'Por completar':<MoneyValue value={current.total} currency={currency}/>}</strong></div>
    <small>{current.estimated?'Costo mensual estimado':'Costo mensual'}{share&&<> · <PercentageValue value={share}/> del ingreso de referencia</>}</small>
    {current.settlement.paid!=='0.00' && <small>Pagado por alquiler · <MoneyValue value={current.settlement.paid} currency={currency}/></small>}
    <SeparateBills month={current} currency={currency}/>
    <small>Próximo aumento · {next.date?dateLabel(next.date):'Fecha por confirmar'}
      {next.difference&&<> · Variación <MoneyValue value={next.difference} currency={currency}/></>}</small>
    {target && <button className="text-button" onClick={()=>workspace.navigate('leases',{leaseId:lease.id,reserveLease:true},target)}>
      Cobro registrado · Separar dinero para {periodLabel(target)}</button>}
    {!!alerts.length && <p className={ui.notice}>{alerts[0]}</p>}
    <div className={styles.actions}>
      {!!items?.length&&<button className="button compact" onClick={()=>workspace.open({type:'payment',items,rent:true})}>Ya lo pagué</button>}
      <button className="text-button" onClick={()=>workspace.navigate('leases',{leaseId:lease.id})}>Ver alquiler</button>
    </div>
  </section>;
}
