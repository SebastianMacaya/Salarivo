import { useState } from 'react';
import { cents, movingImpact, type MovingOption } from '@salarivo/finance';
import { id } from './finance-controls';
import { sumMoney } from './finance-housing';
import { money, percentage } from './format';
import type { Situation } from './finance-lease-scenarios';
import { display, mechanisms, numeric, readMoney } from './finance-lease-scenarios-update';
import styles from './finance.module.css';
import ui from './finance-lease-scenarios.module.css';

const costs = {
  rent:'Alquiler alternativo', fees:'Expensas', services:'Servicios', transport:'Transporte', other:'Otros gastos por mes',
  deposit:'Depósito recuperable', commission:'Comisión', guarantee:'Costo de garantía', moving:'Mudanza',
  initial:'Otros gastos iniciales', equipment:'Equipamiento',
};
type Field = keyof typeof costs;
const names = Object.keys(costs) as Field[];
type Fields = Partial<Record<keyof MovingOption,string>>;

function parse(values:Fields): MovingOption | null {
  const rent = readMoney(values.rent ?? '');
  if (!rent || cents(rent) <= 0n) return null;
  const option: MovingOption = { id:values.id ?? '', label:values.label?.trim() ?? '', rent };
  for (const key of names) {
    if (!values[key]) continue;
    const value = readMoney(values[key]!);
    if (!value) return null;
    option[key] = value;
  }
  if (values.index) option.index = values.index as MovingOption['index'];
  if (values.months) {
    const n = Number(values.months);
    if (!Number.isInteger(n) || n < 1 || n > 600) return null;
    option.months = n;
  }
  if (values.frequency) {
    const n = Number(values.frequency);
    if (!Number.isInteger(n) || n < 1 || n > 120) return null;
    option.frequency = n;
  }
  if (values.rate) {
    if (!option.frequency || !/^(?:-?\d{1,2}|\d{3,6})(?:\.\d{1,6})?$/.test(numeric(values.rate))) return null;
    option.rate = numeric(values.rate);
  }
  return option;
}

export function Moving(props: Situation) {
  const {lease} = props;
  const [selected,select] = useState('');
  const options = lease.alternatives ?? [];
  const option = options.find(o=>o.id===selected);
  return <div className={styles.stack}>
    <section className="panel">
      <h2>¿Cuánto me costaría mudarme?</h2>
      {!!options.length && <div className="stack-form"><label>Alternativa privada<select name="alternative" value={selected} onChange={e=>select(e.target.value)}>
        <option value="">Nueva alternativa</option>
        {options.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}
      </select></label></div>}
      <small>Compará en {lease.currency} con los importes que conocés. Los campos opcionales en blanco quedan fuera del cálculo.</small>
    </section>
    <MovingEditor key={selected} {...props} option={option} select={select}/>
  </div>;
}

