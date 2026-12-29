import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, financeSummary, type Movement } from '@salarivo/finance';
import {
  importAmount, importDate, inferHeader, inferMapping, sheetLines, statementLines,
  type ImportLine, type TextPiece,
} from '../app/finance-import-lines.ts';
import { buildImport, compareLines, prepareImport, reviewLines, type Options } from '../app/finance-import-review.ts';
import { workbookFiles } from '../app/finance-import-xlsx.ts';
import { spreadsheet, zip } from './finance-import-fixtures.mjs';

const options: Options = { source: 'xlsx', sourceId: 'a'.repeat(64), period: '2024-01', cardId: crypto.randomUUID(), historical: true };
const pdf: Options = { ...options, source: 'pdf', sourceId: 'b'.repeat(64), historical: false };
const purchase: ImportLine = {
  key: 's1r2c3', kind: 'purchase', label: 'Comercio QA', amount: '90.03', currency: 'ARS', date: '2024-01-02',
};

test('Importe y fecha conservan precisión, formato argentino, celdas vacías y ambos calendarios de Excel', () => {
  assert.deepEqual(importAmount('ARS 8.002.341,09'), { amount: '8002341.09', negative: false });
  assert.deepEqual(importAmount('(42,8)'), { amount: '42.80', negative: true });
  assert.deepEqual(importAmount('47,90-'), { amount: '47.90', negative: true });
  assert.deepEqual(importAmount('1.234'), { amount: '1234.00', negative: false });
  assert.equal(importAmount('1.234', true), null);
  assert.equal(importAmount('1.23000', true)?.amount, '1.23');
  for (const invalid of ['', ' ', '2,311', '20 30', '1.2.3', '1USD2', '1e2', '-33-', '=3+4', '99999999999999999']) {
    assert.equal(importAmount(invalid), null);
  }
  assert.equal(importDate('45292'), '2024-01-01');
  assert.equal(importDate('45292', true), '2028-01-02');
  assert.equal(importDate('9 feb. 24'), '2024-02-09');
  assert.equal(importDate('31/02/24'), '');
  assert.equal(importDate('2023-02-29'), '');
  assert.equal(importDate(''), '');
});

test('El ZIP lee XML comprimido, limita bytes reales y rechaza contenido activo o dañado', async () => {
  const file = workbookFiles(spreadsheet());
  assert.match((await file('xl/worksheets/sheet1.xml'))!, /<sheetData>/);
  assert.equal(await file('xl/nonexistent.xml'), null);
  assert.throws(() => workbookFiles(new ArrayBuffer(0)));
  for (const name of ['../book.xml', 'xl/vbaProject.bin', '/absolute', 'xl/externalLinks/link.xml']) {
    assert.throws(() => workbookFiles(zip([[name, 'x']])));
  }
  assert.throws(() => workbookFiles(zip([['a', 'x'], ['a','x']])));
  for (const markup of ['<!DOCTYPE workbook>', '<?xml-stylesheet href="test"?>', '<!ENTITY x "test">']) {
    await assert.rejects(workbookFiles(zip([['a', markup]]))('a'));
  }
  for (const field of [16,24]) {
    const bytes = zip([['a', 'synthetic'.repeat(1000)]]);
    const view = new DataView(bytes);
    const directory = view.getUint32(bytes.byteLength - 6, true);
    view.setUint32(directory + field, 1, true);
    await assert.rejects(workbookFiles(bytes)('a'));
  }
});

