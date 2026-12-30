import {
  cents, decimal, findInstitution, isCardLine, matchInstitution, networks,
  type Account, type Card, type Currency, type FinanceData, type HabitEvent, type Loan,
  type Movement, type Payment, type Transfer,
} from '@salarivo/finance';
import { cardIssuer, cardNetwork } from './finance-card-match.ts';

export type Endpoint = {
  id: string; label: string; currency?: Currency; entity?: Account | Card | Loan;
  merchant?: string; institutionId?: string; color?: string;
};
export type MoneyRouteData = { from: Endpoint; to: Endpoint; instrument?: Card };
export type RouteRecord = Movement | Transfer | HabitEvent;

// Display aliases only. A match never updates an imported description, links
// accounts, suggests a category or changes the calculation of a balance.
const words = (s: string) => s.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const shops: [string, string, string[]?][] = [
  ['Mercado Libre', '#f7df45', ['mercadolibre', 'mercado libre argentina']],
  ['PedidosYa', '#d2183f', ['pedidos ya']], ['Netflix', '#a61721'],
  ['YouTube', '#bd282d', ['google youtube', 'you tube']],
  ['Google Play', '#18705b', ['googleplay']], ['Google', '#315c95'],
  ['Apple', '#3c4554', ['apple com bill']], ['Steam', '#244663', ['steampowered', 'steamgames']],
  ['OpenAI', '#23664f', ['chatgpt', 'chat gpt']], ['Roblox', '#364152'],
  ['Personal', '#05769a', ['telecom personal']], ['Samsung', '#283a9b'],
  ['Carrefour', '#20558b'], ['Jumbo', '#34712a'], ['Coto', '#b41920'],
];
const prefixes = shops.flatMap(([label, color, aliases]) => [words(label), ...aliases ?? []]
  .map(key => ({ key, label, color }))).sort((a, b) => b.key.length - a.key.length);

function unknown(destination: boolean): Endpoint {
  return { id: 'unknown', label: destination ? 'Destino sin identificar' : 'Origen sin identificar' };
}

function outside(value: string | undefined, destination: boolean): Endpoint {
  const raw = value?.trim();
  if (!raw) return unknown(destination);
  // A payment processor in a statement descriptor isn't the merchant.
  const name = raw.replace(/^(?:mercado\s*pago|mp|payu|dlo|dlocal)\s*\*+\s*(?=\S)/iu, '');
  const key = words(name);
  if (!key || /^(?:compra|gasto|ingreso|reintegro|pago|transferencia|sin identificar|desconocido|sin detalle|otros?)$/.test(key)) {
    return unknown(destination);
  }
  const institution = findInstitution(name);
  const alias = !institution && prefixes.find(p => key === p.key || key.startsWith(p.key + ' '));
  const label = institution?.name ?? (alias ? alias.label : name);
  return { id: 'merchant:' + words(label), label, merchant: label, institutionId: institution?.id,
    color: alias ? alias.color : undefined };
}

function product(entity: Account | Loan | Card, kind: 'account' | 'card' | 'loan', currency?: Currency): Endpoint {
  const institutionId = kind === 'card' ? cardIssuer(entity) :
    entity.institutionId ?? (findInstitution(entity.bank) ?? matchInstitution(entity.bank || entity.label))?.id;
  let label = entity.label;
  if (kind === 'card') {
    const card = entity as Card;
    const network = card.customNetwork ?? networks.find(n => n.id === cardNetwork(card) && n.id !== 'other')?.name;
    if (network && !words(label).includes(words(network))) label = network + ' · ' + label;
  }
  return { id: kind + ':' + entity.id, label, entity, institutionId, currency };
}

function account(data: FinanceData, id: string | undefined, destination: boolean): Endpoint {
  const entity = id && data.accounts.find(a => a.id === id);
  if (!entity) return unknown(destination);
  const end = product(entity, 'account', entity.currency);
  const same = data.accounts.filter(a => a.label === entity.label);
  if (same.length > 1) {
    const peers = same.filter(a => a.currency === entity.currency);
    const index = peers.length > 1 ? ' ' + (peers.indexOf(entity) + 1) : '';
    end.label = entity.currency + index + ' · ' + entity.label;
  }
  return end;
}

