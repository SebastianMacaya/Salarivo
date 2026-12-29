import { useState } from 'react';
import {
  addMonths, cents, type Account, type Card, type Currency, type FinanceChanges, type Loan, type Movement,
} from '@salarivo/finance';
import {
  Amount, Check, CurrencyField, DateTime, Notes, field, id, numeric, optionalAmount, readAmount, readTime, written,
  type Editor, type Workspace,
} from './finance-controls';
import { accountTypes, liquidityLabels } from './finance-accounts';
import { BalanceForm } from './finance-accounts-balance';
import { TransferForm } from './finance-accounts-transfer';
import type { DialogBody } from './finance-entry';
import styles from './finance.module.css';

type AssetEditor = Extract<Editor, { type: 'account' | 'balance' | 'transfer' | 'card' | 'loan' }>;
type Liquidity = NonNullable<NonNullable<Account['investment']>['liquidity']>;

export function AssetForm({ editor, workspace, form }: { editor: AssetEditor; workspace: Workspace; form: DialogBody }) {
  switch (editor.type) {
    case 'account': return <AccountForm editor={editor} form={form} />;
    case 'balance': return <BalanceForm workspace={workspace} editor={editor} form={form} />;
    case 'transfer': return <TransferForm workspace={workspace} account={editor.account} form={form} />;
    case 'card': return <CardForm card={editor.card} form={form} />;
    case 'loan': return <LoanForm workspace={workspace} editor={editor} form={form} />;
  }
}