test('El mapeo encuentra encabezados desplazados, separa monedas y conserva la ubicación física', () => {
  const sheet = {
    date1904: false, formulas: 0,
    rows: [
      { row: 1, cells: ['Archivo de prueba'] },
      { row: 5, cells: ['Fecha', 'Descripción', 'Pesos', 'Dólares', 'Cuota', 'Período'] },
      { row: 6, cells: ['8/1/2024', 'Muebles QA', '120,09', '', '2/4', '01/2024'] },
      { row: 8, cells: ['', 'Total de consumos', '120,09', '20.05'] },
      { row: 9, cells: ['31/02/24', 'Otra fila'] },
      { row: 10, cells: ['', 'PAGO TARJETA', '120,09-'] },
      { row: 12, cells: ['', 'Reintegro de compra', '3.008'], numeric: new Set([2]) },
    ],
  };
  const header = inferHeader(sheet);
  assert.equal(header, 1);
  const lines = sheetLines(sheet, 1, header, inferMapping(sheet.rows[header]!));
  assert.deepEqual(lines.map(r => [r.key,r.kind,r.currency,r.amount]), [
    ['s2r6c3','installment','ARS','120.09'], ['s2r8c3','control','ARS','120.09'],
    ['s2r8c4','control','USD','20.05'], ['s2r9c3','purchase','ARS',''],
    ['s2r10c3','payment','ARS','120.09'], ['s2r12c3','refund','ARS',''],
  ]);
  assert.equal(lines[0]!.period, '2024-01');
  assert.equal(lines[0]!.installment, 2);
  assert.equal(lines[0]!.total, 4);
  assert.ok(lines[3]!.warning);
  assert.equal(sheetLines(sheet, 1, header, { label: 1, amount: 2 })[0]!.key, lines[0]!.key);
});

test('El texto Visa distingue pagos, saldos, cuotas, impuestos y reintegros sin crear consumos por los totales', () => {
  const pieces: TextPiece[] = [];
  const add = (text: string, y: number, x = 10) => pieces.push({ x, y, text, width: 45 });
  add('Resumen VISA Santander', 700);
  add('Cierre: 24 ENE 24 Vto. 08/02/24', 680);
  add('Próximo cierre 20 FEB 24', 670);
  add('PESOS', 650, 310); add('DÓLARES', 650, 420);
  add('Tarjeta adicional', 630);
  add('01/01/24 000012 KIOSCO QA', 610); add('250,90', 609, 310);
  add('02 Ene. 24 000014 Local QA C. 02/03', 590); add('12,04', 590, 420);
  add('03/01/24 SU PAGO', 570); add('100,00-', 570, 310);
  add('03/01/24 Local QA', 550); add('8,24-', 550, 310);
  add('04/01/24 IVA', 530); add('0,10', 530, 310);
  add('TOTAL TARJETA 242,66 12,04', 510);
  add('TOTAL CONSUMOS 242,66 12,04', 490);
  add('SALDO ACTUAL 242,76 12,04', 470);
  const preview = statementLines([pieces.reverse()]);
  assert.equal(preview.close, '2024-01-24');
  assert.equal(preview.due, '2024-02-08');
  assert.equal(preview.bank, 'Santander');
  assert.equal(preview.lines[0]!.label, 'KIOSCO QA');
  assert.equal(preview.lines[0]!.holder, 'Adicional');
  assert.equal(preview.lines[1]!.date, '2024-01-02');
  assert.equal(preview.lines[1]!.currency, 'USD');
  assert.deepEqual(preview.lines.map(r => r.kind), [
    'purchase','installment','payment','refund','adjustment','subtotal','subtotal','control','control','statement','statement',
  ]);
  const reviewed = reviewLines(emptyFinance(), preview.lines, {}, pdf);
  assert.deepEqual(compareLines(reviewed, 'ARS'), { detected: '242.66', selected: '242.66', controls: ['242.66'], difference: '0.00' });
  assert.equal(compareLines(reviewed, 'USD').difference, '0.00');
  assert.deepEqual(buildImport(reviewed, pdf).map(r => r.kind), ['purchase','installment','refund','adjustment']);
  assert.throws(() => statementLines([[{ text: 'Resumen genérico', width: 90, x: 0, y: 0 }]]));
});

