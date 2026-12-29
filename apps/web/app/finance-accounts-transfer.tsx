import { useState } from 'react';
import { SourcePicker } from './finance-source-picker';
import { BrandMark } from './finance-identity';
import { convertMoney } from '@salarivo/economic-data';
import { cents, decimal, type Account } from '@salarivo/finance';
import { MoneyValue } from './privacy-mode';
import { Amount, DateTime, field, id, optionalAmount, readAmount, readTime, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';
import styles from './finance.module.css';

function transferAmounts(f: FormData, from: Account, to: Account) {
  const amount = readAmount(f);
  if (cents(amount) <= 0n) throw new Error('Ingresá un importe mayor que cero.');
  const fee = optionalAmount(f, 'fee');
  const capital = from.type === 'investment' ? optionalAmount(f, 'capital') : undefined;
  const cross = from.currency !== to.currency;
  const rate = cross && field(f, 'mode') === 'rate' ? field(f, 'rate').replace(',', '.') : undefined;
  let received = amount;
  if (rate !== undefined) {
    if (!/^(0|[1-9]\d{0,9})(\.\d{1,12})?$/.test(rate) || !/[1-9]/.test(rate)) {
      throw new Error('Ingresá una cotización positiva en pesos por dólar, sin separador de miles.');
    }
    received = convertMoney({
      amount, fromCurrencyCode: from.currency, toCurrencyCode: to.currency,
      rate: { baseCurrencyCode: 'USD', quoteCurrencyCode: 'ARS', value: rate },
    }, 'aggregate')!;
  } else if (cross) received = readAmount(f, 'received');
  if (cents(received) <= 0n) throw new Error('Revisá el importe que recibiste en destino.');
  return { amount, received, rate, fee, capital, at:readTime(f) };
}

export function TransferForm({ workspace, account, form }: {
  workspace: Workspace; account?: Account; form: DialogBody;
}) {
  const {data,open,summary}=workspace;
  const accounts = data.accounts.filter(a => !a.archived);
  const [fromId, setFrom] = useState(account?.id ?? accounts[0]?.id);
  const [toId, setTo] = useState(accounts.find(a => a.id !== fromId)?.id);
  const from = accounts.find(a => a.id === fromId);
  const to = accounts.find(a => a.id === toId);
  const [byRate, setByRate] = useState(false);
  const [preview, setPreview] = useState<ReturnType<typeof transferAmounts>>();
  if (!from || !to) return <div className={styles.stack}>
    <p>Necesitás dos cuentas activas para registrar una transferencia.</p>
    <button type="button" className="button primary" onClick={() => open({ type: 'account' })}>Agregar cuenta</button>
  </div>;
  const cross = from.currency !== to.currency;
  const before = (a: Account) => summary.accounts.find(p=>p.id===a.id)?.amount;
  function impact(a:Account,amount:bigint) {
    const at=summary.accounts.find(p=>p.id===a.id)?.at;
    return preview && at && Date.parse(preview.at)<=Date.parse(at) ? 0n : amount;
  }
  const debit = preview ? impact(from,cents(preview.amount)+cents(preview.fee??'0')) : 0n;
  const received = preview ? impact(to,cents(preview.received)) : 0n;
  function projection(a:Account,change:bigint){
    const balance=before(a);
    return <div className={styles.line}>
      <BrandMark entity={a} size={30}/><strong>{a.label}</strong>
      {balance==null?'Sin saldo registrado':<span>Antes <MoneyValue value={balance} currency={a.currency}/> → Después <MoneyValue value={decimal(cents(balance)+change)} currency={a.currency}/></span>}
    </div>;
  }
  const total = !cross && before(from)!=null && before(to)!=null ? cents(before(from)!)+cents(before(to)!) : undefined;
  return form(f => {
    if (from.id === to.id) throw new Error('Elegí dos cuentas diferentes.');
    return { transfers: [{ id: id(), fromId: from.id, toId: to.id, ...transferAmounts(f, from, to) }] };
  }, <>
    <SourcePicker workspace={workspace} accounts={accounts} name="from" required label="Desde" value={fromId} onChange={id=>{
      if (id===toId) setTo(fromId);
      setFrom(id);setPreview(undefined);
    }}/>
    <button type="button" className="button compact" onClick={()=>{setFrom(to.id);setTo(from.id);setPreview(undefined);}}>⇅ Intercambiar cuentas</button>
    <SourcePicker workspace={workspace} accounts={accounts.filter(a=>a.id!==fromId)} name="to" required label="Hacia" value={toId}
      onChange={id=>{setTo(id);setPreview(undefined);}}/>
    <div className={styles.stack} key={from.id + to.id} onChange={event => {
      const target = event.target as HTMLInputElement;
      if (target.name === 'mode') return setPreview(undefined);
      try {
        const fields = new FormData(target.form!);
        if(target.name==='at') fields.delete('useNow');
        setPreview(transferAmounts(fields,from,to));
      }
      catch { setPreview(undefined); }
    }}>
      <Amount label={'Importe enviado en ' + from.currency} />
      {cross && <>
        <label>¿Qué dato tenés?<select name="mode" value={byRate ? 'rate' : 'received'} onChange={e => setByRate(e.target.value === 'rate')}>
          <option value="received">Cuánto recibí</option><option value="rate">Cotización</option>
        </select></label>
        {byRate ? <label>Pesos por dólar<input required name="rate" inputMode="decimal" maxLength={23} placeholder="Sin separador de miles" /></label>
          : <Amount label={'Importe recibido en ' + to.currency} name="received" />}
      </>}
      {from.type === 'investment' && <>
        <Amount label={'Capital retirado en ' + from.currency + ' (opcional)'} name="capital" optional />
        <small>Indicá el costo original de lo que retiraste. Permite distinguir el capital de la ganancia o pérdida.</small>
      </>}
      <details className={styles.extra}><summary>Fecha y comisión</summary>
        <div className={styles.stack}>
          <DateTime />
          <Amount name="fee" label={'Comisión adicional en ' + from.currency + ' (opcional)'} optional />
        </div>
      </details>
    </div>
    {preview && <div className={styles.note} role="status">
      <div className={styles.line}>Sale de {from.label}<MoneyValue value={decimal(cents(preview.amount) + cents(preview.fee ?? '0'))} currency={from.currency} /></div>
      <div className={styles.line}>Entra en {to.label}<MoneyValue value={preview.received} currency={to.currency} /></div>
      {projection(from,-debit)}{projection(to,received)}
      {total!==undefined && <div className={styles.line}>Total entre las dos cuentas
        <span><MoneyValue currency={from.currency} value={decimal(total)}/> → <MoneyValue currency={from.currency} value={decimal(total-debit+received)}/></span></div>}
      <small>Estimación sobre saldos actuales. Un saldo registrado después de la operación ya refleja ese movimiento.</small>
      {preview.capital && <div className={styles.line}>Resultado antes de comisión<MoneyValue value={decimal(cents(preview.amount) - cents(preview.capital))} currency={from.currency} /></div>}
    </div>}
    <small>Solo se registra en Salarivo. La transferencia entre tus cuentas no cuenta como ingreso ni como gasto.</small>
  </>);
}
