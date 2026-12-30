import assert from "node:assert/strict";
import test from "node:test";
import { advanceMenu, periodMenu, receiptMenu, renderMenu, serviceName, type PaymentDisplay } from "../src/telegram-receipt-menu.ts";

const payment = { id: "payment", movementId: "bill", accountId: "source", amount: "24000.00", at: "2026-03-14T01:35:00.000Z" };
const names = { id: payment.id, account: "Mercado Pago", institution: "mercado-pago", type: "wallet", concept: "Luz" };
const nonce = "x".repeat(22);
function example(row: PaymentDisplay) {
  return receiptMenu("ARS 24.000,00", [{ hint: "Luz", period: "2026-02", payments: [payment] }],
    new Map([[row.id, row]]), "ARS", "24.000,00");
}

test("payment buttons identify the concept, exact amount and funding account while timestamps stay in the summary", () => {
  const menu = example(names);
  const page = renderMenu(menu, nonce);
  assert.deepEqual(page.reply_markup.inline_keyboard[0], [{ text: "1. Luz · $24.000 · Mercado Pago", callback_data: "pick:" + nonce + ":0" }]);
  assert.match(page.text, /13\/03\/2026 · 22:35\nLuz · \$24\.000 · Mercado Pago · período 02\/2026/);
  const selection = advanceMenu(menu, 0)!;
  assert.match(renderMenu(selection, nonce).text, /Luz · \$24\.000 · Mercado Pago/);
  assert.deepEqual(advanceMenu(selection, "back"), menu);
});

test("compact buttons reserve space for cents, foreign currency and the account even with long names", () => {
  const row = { ...names, account: "Santander ahorros personales", concept: "Electricidad del local comercial" };
  const menu = receiptMenu("USD 12.000,09", [{ hint: "Luz", period: "2026-03",
    payments: [{ ...payment, amount: "12000.09" }] }], new Map([[row.id, row]]), "USD", "12.000,09");
  const page = renderMenu(menu, nonce);
  const label = page.reply_markup.inline_keyboard[0]![0]!.text;
  assert.match(label, /^1\. Elec.*… · US\$12\.000,09 · Sant.*…$/);
  assert.ok(label.length <= 34);
  assert.ok(page.text.includes(row.account) && page.text.includes(row.concept));
});

test("unsafe label fragments and bank identifiers never appear on the selection or its confirmation", () => {
  for (const value of ["Clave secreta", "Banco １２３４", "099 123 1234", "a@b.example", "ver.example", "Nombre\nOtra opción",
    "Alias personal", "CVU", "\u202Etexto", "CBU 000-000", "1234"]) {
    const menu = example({ ...names, account: value, concept: value });
    for (const step of [menu, advanceMenu(menu, 0)!]) {
      const result = renderMenu(step, nonce);
      assert.ok(!JSON.stringify(result).includes(value));
      assert.match(result.text, /Luz · \$24\.000 · Mercado Pago/);
    }
  }
});

test("joint rent displays the whole payment without naming one of its components", () => {
  const common = { ...payment, rent: true, groupId: "rent" };
  const menu = receiptMenu("ARS 24.000,00", [{ hint: "Alquiler conjunto", period: "2026-02", payments: [
    { ...common, amount: "20000.00" }, { ...common, id: "fee", movementId: "second", amount: "4000.00" },
  ] }], new Map([[payment.id, { ...names, concept: "Expensas" }]]), "ARS", "24.000,00");
  const page = renderMenu(menu, nonce);
  assert.match(page.reply_markup.inline_keyboard[0]![0]!.text, /Alquiler.*\$24\.000/);
  assert.match(page.text, /Alquiler conjunto · \$24\.000 · Mercado Pago/);
  assert.doesNotMatch(JSON.stringify(page), /Expensas|20\.000/);
});

function rentChoice(period: string, pending = "0,00") {
  const common = { ...payment, rent: true, groupId: "group-" + period };
  const payments = [
    { ...common, id: "rent-" + period, movementId: "bill-" + period, amount: "20000.00" },
    { ...common, id: "fee-" + period, movementId: "other-" + period, amount: "4000.00" },
  ];
  return { period, pending, command: { requestId: "private-" + period, revision: 1, changes: { payments } } };
}

