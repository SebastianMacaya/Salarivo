import { SourcePicker } from './finance-source-picker';
import { useState } from 'react';
import { cents, decimal, financeSummary, type Account, type FinanceChanges, type FinanceData, type Movement, type Payment } from '@salarivo/finance';
import { dateLabel, money, periodLabel } from './format';
import { rentChanges, rentDistribution, rentPlan } from './finance-rent-payment';
import { Check, categoryName, field, id, localTime, optionalAmount, readAmount, readTime, written, type Editor, type Item, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';
import styles from './finance.module.css';

export function suggestedAccount(data: FinanceData, accounts: Account[], preferred?: string) {
  if (preferred && accounts.some(a => a.id === preferred)) return preferred;
  const usage = new Map<string, number>();
  for (const p of data.payments) {
    if (!p.reversed) usage.set(p.accountId, (usage.get(p.accountId) ?? 0) + 1);
  }
  return accounts.filter(a => !a.excluded && a.type !== 'investment')
    .sort((a,b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0))[0]?.id ?? '';
}

type PaymentEditor = Extract<Editor, { type: 'payment' }>;
type Part = { amount: string; choice: string; final: string };

function entered(value: string) {
  const f = new FormData();
  f.set('amount', value);
  try { return cents(readAmount(f)); } catch { return null; }
}

function paymentDetails(it: Item, part: Part, correction?: Payment) {
  const paid = cents(it.paid) - cents(correction?.amount ?? '0');
  const owed = it.amount !== null ? cents(it.amount) - paid : null;
  const amount = entered(part.amount);
  const partial = part.choice ? part.choice === 'partial' :
    owed !== null && amount !== null && amount < owed && (it.certainty === 'confirmed' && !it.reservationOnly || !!correction);
  const total = partial ? (it.amount === null ? entered(part.final) : cents(it.amount)) : amount !== null ? amount + paid : null;
  const difference = owed === null || amount === null || partial ? null : amount - owed;
  return { paid, owed, amount, partial, total, difference };
}

function settlement(item: Item, original: Movement, part: Part, correction?: Payment) {
  const { paid, partial, total, amount } = paymentDetails(item, part, correction);
  if (amount === null || amount <= 0n) throw new Error('Ingresá un importe mayor que cero, con hasta dos decimales.');
  if (total === null || (partial && paid + amount >= total)) {
    throw new Error('Para un pago parcial, el total debe ser mayor que lo pagado. Revisá el importe o elegí la opción total.');
  }
  const confirm = !partial || item.amount === null || item.kind === 'income' || item.kind === 'refund';
  if (confirm && (item.certainty !== 'confirmed' || item.amount === null || total !== cents(item.amount))) {
    if (item.splits?.length && total !== cents(item.amount!)) {
      throw new Error('Primero editá el movimiento y ajustá la distribución por categorías al nuevo total.');
    }
    return { ...original, amount: decimal(total), certainty: 'confirmed' as const,
      originalAmount: original.originalAmount ?? original.amount ?? original.reference };
  }
}

// Apply the same cutoffs, reservations and budgets as the dashboard, including
// when the payment is already reflected in a bank balance or changes currency.
function preview(workspace: Workspace, items: Item[], fields: FormData,
  build: (fields: FormData, makeId: () => string) => FinanceChanges) {
  const { data, period } = workspace;
  const accountId = field(fields, 'account');
  if (!accountId) return;
  try {
    let next = 0;
    const changes = build(fields, () => 'preview-' + next++);
    const updates = new Map(changes.movements?.map(m => [m.id, m]));
    const payments = new Map(data.payments.map(p => [p.id, p]));
    for (const p of changes.payments!) payments.set(p.id, p);
    const payment = changes.payments!.find(p => !p.reversed)!;
    const summary = financeSummary({
      ...data, movements: updates.size ? data.movements.map(m => updates.get(m.id) ?? m) : data.movements,
      payments: [...payments.values()],
    }, period);
    const account = summary.accounts.find(a => a.id === accountId)!;
    const ids = new Set(items.map(m => m.id));
    const held = summary.allItems.reduce((sum, m) => ids.has(m.id) ? sum + cents(m.reservedRemaining) : sum, 0n);
    return { account, reserved: decimal(held), available: summary[account.currency].available,
      reflected: !!payment.reflected || !!account.at && payment.at <= account.at };
  } catch { return; }
}

export function PaymentForm({ editor, workspace, form, initialAmount, initialAccount, back }: {
  editor: PaymentEditor; workspace: Workspace; form: DialogBody;
  initialAmount?: string; initialAccount?: string; back?: () => void;
}) {
  const { items } = editor;
  const payment = editor.payment ?? editor.corrections?.[0];
  const rent = editor.rent ? rentPlan(items, editor.corrections ?? (payment ? [payment] : [])) : undefined;
  const { data } = workspace;
  const first = items[0];
  const currency = first.currency;
  const income = first.kind === 'income' || first.kind === 'refund';
  const single = items.length === 1;
  const allowPesos = currency === 'USD' && single && first.kind === 'statement';
  const accounts = data.accounts.filter(a => !a.archived && (a.currency === currency || allowPesos));
  const [selected, setSelected] = useState(() => {
    const preferred = initialAccount || payment?.accountId || first.reserveAccountId || first.accountId ||
      (income ? data.settings[0]?.incomeAccountId : data.settings[0]?.expenseAccountId);
    if (preferred && accounts.some(a => a.id === preferred)) return preferred;
    return suggestedAccount(data, accounts.filter(a => a.currency === currency)) || suggestedAccount(data, accounts);
  });
  const account = accounts.find(a => a.id === selected);
  const cross = account && account.currency !== currency;
  const [parts, setParts] = useState<Part[]>(() => rent ? [{
    amount: initialAmount || rent.suggested.replace('.', ','), final: '',
    choice: payment && rent.previous < rent.known ? 'partial' : 'full',
  }] : items.map(it => ({
    amount: initialAmount || (payment?.amount ?? (it.amount === null && cents(it.reservedRemaining) > 0n
      ? it.reservedRemaining : it.remaining ?? it.reference ?? '')).replace('.', ','),
    choice: '', final: it.reference?.replace('.', ',') ?? '',
  })));
  const [at, setAt] = useState(() => localTime(payment?.at));
  const [useNow, setUseNow] = useState(!payment);
  const [debit, setDebit] = useState(payment?.debit?.replace('.', ',') ?? '');
  const [reflected, setReflected] = useState(!!payment?.reflected);
  const hasBalance = data.balances.some(b => b.accountId === selected);
  if (!accounts.length) return <div className={styles.stack}>
    <p>Agregá una cuenta en {currency}{allowPesos && ' o ARS'} para registrar esta operación.</p>
    <button className="button primary" onClick={() => workspace.open({ type: 'account' })}>Agregar cuenta</button>
    {back && <button className="text-button" onClick={back}>Volver al gasto</button>}
  </div>;

  function update(index: number, patch: Partial<Part>) {
    setParts(parts.map((part, i) => i === index ? { ...part, ...patch } : part));
  }
  let allocation: ReturnType<typeof rentDistribution> | undefined;
  let issue: string | undefined;
  if (rent) {
    try {
      allocation = rentDistribution(rent, entered(parts[0].amount), parts[0].choice === 'partial', entered(parts[0].final));
    } catch (error) { if (error instanceof Error) issue = error.message; }
  }
  function build(fields: FormData, makeId = id): FinanceChanges {
    const common = { accountId: field(fields, 'account'), at: readTime(fields, payment?.at),
      method: written(fields, 'method'), instrumentId: written(fields,'instrumentId'), reflected: fields.has('reflected') };
    if (rent) {
      if (!allocation) throw new Error(issue ?? 'Revisá el monto del alquiler.');
      return rentChanges(data, rent, allocation, common, makeId);
    }
    const groupId = payment?.groupId ?? (!single ? makeId() : undefined);
    const movements: Movement[] = [];
    const payments: Payment[] = payment ? [{ ...payment, reversed: true }] : [];
    if (cross && cents(readAmount(fields, 'debit')) <= 0n) throw new Error('Indicá el débito real en pesos.');
    items.forEach((it, i) => {
      const original = data.movements.find(m => m.id === it.id)!;
      const changed = settlement(it, original, parts[i], payment);
      if (changed) movements.push(changed);
      payments.push({ ...common, id: makeId(), groupId, movementId: it.id, debit: optionalAmount(fields, 'debit'),
        amount: readAmount(fields, 'amount' + i) });
    });
    return movements.length ? { payments, movements } : { payments };
  }

  const draft = new FormData();
  draft.set('account', selected);
  draft.set('at', at);
  if (useNow) draft.set('useNow', '1');
  draft.set('amount0', parts[0].amount);
  if (reflected && hasBalance) draft.set('reflected', 'on');
  if (cross) draft.set('debit', debit);
  const after = (single || rent) && (!cross || debit) ? preview(workspace, items, draft, build) : undefined;
  const { difference, partial } = rent ? { difference: allocation?.difference ?? null, partial: parts[0].choice === 'partial' }
    : paymentDetails(first, parts[0], payment);
  const delta = difference && (single || rent) && !payment ? money(decimal(difference < 0n ? -difference : difference), currency) : null;
  const current = workspace.summary[currency].available;
  const returned = !income && difference !== null && difference < 0n && after?.available && !cross && current &&
    cents(after.available) - cents(current) === -difference;
  const message = delta ? (income ? 'Cobraste ' : 'Pagaste ') + delta + (difference! < 0n ? ' menos' : ' más') +
    ' de lo previsto.' + (returned ? ' Esa diferencia vuelve a estar disponible.' : '') : undefined;
  const date = at.slice(0, 10);

  return form(build, <>
    {useNow && <input type="hidden" name="useNow" value="1" />}
    {back && <div><button type="button" className="text-button" onClick={back}>← Volver al gasto</button>
      <small>Vas a registrar el pago de esta reserva. Se conservan los datos del compromiso sin crear otro gasto.</small></div>}
    {rent ? <div className={styles.stack}>
      <div><strong>{workspace.rentals.byItem.get(first.id)?.label ?? 'Alquiler'} · {periodLabel(first.period)}</strong>
        {single && <small>{first.label}</small>}
        <small>{rent.missing ? 'Falta confirmar el total' :
          (items.some(it => it.certainty !== 'confirmed') ? 'Estimación pendiente' : 'Pendiente antes de este pago') +
          ' · ' + money(decimal(rent.known), currency)}</small>
        {items.some(it => cents(it.reservedRemaining) > 0n) && <small>Dinero reservado · {money(decimal(
          items.reduce((sum, item) => sum + cents(item.reservedRemaining), 0n)), currency)}</small>}
      </div>
      <label>¿Cuánto terminaste pagando?
        <input name="amount0" inputMode="decimal" required maxLength={26} placeholder="0,00"
          value={parts[0].amount} onChange={e => update(0, { amount: e.target.value })} />
      </label>
      <label>Tipo de pago
        <select name="total0" value={parts[0].choice} onChange={e => update(0, { choice: e.target.value })}>
          <option value="full">Pago total · queda saldado</option>
          <option value="partial">Pago parcial · queda un resto pendiente</option>
        </select>
      </label>
      {partial && rent.missing === 1 && <label>Total a pagar antes de este pago
        <input name="final0" inputMode="decimal" required maxLength={26} placeholder="0,00"
          value={parts[0].final} onChange={e => update(0, { final: e.target.value })} />
      </label>}
      {issue && <small>{issue}</small>}
      {partial && allocation && <small>Quedan pendientes {money(decimal(allocation.pending), currency)}</small>}
      {!single && <details className={styles.extra}>
        <summary>Distribución del pago · {items.length} conceptos</summary>
        <small>El pago se reparte en proporción a los importes pendientes. Si falta un solo importe, se calcula por diferencia.</small>
        {rent.lines.map(({ item, owed }, i) => <div key={item.id} className={styles.line}>
          <span>{item.label}<small>{owed === null ? 'Por confirmar' : 'Previsto · ' + money(decimal(owed), currency)}</small></span>
          {allocation && <strong>{money(decimal(allocation.amounts[i]), currency)}</strong>}
        </div>)}
      </details>}
    </div> : items.map((it, i) => {
      const part = parts[i];
      const details = paymentDetails(it, part, payment);
      return <div key={it.id} className={styles.stack}>
        <div>
          <strong>{it.label} · {currency}</strong>
          <small>{categoryName(data, it.categoryId)}{it.installment && ' · Cuota ' + it.installment + '/' + it.total}</small>
          {cents(it.reservedRemaining) > 0n && <div className={styles.line}>Dinero reservado<strong>{money(it.reservedRemaining, currency)}</strong></div>}
          {it.amount === null ? <small>Importe por confirmar</small> :
            it.amount !== it.reservedRemaining && <small>{it.certainty === 'estimated' ? 'Estimado' : 'Total'} {money(it.amount, currency)}{details.paid > 0n && ' · Ya registrado ' + money(decimal(details.paid), currency)}</small>}
        </div>
        <label>{income ? '¿Cuánto recibiste?' : '¿Cuánto terminaste pagando?'}
          <input name={'amount' + i} inputMode="decimal" required maxLength={26} placeholder="0,00"
            value={part.amount} onChange={e => update(i, { amount: e.target.value })} />
        </label>
        <label>{income ? 'Tipo de cobro' : 'Tipo de pago'}
          <select name={'total' + i} value={details.partial ? 'partial' : 'full'} onChange={e => update(i, { choice: e.target.value })}>
            <option value="full">{income ? 'Cobro total' : 'Pago total'} · queda saldado</option>
            <option value="partial">{income ? 'Cobro parcial' : 'Pago parcial'} · queda un resto pendiente</option>
          </select>
        </label>
        {details.partial && it.amount === null && <label>Importe total confirmado
          <input name={'final' + i} inputMode="decimal" required maxLength={26} placeholder="0,00"
            value={part.final} onChange={e => update(i, { final: e.target.value })} />
        </label>}
        {details.amount !== null && details.total !== null && details.partial && <small>
          {details.total > details.amount + details.paid ? 'Quedan pendientes ' + money(decimal(details.total - details.amount - details.paid), currency) :
            'Revisá el importe o elegí la opción total.'}
        </small>}
        {!!details.difference && it.certainty === 'confirmed' && <small>Al confirmar, el total se actualiza a {money(decimal(details.total!), currency)}.</small>}
      </div>;
    })}
    <SourcePicker workspace={workspace} accounts={accounts} name="account" label="Cuenta" required empty="Elegí una cuenta"
      value={selected} instrumentId={payment?.instrumentId} onChange={id=>{setSelected(id);setReflected(false);setDebit('');}} spending={!income}/>
    {cross && <label>Débito real en ARS<input name="debit" inputMode="decimal" required maxLength={26} value={debit} onChange={e => setDebit(e.target.value)} /></label>}
    <details className={styles.extra}>
      <summary>{date === workspace.summary.today ? 'Hoy' : dateLabel(date)} · Cambiar fecha y medio de {income ? 'cobro' : 'pago'}</summary>
      <div className="field-row">
        <label>Fecha y hora de Argentina
          <input name="at" type="datetime-local" required max={localTime()} value={at} onChange={e => { setAt(e.target.value); setUseNow(false); }} />
        </label>
        <label>{income ? 'Medio de cobro' : 'Medio de pago'} (opcional)<input name="method" maxLength={160} defaultValue={payment?.method ?? first.method} /></label>
      </div>
    </details>
    {hasBalance && <Check name="reflected" checked={reflected} onChange={setReflected}>Ya está reflejado en el saldo que registré</Check>}
    {after && <div role="status" className={styles.note}>
      {message && <strong>{message}</strong>}
      {after.reflected && <p>El saldo ya incluye esta operación.</p>}
      <div className={styles.line}>Saldo de la cuenta<strong>{after.account.amount === null ? 'Sin saldo inicial' : money(after.account.amount, after.account.currency)}</strong></div>
      {items.some(it => cents(it.reservedRemaining) > 0n) && <div className={styles.line}>Reserva pendiente<strong>{money(after.reserved, currency)}</strong></div>}
      {after.available !== null && <div className={styles.line}>Disponible estimado<strong>{money(after.available, after.account.currency)}</strong></div>}
      {partial && first.certainty === 'estimated' && income && <small>El total estimado queda confirmado.</small>}
    </div>}
    <small>Solo se registra en Salarivo. Las operaciones anteriores al último saldo ya están incluidas.</small>
  </>, payment ? 'Corregir registro' : income ? 'Registrar cobro' : 'Registrar pago', message);
}
