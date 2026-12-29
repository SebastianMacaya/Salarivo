import assert from "node:assert/strict";
import test from "node:test";
import { convertMoney } from "@salarivo/economic-data";
import {
  addMonths, buenosAiresDate, cents, convertUsd, decimal, emptyFinance, financeSummary, financialPeriod,
  indexedAmount, installmentPlan, isCreditCard, loanStatus, payday, salaryEstimate, scenarioAmount, statementFor,
  cashStatistics, consumptionAmount, nextPayday, suggestCategory, type FinanceData, type Loan, type Movement, type Settings,
} from "../src/index.ts";

const month = "2032-05";
const next = "2032-06";
const cutoff = "2032-05-09T18:00:00.000Z";
const posted = "2032-05-12T12:00:00.000Z";
const asOf = "2032-05-15T22:00:00.000Z";
const options = { asOf };

function movement(id: string, fields: Partial<Movement> = {}): Movement {
  return { id, label: id, currency: "ARS", amount: "23.50", period: month, certainty: "confirmed", kind: "expense", ...fields };
}

function ledger(...movements: Movement[]): FinanceData {
  return {
    ...emptyFinance(),
    accounts: [
      { id: "wallet", label: "Wallet", currency: "ARS" },
      { id: "other", label: "Other", currency: "USD" },
    ],
    balances: [
      { id: "start", accountId: "wallet", amount: "321.50", at: cutoff },
      { id: "foreign", accountId: "other", amount: "45.70", at: cutoff },
    ],
    movements,
  };
}

test("wallet presentation, credit limits and linked cards cannot add money or hide a statement", () => {
  const primary = { id: "credit", label: "Crédito" };
  const data = ledger(movement("statement", { kind: "statement", cardId: primary.id, amount: "48.52" }),
    movement("line", { kind: "purchase", cardId: primary.id, amount: "48.52", holder: "Adicional" }));
  data.cards.push(primary);
  assert.ok(isCreditCard(primary));
  const before = financeSummary(data, month, options);
  assert.equal(before.ARS.pending, "48.52");
  data.accounts[0] = { ...data.accounts[0]!, favorite: true, hidden: true, order: 2 };
  data.cards = [
    { ...primary, kind: "credit", hidden: true, sharedLimit: true, status: "expired",
      limit: "1000", available: "100.50", limitCurrency: "ARS" },
    { id: "extra", label: "Adicional", kind: "credit", additionalOf: primary.id, sharedLimit: true },
    { id: "debit", label: "Débito", kind: "debit", accountId: "wallet" },
    { id: "prepaid", label: "Prepaga", kind: "prepaid", virtual: true, accountId: "wallet" },
  ];
  assert.deepEqual(data.cards.filter(isCreditCard).map(c => c.id), [primary.id]);
  const after = financeSummary(data, month, options);
  assert.deepEqual(after.ARS, before.ARS);
  assert.deepEqual(after.USD, before.USD);
});

test("cent values, rate precision and rounding are exact on either side of zero", () => {
  assert.equal(decimal(cents("0.1") + cents("0.2")), "0.30");
  assert.equal(decimal(cents("-999999999999999999.99")), "-999999999999999999.99");
  for (const value of ["0.001", "", "1e8", "NaN", "0,2"]) assert.throws(() => cents(value));
  assert.equal(convertUsd("1.01", "0.500000000000"), "0.51");
  assert.equal(convertUsd("-1.01", "0.500000000000"), "-0.51");
  assert.equal(convertUsd("1.00", null), null);
  assert.throws(() => convertUsd("1.00", "0"));
  assert.equal(indexedAmount("73.50", "87.555555555555", "131.333333333333"), "110.25");
  assert.equal(indexedAmount("73.50", "87", null), null);
});

test("aggregates and their FX equivalents can exceed 18 digits without relaxing individual salary limits", () => {
  const amount = "9999999999999999.99";
  const rows = Array.from({ length: 103 }, (_, i) => movement(String(i), { currency: "USD", amount }));
  const data = ledger(...rows);
  const { pending } = financeSummary(data, month, options).USD;
  const expected = 103n * cents(amount);
  assert.equal(cents(pending), expected);
  const rate = "999999999999999999";
  assert.equal(cents(convertUsd(pending, rate)!), expected * BigInt(rate));
  assert.throws(() => convertMoney({ amount: pending, fromCurrencyCode: "USD", toCurrencyCode: "ARS", rate: null }));
  assert.throws(() => cents("9".repeat(41)));
  for (const row of rows) data.payments.push({ id: row.id, movementId: row.id, accountId: "other", amount, at: posted });
  assert.equal(cents(financeSummary(data, month, options).USD.balance!), 4570n - expected);
});

