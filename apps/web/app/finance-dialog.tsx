import { SourcePicker } from './finance-source-picker';
import { useState, type ReactNode } from 'react';
import { addMonths, isCreditCard, type Currency, type FinanceChanges, type Movement } from '@salarivo/finance';
import { ResponsiveDialog } from './responsive-dialog';
import { periodLabel } from './format';
import { EntryForm, type DialogBody } from './finance-entry';
import { HabitForm, habitTitle } from './finance-habit-forms';
import { MarkForm } from './finance-habit-mark';
import { PaymentForm } from './finance-payment';
import { ReserveForm } from './finance-commitments';
import { AssetForm } from './finance-accounts-form';
import {
  Amount, CategoryOptions, Check, CurrencyField, categoryName, field, id, kinds,
  readAmount, written, type Editor, type Workspace,
} from './finance-controls';
import styles from './finance.module.css';

function heading(editor: Editor) {
  switch (editor.type) {
    case 'habit': case 'habitEvent': case 'reconcile': return habitTitle(editor);
    case 'mark': return 'Marca personal';
    case 'entry': return editor.pending ? 'Agregar pago pendiente' : editor.item ? 'Editar · ' + kinds[editor.kind] :
      editor.kind === 'expense' ? 'Agregar gasto' : editor.kind === 'income' ? 'Agregar ingreso' : kinds[editor.kind];
    case 'reserve': return editor.item?.reserved && !editor.item.released ? 'Editar reserva' : 'Reservar dinero';
    case 'payment': return editor.rent ? editor.corrections ? 'Corregir pago de alquiler' : 'Pagar alquiler' : editor.payment ? 'Corregir operación' : ['income','refund'].includes(editor.items[0].kind) ? 'Registrar cobro' : 'Registrar pago';
    case 'account': return editor.account ? 'Editar cuenta' : editor.investment ? 'Agregar inversión' : 'Agregar cuenta';
    case 'balance': return 'Ajustar saldo';
    case 'transfer': return editor.transfer ? 'Corregir transferencia' : 'Transferir entre mis cuentas';
    case 'card': return editor.card ? 'Editar tarjeta' : 'Nueva tarjeta';
    case 'loan': return editor.loan ? 'Editar préstamo' : 'Nuevo préstamo';
    case 'budget': return editor.budget ? 'Editar presupuesto' : 'Nuevo presupuesto';
    case 'category': return editor.category ? 'Editar categoría' : 'Nueva categoría';
    case 'rule': return 'Nueva regla personal';
    case 'classify': return editor.items.length === 1 ? 'Cambiar categoría' : 'Clasificar selección';
    case 'reverse': return 'Revertir registro';
    case 'next': return 'Preparar el mes siguiente';
  }
}

