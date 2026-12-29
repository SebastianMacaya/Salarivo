import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  avoidableReport, emptyFinance, equivalences, financeSummary, habitLimits, habitRange, habitReport, habitValue,
  habitWindow, settlementResult, type FinanceData, type Habit, type HabitEvent, type Movement,
} from "../src/index.ts";

const asOf = "2032-02-18T21:00:00.000Z", today = "2032-02-18", from = "2032-02-01", to = "2032-02-29";
const gaming: Habit = { id: "private", currency: "ARS", label: "Control sintético", kind: "gaming" };
function event(kind: HabitEvent["kind"], value: string, fields: Partial<HabitEvent> = {}): HabitEvent {
  return { id: randomUUID(), habitId: gaming.id, kind, date: today, confirmed: true, value, unit: "ARS", impact: "none", ...fields };
}
function movement(amount: string, fields: Partial<Movement> = {}): Movement {
  return { id: randomUUID(), kind: "expense", currency: "ARS", label: "Ejemplo", period: "2032-02",
    amount, date: today, certainty: "confirmed", ...fields };
}
function book(...events: HabitEvent[]): FinanceData {
  return { ...emptyFinance(), habits: [gaming], habitEvents: events };
}
const view = (data: FinanceData) => habitReport(data, gaming, from, to, asOf);
const all = (data: FinanceData) => avoidableReport(data, "ARS", from, to, asOf);

test("one decision never classifies the merchant, and watched splits do not multiply across habits", () => {
  const data = book();
  const general: Habit = { id: "watch", currency: "ARS", label: "Selección", kind: "general", categoryIds: ["a"] };
  data.habits.push(general, { ...general, id: "also" });
  const split = movement("12.40", { splits: [{ categoryId: "a", amount: "5.31" }, { categoryId: "b", amount: "7.09" }] });
  const direct = movement("8.34", { avoidable: true, categoryId: "b" });
  data.movements.push(split, direct, movement("8.34"), movement("4", { personalUse: "watch" }),
    movement("15", { categoryId: "a", avoidable: false }), movement("8", { habitId: general.id, avoidable: true }),
    movement("200", { categoryId: "a", certainty: "estimated" }), movement("4", { avoidable: true, unbilled: true }),
    movement("40", { avoidable: true, reservationOnly: true }), movement("6", { categoryId: "a", cancelled: true }),
    movement("12", { avoidable: true, reconciled: false }), movement("50", { kind: "statement", avoidable: true }));
  const report = all(data);
  assert.equal(report.allocated, "25.65");
  assert.equal(report.count, 4);
  assert.equal(report.pending, 3);
  assert.equal(report.avoided, null);
  assert.equal(habitReport(data, general, from, to, asOf).allocated, "13.31");
  assert.equal(avoidableReport(data, "ARS", from, to, asOf, "a").allocated, "5.31");
  assert.equal(avoidableReport(data, "ARS", from, to, asOf, "b", direct.id).allocated, "8.34");
  assert.equal(avoidableReport(data, "USD", from, to, asOf).allocated, null);
  assert.equal(report.categories.find(r => r.categoryId === "b")!.amount, "8.34");
});

test("only settled cash, paid reservations and confirmed card lines enter the savings hypothetical", () => {
  const data = book();
  const split = movement("11", { splits: [{ categoryId: "a", amount: "5" }, { categoryId: "b", amount: "6" }], avoidable: true });
  const reserve = movement("20", { reservationOnly: true, certainty: "estimated", avoidable: true });
  data.movements.push(split, reserve, movement("6", { kind: "purchase", avoidable: true }), movement("4", { avoidable: true }));
  for (const row of [split, reserve]) {
    data.payments.push({ id: randomUUID(), accountId: "bank", movementId: row.id, amount: "1.23", at: asOf });
    data.payments.push({ id: randomUUID(), accountId: "bank", movementId: row.id, amount: "2", at: asOf, reversed: true });
  }
  assert.equal(all(data).avoided, "8.46");
  assert.equal(avoidableReport(data, "ARS", from, to, asOf, "a").avoided, "0.56");
  assert.equal(avoidableReport(data, "ARS", from, to, asOf, "b").avoided, "0.67");
});

