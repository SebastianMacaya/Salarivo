import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPayrollText, extractArgentinePayroll, payrollExtractionNeedsReview } from '../src/engine.ts';
import { ocrFallbackReason } from '../src/extraction-orchestrator.ts';

const stub = (body: string, totals: string, net: string, gross: string) => [
  'Empresa     Taller Sintético SRL',
  'C.U.I.T. Empleador 30-00000000-0',
  '     M     Año     Apellido y Nombre    Nro. Legajo',
  'Sueldo Normal',
  '    3      2023    Persona de prueba    123',
  'C.U.I.L. 20-00000000-0       Fecha Pago Aportes 03/04/2023',
  'Costo Total Empleador $ 2.500,00',
  'Concepto         Unidad        Base      Monto',
  '00001 - Contribución Jubilación      10,00        200,00',
  'Sub Total Contribuciones Empleador   $ 200,00',
  'Total Sueldos    $ '+gross,
  'Concepto         Unidad        Base      Monto',
  body, totals,
  'Fecha de Pago: 01/04/2023        SUELDO NETO $   '+net,
  'Detalle de costos',
  'Total costo sindical $ 22,00    Sueldo Neto   80,00%',
].join('\n');
const monthly = stub([
  '101 - CCT Sueldo Mínimo Conformado   30,00     1.100,00',
  '102 - Adicional Empresa                        100,00',
  '103 - Descuento por licencia                   -50,00',
  '104 - Jubilación                   10,00      -115,00',
  '105 - Retención                               -20,00',
  '106 - Suma sin aportes                          90,00',
].join('\n'), 'Remunerativo: $ 1.150,00 No Remunerativo: $ 90,00 Descuentos: $ 135,00', '1.105,00','1.240,00');

test('signed summary keeps only employee amounts and does not infer period from payment date', () => {
  const classification = classifyPayrollText(monthly);
  assert.equal(classification.decision, 'SUPPORTED');
  assert.equal(classification.country?.countryCode,'AR');
  const x = extractArgentinePayroll(monthly, 'PDF_TEXT');
  assert.equal(x.payrollPeriod,'2023-03');
  assert.equal(x.employerName,'Taller Sintético SRL');
  assert.equal(x.settlementType,'NORMAL');
  assert.equal(x.basicAmount,null);
  assert.equal(x.grossAmount,'1240.00');
  assert.equal(x.netAmount,'1105.00');
  assert.equal(x.deductionsAmount,'135.00');
  assert.equal(x.needsReview,false);
  assert.equal(payrollExtractionNeedsReview(x),false);
  assert.equal(ocrFallbackReason(monthly,x),null);
  assert.deepEqual(x.lineItems.map(i=>[i.amount,i.sourceField?.split('.')[1] ?? i.itemType]),[
    ['1100.00','remunerativeAmount'],['100.00','remunerativeAmount'],['-50.00','remunerativeAmount'],
    ['115.00','DEDUCTION'],['20.00','DEDUCTION'],['90.00','nonRemunerativeAmount'],
  ]);
});

test('signed monthly summary requires consistent headers and exact component reconciliation',()=>{
  for (const text of [
    monthly.replace('1.105,00','1.105,01'), monthly.replace('90,00 Descuentos','92,00 Descuentos'),
    monthly.replace('Retención                               -20,00','Retención                               -19,99'),
    monthly.replace('3      2023','13     2023'), monthly + '\fM Año Apellido y Nombre\n4 2023 Persona',
    monthly+'\f'+monthly, monthly.replace('101 -','sin código'),
  ]) {
    const x=extractArgentinePayroll(text,'PDF_TEXT');
    assert.equal(x.needsReview,true);
    assert.equal(payrollExtractionNeedsReview(x),true);
  }
  assert.equal(classifyPayrollText('Factura A\n'+monthly).decision!=='SUPPORTED',true);
  assert.equal(classifyPayrollText('Certificado de trabajo\n'+monthly).decision,'UNSUPPORTED');
});

test('single signed extraordinary payment does not enter ordinary payroll',()=>{
  for (const [label,type] of [['Gratificación especial','BONO'],['Sueldo Anual Complementario','SAC']]) {
    const text=stub('321 - '+label+'       20,00       300,00',
      'Remunerativo: $ 300,00 No Remunerativo: $ 0,00 Descuentos: $ 0,00','300,00','300,00');
    const result=extractArgentinePayroll(text,'PDF_TEXT');
    assert.equal(result.settlementType,type);
    assert.equal(result.needsReview,false);
    assert.equal(result.lineItems.length,1);
    assert.equal(ocrFallbackReason(text,result),null);
  }
});
