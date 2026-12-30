import { SourcePicker } from './finance-source-picker';
import { paymentRows } from './finance-rent';
import { useState, type ReactNode } from 'react';
import {
  buenosAiresDate, cents, financialPeriod, isCreditCard, installmentPlan, suggestCategory,
  type Currency, type FinanceChanges, type Loan, type Movement, type MovementKind,
} from '@salarivo/finance';
import { dateLabel, money, periodLabel, settlementTypeLabel, timestampLabel } from './format';
import { normalizeReviewValue } from './document-evidence';
import { MoneyValue } from './privacy-mode';
import {
  Amount, CategoryOptions, Check, CurrencyField, Notes, localTime,
  field, id, kinds, numeric, optionalAmount, readAmount, readTime, unclassified, written, type Editor, type Workspace,
} from './finance-controls';
import { PaymentForm, suggestedAccount } from './finance-payment';
import styles from './finance.module.css';
import ui from './finance-entry.module.css';

type Entry = Extract<Editor, { type: 'entry' }>;
export type DialogBody = (build: (form: FormData) => FinanceChanges, fields: ReactNode, label?: string, message?: string) => ReactNode;
export const incomeSources = {
  salary: 'Sueldo', freelance: 'Trabajo freelance', third_party: 'Transferencia de un tercero', sale: 'Venta',
  yield: 'Rendimiento de inversión', interest: 'Intereses', refund: 'Reintegro de un gasto', loan: 'Desembolso de préstamo', other: 'Otro ingreso',
} as const;
type IncomeSource = keyof typeof incomeSources;

