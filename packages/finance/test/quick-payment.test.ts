import assert from "node:assert/strict";
import test from "node:test";
import { emptyFinance, parseQuickPayment, pendingRentPayments, pendingServicePayments,
  quickPayment, receiptPayments, suggestReceiptPayments, type Movement } from "../src/index.ts";

const period = "2026-03", at = "2026-03-04T12:00:00.000Z";
const bill: Movement = { id: "bill", label: "Luz", amount: "600.45", currency: "ARS", period, kind: "expense", certainty: "confirmed" };
function sample() {
  const data = emptyFinance();
  data.accounts.push({ id: "wallet", label: "Mercado Pago", currency: "ARS" },
    { id: "bank", label: "Santander", currency: "ARS" }, { id: "usd", label: "Ahorro", currency: "USD" });
  data.movements.push({ ...bill });
  return data;
}
function prepare(data: ReturnType<typeof sample>, text: string) {
  const input = parseQuickPayment(text, data);
  assert.ok(input && input.accountId && !input.issue, text);
  let sequence = 0;
  return quickPayment(data, { period, ...input, at, accountId: input.accountId }, () => String(++sequence));
}

test("payment messages keep periods, accounts and exact amounts separate from new expenses", () => {
  const data = sample();
  for (const text of ["2500 merienda MP", "Luz Mercado Pago", "Gasté 200 en té", "MP"]) {
    assert.equal(parseQuickPayment(text, data), undefined);
  }
  for (const text of ["Hoy ya pagué la luz con MP", "pague luz mercadopago", "Aboné la factura de la luz MP", "/pago luz MP"]) {
    const preview = prepare(data, text);
    assert.ok(!("issue" in preview));
    assert.equal(preview.amount, "600.45");
    assert.equal(preview.pending, "0.00");
    assert.equal(preview.changes.movements, undefined);
    assert.equal(preview.changes.payments?.[0]?.movementId, "bill");
  }
  assert.deepEqual(parseQuickPayment("pagué cinco mil de gas de 11/2025 MP", data), {
    amount: "5000.00", accountId: "wallet", currency: "ARS", label: "gas", period: "2025-11",
  });
  assert.equal(parseQuickPayment("pagué luz desde ahorro", data, "USD")?.accountId, "usd");
  assert.ok(parseQuickPayment("pagué luz ARS desde ahorro", data, "USD")?.issue);
  for (const text of ["Pagué 0 de luz", "Pagué -2 de luz", "luz ya la pagué 500 MP", "Pagué luz 30 y gas 40",
    "Pagué cuota 2 MP", "pagué Visa Santander", "Pagué luz con otra cuenta", "pagué gas MP Santander",
    "pagué luz 10/2026 12/2026", "Pagué luz MP\n100", "Pagué 50 CVV", "pagué 1234 5678 9012 3456 visa MP"]) {
    assert.ok(parseQuickPayment(text, data)?.issue, text);
  }
});

test("a partial payment only covers the open balance of a confirmed obligation", () => {
  const data = sample();
  data.payments.push({ id: "old", movementId: "bill", at, amount: "600.44", accountId: "wallet" });
  const last = prepare(data, "pagué luz MP");
  assert.ok(!("issue" in last));
  assert.equal(last.amount, "0.01");
  assert.ok("issue" in prepare(data, "pagué 0,02 de luz MP"));
  data.payments[0]!.reversed = true;
  const next = prepare(data, "pagué 0,02 de luz MP");
  assert.ok(!("issue" in next));
  assert.equal(next.pending, "600.43");
  for (const change of [{ certainty: "estimated" }, { amount: null, certainty: "unknown" }, { excluded: true },
    { kind: "income" }, { cancelled: true }, { currency: "USD" }, { period: "2026-04" },
    { housing: { leaseId: "home", part: "service", joint: false, settledExternally: true } }] as const) {
    data.movements = [{ ...bill, ...change }];
    assert.ok("issue" in prepare(data, "pagué luz MP"));
  }
});

test("a joint rent payment preserves the total, even when the partial amount is a single cent", () => {
  const data = sample();
  const housing = { leaseId: "home", joint: true } as const;
  data.movements.push({ ...bill, id: "rent", label: "Casa", housing: { ...housing, part: "rent" } },
    { ...bill, id: "fees", label: "Expensas", amount: "15.00", housing: { ...housing, part: "fee" } });
  const draft = prepare(data, "pagué 0,01 de alquiler MP");
  assert.ok(!("issue" in draft));
  assert.ok(draft.rental);
  assert.equal(draft.pending, "615.44");
  assert.equal(draft.changes.movements, undefined);
  assert.equal(draft.changes.payments?.length, 1);
  assert.equal(draft.changes.payments?.[0]?.movementId, "rent");
  assert.ok("issue" in prepare(data, "pagué expensas MP"));
});