function MovingEditor({workspace,lease,income,base,fees,services,other,option,select}:Situation & {
  option?:MovingOption; select:(n:string)=>void;
}) {
  const [values, edit] = useState<Fields>(()=> option ?
    Object.fromEntries(Object.entries(option).map(([k,v])=>[k,k==='rate'||names.includes(k as Field) ? display(String(v)) : String(v)])) : {});
  const [transport, setTransport] = useState('');
  const [error, fail] = useState('');
  const [remove, askRemove] = useState(false);
  const set = (key:keyof MovingOption, value:string) => edit({...values,[key]:value});
  const show = (value:string|null)=>value ? money(value,lease.currency) : 'Pendiente';
  const existing = lease.alternatives ?? [];
  const field = (key:Field)=><label key={key}>{costs[key]}<input inputMode="decimal" maxLength={24}
    name={'moving-' + key} value={values[key] ?? ''} onChange={e=>set(key,e.target.value)} placeholder={key==='rent' ? 'Importe' : 'Opcional'}/></label>;
  const current = sumMoney([base, fees, services, other, transport ? readMoney(transport) ?? null : '0']);
  const candidate = parse(values);
  const result = candidate && current ? movingImpact(candidate,current,income,workspace.summary[lease.currency].available) : null;
  async function save(copy: boolean) {
    fail('');
    if (!candidate?.label || !result) {fail('Poné un nombre y revisá los importes de la alternativa.'); return;}
    const updated = {...candidate, id:copy || !option ? id() : option.id};
    if (existing.some(o=>o.id!==updated.id && o.label.trim().toLocaleLowerCase()===updated.label.toLocaleLowerCase())) {
      fail('Usá un nombre distinto para cada alternativa.'); return;
    }
    const alternatives = [...existing.filter(o=>o.id!==updated.id),updated];
    if (await workspace.save({leases:[{...lease, alternatives}]},'Alternativa privada guardada.')) select(updated.id);
  }
  async function forget() {
    if (!option || !remove) return;
    if (await workspace.save({leases:[{...lease,alternatives:existing.filter(o=>o.id!==option.id)}]},'Alternativa quitada.')) select('');
  }
  return <>
    <section className="panel stack-form">
      <h3>Tu vivienda actual</h3>
      <div className={styles.line}>Alquiler<strong>{show(base)}</strong></div>
      <div className={styles.line}>Expensas, servicios y otros<strong>{show(sumMoney([fees,services,other]))}</strong></div>
      <label>Transporte actual, si todavía no lo contaste<input inputMode="decimal" name="currentTransport" value={transport}
        maxLength={24} placeholder="Opcional" onChange={e=>setTransport(e.target.value)}/></label>
      <div className={styles.line}>Costo de referencia<strong>{show(current)}</strong></div>
    </section>
    <section className="panel stack-form">
      <h3>Otra vivienda</h3>
      <fieldset className={styles.body} disabled={workspace.busy}>
        <label>Nombre de la alternativa<input name="optionName" maxLength={160} value={values.label??''} onChange={e=>set('label',e.target.value)}/></label>
        <div className={ui.pair}>{names.slice(0,5).map(field)}</div>
        <details className={styles.extra}><summary>Gastos de entrada y depósito</summary>
          <div className={ui.pair}>{names.slice(5).map(field)}</div>
          <small>El depósito se inmoviliza. Lo mantenemos aparte de los gastos de entrada y del ahorro.</small>
        </details>
        <details className={styles.extra}><summary>Duración y aumentos</summary>
          <div className={ui.pair}>
            <label>Duración en meses<input name="movingMonths" type="number" min="1" max="600" value={values.months??''} onChange={e=>set('months',e.target.value)}/></label>
            <label>Ajuste cada cuántos meses<input name="movingFrequency" type="number" min="1" max="120" value={values.frequency??''} onChange={e=>set('frequency',e.target.value)}/></label>
            <label>Índice<select value={values.index??''} onChange={e=>set('index',e.target.value)}>
              <option value="">Sin confirmar</option>{Object.entries(mechanisms).map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select></label>
            <label>Supuesto por ajuste (%)<input name="movingRate" inputMode="decimal" maxLength={14} value={values.rate??''} onChange={e=>set('rate',e.target.value)}/></label>
          </div>
          <small>Para simular aumentos, indicá la frecuencia y un porcentaje por actualización.</small>
        </details>
      </fieldset>
    </section>
    {result && candidate && current ? <section className={'panel ' + ui.emphasis} role="status">
      <h3>Costo mensual al mudarte</h3>
      <strong className={ui.major}>{show(result.monthly)}</strong>
      <div className={styles.line}>Diferencia mensual<strong>{show(result.difference)}</strong></div>
      {result.yearly && <div className={styles.line}>Diferencia en 12 meses<strong>{show(result.yearly)}</strong></div>}
      <div className={styles.line}>Sobre tu ingreso<strong>{percentage(result.share)}</strong></div>
      <div className={styles.line}>Ingreso restante<strong>{show(result.after)}</strong></div>
      <div className={ui.line}>
        <div className={styles.line}>Gastos de entrada<strong>{show(result.sunk)}</strong></div>
        <div className={styles.line}>Depósito inmovilizado<strong>{show(candidate.deposit ?? null)}</strong></div>
        <div className={styles.line}>Necesitás al entrar<strong>{show(result.upfront)}</strong></div>
        <div className={styles.line}>Disponible después de entrar<strong>{show(result.remaining)}</strong></div>
        <small>Descuenta del disponible los gastos iniciales y el depósito informado. El alquiler se compara por mes.</small>
      </div>
      <div className={styles.note}>
        {cents(result.saving)>0n ? <strong>Ahorro inicial por mes · {show(result.saving)}</strong> : <span>El costo mensual inicial no baja.</span>}
        {cents(result.sunk)>0n && <p>{result.recovery ? 'Recuperarías los gastos de entrada en ' + result.recovery +
          (result.recovery===1 ? ' mes.' : ' meses.') : 'Los gastos de entrada no se recuperarían durante la comparación.'}</p>}
        <div className={styles.line}>Costo en {candidate.months??12} meses<strong>{show(result.contractCost)}</strong></div>
        <div className={styles.line}>Diferencia con quedarte<strong>{show(result.contractDifference)}</strong></div>
      </div>
      <small>Comparación con el costo actual constante. {candidate.rate ? 'La alternativa usa tu porcentaje en cada ajuste.' :
        'La alternativa mantiene el alquiler informado.'} El costo acumulado incluye gastos de entrada. Si falta la duración, el ejemplo cubre 12 meses.</small>
    </section> : <p>{current ? 'Ingresá un alquiler positivo y revisá los gastos y la frecuencia.' : 'Faltan importes de la vivienda actual para comparar.'}</p>}
    <div className={styles.actions}>
      <button type="button" disabled={workspace.busy||!result} className="button primary" onClick={()=>void save(false)}>
        {option ? 'Guardar cambios' : 'Guardar alternativa'}</button>
      {option && <>
        <button type="button" disabled={workspace.busy||!result} className="button secondary" onClick={()=>void save(true)}>Guardar otra con otro nombre</button>
        {!remove ? <button type="button" className="text-button" onClick={()=>askRemove(true)}>Quitar alternativa</button> :
          <button type="button" className="text-button" disabled={workspace.busy} onClick={()=>void forget()}>Confirmar que quiero quitarla</button>}
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </>;
}
