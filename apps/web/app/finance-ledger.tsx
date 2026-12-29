import { useMemo, useState } from 'react';
import {
  addMonths, amountOf, cashStatistics, consumptionChange, financeSummary, isCardLine, loanStatus,
  type Currency, type Movement, type MovementKind,
} from '@salarivo/finance';
import { dateLabel, money, periodLabel, timestampLabel } from './format';
import { MoneyValue, PercentageValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { CategoryOptions, Empty, Progress, categoryName, currencies, kinds, statusLabels, unclassified,
  type Filters, type Item, type Workspace } from './finance-controls';
import styles from './finance.module.css';

const byDate = (a: Item, b: Item) => (b.date ?? b.updatedAt ?? '').localeCompare(a.date ?? a.updatedAt ?? '');
const isConsumption = (row: Movement) => row.kind === 'expense' || isCardLine(row);
const needsCategory = (row: Movement) => !row.categoryId && !row.splits?.length && !row.cancelled && isConsumption(row);
const sources = { manual: 'Manual', initial: 'Carga inicial', xlsx: 'Excel', pdf: 'PDF', projection: 'Proyección', receipt: 'Recibo' };

export function CurrencyChoice({ value, change }: { value: Currency; change: (value: Currency) => void }) {
  return <div className={styles.switcher} role="group" aria-label="Moneda">
    {currencies.map(c => <button key={c} type="button" aria-pressed={c === value} onClick={() => change(c)}>{c}</button>)}
  </div>;
}

function Balances({ workspace: { data, summary, navigate } }: { workspace: Workspace }) {
  const { enabled: hidden } = usePrivacyMode();
  const current = summary.period === summary.currentPeriod;
  const info = currencies.map(currency => {
    const totals = summary[currency];
    const items = summary.items.filter(m => m.currency === currency && !m.cancelled);
    const accounts = summary.accounts.filter(a => !a.archived && a.currency === currency);
    const budgets = summary.budgets.filter(b => b.currency === currency);
    const stats = cashStatistics(data, summary, currency);
    const known = items.some(m => m.kind !== 'control') || budgets.length > 0 || stats.flows.length > 0 || (current && totals.balance !== null);
    return { currency, totals, items, accounts, budgets, stats, known };
  });
  const partial = info.some(i => i.known && i.totals.partial);
  const compact = (value: string | null) => value === null ? '—' : hidden ? '••••••' : money(value, '').trim();
  const line = (label: string, field: 'balance'|'projected'|'income'|'paid'|'pending'|'reserve'|'expected', className?: string) =>
    <div className={className}><span>{label}</span>{info.map(({ currency, totals, known }) => {
      const value = known || field === 'balance' ? totals[field] : null;
      return <strong key={currency} className={!hidden && value?.startsWith('-') ? styles.loss : ''}>{compact(value)}</strong>;
    })}</div>;
  return <section className={styles.tile} aria-label="Saldos y proyección">
    <div className={styles.overview}>
      <div><span>En cuenta</span><span>ARS</span><span>USD</span></div>
      {line('Saldo real', 'balance', styles.major)}
      {line('Ingresos', 'income')}
      {line('Pagos', 'paid')}
      {info.some(i => i.totals.expected !== '0.00') && line('Por cobrar', 'expected')}
      {line('Pendiente', 'pending')}
      {info.some(i => i.totals.reserve !== '0.00') && line('Reserva', 'reserve')}
      {line('Proyección', 'projected', styles.major)}
      <p>{partial ? 'Estimación parcial · hay datos por confirmar' : current ? 'Después de los compromisos incluidos' : 'Proyección del período seleccionado'}</p>
    </div>
    <details className={styles.extra}>
      <summary>Cómo se calculó</summary>
      {info.map(({currency, items, accounts, budgets, totals, stats}) => <div key={currency} className={styles.note}>
        <strong>{currency} · {periodLabel(summary.period)}</strong>
        <button className={styles.line} onClick={() => navigate('accounts')}>Saldo real hoy<MoneyValue currency={currency} value={totals.balance} /></button>
        {accounts.map(a => <small key={a.id}>Corte <SensitiveValue value={data.accounts.find(x => x.id === a.id)?.label} /> · {timestampLabel(a.at)} · <MoneyValue currency={currency} value={a.amount} /></small>)}
        <div className={styles.line}>Base para proyectar<MoneyValue currency={currency} value={totals.opening} /></div>
        <small>{current ? 'Los pagos y cobros ya están reflejados en el saldo real.' : summary.period > summary.currentPeriod && data.settings[0]?.carry
          ? 'Con arrastre de las proyecciones previas.' : 'Sin arrastre del saldo actual.'}</small>
        {items.map(m => <button type="button" className={styles.line} key={m.id} onClick={() => navigate('movements', { ids: [m.id] })}>
          <span><SensitiveValue value={m.label} /><small>{m.reason ?? (m.certainty === 'confirmed' ? 'Confirmado' : m.amount === null ? 'Por confirmar' : 'Estimado')} · {timestampLabel(m.updatedAt)}</small></span>
          <MoneyValue value={m.included ? m.projected : m.amount} currency={currency} /></button>)}
        {budgets.map(b => <div className={styles.line} key={b.id}>Reserva · <SensitiveValue value={b.label} /><MoneyValue currency={currency} value={b.reserve} /></div>)}
        <button type="button" className={styles.line} onClick={() => navigate('movements', { currency, status: 'estimated' })}>Estimados en pendientes<MoneyValue currency={currency} value={totals.estimated} /></button>
        {!!totals.unknown && <small>Importes por confirmar · {totals.unknown}</small>}
        {stats.committedPercent && <div className={styles.line}>Ingreso comprometido<PercentageValue value={stats.committedPercent} /></div>}
        <small>El porcentaje compara pagos, compromisos y reservas con ingresos acreditados y previstos.</small>
      </div>)}
      <button className="text-button" onClick={() => navigate('plan')}>Ver proyecciones y presupuestos</button>
    </details>
  </section>;
}

function Spending({ workspace: { data, summary, navigate, period } }: { workspace: Workspace }) {
  const [currency, setCurrency] = useState<Currency>('ARS');
  const totals = summary[currency];
  const previous = useMemo(() => financeSummary(data, addMonths(period, -1)), [data, period]);
  const changes = consumptionChange(summary, previous, currency);
  const rows = summary.items.filter(m => !m.cancelled && isConsumption(m) && m.currency === currency && m.certainty === 'confirmed');
  const { enabled: hidden } = usePrivacyMode();
  return <section className="panel">
    <div className="panel-heading"><h2>¿En qué gastaste?</h2><CurrencyChoice value={currency} change={setCurrency} /></div>
    <p className={styles.hint}>Consumos confirmados menos reintegros. Los pagos de resúmenes no se vuelven a sumar.</p>
    {!totals.categories.length ? <Empty>Sin consumos confirmados en esta moneda.</Empty> : <>
      <div className={styles.line}>Consumo neto<strong><MoneyValue value={totals.consumption} currency={currency} /></strong></div>
      {totals.categories.map(c => {
        const delta = changes?.find(d => d.categoryId === c.categoryId)?.delta;
        const ids = rows.filter(m => m.splits?.length ? m.splits.some(s => s.categoryId === c.categoryId) : (m.categoryId ?? null) === c.categoryId).map(m => m.id);
        return <button type="button" className={styles.bar} key={c.categoryId ?? 'other'} onClick={() => navigate('movements', { currency, ids })}>
          <span className={styles.line}><strong><SensitiveValue value={categoryName(data, c.categoryId)} /></strong>
            <MoneyValue currency={currency} value={c.amount} /></span>
          <Progress percent={c.percent} />
          <span className={styles.line}><small>{ids.length} mov. · <PercentageValue value={c.percent} /></small>
            {!hidden && delta && <small>{!delta.startsWith('-') ? '+' : ''}{money(delta, currency)} vs. mes anterior</small>}</span>
        </button>;
      })}
      {changes === null && <small>Sin comparación mensual por falta de información comparable.</small>}
    </>}
    <button className="text-button" onClick={() => navigate('plan')}>Evolución mensual →</button>
  </section>;
}

export function Overview(workspace: Workspace) {
  const { summary, data, navigate, open } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const latest = Object.values(data).flatMap(rows => Array.isArray(rows) ? rows.map(r => 'updatedAt' in r ? r.updatedAt ?? '' : '') : []).sort().at(-1);
  const active = summary.items.filter(m => !m.cancelled);
  const pending = active.filter(m => (m.status === 'pending' || m.status === 'partial')
    && !(m.kind === 'payoff' && m.excluded) && m.reason !== 'Préstamo cancelado' && m.reason !== 'Préstamo archivado');
  const due = pending.filter(m => m.due && !isCardLine(m)).sort((a,b) => a.due!.localeCompare(b.due!));
  const tasks: [string, Item[]][] = [
    ['Sin clasificar', active.filter(needsCategory)],
    ['Importes por confirmar', pending.filter(m => m.certainty !== 'confirmed')],
    ['Ingresos sin recibo', active.filter(m => m.kind === 'income' && !m.documentId && m.status === 'paid')],
    ['Controles por conciliar', active.filter(m => m.kind === 'control' && !m.reconciled)],
    ['Vencidos', pending.filter(m => m.overdue)],
  ];
  return <>
    {!data.accounts.length && !hidden && <section className={styles.note}>
      <strong>Empezá con tu saldo real</strong><p>Registrá cuánto tenés y la fecha de corte. Los cobros y pagos anteriores ya quedan contemplados.</p>
      <small>Tus saldos, movimientos y reglas son privados y se guardan en tu cuenta. Usá el ícono del ojo para ocultar los importes en pantalla.</small>
      <div className={styles.actions}><button className="button primary" onClick={() => open({ type: 'account' })}>Agregar cuenta</button>
        <button className="text-button" onClick={() => navigate('settings')}>Configuración inicial</button></div>
    </section>}
    <div className={styles.grid}>
      <Balances workspace={workspace} />
      <Spending workspace={workspace} />
    </div>
    <div className={styles.line}><small>{latest ? 'Actualizado ' + timestampLabel(latest) : periodLabel(summary.period)}</small>
      {!!data.movements.length && <button type="button" className="text-button" onClick={() => navigate('movements', { status: 'unclassified' })}>
        {summary.ARS.unclassified + summary.USD.unclassified} sin clasificar</button>}</div>
    <div className={styles.grid}>
        <section className="panel"><div className="panel-heading"><h2>Próximos vencimientos</h2></div>
          {!due.length && <Empty>No hay vencimientos cargados para este período.</Empty>}
          {due.slice(0, 6).map(m => <button key={m.id} className={styles.listButton} onClick={() => navigate('movements', { ids: [m.id] })}>
            <span><SensitiveValue value={m.label} /><small className={m.overdue ? styles.negative : ''}>{m.overdue ? 'Venció ' : ''}{dateLabel(m.due)} · {m.reason ?? kinds[m.kind]}</small></span>
            <MoneyValue value={m.remaining} currency={m.currency} /></button>)}
          {!!due.length && <button className="text-button" onClick={() => navigate('movements', { ids: due.map(row => row.id) })}>Ver todos los vencimientos</button>}
        </section>
        <section className="panel"><div className="panel-heading"><h2>Para revisar</h2></div>
          {tasks.every(([, rows]) => !rows.length) && <Empty>No hay tareas detectadas en este período.</Empty>}
          {tasks.map(([name, rows]) => rows.length > 0 && <button key={name} className={styles.listButton} onClick={() => navigate('movements', { ids: rows.map(r => r.id) })}>{name}<strong>{rows.length} →</strong></button>)}
          {data.loans.some(l => !l.archived && l.payoffStatus && ['planned','requested','quoted'].includes(l.payoffStatus)
            && !loanStatus(data, l, summary.asOf).closed)
            && <button className="text-button" onClick={() => navigate('loans')}>Revisar cancelaciones anticipadas</button>}
          <button className="text-button" onClick={() => navigate('import')}>Revisar Excel o resumen PDF</button>
        </section>
    </div>
  </>;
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
      {item.date && <small>Operación · {dateLabel(item.date)}</small>}
      {item.referenceDate && <small>Referencia · {dateLabel(item.referenceDate)}</small>}
      {item.dueMonth && !item.due && <small>Vencimiento · {periodLabel(item.dueMonth)}</small>}
      {item.cardId && <small>Tarjeta · <SensitiveValue value={data.cards.find(c => c.id === item.cardId)?.label} /></small>}
      {item.splits?.map(part => <div className={styles.line} key={part.categoryId}><SensitiveValue value={categoryName(data, part.categoryId)} /><MoneyValue currency={item.currency} value={part.amount} /></div>)}
      {item.notes && <SensitiveValue value={item.notes} />}
      <small>{item.reason ?? 'Incluido en la proyección'} · <MoneyValue value={item.projected} currency={item.currency} /></small>
      {payments.map(p => <div key={p.id} className={styles.note}>
        <div className={styles.line}><span>{p.reversed ? 'Revertido' : item.kind === 'income' ? 'Cobrado' : 'Pagado'} · {timestampLabel(p.at)}</span>
          <MoneyValue currency={item.currency} value={p.amount} /></div>
        <small><SensitiveValue value={data.accounts.find(a => a.id === p.accountId)?.label} /> {p.debit && <MoneyValue currency="ARS" value={p.debit} />}
          {p.reflected && ' · Ya reflejado'}{p.groupId && ' · Pago agrupado'}</small>
        {!hidden && !p.reversed && <div className={styles.actions}>
          <button className="text-button" onClick={() => open({ type: 'payment', items: [item], payment: p })}>Corregir</button>
          <button className="text-button" onClick={() => open({ type: 'reverse', payment: p })}>Revertir</button></div>}
      </div>)}
    </div>
  </details>;
}

const statusMatches = (row: Item, status?: string) => !status || (status === 'unclassified' ? needsCategory(row) :
  status === 'overdue' ? row.overdue : status === 'estimated' ? row.certainty !== 'confirmed' : row.status === status);

export function Movements(workspace: Workspace & { filters: Filters; onUploadReceipt: () => void }) {
  const { data, filters, summary, open, navigate, onUploadReceipt } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const [query, setQuery] = useState('');
  const [date, setDate] = useState('');
  const [currency, setCurrency] = useState(filters.currency ?? '');
  const [category, setCategory] = useState(filters.categoryId ?? '');
  const [status, setStatus] = useState(filters.status ?? '');
  const [kind, setKind] = useState(filters.kind ?? '');
  const [card, setCard] = useState(filters.cardId ?? '');
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const ids = useMemo(() => filters.ids && new Set(filters.ids), [filters]);
  const rows = summary.items.filter(m => (!ids || ids.has(m.id)) && (!currency || m.currency === currency)
    && (!kind || m.kind === kind) && (!card || m.cardId === card) && statusMatches(m, status)
    && (!category || m.categoryId === category || m.splits?.some(s => s.categoryId === category))
    && (!date || m.date === date || m.due === date)
    && (hidden || !query || [m.label, m.group, m.merchant, m.amount, money(m.amount, m.currency), m.date, m.due]
      .some(v => v?.toLocaleLowerCase('es-AR').includes(query.trim().toLocaleLowerCase('es-AR'))))).sort(byDate);
  const perPage = 20;
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const current = Math.min(page, pages);
  const subset = rows.slice((current - 1) * perPage, current * perPage);
  const selectedRows = rows.filter(row => selected.includes(row.id));
  const mayPay = selectedRows.length > 0 && selectedRows.length <= 100 && selectedRows.every(m => m.payable && m.currency === selectedRows[0].currency
    && (m.kind === 'income') === (selectedRows[0].kind === 'income'));
  const selectedIds = new Set(selectedRows.map(m => m.id));
  const total = amountOf(selectedRows);
  return <section className="panel">
    <div className="panel-heading"><h2>{rows.length} {rows.length === 1 ? 'movimiento' : 'movimientos'}</h2>
      <div className={styles.actions}>
        {!hidden && <button className="text-button" onClick={onUploadReceipt}>Subir recibo de sueldo</button>}
        <button className="text-button" onClick={() => navigate('import')}>Importar resumen</button>
      </div>
    </div>
    {!hidden && <input type="search" aria-label="Buscar movimiento" placeholder="Buscar comercio o importe" value={query} onChange={e => { setQuery(e.target.value); setPage(1); setSelected([]); }} />}
    <details className={styles.extra}><summary>Filtros {date || status || currency || kind || card || category || ids ? '· Activos' : ''}</summary>
    <div className={styles.filters} onChange={() => { setPage(1); setSelected([]); }}>
      <label>Tipo<select value={kind} onChange={e => setKind(e.target.value as MovementKind | '')}><option value="">Todos</option>
        {Object.entries(kinds).map(([k,v]) => <option value={k} key={k}>{v}</option>)}</select></label>
      <label>Moneda<select value={currency} onChange={e => setCurrency(e.target.value)}><option value="">Todas</option>{currencies.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Estado<select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">Todos</option><option value="unclassified">{unclassified}</option><option value="overdue">Vencido</option><option value="estimated">Por confirmar</option>
        {Object.entries(statusLabels).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>Categoría<select value={category} onChange={e => setCategory(e.target.value)}><option value="">Todas</option><CategoryOptions data={data} /></select></label>
      <label>Tarjeta<select value={card} onChange={e => setCard(e.target.value)}><option value="">Todas</option>
        {data.cards.map((c,i) => <option key={c.id} value={c.id}>{hidden ? 'Tarjeta ' + (i + 1) : c.label}</option>)}</select></label>
      <label>Operación o vencimiento<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <button type="button" className="text-button" onClick={() => { setSelected([]); setPage(1); setQuery(''); setDate(''); setKind(''); setStatus(''); setCategory(''); setCurrency(''); setCard(''); navigate('movements'); }}>Ver todos</button>
    </div>
    </details>
    {!rows.length && <Empty>Sin coincidencias. Revisá el período y los filtros.</Empty>}
    {!hidden && !!selectedRows.length && <div className={styles.note}>
      <strong>{selectedRows.length} seleccionados {total && selectedRows.every(m => m.kind === selectedRows[0].kind)
        && <>· Importe <MoneyValue value={total} currency={selectedRows[0].currency} /></>}</strong>
      <div className={styles.actions}>
        <button className="button secondary" disabled={selectedRows.length > 300} onClick={() => open({ type: 'classify', items: data.movements.filter(m => selectedIds.has(m.id)) })}>Clasificar selección</button>
        {mayPay && <button className="button primary" onClick={() => open({ type: 'payment', items: selectedRows })}>{selectedRows[0].kind === 'income' ? 'Cobrar selección' : 'Pagar selección'}</button>}
        <button className="text-button" onClick={() => setSelected([])}>Limpiar selección</button>
      </div>
    </div>}
    {subset.map(m => <article key={m.id} className={styles.movement}>
      {!hidden && <input type="checkbox" aria-label={'Seleccionar ' + m.label} checked={selectedIds.has(m.id)}
        onChange={e => setSelected(e.target.checked ? [...selected, m.id] : selected.filter(x => x !== m.id))} />}
      <div className={styles.flex}>
        <div className={styles.line}>
          <strong><SensitiveValue value={m.label} /> {m.installment && <small>Cuota {m.installment}/{m.total}</small>}</strong>
          <strong><MoneyValue value={m.amount} currency={m.currency} /></strong>
        </div>
        <small>{kinds[m.kind]} · {m.splits?.length ? 'Varias categorías' : <SensitiveValue value={categoryName(data, m.categoryId)} />}{m.group && <> · <SensitiveValue value={m.group} /></>}</small>
        <p className={styles.line}>
          <span className={m.overdue ? styles.negative : styles.badge}>{m.overdue ? 'Vencido' : m.kind === 'income' && m.status === 'paid' ? 'Acreditado' : statusLabels[m.status]}</span>
          {m.due && <small>Vence {dateLabel(m.due)}</small>}
          {m.certainty !== 'confirmed' && <span className={styles.amber}>{m.amount === null ? 'Importe desconocido' : 'Estimado'}</span>}
        </p>
        {m.amount === null && m.reference && <small>Referencia <MoneyValue value={m.reference} currency={m.currency} /></small>}
        {m.status === 'partial' && <small>Resta <MoneyValue value={m.remaining} currency={m.currency} /></small>}
        {m.unbilled && <small>Pendiente de liquidar · no incluido en el resumen</small>}
        {m.paymentId && <small>Pago vinculado</small>}
        <div className={styles.actions}>
          {!hidden && <button className="text-button" onClick={() => open({ type: 'entry', kind: m.kind, item: data.movements.find(r => r.id === m.id) })}>Editar</button>}
          {!hidden && m.payable && <button className="button compact" onClick={() => open({ type: 'payment', items: [m] })}>{m.kind === 'income' ? 'Registrar cobro' : 'Registrar pago'}</button>}
        </div>
        <MovementDetail item={m} workspace={workspace} />
      </div>
    </article>)}
    {pages > 1 && <div className={styles.line}>
      <button className="button secondary" disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button>
      <small>{current} / {pages}</small>
      <button className="button secondary" disabled={current >= pages} onClick={() => setPage(current + 1)}>Siguiente</button>
    </div>}
  </section>;
}