test("a rent receipt offers each compatible month once and allocates only its outstanding lines", () => {
  const data = sample();
  const housing = { leaseId: "home", joint: true } as const;
  const rent = { ...bill, id: "rent", label: "Casa", amount: "500.00", housing: { ...housing, part: "rent" as const } };
  const fees = { ...bill, id: "fees", amount: "100.00", housing: { ...housing, part: "fee" as const } };
  data.movements.push({ ...rent, id: "next", period: "2026-04", amount: "700.00" }, fees, rent,
    { ...bill, id: "legacy", period: "2026-02", group: "Alquiler", amount: "510.01" });
  data.payments.push({ id: "paid", at, movementId: "fees", amount: "89.99", accountId: "wallet" });
  const before = structuredClone(data);
  const request = { amount: "510.01", currency: "ARS" as const, accountId: "bank", at };
  let index = 0;
  const options = pendingRentPayments(data, request, () => String(++index));
  assert.deepEqual(options.map(o => [o.period, o.pending]), [
    ["2026-02", "0.00"], ["2026-03", "0.00"], ["2026-04", "189.99"],
  ]);
  const payments = options[1]!.changes.payments!;
  assert.deepEqual(payments.map(p => [p.movementId, p.amount]), [["fees", "10.01"], ["rent", "500.00"]]);
  assert.ok(payments.every(p => p.at === at && p.accountId === "bank" && p.rent && p.groupId === payments[0]!.groupId));
  assert.ok(options.every(o => !o.changes.movements));
  assert.equal(options[2]!.changes.payments?.[0]?.amount, "510.01");
  assert.deepEqual(data, before);
  data.movements.push({ ...rent, id: "other", amount: "700.00", housing: { ...rent.housing, leaseId: "other" } });
  assert.deepEqual(pendingRentPayments(data, request, () => String(++index)).map(o => o.period), ["2026-02", "2026-04"]);
});

test("a rent receipt cannot debit the wrong account or offer paid, uncertain or unrelated months", () => {
  const data = sample();
  const rent = { ...bill, id: "rent", label: "Alquiler" };
  const request = { amount: "600.45", currency: "ARS" as const, accountId: "bank", at };
  let index = 0;
  const id = () => String(++index);
  data.movements.push(rent);
  assert.equal(pendingRentPayments(data, request, id).length, 1);
  for (const change of [{ accountId: "usd" }, { accountId: "missing" }, { amount: "" }, { amount: "600.46" }, { amount: "0.00" }]) {
    assert.deepEqual(pendingRentPayments(data, { ...request, ...change }, id), []);
  }
  data.accounts[1]!.archived = true;
  assert.deepEqual(pendingRentPayments(data, request, id), []);
  data.accounts[1]!.archived = false;
  for (const change of [{ excluded: true }, { cancelled: true }, { certainty: "estimated" }, { amount: null, certainty: "unknown" },
    { currency: "USD" }, { housing: { leaseId: "home", joint: false, part: "service" } }] as const) {
    data.movements = [bill, { ...rent, ...change }];
    assert.deepEqual(pendingRentPayments(data, request, id), []);
  }
  data.movements = [rent];
  const payment = { id: "p", accountId: "wallet", at, movementId: "rent", amount: request.amount };
  data.payments = [payment];
  assert.deepEqual(pendingRentPayments(data, request, id), []);
  data.payments = [{ ...payment, amount: "0.01", at: "2026-03-04T12:01:00.000Z" }];
  assert.deepEqual(pendingRentPayments(data, request, id), []);
  data.payments[0]!.reversed = true;
  assert.equal(pendingRentPayments(data, request, id).length, 1);
});

test("a utility receipt proposes only unambiguous standalone bills and preserves cents across partial payments", () => {
  const data = sample();
  const housing = { leaseId: "home", part: "service", joint: false, provider: "Proveedor QA" } as const;
  const request = { amount: "500.44", currency: "ARS" as const, accountId: "wallet", at };
  data.movements.push({ ...bill, id: "next", period: "2026-04", label: "Medidor privado", housing },
    { ...bill, id: "first", period: "2026-02", merchant: "Proveedor QA", label: "Consumo" });
  data.payments.push({ id: "paid", movementId: "next", amount: "100.01", accountId: "bank", at });
  const match = (label: string, provider?: string, merchant?: string) =>
    label === "Luz" || provider === "Proveedor QA" || merchant === "Proveedor QA" ? "Luz" : undefined;
  const before = structuredClone(data);
  let index = 0;
  const options = () => pendingServicePayments(data, request, match, () => String(++index));
  const drafts = options();
  assert.deepEqual(drafts.map(c => [c.period, c.pending, c.hint, c.label]), [
    ["2026-02", "100.01", "Luz", "Consumo"], [period, "100.01", "Luz", "Luz"], ["2026-04", "0.00", "Luz", "Medidor privado"],
  ]);
  assert.deepEqual(drafts.map(c => c.changes.payments?.[0]?.movementId), ["first", "bill", "next"]);
  assert.ok(drafts.every(c => c.changes.payments?.length === 1 && !c.changes.movements &&
    c.changes.payments[0]?.amount === request.amount && c.changes.payments[0]?.accountId === "wallet" &&
    c.changes.payments[0]?.at === at && !c.changes.payments[0]?.rent));
  assert.deepEqual(data, before);
  data.movements.push({ ...bill, id: "second" });
  assert.deepEqual(options().map(c => c.period), ["2026-02", "2026-04"]);
});

