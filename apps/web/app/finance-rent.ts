import { rentIndex, type Rental } from '@salarivo/finance';
import type { Item } from './finance-controls';

export { rentIndex, type Rental };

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
