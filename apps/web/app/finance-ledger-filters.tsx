import { useState } from 'react';
import { buenosAiresDate, cents, decimal, institutions, type Currency } from '@salarivo/finance';
import { dateLabel, money } from './format';
import { MoneyValue, usePrivacyMode } from './privacy-mode';
import { EndpointMark, type Endpoint, type MoneyRouteData } from './finance-route';
import { totals, type FlowLeg } from './finance-flow-data';
import { readAmount } from './finance-controls';
import styles from './finance.module.css';
import s from './finance-flow.module.css';

export const emptySelection = {from:'',to:'',bank:'',merchant:'',min:'',max:'',since:'',until:'',flag:''};
type Selection = typeof emptySelection;
export type Line = {
  day:string; time:string; route:MoneyRouteData; paths:MoneyRouteData[];
  pending:boolean; watch:boolean; investment:boolean; rent:boolean; value:string|null; unit:string;
};

function limit(value:string) {
  if (!value.trim()) return;
  const form = new FormData();
  form.set('amount',value.trim());
  try {return cents(readAmount(form));} catch {return null;}
}
export function routeFilter(f:Selection) {
  const min=limit(f.min), max=limit(f.max);
  if (min===null || max===null || (min!==undefined && max!==undefined && min>max) || (f.since && f.until && f.since>f.until))
    return {error:true,match:()=>false};
  const q=f.merchant.trim().toLowerCase();
  return {error:false,match:(r:Line)=>{
    if ((f.since && r.day<f.since) || (f.until && (!r.day || r.day>f.until)) ||
      (f.flag==='review' && !r.pending) || (f.flag==='watch' && !r.watch) ||
      (f.flag==='investment' && !r.investment) || (f.flag==='housing' && !r.rent)) return false;
    if (min!==undefined || max!==undefined) {
      if (r.value===null || r.unit==='USDT') return false;
      const amount=cents(r.value);
      if ((min!==undefined && amount<min) || (max!==undefined && amount>max)) return false;
    }
    return r.paths.some(({from,to,instrument})=>(!f.from || from.id===f.from) && (!f.to || to.id===f.to) &&
      (!q || [from,to].some(e=>e.merchant?.toLowerCase().includes(q))) &&
      (!f.bank || [from.institutionId,to.institutionId,instrument?.institutionId].includes(f.bank)));
  }};
}