test("fixed-base and compound scenarios preserve precision until the last step", () => {
  assert.equal(salaryEstimate("31.11", ["10", "10"]), "37.33");
  assert.equal(salaryEstimate("31.11", ["10", "10"], true), "37.64");
  assert.equal(salaryEstimate("0.01", ["30", "30"], true), "0.02");
  assert.equal(salaryEstimate("8.25", ["-10"]), "7.43");
  assert.throws(() => salaryEstimate("31", ["-100"]));
  const scenario = {
    id: "s", type: "rent", label: "Rent", baseAmount: "50.00", basePeriod: month, currency: "USD",
    cumulative: true, steps: [{ period: next, percent: "12.333333333333" }, { period: "2032-07", percent: "5" }],
  } as const;
  const steps = [...scenario.steps];
  assert.equal(scenarioAmount({ ...scenario, steps }, next), "56.17");
  assert.equal(scenarioAmount({ ...scenario, steps }, "2032-04"), null);
  assert.equal(scenarioAmount({ ...scenario, steps, baseAmount: null }, month), null);
});

test("a utility settled with its provider counts as consumption without a new debit or outstanding balance", () => {
  const service = movement("utility", { period: "2032-04", due: "2032-04-22", categoryId: "home",
    housing: { leaseId: "home", part: "service", joint: false, settledExternally: true } });
  const data = ledger(service);
  const summary = financeSummary(data, service.period, options);
  const item = summary.items[0]!;
  assert.equal(item.status, "paid");
  assert.equal(item.paid, "23.50");
  assert.equal(item.remaining, "0.00");
  assert.equal(item.reason, "Pagado al proveedor fuera de caja");
  assert.equal(item.committed, null);
  assert.equal(item.projected, null);
  assert.equal(item.overdue, false);
  assert.equal(item.payable, false);
  assert.deepEqual(summary.todayItems, []);
  assert.equal(summary.ARS.available, "321.50");
  assert.equal(summary.ARS.pending, "0.00");
  assert.equal(summary.ARS.projected, summary.ARS.opening);
  assert.equal(summary.ARS.paid, "0.00");
  assert.deepEqual(cashStatistics(data, summary, "ARS").flows, []);
  assert.equal(summary.ARS.consumption, "23.50");
  assert.equal(summary.ARS.categories[0]?.amount, "23.50");
  assert.equal(financeSummary(data, month, options).ARS.available, "321.50");

  delete service.housing!.settledExternally;
  const reopened = financeSummary(data, month, options);
  assert.equal(reopened.todayItems[0]?.overdue, true);
  assert.equal(reopened.ARS.available, "298.00");
  assert.equal(reopened.ARS.balance, "321.50");
});

test("latest cutoff per account absorbs old postings, ignores future snapshots and preserves cash received", () => {
  const data = ledger(movement("deposit", { kind: "income", amount: "80" }), movement("food"));
  data.balances.push({ id: "future", at: "2032-06-01T12:00:00Z", amount: "100", accountId: "wallet" });
  data.payments.push(
    { id: "included", movementId: "deposit", accountId: "wallet", amount: "80", at: cutoff },
    { id: "p", movementId: "food", accountId: "wallet", amount: "23.50", at: posted },
  );
  const result = financeSummary(data, month, options);
  assert.equal(result.ARS.balance, "298.00");
  assert.equal(result.ARS.income, "80.00");
  assert.equal(result.ARS.paid, "23.50");
  assert.equal(result.ARS.projected, "298.00");
  assert.equal(result.USD.projected, "45.70");
  assert.equal(result.accounts[0]?.delta, "-23.50");
  data.balances.push({ id: "recut", at: posted, amount: "290.00", accountId: "wallet" });
  const recut = financeSummary(data, month, options);
  assert.equal(recut.ARS.balance, "290.00");
  assert.equal(recut.ARS.paid, "23.50");
  assert.equal(recut.accounts[0]?.delta, "0.00");
  data.payments[1]!.reversed = true;
  assert.equal(financeSummary(data, month, options).ARS.balance, "290.00");
});

test("partial grouped payment, correction and reversal leave the projected balance invariant", () => {
  const data = ledger(movement("a", { due: "2032-05-14" }), movement("b"));
  const summary = () => financeSummary(data, month, options);
  const expected = summary().ARS.projected;
  assert.equal(expected, "274.50");
  data.payments.push(
    { id: "p1", movementId: "a", accountId: "wallet", amount: "7.11", at: posted, groupId: "group" },
    { id: "p2", movementId: "b", accountId: "wallet", amount: "23.50", at: posted, groupId: "group" },
  );
  const partial = summary();
  assert.equal(partial.ARS.balance, "290.89");
  assert.equal(partial.ARS.pending, "16.39");
  assert.equal(partial.ARS.projected, expected);
  assert.equal(partial.items[0]?.status, "partial");
  assert.equal(partial.items[0]?.overdue, true);
  assert.equal(partial.items[1]?.payable, false);
  data.payments[0]!.amount = "12.00";
  assert.equal(summary().ARS.pending, "11.50");
  assert.equal(summary().ARS.projected, expected);
  data.payments[0]!.reversed = true;
  assert.equal(summary().items[0]?.status, "pending");
  assert.equal(summary().ARS.projected, expected);
  data.payments[1]!.reflected = true;
  assert.equal(summary().ARS.balance, "321.50");
});

