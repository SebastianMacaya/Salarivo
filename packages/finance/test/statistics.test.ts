import assert from "node:assert/strict";
import test from "node:test";
import { amountOf, cardStatistics, cashStatistics, consumptionChange, emptyFinance, financeSummary, ratio, type Movement } from "../src/index.ts";

const base: Movement = { id: "one", kind: "purchase", amount: "5.80", currency: "ARS", period: "2042-04", label: "Kiosco", certainty: "confirmed", cardId: "a" };

test("Card controls are independent from statement obligations and merchant credits", () => {
  const data = emptyFinance();
  data.movements = [base, { ...base, id: "two", kind: "refund", amount: "0.22" },
    { ...base, id: "three", kind: "control", amount: "8.40" },
    { ...base, id: "four", kind: "statement", amount: "9.00" },
    { ...base, id: "five", currency: "USD" }];
  const summary = financeSummary(data, base.period);
  const result = cardStatistics(summary, "a", "ARS");
  assert.equal(result.total, "5.58");
  assert.equal(result.gap, "2.82");
  assert.equal(result.partial, true);
  assert.equal(summary.ARS.pending, "9.00");
  assert.equal(result.merchants[0]?.amount, "5.58");
  assert.equal(amountOf([]), null);
  assert.equal(amountOf(data.movements), null);
  assert.equal(amountOf([{ ...base, amount: null, certainty: "unknown" }]), null);
  data.movements.push({ ...base, id: "unbilled", amount: "2.82", unbilled: true });
  const withUnbilled = cardStatistics(financeSummary(data, base.period), "a", "ARS");
  assert.equal(withUnbilled.total, "8.40");
  assert.equal(withUnbilled.unbilled, "2.82");
  assert.equal(withUnbilled.gap, "2.82");
});

test("the consumption control excludes subsequent taxes while the spending and statement totals retain them", () => {
  const data = emptyFinance();
  const control: Movement = { ...base, id: "control", kind: "control", amount: "7.51", reconciled: true };
  data.movements = [
    base, { ...base, id: "quota", kind: "installment", installment: 2, total: 4, amount: "2.01" },
    { ...base, id: "credit", kind: "refund", amount: "0.30" },
    { ...base, id: "tax", kind: "adjustment", amount: "0.86" },
    { ...base, id: "cancelled", kind: "adjustment", cancelled: true },
    { ...base, id: "dollar", kind: "adjustment", currency: "USD" },
    { ...base, id: "bill", kind: "statement", amount: "8.37" },
    { ...control, id: "payment", method: "payment", amount: "1.90" }, control,
  ];
  const summary = financeSummary(data, base.period);
  const result = cardStatistics(summary, "a", "ARS");
  assert.equal(result.billed, "7.51");
  assert.equal(result.observed, "7.51");
  assert.equal(result.gap, "0.00");
  assert.equal(result.partial, false);
  assert.equal(result.adjustments, "0.86");
  assert.equal(result.total, "8.37");
  assert.equal(summary.ARS.pending, "8.37");
  assert.equal(summary.ARS.consumption, result.total);
  data.movements = data.movements.map(row => ({ ...row, source: "pdf", excluded: true }));
  data.movements.push({ ...base, id: "recent", source: "manual", amount: "2.55", excluded: false });
  const historical = cardStatistics(financeSummary(data, base.period), "a", "ARS");
  assert.equal(historical.gap, "0.00");
  assert.equal(historical.unbilled, "2.55");
  assert.equal(historical.total, "10.92");
  data.movements.push({ ...control, id: "other", amount: "1.00" });
  const ambiguous = cardStatistics(financeSummary(data, base.period), "a", "ARS");
  assert.equal(ambiguous.gap, null);
  assert.equal(ambiguous.partial, true);
});

test("Category changes require comparable data, percentages are exact and cash flows are scoped by payment currency", () => {
  const data = emptyFinance();
  data.accounts.push({ id: "a", currency: "ARS", label: "Caja" });
  data.movements = [base, { ...base, id: "previous", amount: "3.13", period: "2042-03" },
    { ...base, id: "payment", kind: "statement", amount: "1.48", currency: "USD" }];
  data.payments.push({ id: "p", movementId: "payment", amount: "1.48", debit: "6.30", accountId: "a", at: "2042-04-01T12:00:00.000Z" });
  const summary = financeSummary(data, base.period, { asOf: "2042-04-19T16:00:00.000Z" });
  assert.equal(cashStatistics(data, summary, "ARS").difference, "-6.30");
  assert.equal(cashStatistics(data, summary, "USD").flows.length, 0);
  assert.equal(ratio("3.00", "7.00"), "42.86");
  assert.equal(ratio("1.00", "0.00"), null);
  assert.equal(consumptionChange(summary, financeSummary(data, "2042-03"), "ARS")?.[0]?.delta, "2.67");
  data.movements.push({ ...base, id: "control", kind: "control", period: "2042-03" });
  assert.equal(consumptionChange(summary, financeSummary(data, "2042-03"), "ARS"), null);
});