test('Duplicados ambiguos se revisan, los legítimos se pueden confirmar y la reclasificación persiste en reimportaciones', () => {
  const data = emptyFinance();
  const raw = [purchase, { ...purchase, key: 's1r3c3' }];
  const first = reviewLines(data, raw, {}, options);
  assert.deepEqual(first.map(r => r.action), ['new','skip']);
  data.movements = buildImport(reviewLines(data, raw, { s1r3c3: { action: 'new' } }, options), options);
  assert.equal(data.movements.length, 2);
  const categoryId = crypto.randomUUID();
  data.categories.push({ id: categoryId, label: 'Personal QA' });
  data.movements[0]!.categoryId = categoryId;
  data.movements[0]!.amount = '82.40';
  const repeated = reviewLines(data, raw, {}, { ...options, period: '2024-05' });
  assert.ok(repeated.every(row => row.action === 'skip'));
  assert.throws(() => buildImport(repeated, options));
  const visa = [{ ...purchase, key: 'p1r4' }];
  const match = reviewLines(data, visa, {}, pdf)[0]!;
  assert.equal(match.matches.length, 2);
  assert.equal(match.action, 'skip');
  const linked = reviewLines(data, visa, { p1r4: { action: data.movements[0]!.id } }, pdf);
  assert.equal(compareLines(linked, 'ARS').selected, '82.40');
  const updated = buildImport(linked, pdf);
  assert.equal(updated[0]!.categoryId, categoryId);
  assert.equal(updated[0]!.amount, '82.40');
  assert.equal(updated[0]!.evidence?.[0]?.sourceRow, 'p1r4');
  data.movements[0] = updated[0]!;
  assert.equal(reviewLines(data, visa, {}, pdf)[0]!.existing?.id, updated[0]!.id);
  const independent = reviewLines(emptyFinance(), visa, {}, pdf)[0]!;
  assert.equal(independent.action, 'new');
  assert.equal(independent.categoryId, undefined);
});

test('Visa moderna distingue las fechas actuales, los plásticos y el importe liquidado de los consumos', () => {
  type Row = [number, string][];
  function page(...rows: Row[]): TextPiece[] {
    return rows.flatMap((row, index) => row.map(([x,text]) => ({ x, text, y: 720 - 14 * index, width: 35 }))).reverse();
  }
  const headers: Row = [[45,'Fecha'],[104,'Descripción'],[380,'En pesos'],[470,'En dólares']];
  const purchases: Row = [...headers,[253,'Cuota(s)'],[300,'Comprobante']];
  const cover = page(
    [[40,'Resumen Visa']],
    [[40,'Total a pagar']],
    [[55,'En pesos'],[230,'En dólares'],[416,'Mínimo a pagar']],
    [[50,'$ 2.104,65'],[230,'U$S 21,14'],[410,'$ 163,04']],
    [[45,'Cierre'],[140,'Vencimiento'],[234,'Cierre'],[320,'Vencimiento'],[402,'Próximo'],[490,'Próximo']],
    [[45,'anterior'],[140,'anterior'],[234,'actual'],[320,'actual'],[402,'cierre'],[490,'vencimiento']],
    [[45,'20/11/23'],[140,'04/12/23'],[234,'20/12/23'],[320,'04/01/24'],[402,'20/01/24'],[490,'04/02/24']],
  );
  const activities = page(
    [[42,'Total consumido'],[220,'Total consumido']],
    [[42,'$ 1.900,30'],[220,'$ 205,00']],
    [[42,'U$S 21,14'],[220,'U$S 0,00']],
    [[42,'Pagos anteriores']],
    headers,
    [[104,'Saldo anterior'],[400,'$ 99,92'],[501,'U$S 17,00']],
    [[45,'03/12/23'],[104,'Su pago en pesos'],[390,'-$ 99,92']],
    [[104,'Su pago en USD'],[490,'-U$S 17,00']],
    [[104,'Cr. ajuste de pago'],[398,'-$ 5,00']],
    [[42,'Saldo del resumen anterior *'],[400,'$ 5,00']],
    [[42,'Movimientos de persona ficticia']],
    [[42,'Visa terminada en 8844']],
    purchases,
    [[45,'09/12/23'],[104,'Bazar ficticio'],[250,'2 de 6'],[300,'679023'],[400,'$ 1.900,30']],
    [[104,'Local ficticio'],[300,'612345'],[490,'U$S 21,14']],
    [[104,'Subtotal de la tarjeta'],[389,'$ 1.900,30'],[489,'U$S 21,14']],
    [[42,'Visa terminada en 7722']],
    purchases,
    [[45,'14/12/23'],[104,'Otra tienda'],[300,'612349'],[400,'$ 215,00']],
    [[104,'Compra reintegrada'],[300,'612350'],[400,'-$ 10,00']],
  );
  const end = page(
    [[42,'Visa terminada en 7722']],
    purchases,
    [[104,'Subtotal de la tarjeta'],[389,'$ 205,00'],[489,'U$S 0,00']],
    [[42,'Impuestos e intereses']],
    headers,
    [[45,'20/12/23'],[104,'Iva'],[400,'$ 4,15']],
    [[104,'Db. percepciones'],[400,'$ 0,20']],
    [[54,'Total a pagar'],[391,'$ 2.104,65'],[489,'U$S 21,14']],
    [[54,'Mínimo a pagar'],[391,'$ 163,04']],
    [[42,'Simulá distintos planes']],
    [[45,'02/01/24'],[104,'Pago estimado'],[400,'$ 415,26']],
  );
  const result = statementLines([cover,activities,end]);
  assert.deepEqual([result.bank,result.close,result.due], ['Santander','2023-12-20','2024-01-04']);
  assert.deepEqual(result.lines.map(row => [row.kind,row.amount,row.currency]), [
    ['statement','2104.65','ARS'], ['statement','21.14','USD'],
    ['control','2105.30','ARS'], ['control','21.14','USD'],
    ['payment','99.92','ARS'], ['payment','17.00','USD'], ['other','5.00','ARS'],
    ['installment','1900.30','ARS'], ['purchase','21.14','USD'], ['purchase','215.00','ARS'], ['refund','10.00','ARS'],
    ['adjustment','4.15','ARS'], ['adjustment','0.20','ARS'],
  ]);
  assert.deepEqual([result.lines[7]!.installment, result.lines[7]!.total], [2,6]);
  assert.equal(result.lines[8]!.date, '2023-12-09');
  assert.equal(result.lines[12]!.date, '2023-12-20');
  assert.equal(result.lines[8]!.holder, 'Plástico 1');
  assert.equal(result.lines[9]!.holder, 'Plástico 2');
  assert.doesNotMatch(JSON.stringify(result), /8844|7722|612349|679023|persona ficticia/);
  const reviewed = reviewLines(emptyFinance(), result.lines, {}, pdf);
  assert.equal(compareLines(reviewed, 'ARS').difference, '0.00');
  assert.equal(compareLines(reviewed, 'USD').difference, '0.00');
  assert.equal(compareLines(reviewLines(emptyFinance(), result.lines, { [result.lines[9]!.key]: {action: 'skip'} }, pdf), 'ARS').difference, '215.00');
  const partial = statementLines([cover, activities.filter(item => item.text !== 'U$S 0,00'), end]);
  const pending = reviewLines(emptyFinance(), partial.lines, {}, pdf);
  assert.equal(compareLines(pending, 'ARS').difference, '0.00');
  assert.equal(compareLines(pending, 'USD').difference, null, 'Una columna ausente no equivale a cero');
  assert.equal(reviewed[6]!.action, 'skip', 'Un crédito sobre el saldo anterior necesita revisión');
  assert.equal(new Set(result.lines.map(line => line.key)).size, result.lines.length);
});

