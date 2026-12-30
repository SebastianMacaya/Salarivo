import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { emptyFinance, financeSummary, type FinanceData, type Movement } from "@salarivo/finance";
import { applyChanges, FinanceError, parseCommand } from "../src/finance-validation.ts";

const period = "2031-08", at = "2031-08-10T15:00:00.000Z", now = "2031-08-12T18:00:00.000Z";
const account = { id: randomUUID(), label: "Caja", currency: "ARS", type: "bank" } as const;
const foreign = { id: randomUUID(), label: "USD", currency: "USD", type: "cash" } as const;
const opening = { id: randomUUID(), accountId: account.id, at, amount: "315.00" };
const hold: Movement = { id: randomUUID(), kind: "expense", currency: "ARS", label: "Arreglo", period,
  amount: "82.40", certainty: "estimated", reserved: "82.40", reservationOnly: true,
  reserveAccountId: account.id, tags: ["Casa"], voucher: "Referencia sintética" };

function submit(changes: object, previous = emptyFinance()) {
  const data = structuredClone(previous);
  const command = parseCommand({ requestId: randomUUID(), revision: previous.revision, changes });
  applyChanges(data, command.changes, now);
  data.revision++;
  return data;
}

const summary = (data: FinanceData) => financeSummary(data, period, { asOf: now });
const ledger = () => submit({ accounts: [account, foreign], balances: [opening], movements: [hold] });

test("debit and prepaid instruments never create a second balance and follow the payment account", () => {
  const second = { ...account, id: randomUUID() };
  const card = { id: randomUUID(), label: "Tarjeta de prueba", kind: "debit", accountId: account.id };
  const expense = { ...hold, id: randomUUID(), certainty: "confirmed" };
  const payment = { id: randomUUID(), accountId: account.id, movementId: expense.id, amount: "15.10",
    at: now, instrumentId: card.id };
  const base = submit({ cards: [card], movements: [expense], accounts: [second] }, ledger());
  const data = submit({ payments: [payment] }, base);
  assert.equal(summary(data).ARS.balance, "299.90");
  assert.equal(summary(submit({ cards: [{ ...card, archived: true }] }, data)).ARS.balance, "299.90");
  assert.equal(summary(submit({ cards: [{ ...card, kind: "prepaid" }], payments: [payment] }, base)).ARS.balance, "299.90");
  assert.throws(() => submit({ payments: [{ ...payment, instrumentId: randomUUID() }] }, base), FinanceError);
  assert.throws(() => submit({ payments: [{ ...payment, accountId: second.id }] }, base), FinanceError);
  for (const patch of [{ kind: "credit" }, { status: "paused" }, { status: "expired" }, { archived: true }]) {
    assert.throws(() => submit({ payments: [payment], cards: [{ ...card, ...patch }] }, base), FinanceError);
  }
  assert.throws(() => submit({ cards: [{ ...card, accountId: second.id }] }, data), FinanceError);
  const reversed = submit({ payments: [{ ...payment, reversed: true }] }, data);
  assert.equal(summary(reversed).ARS.balance, "315.00");
});

