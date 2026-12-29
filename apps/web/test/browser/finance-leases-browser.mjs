import assert from 'node:assert/strict';
import { addMonths, buenosAiresDate, financeSummary } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function leaseChecks(tools) {
  const { browser, visit, verifyWrites, click, panel, layout, page, render, sample, change, input, submit } = tools;
  const book=sample();
  const period=book.movements[0].period;
  const base={kind:'expense',period,group:'Vivienda',currency:'ARS',certainty:'estimated',due:buenosAiresDate()};
  book.movements.push({...base,id:id(781),label:'Alquiler de ejemplo',amount:'730.00'},
    {...base,id:id(782),label:'Servicios de prueba',amount:'55.00'},
    {...base,id:id(783),label:'Expensas',amount:'15.00'});
  const before=financeSummary(book,period).ARS;
  const text=()=>browser.evaluate(page+'.innerText');
  const fill=(name,value)=>change(page+'.querySelector("[name='+name+']")',value);
  const awaitWrite=async revision=>{await browser.waitFor('window.__book.revision==='+revision);await render();};
  await browser.viewport(390,844);
  await visit(book);
  await panel('leases');
  await layout('lease-start',390,true);
  assert.match(await text(),/Vincular sin duplicar/);
  await fill('label','Departamento de prueba');
  await fill('frequency','3');
  await fill('index','ipc');
  await fill('income','3200,00');
  await click('Vincular sin duplicar');
  await awaitWrite(1);
  const linked=await browser.evaluate('window.__book');
  assert.equal(linked.leases.length,1);
  assert.equal(linked.movements.length,4);
  assert.equal(linked.payments.length,0);
  assert.equal(linked.leases[0].frequency,3);
  assert.equal(linked.leases[0].estimated,true);
  assert.equal(linked.leases[0].nextUpdate,undefined);
  assert.equal(financeSummary(linked,period).ARS.available,before.available);
  assert.equal(financeSummary(linked,period).ARS.projected,before.projected);
  assert.match(await text(),/800,00/);
  assert.match(await text(),/25,00/);
  assert.match(await text(),/2\.400,00/);
  assert.match(await text(),/7,50 de 30/);
  for(const width of [360,390,430,768,1366,1920]) {
    await browser.viewport(width,width<768?844:1010);
    await layout('lease-dashboard',width,true);
  }
  await browser.viewport(390,844);
  await click('Historial');
  await click('Tabla');
  await layout('lease-history',390,true);
  await click('Mi vivienda');
  await click('Separar dinero');
  await click('Confirmar reserva');
  await awaitWrite(2);
  const held=financeSummary(await browser.evaluate('window.__book'),period).ARS;
  assert.equal(held.reserved,'800.00');
  assert.equal(held.available,before.available);
  await click('Ya lo pagué');
  await input('amount0','780,00');
  await submit('Registrar pago');
  await awaitWrite(3);
  await verifyWrites(book);
  const paid=financeSummary(book,period).ARS;
  assert.equal(paid.reserved,'0.00');
  assert.equal(paid.paid,'780.00');
  assert.equal(paid.assets,'7924.55');
  assert.equal(book.movements.length,4);
  assert.match(await text(),/Pago de alquiler/);
  await panel('summary');
  assert.match(await text(),/Ver alquiler/);
  await click('Ver alquiler');
  await click('+ Agregar concepto');
  await fill('label','Nueva provisión');
  await fill('amount','31,21');
  await click('Guardar concepto');
  await awaitWrite(4);
  assert.equal((await browser.evaluate('window.__book')).movements.at(-1).housing.joint,false);
  await panel('movements');
  await layout('lease-ledger',390,true);
  await panel('leases');
  await click('Cambiar referencia');
  await fill('income','0');
  await click('Guardar referencia');
  assert.match(await text(),/mayor que cero/);
  assert.equal(await browser.evaluate('window.__writes.length'),4);
  await browser.evaluate('document.querySelector("[aria-label=\\"Ocultar importes\\"]").click()');
  await render();
  assert.doesNotMatch(await text(),/Departamento de prueba|730,00|800,00|3\.200,00/);
  await browser.evaluate('document.querySelector("[aria-label=\\"Mostrar importes\\"]").click()');
  await render();
  await serviceChecks(tools,linked);
}

