import { useState, type FormEvent } from 'react';
import { cents, monthSpan, type Currency, type Lease, type LeaseIndex } from '@salarivo/finance';
import { dateLabel, periodLabel } from './format';
import { MoneyValue, usePrivacyMode } from './privacy-mode';
import { Amount, Check, CurrencyField, field, id, optionalAmount, Progress, readAmount, written, type Workspace } from './finance-controls';
import { FinanceAttachments } from './finance-attachments';
import { LeaseImport } from './finance-lease-import';
import styles from './finance.module.css';

type Props = { workspace: Workspace; lease: Lease };
type Deposit = NonNullable<Lease['deposit']>;
type Event = NonNullable<Lease['reminders']>[number]['event'];
type Section = 'details' | 'renew' | 'deposit' | 'alerts';
const states: Record<Lease['status'], string> = {
  active: 'Activo', future: 'Futuro', renewed: 'Renovado', ended: 'Finalizado', terminated: 'Rescindido', archived: 'Archivado',
};
const indexes: Record<LeaseIndex, string> = {
  manual: 'Manual o por confirmar', ipc: 'IPC', icl: 'ICL', fixed: 'Incremento fijo', percent: 'Porcentaje', other: 'Otro índice mensual',
};
const depositStates = {
  held: 'Dinero inmovilizado', claim: 'Derecho de cobro', partial: 'Devolución parcial', returned: 'Devuelto', deducted: 'Aplicado a deducciones',
};
const events: [Event, string][] = [
  ['rent','Pago del alquiler'], ['fees','Expensas'], ['service','Servicios'], ['update','Próximo ajuste'],
  ['index','Publicación del índice'], ['invoice','Recepción de liquidación'], ['renewal','Renovación'],
  ['end','Fin del contrato'], ['deposit','Devolución del depósito'],
];
const submitLabels: Record<Section, string> = {
  details: 'Guardar contrato', renew: 'Crear renovación', deposit: 'Guardar depósito', alerts: 'Guardar avisos',
};
const days = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 86400000);
const duration = (n:number) => n + (n === 1 ? ' día' : ' días');
const showDate = (value?:string) => value ? dateLabel(value) : 'Fecha pendiente';
const optionalNumber = (f:FormData,key:string) => written(f,key) ? Number(field(f,key)) : undefined;

function ContractTime({ lease, today }: { lease: Lease; today: string }) {
  const { start, end } = lease;
  const total = start && end ? days(start, end) : 0;
  const elapsed = start ? days(start, end && today > end ? end : today) : null;
  const left = end ? days(today, end) : null;
  const months = left && end ? Math.max(0, monthSpan(today,end) - Number(end.slice(8) < today.slice(8))) : 0;
  const percent = total && elapsed !== null ? Math.floor(elapsed * 100 / total) : null;
  return <section className={'panel ' + styles.stack}>
    <div className={styles.line}>
      <h2>Vigencia del contrato</h2>
      <span className={styles.tag}>{states[lease.status]}{lease.primary && ' · Vivienda principal'}</span>
    </div>
    <div className={styles.line}><span>{showDate(start)}</span><span>{showDate(end)}</span></div>
    {percent !== null && <>
      <Progress percent={String(percent)} />
      <strong>{percent}% del plazo transcurrido</strong>
    </>}
    <div className={styles.grid}>
      <div><small>Tiempo transcurrido</small>{elapsed === null ? 'Inicio pendiente' : duration(elapsed)}</div>
      <div><small>Hasta el final pactado</small>{left === null ? 'Fin pendiente' : duration(left)}
        {months > 0 && <small>{months} {months === 1 ? 'mes completo' : 'meses completos'}</small>}</div>
    </div>
    {start && today < start && <p>Empieza en {duration(days(today,start))}.</p>}
    <div>
      <div className={styles.line}>Próximo ajuste <strong>{showDate(lease.nextUpdate)}</strong></div>
      <div className={styles.line}>Vencimiento mensual <strong>{lease.dueDay ? 'Día ' + lease.dueDay : 'Por confirmar'}</strong></div>
      {lease.deposit?.due && <div className={styles.line}>Devolución del depósito <strong>{dateLabel(lease.deposit.due)}</strong></div>}
    </div>
  </section>;
}

