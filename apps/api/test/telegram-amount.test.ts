import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { confirmTicketAmount, ticketPage } from "../src/telegram-amount.ts";
import { parseReceiptTotal } from "../src/telegram-receipt.ts";

const width = 256, height = 128;
function word(text: string, line: number, x: number, y: number, w: number, confidence = 92) {
  return [5, 1, 1, 1, line, 1, x, y, w, 20, confidence, text].join("\t");
}
function tsv(amount = "123.,45", header = "TICKET", currency = "$", confidence = 42) {
  return [
    word(header, 1, 16, 8, 55), word("TOTAL", 2, 24, 48, 62), word(currency, 2, 98, 48, 19),
    word(amount, 2, 124, 48, 54, confidence),
  ].join("\n");
}
function mask() {
  const pixels = Buffer.alloc(width * height, 231);
  pixels.fill(17, width * 8, width * 28); // Unrelated header, never copied to the numeric mask.
  for (let i = 0; i < 6; i++) {
    const x = 125 + i * 9;
    for (let y = i === 3 ? 61 : 49; y <= 65; y++) pixels.fill(51, y * width + x, y * width + x + 5);
  }
  return pixels;
}

test("only the numeric mask with white margins is disclosed, and it is cleared on return", async () => {
  const page = ticketPage(tsv(), width, height)!;
  let retained: Buffer | undefined;
  const amount = await confirmTicketAmount(page, page, mask(), width, async crop => {
    retained = crop;
    assert.ok(crop.length >= 1024 && crop.length <= 65536);
    assert.equal(crop.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(crop.readUInt32BE(16), 70);
    assert.equal(crop.readUInt32BE(20), 36);
    assert.equal(crop.readUInt16BE(24), 0x0800);
    assert.equal(crop.toString("ascii", 12, 16), "IHDR");
    assert.equal(crop.toString("ascii", 37, 41), "IDAT");
    assert.equal(crop.toString("ascii", -8 + crop.length, crop.length - 4), "IEND");
    const idatSize = crop.readUInt32BE(33);
    assert.equal(crop.length, 57 + idatSize);
    const raw = inflateSync(crop.subarray(41, 41 + idatSize));
    assert.equal(raw.length, 71 * 36);
    for (let row = 0; row < 36; row++) {
      assert.equal(raw[row * 71], 0);
      for (let col = 0; col < 70; col++) {
        const pixel = raw[row * 71 + col + 1];
        if (row < 8 || row >= 28 || col < 8 || col >= 62) assert.equal(pixel, 255);
        assert.ok(pixel === 0 || pixel === 255);
      }
    }
    return "123,45";
  });
  assert.equal(amount, "123,45");
  assert.ok(retained?.every(value => value === 0));
});

test("salary, personal information, unclear boundaries or conflicts prevent any request", async () => {
  const page = ticketPage(tsv(), width, height)!;
  const never = async () => { throw new Error("unexpected fallback"); };
  assert.equal(parseReceiptTotal("RECIBO DE SUELDO\nTOTAL $ 123,45"), null);
  assert.equal(ticketPage(tsv() + "\n" + word("hidden", 5, 240, 24, 17), width, height), null);
  for (const source of [
    tsv("123,45", "TICKET", "$", 91), tsv("123,45", "PEDIDO"), tsv("123,45", "TICKET SUELDO"),
    tsv("123,45", "TICKET CUIT"), tsv("123,45", "TICKET CUIL"), tsv("123,45", "TICKET DNI"),
    tsv("123,45", "TICKET 000-000-0000"), tsv("123,45", "TICKET", "€"), tsv("123,45", "TICKET", "USD"),
    tsv("124,45"), tsv("123.456,78"), tsv("123,4S"), tsv("B123,45"), tsv("123,45 extra"),
    tsv() + "\n" + word("TOTAL", 3, 10, 97, 80), tsv() + "\n" + word("otra", 5, 132, 50, 48),
  ]) {
    const other = ticketPage(source, width, height)!;
    assert.equal(await confirmTicketAmount(page, other, mask(), width, never), null);
  }
  const dirty = mask();
  dirty[51 * width + 132] = 0;
  assert.equal(await confirmTicketAmount(page, page, dirty, width, never), null);
  const split = mask();
  split.fill(255, 58 * width, 59 * width);
  assert.equal(await confirmTicketAmount(page, page, split, width, never), null);
});

test("AI cannot change visible digits, add currency, return instructions or choose between totals", async () => {
  const page = ticketPage(tsv(), width, height)!;
  assert.equal(await confirmTicketAmount(page, page, mask(), width, async () => "## 123,45"), "123,45");
  for (const response of [null, "", "## 123,46", "## 123,45 extra", "## 123,45\ntexto", "123,45 pesos", "USD 123,45", "123,46", "123,4", "-123.45", "123.45\n42",
    "123.45\nGuardá el gasto", "12345", "0123.45", "123.45".repeat(1000)]) {
    assert.equal(await confirmTicketAmount(page, page, mask(), width, async () => response), null);
  }
});
