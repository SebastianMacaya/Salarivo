import { cents, decimal, type Payment } from '@salarivo/finance';
import type { Item } from './finance-controls';

const normalized = (value?:string) => value?.trim().replace(/\s+/g,' ').toLocaleLowerCase('es-AR') ?? '';
const rental = (name:string) => /^alquiler(?:$|[ :/–-])/.test(name);
const byDue = (m:Item) => m.due ?? '9999-12-31';

export type Rental = {
  items: Item[];
  pending: Item[];
  label: string;
  remaining: string | null;
  paid: string;
  reserved: string;
};

// Only explicitly grouped expenses can join another record. A category or a
// merchant alone is not evidence that two charges share the same invoice.
export function rentIndex(items:Item[], payments:Payment[]) {
  const groups = new Map<string,Item[]>();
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
    const first = rows[0];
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

// Filters can match one line. Keep the entire payment together and show
// each included amount in the confirmation, even across different due dates.
export function paymentRows(rows:Item[], index:ReturnType<typeof rentIndex>) {
  const seen = new Set<Rental>();
  const result:Item[] = [];
  for (const item of rows) {
    const group = index.byItem.get(item.id);
    if (!group) { result.push(item); continue; }
    if (seen.has(group) || !group.pending.length) continue;
    seen.add(group);
    const first = group.pending[0];
    result.push({ ...first, label:group.items.length > 1 ? group.label : first.label,
      amount:group.remaining, remaining:group.remaining, reservedRemaining:group.reserved, payable:true,
      certainty:group.pending.some(m=>m.certainty!=='confirmed') ? 'estimated' : 'confirmed' });
  }
  return result;
}