test("a pending rent choice keeps just one month's joint debit and explicitly asks before registration", () => {
  const choices = [rentChoice("2026-12"), rentChoice("2027-01", "3.450,25")];
  const menu = periodMenu("Alquiler", choices, "ARS", "24.000,00", "Santander", "28/12/2026");
  const list = renderMenu(menu, nonce);
  assert.deepEqual(list.reply_markup.inline_keyboard.map(row => row[0]!.text),
    ["12/2026 · $24.000 · Santander", "01/2027 · $24.000 · Santander", "Cancelar"]);
  assert.match(list.text, /Diciembre de 2026 · Pago total/);
  assert.match(list.text, /Enero de 2027 · Pago parcial · quedan ARS 3\.450,25/);
  assert.doesNotMatch(JSON.stringify(list), /save:|Registrar pago/);
  const selected = advanceMenu(menu, 1)!;
  const option = selected.options[selected.selected!]!;
  assert.deepEqual(option.command, choices[1]!.command);
  assert.deepEqual(option.payments, [{ id: "rent-2027-01", movementId: "bill-2027-01" },
    { id: "fee-2027-01", movementId: "other-2027-01" }]);
  const review = renderMenu(selected, nonce);
  assert.match(review.text, /ARS 24\.000,00 · Santander · 28\/12\/2026/);
  assert.match(review.text, /Alquiler conjunto · 01\/2027\nPago parcial · quedan ARS 3\.450,25/);
  assert.match(review.text, /PDF privado.*No se transfiere dinero/);
  assert.doesNotMatch(review.text, /Pago total|Tu saldo queda igual/);
  assert.deepEqual(review.reply_markup.inline_keyboard.flat().map(b => b.text), ["Registrar pago", "Cancelar", "Volver a elegir"]);
  assert.equal(review.reply_markup.inline_keyboard[0]![0]!.callback_data, "save:" + nonce);
  assert.doesNotMatch(JSON.stringify([list, review]), /private-|group-|bill-|other-|fee-|rent-|source|accountId|changes|revision/);
  assert.equal(advanceMenu(selected, 0), undefined);
  assert.deepEqual(advanceMenu(selected, "back"), menu);
});

test("month navigation preserves the indexed choice, currency, cents and full account in the review", () => {
  const choices = Array.from({ length: 6 }, (_, i) => rentChoice("2027-0" + (i + 1)));
  const menu = periodMenu("Alquiler", choices, "USD", "24.000,00", "Cuenta predeterminada", "15/06/2027");
  assert.equal(advanceMenu(menu, 5), undefined);
  assert.doesNotMatch(renderMenu(menu, nonce).text, /Junio/);
  const next = advanceMenu(menu, "next")!;
  const page = renderMenu(next, nonce);
  assert.deepEqual(page.reply_markup.inline_keyboard[0], [{ text: "06/2027 · US$24.000 · Predet.", callback_data: "pick:" + nonce + ":5" }]);
  assert.equal(advanceMenu(next, 4), undefined);
  assert.equal(advanceMenu(next, "next"), undefined);
  assert.deepEqual(advanceMenu(next, "prev"), menu);
  const choice = advanceMenu(next, 5)!;
  assert.deepEqual(advanceMenu(choice, "back"), next);
  const review = renderMenu(choice, nonce);
  assert.match(review.text, /USD 24\.000,00 · Cuenta predeterminada/);
  assert.match(review.text, /06\/2027\nPago total/);
});

test("service names use only approved labels or public hints and never echo unknown receipt text", () => {
  for (const hint of ["Luz", "Gas", "Agua", "Internet", "Telefonía", "Cable", "Seguro", "Municipales", "Expensas", "Servicio"]) {
    assert.equal(serviceName(hint), hint);
    for (const label of ["Alias privado", "Banco １２３４", "Otro\nservicio", "https://ejemplo.test", "DNI 12"]) {
      assert.equal(serviceName(hint, label), hint);
    }
  }
  assert.equal(serviceName("Texto del comprobante"), "Servicio");
  assert.equal(serviceName("Servicio", "Jardín · Patio 04/2027"), "Jardín Patio");
  assert.equal(serviceName("Gas", "Gas del local"), "Gas del local");
  assert.equal(serviceName("Servicio", "ñ".repeat(70)), "ñ".repeat(63) + "…");
});

test("a service list and its review identify the chosen service and keep the command private", () => {
  const choices = ["2027-03", "2027-04"].map((period, i) => ({
    period, pending: "0,00", concept: i ? serviceName("Servicio", "Jardín Patio") : serviceName("Luz"),
    command: { requestId: "private-" + period, revision: 2, changes: { payments: [
      { ...payment, id: "payment-" + period, movementId: "bill-" + period },
    ] } },
  }));
  const menu = periodMenu("Detecté un pago.", choices, "ARS", "24.000,00", "Santander", "17/04/2027");
  const list = renderMenu(menu, nonce);
  assert.match(list.text, /Marzo de 2027 · Luz · Pago total/);
  assert.match(list.text, /Abril de 2027 · Jardín Patio · Pago total/);
  assert.equal(list.reply_markup.inline_keyboard[1]![0]!.text, "04/2027 · $24.000 · Santander");
  const selected = advanceMenu(menu, 1)!;
  const review = renderMenu(selected, nonce);
  assert.match(review.text, /Jardín Patio · 04\/2027\nPago total/);
  assert.doesNotMatch(review.text, /Luz/);
  assert.equal(review.reply_markup.inline_keyboard[0]![0]!.text, "Registrar pago");
  assert.doesNotMatch(JSON.stringify([list, review]), /alquiler|private-|payment-|bill-|source|accountId|changes|revision/i);
  assert.deepEqual(selected.options[selected.selected!]!.command, choices[1]!.command);
  assert.deepEqual(advanceMenu(selected, "back"), menu);
});
