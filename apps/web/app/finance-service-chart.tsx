import { useState } from 'react';
import { addMonths, decimal, type Currency } from '@salarivo/finance';
import { money, percentage, periodLabel } from './format';
import type { HousingMonth } from './finance-housing';
import { compareBills, displayUnits, serviceHistory, serviceUnits, type Utility } from './finance-service-history';
import ui from './finance-service-chart.module.css';

const shortMonth = (period: string) => periodLabel(period).slice(0, 3);
const dated = (period: string) => shortMonth(period) + ' ' + period.slice(0, 4);
const peak = (values: (bigint | null | undefined)[]) =>
  values.reduce<bigint>((max, n) => n && n > max ? n : max, 0n);

function Bar({ value, max }: { value?: bigint | null; max: bigint }) {
  if (value == null) return <span className={ui.missing}>–</span>;
  if (!value) return <span className={ui.zero}>0</span>;
  return <i style={{ height: decimal(value * 10_000n / max) + '%' }}/>;
}

function Delta({ value }: { value: string | null }) {
  if (value === null) return <dd>—</dd>;
  return <dd>{value.startsWith('-') || value === '0.00' ? '' : '+'}{percentage(value)}</dd>;
}

const direction = (value: string) => value === '0.00' ? 'se mantuvo' : value.startsWith('-') ? 'bajó' : 'subió';

export function ServiceChart({ history, period, currency }: {
  history: HousingMonth[]; period: string; currency: Currency;
}) {
  const series = serviceHistory(history);
  const [kind, choose] = useState<Utility>(() => !series.Gas.length || series.Luz.some(r => r.period <= period) ? 'Luz' : 'Gas');
  const [end, setEnd] = useState(period);
  const [selection, select] = useState<string>();
  const unit = serviceUnits[kind];
  const rows = series[kind];
  if (!series.Luz.length && !series.Gas.length) return null;

  const start = addMonths(end, -5);
  const visible = rows.filter(r => r.period >= start && r.period <= end);
  const index = new Map(visible.map(r => [r.period, r]));
  const months = Array.from({ length: 6 }, (_, i) => addMonths(start, i));
  const focus = selection ?? visible.at(-1)?.period ?? end;
  const row = index.get(focus);
  const prev = rows.filter(r => r.period < focus && !r.estimated && r.amount !== null).at(-1);
  const change = row && compareBills(row, prev);
  const maxAmount = peak(visible.map(r => r.amount));
  const maxUsage = peak(visible.map(r => r.quantity));
  const cost = (v: bigint | null) => v === null ? 'Sin dato' : money(decimal(v), currency);
  const used = (v: bigint | null) => v === null ? 'Sin dato' : displayUnits(v) + ' ' + unit;
  const page = (shift: number) => { setEnd(addMonths(end, shift)); select(undefined); };

  return <section className={'panel ' + ui.chart} aria-label="Evolución de servicios">
    <div className={ui.heading}>
      <h2>Luz y gas</h2>
      <div className={ui.toggle} role="group" aria-label="Servicio a comparar">
        {(['Luz', 'Gas'] as const).map(k => <button type="button" key={k} aria-pressed={kind === k}
          onClick={() => { choose(k); select(undefined); }}>{k}</button>)}
      </div>
    </div>
    <div className={ui.pager}>
      <button type="button" aria-label="Meses anteriores" disabled={!rows.some(r => r.period < start)}
        onClick={() => page(-6)}>‹</button>
      <strong>{dated(start)} – {dated(end)}</strong>
      <button type="button" aria-label="Meses siguientes" disabled={end >= period}
        onClick={() => page(6)}>›</button>
    </div>
    <div className={ui.plot} role="group" aria-label="Elegí un mes para ver el detalle">
      <div className={ui.billKey} aria-hidden="true">Importe
        {maxAmount > 0n && <span>Máx. {cost(maxAmount)}</span>}</div>
      <div className={ui.usageKey} aria-hidden="true">Consumo
        {maxUsage > 0n && <span>Máx. {used(maxUsage)}</span>}</div>
      {months.map(month => {
        const point = index.get(month);
        return <button type="button" key={month} aria-pressed={month === focus} aria-label={periodLabel(month)}
          title={point ? cost(point.amount) + ' · ' + used(point.quantity) + (point.estimated ? ' · Estimado' : '') : 'Sin factura registrada'}
          onClick={() => select(month)}>
          <span aria-hidden="true" className={ui.track}><Bar value={point?.amount} max={maxAmount}/></span>
          <span aria-hidden="true" className={ui.track}><Bar value={point?.quantity} max={maxUsage}/></span>
          <span>{shortMonth(month)}</span>
        </button>;
      })}
    </div>
    <div className={ui.detail} aria-live="polite" aria-atomic="true">
      <div className={ui.heading}>
        <strong>{periodLabel(focus)}</strong>
        {row && <small>{row.estimated ? 'Estimado' : row.paid ? 'Pagado' : 'Por pagar'}</small>}
      </div>
      {!row ? <p>Sin factura registrada</p> : <>
        {change && prev && <small>Variación frente a {periodLabel(prev.period)}</small>}
        <dl>
          <div><dt>Importe</dt><dd>{cost(row.amount)}</dd>{change && <Delta value={change.amount}/>}</div>
          <div><dt>Consumo</dt><dd>{used(row.quantity)}</dd>{change && <Delta value={change.quantity}/>}</div>
          <div><dt>Costo medio por {unit}</dt><dd>{cost(row.average)}</dd>{change && <Delta value={change.average}/>}</div>
        </dl>
        {change?.quantity && change.average && <p className={ui.insight}>
          El consumo {direction(change.quantity)} y el costo medio por {unit} {direction(change.average)}.
        </p>}
      </>}
    </div>
    <small>El costo medio incluye cargos fijos e impuestos. Puede variar aunque se mantenga la tarifa.</small>
  </section>;
}
