import assert from "node:assert/strict";
import test from "node:test";
import { parseReceiptTotal, readTelegramReceipt, receiptJpegSize, telegramPhotoLimits } from "../src/telegram-receipt.ts";

test("ticket totals use exact cents and specific labels instead of the largest number", () => {
  const ticket = [
    "PANADERÍA DE PRUEBA", "Nro 123456789", "SUB TOTAL $ 12.400,25", "DESCUENTO $ 400,20",
    "TOTAL A PAGAR: $ 12.000,05", "TOTAL IVA 100,00", "EFECTIVO 20.000,00", "VUELTO 7.999,95",
  ].join("\r\n");
  assert.deepEqual(parseReceiptTotal(ticket), { amount: "12000.05", currency: "ARS", label: "Panadería" });
  for (const text of [
    "Importe total $3.500,00", "Monto pagado:ARS 3500.00", "Pagaste\n$ 3.500",
    "COMPROBANTE DE PAGO\n12 de julio de 2026, 10:00 hs\n$ 3.500", "TOTAL\nAR$ 3500",
    "TOTAL $3.500\nTotal pagado $ 3.500,00", "Pago aprobado\n13/03/2026\nARS $ 3500,00",
  ]) assert.deepEqual(parseReceiptTotal(text), { amount: "3500.00", currency: "ARS" });
  assert.equal(parseReceiptTotal("Monto total: $0,01")?.amount, "0.01");
});

test("bank transfers read the debit, execution date and rent concept without retaining account details", () => {
  const transfer = [
    "1", "S Santander", "Comprobante de Transferencia", "Importe debitado       $ 123.456,78",
    "Cuenta destino 0000000000000000000000", "Titular cuenta destino Ejemplo Ficticio",
    "Cuenta débito CA $ 000-000000/0", "Concepto transferencia    Alquileres",
    "Fecha de ejecución   04/09/2026", "Número de comprobante 90123456",
  ].join("\n");
  assert.deepEqual(parseReceiptTotal(transfer), { amount: "123456.78", currency: "ARS", origin: "santander" });
  const bare = parseReceiptTotal(transfer, true);
  assert.equal(bare?.clues?.match("Alquiler"), "Alquiler");
  assert.equal(bare?.clues?.rent, true);
  assert.equal(bare?.clues?.date, "2026-09-04");
  assert.equal(bare?.clues?.paymentDocument, true);
  assert.equal(bare?.clues?.ambiguous, false);
  assert.equal(bare?.clues?.match("Ejemplo Ficticio"), undefined);
  assert.doesNotMatch(JSON.stringify(bare), /Ficticio|000000|90123456|destino/i);
  assert.equal(parseReceiptTotal(transfer + "\nFecha de pago 05/09/2026", true)?.clues?.ambiguous, true);
  assert.deepEqual(parseReceiptTotal("Importe debitado:\nUSD 100,25\nBanco destino Santander"),
    { amount: "100.25", currency: "USD" });
  assert.equal(parseReceiptTotal("Importe debitado: $ 12,00\nConcepto transferencia\nAlquileres", true)
    ?.clues?.match("Alquiler"), "Alquiler");
  for (const extra of ["Total $1", "Monto transferido USD 123.456,78", "Importe debitado $ 999,00", "HABERES"]) {
    assert.equal(parseReceiptTotal(transfer + "\n" + extra), null);
  }
  for (const value of ["\n12345678", "Cuenta destino 11111", "$ 12.34,55", "$ 0,00", "$ 12,0O"]) {
    assert.equal(parseReceiptTotal("Importe debitado " + value), null);
  }
});

test("a captionless rent draft requires both a payment and a clear housing concept", () => {
  const proof = "Comprobante de transferencia\nMonto transferido $ 12.000,00\n";
  for (const concept of ["Concepto: alquiler", "Concepto de transferencia\nAlquileres", "Motivo: Alquiler de vivienda",
    "Servicio: Alquiler 04/2027"]) {
    assert.equal(parseReceiptTotal(proof + concept, true)?.clues?.rent, true);
  }
  for (const unrelated of ["Cuenta destino: Alquileres", "Titular cuenta destino Alquiler", "Para: Alquileres",
    "Concepto: alquiler de autos", "Motivo: compra", "Concepto: devolución de alquiler"]) {
    assert.equal(parseReceiptTotal(proof + unrelated, true)?.clues?.rent, false);
  }
  assert.equal(parseReceiptTotal("Factura\nTotal $ 12.000,00\nConcepto: alquiler", true)?.clues?.rent, false);
  assert.equal(parseReceiptTotal(proof + "Concepto: alquiler\nServicio: Gas", true)?.clues?.ambiguous, true);
});