test("relations allow only unique pairs of local operations and never modify a posting", () => {
  const destination = { ...account, id: randomUUID() };
  const transfer = { id: randomUUID(), fromId: account.id, toId: destination.id, amount: "6", received: "6", at,
    reference: "Transferencia de prueba" };
  const relation = { id: randomUUID(), recordId: transfer.id, relatedId: hold.id, kind: "route", status: "confirmed" };
  const base = submit({ accounts: [destination], transfers: [transfer] }, ledger());
  const data = submit({ relations: [relation] }, base);
  assert.deepEqual(summary(data).ARS, summary(base).ARS);
  assert.deepEqual(summary(submit({ relations: [{ ...relation, status: "removed" }] }, data)).ARS, summary(base).ARS);
  for (const reference of ["x".repeat(101), "0".repeat(16), "PIN 0000"]) {
    assert.throws(() => submit({ transfers: [{ ...transfer, reference, id: randomUUID() }] }, base), FinanceError);
  }
  for (const relatedId of [transfer.id, account.id, opening.id, relation.id, randomUUID()]) {
    assert.throws(() => submit({ relations: [{ ...relation, id: randomUUID(), relatedId }] }, data), FinanceError);
  }
  for (const patch of [{ kind: "review" }, { status: "unknown" }, { relatedId: undefined }, { kind: "unknown" }]) {
    assert.throws(() => submit({ relations: [{ ...relation, ...patch }] }, base), FinanceError);
  }
  assert.throws(() => submit({ relations: [{ ...relation, id: randomUUID(), recordId: hold.id,
    relatedId: transfer.id, status: "rejected" }] }, data), FinanceError);
  const review = { id: randomUUID(), recordId: hold.id, kind: "review", status: "deferred" };
  const marked = submit({ relations: [review] }, data);
  assert.throws(() => submit({ relations: [{ ...review, id: randomUUID() }] }, marked), FinanceError);
  assert.equal(submit({ relations: [{ ...review, status: "removed" }] }, marked).relations.length, 2);
});

test("wallet appearance, preferred accounts and issuer metadata survive a book revision independently of balances", () => {
  const settings = { id: randomUUID(), mode: "calendar", businessDays: 1, holidays: [], workdays: [],
    paydays: [], carry: true, accountView: "compact", hideLast4: true, expenseAccountId: account.id, incomeAccountId: foreign.id };
  const appearance = { primary: "#17375f", secondary: "#AABBCC", style: "gradient", icon: "wallet", logo: "bank-test" };
  const changes = {
    settings: [settings],
    accounts: [{ ...account, appearance, institutionId: "bank-test", alias: "Mi cuenta", product: "Ahorro",
      hidden: true, favorite: true, order: 0, last4: "0007" }],
    loans: [{ id: randomUUID(), label: "Plan", institutionId: "bank-test", type: "fixed",
      principal: "340.12", currency: "ARS", total: 4, paid: 0 }],
  };
  const base = ledger();
  const data = submit(changes, base);
  assert.deepEqual(data.accounts[0]?.appearance, appearance);
  assert.equal(data.settings[0]?.hideLast4, true);
  assert.equal(data.loans[0]?.institutionId, "bank-test");
  assert.deepEqual(summary(data).ARS, summary(base).ARS);
  for (const patch of [
    { expenseAccountId: randomUUID() }, { incomeAccountId: randomUUID() }, { accountView: "external" }, { hideLast4: 1 },
  ]) assert.throws(() => submit({ settings: [{ ...settings, ...patch }] }, data), FinanceError);
  assert.throws(() => submit({ accounts: [{ ...changes.accounts[0], currency: "USD" }] }, data), FinanceError);
});