test("wallet, conversion and linked deposit follow the same capital, never automatic losses", () => {
  const original = movement("31.70", { avoidable: true });
  const wallet = event("wallet", "31.70", { movementId: original.id, impact: "linked", accountId: "bank" });
  const converted = event("conversion", "0.12345678", { unit: "USDT", parentId: wallet.id });
  const deposit = event("deposit", "0.12345678", { unit: "USDT", parentId: wallet.id, rate: "250.001", rateSource: "Comprobante",
    platform: "Plataforma de prueba" });
  const data = book(wallet, converted, deposit, event("withdrawal", "2"));
  data.movements.push(original);
  const report = view(data);
  assert.equal(report.allocated, "31.70");
  assert.equal(report.deposits, "30.86");
  assert.deepEqual(report.platforms, [{ platform: "Plataforma de prueba", amount: "31.70" }]);
  assert.equal(report.count, 1);
  assert.equal(report.transferCount, 1);
  assert.equal(report.unconverted, 1);
  assert.equal(report.loss, null);
  assert.equal(report.result, null);
  assert.equal(report.avoided, null);
  assert.equal(all(data).avoided, null);
  assert.equal(all(data).allocated, "31.70");
  assert.equal(habitValue(converted, "USD"), null);
  assert.equal(habitValue({ ...converted, value: "0.00000001", rate: "500000", rateSource: "Manual" }, "USD"), "0.01");
  assert.equal(habitValue({ ...converted, value: "0.00000001", rate: "499999.999999999999", rateSource: "Manual" }, "USD"), "0.00");
  assert.equal(view(book(converted)).deposits, null);
});

test("exact opening, closing and explicit withdrawals required, even for zero", () => {
  const opening = event("opening", "1.12"), closing = event("closing", "4.25");
  const deposit = event("deposit", "51.45"), withdrawal = event("withdrawal", "8.66");
  for (const missing of [opening, closing, deposit, withdrawal]) {
    const data = book(...[opening, closing, deposit, withdrawal].filter(e => e !== missing));
    const report = view(data);
    assert.equal(report.result, null);
    assert.ok(report.missing.length);
    data.habitEvents.push({ ...missing, confirmed: false });
    assert.equal(view(data).result, null);
  }
  const data = book(opening, closing, deposit, withdrawal, event("fee", "1"), event("bonus", "3"), event("adjustment", "-2"));
  assert.equal(view(data).result, "-39.66");
  assert.equal(view(data).loss, "-39.66");
  assert.equal(view(data).fees, "1.00");
  assert.equal(view(data).bonuses, "3.00");
  assert.equal(view(data).adjustments, "-2.00");
  assert.equal(all(data).avoided, "39.66");
  assert.equal(view(book(opening, closing, deposit, event("withdrawal", "0"))).loss, "-48.32");
  assert.equal(view(book(opening, { ...closing, platform: "Distinta" }, deposit, withdrawal)).loss, null);
  assert.equal(view(book(opening, { ...closing, time: "08:00:00" }, { ...deposit, time: "09:00:00" }, withdrawal)).loss, null);
  assert.equal(view(book(opening, closing, event("deposit", "0"), withdrawal)).loss, "0.00");
});

test("explicit results take precedence over detailed flows and never prorate an overlapping range", () => {
  const settlement = { from, to: today, opening: "2", closing: "4", deposits: "18.20", withdrawals: "3", fees: "1" };
  const details = [event("deposit", "18.20"), event("withdrawal", "3"), event("closing", "4"), event("opening", "2")];
  const manual = event("manualLoss", "13.20", { lossFrom: from });
  assert.equal(settlementResult(settlement), "-13.20");
  assert.equal(view(book(...details, manual)).loss, "-13.20");
  const data = book(...details, { ...manual, cancelled: true }, event("settlement", "0", { settlement }), event("fee", "1"),
    event("closing", "99", { time: "14:00:00" }));
  const report = view(data);
  assert.equal(report.loss, "-13.20");
  assert.equal(report.withdrawals, "3.00");
  assert.equal(report.balance, "4.00");
  assert.equal(report.deposits, "18.20");
  assert.equal(report.fees, "1.00");
  assert.equal(report.avoided, "13.20");
  assert.equal(habitReport(book(manual), gaming, today, today, asOf).loss, null);
  const previous = event("manualLoss", "3.22", { date: "2032-02-07" });
  const partial = view(book(previous, event("wallet", "16.60")));
  assert.equal(partial.loss, "-3.22");
  assert.ok(partial.missing.some(text => text.includes("intervalos")));
  const complete = view(book(previous, event("manualLoss", "8.88")));
  assert.equal(complete.loss, "-12.10");
  assert.deepEqual(complete.missing, []);
});

test("pending allocations use actual credited income only, with optional separate reference and thirty-day basis", () => {
  const data = book(event("wallet", "7.34", { impact: "pending" }), event("wallet", "8.19", { date: "2032-01-31" }));
  const manual: Habit = { ...gaming, references: { income: "40", asOf: from, housing: "9", rent: "4", loan: "7", goal: "80" } };
  const reference = habitReport(data, manual, from, to, asOf);
  assert.equal(reference.lastIncomePercent, "18.35");
  assert.equal(reference.incomePercent, null);
  assert.equal(reference.incomeDays, "5.51");
  assert.equal(equivalences(reference.allocated, reference, manual).goal, "9.18");
  assert.equal(reference.pending, 1);
  assert.equal(reference.delta, "-0.85");
  const salary = movement("100", { kind: "income" }), loan = movement("500", { kind: "income", incomeType: "loan" });
  data.movements.push(salary, loan, movement("500", { kind: "income", certainty: "estimated" }));
  for (const [amount, day] of [["50", "02"], ["30", "04"], ["20", "09"]] as const) data.payments.push({
    id: randomUUID(), movementId: salary.id, amount, accountId: "bank", at: "2032-02-" + day + "T20:00:00.000Z", reversed: day === "09",
  });
  data.payments.push({ id: randomUUID(), movementId: loan.id, accountId: "bank", amount: "500", at: asOf });
  const report = habitReport(data, manual, from, to, asOf);
  assert.equal(report.income, "80.00");
  assert.equal(report.incomePercent, "9.18");
  assert.equal(report.lastIncome, "30.00");
  assert.equal(report.lastIncomePercent, "24.47");
  assert.equal(report.incomeDays, "7.34");
});