test("a generic provider match requires a service group or an independently billed housing service or fee", () => {
  const data = sample();
  const housing = { leaseId: "home", part: "service", joint: false } as const;
  const request = { amount: "1.00", currency: "ARS" as const, accountId: "wallet", at };
  for (const change of [{ group: " servicios " }, { housing }, { housing: { ...housing, part: "fee" } }] as const) {
    data.movements = [{ ...bill, ...change }];
    assert.equal(pendingServicePayments(data, request, () => "Servicio", () => "id").length, 1);
    assert.deepEqual(pendingServicePayments(data, request, () => undefined, () => "id"), []);
  }
  data.movements = [{ ...bill, group: "Compras", merchant: "Comercio QA" }];
  assert.deepEqual(pendingServicePayments(data, request, () => "Servicio", () => "id"), []);
});

test("a service receipt cannot split rent, pay unrelated records or debit an invalid account", () => {
  const data = sample();
  const housing = { leaseId: "home", part: "service", joint: false } as const;
  const request = { amount: "600.45", currency: "ARS" as const, accountId: "wallet", at };
  const match = () => "Luz";
  const id = () => "id";
  for (const change of [{ group: "Alquiler mensual" }, { group: "Vivienda" }, { label: "Alquiler" },
    { housing: { ...housing, joint: true } }, { housing: { ...housing, settledExternally: true } },
    { housing: { ...housing, part: "rent" } }, { housing: { ...housing, part: "other" } },
    { reservationOnly: true }, { cardId: "card" }, { loanId: "loan" }, { kind: "statement" }, { kind: "loan" },
    { excluded: true }, { cancelled: true }, { currency: "USD" }, { certainty: "estimated" },
    { amount: "600.44" }, { amount: null, certainty: "unknown" }] as const) {
    data.movements = [{ ...bill, ...change }];
    assert.deepEqual(pendingServicePayments(data, request, match, id), []);
  }
  data.movements = [bill];
  assert.deepEqual(pendingServicePayments(data, { ...request, accountId: "usd" }, match, id), []);
  assert.deepEqual(pendingServicePayments(data, { ...request, amount: "" }, match, id), []);
  data.payments.push({ id: "paid", amount: "600.45", accountId: "bank", movementId: bill.id, at });
  assert.deepEqual(pendingServicePayments(data, request, match, id), []);
  data.payments[0]!.at = "2026-03-04T12:01:00.000Z";
  assert.deepEqual(pendingServicePayments(data, request, match, id), []);
  data.payments[0]!.reversed = true;
  assert.equal(pendingServicePayments(data, request, match, id).length, 1);
});

test("only the bill is payable, never individual credit card lines or a different card", () => {
  const data = sample();
  data.cards.push({ id: "card", label: "Principal", network: "visa" });
  data.movements = [{ ...bill, kind: "statement", cardId: "card", label: "Resumen" },
    { ...bill, id: "line", kind: "purchase", cardId: "card", label: "Café" }];
  const payment = prepare(data, "Pagué la tarjeta Visa con MP");
  assert.ok(!("issue" in payment));
  assert.equal(payment.changes.payments?.[0]?.movementId, "bill");
  assert.ok("issue" in prepare(data, "pagué café MP"));
  assert.ok("issue" in prepare(data, "pagué Mastercard con MP"));
});

