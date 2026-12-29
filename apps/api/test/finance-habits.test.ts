import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { emptyFinance, financeSummary, habitReport, type FinanceData, type Habit, type HabitEvent } from "@salarivo/finance";
import { applyChanges, FinanceError, parseCommand } from "../src/finance-validation.ts";

const now = "2033-05-11T20:00:00.000Z", date = "2033-05-11", period = "2033-05";
const account = { id: randomUUID(), currency: "ARS", label: "Cuenta" };
const wallet = { id: randomUUID(), currency: "ARS", label: "Intermediaria", type: "wallet" };
const category = { id: randomUUID(), label: "Selección" };
const habit: Habit = { id: randomUUID(), currency: "ARS", label: "Seguimiento", kind: "gaming" };
const event: HabitEvent = { id: randomUUID(), habitId: habit.id, kind: "wallet", date, time: "12:15:01", unit: "ARS",
  value: "12.70", impact: "pending", confirmed: true };
const transfer = { id: randomUUID(), fromId: account.id, toId: wallet.id, amount: "12.70", received: "12.70", at: date + "T15:15:01.000Z" };
const movement = { id: randomUUID(), kind: "expense", period, amount: "12.70", certainty: "confirmed", currency: "ARS",
  categoryId: category.id, label: "Compra", date, personalUse: "avoid", avoidable: true };

function submit(changes: object, base: FinanceData = emptyFinance()) {
  const data = structuredClone(base);
  const command = parseCommand({ requestId: randomUUID(), revision: data.revision, changes });
  applyChanges(data, command.changes, now);
  data.revision++;
  return data;
}
const start = () => submit({
  accounts: [account, wallet], categories: [category], habits: [habit],
  balances: [account, wallet].map(a => ({ id: randomUUID(), accountId: a.id, at: date + "T14:00:00.000Z",
    amount: a === account ? "100" : "0" })),
});
const report = (data: FinanceData) => habitReport(data, habit, date, date, now);
const summary = (data: FinanceData) => financeSummary(data, period, { asOf: now }).ARS;

test("owner-local references, dates, units, precision and unknown fields are validated before saving", () => {
  const data = start();
  for (const fields of [
    { habitId: randomUUID() }, { accountId: randomUUID() }, { movementId: randomUUID(), impact: "linked" },
    { transferId: randomUUID(), impact: "linked" }, { parentId: randomUUID() }, { parentId: event.id },
    { date: "2033-02-29" }, { date: "2034-01-01" }, { time: "23:20:00" }, { time: "00:00" }, { time: "24:00:00" },
    { unit: "BTC" }, { unit: "USDT", value: "1.123456789" }, { value: "0.005" }, { value: 7.5 }, { value: "-13" },
    { unit: "USDT", rateSource: "Manual" }, { rate: "3", rateSource: "Manual" }, { unit: "USD", rate: "2" },
    { sourceKey: "not valid" }, { sourceKey: "x".repeat(97) }, { userId: randomUUID() }, { notes: "x".repeat(501) },
    { impact: "linked" }, { lossFrom: date }, { kind: "settlement" },
  ]) assert.throws(() => submit({ habitEvents: [{ ...event, ...fields }] }, data), FinanceError);
  for (const fields of [{ habitId: randomUUID() }, { personalUse: "unknown" }, { avoidable: "true" }]) {
    assert.throws(() => submit({ movements: [{ ...movement, ...fields }] }, data), FinanceError);
  }
  const good = submit({ habitEvents: [{ ...event, unit: "USDT", value: "0.00000001", rate: "1250000", rateSource: "Manual" }] }, data);
  assert.equal(report(good).allocated, "0.01");
});

test("a source key survives corrections and cancellation and cannot be imported twice", () => {
  const row = { ...event, sourceKey: "synthetic_row_001" };
  const original = submit({ habitEvents: [row] }, start());
  const correction = submit({ habitEvents: [{ ...row, value: "15" }] }, original);
  assert.equal(report(correction).allocated, "15.00");
  for (const candidate of [event, { ...row, sourceKey: "changed" }, { ...row, id: randomUUID() }]) {
    assert.throws(() => submit({ habitEvents: [candidate] }, correction), FinanceError);
  }
  const cancelled = submit({ habitEvents: [{ ...row, cancelled: true }] }, correction);
  assert.equal(report(cancelled).allocated, null);
  assert.throws(() => submit({ habitEvents: [{ ...row, id: randomUUID() }] }, cancelled), FinanceError);
});

