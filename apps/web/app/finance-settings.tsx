'use client';

import { useMemo, useState, type FormEvent } from 'react';
import {
  addMonths, cents, convertUsd, decimal, financeSummary, indexedAmount, initialRecordLimit, payday, scenarioAmount,
  type Currency, type FinanceChanges, type FinanceData, type Movement, type Rate, type Scenario, type Settings,
} from '@salarivo/finance';
import { dateLabel, money, periodLabel } from './format';
import { Amount, Check, CurrencyField, DateTime, Notes, field, id, localTime, numeric,
  optionalAmount, readTime, written } from './finance-controls';
import { exportOptions, financeCsv, portableBook, readInitialBook, type ExportKind } from './finance-portability';
import { FinanceTelegram } from './finance-telegram';
import styles from './finance-settings.module.css';

type Props = {
  data: FinanceData; period: string; save: (changes: FinanceChanges) => Promise<boolean>; busy: boolean;
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
};
type Submit = FormEvent<HTMLFormElement>;
const quotation = (s: string) => s.trim().replace(',', '.');
const showDecimal = (value: string) => value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace('.', ',');
const localDate = (at: string) => dateLabel(localTime(at).slice(0,10)) + ' · ' + localTime(at).slice(-5);

function Calendar({data, period, save}: Props) {
  const current = data.settings[0];
  const [exceptions, set] = useState<Pick<Settings, 'holidays'|'paydays'|'workdays'>>({
    holidays: current?.holidays ?? [], workdays: current?.workdays ?? [], paydays: current?.paydays ?? [],
  });
  const [day, select] = useState('');
  const [days, count] = useState(current?.businessDays ?? 3);
  const [mode, choose] = useState<Settings['mode']>(current?.mode ?? 'calendar');
  const types = { paydays: 'Cobro real', holidays: 'Día inhábil', workdays: 'Día hábil' };
  const [type, change] = useState<keyof typeof types>('paydays');
  const month = addMonths(period, -1);
  const date = payday(month, { ...exceptions, businessDays: days, mode, carry: false, id: '' });
  const explicit = exceptions.paydays.includes(date);
  function add() {
    if (!day || !/^[1-9]\d{3}-\d\d-\d\d$/.test(day)) return;
    const other = type === 'holidays' ? 'workdays' : 'holidays';
    set({ ...exceptions, ...(type === 'paydays' ? {} : { [other]: exceptions[other].filter(d => d !== day) }),
      [type]: [...exceptions[type].filter(d => type === 'paydays' ? d.slice(0,7) !== day.slice(0,7) : d !== day),day].sort() });
    select('');
  }
  function submit(e: Submit) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void save({ settings: [{ ...current, id: current?.id ?? id(), mode, businessDays: days, ...exceptions,
      carry: form.has('carry'), basePeriod: written(form, 'basePeriod') }] });
  }
  return <form onSubmit={submit}>
    <label>Inicio de período<select value={mode} onChange={e => choose(e.target.value as Settings['mode'])}>
      <option value="calendar">Primer día del mes</option><option value="payday">Desde el cobro del mes anterior</option>
    </select></label>
    {mode === 'payday' && <>
      <label>Día hábil contado desde fin de mes<input required type="number" min="1" max="15" value={days || ''}
        onChange={e => count(Number(e.target.value))} /></label>
      <p className={styles.result}>Inicio {explicit ? 'confirmado' : 'estimado'} de {periodLabel(period)} · {date ? dateLabel(date) : 'Falta una fecha de cobro'}</p>
      <p>Se consideran fines de semana y feriados habituales de Argentina. Verificá los feriados bancarios extraordinarios. Una fecha real reemplaza la estimación del mes.</p>
      <div className={styles.row}>
        <label>Excepción<select value={type} onChange={e => change(e.target.value as typeof type)}>
          {Object.entries(types).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Fecha<input type="date" value={day} onChange={e => select(e.target.value)} /></label>
      </div>
      <button type="button" className="button secondary" disabled={!day} onClick={add}>Agregar fecha</button>
      {(Object.keys(types) as (keyof typeof types)[]).map(key => exceptions[key].map(d => <div key={key+d} className={styles.line}>
        {types[key]} · {dateLabel(d)}
        <button type="button" className="text-button" onClick={() => set({ ...exceptions, [key]: exceptions[key].filter(v => v !== d) })}>Quitar</button>
      </div>))}
    </>}
    <label>Período base fijo, opcional<input type="month" name="basePeriod" defaultValue={current?.basePeriod}/></label>
    <p>Dejá el campo vacío para que el período con saldo real avance con el calendario. Las asignaciones existentes se conservan.</p>
    <Check name="carry" checked={current?.carry}>Trasladar el saldo proyectado a los períodos futuros</Check>
    <button className="button primary">Guardar calendario</button>
  </form>;
}

