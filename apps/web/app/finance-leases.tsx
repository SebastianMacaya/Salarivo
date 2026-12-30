import { useState } from 'react';
import { addMonths, cents, decimal } from '@salarivo/finance';
import { dateLabel, money, periodLabel, timestampLabel } from './format';
import { MoneyValue, PercentageValue, usePrivacyMode } from './privacy-mode';
import { Empty, statusLabels, type Filters, type Item, type Workspace } from './finance-controls';
import { changeIn, housingBook, housingMetrics, housingParts, incomeLabels, mainLease, sumMoney, type HousingMonth } from './finance-housing';
import { FinanceAttachments } from './finance-attachments';
import { LeaseContract } from './finance-lease-contract';
import { LeaseImport } from './finance-lease-import';
import { LeaseScenarios } from './finance-lease-scenarios';
import { CreateLease, LeaseIncome, LeaseLine, type LeaseProps, type ServicePreset } from './finance-lease-forms';
import { LeaseReserve } from './finance-lease-reserve';
import { UpcomingUpdate, housingNotices, SeparateBills } from './finance-lease-notices';
import { RentalPayment } from './finance-rental';
import { ServiceChart } from './finance-service-chart';
import { serviceKind } from './finance-service-history';
import styles from './finance.module.css';
import ui from './finance-lease.module.css';

const tabs = {home:'Mi vivienda',history:'Historial',updates:'Aumentos',contract:'Contrato',simulator:'Simular aumento',
  comparison:'Evolución',projection:'Proyección',moving:'Simular mudanza'};
type View = keyof typeof tabs | 'reserve'|'line'|'income';
type Props = LeaseProps & {history:HousingMonth[];previous?:HousingMonth; go:(v:View,item?:Item|ServicePreset)=>void};
const percent = (v:string|null)=>v===null?'Sin datos':<PercentageValue value={v}/>;

export function Leases(workspace:Workspace & {filters:Filters}) {
  const {data,period,filters}=workspace;
  const { enabled:hidden } = usePrivacyMode();
  const [selected,choose]=useState(filters.leaseId??mainLease(data)?.id??data.leases[0]?.id??'');
  const [creating,create]=useState(!data.leases.length);
  const [view,select]=useState<View>(filters.reserveLease?'reserve':'home');
  const [line,edit]=useState<Item|ServicePreset>();
  if(hidden) return <Empty>Mostrá los importes para consultar tus alquileres y documentos.</Empty>;
  const lease = data.leases.find(l=>l.id===selected)??mainLease(data)??data.leases[0];
  const go:Props['go']=(v,item)=>{select(v);edit(item);window.scrollTo({top:0});};
  const pick=(id:string)=>{choose(id);create(false);go('home');workspace.navigate('leases',{leaseId:id});};
  if(!lease || creating) return <>
    {lease&&<button className="text-button" onClick={()=>pick(lease.id)}>← Volver a mi vivienda</button>}
    <CreateLease key={period} workspace={workspace} done={pick}/>
  </>;
  const {current:month,history,previous}=housingBook(workspace,lease);
  const props={workspace,lease,month,history,previous,go};
  const item=typeof line==='object'?line:undefined;
  const preset=typeof line==='string'?line:undefined;
  return <>
    <div className={ui.header}>
      <label>Vivienda<select value={lease.id} onChange={e=>pick(e.target.value)}>
        {data.leases.map(l=><option value={l.id} key={l.id}>{l.label}{l.primary && data.leases.length>1?' · Principal':''}{l.status==='archived'?' · Archivado':''}</option>)}
      </select></label>
      <button className="text-button" onClick={()=>create(true)}>+ Otro alquiler</button>
    </div>
    <div className={ui.nav} role="group" aria-label="Vistas de alquiler">
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(k=><button key={k} onClick={()=>go(k)} aria-pressed={view===k}>{tabs[k]}</button>)}
    </div>
    <div key={[lease.id,view,period].join('/')} className={ui.column}>
      {view==='home'?<Overview {...props}/>:view==='history'?<History {...props}/>:
        view==='contract'?<LeaseContract workspace={workspace} lease={lease}/>:
        view==='reserve'?<LeaseReserve {...props} done={()=>go('home')}/>:
        view==='line'?<section className={'panel '+ui.column}>
          <div className={ui.header}>
            <h2>{preset ? (preset==='Otro servicio'?'Agregar servicio':'Agregar '+preset) :
              item?.housing?.part==='service'?'Editar · '+item.label:item?'Actualizar importe':'Agregar concepto'}</h2>
            <button className="text-button" onClick={()=>go('home')}>Cancelar</button>
          </div>
          <small>{lease.label} · {periodLabel(period)}</small>
          <LeaseLine {...props} item={item} preset={preset} done={()=>go('home')}/></section>:
        view==='income'?<section className="panel"><h2>Referencia de ingresos</h2>
          <LeaseIncome {...props} done={()=>go('home')}/></section>:
        <LeaseScenarios workspace={workspace} lease={lease} history={history} income={month.income} view={view}/>}
    </div>
  </>;
}