export function RouteFilters({options,selection:f,change}:{options:Map<string,Endpoint>[];selection:Selection;change:(next:Selection)=>void}) {
  const {enabled}=usePrivacyMode();
  const update=(key:keyof Selection,value:string)=>change({...f,[key]:value});
  const side=(field:'from'|'to',label:string,ends:Map<string,Endpoint>)=>{
    const selected=ends.get(f[field]);
    const values=[...ends.values()].sort((a,b)=>Number(!a.entity)-Number(!b.entity) || a.label.localeCompare(b.label,'es'));
    return <label>{label}<span className={s.picker}>{selected && <EndpointMark endpoint={selected} size={26}/>}
      <select aria-label={label} value={f[field]} onChange={e=>update(field,e.target.value)}>
        <option value="">Todos</option>
        {[...new Set([f[field],...values.map(e=>e.id)])].filter(Boolean).map(id=>{
          const e=ends.get(id);
          return <option value={id} key={id}>{e?.label ?? 'Sin coincidencias'}{e?.currency && !e.label.startsWith(e.currency+' ') && !e.label.endsWith(e.currency)?' · '+e.currency:''}</option>;
        })}
      </select></span></label>;
  };
  return <>
    {!enabled && <>
      {side('from','Origen',options[0])}{side('to','Destino',options[1])}
      <label>Entidad<select value={f.bank} onChange={e=>update('bank',e.target.value)}>
        <option value="">Todas</option>{institutions.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label>Comercio o proveedor<input type="search" value={f.merchant} onChange={e=>update('merchant',e.target.value)}/></label>
      <label>Importe mínimo<input inputMode="decimal" value={f.min} onChange={e=>update('min',e.target.value)}/></label>
      <label>Importe máximo<input inputMode="decimal" value={f.max} onChange={e=>update('max',e.target.value)}/></label>
    </>}
    <label>Desde el día<input type="date" value={f.since} onChange={e=>update('since',e.target.value)}/></label>
    <label>Hasta el día<input type="date" value={f.until} onChange={e=>update('until',e.target.value)}/></label>
    <label>Seguimiento<select value={f.flag} onChange={e=>update('flag',e.target.value)}>
      <option value="">Todos</option><option value="review">Por conciliar</option><option value="watch">Gastos que quiero controlar</option>
      <option value="investment">Inversiones</option><option value="housing">Alquiler y vivienda</option>
    </select></label>
  </>;
}

export function FilterTotals({rows}:{rows:(Line & {transfer?:{reversed?:boolean};entry?:{cancelled?:boolean;kind:string}})[]}) {
  const {enabled}=usePrivacyMode();
  if (enabled || !rows.length) return null;
  return <div className={s.stats}>
    {(['ARS','USD'] as const).map(unit=>{
      const active=rows.filter(r=>r.unit===unit && r.value!==null && !r.transfer?.reversed && !r.entry?.cancelled &&
        (r.transfer || r.entry) && r.entry?.kind!=='control');
      if (!active.length) return null;
      const values=active.map(r=>cents(r.value!));
      const total=values.reduce((a,b)=>a+b,0n), count=BigInt(values.length);
      const amount=(v:bigint)=>money(decimal(v),unit);
      const transfers=active.filter(r=>r.transfer);
      const days=active.map(r=>r.day).filter(Boolean).sort();
      return <details key={unit} className={styles.extra}>
        <summary>{values.length} {values.length===1?'importe':'importes'} · {transfers.length===active.length?'Transferido':'Importe bruto'} {amount(total)}</summary>
        <div className={s.figures}>
          <span>Promedio<b>{amount((total+count/2n)/count)}</b></span>
          <span>Mínimo<b>{amount(values.reduce((a,b)=>a<b?a:b))}</b></span>
          <span>Máximo<b>{amount(values.reduce((a,b)=>a>b?a:b))}</b></span>
        </div>
        {!!transfers.length && <p>Transferido · {amount(transfers.reduce((a,r)=>a+cents(r.value!),0n))}</p>}
        {!!days.length && <small>Primero · {dateLabel(days[0])} · Último · {dateLabel(days.at(-1))}</small>}
        <small>Importes de las filas, sin anulaciones ni controles. Para ver el consumo sin duplicar pagos, abrí Análisis.</small>
      </details>;
    })}
  </div>;
}

export function DayHeader({day,legs,account,unit}:{day:string;legs:FlowLeg[];account:string;unit:string}) {
  const [expanded,toggle]=useState(false);
  const {enabled}=usePrivacyMode();
  const today=buenosAiresDate(), yesterday=buenosAiresDate(new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString());
  const caption=day===today?'Hoy':day===yesterday?'Ayer':day?new Intl.DateTimeFormat('es-AR',{weekday:'long',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z')):'';
  const currencies=([...new Set(legs.map(l=>l.currency))] as Currency[]).filter(c=>!unit||unit===c);
  return <div className={s.day}><div className={styles.line}>
    <h3>{day?caption+' · '+dateLabel(day):'Sin fecha informada'}</h3>
    {!enabled && !!currencies.length && <button type="button" className="text-button" aria-expanded={expanded}
      onClick={()=>toggle(!expanded)}>{expanded?'Cerrar resumen':'Resumen diario'}</button>}
  </div>
    {!enabled && expanded && currencies.map(c=>{
      const t=totals(legs.filter(l=>l.currency===c),account);
      const show=(v:bigint)=><MoneyValue currency={c} value={decimal(v)}/>;
      return <div className={s.figures} key={c}>
        <span>Ingresos<b>{show(t.income)}</b></span><span>Gastos pagados<b>{show(t.spending+t.fees)}</b></span>
        <span>Transferencias<b>{show(t.internal)}</b></span><span>Neto en cuenta{account?'':'s'}<b>{show(t.net)}</b></span>
      </div>;
    })}
    {!enabled && expanded && <small>Operaciones efectivas del día dentro de la selección. El neto incluye pagos de deuda, reintegros y otras entradas.</small>}
  </div>;
}
