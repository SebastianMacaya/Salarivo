import { cents, decimal, type MovementView } from "./engine.ts";
import type { FinanceData, Movement, Payment } from "./model.ts";

const normalized = (value?:string) => value?.trim().replace(/\s+/g,' ').toLocaleLowerCase('es-AR') ?? '';
const rental = (name:string) => /^alquiler(?:$|[ :/–-])/.test(name);
const byDue = (m:MovementView) => m.due ?? '9999-12-31';

export type Rental = {
  items: MovementView[];
  pending: MovementView[];
  label: string;
  remaining: string | null;
  paid: string;
  reserved: string;
};

// Only explicitly grouped expenses can join another record. A category or a
// merchant alone is not evidence that two charges share the same invoice.
export function rentIndex(items:MovementView[], payments:Payment[]) {
  const groups = new Map<string,MovementView[]>();
  const byItem = new Map<string,Rental>();
  const byPayment = new Map<string,Payment[]>();
  for (const p of payments) {
    if (!p.rent || !p.groupId) continue;
    const batch = byPayment.get(p.groupId) ?? [];
    batch.push(p);
    byPayment.set(p.groupId, batch);
  }
  for (const item of items) {
    if (item.kind !== 'expense' || item.cardId || item.cancelled || item.excluded || item.historical ||
        item.status === 'cancelled' || item.released && item.reservationOnly) continue;
    const group = normalized(item.group);
    if (item.housing && !item.housing.joint) continue;
    if (!item.housing && !rental(group) && group !== 'vivienda' && !(!group && rental(normalized(item.label)))) continue;
    const key = [item.period, item.currency, item.housing ? "lease:"+item.housing.leaseId : group || item.id].join('/');
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key,list);
  }
  for (const rows of groups.values()) {
    const first = rows[0]!;
    if (!first.housing && normalized(first.group) === 'vivienda' && !rows.some(r=>rental(normalized(r.label)))) continue;
    const pending = rows.filter(m=>m.status==='partial' || m.status==='pending')
      .sort((a,b)=>byDue(a).localeCompare(byDue(b)) || a.id.localeCompare(b.id));
    const label = first.housing ? rows.find(m=>m.housing?.part==='rent')?.label ?? 'Liquidación de vivienda' : rental(normalized(first.group)) ? first.group!.trim() : 'Alquiler';
    const rentalGroup:Rental = {
      items:rows, pending, label,
      paid:decimal(rows.reduce((a,m)=>a+cents(m.paid),0n)),
      remaining:pending.some(m=>m.amount===null || m.remaining===null) ? null :
        decimal(pending.reduce((a,m)=>a+cents(m.remaining!),0n)),
      reserved:decimal(pending.reduce((a,m)=>a+cents(m.reservedRemaining),0n)),
    };
    for (const m of rows) byItem.set(m.id,rentalGroup);
  }
  return { byItem, byPayment };
}

// Allocate whole cents by largest remainder. Keep ties stable if the ledger is
// sorted differently when correcting a payment.
function shares(amount: bigint, weights: { id: string; value: bigint }[]) {
  const total = weights.reduce((sum, w) => sum + w.value, 0n);
  const amounts = weights.map(w => amount * w.value / total);
  let left = amount - amounts.reduce((sum, part) => sum + part, 0n);
  const order = weights.map((w, index) => ({ index, id: w.id, remainder: amount * w.value % total }))
    .sort((a, b) => a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1);
  for (const { index } of order) {
    if (!left) break;
    amounts[index]! += 1n;
    left -= 1n;
  }
  return amounts;
}

export function rentPlan(items: MovementView[], corrections: Payment[] = []) {
  const prior = new Map(corrections.map(p => [p.movementId, cents(p.amount)]));
  const lines = items.map(item => {
    const correction = prior.get(item.id) ?? 0n;
    const paid = cents(item.paid) - correction;
    const base = item.amount ?? item.reference ?? (item.released ? undefined : item.reserved);
    return { item, correction, paid, owed: base ? cents(base) - paid : null };
  });
  const known = lines.reduce((sum, line) => sum + (line.owed ?? 0n), 0n);
  const missing = lines.filter(line => line.owed === null).length;
  const previous = lines.reduce((sum, line) => sum + line.correction, 0n);
  return { lines, corrections, known, missing, previous,
    suggested: previous ? decimal(previous) : missing ? '' : decimal(known) };
}