const serviceIcons = {
  Luz:'M14 2 4 14h7l-1 8 10-12h-7z',
  Gas:'M12 22a8 8 0 0 1-8-8c0-3 1.8-5.5 4-7 0 2 1 3 2 3.5C12.5 8 13 5 12 2c5 3 8 7.5 8 12a8 8 0 0 1-8 8Zm0 0c-4 0-4-5 0-9 4 4 4 9 0 9Z',
  'Otro servicio':'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6m-6 5h4',
};
function ServiceIcon({kind}:{kind:ServicePreset}) {
  return <span className={ui.serviceIcon} data-kind={kind}>
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={serviceIcons[kind]}/>
    </svg>
  </span>;
}

function MonthlyServices({month,lease,go}:Pick<Props,'month'|'lease'|'go'>) {
  const services=month.items.filter(m=>m.housing?.part==='service').map(m=>({m,kind:serviceKind(m)}));
  const choices:ServicePreset[]=['Luz','Gas','Otro servicio'];
  return <section className={'panel '+ui.services} aria-label="Servicios del mes">
    <div className={ui.header}><h2>Servicios del mes</h2><small>{periodLabel(month.period)}</small></div>
    <div className={ui.serviceActions}>
      {choices.filter(k=>k==='Otro servicio'||!services.some(s=>s.kind===k)).map(k=>
        <button key={k} type="button" aria-label={k==='Otro servicio'?'Agregar otro servicio':'Agregar '+k} onClick={()=>go('line',k)}>
          <ServiceIcon kind={k}/><span>+ {k}</span>
        </button>)}
    </div>
    {services.map(({m,kind})=>{
      const h=m.housing!;
      return <button key={m.id} type="button" className={ui.serviceRow} aria-label={'Editar '+m.label} onClick={()=>go('line',m)}>
        <ServiceIcon kind={kind}/>
        <span><strong>{m.label}</strong>
          {h.provider&&<small>{h.provider}</small>}
          {h.units&&<small>{h.units.replace('.',',')} {h.unit}</small>}
        </span>
        <span><strong>{m.amount?money(m.amount,lease.currency):'Por confirmar'}</strong>
          <small>{m.certainty!=='confirmed'?'Estimado':h.settledExternally?'Pagado al proveedor':statusLabels[m.status]}</small>
          {h.include===false&&<small>Fuera del total</small>}
        </span>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="m15 5 4 4M4 16 17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z"/>
        </svg>
      </button>;
    })}
  </section>;
}

