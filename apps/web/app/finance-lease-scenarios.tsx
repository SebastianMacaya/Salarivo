import { useMemo, useRef, useState } from 'react';
import {
  addMonths, cents, changeLeaseAmount, housingIncome, leaseAmountAt, leaseProjection, monthSpan, scenarioAmount, simulateLease, type Lease,
} from '@salarivo/finance';
import { money, percentage, periodLabel } from './format';
import { usePrivacyMode } from './privacy-mode';
import { id, type Workspace } from './finance-controls';
import { sumMoney, type HousingMonth } from './finance-housing';
import { Updates, display, numeric, readMoney } from './finance-lease-scenarios-update';
import { Comparison } from './finance-lease-scenarios-comparison';
import { Moving } from './finance-lease-scenarios-moving';
import styles from './finance.module.css';
import ui from './finance-lease-scenarios.module.css';

type Props = {
  workspace: Workspace; lease: Lease; history: HousingMonth[]; income: string | null;
  view: 'updates' | 'simulator' | 'comparison' | 'projection' | 'moving';
};
export type Situation = Omit<Props, 'view'> & { base: string; fees: string | null; services: string | null; other: string | null };

export function LeaseScenarios(props: Props) {
  const { workspace, lease, history, view } = props;
  const { enabled } = usePrivacyMode();
  if (enabled) return <p className="panel">Activá Mostrar importes para ver cálculos y editar tus escenarios.</p>;
  if (view === 'updates') return <Updates key={lease.id} workspace={workspace} lease={lease}/>;
  if (view === 'comparison') return <Comparison key={lease.id} lease={lease} history={history} workspace={workspace}/>;
  const recent = history.filter(h=>h.period<=workspace.period).at(-1);
  const part = (kind: 'fee'|'service'|'other') => sumMoney((recent?.items ?? [])
    .filter(m=>m.housing?.part===kind && m.housing.include!==false).map(m=>m.amount));
  const input = {...props, base: recent?.period===workspace.period && recent.rent || leaseAmountAt(lease, workspace.period) || lease.currentAmount,
    fees:part('fee'), services:part('service'), other:part('other')};
  if (view==='moving') return <Moving key={lease.id + workspace.period} {...input}/>;
  if (view==='projection') return <Projection key={lease.id + workspace.period} {...input}/>;
  return <Simulator key={lease.id + workspace.period} {...input}/>;
}

export function IncomeScenario({workspace,lease,selected,change}: {
  workspace: Workspace; lease: Lease; selected: string; change: (v:string)=>void;
}) {
  const choices = workspace.data.scenarios.filter(s=>s.type==='salary' && !s.archived && s.currency===lease.currency);
  if (!choices.length) return null;
  return <label>Escenario salarial<select name="salaryScenario" value={selected} onChange={e=>change(e.target.value)}>
    <option value="">Ingreso y aumento manual</option>
    {choices.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}
  </select></label>;
}