export function FinanceDialog({ editor, problem, close, ...workspace }: Workspace & {
  editor: Editor; problem: ReactNode; close: () => void;
}) {
  const { busy, save } = workspace;
  const [error, setError] = useState('');
  const form: DialogBody = (build, fields, label, message) => <form className="stack-form" autoComplete="off" onChange={() => { if (error) setError(''); }} onSubmit={e => {
    e.preventDefault();
    if (busy) return;
    setError('');
    try {
      const changes = build(new FormData(e.currentTarget));
      void save(changes, message);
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
    <div className={`modal ${styles.dialog}${['loan', 'account', 'card'].includes(editor.type) ? ' wide' : ''}`}>
      <div className="modal-head"><h2 id="finance-title">{heading(editor)}</h2>
        <button type="button" className="icon-button" aria-label="Cerrar" onClick={close} disabled={busy}>×</button>
      </div>
      {editor.type === 'entry' ? <EntryForm workspace={workspace} editor={editor} form={form} /> :
        editor.type === 'habit' || editor.type === 'habitEvent' || editor.type === 'reconcile' ?
          <HabitForm workspace={workspace} editor={editor} form={form} /> :
        editor.type === 'mark' ? <MarkForm workspace={workspace} items={editor.items} form={form} /> :
        editor.type === 'payment' ? <PaymentForm workspace={workspace} editor={editor} form={form} /> :
        editor.type === 'reserve' ? <ReserveForm workspace={workspace} editor={editor} form={form} /> :
        editor.type === 'account' || editor.type === 'balance' || editor.type === 'transfer' || editor.type === 'card' || editor.type === 'loan' ?
          <AssetForm workspace={workspace} editor={editor} form={form} /> :
        <RecordForm workspace={workspace} editor={editor} form={form} />}
    </div>
  </ResponsiveDialog>;
}

function RecordForm({ workspace, editor, form }: {
  workspace: Workspace;
  editor: Extract<Editor, { type: 'budget' | 'category' | 'rule' | 'classify' | 'reverse' | 'next' }>;
  form: DialogBody;
}) {
  const { data, period } = workspace;
  const [currency, setCurrency] = useState<Currency>(editor.type === 'budget' ? editor.budget?.currency ?? 'ARS' : 'ARS');
  const [cardId,selectCard] = useState(editor.type==='budget'?editor.budget?.cardId:'');
  const common = (f: FormData) => ({ label: field(f, 'label'), archived: f.has('archived') });
  const label = (value?: string) => <label>Nombre<input name="label" maxLength={160} required defaultValue={value} /></label>;
  const archive = (item?: { archived?: boolean }) => item && <Check name="archived" checked={item.archived}>Archivar</Check>;
  switch (editor.type) {
    case 'budget': {
      const b = editor.budget;
      return form(f => ({ budgets: [{ ...b, ...common(f), id: b?.id ?? id(), currency, period: field(f, 'period'), amount: readAmount(f),
        cardId: written(f, 'card'), categoryId: written(f, 'category'), excluded: !f.has('include') }] }), <>
        {label(b?.label)}<div className="field-row"><Amount label="Límite de gasto" value={b?.amount} /><CurrencyField value={currency} onChange={setCurrency} /></div>
        <label>Período<input name="period" required type="month" defaultValue={b?.period ?? period} /></label>
        <SourcePicker workspace={workspace} label="Tarjeta" name="card" empty="Sin restringir" value={cardId} onChange={selectCard}
          cards={data.cards.filter(c=>isCreditCard(c) && (!c.archived || c.id===b?.cardId))}/>
        <label>Categoría<select name="category" defaultValue={b?.categoryId}><option value="">Sin restringir</option><CategoryOptions data={data} selected={b?.categoryId} /></select></label>
        <Check name="include" checked={!b?.excluded}>Separar del disponible lo que me falta gastar</Check>
        <p className={styles.hint}>Si activás esta opción, solo se reserva la parte del límite que todavía no usaste. Podés elegir qué gastos incluir desde cada movimiento.</p>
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
      return <Classify workspace={workspace} items={editor.items} form={form} />;
    case 'reverse':
      if (editor.rentPayments) {
        const payments = editor.rentPayments;
        return form(() => ({ payments: payments.map(p => ({ ...p, reversed: true })) }),
          <p>Se revierte el pago completo de alquiler de {payments.length} {payments.length === 1 ? 'concepto' : 'conceptos'}.
            Los importes definitivos vuelven a quedar pendientes. Podés corregirlos desde cada concepto. Los adjuntos y el historial se conservan.</p>, 'Revertir pago de alquiler');
      }
      return form(() => editor.payment ? { payments: [{ ...editor.payment, reversed: true }] } :
        { transfers: [{ ...editor.transfer!, reversed: true }] }, <p>El registro queda en el historial como revertido. Se vuelve a calcular el saldo sin esa operación. No se envía ninguna orden al banco.</p>, 'Revertir registro');
    case 'next': {
      const next = addMonths(period, 1);
      const expenses = data.movements.filter(m => m.period === period && m.recurring && (!m.housing?.frequency || m.housing.frequency===1) && !m.cancelled && !(m.reservationOnly && m.released) && !data.movements.some(other =>
        other.period === next && other.kind === m.kind && other.currency === m.currency && other.label === m.label && other.housing?.leaseId===m.housing?.leaseId && !other.cancelled));
      const budgets = data.budgets.filter(b => b.period === period && !b.archived && !data.budgets.some(other =>
        other.period === next && other.label === b.label && other.currency === b.currency && !other.archived));
      if (!expenses.length && !budgets.length) return <p>Sin pendientes para copiar. Marcá los movimientos recurrentes en “Más detalles” o creá un presupuesto en este período.</p>;
      return form(f => {
        const changes: FinanceChanges = {};
        const copies = budgets.filter(b => f.has(b.id)).map(b => ({ id: id(), period: next, currency: b.currency, amount: b.amount, label: b.label, cardId: b.cardId, categoryId: b.categoryId, excluded: b.excluded }));
        const movements = expenses.filter(m => f.has(m.id)).map((m): Movement => ({
          id: id(), source: 'projection', period: next, label: m.label, currency: m.currency, amount: m.amount, kind: m.kind,
          reference: m.reference, referenceDate: m.referenceDate ?? m.date, certainty: m.amount === null ? 'unknown' : 'estimated',
          recurring: true, categoryId: m.categoryId, accountId: m.accountId, incomeType: m.incomeType, tags: m.tags,
          ...(m.reservationOnly && m.amount ? { reservationOnly: true, reserved: m.amount, reserveAccountId: m.reserveAccountId } : {}), group: m.group, housing: m.housing && {leaseId:m.housing.leaseId,part:m.housing.part,joint:m.housing.joint,
            frequency:m.housing.frequency,include:m.housing.include,provider:m.housing.provider,adjustment:m.housing.adjustment}, merchant: m.merchant, outsideBudget: m.outsideBudget, splits: m.splits,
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

function Classify({ workspace: { data }, items, form }: { workspace: Workspace; items: Movement[]; form: DialogBody }) {
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState(items.length === 1 && !items[0].splits?.length ? items[0].categoryId ?? 'none' : '');
  const [rule, setRule] = useState(false);
  const normalize = (s: string) => s.normalize('NFKD').replace(/\p{Diacritic}/gu, '').trim().toLocaleLowerCase('es-AR');
  const matches = data.categories.filter(c => (!c.archived || c.id === selection) &&
    normalize(categoryName(data, c.id)).includes(normalize(query)));
  const create = selection === 'new';
  const hasCategory = selection !== '' && selection !== 'none';
  const split = items.some(m => m.splits?.length);
  return form(f => {
    const label = field(f, 'newCategory');
    if (create && !label) throw new Error('Escribí el nombre de la categoría.');
    if (create && data.categories.some(c => !c.archived && !c.parentId && normalize(c.label) === normalize(label))) {
      throw new Error('Ya tenés una categoría con ese nombre. Elegila en la lista.');
    }
    const categoryId = create ? id() : hasCategory ? selection : undefined;
    if (items.length + Number(create) + Number(rule && hasCategory) > 300) throw new Error('Elegí menos movimientos para guardar también la categoría o la regla.');
    const changes: FinanceChanges = { movements: items.map(m => {
      const scope = data.budgets.find(b => b.id === m.budgetId)?.categoryId;
      return { ...m, categoryId, splits: undefined, budgetId: scope && scope !== categoryId ? undefined : m.budgetId };
    }) };
    if (create && categoryId) changes.categories = [{ id: categoryId, label }];
    if (rule && categoryId) changes.rules = [{ id: id(), pattern: field(f, 'pattern'), categoryId }];
    return changes;
  }, <>
    <strong>{items.length === 1 ? items[0].label : items.length + ' movimientos seleccionados'}</strong>
    <label>Buscar categorías<input type="search" value={query} onChange={e => { setQuery(e.target.value); setSelection(''); setRule(false); }} /></label>
    <label>Categoría<select name="category" required value={selection} onChange={e => setSelection(e.target.value)}>
      <option value="" disabled>{matches.length ? 'Elegí una categoría' : 'Sin coincidencias'}</option>
      {matches.map(c => <option key={c.id} value={c.id}>{categoryName(data, c.id)}</option>)}
      <option value="new">+ Crear categoría</option>
      <option value="none">Dejar sin clasificar</option>
    </select></label>
    {create && <label>Nombre de la categoría<input name="newCategory" required maxLength={160} defaultValue={query} /></label>}
    {split && <label className={styles.check}><input type="checkbox" required />Reemplazar también las divisiones por categorías</label>}
    {hasCategory && <>
      <Check name="rule" checked={rule} onChange={setRule}>Crear una regla para futuros movimientos</Check>
      {rule && <label>Cuando la descripción contenga<input name="pattern" required maxLength={160} defaultValue={items.length === 1 ? items[0].label : ''} /></label>}
    </>}
  </>, items.length === 1 ? 'Guardar' : 'Aplicar a la selección');
}
