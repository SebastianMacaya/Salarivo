import assert from 'node:assert/strict';
import { addMonths, buenosAiresDate, financialPeriod } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function leaseScenarioChecks({ browser, visit, verifyWrites, click, panel, layout, page, render, change, sample }) {
  const book = sample();
  const period = financialPeriod(buenosAiresDate());
  const next = addMonths(period,1);
  const lease = {
    id:id(310), label:'Contrato de prueba', currency:'ARS', currentAmount:'120.00', basePeriod:period,
    start:addMonths(period,-5)+'-01', end:addMonths(period,11)+'-01', estimated:false, status:'active', primary:true,
    index:'ipc', nextUpdate:next+'-03', frequency:3, referenceFrom:addMonths(period,-3), referenceTo:period,
    income:{mode:'receipt'},
  };
  book.leases.push(lease);
  book.receipts = [];
  for (let i=0; i<6; i++) {
    const month = addMonths(period,i-5);
    book.receipts.push({documentId:id(390+i),period:month,currency:'ARS',type:'NORMAL',date:null,net:String(440+i*12),gross:null});
    book.movements.push({id:id(320+i),kind:'expense',label:'Alquiler QA',period:month,currency:'ARS',amount:String(100+i*4),
      certainty:'confirmed',housing:{leaseId:lease.id,part:'rent',joint:true}},
    {id:id(330+i),kind:'expense',label:'Servicio QA',period:month,currency:'ARS',amount:'40.00',
      certainty:'confirmed',housing:{leaseId:lease.id,part:'service',joint:false,frequency:2}});
    if (i<5) book.quotes.push({type:'ipc',date:month+'-01',source:'Índice sintético',value:String(100+i)});
  }
  const section = page+'.querySelector("[aria-label=\\"Vistas de alquiler\\"]")';
  const field = name => page+'.querySelector("[name=\\"'+name+'\\"]")';
  const set = (name,value)=>change(field(name),value);
  const current = ()=>browser.evaluate(page+'.innerText');
  const tab = async label=>{await click(label,section);await render();};
  const widths = async label=>{
    for (const width of [360,390,430,768,1366,1920]) {
      await browser.viewport(width,width < 768 ? 844:1000);
      await render();
      await layout('lease-'+label,width,width===390 || width===1366);
    }
    await browser.viewport(390,844);
  };
  const wait = async n=>{await browser.waitFor('window.__book.revision==='+n);await render();};
  await browser.viewport(390,844);
  await visit(book);
  await panel('leases');
  await tab('Evolución');
  assert.equal(await browser.evaluate(page+'.querySelectorAll("svg[aria-label*=Evolución]").length'),1);
  assert.match(await current(),/El ingreso varió/);
  await widths('evolution');
  await browser.evaluate(page+'.querySelector("svg[aria-label*=Evolución]").scrollIntoView({block:"center"})');
  await render();
  await layout('lease-chart',390,true);
  await set('compareSpan','custom');
  await set('compareStart',next);
  assert.match(await current(),/Elegí entre 2 y 600 meses/);
  await tab('Simular aumento');
  await click('20 %');
  assert.match(await current(),/184,00/);
  assert.match(await current(),/36,80/);
  assert.match(await current(),/575,00/);
  await set('salary','0');
  assert.match(await current(),/ingreso positivo/);
  await set('salary','500');
  await widths('simulation');
  await tab('Proyección');
  await set('forecastMode','custom');
  await set('forecastRate','10');
  assert.match(await current(),/132,00/);
  assert.match(await current(),/172,00/);
  await widths('forecast');
  await tab('Simular mudanza');
  await set('optionName','Otra casa QA');
  await set('moving-rent','87,50');
  await click('Gastos de entrada y depósito');
  await set('moving-deposit','74,00');
  await set('moving-moving','22,00');
  assert.match(await current(),/96,00/);
  await widths('moving');
  assert.equal(await browser.evaluate('window.__writes.length'),0);
  await click('Guardar alternativa');
  await wait(1);
  await tab('Proyección');
  await set('forecastMode','move');
  await set('destination',await browser.evaluate('window.__book.leases[0].alternatives[0].id'));
  assert.match(await current(),/87,50/);
  await tab('Aumentos');
  assert.match(await current(),/Faltan datos/);
  await set('rate-'+period,'2,5');
  await set('source','Supuesto sintético');
  await widths('update');
  await click('Guardar estimación');
  await wait(2);
  assert.equal(await browser.evaluate('window.__book.leases[0].updates[0].estimated'),true);
  await set('endLevel','106');
  await set('source','Índice de prueba');
  for (const key of ['replace','verified']) await browser.evaluate(field(key)+'.click()');
  await render();
  await click('Confirmar actualización');
  await wait(3);
  assert.match(await current(),/Próximo alquiler confirmado/);
  await tab('Simular aumento');
  await click('30 %');
  await set('from',next+'-03');
  await click('Guardar para una proyección');
  await set('scenarioName','Hipótesis QA');
  await click('Guardar escenario');
  await wait(4);
  await tab('Proyección');
  await set('forecastMode','saved');
  await set('rentScenario',await browser.evaluate('window.__book.scenarios.find(s=>s.label==="Hipótesis QA").id'));
  assert.match(await current(),/156,00/);
  await verifyWrites(book);
  assert.equal(book.leases[0].currentAmount,'120.00');
  assert.equal(book.leases[0].updates.length,1);
  assert.equal(book.leases[0].updates[0].estimated,false);
  assert.equal(book.leases[0].updates[0].amount,'124.71');
  assert.equal(book.leases[0].alternatives.length,1);
  assert.equal(book.movements.length,13);
  assert.equal(book.payments.length,0);
}