test('Conciliar una cuota estimada preserva el plan, la categoría y la exclusión de pagos en consumo', () => {
  const data = emptyFinance();
  const row: ImportLine = { ...purchase, kind: 'installment', installment: 2, total: 4 };
  const current = { ...options, historical: false };
  data.movements = buildImport(reviewLines(data, [row], { [row.key]: { project: true } }, current), current);
  assert.equal(data.movements.length, 3);
  const target = data.movements[1]!;
  const next = { ...pdf, period: target.period };
  const raw: ImportLine[] = [
    { ...row, key: 'p1r1', amount: '91.42', installment: 3 },
    { ...purchase, key: 'p1r2', kind: 'statement', amount: '91.42' },
    { ...purchase, key: 'p1r3', kind: 'payment', amount: '50.02' },
  ];
  const reviewed = reviewLines(data, raw, {
    p1r1: { action: 'replace:' + target.id }, p1r2: { action: 'new' }, p1r3: { action: 'new' },
  }, next);
  const result = buildImport(reviewed, next);
  assert.equal(result[0]!.id, target.id);
  assert.equal(result[0]!.planId, data.movements[0]!.id);
  assert.equal(result[0]!.certainty, 'confirmed');
  assert.equal(result[2]!.method, 'payment');
  assert.equal(result[2]!.kind, 'control');
  assert.equal(result[2]!.excluded, true);
  data.movements.splice(1, 1, ...result);
  const summary = financeSummary(data, next.period);
  assert.equal(summary.ARS.consumption, '91.42');
  assert.equal(summary.ARS.pending, '91.42');
  assert.equal(summary.ARS.paid, '0.00');
  assert.equal(summary.ARS.futureInstallments, '90.03');
});