function ContractFields({ workspace, lease, renew }: Props & { renew: boolean }) {
  const [currency, setCurrency] = useState(lease.currency);
  const [index, setIndex] = useState(lease.index);
  const [primary, setPrimary] = useState(!renew && !!lease.primary);
  const [status, setStatus] = useState<Lease['status']>(renew ? 'future' : lease.status);
  const existing = renew ? undefined : lease;
  const otherHome = workspace.data.leases.find(l => l.primary && (renew || lease.id !== l.id));
  const linked = !!existing && (workspace.data.movements.some(m => m.housing?.leaseId === lease.id)
    || !!lease.updates?.length || !!lease.reserve || !!lease.income || !!lease.alternatives?.length);
  const referenceType = index === 'icl' ? 'date' : 'month';
  const oldIndex = existing?.index === index ? existing : undefined;
  const location = [['address','Dirección'],['city','Localidad'],['province','Provincia'],['country','País'],
    ['property','Tipo de propiedad'],['agency','Inmobiliaria'],['landlord','Propietario'],['contact','Contacto']] as const;
  return <>
    {renew && <p className={styles.note}>Se guardará un contrato futuro separado. Revisá los datos que siguen vigentes.
      El contrato anterior, sus pagos, depósito y archivos siguen en su historial.</p>}
    <div className={styles.grid}>
      <label>Nombre del contrato<input name="label" maxLength={160} required defaultValue={renew ? (lease.label.slice(0,146)+' · Renovación') : lease.label}/></label>
      {!renew && <label>Estado<select name="status" value={status} onChange={e=>setStatus(e.target.value as Lease['status'])}>
        {Object.entries(states).map(([v,label]) => <option key={v} value={v}>{label}</option>)}
      </select></label>}
      <Amount name="currentAmount" label="Alquiler actual sin otros gastos" value={existing?.currentAmount}/>
      <CurrencyField value={currency} onChange={setCurrency} locked={linked}/>
      <label>Mes de ese importe<input type="month" name="basePeriod" required defaultValue={existing?.basePeriod}/></label>
      <Check name="estimated" checked={renew || lease.estimated}>Es una estimación</Check>
      <label>Inicio<input name="start" type="date" defaultValue={existing?.start}/></label>
      <label>Fin del contrato<input name="end" type="date" defaultValue={existing?.end}/></label>
      <label>Duración acordada en meses<input name="duration" type="number" min="1" max="600" defaultValue={existing?.duration}/></label>
      <label>Día de vencimiento<input name="dueDay" type="number" min="1" max="31" defaultValue={lease.dueDay}/></label>
      <Amount name="initialAmount" optional label="Importe inicial" value={existing?.initialAmount}/>
      {['active','future'].includes(status) && <Check name="primary" checked={primary} onChange={setPrimary}>Vivienda principal</Check>}
    </div>
    {linked && <small>La moneda se conserva porque hay datos vinculados. Editar la ficha no modifica los pagos ni ajustes registrados.</small>}
    {primary && otherHome && ['active','future'].includes(status) && <p className={styles.amber}>{otherHome.label} dejará de ser la vivienda principal al guardar.</p>}
    <details className={styles.extra}>
      <summary>Actualizaciones del alquiler</summary>
      <div className={styles.grid}>
        <label>Método de ajuste<select name="index" value={index} onChange={e=>setIndex(e.target.value as LeaseIndex)}>
          {Object.entries(indexes).map(([v,label])=><option key={v} value={v}>{label}</option>)}
        </select></label>
        <label>Cada cuántos meses<input name="frequency" type="number" min="1" max="120" defaultValue={lease.frequency}/></label>
        <label>Próximo ajuste<input name="nextUpdate" type="date" defaultValue={existing?.nextUpdate}/></label>
        {index === 'other' && <label>Nombre del índice<input name="customIndex" maxLength={160} defaultValue={lease.customIndex}/></label>}
        {index === 'percent' && <label>Porcentaje de ajuste<input name="rate" inputMode="decimal" maxLength={14} defaultValue={lease.rate?.replace('.',',')}/></label>}
        {index === 'fixed' && <Amount name="increment" optional label="Incremento por ajuste" value={lease.increment}/>}
        {['ipc','icl','other'].includes(index) && (['referenceFrom','referenceTo'] as const).map(key =>
          <label key={index+key}>{key === 'referenceFrom' ? 'Referencia inicial' : 'Referencia final'}
            <input name={key} type={referenceType} defaultValue={oldIndex?.[key]}/></label>)}
        <label>Redondeo<select name="rounding" defaultValue={lease.rounding ?? 'cent'}>
          <option value="cent">Al centavo</option><option value="peso">A la unidad más cercana</option>
          <option value="up">Unidad hacia arriba</option><option value="down">Unidad hacia abajo</option>
        </select></label>
        <label>Condiciones del ajuste<input name="conditions" maxLength={500} defaultValue={lease.conditions}/></label>
      </div>
    </details>
    <details className={styles.extra}>
      <summary>Propiedad, inmobiliaria y contacto</summary>
      <div className={styles.grid}>
        {location.map(([key,label])=><label key={key}>{label}<input name={key} maxLength={160} defaultValue={lease[key]}/></label>)}
      </div>
    </details>
    <details className={styles.extra}>
      <summary>Garantías, costos y observaciones</summary>
      <div className={styles.grid}>
        <Amount name="administration" optional label="Gastos administrativos" value={existing?.administration}/>
        <Amount name="commission" optional label="Comisiones" value={existing?.commission}/>
        <label>Garantías<input name="guarantees" maxLength={500} defaultValue={existing?.guarantees}/></label>
        <label>Penalidades informadas<input name="penalties" maxLength={500} defaultValue={existing?.penalties}/></label>
        <label>Observaciones<input name="notes" maxLength={500} defaultValue={renew ? 'Renovación de '+lease.label : lease.notes}/></label>
        {!renew && lease.evidence && <label>Referencias del contrato
          <textarea name="evidence" maxLength={500} rows={3} defaultValue={lease.evidence}/>
          <small>Podés acortar las referencias sin borrar adjuntos ni cambiar los datos importados.</small>
        </label>}
      </div>
    </details>
  </>;
}

