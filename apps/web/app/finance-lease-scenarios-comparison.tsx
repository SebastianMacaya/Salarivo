import { useState } from 'react';
import { addMonths, cents, decimal, leaseComparison, monthSpan, type Lease } from '@salarivo/finance';
import { percentage, periodLabel } from './format';
import { housingIncome, incomeLabels, type HousingMonth } from './finance-housing';
import type { Workspace } from './finance-controls';
import styles from './finance.module.css';
import ui from './finance-lease-scenarios.module.css';

const series = [
  ['salary','Ingreso neto','#126345'], ['rent','Alquiler','#ad5208'], ['total','Vivienda','#2465b1'],
  ['ipc','IPC','#7f479b'], ['effort','Esfuerzo','#ba3949'],
] as const;
const point = (n: string | null) => n ? n.replace('.', ',') : '—';
const pp = (n: string | null) => n ? point(n) + ' pp' : '—';
const pct = (n: string | null) => n ? percentage(n) : '—';
type Result = ReturnType<typeof leaseComparison>;

function Graph({ result }: { result: Result }) {
  const { normalized: rows } = result;
  const [muted, hide] = useState<string[]>([]);
  const [hover, select] = useState<number>();
  const active = series.filter(([key]) => !muted.includes(key) && rows.some(row => row[key]));
  const points = active.flatMap(([key]) => rows.flatMap(row => row[key] ? [cents(row[key])] : []));
  const highest = points.reduce((a,b)=> a>b ? a:b, 10000n) + 1000n;
  const lowest = points.reduce((a,b)=> a<b ? a:b, 10000n) - 1000n;
  // Convert only bounded SVG coordinates to Number, never the observations.
  const x = (i:number) => 13 + i * 464 / Math.max(1, rows.length - 1);
  const y = (value:bigint) => 186 - Number((value - lowest) * 17000n / (highest - lowest))/100;
  const selected = hover === undefined || hover >= rows.length ? rows.length - 1 : hover;
  const row = rows[selected];
  const complete = active.some(([key]) => rows.filter(r=>r[key]).length >= 2);
  return <>
    <div className={styles.actions} aria-label="Series visibles" role="group">
      {series.map(([key, label, color]) => <button type="button" key={key} className={ui.legend} aria-pressed={!muted.includes(key)}
        onClick={()=>hide(muted.includes(key) ? muted.filter(k=>k!==key) : [...muted,key])}>
        <i style={{background:color}}/>{label}</button>)}
    </div>
    {complete && row ? <>
      <div className={ui.plot}>
        <div className={styles.line}><small>{point(decimal(highest))}</small><small>Base 100</small></div>
        <svg role="img" aria-label="Evolución del ingreso, alquiler, vivienda, IPC y esfuerzo en base 100" viewBox="0 0 490 202"
          onPointerMove={e => {
            const box = e.currentTarget.getBoundingClientRect();
            const i = Math.round((((e.clientX - box.left) / box.width) * 490 - 13) * (rows.length-1)/464);
            select(Math.max(0, Math.min(i, rows.length - 1)));
          }}>
          <path d={'M 13 ' + y(10000n) + ' h 464'} stroke="#99ab9e" strokeWidth="1.5" strokeDasharray="4 4" />
          <path d={'M ' + x(selected) + ' 5 V 196'} stroke="#869b90" />
          {active.map(([key, , color]) => <g key={key} stroke={color} fill={color}>
            <path d={rows.map((r,i)=>r[key] ? (i && rows[i-1][key] ? 'L' : 'M') + x(i) + ' ' + y(cents(r[key])) : '').join(' ')}
              fill="none" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
            {rows.map((r,i)=>r[key] && (rows.length <= 24 || i===selected || !rows[i-1]?.[key] || !rows[i+1]?.[key]) ?
              <circle key={r.period} cx={x(i)} cy={y(cents(r[key]))} r={selected===i ? 5 : 2.6}/> : null)}
          </g>)}
        </svg>
        <div className={styles.line}><small>{point(decimal(lowest))}</small>
          <small>{periodLabel(rows[0].period)} – {periodLabel(rows[rows.length-1].period)}</small></div>
        <label className={ui.cursor}>Consultar mes · {periodLabel(row.period)}
          <input type="range" min={0} max={rows.length-1} value={selected} aria-valuetext={periodLabel(row.period)} onChange={e=>select(Number(e.target.value))}/>
        </label>
        <div aria-live="polite" className={styles.note}>
          {active.map(([key,label])=><div key={key} className={styles.line}>{label}<strong>{point(row[key])}</strong></div>)}
          <div className={styles.line}>Vivienda sobre ingreso<strong>{pct(row.share)}</strong></div>
          {row.estimated && <small>Mes estimado. Se excluye la vivienda de la comparación real.</small>}
        </div>
      </div>
    </> : <p>Necesitás datos de la misma serie al inicio y en otro mes del intervalo para graficarla.</p>}
  </>;
}

