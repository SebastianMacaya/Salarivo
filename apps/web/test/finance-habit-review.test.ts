import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, type Habit } from '@salarivo/finance';
import { reviewTransfers, selectedTransfers } from '../app/finance-habit-review.ts';

const h:Habit = {id:crypto.randomUUID(),currency:'ARS',kind:'gaming',label:'Seguimiento de prueba'};
const one = '16/08/2020 02:13:17 2.105,13';
const two = '16/08/2020 02:13:18 2105.13';

test('independent seconds, repeated rows and reordered normalized imports keep original operations',async()=>{
  const data = emptyFinance();
  data.habits.push(h);
  const rows = await reviewTransfers(data,h,'Billetera QA',[one,two,one].join('\n'));
  assert.deepEqual(rows.map(r=>r.existing),[false,false,true]);
  const events = selectedTransfers(rows,{});
  assert.equal(events.length,2);
  assert.ok(events.every(e=>e.impact==='pending' && e.value==='2105.13' && !e.accountId && !e.platform));
  data.habitEvents.push(...events);
  data.habitEvents[0]!.wallet='Editada';
  const repeated = await reviewTransfers(data,h,'BILLETERA qa',[two,one.replace('2.105,13','2105.13')].join('\n'));
  assert.equal(selectedTransfers(repeated,{}).length,0);
});

test('ambiguous transfers require an explicit choice and cannot be linked twice',async()=>{
  const data = emptyFinance();
  data.accounts.push({id:'a',currency:'ARS',label:'Banco de prueba'},{id:'b',currency:'ARS',label:'Otra cuenta'});
  data.transfers.push({id:'t',fromId:'a',toId:'b',amount:'2105.13',received:'2105.13',at:'2020-08-16T05:13:17.000Z'});
  const rows=await reviewTransfers(data,h,'Cuenta propia',[one,two].join('\n'));
  assert.throws(()=>selectedTransfers(rows,{}));
  const a=rows[0]!.event.id,b=rows[1]!.event.id;
  assert.throws(()=>selectedTransfers(rows,{[a]:'t:t',[b]:'t:t'}));
  const result=selectedTransfers(rows,{[a]:'t:t',[b]:'skip'});
  assert.equal(result.length,1);
  assert.equal(result[0]!.impact,'linked');
  assert.equal(result[0]!.transferId,'t');
});

test('malformed imports do not accept nonexistent dates, missing seconds, formulas or negative amounts',async()=>{
  for (const line of ['31/02/2020 12:13:14 5','2020-02-13 11:21 84','2020-02-13 10:10:11 =3+5',one.replace('2.105,13','-6'),one.repeat(2000)])
    await assert.rejects(reviewTransfers(emptyFinance(),h,'Cuenta de prueba',line));
});