test("utility transfers match public services or the user's own provider without disclosing the recipient", () => {
  const proof = "Comprobante de pago de servicios\nImporte pagado: $ 12.345,00\n";
  for (const [description, label, hint] of [
    ["Empresa: EDERSA", "Luz", "Luz"],
    ["Servicio: energía eléctrica", "Luz casa", "Luz"],
    ["Empresa prestadora\nCamuzzi Gas del Sur", "Gas", "Gas"],
    ["Empresa: Aguas de prueba", "Agua", "Agua"],
    ["Servicio: Internet", "Internet", "Internet"],
    ["Nombre del servicio: Telefonía", "Telefonía", "Telefonía"],
    ["Concepto: Expensas", "Expensas", "Expensas"],
    ["Motivo: Tasas municipales", "Municipales", "Municipales"],
  ] as const) {
    const receipt = parseReceiptTotal(proof + description, true);
    assert.equal(receipt?.clues?.matchService?.(label), hint, description);
    assert.equal(receipt?.clues?.matchService?.("Cochera"), undefined);
  }
  const custom = parseReceiptTotal(proof + "Proveedor: Fibra Austral S.R.L.", true);
  assert.equal(custom?.clues?.matchService?.("Conexión", "Fibra Austral"), "Servicio");
  assert.equal(custom?.clues?.matchService?.("Conexión", "Fibra"), undefined);
  assert.equal(custom?.clues?.matchService?.("Fibra Austral"), "Servicio");
  assert.doesNotMatch(JSON.stringify(custom), /Fibra|Austral|Conexión/);
});

test("utility recognition refuses invoices, private sender details and conflicting providers", () => {
  const receipt = (text: string) => parseReceiptTotal(text + "\nTotal $ 1.000,00", true)?.clues;
  assert.equal(receipt("Factura\nEmpresa: EDERSA")?.matchService, undefined);
  assert.equal(receipt("Pago realizado\nCliente: Camuzzi")?.matchService?.("Gas"), undefined);
  assert.equal(receipt("Pago realizado\nEmpresa: EDERSA")?.matchService?.("Luz", "Edenor"), undefined);
  assert.equal(receipt("Pago realizado\nEmpresa: EDERSA")?.matchService?.("Gas"), undefined);
  assert.equal(receipt("Pago realizado\nServicio: Agua\nEmpresa: Camuzzi")?.ambiguous, true);
  assert.equal(receipt("Pago realizado\nEmpresa: Edersa\nEmpresa: Edesur")?.ambiguous, true);
  assert.equal(receipt("Pago realizado\nCuenta destino: Agua\nPara: Ejemplo")?.matchService?.("Agua"), undefined);
  assert.equal(receipt("Pago realizado\nEmpresa: Comerciante de gas")?.matchService?.("Gas"), undefined);
});

test("USD requires clear currency without conflicts or name leakage", () => {
  for (const value of ["USD 1,277.31", "U$S 1.277,31", "US$1277.31", "1.277,31 dólares", "$ 1277,31 USD"]) {
    const text = "Comercio de prueba\nCliente ficticio\nTOTAL " + value;
    assert.deepEqual(parseReceiptTotal(text), { amount: "1277.31", currency: "USD" });
  }
  assert.deepEqual(parseReceiptTotal("FARMACIA Ejemplo 123\nTOTAL $2,00"), {
    amount: "2.00", currency: "ARS", label: "Farmacia",
  });
});

test("unrelated, ambiguous, incomplete and unsafe OCR does not suggest a payment", () => {
  for (const text of [
    "", "$ 32.000,00", "Subtotal 44,10\nIVA $14,00\nVuelto $15,11", "Sub total 55",
    "TARJETA 1200,00\nTOTAL DESCUENTOS $5,00", "TOTAL 1.00\nTOTAL 2.00", "TOTAL USD 10\nTOTAL ARS 10",
    "TOTAL USD 10 ARS", "TOTAL $0", "TOTAL -123", "TOTAL 1E4", "TOTAL $1,100", "TOTAL $1,0",
    "TOTAL $1,000,00", "TOTAL 0123", "TOTAL 1234567890", "TOTAL $ 20 54", "Total 5O,00",
    "TOTAL 1/2", "TOTAL 12,30%", "IMPORTE $ 100 y $ 120", "TOTAL $4" + " ".repeat(50_000),
    "Comprobante de pago\n12345678\nCBU", "Pago aprobado\n15/03/2026\nVuelto $ 42,00",
  ]) assert.equal(parseReceiptTotal(text), null);
});