function Conversion({data, period, save, api}: Props) {
  const [updating, update] = useState(false);
  const [error, message] = useState('');
  const [chosen, select] = useState('');
  const [coverage, setCoverage] = useState<'none'|'all'|'part'>('none');
  const [portion, setPortion] = useState('');
  const rates = useMemo(() => [...data.rates].sort((a,b) => b.at.localeCompare(a.at) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')), [data.rates]);
  const fx = data.quotes.find(q => q.type === 'fx');
  const rate = rates.find(r => r.id === chosen) ?? rates[0];
  const summary = useMemo(() => financeSummary(data,period), [data, period]);
  const usd = cents(summary.USD.pending) + cents(summary.USD.reserve);
  const part = /^(0|[1-9]\d{0,15})(?:[.,]\d{1,2})?$/.test(portion) ? cents(quotation(portion)) : 0n;
  const cover = coverage === 'part' ? part : coverage === 'all' ? usd : 0n;
  const converted = rate && cover > 0n && cover <= usd ? convertUsd(decimal(cover), rate.sell) : null;
  async function append(row: Rate) {
    if (await save({ rates: [row] })) { select(row.id); message(''); }
  }
  async function refresh() {
    update(true); message('');
    try {
      const quote = await api<Omit<Rate,'id'>>('/finance/quotes/blue');
      const same = rates.find(r => r.source === quote.source && r.at === quote.at && r.buy === quote.buy && r.sell === quote.sell);
      if (same) { select(same.id); message('La última referencia disponible ya está guardada.'); }
      else await append({...quote, id:id()});
    } catch { message('No se pudo actualizar. Conservamos tus referencias anteriores. Podés cargar otra a mano.'); }
    finally { update(false); }
  }
  async function submit(e: Submit) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await append({ id:id(), label:field(form,'label'), source:field(form,'source'), buy:quotation(field(form,'buy')),
        sell:quotation(field(form,'sell')), at:readTime(form) });
    } catch { message('Revisá la cotización y su fecha.'); }
  }
  const [today] = useState(() => Date.now());
  return <>
    {rate && <>
      <label>Referencia para la simulación<select value={rate.id} onChange={e => select(e.target.value)}>
        {rates.map(r => <option key={r.id} value={r.id}>{r.label} · {localDate(r.at)} · {showDecimal(r.sell)}</option>)}
      </select></label>
      <div className={styles.result}>
        <strong>Compra {showDecimal(rate.buy)} · Venta {showDecimal(rate.sell)}</strong>
        <p>{rate.source} · {localDate(rate.at)}{today - Date.parse(rate.at) > 86_400_000 && ' · Más de 24 h, verificá su vigencia'}</p>
      </div>
      {usd > 0n && <>
        <label>Cobertura de {money(decimal(usd),'USD')} pendientes<select value={coverage} onChange={e => setCoverage(e.target.value as typeof coverage)}>
          <option value="none">Saldo propio en USD</option><option value="all">Comprar todos los dólares con pesos</option>
          <option value="part">Liquidar una parte con pesos</option>
        </select></label>
        {coverage === 'part' && <label>USD a cubrir con pesos<input inputMode="decimal" value={portion} onChange={e => setPortion(e.target.value)}/></label>}
        {coverage !== 'none' && (converted ? <div className={styles.result}>
          <strong>Después de convertir a la venta</strong>
          <p>{money(summary.ARS.projected)} − {money(converted)} = {money(decimal(cents(summary.ARS.projected) - cents(converted)))}</p>
          <p>Proyección USD ajustada · {money(decimal(cents(summary.USD.projected)+cover),'USD')}</p>
        </div> : <p>Ingresá un monto positivo que no supere lo pendiente en dólares.</p>)}
      </>}
    </>}
    <p>Esta simulación conserva los saldos por moneda. El banco puede usar otra cotización o sumar impuestos. El débito definitivo se registra al pagar.</p>
    <button type="button" className="button secondary" disabled={updating} onClick={refresh}>{updating ? 'Consultando…' : 'Actualizar dólar blue'}</button>
    <p>La consulta usa DolarAPI sin enviar datos personales. Guarda la referencia si está disponible.</p>
    {fx && <div className={styles.line}><p>Referencia oficial · {fx.source} · {dateLabel(fx.date)} · {showDecimal(fx.value)}</p>
      <button className="text-button" type="button" onClick={() => void append({id:id(), label:'Referencia USD/ARS', source:fx.source,
        buy:fx.value, sell:fx.value, at:fx.date + 'T03:00:00.000Z'})}>Usar como valor único</button></div>}
    {error && <p role="status">{error}</p>}
    <form onSubmit={submit} key={rate?.id}>
      <h3>Cargar o corregir una referencia</h3>
      <div className={styles.row}>
        <label>Tipo<input name="label" maxLength={160} required defaultValue="Dólar"/></label>
        <label>Fuente<input name="source" maxLength={160} required defaultValue="Manual"/></label>
        <label>Compra<input name="buy" inputMode="decimal" required defaultValue={rate && showDecimal(rate.buy)}/></label>
        <label>Venta<input name="sell" inputMode="decimal" required defaultValue={rate && showDecimal(rate.sell)}/></label>
      </div>
      <DateTime/>
      <button className="button primary" disabled={updating}>Guardar nueva cotización</button>
    </form>
  </>;
}

