import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractFinancePdf } from '../app/finance-import-read.ts';
import { importLimits } from '../app/finance-import-xlsx.ts';
import { visaDocument } from './finance-import-fixtures.mjs';

const boundary = '------=_Part_1_002.003';
const before = boundary + '\r\nContent-Type: text/xml; charset=utf-8\r\n\r\n<qa/>\r\n'
  + boundary + '\r\nContent-Type: application/pdf\r\nContent-ID: QA-0001\r\n\r\n';
const after = '\r\n' + boundary + '--';
const sample = visaDocument().toString('latin1').trimEnd();
const extract = (text: string) => extractFinancePdf(Uint8Array.from(Buffer.from(text, 'latin1')).buffer);

test('El mismo PDF con o sin envoltorio conserva su huella y sólo se extraen bytes del PDF', async () => {
  const binary = sample.replace('%PDF-1.4\n', '%PDF-1.4\n%\xFE\xFD\xFC\xFB\n');
  const fingerprint = (bytes: ArrayBuffer) => crypto.subtle.digest('SHA-256', bytes);
  const expected = Uint8Array.from(Buffer.from(binary, 'latin1')).buffer;
  const digest = await fingerprint(expected);
  for (const newline of ['', '\n', '\r\n', '\r', '\r\n\n']) {
    const pdf = binary + newline;
    const signed = '------=_Part_12345_-1234567890.1234567890123';
    const alt = before.replaceAll(boundary, signed)
      .replace('QA-0001', 'special-0000000000000000').replace('<qa/>', '<!DOCTYPE x><x>&ignored;</x>');
    for (const text of [pdf, before + pdf + after,
      alt + pdf + after.replace(boundary, signed) + '\r\n']) {
      const content = extract(text);
      assert.deepEqual(content, expected);
      assert.deepEqual(await fingerprint(content), digest);
    }
  }
});

test('El sobre exige límites, separadores y encabezados únicos, en orden y sin partes adicionales', () => {
  const valid = before + sample + after;
  for (const invalid of [
    '', 'prefijo' + valid, valid + 'extra', valid + '\r\n\r\n', valid.replaceAll('\r\n', '\n'),
    valid.replace(boundary, boundary + '7'), valid.replaceAll(boundary, '------=_Part_1_2.3' + '0'.repeat(200)),
    valid.replace('charset=utf-8', 'charset=other'), valid.replace('<qa/>', ''), valid.replace('<qa/>', '<a>\n</a>'),
    valid.replace('<qa/>', '<' + 'x'.repeat(importLimits.xml + 1) + '>'),
    valid.replaceAll(boundary, '------=_Part_1_--123.456'),
    valid.replace('QA-0001', 'a'.repeat(200) + '-1'), valid.replace('QA-0001', 'QA-0001\r\nContent-ID: QA-0002'),
    valid.replace('Content-ID: QA-0001', 'Content-Transfer-Encoding: base64'),
    valid.replace('application/pdf', 'text/plain'), valid.replace('text/xml', 'application/pdf'),
    valid.slice(0, -2), before + sample + after.replace(boundary, boundary + '5'),
    before + sample + '\r\n' + boundary + '\r\nContent-Type: text/plain\r\n\r\nextra' + after,
    before + valid + after, before + sample + '\r\n' + before + sample + after,
  ]) assert.throws(() => extract(invalid), /UNSUPPORTED_PDF|SIZE/);
  assert.throws(() => extractFinancePdf(new ArrayBuffer(importLimits.file + 1)), /SIZE/);
});

test('Se rechazan cabeceras, colas, PDFs múltiples y archivos ZIP superpuestos incluso dentro del sobre', () => {
  for (const invalid of [
    'garbage' + sample, sample + 'garbage', sample.slice(0, -5), sample.replace('%PDF-1.4', '%PDF-9.9'),
    sample + '\n' + sample, sample + '\nextra\n%%EOF', sample.replace('xref', '%PDF-1.6\nxref'),
    sample.replace('xref', 'PK\x03\x04xref'), sample.replace('xref', 'PK\x05\x06xref'),
    sample.replace('xref', boundary + '\r\nContent-Type: application/pdf\r\n\r\nxref'),
  ]) {
    assert.throws(() => extract(invalid), /UNSUPPORTED_PDF/);
    assert.throws(() => extract(before + invalid + after), /UNSUPPORTED_PDF/);
  }
});
