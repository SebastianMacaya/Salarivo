import { test } from "node:test";
import assert from "node:assert/strict";
import { publicBlueQuote } from "../src/finance-quote.ts";

const raw = '{"moneda":"USD","casa":"blue","compra":234.567890123450,"venta":245,"fechaActualizacion":"2021-01-03T02:00:00Z"}';
const response = (value: string) => new Response(value, { headers: { "Content-Type": "application/json" } });

test("public quote preserves decimal tokens, sends no personal context, caches successful lookups", async () => {
  let calls = 0;
  const get = publicBlueQuote(async (url, options) => {
    calls++;
    assert.equal(url, "https://dolarapi.com/v1/dolares/blue");
    assert.deepEqual(options?.headers, { Accept: "application/json" });
    assert.equal(options?.body, undefined);
    assert.equal(options?.redirect, "error");
    return response(raw);
  });
  const [one, two] = await Promise.all([get(),get()]);
  assert.equal(one.buy, "234.567890123450");
  assert.deepEqual(one, two);
  assert.deepEqual(await get(), two);
  assert.equal(calls, 1);
});

test("an invalid response does not become a saved price or poison the next request", async () => {
  for (const invalid of [raw.replace("245","0"), raw.replace("USD","EUR"), raw.replace("245","1e12"), " ".repeat(5000) + raw, "{"]) {
    let next = invalid;
    const get = publicBlueQuote(async () => response(next));
    await assert.rejects(get);
    next = raw;
    assert.equal((await get()).sell, "245");
  }
});
