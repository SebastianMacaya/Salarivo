import { useMemo, useState } from 'react';
import { addMonths, amountOf, cashStatistics, cents, decimal, consumptionAmount, financeSummary, isCardLine, nextPayday, ratio, type Currency } from '@salarivo/finance';
import { periodLabel, dateLabel } from './format';
import { MoneyValue, PercentageValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { Empty, Progress, type Filters, type Workspace } from './finance-controls';
import { CurrencyChoice } from './finance-ledger';
import styles from './finance.module.css';

const modes = {
  projection: 'Proyección', consumption: 'Consumos', cash: 'Ingresos y pagos', installments: 'Cuotas de tarjeta',
  purchases: 'Consumo en tarjetas', loan: 'Préstamos',
};

export function Planning({ data, period, summary, navigate, open, filters }: Workspace & { filters:Filters }) {
  const { enabled: hidden } = usePrivacyMode();
  const [currency, setCurrency] = useState<Currency>(filters.currency ?? 'ARS');
  const [range, setRange] = useState('3');
  const [mode, setMode] = useState<keyof typeof modes>('projection');
  const [start, setStart] = useState(period);
  const [end, setEnd] = useState(addMonths(period, 5));
  const [carry, setCarry] = useState(data.settings[0]?.carry ?? false);
  const budget = summary.budgets.filter(b => b.currency === currency);
  const amounts = summary[currency];
  const payday = nextPayday(data,summary.today);
  const untilPayday = summary.allItems.filter(m => m.currency === currency && !m.historical && m.included && m.due && payday && m.due < payday && m.kind !== 'income' && m.kind !== 'refund');
  const rangeStart = range === 'custom' ? start : range === 'year' ? period.slice(0, 4) + '-01' : period;
  const rangeEnd = range === 'custom' ? end : addMonths(rangeStart, (range === 'year' ? 12 : Number(range)) - 1);
  const valid = /^\d{4}-\d\d$/.test(rangeStart) && /^\d{4}-\d\d$/.test(rangeEnd)
    && rangeStart <= rangeEnd && rangeEnd < addMonths(rangeStart, 48);
  const months = useMemo(() => {
    if (!valid) return [];
    const entries = [];
    for (let month = rangeStart; month <= rangeEnd; month = addMonths(month, 1)) {
      const monthView = financeSummary(data, month, { carry });
      const monthTotals = monthView[currency];
      const items = monthView.items.filter(m => !m.cancelled && m.currency === currency);
      const flows = mode === 'cash' ? cashStatistics(data, monthView, currency) : undefined;
      const lines = items.filter(m => isCardLine(m) && m.certainty === 'confirmed');
      const installments = items.filter(m => m.kind === 'installment');
      const loans = items.filter(m => m.included && (m.kind === 'loan' || m.kind === 'payoff'));
      const consumed = items.filter(m => consumptionAmount(m) !== null);
      const known = flows ? flows.flows.length > 0 || monthTotals.fees !== '0.00' : mode === 'consumption' ? consumed.length > 0
        : mode === 'installments' ? installments.length > 0 : mode === 'purchases' ? lines.length > 0 : mode === 'loan' ? loans.length > 0
          : items.some(m => m.kind !== 'control') || monthView.budgets.some(b => b.currency === currency);
      const series: [string, string | null][] = flows ? [['Cobrado', monthTotals.income], ['Pagado', monthTotals.paid], ['Diferencia', flows.difference]]
        : mode === 'projection' ? [['Entradas previstas', monthTotals.expected], ['Pendiente', monthTotals.pending], ['Estimado incluido', monthTotals.estimated],
          ['Presupuestos', monthTotals.reserve], [month === monthView.currentPeriod || (carry && month > monthView.currentPeriod) ? 'Disponible proyectado' : 'Resultado sin saldo anterior', monthTotals.projected]]
        : mode === 'installments' ? [['Cuotas', monthTotals.installments], ['Se libera al finalizar', monthTotals.endingInstallments]]
        : mode === 'loan' ? [['Pendiente', amountOf(loans.map(m => ({ ...m, amount: m.remaining })))]]
        : mode === 'purchases' ? [['Consumos netos', amountOf(lines)], ['Compras nuevas', amountOf(lines.filter(m => m.kind === 'purchase'))]]
        : [['Consumos confirmados', monthTotals.consumption]];
      const list = mode === 'purchases' ? lines : mode === 'installments' ? installments : mode === 'loan' ? loans : mode === 'consumption' ? consumed : items;
      entries.push({ month, known, series, partial: monthTotals.partial || items.some(m => m.certainty !== 'confirmed'), ids: list.map(m => m.id) });
    }
    return entries;
  }, [data, currency, mode, rangeStart, rangeEnd, valid, carry]);
  const maximum = decimal(months.flatMap(m => m.known ? m.series : []).reduce((max, [, value]) => {
    const n = value ? cents(value.replace(/^-/,'')) : 0n;
    return max > n ? max : n;
  }, 0n));
  const money = (value: string | null) => <MoneyValue value={value} currency={currency} />;
  return <>
    <div className={styles.line}>
      <CurrencyChoice value={currency} change={setCurrency} />
      {!hidden && <div className={styles.actions}>
        <button className="button secondary" onClick={() => open({ type: 'next' })}>Preparar mes siguiente</button>
        <button className="button primary" onClick={() => open({ type: 'budget' })}>+ Presupuesto</button>
      </div>}
    </div>
    <section className="panel">
      <h2>Mi dinero hoy</h2>
      <div className={styles.line}>Para gastar {money(amounts.available)}</div>
      {payday && <button className={styles.listButton} onClick={() => navigate('commitments',{currency,ids:untilPayday.map(m=>m.id)})}>
        Pagos con fecha anterior al cobro del {dateLabel(payday)} · {untilPayday.length}
      </button>}
      <button className="text-button" onClick={() => navigate('plan',{currency},addMonths(summary.livePeriod,1))}>Próximo período →</button>
      <details className={styles.extra}><summary>Cómo se proyecta {periodLabel(period)}</summary>
        <div className={styles.line}>Saldo de partida {money(amounts.opening)}</div>
        <div className={styles.line}>Falta cobrar {money(amounts.expected)}</div>
        <div className={styles.line}>Falta pagar {money(amounts.pending)}</div>
        <div className={styles.line}>Separado por presupuestos {money(amounts.reserve)}</div>
        <div className={styles.line}>Resultado {money(amounts.projected)}</div>
        <small>{period === summary.currentPeriod ? 'La base ya incluye los cobros y pagos registrados.' : data.settings[0]?.carry && period > summary.currentPeriod ? 'Se suman los resultados de los meses anteriores.' : 'El mes comienza sin saldo anterior.'}</small>
        {!!amounts.unknown && <p>Importes por confirmar · {amounts.unknown}</p>}
        {summary.items.filter(m => !m.cancelled && m.currency === currency).map(m => <button className={styles.listButton} key={m.id} onClick={() => navigate('movements',{ids:[m.id]})}>
          <span><SensitiveValue value={m.label}/><small>{m.reason ?? (m.certainty === 'confirmed' ? 'Confirmado' : 'Por confirmar')}</small></span>{money(m.projected)}
        </button>)}
      </details>
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Presupuestos · {periodLabel(period)}</h2>
        <small>Dinero separado en la proyección · {money(amounts.reserve)}</small></div>
      {!budget.length && <Empty>Sin presupuesto en esta moneda y período. Podés fijar un límite para gastos nuevos.</Empty>}
      <div className={styles.grid}>{budget.map(b => <article key={b.id} className={styles.note}>
        <div className={styles.line}><strong><SensitiveValue value={b.label} /></strong><PercentageValue value={b.percent} /></div>
        <Progress percent={b.percent} />
        <div className={styles.line}>Presupuesto{money(b.amount)}</div>
        <div className={styles.line}>Gastaste{money(b.spent)}</div>
        {b.allocated !== '0.00' && <div className={styles.line}>Ya reservado {money(b.allocated)}</div>}
        {b.excess === '0.00' && <div className={styles.line}>Te quedan {money(b.reserve)}</div>}
        <small>{b.excluded ? 'Solo como límite para hoy' : 'El resto reduce tu disponible durante este período'}</small>
        {b.excess !== '0.00' && <div className={styles.negative}>Te excediste · {money(b.excess)}</div>}
        <div className={styles.actions}>
          {!hidden && <button className="text-button" onClick={() => open({ type: 'budget', budget: data.budgets.find(row => row.id === b.id) })}>Editar presupuesto</button>}
          <button className="text-button" onClick={() => navigate('movements', { ids: b.ids })}>Ver movimientos ({b.ids.length})</button>
        </div>
      </article>)}</div>
      <small>Solo se reserva la diferencia positiva entre el límite y el consumo elegible. Las cuotas de compras anteriores quedan afuera salvo que las incluyas.</small>
      {!hidden && data.budgets.filter(b => b.period === period && b.currency === currency && b.archived).map(b =>
        <button key={b.id} type="button" className="text-button" onClick={() => open({ type: 'budget', budget: b })}>Editar presupuesto archivado · {b.label}</button>)}
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Evolución mensual</h2></div>
      <div className={styles.filters}>
        <label>Qué querés ver<select value={mode} onChange={e => setMode(e.target.value as keyof typeof modes)}>
          {Object.entries(modes).map(([key,name]) => <option key={key} value={key}>{name}</option>)}</select></label>
        <label>Períodos<select value={range} onChange={e => setRange(e.target.value)}>
          {[3,6,12].map(n => <option key={n} value={n}>{n} meses</option>)}<option value="year">Año seleccionado</option><option value="custom">Personalizado</option></select></label>
        {range === 'custom' && <>
          <label>Desde<input type="month" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label>Hasta<input type="month" value={end} onChange={e => setEnd(e.target.value)} /></label>
        </>}
        {mode === 'projection' && <label>Para esta comparación<select value={carry ? 'yes' : 'no'} onChange={e => setCarry(e.target.value === 'yes')}>
          <option value="no">Sin arrastre</option><option value="yes">Arrastrar saldo</option></select></label>}
      </div>
      {!valid && <p className="message warning">Elegí un rango válido de hasta 48 meses.</p>}
      <p className={styles.hint}>{valid && <>{periodLabel(rangeStart)} – {periodLabel(rangeEnd)}. </>}Los meses parciales reflejan solo lo registrado. Elegí un mes para consultar su detalle.</p>
      <div className={styles.chart}>{months.map(m => <button key={m.month} type="button" className={styles.bar} disabled={!m.known}
        onClick={() => navigate('movements', mode === 'cash' ? {cash:true,currency} : { ids: m.ids }, m.month)}>
        <strong>{periodLabel(m.month)}{m.partial && m.known ? ' · Parcial' : ''}</strong>
        {!m.known ? <small>Sin datos</small> : m.series.map(([label, value]) => <span key={label} className={styles.segment}>
          <span className={styles.line}><small>{label}</small><span className={value?.startsWith('-') ? styles.negative : ''}>{money(value)}</span></span>
          {value && <Progress percent={ratio(value.replace(/^-/,''), maximum)} />}
        </span>)}
      </button>)}</div>
    </section>
    <section className="panel"><div className="panel-heading"><h2>Período y escenarios</h2></div>
      {data.settings[0]?.mode === 'payday' && <p>Fecha de cobro {data.settings[0].paydays.includes(summary.payday) ? 'informada' : 'estimada'} · {dateLabel(summary.payday)}</p>}
      <button className="text-button" onClick={() => navigate('settings')}>Ajustar cobros, alquiler y cotizaciones →</button>
    </section>
  </>;
}
