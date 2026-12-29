import { roundDivide } from "@salarivo/economic-data";
import { cents, decimal, financeSummary, financialPeriod, buenosAiresDate, isCardLine, consumptionAmount } from "./engine.ts";
import type { Currency, FinanceData, Movement } from "./model.ts";

type Summary = ReturnType<typeof financeSummary>;

export function ratio(part: string, whole: string): string | null {
  const denominator = cents(whole);
  return denominator > 0n ? decimal(roundDivide(cents(part) * 10000n, denominator)) : null;
}

export function cashStatistics(data: FinanceData, summary: Summary, currency: Currency) {
  const accountIds = new Set(data.accounts.filter(a => a.currency === currency).map(a => a.id));
  const flows = data.payments.filter(p => !p.reversed && p.at <= summary.asOf && accountIds.has(p.accountId)
    && financialPeriod(buenosAiresDate(p.at), data.settings) === summary.period);
  const values = summary[currency];
  const committed = decimal(cents(values.pending) + cents(values.reserve) + cents(values.paid));
  const income = decimal(cents(values.income) + cents(values.expected) - cents(values.expectedLoans));
  return {
    flows, committed, income, difference: decimal(cents(values.income) - cents(values.paid)),
    committedPercent: ratio(committed, income),
  };
}

export function amountOf(rows: readonly Movement[]): string | null {
  if (!rows.length || rows.some(m => m.currency !== rows[0]!.currency || (m.amount ?? m.reference) == null)) return null;
  return decimal(rows.reduce((total, m) => total + cents((m.amount ?? m.reference)!) * (m.kind === "refund" ? -1n : 1n), 0n));
}

export function cardStatistics(summary: Summary, cardId: string, currency: Currency) {
  const items = summary.items.filter(row => row.cardId === cardId && row.currency === currency && !row.cancelled);
  const lines = items.filter(isCardLine);
  const confirmed = lines.filter(row => row.certainty === "confirmed" && row.amount !== null);
  const installments = lines.filter(row => row.kind === "installment");
  const statement = items.find(row => row.kind === "statement");
  const controls = items.filter(row => row.kind === "control" && row.method !== "payment");
  const observed = controls.length > 1 ? null : controls[0]?.amount ?? statement?.observed;
  const total = amountOf(confirmed);
  // The bank's consumption subtotal precedes taxes and other adjustments.
  // Use the same net purchases + installments - refunds as the import review.
  const outside = (row: typeof confirmed[number]) => row.unbilled || (statement && row.status !== "included");
  const billed = amountOf(confirmed.filter(row => !outside(row) && row.kind !== "adjustment"));
  const adjustments = amountOf(confirmed.filter(row => row.kind === "adjustment"));
  const unbilled = amountOf(confirmed.filter(outside));
  const gap = observed != null && billed !== null ? decimal(cents(observed) - cents(billed)) : null;
  const partial = items.some(row => (row.kind === "control" && !row.reconciled) || row.certainty !== "confirmed")
    || controls.length > 1 || (observed != null && (gap === null || cents(gap) !== 0n));
  function groups(getKey: (row: Movement) => string | undefined) {
    const entries = new Map<string | undefined, Movement[]>();
    for (const row of confirmed) {
      const label = getKey(row);
      if (!entries.has(label)) entries.set(label, []);
      entries.get(label)!.push(row);
    }
    return Array.from(entries, ([label, rows]) => ({ label, amount: amountOf(rows)!, ids: rows.map(row => row.id) }));
  }
  return {
    items, statement, observed, total, billed, adjustments, unbilled, gap, partial, installments, installmentAmount: amountOf(installments),
    purchases: amountOf(confirmed.filter(m => m.kind === "purchase")),
    refunds: amountOf(confirmed.filter(m => m.kind === "refund")),
    merchants: groups(m => m.merchant ?? m.label), holders: groups(m => m.holder),
  };
}

export function consumptionChange(current: Summary, previous: Summary, currency: Currency) {
  function comparable(summary: Summary) {
    const rows = summary.items.filter(row => row.currency === currency && !row.cancelled);
    return rows.some(row => consumptionAmount(row) !== null)
      && !rows.some(row => (row.kind === "control" && !row.reconciled) ||
        (!row.reservationOnly && (row.kind === "expense" || isCardLine(row)) && row.certainty !== "confirmed"));
  }
  if (!comparable(current) || !comparable(previous)) return null;
  const last = new Map(previous[currency].categories.map(category => [category.categoryId, category.amount]));
  return current[currency].categories.flatMap(category => {
    const before = last.get(category.categoryId);
    if (!before) return [];
    return [{ categoryId: category.categoryId, before, amount: category.amount, delta: decimal(cents(category.amount) - cents(before)) }];
  });
}
