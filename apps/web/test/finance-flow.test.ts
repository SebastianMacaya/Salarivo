import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, financeSummary, type Movement } from '@salarivo/finance';
import { cashLegs, consumptionLegs, totals } from '../app/finance-flow-data.ts';
import { correctPayment, correctionSummary } from '../app/finance-correction-data.ts';

const asOf='2026-04-20T15:00:00.000Z', period='2026-04';
const at='2026-04-13T14:00:00.000Z';
const m:Movement={id:'e',kind:'expense',period,currency:'ARS',label:'Comercio de prueba',amount:'25.03',date:'2026-04-13',certainty:'confirmed'};
function book(){
  const data=emptyFinance();
  data.accounts.push({id:'a',label:'Banco QA',currency:'ARS'},{id:'b',label:'Caja QA',currency:'ARS'},
    {id:'c',label:'USD QA',currency:'USD'});
  data.balances.push(...data.accounts.map(a=>({id:'cut'+a.id,accountId:a.id,amount:'100.00',at:'2026-04-01T12:00:00.000Z'})));
  data.movements.push(m,{...m,id:'i',kind:'income',label:'Acreditación QA'});
  data.payments.push({id:'p1',movementId:'e',accountId:'a',amount:m.amount!,at},{id:'p2',movementId:'i',accountId:'b',amount:m.amount!,at});
  return data;
}
test('cash and consumption use independent bases across partial payments, refunds, credit and reserves',()=>{
  const data=book();
  data.cards.push({id:'card',label:'Crédito QA'});
  data.movements.push({...m,id:'credit',kind:'purchase',cardId:'card'},
    {...m,id:'stmt',kind:'statement',cardId:'card'},
    {...m,id:'r',kind:'refund',amount:'3.11'},
    {...m,id:'held',reserved:'8.50',reservationOnly:true,reserveAccountId:'a'});
  data.payments.push({id:'partial',movementId:'stmt',accountId:'a',amount:'10.01',at},
    {id:'reversed',movementId:'stmt',accountId:'a',amount:'8.00',at,reversed:true},
    {id:'refund',movementId:'r',accountId:'b',amount:'3.11',at});
  const summary=financeSummary(data,period,{asOf});
  const cash=totals(cashLegs(data,summary.allItems,asOf));
  assert.equal(cash.income,2503n);
  assert.equal(cash.debt,1001n);
  assert.equal(cash.net,-690n);
  assert.equal(cash.spending,2503n);
  const purchases=totals(consumptionLegs(summary.allItems));
  assert.equal(purchases.net,-4695n);
  assert.equal(summary.ARS.consumption,'46.95');
});

test('one logical transfer, fee once, one leg per converted currency and no investment income',()=>{
  const data=book();
  data.payments=[];
  data.accounts.push({id:'invest',label:'Fondo QA',currency:'ARS',type:'investment'});
  data.transfers.push({id:'own',fromId:'a',toId:'b',amount:'125.00',received:'125.00',fee:'0.01',at},
    {id:'fx',fromId:'b',toId:'c',amount:'100.00',received:'2.00',at},
    {id:'invested',fromId:'a',toId:'invest',amount:'40.00',received:'40.00',at},
    {id:'ret',fromId:'invest',toId:'a',amount:'41.00',received:'41.00',capital:'40.00',at});
  const legs=cashLegs(data,[],asOf);
  assert.equal(legs.filter(l=>l.kind==='transfer').length,1);
  const ars=legs.filter(l=>l.currency==='ARS');
  assert.equal(totals(ars).net,-10001n);
  assert.equal(totals(ars).income,0n);
  assert.equal(totals(ars).fees,1n);
  assert.equal(totals(ars,'b').net,2500n);
  assert.equal(totals(ars,'a').net,-12401n);
  assert.equal(totals(legs.filter(l=>l.currency==='USD')).net,200n);
});

test('conversion supersedes the exact pair without touching balances twice or overwriting the originals',()=>{
  const data=book();
  let next=0;
  const changes=correctPayment(data,'e',{pair:'i'},()=>String(++next))!;
  assert.equal(changes.transfers?.length,1);
  assert.ok(changes.payments?.every(p=>p.reversed));
  assert.equal(changes.relations?.length,2);
  const before=financeSummary(data,period,{asOf});
  const after=correctionSummary(data,changes,period,asOf);
  assert.deepEqual(after.accounts,before.accounts);
  assert.equal(after.ARS.income,'0.00');
  assert.equal(after.ARS.consumption,'0.00');
  assert.equal(data.transfers.length,0);
  data.payments[1]!.amount='25.01';
  assert.equal(correctPayment(data,'e',{pair:'i'},()=>String(++next)),undefined);
});

test('assigning an expense to a pending bill leaves only one effective payment, no joint rent override',()=>{
  const data=book();
  let next=0;
  const bill={...m,id:'bill',amount:'31.42'};
  data.movements.push(bill);
  const changes=correctPayment(data,'e',{obligation:'bill'},()=>String(++next))!;
  assert.equal(changes.payments?.filter(p=>!p.reversed).length,1);
  const after=correctionSummary(data,changes,period,asOf);
  assert.equal(after.allItems.find(x=>x.id==='bill')?.remaining,'6.39');
  assert.equal(after.ARS.paid,'25.03');
  data.movements[2]={...bill,housing:{leaseId:'l',part:'rent',joint:true}};
  assert.equal(correctPayment(data,'e',{obligation:'bill'},()=>String(++next)),undefined);
});
