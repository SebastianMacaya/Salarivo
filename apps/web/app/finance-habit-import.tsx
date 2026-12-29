import { useState, type FormEvent } from 'react';
import { cents, decimal, type Habit, type HabitEvent } from '@salarivo/finance';
import { field, id, optionalAmount, written, type Filters, type Workspace } from './finance-controls';
import { reviewTransfers, selectedTransfers, type ReviewedEvent } from './finance-habit-review';
import { MoneyValue } from './privacy-mode';
import { dateLabel } from './format';
import styles from './finance.module.css';
import ui from './finance-tracking.module.css';

type Preview = {habit:Habit;rows:ReviewedEvent[];revision:number};
const total = (events:HabitEvent[]) => decimal(events.reduce((sum,r)=>sum+cents(r.value),0n));
const failure = (error:unknown) => error instanceof Error ? error.message : 'Revisá los datos de la lista.';

export function HabitImport({data,summary,filters,navigate,save,busy}:Workspace & {filters:Filters}) {
  const habits = data.habits.filter(h=>!h.archived && h.kind === 'gaming');
  const [selected,select] = useState(filters.habitId ?? habits[0]?.id ?? '');
  const existing = habits.find(h=>h.id===selected);
  const [preview,show] = useState<Preview>();
  const [choices,setChoices] = useState<Record<string,string>>({});
  const [error,fail] = useState('');
  const [reading,read] = useState(false);
  const [complete,setComplete] = useState(false);
  async function inspect(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    read(true); fail(''); setChoices({}); setComplete(false);
    try {
      const label = field(form,'trackingLabel');
      if (!existing && !label) throw new Error('Ingresá el nombre del seguimiento.');
      if (!existing && habits.some(h=>h.label.toLocaleLowerCase()===label.toLocaleLowerCase() && h.currency===field(form,'unit')))
        throw new Error('Ese seguimiento ya existe. Seleccionalo en la lista.');
      const income=optionalAmount(form,'income'), housing=optionalAmount(form,'housing'), loan=optionalAmount(form,'loan');
      const references = income || housing || loan ? {income,housing,loan,asOf:field(form,'asOf')} : undefined;
      if (references && !references.asOf) throw new Error('Indicá a qué fecha corresponden las referencias.');
      const habit:Habit = existing ?? {id:id(),kind:'gaming',label,currency:field(form,'unit')==='USD'?'USD':'ARS',references};
      const rows=await reviewTransfers(data,habit,field(form,'wallet'),field(form,'lines'),written(form,'notes'));
      show({habit,rows,revision:data.revision});
    } catch (cause) { fail(failure(cause)); } finally { read(false); }
  }
  const rows=preview?.rows ?? [];
  const confirmed = rows.filter(r=>!r.existing && (choices[r.event.id]==='new' || (!r.candidates.length && choices[r.event.id]!=='skip')));
  const links = rows.filter(r=>choices[r.event.id]?.includes(':'));
  const ambiguous = rows.filter(r=>r.candidates.length && !choices[r.event.id]);
  const available=confirmed.length+links.length;
  async function commit() {
    if (!preview || complete || busy) return;
    fail('');
    try {
      if (preview.revision !== data.revision) throw new Error('La cuenta cambió. Revisá de nuevo la lista.');
      const events = selectedTransfers(rows,choices);
      if (!events.length) return;
      const ok=await save({...(!existing ? {habits:[preview.habit]} : {}),habitEvents:events},
        'Se incorporaron ' + events.length + ' operaciones al seguimiento. Los saldos siguen iguales.');
      if (ok) { setComplete(true); select(preview.habit.id); window.scrollTo({top:0}); }
    } catch (cause) {fail(failure(cause));}
  }
  return <section aria-label="Importación de seguimiento" className={'panel '+styles.stack}>
    <h2>Transferencias a una billetera propia</h2>
    <p>Usá esta carga solo para transferencias confirmadas que decidiste seguir. Guardaremos cada operación por separado, sin modificar saldos ni dar por hecho que hubo pérdidas.</p>
    {error && <div role="alert" className="message error">{error}</div>}
    <form className="stack-form" style={preview ? {display:'none'} : undefined} onSubmit={inspect} autoComplete="off">
      <fieldset className={styles.body} disabled={reading || busy || !!preview}>
        <label>Seguimiento<select value={selected} onChange={e=>select(e.target.value)}>
          {habits.map(h=><option value={h.id} key={h.id}>{h.label} · {h.currency}</option>)}
          <option value="">Crear seguimiento de juego</option>
        </select></label>
        {!existing && <div className="field-row">
          <label>Nombre del seguimiento<input required name="trackingLabel" maxLength={120} /></label>
          <label>Moneda<select name="unit"><option>ARS</option><option>USD</option></select></label>
        </div>}
        <label>Billetera receptora<input name="wallet" maxLength={100} required /></label>
        <label>Transferencias confirmadas<textarea className={ui.input} name="lines" required rows={6} maxLength={24000} spellCheck={false} autoComplete="off" /></label>
        <small>Una por línea, sin títulos. Separá fecha (DD/MM/AAAA), hora argentina (HH:MM:SS) e importe con espacios, tabulaciones o punto y coma. Hasta 250 operaciones.</small>
        <label>Origen de los datos u observaciones<input name="notes" maxLength={300}/></label>
        {!existing && <details className={styles.extra}><summary>Referencias de comparación opcionales</summary>
          <div className={styles.stack}>
            <small>Sirven solo para comparar. No generan gastos ni cobros.</small>
            <label>Fecha de las referencias<input type="date" name="asOf" max={summary.today} /></label>
            <label>Último ingreso acreditado<input name="income" inputMode="decimal" /></label>
            <label>Vivienda y servicios por mes<input name="housing" inputMode="decimal" /></label>
            <label>Última cuota de préstamo pagada<input name="loan" inputMode="decimal" /></label>
          </div>
        </details>}
        <button className="button primary" disabled={reading}>{reading?'Revisando…':'Revisar transferencias'}</button>
      </fieldset>
    </form>
    {preview && <div className={styles.stack}>
      <h3>{preview.habit.label} · {preview.habit.currency}</h3>
      <div className={styles.note}>
        <strong>{complete?'Incorporadas':'Para incorporar'} · {available} · <MoneyValue currency={preview.habit.currency} value={total([...confirmed,...links].map(r=>r.event))}/></strong>
        <span>Nuevas · {confirmed.length} · Vinculadas · {links.length}</span>
        <span>Existentes o repetidas · {rows.filter(r=>r.existing).length} · Por revisar · {ambiguous.length}</span>
        <span>Pendientes de conciliación · <MoneyValue currency={preview.habit.currency} value={total(confirmed.map(r=>r.event))}/></span>
      </div>
      {rows.map(({event:e,existing:known,candidates})=><div key={e.id} className={styles.row}>
        <span>{dateLabel(e.date)} · {e.time}<small>{known?'Ya existe o se repite':choices[e.id]==='skip'?'Omitida':choices[e.id]?.includes(':')?'Vinculada':candidates.length && !choices[e.id]?'Posible duplicado':'Pendiente de conciliación'}</small></span>
        <MoneyValue value={e.value} currency={preview.habit.currency}/>
        {!complete && !known && <select aria-label={'Qué hacer el '+e.date+' a las '+e.time} value={choices[e.id] ?? (candidates.length?'':'new')}
          onChange={change=>setChoices({...choices,[e.id]:change.target.value})}>
          {!!candidates.length && <option value="">Revisá la coincidencia</option>}
          {candidates.map(c=><option disabled={c.used} key={c.key} value={c.key}>{c.used?'Ya vinculada o registrada':'Vincular'} · {c.label}</option>)}
          <option value="new">Agregar como operación distinta</option><option value="skip">Omitir</option>
        </select>}
      </div>)}
      {!complete && available > 0 && <button className="button primary" disabled={busy || ambiguous.length>0} onClick={()=>void commit()}>Confirmar carga privada</button>}
      {!complete && !available && !ambiguous.length && <p role="status">Sin operaciones nuevas. No se guardó ningún cambio.</p>}
      {!complete && <button className="button secondary" onClick={()=>{show(undefined);fail('');}}>Volver a la lista</button>}
      {(complete || existing) && <button className="text-button" onClick={()=>navigate('habits',{habitId:preview.habit.id})}>Ver seguimiento →</button>}
    </div>}
  </section>;
}