type Plan = ReturnType<typeof rentPlan>;

export function rentDistribution(plan: Plan, amount: bigint | null, partial: boolean, confirmed?: bigint | null) {
  if (amount === null || amount <= 0n) throw new Error('Ingresá el importe total pagado, mayor que cero.');
  const { lines, missing, known, previous } = plan;
  if (missing > 1) throw new Error('Completá las referencias de los conceptos sin importe antes de registrar el pago.');
  // A single unpriced line can be obtained by subtraction, never by guessing
  // the relative price of multiple services.
  const expected = missing ? (partial ? confirmed : amount) : known;
  if (!expected || missing && expected <= known) {
    throw new Error('Revisá el total o completá la referencia del concepto sin importe.');
  }
  if (partial && amount >= expected) throw new Error('Para dejar un saldo pendiente, el pago debe ser menor que el total.');
  const weights = lines.map(({ item, owed }) => ({ id: item.id, value: owed ?? expected - known }));
  if (!weights.length || weights.some(w => w.value <= 0n)) throw new Error('Revisá los conceptos pendientes de alquiler.');
  const amounts = amount === previous ? lines.map(line => line.correction) : shares(amount, weights);
  if (!partial && amounts.some(value => !value)) throw new Error('El pago es demasiado bajo para cubrir todos los conceptos.');
  return { amounts, weights, partial, pending: partial ? expected - amount : 0n,
    difference: partial || missing ? null : amount - expected };
}

export function rentChanges(data: FinanceData, plan: Plan, allocation: ReturnType<typeof rentDistribution>,
  common: Pick<Payment, 'accountId' | 'at' | 'method' | 'reflected'>, id: () => string) {
  const { lines, corrections } = plan;
  if (!lines.length) throw new Error('Revisá los conceptos pendientes de alquiler.');
  const first = lines[0]!.item;
  const groupId = id();
  if (corrections.length) {
    const group = corrections[0]!.groupId;
    const active = new Set(data.payments.filter(p => !p.reversed &&
      (group ? p.groupId === group : p.id === corrections[0]!.id)).map(p => p.id));
    if (corrections.length !== lines.length || active.size !== corrections.length ||
      corrections.some(p => !active.has(p.id)) || lines.some(line => !line.correction)) {
      throw new Error('Para corregir el alquiler, seleccioná el pago completo.');
    }
  }
  const originals = new Map(data.movements.map(m => [m.id, m]));
  const movements: Movement[] = [];
  const payments: Payment[] = corrections.map(p => ({ ...p, reversed: true }));
  lines.forEach(({ item, paid }, i) => {
    const original = originals.get(item.id);
    if (!original || item.kind !== 'expense' || item.period !== first.period || item.currency !== first.currency ||
      item.status === 'cancelled' || paid < 0n) throw new Error('Revisá el período, la moneda y los conceptos del alquiler.');
    const amount = allocation.amounts[i];
    if (!amount) return;
    const total = paid + (allocation.partial ? allocation.weights[i]!.value : amount);
    const complete = paid + amount === total;
    const certainty = complete ? 'confirmed' : original.certainty === 'unknown' ? 'estimated' : original.certainty;
    if (!original.amount || cents(original.amount) !== total || original.certainty !== certainty) {
      const originalAmount = original.originalAmount ?? original.amount ?? original.reference;
      const update: Movement = { ...original, amount: decimal(total), certainty,
        ...(originalAmount !== undefined && { originalAmount }) };
      if (original.splits?.length) {
        const parts = shares(total, original.splits.map(p => ({ id: p.categoryId, value: cents(p.amount) })));
        if (parts.some(value => !value)) throw new Error('Revisá el reparto por categorías antes de reducir el alquiler.');
        update.splits = original.splits.map((part, index) => ({ ...part, amount: decimal(parts[index]!) }));
      }
      movements.push(update);
    }
    payments.push({ ...common, id: id(), rent: true, groupId, movementId: item.id, amount: decimal(amount) });
  });
  return movements.length ? { payments, movements } : { payments };
}