export function EntryForm({ editor, workspace, form }: { editor: Entry; workspace: Workspace; form: DialogBody }) {
  const { data, period, summary } = workspace;
  const { item, kind: initial } = editor;
  const [kind, setKind] = useState<MovementKind>(initial);
  const [description, describe] = useState(item?.label ?? '');
  const [receiptId, setReceiptId] = useState(item?.documentId ?? '');
  const receipt = data.receipts.find(r => r.documentId === receiptId);
  const loan = data.loans.find(l => l.id === (editor.loanId ?? item?.loanId));
  const usualId = initial==='income' ? data.settings[0]?.incomeAccountId : initial==='expense' ? data.settings[0]?.expenseAccountId : undefined;
  const usual = item ? undefined : data.accounts.find(a=>!a.archived && a.id===usualId);
  const preferred = data.accounts.find(a => a.id === editor.accountId);
  const targetPeriod = preferred || editor.pending ? summary.livePeriod : period;
  const defaultCurrency = data.accounts.some(a => a.currency === 'ARS' && !a.archived) ? 'ARS' : data.accounts.find(a => !a.archived)?.currency;
  const [currency, setCurrency] = useState<Currency>(item?.currency ?? loan?.currency ?? editor.currency ?? preferred?.currency ?? usual?.currency ?? defaultCurrency ?? 'ARS');
  const [fixedMonth, setFixedMonth] = useState(!!item || targetPeriod !== summary.livePeriod);
  const [at, setAt] = useState(() => localTime());
  const [useNow, setUseNow] = useState(true);
  const [reserveId, setReserveId] = useState('');
  const [incomeType, setIncomeType] = useState<IncomeSource>(item?.incomeType ?? (item?.documentId ? 'salary' : initial === 'refund' ? 'refund' : 'other'));
  const [month, setMonth] = useState(item?.period ?? targetPeriod);
  const [certainty, setCertainty] = useState<Movement['certainty']>(item?.certainty ?? (loan || kind === 'statement' ? 'estimated' : 'confirmed'));
  const [amount, setAmount] = useState(item?.amount?.replace('.', ',') ?? '');
  const [categoryId, setCategory] = useState(item?.categoryId ?? '');
  const [splits, setSplits] = useState(item?.splits ?? []);
  const cards = data.cards.filter(c => isCreditCard(c) && (c.id===editor.cardId || c.id===item?.cardId || !c.archived && (!c.status || c.status==='active')));
  const [cardId, setCardId] = useState(item?.cardId ?? editor.cardId ?? cards[0]?.id ?? '');
  const [createRule, setCreateRule] = useState(false);
  const [classified, setClassified] = useState(!!item);
  const incoming = initial === 'income' || initial === 'refund' && !!item && !item.cardId;
  const simple = incoming || kind === 'expense';
  const inCard = !simple && ['purchase', 'installment', 'refund', 'adjustment', 'statement', 'control'].includes(kind);
  const card = data.cards.find(c => c.id === cardId);
  const accounts = data.accounts.filter(a => a.currency === currency && (!a.archived || a.id === item?.accountId));
  const [accountId, setAccount] = useState(() => item ? item.accountId ?? '' : suggestedAccount(data, accounts, editor.accountId ?? usualId));
  const [paid, setPaid] = useState(!editor.pending && targetPeriod === summary.livePeriod);
  const immediate = !item && simple && paid && certainty === 'confirmed' && accounts.length > 0;
  const activeAccount = summary.accounts.find(a => a.id === accountId);
  const hasPayments = !!item?.housing?.settledExternally || data.payments.some(p => p.movementId === item?.id && !p.reversed);
  const suggestion = !classified && !incoming ? suggestCategory(data, description) : undefined;
  const selectedCategory = categoryId || suggestion;
  const usedReceipts = new Set(incoming ? data.movements.filter(m => m.documentId && !m.cancelled && m.id !== item?.id).map(m => m.documentId) : []);
  const candidates = incoming ? data.receipts.filter(r => r.currency === currency && !usedReceipts.has(r.documentId)) : [];
  const pendingIncome = incoming && data.movements.some(m => !m.cancelled && m.kind === 'income' && m.period === month && m.currency === currency && !m.documentId);
  const budgets = data.budgets.filter(b => !b.archived && b.period === month && b.currency === currency
    && (!b.cardId || inCard && b.cardId === cardId) && (!b.categoryId || (!splits.length && b.categoryId === selectedCategory)));
  const selectable = ['expense', 'purchase', 'adjustment', 'refund', 'installment'].includes(kind);
  const paymentControl = kind === 'control' && item?.method === 'payment';
  const hasBill = inCard && data.movements.some(m => m.kind === 'statement' && !m.cancelled && !m.excluded &&
    m.cardId === cardId && m.currency === currency && m.period === month);
  const [paymentId, setPaymentId] = useState(item?.paymentId ?? '');
  const paymentOptions = paymentControl ? data.payments.filter(p => !p.reversed
    && normalizeReviewValue('settlement.netAmount', p.amount) === normalizeReviewValue('settlement.netAmount', amount)
    && data.movements.some(m => m.kind === 'statement' && p.movementId === m.id && m.cardId === cardId && m.currency === currency)
    && !data.movements.some(m => m.id !== item.id && m.paymentId === p.id)) : [];

  const reservations = !item && kind === 'expense' ? paymentRows(summary.todayItems.filter(m => m.currency === currency &&
    !['purchase', 'installment'].includes(m.kind) && cents(m.reservedRemaining) > 0n), workspace.rentals) : [];
  const linked = reservations.find(m => m.id === reserveId);
  if (linked) return <PaymentForm workspace={workspace} form={form} editor={{ type: 'payment', items: workspace.rentals.byItem.get(linked.id)?.pending ?? [linked], rent:workspace.rentals.byItem.has(linked.id) }}
    initialAmount={amount} initialAccount={linked.reserveAccountId ?? accountId} back={() => setReserveId('')} />;

  function chooseCurrency(value: Currency) {
    setCurrency(value);
    setReceiptId('');
    setAccount(suggestedAccount(data, data.accounts.filter(a => !a.archived && a.currency === value),usualId));
  }
  function updatePeriod(date: string) {
    if (/^[1-9]\d{3}-\d\d-\d\d$/.test(date) && !fixedMonth) setMonth(financialPeriod(date, data.settings));
  }

  function build(fields: FormData): FinanceChanges {
    const changes: FinanceChanges = {};
    const newCategory = field(fields, 'newCategory');
    const createCategory = categoryId === 'new' && !splits.length;
    if (createCategory && !newCategory) throw new Error('Escribí el nombre de la categoría.');
    if (createCategory && data.categories.some(c => !c.archived && !c.parentId && !c.label.localeCompare(newCategory, 'es-AR', { sensitivity: 'base' }))) {
      throw new Error('Ya tenés esa categoría. Elegila en la lista.');
    }
    const category = createCategory ? id() : selectedCategory;
    if (createCategory) changes.categories = [{ id: category!, label: newCategory }];
    const tags = field(fields, 'tags').split(',').map(t => t.trim()).filter(Boolean);
    if (tags.length > 10 || tags.some(t => t.length > 40)) throw new Error('Usá hasta 10 etiquetas de 40 caracteres cada una.');
    const label = field(fields, 'label') || (incoming ? incomeSources[incomeType] :
      createCategory ? newCategory : data.categories.find(c => c.id === selectedCategory)?.label ?? kinds[kind]);
    const effective = immediate ? readTime(fields) : undefined;
    const date = effective ? buenosAiresDate(effective) : written(fields, 'date');
    const result: Movement = {
      ...item, id: item?.id ?? id(), kind, currency, label,
      period: effective && date && !fixedMonth ? financialPeriod(date, data.settings) : month,
      accountId: simple && !hasPayments && !item?.reservationOnly ? written(fields, 'account') : item?.accountId,
      incomeType: kind === 'income' ? incomeType as Movement['incomeType'] : undefined,
      tags: tags.length ? tags : undefined, voucher: written(fields, 'voucher'),
      amount: certainty === 'unknown' ? null : readAmount(fields),
      certainty, reference: certainty === 'unknown' ? optionalAmount(fields, 'reference') : item?.reference,
      date, due: written(fields, 'due'), dueMonth: written(fields, 'dueMonth'),
      categoryId: splits.length ? undefined : category || undefined,
      splits: splits.length ? splits.map((_, i) => ({ categoryId: field(fields, 'splitCat' + i), amount: readAmount(fields, 'splitAmt' + i) })) : undefined,
      merchant: written(fields, 'merchant'), group: written(fields, 'group'), method: written(fields, 'method'),
      notes: written(fields, 'notes'), recurring: fields.has('recurring'), excluded: fields.has('excluded'),
      source: item?.source ?? (receiptId ? 'receipt' : 'manual'), documentId: receiptId || undefined,
      referenceDate: written(fields, 'referenceDate'), reconciled: fields.has('reconciled'),
    };
    if (result.splits && (!result.amount || result.splits.length < 2 || result.splits.reduce((sum, v) => sum + cents(v.amount), 0n) !== cents(result.amount))) {
      throw new Error('La suma de las partes debe coincidir con el importe. Usá al menos dos categorías.');
    }
    if (result.amount !== null && cents(result.amount) === 0n && kind !== 'statement' && kind !== 'control') {
      throw new Error('Ingresá un importe mayor que cero.');
    }
    if (item?.reservationOnly && !result.amount) throw new Error('Indicá un importe para la reserva.');
    if (item?.reservationOnly && !item.released && result.amount && result.amount !== item.amount) result.reserved = result.amount;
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
    if (createRule && category && !splits.length && !incoming) {
      changes.rules = [{ id: id(), pattern: field(fields, 'pattern'), categoryId: category }];
    }
    changes.movements = !item && kind === 'installment' ? installmentPlan(result, id) : [result];
    if (effective && result.amount) {
      changes.payments = [{ id: id(), movementId: result.id, accountId: field(fields, 'account'), at: effective,
        amount: result.amount, method: result.method, instrumentId: written(fields,'instrumentId'), reflected: fields.has('reflected') }];
    }
    return changes;
  }

  const currencyField = <CurrencyField value={currency} onChange={chooseCurrency}
    locked={!!loan || hasPayments || !!item?.planId || !!paymentId || !!item?.reserved} />;
  const certaintyField = <label>Importe<select name="certainty" value={certainty}
    disabled={!!paymentId || hasPayments && item?.certainty === 'confirmed'}
    onChange={e => { setCertainty(e.target.value as Movement['certainty']); setPaid(false); }}>
    <option value="confirmed">Confirmado</option><option value="estimated">Estimado</option>
    {!hasPayments && !item?.reservationOnly && <option value="unknown">Por confirmar</option>}
  </select></label>;
  const periodField = <label>¿En qué mes lo querés incluir?<input required type="month" name="period" value={month}
    onChange={e => { setMonth(e.target.value); setFixedMonth(true); }} /></label>;
  const dateField = immediate ? <label>{incoming ? 'Fecha y hora del cobro' : 'Fecha y hora del pago'} (Argentina)
    <input type="datetime-local" required name="at" value={at} max={localTime()}
      onChange={e => { setUseNow(false); setAt(e.target.value); updatePeriod(e.target.value.slice(0,10)); }} /></label> :
    <label>{incoming ? 'Fecha de referencia' : 'Fecha de operación'}<input type="date" name="date"
      defaultValue={item ? item.date : simple || kind === 'purchase' ? summary.today : ''} /></label>;
  const dueField = <label>{incoming ? 'Fecha prevista de cobro' : 'Vencimiento'}
    <input type="date" name="due" defaultValue={item?.due} onChange={e => { if (simple && !immediate) updatePeriod(e.target.value); }} /></label>;
  return form(build, <>
    {immediate && useNow && <input type="hidden" name="useNow" value="1" />}
    {certainty === 'unknown' ? <Amount label={'Referencia opcional · ' + currency} name="reference" optional value={item?.reference} /> :
      <label className={ui.amount}>{kind === 'statement' ? 'Total a pagar' : kind === 'installment' ? 'Importe de esta cuota' : 'Importe'} · {currency}
        <input ref={el => { if (el) el.autofocus = true; }} name="amount" inputMode="decimal" required readOnly={!!paymentId}
          maxLength={26} placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} />
      </label>}
    {incoming && <label>¿De dónde viene?<select name="incomeType" value={incomeType} onChange={e => {
      const value = e.target.value as IncomeSource;
      setIncomeType(value); setKind(value === 'refund' ? 'refund' : 'income');
      if (value !== 'salary') setReceiptId('');
    }}>
      {Object.entries(incomeSources).map(([key, name]) => <option key={key} value={key}
        disabled={hasPayments && (key === 'refund') !== (initial === 'refund')}>{name}</option>)}
    </select>
      {(incomeType === 'loan' || incomeType === 'refund') && <small>Se suma al saldo cuando lo cobrás. Queda fuera de tus ganancias.</small>}
    </label>}
    <label>Descripción (opcional)<input maxLength={160} name="label" value={description} onChange={e => describe(e.target.value)} /></label>
    {!splits.length && <>
      <label>Categoría<select name="category" value={selectedCategory ?? ''} onChange={e => { setCategory(e.target.value); setClassified(true); }}>
        <option value="">{unclassified}</option><CategoryOptions data={data} selected={selectedCategory} />
        <option value="new">+ Crear categoría</option>
      </select></label>
      {categoryId === 'new' && <label>Nombre de la categoría<input name="newCategory" required maxLength={160} /></label>}
      {suggestion && <small>Según una regla tuya. Podés cambiarla solo para este movimiento.</small>}
    </>}
    {simple && !hasPayments && !item?.reservationOnly && <>
      {(!!accounts.length || !item && (data.accounts.some(a=>!a.archived) || !incoming && !!cards.length)) && <SourcePicker workspace={workspace} accounts={accounts}
        label={immediate ? incoming ? '¿En qué cuenta lo recibiste?' : '¿De dónde salió el dinero?' : 'Cuenta prevista (opcional)'}
        name="account" required={immediate} value={accountId} onChange={setAccount} empty={immediate ? 'Elegí una cuenta' : 'Sin elegir'}
        otherCurrency={item || loan ? [] : data.accounts.filter(a=>!a.archived && a.currency!==currency)}
        onSwitch={a=>{chooseCurrency(a.currency);setAccount(a.id);setAmount('');}}
        spending={immediate && !incoming} onCredit={!item && !incoming ? id=>{setCardId(id);setKind('purchase');} : undefined}/>}
      {!item && <div className={ui.status} role="group" aria-label={incoming ? 'Estado del ingreso' : 'Estado del gasto'}>
        <button type="button" disabled={!accounts.length} aria-pressed={immediate}
          onClick={() => { setPaid(true); setCertainty('confirmed'); updatePeriod(at.slice(0,10)); }}>{incoming ? 'Ya lo cobré' : 'Ya lo pagué'}</button>
        <button type="button" aria-pressed={!immediate && certainty === 'confirmed'}
          onClick={() => { setPaid(false); setCertainty('confirmed'); }}>{incoming ? 'Por cobrar' : 'Lo tengo que pagar'}</button>
        <button type="button" aria-pressed={certainty !== 'confirmed'}
          onClick={() => { setPaid(false); setCertainty('estimated'); }}>Es una estimación</button>
      </div>}
      {!item && !accounts.length && <small>Sin cuentas en {currency}. Se va a guardar pendiente hasta que agregues una cuenta.</small>}
      {incoming && !immediate && <small>Este ingreso todavía no se suma a tu saldo.</small>}
      {immediate && !activeAccount?.at && <small>Falta el saldo inicial de la cuenta para calcular el disponible.</small>}
      {immediate && incoming && activeAccount?.at && <Check key={accountId} name="reflected">Ya está reflejado en el saldo que registré</Check>}
    </>}
    {incoming && kind === 'income' && (receiptId || !!candidates.length && ['salary','other'].includes(incomeType)) && <>
      <label>Recibo de sueldo<select name="receipt" value={receiptId} onChange={e => { setReceiptId(e.target.value); if (e.target.value) setIncomeType('salary'); }}>
        <option value="">Sin vincular por ahora</option>
        {candidates.map(r => <option key={r.documentId} value={r.documentId}>{periodLabel(r.period)} · {settlementTypeLabel(r.type)} · {money(r.net, r.currency)}</option>)}
      </select></label>
      {receipt && <div className={styles.note}>Bruto <MoneyValue value={receipt.gross} currency={currency} /> · Neto <MoneyValue value={receipt.net} currency={currency} />
        {receipt.date && <> · {dateLabel(receipt.date)}</>}
        {receipt.net && <div><button type="button" className="text-button" onClick={() => { setCertainty('confirmed'); setAmount(receipt.net!.replace('.', ',')); }}>Usar neto del recibo</button></div>}
      </div>}
      {!item && incomeType === 'salary' && pendingIncome && <p className="message warning">Ya registraste ingresos sin recibo en este período. Si el cobro es el mismo, cerrá este formulario y vinculá el recibo desde el ingreso existente.</p>}
    </>}
    {inCard && !item && initial==='expense' && <div className={styles.line}><strong>Crédito · pagás con el resumen</strong>
      <button type="button" className="text-button" onClick={()=>setKind('expense')}>Usar saldo de cuenta</button></div>}
    {inCard && !item && initial !== 'expense' && <label>Operación<select name="kind" value={kind} onChange={e => setKind(e.target.value as MovementKind)}>
      {(['purchase', 'installment', 'refund', 'adjustment', 'statement', 'control'] as const).map(k => <option key={k} value={k}>{kinds[k]}</option>)}
    </select></label>}
    {inCard && <div className="field-row">
      <SourcePicker workspace={workspace} label="Tarjeta" name="card" required value={cardId} empty="Elegí una tarjeta" cards={cards}
        disabled={hasPayments || !!item?.planId || !!paymentId} onChange={setCardId}/>
      <label>Titular o adicional<input name="holder" maxLength={160} defaultValue={item?.holder ?? editor.holder} list="card-holders" />
        <datalist id="card-holders">{[card?.holder, ...(card?.additional ?? [])].filter(Boolean).map((h, i) => <option key={i} value={h} />)}</datalist>
      </label>
    </div>}
    {kind === 'installment' && <>
      <div className="field-row">
        <label>Cuota actual<input name="installment" type="number" min={1} max={240} required defaultValue={item?.installment ?? 1} readOnly={!!item} /></label>
        <label>Total de cuotas<input name="total" type="number" min={1} max={240} required defaultValue={item?.total} readOnly={!!item} /></label>
      </div>
      <Amount label="Total original si lo conocés" name="original" value={item?.originalAmount} optional />
      <p className={styles.hint}>{item ? 'Esta edición modifica solo una cuota.' : 'Se estiman las siguientes cuotas con el mismo valor. Podés corregirlas en cada ciclo.'}</p>
    </>}

    {inCard && <small>El saldo de tu cuenta cambia al registrar el pago del resumen.</small>}
    {(!simple || !!item) && <div className="field-row">{currencyField}{certaintyField}</div>}
    {(!simple || !!item) && periodField}
    {(!simple || !!item) && dateField}
    {!immediate && dueField}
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
    {inCard && selectable && <Check key={cardId + currency + month} name="unbilled" checked={item?.unbilled ?? (!item && hasBill)}>Todavía no incluido en el total de la tarjeta. Proyectar aparte.</Check>}
    {kind === 'payoff' && <label>Decisión<select name="payoffStatus" defaultValue={loan?.payoffStatus ?? 'planned'}>
      <option value="planned">Prevista</option><option value="requested">Solicitada al banco</option><option value="quoted">Cotización recibida</option>
      {!hasPayments && <option value="discarded">Descartar y volver al cronograma</option>}
    </select></label>}

    <details className={styles.extra}>
      <summary>Más detalles</summary>
      <div className="stack-form">
        {!item && initial === 'expense' && <>
          <label>Tipo de compra<select name="kind" value={kind} onChange={e => setKind(e.target.value as MovementKind)}>
            <option value="expense">Gasto desde una cuenta</option>
            <option value="purchase" disabled={!cards.length}>Compra con tarjeta</option>
            <option value="installment" disabled={!cards.length}>Compra en cuotas con tarjeta</option>
          </select></label>
          {!cards.length && <small>Para cargar compras con crédito, agregá una tarjeta en Compromisos.</small>}
          {!!reservations.length && <label>Vincular con una reserva existente<select name="reservation" value={reserveId} onChange={e => setReserveId(e.target.value)}>
            <option value="">Gasto nuevo</option>
            {reservations.map(r => <option key={r.id} value={r.id}>{r.label} · {periodLabel(r.period)} · {money(r.reservedRemaining, r.currency)}</option>)}
          </select></label>}
        </>}
        {simple && !item && <>
          <div className="field-row">{currencyField}{certaintyField}</div>
          {dateField}
          {immediate && dueField}
          {immediate && !incoming && activeAccount?.at && <Check key={accountId} name="reflected">Ya está reflejado en el saldo que registré</Check>}
          {periodField}
        </>}
        {selectedCategory && !incoming && !splits.length && <>
          <Check name="rule" checked={createRule} onChange={setCreateRule}>Crear una regla para futuros movimientos</Check>
          {createRule && <label>Cuando la descripción contenga<input name="pattern" maxLength={160} required defaultValue={description} /></label>}
        </>}
        {splits.map((split, i) => <div className="field-row" key={i}>
          <label>Categoría {i + 1}<select name={'splitCat' + i} required defaultValue={split.categoryId}>
            <option value="">Elegir</option><CategoryOptions data={data} selected={split.categoryId} />
          </select></label><Amount name={'splitAmt' + i} value={split.amount} />
        </div>)}
        {selectable && categoryId !== 'new' && data.categories.length > 1 && certainty !== 'unknown' && <div className={styles.actions}>
          {splits.length < 10 && <button type="button" className="text-button" onClick={() => setSplits([
            ...(splits.length ? splits : [{ categoryId: selectedCategory ?? '', amount: '' }]), { categoryId: '', amount: '' },
          ])}>{splits.length ? 'Agregar otra parte' : 'Dividir por categorías'}</button>}
          {splits.length > 0 && <button type="button" className="text-button" onClick={() => setSplits([])}>Quitar división</button>}
        </div>}

        <label>Etiquetas separadas por comas<input name="tags" maxLength={420} defaultValue={item?.tags?.join(', ')} /></label>
        <label>Referencia del comprobante<input name="voucher" maxLength={160} defaultValue={item?.voucher} /></label>
        <div className="field-row">
          <label>Comercio<input name="merchant" maxLength={160} defaultValue={item?.merchant} /></label>
          {!paymentControl && <label>{incoming ? 'Medio de cobro' : 'Medio de pago'}<input name="method" maxLength={160} defaultValue={item?.method} /></label>}
          <label>Grupo<input name="group" maxLength={160} defaultValue={item?.group} list={kind==='expense' ? 'expense-groups' : undefined} />
            {kind === 'expense' && <>
              <datalist id="expense-groups">{[...new Set(['Alquiler', ...data.movements.flatMap(m=>m.kind==='expense' && m.group ? [m.group] : [])])].map(g=><option key={g} value={g}/>)}</datalist>
              <small>Usá el mismo grupo de alquiler para pagar varios conceptos juntos. Para separarlo, dejá este campo vacío.</small>
            </>}
          </label>
          <label>Mes de vencimiento<input type="month" name="dueMonth" defaultValue={item?.dueMonth} /></label>
        </div>
        <label>Última referencia<input type="date" name="referenceDate" defaultValue={item?.referenceDate} /></label>
        {selectable && <label>Presupuesto<select name="budget" defaultValue={item?.outsideBudget ? 'outside' : item?.budgetId}>
          <option value="">Según tarjeta y categoría</option><option value="outside">Fuera del presupuesto</option>
          {budgets.map(b => <option value={b.id} key={b.id}>{b.label}</option>)}
        </select></label>}
        {simple && <Check name="recurring" checked={item?.recurring}>Proponer al preparar el mes siguiente</Check>}
        {kind !== 'payoff' && !paymentControl && <Check name="excluded" checked={item?.excluded}>Excluir de la proyección</Check>}
        {!paymentControl && <Check name="reconciled" checked={item?.reconciled}>Datos conciliados con el comprobante</Check>}
        <Notes value={item?.notes} />
      </div>
    </details>
    {item && !hasPayments && <Check name="cancelled" checked={item.cancelled}>Anular este movimiento y conservar su historial</Check>}
    {hasPayments && <p className={styles.hint}>{item?.housing?.settledExternally ?
      'Para anularlo, primero desmarcá «Ya pagado al proveedor» en Alquileres.' :
      'Para anularlo, primero revertí los pagos asociados.'}</p>}
  </>);
}
