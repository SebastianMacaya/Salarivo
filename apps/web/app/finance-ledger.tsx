import { RentalRow, RentalPayment } from './finance-rental';
import { FinanceAttachments } from './finance-attachments';
import { SourcePicker } from './finance-source-picker';
import { MoneyRoute, routeFor, type Endpoint } from './finance-route';
import { DayHeader, emptySelection, FilterTotals, routeFilter, RouteFilters, type Line } from './finance-ledger-filters';
import { cashLegs, forAccount, type FlowLeg } from './finance-flow-data';
import { eventLabels } from './finance-habit-forms';
import { Journey } from './finance-journey';
import { CorrectMovement } from './finance-correction';
import ui from './finance-flow.module.css';
import { Fragment, useMemo, useState } from 'react';
import {
  amountOf, buenosAiresDate, cents, cycleKey, decimal, financialPeriod, isCardLine, reviewIds, settlementResult, type HabitEvent,
  type Currency, type Movement, type Transfer,
} from '@salarivo/finance';
import { canMark, mark, personalUses } from './finance-habit-mark';
import { incomeSources } from './finance-entry';
import { dateLabel, money, periodLabel, timestampLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { CategoryOptions, Empty, categoryName, currencies, kinds, localTime, statusLabels, unclassified,
  type Filters, type Item, type Workspace } from './finance-controls';
import styles from './finance.module.css';

const isConsumption = (row: Movement) => row.kind === 'expense' || row.kind === 'refund' || isCardLine(row);
export const needsCategory = (row: Item) => (!(row.reservationOnly || row.kind === 'refund' && !row.cardId) || row.paid !== '0.00') && !row.categoryId && !row.splits?.length && !row.cancelled && isConsumption(row);
const sources = { manual: 'Manual', initial: 'Carga inicial', xlsx: 'Excel', pdf: 'PDF', projection: 'Proyección', receipt: 'Recibo' };

export function CurrencyChoice({ value, change }: { value: Currency; change: (value: Currency) => void }) {
  return <div className={styles.switcher} role="group" aria-label="Moneda">
    {currencies.map(c => <button key={c} type="button" aria-pressed={c === value} onClick={() => change(c)}>{c}</button>)}
  </div>;
}

function MovementDetail({ item, workspace }: { item: Item; workspace: Workspace }) {
  const { data, open } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const [shown,expand]=useState(false);
  const payments = data.payments.filter(p => p.movementId === item.id);
  const original=data.movements.find(m=>m.id===item.id)!;
  const receipt=item.documentId && data.receipts.find(r=>r.documentId===item.documentId);
  const lease=data.leases.find(l=>l.id===item.housing?.leaseId);
  const cycle=shown && item.cardId ? data.movements.filter(m=>!m.cancelled && m.id!==item.id && cycleKey(m)===cycleKey(item) &&
    (item.kind==='statement'?isCardLine(m) && !m.unbilled:m.kind==='statement' && !item.unbilled)) : [];
  return <details className={styles.extra} onToggle={e=>expand(e.currentTarget.open)}><summary>Detalle y pagos</summary>
    {shown && <div className={styles.stack}>
      <MoneyRoute data={data} record={item} variant="detail"/>
      {!hidden && <Journey record={original} workspace={workspace}/>}
      {item.method && <small>Medio · <SensitiveValue value={item.method}/></small>}
      {item.merchant && <small>Comercio · <SensitiveValue value={item.merchant}/></small>}
      {item.holder && <small>Titular o adicional · <SensitiveValue value={item.holder}/></small>}
      {receipt && !hidden && <button type="button" className="text-button" onClick={()=>workspace.viewReceipt(receipt.documentId)}>Ver recibo de sueldo · {periodLabel(receipt.period)}</button>}
      {item.incomeType==='salary' && !receipt && item.status==='paid' && <small>Ingreso acreditado. Recibo pendiente de vinculación.</small>}
      {!!cycle.length && <button type="button" className="text-button" onClick={()=>workspace.navigate('movements',{ids:cycle.map(r=>r.id),allPeriods:true})}>
        {item.kind==='statement'?'Ver consumos del resumen':'Ver resumen asociado'} · {periodLabel(item.period)}</button>}
      {lease && !hidden && <button className="text-button" onClick={()=>workspace.navigate('leases',{leaseId:lease.id},item.period)}>Ver liquidación · {lease.label}</button>}
      {item.loanId && <button className="text-button" onClick={()=>workspace.navigate('loans',{},item.period)}>Ver préstamo y cronograma</button>}
      {item.originalAmount && item.amount && item.amount!==item.originalAmount && <small>Diferencia con lo previsto · <MoneyValue value={decimal(cents(item.amount)-cents(item.originalAmount))} currency={item.currency}/></small>}
      <CorrectMovement workspace={workspace} record={original}/>
      <small>{item.source ? sources[item.source] : 'Manual'} {item.sourceRow} · {timestampLabel(item.updatedAt)}
        {item.reconciled && ' · Conciliado'}{item.documentId && ' · Recibo vinculado'}</small>
      {item.evidence?.map(e => <small key={e.sourceId + e.sourceRow}>{sources[e.source]} · {e.sourceRow}</small>)}
      {item.incomeType && <small>{incomeSources[item.incomeType]}</small>}
      {item.reserved && item.status === 'paid' && <div className={styles.note}>
        <div className={styles.line}>Reservaste <MoneyValue value={item.reserved} currency={item.currency} /></div>
        <div className={styles.line}>Pagaste <MoneyValue value={item.paid} currency={item.currency} /></div>
        <div className={styles.line}>Diferencia con lo reservado <MoneyValue value={decimal(cents(item.paid) - cents(item.reserved))} currency={item.currency} /></div>
      </div>}
      {item.date && <small>Operación · {dateLabel(item.date)}</small>}
      {item.referenceDate && <small>Referencia · {dateLabel(item.referenceDate)}</small>}
      {item.dueMonth && !item.due && <small>Vencimiento · {periodLabel(item.dueMonth)}</small>}
      {item.cardId && <small>Tarjeta · <SensitiveValue value={data.cards.find(c => c.id === item.cardId)?.label} /></small>}
      {item.splits?.map(part => <div className={styles.line} key={part.categoryId}><SensitiveValue value={categoryName(data, part.categoryId)} /><MoneyValue currency={item.currency} value={part.amount} /></div>)}
      {item.tags?.length && <SensitiveValue value={item.tags.join(' · ')} />}
      {item.voucher && <SensitiveValue value={item.voucher} />}
      {item.notes && <SensitiveValue value={item.notes} />}
      <small>{item.reason ?? 'Incluido en la proyección'} · <MoneyValue value={item.projected} currency={item.currency} /></small>
      {payments.map(p => p.rent && p.groupId ? workspace.rentals.byItem.has(item.id) ?
        <small key={p.id}>{p.reversed ? 'Parte revertida' : 'Incluido en el pago de alquiler'} · <MoneyValue value={p.amount} currency={item.currency} /></small> :
        <RentalPayment key={p.id} workspace={workspace} payments={workspace.rentals.byPayment.get(p.groupId)!}/> :
        <div key={p.id} className={styles.note}>
        <MoneyRoute data={data} record={item} payment={p} variant="inline"/>
        {p.instrumentId && !hidden && <small>Tarjeta utilizada · {data.cards.find(c=>c.id===p.instrumentId)?.label}</small>}
        <div className={styles.line}><span>{p.reversed ? 'Revertido' : item.kind === 'income' ? 'Cobrado' : 'Pagado'} · {timestampLabel(p.at)}</span>
          <MoneyValue currency={item.currency} value={p.amount} /></div>
        <small><SensitiveValue value={data.accounts.find(a => a.id === p.accountId)?.label} /> {p.debit && <MoneyValue currency="ARS" value={p.debit} />}
          {p.method && <> · <SensitiveValue value={p.method} /></>}
          {p.reflected && ' · Ya reflejado'}{p.groupId && ' · Pago agrupado'}</small>
        <FinanceAttachments paymentIds={[p.id]} label={'pago de ' + item.label}/>
        {!hidden && !p.reversed && <div className={styles.actions}>
          <button className="text-button" onClick={() => open({ type: 'payment', items: [item], payment: p })}>Corregir</button>
          <button className="text-button" onClick={() => open({ type: 'reverse', payment: p })}>Revertir</button></div>}
      </div>)}
    </div>}
  </details>;
}

const statusMatches = (row: Item, status?: string) => !status || (status === 'unclassified' ? needsCategory(row) :
  status === 'overdue' ? row.overdue : status === 'estimated' ? row.certainty !== 'confirmed' : row.status === status);

function ReviewQueue({ workspace, ids, finish }: {workspace:Workspace; ids:string[]; finish:()=>void}) {
  const {data, open, save} = workspace;
  const [index, setIndex] = useState(0);
  const [query, setQuery] = useState('');
  const current = data.movements.find(m => m.id === ids[index]);
  const categories = data.categories.filter(c => !c.archived && categoryName(data,c.id).toLowerCase().includes(query.toLowerCase().trim()));
  const go = (i:number) => { setIndex(i); setQuery(''); };
  async function assign(m:Movement, categoryId: string) {
    const scope = data.budgets.find(b => b.id === m.budgetId)?.categoryId;
    if (await save({movements:[{...m,categoryId,budgetId:scope && scope !== categoryId ? undefined : m.budgetId}]})) go(index+1);
  }
  return <section className={'panel ' + styles.stack} aria-label="Revisar categorías">
    <div className={styles.line}><h2>{current ? 'Clasificar · ' + (index+1) + ' de ' + ids.length : 'Fin de la revisión'}</h2>
      <button className="text-button" onClick={finish}>{current ? 'Terminar más tarde' : 'Ver movimientos'}</button></div>
    {current ? <>
      <div className={styles.note}><div className={styles.line}><strong>{current.label}</strong><MoneyValue value={current.amount} currency={current.currency} /></div>
        <small>{current.date ? dateLabel(current.date) : periodLabel(current.period)} · {current.splits?.length ? 'Varias categorías' : categoryName(data,current.categoryId)}</small></div>
      {!current.splits?.length && !current.cancelled && <>
        <input type="search" aria-label="Buscar una categoría" value={query} placeholder="Buscar una categoría" onChange={e => setQuery(e.target.value)} />
        <div className={styles.actions}>{categories.slice(0,10).map(c => <button key={c.id} className="button secondary" onClick={() => void assign(current,c.id)}>{categoryName(data,c.id)}</button>)}</div>
      </>}
      <div className={styles.actions}>
        <button className="text-button" onClick={() => open({type:'classify',items:[current]})}>Más categorías o crear una</button>
        <button className="text-button" onClick={() => open({type:'entry',kind:current.kind,item:current})}>Editar</button>
      </div>
    </> : <p>Podés volver a los que omitiste cuando quieras.</p>}
    <div className={styles.line}>
      <button disabled={!index} className="button secondary" onClick={() => go(index-1)}>Anterior</button>
      {current && <button className="button secondary" onClick={() => go(index+1)}>{!current.categoryId && !current.splits?.length ? 'Omitir' : 'Siguiente'}</button>}
    </div>
  </section>;
}

function TransferRow({workspace,row,account,review}: {workspace:Workspace;row:Transfer;account:string;review:boolean}) {
  const {data,open}=workspace;
  const [expanded,toggle]=useState(false);
  const { enabled: hidden } = usePrivacyMode();
  const from = data.accounts.find(a => a.id === row.fromId)!;
  const to = data.accounts.find(a => a.id === row.toId)!;
  return <article className={styles.movement}>
    <div className={styles.flex}>
      <div className={ui.head}><MoneyRoute data={data} record={row}/>
        <strong className={row.reversed?undefined:ui.transfer}>{!row.reversed && !hidden && (account===to.id?'+':account===from.id?'−':'')}
          {account===to.id?<MoneyValue currency={to.currency} value={row.received}/>:<MoneyValue currency={from.currency} value={row.amount}/>}</strong>
      </div>
      <small>{localTime(row.at).slice(-5)} · {row.reversed ? 'Transferencia revertida' : from.type === 'investment' ? 'Retiro de inversión' : to.type === 'investment' ? 'Aporte a inversión' :
        from.currency!==to.currency?'Cambio de moneda':account===to.id?'Transferencia recibida':account===from.id?'Transferencia enviada':'Transferencia propia'}{review && ' · Por conciliar'}</small>
      {from.currency!==to.currency && <small>{account===to.id?'Enviado':'Recibido'} · <MoneyValue currency={account===to.id?from.currency:to.currency} value={account===to.id?row.amount:row.received}/></small>}
      {row.fee && <small>Comisión <MoneyValue currency={from.currency} value={row.fee} /></small>}
      <details className={styles.extra} onToggle={e=>toggle(e.currentTarget.open)}>
        <summary>Detalle de transferencia</summary>
        {expanded && <div className={styles.stack}>
          <MoneyRoute data={data} record={row} variant="detail"/>
          {row.reference && <small>Referencia · <SensitiveValue value={row.reference}/></small>}
          {!hidden && <Journey workspace={workspace} record={row}/>}
          {!hidden && !row.reversed && <div className={styles.actions}>
            <button className="text-button" onClick={()=>open({type:'transfer',transfer:row})}>Corregir transferencia</button>
            <button className="text-button" onClick={() => open({type:'reverse', transfer:row})}>Revertir transferencia</button>
          </div>}
        </div>}
      </details>
    </div>
  </article>;
}

type LedgerRow = Line & ({ entry:Item } | {transfer:Transfer} | {event:HabitEvent});
function EventRow({event:e,workspace}:{event:HabitEvent;workspace:Workspace}) {
  const {enabled}=usePrivacyMode();
  const {data,navigate}=workspace;
  const gaming=data.habits.find(h=>h.id===e.habitId)?.kind==='gaming';
  const result=e.settlement?settlementResult(e.settlement):e.kind==='manualLoss'?'-'+e.value:null;
  const loss=result && result.startsWith('-') && e.confirmed && !e.cancelled && !e.excluded;
  const covered=gaming && data.habitEvents.some(r=>r.habitId===e.habitId && r.confirmed && !r.cancelled && !r.excluded &&
    (r.kind==='manualLoss' || r.settlement) && (r.settlement?.from ?? r.lossFrom ?? r.date)<=e.date && (r.settlement?.to ?? r.date)>=e.date);
  return <article className={styles.movement}><div className={styles.flex}>
    <div className={ui.head}><MoneyRoute data={data} record={e}/>
      <strong className={loss?styles.negative:undefined}><MoneyValue currency={e.unit} value={result ?? e.value}/></strong></div>
    <small>{e.time && e.time+' · '}{eventLabels[e.kind]} · {e.cancelled?'Anulado':e.impact==='pending'||!e.confirmed?'Por conciliar':loss?'Pérdida confirmada':'Seguimiento'}</small>
    {!enabled && gaming && e.confirmed && !e.cancelled && <small>Destino informado: Casino y apuestas. {!result && !covered && ['allocated','wallet','deposit'].includes(e.kind) && 'Pérdida pendiente de confirmar.'}</small>}
    {!enabled && <details className={styles.extra}><summary>Detalle del seguimiento</summary>
      <MoneyRoute data={data} record={e} variant="detail"/>
      <Journey workspace={workspace} record={e}/>
      <button className="text-button" onClick={()=>navigate('habits',{habitId:e.habitId},financialPeriod(e.date,data.settings))}>Ver en Hábitos</button>
    </details>}
  </div></article>;
}

export function Movements(workspace: Workspace & { filters: Filters; onUploadReceipt: () => void }) {
  const { data, filters, summary, open, navigate, onUploadReceipt } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState(emptySelection);
  const criteria=routeFilter(hidden ? emptySelection : selection);
  const needsReview=useMemo(()=>reviewIds(data),[data]);
  const flows=useMemo(()=>cashLegs(data,summary.allItems,summary.asOf),[data,summary]);
  const advanced=!hidden && Object.values(selection).some(Boolean);
  const [date, setDate] = useState('');
  const [currency, setCurrency] = useState(filters.currency ?? '');
  const [category, setCategory] = useState(filters.categoryId ?? '');
  const [status, setStatus] = useState(filters.status ?? '');
  const [kind, setKind] = useState<string>(filters.kind ?? '');
  const [card, setCard] = useState(filters.cardId ?? '');
  const [account, setAccount] = useState(filters.accountId ?? '');
  const [all, setAll] = useState(!!filters.allPeriods);
  const [review, setReview] = useState<string[] | undefined>(() => filters.review ? summary.items.filter(needsCategory).map(m => m.id) : undefined);
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const ids = useMemo(() => filters.ids && new Set(filters.ids), [filters]);
  const search = (values:(string|undefined|null)[]) => hidden || !query || values.some(v =>
    v?.toLocaleLowerCase('es-AR').includes(query.trim().toLocaleLowerCase('es-AR')));
  const payments = new Map<string,typeof data.payments>();
  for (const p of data.payments) {
    if (p.reversed || (filters.cash && financialPeriod(buenosAiresDate(p.at), data.settings) !== summary.period)) continue;
    const group = payments.get(p.movementId) ?? [];
    group.push(p); payments.set(p.movementId,group);
  }
  const candidates:LedgerRow[] = [];
  const watch=new Set(data.habitEvents.flatMap(e=>e.cancelled ? [] : [e.movementId,e.transferId]));
  const watchCategories=new Set(data.habits.filter(h=>!h.archived).flatMap(h=>h.categoryIds ?? []));
  const rawById=new Map(data.movements.map(m=>[m.id,m]));
  const accounts = new Map(data.accounts.map(a => [a.id,a]));
  for (const m of all || filters.cash ? summary.allItems : summary.items) {
    const paid = payments.get(m.id) ?? [];
    const accountIds = [...new Set([!paid.length ? m.accountId : undefined,
      m.reservedRemaining!=='0.00' ? m.reserveAccountId : undefined,...paid.map(p => p.accountId)].filter(Boolean))];
    const names = accountIds.map(key => accounts.get(key!)?.label).filter(Boolean).join(' · ');
    const eligible=paid.filter(p=>(!account || p.accountId===account) && (!card || m.cardId===card || p.instrumentId===card)
      && (!currency || !filters.cash || accounts.get(p.accountId)?.currency===currency));
    const paths=eligible.length?eligible.map(p=>routeFor(data,m,p)):[routeFor(data,m,undefined,paid)];
    const byPath=advanced && !!(selection.from || selection.to);
    const attributed=eligible.filter((p,i)=>(!byPath || ((!selection.from || paths[i].from.id===selection.from) &&
      (!selection.to || paths[i].to.id===selection.to))) && (!date || buenosAiresDate(p.at)===date));
    const route=attributed.length===1 ? routeFor(data,m,attributed[0]):paths.length===1?paths[0]:routeFor(data,m,undefined,eligible);
    const latest=(attributed.length ? attributed : eligible).map(p=>p.at).sort().at(-1);
    const paidDate=latest?buenosAiresDate(latest):'';
    const source=attributed.length && (byPath || date || account || filters.cash || card && m.cardId!==card) ? accounts.get(attributed[0].accountId) : undefined;
    const day = (source ? paidDate : m.date) || paidDate || m.due || '';
    const time=latest && day===paidDate ? localTime(latest).slice(-5):'';
    const paidAccount=source && attributed.every(p=>accounts.get(p.accountId)?.currency===source.currency)?source:undefined;
    if ((!ids || ids.has(m.id)) && (!currency || (paidAccount?.currency ?? m.currency) === currency)
      && (!filters.cash || attributed.length) && (!account || accountIds.includes(account))
      && (!kind || m.kind === kind) && (!card || m.cardId === card || attributed.some(p=>p.instrumentId===card)) && statusMatches(m,status)
      && (!category || m.categoryId === category || m.splits?.some(s => s.categoryId === category))
      && (!date || day === date || m.due === date || paid.some(p => buenosAiresDate(p.at) === date))
      && search([m.label,m.group,m.merchant,m.amount,money(m.amount,m.currency),m.date,m.due,names,m.voucher,m.housing?.provider,route.from.label,route.to.label,route.instrument?.label,...m.tags ?? []]))
      candidates.push({day,time,entry:m,route,paths,
        pending:needsReview.has(m.id) || !!m.unbilled || (m.kind==='control' && !m.reconciled) || !!(m.kind==='statement' && !m.reconciled),
        watch:!!(m.avoidable || m.habitId || watch.has(m.id) || m.personalUse==='watch' || m.personalUse==='avoid' ||
          (m.categoryId && watchCategories.has(m.categoryId)) || m.splits?.some(s=>watchCategories.has(s.categoryId))),
        rent:!!m.housing || workspace.rentals.byItem.has(m.id),
        investment:accountIds.some(key=>accounts.get(key!)?.type==='investment') || m.incomeType==='yield' || m.incomeType==='interest',
        value:paidAccount ?
          decimal(attributed.reduce((s,p)=>s+cents(p.debit ?? p.amount),0n)):m.amount,
        unit:paidAccount?.currency ?? m.currency});
  }
  if ((!kind || kind === 'transfer') && !card && !category && (!status || ['paid','cancelled'].includes(status))) {
    for (const t of data.transfers) {
      const day = buenosAiresDate(t.at);
      const from = accounts.get(t.fromId), to = accounts.get(t.toId);
      if ((ids && !ids.has(t.id)) || !from || !to || (!all && financialPeriod(day,data.settings) !== summary.period) || (date && day !== date)
        || (account && account !== t.fromId && account !== t.toId) || (currency && from.currency !== currency && to.currency !== currency)
        || (status && (status === 'cancelled') !== !!t.reversed) || !search(['Transferencia',from.label,to.label,t.amount,t.received,t.reference,money(t.amount,from.currency)])) continue;
      const route=routeFor(data,t);
      const receiving=account===to.id || !!currency && currency!==from.currency;
      candidates.push({day,time:localTime(t.at).slice(-5),transfer:t,route,paths:[route],value:receiving?t.received:t.amount,
        unit:receiving?to.currency:from.currency,pending:needsReview.has(t.id),watch:watch.has(t.id),rent:false,
        investment:from.type==='investment' || to.type==='investment'});
    }
  }
  if ((!kind || kind==='habit') && !card && !category && !filters.cash) for(const e of data.habitEvents) {
    if ((ids && !ids.has(e.id)) || (!ids && (e.transferId || e.movementId)) || (!all && financialPeriod(e.date,data.settings)!==summary.period)
      || (date && e.date!==date) || (currency && currency!==e.unit) || (account && account!==e.accountId)
      || (status && status!==(e.cancelled?'cancelled':!e.confirmed || e.impact==='pending'?'pending':'paid'))) continue;
    const route=routeFor(data,e);
    if (!search([eventLabels[e.kind],route.from.label,route.to.label,e.platform,e.wallet,e.value,e.voucher])) continue;
    candidates.push({event:e,day:e.date,time:e.time??'',route,paths:[route],value:e.value,unit:e.unit,watch:true,investment:false,rent:false,
      pending:needsReview.has(e.id) || !e.confirmed || e.impact==='pending'});
  }
  const options=[new Map<string,Endpoint>(),new Map<string,Endpoint>()];
  if (!hidden) for (const r of candidates) for (const path of r.paths) {
    options[0].set(path.from.id,path.from); options[1].set(path.to.id,path.to);
  }
  const rows=(advanced?candidates.filter(criteria.match):candidates).sort((a,b)=>b.day.localeCompare(a.day)||b.time.localeCompare(a.time));
  const visibleIds=new Set(rows.map(r=>'entry' in r?r.entry.id:'transfer' in r?r.transfer.id:r.event.id));
  const daily=new Map<string,FlowLeg[]>();
  for (const l of flows) if (visibleIds.has(l.record.id) && forAccount(l,account)) {
    if ((date && date!==l.day) || (card && l.payment && 'cardId' in l.record && l.record.cardId!==card && l.payment.instrumentId!==card)) continue;
    if (advanced && l.payment) {
      const path=routeFor(data,l.record,l.payment);
      if ((selection.from && selection.from!==path.from.id) || (selection.to && selection.to!==path.to.id)) continue;
    }
    if (!daily.has(l.day)) daily.set(l.day,[]);
    daily.get(l.day)!.push(l);
  }
  const movements = rows.flatMap(row => 'entry' in row ? [row.entry] : []);
  const uncategorized = movements.filter(needsCategory);
  const perPage = 20;
  const byGroup = new Map<string,Extract<LedgerRow,{entry:Item}>[]>();
  const display = rows.filter(row=>{
    if (!('entry' in row)) return true;
    const group = workspace.rentals.byItem.get(row.entry.id);
    if (!group) return true;
    const key = group.items[0].id;
    const subset = byGroup.get(key) ?? [];
    subset.push(row);
    byGroup.set(key,subset);
    return subset.length===1;
  });
  const pages = Math.max(1, Math.ceil(display.length / perPage));
  const current = Math.min(page, pages);
  const subset = display.slice((current - 1) * perPage, current * perPage);
  const selectedRows = movements.filter(row => selected.includes(row.id));
  const mayPay = selectedRows.length > 0 && selectedRows.length <= 100 && selectedRows.every(m => m.payable && !workspace.rentals.byItem.has(m.id) && m.currency === selectedRows[0].currency
    && (['income','refund'].includes(m.kind)) === (['income','refund'].includes(selectedRows[0].kind)));
  const selectedIds = new Set(selectedRows.map(m => m.id));
  const total = amountOf(selectedRows);
  if (review && !hidden) return <ReviewQueue ids={review} workspace={workspace} finish={() => setReview(undefined)} />;
  return <section className={'panel '+ui.ledger}>
    <div className={styles.line}><h2>{display.length} {display.length === 1 ? 'movimiento' : 'movimientos'}</h2>
      <details className={styles.extra}><summary>Importar</summary>
        <div className={styles.actions}>
          {!hidden && <button className="text-button" onClick={onUploadReceipt}>Subir recibo de sueldo</button>}
          <button className="text-button" onClick={() => navigate('import')}>Importar resumen</button>
        </div>
      </details>
    </div>
    <div className={styles.line}>
      {!hidden && !!uncategorized.length && <button className="text-button" onClick={() => setReview(uncategorized.map(m => m.id))}>Clasificar pendientes ({uncategorized.length})</button>}
      <button className="text-button" onClick={() => navigate('categories')}>Categorías y reglas</button>
      {(ids || filters.cash || filters.allPeriods) && <button className="text-button" onClick={() => navigate('movements')}>Quitar selección y filtros</button>}
    </div>
    {!hidden && <input type="search" aria-label="Buscar movimiento" placeholder="Buscar comercio o importe" value={query} onChange={e => { setQuery(e.target.value); setPage(1); setSelected([]); }} />}
    <details className={styles.extra}><summary>Filtros {advanced || date || status || currency || kind || card || account || all || category || ids ? '· Activos' : ''}</summary>
    <div className={styles.filters} onChange={() => { setPage(1); setSelected([]); }}>
      <RouteFilters options={options} selection={selection} change={f=>{setSelection(f);setPage(1);setSelected([]);}}/>
      <label>Tipo<select value={kind} onChange={e => setKind(e.target.value)}><option value="">Todos</option>
        {Object.entries(kinds).map(([k,v]) => <option value={k} key={k}>{v}</option>)}<option value="transfer">Transferencias</option><option value="habit">Seguimiento de hábitos</option></select></label>
      <label>Moneda<select value={currency} onChange={e => setCurrency(e.target.value)}><option value="">Todas</option>{currencies.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Estado<select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">Todos</option><option value="unclassified">{unclassified}</option><option value="overdue">Vencido</option><option value="estimated">Por confirmar</option>
        {Object.entries(statusLabels).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>Categoría<select value={category} onChange={e => setCategory(e.target.value)}><option value="">Todas</option><CategoryOptions data={data} /></select></label>
      {!hidden ? <SourcePicker workspace={workspace} label="Cuenta" empty="Todas" accounts={data.accounts}
        value={account} onChange={setAccount}/> : <label>Cuenta<select value={account} onChange={e => setAccount(e.target.value)}><option value="">Todas</option>
        {data.accounts.map((a,i) => <option key={a.id} value={a.id}>{'Cuenta ' + (i+1)}</option>)}</select></label>}
      {!ids && !filters.cash && <label className={styles.check}><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />Todos los períodos</label>}
      {!hidden ? <SourcePicker workspace={workspace} label="Tarjeta" empty="Todas" cards={data.cards}
        value={card} onChange={setCard}/> : <label>Tarjeta<select value={card} onChange={e => setCard(e.target.value)}><option value="">Todas</option>
        {data.cards.map((c,i) => <option key={c.id} value={c.id}>{'Tarjeta ' + (i+1)}</option>)}</select></label>}
      <label>Operación o vencimiento<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <button type="button" className="text-button" onClick={() => { setSelected([]); setPage(1); setSelection(emptySelection); setQuery(''); setDate(''); setKind(''); setStatus(''); setCategory(''); setCurrency(''); setCard(''); setAccount(''); setAll(false); navigate('movements'); }}>Ver todos</button>
    </div>
    </details>
    {criteria.error && <p role="alert">Revisá los límites de importe y las fechas.</p>}
    {advanced && <div className={styles.actions}>{(['from','to','flag'] as const).map((key,i)=>{
      const v=selection[key]; if (!v) return null;
      const label=key==='flag'?({watch:'Seguimiento',review:'Por conciliar',investment:'Inversiones',housing:'Vivienda'} as Record<string,string>)[v]:
        (key==='from'?'Desde ':'Hacia ')+(options[i].get(v)?.label ?? 'Sin coincidencias');
      return <button type="button" key={key} className="button compact" onClick={()=>{setSelection({...selection,[key]:''});setPage(1);setSelected([]);}}>{label} ×</button>;
    })}</div>}
    {(advanced || !!(account || date || currency || kind || category || status || card || query || ids)) && <FilterTotals rows={rows}/>}
    {!rows.length && <Empty>Sin coincidencias. Revisá el período y los filtros.</Empty>}
    {!hidden && !!selectedRows.length && <div className={styles.note}>
      <strong>{selectedRows.length} seleccionados {total && selectedRows.every(m => m.kind === selectedRows[0].kind)
        && <>· Importe <MoneyValue value={total} currency={selectedRows[0].currency} /></>}</strong>
      <div className={styles.actions}>
        <button className="button secondary" disabled={selectedRows.length > 300} onClick={() => open({ type: 'classify', items: data.movements.filter(m => selectedIds.has(m.id)) })}>Clasificar selección</button>
        {selectedRows.every(canMark) && <button className="button secondary" disabled={selectedRows.length > 300}
          onClick={() => open({type:'mark',items:data.movements.filter(m => selectedIds.has(m.id))})}>Marcar selección</button>}
        {mayPay && <button className="button primary" onClick={() => open({ type: 'payment', items: selectedRows })}>{['income','refund'].includes(selectedRows[0].kind) ? 'Cobrar selección' : 'Pagar selección'}</button>}
        <button className="text-button" onClick={() => setSelected([])}>Limpiar selección</button>
      </div>
    </div>}
    {subset.map((row,i) => {
      const newMonth=!!row.day && (!i || row.day.slice(0,7)!==subset[i-1].day.slice(0,7));
      const header = !i || row.day !== subset[i-1].day ? <>
        {all && newMonth && <h3 className={styles.day}>{periodLabel(row.day.slice(0,7))}</h3>}
        <DayHeader day={row.day} legs={daily.get(row.day)??[]} account={account} unit={currency}/>
      </> : null;
      if ('transfer' in row) return <Fragment key={row.transfer.id}>{header}<TransferRow workspace={workspace} row={row.transfer} account={account} review={row.pending} /></Fragment>;
      if ('event' in row) return <Fragment key={row.event.id}>{header}<EventRow event={row.event} workspace={workspace}/></Fragment>;
      const group = workspace.rentals.byItem.get(row.entry.id);
      const parts = group ? byGroup.get(group.items[0].id)! : [row];
      const children = parts.map(row=>{
      const {entry:m,route}=row;
      const raw=rawById.get(m.id)!;
      const credit=m.kind==='income' || m.kind==='refund';
      const reserved=!!m.reserved && m.status!=='paid';
      const signed=!m.cancelled && !reserved && m.kind!=='control' && m.certainty==='confirmed' && !!row.value && !hidden &&
        (isCardLine(m) || m.status==='paid' || m.status==='partial' && !!account);
      const unknown=route.from.id==='unknown'?'Identificar origen':route.to.id==='unknown'?'Identificar destino':'';
      const actual=payments.get(m.id)?.find(p=>!account || p.accountId===account);
      return <Fragment key={m.id}>
        <article className={styles.movement}>
          {!hidden && <input type="checkbox" aria-label={'Seleccionar ' + m.label} checked={selected.includes(m.id)}
            onChange={e => setSelected(e.target.checked ? [...selected, m.id] : selected.filter(x => x !== m.id))} />}
          <div className={styles.flex}>
            <div className={ui.head}>
              <MoneyRoute data={data} record={m} route={route}/>
              <strong className={reserved?ui.reserve:!signed?undefined:credit?ui.credit:styles.negative}>{signed && (credit?'+':'−')}<MoneyValue value={row.value} currency={row.unit}/></strong>
            </div>
            <small className={ui.description}>{row.time && row.time+' · '}{m.kind==='statement' && m.status==='paid'?'Pago de resumen':reserved?'Reserva':kinds[m.kind]}
              {(![route.from.label,route.to.label].includes(m.label) || hidden) && <> · <SensitiveValue value={m.label}/></>}
              {m.installment && <> · Cuota {m.installment}/{m.total}</>}
              {route.instrument && <> · <SensitiveValue value={route.instrument.label}/></>}
              {m.group && <> · <SensitiveValue value={m.group}/></>}
              {row.pending && !hidden && <span className={styles.amber}> · Por conciliar</span>}
            </small>
            <div className={styles.actions}>
            {!hidden && unknown && <button type="button" className="text-button" onClick={()=>open(actual && (credit ? route.to : route.from).id==='unknown'?
              {type:'payment',items:[m],payment:actual}:{type:'entry',kind:m.kind,item:raw})}>{unknown}</button>}
            {hidden ? <SensitiveValue value={categoryName(data, m.categoryId)} /> :
              <button className="text-button" aria-label={'Cambiar categoría de ' + m.label} onClick={() => open({type:'classify', items:[raw]})}>
                {m.splits?.length ? 'Varias categorías' : categoryName(data, m.categoryId)} ▾
              </button>}
              <span className={m.overdue ? styles.negative : reserved ? ui.reserve : styles.badge}>{m.reservationOnly && m.released ? 'Reserva liberada' : m.overdue ? 'Vencido' : ['income','refund'].includes(m.kind) && m.status === 'paid' ? 'Acreditado' : statusLabels[m.status]}</span>
              {m.due && <small>Vence {dateLabel(m.due)}</small>}
              {m.certainty !== 'confirmed' && <span className={styles.amber}>{m.amount === null ? 'Importe desconocido' : 'Estimado'}</span>}
            </div>
            {m.amount === null && m.reference && <small>Referencia <MoneyValue value={m.reference} currency={m.currency} /></small>}
            {m.status === 'partial' && <small>Resta <MoneyValue value={m.remaining} currency={m.currency} /></small>}
            {m.unbilled && <small>Pendiente de liquidar · no incluido en el resumen</small>}
            {m.paymentId && <small>Pago vinculado</small>}
            <div className={styles.actions}>
              {!hidden && <button className="text-button" onClick={() => open(m.reservationOnly && !m.released && (m.status === 'pending' || m.status === 'partial') ? {type:'reserve', item:raw} : { type: 'entry', kind: m.kind, item: raw })}>Editar</button>}
              <FinanceAttachments movementIds={[m.id]} label={m.label}/>
              {!hidden && m.payable && !workspace.rentals.byItem.has(m.id) && <button className="button compact" onClick={() => open({ type: 'payment', items: [m] })}>{['income','refund'].includes(m.kind) ? 'Registrar cobro' : 'Registrar pago'}</button>}
            </div>
            <div className={ui.more}>
            {!hidden && canMark(m) && <details className={ui.mark}><summary>{m.avoidable?'Gasto evitable':'Seguimiento personal'}</summary><div className={styles.actions}>
              <button className="text-button" aria-pressed={!!m.avoidable}
                onClick={()=>void workspace.save({movements:[m.avoidable ? {...mark(raw),avoidable:false} : mark(raw,'avoid')]},
                  m.avoidable ? 'Gasto fuera del seguimiento' : 'Gasto marcado como evitable')}>
                {m.avoidable ? 'Quitar de evitables' : 'Podría haber evitado este gasto'}
              </button>
              <button className="text-button" onClick={()=>open({type:'mark',items:[raw]})}>
                {m.personalUse ? personalUses[m.personalUse] : 'Marca personal'} ▾
              </button>
            </div></details>}
            <MovementDetail item={m} workspace={workspace} />
            </div>
          </div>
        </article>
      </Fragment>;
      });
      return <Fragment key={row.entry.id}>{header}{group ?
        <RentalRow group={group} workspace={workspace} filtered={parts.length!==group.items.length}>{children}</RentalRow> :
        children}</Fragment>;
    })}
    {pages > 1 && <div className={styles.line}>
      <button className="button secondary" disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button>
      <small>{current} / {pages}</small>
      <button className="button secondary" disabled={current >= pages} onClick={() => setPage(current + 1)}>Siguiente</button>
    </div>}
  </section>;
}