test("a bare receipt compares only the payee and the local payment date without exposing OCR", () => {
  const ticket = [
    "Comprobante de transferencia", "Domingo, 12 de julio de 2026, 10:00 hs", "$ 3.500",
    "De", "Kiosco Ejemplo", "Cuenta emisora", "Para", "Eléctrica Austral S.A.", "Alias privado", "CBU 999999999",
  ].join("\n");
  const read = parseReceiptTotal(ticket, true);
  assert.equal(read?.amount, "3500.00");
  assert.equal(read?.clues?.date, "2026-07-12");
  assert.equal(read?.clues?.paymentDocument, true);
  assert.equal(read?.clues?.ambiguous, false);
  assert.equal(read?.clues?.match("Electrica Austral"), "Luz");
  assert.equal(read?.clues?.match("Luz"), "Luz");
  for (const name of ["Electricidad del Centro", "Kiosco", "Cliente", "Banco", "Cuenta emisora", "Alias privado", "CBU"]) {
    assert.equal(read?.clues?.match(name), undefined);
  }
  assert.doesNotMatch(JSON.stringify(read), /Austral|Ejemplo|CBU|999999999|privado|Kiosco/i);
  assert.equal(parseReceiptTotal(ticket)?.clues, undefined);
  assert.equal(parseReceiptTotal("SUELDO\n" + ticket, true), null);
});

test("local clues support private merchants, detect conflicting dates and reject vague evidence", () => {
  const receipt = "TICKET\nBazar Santa Lucía\nTotal: USD 8.10";
  const clues = parseReceiptTotal(receipt, true)?.clues;
  assert.ok(clues && !clues.paymentDocument && !clues.date);
  assert.equal(clues.match("Bazar Santa Lucia"), "Destinatario del comprobante");
  assert.equal(clues.match("Bazar Santa Luisa"), undefined);
  assert.equal(clues.match("Ticket de compra"), undefined);
  assert.equal(parseReceiptTotal(receipt + "\nFecha de pago: 4/2/2024\nVencimiento 05/02/2024", true)?.clues?.date, "2024-02-04");
  for (const date of ["30/02/2024", "1/04/2025\n2/04/2025", "29 de febrero de 2025"]) {
    assert.equal(parseReceiptTotal(receipt + "\n" + date, true)?.clues?.ambiguous, true);
  }
  assert.equal(parseReceiptTotal("Comprobante de pago\n$ 123\nServicio: gas natural", true)?.clues?.match("Gas"), "Gas");
  assert.equal(parseReceiptTotal("Total $ 1\nServicio: luz\nConcepto: gas", true)?.clues?.ambiguous, true);
  assert.equal(parseReceiptTotal("Total $50\nCliente: Alquiler\nDestino: Agua", true)?.clues?.match("Alquiler"), undefined);
  assert.equal(parseReceiptTotal("Pago aprobado\n$ 500\nTarjeta Visa", true)?.clues?.match("Visa"), undefined);
  const wallet = parseReceiptTotal("Pago realizado\nFecha de la operación: 20.09.2026\n$ 50\nPagaste con Banco QA\nPara: Agua", true);
  assert.equal(wallet?.clues?.date, "2026-09-20");
  assert.equal(wallet?.clues?.match("Agua"), "Agua");
  assert.equal(parseReceiptTotal("Transferiste $1234\nPara: Ejemplo", true)?.clues?.paymentDocument, true);
});

function frame(width: number, height: number, marker = 0xc0) {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, marker, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0, 0xff, 0xd9]);
  bytes.writeUInt16BE(height, 7);
  bytes.writeUInt16BE(width, 9);
  return bytes;
}

test("JPEG headers are bounded before decode and an incomplete frame cannot reach OCR", async () => {
  assert.deepEqual(receiptJpegSize(frame(3000, 4000)), { width: 3000, height: 4000 });
  assert.deepEqual(receiptJpegSize(frame(320, 480, 0xc2)), { width: 320, height: 480 });
  const badLength = frame(640, 480);
  badLength.writeUInt16BE(65_535, 4);
  for (const data of [
    Buffer.from("not a jpeg"), Buffer.alloc(telegramPhotoLimits.bytes + 1), badLength,
    frame(4001, 3000), frame(8193, 64), frame(600, 0), frame(600, 600, 0xc3),
    frame(128, 128).subarray(0, -1), Buffer.concat([frame(300, 300), Buffer.from("tail")]),
    Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(48, 0xff), Buffer.from([0xff, 0xd9])]),
  ]) assert.equal(receiptJpegSize(data), null);
  assert.equal(await readTelegramReceipt(frame(320, 240)), null);
});