function habitRoute(data: FinanceData, e: HabitEvent): MoneyRouteData {
  const linked = e.transferId ? data.transfers.find(t => t.id === e.transferId) :
    e.movementId ? data.movements.find(m => m.id === e.movementId) : undefined;
  if (linked) return routeFor(data, linked);
  const parent = e.parentId && data.habitEvents.find(p => p.id === e.parentId);
  const wallet = e.wallet || (parent ? parent.wallet : undefined);
  const via = (to: boolean) => e.accountId ? account(data, e.accountId, to) : outside(wallet, to);
  const stage = (label: string) => ({ id: 'stage:' + e.kind, label });
  switch (e.kind) {
    case 'withdrawal': return { from: outside(e.platform, false), to: via(true) };
    case 'deposit': return { from: via(false), to: outside(e.platform, true) };
    case 'conversion': return { from: via(false), to: stage('Conversión · ' + e.unit) };
    case 'allocated': case 'wallet':
      return { from: account(data, e.accountId, false), to: e.impact === 'held'
        ? { id: 'reserve:' + e.id, label: 'Dinero separado' } : outside(wallet || e.platform, true) };
    default: {
      const labels = { opening: 'Saldo inicial', closing: 'Saldo final', kept: 'Dinero conservado', fee: 'Comisión',
        adjustment: 'Ajuste', bonus: 'Bonificación', manualLoss: 'Pérdida', settlement: 'Resultado' };
      return { from: e.platform ? outside(e.platform, false) : via(false), to: stage(labels[e.kind]) };
    }
  }
}

export function routeFor(data: FinanceData, record: RouteRecord, payment?: Payment, payments?: readonly Payment[]): MoneyRouteData {
  if ('fromId' in record) return { from: account(data, record.fromId, false), to: account(data, record.toId, true) };
  if ('unit' in record) return habitRoute(data, record);
  const m = record;
  const incoming = m.kind === 'income' || m.kind === 'refund';
  const card = m.cardId && data.cards.find(c => c.id === m.cardId);
  const loan = m.loanId && data.loans.find(l => l.id === m.loanId);
  const lease = m.housing && data.leases.find(l => l.id === m.housing!.leaseId);
  const provider = m.housing?.joint && lease ? lease.agency || lease.landlord || lease.label : m.housing?.provider;
  const other = outside(m.merchant || provider || m.label, !incoming);
  if (isCardLine(m)) {
    const credit = card ? product(card, 'card', m.currency) : unknown(incoming);
    return incoming ? { from: other, to: credit } : { from: credit, to: other };
  }
  const paid = payment ? [payment] : (payments ?? data.payments).filter(p => p.movementId === m.id && !p.reversed);
  const linked = m.paymentId && data.payments.find(p => p.id === m.paymentId && !p.reversed);
  if (!paid.length && !linked && (m.reservationOnly || m.reserved) && !m.released && !m.cancelled &&
    !m.housing?.settledExternally && !('status' in m && m.status === 'paid')) {
    return { from: account(data, m.reserveAccountId ?? m.accountId, false),
      to: { id: 'reserve:' + m.id, label: 'Reserva · ' + m.label, currency: m.currency } };
  }
  const ids = new Set(paid.map(p => p.accountId));
  const own = ids.size > 1 ? { id: 'multiple', label: 'Varias cuentas' } :
    account(data, paid[0]?.accountId ?? (linked ? linked.accountId : m.accountId), incoming);
  const used = paid[0]?.instrumentId;
  const instrument = used && paid.every(p => p.instrumentId === used) ?
    data.cards.find(c => c.id === used && c.accountId === paid[0].accountId && (c.kind === 'debit' || c.kind === 'prepaid')) : undefined;
  if (incoming) {
    const origin = m.incomeType === 'salary' && !m.merchant ? { id: 'income:salary', label: 'Empleador' } : other;
    return { from: origin, to: own, instrument };
  }
  const due = m.kind === 'statement' || m.kind === 'control' ? card ? product(card, 'card', m.currency) : unknown(true)
    : loan ? product(loan, 'loan', m.currency) : other;
  return { from: own, to: due, instrument };
}

export function transferEffects(t: Transfer, from: Currency, to: Currency) {
  const fee = cents(t.fee ?? '0');
  const sent = cents(t.amount);
  return { debit: decimal(sent + fee), net: from === to ? decimal(cents(t.received) - sent - fee) : undefined,
    result: t.capital === undefined ? undefined : decimal(sent - cents(t.capital)) };
}