function updateContract(lease: Lease, f: FormData, renew: boolean): Lease {
  const start = written(f,'start'), end = written(f,'end'), nextUpdate = written(f,'nextUpdate');
  if (start && end && start > end) throw new Error('El inicio no puede quedar después de la finalización.');
  if (nextUpdate && ((start && nextUpdate < start) || (end && nextUpdate > end))) throw new Error('Revisá la fecha del próximo ajuste. Queda fuera del contrato.');
  const currentAmount = readAmount(f,'currentAmount'), initialAmount = optionalAmount(f,'initialAmount');
  if (cents(currentAmount) <= 0n || (initialAmount && cents(initialAmount) <= 0n)) throw new Error('Ingresá importes de alquiler mayores que cero.');
  const rate = written(f,'rate')?.replace(',','.');
  if (rate && !/^-?\d{1,6}(?:\.\d{1,6})?$/.test(rate)) throw new Error('Usá hasta seis decimales para el porcentaje.');
  const referenceFrom = written(f,'referenceFrom'), referenceTo = written(f,'referenceTo');
  if (referenceFrom && referenceTo && referenceFrom > referenceTo) throw new Error('Revisá el orden de las referencias del ajuste.');
  const label = field(f,'label');
  if (!label) throw new Error('Escribí el nombre del contrato.');
  return {
    ...(renew ? { id: id() } : lease), label, start, end, nextUpdate, currentAmount, initialAmount,
    currency: (written(f,'currency') as Currency) ?? lease.currency, estimated: f.has('estimated'),
    status: renew ? 'future' : field(f,'status') as Lease['status'], primary: f.has('primary'),
    basePeriod: field(f,'basePeriod'), duration:optionalNumber(f,'duration'), dueDay:optionalNumber(f,'dueDay'),
    index:field(f,'index') as LeaseIndex, frequency:optionalNumber(f,'frequency'), rate, increment:optionalAmount(f,'increment'),
    customIndex:written(f,'customIndex'), referenceFrom, referenceTo, rounding:field(f,'rounding') as NonNullable<Lease['rounding']>,
    conditions:written(f,'conditions'), address:written(f,'address'), city:written(f,'city'), province:written(f,'province'),
    country:written(f,'country'), property:written(f,'property'), agency:written(f,'agency'), landlord:written(f,'landlord'),
    contact:written(f,'contact'), guarantees:written(f,'guarantees'), administration:optionalAmount(f,'administration'),
    commission:optionalAmount(f,'commission'), penalties:written(f,'penalties'), notes:written(f,'notes'), evidence:written(f,'evidence'),
  };
}

