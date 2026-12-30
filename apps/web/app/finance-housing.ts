import { roundDivide } from '@salarivo/economic-data';
import {
  addMonths, buenosAiresDate, cents, decimal, financialPeriod, ratio, scenarioAmount, type FinanceData, type Lease,
} from '@salarivo/finance';
import type { Item, Workspace } from './finance-controls';

export type HousingMonth = {
  period:string; items:Item[]; rent:string|null; fees:string|null; services:string|null; total:string|null;
  income:string|null; incomePeriod?:string; estimated:boolean; paid:string; reserved:string; pending:string|null;
  associated:string|null; missing:boolean; settlement:ReturnType<typeof housingSettlement>;
};
export const incomeLabels = {
  salary:'Último sueldo acreditado', receipt:'Último recibo confirmado', three:'Promedio de 3 meses',
  six:'Promedio de 6 meses', usual:'Ingreso habitual', month:'Ingresos del período',
  family:'Ingreso familiar', manual:'Referencia manual', future:'Sueldo proyectado',
};
export const housingParts = {rent:'Alquiler',fee:'Expensas',service:'Servicio',other:'Otro concepto'};

export const sumMoney = (values:(string|null)[]) => values.some(v=>v===null) ? null :
  decimal(values.reduce((n,v)=>n+cents(v!),0n));

// The housing cost includes independently billed services. Only the rent and
// its joint charges determine whether the monthly settlement was paid.
function housingSettlement(items:Item[],times:Map<string,string>) {
  const active = items.filter(m=>!m.excluded && !m.historical);
  const joint = (m:Item)=>m.housing!.joint || m.housing!.part==='rent';
  const rows = active.filter(joint);
  const open = rows.filter(m=>m.status==='pending' || m.status==='partial');
  const paid = sumMoney(rows.map(m=>m.paid))!;
  const estimated = open.some(m=>m.certainty!=='confirmed' || m.amount===null);
  const status = !rows.length ? 'Sin liquidación' : !open.length ? 'Alquiler pagado' :
    estimated ? 'Alquiler por confirmar' : paid!=='0.00' ? 'Pago parcial de alquiler' : 'Alquiler pendiente';
  const separate = active.filter(m=>!joint(m) && (m.status==='pending' || m.status==='partial')).map(m=>({
    id:m.id, label:m.label, remaining:m.amount===null ? null : m.remaining,
    estimated:m.certainty!=='confirmed', due:m.due, included:m.housing!.include!==false,
  }));
  return {
    status, paid, separate, total:rows.length ? sumMoney(rows.map(m=>m.amount)) : null,
    pending:estimated ? null : sumMoney(open.map(m=>m.remaining)),
    due:open.flatMap(m=>m.due && m.certainty==='confirmed' ? [m.due] : []).sort()[0],
    lastPayment:rows.map(m=>times.get(m.id)).filter((s):s is string=>!!s).sort().at(-1),
  };
}

export const changeIn = (value:string|null, prior:string|null) => value && prior ?
  ratio(decimal(cents(value)-cents(prior)),prior) : null;
export function housingMetrics(amount:string|null, income:string|null, target?:string) {
  const cost = amount===null ? null : cents(amount);
  const known = cost!==null && income && cents(income)>0n;
  return {
    share:known ? ratio(amount!,income!) : null,
    days:known ? decimal(roundDivide(cost*3000n,cents(income!))) : null,
    left:known ? decimal(cents(income!)-cost) : null,
    required:cost!==null && target && cents(target)>0n ? decimal(roundDivide(cost*10000n,cents(target))) : null,
  };
}
export function mainLease(data:FinanceData) {
  const available = data.leases.filter(l=>l.status==='active');
  return available.find(l=>l.primary) ?? available[0];
}

