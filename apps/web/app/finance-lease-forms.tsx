import { useState, type ReactNode } from 'react';
import { addMonths, cents, leaseAmountAt, type Currency, type FinanceChanges, type HousingLine, type Lease, type Movement } from '@salarivo/finance';
import { Amount, CategoryOptions, Check, CurrencyField, field, id, numeric, optionalAmount, readAmount, written, type Item, type Workspace } from './finance-controls';
import { money, periodLabel } from './format';
import { dueInPeriod, housingParts, incomeLabels, type HousingMonth } from './finance-housing';
import styles from './finance.module.css';

export function LeaseForm({workspace,build,children,submit,after}:{
  workspace:Workspace; build:(fields:FormData)=>FinanceChanges; children:ReactNode; submit:string; after?:()=>void;
}) {
  const [error, fail] = useState('');
  return <form className="stack-form" autoComplete="off" onSubmit={async e=>{
    e.preventDefault(); fail('');
    try {
      const changes = build(new FormData(e.currentTarget));
      if (await workspace.save(changes)) after?.();
    } catch (e) {fail(e instanceof Error ? e.message : 'Revisá los datos.');}
  }}>
    {children}
    {error && <p role="alert" className="message error">{error}</p>}
    <button className="button primary" disabled={workspace.busy}>{submit}</button>
  </form>;
}

const partOf = (m:Movement):HousingLine['part'] => /^alquiler\b/i.test(m.label) ? 'rent' :
  /expensas?/i.test(m.label) ? 'fee' : 'service';

