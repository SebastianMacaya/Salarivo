import { useMemo, useState } from 'react';
import {
  buenosAiresDate, cents, decimal, financeSummary, financialPeriod,
  type Account, type Balance, type FinanceChanges,
} from '@salarivo/finance';
import { buenosAiresDateTimeIso, money, periodLabel, timestampLabel } from './format';
import { MoneyValue } from './privacy-mode';
import {
  Amount, CategoryOptions, field, id, localTime, optionalAmount, readAmount, readTime,
  unclassified, written, type Editor, type Item, type Workspace,
} from './finance-controls';
import type { DialogBody } from './finance-entry';
import styles from './finance.module.css';

type Props = { workspace: Workspace; editor: Extract<Editor, { type: 'balance' }>; form: DialogBody };

export function BalanceForm({ workspace, editor, form }: Props) {
  const accounts = workspace.data.accounts.filter(a => !a.archived);
  const [selected, setSelected] = useState(editor.review?.accountId ?? editor.account?.id ?? accounts[0]?.id);
  const account = accounts.find(a => a.id === selected);
  if (!account) return <p>Agregá o reactivá una cuenta para ajustar el saldo.</p>;
  return <BalanceFields key={selected} workspace={workspace} account={account} review={editor.review} form={form} choose={
    <label>Cuenta<select name="account" required disabled={!!editor.review} value={selected} onChange={e => setSelected(e.target.value)}>
      {accounts.map(a => <option key={a.id} value={a.id}>{a.label} · {a.currency}</option>)}
    </select></label>
  } />;
}

function BalanceFields({ workspace: { data, summary, rentals }, account, review, form, choose }: Pick<Props, 'workspace' | 'form'> & {
  account: Account; review?: Balance; choose: React.ReactNode;
}) {
  const { currency } = account;
  const investing = account.type === 'investment';
  const current = summary.accounts.find(a => a.id === account.id)!;
  const [customDate, setDate] = useState('');
  const asOf = buenosAiresDateTimeIso(customDate);
  const previous = useMemo(() => asOf && customDate !== localTime()
    ? financeSummary(data, summary.currentPeriod, { asOf }).accounts.find(a => a.id === account.id)!
    : current, [data, summary.currentPeriod, account.id, current, asOf, customDate]);
  const [amount, setAmount] = useState<string>();
  const difference = review?.difference ?? (amount && previous.amount !== null ? decimal(cents(amount) - cents(previous.amount)) : undefined);
  const delta = difference ? cents(difference) : 0n;
  const incoming = delta > 0n;
  const value = incoming ? delta : -delta;
  const amountToLink = decimal(value);
  const options = !value || investing ? [] : summary.allItems.filter(m =>
    m.currency === currency && m.payable && m.included && (rentals.byItem.get(m.id)?.items.length ?? 1) === 1 &&
    (m.kind === 'income' || m.kind === 'refund') === incoming && m.remaining !== null &&
    (cents(m.remaining) === value || (m.certainty === 'confirmed' && cents(m.remaining) > value))
  ).sort((a, b) => Number(cents(b.remaining!) === value) - Number(cents(a.remaining!) === value));

  function build(f: FormData): FinanceChanges {
    const at = review?.at ?? (customDate ? readTime(f) : new Date().toISOString());
    const balance: Balance = review ? { ...review } : {
      id: id(), accountId: account.id, at, amount: readAmount(f, 'amount', !investing), difference,
    };
    if (!review && balance.amount !== amount) throw new Error('Revisá el saldo y volvé a confirmar la diferencia.');
    const changes: FinanceChanges = { balances: [balance] };
    if (!review && account.investment?.liquidity === 'immediate' && (!current.at || at > current.at)) {
      const withdrawable = optionalAmount(f, 'withdrawable');
      if (withdrawable && cents(withdrawable) > cents(balance.amount)) throw new Error('El monto para retirar supera el valor de la inversión.');
      if (withdrawable !== account.investment.withdrawable) {
        changes.accounts = [{ ...account, investment: { ...account.investment, withdrawable } }];
      }
    }
    if (!value) return changes;
    balance.treatment = field(f, 'treatment') as Balance['treatment'];
    if (balance.treatment === 'correction' || balance.treatment === 'review') return changes;
    if (balance.treatment === 'linked') {
      const selected = options.find(m => m.id === field(f, 'movement'));
      if (!selected) throw new Error('Elegí el movimiento que ya está incluido en este saldo.');
      balance.movementId = selected.id;
      // Persist the original record, never the derived fields in MovementView.
      if (selected.certainty !== 'confirmed') {
        const original = data.movements.find(m => m.id === selected.id)!;
        changes.movements = [{ ...original, certainty: 'confirmed' }];
      }
    } else {
      const date = buenosAiresDate(at);
      balance.movementId = id();
      changes.movements = [{
        id: balance.movementId, kind: incoming ? 'income' : 'expense', currency, date,
        period: financialPeriod(date, data.settings), certainty: 'confirmed', source: 'manual',
        amount: amountToLink, label: written(f, 'label') ?? (incoming ? 'Ingreso por ajuste' : 'Gasto por ajuste'),
        categoryId: written(f, 'category'), accountId: account.id,
      }];
    }
    balance.paymentId = id();
    changes.payments = [{
      id: balance.paymentId, accountId: account.id, movementId: balance.movementId,
      at, amount: amountToLink, reflected: true,
    }];
    return changes;
  }

  return form(build, <>
    {choose}
    {review ? <div className={styles.line}>Saldo del {timestampLabel(review.at)}<MoneyValue currency={currency} value={review.amount} /></div>
      : <>
        <div className={styles.line}>{investing ? 'Valor registrado' : 'Saldo registrado'}
          <strong>{previous.amount === null ? 'Sin saldo previo' : <MoneyValue value={previous.amount} currency={currency} />}</strong>
        </div>
        <label>{investing ? 'Valor actual' : 'Saldo real'} en {currency}
          <input required inputMode="decimal" name="amount" placeholder="0,00" maxLength={26} onChange={e => {
            try { setAmount(readAmount(new FormData(e.currentTarget.form!), 'amount', !investing)); }
            catch { setAmount(undefined); }
          }} />
        </label>
        {account.investment?.liquidity === 'immediate' && (!current.at || !asOf || asOf > current.at) &&
          <Amount label="Podés retirar ahora (vacío si es todo)" name="withdrawable" optional value={account.investment.withdrawable} />}
      </>}
    {difference !== undefined && <div className={styles.note} role="status">
      <div className={styles.line}>Diferencia<strong><MoneyValue value={difference} currency={currency} /></strong></div>
      {investing && <small>Actualizar el valor de tu inversión no registra ganancias ni pérdidas realizadas.</small>}
    </div>}
    {value > 0n && <Treatment key={difference + ':' + customDate} options={options} value={value}
      account={account} incoming={incoming} data={data} />}
    {!review && <>
      <details className={styles.extra}><summary>{customDate ? 'Fecha y hora del saldo' : 'Ahora · Cambiar fecha y hora'}</summary>
        <label>Fecha y hora de Argentina<input name="at" required type="datetime-local" max={localTime()}
          defaultValue={localTime()} onChange={e => setDate(e.target.value)} /></label>
        {asOf && current.at && asOf < current.at && <p className={styles.amber}>Ya hay un saldo más reciente. Este quedará en el historial.</p>}
      </details>
      <small>Se conserva el historial. Los movimientos hasta esa hora ya están incluidos en el saldo.</small>
    </>}
  </>);
}