export function Comparison({lease,history,workspace}: {lease:Lease;history:HousingMonth[];workspace:Workspace}) {
  const { data, period, summary } = workspace;
  const mode = lease.income?.mode ?? 'salary';
  const [source, setSource] = useState(mode==='future' || !history.some(h=>h.income) ? 'receipt' : 'contract');
  const [span, setSpan] = useState('6');
  const [start, setStart] = useState(history[0]?.period ?? period);
  const [end, setEnd] = useState(period);
  const [year, setYear] = useState(period.slice(0,4));
  const rolling = addMonths(period,1-(Number(span)||1));
  const from = span === 'custom' ? start : span === 'year' ? year + '-01' : span === 'all' ?
    lease.start?.slice(0,7) ?? '' : history[0]?.period>rolling && history[0].period<period ? history[0].period : rolling;
  const to = span === 'custom' ? end : span === 'year' ? year + '-12' : period;
  const getIncome = housingIncome(data,source==='contract' ? lease : {...lease,income:{mode:'receipt'}},summary.asOf);
  const housing = new Map(history.map(h=>[h.period,h]));
  const periods = from.length===7 && to.length===7 && monthSpan(from,to)<600 ? Array.from({length:monthSpan(from,to)+1},(_,i)=>{
    const period = addMonths(from,i);
    const h = housing.get(period);
    return {period, rent:h?.rent ?? null, total:h?.total ?? null, estimated:h?.estimated ?? false,
      rentEstimated:h?.items.find(m=>m.housing?.part==='rent')?.certainty!=='confirmed',
      income:getIncome(period,true).value};
  }) : [];
  const result = leaseComparison(periods, data.quotes, from, to);
  const valid = from && to && monthSpan(from,to)>=1 && result.normalized.length>1;
  const years = [...new Set([...history.map(h=>h.period.slice(0,4)), period.slice(0,4)])].sort().reverse();
  return <div className={styles.stack}>
    <section className={'panel ' + styles.stack}>
      <h2>Alquiler e ingresos en el tiempo</h2>
      <div className={ui.pair}>
        <label>Comparar<select name="compareSpan" value={span} onChange={e=>setSpan(e.target.value)}>
          {[3,6,12].map(n=><option key={n} value={n}>Últimos {n} meses</option>)}
          <option value="all">Desde el inicio del contrato</option><option value="year">Año calendario</option>
          <option value="custom">Elegir período</option>
        </select></label>
        <label>Ingreso para el gráfico<select name="compareIncome" value={source} onChange={e=>setSource(e.target.value)}>
          {mode!=='future' && <option value="contract">{incomeLabels[mode]}</option>}
          <option value="receipt">Sueldo neto de recibos habituales</option>
        </select></label>
        {span==='year' && <label>Año<select value={year} onChange={e=>setYear(e.target.value)}>{years.map(y=><option key={y}>{y}</option>)}</select></label>}
        {span==='custom' && <>
          <label>Desde<input type="month" name="compareStart" value={start} onChange={e=>setStart(e.target.value)}/></label>
          <label>Hasta<input type="month" name="compareEnd" value={end} onChange={e=>setEnd(e.target.value)}/></label>
        </>}
      </div>
      {valid ? <>
        <div><strong>{periodLabel(from)} – {periodLabel(to)}</strong>
          <small>El primer mes vale 100 en cada serie. Un valor de 110 representa un 10 % de aumento. Los espacios indican datos faltantes.</small></div>
        <Graph result={result}/>
        <small>Se usan importes registrados sin estimaciones y la referencia de ingreso de cada mes. IPC nacional del INDEC.</small>
      </> : <p role="alert">{span==='all' && !lease.start ? 'Agregá la fecha de inicio al contrato.' : 'Elegí entre 2 y 600 meses en orden.'}</p>}
    </section>
    {valid && <section className="panel">
      <h2>Cambio acumulado</h2>
      {result.salary && result.rent && <p className={styles.note}>El ingreso varió {pct(result.salary)} y el alquiler {pct(result.rent)}.</p>}
      <div className={styles.line}>Ingreso<strong>{pct(result.salary)}</strong></div>
      <div className={styles.line}>Alquiler<strong>{pct(result.rent)}</strong></div>
      <div className={styles.line}>Costo total de vivienda<strong>{pct(result.total)}</strong></div>
      <div className={styles.line}>IPC nacional<strong>{pct(result.inflation)}</strong></div>
      <div className={styles.line}>Alquiler menos ingreso<strong>{pp(result.gap)}</strong></div>
      <div className={styles.line}>Cambio de esfuerzo<strong>{pp(result.shareChange)}</strong></div>
      <small>Las diferencias de porcentajes se expresan en puntos porcentuales (pp). Para calcular cada cambio se necesitan los dos extremos del período.</small>
      {lease.currency === 'ARS' && <>
        <h3 className={ui.line}>Variación real descontando el IPC</h3>
        <div className={styles.line}>Ingreso<strong>{pct(result.realSalary)}</strong></div>
        <div className={styles.line}>Alquiler<strong>{pct(result.realRent)}</strong></div>
        <div className={styles.line}>Vivienda<strong>{pct(result.realTotal)}</strong></div>
      </>}
    </section>}
  </div>;
}