function ScenarioEditor({ data, period, save, scenario, close }: Props & {scenario?: Scenario; close: () => void}) {
  const [type, setType] = useState<Scenario['type']>(scenario?.type ?? 'salary');
  const [currency, setCurrency] = useState<Currency>(scenario?.currency ?? 'ARS');
  const [basePeriod, setBase] = useState(scenario?.basePeriod ?? period);
  const [steps, edit] = useState(scenario?.steps ?? []);
  const [reference, choose] = useState('');
  const receipt = data.receipts.find(r => r.documentId === reference);
  const [error, message] = useState('');
  function changeStep(index: number, values: Partial<Scenario['steps'][number]>) {
    edit(steps.map((s,i) => i === index ? {...s, ...values} : s));
  }
  async function submit(e: Submit) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const fields: Scenario = {
        id: scenario?.id ?? id(), label: field(form,'label'), baseAmount: optionalAmount(form,'base') ?? null,
        type, currency, basePeriod, steps: steps.map(s => ({ period:s.period, percent:quotation(s.percent),
          source:s.source?.trim() || undefined, date:s.date || undefined })),
        cumulative: type === 'rent' || form.has('cumulative'), notes:written(form,'notes'),
        frequency:type === 'rent' ? numeric(form,'frequency') : undefined,
      };
      if (fields.steps.some(s => s.period < basePeriod)) throw new Error('Revisá los meses anteriores a la base.');
      if (await save({scenarios:[fields]})) close();
    } catch (err) { message(err instanceof Error ? err.message : 'Revisá el escenario.'); }
  }
  return <form onSubmit={submit}>
    <label>Nombre<input name="label" required maxLength={160} defaultValue={scenario?.label}/></label>
    <label>Tipo<select value={type} disabled={!!scenario} onChange={e => { setType(e.target.value as Scenario['type']); choose(''); }}>
      <option value="salary">Aumentos salariales</option><option value="rent">Alquiler por IPC</option></select></label>
    {type === 'salary' && !!data.receipts.length && <label>Usar neto como referencia<select value={reference} onChange={e => {
      choose(e.target.value);
      const r = data.receipts.find(r => r.documentId === e.target.value);
      if (r) { setBase(r.period); setCurrency(r.currency); }
    }}>
      <option value="">Base manual o pendiente</option>
      {data.receipts.filter(r => r.net).map(r => <option key={r.documentId} value={r.documentId}>{periodLabel(r.period)} · {money(r.net,r.currency)} · {r.type}</option>)}
    </select></label>}
    <div className={styles.row}>
      <label>Mes base<input type="month" required value={basePeriod} onChange={e => setBase(e.target.value)}/></label>
      <CurrencyField value={currency} onChange={setCurrency} locked={!!receipt}/>
    </div>
    <Amount key={reference} name="base" label="Importe base sin ajustes, si se conoce" value={receipt?.net ?? scenario?.baseAmount} optional/>
    {type === 'salary' ? <>
      <Check name="cumulative" checked={scenario?.cumulative}>Acumular cada aumento sobre el resultado anterior</Check>
      <p>Sin esta opción todos los porcentajes se aplican sobre la misma base. Una suba del bruto puede no trasladarse al neto.</p>
    </> : <>
      <label>Cada cuántos meses se actualiza<input type="number" name="frequency" min="1" max="120" required defaultValue={scenario?.frequency ?? 3}/></label>
      <p>Ingresá cada variación mensual publicada. Si faltan índices, dejá la referencia sin aplicar. No uses un importe que ya incluya esos ajustes.</p>
    </>}
    {steps.map((step,i) => <div className={styles.block} key={i}>
      <div className={styles.row}>
        <label>Vigencia<input type="month" required value={step.period} min={basePeriod} onChange={e => changeStep(i,{period:e.target.value})}/></label>
        <label>{type === 'salary' ? 'Aumento %' : 'IPC mensual %'}<input inputMode="decimal" required value={step.percent.replace('.',',')}
          onChange={e => changeStep(i,{percent:e.target.value})}/></label>
        <label>Fuente<input value={step.source ?? ''} maxLength={160} onChange={e => changeStep(i,{source:e.target.value})}/></label>
        <label>Publicación<input type="date" value={step.date ?? ''} onChange={e => changeStep(i,{date:e.target.value})}/></label>
      </div>
      <button className="text-button" type="button" onClick={() => edit(steps.filter((_,j) => i !== j))}>Quitar ajuste</button>
    </div>)}
    <button className="button secondary" type="button" disabled={steps.length >= 100}
      onClick={() => edit([...steps,{period,percent:''}])}>Agregar ajuste</button>
    <Notes value={scenario?.notes}/>
    {error && <p role="alert">{error}</p>}
    <div className={styles.line}><button type="button" className="text-button" onClick={close}>Cancelar</button>
      <button className="button primary">Guardar escenario</button></div>
  </form>;
}