export function housingIncome(data:FinanceData,lease:Lease,asOf:string) {
  const config = lease.income;
  const mode = config?.mode ?? 'salary';
  const receipts = data.receipts.filter(r=>r.currency===lease.currency && r.net && cents(r.net)>0n &&
    (r.type==='NORMAL'||config?.extra));
  const receiptTotals = new Map<string,bigint>();
  for (const r of receipts) receiptTotals.set(r.period,(receiptTotals.get(r.period)??0n)+cents(r.net!));
  const periods = [...receiptTotals.keys()].sort().reverse();
  const accepted = new Set(receipts.map(r=>r.documentId));
  const incomes = new Map(data.movements.filter(m=>m.kind==='income' && !m.cancelled && m.incomeType!=='loan'
    && m.currency===lease.currency && m.certainty==='confirmed').map(m=>[m.id,m]));
  const credits = data.payments.filter(p=>!p.reversed && p.at<=asOf && incomes.has(p.movementId))
    .sort((a,b)=>b.at.localeCompare(a.at)).map(p=>({amount:p.amount, movement:incomes.get(p.movementId)!,
      period:financialPeriod(buenosAiresDate(p.at),data.settings)}));
  return (period:string,exact=false):{value:string|null;period?:string} => {
    const empty = {value:null};
    if (mode==='future' && config?.scenarioId) {
      const s = data.scenarios.find(s=>s.id===config.scenarioId && !s.archived && s.type==='salary');
      return s ? {value:scenarioAmount(s,period),period} : empty;
    }
    if (['usual','manual','family','future'].includes(mode)) {
      if (exact && config?.period!==period) return empty;
      return {value:config?.amount ?? null,period:config?.period};
    }
    if (mode==='month') {
      const amounts = credits.filter(p=>p.period===period).map(p=>p.amount);
      return amounts.length ? {value:sumMoney(amounts),period} : empty;
    }
    if (mode==='salary') {
      const credit = credits.find(p=>p.period<=period && (!exact || p.period===period) &&
        (p.movement.incomeType==='salary'||p.movement.documentId) &&
        (!p.movement.documentId || accepted.has(p.movement.documentId)));
      return credit ? {value:credit.amount,period:credit.period} : empty;
    }
    const last = periods.find(p=>p<=period);
    if (!last || (exact && period!==last)) return empty;
    const length = mode==='three' ? 3 : mode==='six' ? 6 : 1;
    const values = Array.from({length},(_,i)=>receiptTotals.get(addMonths(last,-i)));
    if (values.some(n=>n===undefined)) return empty;
    return {value:decimal(roundDivide(values.reduce<bigint>((a,x)=>a+x!,0n),BigInt(length))),period:last};
  };
}

export function housingBook({summary,data,period}:Pick<Workspace,'summary'|'data'|'period'>,lease:Lease) {
  const months = new Map<string,Item[]>();
  const times = new Map<string,string>();
  for (const p of data.payments) if (!p.reversed && p.at<=summary.asOf && p.at>(times.get(p.movementId)??'')) times.set(p.movementId,p.at);
  for (const item of summary.allItems) {
    if (item.cancelled || item.housing?.leaseId!==lease.id || item.status==='cancelled') continue;
    const rows = months.get(item.period) ?? [];
    rows.push(item); months.set(item.period,rows);
  }
  const resolve = housingIncome(data,lease,summary.asOf);
  function build(p:string,exact:boolean):HousingMonth {
    const items = months.get(p) ?? [];
    const included = items.filter(m=>m.housing!.include!==false || m.housing!.part==='rent');
    const rent = included.find(m=>m.housing!.part==='rent')?.amount ?? null;
    const sum = (part:'fee'|'service')=>sumMoney(included.filter(m=>part==='fee' ? m.housing!.part==='fee' :
      ['service','other'].includes(m.housing!.part)).map(m=>m.amount));
    const total = rent===null ? null : sumMoney(included.map(m=>m.amount));
    const ref = resolve(p,exact);
    return {period:p,items,rent,fees:sum('fee'),services:sum('service'),total,income:ref.value,incomePeriod:ref.period,
      associated:rent===null ? null : sumMoney(included.filter(m=>m.housing!.joint || m.housing!.part==='rent').map(m=>m.amount)),
      estimated:included.some(m=>m.certainty!=='confirmed'),missing:total===null,
      paid:sumMoney(items.map(m=>m.paid))!, reserved:sumMoney(items.map(m=>m.reservedRemaining))!,
      pending:items.length ? sumMoney(items.map(m=>m.amount===null?null:m.remaining)) : null,
      settlement:housingSettlement(items,times),
    };
  }
  const history = [...months.keys()].sort().map(p=>build(p,true));
  return {current:build(period,false),history,previous:history.find(m=>m.period===addMonths(period,-1))};
}

export function dueInPeriod(period:string,day?:number) {
  if (!day) return undefined;
  const last = new Date(Date.parse(addMonths(period,1)+'-01')-86400000).getUTCDate();
  return period+'-'+String(Math.min(day,last)).padStart(2,'0');
}
