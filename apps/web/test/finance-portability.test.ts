import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, type Movement } from '@salarivo/finance';
import { financeCsv, portableBook, readInitialBook } from '../app/finance-portability.ts';

test('CSV protects spreadsheet cells and exports exact amounts and the selected period', () => {
  const data = emptyFinance();
  const row: Movement = { id: 'entry', period: '2022-11', kind: 'expense', currency: 'USD',
    amount: '17.35', label: '  =2+2', certainty: 'confirmed', notes: '@value;"test"' };
  data.movements.push(row, {...row, id:'second', label:'Earlier', period:'2022-10'});
  const csv = financeCsv(data,'expenses','2022-11',false);
  assert.ok(csv.includes("'  =2+2"));
  assert.ok(csv.includes("'@value;"));
  assert.ok(csv.includes('""test""'));
  assert.ok(csv.includes('"17.35"'));
  assert.ok(csv.includes('USD'));
  assert.ok(!csv.includes('Earlier'));
  assert.ok(financeCsv(data,'movements','2022-11',true).includes('Earlier'));
  assert.equal(financeCsv(data,'income','2022-11',true),'');
  assert.equal(financeCsv(data,'projections','2022-11',true).split('\r\n').length,25);
});

test('configuration only accepts the known envelope and keeps payroll contents separate', () => {
  const data = emptyFinance();
  data.cards.push({id:'card',label:'Demo'});
  data.receipts.push({documentId:'source',currency:'USD',period:'2023-03',net:'357.21',gross:null,date:null,type:'NORMAL'});
  const json = portableBook(data);
  assert.ok(!json.includes('357.21'));
  assert.deepEqual(readInitialBook(json).changes.cards,data.cards);
  for (const changes of [{ownerId:[]},{cards:[{}]}, {cards:Array(1001).fill({id:'card'})},{}]) {
    assert.throws(() => readInitialBook(JSON.stringify({format:'salarivo-finance-v1',changes})));
  }
  assert.throws(() => readInitialBook('{"format":"other"}'));
});
