import { MoneyRoute } from './finance-route';
import { SourcePicker } from './finance-source-picker';
import { FinanceAttachments } from './finance-attachments';
import { paymentRows } from './finance-rent';
import { RentalRow } from './finance-rental';
import { useState } from 'react';
import { cents, decimal, isCardLine, nextPayday, type Currency, type Movement } from '@salarivo/finance';
import { dateLabel, money, periodLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { Amount, CategoryOptions, Check, CurrencyField, Empty, Notes, categoryName, field, id, kinds, readAmount,
  unclassified, written, type Editor, type Filters, type Item, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';
import styles from './finance.module.css';
import ui from './finance-entry.module.css';

function pending(row: Item) {
  return (row.status === 'pending' || row.status === 'partial') && !row.excluded && !row.historical &&
    !['income', 'refund', 'control'].includes(row.kind) && !(row.reservationOnly && row.released) &&
    row.reason !== 'Préstamo archivado' && row.reason !== 'Préstamo cancelado';
}

const canReserve = (m: Item) => m.kind !== 'adjustment' && m.reason !== 'Cancelación anticipada prevista';
const hasReserve = (m: Item) => !m.released && cents(m.reservedRemaining) > 0n;
const dueOrder = (m: Item) => m.due ?? (m.dueMonth ?? m.period) + '-32';
const byDue = (a: Item, b: Item) => dueOrder(a).localeCompare(dueOrder(b)) || a.label.localeCompare(b.label);

export function Commitments(workspace: Workspace & { filters: Filters }) {
  const { data, filters, open, navigate, summary } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const [limit, setLimit] = useState(30);
  const { today } = summary;
  const payday = nextPayday(data, today);
  const week = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const ids = filters.ids && new Set(filters.ids);
  const matched = summary.allItems.filter(m => pending(m) && (!ids || ids.has(m.id))
    && (!filters.accountId || (m.reserveAccountId ?? m.accountId) === filters.accountId)
    && (!filters.currency || m.currency === filters.currency) && (!filters.cardId || m.cardId === filters.cardId)
    && (!filters.kind || m.kind === filters.kind)
    && (filters.status !== 'reserved' || hasReserve(m)) && (filters.status !== 'overdue' || m.overdue)
    && (filters.status !== 'estimated' || m.certainty !== 'confirmed'));
  const rows = paymentRows(matched,workspace.rentals);
  const matches = new Set(matched.map(m=>m.id));
  const groups = ['Vencidos', 'Hoy', 'Próximos siete días', 'Antes del próximo cobro', 'Más adelante', 'Sin fecha confirmada']
    .map(label => ({ label, items: [] as Item[] }));
  for (const m of rows) {
    const index = !m.due ? 5 : m.due < today ? 0 : m.due === today ? 1 : m.due <= week ? 2 : payday && m.due < payday ? 3 : 4;
    groups[index].items.push(m);
  }
  const filtered = Object.keys(filters).length > 0;
  const account = data.accounts.find(a => a.id === filters.accountId);
  let offset = 0;
  return <>
    {!hidden && <div className={styles.actions}>
      <button className="button primary" onClick={() => open({ type: 'reserve', accountId: account?.id })}>Reservar dinero</button>
      <button className="button secondary" onClick={() => open({ type: 'entry', kind: 'expense', pending: true, accountId: account?.id })}>Agregar pago pendiente</button>
    </div>}
    <section className="panel">
      <div className="panel-heading"><h2>{filters.status === 'reserved' ? 'Dinero reservado' : 'Pagos pendientes'} · {rows.length}</h2>
        {filtered ? <button className="text-button" onClick={() => navigate('commitments')}>Ver todos</button> :
          !!rows.length && <button className="text-button" onClick={() => navigate('commitments', { status: 'reserved' })}>Solo reservas</button>}
      </div>
      {account && <p><SensitiveValue value={account.label} /> · {account.currency}</p>}
      {!rows.length && <Empty>{filtered ? 'No hay pagos pendientes con estos filtros.' : 'Acá vas a ver los gastos, las cuotas y las reservas que te queden por pagar.'}</Empty>}
      {groups.map(({ label, items }) => {
        const shown = items.sort(byDue).slice(0, Math.max(0, limit - offset));
        offset += items.length;
        if (!shown.length) return null;
        return <section key={label} className={ui.group}>
          <h3>{label} · {items.length}</h3>
          {shown.map(item => {
            const group = workspace.rentals.byItem.get(item.id);
            return group ? <RentalRow key={item.id} group={group} workspace={workspace}
              filtered={group.pending.some(m=>!matches.has(m.id))}>
              {group.items.map(m=><Commitment key={m.id} workspace={workspace} item={m} grouped />)}
            </RentalRow> : <Commitment key={item.id} workspace={workspace} item={item} />;
          })}
        </section>;
      })}
      {rows.length > limit && <button className="button secondary" onClick={() => setLimit(limit + 30)}>Ver más pagos</button>}
    </section>
  </>;
}

function Commitment({ workspace: { data, open, navigate }, item: m, grouped }: { workspace: Workspace; item: Item; grouped?:boolean }) {
  const { enabled: hidden } = usePrivacyMode();
  const original = data.movements.find(row => row.id === m.id)!;
  const reserve = hasReserve(m);
  const amount = (value?: string | null) => <MoneyValue value={value} currency={m.currency} />;
  const uncovered = m.amount === null || m.remaining === null ? null : cents(m.remaining) - cents(m.reservedRemaining);
  const loan = data.loans.find(l => l.id === m.loanId);
  const card = data.cards.find(c => c.id === m.cardId);
  const account = data.accounts.find(a => a.id === (m.reserveAccountId ?? m.accountId));
  const cardLine = isCardLine(m);
  const edit = () => open({ type: 'entry', item: original, kind: m.kind });
  return <article className={ui.commitment}>
    <div>
      <MoneyRoute data={data} record={m}/>
      <div className={styles.line}>
        <strong><SensitiveValue value={m.label} />{m.installment && ' · ' + m.installment + '/' + m.total}</strong>
        <strong>{m.amount === null ? m.currency + ' · A confirmar' : amount(m.status==='paid' ? m.amount : m.remaining)}</strong>
      </div>
      <small className={m.overdue ? styles.negative : ''}>
        {m.due ? (m.overdue ? 'Venció el ' : 'Vence el ') + dateLabel(m.due) : m.dueMonth ? periodLabel(m.dueMonth) : 'Sin vencimiento'}
        {' · '}{m.reservationOnly ? 'Reserva' : kinds[m.kind]}{card && <> · <SensitiveValue value={card.label} /></>}
      </small>
      {m.amount === null && (m.reference ? <small>Referencia {amount(m.reference)}</small> :
        loan?.lastPaid && <small>Última cuota pagada {amount(loan.lastPaid)}</small>)}
      {m.status==='paid' && <small>Pagado {amount(m.paid)}</small>}
      {m.status === 'partial' && <small>Ya pagaste {amount(m.paid)} de {amount(m.amount)}</small>}
      {cardLine && <small>Se paga con el resumen de la tarjeta.</small>}
      {m.reason && <small>{m.reason}</small>}
    </div>
    <div className={styles.actions}>
      {m.certainty !== 'confirmed' && <span className={styles.amber}>{m.amount === null ? 'Importe por confirmar' : 'Estimado'}</span>}
      {reserve && <span className={styles.badge}>Reservado&nbsp;{amount(m.reservedRemaining)}</span>}
      {reserve && uncovered !== null && (uncovered > 0n ? <small>Falta reservar {amount(decimal(uncovered))}</small> : <small>Pago cubierto</small>)}
    </div>
    {!hidden && <div className={styles.actions}>
      <FinanceAttachments movementIds={[m.id]} label={m.label} />
      {!cardLine && !grouped && <button className="button compact" onClick={() => open({ type: 'payment', items: [m] })}>Ya lo pagué</button>}
      {m.amount === null && <button className="text-button" onClick={edit}>Actualizar importe</button>}
      {canReserve(m) && m.status!=='paid' && <button className="text-button" onClick={() => open({ type: 'reserve', item: original })}>{reserve ? 'Editar reserva' : 'Reservar dinero'}</button>}
    </div>}
    <details className={styles.extra}>
      <summary>Ver detalle</summary>
      <div className={styles.stack}>
        <small>{periodLabel(m.period)} · <SensitiveValue value={categoryName(data, m.categoryId)} /></small>
        {account && <small>Cuenta prevista · <SensitiveValue value={account.label} /></small>}
        {m.notes && <SensitiveValue value={m.notes} />}
        {!reserve && uncovered !== null && uncovered > 0n && canReserve(m) && <small>Falta reservar {amount(decimal(uncovered))}</small>}
        {cents(m.creditApplied) > 0n && <small>Reintegro aplicado · {amount(m.creditApplied)}</small>}
        {m.committed !== null && <small>Separado del disponible de hoy · {amount(m.committed)}</small>}
        <div className={styles.actions}>
          {!hidden && <button className="button secondary" onClick={edit}>Editar importe o vencimiento</button>}
          <button className="text-button" onClick={() => navigate('movements', { ids: [m.id] }, m.period)}>Ver movimiento y pagos</button>
          {cardLine && <button className="text-button" onClick={() => navigate('cards', {}, m.period)}>Ver tarjeta</button>}
        </div>
      </div>
    </details>
  </article>;
}

type ReserveEditor = Extract<Editor, { type: 'reserve' }>;
export function ReserveForm({ editor, workspace, form }: { editor: ReserveEditor; workspace: Workspace; form: DialogBody }) {
  const { data, summary } = workspace;
  const [targetId, setTarget] = useState(editor.item?.id ?? '');
  const choices = editor.item ? [] : summary.allItems.filter(m => pending(m) && canReserve(m)).sort(byDue);
  const selected = summary.allItems.find(m => m.id === targetId);
  const source = data.movements.find(m => m.id === targetId);
  const [currency, setCurrency] = useState<Currency>(data.accounts.find(a => a.id === editor.accountId)?.currency ?? 'ARS');
  const [release, setRelease] = useState(false);
  const unit = selected?.currency ?? currency;
  const standalone = !selected || selected.reservationOnly;
  const editing = !!selected && (!!selected.reserved && !selected.released || hasReserve(selected));
  const paid = cents(selected?.paid ?? '0');
  const remaining = selected && hasReserve(selected) ? selected.reservedRemaining : selected?.remaining;
  const accountId = editor.accountId ?? selected?.reserveAccountId ?? selected?.accountId;
  const [chosen,setChosen] = useState<{target:string;unit:string;value:string}>();
  const choicesForAccount = data.accounts.filter(a => a.currency === unit && (!a.archived || a.id === selected?.reserveAccountId));
  const kind = selected?.kind;
  if (release && source && selected) return form(() => ({
    movements: [{ ...source, reserved: source.reserved ?? decimal(cents(selected.reservedRemaining) + paid), released: true }],
  }), <>
    <strong>{source.label}</strong>
    <p>Vas a liberar la reserva de {money(selected?.reservedRemaining, unit)}. El saldo de la cuenta y los pagos que ya registraste se conservan.</p>
    <p>{standalone ? 'Dejará de aparecer en tus próximos pagos.' : 'La deuda seguirá pendiente y se tendrá en cuenta en el disponible cuando corresponda.'}</p>
    <button type="button" className="text-button" onClick={() => setRelease(false)}>Volver a la reserva</button>
  </>, 'Liberar reserva', 'Reserva liberada. Tu saldo sigue igual.');

  return form(f => {
    const amount = readAmount(f);
    if (cents(amount) <= 0n) throw new Error('Ingresá un importe mayor que cero.');
    const reserved = decimal(cents(amount) + paid);
    const reserveAccountId = written(f, 'account');
    if (source && !standalone) {
      if (selected?.amount != null && cents(reserved) > cents(selected.amount)) throw new Error('El importe supera lo que falta pagar. Si cambió el total, editá el compromiso.');
      return { movements: [{ ...source, reserved, reserveAccountId, released: false }] };
    }
    if (source?.splits?.length && cents(reserved) !== cents(source.amount!)) throw new Error('Ajustá primero las partes del gasto desde Editar importe o vencimiento.');
    const categoryId = source?.splits?.length ? undefined : written(f, 'category');
    const period = field(f, 'period');
    const budget = data.budgets.find(b => b.id === source?.budgetId);
    const budgetId = budget && budget.period === period && (!budget.categoryId || budget.categoryId === categoryId) ? budget.id : undefined;
    const result: Movement = {
      ...source, id: source?.id ?? id(), kind: 'expense', source: source?.source ?? 'manual', reservationOnly: true, released: false,
      label: field(f, 'label'), amount: reserved, reserved, reserveAccountId, currency: unit, due: written(f, 'due'),
      certainty: field(f, 'certainty') as Movement['certainty'], categoryId, budgetId, period, notes: written(f, 'notes'), recurring: f.has('recurring'),
    };
    return { movements: [result] };
  }, <>
    {!!choices.length && <label>¿Para qué querés separar dinero?
      <select name="link" value={targetId} onChange={e => setTarget(e.target.value)}>
        <option value="">Para un nuevo pago</option>
        {choices.map(m => <option key={m.id} value={m.id}>{m.label}{m.installment && ' · ' + m.installment + '/' + m.total} · {m.due ? dateLabel(m.due) : periodLabel(m.period)} · {m.amount === null ? m.currency + ' a confirmar' : money(m.remaining, m.currency)}</option>)}
      </select>
    </label>}
    <div className={styles.stack} key={targetId}>
      {standalone ? <label>{choices.length ? 'Descripción' : '¿Para qué querés separar dinero?'}
        <input name="label" required maxLength={160} placeholder="Por ejemplo, alquiler" defaultValue={source?.label} />
      </label> : <div><strong>{source?.label}</strong>
        <small>{kind && kinds[kind]} · {selected?.amount === null ? 'Importe por confirmar' : 'Falta pagar ' + money(selected?.remaining, unit)}</small></div>}
      <Amount label={'¿Cuánto querés reservar? · ' + unit} value={remaining} />
      {paid > 0n && <small>Ya pagaste {money(decimal(paid), unit)}. Indicá solo lo que querés separar ahora.</small>}
      {standalone && <>
        <label>¿Cuándo tenés que pagarlo?<input type="date" name="due" defaultValue={source?.due} /></label>
        <div className={ui.pair}>
          <label>Importe<select name="certainty" defaultValue={source?.certainty ?? 'estimated'}>
            <option value="estimated">Estimado</option><option value="confirmed">Exacto</option>
          </select></label>
          <CurrencyField value={unit} onChange={setCurrency} locked={!!selected} />
        </div>
      </>}
      <SourcePicker workspace={workspace} accounts={choicesForAccount} label="Cuenta prevista (opcional)" name="account"
        value={chosen && chosen.target===targetId && chosen.unit===unit ? chosen.value : choicesForAccount.find(a=>a.id===accountId)?.id ?? ''}
        onChange={value=>setChosen({target:targetId,unit,value})} empty="Sin elegir"/>
      <small>{standalone ? 'El dinero sigue en tu cuenta, separado para este pago.' : 'La reserva cubre este compromiso sin descontarlo dos veces.'}</small>
      {standalone && <details className={styles.extra}><summary>Más detalles</summary>
        <div className={styles.stack}>
          {!source?.splits?.length && <label>Categoría<select name="category" defaultValue={source?.categoryId}>
            <option value="">{unclassified}</option><CategoryOptions data={data} selected={source?.categoryId} />
          </select></label>}
          <label>¿En qué mes lo querés incluir?<input name="period" type="month" required defaultValue={source?.period ?? summary.livePeriod} /></label>
          <Check name="recurring" checked={source?.recurring}>Proponer al preparar el mes siguiente</Check>
          <Notes value={source?.notes} />
        </div>
      </details>}
      {editing && <button className="text-button" type="button" onClick={() => setRelease(true)}>Liberar reserva</button>}
    </div>
  </>, editing ? 'Guardar cambios' : 'Reservar dinero', 'Dinero reservado. Tu saldo sigue igual.');
}