function ScenarioView({ data, period, save, scenario: s, edit }: Props & {scenario: Scenario; edit: () => void}) {
  const [target, setTarget] = useState('');
  const [method, change] = useState('manual');
  const [month, setMonth] = useState(period);
  const salary = s.type === 'salary';
  const kind = salary ? 'income' : 'expense';
  const active = data.movements.filter(m => m.period === period && !m.cancelled && m.currency === s.currency && m.kind === kind
    && m.certainty !== 'confirmed' && !m.splits?.length && !data.payments.some(p => !p.reversed && p.movementId === m.id));
  const selected = active.find(m => m.id === target);
  const index = (p: string) => data.quotes.find(q => q.type === 'ipc' && q.date.slice(0,7) === p);
  const from = index(s.basePeriod), to = index(month);
  const manual = scenarioAmount(s, period);
  const automatic = !salary && s.baseAmount && s.currency === 'ARS' && month >= s.basePeriod && month <= period
    ? indexedAmount(s.baseAmount,from?.value ?? null,to?.value ?? null) : null;
  const estimated = method === 'manual' ? manual : automatic;
  const canApply = !!estimated && /^[1-9]\d{0,15}\.\d\d$|^0\.(?!00)\d\d$/.test(estimated);
  async function apply() {
    if (!estimated || !canApply || !(selected || target === 'new')) return;
    const row: Movement = selected ?? {id:id(), kind, currency:s.currency, label:s.label,
      amount:null, period, certainty:'unknown', source:'projection'};
    await save({movements:[{...row, amount:estimated, certainty:'estimated', reference:undefined}]});
    setTarget('');
  }
  return <div className={styles.block}>
    <div className={styles.line}><h3>{s.label}</h3><button type="button" className="text-button" onClick={edit}>Editar</button></div>
    <p>Base de {periodLabel(s.basePeriod)} · {s.baseAmount ? money(s.baseAmount,s.currency) : 'Pendiente'}</p>
    <p>{s.cumulative ? 'Ajustes acumulativos' : 'Ajustes sobre base fija'}{s.frequency && ' · Cada ' + s.frequency + ' meses'}</p>
    {s.notes && <p>{s.notes}</p>}
    {s.steps.map((step,i) => <p key={i}>{periodLabel(step.period)} · {showDecimal(step.percent)} % {step.source} {dateLabel(step.date)}</p>)}
    {!salary && s.currency === 'ARS' && <>
      <label>Cálculo<select value={method} onChange={e => change(e.target.value)}>
        <option value="manual">Variaciones ingresadas</option><option value="indices">IPC publicado, índice final dividido por el inicial</option>
      </select></label>
      {method === 'indices' && <>
        <label>Último mes de ajuste<input type="month" value={month} min={s.basePeriod} max={period} onChange={e => setMonth(e.target.value)}/></label>
        <p>{from && to ? to.source + ' · '+ showDecimal(to.value) + ' ÷ ' + showDecimal(from.value) : 'Faltan índices publicados. El importe no se modifica.'}</p>
      </>}
    </>}
    <strong>Estimación para {periodLabel(period)} · {estimated ? money(estimated,s.currency) : 'Sin base suficiente'}</strong>
    {canApply && <>
      <label>Destino<select value={target} onChange={e => setTarget(e.target.value)}>
        <option value="">Solo simular</option>
        {active.map(m => <option key={m.id} value={m.id}>{m.label} · {money(m.amount ?? m.reference,m.currency)}</option>)}
        <option value="new">Crear {salary ? 'otro ingreso' : 'otro gasto'} estimado</option>
      </select></label>
      {target === 'new' && <p>Se agregará un movimiento. Si ya existe, elegilo en la lista para evitar duplicarlo.</p>}
      {target && <button type="button" className="button secondary" onClick={apply}>Aplicar al período</button>}
    </>}
    <button className="text-button" type="button" onClick={() => void save({scenarios:[{...s,archived:true}]})}>Archivar escenario</button>
  </div>;
}