test("transfer sides reconcile independently and never appear in external income, consumption or paid totals", () => {
  const data = ledger();
  data.transfers.push({ id: "fx", fromId: "wallet", toId: "other", amount: "71.25", received: "5", at: posted });
  data.balances.push({ id: "fx-cut", accountId: "other", amount: "50.70", at: posted });
  const { ARS, USD } = financeSummary(data, month, options);
  assert.equal(ARS.balance, "250.25");
  assert.equal(USD.balance, "50.70");
  assert.equal(ARS.consumption, "0.00");
  assert.equal(ARS.paid, "0.00");
  assert.equal(USD.income, "0.00");
  data.transfers[0]!.reversed = true;
  assert.equal(financeSummary(data, month, options).ARS.balance, "321.50");
  data.accounts[0]!.archived = true;
  assert.equal(financeSummary(data, month, options).ARS.balance, null);
});

test("a cross-currency statement payment uses the explicit account debit, with no automatic FX discount", () => {
  const data = ledger(movement("bill", { kind: "statement", cardId: "card", currency: "USD", amount: "20" }));
  data.payments.push(
    { id: "local", accountId: "wallet", movementId: "bill", amount: "6", debit: "85.50", at: posted },
    { id: "usd", accountId: "other", movementId: "bill", amount: "3", at: posted },
  );
  const { ARS, USD, items } = financeSummary(data, month, options);
  assert.equal(ARS.projected, "236.00");
  assert.equal(ARS.paid, "85.50");
  assert.equal(USD.balance, "42.70");
  assert.equal(USD.pending, "11.00");
  assert.equal(USD.projected, "31.70");
  assert.equal(items[0]?.paid, "9.00");
});

test("card cycle covers only its own lines and currency, while credits reduce consumption", () => {
  const cardId = "card";
  const statement = movement("invoice", { kind: "statement", cardId, amount: "30", certainty: "estimated" });
  const purchase = movement("goods", { kind: "purchase", cardId, categoryId: "home" });
  const data = ledger(
    statement, purchase,
    movement("rebate", { kind: "refund", cardId, amount: "8.75", categoryId: "home" }),
    movement("fee", { kind: "adjustment", cardId, amount: "2" }),
    movement("second", { kind: "purchase", cardId: "second", amount: "4" }),
    movement("other", { kind: "purchase", cardId, amount: "12.50", currency: "USD" }),
    movement("control", { kind: "control", cardId, amount: "475" }),
  );
  assert.equal(statementFor(data, purchase)?.id, statement.id);
  assert.equal(statementFor(data, data.movements[5]!), undefined);
  const result = financeSummary(data, month, options);
  assert.equal(result.ARS.pending, "34.00");
  assert.equal(result.ARS.estimated, "30.00");
  assert.equal(result.ARS.consumption, "20.75");
  assert.equal(result.ARS.unclassified, 2);
  assert.equal(result.ARS.categories[0]?.amount, "14.75");
  assert.equal(result.ARS.categories[0]?.count, 2);
  assert.equal(result.USD.pending, "12.50");
  assert.equal(result.items[1]?.status, "included");
  assert.equal(result.items[4]?.payable, false);
  assert.equal(result.items[6]?.status, "control");
  assert.equal(result.ARS.partial, true);
  data.payments.push({ id: "pay", accountId: "wallet", movementId: "invoice", amount: "30", at: posted });
  const paid = financeSummary(data, month, options);
  assert.equal(paid.ARS.consumption, "20.75");
  assert.equal(paid.ARS.paid, "30.00");
  assert.equal(paid.ARS.projected, result.ARS.projected);
});

test("imported historical statements do not prompt for payment or conceal current purchases", () => {
  for (const source of ["pdf", "xlsx"] as const) {
    const cardId = "card";
    const bill = movement("bill", { kind: "statement", cardId, amount: "20", due: "2032-05-10", source, excluded: true });
    const historical = movement("historical", { kind: "purchase", cardId, amount: "20", source, excluded: true });
    const current = movement("today", { kind: "purchase", cardId, amount: "3" });
    const data = ledger(bill, historical, current);
    const before = financeSummary(data, month, options);
    assert.equal(before.items[0]?.status, "control");
    assert.equal(before.items[0]?.payable, false);
    assert.equal(before.items[0]?.overdue, false);
    assert.equal(before.items[0]?.remaining, null);
    assert.equal(statementFor(data, historical)?.id, bill.id);
    assert.equal(statementFor(data, current), undefined);
    assert.equal(before.ARS.pending, "3.00");
    assert.equal(before.ARS.consumption, "23.00");
    bill.excluded = false;
    const active = financeSummary(data, month, options);
    assert.equal(active.items[0]?.payable, true);
    assert.equal(active.items[0]?.overdue, true);
    assert.equal(active.ARS.pending, "20.00");
  }
});

