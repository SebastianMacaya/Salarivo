import { useMemo, useState } from 'react';
import { buenosAiresDate, cents, decimal, habitValue, type Currency, type HabitEvent } from '@salarivo/finance';
import { dateLabel, money, timestampLabel } from './format';
import { Check, Notes, field, id, localTime, readAmount, written, type Workspace } from './finance-controls';
import type { HabitEditor } from './finance-habit-forms';
import type { DialogBody } from './finance-entry';
import { MoneyValue } from './privacy-mode';
import styles from './finance.module.css';
import entry from './finance-entry.module.css';
import ui from './finance-habit-forms.module.css';

export const eventLabels: Record<HabitEvent['kind'], string> = {
  allocated: 'Dinero destinado', wallet: 'Transferencia a billetera', deposit: 'Depósito efectivo',
  withdrawal: 'Retiro', opening: 'Saldo inicial', closing: 'Saldo final', conversion: 'Conversión',
  fee: 'Comisión', bonus: 'Bonificación', adjustment: 'Ajuste', kept: 'Dinero conservado',
  manualLoss: 'Pérdida manual', settlement: 'Resultado conciliado',
};
type Impact = HabitEvent['impact'];
const principal = (kind: HabitEvent['kind']) => kind === 'allocated' || kind === 'wallet';
const affectsBalance = (impact: Impact) => impact === 'debit' || impact === 'held';
const descriptions: Record<Impact, string> = {
  pending: 'Podés completar la información más adelante. El saldo queda igual.',
  reflected: 'El saldo ya incluye la operación. No se vuelve a descontar.',
  debit: 'Descuenta el importe una sola vez. La operación debe ser posterior al último saldo registrado.',
  held: 'El dinero sigue en tu cuenta. Se separa del disponible hasta que cambies esta opción.',
  linked: 'Se conserva el impacto del movimiento original. El vínculo no genera otro débito.',
  none: 'Solo se usa para el seguimiento. Los saldos de tus cuentas quedan iguales.',
};

function ImpactField({ impact, change, allowBalance, batch }: {
  impact: Impact; change: (next: Impact) => void; allowBalance: boolean; batch?: boolean;
}) {
  return <label>¿Cómo afecta al saldo?
    <select name="impact" value={impact} required onChange={e => change(e.target.value as Impact)}>
      <option value="pending">Pendiente de conciliar</option>
      <option value="reflected">Ya está reflejado</option>
      {!batch && <option value="linked">Vincular con un movimiento</option>}
      {allowBalance && <>
        <option value="debit">Descontar del saldo anterior</option>
        <option value="held">Separar del disponible</option>
      </>}
      <option value="none">Sin impacto en cuentas</option>
    </select>
    <small>{descriptions[impact]}</small>
  </label>;
}

function AccountField({ workspace: { data, summary }, unit, impact, selected, change }: {
  workspace: Workspace; unit?: string; impact: Impact; selected: string; change: (id: string) => void;
}) {
  const required = affectsBalance(impact);
  const balances = new Map(summary.accounts.map(a => [a.id, a]));
  const accounts = data.accounts.filter(a => (!a.archived || a.id === selected) && (!required ||
    (unit === a.currency && balances.get(a.id)?.at && (impact !== 'held' || (!a.excluded && a.type !== 'investment')))));
  const cutoff = balances.get(selected)?.at;
  return <label>{impact === 'held' ? 'Cuenta donde está el dinero' : 'Cuenta de origen'}
    <select required={required} name="accountId" value={selected} onChange={e => change(e.target.value)}>
      <option value="">{required ? 'Elegí una cuenta' : 'Sin identificar'}</option>
      {accounts.map(a => <option key={a.id} value={a.id}>{a.label} · {a.currency}</option>)}
    </select>
    {required && !accounts.length && <small>Necesitás una cuenta activa con saldo registrado en {unit}.</small>}
    {cutoff && <small>Último saldo registrado el {timestampLabel(cutoff)}.</small>}
  </label>;
}