function Scenarios(props: Props) {
  const [edit, select] = useState<string>();
  const list = props.data.scenarios.filter(s => !s.archived);
  if (edit) return <ScenarioEditor {...props} scenario={list.find(s => s.id === edit)} close={() => select(undefined)}/>;
  return <>
    <p>Compará una referencia salarial o un ajuste de alquiler. Elegí el movimiento que querés actualizar. Los importes confirmados se conservan.</p>
    {list.map(s => <ScenarioView {...props} key={s.id + props.period} scenario={s} edit={() => select(s.id)}/>)}
    <button type="button" className="button secondary" onClick={() => select('new')}>Nuevo escenario</button>
  </>;
}

function History({api, data}: Props) {
  const [rows, set] = useState<(Movement & {revision:number})[]>([]);
  const [selected, select] = useState('');
  const [loading, load] = useState(false);
  const [error, message] = useState(false);
  const [more, showMore] = useState(false);
  async function read(rowId: string, before?: number) {
    load(true); message(false);
    try {
      const page = await api<typeof rows>('/finance/history/' + rowId + (before ? '?before=' + before : ''));
      set(before ? [...rows,...page] : page);
      showMore(page.length === 25);
    } catch { message(true); } finally { load(false); }
  }
  return <>
    <label>Movimiento<select value={selected} disabled={loading} onChange={e => {
      select(e.target.value); set([]); showMore(false); message(false);
      if (e.target.value) void read(e.target.value);
    }}>
      <option value="">Elegí un movimiento</option>
      {data.movements.map(m => <option key={m.id} value={m.id}>{periodLabel(m.period)} · {m.label} · {money(m.amount,m.currency)}</option>)}
    </select></label>
    {rows.map(r => <div className={styles.block} key={r.revision}>
      <strong>{r.label} · {money(r.amount ?? r.reference,r.currency)}</strong>
      <p>Versión {r.revision} · {r.updatedAt && localDate(r.updatedAt)} · {periodLabel(r.period)}</p>
      <p>{r.cancelled ? 'Anulado' : r.certainty === 'confirmed' ? 'Confirmado' : r.certainty === 'unknown' ? 'Importe desconocido' : 'Estimado'}
        {r.excluded && ' · Excluido'} · {r.source ?? 'manual'} {r.sourceRow}
        {r.categoryId && ' · ' + data.categories.find(c => c.id === r.categoryId)?.label}</p>
      {r.notes && <p>{r.notes}</p>}
    </div>)}
    {error && <p role="alert">No pudimos consultar las versiones. Volvé a elegir el movimiento.</p>}
    {loading && <p role="status">Consultando versiones…</p>}
    {more && <button type="button" disabled={loading} className="button secondary"
      onClick={() => void read(selected,rows.at(-1)?.revision)}>Versiones anteriores</button>}
  </>;
}

