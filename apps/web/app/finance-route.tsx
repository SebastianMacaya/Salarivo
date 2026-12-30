import {
  findInstitution, isCardLine, settlementResult,
  type Card, type Currency, type FinanceData, type HabitEvent, type Movement,
  type MovementView, type Payment, type Transfer,
} from '@salarivo/finance';
import { cardNetwork } from './finance-card-match';
import { cardKinds } from './finance-card-face';
import { kinds, statusLabels } from './finance-controls';
import { BrandMark, NetworkMark, entityColor } from './finance-identity';
import { dateLabel, periodLabel, timestampLabel } from './format';
import { MoneyValue, usePrivacyMode } from './privacy-mode';
import { routeFor, transferEffects, type Endpoint, type MoneyRouteData, type RouteRecord } from './finance-route-data';
import s from './finance-route.module.css';

export { routeFor, type Endpoint, type MoneyRouteData, type RouteRecord };

function Arrow() {
  return <svg className={s.arrow} width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M2 10h15m-6-6 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

export function EndpointMark({ endpoint, size = 30 }: { endpoint: Endpoint; size?: number }) {
  const { enabled: hidden } = usePrivacyMode();
  const reserve = endpoint.id.startsWith('reserve:');
  if (hidden || reserve || endpoint.id === 'unknown') return <span className={s.symbol} aria-hidden="true"
    style={{ width: size, height: size }}>{hidden ? '•' : !reserve ? '?' :
      <svg viewBox="0 0 24 24" width="64%" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v3"/><rect x="4" y="10" width="16" height="11" rx="3"/>
      </svg>}</span>;
  const entity = endpoint.entity ?? { label: endpoint.label, institutionId: endpoint.institutionId || 'other',
    appearance: endpoint.color ? { primary: endpoint.color, style: 'solid' } : undefined };
  const card = endpoint.id.startsWith('card:') ? endpoint.entity as Card | undefined : undefined;
  return <span className={s.mark} aria-hidden="true" style={{ borderColor: entityColor(entity) }}>
    <BrandMark entity={entity} size={size}/>
    {card && <span className={s.network}><NetworkMark network={cardNetwork(card)} customNetwork={card.customNetwork}/></span>}
  </span>;
}

function Party({ endpoint, hideLast4, role }: { endpoint: Endpoint; hideLast4?: boolean; role: string }) {
  const { entity, institutionId } = endpoint;
  const institution = findInstitution(institutionId);
  const issuer = institution && !institution.generic ? institution.name : entity?.bank;
  const last = !hideLast4 && entity && 'last4' in entity && entity.last4;
  const type = !entity ? '' : endpoint.id.startsWith('card:') ? cardKinds[(entity as Card).kind ?? 'credit'] :
    'principal' in entity ? 'Préstamo' : 'currency' in entity ? entity.product ?? (
      { bank: 'Cuenta', wallet: 'Billetera', cash: 'Efectivo', investment: 'Inversión', other: 'Cuenta' }[entity.type ?? 'other']) : '';
  return <div className={s.party}>
    <EndpointMark endpoint={endpoint} size={40}/>
    <div><small>{role}</small><strong>{endpoint.label}</strong>
      <small>{[issuer && !endpoint.label.includes(issuer) && issuer, type, endpoint.currency, last && '•• ' + last].filter(Boolean).join(' · ')}</small>
    </div>
  </div>;
}

function Effect({ label, value, currency }: { label: string; value: string; currency: Currency }) {
  return <div className={s.effect}><span>{label}</span><strong>
    <MoneyValue value={value} currency={currency}/></strong></div>;
}

function TransferImpact({ t, route: { from, to } }: { t: Transfer; route: MoneyRouteData }) {
  if (t.reversed) return <p>Transferencia revertida. Se conserva en el historial sin afectar los saldos.</p>;
  if (!from.currency || !to.currency) return <p>Falta identificar una de las cuentas.</p>;
  const { debit, net, result } = transferEffects(t, from.currency, to.currency);
  const invested = from.entity && 'type' in from.entity && from.entity.type === 'investment';
  const contribution = to.entity && 'type' in to.entity && to.entity.type === 'investment';
  return <>
    <Effect label={'Sale de ' + from.label} value={'-' + debit} currency={from.currency}/>
    <Effect label={'Entra en ' + to.label} value={t.received} currency={to.currency}/>
    {t.fee && <Effect label="Comisión incluida en la salida" value={t.fee} currency={from.currency}/>}
    {net && <Effect label="Cambio en el dinero total" value={net} currency={from.currency}/>}
    {t.rate && <small>Cotización · ARS {t.rate.replace('.', ',')} por USD</small>}
    {contribution && <p>El aporte pasa a capital invertido. Su disponibilidad depende de la liquidez de la inversión.</p>}
    {invested && (result && t.capital ? <>
      <Effect label="Capital retirado" value={t.capital} currency={from.currency}/>
      <Effect label="Resultado realizado antes de comisión" value={result} currency={from.currency}/>
    </> : <p>Falta el capital retirado para calcular la ganancia o pérdida.</p>)}
    <small>Transferencia propia. El capital se conserva entre cuentas y solo la comisión cuenta como gasto.</small>
  </>;
}

function MovementImpact({ data, m, payment }: { data: FinanceData; m: Movement; payment?: Payment }) {
  if (m.cancelled || payment?.reversed) return <p>Registro anulado. Se conserva en el historial.</p>;
  if (m.kind === 'control') return <p>Sirve para conciliar el resumen y no cambia el saldo.</p>;
  const payments = payment ? [payment] : data.payments.filter(p => p.movementId === m.id && !p.reversed);
  const view = 'status' in m ? m as MovementView : undefined;
  const incoming = m.kind === 'income' || m.kind === 'refund';
  const loan = m.loanId ? data.loans.find(l => l.id === m.loanId) : undefined;
  const lease = m.housing && data.leases.find(l => l.id === m.housing!.leaseId);
  return <>
    {!!m.reserved && <>
      <Effect label="Reserva inicial" value={m.reserved} currency={m.currency}/>
      {view && <Effect label="Sigue reservado" value={view.reservedRemaining} currency={m.currency}/>}
      <small>{m.released ? 'Reserva liberada.' : 'La reserva separa dinero en la misma cuenta. El débito corresponde al pago.'}</small>
    </>}
    {isCardLine(m) ? <p>{m.kind === 'refund' ? 'El reintegro ajusta la tarjeta. No acredita efectivo en la cuenta.' :
      'El consumo compromete crédito. El dinero sale de la cuenta al pagar el resumen.'}</p> :
      m.housing?.settledExternally ? <p>Pago informado al proveedor, sin débito en una cuenta de Salarivo.</p> :
      !payments.length && !m.released && <p>{view?.status === 'paid' ? 'Sin operación de caja en Salarivo.' :
        incoming ? 'El ingreso previsto todavía no aumenta tu saldo.' : 'Sin débito registrado.'}</p>}
    {payments.map(p => {
      const a = data.accounts.find(x => x.id === p.accountId);
      const debit = p.debit ?? p.amount;
      const card = p.instrumentId && data.cards.find(c => c.id === p.instrumentId && c.accountId === p.accountId);
      return <div key={p.id}>
        <Effect label={(incoming ? 'Entra en ' : 'Sale de ') + (a?.label ?? 'cuenta sin identificar')}
          value={incoming ? debit : '-' + debit} currency={a?.currency ?? m.currency}/>
        {card && <div className={s.instrument}>
          <BrandMark entity={card} size={24}/>{card.label} · {cardKinds[card.kind ?? 'credit']}
          <NetworkMark network={cardNetwork(card)} customNetwork={card.customNetwork}/>
        </div>}
        {p.reflected && <small>Ya reflejado en el saldo. No se aplica de nuevo.</small>}
      </div>;
    })}
    {m.kind === 'statement' && <p>El pago cancela deuda de tarjeta. Los consumos se contabilizan en sus compras.</p>}
    {m.kind === 'income' && m.incomeType === 'loan' && <small>El desembolso aumenta la caja y genera deuda.</small>}
    {loan && m.kind === 'loan' && m.installment && <small>Cuota {m.installment} de {loan.total}</small>}
    {loan && m.kind === 'payoff' && <small>{view?.status === 'paid' ? 'Cancelación registrada' : 'Cancelación prevista'}</small>}
    {loan?.debt && <Effect label="Última deuda informada" value={loan.debt} currency={loan.currency}/>}
    {lease && <small>{lease.label} · {m.housing?.joint ? 'Liquidación conjunta' : 'Servicio independiente'}</small>}
    {view?.remaining && !isCardLine(m) && !m.released && (m.kind === 'statement' || loan || payments.length > 0) &&
      <Effect label={incoming ? 'Por cobrar' : 'Saldo del compromiso'} value={view.remaining} currency={m.currency}/>}
    {view?.committed && view.committed !== '0.00' && <Effect label="Separado del disponible hoy" value={view.committed} currency={m.currency}/>}
  </>;
}

function HabitImpact({ event: e }: { event: HabitEvent }) {
  if (e.cancelled || !e.confirmed) return <p>{e.cancelled ? 'Operación anulada.' : 'Operación sin confirmar.'}</p>;
  if (e.kind === 'manualLoss' || e.kind === 'settlement') return <p>Resultado informado. No genera otro débito en tu cuenta.</p>;
  const impact = { pending: 'Pendiente de conciliar.', held: 'El dinero sigue en la cuenta y queda separado del disponible.',
    debit: 'El débito se aplica al saldo de la cuenta.', linked: 'Se usa la operación vinculada sin descontar dos veces.',
    reflected: 'El saldo ya refleja esta operación.', none: 'Sin cambios en los saldos de cuentas.' };
  return <p>{impact[e.impact]}</p>;
}

type Props = {
  data: FinanceData; record: RouteRecord; payment?: Payment; route?: MoneyRouteData;
  variant?: 'compact' | 'inline' | 'detail';
};

function Detail({ data, record: r, payment, route }: Props & { route: MoneyRouteData }) {
  const transfer = 'fromId' in r;
  const habit = 'unit' in r;
  const amount = payment?.amount ?? (habit ? r.settlement ? settlementResult(r.settlement) :
    r.kind === 'manualLoss' && !r.value.startsWith('-') ? '-' + r.value : r.value :
    !transfer && route.to.id.startsWith('reserve:') ? r.reserved ?? r.amount : r.amount);
  const currency = transfer ? route.from.currency : habit ? r.unit : r.currency;
  const date = payment ? timestampLabel(payment.at) : transfer ? timestampLabel(r.at) :
    habit ? [dateLabel(r.date), r.time].filter(Boolean).join(' · ') : periodLabel(r.period);
  const status = transfer ? r.reversed ? 'Revertida' : 'Transferencia propia' :
    habit ? 'Seguimiento' : [route.to.id.startsWith('reserve:') ? 'Reserva' : kinds[r.kind],
      'status' in r && statusLabels[(r as MovementView).status], r.certainty === 'estimated' && 'Estimado'].filter(Boolean).join(' · ');
  return <div className={s.detail}>
    <small>{status} · {date}</small>
    <div className={s.path}>
      <Party role="Origen" endpoint={route.from} hideLast4={data.settings[0]?.hideLast4}/>
      <div className={s.amount}>{currency && amount !== null ? <MoneyValue value={amount} currency={currency}/> : 'Importe sin confirmar'}<Arrow/></div>
      <Party role="Destino" endpoint={route.to} hideLast4={data.settings[0]?.hideLast4}/>
    </div>
    <div className={s.impact}>
      <strong>¿Cómo afectó a mi dinero?</strong>
      {transfer ? <TransferImpact t={r} route={route}/> :
        habit ? <HabitImpact event={r}/> : <MovementImpact data={data} m={r} payment={payment}/>}
    </div>
  </div>;
}

export function MoneyRoute({ data, record, payment, route, variant = 'compact' }: Props) {
  const { enabled: hidden } = usePrivacyMode();
  if (hidden) return <span className={s.hidden} role="img" aria-label="Recorrido oculto">•••• <Arrow/> ••••</span>;
  const resolved = route ?? routeFor(data, record, payment);
  if (variant === 'detail') return <Detail data={data} record={record} payment={payment} route={resolved}/>;
  const { from, to, instrument } = resolved;
  const compact = variant === 'compact';
  const title = from.label + ' → ' + to.label + (instrument ? ' · ' + instrument.label : '');
  return <span className={compact ? s.compact : s.inline} role="img" aria-label={title} title={title}>
    {compact ? <span className={s.pair}>
      <EndpointMark endpoint={from} size={27}/><EndpointMark endpoint={to} size={27}/>
    </span> : <EndpointMark endpoint={from}/>}
    <span className={s.name}>{from.label}</span>
    <Arrow/>
    {!compact && <EndpointMark endpoint={to}/>}
    <span className={s.name}>{to.label}</span>
  </span>;
}
