import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { photoPdf } from "@salarivo/finance";
import { telegramProofPdf } from "../src/telegram-proof.ts";
import { receiptJpegSize, telegramPhotoLimits } from "../src/telegram-receipt.ts";

function embeddedImage(pdf: Buffer) {
  const text = pdf.toString("latin1");
  assert.match(text, /^%PDF-1\.4\n/);
  assert.match(text, /\/Kids \[3 0 R\] \/Count 1/);
  assert.match(text, /\/MediaBox \[0 0 842 421\]/);
  assert.match(text, /\/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Width 128 \/Height 64/);
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
  const lines = text.slice(xref).split("\n");
  assert.deepEqual(lines.slice(0, 3), ["xref", "0 6", "0000000000 65535 f "]);
  for (let i = 1; i <= 5; i++) {
    const start = Number(lines[i + 2]!.slice(0, 10));
    assert.ok(text.startsWith(i + " 0 obj\n", start));
  }
  const image = /\/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/.exec(text);
  assert.ok(image);
  const start = image.index + image[0].length, end = start + Number(image[1]);
  assert.ok(text.startsWith("\nendstream\nendobj", end));
  return pdf.subarray(start, end);
}

test("payment proof PDF uses exact binary offsets and a generic filename", async () => {
  const bytes = Uint8Array.of(255, 216, 0, 10, 13, 128, 255, 217);
  const file = photoPdf(new Blob([bytes], { type: "image/jpeg" }), 128, 64);
  assert.equal(file.name, "adjunto.pdf");
  assert.equal(file.type, "application/pdf");
  assert.deepEqual(embeddedImage(Buffer.from(await file.arrayBuffer())), Buffer.from(bytes));
});

test("the proof attachment rejects invalid images without leaking input or converter errors", async () => {
  const incomplete = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 64, 0, 128, 1, 1, 0x11, 0, 0xff, 0xd9]);
  assert.ok(receiptJpegSize(incomplete));
  for (const data of [Buffer.from("not an image"), incomplete, Buffer.alloc(telegramPhotoLimits.bytes + 1)]) {
    await assert.rejects(telegramProofPdf(data), { message: "INVALID_TELEGRAM_PROOF" });
  }
});

// The API image ships libjpeg-turbo and prlimit. Windows unit tests need neither.
test("a progressive Telegram photo is redrawn as a readable proof without source metadata", {
  skip: process.env.SALARIVO_TEST_TELEGRAM_PROOF !== "1",
}, async () => {
  const header = Buffer.from("P6\n128 64\n255\n");
  const pixels = Buffer.alloc(128 * 64 * 3, 220);
  pixels.fill(18, 0, pixels.length / 2);
  const jpeg = execFileSync("/usr/bin/cjpeg", ["-progressive"], { input: Buffer.concat([header, pixels]) });
  const comment = Buffer.from("SYNTHETIC_SOURCE_COMMENT");
  const tagged = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([255, 254, 0, comment.length + 2]), comment, jpeg.subarray(2)]);
  const pdf = await telegramProofPdf(tagged);
  assert.equal(pdf.includes(comment), false);
  const encoded = embeddedImage(pdf);
  assert.deepEqual(receiptJpegSize(encoded), { width: 128, height: 64 });
  const decoded = execFileSync("/usr/bin/djpeg", ["-strict", "-rgb", "-pnm"], { input: encoded });
  assert.equal(decoded.length, header.length + pixels.length);
  assert.ok(decoded[header.length]! < 30 && decoded.at(-1)! > 210);
});
