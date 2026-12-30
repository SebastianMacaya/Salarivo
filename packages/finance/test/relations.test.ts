import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptyFinance, financeSummary, moneyJourney, relationSuggestions, reviewIds, type FinanceData, type Movement,
  type Relation,
} from "../src/index.ts";

const at = "2022-03-04T13:00:00.000Z";
const period = "2022-03";
function movement(id: string, props: Partial<Movement> = {}): Movement {
  return { id, period, label: "Prueba", certainty: "confirmed", amount: "17.21", currency: "ARS", kind: "expense", ...props };
}
function dataSet(): FinanceData {
  const data = emptyFinance();
  data.accounts = [
    { id: "bank", label: "Banco", currency: "ARS" },
    { id: "wallet", label: "Billetera", currency: "ARS" },
    { id: "usd", label: "Otra moneda", currency: "USD" },
  ];
  data.movements = [movement("a"), movement("b", { kind: "income" })];
  data.payments = [
    { id: "p1", movementId: "a", accountId: "bank", amount: "17.21", at },
    { id: "p2", movementId: "b", accountId: "wallet", amount: "17.21", at: "2022-03-04T13:07:00.000Z" },
  ];
  return data;
}
const decision: Relation = { id: "decision", status: "confirmed", kind: "route", recordId: "b", relatedId: "a" };

test("multiple matches remain suggestions, never edits, and decisions apply in both directions", () => {
  const data = dataSet();
  data.movements.push(movement("other", { kind: "income" }));
  data.payments.push({ ...data.payments[1]!, id: "second", movementId: "other" });
  const before = structuredClone(data);
  assert.deepEqual(relationSuggestions(data), [
    { recordId: "a", relatedId: "b", reason: "transfer" }, { recordId: "a", relatedId: "other", reason: "transfer" },
  ]);
  assert.deepEqual(moneyJourney(data, "b").steps.map(s => s.row.id), ["b"]);
  assert.deepEqual(data, before);
  assert.deepEqual(reviewIds(data), new Set(["a","b","other"]));
  for (const status of ["deferred", "rejected", "removed", "confirmed"] as const) {
    data.relations = [{ ...decision, status }];
    assert.equal(relationSuggestions(data).length, 1);
    assert.equal(reviewIds(data).has("b"), status === "deferred");
    assert.equal(moneyJourney(data, "b").steps.length, status === "confirmed" ? 2 : 1);
  }
  data.relations = [{ ...decision, status: "deferred" }];
  data.movements[0]!.cancelled = true;
  assert.equal(reviewIds(data).size, 0);
});

test("time, currency, account, exact cents and evidence constrain transfer suggestions", () => {
  for (const change of [
    { accountId: "bank" }, { at: "2022-03-04T14:00:00.000Z" }, { reversed: true }, { amount: "17.20" }, { groupId: "g" },
  ]) {
    const data = dataSet();
    data.payments[1] = { ...data.payments[1]!, ...change };
    assert.deepEqual(relationSuggestions(data), []);
  }
  for (const change of [{ cancelled: true }, { incomeType: "salary" }, { documentId: "stub" }, { currency: "USD" }] as const) {
    const data = dataSet();
    data.movements[1] = { ...data.movements[1]!, ...change };
    assert.deepEqual(relationSuggestions(data), []);
  }
  const data = dataSet();
  data.payments[1]!.at = "2022-03-04T14:00:00.000Z";
  data.movements[0]!.voucher = "Ficticio";
  data.movements[1]!.voucher = "FICTICIO";
  assert.equal(relationSuggestions(data)[0]?.reason, "transfer");
});

test("conversion proceeds and fees use separate units and never create an automatic chain", () => {
  const data = dataSet();
  data.transfers = [
    { id: "fx", fromId: "usd", toId: "wallet", amount: "0.43", received: "17.25", at },
    { id: "out", fromId: "wallet", toId: "bank", amount: "17.21", received: "17.21", fee: "0.04", at: "2022-03-04T13:08:00.000Z" },
  ];
  assert.ok(relationSuggestions(data).some(p => p.reason === "continuation" && p.recordId === "fx" && p.relatedId === "out"));
  assert.equal(moneyJourney(data, "out").steps.length, 1);
  data.transfers[1]!.fee = "0.05";
  assert.ok(!relationSuggestions(data).some(p => p.recordId === "fx"));
});