function Simulator({lease,base,fees,services,other,income,workspace}:Situation) {
  const {period, data, busy, save} = workspace;
  const customRate = useRef<HTMLInputElement>(null);
  const [values, edit] = useState<Record<string,string>>({
    base:display(base), salary:display(income), rate:'10', payRate:'0',
    fees:display(fees), services:display(services), other:display(other),
  });
  const [date, setDate] = useState(lease.nextUpdate ?? '');
  const [scope, select] = useState('total');
  const [goal, target] = useState('');
  const [scenario, choose] = useState('');
  const [name, rename] = useState('');
  const [error, fail] = useState('');
  const field = (key:string, label:string) => <label>{label}<input inputMode="decimal" name={key} maxLength={24}
    ref={key==='rate' ? customRate : undefined} value={values[key]} placeholder="Pendiente" onChange={e=>edit({...values,[key]:e.target.value})}/></label>;
  const rent = readMoney(values.base);
  const extras = sumMoney(['fees','services','other'].map(k=>readMoney(values[k]) ?? null));
  const salary = readMoney(values.salary) ?? null;
  const choice = data.scenarios.find(s=>s.id===scenario && s.type==='salary');
  const projected = choice ? scenarioAmount(choice, date.slice(0,7) || period) : null;
  const show = (v?:string|null)=>v ? money(v,lease.currency) : 'Sin datos';
  const simulate = (percent:string) => rent && extras ? simulateLease(rent, percent, salary,
    numeric(values.payRate), extras, choice ? projected : undefined) : null;
  const result = simulate(numeric(values.rate));
  const required = result && rent ? housingIncome(scope==='total' ? result.current : rent, scope==='total' ? result.total : result.rent,
    salary, result.income, numeric(goal)) : null;
  const rates = ['0','5','10','15','20','25','30'];
  async function storeScenario() {
    fail('');
    if (!name.trim() || !date || !rent || !result || !/^(?:-?\d{1,2}|\d{3,5})(?:\.\d{1,6})?$/.test(numeric(values.rate))) {
      fail('Ingresá nombre, fecha y una variación válida para guardar.'); return;
    }
    const ok = await save({scenarios:[{ id:id(), type:'rent', label:name.trim(), basePeriod:date.slice(0,7), baseAmount:rent,
      cumulative:true, currency:lease.currency, steps:[{period:date.slice(0,7), percent:numeric(values.rate), date, source:'Simulación manual'}],
      frequency:lease.frequency }]}, 'Escenario disponible en Proyecciones de vivienda.');
    if (ok) rename('');
  }
  return <div className={styles.stack}>
    <section className={'panel ' + styles.stack}>
      <h2>¿Cuánto podría pagar?</h2>
      <small>Simulación personal con los gastos informados. Solo cambia esta vista.</small>
      <div className={styles.switcher + ' ' + ui.rateChoices} role="group" aria-label="Aumento del alquiler">
        {rates.map(r=><button key={r} type="button" aria-pressed={values.rate===r} onClick={()=>edit({...values,rate:r})}>{r} %</button>)}
        <button type="button" aria-pressed={!rates.includes(values.rate)} onClick={()=>customRate.current?.select()}>Otro</button>
      </div>
      <div className={ui.pair}>
        {field('rate','Aumento personalizado (%)')}{field('base','Alquiler de base')}
        {field('salary','Ingreso actual')}{!choice && field('payRate','Aumento salarial esperado (%)')}
        <label>Desde el día<input type="date" name="from" value={date} onChange={e=>setDate(e.target.value)}/></label>
        <IncomeScenario workspace={workspace} lease={lease} selected={scenario} change={choose}/>
      </div>
      <details className={styles.extra} open={!extras}>
        <summary>Expensas, servicios y otros · {show(extras)}</summary>
        <div className={ui.pair}>{field('fees','Expensas')}{field('services','Servicios')}{field('other','Otros gastos')}</div>
      </details>
      {result ? <div className={styles.note} role="status">
        <div>Costo mensual de vivienda<strong className={ui.major}>{show(result.total)}</strong></div>
        <div className={styles.line}>Nuevo alquiler<strong>{show(result.rent)}</strong></div>
        <div className={styles.line}>Diferencia mensual<strong>{show(result.delta)}</strong></div>
        <div className={styles.line}>Diferencia en 12 meses<strong>{show(result.yearly)}</strong></div>
        <small>Suponiendo el mismo importe durante 12 meses.</small>
        <div className={styles.line}>Ingreso proyectado<strong>{show(result.income)}</strong></div>
        <div className={styles.line}>Porcentaje del ingreso<strong>{percentage(result.share)}</strong></div>
        <div className={styles.line}>Después de vivienda<strong>{show(result.remaining)}</strong></div>
        {result.points && <div className={styles.line}>Cambio de esfuerzo<strong>{display(result.points)} pp</strong></div>}
        {!result.income && <small>Necesitás un ingreso positivo para calcular el esfuerzo.</small>}
      </div> : <p role="alert">Revisá el importe de base, los gastos y la variación ingresada.</p>}
      <details className={styles.extra}><summary>Comparar aumentos</summary>
        {rates.map(r=><div className={styles.line} key={r}>{r} %<strong>{show(simulate(r)?.total)}</strong></div>)}
        <div className={styles.line}>Tu escenario<strong>{show(result?.total)}</strong></div>
      </details>
      <details className={styles.extra}><summary>Guardar para una proyección</summary>
        <label>Nombre del escenario<input name="scenarioName" maxLength={160} value={name} onChange={e=>rename(e.target.value)}/></label>
        <small>Guardá la base y el porcentaje para usarlos en Proyección → Escenario guardado. El contrato y los gastos se mantienen sin cambios.</small>
        <button type="button" className="button secondary" disabled={busy} onClick={()=>void storeScenario()}>Guardar escenario</button>
        {error && <p role="alert">{error}</p>}
      </details>
    </section>
    <section className={'panel ' + styles.stack}>
      <h2>¿Cuánto tendría que cobrar?</h2>
      <div className={ui.pair}>
        <label>Comparar con<select value={scope} onChange={e=>select(e.target.value)}>
          <option value="total">Toda la vivienda</option><option value="rent">Solo alquiler</option></select></label>
        <label>Objetivo personal (%)<input name="target" inputMode="decimal" placeholder="Mantener proporción" value={goal}
          onChange={e=>target(e.target.value)} /></label>
      </div>
      <small>Dejá el objetivo vacío para mantener tu proporción actual. Podés elegir hasta el 100 %.</small>
      {required?.required ? <div>
        <div>Ingreso necesario<strong className={ui.major}>{show(required.required)}</strong></div>
        <div className={styles.line}>Diferencia con el actual<strong>{show(required.increase)}</strong></div>
        <div className={styles.line}>Aumento salarial requerido<strong>{percentage(required.rate)}</strong></div>
        <div className={styles.line}>Necesario menos proyectado<strong>{show(required.shortfall)}</strong></div>
        <div className={styles.line}>Sin aumento salarial<strong>{percentage(required.flatShare)}</strong></div>
      </div> : <p>Ingresá un ingreso actual positivo o un objetivo válido.</p>}
    </section>
  </div>;
}

