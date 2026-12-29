import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyFinance, financeSummary, type Lease, type Movement } from '@salarivo/finance';
import { housingBook, housingIncome, housingMetrics, dueInPeriod } from '../app/finance-housing.ts';
import { paymentRows, rentIndex } from '../app/finance-rent.ts';

const lease:Lease={id:'lease',currency:'ARS',label:'Departamento de prueba',index:'ipc',frequency:3,
  currentAmount:'225.25',estimated:true,status:'active',basePeriod:'2024-02'};
const at='2024-02-15T12:00:00.000Z';
test('los importes desconocidos y el ingreso cero no son porcentajes válidos',()=>{
  assert.equal(housingMetrics(null,'4000.00').share,null);
  assert.equal(housingMetrics('800.00','0.00').days,null);
  assert.equal(housingMetrics('100.00','-100.00').share,null);
  assert.deepEqual(housingMetrics('25.00','200.00','20.00'),{share:'12.50',days:'3.75',left:'175.00',required:'125.00'});
  assert.equal(dueInPeriod('2024-02',31),'2024-02-29');
  assert.equal(dueInPeriod('2024-02'),undefined);
});

test('los promedios usan recibos ordinarios consecutivos y el extra se elige explícitamente',()=>{
  const data=emptyFinance();
  const regular={documentId:'1',period:'2024-02',type:'NORMAL',date:null,currency:'ARS' as const,gross:null,net:'240.01'};
  data.receipts.push(regular,{...regular,documentId:'2',type:'SAC',net:'240.00'});
  const calculate=(extra=false)=>housingIncome(data,{...lease,income:{mode:'three',extra}},at)('2024-02');
  assert.equal(calculate().value,null);
  data.receipts.push({...regular,documentId:'3',period:'2024-01'}, {...regular,documentId:'4',period:'2023-12'});
  assert.equal(calculate().value,'240.01');
  assert.equal(calculate(true).value,'320.01');
  assert.equal(housingIncome(data,{...lease,income:{mode:'manual',amount:'710.42',period:'2024-02'}},at)('2024-01',true).value,null);
});

test('alquileres, meses y servicios independientes no se mezclan al filtrar',()=>{
  const data=emptyFinance();
  const m:Movement={id:'a',kind:'expense',period:'2024-02',amount:'225.25',certainty:'estimated',currency:'ARS',
    label:'Alquiler',housing:{leaseId:lease.id,part:'rent',joint:true}};
  data.movements.push(m,{...m,id:'b',label:'Cuota edificio',amount:'34.00',housing:{leaseId:lease.id,part:'fee',joint:true}},
    {...m,id:'c',label:'Conexión',amount:'2.00',housing:{leaseId:lease.id,part:'service',joint:false}},
    {...m,id:'d',period:'2024-03'},{...m,id:'e',housing:{leaseId:'second',part:'rent',joint:true}});
  const summary=financeSummary(data,'2024-02',{asOf:at});
  const idx=rentIndex(summary.allItems,[]);
  assert.equal(idx.byItem.get('a')?.remaining,'259.25');
  assert.equal(idx.byItem.get('c'),undefined);
  assert.equal(paymentRows(summary.allItems,idx).length,4);
  assert.equal(paymentRows(summary.allItems.filter(r=>r.id==='b'),idx)[0].remaining,'259.25');
  const {current,history}=housingBook({summary,data,period:'2024-02'},lease);
  assert.equal(current.associated,'259.25');
  assert.equal(current.total,'261.25');
  assert.equal(current.estimated,true);
  assert.equal(history.length,2);
});