test("partial branches, merged routes, loops and habit stages preserve totals", () => {
  const data = dataSet();
  data.transfers = [{ id: "t", fromId: "wallet", toId: "bank", amount: "30.20", received: "30.20", at }];
  data.movements.push(movement("part", { amount: "12.99", reserved: "14.01" }));
  data.payments.push({ id: "p3", accountId: "bank", movementId: "part", amount: "9.20", at });
  data.habits.push({ id: "tracking", kind: "general", label: "Pruebas", currency: "ARS" });
  data.habitEvents = [
    { id: "sent", kind: "wallet", habitId: "tracking", confirmed: true, impact: "linked", transferId: "t", value: "30.20", unit: "ARS", date: "2022-03-04" },
    { id: "fx", kind: "conversion", habitId: "tracking", confirmed: true, impact: "none", parentId: "sent", value: "0.98764321", unit: "USDT", date: "2022-03-05" },
  ];
  const before = financeSummary(data, period, { asOf: "2022-03-31T14:00:00.000Z" }).ARS;
  for (const [a,b] of [["t","a"], ["t","part"], ["part","b"], ["a","b"]] as const) {
    data.relations.push({ id: a + b, recordId: a, relatedId: b, kind: "route", status: "confirmed" });
  }
  const journey = moneyJourney(data, "b");
  assert.equal(journey.steps.length, 6);
  assert.equal(journey.steps.at(-1)?.row.id, "fx");
  assert.equal(journey.steps.find(s => s.row.id === "part")?.entries[0]?.amount, "9.20");
  assert.equal(moneyJourney(data, "missing").steps.length, 0);
  assert.deepEqual(financeSummary(data, period, { asOf: "2022-03-31T14:00:00.000Z" }).ARS, before);
  data.relations.forEach(r => { if (r.recordId === "t") r.status = "removed"; });
  assert.equal(moneyJourney(data, "b").steps.length, 3);
  assert.equal(moneyJourney(data, "t").steps.length, 3);
});

test("matching card line and refund are a hypothesis even when they share the confirmed statement", () => {
  const data = emptyFinance();
  const props = { cardId: "card", merchant: "Local sintético", date: "2022-03-02" };
  data.movements = [
    movement("bill", { kind: "statement", cardId: "card" }),
    movement("sale", { ...props, kind: "purchase" }),
    movement("credit", { ...props, kind: "refund", date: "2022-03-08" }),
    movement("pending", { ...props, kind: "purchase", merchant: "Otro lugar", unbilled: true }),
  ];
  assert.deepEqual(relationSuggestions(data), [{ recordId: "sale", relatedId: "credit", reason: "refund" }]);
  assert.equal(moneyJourney(data, "pending").steps.length, 1);
  const steps = moneyJourney(data, "sale").steps;
  assert.equal(steps.length, 3);
  assert.deepEqual(steps.find(s => s.row.id === "sale")?.links, [{ other: "bill", type: "statement" }]);
  data.relations.push({ id: "credit-sale", recordId: "credit", relatedId: "sale", kind: "refund", status: "confirmed" });
  assert.deepEqual(relationSuggestions(data), []);
  assert.equal(moneyJourney(data, "credit").steps.length, 3);
});

test("explicit review and duplicates remain separate from bank reconciliation", () => {
  const data = dataSet();
  data.relations = [{ ...decision, kind: "duplicate" }, { id: "review", recordId: "a", kind: "review", status: "deferred" }];
  assert.deepEqual(reviewIds(data), new Set(["a","b"]));
  data.relations[0]!.status = "removed";
  assert.deepEqual(reviewIds(data), new Set(["a"]));
  data.relations[1]!.status = "removed";
  assert.equal(reviewIds(data).size, 0);
  assert.equal(data.movements[0]!.reconciled, undefined);
});

test("grouped rent and statement payment evidence link only the records actually paid", () => {
  const data = emptyFinance();
  data.movements = [
    movement("rent", { reserved: "17.21", group: "Edificio QA" }),
    movement("fee", { group: "Edificio QA" }),
    movement("other", { group: "Edificio QA" }),
    movement("bill", { kind: "statement", cardId: "card" }),
    movement("control", { kind: "control", paymentId: "paid", reconciled: true, cardId: "card", method: "payment" }),
  ];
  const payment = { accountId: "bank", at, amount: "17.21" };
  data.payments = [
    { ...payment, id: "p1", movementId: "rent", rent: true, groupId: "joint" },
    { ...payment, id: "p2", movementId: "fee", rent: true, groupId: "joint" },
    { ...payment, id: "paid", movementId: "bill" },
  ];
  assert.deepEqual(moneyJourney(data, "rent").steps.map(step => step.row.id), ["rent", "fee"]);
  assert.equal(moneyJourney(data, "other").steps.length, 1);
  assert.equal(moneyJourney(data, "bill").steps.length, 2);
  data.payments.forEach(p => p.reversed = true);
  assert.equal(moneyJourney(data, "rent").steps.length, 1);
  assert.equal(moneyJourney(data, "bill").steps.length, 1);
});