test("card statements and budgets can only reference an owned primary credit card", () => {
  const legacy = { id: randomUUID(), label: "Crédito", additional: ["Otro titular"] };
  const primary = { ...legacy, kind: "credit", institutionId: "bank-test", tier: "Gold", network: "visa",
    currencies: ["ARS", "USD"], limit: "450.10", available: "0.00", limitCurrency: "ARS", accountId: account.id,
    sharedLimit: true, close: "2031-08-15", due: "2031-09-03", hidden: true, status: "paused" };
  const extra = { id: randomUUID(), label: "Otra", kind: "credit", additionalOf: primary.id, sharedLimit: true };
  const debit = { id: randomUUID(), label: "Débito", accountId: account.id, kind: "debit", currencies: ["ARS"] };
  const prepaid = { ...debit, id: randomUUID(), virtual: true, kind: "prepaid", network: "other", customNetwork: "Local" };
  const statement = { id: randomUUID(), label: "Resumen", kind: "statement", amount: "74.90", currency: "ARS",
    cardId: legacy.id, period, certainty: "confirmed" };
  const base = submit({ cards: [legacy], movements: [statement] }, ledger());
  const data = submit({ cards: [extra, primary, debit, prepaid] }, base);
  assert.deepEqual(summary(data).ARS, summary(base).ARS);
  assert.equal(data.cards.find(c => c.id === primary.id)?.available, "0.00");
  assert.equal(data.cards.find(c => c.id === extra.id)?.available, undefined);
  for (const cardId of [extra.id, debit.id, prepaid.id, randomUUID()]) {
    assert.throws(() => submit({ movements: [{ ...statement, cardId }] }, data), FinanceError);
    assert.throws(() => submit({ budgets: [{ id: randomUUID(), cardId, period, label: "Mes", amount: "7", currency: "ARS" }] }, data), FinanceError);
  }
  for (const invalid of [
    { ...extra, additionalOf: extra.id }, { ...extra, additionalOf: debit.id }, { ...extra, additionalOf: randomUUID() },
    { ...extra, id: randomUUID(), additionalOf: extra.id }, { ...extra, available: "19", limitCurrency: "ARS" },
    { ...debit, accountId: undefined }, { ...debit, accountId: randomUUID() }, { ...debit, currencies: ["USD"] },
    { ...prepaid, limitCurrency: "ARS", limit: "300" }, { ...prepaid, close: "2031-11-06" },
    { ...primary, limitCurrency: undefined }, { ...primary, currencies: ["USD"] }, { ...primary, accountId: randomUUID() },
    { ...primary, limit: 20 }, { ...primary, available: "1.004" }, { ...primary, currencies: ["ARS", "ARS"] },
    { ...primary, status: "deleted" }, { ...primary, due: "2031-08-14" }, { ...primary, close: "2031-02-29" },
    { ...debit, id: legacy.id },
  ]) assert.throws(() => submit({ cards: [invalid] }, data), FinanceError);
});

test("wallet inputs reject credentials, full bank numbers and executable or remote appearance values", () => {
  const card = { id: randomUUID(), label: "Tarjeta" };
  const pan = "００００．".repeat(4);
  for (const patch of [
    { label: pan }, { holder: "0".repeat(12) }, { additional: [pan] }, { bank: pan }, { tier: pan },
    { customNetwork: "CVV 000" }, { last4: 1234 }, { last4: "123" }, { last4: "12345" },
    { pin: "0000" }, { cvv: "000" }, { password: "qa" }, { number: pan }, { userId: randomUUID() },
    { institutionId: "javascript:alert(1)" }, { network: "a-" + "0000-".repeat(4) }, { order: -1 },
    { appearance: { logo: "https://example.test/logo" } }, { appearance: { background: "url(...)" } },
    { appearance: { primary: "#fff" } }, { appearance: { icon: "<svg>" } }, { appearance: { style: "../dark" } },
  ]) assert.throws(() => submit({ cards: [{ ...card, ...patch }] }), FinanceError);
  for (const patch of [{ alias: pan }, { label: pan }, { notes: "PIN: 0000" }, { notes: "Contraseña: ejemplo" },
    { product: pan }, { cbu: "0".repeat(22) }]) {
    assert.throws(() => submit({ accounts: [{ ...account, ...patch }] }), FinanceError);
  }
  assert.throws(() => submit({ movements: [{ ...hold, holder: pan }] }, ledger()), FinanceError);
});

test("new references, reservation amounts and free text are checked inside the owner's book", () => {
  for (const fields of [
    { accountId: randomUUID() }, { accountId: foreign.id }, { reserveAccountId: randomUUID() },
    { reserveAccountId: foreign.id }, { reserved: 12 }, { reserved: "-1" }, { reserved: "2.111" },
    { reserved: "0" }, { incomeType: "other" }, { kind: "income" }, { tags: ["x".repeat(41)] },
    { tags: Array(11).fill("etiqueta") }, { voucher: "x".repeat(161) }, { voucher: "\u0000" },
  ]) assert.throws(() => submit({ movements: [{ ...hold, ...fields }] }, ledger()), FinanceError);
  assert.throws(() => submit({ accounts: [{ ...account, investment: { capital: "1" } }] }, ledger()), FinanceError);
  assert.throws(() => submit({ accounts: [{ ...account, type: "investment",
    investment: { maturity: "2031-02-29", liquidity: "locked" } }] }, ledger()), FinanceError);
});

