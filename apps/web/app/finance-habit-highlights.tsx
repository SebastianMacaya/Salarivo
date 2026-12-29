import { useMemo } from 'react';
import { avoidableReport, cents, equivalences, habitValue, habitInstant, habitLimits, habitRange, habitReport, type Currency, type Habit } from '@salarivo/finance';
import { MoneyValue, PercentageValue } from './privacy-mode';
import { dateLabel } from './format';
import { limitLabels, windowLabels } from './finance-habit-forms';
import type { Workspace } from './finance-controls';
import styles from './finance.module.css';
import ui from './finance-tracking.module.css';

type Props = Workspace & {currency:Currency};

export function HabitHighlights(workspace:Props) {
  const {data,period,summary,currency,navigate} = workspace;
  const habits = data.habits.filter(h => !h.archived && h.currency === currency)
    .sort((a,b) => Number(b.kind==='gaming')-Number(a.kind==='gaming'));
  const range = habitRange(data,period,summary.today,'period');
  const marked = useMemo(() => data.movements.some(m => m.avoidable && m.currency === currency && !m.cancelled)
    ? avoidableReport(data,currency,range.from,range.to,summary.asOf) : null, [data,currency,range.from,range.to,summary.asOf]);
  const markedPercent = marked && equivalences(marked.confirmedExpenses,marked).incomePercent;
  if (!habits.length && !marked?.expenses.length) return null;
  return <section aria-label="Gastos que quiero controlar" className={'panel '+ui.highlight}>
    <h2>Gastos que quiero controlar</h2>
    {habits.slice(0,4).map(h=><Highlight key={h.id} workspace={workspace} habit={h} {...range}/>)}
    {!!marked?.expenses.length && <div className={ui.summary}>
      <button className={styles.listButton} onClick={()=>navigate('habits',{currency})}>
        Gastos que marqué <MoneyValue value={marked.confirmedExpenses} currency={currency}/>
      </button>
      <small>{marked.expenses.length} movimientos{markedPercent && <> · <PercentageValue value={markedPercent}/> del ingreso del período</>}</small>
    </div>}
    <button className="text-button" onClick={()=>navigate('habits',{currency})}>Revisar gastos evitables →</button>
  </section>;
}