function AccountForm({ editor, form }: { editor: Extract<AssetEditor, { type: 'account' }>; form: DialogBody }) {
  const a = editor.account;
  const [currency, setCurrency] = useState<Currency>(a?.currency ?? 'ARS');
  const [type, setType] = useState<NonNullable<Account['type']>>(a?.type ?? (editor.investment ? 'investment' : 'other'));
  const [liquidity, setLiquidity] = useState<Liquidity>(a?.investment?.liquidity ?? 'excluded');
  const investing = type === 'investment';
  const canInclude = !investing || liquidity === 'immediate';
  const [include, setInclude] = useState(investing ? canInclude && a?.excluded === false : !a?.excluded);
  return form(f => {
    const account: Account = {
      ...a, id: a?.id ?? id(), label: field(f, 'label'), currency, type,
      bank: written(f, 'bank'), notes: written(f, 'notes'), archived: f.has('archived'),
      excluded: !canInclude || !include,
      investment: investing ? {
        capital: optionalAmount(f, 'capital'), maturity: written(f, 'maturity'),
        liquidity, withdrawable: optionalAmount(f, 'withdrawable'),
      } : undefined,
    };
    if (!account.label) throw new Error('Escribí un nombre para identificar la cuenta.');
    if (!a && written(f, 'amount')) {
      const amount = readAmount(f, 'amount', !investing);
      if (account.investment?.withdrawable && cents(account.investment.withdrawable) > cents(amount)) {
        throw new Error('El monto para retirar supera el valor de la inversión.');
      }
      return { accounts: [account], balances: [{ id: id(), accountId: account.id, at: readTime(f), amount }] };
    }
    return { accounts: [account] };
  }, <>
    <label>{investing ? 'Nombre de la inversión' : 'Nombre de la cuenta'}
      <input required name="label" maxLength={160} defaultValue={a?.label} placeholder={investing ? 'Ej. Plazo fijo' : 'Ej. Mi billetera'} /></label>
    <div className="field-row">
      {!editor.investment && !a?.investment && <label>¿Dónde tenés el dinero?
        <select name="type" value={type} onChange={e => {
          const next = e.target.value as typeof type;
          if ((next === 'investment') !== investing) setInclude(false);
          setType(next);
        }}>{Object.entries(accountTypes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
      </label>}
      <CurrencyField value={currency} onChange={setCurrency} locked={!!a} />
    </div>
    {!a && <Amount label={(investing ? 'Valor actual' : 'Saldo actual') + ' en ' + currency} optional={!investing} />}
    {investing && <>
      <label>Entidad o plataforma (opcional)<input name="bank" maxLength={160} defaultValue={a?.bank} /></label>
      <label>¿Cuándo podés retirar el dinero?
        <select name="liquidity" value={liquidity} onChange={e => {
          setLiquidity(e.target.value as Liquidity);
          setInclude(false);
        }}>{Object.entries(liquidityLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
      </label>
      {liquidity === 'immediate' && <Amount label="Podés retirar ahora (vacío si es todo)" name="withdrawable" optional value={a?.investment?.withdrawable} />}
      <div className="field-row">
        <Amount label="Capital inicial (opcional)" name="capital" optional value={a?.investment?.capital} />
        <label>Vencimiento{liquidity !== 'locked' && ' (opcional)'}
          <input type="date" name="maturity" required={liquidity === 'locked'} defaultValue={a?.investment?.maturity} /></label>
      </div>
      <small>El capital inicial es lo que aportaste antes de registrar transferencias en Salarivo. Si movés plata desde otra cuenta ya registrada, usá Transferir para evitar duplicarla.</small>
    </>}
    {canInclude ? <Check name="include" checked={include} onChange={setInclude}>Incluir en mi dinero disponible</Check>
      : <p className={styles.note}>Vas a verla en tus inversiones. Queda fuera de lo que podés gastar hoy.</p>}
    {!a && !investing && <small>El saldo inicial no cuenta como ingreso. Si no lo sabés, dejalo vacío.</small>}
    <details className={styles.extra}>
      <summary>{!a ? 'Fecha del saldo y más detalles' : 'Más detalles'}</summary>
      <div className={styles.stack}>
        {!a && <DateTime label="Saldo al día y hora de Argentina" />}
        {!investing && <label>Entidad (opcional)<input name="bank" maxLength={160} defaultValue={a?.bank} /></label>}
        <Notes value={a?.notes} />
      </div>
    </details>
    {a && <Check name="archived" checked={a.archived}>Archivar y conservar el historial</Check>}
  </>);
}

function CardForm({ card, form }: { card?: Card; form: DialogBody }) {
  return form(f => ({ cards: [{
    ...card, label: field(f, 'label'), archived: f.has('archived'), id: card?.id ?? id(),
    bank: written(f, 'bank'), holder: written(f, 'holder'),
    additional: field(f, 'additional').split(',').map(v => v.trim()).filter(Boolean),
  }] }), <>
    <label>Nombre o alias<input name="label" maxLength={160} required defaultValue={card?.label} /></label>
    <small>Omití números de tarjeta, códigos y claves.</small>
    <label>Entidad (opcional)<input name="bank" maxLength={160} defaultValue={card?.bank} /></label>
    <details className={styles.extra}><summary>Titular y adicionales</summary>
      <div className={styles.stack}>
        <label>Alias del titular<input name="holder" maxLength={160} defaultValue={card?.holder} /></label>
        <label>Alias de los adicionales, separados por comas<input name="additional" defaultValue={card?.additional?.join(', ')} /></label>
      </div>
    </details>
    {card && <Check name="archived" checked={card.archived}>Archivar tarjeta</Check>}
  </>);
}

function LoanForm({ workspace, editor, form }: {
  workspace: Workspace; editor: Extract<AssetEditor, { type: 'loan' }>; form: DialogBody;
}) {
  const { loan } = editor;
  const { data, period } = workspace;
  const [currency, setCurrency] = useState<Currency>(loan?.currency ?? 'ARS');
  const [count, setCount] = useState(loan && !editor.addInstallment ? 0 : 1);
  const existing = loan ? data.movements.filter(m => m.loanId === loan.id && m.kind === 'loan' && !m.cancelled) : [];
  const last = existing.sort((a, b) => (b.installment ?? 0) - (a.installment ?? 0))[0];
  const initial = last ? addMonths(last.period, 1) : period;
  function build(f: FormData): FinanceChanges {
    const value: Loan = {
      ...loan, id: loan?.id ?? id(), label: field(f, 'label'), currency, bank: written(f, 'bank'), principal: readAmount(f, 'principal'),
      type: field(f, 'type') as Loan['type'], total: numeric(f, 'total'), paid: numeric(f, 'paid'),
      lastPaid: optionalAmount(f, 'lastPaid'), debt: optionalAmount(f, 'debt'), referenceDate: written(f, 'referenceDate'), notes: written(f, 'notes'),
      archived: f.has('archived'), interest: optionalAmount(f, 'interest'),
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
      <label>Entidad (opcional)<input name="bank" maxLength={160} defaultValue={loan?.bank} /></label>
      <label>Modalidad<select name="type" defaultValue={loan?.type}>
        <option value="fixed">Tradicional</option><option value="variable">Variable</option><option value="uva">UVA</option>
      </select></label>
      <CurrencyField value={currency} onChange={setCurrency} locked={!!loan} />
      <Amount label="Capital original" name="principal" value={loan?.principal} />
      <label>Cuotas totales<input name="total" type="number" min="1" max="600" required defaultValue={loan?.total} readOnly={!!existing.length} /></label>
      <label>Ya pagadas antes de usar Salarivo<input name="paid" type="number" min="0" max="600" required defaultValue={loan?.paid ?? 0} readOnly={!!existing.length} /></label>
    </div>
    <h3>{last ? 'Más cuotas' : 'Próximas cuotas'}</h3>
    <p className={styles.hint}>Cargá solo las que conozcas. Si falta el importe, dejalo vacío o indicá una estimación.</p>
    {Array.from({ length: count }, (_, i) => <fieldset className={styles.schedule} key={i}>
      <legend>Cuota {last?.installment ? last.installment + i + 1 : 'a registrar ' + (i + 1)}</legend>
      <div className="field-row">
        <Amount label="Importe confirmado" name={'amount' + i} optional />
        <Amount label="Referencia estimada" name={'reference' + i} optional />
        <label>¿En qué mes la vas a pagar?<input type="month" name={'period' + i} required defaultValue={addMonths(initial, i)} /></label>
        <label>Vencimiento<input type="date" name={'due' + i} /></label>
        <label>Si solo conocés el mes<input type="month" name={'month' + i} /></label>
      </div>
    </fieldset>)}
    <div className={styles.actions}>
      {count < 299 && <button className="button secondary" type="button" onClick={() => setCount(count + 1)}>+ Cuota</button>}
      {!!count && <button className="text-button" type="button" onClick={() => setCount(count - 1)}>Quitar última fila</button>}
    </div>
    <details className={styles.extra}>
      <summary>Última cuota, deuda, intereses y notas</summary>
      <div className="field-row">
        <Amount label="Última cuota pagada" name="lastPaid" optional value={loan?.lastPaid} />
        <Amount label="Deuda informada" name="debt" optional value={loan?.debt} />
        <Amount label="Intereses informados" name="interest" optional value={loan?.interest} />
        <label>Fecha de referencia<input type="date" name="referenceDate" defaultValue={loan?.referenceDate} /></label>
      </div>
      <Notes value={loan?.notes} />
    </details>
    {loan && <Check name="archived" checked={loan.archived}>Archivar préstamo</Check>}
  </>);
}
