import { useState, type ReactNode } from 'react';
import {
  cents, installmentPlan, suggestCategory,
  type Currency, type FinanceChanges, type Loan, type Movement, type MovementKind, type Payment,
} from '@salarivo/finance';
import { dateLabel, money, periodLabel, settlementTypeLabel, timestampLabel } from './format';
import { normalizeReviewValue } from './document-evidence';
import { MoneyValue } from './privacy-mode';
import {
  Amount, CategoryOptions, Check, CurrencyField, DateTime, Notes, categoryName,
  field, id, kinds, numeric, optionalAmount, readAmount, readTime, unclassified, written, type Editor, type Workspace,
} from './finance-controls';
import styles from './finance.module.css';

type Entry = Extract<Editor, { type: 'entry' }>;
type PaymentEditor = Extract<Editor, { type: 'payment' }>;
export type DialogBody = (build: (form: FormData) => FinanceChanges, fields: ReactNode, label?: string) => ReactNode;

export function EntryForm({ editor, workspace, form }: { editor: Entry; workspace: Workspace; form: DialogBody }) {
  const { data, period, summary } = workspace;
  const { item, kind: initial } = editor;
  const [kind, setKind] = useState<MovementKind>(initial);
  const [description, describe] = useState(item?.label ?? '');
  const [receiptId, setReceiptId] = useState(item?.documentId ?? '');
  const receipt = data.receipts.find(r => r.documentId === receiptId);
  const loan = data.loans.find(l => l.id === (editor.loanId ?? item?.loanId));
  const [currency, setCurrency] = useState<Currency>(item?.currency ?? loan?.currency ?? editor.currency ?? 'ARS');
  const [month, setMonth] = useState(item?.period ?? period);
  const [certainty, setCertainty] = useState<Movement['certainty']>(item?.certainty ?? (loan || kind === 'statement' ? 'estimated' : 'confirmed'));
  const [amount, setAmount] = useState(item?.amount?.replace('.', ',') ?? '');
  const [categoryId, setCategory] = useState(item?.categoryId ?? '');
  const [splits, setSplits] = useState(item?.splits ?? []);
  const [cardId, setCardId] = useState(item?.cardId ?? editor.cardId ?? data.cards.find(c => !c.archived)?.id ?? '');
  const [createRule, setCreateRule] = useState(false);
  const [classified, setClassified] = useState(!!item);
  const incoming = kind === 'income';
  const simple = incoming || kind === 'expense';
  const inCard = ['purchase', 'installment', 'refund', 'adjustment', 'statement', 'control'].includes(kind);
  const card = data.cards.find(c => c.id === cardId);
  const accounts = data.accounts.filter(a => a.currency === currency && !a.archived);
  const [paid, setPaid] = useState(!item && !incoming && period === summary.currentPeriod && accounts.length > 0);
  const immediate = !item && simple && certainty === 'confirmed' && accounts.length > 0;
  const hasPayments = data.payments.some(p => p.movementId === item?.id && !p.reversed);
  const suggestion = !classified && !incoming ? suggestCategory(data, description) : undefined;
  const selectedCategory = categoryId || suggestion;
  const candidates = data.receipts.filter(r => r.currency === currency && !data.movements.some(m =>
    m.documentId === r.documentId && !m.cancelled && m.id !== item?.id));
  const pendingIncome = data.movements.filter(m => !m.cancelled && m.kind === 'income' && m.period === month && m.currency === currency && !m.documentId);
  const budgets = data.budgets.filter(b => !b.archived && b.period === month && b.currency === currency
    && (!b.cardId || inCard && b.cardId === cardId) && (!b.categoryId || (!splits.length && b.categoryId === selectedCategory)));
  const selectable = ['expense', 'purchase', 'adjustment', 'refund', 'installment'].includes(kind);
  const paymentControl = kind === 'control' && item?.method === 'payment';
  const [paymentId, setPaymentId] = useState(item?.paymentId ?? '');
  const paymentOptions = paymentControl ? data.payments.filter(p => !p.reversed
    && normalizeReviewValue('settlement.netAmount', p.amount) === normalizeReviewValue('settlement.netAmount', amount)
    && data.movements.some(m => m.kind === 'statement' && p.movementId === m.id && m.cardId === cardId && m.currency === currency)
    && !data.movements.some(m => m.id !== item.id && m.paymentId === p.id)) : [];

  function build(fields: FormData): FinanceChanges {
    const changes: FinanceChanges = {};
    const result: Movement = {
      ...item, id: item?.id ?? id(), kind, currency, label: field(fields, 'label'), period: month,
      amount: certainty === 'unknown' ? null : readAmount(fields),
      certainty, reference: certainty === 'unknown' ? optionalAmount(fields, 'reference') : item?.reference,
      date: written(fields, 'date'), due: written(fields, 'due'), dueMonth: written(fields, 'dueMonth'),
      categoryId: splits.length ? undefined : selectedCategory || undefined,
      splits: splits.length ? splits.map((_, i) => ({ categoryId: field(fields, 'splitCat' + i), amount: readAmount(fields, 'splitAmt' + i) })) : undefined,
      merchant: written(fields, 'merchant'), group: written(fields, 'group'), method: written(fields, 'method'),
      notes: written(fields, 'notes'), recurring: fields.has('recurring'), excluded: fields.has('excluded'),
      source: item?.source ?? (receiptId ? 'receipt' : 'manual'), documentId: receiptId || undefined,
      referenceDate: written(fields, 'referenceDate'), reconciled: fields.has('reconciled'),
    };
    if (result.splits && (!result.amount || result.splits.length < 2 || result.splits.reduce((sum, v) => sum + cents(v.amount), 0n) !== cents(result.amount))) {
      throw new Error('La suma de las partes debe coincidir con el importe. Usá al menos dos categorías.');
    }
    if (!result.label) throw new Error('Ingresá una descripción.');
    if (item && !hasPayments) result.cancelled = fields.has('cancelled');
    if (paymentControl) {
      result.method = 'payment';
      result.excluded = true;
      result.paymentId = !result.cancelled && paymentId ? paymentId : undefined;
      result.reconciled = !!result.paymentId;
    }
    if (inCard) {
      result.cardId = cardId;
      if (selectable) result.unbilled = fields.has('unbilled');
      result.holder = written(fields, 'holder');
      if (kind === 'statement' || kind === 'control') {
        result.close = written(fields, 'close');
        result.observed = optionalAmount(fields, 'observed');
        result.billed = optionalAmount(fields, 'billed');
      }
      if (kind === 'installment') {
        result.installment = numeric(fields, 'installment');
        result.total = numeric(fields, 'total');
        if (result.installment > result.total) throw new Error('La cuota actual supera el total.');
        result.originalAmount = optionalAmount(fields, 'original');
      }
    }
    if (loan) result.loanId = loan.id;
    if (kind === 'payoff' && loan) {
      const payoffStatus = field(fields, 'payoffStatus') as Loan['payoffStatus'];
      result.excluded = payoffStatus === 'discarded';
      changes.loans = [{ ...loan, payoffStatus: result.cancelled ? 'discarded' : payoffStatus }];
    }
    if (selectable) {
      result.outsideBudget = field(fields, 'budget') === 'outside';
      result.budgetId = result.outsideBudget ? undefined : written(fields, 'budget');
    }
    if (createRule && selectedCategory && !splits.length) {
      changes.rules = [{ id: id(), pattern: field(fields, 'pattern'), categoryId: selectedCategory }];
    }
    changes.movements = !item && kind === 'installment' ? installmentPlan(result, id) : [result];
    if (immediate && paid && result.amount) {
      changes.payments = [{ id: id(), movementId: result.id, accountId: field(fields, 'account'), at: readTime(fields),
        amount: result.amount, reflected: fields.has('reflected') }];
    }
    return changes;
  }

  return form(build, <>
    {inCard && !item && <label>Operación<select name="kind" value={kind} onChange={e => setKind(e.target.value as MovementKind)}>
      {(['purchase', 'installment', 'refund', 'adjustment', 'statement', 'control'] as const).map(k => <option key={k} value={k}>{kinds[k]}</option>)}
    </select></label>}
    {inCard && <div className="field-row">
      <label>Tarjeta<select required name="card" value={cardId} disabled={hasPayments || !!item?.planId || !!paymentId} onChange={e => setCardId(e.target.value)}><option value="">Elegí una tarjeta</option>
        {data.cards.filter(c => !c.archived || c.id === cardId).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select></label>
      <label>Titular o adicional<input name="holder" maxLength={160} defaultValue={item?.holder} list="card-holders" />
        <datalist id="card-holders">{[card?.holder, ...(card?.additional ?? [])].filter(Boolean).map((h, i) => <option key={i} value={h} />)}</datalist>
      </label>
    </div>}
    <label>Descripción<input required maxLength={160} name="label" value={description} onChange={e => describe(e.target.value)} /></label>
    <div className="field-row">
      {certainty === 'unknown' ? <Amount label="Referencia opcional" name="reference" optional value={item?.reference} /> :
        <label>{kind === 'statement' ? 'Total a pagar' : kind === 'installment' ? 'Importe de esta cuota' : 'Importe'}
          <input name="amount" inputMode="decimal" required readOnly={!!paymentId} maxLength={26} placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} />
        </label>}
      <CurrencyField value={currency} onChange={value => { setCurrency(value); setReceiptId(''); }} locked={!!loan || hasPayments || !!item?.planId || !!paymentId} />
    </div>
    {incoming && <>
      <label>Recibo de sueldo<select name="receipt" value={receiptId} onChange={e => setReceiptId(e.target.value)}>
        <option value="">Sin vincular por ahora</option>
        {candidates.map(r => <option key={r.documentId} value={r.documentId}>{periodLabel(r.period)} · {settlementTypeLabel(r.type)} · {money(r.net, r.currency)}</option>)}
      </select></label>
      {receipt && <div className={styles.note}>Bruto <MoneyValue value={receipt.gross} currency={currency} /> · Neto <MoneyValue value={receipt.net} currency={currency} />
        {receipt.date && <> · {dateLabel(receipt.date)}</>}
        {receipt.net && <div><button type="button" className="text-button" onClick={() => { setCertainty('confirmed'); setAmount(receipt.net!.replace('.', ',')); }}>Usar neto del recibo</button></div>}
      </div>}
      {!item && !!pendingIncome.length && <p className="message warning">Ya registraste ingresos sin recibo en este período. Si el cobro es el mismo, cerrá este formulario y vinculá el recibo desde el ingreso existente.</p>}
    </>}
    {kind === 'installment' && <>
      <div className="field-row">
        <label>Cuota actual<input name="installment" type="number" min={1} max={240} required defaultValue={item?.installment ?? 1} readOnly={!!item} /></label>
        <label>Total de cuotas<input name="total" type="number" min={1} max={240} required defaultValue={item?.total} readOnly={!!item} /></label>
      </div>
      <Amount label="Total original si lo conocés" name="original" value={item?.originalAmount} optional />
      <p className={styles.hint}>{item ? 'Esta edición modifica solo una cuota.' : 'Se estiman las siguientes cuotas con el mismo valor. Podés corregirlas en cada ciclo.'}</p>
    </>}
    <div className="field-row">
      <label>Certeza del importe<select name="certainty" value={certainty} disabled={hasPayments || !!paymentId} onChange={e => setCertainty(e.target.value as Movement['certainty'])}>
        <option value="confirmed">Confirmado</option><option value="estimated">Estimado</option><option value="unknown">Desconocido</option>
      </select></label>
      <label>Período financiero<input required type="month" name="period" value={month} onChange={e => setMonth(e.target.value)} /></label>
    </div>
    {paymentControl && <label>Pago vinculado<select name="payment" value={paymentId} onChange={e => {
      setPaymentId(e.target.value); if (e.target.value) setCertainty('confirmed');
    }}>
      <option value="">Pendiente de conciliación</option>
      {paymentOptions.map(p => <option key={p.id} value={p.id}>{timestampLabel(p.at)} · {data.accounts.find(a => a.id === p.accountId)?.label} · {money(p.amount, currency)}</option>)}
    </select><small>Solo pagos de resumen con la misma tarjeta, moneda e importe. El vínculo no registra una segunda salida de dinero.</small></label>}
    {!paymentControl && (kind === 'statement' || kind === 'control') && <>
      <div className="field-row">
        <Amount label="Consumos observados" name="observed" optional value={item?.observed} />
        <Amount label="Total liquidado" name="billed" optional value={item?.billed} />
      </div>
      <label>Cierre<input name="close" type="date" defaultValue={item?.close} /></label>
      <p className={styles.note}>{kind === 'statement' ? 'Las compras y cuotas de esta tarjeta, moneda y período ya quedan incluidas en el total a pagar.' : 'El total de control se conserva para comparar. No genera deuda ni movimientos.'}</p>
    </>}
    {inCard && selectable && <Check name="unbilled" checked={item?.unbilled}>Todavía no incluido en el total de la tarjeta. Proyectar aparte.</Check>}
    {kind === 'payoff' && <label>Decisión<select name="payoffStatus" defaultValue={loan?.payoffStatus ?? 'planned'}>
      <option value="planned">Prevista</option><option value="requested">Solicitada al banco</option><option value="quoted">Cotización recibida</option>
      {!hasPayments && <option value="discarded">Descartar y volver al cronograma</option>}
    </select></label>}
    {immediate ? <>
      <Check name="paid" checked={paid} onChange={setPaid}>{incoming ? 'Ya lo cobré' : 'Ya lo pagué'}</Check>
      {paid && <PaymentFields workspace={workspace} currency={currency} />}
    </> : !accounts.length && simple && !item && <p className={styles.hint}>El movimiento se guardará pendiente. Para registrar el pago, agregá una cuenta.</p>}
    {!splits.length && <>
      <label>Categoría<select name="category" value={selectedCategory ?? ''} onChange={e => { setCategory(e.target.value); setClassified(true); }}>
        <option value="">{unclassified}</option><CategoryOptions data={data} selected={selectedCategory} />
      </select></label>
      {suggestion && <small>Según una regla tuya. Podés cambiarla solo para este movimiento.</small>}
      {selectedCategory && !incoming && <>
        <Check name="rule" checked={createRule} onChange={setCreateRule}>Crear una regla para futuros movimientos</Check>
        {createRule && <label>Cuando la descripción contenga<input name="pattern" maxLength={160} required defaultValue={description} /></label>}
      </>}
    </>}
    {splits.map((split, i) => <div className="field-row" key={i}>
      <label>Categoría {i + 1}<select name={'splitCat' + i} required defaultValue={split.categoryId}>
        <option value="">Elegir</option><CategoryOptions data={data} selected={split.categoryId} />
      </select></label><Amount name={'splitAmt' + i} value={split.amount} />
    </div>)}
    {selectable && data.categories.length > 1 && certainty !== 'unknown' && <div className={styles.actions}>
      {splits.length < 10 && <button type="button" className="text-button" onClick={() => setSplits([
        ...(splits.length ? splits : [{ categoryId: selectedCategory ?? '', amount: '' }]), { categoryId: '', amount: '' },
      ])}>{splits.length ? 'Agregar otra parte' : 'Dividir por categorías'}</button>}
      {splits.length > 0 && <button type="button" className="text-button" onClick={() => setSplits([])}>Quitar división</button>}
    </div>}
    <div className="field-row">
      <label>{incoming ? 'Fecha de referencia' : 'Fecha de operación'}<input type="date" name="date" defaultValue={item ? item.date : simple || kind === 'purchase' ? summary.today : ''} /></label>
      <label>Vencimiento<input type="date" name="due" defaultValue={item?.due} /></label>
    </div>
    <details className={styles.extra}>
      <summary>Más datos y proyección</summary>
      <div className="stack-form">
        <div className="field-row">
          <label>Comercio<input name="merchant" maxLength={160} defaultValue={item?.merchant} /></label>
          {!paymentControl && <label>Medio de pago<input name="method" maxLength={160} defaultValue={item?.method} /></label>}
          <label>Grupo<input name="group" maxLength={160} defaultValue={item?.group} /></label>
          <label>Mes de vencimiento<input type="month" name="dueMonth" defaultValue={item?.dueMonth} /></label>
        </div>
        <label>Última referencia<input type="date" name="referenceDate" defaultValue={item?.referenceDate} /></label>
        {selectable && <label>Presupuesto<select name="budget" defaultValue={item?.outsideBudget ? 'outside' : item?.budgetId}>
          <option value="">Según tarjeta y categoría</option><option value="outside">Fuera del presupuesto</option>
          {budgets.map(b => <option value={b.id} key={b.id}>{b.label}</option>)}
        </select></label>}
        {simple && <Check name="recurring" checked={item?.recurring}>Proponer al crear el mes siguiente</Check>}
        {kind !== 'payoff' && !paymentControl && <Check name="excluded" checked={item?.excluded}>Excluir de la proyección</Check>}
        {!paymentControl && <Check name="reconciled" checked={item?.reconciled}>Datos conciliados con el comprobante</Check>}
        <Notes value={item?.notes} />
      </div>
    </details>
    {item && !hasPayments && <Check name="cancelled" checked={item.cancelled}>Anular este movimiento y conservar su historial</Check>}
    {hasPayments && <p className={styles.hint}>Para anularlo, primero revertí los pagos asociados.</p>}
  </>);
}