test("purchases and credits after a statement stay separate until explicitly reconciled", () => {
  const cardId = "card";
  const bill = movement("bill", { kind: "statement", cardId, amount: "20.00" });
  const purchase = movement("recent", { kind: "purchase", cardId, amount: "5", unbilled: true });
  const refund = movement("credit", { kind: "refund", cardId, amount: "1.25", unbilled: true });
  const data = ledger(bill, movement("older", { kind: "purchase", cardId, amount: "20.00" }), purchase, refund);
  assert.equal(statementFor(data, purchase), undefined);
  assert.equal(statementFor(data, refund), undefined);
  const before = financeSummary(data, month, options);
  assert.equal(before.ARS.pending, "23.75");
  assert.equal(before.ARS.consumption, "23.75");
  assert.equal(before.ARS.partial, true);
  assert.equal(before.items[2]?.payable, false);
  data.payments.push({ id: "partial", accountId: "wallet", movementId: bill.id, amount: "20", at: posted });
  const paid = financeSummary(data, month, options);
  assert.equal(paid.ARS.pending, "3.75");
  assert.equal(paid.ARS.projected, before.ARS.projected);
  purchase.unbilled = refund.unbilled = false;
  bill.amount = "23.75";
  const after = financeSummary(data, month, options);
  assert.equal(statementFor(data, purchase)?.id, bill.id);
  assert.equal(after.ARS.projected, before.ARS.projected);
  assert.equal(after.ARS.consumption, before.ARS.consumption);
  assert.equal(after.ARS.partial, false);
});

test("a financed purchase produces one row per remaining cycle with no copied due date or phantom payment", () => {
  const first = movement("a", {
    kind: "installment", installment: 3, total: 5, due: "2032-05-20", cardId: "card", amount: "8.05",
    budgetId: "last", source: "pdf", sourceRow: "15",
  });
  let n = 0;
  const rows = installmentPlan(first, () => String(++n));
  assert.equal(rows.length, 3);
  assert.equal(rows[1]?.period, next);
  assert.equal(rows[1]?.certainty, "estimated");
  assert.equal(rows[1]?.planId, rows[0]?.planId);
  assert.equal(rows[1]?.due, undefined);
  assert.equal(rows[1]?.sourceRow, undefined);
  assert.equal(rows[1]?.budgetId, undefined);
  rows[2]!.amount = "8.04";
  const data = ledger(...rows, movement("bill", { kind: "statement", cardId: "card", amount: "40" }));
  const { ARS } = financeSummary(data, month, options);
  assert.equal(ARS.pending, "40.00");
  assert.equal(ARS.installments, "8.05");
  assert.equal(ARS.nextInstallments, "8.05");
  assert.equal(ARS.futureInstallments, "16.09");
  assert.equal(financeSummary(data, next, options).ARS.pending, "8.05");
  assert.equal(financeSummary(data, "2032-07", options).ARS.endingInstallments, "8.04");
  assert.throws(() => installmentPlan({ ...first, total: 2 }, () => "unused"));
});

test("card budgets reserve only the unspent portion, even if purchases are grouped or the bill is paid", () => {
  const cardId = "private";
  for (const spent of ["0.00", "2.41", "9.60", "12.05", "14.32"]) {
    const data = ledger(
      movement("bill", { kind: "statement", cardId, amount: decimal(cents(spent) + 500n) }),
      movement("older", { kind: "installment", cardId, amount: "3.00", installment: 2, total: 3 }),
      movement("separate", { kind: "purchase", cardId, amount: "2.00", outsideBudget: true }),
      movement("foreign", { kind: "purchase", cardId, amount: "7.00", currency: "USD" }),
    );
    if (cents(spent)) data.movements.push(movement("today", { kind: "purchase", cardId, amount: spent }));
    data.budgets.push({ id: "limit", label: "Budget", cardId, currency: "ARS", amount: "12.05", period: month });
    const view = financeSummary(data, month, options);
    const commitment = cents(spent) > 1205n ? cents(spent) : 1205n;
    assert.equal(view.budgets[0]?.spent, spent);
    assert.equal(view.budgets[0]?.reserve, decimal(commitment - cents(spent)));
    assert.equal(view.budgets[0]?.excess, decimal(commitment - 1205n));
    assert.equal(view.ARS.projected, decimal(32150n - commitment - 500n));
    assert.equal(view.USD.reserve, "0.00");
    data.payments.push({ id: "p", movementId: "bill", accountId: "wallet", amount: view.ARS.pending, at: posted });
    assert.equal(financeSummary(data, month, options).ARS.projected, view.ARS.projected);
  }
});

test("split costs and credits each consume one eligible budget, and carry respects the period of each reserve", () => {
  const data = ledger(
    movement("goods", { kind: "purchase", cardId: "a", amount: "20.00",
      splits: [{ categoryId: "food", amount: "15.75" }, { categoryId: "pets", amount: "4.25" }] }),
    movement("return", { kind: "refund", cardId: "a", categoryId: "food", amount: "1.24" }),
    movement("later", { kind: "purchase", cardId: "a", categoryId: "food", amount: "7.00", period: next }),
  );
  data.budgets.push(
    { id: "1", label: "Food", period: month, currency: "ARS", cardId: "a", categoryId: "food", amount: "14.00" },
    { id: "2", label: "Other", period: month, currency: "ARS", cardId: "a", amount: "10.00" },
    { id: "3", label: "Food", period: next, currency: "ARS", cardId: "a", categoryId: "food", amount: "11.00" },
  );
  const current = financeSummary(data, month, options);
  assert.equal(current.ARS.unclassified, 0);
  assert.equal(current.ARS.consumption, "18.76");
  assert.equal(current.ARS.reserve, "5.75");
  assert.equal(current.budgets[0]?.spent, "14.51");
  assert.equal(current.budgets[1]?.spent, "4.25");
  const independent = financeSummary(data, next, options);
  assert.equal(independent.ARS.opening, "0.00");
  assert.equal(independent.ARS.projected, "-11.00");
  const carried = financeSummary(data, next, { asOf, carry: true });
  assert.equal(carried.ARS.opening, current.ARS.projected);
  assert.equal(carried.ARS.reserve, "4.00");
  assert.equal(carried.ARS.projected, "285.99");
});

