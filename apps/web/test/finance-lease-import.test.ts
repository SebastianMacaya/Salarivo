import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, type Lease, type Movement } from '@salarivo/finance';
import { leaseSuggestions } from '../app/finance-lease-import-read.ts';
import { compareCharges, matchCharge, sameDocument, statementChanges, statementDraft } from '../app/finance-lease-import-changes.ts';

const period = '2031-05';
const lease: Lease = { id:crypto.randomUUID(), label:'Vivienda QA', currentAmount:'412.22', currency:'ARS',
  status:'active', basePeriod:period, estimated:true, index:'manual' };
const rent: Movement = { id:crypto.randomUUID(), period, amount:'412.22', certainty:'estimated', label:'Mi alquiler',
  currency:'ARS', kind:'expense', housing:{leaseId:lease.id, part:'rent', joint:true}, reserved:'405.50' };
const key = 'a'.repeat(64);
const fixture = () => ({...emptyFinance(), leases:[lease], movements:[structuredClone(rent)]});
const hints = leaseSuggestions([
  'Inmobiliaria Ficticia\nPeríodo mayo de 2031\nVencimiento 08/05/2031\nAlquiler $ 426,09\nExpensas ARS 72,54',
  'Agua 8,12\nBonificación -$ 3,85\nTotal a pagar $ 502,90',
], 'statement');

test('Contrato digital y OCR conservan página de cada sugerencia sin resolver cláusulas ambiguas',()=>{
  const {fields,ambiguous} = leaseSuggestions([
    'Inmobiliaria Ejemplo\nVigencia desde 01 de marzo de 2030 hasta 28 de febrero de 2032\nCanon inicial $ 82.365,52',
    'Actualización trimestral por IPC\nVencimiento día 7\nDepósito en garantía ARS 92.400,00',
  ],'contract');
  assert.equal(fields.start?.value,'2030-03-01');
  assert.equal(fields.end?.value,'2032-02-28');
  assert.equal(fields.dueDay?.value,'7');
  assert.equal(fields.frequency?.value,'3');
  assert.deepEqual(fields.initialAmount,{page:1,value:'82365.52'});
  assert.deepEqual(fields.deposit,{page:2,value:'92400.00'});
  assert.equal(fields.index?.value,'ipc');
  assert.equal(fields.agency?.value,'Ejemplo');
  assert.equal(fields.currency?.value,'ARS');
  assert.ok(fields.conditions?.value.includes('IPC'));
  assert.deepEqual(ambiguous,[]);
  const several = leaseSuggestions(['Índice IPC\nÍndice ICL\nSe aplica multa de $35 por mora'], 'contract');
  assert.deepEqual(several.ambiguous,['index']);
  assert.equal(several.fields.initialAmount,undefined);
  assert.equal(several.fields.index,undefined);
  assert.deepEqual(leaseSuggestions([''], 'statement').charges, []);
  assert.throws(()=>leaseSuggestions(Array(33).fill('texto'),'statement'),/SIZE/);
});

test('Una liquidación actualiza la estimación y permite ajustar la reserva sin crear pagos ni el total como cargo',()=>{
  const data = fixture();
  assert.equal(hints.fields.period?.value,period);
  assert.equal(hints.fields.due?.value,'2031-05-08');
  assert.equal(hints.fields.total?.value,'502.90');
  assert.deepEqual(hints.charges.map(c=>c.part), ['rent','fee','service','credit']);
  const draft = statementDraft(data,lease,period,hints);
  assert.equal(draft.lines[0].target,rent.id);
  assert.throws(()=>compareCharges(data,lease,draft),/bonificación/);
  draft.lines[3].target=String(draft.lines[0].row);
  const result = compareCharges(data,lease,draft);
  assert.equal(result.total,50290n);
  assert.equal(result.difference,0n);
  const rows = statementChanges(data,lease,draft,key);
  assert.equal(rows.length,3);
  assert.equal(rows[0].amount,'422.24');
  assert.equal(rows[0].reserved,'405.50');
  assert.equal(rows[0].originalAmount,'412.22');
  assert.equal(rows[2].evidence?.[0].sourceRow,'p2r6');
  assert.equal(rows[2].housing?.provider,'Ficticia');
  assert.equal(rows[2].due,'2031-05-08');
  assert.ok(rows.every(row=>row.housing?.statementKey===key && row.certainty==='confirmed'));
  assert.deepEqual(data.payments,[]);
  draft.adjust=true;
  assert.equal(statementChanges(data,lease,draft,key)[0].reserved,'422.24');
  data.movements = rows;
  assert.equal(sameDocument(data,key),true);
  assert.throws(()=>statementChanges(data,lease,draft,key),/Ya confirmaste/);
});

test('Los pagos previos, las coincidencias sin vincular y los totales inconsistentes requieren revisión',()=>{
  const data = fixture();
  const draft = statementDraft(data,lease,period,hints);
  draft.lines[3].skip=true;
  assert.throws(()=>statementChanges(data,lease,draft,key),/no coincide/);
  draft.total = '506,75';
  draft.lines[0].target = 'new';
  assert.throws(()=>statementChanges(data,lease,draft,key),/coincidencia/);
  draft.lines[0].target = rent.id;
  draft.lines[1].target = rent.id;
  assert.throws(()=>statementChanges(data,lease,draft,key),/repetidos/);
  draft.lines[1].target='new';
  data.payments.push({id:crypto.randomUUID(),movementId:rent.id,accountId:crypto.randomUUID(),amount:'1.00',at:'2031-05-05T12:00:00.000Z'});
  assert.throws(()=>statementChanges(data,lease,draft,key),/ya tiene pagos/);
  const unbound = {...rent,housing:undefined,label:'Alquiler'};
  assert.equal(matchCharge(hints.charges[0],[unbound]).target,'');
});

test('Una liquidación no reemplaza un servicio ya pagado al proveedor aunque no genere pago de caja',()=>{
  const data = fixture();
  data.movements.push({...rent,id:crypto.randomUUID(),label:'Agua',amount:'8.12',certainty:'confirmed',reserved:undefined,
    housing:{leaseId:lease.id,part:'service',joint:false,settledExternally:true}});
  const draft = statementDraft(data,lease,period,hints);
  draft.lines[3].target=String(draft.lines[0].row);
  assert.throws(()=>statementChanges(data,lease,draft,key),/ya tiene pagos/);
});

test('Registros de otro contrato, moneda o período no se pueden reemplazar con una liquidación',()=>{
  const data = fixture();
  const other = {...lease,id:crypto.randomUUID()};
  const draft = statementDraft(data,other,period,hints);
  assert.equal(draft.lines[0].target,'new');
  draft.lines[0].target=rent.id;
  for (const context of [other,{...lease,currency:'USD' as const}]) {
    assert.throws(()=>statementChanges(data,context,draft,key),/coincidencia/);
  }
  assert.throws(()=>statementChanges(data,lease,{...draft,period:'2031-06'},key),/coincidencia/);
});

test('Control de importe total, referencias y cargos de otros conceptos',()=>{
  const output = leaseSuggestions(['Agencia QA\nDNI 9999999\nSubtotal $ 5\nElectricidad $ 41\nMunicipalidad $ 12,54\nComisión 4,14\nAjuste 2,34\nSaldo anterior $ 31\nOtros 7\nTotal ARS 98,02'], 'statement');
  assert.deepEqual(output.charges.map(c=>c.part), ['service','service','other','other','other','other']);
  assert.equal(output.fields.total?.value,'98.02');
});
