import assert from "node:assert/strict";
import test from "node:test";
import { advanceMenu, receiptMenu, renderMenu, type PaymentDisplay } from "../src/telegram-receipt-menu.ts";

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