// A linked event describes a leg already present in the ledger. A hold uses
// the amount that arrived, which can differ from the original transfer.
function links(workspace: Workspace, held: boolean, event?: HabitEvent) {
  const { data } = workspace;
  const taken = new Set(data.habitEvents.filter(e => !e.cancelled && e.id !== event?.id)
    .map(e => e.movementId ?? e.transferId));
  const accounts = new Map(data.accounts.map(a => [a.id, a]));
  const options = data.transfers.filter(t => !t.reversed && !taken.has(t.id)).map(t => {
    const from = accounts.get(t.fromId)!, to = accounts.get(t.toId)!;
    const account = held ? to : from;
    return { id: t.id, accountId: account.id, unit: account.currency, value: held ? t.received : t.amount,
      date: buenosAiresDate(t.at), time: localTime(t.at).slice(11) + t.at.slice(16, 19),
      label: from.label + ' → ' + to.label, transfer: true };
  });
  if (!held) for (const m of data.movements) {
    if (m.cancelled || taken.has(m.id) || !m.amount || !['expense', 'purchase', 'adjustment', 'installment'].includes(m.kind)) continue;
    options.push({ id: m.id, accountId: m.accountId ?? '', unit: m.currency, value: m.amount,
      date: m.date ?? '', time: '', label: m.label, transfer: false });
  }
  return options.filter(o => !event || o.unit === event.unit && cents(o.value) === cents(event.value))
    .sort((a, b) => b.date.localeCompare(a.date));
}

function readValue(amount: string, unit: HabitEvent['unit'], kind: HabitEvent['kind']) {
  const f = new FormData();
  f.set('amount', amount);
  const value = unit === 'USDT' ? field(f, 'amount').replace(',', '.') : readAmount(f, 'amount', kind === 'adjustment');
  if (unit === 'USDT' && (!/^-?(0|[1-9]\d{0,15})(\.\d{1,8})?$/.test(value) || (value.startsWith('-') && kind !== 'adjustment'))) {
    throw new Error('Usá hasta ocho decimales para USDT, sin separador de miles.');
  }
  if (!/[1-9]/.test(value) && !['opening', 'closing', 'deposit', 'withdrawal'].includes(kind)) {
    throw new Error('El importe no puede ser cero para esta operación.');
  }
  return value;
}

const validRate = (rate: string) => /^(0|[1-9]\d{0,9})(\.\d{1,12})?$/.test(rate) && /[1-9]/.test(rate);

function Conversion({ amount, unit, kind, currency, event }: {
  amount: string; unit: HabitEvent['unit']; kind: HabitEvent['kind']; currency: Currency; event?: HabitEvent;
}) {
  const [quote, setQuote] = useState(event?.rate?.replace('.', ',') ?? '');
  const [source, setSource] = useState(event?.rateSource ?? '');
  const rate = quote.trim().replace(',', '.');
  let equivalent: string | null = null;
  if (validRate(rate) && source.trim()) {
    try { equivalent = habitValue({ value: readValue(amount, unit, kind), unit, rate, rateSource: source }, currency); }
    catch { /* Still entering the original amount. */ }
  }
  return <details className={styles.extra} open={!!event?.rate}>
    <summary>Cotización para comparar en {currency}</summary>
    <div className={styles.stack}>
      <label>{currency} por 1 {unit}<input name="rate" inputMode="decimal" maxLength={23}
        value={quote} onChange={e => setQuote(e.target.value)} placeholder="Sin separador de miles" /></label>
      <label>Fuente de la cotización<input name="rateSource" maxLength={160} value={source} onChange={e => setSource(e.target.value)} /></label>
      {equivalent !== null ? <div className={styles.line} role="status">Equivalente<MoneyValue value={equivalent} currency={currency} /></div>
        : <small>Sin cotización y fuente, el importe queda en {unit} y no se suma en {currency}.</small>}
    </div>
  </details>;
}