test("an indexed loan with unknown installments never multiplies an old payment or loses its contractual due date", () => {
  const loan: Loan = { id: "variable", label: "Synthetic", principal: "320", currency: "ARS", total: 9,
    paid: 2, lastPaid: "44.03", type: "uva" };
  const due = "2032-05-30";
  const first = movement("third", { kind: "loan", loanId: loan.id, installment: 3,
    amount: null, reference: loan.lastPaid!, certainty: "unknown", period: next, due });
  const data = ledger(first, movement("fourth", { kind: "loan", loanId: loan.id, installment: 4,
    amount: "49.32", period: "2032-07" }));
  data.loans.push(loan);
  const status = () => loanStatus(data, loan, asOf);
  assert.equal(status().unknown, 6);
  assert.equal(status().known, "49.32");
  assert.equal(status().pending, 7);
  assert.equal(status().next?.due, due);
  const budget = financeSummary(data, next, options);
  assert.equal(budget.ARS.unknown, 1);
  assert.equal(budget.ARS.partial, true);
  assert.equal(budget.ARS.estimated, "44.03");
  assert.equal(budget.items[0]?.amount, null);
  assert.equal(budget.items[0]?.payable, false);
  assert.equal(financeSummary(data, month, options).ARS.pending, "0.00");
  const payoff = movement("payoff", { kind: "payoff", loanId: loan.id, amount: "205", certainty: "estimated" });
  data.movements.push(payoff);
  assert.equal(financeSummary(data, month, options).ARS.pending, "205.00");
  assert.equal(financeSummary(data, next, options).ARS.pending, "0.00");
  assert.equal(status().closed, false);
  assert.equal(status().next?.due, due);
  payoff.due = "2032-05-13";
  payoff.excluded = true;
  const discarded = financeSummary(data, month, options).items[0]!;
  assert.equal(discarded.overdue, false);
  assert.equal(discarded.payable, false);
  assert.equal(financeSummary(data, next, options).ARS.pending, "44.03");
  payoff.excluded = false;
  assert.equal(financeSummary(data, month, options).items[0]!.overdue, true);
  payoff.amount = "213.02";
  payoff.certainty = "confirmed";
  data.payments.push({ id: "pay", movementId: payoff.id, accountId: "wallet", amount: "213.02", at: posted });
  assert.equal(status().closed, true);
  assert.equal(status().pending, 0);
  assert.equal(financeSummary(data, month, options).ARS.projected, "108.48");
  assert.equal(financeSummary(data, next, options).ARS.pending, "0.00");
  data.payments[0]!.reversed = true;
  assert.equal(status().pending, 7);
});

test("payday is local to Buenos Aires and supports bank holidays, extra workdays and manual overrides", () => {
  const calendar: Settings = { id: "calendar", mode: "payday", businessDays: 3,
    holidays: [], paydays: [], workdays: [], carry: false };
  assert.equal(addMonths("2032-12", 1), "2033-01");
  assert.match(financeSummary(ledger(), "9999-12", options).payday, /^9999-12-\d{2}$/);
  assert.equal(buenosAiresDate("2032-06-01T02:59:59.000Z"), "2032-05-31");
  assert.equal(buenosAiresDate("2032-06-01T03:00:00.000Z"), "2032-06-01");
  assert.equal(payday(month, calendar), "2032-05-27");
  assert.equal(financialPeriod("2032-05-26", calendar), month);
  assert.equal(financialPeriod("2032-05-27", calendar), next);
  assert.equal(financialPeriod("2032-05-27", { ...calendar, mode: "calendar" }), month);
  calendar.holidays = ["2032-05-30", "2032-05-31", "2032-05-28"];
  assert.equal(payday(month, calendar), "2032-05-24"); // 25 May is a recurring holiday
  calendar.workdays = ["2032-05-29"];
  assert.equal(payday(month, calendar), "2032-05-26");
  calendar.paydays = ["2032-05-21"];
  assert.equal(payday(month, calendar), "2032-05-21");
  const data = ledger(movement("wages", { kind: "income", period: next }));
  data.settings.push(calendar);
  data.payments.push({ id: "received", accountId: "wallet", movementId: "wages",
    amount: "23.50", at: "2032-05-21T11:00:00Z" });
  const paid = financeSummary(data, next, { asOf: "2032-05-21T22:00:00Z" });
  assert.equal(paid.payday, "2032-05-21");
  assert.equal(paid.currentPeriod, next);
  assert.equal(paid.ARS.income, "23.50");
  assert.equal(paid.ARS.expected, "0.00");
  assert.equal(paid.ARS.projected, "345.00");
});

