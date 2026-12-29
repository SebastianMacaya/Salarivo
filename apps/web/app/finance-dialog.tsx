import { useState, type ReactNode } from 'react';
import { addMonths, type Account, type Currency, type FinanceChanges, type Loan, type Movement } from '@salarivo/finance';
import { ResponsiveDialog } from './responsive-dialog';
import { periodLabel } from './format';
import { EntryForm, PaymentForm, type DialogBody } from './finance-entry';
import {
  Amount, CategoryOptions, Check, CurrencyField, DateTime, Notes, field, id, kinds, numeric,
  optionalAmount, readAmount, readTime, unclassified, written, type Editor, type Workspace,
} from './finance-controls';
import styles from './finance.module.css';

function heading(editor: Editor) {
  switch (editor.type) {
    case 'entry': return (editor.item ? 'Editar · ' : '') + kinds[editor.kind];
    case 'payment': return editor.payment ? 'Corregir operación' : editor.items[0].kind === 'income' ? 'Registrar cobro' : 'Registrar pago';
    case 'account': return editor.account ? 'Editar cuenta' : 'Nueva cuenta';
    case 'balance': return 'Actualizar saldo';
    case 'transfer': return 'Transferencia propia';
    case 'card': return editor.card ? 'Editar tarjeta' : 'Nueva tarjeta';
    case 'loan': return editor.loan ? 'Editar préstamo' : 'Nuevo préstamo';
    case 'budget': return editor.budget ? 'Editar presupuesto' : 'Nuevo presupuesto';
    case 'category': return editor.category ? 'Editar categoría' : 'Nueva categoría';
    case 'rule': return 'Nueva regla personal';
    case 'classify': return 'Clasificar selección';
    case 'reverse': return 'Revertir registro';
    case 'next': return 'Preparar el mes siguiente';
  }
}

export function FinanceDialog({ editor, problem, close, ...workspace }: Workspace & {
  editor: Editor; problem: ReactNode; close: () => void;
}) {
  const { busy, save } = workspace;
  const [error, setError] = useState('');
  const form: DialogBody = (build, fields, label) => <form className="stack-form" autoComplete="off" onSubmit={e => {
    e.preventDefault();
    if (busy) return;
    setError('');
    try {
      const changes = build(new FormData(e.currentTarget));
      void save(changes);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Revisá los valores.');
    }
  }}>
    <fieldset className={styles.body} disabled={busy}>{fields}</fieldset>
    {error ? <div className="message error" role="alert">{error}</div> : problem}
    <div className={styles.footer}>
      <button type="submit" className="button primary" disabled={busy}>{busy ? 'Guardando…' : label ?? 'Guardar'}</button>
      <button type="button" className="button secondary" onClick={close} disabled={busy}>Cancelar</button>
    </div>
  </form>;
  return <ResponsiveDialog labelId="finance-title" onClose={close} busy={busy}>
    <div className={`modal ${styles.dialog}${editor.type === 'loan' ? ' wide' : ''}`}>
      <div className="modal-head"><h2 id="finance-title">{heading(editor)}</h2>
        <button type="button" className="icon-button" aria-label="Cerrar" onClick={close} disabled={busy}>×</button>
      </div>
      {editor.type === 'entry' ? <EntryForm workspace={workspace} editor={editor} form={form} /> :
        editor.type === 'payment' ? <PaymentForm workspace={workspace} editor={editor} form={form} /> :
        editor.type === 'loan' ? <LoanForm workspace={workspace} loan={editor.loan} form={form} /> :
        <RecordForm workspace={workspace} editor={editor} form={form} />}
    </div>
  </ResponsiveDialog>;
}

function accountOptions(accounts: Account[]) {
  return accounts.map(a => <option value={a.id} key={a.id}>{a.label} · {a.currency}</option>);
}

