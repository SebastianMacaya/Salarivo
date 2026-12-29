import { RentalRow, RentalPayment } from './finance-rental';
import { FinanceAttachments } from './finance-attachments';
import { SourcePicker } from './finance-source-picker';
import { BrandMark } from './finance-identity';
import { Fragment, useMemo, useState } from 'react';
import {
  amountOf, buenosAiresDate, cents, decimal, financialPeriod, isCardLine, isCreditCard,
  type Currency, type Movement, type Transfer,
} from '@salarivo/finance';
import { canMark, mark, personalUses } from './finance-habit-mark';
import { incomeSources } from './finance-entry';
import { dateLabel, money, periodLabel, timestampLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { CategoryOptions, Empty, categoryName, currencies, kinds, statusLabels, unclassified,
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
  const payments = data.payments.filter(p => p.movementId === item.id);
  return <details className={styles.extra}><summary>Detalle y pagos</summary>
    <div className={styles.stack}>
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
    </div>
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

function TransferRow({workspace:{data,open},row}: {workspace:Workspace;row:Transfer}) {
  const { enabled: hidden } = usePrivacyMode();
  const from = data.accounts.find(a => a.id === row.fromId)!;
  const to = data.accounts.find(a => a.id === row.toId)!;
  return <article className={styles.movement}>
    <div className={styles.flex}>
      <div className={styles.line}><strong>{row.reversed ? 'Transferencia revertida' : from.type === 'investment' ? 'Retiro de inversión' : to.type === 'investment' ? 'Aporte a inversión' : 'Transferencia propia'}</strong>
        <MoneyValue currency={from.currency} value={row.amount} /></div>
      <small><span className={styles.actions}>{!hidden && <BrandMark entity={from} size={26}/>}<SensitiveValue value={from.label} /> → {!hidden && <BrandMark entity={to} size={26}/>}<SensitiveValue value={to.label} /></span> · Recibiste <MoneyValue currency={to.currency} value={row.received} /></small>
      {row.fee && <small>Comisión <MoneyValue currency={from.currency} value={row.fee} /></small>}
      {!hidden && !row.reversed && <button className="text-button" onClick={() => open({type:'reverse', transfer:row})}>Revertir transferencia</button>}
    </div>
  </article>;
}

type LedgerRow = { day: string; entry:Item; accounts:string } | {day:string; transfer:Transfer};

export function Movements(workspace: Workspace & { filters: Filters; onUploadReceipt: () => void }) {
  const { data, filters, summary, open, navigate, onUploadReceipt } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const [query, setQuery] = useState('');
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
  const rows:LedgerRow[] = [];
  const accounts = new Map(data.accounts.map(a => [a.id,a]));
  for (const m of all || filters.cash ? summary.allItems : summary.items) {
    const paid = payments.get(m.id) ?? [];
    const accountIds = [...new Set([m.accountId,m.reserveAccountId,...paid.map(p => p.accountId)].filter(Boolean))];
    const names = accountIds.map(key => accounts.get(key!)?.label).filter(Boolean).join(' · ');
    const paidDate = paid.length ? buenosAiresDate(paid.map(p => p.at).sort().at(-1)!) : '';
    const day = (filters.cash ? paidDate : m.date) || paidDate || m.due || '';
    if ((!ids || ids.has(m.id)) && (!currency || m.currency === currency || (filters.cash && paid.some(p => accounts.get(p.accountId)?.currency === currency)))
      && (!filters.cash || paid.length) && (!account || accountIds.includes(account))
      && (!kind || m.kind === kind) && (!card || m.cardId === card) && statusMatches(m,status)
      && (!category || m.categoryId === category || m.splits?.some(s => s.categoryId === category))
      && (!date || day === date || m.due === date || paid.some(p => buenosAiresDate(p.at) === date))
      && search([m.label,m.group,m.merchant,m.amount,money(m.amount,m.currency),m.date,m.due,names,...m.tags ?? []]))
      rows.push({day,entry:m,accounts:names});
  }
  if ((!kind || kind === 'transfer') && !card && !category && (!status || ['paid','cancelled'].includes(status))) {
    for (const t of data.transfers) {
      const day = buenosAiresDate(t.at);
      const from = accounts.get(t.fromId), to = accounts.get(t.toId);
      if ((ids && !ids.has(t.id)) || !from || !to || (!all && financialPeriod(day,data.settings) !== summary.period) || (date && day !== date)
        || (account && account !== t.fromId && account !== t.toId) || (currency && from.currency !== currency && to.currency !== currency)
        || (status && (status === 'cancelled') !== !!t.reversed) || !search(['Transferencia',from.label,to.label,t.amount,t.received,money(t.amount,from.currency)])) continue;
      rows.push({day,transfer:t});
    }
  }
  rows.sort((a,b) => b.day.localeCompare(a.day));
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
  return <section className="panel">
    <div className="panel-heading"><h2>{rows.length} {rows.length === 1 ? 'movimiento' : 'movimientos'}</h2>
      <div className={styles.actions}>
        {!hidden && <button className="text-button" onClick={onUploadReceipt}>Subir recibo de sueldo</button>}
        <button className="text-button" onClick={() => navigate('import')}>Importar resumen</button>
      </div>
    </div>
    <div className={styles.line}>
      {!hidden && !!uncategorized.length && <button className="text-button" onClick={() => setReview(uncategorized.map(m => m.id))}>Clasificar pendientes ({uncategorized.length})</button>}
      <button className="text-button" onClick={() => navigate('categories')}>Categorías y reglas</button>
      {(ids || filters.cash || filters.allPeriods) && <button className="text-button" onClick={() => navigate('movements')}>Quitar selección y filtros</button>}
    </div>
    {!hidden && <input type="search" aria-label="Buscar movimiento" placeholder="Buscar comercio o importe" value={query} onChange={e => { setQuery(e.target.value); setPage(1); setSelected([]); }} />}
    <details className={styles.extra}><summary>Filtros {date || status || currency || kind || card || account || all || category || ids ? '· Activos' : ''}</summary>
    <div className={styles.filters} onChange={() => { setPage(1); setSelected([]); }}>
      <label>Tipo<select value={kind} onChange={e => setKind(e.target.value)}><option value="">Todos</option>
        {Object.entries(kinds).map(([k,v]) => <option value={k} key={k}>{v}</option>)}<option value="transfer">Transferencias</option></select></label>
      <label>Moneda<select value={currency} onChange={e => setCurrency(e.target.value)}><option value="">Todas</option>{currencies.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Estado<select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">Todos</option><option value="unclassified">{unclassified}</option><option value="overdue">Vencido</option><option value="estimated">Por confirmar</option>
        {Object.entries(statusLabels).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>Categoría<select value={category} onChange={e => setCategory(e.target.value)}><option value="">Todas</option><CategoryOptions data={data} /></select></label>
      {!hidden ? <SourcePicker workspace={workspace} label="Cuenta" empty="Todas" accounts={data.accounts}
        value={account} onChange={setAccount}/> : <label>Cuenta<select value={account} onChange={e => setAccount(e.target.value)}><option value="">Todas</option>
        {data.accounts.map((a,i) => <option key={a.id} value={a.id}>{'Cuenta ' + (i+1)}</option>)}</select></label>}
      {!ids && !filters.cash && <label className={styles.check}><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />Todos los períodos</label>}
      {!hidden ? <SourcePicker workspace={workspace} label="Tarjeta" empty="Todas" cards={data.cards.filter(isCreditCard)}
        value={card} onChange={setCard}/> : <label>Tarjeta<select value={card} onChange={e => setCard(e.target.value)}><option value="">Todas</option>
        {data.cards.map((c,i) => <option key={c.id} value={c.id}>{'Tarjeta ' + (i+1)}</option>)}</select></label>}
      <label>Operación o vencimiento<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <button type="button" className="text-button" onClick={() => { setSelected([]); setPage(1); setQuery(''); setDate(''); setKind(''); setStatus(''); setCategory(''); setCurrency(''); setCard(''); setAccount(''); setAll(false); navigate('movements'); }}>Ver todos</button>
    </div>
    </details>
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
      const header = !i || row.day !== subset[i-1].day ? <h3 className={styles.day}>{row.day ? dateLabel(row.day) : 'Sin fecha informada'}</h3> : null;
      if ('transfer' in row) return <Fragment key={row.transfer.id}>{header}<TransferRow workspace={workspace} row={row.transfer} /></Fragment>;
      const group = workspace.rentals.byItem.get(row.entry.id);
      const parts = group ? byGroup.get(group.items[0].id)! : [row];
      const children = parts.map(row=>{
      const {entry:m,accounts:accountNames} = row;
      const product = data.cards.find(c=>c.id===m.cardId) ?? accounts.get(payments.get(m.id)?.[0]?.accountId ?? m.accountId ?? m.reserveAccountId ?? '')
        ?? data.loans.find(l=>l.id===m.loanId);
      const raw = data.movements.find(r => r.id === m.id)!;
      return <Fragment key={m.id}>
        <article className={styles.movement}>
          {!hidden && <input type="checkbox" aria-label={'Seleccionar ' + m.label} checked={selected.includes(m.id)}
            onChange={e => setSelected(e.target.checked ? [...selected, m.id] : selected.filter(x => x !== m.id))} />}
          <div className={styles.flex}>
            <div className={styles.line}>
              <strong className={styles.actions}>{product && !hidden && <BrandMark entity={product} size={28}/>}<SensitiveValue value={m.label} /> {m.installment && <small>Cuota {m.installment}/{m.total}</small>}</strong>
              <strong><MoneyValue value={m.amount} currency={m.currency} /></strong>
            </div>
            <small>{kinds[m.kind]}{m.merchant && m.merchant !== m.label && <> · <SensitiveValue value={m.merchant} /></>}{m.group && <> · <SensitiveValue value={m.group} /></>}{accountNames && <> · <SensitiveValue value={accountNames} /></>}</small>
            {m.cardId && <small>Tarjeta · <SensitiveValue value={data.cards.find(c => c.id === m.cardId)?.label} /></small>}
            {hidden ? <SensitiveValue value={categoryName(data, m.categoryId)} /> :
              <button className="text-button" aria-label={'Cambiar categoría de ' + m.label} onClick={() => open({type:'classify', items:[raw]})}>
                {m.splits?.length ? 'Varias categorías' : categoryName(data, m.categoryId)} ▾
              </button>}
            <p className={styles.line}>
              <span className={m.overdue ? styles.negative : styles.badge}>{m.reservationOnly && m.released ? 'Reserva liberada' : m.overdue ? 'Vencido' : ['income','refund'].includes(m.kind) && m.status === 'paid' ? 'Acreditado' : statusLabels[m.status]}</span>
              {m.due && <small>Vence {dateLabel(m.due)}</small>}
              {m.certainty !== 'confirmed' && <span className={styles.amber}>{m.amount === null ? 'Importe desconocido' : 'Estimado'}</span>}
            </p>
            {m.amount === null && m.reference && <small>Referencia <MoneyValue value={m.reference} currency={m.currency} /></small>}
            {m.status === 'partial' && <small>Resta <MoneyValue value={m.remaining} currency={m.currency} /></small>}
            {m.unbilled && <small>Pendiente de liquidar · no incluido en el resumen</small>}
            {m.paymentId && <small>Pago vinculado</small>}
            <div className={styles.actions}>
              {!hidden && <button className="text-button" onClick={() => open(m.reservationOnly && !m.released && (m.status === 'pending' || m.status === 'partial') ? {type:'reserve', item:raw} : { type: 'entry', kind: m.kind, item: raw })}>Editar</button>}
              <FinanceAttachments movementIds={[m.id]} label={m.label}/>
              {!hidden && m.payable && !workspace.rentals.byItem.has(m.id) && <button className="button compact" onClick={() => open({ type: 'payment', items: [m] })}>{['income','refund'].includes(m.kind) ? 'Registrar cobro' : 'Registrar pago'}</button>}
            </div>
            {!hidden && canMark(m) && <div className={styles.actions}>
              <button className="text-button" aria-pressed={!!m.avoidable}
                onClick={()=>void workspace.save({movements:[m.avoidable ? {...mark(raw),avoidable:false} : mark(raw,'avoid')]},
                  m.avoidable ? 'Gasto fuera del seguimiento' : 'Gasto marcado como evitable')}>
                {m.avoidable ? 'Quitar de evitables' : 'Podría haber evitado este gasto'}
              </button>
              <button className="text-button" onClick={()=>open({type:'mark',items:[raw]})}>
                {m.personalUse ? personalUses[m.personalUse] : 'Marca personal'} ▾
              </button>
            </div>}
            <MovementDetail item={m} workspace={workspace} />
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
