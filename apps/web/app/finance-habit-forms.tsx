import { useState } from 'react';
import { buenosAiresDate, cents, type Currency, type Habit, type HabitEvent, type HabitLimit } from '@salarivo/finance';
import { Amount, Check, CurrencyField, categoryName, field, id, readAmount, written, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';
import { EventForm, ReconcileForm, eventLabels } from './finance-habit-forms-event';
import { ResultForm } from './finance-habit-forms-result';
import styles from './finance.module.css';
import ui from './finance-habit-forms.module.css';

export { eventLabels };
export const limitLabels: Record<HabitLimit['metric'], string> = {
  allocated: 'Dinero destinado', deposits: 'Depósitos efectivos', loss: 'Pérdida neta', count: 'Cantidad de operaciones',
};
export const windowLabels: Record<HabitLimit['window'], string> = {
  day: 'Diario', week: 'Semanal', month: 'Mensual', period: 'Por período de cobro',
};
const sections = { limits: 'Límites personales', pause: 'Pausa y alertas', references: 'Referencias para comparar' };
export type HabitEditor =
  | { type: 'habit'; habit?: Habit; section?: keyof typeof sections }
  | { type: 'habitEvent'; habit: Habit; kind: HabitEvent['kind']; event?: HabitEvent; from: string; to: string; linked?: boolean }
  | { type: 'reconcile'; habit: Habit; events: HabitEvent[] };

export function habitTitle(editor: HabitEditor) {
  if (editor.type === 'habit') return editor.section ? sections[editor.section] : editor.habit ? 'Editar hábito' : 'Nuevo hábito';
  if (editor.type === 'reconcile') return 'Conciliar operaciones';
  if (editor.kind === 'settlement' || editor.kind === 'manualLoss') return editor.event ? 'Revisar resultado' : 'Confirmar resultado';
  return editor.event ? 'Editar operación' : 'Registrar operación';
}

export function HabitForm({ editor, workspace, form }: { editor: HabitEditor; workspace: Workspace; form: DialogBody }) {
  if (editor.type === 'reconcile') return <ReconcileForm editor={editor} workspace={workspace} form={form} />;
  if (editor.type === 'habitEvent') {
    return editor.kind === 'settlement' || editor.kind === 'manualLoss'
      ? <ResultForm editor={editor} workspace={workspace} form={form} />
      : <EventForm editor={editor} workspace={workspace} form={form} />;
  }
  const { habit, section } = editor;
  if (habit && section === 'limits') return <Limits habit={habit} form={form} />;
  if (habit && section === 'pause') return form(f => ({ habits: [{ ...habit, pauseUntil: written(f, 'pauseUntil'),
    noDeposits: f.has('noDeposits'), repeatWarning: f.has('repeatWarning') }] }), <>
    <strong>{habit.label}</strong>
    <label>Pausa hasta el día (inclusive)<input type="date" name="pauseUntil" defaultValue={habit.pauseUntil} /></label>
    <small>Para terminar la pausa, borrá la fecha y guardá.</small>
    {habit.kind === 'gaming' && <>
      <Check name="noDeposits" checked={habit.noDeposits}>Mi objetivo es no hacer nuevos depósitos</Check>
      <Check name="repeatWarning" checked={habit.repeatWarning}>Avisarme si registro depósitos repetidos</Check>
    </>}
    <p className={styles.hint}>Los avisos aparecen en Salarivo. No bloquean operaciones externas.</p>
  </>);
  if (habit && section === 'references') return <References habit={habit} form={form} />;
  return <Tracking habit={habit} workspace={workspace} form={form} />;
}

function Tracking({ habit, workspace: { data }, form }: { habit?: Habit; workspace: Workspace; form: DialogBody }) {
  const [currency, setCurrency] = useState<Currency>(habit?.currency ?? 'ARS');
  const [kind, setKind] = useState<Habit['kind']>(habit?.kind ?? 'general');
  const categories = data.categories.filter(c => !c.archived || habit?.categoryIds?.includes(c.id));
  return form(f => {
    const label = field(f, 'label');
    if (!label) throw new Error('Indicá un nombre para este seguimiento.');
    const categoryIds = categories.filter(c => f.has(c.id)).map(c => c.id);
    if (categoryIds.length > 100) throw new Error('Elegí hasta 100 categorías para este seguimiento.');
    return { habits: [{ ...habit, id: habit?.id ?? id(), label, kind, currency, archived: f.has('archived'),
      categoryIds: categoryIds.length ? categoryIds : undefined }] };
  }, <>
    {habit ? <strong>{kind === 'gaming' ? 'Casino y apuestas' : 'Gastos personales'} · {currency}</strong>
      : <div className="field-row">
        <label>¿Qué querés controlar?<select name="kind" value={kind} onChange={e => setKind(e.target.value as Habit['kind'])}>
          <option value="general">Gastos personales</option>
          <option value="gaming">Casino y apuestas</option>
        </select></label>
        <CurrencyField value={currency} onChange={setCurrency} />
      </div>}
    <label>Nombre del hábito<input required name="label" maxLength={160} key={kind}
      defaultValue={habit?.label ?? (kind === 'gaming' ? 'Casino y apuestas' : '')} /></label>
    {kind === 'general' ? <>
      <small>Podés seguir categorías completas o elegir gastos individuales en Movimientos. La categoría financiera de cada gasto se conserva.</small>
      {!!categories.length && <details className={styles.extra}><summary>Elegir categorías</summary>
        {categories.map(c => <Check key={c.id} name={c.id} checked={habit?.categoryIds?.includes(c.id)}>
          {categoryName(data, c.id)}{c.archived && ' · Archivada'}
        </Check>)}
      </details>}
    </> : <small>Se registran por separado el dinero destinado, los depósitos y el resultado confirmado. Elegís cada operación.</small>}
    {habit && <Check name="archived" checked={habit.archived}>Archivar este seguimiento y conservar el historial</Check>}
  </>);
}

const thresholds = [50, 80, 100, 101];
function Limits({ habit, form }: { habit: Habit; form: DialogBody }) {
  const gaming = habit.kind === 'gaming';
  const metrics = gaming ? limitLabels : { allocated: 'Gastos', count: 'Cantidad de gastos' };
  const [rows, setRows] = useState(() => (habit.limits ?? []).map(limit => ({ key: id(), ...limit })));
  const add = () => {
    for (const metric of Object.keys(metrics) as HabitLimit['metric'][]) {
      for (const window of ['month', 'day', 'week', 'period'] as const) {
        if (!rows.some(r => r.metric === metric && r.window === window)) {
          setRows([...rows, { key: id(), metric, window, value: '', alerts: thresholds }]);
          return;
        }
      }
    }
  };
  return form(f => {
    const limits = rows.map(({ metric, window }, i) => {
      if (rows.slice(0, i).some(r => r.metric === metric && r.window === window)) {
        throw new Error('Ya hay un límite para ese indicador y frecuencia.');
      }
      const value = metric === 'count' ? field(f, 'value' + i) : readAmount(f, 'value' + i);
      if (metric === 'count' && !/^(0|[1-9]\d{0,15})$/.test(value)) throw new Error('Usá una cantidad entera desde cero.');
      return { metric, window, value, alerts: thresholds.filter(t => f.has('alert' + i + '-' + t)) };
    });
    return { habits: [{ ...habit, limits }] };
  }, <>
    <strong>{habit.label} · {habit.currency}</strong>
    <small>Podés elegir cero. Los avisos se muestran en Salarivo y no restringen operaciones externas.</small>
    {rows.map((row, i) => <fieldset className={styles.schedule + ' ' + ui.group} key={row.key}>
      <legend>Límite {i + 1}</legend>
      <label>Indicador<select name={'metric' + i} value={row.metric} onChange={e => {
        const metric = e.target.value as HabitLimit['metric'];
        setRows(rows.map(r => r === row ? { ...r, metric, value: '' } : r));
      }}>{Object.entries(metrics).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
      <div className="field-row">
        <label>Frecuencia<select name={'window' + i} value={row.window} onChange={e =>
          setRows(rows.map(r => r === row ? { ...r, window: e.target.value as HabitLimit['window'] } : r))}>
          {Object.entries(windowLabels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select></label>
        <label>{row.metric === 'count' ? 'Cantidad' : 'Importe en ' + habit.currency}
          <input key={row.metric} name={'value' + i} required inputMode={row.metric === 'count' ? 'numeric' : 'decimal'}
            maxLength={26} defaultValue={row.value.replace('.', ',')} />
        </label>
      </div>
      <div role="group" aria-label="Avisos de este límite">
        <small>Avisarme al alcanzar</small>
        <div className={ui.pair}>{thresholds.map(t => <Check key={t} name={'alert' + i + '-' + t} checked={row.alerts.includes(t)}>
          {t === 101 ? 'Más del 100%' : t + '%'}
        </Check>)}</div>
      </div>
      <button type="button" className="text-button" onClick={() => setRows(rows.filter(r => r !== row))}>Quitar límite</button>
    </fieldset>)}
    {rows.length < Object.keys(metrics).length * 4 &&
      <button type="button" className="button secondary" onClick={add}>Agregar límite</button>}
  </>);
}

const comparisons = {
  income: 'Último ingreso acreditado', housing: 'Gastos básicos mensuales', rent: 'Alquiler mensual',
  loan: 'Cuota del préstamo', goal: 'Objetivo de ahorro',
};
function References({ habit, form }: { habit: Habit; form: DialogBody }) {
  const keys = Object.keys(comparisons) as (keyof typeof comparisons)[];
  return form(f => {
    const entries = keys.filter(key => written(f, key)).map(key => {
      const amount = readAmount(f, key);
      if (cents(amount) <= 0n) throw new Error('Usá importes mayores a cero o dejá la referencia vacía.');
      return [key, amount];
    });
    const asOf = field(f, 'asOf');
    if (entries.length && !asOf) throw new Error('Indicá a qué fecha corresponden los importes.');
    return { habits: [{ ...habit, references: entries.length ? { ...Object.fromEntries(entries), asOf } : undefined }] };
  }, <>
    <strong>{habit.label} · {habit.currency}</strong>
    <small>Completá solo los valores que conocés. Sirven para comparar el impacto y no generan ingresos ni gastos.</small>
    <label>Fecha de referencia<input name="asOf" type="date" max={buenosAiresDate()} defaultValue={habit.references?.asOf} /></label>
    <div className="field-row">
      {keys.map(key => <Amount key={key} name={key} label={comparisons[key]} value={habit.references?.[key]} optional />)}
    </div>
  </>);
}
