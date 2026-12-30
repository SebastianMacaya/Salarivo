import { useMemo, useState } from 'react';
import { cents, decimal, ratio, type Currency, type FinanceData, type Payment } from '@salarivo/finance';
import { categoryName, CategoryOptions, Progress, type Workspace } from './finance-controls';
import { MoneyValue, usePrivacyMode } from './privacy-mode';
import { periodLabel, dateLabel } from './format';
import { SourcePicker } from './finance-source-picker';
import { cashLegs, consumptionLegs, flowLabels, forAccount, totals, type FlowLeg } from './finance-flow-data';
import { EndpointMark, MoneyRoute, routeFor, type Endpoint } from './finance-route';
import s from './finance-flow.module.css';
import styles from './finance.module.css';

function connection(data:FinanceData, l:FlowLeg, payments:Payment[] = []) {
  const result = routeFor(data,l.record,l.payment,payments);
  return l.kind === 'fee' ? {...result,to:{id:'fee',label:'Comisiones'} as Endpoint} : result;
}

type Group = {from:Endpoint;to:Endpoint; label:string; legs:FlowLeg[]; amount:bigint};
function Connections({workspace, legs, by, currency}:{workspace:Workspace;legs:FlowLeg[];by:'source'|'target'|'path'|'category';currency:Currency}) {
  const { data,navigate } = workspace;
  const [limit,more] = useState(6);
  const groups = new Map<string,Group>();
  const payments = new Map<string,Payment[]>();
  for (const p of data.payments) if (!p.reversed) {
    if (!payments.has(p.movementId)) payments.set(p.movementId,[]);
    payments.get(p.movementId)!.push(p);
  }
  for (const l of legs) {
    const {from,to} = connection(data,l,payments.get(l.record.id));
    const key = by==='source' ? from.id : by==='target' ? to.id : by==='category' ?
      JSON.stringify([l.category,l.kind]) : JSON.stringify([from.id,to.id,l.kind,l.side]);
    const g = groups.get(key) ?? {from,to,label:by==='category'?categoryName(data,l.category):flowLabels[l.kind],legs:[],amount:0n};
    g.legs.push(l);
    g.amount+=l.amount;
    groups.set(key,g);
  }
  const sorted = [...groups].sort(([,a],[,b])=>a.amount===b.amount?0:a.amount>b.amount?-1:1);
  const total = decimal(legs.reduce((sum,l)=>sum+l.amount,0n));
  if (!groups.size) return <small>Sin operaciones para esta selección.</small>;
  return <div className={s.connections}>
    {sorted.slice(0,limit).map(([key,g])=>{
      const ids = [...new Set(g.legs.map(l=>l.record.id))];
      const single = by==='source' ? g.from : by==='target'?g.to:undefined;
      const label = single?.label ?? (by==='category' ? g.label : g.from.label+' → '+g.to.label);
      const kind = [...new Set(g.legs.map(l=>flowLabels[l.kind]))].join(' · ');
      return <button type="button" className={s.connection} key={key} onClick={()=>navigate('movements',{ids,allPeriods:true})}>
        <span className={s.marks}>{by==='path' && <EndpointMark endpoint={g.from} size={28}/>}<EndpointMark endpoint={single ?? g.to} size={28}/></span>
        <span className={s.destination}><strong>{label}</strong><small>{kind}</small></span>
        <b><MoneyValue value={decimal(g.amount)} currency={currency}/></b>
        <Progress percent={ratio(decimal(g.amount),total)}/>
      </button>;
    })}
    {sorted.length>limit && <button className="text-button" onClick={()=>more(limit+12)}>Ver más conexiones ({sorted.length-limit})</button>}
  </div>;
}

