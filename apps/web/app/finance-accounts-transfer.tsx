import { useMemo, useState } from 'react';
import { SourcePicker } from './finance-source-picker';
import { BrandMark } from './finance-identity';
import { MoneyRoute } from './finance-route';
import { transferEffects } from './finance-route-data';
import { projectedTransfer, transferChanges } from './finance-route-transfer';
import { convertMoney } from '@salarivo/economic-data';
import { cents, type Account, type Transfer } from '@salarivo/finance';
import { MoneyValue, usePrivacyMode } from './privacy-mode';
import { Amount, DateTime, field, id, localTime, optionalAmount, readAmount, readTime, written, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';
import styles from './finance.module.css';

function transferAmounts(f: FormData, from: Account, to: Account, original?: Transfer) {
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
  return { amount, received, rate, fee, capital, reference: written(f, 'reference'), at: readTime(f, original?.at) };
}

function initialFields(transfer?: Transfer) {
  const fields = new FormData();
  if (transfer) {
    for (const key of ['amount', 'fee', 'capital', 'rate', 'received', 'reference'] as const) {
      if (transfer[key]) fields.set(key, transfer[key]);
    }
    fields.set('mode', transfer.rate ? 'rate' : 'received');
    fields.set('at', localTime(transfer.at));
  } else fields.set('useNow', '');
  return fields;
}

export function TransferForm({ workspace, account, transfer, form }: {
  workspace: Workspace; account?: Account; transfer?: Transfer; form: DialogBody;
}) {
  const {data,open,summary}=workspace;
  const { enabled: hidden } = usePrivacyMode();
  const accounts = data.accounts.filter(a => !a.archived || a.id === transfer?.fromId || a.id === transfer?.toId);
  const [fromId, setFrom] = useState(transfer?.fromId ?? account?.id ?? accounts[0]?.id);
  const [toId, setTo] = useState(transfer?.toId ?? accounts.find(a => a.id !== fromId)?.id);
  const from = accounts.find(a => a.id === fromId);
  const to = accounts.find(a => a.id === toId);
  const [fields, setFields] = useState(() => initialFields(transfer));
  const byRate = field(fields, 'mode') === 'rate';
  const preview = useMemo(() => {
    if (!from || !to || from === to) return;
    try {
      const next = { id: 'preview', fromId: from.id, toId: to.id, ...transferAmounts(fields, from, to, transfer) };
      return { next, ...transferEffects(next, from.currency, to.currency), ...projectedTransfer(data, summary, next, transfer) };
    } catch { return; }
  }, [fields, from, to, data, summary, transfer]);
  if (hidden) return <p>Mostrá los importes para revisar el efecto sobre tus cuentas.</p>;
  if (transfer && data.habitEvents.some(e => !e.cancelled && e.transferId === transfer.id)) {
    return <p>Esta transferencia está vinculada a un seguimiento. Revisá el vínculo en Hábitos antes de corregirla.</p>;
  }
  if (!from || !to) return <div className={styles.stack}>
    <p>Necesitás dos cuentas activas para registrar una transferencia.</p>
    <button type="button" className="button primary" onClick={() => open({ type: 'account' })}>Agregar cuenta</button>
  </div>;
  const cross = from.currency !== to.currency;
  function choose(origin: Account, destination: Account) {
    const next = new FormData();
    fields.forEach((v, k) => next.set(k, v));
    if (origin.currency !== from?.currency) {
      next.delete('amount');
      next.delete('fee');
    }
    if (origin.id !== from?.id) next.delete('capital');
    if (origin.currency !== from?.currency || destination.currency !== to?.currency) next.delete('received');
    setFields(next);
    setFrom(origin.id);
    setTo(destination.id);
  }
  return form(f => {
    const next = { id: id(), fromId: from.id, toId: to.id, ...transferAmounts(f, from, to, transfer) };
    return transferChanges(data, next, id, transfer);
  }, <>
    {transfer && <div className={styles.note}>
      <small>Vas a reemplazar esta operación. La anterior quedará como revertida en el historial.</small>
      <MoneyRoute data={data} record={transfer} variant="inline"/>
      <MoneyValue value={transfer.amount} currency={data.accounts.find(a => a.id === transfer.fromId)?.currency}/>
    </div>}
    <SourcePicker workspace={workspace} accounts={accounts} name="from" required label="Desde" value={fromId}
      onChange={id => choose(accounts.find(a => a.id === id)!, id === toId ? from : to)}/>
    <button type="button" className="button compact" onClick={() => choose(to, from)}>⇅ Intercambiar cuentas</button>
    <SourcePicker workspace={workspace} accounts={accounts.filter(a=>a.id!==fromId)} name="to" required label="Hacia" value={toId}
      onChange={id => choose(from, accounts.find(a => a.id === id)!)}/>
    <div className={styles.stack} onChange={event => {
      const { name, value } = event.target as HTMLInputElement;
      if (name === 'reference') return;
      const draft = new FormData();
      fields.forEach((v, k) => draft.set(k, v));
      draft.set(name, value);
      if (name === 'at') draft.delete('useNow');
      setFields(draft);
    }}>
      <Amount key={from.currency} label={'Importe enviado en ' + from.currency} value={field(fields, 'amount')} />
      {cross && <>
        <label>¿Qué dato tenés?<select name="mode" defaultValue={byRate ? 'rate' : 'received'}>
          <option value="received">Cuánto recibí</option><option value="rate">Cotización</option>
        </select></label>
        {byRate ? <label>Pesos por dólar<input required name="rate" inputMode="decimal" maxLength={23} placeholder="Sin separador de miles"
          defaultValue={field(fields, 'rate').replace('.', ',')}/></label>
          : <Amount key={to.currency} label={'Importe recibido en ' + to.currency} name="received" value={field(fields, 'received')} />}
      </>}
      {from.type === 'investment' && <>
        <Amount key={from.id} label={'Capital retirado en ' + from.currency + ' (opcional)'} name="capital" optional value={field(fields, 'capital')} />
        <small>Indicá el costo original de lo que retiraste. Permite distinguir el capital de la ganancia o pérdida.</small>
      </>}
      <label>Referencia (opcional)<input name="reference" maxLength={100} defaultValue={transfer?.reference} /></label>
      <details className={styles.extra}><summary>Fecha y comisión</summary>
        <div className={styles.stack}>
          <DateTime value={transfer?.at}/>
          <Amount key={from.currency} name="fee" label={'Comisión adicional en ' + from.currency + ' (opcional)'} optional value={field(fields, 'fee')} />
        </div>
      </details>
    </div>
    {preview && <div className={styles.note} role="status">
      <MoneyRoute data={data} record={preview.next} variant="inline"/>
      <div className={styles.line}>Sale de {from.label}<MoneyValue value={preview.debit} currency={from.currency} /></div>
      <div className={styles.line}>Entra en {to.label}<MoneyValue value={preview.next.received} currency={to.currency} /></div>
      {preview.changes.map(({ account: a, before, after }) => <div key={a.id} className={styles.line}>
        <BrandMark entity={a} size={30}/><strong>{a.label}</strong>
        {before == null || after == null ? 'Sin saldo registrado' : <span>Antes <MoneyValue value={before} currency={a.currency}/>
          {' → Después '}<MoneyValue value={after} currency={a.currency}/></span>}
      </div>)}
      {preview.totals.map(({ currency, before, after, available }) => <div key={currency}>
        {before && after && <div className={styles.line}>{preview.changes.length === 2 ? 'Total entre las dos cuentas' : 'Total de cuentas afectadas'}
          <span><MoneyValue currency={currency} value={before}/> → <MoneyValue currency={currency} value={after}/></span></div>}
        {available && available.before !== available.after && <div className={styles.line}>Disponible hoy
          <span><MoneyValue currency={currency} value={available.before}/> → <MoneyValue currency={currency} value={available.after}/></span></div>}
      </div>)}
      <small>Estimación sobre saldos actuales. Un saldo registrado después de la operación ya refleja ese movimiento.</small>
      {preview.result && <div className={styles.line}>Resultado antes de comisión<MoneyValue value={preview.result} currency={from.currency} /></div>}
    </div>}
    <small>Estás moviendo dinero entre tus propias cuentas. Solo se registra en Salarivo. La comisión se descuenta en origen.</small>
  </>, transfer ? 'Confirmar corrección' : undefined);
}