function Highlight({habit,workspace,from:periodFrom,to:periodTo}:{habit:Habit;workspace:Props;from:string;to:string}) {
  const {data,summary,open,navigate,currency} = workspace;
  const budget = useMemo(()=>habitReport(data,habit,periodFrom,periodTo,summary.asOf),[data,habit,periodFrom,periodTo,summary.asOf]);
  // Preserve the full calendar total when a payday splits this month's transfers.
  const month = summary.today.slice(0,7);
  const calendar = habitRange(data,month,summary.today,'calendar');
  const split = habit.kind === 'gaming' && workspace.period === summary.livePeriod && periodFrom > calendar.from &&
    data.habitEvents.some(e => e.habitId === habit.id && !e.cancelled && e.confirmed && !e.excluded && !e.parentId &&
      ['wallet','allocated','deposit'].includes(e.kind) && e.date >= calendar.from && e.date < periodFrom);
  const {from,to} = split ? calendar : {from:periodFrom,to:periodTo};
  const report = useMemo(()=>split ? habitReport(data,habit,from,to,summary.asOf) : budget,[split,data,habit,from,to,summary.asOf,budget]);
  const limits = useMemo(()=>habitLimits(data,habit,summary.today),[data,habit,summary.today]);
  const gaming = habit.kind === 'gaming';
  const transfers = report.events.filter(e=>!e.excluded && e.confirmed && !e.parentId && (e.kind==='wallet'||e.kind==='allocated'||e.kind==='deposit'));
  const instants = transfers.flatMap(e=>e.time ? [habitInstant(e)!] : []).sort((a,b)=>a-b);
  const span = instants.length === transfers.length && instants.length > 1 ? instants.at(-1)! - instants[0] : 0;
  const distribution = new Map<string,number>();
  for (const event of transfers) {
    const value = habitValue(event,currency);
    if (value !== null) distribution.set(value,(distribution.get(value) ?? 0)+1);
  }
  const byAmount = [...distribution].sort(([a],[b])=> cents(a)<cents(b) ? -1 : 1);
  const elapsed = span > 0 && span % 3600000 === 0 ? span / 3600000 : undefined;
  const pending = report.events.filter(e=>!e.excluded && !e.parentId && ['wallet','allocated'].includes(e.kind) && e.impact==='pending');
  const money = (v:string|null) => <MoneyValue currency={currency} value={v}/>;
  const detail = () => navigate('habits', {habitId:habit.id,habitCalendar:split},split ? month : workspace.period);
  return <article className={ui.summary}>
    <div className={styles.line}><h3>{habit.label}</h3><small>{split && 'Mes calendario · '}{dateLabel(from)} – {dateLabel(to)}</small></div>
    {split && <button className="text-button" onClick={()=>navigate('habits',{habitId:habit.id})}>
      Período de cobro desde {dateLabel(periodFrom)} · {budget.allocated === null ? 'Revisar cotizaciones' : money(budget.allocated)}
    </button>}
    {report.allocated !== null && <>
      <span className={ui.amount}>{money(report.allocated)}</span>
      <p>{gaming ? 'Dinero destinado' : 'Gastos del período'}{report.days.length > 1 && <> · {dateLabel(report.days[0].date)} – {dateLabel(report.days.at(-1)!.date)}</>}</p>
      <p>{report.count} {report.count === 1 ? 'movimiento' : report.transferCount === report.count ? 'transferencias' : 'movimientos'}
        {elapsed && <> en {elapsed} {elapsed === 1 ? 'hora' : 'horas'}</>}</p>
      {report.lastIncomePercent && <p><strong><PercentageValue value={report.lastIncomePercent}/></strong> de tu último ingreso acreditado</p>}
      {report.incomePercent && <small><PercentageValue value={report.incomePercent}/> del ingreso de este período</small>}
      {report.delta !== null && <small>Diferencia con el período anterior · {money(report.delta)}</small>}
    </>}
    {!report.events.length && !report.expenses.length && <small>Sin operaciones en este período.</small>}
    {!!report.unconverted && <p className={styles.amber}>Falta cotización para {report.unconverted} operaciones.</p>}
    {gaming && report.events.length > 0 && (report.loss === null
      ? <p className={ui.warning}>Pérdida real pendiente de confirmar</p>
      : <p className={report.loss.startsWith('-') ? ui.loss : ''}>Pérdida neta confirmada · {money(report.loss)}</p>)}
    {gaming && byAmount.length>0 && <details className={styles.extra}>
      <summary>Detalle por día e importe</summary>
      {report.days.map(row => <div key={row.date} className={styles.line}>
        <span>{dateLabel(row.date)} · {transfers.filter(e=>e.date===row.date).length} operaciones</span>{money(row.amount)}
      </div>)}
      <div className={styles.line}>Promedio {money(report.average)}</div>
      <div className={styles.line}>Mínimo {money(byAmount[0][0])}</div>
      <div className={styles.line}>Máximo {money(report.maximum)}</div>
      {byAmount.map(([amount,count])=><div key={amount} className={styles.line}>{count} × {money(amount)}</div>)}
    </details>}
    {limits.map(l=><div key={l.metric+l.window}>
      <span>{limitLabels[l.metric]} · {windowLabels[l.window]} · {l.metric==='count' ? l.value : money(l.value)}</span>
      {l.excess ? <p className={styles.negative}>Superaste el límite por {l.metric==='count' ? l.excess : money(l.excess)}.</p>
        : l.alert && <p className={ui.warning}>Alcanzaste el {l.alert}% del límite.</p>}
    </div>)}
    {pending.length>0 && <button className={ui.review} onClick={()=> pending.length<=250 ? open({type:'reconcile',habit,events:pending}) : detail()}>
      Revisá cómo impactan estas transferencias en tus cuentas. ({pending.length}) →
    </button>}
    <div className={styles.actions}>
      <button className="button compact" onClick={detail}>Ver movimientos</button>
      {gaming && <button className="text-button" onClick={()=> open({type:'habitEvent',habit,kind:'settlement',from,to:to>summary.today?summary.today:to})}>Confirmar resultado</button>}
      <button className="text-button" onClick={()=> open({type:'habit',habit,section:'limits'})}>Configurar límite</button>
    </div>
  </article>;
}