test("a captioned proof offers every matching payment in the right period, currency and account", () => {
  const data = sample();
  const request = { label: "Luz", period, amount: "25.10", at, currency: "ARS" as const };
  const payment = { id: "p1", accountId: "wallet", movementId: bill.id, at, amount: "25.10" };
  const other = { ...payment, id: "p2", accountId: "bank" };
  data.payments = [payment, other];
  assert.deepEqual(receiptPayments(data, request), [[payment], [other]]);
  assert.deepEqual(receiptPayments(data, { ...request, accountId: "wallet" }), [[payment]]);
  data.payments[1]!.reversed = true;
  assert.deepEqual(receiptPayments(data, request), [[payment]]);
  for (const change of [{ period: "2026-02" }, { amount: "25.11" }, { currency: "USD" as const },
    { label: "Gas" }, { label: "" }, { at: "2026-03-04T11:59:00.000Z" }]) {
    assert.deepEqual(receiptPayments(data, { ...request, ...change }), []);
  }
  for (const change of [{ cancelled: true }, { excluded: true }]) {
    data.movements = [{ ...bill, ...change }];
    assert.deepEqual(receiptPayments(data, request), []);
  }
});

test("one proof belongs to the whole rent payment including a partial installment", () => {
  const data = sample();
  const housing = { leaseId: "home", joint: true } as const;
  data.movements = [{ ...bill, label: "Casa", housing: { ...housing, part: "rent" } },
    { ...bill, id: "fees", label: "Expensas", housing: { ...housing, part: "fee" } }];
  const common = { accountId: "wallet", at, groupId: "group", rent: true };
  data.payments = [{ ...common, id: "a", movementId: bill.id, amount: "30.01" },
    { ...common, id: "b", movementId: "fees", amount: "5.00" }];
  const input = { label: "alquiler", period, at, currency: "ARS" as const, amount: "35.01" };
  assert.deepEqual(receiptPayments(data, input), [data.payments]);
  assert.deepEqual(receiptPayments(data, { ...input, amount: "5.00", label: "expensas" }), []);
  const match = (name: string) => name === "Alquiler" ? "Alquiler" : undefined;
  assert.deepEqual(suggestReceiptPayments(data, input, match), [{ payments: data.payments, period, hint: "Alquiler conjunto" }]);
  assert.equal(suggestReceiptPayments(data, { ...input, amount: "5.00" }, () => "Expensas"), undefined);
  assert.equal(suggestReceiptPayments(data, input, name => name === "Expensas" ? name : undefined), "review");
  const first = data.payments;
  const second = first.map(p => ({ ...p, id: p.id + "2", groupId: "other" }));
  data.payments = [...first, ...second];
  assert.deepEqual(receiptPayments(data, input), [first, second]);
  assert.deepEqual(suggestReceiptPayments(data, input, match), [first, second].map(payments =>
    ({ payments, period, hint: "Alquiler conjunto" })));
});

test("captionless suggestions need the right payee in addition to currency, amount and local day", () => {
  const data = sample();
  const housing = { leaseId: "home", part: "service", joint: false, provider: "Empresa de prueba" } as const;
  data.movements = [{ ...bill, housing, period: "2026-01" }, { ...bill, id: "food", label: "Comida", merchant: "Bazar QA" }];
  const before = { id: "p1", accountId: "wallet", movementId: bill.id, at: "2026-03-04T01:00:00.000Z", amount: "25" };
  const other = { ...before, id: "p2", movementId: "food" };
  const request = { currency: "ARS" as const, at, amount: "25.00" };
  const match = (name: string) => name === housing.provider ? "Luz" : undefined;
  const first = { payments: [before], period: "2026-01", hint: "Luz" };
  data.payments = [before];
  assert.equal(suggestReceiptPayments(data, request, () => undefined), "review");
  assert.equal(suggestReceiptPayments(data, { ...request, currency: "USD" }, match), undefined);
  assert.equal(suggestReceiptPayments(data, { ...request, amount: "25.01" }, match), undefined);
  assert.equal(suggestReceiptPayments(data, { ...request, date: "2026-03-04" }, match), "review");
  data.payments.push(other);
  assert.deepEqual(suggestReceiptPayments(data, request, match), [first]);
  assert.deepEqual(suggestReceiptPayments(data, request, name => name === "Bazar QA" ? "Comercio" : undefined),
    [{ payments: [other], period, hint: "Comercio" }]);
  const later = { ...before, at, id: "p3" };
  data.payments.push(later);
  assert.deepEqual(suggestReceiptPayments(data, request, match), [first, { ...first, payments: [later] }]);
  assert.deepEqual(suggestReceiptPayments(data, { ...request, date: "2026-03-03" }, match), [first]);
  data.payments = [{ ...before, reversed: true }, { ...before, id: "later", at: "2026-03-04T13:00:00.000Z" }];
  assert.equal(suggestReceiptPayments(data, request, match), undefined);
  data.payments = [before];
  for (const change of [{ kind: "income" }, { kind: "refund" }, { cancelled: true }, { excluded: true }] as const) {
    data.movements = [{ ...bill, housing, ...change }];
    assert.equal(suggestReceiptPayments(data, request, match), undefined);
  }
});
