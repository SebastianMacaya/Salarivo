import { FlowAnalysis } from './finance-flow';
import { BrandMark } from './finance-identity';
import { useMemo, useState } from 'react';
import {
  addMonths, cashStatistics, cents, consumptionAmount, consumptionChange, decimal, financeSummary, ratio, type Currency,
} from '@salarivo/finance';
import { money, periodLabel } from './format';
import { MoneyValue, PercentageValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { Empty, Progress, categoryName, type Filters, type Workspace } from './finance-controls';
import { CurrencyChoice } from './finance-ledger';
import styles from './finance.module.css';

const magnitude = (v: string) => v.replace(/^-/, '');

export function Analysis(workspace:Workspace & {filters:Filters}) {
  const {data,summary,period,navigate,filters}=workspace;
  const [currency,setCurrency] = useState<Currency>(filters.currency ?? 'ARS');
  const {enabled:hidden} = usePrivacyMode();
  const totals = summary[currency];
  const rows = summary.items.filter(m => m.currency === currency && consumptionAmount(m) !== null);
  const months = useMemo(() => Array.from({length: 6}, (_,i) => i === 5 ? summary :
    financeSummary(data,addMonths(period,i-5),{asOf:summary.asOf})), [data,period,summary]);
  const previous = months[4];
  const before = previous[currency];
  const amount = (v:string|null) => <MoneyValue currency={currency} value={v} />;
  const cash = cashStatistics(data,summary,currency);
  const active = summary.accounts.filter(a => a.currency === currency && !a.archived);
  const loans = summary.items.filter(m => !m.cancelled && m.kind === 'loan' && m.currency === currency);
  const shops = new Map<string,{amount:bigint;ids:string[]}>();
  for (const m of rows) {
    const name = m.merchant || m.label;
    const group = shops.get(name) ?? {amount:0n,ids:[]};
    group.amount += cents(consumptionAmount(m)!);
    group.ids.push(m.id);
    shops.set(name,group);
  }
  const largest = [...shops].sort(([,a],[,b]) => a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0);
  const range = months.map(month => {
    const v = month[currency];
    const flows = cashStatistics(data,month,currency);
    return {period:month.period, consumption:v.categories.length ? v.consumption : null,
      flows: flows.flows.length > 0 || v.fees !== '0.00', income:v.income,paid:v.paid};
  });
  const peak = decimal(range.reduce((max,m) => [m.consumption,m.income,m.paid].reduce<bigint>((acc,v) =>
    v && cents(magnitude(v)) > acc ? cents(magnitude(v)) : acc,max),0n));
  const comparison = (label:string, value:string) => <span className={styles.segment}>
    <span className={styles.line}>{label}{amount(value)}</span><Progress percent={ratio(magnitude(value),peak)} /></span>;
  const goCash = (target:string) => navigate('movements',{currency,cash:true},target);
  const groups = () => {
    const changes = consumptionChange(summary, previous, currency);

    return <section className="panel">
      <div className="panel-heading"><h2>¿En qué gastaste?</h2></div>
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

    </section>;
  }
  return <>
    <div className={styles.line}>
      <CurrencyChoice value={currency} change={setCurrency} />
      <button className="text-button" onClick={() => navigate('plan',{currency})}>Ver compromisos futuros →</button>
    </div>
    <FlowAnalysis workspace={workspace} currency={currency} key={currency}/>
    <div className={styles.grid}>
      {groups()}
      <section className="panel">
        <h2>Gastos del período</h2>
        <button className={styles.listButton} onClick={() => navigate('movements',{currency,ids:rows.map(m=>m.id)})}>{periodLabel(period)} {rows.length ? amount(totals.consumption) : 'Sin datos'}</button>
        <button className={styles.listButton} onClick={() => navigate('analysis',{currency},previous.period)}>{periodLabel(previous.period)} {before.categories.length ? amount(before.consumption) : 'Sin datos'}</button>
        <button className={styles.listButton} onClick={() => navigate('movements',{currency,kind:'installment'})}>En cuotas de tarjeta {summary.items.some(m => !m.cancelled && m.currency === currency && m.kind === 'installment') ? amount(totals.installments) : 'Sin datos'}</button>
        <button className={styles.listButton} onClick={() => navigate('movements',{currency,kind:'loan'})}>Cuotas de préstamos {loans.length && loans.every(m=>m.amount !== null) ? amount(decimal(loans.reduce((v,m)=>v+cents(m.amount!),0n))) : loans.length ? 'Por confirmar' : 'Sin datos'}</button>
        <h3>Principales comercios o conceptos</h3>
        {largest.slice(0,5).map(([name,g]) => <button key={name} className={styles.bar} onClick={() => navigate('movements',{ids:g.ids})}>
          <span className={styles.line}><SensitiveValue value={name}/>{amount(decimal(g.amount))}</span>
          <Progress percent={ratio(decimal(g.amount),decimal(largest[0][1].amount))}/></button>)}
        {!rows.length && <Empty>Sin consumos confirmados.</Empty>}
      </section>
      <section className="panel">
        <h2>Ingresos y pagos</h2>
        {cash.flows.length || totals.fees !== '0.00' ? <>
          <button className={styles.listButton} onClick={()=>goCash(period)}>Ingresos acreditados {amount(totals.income)}</button>
          <button className={styles.listButton} onClick={()=>goCash(period)}>Pagos netos {amount(totals.paid)}</button>
          <div className={styles.line}><strong>Diferencia registrada</strong>{amount(cash.difference)}</div>
          <small>Lo cobrado menos los pagos registrados. Si faltan operaciones, puede diferir de tu ahorro real.</small>
          {totals.disbursed !== '0.00' && <div className={styles.line}>Préstamos recibidos, fuera del ingreso {amount(totals.disbursed)}</div>}
          {totals.earnings !== '0.00' && <div className={styles.line}>Rendimientos incluidos {amount(totals.earnings)}</div>}
          {totals.fees !== '0.00' && <div className={styles.line}>Comisiones pagadas {amount(totals.fees)}</div>}
        </> : <Empty>Sin cobros ni pagos registrados en este período.</Empty>}
        {totals.realized !== '0.00' && <button className={styles.listButton} onClick={()=>goCash(period)}>Resultado de retiros {amount(totals.realized)}</button>}
        {cash.committedPercent && <div className={styles.line}>Ingresos del período comprometidos <PercentageValue value={cash.committedPercent}/></div>}
        <small>El porcentaje incluye cobros previstos y pagos ya realizados. Las transferencias propias quedan afuera.</small>
      </section>
      <section className="panel">
        <h2>Dónde está tu dinero hoy</h2>
        <small>Incluye inversiones aunque no puedas retirarlas.</small>
        {active.map(a => <button key={a.id} className={styles.bar} onClick={() => navigate('movements',{accountId:a.id,allPeriods:true})}>
          <span className={styles.line}><span className={styles.actions}>{!hidden && <BrandMark entity={data.accounts.find(row=>row.id===a.id)!} size={30}/>}<SensitiveValue value={data.accounts.find(row => row.id === a.id)?.label} /></span>{a.amount === null ? 'Sin datos' : amount(a.amount)}</span>
          {a.amount && totals.assets && <Progress percent={ratio(a.amount,totals.assets)} />}</button>)}
        {!active.length && <Empty>No hay cuentas en esta moneda.</Empty>}
        <button className="text-button" onClick={() => navigate('accounts')}>Ver saldos y ajustes →</button>
      </section>
    </div>
    <section className="panel"><h2>Últimos seis períodos</h2>
      <small>Consumo por período y cobros o pagos por fecha efectiva. Elegí una barra para ver el detalle.</small>
      <div className={styles.chart}>{range.map(m => <div className={styles.tile} key={m.period}>
        <strong>{periodLabel(m.period)}</strong>
        {m.consumption != null && <button className={styles.bar} onClick={() => navigate('movements',{currency,
          ids:months.find(v=>v.period===m.period)!.items.filter(r => r.currency === currency && consumptionAmount(r) !== null).map(r=>r.id)},m.period)}>
          {comparison('Consumos',m.consumption)}</button>}
        {m.flows && <button className={styles.bar} onClick={() => goCash(m.period)}>
          {comparison('Ingresos',m.income)}{comparison('Pagos',m.paid)}</button>}
        {!m.flows && m.consumption == null && <small>Sin datos</small>}
      </div>)}</div>
    </section>
  </>;
}