test("cash reconciliation applies known debit only after cutoff, held funds stay in assets, later cuts absorb debits", () => {
  const debit = event("allocated", "8", { impact: "debit", accountId: "a", time: "13:00:00" });
  const data = book(debit, event("wallet", "40", { impact: "pending" }), event("allocated", "5", { impact: "reflected", accountId: "a" }),
    event("wallet", "9", { impact: "held", accountId: "b", transferId: "move" }), event("manualLoss", "11"));
  data.accounts.push({ id: "a", label: "Origen", currency: "ARS" }, { id: "b", label: "Billetera", currency: "ARS" });
  for (const id of ["a", "b"]) data.balances.push({ id, accountId: id, amount: id === "a" ? "100" : "0", at: today + "T14:00:00.000Z" });
  data.transfers.push({ id: "move", amount: "9", received: "9", fromId: "a", toId: "b", at: today + "T15:00:00.000Z" });
  const summary = () => financeSummary(data, "2032-02", { asOf }).ARS;
  assert.equal(summary().assets, "92.00");
  assert.equal(summary().available, "83.00");
  assert.equal(summary().habitHeld, "9.00");
  assert.equal(summary().consumption, "0.00");
  assert.equal(summary().paid, "0.00");
  data.balances.push({ id: "next", accountId: "a", amount: "83", at: today + "T16:00:00.000Z" });
  assert.equal(summary().available, "83.00");
  assert.equal(summary().assets, "92.00");
});

test("ranges use actual paydays, rolling filters and Monday-to-Sunday limits", () => {
  const data = book();
  data.settings.push({ id: "s", mode: "payday", paydays: ["2032-01-27", "2032-02-25"],
    holidays: [], workdays: [], carry: false, businessDays: 2 });
  assert.deepEqual(habitWindow(data, today, "period"), { from: "2032-01-27", to: "2032-02-24" });
  assert.deepEqual(habitWindow(data, today, "month"), { from, to });
  assert.deepEqual(habitWindow(data, today, "week"), { from: "2032-02-16", to: "2032-02-22" });
  assert.equal(habitRange(data, "2032-02", today, "month").from, "2032-01-20");
  assert.equal(habitRange(data, "2032-02", today, "week").from, "2032-02-12");
  assert.equal(habitRange(data, "2032-02", today, "quarter").from, "2031-12-01");
  assert.equal(view(data).allocated, null);
  assert.equal(view(data).delta, null);
});

test("configured thresholds include zero, exact boundary, excess, repeated deposits and time patterns", () => {
  const data = book(event("deposit", "2", { time: "12:00:00" }), event("deposit", "3", { time: "12:30:00" }),
    event("deposit", "5", { time: "13:15:00" }), event("deposit", "25", { excluded: true }), event("manualLoss", "2"));
  const alerts = [50, 80, 100, 101];
  const habit: Habit = { ...gaming, limits: [
    { metric: "allocated", window: "month", value: "0", alerts }, { metric: "count", window: "day", value: "2", alerts },
    { metric: "deposits", window: "period", value: "10", alerts }, { metric: "loss", window: "week", value: "4", alerts },
    { metric: "deposits", window: "day", value: "12.50", alerts },
  ] };
  const report = view(data);
  assert.equal(report.rapidTransfers, true);
  assert.equal(report.depositClusters, true);
  assert.equal(report.increasing, true);
  assert.equal(view(book(event("wallet", "1"), event("wallet", "2"), event("wallet", "3"))).increasing, false);
  assert.equal(report.average, "3.33");
  assert.equal(report.maximum, "5.00");
  assert.deepEqual(report.days, [{ date: today, amount: "10.00" }]);
  const limits = habitLimits(data, habit, today);
  assert.deepEqual(limits.map(l => l.alert), [101, 101, 100, 50, 80]);
  assert.equal(limits[0]!.excess, "10.00");
  assert.equal(limits[0]!.percent, null);
  assert.equal(limits[1]!.excess, "1");
  assert.equal(limits[2]!.excess, null);
  assert.equal(limits[3]!.actual, "2.00");
  assert.deepEqual(habitLimits(data, gaming, today), []);
});