function PaymentFields({ workspace, currency, payment, allowPesos = false }: {
  workspace: Workspace; currency: Currency; payment?: Payment; allowPesos?: boolean;
}) {
  const accounts = workspace.data.accounts.filter(a => !a.archived && (a.currency === currency || allowPesos));
  const [selected, setSelected] = useState(payment?.accountId ?? accounts.find(a => a.currency === currency)?.id ?? accounts[0]?.id);
  const account = accounts.find(a => a.id === selected);
  return <div className={styles.note}>
    <label>Cuenta<select name="account" required value={selected || ''} onChange={e => setSelected(e.target.value)}>
      <option value="">Elegí una cuenta</option>{accounts.map(a => <option value={a.id} key={a.id}>{a.label} · {a.currency}</option>)}
    </select></label>
    {account && account.currency !== currency && <Amount name="debit" label="Débito real en ARS" value={payment?.debit} />}
    <DateTime value={payment?.at} />
    {workspace.data.balances.some(b => b.accountId === selected) && <Check name="reflected" checked={payment?.reflected}>Ya está reflejado en el saldo que registré</Check>}
    <small>Solo se registra en Salarivo. Los pagos anteriores al corte de saldo no se vuelven a aplicar.</small>
  </div>;
}

export function PaymentForm({ editor, workspace, form }: { editor: PaymentEditor; workspace: Workspace; form: DialogBody }) {
  const { items, payment } = editor;
  const first = items[0];
  const currency = first.currency;
  const income = first.kind === 'income';
  const allowPesos = currency === 'USD' && items.length === 1 && first.kind === 'statement';
  if (!workspace.data.accounts.some(a => !a.archived && (a.currency === currency || allowPesos))) return <p>Agregá una cuenta en {currency} desde Cuentas para registrar esta operación.</p>;

  function build(fields: FormData): FinanceChanges {
    const groupId = payment?.groupId ?? (items.length > 1 ? id() : undefined);
    const movements: Movement[] = [];
    const payments: Payment[] = payment ? [{ ...payment, reversed: true }] : [];
    const at = readTime(fields, payment?.at);
    items.forEach((it, i) => {
      const amount = readAmount(fields, 'amount' + i);
      if (it.certainty !== 'confirmed') {
        const original = workspace.data.movements.find(m => m.id === it.id)!;
        movements.push({ ...original, certainty: 'confirmed', amount: readAmount(fields, 'final' + i) });
      }
      payments.push({ id: id(), groupId, accountId: field(fields, 'account'), at, movementId: it.id,
        reflected: fields.has('reflected'), debit: optionalAmount(fields, 'debit'), amount });
    });
    return movements.length ? { payments, movements } : { payments };
  }
  return form(build, <>
    {items.map((it, i) => <div key={it.id} className={styles.stack}>
      <strong>{it.label} · {currency}</strong>
      {it.certainty !== 'confirmed' && <Amount label="Confirmá el importe definitivo total" name={'final' + i} value={it.amount ?? it.reference} />}
      <Amount label={income ? 'Importe acreditado' : 'Importe pagado'} name={'amount' + i} value={payment?.amount ?? it.remaining ?? it.reference} />
      <small>{categoryName(workspace.data, it.categoryId)} · Admite pagos parciales</small>
    </div>)}
    <PaymentFields workspace={workspace} currency={currency} payment={payment} allowPesos={allowPesos} />
  </>, payment ? 'Corregir registro' : income ? 'Registrar cobro' : 'Registrar pago');
}