test("partial payments keep the estimate until the final amount is explicitly confirmed", () => {
  const payment = { id: randomUUID(), accountId: account.id, movementId: hold.id, amount: "35", at: now, method: "Pago" };
  const data = submit({ payments: [payment] }, ledger());
  assert.equal(summary(data).ARS.reserved, "47.40");
  assert.equal(summary(data).ARS.available, "232.60");
  const final = { ...payment, id: randomUUID(), amount: "48" };
  for (const amount of ["47.40", "48"]) {
    assert.throws(() => submit({ payments: [{ ...final, amount }] }, data), FinanceError);
  }
  const confirmed = { ...hold, amount: "83", originalAmount: hold.amount, certainty: "confirmed" };
  const paid = submit({ movements: [confirmed], payments: [final] }, data);
  assert.equal(summary(paid).ARS.available, "232.00");
  assert.equal(summary(paid).ARS.reserved, "0.00");
  assert.equal(summary(paid).ARS.consumption, "83.00");
  const released = submit({ movements: [{ ...hold, released: true }] }, data);
  assert.equal(summary(released).ARS.available, "280.00");
  assert.equal(summary(released).ARS.consumption, "35.00");
});

test("only confirmed independent housing services without active payments or reservations can be settled externally", () => {
  const lease = { id: randomUUID(), label: "Vivienda QA", currency: "ARS", currentAmount: "100.00",
    basePeriod: period, estimated: false, status: "active", index: "manual" };
  const housing = { leaseId: lease.id, part: "service", joint: false, settledExternally: true };
  const bill = { id: randomUUID(), kind: "expense", label: "Servicio QA", amount: "42.80",
    period, currency: "ARS", certainty: "confirmed", housing };
  const base = submit({ leases: [lease] });
  for (const patch of [
    { kind: "income" }, { certainty: "estimated" }, { amount: null, certainty: "unknown" }, { amount: "0" },
    { reserved: "2.20" }, { reserved: "2.20", released: true, reservationOnly: true }, { cancelled: true },
    ...[{ part: "rent" }, { part: "fee" }, { part: "other" }, { joint: true }, { settledExternally: "true" },
      { leaseId: randomUUID() }].map(fields => ({ housing: { ...housing, ...fields } })),
  ]) assert.throws(() => submit({ movements: [{ ...bill, ...patch }] }, base), FinanceError);
  const direct = submit({ movements: [bill] }, base);
  assert.equal(summary(direct).items[0]?.status, "paid");
  assert.equal(direct.payments.length, 0);
  const payment = { id: randomUUID(), movementId: bill.id, accountId: account.id, amount: "2.20", at: now };
  assert.throws(() => submit({ accounts: [account], payments: [payment] }, direct), FinanceError);
  const open = { ...bill, housing: { ...housing, settledExternally: false } };
  const partial = submit({ accounts: [account], movements: [open], payments: [payment] }, direct);
  assert.equal(summary(partial).items[0]?.status, "partial");
  assert.throws(() => submit({ movements: [bill] }, partial), FinanceError);
  const restored = submit({ movements: [{ ...bill, reserved: "2.20", released: true }],
    payments: [{ ...partial.payments[0], reversed: true }] }, partial);
  assert.equal(summary(restored).items[0]?.paid, "42.80");
  assert.equal(summary(restored).ARS.paid, "0.00");
});