test('Una anulación no borra el registro corregido ni permite duplicarlo', () => {
  const data = emptyFinance();
  const saved: Movement = { ...buildImport(reviewLines(data, [purchase], {}, options), options)[0]!, label: 'Corregido QA', cancelled: true };
  data.movements.push(saved);
  const rows = reviewLines(data, [purchase], { [purchase.key]: { action: 'restore' } }, options);
  assert.deepEqual(buildImport(rows, options), [{ ...saved, cancelled: false }]);
});

test('Una coincidencia no cambia el estado de una compra pendiente de liquidación sin confirmación', () => {
  const data = emptyFinance();
  const saved = { ...buildImport(reviewLines(data, [purchase], {}, options), options)[0]!, unbilled: true };
  data.movements.push(saved);
  const lines = [{ ...purchase, key: 'p1r5' }];
  for (const markBilled of [undefined, false, true]) {
    const reviewed = reviewLines(data, lines, { p1r5: { action: saved.id, markBilled } }, pdf);
    assert.equal(buildImport(reviewed, pdf)[0]!.unbilled, !markBilled);
  }
});

test('La categoría sólo se crea al elegirla explícitamente, sin reglas genéricas ni valores inventados', () => {
  const data = emptyFinance();
  const raw = [
    { ...purchase, category: 'Materiales' },
    { ...purchase, key: 's1r3c3', category: 'Materiales', label: 'Tienda B' },
    { ...purchase, key: 's1r4c3', category: 'Sin clasificar', label: 'Tienda C' },
  ];
  const initial = reviewLines(data, raw, {}, options);
  assert.ok(initial.every(row => row.action === 'skip'));
  assert.equal(initial[2]!.canCreateCategory, false);
  const edits = Object.fromEntries(raw.map(row => [row.key, { categoryId: 'create', action: 'new' }]));
  const { categories, movements } = prepareImport(reviewLines(data, raw, edits, options), options);
  assert.equal(categories.length, 1);
  assert.equal(categories[0]!.label, 'Materiales');
  assert.equal(movements[0]!.categoryId, categories[0]!.id);
  assert.equal(movements[1]!.categoryId, categories[0]!.id);
  assert.equal(movements[2]!.categoryId, undefined);
  assert.equal(data.rules.length + data.categories.length, 0);
});

test('Conciliar un pago conserva el movimiento de caja original, incluso si el resumen es de otro período', () => {
  const data = emptyFinance();
  const accountId = crypto.randomUUID(), statementId = crypto.randomUUID();
  data.accounts.push({ id: accountId, label: 'Banco ficticio', currency: 'ARS' });
  data.movements.push({ id: statementId, kind: 'statement', label: 'Liquidación QA', amount: '190.10',
    currency: 'ARS', period: '2023-12', cardId: options.cardId, certainty: 'confirmed' });
  const payment = { id: crypto.randomUUID(), movementId: statementId, accountId, amount: '90.03', at: '2024-01-03T10:30:00.000Z' };
  data.payments.push(payment, { ...payment, id: crypto.randomUUID(), amount: '2.30' }, { ...payment, id: crypto.randomUUID(), reversed: true });
  const raw: ImportLine = { ...purchase, key: 'p1r4', kind: 'payment', label: 'Su pago' };
  const before = financeSummary(data, options.period);
  const review = reviewLines(data, [raw], {}, pdf)[0]!;
  assert.equal(review.action, 'skip');
  assert.deepEqual(review.manual.map(m => m.payment.id), [payment.id]);
  const edit = { action: 'payment:' + payment.id };
  const linked = prepareImport(reviewLines(data, [raw], { p1r4: edit }, pdf), pdf);
  const control = linked.movements[0]!;
  assert.equal(control.kind, 'control');
  assert.equal(control.paymentId, payment.id);
  assert.ok(control.reconciled && control.excluded);
  assert.throws(() => buildImport(reviewLines(data, [raw, { ...raw, key:'p1r5' }], { p1r4:edit, p1r5:edit }, pdf), pdf));
  data.movements.push(control);
  assert.equal(reviewLines(data, [raw], {}, options)[0]!.manual.length, 0);
  const after = financeSummary(data, options.period);
  assert.equal(after.ARS.paid, '92.33');
  assert.equal(after.ARS.projected, before.ARS.projected);
  assert.equal(after.ARS.consumption, before.ARS.consumption);
});
