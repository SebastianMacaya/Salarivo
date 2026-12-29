import { useMemo, useState } from 'react';
import { buenosAiresDate, cents, decimal, habitReport, settlementResult, type HabitEvent } from '@salarivo/finance';
import { Notes, field, id, optionalAmount, readAmount, written, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';
import type { HabitEditor } from './finance-habit-forms';
import { dateLabel, money } from './format';
import { MoneyValue } from './privacy-mode';
import styles from './finance.module.css';
import ui from './finance-habit-forms.module.css';

type Props = { workspace: Workspace; editor: Extract<HabitEditor, { type: 'habitEvent' }>; form: DialogBody };
const totals = {
  opening: 'Saldo inicial', deposits: 'Depósitos efectivos', withdrawals: 'Retiros efectivos', closing: 'Saldo final',
};
const breakdown = { fees: 'Comisiones', bonuses: 'Bonificaciones', adjustments: 'Ajustes con signo' };
const inputValue = (value?: string | null) => value?.replace('.', ',') ?? '';

function readResult(f: FormData, manual: boolean, from: string, to: string) {
  if (!from || !to || from > to) throw new Error('Revisá las fechas del resultado.');
  if (manual) {
    const value = readAmount(f, 'loss');
    if (cents(value) <= 0n) throw new Error('Ingresá la pérdida sin signo, mayor a cero.');
    return { value, result: decimal(-cents(value)), lossFrom: from, settlement: undefined };
  }
  const settlement = {
    from, to, opening: readAmount(f, 'opening'), deposits: readAmount(f, 'deposits'),
    withdrawals: readAmount(f, 'withdrawals'), closing: readAmount(f, 'closing'),
    fees: optionalAmount(f, 'fees'), bonuses: optionalAmount(f, 'bonuses'),
    adjustments: written(f, 'adjustments') ? readAmount(f, 'adjustments', true) : undefined,
  };
  return { value: '0.00', settlement, lossFrom: undefined, result: settlementResult(settlement) };
}

export function ResultForm({ workspace: { data, summary }, editor, form }: Props) {
  const { habit, event } = editor;
  const today = buenosAiresDate();
  const original = event?.settlement;
  const [manual, setManual] = useState(editor.kind === 'manualLoss');
  const [cancel, setCancel] = useState(false);
  const [from, setFrom] = useState(original?.from ?? event?.lossFrom ?? event?.date ?? (editor.from <= today ? editor.from : today));
  const [to, setTo] = useState(event?.date ?? (editor.to <= today ? editor.to : today));
  const [amounts, setAmounts] = useState({
    loss: editor.kind === 'manualLoss' ? inputValue(event?.value) : '',
    opening: inputValue(original?.opening), deposits: inputValue(original?.deposits),
    withdrawals: inputValue(original?.withdrawals), closing: inputValue(original?.closing),
    fees: inputValue(original?.fees), bonuses: inputValue(original?.bonuses), adjustments: inputValue(original?.adjustments),
  });
  const detail = useMemo(() => from && from <= to && to <= today ? habitReport({
    ...data, habitEvents: data.habitEvents.filter(e => !e.settlement && e.kind !== 'manualLoss'),
  }, habit, from, to, summary.asOf) : null, [data, habit, from, to, today, summary.asOf]);
  const overlaps = data.habitEvents.filter(e => e.habitId === habit.id && !e.cancelled && !e.excluded &&
    e.confirmed && e.id !== event?.id && (e.kind === 'manualLoss' || e.settlement) &&
    e.date >= from && (e.settlement?.from ?? e.lossFrom ?? e.date) <= to);
  const blocked = overlaps.some(e => manual || e.settlement || (e.lossFrom ?? e.date) < from || e.date > to);
  const replace = !!overlaps.length && !blocked;
  const currency = habit.currency;
  const suggestions = detail && {
    opening: detail.opening, deposits: detail.deposits, withdrawals: detail.withdrawals, closing: detail.balance,
    fees: detail.fees, bonuses: detail.bonuses, adjustments: detail.adjustments,
  };
  function fill() {
    const next = { ...amounts };
    for (const [name, value] of Object.entries(suggestions ?? {})) {
      const key = name as keyof typeof amounts;
      if (!next[key]) next[key] = inputValue(value);
    }
    setAmounts(next);
  }
  const fields = new FormData();
  for (const [name, value] of Object.entries(amounts)) fields.set(name, value);
  let result: string | undefined;
  try { result = readResult(fields, manual, from, to).result; } catch { /* Still entering amounts. */ }
  const required = manual ? { loss: 'Pérdida real, sin signo' } : totals;
  const missing = Object.entries(required).filter(([name]) => !field(fields, name)).map(([, label]) => label);
  const inputs = (labels: Record<string, string>, optional = false) => Object.entries(labels).map(([name, label]) =>
    <label key={name}>{label}<input required={!optional} inputMode="decimal" name={name} maxLength={26}
      placeholder="Sin informar" value={amounts[name as keyof typeof amounts]}
      onChange={e => setAmounts({ ...amounts, [name]: e.target.value })} /></label>);
  if (event && cancel) return form(() => ({ habitEvents: [{ ...event, cancelled: true }] }), <>
    <p>Se conserva el historial. El resultado vuelve a calcularse con los datos disponibles, sin cambiar saldos bancarios.</p>
    <button type="button" className="text-button" onClick={() => setCancel(false)}>Volver a editar</button>
  </>, 'Anular resultado');
  return form(f => {
    if (blocked) throw new Error('Revisá el resultado anterior para no contar dos veces el mismo período.');
    const parsed = readResult(f, manual, from, to);
    if (parsed.result !== result) throw new Error('Revisá el resultado antes de confirmar.');
    const row: HabitEvent = {
      ...event, id: event?.id ?? id(), habitId: habit.id, kind: manual ? 'manualLoss' : 'settlement',
      value: parsed.value, unit: currency, lossFrom: parsed.lossFrom, settlement: parsed.settlement,
      date: to, confirmed: true, impact: 'none', notes: written(f, 'notes'),
    };
    return { habitEvents: [...overlaps.map(e => ({ ...e, cancelled: true })), row] };
  }, <>
    <strong>{habit.label} · {currency}</strong>
    {!event && <div className={styles.switcher + ' ' + ui.mode} role="group" aria-label="Método">
      <button type="button" aria-pressed={!manual} onClick={() => setManual(false)}>Con saldos</button>
      <button type="button" aria-pressed={manual} onClick={() => setManual(true)}>Pérdida manual</button>
    </div>}
    <div className={ui.dates}>
      <label>Desde<input name="from" type="date" required max={today} value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label>Hasta<input name="to" type="date" required min={from} max={today} value={to} onChange={e => setTo(e.target.value)} /></label>
    </div>
    {detail && detail.allocated !== null && <div className={styles.line}>Dinero destinado
      <strong><MoneyValue value={detail.allocated} currency={currency} /></strong>
    </div>}
    {manual ? <small>Ingresá solo la pérdida que pudiste comprobar. El dinero enviado por sí solo no indica cuánto perdiste.</small> :
      <small>Usá importes comparables en {currency}. Si no hubo retiros o el saldo era cero, escribí 0.</small>}
    {!manual && suggestions && Object.values(suggestions).some(v => v !== null) &&
      <button className="button secondary" type="button" onClick={fill}>Completar vacíos con operaciones en {currency}</button>}
    {!manual && !!detail?.unconverted && <p className="message warning">Faltan cotizaciones. Editá las operaciones en otra moneda e indicá la cotización y la fuente para incluirlas.</p>}
    <div className={manual ? undefined : ui.pair}>{inputs(required)}</div>
    {!manual && <details className={styles.extra}><summary>Comisiones, bonificaciones y ajustes</summary>
      <div className={styles.stack}>
        <small>Desglosá lo que ya incluyen los saldos, también las diferencias de cambio. Estos importes no se vuelven a sumar.</small>
        {inputs(breakdown, true)}
      </div>
    </details>}
    <div className={ui.preview} role="status">
      {result === undefined ? <span>{missing.length ? 'Falta completar · ' + missing.join(' · ') : 'Revisá las fechas y los importes.'}</span>
        : <div className={styles.line}>
          {result.startsWith('-') ? 'Pérdida neta' : 'Resultado neto'}
          <strong className={result.startsWith('-') ? styles.negative : undefined}><MoneyValue value={result} currency={currency} /></strong>
        </div>}
      {!manual && <small>Retiros + saldo final − saldo inicial − depósitos efectivos.</small>}
      <small>El resultado no cambia saldos bancarios. Revisá por separado las operaciones sin conciliar.</small>
    </div>
    {blocked && <p className="message warning">Ya hay un resultado para estas fechas. Editalo o elegí otro período.</p>}
    {replace && <div className="message warning">
      {overlaps.map(e => <div key={e.id}>{e.lossFrom && e.lossFrom !== e.date && dateLabel(e.lossFrom) + ' – '}{dateLabel(e.date)} · <strong className={styles.negative}>{money('-' + e.value, e.unit)}</strong></div>)}
      <label className={styles.check} key={from + to}>
        <input type="checkbox" name="replace" required />Reemplazar las pérdidas manuales de este período y conservar su historial
      </label>
    </div>}
    <details className={styles.extra}><summary>Notas y correcciones</summary>
      <Notes value={event?.notes} />
      {event && <button type="button" className={'text-button ' + styles.negative} onClick={() => setCancel(true)}>Anular resultado</button>}
    </details>
    <label className={styles.check} key={from + to + manual + result}>
      <input name="reviewed" type="checkbox" required />{manual ? 'Confirmo que verifiqué la pérdida real' : 'Verifiqué los importes y los saldos son comparables'}
    </label>
  </>, 'Confirmar resultado');
}