test("unknown amounts stay unresolved, rules require unambiguous personal matches and never change a stored label", () => {
  const data = ledger(movement("unassigned", { label: "Synthetic Café", amount: null, certainty: "unknown" }));
  data.categories.push({ id: "coffee", label: "Coffee" }, { id: "other", label: "Other" });
  assert.equal(suggestCategory(data, "Synthetic Café"), undefined);
  data.rules.push({ id: "r", pattern: "CAFE", categoryId: "coffee" });
  assert.equal(suggestCategory(data, "Synthetic Café"), "coffee");
  assert.equal(suggestCategory(emptyFinance(), "Synthetic Café"), undefined);
  data.rules.push({ id: "r2", pattern: "Synthetic", categoryId: "other" });
  assert.equal(suggestCategory(data, "Synthetic Café"), undefined);
  data.rules[1]!.archived = true;
  assert.equal(suggestCategory(data, "Synthetic Café"), "coffee");
  const view = financeSummary(data, month, options);
  assert.equal(view.ARS.unclassified, 1);
  assert.equal(view.ARS.unknown, 1);
  assert.equal(view.ARS.partial, true);
  assert.equal(view.items[0]?.remaining, null);
  assert.equal(view.items[0]?.projected, null);
  assert.equal(data.movements[0]?.categoryId, undefined);
});

test("available cash today excludes expected pay, old imports and later installments in every projection", () => {
  const salary = movement("salary", { kind: "income", incomeType: "salary", due: "2032-05-22", amount: "98" });
  const earlier = "2032-04";
  const data = ledger(salary,
    movement("late", { period: earlier, due: "2032-04-01", amount: "12.34" }),
    movement("old", { kind: "purchase", source: "pdf", cardId: "c", period: earlier, due: "2032-04-01" }),
    movement("history", { kind: "statement", source: "xlsx", excluded: true, cardId: "b", period: earlier }),
    movement("unpriced", { kind: "loan", loanId: "uva", amount: null, certainty: "unknown" }),
    movement("future", { period: next, amount: "80", reserved: "2.50" }),
    movement("other", { period: next, currency: "USD", amount: "20" }),
  );
  const view = financeSummary(data, month, options);
  assert.equal(view.allItems.length, 7);
  assert.deepEqual(view.todayItems.map(m => m.id), ["late", "unpriced", "future"]);
  assert.equal(view.todayItems[1]?.committed, null);
  assert.equal(view.allItems[1]?.overdue, true);
  assert.equal(view.allItems[2]?.historical, true);
  assert.equal(view.allItems[2]?.overdue, false);
  assert.equal(view.ARS.incomplete, true);
  assert.equal(view.ARS.unconfirmed, 1);
  assert.equal(view.ARS.available, "306.66");
  assert.equal(view.ARS.projected, "419.50");
  assert.equal(view.USD.available, "45.70");
  const future = financeSummary(data, next, { ...options, opening: { ARS: "415" } });
  assert.equal(future.ARS.projected, "335.00");
  assert.equal(future.ARS.available, view.ARS.available);
  assert.equal(nextPayday(data, view.today), "2032-05-22");
  data.payments.push({ id: "p", movementId: "salary", accountId: "wallet", amount: "98", at: posted });
  assert.equal(nextPayday(data, view.today), null);
  data.settings.push({ id: "s", mode: "payday", holidays: [], workdays: [], paydays: ["2032-05-27"],
    businessDays: 3, carry: false, basePeriod: next });
  const fixed = financeSummary(data, month, options);
  assert.equal(fixed.currentPeriod, next);
  assert.equal(fixed.livePeriod, month);
  assert.equal(fixed.ARS.available, "404.66");
  assert.equal(nextPayday(data, view.today), "2032-05-27");
  assert.equal(nextPayday(data, "2032-05-28"), payday(next, data.settings));
});

test("a standalone reserve can settle below, above or at the estimate without affecting cash twice", () => {
  for (const total of ["93", "98", "95"]) {
    const reserve = movement("rent", { amount: "95", reserved: "95", reservationOnly: true,
      reserveAccountId: "wallet", certainty: "estimated" });
    const data = ledger(reserve);
    const view = () => financeSummary(data, month, options);
    assert.equal(view().ARS.available, "226.50");
    assert.equal(view().ARS.balance, "321.50");
    assert.equal(view().ARS.consumption, "0.00");
    assert.equal(view().ARS.unclassified, 0);
    assert.equal(view().accounts[0]?.available, "226.50");
    data.payments.push({ id: "p", movementId: "rent", accountId: "wallet", amount: "40", at: posted });
    const partial = view();
    assert.equal(partial.ARS.balance, "281.50");
    assert.equal(partial.ARS.reserved, "55.00");
    assert.equal(partial.ARS.available, "226.50");
    assert.equal(partial.ARS.consumption, "40.00");
    assert.equal(consumptionAmount(partial.items[0]!), "40.00");
    assert.equal(partial.items[0]?.status, "partial");
    reserve.originalAmount = "95";
    reserve.amount = total;
    reserve.certainty = "confirmed";
    data.payments.push({ id: "done", movementId: "rent", accountId: "wallet",
      amount: decimal(cents(total) - 4000n), at: posted });
    const final = view();
    assert.equal(final.ARS.available, decimal(32150n - cents(total)));
    assert.equal(final.ARS.available, final.ARS.balance);
    assert.equal(final.ARS.reserved, "0.00");
    assert.equal(final.ARS.paid, final.ARS.consumption);
    assert.equal(final.items[0]?.status, "paid");
    assert.equal(final.items[0]?.originalAmount, "95");
    data.payments[1]!.reversed = true;
    assert.equal(view().ARS.reserved, "55.00");
    reserve.released = true;
    assert.equal(view().ARS.available, "281.50");
    assert.equal(view().ARS.consumption, "40.00");
    assert.equal(view().ARS.income, "0.00");
  }
});