function RecordForm({ workspace, editor, form }: {
  workspace: Workspace; editor: Exclude<Editor, { type: 'entry' | 'payment' | 'loan' }>; form: DialogBody;
}) {
  const { data, period } = workspace;
  const [currency, setCurrency] = useState<Currency>((editor.type === 'account' ? editor.account?.currency :
    editor.type === 'budget' ? editor.budget?.currency : undefined) ?? 'ARS');
  const active = data.accounts.filter(a => !a.archived);
  const [from, setFrom] = useState(active[0]?.id);
  const [to, setTo] = useState(active[1]?.id);
  const cross = active.find(a => a.id === from)?.currency !== active.find(a => a.id === to)?.currency;
  const common = (f: FormData) => ({ label: field(f, 'label'), archived: f.has('archived') });
  const label = (value?: string) => <label>Nombre<input name="label" maxLength={160} required defaultValue={value} /></label>;
  const bank = (value?: string) => <label>Entidad<input name="bank" maxLength={160} defaultValue={value} /></label>;
  const archive = (item?: { archived?: boolean }) => item && <Check name="archived" checked={item.archived}>Archivar</Check>;
  switch (editor.type) {
    case 'account': {
      const a = editor.account;
      return form(f => {
        const account = { ...a, id: a?.id ?? id(), ...common(f), bank: written(f, 'bank'), currency, notes: written(f, 'notes') };
        if (!a && written(f, 'amount')) return { accounts: [account], balances: [{ id: id(), accountId: account.id, at: readTime(f), amount: readAmount(f, 'amount', true) }] };
        return { accounts: [account] };
      }, <>
        {label(a?.label)}{bank(a?.bank)}<CurrencyField value={currency} onChange={setCurrency} locked={!!a} />
        {!a && <><Amount label="Saldo inicial opcional" optional /><DateTime label="Corte del saldo en Argentina" /></>}
        <Notes value={a?.notes} />{archive(a)}
      </>);
    }
    case 'balance':
      return form(f => ({ balances: [{ id: id(), accountId: field(f, 'account'), amount: readAmount(f, 'amount', true), at: readTime(f) }] }), <>
        <label>Cuenta<select name="account" required defaultValue={editor.account?.id}>{accountOptions(active)}</select></label>
        <Amount label="Saldo real" /><DateTime label="Corte del saldo en Argentina" />
        <p className={styles.hint}>Se conserva el historial. Solo cambian este saldo los pagos y las transferencias posteriores al corte.</p>
      </>);
    case 'transfer':
      return form(f => {
        if (from === to) throw new Error('Elegí dos cuentas diferentes.');
        const amount = readAmount(f);
        return { transfers: [{ id: id(), fromId: from, toId: to, amount, received: cross ? readAmount(f, 'received') : amount, at: readTime(f) }] };
      }, <>
        <label>Origen<select required value={from} onChange={e => setFrom(e.target.value)}>{accountOptions(active)}</select></label>
        <label>Destino<select required value={to} onChange={e => setTo(e.target.value)}>{accountOptions(active)}</select></label>
        <Amount label="Importe enviado" />{cross && <Amount label="Importe recibido en destino" name="received" />}
        <DateTime /><p className={styles.hint}>Solo registra el movimiento entre tus cuentas. No realiza transferencias bancarias.</p>
      </>);
    case 'card': {
      const c = editor.card;
      return form(f => ({ cards: [{ ...c, ...common(f), id: c?.id ?? id(), bank: written(f, 'bank'), holder: written(f, 'holder'),
        additional: field(f, 'additional').split(',').map(v => v.trim()).filter(Boolean) }] }), <>
        <p className={styles.note}>Usá un alias para identificarla. Omití el número de tarjeta, códigos y claves.</p>
        {label(c?.label)}{bank(c?.bank)}
        <label>Alias del titular<input name="holder" maxLength={160} defaultValue={c?.holder} /></label>
        <label>Adicionales separados por comas<input name="additional" defaultValue={c?.additional?.join(', ')} /></label>
        {archive(c)}
      </>);
    }
    case 'budget': {
      const b = editor.budget;
      return form(f => ({ budgets: [{ ...b, ...common(f), id: b?.id ?? id(), currency, period: field(f, 'period'), amount: readAmount(f),
        cardId: written(f, 'card'), categoryId: written(f, 'category') }] }), <>
        {label(b?.label)}<div className="field-row"><Amount value={b?.amount} /><CurrencyField value={currency} onChange={setCurrency} /></div>
        <label>Período<input name="period" required type="month" defaultValue={b?.period ?? period} /></label>
        <label>Tarjeta<select name="card" defaultValue={b?.cardId}><option value="">Sin restringir</option>
          {data.cards.filter(c => !c.archived || c.id === b?.cardId).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select></label>
        <label>Categoría<select name="category" defaultValue={b?.categoryId}><option value="">Sin restringir</option><CategoryOptions data={data} selected={b?.categoryId} /></select></label>
        <p className={styles.hint}>Se reserva solo lo que falta consumir. Podés excluir gastos o asignarlos desde cada movimiento.</p>
        {archive(b)}
      </>);
    }
    case 'category': {
      const c = editor.category;
      return form(f => ({ categories: [{ ...c, ...common(f), id: c?.id ?? id(), parentId: written(f, 'parent') }] }), <>
        {label(c?.label)}
        <label>Agrupar en<select name="parent" defaultValue={c?.parentId}><option value="">Categoría principal</option>
          {data.categories.filter(x => !x.parentId && x.id !== c?.id && (!x.archived || x.id === c?.parentId)).map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select></label>
        {archive(c)}
      </>);
    }
    case 'rule':
      return form(f => ({ rules: [{ id: id(), pattern: field(f, 'pattern'), categoryId: field(f, 'category') }] }), <>
        <label>Cuando la descripción contenga<input name="pattern" required maxLength={160} /></label>
        <label>Proponer<select name="category" required><option value="">Elegí una categoría</option><CategoryOptions data={data} /></select></label>
        <p className={styles.hint}>Solo para movimientos nuevos de tu cuenta. Si varias reglas se contradicen, se pide tu revisión.</p>
      </>);
    case 'classify':
      return form(f => ({ movements: editor.items.map(m => {
        const categoryId = written(f, 'category');
        const scope = data.budgets.find(b => b.id === m.budgetId)?.categoryId;
        return { ...m, categoryId, splits: undefined, budgetId: scope && scope !== categoryId ? undefined : m.budgetId };
      }) }), <>
        <p>Vas a reemplazar la clasificación de {editor.items.length} movimientos. Las divisiones previas también se reemplazan.</p>
        <label>Nueva categoría<select name="category"><option value="">{unclassified}</option><CategoryOptions data={data} /></select></label>
      </>, 'Aplicar a la selección');
    case 'reverse':
      return form(() => editor.payment ? { payments: [{ ...editor.payment, reversed: true }] } :
        { transfers: [{ ...editor.transfer!, reversed: true }] }, <p>El registro queda en el historial como revertido. Se vuelve a calcular el saldo sin esa operación. No se envía ninguna orden al banco.</p>, 'Revertir registro');
    case 'next': {
      const next = addMonths(period, 1);
      const expenses = data.movements.filter(m => m.period === period && m.recurring && !m.cancelled && !data.movements.some(other =>
        other.period === next && other.kind === m.kind && other.currency === m.currency && other.label === m.label && !other.cancelled));
      const budgets = data.budgets.filter(b => b.period === period && !b.archived && !data.budgets.some(other =>
        other.period === next && other.label === b.label && other.currency === b.currency && !other.archived));
      if (!expenses.length && !budgets.length) return <p>Sin pendientes para copiar. Marcá los movimientos recurrentes en “Más datos y proyección” o creá un presupuesto en este período.</p>;
      return form(f => {
        const changes: FinanceChanges = {};
        const copies = budgets.filter(b => f.has(b.id)).map(b => ({ id: id(), period: next, currency: b.currency, amount: b.amount, label: b.label, cardId: b.cardId, categoryId: b.categoryId }));
        const movements = expenses.filter(m => f.has(m.id)).map((m): Movement => ({
          id: id(), source: 'projection', period: next, label: m.label, currency: m.currency, amount: m.amount, kind: m.kind,
          reference: m.reference, referenceDate: m.referenceDate ?? m.date, certainty: m.amount === null ? 'unknown' : 'estimated',
          recurring: true, categoryId: m.categoryId, group: m.group, merchant: m.merchant, outsideBudget: m.outsideBudget, splits: m.splits,
        }));
        if (copies.length) changes.budgets = copies;
        if (movements.length) changes.movements = movements;
        if (!copies.length && !movements.length) throw new Error('Elegí al menos un concepto.');
        return changes;
      }, <>
        <p>Copiar a {periodLabel(next)} sin pagos, vencimientos ni recibos. Los importes de movimientos quedan como estimaciones.</p>
        {expenses.map(m => <Check key={m.id} name={m.id} checked>{m.label} · {m.currency}</Check>)}
        {budgets.map(b => <Check key={b.id} name={b.id} checked>Presupuesto · {b.label} · {b.currency}</Check>)}
      </>, 'Copiar selección');
    }
  }
}

function LoanForm({ workspace, loan, form }: { workspace: Workspace; loan?: Loan; form: DialogBody }) {
  const { data, period } = workspace;
  const [currency, setCurrency] = useState<Currency>(loan?.currency ?? 'ARS');
  const [count, setCount] = useState(loan ? 0 : 1);
  const existing = loan ? data.movements.filter(m => m.loanId === loan.id && m.kind === 'loan' && !m.cancelled) : [];
  const last = existing.sort((a, b) => (b.installment ?? 0) - (a.installment ?? 0))[0];
  const initial = last ? addMonths(last.period, 1) : period;
  function build(f: FormData): FinanceChanges {
    const value: Loan = {
      ...loan, id: loan?.id ?? id(), label: field(f, 'label'), currency, bank: written(f, 'bank'), principal: readAmount(f, 'principal'),
      type: field(f, 'type') as Loan['type'], total: numeric(f, 'total'), paid: numeric(f, 'paid'),
      lastPaid: optionalAmount(f, 'lastPaid'), debt: optionalAmount(f, 'debt'), referenceDate: written(f, 'referenceDate'), notes: written(f, 'notes'),
      archived: f.has('archived'),
    };
    const previous = last?.installment ?? value.paid;
    if (previous + count > value.total) throw new Error('Las cuotas superan la cantidad total del contrato.');
    const movements = Array.from({ length: count }, (_, i): Movement => {
      const amount = optionalAmount(f, 'amount' + i) ?? null;
      const due = written(f, 'due' + i);
      return { id: id(), label: value.label, kind: 'loan', currency, loanId: value.id, installment: previous + i + 1, total: value.total,
        certainty: amount === null ? 'unknown' : 'confirmed', amount, reference: optionalAmount(f, 'reference' + i),
        period: field(f, 'period' + i), due, dueMonth: due?.slice(0, 7) ?? written(f, 'month' + i), source: 'manual' };
    });
    return movements.length ? { loans: [value], movements } : { loans: [value] };
  }
  return form(build, <>
    <div className="field-row">
      <label>Nombre<input name="label" required maxLength={160} defaultValue={loan?.label} /></label>
      <label>Entidad<input name="bank" maxLength={160} defaultValue={loan?.bank} /></label>
      <label>Modalidad<select name="type" defaultValue={loan?.type}>
        <option value="fixed">Tradicional</option><option value="variable">Variable</option><option value="uva">UVA</option>
      </select></label>
      <CurrencyField value={currency} onChange={setCurrency} locked={!!loan} />
      <Amount label="Capital original" name="principal" value={loan?.principal} />
      <Amount label="Deuda informada" name="debt" optional value={loan?.debt} />
      <label>Cuotas totales<input name="total" type="number" min="1" max="600" required defaultValue={loan?.total} readOnly={!!existing.length} /></label>
      <label>Pagadas antes del registro<input name="paid" type="number" min="0" max="600" required defaultValue={loan?.paid ?? 0} readOnly={!!existing.length} /></label>
      <Amount label="Última cuota pagada" name="lastPaid" optional value={loan?.lastPaid} />
      <label>Fecha de referencia<input type="date" name="referenceDate" defaultValue={loan?.referenceDate} /></label>
    </div>
    <Notes value={loan?.notes} />
    {loan && <Check name="archived" checked={loan.archived}>Archivar préstamo</Check>}
    <h3>Agregar cuotas al cronograma</h3>
    <p className={styles.hint}>Solo las que conocés. Si falta el importe, dejalo vacío y agregá una referencia opcional para proyectar. Las cuotas existentes se editan desde Préstamos.</p>
    {Array.from({ length: count }, (_, i) => <fieldset className={styles.schedule} key={i}>
      <legend>Cuota {last?.installment ? last.installment + i + 1 : 'a registrar ' + (i + 1)}</legend>
      <div className="field-row">
        <Amount label="Importe confirmado" name={'amount' + i} optional />
        <Amount label="Referencia estimada" name={'reference' + i} optional />
        <label>Período financiero<input type="month" name={'period' + i} required defaultValue={addMonths(initial, i)} /></label>
        <label>Vencimiento<input type="date" name={'due' + i} /></label>
        <label>Si solo conocés el mes<input type="month" name={'month' + i} /></label>
      </div>
    </fieldset>)}
    <div className={styles.actions}>
      {count < 299 && <button className="button secondary" type="button" onClick={() => setCount(count + 1)}>+ Cuota</button>}
      {!!count && <button className="text-button" type="button" onClick={() => setCount(count - 1)}>Quitar última fila</button>}
    </div>
  </>);
}