function download(file: string, text: string, type: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], {type}));
  link.href = url; link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Portability({data, period, save}: Props) {
  const [kind, select] = useState<ExportKind>('movements');
  const [all, toggle] = useState(false);
  const [preview, show] = useState<ReturnType<typeof readInitialBook>>();
  const [note, message] = useState('');
  const [reading, read] = useState(false);
  const monthly = ['movements','income','expenses','installments','projections','budgets'].includes(kind);
  function exportCsv() {
    const csv = financeCsv(data, kind, period, all);
    message(csv ? '' : 'No hay datos para esta selección.');
    if (csv) download('salarivo-' + kind + '.csv', csv, 'text/csv;charset=utf-8');
  }
  async function open(file?: File) {
    show(undefined); message('');
    if (!file) return;
    read(true);
    try {
      if (file.size > 248 * 1024) throw new Error();
      show(readInitialBook(await file.text()));
    } catch { message('Seleccioná un JSON de configuración financiera de Salarivo de hasta 248 KB y ' + initialRecordLimit + ' registros.'); }
    finally { read(false); }
  }
  return <>
    <p>Los archivos contienen información privada y se guardan sin cifrar en este dispositivo. Guardalos en un lugar protegido.</p>
    <label>Datos a exportar<select value={kind} onChange={e => select(e.target.value as ExportKind)}>
      {Object.entries(exportOptions).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
    </select></label>
    {monthly && <Check name="all" checked={all} onChange={toggle}>{kind === 'projections' ? 'Doce meses desde ' + periodLabel(period) : 'Todos los períodos'}</Check>}
    <button className="button secondary" type="button" onClick={exportCsv}>Descargar CSV</button>
    <button className="text-button" type="button" onClick={() => download('salarivo-finanzas.json', portableBook(data),'application/json')}>Descargar todos los registros actuales en JSON</button>
    {!data.revision && <>
      <h3>Configuración inicial privada</h3>
      <p>Solo para una cuenta sin registros. El archivo debe ser tuyo y estar en formato Salarivo. Para resúmenes de tarjeta o planillas usá Importar.</p>
      <label>Archivo JSON<input type="file" accept=".json,application/json" disabled={reading}
        onChange={e => { void open(e.currentTarget.files?.[0]); e.currentTarget.value=''; }}/></label>
      {preview && <form onSubmit={e => {e.preventDefault(); void save(preview.changes);}}>
        <p>{preview.counts.join(' · ')}</p>
        <label className={styles.check}><input type="checkbox" required/>Verifiqué que esta es mi cuenta y que el archivo me pertenece</label>
        <button className="button primary" type="submit">Confirmar carga inicial</button>
        <button className="text-button" type="button" onClick={() => show(undefined)}>Descartar archivo</button>
      </form>}
    </>}
    {note && <p role="status">{note}</p>}
  </>;
}

export function FinanceSettings(props: Props) {
  const sections = [
    ['Calendario y períodos', Calendar], ['Dólar y conversión', Conversion], ['Sueldo y alquiler', Scenarios],
    ['Historial de cambios', History], ['Exportar y cargar datos iniciales', Portability],
  ] as const;
  return <section className={styles.stack} aria-label="Ajustes financieros">
    {sections.map(([title, Section]) => <details key={title} className="panel">
      <summary>{title}</summary>
      <div className={styles.stack}>
        <Section {...props} key={Section === History ? props.data.revision : title}/>
      </div>
    </details>)}
    <FinanceTelegram api={props.api} />
  </section>;
}