function Part({name,value}:{name:string;value:HousingLine['part']}) {
  return <label>Concepto<select name={name} defaultValue={value}>
    {Object.entries(housingParts).map(([k,v])=><option key={k} value={k}>{v}</option>)}
  </select></label>;
}
export function CreateLease({workspace,done}:{workspace:Workspace;done:(id:string)=>void}) {
  const {data,period,rentals,summary} = workspace;
  const groups = [...new Set(rentals.byItem.values())].filter(g=>g.items[0].period===period && !g.items[0].housing);
  const [choice,choose] = useState(groups.length===1 ? groups[0].items[0].id : '');
  const group = groups.find(g=>g.items[0].id===choice);
  const [unit,setUnit] = useState<Currency>('ARS');
  const currency = group?.items[0].currency ?? unit;
  const first = group?.items.find(m=>partOf(m)==='rent') ?? group?.items[0];
  const [leaseId] = useState(id);
  const [primary,setPrimary] = useState(!data.leases.some(l=>l.primary));
  const unlinked = summary.items.filter(m=>m.kind==='expense' && !m.cardId && !m.housing && !m.cancelled && !m.excluded && m.currency===currency);
  const [additional,add] = useState<string[]>([]);
  const rows = [...(group?.items??[]),...unlinked.filter(m=>additional.includes(m.id) && !group?.items.includes(m))];
  const reference = data.habits.filter(h=>h.currency===currency && h.references?.income)
    .map(h=>h.references!).sort((a,b)=>b.asOf.localeCompare(a.asOf))[0];
  const [referenceValue,setReference] = useState('');
  function build(f:FormData):FinanceChanges {
    const label=field(f,'label');
    const linked = rows.filter(m=>f.has('link'+m.id));
    const base = linked.filter(m=>field(f,'part'+m.id)==='rent');
    if (!label || (linked.length && base.length!==1)) throw new Error('Indicá un nombre y elegí un único concepto de alquiler.');
    if (choice && !linked.length) throw new Error('Seleccioná los conceptos que correspondan o elegí crear un alquiler nuevo.');
    const currentAmount = base[0]?.amount ?? readAmount(f);
    if (cents(currentAmount)<=0n) throw new Error('El alquiler debe tener un importe positivo.');
    const income = optionalAmount(f,'income');
    const estimated = base[0] ? base[0].certainty!=='confirmed' || (f.has('forecast') && base[0].paid==='0.00') : f.has('estimated');
    const lease:Lease={id:leaseId,label,currency,basePeriod:period,currentAmount,estimated,
      primary,status:'active',index:field(f,'index') as Lease['index'],frequency:numeric(f,'frequency')||undefined,
      conditions:written(f,'conditions'),income:income ? {mode:'manual',amount:income,period} : undefined};
    const leases = [...(primary ? data.leases.filter(l=>l.primary).map(l=>({...l,primary:false})) : []),lease];
    const referencePeriod = written(f,'referencePeriod');
    const movements:Movement[] = linked.map(m=>{
      const original = data.movements.find(x=>x.id===m.id)!;
      const part = field(f,'part'+m.id) as HousingLine['part'];
      return {...original,...(f.has('forecast') && original.amount && m.paid==='0.00' ? {certainty:'estimated' as const}:{}),
        housing:{leaseId,part,joint:true,referencePeriod:part==='rent'?undefined:referencePeriod}};
    });
    if (!movements.length && unlinked.some(m=>m.label.trim().toLowerCase()===label.trim().toLowerCase())) {
      throw new Error('Ese nombre ya aparece en el período. Vinculá el gasto existente para evitar duplicarlo.');
    }
    if (!movements.length) movements.push({id:id(),label,kind:'expense',source:'manual',amount:currentAmount,period,currency,
      certainty:estimated?'estimated':'confirmed',housing:{leaseId,part:'rent',joint:true}});
    return {leases,movements};
  }
  return <section className="panel">
    <h2>Registrar alquiler</h2>
    <p>{periodLabel(period)} · Usá los gastos que ya tenés para conservar saldos y pagos.</p>
    <LeaseForm workspace={workspace} build={build} submit={rows.length?'Vincular sin duplicar':'Registrar alquiler'} after={()=>done(leaseId)}>
      {!!groups.length && <label>Compromisos existentes<select value={choice} onChange={e=>{choose(e.target.value);add([]);setReference('');}}>
        {groups.map(g=><option key={g.items[0].id} value={g.items[0].id}>{g.label} · {g.items.length} conceptos · {g.items[0].currency}</option>)}
        <option value="">Otro alquiler</option></select></label>}
      <label>Nombre de la vivienda<input required name="label" key={choice} maxLength={160} defaultValue={first?.label} placeholder="Mi vivienda"/></label>
      {!group && <CurrencyField value={currency} onChange={v=>{setUnit(v);add([]);setReference('');}}/>}
      {!!unlinked.length && <details className={styles.extra}>
        <summary>Incluir otros gastos del período</summary>
        {unlinked.filter(m=>!group?.items.some(x=>x.id===m.id)).map(m=><Check key={m.id} name={'extra'+m.id}
          checked={additional.includes(m.id)} onChange={v=>add(v?[...additional,m.id]:additional.filter(i=>i!==m.id))}>
          {m.label} · {money(m.amount,currency)}</Check>)}
      </details>}
      {rows.map(m=><div key={m.id} className={styles.note}>
        <Check name={'link'+m.id} checked>{m.label} · {money(m.amount,currency)}</Check>
        <Part name={'part'+m.id} value={partOf(m)}/>
        <small>{m.certainty==='confirmed'?'Confirmado':'Por confirmar'} · {m.status==='paid'?'Pagado':'Conserva el estado actual'}</small>
      </div>)}
      {(!first?.amount && (!rows.length || rows.some(m=>!m.amount))) && <Amount label="Alquiler actual" value={first?.reference} />}
      {!rows.length && <Check name="estimated" checked>El importe es estimado</Check>}
      {rows.some(m=>m.certainty==='confirmed' && m.paid==='0.00') && <Check name="forecast">Los importes sin pagar son estimaciones pendientes de liquidación</Check>}
      {rows.length>1 && <label>Mes de referencia de los gastos adicionales<input name="referencePeriod" type="month" max={period}/></label>}
      <div className="field-row">
        <label>Índice<select name="index"><option value="manual">Sin definir / manual</option>
          <option value="ipc">IPC</option><option value="icl">ICL</option><option value="percent">Porcentaje fijo</option>
          <option value="fixed">Importe fijo</option><option value="other">Otro índice</option></select></label>
        <label>Actualizar cada cuántos meses<input type="number" name="frequency" min="1" max="120" inputMode="numeric" placeholder="Sin definir"/></label>
      </div>
      <label>Condiciones conocidas<textarea name="conditions" rows={2} maxLength={500}/></label>
      <label>Ingreso de referencia opcional ({currency})<input name="income" inputMode="decimal" maxLength={26} value={referenceValue}
        onChange={e=>setReference(e.target.value)} placeholder="Usar último sueldo acreditado"/></label>
      {reference && <button type="button" className="text-button" onClick={()=>setReference(reference.income!.replace('.',','))}>
        Usar referencia guardada del {reference.asOf} · {money(reference.income!,currency)}</button>}
      <small>Esta referencia es editable y no registra otro cobro.</small>
      <Check name="primary" checked={primary} onChange={setPrimary}>Es mi vivienda principal</Check>
    </LeaseForm>
  </section>;
}