test("rent payments are reversed and corrected as one group without altering an ordinary payment", () => {
  const rent = { id: randomUUID(), kind: "expense", label: "Alquiler QA", group: "Alquiler",
    amount: "100.00", currency: "ARS", certainty: "confirmed", period };
  const fee = { ...rent, id: randomUUID(), label: "Expensas QA", amount: "20.00" };
  const ordinary = { id: randomUUID(), accountId: account.id, at: now, movementId: hold.id, amount: "3.00" };
  const before = submit({ movements: [rent, fee], payments: [ordinary] }, ledger());
  const groupId = randomUUID();
  const installments = [rent, fee].map(m => ({ id: randomUUID(), movementId: m.id, groupId, rent: true,
    accountId: account.id, amount: m.amount, at: now }));
  const [one, two] = installments;
  for (const invalid of [{ rent: false }, { reflected: true }, { at }, { method: "Otro" }]) {
    assert.throws(() => submit({ payments: [one, { ...two, ...invalid }] }, before), FinanceError);
  }
  const paid = submit({ payments: installments }, before);
  const undo = paid.payments.filter(p => p.rent).map(p => ({ ...p, reversed: true }));
  assert.throws(() => submit({ payments: [undo[0]] }, paid), FinanceError);
  const nextGroup = randomUUID();
  const adjusted = [rent, fee].map((m, i) => ({ ...m, amount: i ? "17.00" : "85.00", originalAmount: m.amount }));
  const replacements = installments.map((p, i) => ({ ...p, id: randomUUID(), groupId: nextGroup, amount: adjusted[i]!.amount }));
  const updated = submit({ payments: [...undo, ...replacements], movements: adjusted }, paid);
  assert.deepEqual(updated.payments.filter(p => !p.rent), before.payments);
  assert.ok(updated.payments.filter(p => p.groupId === groupId).every(p => p.reversed));
  assert.equal(summary(updated).accounts[0]!.amount, "210.00");
  assert.equal(summary(submit({ payments: undo }, paid)).accounts[0]!.amount, "312.00");
});

test("a cut can be reviewed and linked once, its immutable balance survives payment reversal", () => {
  const review = { id: randomUUID(), accountId: account.id, at: now, amount: "232.60", difference: "-82.40", treatment: "review" };
  const data = submit({ balances: [review] }, ledger());
  const payment = { id: randomUUID(), movementId: hold.id, accountId: account.id, amount: "82.40", at: now, reflected: true };
  const linked = { ...review, treatment: "linked", paymentId: payment.id, movementId: hold.id };
  const changes = { balances: [linked], payments: [payment], movements: [{ ...hold, certainty: "confirmed" }] };
  for (const fields of [
    { movementId: randomUUID() }, { paymentId: randomUUID() }, { accountId: foreign.id },
    { treatment: "income" }, { difference: "82.40" }, { amount: "240" }, { at },
  ]) assert.throws(() => submit({ ...changes, balances: [{ ...linked, ...fields }] }, data), FinanceError);
  assert.throws(() => submit({ ...changes, payments: [{ ...payment, reflected: false }] }, data), FinanceError);
  const paid = submit(changes, data);
  assert.throws(() => submit({ balances: [review] }, paid), FinanceError);
  assert.equal(summary(paid).ARS.available, "232.60");
  const voided = submit({ payments: [{ ...payment, reversed: true }] }, paid);
  assert.equal(voided.balances[1]?.treatment, "review");
  assert.equal(voided.balances[1]?.paymentId, undefined);
  assert.equal(summary(voided).ARS.assets, "232.60");
  assert.equal(summary(voided).ARS.reserved, "82.40");
});