test("a budget covers a reservation once, tracks paid split portions and may be excluded today", () => {
  const reserve = movement("repair", { amount: "40", reserved: "40", reservationOnly: true,
    splits: [{ categoryId: "a", amount: "20" }, { categoryId: "b", amount: "20" }] });
  const data = ledger(reserve);
  data.budgets.push({ id: "b", label: "Home", currency: "ARS", amount: "50", period: month });
  const view = () => financeSummary(data, month, options);
  assert.equal(view().ARS.committed, "50.00");
  assert.equal(view().budgets[0]?.spent, "0.00");
  assert.equal(view().budgets[0]?.allocated, "40.00");
  assert.equal(view().ARS.budgetReserve, "10.00");
  data.payments.push({ id: "p", accountId: "wallet", movementId: reserve.id, at: posted, amount: "10.01" });
  const partial = view();
  assert.deepEqual(partial.ARS.categories.map(c => c.amount), ["5.01", "5.00"]);
  assert.equal(partial.ARS.available, "271.50");
  assert.equal(partial.budgets[0]?.spent, "10.01");
  assert.equal(partial.budgets[0]?.allocated, "29.99");
  data.budgets[0]!.excluded = true;
  assert.equal(view().ARS.budgetReserve, "0.00");
  assert.equal(view().ARS.available, "281.50");
  assert.equal(view().ARS.projected, "271.50");
  reserve.released = true;
  assert.equal(view().ARS.available, "311.49");
  assert.equal(view().ARS.reserve, "39.99");
});

test("a bill absorbs line reservations and credits without duplicating debt or releasing it on unreserve", () => {
  const cardId = "card";
  const purchase = movement("purchase", { kind: "purchase", amount: "30", reserved: "12", cardId,
    reserveAccountId: "wallet" });
  const data = ledger(purchase, movement("credit", { kind: "refund", amount: "5", cardId }));
  const view = () => financeSummary(data, month, options);
  assert.equal(view().ARS.committed, "25.00");
  assert.equal(view().items[0]?.creditApplied, "5.00");
  const bill = movement("bill", { kind: "statement", amount: "25", cardId });
  data.movements.push(bill);
  assert.equal(view().ARS.reserved, "12.00");
  assert.equal(view().ARS.committed, "25.00");
  assert.deepEqual(view().accounts[0]?.reservations, [{ movementId: purchase.id, amount: "12.00" }]);
  bill.reserved = "25";
  assert.equal(view().ARS.reserved, "25.00");
  assert.equal(view().ARS.committed, "25.00");
  bill.released = true;
  assert.equal(view().ARS.reserved, "0.00");
  assert.equal(view().ARS.committed, "25.00");
  data.balances.push({ id: "cut", accountId: "wallet", amount: "296.50", at: posted });
  data.payments.push({ id: "p", movementId: "bill", accountId: "wallet", at: asOf, amount: "25", reflected: true });
  assert.equal(view().ARS.available, "296.50");
  assert.equal(view().ARS.consumption, "25.00");
});

test("investment liquidity is opt-in, valuation changes are unrealized, and only a fee is a cash outflow", () => {
  const data = ledger();
  data.accounts[0] = { ...data.accounts[0]!, type: "wallet", institutionId: "wallet-test" };
  data.cards.push({ id: "prepaid", label: "Prepaga", kind: "prepaid", accountId: "wallet", institutionId: "wallet-test" });
  data.accounts.push({ id: "fund", label: "Fund", currency: "ARS", type: "investment", institutionId: "wallet-test",
    investment: { capital: "60", liquidity: "locked", maturity: "2032-06-20" } });
  data.balances.push({ id: "fund-cut", accountId: "fund", amount: "65", at: cutoff });
  const view = () => financeSummary(data, month, options);
  assert.equal(view().ARS.assets, "386.50");
  assert.equal(view().ARS.liquid, "321.50");
  const fund = data.accounts[2]!;
  fund.investment!.liquidity = "immediate";
  fund.investment!.withdrawable = "25";
  assert.equal(view().ARS.liquid, "321.50");
  fund.excluded = false;
  assert.equal(view().ARS.liquid, "346.50");
  assert.equal(view().ARS.assets, "386.50");
  assert.equal(view().ARS.invested, "65.00");
  assert.equal(view().accounts[2]?.available, "25.00");
  data.transfers.push({ id: "to", fromId: "wallet", toId: "fund", amount: "20", received: "20",
    at: posted, fee: "1.31" });
  const contributed = view();
  assert.equal(contributed.ARS.assets, "385.19");
  assert.equal(contributed.ARS.invested, "85.00");
  assert.equal(contributed.ARS.liquid, "325.19");
  assert.equal(contributed.ARS.paid, "1.31");
  assert.equal(contributed.ARS.consumption, "0.00");
  assert.equal(contributed.accounts[2]?.capital, "80.00");
  assert.equal(contributed.accounts[2]?.gain, "5.00");
  data.balances.push({ id: "valuation", accountId: "fund", amount: "90", difference: "5", at: posted });
  data.transfers.push({ id: "withdraw", fromId: "fund", toId: "wallet", amount: "35", received: "35",
    at: asOf, capital: "32" });
  const withdrawal = view();
  assert.equal(withdrawal.ARS.realized, "3.00");
  assert.equal(withdrawal.accounts[2]?.capital, "48.00");
  assert.equal(withdrawal.accounts[2]?.gain, "7.00");
  assert.equal(withdrawal.ARS.income, "0.00");
  delete data.transfers[1]!.capital;
  assert.equal(view().accounts[2]?.gain, null);
  fund.excluded = true;
  assert.equal(view().ARS.liquid, "335.19");
  assert.equal(view().ARS.projected, "335.19");
});

