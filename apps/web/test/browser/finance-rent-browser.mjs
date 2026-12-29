import assert from 'node:assert/strict';
import { buenosAiresDate, cents, financeSummary } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function rentScenarios({ browser, visit, verifyWrites, click, input, submit, panel, layout, page, dialog, render, sample }) {
  const make = () => {
    const book = sample();
    book.budgets = [];
    const base = { kind:'expense', period:book.movements[0].period, due:buenosAiresDate(), group:'Vivienda',
      currency:'ARS', certainty:'estimated', accountId:id(61) };
    book.movements = [
      { ...base, id:id(271), label:'Alquiler de prueba', amount:'600.00', reserved:'600.00', reserveAccountId:id(61) },
      { ...base, id:id(272), label:'Expensas de prueba', amount:'300.00' },
      { ...base, id:id(273), label:'Agua de prueba', amount:'100.00' },
    ];
    return book;
  };
  const state = () => browser.evaluate('window.__book');
  const read = scope => browser.evaluate(scope + '.innerText');
  const value = key => browser.evaluate(dialog+'.querySelector("[name='+key+']").value');
  const count = text => browser.evaluate('[...'+page+'.querySelectorAll("button")].filter(b=>b.getClientRects().length && b.textContent.trim()==='+JSON.stringify(text)+').length');
  const totals = book => financeSummary(book,book.movements[0].period);
  const active = book => book.payments.filter(p=>!p.reversed);
  const paymentTotal = book => active(book).reduce((n,p)=>n+cents(p.amount),0n);
  const full = make();
  await browser.viewport(360,820);
  await visit(full);
  assert.equal(totals(full).ARS.available,'7704.55');
  assert.equal((await read(page)).split('Ya lo pagué').length - 1,1);
  await panel('commitments');
  await click('Ver conceptos y facturas');
  assert.equal(await count('Ya lo pagué'),1);
  for (const m of full.movements) assert.ok((await read(page)).includes(m.label));
  await layout('rent-concepts',360,true);
  await click('Ya lo pagué');
  assert.equal(await value('total0'),'full');
  assert.equal(await value('amount0'),'1000,00');
  assert.equal(await browser.evaluate(dialog+'.querySelectorAll("input[name^=amount]").length'),1);
  await input('amount0','901,03');
  assert.equal(await value('total0'),'full');
  assert.match(await read(dialog),/98,97 menos/);
  await click('Distribución del pago · 3 conceptos',dialog);
  for (const width of [360,390,430,768,1366,1920]) {
    await browser.viewport(width,width<768 ? 844 : 1000);
    await render();
    await layout('rent-payment',width,[390,1366].includes(width));
  }
  await submit('Registrar pago');
  const paid = await state();
  assert.equal(paid.movements.length,3);
  assert.equal(new Set(active(paid).map(p=>p.groupId)).size,1);
  assert.ok(active(paid).every(p=>p.rent && p.groupId));
  assert.deepEqual(active(paid).map(p=>p.amount).sort(),['270.31','540.62','90.10']);
  assert.equal(paymentTotal(paid),90103n);
  assert.equal(totals(paid).ARS.available,'7803.52');
  assert.equal(totals(paid).accounts[0].amount,'7803.52');
  assert.equal(await count('Ya lo pagué'),0);
  await panel('movements');
  await click('Ver conceptos y facturas');
  assert.equal(await count('Corregir pago'),1);
  assert.equal(await count('Revertir pago'),1);
  assert.equal(await count('Ya lo pagué'),0);
  await click('Corregir pago');
  assert.equal(await value('amount0'),'901,03');
  await input('amount0','951,03');
  await submit('Corregir registro');
  const corrected = await state();
  assert.equal(corrected.payments.filter(p=>p.reversed).length,3);
  assert.equal(active(corrected).length,3);
  assert.equal(paymentTotal(corrected),95103n);
  assert.equal(totals(corrected).accounts[0].amount,'7753.52');
  assert.equal(await count('Revertir pago'),1);
  await click('Revertir pago');
  await submit('Revertir pago de alquiler');
  assert.equal(active(await state()).length,0);
  assert.equal(totals(await state()).accounts[0].amount,'8704.55');
  await panel('commitments');
  assert.equal(await count('Ya lo pagué'),1);
  await verifyWrites(full);

  const partial = make();
  await browser.viewport(390,844);
  await visit(partial);
  await panel('movements');
  await click('Ya lo pagué');
  await input('amount0','300,05');
  await input('total0','partial');
  assert.match(await read(dialog),/Quedan pendientes.*699,95/);
  await submit('Registrar pago');
  assert.equal(paymentTotal(await state()),30005n);
  await panel('commitments');
  assert.equal(await count('Ya lo pagué'),1);
  await click('Ya lo pagué');
  assert.equal(await value('amount0'),'699,95');
  await submit('Registrar pago');
  assert.equal(paymentTotal(await state()),100000n);
  assert.equal(totals(await state()).accounts[0].amount,'7704.55');
  await click('Reservar dinero');
  await input('label','Viaje de prueba');
  await input('amount','11,15');
  await input('account',id(61));
  await submit('Reservar dinero');
  await click('Ya lo pagué');
  assert.equal(await value('amount0'),'11,15');
  await submit('Registrar pago');
  await verifyWrites(partial);
  assert.equal(active(partial).filter(p=>!p.rent).length,1);
  assert.equal(totals(partial).accounts[0].amount,'7693.40');
}