test("reversing a balance adjustment cancels its generated entry before reclassification", () => {
  const base = submit({ accounts: [account], balances: [opening] });
  for (const [kind, amount, difference] of [["expense", "295", "-20"], ["income", "335", "20"]]) {
    const cut = { id: randomUUID(), accountId: account.id, at: now, amount, difference, treatment: kind };
    function record(data: FinanceData) {
      const movement = { id: randomUUID(), label: "Ajuste", period, currency: "ARS", kind,
        accountId: account.id, amount: "20", certainty: "confirmed" };
      const payment = { id: randomUUID(), accountId: account.id, movementId: movement.id, at: now, amount: "20", reflected: true };
      return submit({ movements: [movement], payments: [payment],
        balances: [{ ...cut, movementId: movement.id, paymentId: payment.id }] }, data);
    }
    const original = record(base);
    const payment = original.payments[0]!;
    const reversal = { ...payment, reversed: true };
    const reversed = submit({ payments: [reversal] }, original);
    assert.equal(reversed.balances[1]?.treatment, "review");
    assert.equal(reversed.movements[0]?.cancelled, true);
    assert.equal(summary(reversed).ARS.available, amount + ".00");
    assert.equal(summary(reversed).ARS.expected, "0.00");
    assert.equal(summary(reversed).ARS.consumption, "0.00");
    assert.deepEqual(summary(record(reversed)).ARS, summary(original).ARS);
    const corrected = submit({ payments: [reversal, { ...payment, id: randomUUID(), method: "Débito" }] }, original);
    assert.deepEqual(summary(corrected).ARS, summary(original).ARS);
    const edited = { ...original.movements[0]!, amount: "30" };
    const partial = submit({ movements: [edited] }, original);
    assert.equal(submit({ payments: [reversal] }, partial).movements[0]?.cancelled, undefined);
    assert.equal(submit({ payments: [reversal], movements: [original.movements[0]!] }, original).movements[0]?.cancelled, undefined);
  }
});

test("transfer rates are checked in both directions, fees debit the source and only investments return capital", () => {
  const fx = { id: randomUUID(), fromId: account.id, toId: foreign.id, amount: "125", rate: "12.50", received: "10",
    fee: "1.25", at: now };
  const exchange = submit({ transfers: [fx] }, ledger());
  assert.equal(summary(exchange).ARS.assets, "188.75");
  for (const fields of [{ fee: "-0.01" }, { capital: "3" }, { received: "10.01" }, { rate: "0" }, { rate: "4" }]) {
    assert.throws(() => submit({ transfers: [{ ...fx, ...fields }] }, ledger()), FinanceError);
  }
  const investment = { ...foreign, type: "investment", excluded: false,
    investment: { capital: "0", liquidity: "immediate", withdrawable: "10" } };
  const result = submit({
    accounts: [investment], balances: [{ id: randomUUID(), accountId: foreign.id, amount: "0", at }],
    transfers: [{ ...fx, id: randomUUID(), fromId: foreign.id, toId: account.id,
      amount: "5", received: "62.50", capital: "4", fee: "0" }],
  }, exchange);
  assert.equal(summary(result).USD.realized, "1.00");
  assert.equal(summary(result).USD.invested, "5.00");
  assert.equal(summary(result).ARS.income, "0.00");
});

test("a non-card reimbursement credits cash once and a loan disbursement is not earned income", () => {
  const refund = { id: randomUUID(), label: "Reintegro", kind: "refund", amount: "8",
    period, certainty: "confirmed", currency: "ARS", accountId: account.id };
  const loan = { ...refund, id: randomUUID(), kind: "income", incomeType: "loan", amount: "125" };
  const movements = [refund, loan];
  const payments = movements.map(m => ({ id: randomUUID(), movementId: m.id, accountId: m.accountId, at: now, amount: m.amount }));
  const data = submit({ movements, payments }, ledger());
  assert.equal(summary(data).ARS.assets, "448.00");
  assert.equal(summary(data).ARS.income, "0.00");
  assert.equal(summary(data).ARS.consumption, "-8.00");
  const card = { id: randomUUID(), label: "Tarjeta" };
  assert.throws(() => submit({ cards: [card], movements: [{ ...refund, cardId: card.id }, loan], payments }, ledger()), FinanceError);
});