const scopes = {period:'Período financiero',month:'Mes calendario',year:'Año calendario'} as const;
type Mode = 'cash'|'consumption';
export function FlowAnalysis({workspace,currency,accountId}:{workspace:Workspace;currency:Currency;accountId?:string}) {
  const {data,period,summary}=workspace;
  const {enabled:hidden}=usePrivacyMode();
  const [scope,setScope]=useState<keyof typeof scopes>('period');
  const [source,choose]=useState('');
  const [category,setCategory]=useState('');
  const [mode,change]=useState<Mode>('cash');
  const [kind,setKind]=useState('');
  const [byCategory,group]=useState(false);
  const account=accountId ?? source;
  const active=summary.accounts.find(a=>a.id===account);
  const base=useMemo(()=>hidden?[]:mode==='cash'?cashLegs(data,summary.allItems,summary.asOf):consumptionLegs(summary.allItems),
    [data,summary,hidden,mode]);
  if (hidden) return null;
  const value=(n:bigint)=><MoneyValue value={decimal(n)} currency={currency}/>;
  const matches=base.filter(l=>l.currency===currency && (scope==='period' ? l.period===period :
    l.day.startsWith(scope==='month'?period:period.slice(0,4))) && (!category || category===l.category) && forAccount(l,account));
  const visible=matches.filter(l=>!kind || l.kind===kind);
  const t=totals(visible,account);
  const filtered=!!category || !!kind;
  const incoming=visible.filter(l=>l.side!=='out' && (!account || account===l.to));
  const outgoing=visible.filter(l=>l.side!=='in' && (!account || account===l.from));
  const heading=scope==='year'?period.slice(0,4):periodLabel(period);
  const tabs=(['cash','consumption'] as const).map(m=><button type="button" key={m} aria-pressed={mode===m}
    onClick={()=>{change(m);setKind('');choose('');group(false);}}>{m==='cash'?'Dinero movido':'Consumo final'}</button>);
  const content=<>
    <div className={styles.line}><h2>¿A dónde fue mi dinero?</h2><small>{heading} · {currency}</small></div>
    {!accountId && <div className={styles.switcher+' '+s.perspective} role="group" aria-label="Perspectiva del flujo">{tabs}</div>}
    <details className={styles.extra}><summary>Filtrar flujo{(filtered || source || scope!=='period')?' · Activo':''}</summary>
    <div className={styles.filters}>
      <label>Ventana del flujo<select value={scope} onChange={e=>setScope(e.target.value as keyof typeof scopes)}>
        {Object.entries(scopes).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
      {!accountId && mode==='cash' && <SourcePicker label="Cuenta del flujo" workspace={workspace} accounts={data.accounts.filter(a=>a.currency===currency)}
        value={account} onChange={choose} empty="Todas mis cuentas"/>}
      <label>Categoría del flujo<select value={category} onChange={e=>setCategory(e.target.value)}>
        <option value="">Todas</option><CategoryOptions data={data}/></select></label>
      <label>Operaciones del flujo<select value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="">Todas</option>{Object.entries(flowLabels).filter(([k])=>k===kind || matches.some(l=>l.kind===k)).map(([k,v])=>
          <option value={k} key={k}>{v}</option>)}</select></label>
    </div>
    </details>
    <div className={s.figures}>
      {mode==='cash'?<>
        <span>Entradas<b>{value(t.incoming)}</b></span><span>Salidas<b>{value(t.outgoing)}</b></span>
        <span>Flujo neto{filtered?' filtrado':''}<b>{value(t.net)}</b></span>
      </>:<><span>Consumos<b>{value(t.spending)}</b></span><span>Reintegros<b>{value(t.incoming)}</b></span><span>Consumo neto<b>{value(-t.net)}</b></span></>}
    </div>
    {mode==='cash' && <>
      <details className={styles.extra}><summary>Desglose de entradas y salidas</summary>
      <div className={s.caption}>Ingresos {value(t.income)} · Gastos {value(t.spending)} · Deudas {value(t.debt)} ·
        Transferencias propias {value(t.internal)} · Comisiones {value(t.fees)}</div>
      <small>Los traspasos propios generan una entrada y una salida. Solo la comisión reduce el total en una misma moneda. Cada conversión se muestra en su moneda. El flujo neto no incluye ajustes de saldo.</small>
      </details>
      {active && <small>Hoy · Saldo actual <MoneyValue value={active.amount} currency={currency}/> · Reservado <MoneyValue value={active.reserved} currency={currency}/>
        {data.balances.some(b=>b.accountId===active.id && b.treatment==='review') && ' · Hay diferencias pendientes de revisar'}</small>}
    </>}
    {account ? <>
      <h3>Principales destinos de tu dinero</h3><Connections by="target" workspace={workspace} legs={outgoing} currency={currency}/>
      <h3>¿De dónde recibiste dinero?</h3><Connections by="source" workspace={workspace} legs={incoming} currency={currency}/>
    </> : <>
      <div className={styles.line}><h3>{byCategory?'Distribución por categoría':'Recorridos'}</h3>
        <button type="button" className="text-button" onClick={()=>group(!byCategory)}>{byCategory?'Ver recorridos':'Agrupar por categoría'}</button></div>
      {mode==='consumption' && <small>Compras y gastos confirmados menos reintegros. El pago del resumen queda en Dinero movido. Los filtros de calendario requieren fecha de operación.</small>}
      <Connections by={byCategory?'category':'path'} workspace={workspace} legs={visible} currency={currency}/>
    </>}
  </>;
  return accountId ? <div className={styles.stack}>{content}</div> : <section className={'panel '+styles.stack+' '+s.flow}>{content}</section>;
}

export function Recent({workspace,currency}:{workspace:Workspace;currency:Currency}) {
  const {data,summary,navigate}=workspace;
  const {enabled}=usePrivacyMode();
  if (enabled) return null;
  const seen=new Set<string>();
  const rows=cashLegs(data,summary.allItems,summary.asOf).filter(l=>l.currency===currency && l.kind!=='fee')
    .sort((a,b)=>b.day.localeCompare(a.day) || (b.payment?.at ?? ('at' in b.record?b.record.at:'')).localeCompare(a.payment?.at ?? ('at' in a.record?a.record.at:'')))
    .filter(l=>{
      const id=l.payment?.rent?l.payment.groupId ?? l.record.id:l.payment?.id ?? l.record.id;
      if (seen.has(id)) return false;
      seen.add(id);return true;
    }).slice(0,4);
  if (!rows.length) return null;
  return <section className="panel"><div className={styles.line}><h2>Últimas operaciones</h2>
    <button className="text-button" onClick={()=>navigate('movements',{allPeriods:true})}>Ver historial</button></div>
    {rows.map(l=>{
      const batch=l.payment?.rent && l.payment.groupId ? workspace.rentals.byPayment.get(l.payment.groupId):undefined;
      const amount=batch?batch.reduce((sum,p)=>sum+cents(p.amount),0n):l.payment?cents(l.payment.debit ?? l.payment.amount):l.amount;
      return <button key={l.payment?.id ?? l.record.id} className={styles.listButton} onClick={()=>navigate('movements',{allPeriods:true,ids:batch?.map(p=>p.movementId) ?? [l.record.id]})}>
        <span><MoneyRoute data={data} record={l.record} payment={l.payment} variant="compact"/><small>{dateLabel(l.day)} · {flowLabels[l.kind]}</small></span>
        <strong><MoneyValue currency={currency} value={decimal(amount)}/></strong>
      </button>;
    })}
  </section>;
}
