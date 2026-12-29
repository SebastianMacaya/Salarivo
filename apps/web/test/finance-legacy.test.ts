import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statementLines, type TextPiece } from '../app/finance-import-lines.ts';

function page(rows: Array<[number, string][]>) {
  return rows.flatMap((row, i) => row.map(([x,text]): TextPiece => ({ x, text, width: 30, y: 750 - 15 * i })));
}

test('fixed-width Visa columns preserve carried dates, refunds and independent controls across pages', () => {
  const header: [number,string][] = [[20,'Fecha Comprobante Detalle $ U$S']];
  const preview = statementLines([page([
    [[50,'Santander'], [380,'VISA']],
    [[350,'CIERRE 05 Mar 23 VENCIMIENTO 17 Mar 23']],
    header,
    [[130,'Saldo anterior'],[420,'42,00']],
    [[22,'23 Feb. 04'],[135,'Su pago'],[415,'42,00-']],
    [[74,'05'],[137,'Cr. anterior'],[420,'1,00-']],
    [[22,'23 Feb.'],[74,'14 123456 K'],[135,'Taller'],[270,'C.02/04'],[420,'41,90']],
  ]),page([
    header,
    [[67,'15 123457 *'],[130,'Clases'],[255,'USD'],[310,'10,50'],[520,'10,50']],
    [[74,'16 123458 K'],[137,'Taller'],[423,'0,90-']],
    [[22,'Tarjeta 0001 Total Consumos'],[150,'de titular'],[405,'41,00'],[460,'*'],[526,'10,50 *']],
    [[22,'Tarjeta 0002 Total Consumos'],[150,'de adicional'],[405,'0,00'],[460,'*'],[526,'0,00 *']],
    [[22,'23 Mar 02'],[130,'IVA'],[410,'5,20']],
    [[135,'3 cuotas de $'],[425,'54,90']],
    [[276,'SALDO ACTUAL'],[406,'$'],[408,'1234.567,89'],[503,'U$S'],[546,'10,50']],
  ])]);
  assert.equal(preview.close, '2023-03-05');
  assert.equal(preview.due, '2023-03-17');
  const rows = preview.lines.filter(row => row.kind !== 'subtotal');
  assert.deepEqual(rows.map(row=>row.kind),['payment','other','installment','purchase','refund','adjustment',
    'statement','statement','control','control']);
  assert.equal(rows[2]!.installment,2);
  assert.equal(rows[2]!.total,4);
  assert.equal(rows[3]!.date,'2023-02-15');
  assert.equal(rows[3]!.currency,'USD');
  assert.equal(rows[6]!.amount,'1234567.89');
  assert.deepEqual(rows.slice(-2).map(row=>row.amount),['41.00','10.50']);
  assert.ok(!rows.some(row=>/123456|0001/.test(row.label)));
});
