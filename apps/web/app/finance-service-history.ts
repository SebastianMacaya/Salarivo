import { formatFixed, roundDivide } from '@salarivo/economic-data';
import { cents, decimal, type Movement } from '@salarivo/finance';
import type { HousingMonth } from './finance-housing';

export const serviceUnits = { Luz: 'kWh', Gas: 'm³' } as const;
export type Utility = keyof typeof serviceUnits;

// A volume alone does not identify gas. Water can also be measured in m³.
export function serviceKind(m: Movement): Utility | 'Otro servicio' {
  if (/\bluz\b|\belectricidad\b|\benergía eléctrica\b/i.test(m.label)) return 'Luz';
  if (/\bgas\b/i.test(m.label)) return 'Gas';
  return m.housing?.unit?.trim().toLowerCase() === 'kwh' ? 'Luz' : 'Otro servicio';
}

// Quantities have up to six decimals. Money stays in cents.
const scale = 1_000_000n;
function consumption(m: Movement, kind: Utility) {
  const { units, unit } = m.housing!;
  const normalized = unit?.trim().toLowerCase().replace('³', '3');
  if (!units || !/^\d{1,12}(?:\.\d{1,6})?$/.test(units) ||
      normalized !== (kind === 'Luz' ? 'kwh' : 'm3')) return null;
  const [whole, fraction = ''] = units.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}
export function displayUnits(value: bigint) {
  return formatFixed(value, 6).replace(/\.?0+$/, '').replace('.', ',');
}

type Reading = {
  period: string;
  amount: bigint | null;
  quantity: bigint | null;
  average: bigint | null;
  estimated: boolean;
  paid: boolean;
};

export function serviceHistory(history: HousingMonth[]) {
  const series: Record<Utility, Reading[]> = { Luz: [], Gas: [] };
  for (const { period, items } of history) {
    for (const kind of ['Luz', 'Gas'] as const) {
      const rows = items.filter(m => m.housing?.part === 'service' && m.housing.include !== false &&
        serviceKind(m) === kind);
      if (!rows.length) continue;
      let amount: bigint | null = 0n, quantity: bigint | null = 0n;
      for (const row of rows) {
        const q = consumption(row, kind);
        quantity = q === null || quantity === null ? null : quantity + q;
        amount = row.amount === null || amount === null ? null : amount + cents(row.amount);
      }
      series[kind].push({
        period, amount, quantity,
        average: amount !== null && quantity ? roundDivide(amount * scale, quantity) : null,
        estimated: rows.some(m => m.certainty !== 'confirmed'),
        paid: rows.every(m => m.status === 'paid'),
      });
    }
  }
  return series;
}

function variation(value: bigint | null, previous: bigint | null) {
  return value === null || !previous ? null : decimal(roundDivide((value - previous) * 10_000n, previous));
}

export function compareBills(current: Reading, previous?: Reading) {
  if (!previous || previous.estimated || current.estimated) return null;
  const { amount, quantity } = current;
  return {
    amount: variation(amount, previous.amount),
    quantity: variation(quantity, previous.quantity),
    // Compare the two ratios before rounding either to its display value.
    average: amount !== null && previous.amount !== null && quantity && previous.quantity
      ? variation(amount * previous.quantity, previous.amount * quantity) : null,
  };
}