const projectionModes = {
  flat:'Mantener el alquiler actual', published:'Contrato e índices publicados', ipc:'IPC mensual supuesto',
  custom:'Porcentaje por ajuste', saved:'Escenario guardado', renew:'Simular renovación', move:'Simular mudanza',
};

function Projection({workspace,lease,history,income}: Situation) {
  const {data,period} = workspace;
  const from = addMonths(period, 1);
  const [range, setRange] = useState('3');
  const [mode, change] = useState<keyof typeof projectionModes>('flat');
  const [rate, setRate] = useState('');
  const [salaryRate, increase] = useState('0');
  const [scenario, choose] = useState(lease.income?.scenarioId ?? '');
  const [rentChoice, pickRent] = useState('');
  const [move, select] = useState('');
  const [apply, start] = useState(lease.nextUpdate?.slice(0,7) ?? from);
  const [renewal, renew] = useState('');
  const [irregular, include] = useState(false);
  const [page, setPage] = useState(0);
  const salaryScenario = data.scenarios.find(s=>s.type==='salary' && s.currency===lease.currency && !s.archived && s.id===scenario);
  const choices = data.scenarios.filter(s=>s.type==='rent' && s.currency===lease.currency && !s.archived);
  const rentScenario = choices.find(s=>s.id===rentChoice);
  const months = range==='end' ? lease.end ? monthSpan(from,lease.end)+1 : 0 : Number(range);
  const option = lease.alternatives?.find(o=>o.id===move);
  const show = (n:string|null)=>n ? money(n,lease.currency) : 'Pendiente';
  const valid = months>0 && months<=600;
  const estimates = useMemo(()=>{
    if (!valid) return [];
    const byMonth = new Map(history.map(h=>[h.period,h]));
    const recurring = new Map<string, HousingMonth['items'][number]>();
    function costs(h?: HousingMonth) {
      const actual = new Set<string>();
      const amounts:(string|null)[] = [];
      for (const m of h?.items??[]) {
        if (!m.housing || m.housing.part==='rent') continue;
        const key = [m.housing.part,m.label.toLowerCase(),m.housing.provider].join('/');
        actual.add(key);
        if (m.housing.include===false || m.excluded) { recurring.delete(key); continue; }
        amounts.push(m.amount??m.reference??null);
        recurring.set(key,m);
      }
      return {actual,amounts};
    }
    for (const h of history) if (h.period < from) costs(h);
    return Array.from({length:months},(_,i)=>{
      const current = addMonths(from,i);
      const h = byMonth.get(current);
      const {actual,amounts} = costs(h);
      let estimatedExtras = false;
      for (const [key,m] of recurring) {
        const frequency = m.housing?.frequency ?? (irregular ? 1 : undefined);
        if (!frequency || actual.has(key) || monthSpan(m.period,current)%frequency) continue;
        estimatedExtras = true;
        amounts.push(m.amount??m.reference??null);
      }
      return {period:current, rent:h?.rent??null, extras:sumMoney(amounts), estimatedExtras,
        estimated:h?.items.find(m=>m.housing?.part==='rent')?.certainty!=='confirmed'};
    });
  },[history,from,months,valid,irregular]);
  const manual = mode==='ipc' || mode==='custom';
  const hypothetical = manual || mode==='renew' || mode==='move';
  const amount = readMoney(renewal);
  const bad = !valid ? 'Revisá la fecha final del contrato.' :
    hypothetical && (!apply || apply<from || apply>addMonths(from,months-1)) ? 'Elegí una fecha dentro de los meses de la proyección.' :
    manual && !changeLeaseAmount('100',numeric(rate)) ? 'Ingresá un porcentaje válido.' :
    mode==='ipc' && !lease.frequency ? 'Indicá la frecuencia del ajuste en Contrato.' :
    mode==='move' && !option ? 'Guardá y elegí una alternativa de mudanza.' :
    mode==='saved' && !rentScenario ? 'Elegí un escenario de alquiler. Podés guardarlo en Simular aumento.' :
    mode==='renew' && (!amount || !cents(amount)) ? 'Indicá el alquiler propuesto para la renovación.' :
    !salaryScenario && !changeLeaseAmount('100',numeric(salaryRate)) ? 'Revisá la variación salarial.' : '';
  const rows = bad ? [] : leaseProjection(lease, data.quotes, {mode,from,months,apply,rate:numeric(rate),option,
    salary:income,salaryRate:numeric(salaryRate),salaryScenario,rentScenario,extras:null,estimates,renewal:amount});
  const endPage = Math.max(0,Math.ceil(rows.length/12)-1);
  const currentPage = Math.min(page,endPage);
  const total = sumMoney(rows.map(r=>r.total));
  return <div className={styles.stack}>
    <section className={'panel ' + styles.stack}>
      <h2>Proyecciones de vivienda</h2>
      <div className={ui.pair}>
        <label>Próximos meses<select name="forecastRange" value={range} onChange={e=>{setRange(e.target.value);setPage(0);}}>
          {[3,6,12].map(n=><option key={n} value={n}>{n} meses</option>)}
          <option value="end" disabled={!lease.end}>Hasta fin de contrato</option></select></label>
        <label>Escenario<select name="forecastMode" value={mode} onChange={e=>{
          const next = e.target.value as keyof typeof projectionModes;
          change(next); setPage(0);
          start(next==='renew' && lease.end ? addMonths(lease.end.slice(0,7),1) :
            next==='move' ? from : lease.nextUpdate?.slice(0,7) ?? from);
        }}>{Object.entries(projectionModes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        {hypothetical && <label>Aplicar desde<input type="month" name="forecastFrom" min={from} value={apply} onChange={e=>start(e.target.value)}/></label>}
        {manual && <label>{mode==='ipc' ? 'IPC mensual hipotético (%)' : 'Aumento por ajuste (%)'}
          <input name="forecastRate" inputMode="decimal" value={rate} onChange={e=>setRate(e.target.value)}/></label>}
        {mode==='renew' && <label>Alquiler al renovar<input inputMode="decimal" value={renewal} onChange={e=>renew(e.target.value)}/></label>}
        {mode==='saved' && <label>Escenario de alquiler<select name="rentScenario" value={rentChoice} onChange={e=>pickRent(e.target.value)}>
          <option value="">Elegí un escenario</option>
          {choices.map(s=><option key={s.id} value={s.id}>{s.label} · {periodLabel(s.basePeriod)}</option>)}
        </select></label>}
        {mode==='move' && <label>Vivienda alternativa<select name="destination" value={move} onChange={e=>select(e.target.value)}>
          <option value="">Elegí una alternativa</option>
          {lease.alternatives?.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}
        </select></label>}
        <IncomeScenario workspace={workspace} lease={lease} selected={scenario} change={choose}/>
        {!salaryScenario && <label>Aumento salarial al inicio (%)<input name="forecastSalary" inputMode="decimal" value={salaryRate}
          onChange={e=>increase(e.target.value)}/></label>}
      </div>
      <label className={styles.check}><input type="checkbox" checked={irregular} onChange={e=>include(e.target.checked)}/>
        Repetir cada mes los gastos sin frecuencia informada</label>
      <small>Las facturas guardadas tienen prioridad para cada servicio. Los otros gastos usan la frecuencia y el último valor informado. Los de frecuencia irregular se suman solo cuando están cargados, salvo que elijas repetirlos.</small>
      <small>Esta vista compara tu ingreso con la vivienda. No crea compromisos ni descuenta del disponible una segunda vez.</small>
      {mode==='published' && !lease.nextUpdate && <p className={styles.amber}>Falta la fecha del próximo ajuste. Se mantiene la base informada.</p>}
      {mode==='ipc' && <small>Se acumula el supuesto mensual durante los meses de cada ajuste. No es un pronóstico del INDEC.</small>}
      {mode==='custom' && <small>{lease.frequency ? 'Se repite cada ' + lease.frequency + ' meses.' : 'Se aplica una vez.'}</small>}
      {mode==='saved' && rentScenario && <small>Se aplican los ajustes guardados desde {periodLabel(rentScenario.basePeriod)}. Antes se conserva la base del contrato.</small>}
      {mode==='move' && <small>Incluye los costos mensuales. Los gastos de entrada y el depósito se consultan en Simular mudanza.</small>}
      {bad ? <p role="alert">{bad}</p> : <div className={styles.note}>
        <span>Vivienda en {months} meses</span>
        <strong className={ui.major}>{show(total)}</strong>
        {!total && <small>Faltan importes para completar la suma.</small>}
        <small>{salaryScenario ? 'Ingreso del escenario ' + salaryScenario.label : 'Ingreso de referencia con tu variación salarial.'}</small>
      </div>}
    </section>
    {!!rows.length && <div className={ui.cards}>
      {rows.slice(currentPage*12,currentPage*12+12).map((r,i)=><section className="panel" key={r.period}>
        <h3>{periodLabel(r.period)}</h3>
        <div className={styles.line}>Alquiler<strong>{show(r.rent)}</strong></div>
        <div className={styles.line}>Expensas y servicios<strong>{show(r.extras)}</strong></div>
        <div className={styles.line}>Vivienda<strong>{show(r.total)}</strong></div>
        <div className={styles.line}>Ingreso<strong>{show(r.income)}</strong></div>
        <div className={styles.line}>Esfuerzo<strong>{percentage(r.share)}</strong></div>
        <div className={styles.line}>Resto del ingreso<strong>{show(r.remaining)}</strong></div>
        <small>{r.source} · {estimates[currentPage*12+i]?.estimatedExtras ? 'Gastos estimados' : 'Gastos registrados'}
          {r.next && ' · Próximo ajuste ' + periodLabel(r.next)}</small>
      </section>)}
    </div>}
    {endPage>0 && <div className={styles.actions}>
      <button className="button secondary" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>12 meses anteriores</button>
      <button className="button secondary" disabled={currentPage===endPage} onClick={()=>setPage(currentPage+1)}>12 meses siguientes</button>
    </div>}
  </div>;
}