function Overview({workspace,lease,month,previous,go,history:months}:Props) {
  const {data,rentals,open}=workspace;
  const {items,total,rent,income,settlement}=month;
  const costs = housingMetrics(total,income,lease.income?.target);
  const rental = items.find(m=>m.housing?.part==='rent');
  const grouped = items.find(m=>m.housing!.joint && rentals.byItem.has(m.id));
  const batch = grouped && rentals.byItem.get(grouped.id);
  const alerts = housingNotices(workspace,lease,month);
  const targetIds=new Set(items.map(m=>m.id));
  const history = [...rentals.byPayment.values()].filter(ps=>ps.some(p=>targetIds.has(p.movementId)));
  const value=(n:string|null)=>n===null?'Por confirmar':money(n,lease.currency);
  const label=incomeLabels[lease.income?.mode??'salary'];
  const shareOfRent=housingMetrics(rent,income).share;
  return <div className={ui.layout}>
    <div className={ui.column}>
      <section className={ui.hero} aria-label="Costo de vivienda">
        <div className={ui.row}><span className={ui.tag}>Mi vivienda · {periodLabel(month.period)}</span>
          <strong>{settlement.status}</strong></div>
        <strong className={ui.amount}>{value(settlement.total)}</strong>
        {settlement.paid!=='0.00' && settlement.pending!=='0.00' &&
          <p>Pagaste {value(settlement.paid)} · Resta del alquiler {value(settlement.pending)}</p>}
        {settlement.due && <small>Vencimiento del alquiler · {dateLabel(settlement.due)}</small>}
        <SeparateBills month={month} currency={lease.currency}/>
        <p>{month.estimated?'Costo mensual estimado':'Costo mensual'}{total!==settlement.total&&<> · <strong>{value(total)}</strong></>}
          {costs.share&&<> · {percent(costs.share)} del ingreso de referencia</>}</p>
        {costs.share&&<div aria-hidden="true" className={ui.track}>
          <span style={{width:Math.min(100,Number(shareOfRent))+'%'}}/>
          <span style={{width:Math.max(0,Math.min(100,Number(costs.share))-Number(shareOfRent))+'%'}}/>
        </div>}
        <div className={ui.facts}>
          <span><small>Alquiler</small><strong>{value(rent)}</strong><small>{percent(shareOfRent)} del ingreso</small></span>
          <span><small>Gastos adicionales</small><strong>{value(total&&rent?decimal(cents(total)-cents(rent)):null)}</strong></span>
        </div>
        <small>Próximo ajuste · {lease.nextUpdate?dateLabel(lease.nextUpdate):'Fecha por confirmar'}</small>
        {month.reserved!=='0.00'&&<small>Reservado · {value(month.reserved)}</small>}
        <div className={ui.actions}>
          {!!batch?.pending.length&&<button onClick={()=>open({type:'payment',items:batch.pending,rent:true})}>Ya lo pagué</button>}
          <button onClick={()=>go('reserve')}>Separar dinero</button>
        </div>
      </section>
      <div className={ui.actions}>
        <button className="button secondary" onClick={()=>go('line',rental)}>{rental?'Actualizar importe':'Cargar alquiler'}</button>
        <LeaseImport workspace={workspace} lease={lease} mode="statement"/>
      </div>
      <UpcomingUpdate workspace={workspace} lease={lease} go={()=>go('updates')}/>
      {alerts.map(t=><div key={t} className={ui.notice}>{t} <button className={ui.link} onClick={()=>go(/índices|ajuste|actualización/i.test(t)?'updates':/renovación|contrato|depósito/i.test(t)?'contract':'reserve')}>Revisar</button></div>)}
      <section className="panel">
        <div className={ui.header}><h2>Cómo impacta en tu sueldo</h2><button className="text-button" onClick={()=>go('income')}>Cambiar referencia</button></div>
        <p>{label} · {month.incomePeriod?periodLabel(month.incomePeriod):'Sin período'}</p>
        <strong>{income?value(income):'Falta un ingreso compatible'}</strong>
        {costs.left!==null ? <>
          <div className={ui.row}>Después de vivienda <strong>{value(costs.left)}</strong></div>
          <div className={ui.row}>Días de ingreso <strong>{costs.days?.replace('.',',')} de 30</strong></div>
          {costs.required&&<div className={ui.row}>Ingreso para tu objetivo de {percent(lease.income?.target??null)} <strong>{value(costs.required)}</strong></div>}
          <small>Falta descontar tarjetas, préstamos y otros gastos. Consultá tu disponible en Resumen.</small>
        </>:<small>Completá el alquiler y un ingreso mayor que cero para calcular los indicadores.</small>}
      </section>
    </div>
    <div className={ui.servicesColumn}>
      <MonthlyServices month={month} lease={lease} go={go}/>
      <ServiceChart history={months} period={month.period} currency={lease.currency}/>
      <section className={'panel '+ui.list}>
        <div className={ui.toolbar}><h2>Alquiler y servicios</h2>
          <button className="text-button" onClick={()=>go('line')}>+ Agregar concepto</button></div>
        {!items.length&&<Empty>No hay conceptos vinculados a este período. Podés incorporar los gastos existentes.</Empty>}
        {items.slice().sort((a,b)=>Number(b.housing!.part==='rent')-Number(a.housing!.part==='rent')).map(m=>{
          const h=m.housing!;
          const old=previous?.items.find(x=>x.housing?.part===h.part && (h.part==='rent'||x.label===m.label));
          const delta=changeIn(m.amount,old?.amount??null);
          return <details key={m.id}>
            <summary>
              <div className={ui.row}><strong>{m.label}</strong><strong>{value(m.amount)}</strong></div>
              <small>{m.certainty==='confirmed'?'Confirmado · '+statusLabels[m.status]:'Estimado'}
                {income&&m.amount&&<> · {percent(housingMetrics(m.amount,income).share)} del ingreso</>}
                {delta&&<> · {percent(delta)} vs. mes anterior</>}</small>
            </summary>
            <small>{housingParts[h.part]} · {h.joint?'Pago conjunto':'Pago independiente'}{h.include===false?' · Fuera del costo integral':''}</small>
            {h.settledExternally&&<small>Pagado al proveedor sin descontar dinero de tus cuentas.</small>}
            <small>Vencimiento · {m.due?dateLabel(m.due):'Pendiente'}{h.provider&&' · '+h.provider}</small>
            <small>Fuente · {h.statementKey?'Liquidación':m.source==='initial'?'Carga inicial':m.source==='projection'?'Proyección':'Registro personal'} · {timestampLabel(m.updatedAt)}</small>
            {h.referencePeriod&&<small>Referencia · {periodLabel(h.referencePeriod)}</small>}
            {m.originalAmount&&m.originalAmount!==m.amount&&<small>Previsto · {value(m.originalAmount)}</small>}
            {m.paid!=='0.00'&&<small>Pagado · {value(m.paid)}</small>}
            {h.units&&<small>Consumo · {h.units} {h.unit}</small>}
            <div className={styles.actions}>
              <button className="text-button" onClick={()=>go('line',m)}>Editar concepto</button>
              {m.status!=='paid'&&<button className="text-button" onClick={()=>open({type:'reserve',item:data.movements.find(x=>x.id===m.id)})}>Reservar concepto</button>}
              {!h.joint&&m.status!=='paid'&&<button className="button compact" onClick={()=>open({type:'payment',items:[m]})}>Pagar concepto</button>}
              <FinanceAttachments movementIds={[m.id]} label={m.label}/>
              <button className="text-button" onClick={()=>workspace.navigate('movements',{ids:[m.id]})}>Ver movimiento</button>
            </div>
          </details>;
        })}
        {batch&&<div className={ui.row}><span>Pago conjunto · {batch.items.length} conceptos</span>
          <FinanceAttachments movementIds={batch.items.map(m=>m.id)} label="liquidación conjunta"/></div>}
        {history.map(ps=><RentalPayment key={ps[0].id} workspace={workspace} payments={ps}/>)}
      </section>
      <section className="panel"><h2>Archivos de la vivienda</h2>
        <p>Guardá el contrato y sus renovaciones acá. Cada concepto y pago también tiene sus propios adjuntos.</p>
        <FinanceAttachments leaseIds={[lease.id]} label={lease.label}/>
      </section>
    </div>
  </div>;
}

