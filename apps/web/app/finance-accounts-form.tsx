import { useState } from 'react';
import {
  addMonths, cents, type Account, type Appearance, type Currency, type FinanceChanges, type Loan, type Movement,
} from '@salarivo/finance';
import {
  Amount, Check, CurrencyField, DateTime, Notes, field, id, numeric, optionalAmount, readAmount, readTime, written,
  type Editor, type Workspace,
} from './finance-controls';
import { AccountFace, preference } from './finance-wallet';
import { AppearanceEditor, InstitutionPicker, institutionOf } from './finance-identity';
import { findInstitution } from './finance-institutions';
import { accountTypes, liquidityLabels } from './finance-accounts';
import { BalanceForm } from './finance-accounts-balance';
import { TransferForm } from './finance-accounts-transfer';
import { CardForm, IssuerPicker, issuerFields } from './finance-card-form';
import type { DialogBody } from './finance-entry';
import styles from './finance.module.css';

type AssetEditor = Extract<Editor, { type: 'account' | 'balance' | 'transfer' | 'card' | 'loan' }>;
type Liquidity = NonNullable<NonNullable<Account['investment']>['liquidity']>;

export function AssetForm({ editor, workspace, form }: { editor: AssetEditor; workspace: Workspace; form: DialogBody }) {
  switch (editor.type) {
    case 'account': return <AccountForm workspace={workspace} editor={editor} form={form} />;
    case 'balance': return <BalanceForm workspace={workspace} editor={editor} form={form} />;
    case 'transfer': return <TransferForm workspace={workspace} account={editor.account} transfer={editor.transfer} form={form} />;
    case 'card': return <CardForm workspace={workspace} editor={editor} form={form} />;
    case 'loan': return <LoanForm workspace={workspace} editor={editor} form={form} />;
  }
}