export type LeaseProps = {workspace:Workspace;lease:Lease;month:HousingMonth};
export function LeaseIncome({workspace,lease,done}:LeaseProps & {done:()=>void}) {
  const config=lease.income;
  const [mode,select] = useState<NonNullable<Lease['income']>['mode']>(config?.mode??'salary');
  const manual = ['usual','manual','family','future'].includes(mode);
  const scenarios = workspace.data.scenarios.filter(s=>s.type==='salary' && s.currency===lease.currency && !s.archived);
  return <LeaseForm workspace={workspace} after={done} submit="Guardar referencia" build={f=>{
    const amount = optionalAmount(f,'income'),scenarioId = written(f,'scenario');
    if (manual && !scenarioId && (!amount || cents(amount)<=0n)) throw new Error('Ingresá un ingreso mayor que cero o elegí una proyección.');
    const target = optionalAmount(f,'target');
    if (target && (cents(target)<=0n || cents(target)>10000n)) throw new Error('Indicá una proporción positiva de hasta 100 %.');
    return {leases:[{...lease,income:{mode,amount,period:written(f,'refMonth'),extra:f.has('extra'),target,scenarioId}}]};
  }}>
    <label>Ingreso para comparar<select value={mode} onChange={e=>select(e.target.value as typeof mode)}>
      {Object.entries(incomeLabels).map(([key,v])=><option key={key} value={key}>{v}</option>)}
    </select></label>
    {mode==='future' && <label>Proyección salarial<select name="scenario" defaultValue={config?.scenarioId}>
      <option value="">Importe estimado manual</option>{scenarios.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}
    {manual && <div className="field-row">
      <Amount label={'Ingreso en '+lease.currency} name="income" value={config?.amount} optional={mode==='future'}/>
      <label>Mes de referencia<input name="refMonth" type="month" required defaultValue={config?.period??workspace.period}/></label>
    </div>}
    {!manual && mode!=='month' && <Check name="extra" checked={config?.extra}>Incluir aguinaldo, bonos y liquidaciones extraordinarias identificadas</Check>}
    <small>El promedio requiere meses consecutivos con recibos. Si un bono está incluido en un recibo ordinario, podés ajustar la base a mano.</small>
    <Amount name="target" label="Objetivo personal de vivienda (% del ingreso)" value={config?.target} optional/>
  </LeaseForm>;
}

export type ServicePreset = 'Luz'|'Gas'|'Otro servicio';
export function LeaseLine({workspace,lease,month,item,preset,done}:LeaseProps & {item?:Item;preset?:ServicePreset;done:()=>void}) {
  const {data,period}=workspace;
  const h = item?.housing;
  const [part,select] = useState<HousingLine['part']>(h?.part ?? (preset||month.items.some(m=>m.housing?.part==='rent') ? 'service' : 'rent'));
  const proposed = item?.amount ?? (part==='rent' ? leaseAmountAt(lease,period) : undefined);
  const raw = data.movements.find(m=>m.id===item?.id);
  const [existing,setExisting]=useState('');
  const [estimated,setEstimated]=useState(!preset && item?.certainty!=='confirmed');
  const [joint,setJoint]=useState(h?.joint ?? part==='rent');
  const [settled,setSettled]=useState(!!h?.settledExternally);
  const [repeat,setRepeat]=useState('');
  const canSettle=part==='service' && !existing && !raw?.reservationOnly && !(raw?.reserved&&!raw.released)
    && (!raw || !data.payments.some(p=>p.movementId===raw.id&&!p.reversed));
  const candidates=workspace.summary.items.filter(m=>m.kind==='expense' && !m.housing && !m.cardId && !m.loanId && !m.cancelled && m.currency===lease.currency);
  const service=!!preset||h?.part==='service';
  const name=item?.label ?? (preset==='Otro servicio'?'':preset);
  const custom=service && name!=='Luz' && name!=='Gas';
  const [unit,setUnit]=useState(h?.unit??(name==='Luz'?'kWh':name==='Gas'?'m³':''));
  const description=<label>Descripción<input name="label" maxLength={160} required defaultValue={name??(part==='rent'?lease.label:'')}
    placeholder={service?'Ej. Internet':undefined}/></label>;
  const amount=<Amount label={'Importe · '+lease.currency} value={proposed}/>;
  const consumption=<label>Consumo{service&&unit?' · '+unit:''}
    <input name="units" inputMode="decimal" maxLength={19} placeholder="Opcional" defaultValue={h?.units?.replace('.',',')}/>
  </label>;
  const paid=canSettle&&<div>
    <Check name="settledExternally" checked={settled} onChange={setSettled} disabled={estimated||joint||!!repeat}>Ya pagado al proveedor</Check>
    <small>Sin descontar dinero de tus cuentas.{(estimated||joint||repeat)&&' Solo para facturas confirmadas, sin pago conjunto ni repetición.'}</small>
  </div>;
  const options=<>
    {!item && !!candidates.length && <label>Vincular gasto existente<select name="existing" value={existing} disabled={settled} onChange={e=>setExisting(e.target.value)}>
      <option value="">Nuevo concepto</option>{candidates.map(m=><option key={m.id} value={m.id}>{m.label} · {money(m.amount,lease.currency)}</option>)}
    </select></label>}
    {preset?<input type="hidden" name="part" value="service"/>:<label>Tipo de concepto<select name="part" value={part} disabled={settled} onChange={e=>select(e.target.value as typeof part)}>
      {Object.entries(housingParts).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>}
    {!existing && <>
      {!custom&&description}
      <div className="field-row">
        {!service&&amount}
        <label>Vencimiento<input type="date" name="due" defaultValue={item?.due??(part==='rent'?dueInPeriod(period,lease.dueDay):undefined)}/></label>
      </div>
      <Check name="estimated" checked={estimated} onChange={setEstimated} disabled={settled}>Es una estimación</Check>
      <Check name="project" checked={!item?.excluded}>Contar en la proyección general</Check>
      {!item?.splits?.length && <label>Categoría<select name="category" defaultValue={item?.categoryId}>
        <option value="">Sin clasificar</option><CategoryOptions data={data} selected={item?.categoryId}/></select></label>}
    </>}
    <Check name="joint" checked={joint} onChange={setJoint} disabled={settled}>Lo pago junto con el alquiler</Check>
    {!service&&paid}
    {part!=='rent' && <Check name="include" checked={h?.include!==false}>Incluir en el costo de vivienda</Check>}
  </>;
  const billing=<>
    <div className="field-row">
      <label>Proveedor<input name="provider" maxLength={160} defaultValue={h?.provider}/></label>
      <label>Unidad<input name="unit" placeholder="kWh, m³" maxLength={160} value={unit} onChange={e=>setUnit(e.target.value)}/></label>
      {!service&&consumption}
      <label>Cada cuántos meses<input type="number" min="1" max="120" name="frequency" placeholder="Irregular" defaultValue={h?.frequency}/></label>
      <label>Ajuste propio<input name="adjustment" maxLength={160} defaultValue={h?.adjustment}/></label>
      <label>Mes de referencia<input type="month" name="referencePeriod" defaultValue={h?.referencePeriod}/></label>
      <label>Desde<input type="date" name="from" defaultValue={h?.billedFrom}/></label>
      <label>Hasta<input type="date" name="to" defaultValue={h?.billedTo}/></label>
      <Amount name="fixed" label="Cargo fijo" optional value={h?.fixed}/>
      <Amount name="variable" label="Cargo variable" optional value={h?.variable}/>
      <Amount name="taxes" label="Impuestos" optional value={h?.taxes}/>
    </div>
    {!item && !existing && <label>Repetir este importe cada mes hasta<input type="month" name="last" min={period} max={addMonths(period,119)}
      disabled={settled} value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}
  </>;

  return <LeaseForm workspace={workspace} after={done} submit="Guardar concepto" build={f=>{
    const selected = data.movements.find(m=>m.id===existing);
    const original = selected ?? raw;
    if (selected?.amount===null) throw new Error('Primero actualizá el importe de ese gasto en Movimientos.');
    const amount=selected?.amount ?? readAmount(f);
    const label=selected?.label ?? field(f,'label');
    const housing:HousingLine = {...h,leaseId:lease.id,part,joint:f.has('joint'),include:part==='rent'||f.has('include'),
      settledExternally:f.has('settledExternally')||undefined,
      frequency:numeric(f,'frequency')||undefined,provider:written(f,'provider'),adjustment:written(f,'adjustment'),
      referencePeriod:written(f,'referencePeriod'),unit:written(f,'unit'),units:written(f,'units')?.replace(',','.'),
      billedFrom:written(f,'from'),billedTo:written(f,'to'),fixed:optionalAmount(f,'fixed'),
      variable:optionalAmount(f,'variable'),taxes:optionalAmount(f,'taxes')};
    if (!label||cents(amount)<=0n) throw new Error('Revisá el nombre y el importe.');
    if (housing.units && !/^\d{1,12}(?:\.\d{1,6})?$/.test(housing.units)) throw new Error('Revisá el consumo. Usá un número sin separador de miles y hasta seis decimales.');
    if (item?.splits?.length && amount!==item.amount) throw new Error('Actualizá primero el reparto por categorías en Movimientos.');
    if (item && !h?.settledExternally && cents(amount)<cents(item.paid)) throw new Error('El importe es menor que lo ya pagado.');
    const last = field(f,'last')||period;
    const movements:Movement[] = [];
    for (let p=period;p<=last;p=addMonths(p,1)) {
      if (movements.length>=120) throw new Error('Elegí hasta 120 meses por vez.');
      const duplicate = data.movements.find(m=>!m.cancelled && m.period===p && m.id!==original?.id &&
        m.currency===lease.currency && m.kind==='expense' &&
        (m.housing?.leaseId===lease.id && (part==='rent' && m.housing.part==='rent' || m.label.toLowerCase()===label.toLowerCase())
        || !m.housing && m.label.toLowerCase()===label.toLowerCase()));
      if (duplicate) throw new Error('Ya hay un gasto similar en '+periodLabel(p)+'. Vinculalo o editá el existente.');
      const line:Movement = selected ? {...selected,housing} : {
        ...original,id:original?.id ?? id(),kind:'expense',label,currency:lease.currency,period:p,amount,housing,
        originalAmount:original?.originalAmount ?? (original?.amount && original.amount!==amount ? original.amount : undefined),
        categoryId:original?.splits?.length ? undefined : written(f,'category'),source:original?.source??'manual',
        excluded:!f.has('project'),certainty:f.has('estimated')?'estimated':'confirmed',
        due:p===period?written(f,'due'):part==='rent'?dueInPeriod(p,lease.dueDay):undefined,
      };
      movements.push(line);
    }
    if (!movements.length) throw new Error('Revisá el período final.');
    const update = !selected && part==='rent' && period===lease.basePeriod;
    return {movements,...(update ? {leases:[{...lease,currentAmount:amount,estimated:f.has('estimated')}]} : {})};
  }}>
    {service ? <>
      {!existing&&custom&&description}
      {existing&&<small>Vinculado a {candidates.find(m=>m.id===existing)?.label}</small>}
      <div className="field-row">{!existing&&amount}{consumption}</div>
      {paid}
      <details className={styles.extra}><summary>Más opciones</summary>
        <div className={styles.stack}>{options}{billing}</div>
      </details>
    </> : <>
      {options}
      <details className={styles.extra}><summary>Frecuencia, proveedor y facturación</summary>{billing}</details>
    </>}
  </LeaseForm>;
}
