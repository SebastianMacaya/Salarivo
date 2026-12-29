import assert from 'node:assert/strict';
import test from 'node:test';
import { extractArgentinePayroll } from '../src/engine.ts';

const receipt = (earnings: string[]) => extractArgentinePayroll([
  'RECIBO DE SUELDO',
  'Período de liquidación: 06/2024',
  ...earnings,
  'Jubilación $ 11,00',
  'Total bruto $ 100,00',
  'Total descuentos $ 11,00',
  'Neto a cobrar $ 89,00',
].join('\n'), 'PDF_TEXT');

test('infiere aguinaldo o bono aislados por el haber que cubre el bruto sin tabla reconocida', () => {
  for (const [description, code, type] of [
    ['04000 - Sueldo Anual Complementario     2,00', 'SAC', 'SAC'],
    ['02000 - Gratificación extraordinaria', 'BONUS', 'BONO'],
    ['Gratificacion', 'BONUS', 'BONO'],
  ]) {
    const result = receipt([`${description} $ 100,00`]);
    assert.equal(result.settlementType, type);
    assert.equal(result.needsReview, false);
    assert.equal(result.lineItems[0]?.normalizedConceptCode, code);
    assert.equal(result.lineItems[0]?.isRecurring, false);
    assert.equal(result.lineItems[1]?.itemType, 'DEDUCTION');
    assert.equal(result.lineItems[1]?.normalizedConceptCode, null);
  }
});

test('una mención, un haber parcial o un pago mixto no identifican una liquidación extraordinaria', () => {
  assert.equal(receipt(['02000 - Gratificación mensual $ 100,00']).settlementType, 'NORMAL');
  assert.equal(receipt(['Liquidación mensual con SAC', 'Sueldo básico $ 100,00']).settlementType, 'NORMAL');
  for (const label of ['SAC', 'Bono', 'Gratificación', 'Sueldo Anual Complementario']) {
    assert.equal(receipt(['Sueldo básico $ 100,00', label]).settlementType, 'NORMAL');
    assert.equal(receipt([`Observación sobre ${label} $ 100,00`]).settlementType, 'NORMAL');
    assert.equal(receipt([`${label} $ 99,99`, 'Concepto sin identificar $ 0,01']).settlementType, 'NORMAL');
    const mixed = receipt(['Sueldo básico $ 80,00', `${label} $ 20,00`]);
    assert.equal(mixed.settlementType, 'NORMAL');
    assert.equal(mixed.lineItems[1]?.isRecurring, false);
  }
});

test('normaliza la gratificación en la tabla sin convertir en haber una deducción referida a ella', () => {
  const row = (concept: string, earning = '', other = '', deduction = '') =>
    concept.padEnd(44) + earning.padEnd(22) + other.padEnd(22) + deduction;
  const result = extractArgentinePayroll([
    'RECIBO DE HABERES',
    'Período: 06/2024',
    row('Concepto', 'Remunerativos', 'No remunerativos', 'Descuentos'),
    row('03003 - Gratificación anual', '100,00'),
    row('0700 Deducción sobre gratificación', '', '', '7,00'),
    row('Totales', '100,00', '0,00', '7,00'),
    'Neto a cobrar $ 93,00',
  ].join('\n'), 'PDF_TEXT');
  assert.equal(result.settlementType, 'BONO');
  assert.equal(result.needsReview, false);
  assert.deepEqual(result.lineItems.map(i => [i.normalizedConceptCode, i.isRecurring, i.itemType]),
    [['BONUS', false, 'EARNING'], [null, null, 'DEDUCTION']]);
});

test('el código del concepto y las unidades decimales no impiden reconocer el SAC en tabla', () => {
  const row = (concept: string, units: string, earning: string, deduction = '') =>
    concept.padEnd(48) + units.padStart(10) + earning.padStart(20) + deduction.padStart(18);
  const result = extractArgentinePayroll([
    'RECIBO DE HABERES',
    'Período: 06/2024',
    row('Concepto', 'Unidades', 'Haberes', 'Descuentos'),
    row('04001 - Sueldo Anual Complementario', '2,00', '170,00'),
    row('Totales', '', '170,00', '0,00'),
    'Neto a cobrar $ 170,00',
  ].join('\n'), 'PDF_TEXT');
  assert.equal(result.settlementType, 'SAC');
  assert.equal(result.needsReview, false);
  assert.deepEqual(result.lineItems.map(i => [i.amount, i.normalizedConceptCode, i.isRecurring]), [['170.00', 'SAC', false]]);
});
