import { useState } from 'react';
import { cents, decimal, financeSummary, type Lease, type Movement } from '@salarivo/finance';
import { roundDivide } from '@salarivo/economic-data';
import { Check, field, readAmount } from './finance-controls';
import { money, periodLabel } from './format';
import { LeaseForm, type LeaseProps } from './finance-lease-forms';
import { sumMoney, type HousingMonth } from './finance-housing';
import styles from './finance.module.css';

type Scope = NonNullable<Lease['reserve']>['scope'];
export const reserveScopes = {rent:'Alquiler solo',fees:'Alquiler y expensas',total:'Costo integral',
  fixed:'Importe fijo',last:'Última liquidación confirmada',estimate:'Próxima estimación'};
const pending = (m:HousingMonth['items'][number]) => !m.excluded && ['pending','partial'].includes(m.status);

export function leaseReserve(month:HousingMonth,history:HousingMonth[],scope:Scope,value:string,margin:string) {
  const items=month.items.filter(m=>pending(m) && (m.housing!.part==='rent'||(scope==='fees'?m.housing!.part==='fee':
    scope!=='rent' && m.housing!.include!==false)));
  const last = history.filter(m=>m.period<=month.period && !m.estimated && m.total).at(-1);
  const base = scope==='fixed' ? value : scope==='last' ? last?.total : sumMoney(items.map(i=>i.remaining));
  const target = base ? decimal(roundDivide(cents(base)*(10000n+cents(margin)),10000n)) : null;
  return {items,target};
}

export function LeaseReserve({month,workspace,lease,history,done}:LeaseProps & {history:HousingMonth[]; done:()=>void}) {
  const {data,summary}=workspace;
  const [scope,setScope] = useState<Scope>(lease.reserve?.scope??'total');
  const [amount,setAmount] = useState(lease.reserve?.amount?.replace('.',',')??'');
  const [margin,setMargin] = useState(lease.reserve?.margin?.replace('.',',')??'');
  const [onPayday,enable] = useState(!!lease.reserve);
  const accounts=data.accounts.filter(a=>!a.archived && !a.excluded && a.currency===lease.currency);
  const [accountId,choose]=useState(lease.reserve?.accountId??accounts[0]?.id??'');
  const account=summary.accounts.find(a=>a.id===accountId);
  const read=(s:string)=>{const f=new FormData();f.set('amount',s);return readAmount(f);};
  function calculate(){
    const fixed = scope==='fixed'?read(amount):'0';
    const percent = margin ? read(margin) : '0';
    if (cents(percent)>10000n) throw new Error('Usá un margen de hasta 100 %.');
    const {items,target}=leaseReserve(month,history,scope,fixed,percent);
    const weights = items.map(i=>cents(i.remaining??i.reference??'0'));
    const weight = weights.reduce((a,b)=>a+b,0n);
    const total = target && cents(target);
    const changes:Movement[]=[];
    if (total && items.length) {
      let prior=0n,accum=0n;
      for(const [i,m] of items.entries()){
        const original=data.movements.find(x=>x.id===m.id)!;
        accum+=weights[i];
        const next = weight ? roundDivide(total*accum,weight) : i===0 ? total : prior;
        const share=next-prior; prior=next;
        if (share>0n) changes.push({...original,reserved:decimal(cents(m.paid)+share),reserveAccountId:accountId,released:false});
        else if (original.reserved && !original.reservationOnly) changes.push({...original,released:true});
      }
    }
    const map = new Map(changes.map(m=>[m.id,m]));
    const preview = changes.length ? financeSummary({...data,movements:data.movements.map(m=>map.get(m.id)??m)},month.period) : null;
    return {target,changes,fixed,percent,preview};
  }
  let plan:ReturnType<typeof calculate>|undefined;
  try {plan=calculate();} catch { /* Form validation shows the reason on submit. */ }
  const value=(n?:string|null)=>n==null?'Sin datos':money(n,lease.currency);
  const after = plan?.preview?.accounts.find(a=>a.id===accountId)?.available;
  const releasable = month.items.filter(m=>pending(m)&&cents(m.reservedRemaining)>0n&&!m.reservationOnly);
  return <section className="panel"><h2>Separar dinero</h2>
    <LeaseForm workspace={workspace} after={done} submit="Confirmar reserva" build={f=>{
      if (field(f,'action')==='release') return {movements:data.movements.filter(m=>releasable.some(r=>r.id===m.id)).map(m=>({...m,released:true}))};
      const result=calculate();
      const reserve = onPayday ? {scope,accountId,margin:result.percent,amount:scope==='fixed'?result.fixed:undefined} : undefined;
      if(onPayday&&!accountId) throw new Error('Elegí una cuenta para sugerir la reserva al cobrar.');
      if(scope==='fixed'&&cents(result.fixed)<=0n) throw new Error('Revisá el importe.');
      if(field(f,'action')!=='settings' && !result.changes.length) throw new Error('Revisá la estimación y los importes pendientes o guardá solo la preferencia.');
      return {leases:[{...lease,reserve}],...(field(f,'action')!=='settings'?{movements:result.changes}:{})};
    }}>
      <label>Acción<select name="action"><option value="hold">Reservar para {periodLabel(month.period)}</option>
        <option value="settings">Guardar solo la preferencia para el próximo cobro</option>
        {!!releasable.length&&<option value="release">Liberar reservas de vivienda del período</option>}
      </select></label>
      <label>Qué separar<select name="scope" value={scope} onChange={e=>setScope(e.target.value as Scope)}>
        {Object.entries(reserveScopes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></label>
      {scope==='fixed'&&<label>Importe fijo<input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
      <label>Margen adicional (%)<input inputMode="decimal" placeholder="0" value={margin} onChange={e=>setMargin(e.target.value)}/></label>
      <label>Cuenta para reservar<select name="account" value={accountId} onChange={e=>choose(e.target.value)}>
        <option value="">Sin cuenta específica</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}
      </select></label>
      <Check name="payday" checked={onPayday} onChange={enable}>Sugerirme separar el dinero del alquiler cuando cobre</Check>
      <div className={styles.note}>
        <p>Ya reservado en el período · {value(month.reserved)}</p>
        <p>Reserva propuesta · {value(plan?.target)}</p>
        <p>Disponible si reservás · {value(plan?.preview?.[lease.currency].available)}</p>
        {account && after && cents(after)<0n&&<p>En esa cuenta faltan {value(decimal(-cents(after)))} para cubrir las reservas.</p>}
        {!!plan?.changes.length && <small>Se actualizan las reservas de {plan.changes.map(m=>m.label).join(', ')}. Las demás se conservan.</small>}
      </div>
      <small>La reserva no mueve dinero. Una sugerencia al cobrar siempre requiere tu confirmación.</small>
    </LeaseForm>
  </section>;
}