function DepositFields({ lease }: { lease:Lease }) {
  const old = lease.deposit;
  return <>
    <p className={styles.hint}>El depósito se registra aparte. Queda fuera del gasto mensual y del disponible. Podés dejar sin completar los importes por confirmar.</p>
    <div className={styles.grid}>
      <Amount label="Depósito original" name="amount" value={old?.amount}/>
      <label>Moneda del depósito<select name="currency" defaultValue={old?.currency ?? lease.currency}>
        <option>ARS</option><option>USD</option>
      </select></label>
      <label>Fecha de entrega<input name="date" type="date" defaultValue={old?.date}/></label>
      <label>Estado del depósito<select name="status" defaultValue={old?.status ?? 'held'}>
        {Object.entries(depositStates).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select></label>
      <label>Condiciones de devolución<input name="terms" maxLength={500} defaultValue={old?.terms}/></label>
      <label>Mecanismo de actualización<input name="adjustment" maxLength={500} defaultValue={old?.adjustment}/></label>
      <label>Fecha prevista de devolución<input name="due" type="date" defaultValue={old?.due}/></label>
      <Amount label="Devolución esperada" name="expected" optional value={old?.expected}/>
      <Amount label="Importe devuelto" name="returned" optional value={old?.returned}/>
      <Amount label="Deducciones" name="deductions" optional value={old?.deductions}/>
    </div>
  </>;
}

function readDeposit(f:FormData): Deposit {
  const date = written(f,'date'), due = written(f,'due');
  if (date && due && due < date) throw new Error('La devolución debe ser posterior a la entrega del depósito.');
  return { amount:readAmount(f), currency:field(f,'currency') as Currency, date, due, terms:written(f,'terms'),
    adjustment:written(f,'adjustment'), expected:optionalAmount(f,'expected'), returned:optionalAmount(f,'returned'),
    deductions:optionalAmount(f,'deductions'), status:field(f,'status') as NonNullable<Deposit['status']> };
}

function Reminders({ lease }: { lease:Lease }) {
  return <>
    <p className={styles.hint}>Elegí con cuánta anticipación querés ver cada aviso dentro de Salarivo. Los avisos requieren fechas de referencia.</p>
    <div className={styles.grid}>
      {events.map(([event,label])=>{
        const selected = lease.reminders?.find(r=>r.event===event)?.days;
        const choices = [...new Set([0,1,3,7,15,30,60,90,selected ?? 0])].sort((a,b)=>a-b);
        return <label key={event}>{label}<select name={event} defaultValue={selected ?? ''}>
          <option value="">Sin aviso</option>
          {choices.map(n=><option key={n} value={n}>{n === 0 ? 'Ese día' : duration(n) + ' antes'}</option>)}
        </select></label>;
      })}
    </div>
  </>;
}

function ContractEditor({ workspace, lease, section, close }: Props & { section:Section; close:()=>void }) {
  const [error, setError] = useState('');
  const renew = section === 'renew';
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    try {
      const f = new FormData(e.currentTarget);
      const next:Lease = section === 'deposit' ? { ...lease, deposit:readDeposit(f) } :
        section === 'alerts' ? { ...lease, reminders:events.flatMap(([event]) =>
          written(f,event) ? [{ event, days:Number(field(f,event)) }] : []) } : updateContract(lease,f,renew);
      const oldPrimary = workspace.data.leases.find(l=>l.primary && next.id !== l.id);
      const changes = next.primary && oldPrimary ? [next,{ ...oldPrimary,primary:false }] : [next];
      if (await workspace.save({ leases:changes }, renew ? 'Se agregó la renovación. Elegila en la lista de contratos.' : 'Contrato actualizado.')) close();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Revisá los datos.'); }
  }
  return <section className={'panel ' + styles.stack}>
    <h2>{section === 'deposit' ? 'Depósito en garantía' : section === 'alerts' ? 'Avisos internos' : renew ? 'Renovar contrato' : 'Editar contrato'}</h2>
    <form className="stack-form" onSubmit={submit} autoComplete="off">
      <fieldset className={styles.body} disabled={workspace.busy}>
        {section === 'deposit' ? <DepositFields lease={lease}/> : section === 'alerts' ? <Reminders lease={lease}/> :
          <ContractFields workspace={workspace} lease={lease} renew={renew}/>}
        {error && <p className="message error" role="alert">{error}</p>}
        <div className={styles.actions}>
          <button className="button primary" type="submit">{submitLabels[section]}</button>
          <button type="button" className="button secondary" onClick={close}>Cancelar</button>
        </div>
      </fieldset>
    </form>
  </section>;
}

export function LeaseContract({ workspace, lease }: Props) {
  const { enabled } = usePrivacyMode();
  if (enabled) return <p className={styles.hint}>Mostrá los importes para revisar los datos del contrato.</p>;
  return <section aria-label="Ficha del contrato"><ContractBody key={lease.id} workspace={workspace} lease={lease}/></section>;
}

function ContractBody({ workspace, lease }: Props) {
  const [section, edit] = useState<Section>();
  const deposit = lease.deposit;
  if (section) return <ContractEditor workspace={workspace} lease={lease} section={section} close={()=>edit(undefined)}/>;
  return <div className={styles.stack}>
    <div className={styles.grid}>
      <ContractTime lease={lease} today={workspace.summary.today}/>
      <section className={'panel ' + styles.stack}>
        <h2>{lease.label}</h2>
        <div className={styles.line}>
          <span>Base de {periodLabel(lease.basePeriod)}{lease.estimated && ' · Estimada'}</span>
          <strong><MoneyValue value={lease.currentAmount} currency={lease.currency}/></strong>
        </div>
        <p>{indexes[lease.index]}{lease.customIndex && ' · ' + lease.customIndex}
          {lease.frequency ? lease.frequency === 1 ? ' · Mensual' : ' · Cada ' + lease.frequency + ' meses' : ' · Frecuencia pendiente'}</p>
        {lease.agency && <small>{lease.agency}</small>}
        <div className={styles.actions}>
          <button className="button primary" onClick={()=>edit('details')}>Editar contrato</button>
          <button className="button secondary" onClick={()=>edit('renew')}>Renovar contrato</button>
        </div>
        <FinanceAttachments leaseIds={[lease.id]} label={lease.label}/>
        <LeaseImport workspace={workspace} lease={lease} mode="contract"/>
      </section>
      <section className={'panel ' + styles.stack}>
        <h2>Depósito en garantía</h2>
        {deposit ? <>
          <div className={styles.line}>{depositStates[deposit.status ?? 'held']} <strong><MoneyValue value={deposit.amount} currency={deposit.currency}/></strong></div>
          <div className={styles.line}>Devolución esperada {deposit.expected ? <MoneyValue value={deposit.expected} currency={deposit.currency}/> : 'Por confirmar'}</div>
          {deposit.returned && <div className={styles.line}>Devuelto <MoneyValue value={deposit.returned} currency={deposit.currency}/></div>}
          {deposit.deductions && <div className={styles.line}>Deducciones <MoneyValue value={deposit.deductions} currency={deposit.currency}/></div>}
        </> : <small>Si entregaste un depósito, registralo aparte del alquiler mensual.</small>}
        <button className="button secondary" onClick={()=>edit('deposit')}>{deposit ? 'Editar depósito' : 'Registrar depósito'}</button>
      </section>
      <section className={'panel ' + styles.stack}>
        <h2>Recordatorios</h2>
        {lease.reminders?.length ? <div>{lease.reminders.map(r=><div className={styles.line} key={r.event}>
          {events.find(([key])=>key===r.event)?.[1]}<strong>{r.days ? duration(r.days)+' antes' : 'Ese día'}</strong>
        </div>)}</div> : <small>Activá los avisos de pagos, ajustes y renovación que te sirvan.</small>}
        <button className="button secondary" onClick={()=>edit('alerts')}>Configurar avisos</button>
      </section>
    </div>
  </div>;
}
