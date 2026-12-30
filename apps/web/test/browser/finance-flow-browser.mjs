import assert from 'node:assert/strict';
import { buenosAiresDate, financeSummary } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function flowChecks({browser,visit,verifyWrites,click,change,panel,layout,page,render,sample}) {
  const book=sample();
  const day=buenosAiresDate(),period=book.movements[0].period,at=new Date(Date.now()-1000).toISOString();
  const name='Banco sintético para gastos y pagos de servicios QA';
  Object.assign(book.accounts[0],{label:name,institutionId:'santander',type:'bank'});
  book.accounts.push({id:id(701),label:'Billetera QA',currency:'ARS',institutionId:'mercado-pago',type:'wallet'},
    {id:id(702),label:name,currency:'USD',institutionId:'santander',type:'bank'});
  book.balances.push({id:id(703),accountId:id(701),at:book.balances[0].at,amount:'134.01'});
  const m={period,currency:'ARS',certainty:'confirmed',date:day};
  book.movements.push({...m,id:id(704),label:'Abono de prueba',kind:'income',incomeType:'salary',amount:'1899003.17'},
    {...m,id:id(705),label:'Compra comercio desconocido con nombre extenso para probar ajuste QA',kind:'expense',amount:'35.60'},
    {...m,id:id(706),label:'Reserva sintética',kind:'expense',amount:'5.22',reserved:'5.22',reserveAccountId:id(61),reservationOnly:true},
    ...Array.from({length:208},(_,i)=>({...m,id:id(2200+i),label:'Prueba de extensión '+i,kind:'expense',amount:'41.21',date:'2025-01-01'})));
  book.payments.push({id:id(707),createdAt:at,updatedAt:at,movementId:id(704),accountId:id(61),amount:'1899003.17',at},
    {id:id(708),createdAt:at,updatedAt:at,movementId:id(705),accountId:id(701),amount:'35.60',at});
  book.transfers.push({id:id(709),fromId:id(61),toId:id(701),amount:'270124.05',received:'270124.05',at,fee:'1.01'},
    {id:id(710),fromId:id(61),toId:id(702),amount:'1400.00',received:'1.00',at});
  const theme=value=>browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]});
  const text=()=>browser.evaluate(page+'.innerText');
  const shots=async label=>{
    for (const w of [360,390,430,768,1366,1920]) {
      await browser.viewport(w,w<768?844:1000); await render(); await layout('flow-'+label,w,true);
    }
  };
  await theme('light');
  await visit(book);
  await panel('movements');
  await shots('list');
  await click('Resumen diario');
  assert.match(await text(),/1\.899\.003,17/);
  assert.match(await text(),/Transferencia propia/);
  await shots('activity');
  await click('Filtros');
  const select=label=>page+'.querySelector("select[aria-label='+label+']")';
  await change(select('Origen'),'account:'+id(61));
  await change(select('Destino'),'account:'+id(701));
  assert.match(await text(),/1 movimiento\b/);
  assert.match(await text(),/Transferido ARS 270\.124,05/);
  await shots('filters');
  await click('Ver todos');
  await panel('analysis');
  assert.match(await text(),/¿A dónde fue mi dinero\?/);
  await shots('chart');
  await click('Consumo final');
  assert.match(await text(),/Consumo neto/);
  await click('Dinero movido');
  const transfer='[...'+page+'.querySelectorAll("button")].find(b=>b.innerText.includes("Billetera QA")&&b.innerText.includes("270.124,05"))';
  await browser.waitFor(transfer);
  await browser.evaluate(transfer+'.click()');
  await browser.waitFor(page+'.querySelector("nav select").value==="movements"');
  assert.match(await text(),/1 movimiento\b/);
  await panel('accounts');
  await click('Más opciones');
  assert.match(await text(),/Principales destinos de tu dinero/);
  assert.match(await text(),/¿De dónde recibiste dinero\?/);
  await theme('dark');
  await shots('destinations');
  await panel('movements');
  await browser.viewport(390,844);
  await layout('flow-dark',390,true);
  await change(page+'.querySelector("input[aria-label=\\"Buscar movimiento\\"]")','Compra comercio');
  await click('Detalle y pagos');
  await click('Corregir el tipo de operación');
  const picker=page+'.querySelector("article select[aria-label^=Convertir]")';
  await change(picker,id(61));
  assert.match(await text(),/Así quedaría el registro/);
  await click('Confirmar conversión a transferencia');
  await browser.waitFor('window.__book.revision===1');
  await verifyWrites(book);
  const after=financeSummary(book,period);
  assert.equal(after.ARS.paid,'1.01');
  assert.equal(book.relations.at(-1).kind,'correction');
  await theme('light');
}