function History({workspace,lease,month,history,go}:Props) {
  const [table,toggle] = useState(false);
  const [year,change]=useState(month.period.slice(0,4));
  const rows = history.filter(m=>!year || m.period.startsWith(year));
  const val=(v:string|null)=>v===null?'Sin dato':<MoneyValue currency={lease.currency} value={v}/>;
  return <section className={'panel '+ui.list}>
    <div className={ui.toolbar}><h2>Pagos e historial</h2>
      <label>Año<select value={year} onChange={e=>change(e.target.value)}>
        <option value="">Todo el contrato</option>
        {[...new Set([month,...history].map(m=>m.period.slice(0,4)))].sort().reverse().map(y=><option key={y}>{y}</option>)}
      </select></label>
      <button className="text-button" onClick={()=>toggle(!table)}>{table?'Lista':'Tabla'}</button>
      <button className="text-button" onClick={()=>go('comparison')}>Ver gráfico</button>
    </div>
    <div className={ui.row}>Pagado {year?'en los períodos del año':'desde el inicio'} <strong>{val(rows.length?sumMoney(rows.map(m=>m.paid)):null)}</strong></div>
    <div className={ui.row}>Total de meses con importe · incluye estimaciones <strong>{val(rows.some(m=>m.total)?sumMoney(rows.flatMap(m=>m.total?[m.total]:[])):null)}</strong></div>
    <small>{rows.filter(m=>!m.missing).length} períodos con total conocido{year?' de 12':''}. Los faltantes quedan fuera de la suma.</small>
    {table?<div className={ui.table}><table><thead><tr>{['Mes','Alquiler','Expensas','Servicios','Total','Ingreso','Esfuerzo','Estado'].map(col=><th key={col}>{col}</th>)}</tr></thead>
      <tbody>{rows.map(m=><tr key={m.period}><td>{periodLabel(m.period)}</td><td>{val(m.rent)}</td><td>{val(m.fees)}</td>
        <td>{val(m.services)}</td><td>{val(m.total)}{m.estimated&&' (est.)'}</td><td>{val(m.income)}</td>
        <td>{percent(housingMetrics(m.total,m.income).share)}</td><td>{m.settlement.status}<SeparateBills month={m} currency={lease.currency}/></td></tr>)}</tbody></table></div>:
      rows.slice().reverse().map(m=>{
        const delta=(n:number)=>changeIn(m.total,history.find(x=>x.period===addMonths(m.period,n))?.total??null);
        return <article key={m.period}>
          <div className={ui.row}><strong>{periodLabel(m.period)}</strong><strong>{val(m.total)}</strong></div>
          <small>{m.settlement.status}{m.settlement.lastPayment&&' · '+timestampLabel(m.settlement.lastPayment)}</small>
          <SeparateBills month={m} currency={lease.currency}/>
          <small>{m.missing?'Costo mensual incompleto':m.estimated?'Costo mensual estimado':'Costo mensual confirmado'}</small>
          <p>Alquiler {val(m.rent)} · Expensas {val(m.fees)} · Servicios y otros {val(m.services)}</p>
          <small>Ingreso {val(m.income)} · Esfuerzo {percent(housingMetrics(m.total,m.income).share)}</small>
          <small>Mensual {percent(delta(-1))} · Interanual {percent(delta(-12))}</small>
          <div className={styles.actions}>
            <button className="text-button" onClick={()=>{go('home');workspace.navigate('leases',{leaseId:lease.id},m.period);}}>Ver período</button>
            <FinanceAttachments movementIds={m.items.map(i=>i.id)} label={periodLabel(m.period)}/>
          </div>
        </article>;
      })}
    {!rows.length&&<Empty>No hay períodos registrados para este año.</Empty>}
    <button className="text-button" onClick={()=>go('line')}>Completar historial desde {periodLabel(month.period)}</button>
  </section>;
}
