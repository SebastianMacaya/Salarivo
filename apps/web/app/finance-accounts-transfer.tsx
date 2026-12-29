import { useState } from 'react';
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
  return { amount, received, rate, fee, capital };
}

export function TransferForm({ workspace: { data, open }, account, form }: {
  workspace: Workspace; account?: Account; form: DialogBody;
}) {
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
  const options = (items: Account[]) => items.map(a => <option key={a.id} value={a.id}>{a.label} · {a.currency}</option>);
  return form(f => {
    if (from.id === to.id) throw new Error('Elegí dos cuentas diferentes.');
    return { transfers: [{ id: id(), fromId: from.id, toId: to.id, at: readTime(f), ...transferAmounts(f, from, to) }] };
  }, <>
    <label>Desde<select required name="from" value={fromId} onChange={e => {
      if (e.target.value === toId) setTo(fromId);
      setFrom(e.target.value);
      setPreview(undefined);
    }}>{options(accounts)}</select></label>
    <label>Hacia<select required name="to" value={toId} onChange={e => {
      setTo(e.target.value);
      setPreview(undefined);
    }}>{options(accounts.filter(a => a.id !== fromId))}</select></label>
    <div className={styles.stack} key={from.id + to.id} onChange={event => {
      const target = event.target as HTMLInputElement;
      if (target.name === 'mode') return setPreview(undefined);
      try { setPreview(transferAmounts(new FormData(target.form!), from, to)); }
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
      {preview.capital && <div className={styles.line}>Resultado antes de comisión<MoneyValue value={decimal(cents(preview.amount) - cents(preview.capital))} currency={from.currency} /></div>}
    </div>}
    <small>Solo se registra en Salarivo. La transferencia entre tus cuentas no cuenta como ingreso ni como gasto.</small>
  </>);
}