async function serviceChecks({ browser, visit, verifyWrites, click, panel, layout, page, dialog, render, change }, book) {
  // Reuse the linked home before its joint rent payment.
  await browser.viewport(360,820);
  await visit(book);
  await panel('leases');
  const services=page+'.querySelector("[aria-label=\\"Servicios del mes\\"]")';
  const field=name=>page+'.querySelector("[name='+name+']")';
  const fill=(name,value)=>change(field(name),value);
  const form=field('amount')+'.form';
  // Chromium can retain layout boxes inside closed details. Check actual visibility.
  const visibleFields=()=>browser.evaluate('[...'+form+'.querySelectorAll("input,select,textarea")].filter(e=>e.checkVisibility({visibilityProperty:true})).map(e=>e.name).sort()');
  const options=()=>click('Más opciones',form);
  const button=name=>services+'.querySelector('+JSON.stringify('button[aria-label="'+name+'"]')+')';
  const open=async name=>{
    const action=button(name);
    await browser.waitFor(action+'?.getClientRects().length');
    await browser.evaluate(action+'.click()');
    await render();
    assert.equal(await browser.evaluate(field('part')+'.value'),'service');
  };
  const save=async()=>{
    await click('Guardar concepto');
    await browser.waitFor(services);
    await render();
  };
  for (const [name,unit,units,amount] of [['Luz','kWh','137,5','42,21'],['Gas','m³','18','12,20'],['otro servicio','','','9,04']]) {
    await open('Agregar '+name);
    const quickFields=unit?['amount','settledExternally','units']:['amount','label','settledExternally','units'];
    assert.deepEqual(await visibleFields(),quickFields);
    assert.equal(await browser.evaluate(field('label')+'.value'),unit?name:'');
    assert.equal(await browser.evaluate(field('unit')+'.value'),unit);
    for (const key of ['joint','estimated']) assert.equal(await browser.evaluate(field(key)+'.checked'),false);
    if (!unit) await fill('label','Internet QA');
    else await fill('units',units);
    await fill('amount',amount);
    if (name==='Luz') {
      await layout('lease-service-form',360,true);
      await options();
      assert.ok((await visibleFields()).includes('provider'));
      await fill('provider','Proveedor QA');
      await options();
      assert.deepEqual(await visibleFields(),quickFields);
    }
    await save();
    const row=await browser.evaluate(button('Editar '+(unit?name:'Internet QA'))+'.innerText');
    assert.ok(row.includes(amount));
    if (unit) {
      assert.ok(row.includes(units+' '+unit));
      assert.equal(await browser.evaluate(button('Agregar '+name)),null);
    }
  }
  const originalId=await browser.evaluate('window.__book.movements.find(m=>m.label==="Luz").id');
  await open('Editar Luz');
  assert.equal(await browser.evaluate(field('provider')+'.value'),'Proveedor QA');
  assert.equal(await browser.evaluate(field('amount')+'.value'),'42,21');
  await fill('amount','42,25');
  await save();
  await open('Agregar otro servicio');
  await fill('label','Internet QA');
  await fill('amount','9,04');
  await click('Guardar concepto');
  assert.match(await browser.evaluate(page+'.innerText'),/Ya hay un gasto similar/);
  assert.equal(await browser.evaluate('window.__writes.length'),4);
  await click('Cancelar');
  await verifyWrites(book);
  assert.equal(book.movements.length,7);
  assert.equal(book.payments.length,0);
  const lines=book.movements.filter(m=>m.housing && !m.housing.joint);
  assert.deepEqual(lines.map(m=>[m.label,m.amount,m.housing.units,m.housing.unit]),[
    ['Luz','42.25','137.5','kWh'],['Gas','12.20','18','m³'],['Internet QA','9.04',undefined,undefined],
  ]);
  assert.equal(lines[0].id,originalId);
  assert.ok(lines.every(m=>m.housing.leaseId===book.leases[0].id && m.housing.part==='service' && m.certainty==='confirmed'));
  assert.match(await browser.evaluate(services+'.innerText'),/42,25/);
  assert.match(await browser.evaluate(page+'.querySelector("[aria-label=\\"Costo de vivienda\\"]").innerText'),/863,49/);
  for (const width of [360,390,430,768,1366,1920]) {
    await browser.viewport(width,width<768?844:1010);
    await layout('lease-services',width,[360,1366].includes(width));
  }
  await click('Ya lo pagué');
  assert.equal(await browser.evaluate(dialog+'.querySelector("[name=amount0]").value'),'800,00');
  await click('Cancelar',dialog);
  const previous=addMonths(book.movements[0].period,-1);
  const before=financeSummary(book,previous).ARS;
  await visit(book);
  await panel('leases');
  await change(page+'.querySelector("header input[type=month]")',previous);
  await open('Agregar Luz');
  assert.equal(await browser.evaluate(field('amount')+'.value'),'');
  await fill('amount','36,17');
  assert.ok((await visibleFields()).includes('settledExternally'));
  const settled=field('settledExternally');
  assert.equal(await browser.evaluate(settled+'.checked'),false);
  await browser.evaluate(settled+'.click()');
  await render();
  for (const key of ['joint','estimated','last']) assert.ok(await browser.evaluate(field(key)+'.disabled'));
  await save();
  assert.match(await browser.evaluate(button('Editar Luz')+'.innerText'),/Pagado al proveedor/);
  assert.doesNotMatch(await browser.evaluate(page+'.textContent'),/Pagar concepto|Reservar concepto|Ya lo pagué/);
  await open('Editar Luz');
  assert.equal(await browser.evaluate(settled+'.checked'),true);
  await click('Cancelar');
  assert.equal(await browser.evaluate('window.__writes.length'),1);
  await verifyWrites(book);
  assert.equal(book.payments.length,0);
  const history=financeSummary(book,previous);
  assert.equal(history.items.length,1);
  assert.equal(history.items[0].housing.settledExternally,true);
  assert.equal(history.items[0].status,'paid');
  assert.equal(history.items[0].remaining,'0.00');
  for (const key of ['assets','available','paid','committed','pending','projected']) {
    assert.equal(history.ARS[key],before[key],key);
  }
}