function Treatment({ options, value, account, incoming, data }: {
  options: Item[]; value: bigint; account: Account; incoming: boolean; data: Workspace['data'];
}) {
  const [treatment, setTreatment] = useState<Balance['treatment']>('correction');
  const [selected, setSelected] = useState('');
  const linked = options.find(m => m.id === selected);
  const exact = options.find(m => cents(m.remaining!) === value);
  const currency = account.currency;
  return <>
    {exact && treatment !== 'linked' && <div className={styles.note}>
      <span>¿La diferencia corresponde a <strong>{exact.label}</strong> de {periodLabel(exact.period)}?</span>
      <button type="button" className="button secondary" onClick={() => { setSelected(exact.id); setTreatment('linked'); }}>
        Revisar coincidencia
      </button>
    </div>}
    <label>¿Qué querés hacer con la diferencia?
      <select name="treatment" value={treatment} onChange={e => setTreatment(e.target.value as Balance['treatment'])}>
        <option value="correction">{account.type === 'investment' ? 'Solo actualizar el valor' : 'Corregir solamente el saldo'}</option>
        {account.type !== 'investment' && <>
          {incoming ? <option value="income">Registrar como ingreso</option> : <option value="expense">Registrar como gasto</option>}
          {!!options.length && <option value="linked">Vincular con un pendiente</option>}
        </>}
        <option value="review">Revisar más tarde</option>
      </select>
    </label>
    {treatment === 'linked' && <>
      <label>Movimiento pendiente
        <select required name="movement" value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">Elegí el movimiento</option>
          {options.map(m => <option key={m.id} value={m.id}>{m.label} · {money(m.remaining, currency)} · {periodLabel(m.period)}</option>)}
        </select>
      </label>
      {linked && <p className={styles.note}>
        <strong>{linked.label} · {periodLabel(linked.period)} · {money(linked.remaining, currency)}</strong>
        {linked.certainty !== 'confirmed' && 'Al guardar confirmás el importe estimado. '}
        {incoming ? 'Cobro' : 'Pago'} ya reflejado en el saldo. {cents(linked.remaining!) === value
          ? 'El movimiento quedará saldado.' : 'Quedarán pendientes ' + money(decimal(cents(linked.remaining!) - value), currency) + '.'}
      </p>}
    </>}
    {(treatment === 'expense' || treatment === 'income') && <>
      <label>Descripción (opcional)<input name="label" maxLength={160} /></label>
      <label>Categoría<select name="category"><option value="">{unclassified}</option><CategoryOptions data={data} /></select></label>
      <small>El movimiento se registra como {incoming ? 'cobrado' : 'pagado'}. No vuelve a cambiar el saldo.</small>
    </>}
    {(treatment === 'review' || treatment === 'correction') && <small>
      Tus reservas siguen vigentes. {treatment === 'review' && 'Podés revisar la diferencia en el historial de saldos de esta cuenta.'}
    </small>}
  </>;
}