test("real salary, loans, earnings, external refunds and expected deposits have distinct impacts", () => {
  const data = ledger(
    movement("deposit", { kind: "income", incomeType: "freelance", amount: "20" }),
    movement("debt", { kind: "income", incomeType: "loan", amount: "30" }),
    movement("future", { kind: "income", incomeType: "loan", amount: "40" }),
    movement("interest", { kind: "income", incomeType: "interest", amount: "1" }),
    movement("rebate", { kind: "refund", amount: "3.21" }),
  );
  const view = () => financeSummary(data, month, options);
  assert.equal(view().ARS.available, "321.50");
  assert.equal(view().ARS.consumption, "0.00");
  for (const row of data.movements.filter(m => m.id !== "future")) {
    data.payments.push({ id: "p-" + row.id, accountId: "wallet", at: posted,
      movementId: row.id, amount: row.amount!, reflected: row.id === "deposit" });
  }
  const current = view();
  assert.equal(current.ARS.income, "21.00");
  assert.equal(current.ARS.disbursed, "30.00");
  assert.equal(current.ARS.earnings, "1.00");
  assert.equal(current.ARS.consumption, "-3.21");
  assert.equal(current.ARS.available, "355.71");
  assert.equal(current.ARS.projected, "395.71");
  assert.equal(cashStatistics(data, current, "ARS").income, "21.00");
});

test("a lower confirmed price keeps the unspent part of its reservation separate", () => {
  const data = ledger(movement("repair", { amount: "14.06", reserved: "33.48" }));
  data.budgets.push({ id: "b", label: "Repairs", period: month, currency: "ARS", amount: "25.68" });
  const result = financeSummary(data, month, options);
  assert.equal(result.budgets[0]?.spent, "14.06");
  assert.equal(result.budgets[0]?.allocated, "19.42");
  assert.equal(result.budgets[0]?.excess, "0.00");
  assert.equal(result.ARS.committed, "33.48");
});

test("unknown debt stays open even when a known portion is reserved and counts towards a budget", () => {
  const unknown = movement("repair", { amount: null, certainty: "unknown", reserved: "35" });
  const data = ledger(unknown);
  data.budgets.push({ id: "b", label: "Repairs", period: month, currency: "ARS", amount: "50" });
  const view = () => financeSummary(data, month, options);
  const first = view();
  assert.equal(first.items[0]?.remaining, null);
  assert.equal(first.items[0]?.committed, "35.00");
  assert.equal(first.ARS.unconfirmed, 1);
  assert.equal(first.ARS.pending, "35.00");
  assert.equal(first.budgets[0]?.allocated, "35.00");
  assert.equal(first.ARS.committed, "50.00");
  assert.equal(first.ARS.projected, "271.50");
  assert.equal(first.ARS.incomplete, true);
  unknown.reference = "60.24";
  assert.equal(view().ARS.available, "261.26");
  assert.equal(view().ARS.budgetReserve, "0.00");
  unknown.released = true;
  assert.equal(view().ARS.reserved, "0.00");
  assert.equal(view().ARS.committed, "60.24");
  assert.equal(view().items[0]?.status, "pending");
});

test("calendar paydays and salary forecasts cannot shift the current month or fund today's spending", () => {
  const settings: Settings = { id: "cal", mode: "calendar", paydays: ["2032-05-21"], workdays: [],
    holidays: [], businessDays: 3, carry: false };
  const salary = movement("salary", { kind: "income", incomeType: "salary", date: "2032-05-15", amount: "500" });
  const data = ledger(salary, movement("large", { amount: "350" }));
  assert.equal(nextPayday(data, salary.date!), null);
  data.settings.push(settings);
  assert.equal(nextPayday(data, salary.date!), "2032-05-21");
  const view = financeSummary(data, month, { asOf: "2032-05-21T17:00:00.000Z" });
  assert.equal(view.livePeriod, month);
  assert.equal(view.ARS.available, "-28.50");
  assert.equal(view.ARS.projected, "471.50");
  salary.date = "2032-05-25";
  assert.equal(nextPayday(data, view.today), salary.date);
  data.balances = [];
  assert.equal(financeSummary(data, month, options).ARS.available, null);
  assert.equal(financeSummary(data, month, options).ARS.incomplete, true);
});
