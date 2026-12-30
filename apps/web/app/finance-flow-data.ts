import { buenosAiresDate, cents, consumptionAmount, financialPeriod, habitInstant, movementParts,
  type Currency, type FinanceData, type MovementView, type Payment, type Transfer, type HabitEvent } from '@salarivo/finance';

export const flowLabels = {
  income: 'Ingresos', yield: 'Rendimientos', refund: 'Reintegros', loan: 'Préstamos recibidos',
  expense: 'Gastos pagados', debt: 'Pago de deudas', transfer: 'Entre cuentas', exchange: 'Cambio de moneda',
  investment: 'Aportes', withdrawal: 'Rescates', fee: 'Comisiones', habit: 'Fondos destinados', purchase: 'Consumos',
};

type Kind = keyof typeof flowLabels;
type Leg = {
  record: MovementView | Transfer | HabitEvent; payment?: Payment;
  kind: Kind; day: string; period: string; currency: Currency; amount: bigint;
  from?: string; to?: string; category?: string | null;
  // A conversion has one leg per currency. It is never an external income or a purchase.
  side: 'in' | 'out' | 'both';
};

export function cashLegs(data: FinanceData, items: MovementView[], asOf: string) {
  const accounts = new Map(data.accounts.map(a => [a.id,a]));
  const movements = new Map(items.map(m => [m.id,m]));
  const legs: Leg[] = [];
  const days = new Map<string,string>();
  const periodOf = (day:string) => {
    if (!days.has(day)) days.set(day,financialPeriod(day,data.settings));
    return days.get(day)!;
  };
  for (const p of data.payments) {
    if (p.reversed || p.at > asOf) continue;
    const m = movements.get(p.movementId), a = accounts.get(p.accountId);
    if (!m || !a || m.cancelled) continue;
    const incoming = m.kind === 'income' || m.kind === 'refund';
    const kind = m.kind === 'income' ? m.incomeType === 'loan' ? 'loan' :
      m.incomeType === 'yield' || m.incomeType === 'interest' ? 'yield' : 'income' :
      m.kind === 'refund' ? 'refund' : m.kind === 'expense' ? 'expense' : 'debt';
    const day = buenosAiresDate(p.at);
    for (const part of movementParts(m,p.debit ?? p.amount)) {
      if (part.amount === null || !cents(part.amount)) continue;
      legs.push({record:m,payment:p,kind,day,period:periodOf(day),currency:a.currency,amount:cents(part.amount),
        category:part.categoryId,...(incoming ? {to:a.id} : {from:a.id}),side:incoming ? 'in' : 'out'});
    }
  }
  for (const t of data.transfers) {
    if (t.reversed || t.at > asOf) continue;
    const a = accounts.get(t.fromId), b = accounts.get(t.toId);
    if (!a || !b) continue;
    const day = buenosAiresDate(t.at);
    const base = {record:t,day,period:periodOf(day),from:a.id,to:b.id};
    const same = a.currency === b.currency;
    const kind = a.type === 'investment' ? 'withdrawal' : b.type === 'investment' ? 'investment' : same ? 'transfer' : 'exchange';
    legs.push({...base,kind,amount:cents(t.amount),currency:a.currency,side:same ? 'both' : 'out'});
    if (!same) legs.push({...base,kind,amount:cents(t.received),currency:b.currency,side:'in'});
    if (t.fee && cents(t.fee)) legs.push({...base,to:undefined,kind:'fee',side:'out',amount:cents(t.fee),currency:a.currency});
  }
  for (const e of data.habitEvents) {
    const at = habitInstant(e);
    if (e.unit === 'USDT' || e.impact !== 'debit' || !e.accountId || e.cancelled || !e.confirmed || e.movementId ||
      e.transferId || e.parentId || at === null || at > Date.parse(asOf) || !['wallet','allocated'].includes(e.kind)) continue;
    legs.push({record:e,kind:'habit',day:e.date,period:periodOf(e.date),side:'out',from:e.accountId,amount:cents(e.value),currency:e.unit});
  }
  return legs;
}

export function consumptionLegs(items: MovementView[]) {
  const legs: Leg[] = [];
  for (const m of items) {
    const amount = consumptionAmount(m);
    if (amount === null) continue;
    const credit = cents(amount) < 0n;
    for (const part of movementParts(m,amount)) {
      if (!part.amount) continue;
      legs.push({record:m,day:m.date ?? '',period:m.period,category:part.categoryId,kind:credit ? 'refund' : 'purchase',
        side:credit ? 'in' : 'out',currency:m.currency,amount:cents(part.amount) * (credit ? -1n : 1n)});
    }
  }
  return legs;
}

export type FlowLeg = Leg;
export function forAccount(leg:Leg, id:string) {
  return !id || (leg.side !== 'in' && leg.from === id) || (leg.side !== 'out' && leg.to === id);
}

export function totals(legs:Leg[], account = '') {
  let incoming = 0n, outgoing = 0n, internal = 0n, income = 0n, spending = 0n, fees = 0n, debt = 0n;
  for (const l of legs) {
    if (!forAccount(l,account)) continue;
    if (l.side !== 'out' && (!account || account === l.to)) incoming += l.amount;
    if (l.side !== 'in' && (!account || account === l.from)) outgoing += l.amount;
    if (l.from && l.to) internal += l.amount;
    if (l.kind === 'income' || l.kind === 'yield') income += l.amount;
    if (l.kind === 'fee') fees += l.amount;
    if (l.kind === 'expense' || l.kind === 'purchase') spending += l.amount;
    if (l.kind === 'debt') debt += l.amount;
  }
  return {incoming,outgoing,internal,income,spending,fees,debt,net:incoming-outgoing};
}