function AccountForm({ editor, workspace, form }: { workspace: Workspace; editor: Extract<AssetEditor, { type: 'account' }>; form: DialogBody }) {
  const a = editor.account;
  const prefs = workspace.data.settings[0];
  const [institutionId,select] = useState(a ? a.institutionId ?? institutionOf(a)?.id ?? (a.bank?'other':'') : '');
  const [appearance,paint] = useState<Appearance|undefined>(a?.appearance);
  const [bank,setBank] = useState(a?.bank ?? '');
  const [name,rename] = useState(a?.label);
  const [product,setProduct] = useState(a?.product ?? '');
  const [balance,setBalance] = useState('');
  const [last4,setDigits] = useState(a?.last4 ?? '');
  const [currency, setCurrency] = useState<Currency>(a?.currency ?? 'ARS');
  const [type, setType] = useState<NonNullable<Account['type']>>(a?.type ?? (editor.investment ? 'investment' : 'other'));
  const [liquidity, setLiquidity] = useState<Liquidity>(a?.investment?.liquidity ?? 'excluded');
  const investing = type === 'investment';
  const canInclude = !investing || liquidity === 'immediate';
  const [include, setInclude] = useState(investing ? canInclude && a?.excluded === false : !a?.excluded);
  const issuer = findInstitution(institutionId);
  const suggested = (issuer?.id==='other' ? bank : issuer?.name) || '';
  const label = name ?? (suggested && type==='bank' && !issuer?.generic ? suggested + (currency==='ARS'?' · Pesos':' · Dólares') : suggested);
  const selected = workspace.summary.accounts.find(item=>item.id===a?.id);
  const draft = {label, type, currency, bank:bank.trim()||undefined, institutionId:institutionId||undefined,
    appearance, last4:last4||undefined, product:product.trim()||undefined};
  function choose(key:string) {
    const next = findInstitution(key);
    select(key);
    setBank(next?.generic ? '' : next?.name ?? '');
    if (!a) {
      const nextType = editor.investment ? 'investment' : next?.kind ?? 'other';
      setType(nextType);setInclude(nextType!=='investment');
      if (key==='dolares') setCurrency('USD');
      setProduct(nextType===next?.kind ? next.products[0] ?? '' : '');
    }
  }
  const products = [...new Set([...(issuer?.products ?? []),...investing ? ['Inversión','Fondo común de inversión','Plazo fijo','Criptomonedas'] :
    type==='bank' ? ['Caja de ahorro','Cuenta corriente'] : [accountTypes[type]]])];
  const current = () => {
    if(a) return selected?.amount ?? null;
    const data = new FormData();data.set('amount',balance);
    try {return readAmount(data,'amount',!investing);} catch {return null;}
  };
  const preview = <AccountFace account={{...draft,id:a?.id??''}} amount={current()} hideLast4={prefs?.hideLast4} />;
  return form(f => {
    const account: Account = {
      ...a, ...draft, type:a && !a.type && type==='other' ? undefined : type, id: a?.id ?? id(), label: field(f, 'label'),
      alias:written(f,'alias'), favorite:f.has('favorite'), hidden:!f.has('show'),
      order:written(f,'order')?numeric(f,'order'):undefined, notes: written(f, 'notes'), archived: f.has('archived'),
      excluded: !canInclude || !include,
      investment: investing ? {
        capital: optionalAmount(f, 'capital'), maturity: written(f, 'maturity'),
        liquidity, withdrawable: optionalAmount(f, 'withdrawable'),
      } : undefined,
    };
    if (!account.label) throw new Error('Escribí un nombre para identificar la cuenta.');
    const changes: FinanceChanges = { accounts:[account] };
    const settings = preference(workspace.data);
    for (const key of ['expenseAccountId','incomeAccountId'] as const) {
      if(f.has(key)) settings[key]=account.id;
      else if(settings[key]===account.id) settings[key]=undefined;
      if(settings[key]!==prefs?.[key]) changes.settings=[settings];
    }
    if (!a && written(f, 'amount')) {
      const amount = readAmount(f, 'amount', !investing);
      if (account.investment?.withdrawable && cents(account.investment.withdrawable) > cents(amount)) {
        throw new Error('El monto para retirar supera el valor de la inversión.');
      }
      return { ...changes, balances: [{ id: id(), accountId: account.id, at: readTime(f), amount }] };
    }
    return changes;
  }, <>
    <InstitutionPicker value={institutionId} onChange={choose}/>
    {institutionId==='other' && <label>Nombre de la entidad<input name="bank" maxLength={160} value={bank} onChange={e=>setBank(e.target.value)}/></label>}
    <label>{investing ? 'Nombre de la inversión' : 'Nombre de la cuenta'}
      <input required name="label" maxLength={160} value={label} onChange={e=>rename(e.target.value)} placeholder={investing ? 'Ej. Plazo fijo' : 'Ej. Mi billetera'} /></label>
    <div className="field-row">
      {!editor.investment && !a?.investment && <label>¿Dónde tenés el dinero?
        <select name="type" value={type} onChange={e => {
          const next = e.target.value as typeof type;
          if ((next === 'investment') !== investing) setInclude(false);
          setType(next); setProduct('');
        }}>{Object.entries(accountTypes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
      </label>}
      <CurrencyField value={currency} onChange={setCurrency} locked={!!a} />
    </div>
    <div className="field-row">
      {!a && <label>{investing ? 'Valor actual' : '¿Cuánto dinero tenés?'} · {currency}
        <input name="amount" required={investing} inputMode="decimal" maxLength={26} value={balance} placeholder="0,00" onChange={e=>setBalance(e.target.value)}/></label>}
      <label>Producto (opcional)<input list="account-products" name="product" maxLength={160} value={product}
        placeholder={products[0]} onChange={e=>setProduct(e.target.value)}/>
        <datalist id="account-products">{products.map(p=><option value={p} key={p}/>)}</datalist>
      </label>
    </div>
    {type==='wallet' && <small>Si el saldo genera intereses, registralo una sola vez en esta billetera.</small>}
    {investing && <>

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
    {preview}
    <details className={styles.extra}><summary>Personalizar apariencia</summary>
      <AppearanceEditor institutionId={institutionId} value={appearance} onChange={paint}/>
    </details>
    <details className={styles.extra}>
      <summary>{!a ? 'Fecha del saldo y más detalles' : 'Más detalles'}</summary>
      <div className={styles.stack}>
        {canInclude ? <Check name="include" checked={include} onChange={setInclude}>Incluir en mi dinero disponible</Check>
          : <p className={styles.note}>Vas a verla en tus inversiones. Queda fuera de lo que podés gastar hoy.</p>}
        {!a && !investing && <small>El saldo inicial no cuenta como ingreso. Si no lo sabés, dejalo vacío.</small>}
        {!a && <DateTime label="Saldo al día y hora de Argentina" />}
        <Check name="show" checked={!a?.hidden}>Mostrar en el resumen</Check>
        <Check name="favorite" checked={a?.favorite}>Marcar como favorita</Check>
        <Check name="expenseAccountId" checked={!!a && prefs?.expenseAccountId===a.id}>Preferida para gastos</Check>
        <Check name="incomeAccountId" checked={!!a && prefs?.incomeAccountId===a.id}>Preferida para ingresos</Check>
        <div className="field-row">
          <label>Alias interno<input name="alias" maxLength={160} defaultValue={a?.alias}/></label>
          <label>Orden<input name="order" type="number" min="0" max="2147483647" defaultValue={a?.order}/></label>
          <label>Últimos 4 dígitos (opcional)<input name="last4" type={prefs?.hideLast4?'password':'text'} inputMode="numeric" autoComplete="off"
            pattern="[0-9]{4}" maxLength={4} value={last4} onChange={e=>setDigits(e.target.value)}/></label>
        </div>
        <small>Ocultarla solo cambia el resumen. Excluirla del disponible también cambia el saldo inicial de las proyecciones que usan tu saldo real. Cada compromiso se puede excluir por separado. Archivarla conserva su historial.</small>
        <Notes value={a?.notes} />
      </div>
    </details>
    {a && <Check name="archived" checked={a.archived}>Archivar y conservar el historial</Check>}
  </>);
}

function LoanForm({ workspace, editor, form }: {
  workspace: Workspace; editor: Extract<AssetEditor, { type: 'loan' }>; form: DialogBody;
}) {
  const { loan } = editor;
  const [issuer, setIssuer] = useState(() => issuerFields(loan));
  const { data, period } = workspace;
  const [currency, setCurrency] = useState<Currency>(loan?.currency ?? 'ARS');
  const [count, setCount] = useState(loan && !editor.addInstallment ? 0 : 1);
  const existing = loan ? data.movements.filter(m => m.loanId === loan.id && m.kind === 'loan' && !m.cancelled) : [];
  const last = existing.sort((a, b) => (b.installment ?? 0) - (a.installment ?? 0))[0];
  const initial = last ? addMonths(last.period, 1) : period;
  function build(f: FormData): FinanceChanges {
    const value: Loan = {
      ...loan, ...issuer, id: loan?.id ?? id(), label: field(f, 'label'), currency, principal: readAmount(f, 'principal'),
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
    <details className={styles.extra}><summary>Entidad del préstamo{issuer.bank && ' · ' + issuer.bank}</summary>
      <IssuerPicker value={issuer} change={setIssuer} />
    </details>
    <div className="field-row">
      <label>Nombre<input name="label" required maxLength={160} defaultValue={loan?.label} /></label>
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