test("only direct, confirmed outflows after an existing cutoff may debit a balance", () => {
  const base = start();
  const pending = submit({ habitEvents: [event] }, base);
  assert.equal(summary(pending).available, "100.00");
  const debit = { ...event, accountId: account.id, impact: "debit" };
  for (const fields of [
    { confirmed: false }, { accountId: undefined }, { time: undefined }, { time: "11:00:00" }, { time: "10:59:59" },
    { kind: "deposit" }, { kind: "manualLoss" }, { unit: "USD" }, { transferId: transfer.id }, { movementId: movement.id },
  ]) assert.throws(() => submit({ transfers: [transfer], movements: [movement], habitEvents: [{ ...debit, ...fields }] }, base), FinanceError);
  assert.throws(() => submit({ accounts: [account], habits: [habit], habitEvents: [debit] }), FinanceError);
  const debited = submit({ habitEvents: [debit] }, pending);
  assert.equal(summary(debited).available, "87.30");
  const absorbed = submit({ balances: [{ id: randomUUID(), accountId: account.id, at: now, amount: "87.30" }] }, debited);
  assert.equal(summary(absorbed).available, "87.30");
  assert.equal(summary(submit({ habitEvents: [{ ...debit, notes: "Confirmado" }] }, absorbed)).available, "87.30");
  assert.throws(() => submit({ habitEvents: [{ ...debit, id: randomUUID() }] }, absorbed), FinanceError);
});

test("a transfer held on arrival and a linked purchase cannot generate a second debit or second link", () => {
  const base = submit({ transfers: [transfer], movements: [movement] }, start());
  const held = { ...event, transferId: transfer.id, impact: "held", accountId: wallet.id };
  const linked = { ...event, id: randomUUID(), movementId: movement.id, impact: "linked" };
  const data = submit({ habitEvents: [held, linked] }, base);
  assert.equal(summary(data).assets, "100.00");
  assert.equal(summary(data).liquid, "87.30");
  assert.equal(summary(data).committed, "12.70");
  assert.equal(summary(data).available, "74.60");
  for (const row of [{ ...held, accountId: account.id }, { ...held, value: "30" }, { ...linked, value: "30" },
    { ...held, id: randomUUID() }, { ...linked, id: randomUUID() }, { ...linked, transferId: transfer.id }]) {
    assert.throws(() => submit({ habitEvents: [row] }, data), FinanceError);
  }
  const deposit = { ...event, id: randomUUID(), kind: "deposit", parentId: event.id, impact: "none" };
  const converted = submit({ habitEvents: [deposit] }, data);
  assert.equal(report(converted).allocated, "25.40");
  assert.equal(report(converted).deposits, "12.70");
  const second = { ...habit, id: randomUUID() };
  assert.throws(() => submit({ habits: [second], habitEvents: [{ ...deposit, habitId: second.id }] }, data), FinanceError);
  assert.throws(() => submit({ habitEvents: [{ ...deposit, id: randomUUID(), parentId: deposit.id }] }, converted), FinanceError);
});

test("a statement must explicitly replace a manual loss, including overlapping boundary days", () => {
  const manual = { ...event, kind: "manualLoss", value: "5.25", lossFrom: "2033-05-08", impact: "none" };
  const settlement = { opening: "0", closing: "1", deposits: "12.70", withdrawals: "3", from: "2033-05-08", to: date };
  const row = { ...event, id: randomUUID(), kind: "settlement", settlement, value: "0", impact: "none" };
  const data = submit({ habitEvents: [manual] }, start());
  assert.throws(() => submit({ habitEvents: [row] }, data), FinanceError);
  assert.throws(() => submit({ habitEvents: [{ ...manual, id: randomUUID(), date: "2033-05-08" }] }, data), FinanceError);
  for (const patch of [{ value: "1" }, { unit: "USD" }, { settlement: { ...settlement, closing: undefined } },
    { settlement: { ...settlement, withdrawals: "-1" } }, { settlement: { ...settlement, to: "2033-05-09" } }]) {
    assert.throws(() => submit({ habitEvents: [{ ...row, ...patch }] }, start()), FinanceError);
  }
  const corrected = submit({ habitEvents: [{ ...manual, cancelled: true }, row] }, data);
  assert.equal(habitReport(corrected, habit, settlement.from, settlement.to, now).loss, "-8.70");
  assert.equal(summary(corrected).available, "100.00");
});

test("personal limits accept zero and reject invalid references, counts, duplicates and thresholds", () => {
  const limit = { metric: "count", window: "day", value: "0", alerts: [50, 80, 100, 101] };
  const good = { ...habit, limits: [limit], categoryIds: [category.id], references: { income: "10", asOf: date } };
  const data = submit({ habits: [good] }, start());
  assert.equal(data.habits[0]!.limits![0]!.value, "0");
  for (const fields of [
    { categoryIds: [randomUUID()] }, { limits: [limit, limit] }, { limits: [{ ...limit, value: "1.50" }] },
    { limits: [{ ...limit, alerts: [30] }] }, { limits: [{ ...limit, alerts: [50, 50] }] },
    { references: { income: "0", asOf: date } }, { references: { income: "1", asOf: "2034-01-01" } }, { currency: "USD" },
  ]) assert.throws(() => submit({ habits: [{ ...good, ...fields }] }, data), FinanceError);
});