export function EventForm({ workspace, editor: { habit, event, kind: initial, linked: startLinked }, form }: {
  workspace: Workspace; editor: Extract<HabitEditor, { type: 'habitEvent' }>; form: DialogBody;
}) {
  const [kind, setKind] = useState(initial);
  const [impact, setImpact] = useState<Impact>(event?.impact ?? (startLinked ? 'linked' : principal(initial) ? 'pending' : 'none'));
  const [unit, setUnit] = useState(event?.unit ?? habit.currency);
  const [account, setAccount] = useState(event?.accountId ?? '');
  const [linkId, setLink] = useState(event?.movementId ?? event?.transferId ?? '');
  const [parentId, setParent] = useState(event?.parentId ?? '');
  const [date, setDate] = useState(event?.date ?? buenosAiresDate());
  const [time, setTime] = useState(event?.time ?? '');
  const [amount, setAmount] = useState(event?.value.replace('.', ',') ?? '');
  const [confirmed, setConfirmed] = useState(event?.confirmed ?? true);
  const [cancel, setCancel] = useState(false);
  const options = useMemo(() => impact === 'linked' || impact === 'held' ? links(workspace, impact === 'held', event) : [],
    [workspace, impact, event]);
  const linked = options.find(o => o.id === linkId);
  const sources = useMemo(() => workspace.data.habitEvents.filter(e => e.habitId === habit.id && !e.cancelled && !e.parentId &&
    e.id !== event?.id && principal(e.kind)).sort((a, b) => b.date.localeCompare(a.date)), [workspace.data, habit.id, event]);
  const canLink = !!sources.length && !affectsBalance(impact) && !['opening', 'closing', 'kept'].includes(kind);
  const balance = affectsBalance(impact);
  function changeImpact(next: Impact) {
    setImpact(next);
    setLink('');
    if (affectsBalance(next)) setAccount('');
  }
  const linkField = (impact === 'linked' || impact === 'held' && !!options.length) && <label>
    {impact === 'held' ? 'Transferencia propia (opcional)' : 'Transferencia o gasto original'}
    <select name="link" required={impact === 'linked'} value={linkId} onChange={e => {
      const next = options.find(o => o.id === e.target.value);
      setLink(e.target.value);
      if (next) {
        setAmount(next.value.replace('.', ',')); setUnit(next.unit); setAccount(next.accountId);
        if (next.date && !event) setDate(next.date);
        if (!event?.time) setTime(next.time);
      }
    }}>
      <option value="">{impact === 'held' ? 'Sin vincular' : options.length ? 'Elegí el movimiento' : 'Sin movimientos compatibles'}</option>
      {options.map(o => <option key={o.id} value={o.id}>{o.date && dateLabel(o.date)} · {money(o.value, o.unit)} · {o.label}</option>)}
    </select>
    {linked && <small>{linked.label} · {money(linked.value, linked.unit)}</small>}
  </label>;
  if (event && cancel) return form(() => ({ habitEvents: [{ ...event, cancelled: true }] }), <>
    <strong>{eventLabels[event.kind]} · {money(event.value, event.unit)}</strong>
    <p>Se quita esta operación del seguimiento y se recalcula su impacto en el disponible. Se conserva el historial y cualquier movimiento original.</p>
    <button type="button" className="text-button" onClick={() => setCancel(false)}>Volver a editar</button>
  </>, 'Anular operación');
  return form(f => {
    const value = unit === event?.unit && amount === event.value.replace('.', ',') ? event.value : readValue(amount, unit, kind);
    const rate = written(f, 'rate')?.replace(',', '.');
    const rateSource = written(f, 'rateSource');
    if (Boolean(rate) !== Boolean(rateSource) || (rate && !validRate(rate))) {
      throw new Error('Indicá una cotización positiva sin separador de miles y su fuente, o dejá ambos campos vacíos.');
    }
    if (balance && !confirmed) throw new Error('Para cambiar el disponible primero confirmá la operación.');
    return { habitEvents: [{ ...event, id: event?.id ?? id(), habitId: habit.id, kind, value, unit, date,
      time: time.length === 5 ? time + ':00' : time || undefined, rate, rateSource, impact, accountId: account || undefined,
      parentId: canLink && parentId || undefined, transferId: linked?.transfer ? linked.id : undefined,
      movementId: linked && !linked.transfer ? linked.id : undefined, confirmed, excluded: f.has('excluded'),
      wallet: written(f, 'wallet'), platform: written(f, 'platform'), voucher: written(f, 'voucher'),
      group: written(f, 'group'), notes: written(f, 'notes') }] };
  }, <>
    <label>{habit.label} · Operación
      <select name="kind" value={kind} onChange={e => {
        const next = e.target.value as HabitEvent['kind'];
        setKind(next); setParent(''); changeImpact(principal(next) ? 'pending' : 'none');
      }}>
        {Object.entries(eventLabels).filter(([key]) => key !== 'settlement' && key !== 'manualLoss')
          .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    {linkField}
    <div className={entry.pair + ' ' + entry.amount + ' ' + ui.align}>
      <label>Importe<input name="amount" value={amount} required readOnly={!!linked}
        onChange={e => setAmount(e.target.value)} placeholder="0,00" inputMode="decimal" maxLength={26} /></label>
      <label>Moneda<select name="unit" value={unit} disabled={!!linked} onChange={e => {
        setUnit(e.target.value as HabitEvent['unit']); setAccount('');
        if (balance) changeImpact('pending');
      }}><option>ARS</option><option>USD</option><option>USDT</option></select></label>
    </div>
    {unit === 'USDT' && <small>Hasta ocho decimales. Escribí el importe sin separador de miles.</small>}
    {unit !== habit.currency && <Conversion key={unit} amount={amount} unit={unit} kind={kind} currency={habit.currency}
      event={unit === event?.unit ? event : undefined} />}
    <div className={ui.dates}>
      <label>Fecha<input name="date" type="date" required value={date} max={buenosAiresDate()} onChange={e => setDate(e.target.value)} /></label>
      <label>Hora (Argentina){impact === 'debit' ? ' *' : ''}<input name="time" type="time" step="1" required={impact === 'debit'} value={time} onChange={e => setTime(e.target.value)} /></label>
    </div>
    {canLink ? <label>¿Es parte de dinero ya destinado?
      <select name="parentId" value={parentId} onChange={e => setParent(e.target.value)}>
        <option value="">Sin vínculo</option>
        {sources.map(e => <option key={e.id} value={e.id}>{dateLabel(e.date)} {e.time} · {money(e.value, e.unit)} · {e.wallet ?? e.platform ?? eventLabels[e.kind]}</option>)}
      </select>
      <small>Vinculá las etapas del mismo dinero para contarlo una sola vez.</small>
    </label> : null}
    <ImpactField impact={impact} change={changeImpact} allowBalance={principal(kind) && unit !== 'USDT' && !parentId} />
    {!linked && (principal(kind) || !!event?.accountId) &&
      <AccountField workspace={workspace} unit={unit} impact={impact} selected={account} change={setAccount} />}
    <Check name="confirmed" checked={confirmed} onChange={setConfirmed}>Operación confirmada</Check>
    <details className={styles.extra}><summary>Vínculos y detalles privados</summary>
      <div className={styles.stack}>
        {!linked && !principal(kind) && !event?.accountId &&
          <AccountField workspace={workspace} unit={unit} impact={impact} selected={account} change={setAccount} />}
        <label>Billetera intermediaria<input name="wallet" maxLength={160} defaultValue={event?.wallet} /></label>
        <label>Plataforma<input name="platform" maxLength={160} defaultValue={event?.platform} /></label>
        <label>Referencia del comprobante<input name="voucher" maxLength={160} defaultValue={event?.voucher} /></label>
        <label>Identificador de conciliación<input name="group" maxLength={160} defaultValue={event?.group} /></label>
        <Notes value={event?.notes} />
        <Check name="excluded" checked={event?.excluded}>Excluir de los indicadores</Check>
        {event && <button type="button" className={'text-button ' + styles.negative} onClick={() => setCancel(true)}>Anular operación</button>}
      </div>
    </details>
  </>);
}

export function ReconcileForm({ workspace, editor: { habit, events }, form }: {
  workspace: Workspace; editor: Extract<HabitEditor, { type: 'reconcile' }>; form: DialogBody;
}) {
  const [impact, setImpact] = useState<Impact>('pending');
  const [account, setAccount] = useState('');
  const unit = events[0]?.unit;
  const comparable = unit !== 'USDT' && events.every(e => e.unit === unit);
  const canChange = comparable && events.every(e => e.confirmed && principal(e.kind) && !e.parentId);
  return form(() => {
    if (impact === 'pending') throw new Error('Elegí cómo se reflejan estas operaciones en el saldo.');
    if (impact === 'debit' && events.some(e => !e.time)) throw new Error('Completá la hora de cada operación antes de descontarla.');
    return { habitEvents: events.map(e => ({ ...e, impact, accountId: account || e.accountId })) };
  }, <>
    <strong>{habit.label} · {events.length} operaciones</strong>
    {comparable && <div className={styles.line}>Importe seleccionado
      <MoneyValue currency={unit} value={decimal(events.reduce((sum, e) => sum + cents(e.value), 0n))} />
    </div>}
    <details className={styles.extra}><summary>Ver selección</summary>
      {events.map(e => <div key={e.id} className={styles.line}>
        <span>{dateLabel(e.date)} {e.time}</span><MoneyValue value={e.value} currency={e.unit} />
      </div>)}
    </details>
    <ImpactField impact={impact} change={next => { setImpact(next); setAccount(''); }} allowBalance={canChange} batch />
    {affectsBalance(impact) && <AccountField workspace={workspace} unit={unit} impact={impact} selected={account} change={setAccount} />}
    <small>Para vincular un movimiento existente, editá cada operación por separado.</small>
    <label key={impact + account} className={styles.check}><input type="checkbox" required name="reviewed" />Revisé el efecto sobre las cuentas de toda la selección</label>
  </>, 'Conciliar');
}
