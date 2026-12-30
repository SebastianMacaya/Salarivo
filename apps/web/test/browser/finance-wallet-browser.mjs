import assert from 'node:assert/strict';
import { financeSummary } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function walletChecks({browser,visit,verifyWrites,click,input,change,submit,panel,layout,page,dialog,render,sample}) {
  const book = sample();
  const period = book.movements[0].period;
  Object.assign(book.accounts[0],{label:'Cuenta principal QA',bank:'Santander',institutionId:'santander',type:'bank',last4:'8946'});
  Object.assign(book.cards[0],{institutionId:'santander',network:'visa'});
  Object.assign(book.loans[0],{institutionId:'santander'});
  book.balances[0].amount='7265318.90';
  book.accounts.push({id:id(601),label:'Ahorros QA',currency:'USD',institutionId:'santander',type:'bank'},
    {id:id(602),label:'Caja sin valor QA',currency:'ARS',institutionId:'belo',type:'wallet'},
    {id:id(603),label:'Efectivo QA',currency:'ARS',institutionId:'efectivo',type:'cash'});
  book.balances.push({id:id(604),accountId:id(601),amount:'32.17',at:book.balances[0].at},
    {id:id(605),accountId:id(603),amount:'-120.00',at:book.balances[0].at});
  const current = () => browser.evaluate('window.__book');
  const text = el => browser.evaluate(el+'.innerText');
  const trigger = async expr => {await browser.waitFor(expr);await browser.evaluate(expr+'.click()');await render();};
  const find = (scope,query) => scope+'.querySelector('+JSON.stringify(query)+')';
  const get = selector => find(dialog,selector);
  const account = name=>'[...'+page+'.querySelectorAll("article")].find(a=>a.innerText.includes('+JSON.stringify(name)+'))';
  async function shots(name) {
    for(const width of [360,390,430,768,1366,1920]){
      await browser.viewport(width,width<768?844:1000);
      await render();
      await layout('wallet-'+name,width,true);
      if(name==='expense'||name==='income') {
        const clipped = await browser.evaluate('[...'+dialog+'.querySelectorAll("button[aria-pressed]")].some(b=>b.getClientRects().length && b.scrollHeight>b.clientHeight+1)');
        assert.equal(clipped,false,'Clipped payment method at '+width);
      }
    }
  }
  const theme = value=>browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]});
  await theme('light');
  await visit(book);
  await panel('accounts');
  await click('Agregar cuenta');
  await shots('issuer');
  await change(get('input[aria-label="Buscar entidad"]'),'MP');
  await browser.viewport(390,844);
  await render();
  const mp = '[...'+dialog+'.querySelectorAll("button")].find(el=>el.innerText.trim()==="Mercado Pago")';
  await browser.evaluate(mp+'.scrollIntoView({block:"center"})');
  const point = await browser.evaluate('(()=>{const box='+mp+'.getBoundingClientRect(); return {x:box.x+box.width/2,y:box.y+box.height/2}})()');
  await browser.command('Emulation.setTouchEmulationEnabled',{enabled:true});
  await browser.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await browser.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await browser.waitFor(get('[name=type]')+'.value==="wallet"');
  await browser.command('Emulation.setTouchEmulationEnabled',{enabled:false});
  assert.equal(await browser.evaluate(get('[name=type]')+'.value'),'wallet');
  await input('label','Billetera QA');
  await input('amount','65700,50');
  await click('Personalizar apariencia',dialog);
  await click('Violeta',dialog);
  await browser.evaluate(get('input[type=color]')+'.scrollIntoView({block:"center"})');
  await shots('colors');
  await click('Restaurar apariencia del banco',dialog);
  await click('Fecha del saldo y más detalles',dialog);
  await trigger(get('[name=expenseAccountId]'));
  await trigger(get('[name=incomeAccountId]'));
  await submit();
  const created = (await current()).accounts.at(-1);
  assert.equal(created.institutionId,'mercado-pago');
  assert.equal(created.appearance,undefined);
  await shots('accounts');
  const original = await current();
  const before = financeSummary(original,period);
  assert.equal(before.ARS.income,'0.00');
  await click('Más opciones',account('Billetera QA'));
  await click('Editar cuenta',account('Billetera QA'));
  await click('Personalizar apariencia',dialog);
  await click('Azul',dialog);
  await shots('edit');
  await submit();
  assert.equal((await current()).accounts.at(-1).appearance.primary,undefined);
  assert.equal((await current()).accounts.at(-1).appearance.style,'blue');
  await trigger(find(page,'button[aria-label="Bajar cuenta"]'));
  await browser.waitFor('window.__book.accounts[0].order===1');
  await trigger(find(page,'button[aria-label="Favorita"]'));
  await browser.waitFor('window.__book.accounts.some(a=>a.favorite)');
  await click('Compacta');
  await browser.waitFor('window.__book.settings[0].accountView==="compact"');
  await trigger(find(page,'input[type=checkbox]'));
  await browser.waitFor('window.__book.settings[0].hideLast4');
  assert.doesNotMatch(await text(page),/8946/);
  await shots('compact');
  await click('Vista de tarjetas');
  await click('Por entidad');
  await trigger('[...'+page+'.querySelectorAll("summary")].find(a=>a.textContent.includes("Santander"))');
  assert.match(await text(page),/Plástico QA/);
  await shots('bank');
  await click('Todas');
  await click('Ocultar del inicio');
  await browser.waitFor('window.__book.accounts.some(a=>a.hidden)');
  const after = await current();
  assert.deepEqual(after.balances,original.balances);
  assert.deepEqual(after.movements,original.movements);
  assert.deepEqual(financeSummary(after,period).ARS,before.ARS);
  await verifyWrites(book);
  await visit(after);
  await shots('home');
  await browser.evaluate(find(page,'select[aria-label="Indicador de dinero"]')+'.scrollIntoView({block:"start"})');
  await layout('wallet-distribution',1920,true);
  assert.ok(!(await text(page)).includes(after.accounts.find(a=>a.hidden).label));
  for (const action of ['+ Gasto','+ Ingreso']) {
    await click(action);
    assert.equal(await browser.evaluate(get('[name=account]')+'.value'),created.id);
    await trigger(get('button[aria-expanded][aria-label*=" · "]'));
    await shots(action==='+ Gasto'?'expense':'income');
    if(action==='+ Gasto') {
      await trigger('[...'+dialog+'.querySelectorAll("button")].find(b=>b.innerText.includes("Plástico QA"))');
      assert.equal(await browser.evaluate(get('[name=card]')+'.value'),book.cards[0].id);
      assert.equal(await browser.evaluate(get('[name=account]')),null);
    }
    if(action==='+ Ingreso') {
      await trigger('[...'+dialog+'.querySelectorAll("button")].find(b=>b.innerText.includes("Ahorros QA"))');
      assert.equal(await browser.evaluate(get('[name=account]')+'.value'),id(601));
      assert.equal(await browser.evaluate(get('[name=currency]')+'.value'),'USD');
    }
    await click('Cancelar',dialog);
  }
  await panel('accounts');
  await click('Agregar gasto',account('Cuenta principal QA'));
  assert.equal(await browser.evaluate(get('[name=account]')+'.value'),id(61));
  await click('Cancelar',dialog);
  await click('Transferir');
  await input('to',created.id);
  await input('amount','400');
  await browser.evaluate(get('[role=status]')+'.scrollIntoView({block:"center"})');
  assert.match(await text(dialog),/7\.264\.918,90/);
  assert.match(await text(dialog),/66\.100,50/);
  await shots('transfer');
  await click('⇅ Intercambiar cuentas',dialog);
  assert.equal(await browser.evaluate(get('[name=from]')+'.value'),created.id);
  assert.equal(await browser.evaluate(get('[name=to]')+'.value'),id(61));
  await click('Cancelar',dialog);
  await click('Ajustar saldo');
  await shots('adjust');
  await click('Cancelar',dialog);
  await click('Más opciones',account('Cuenta principal QA'));
  await click('Reservar dinero',account('Cuenta principal QA'));
  await shots('reserve');
  await click('Cancelar',dialog);
  await theme('dark');
  await browser.evaluate('window.scrollTo(0,0)');
  await shots('dark');
  await trigger('document.querySelector("button[aria-label=\'Ocultar importes\']")');
  assert.doesNotMatch(await browser.evaluate(page+'.outerHTML'),/7\.265\.318|65\.700|8946|Cuenta principal QA/);
  await shots('private');

  // Carry the user's colour choice across screens. Test only in the isolated
  // book and replay every write through the server validator.
  const routed = structuredClone(after);
  routed.cards.push({id:id(606),label:'Débito sintético QA',kind:'debit',accountId:id(61),
    institutionId:'santander',network:'mastercard',last4:'7123'});
  await visit(routed);
  await browser.viewport(390,844);
  await panel('accounts');
  await click('Transferir');
  await input('to',created.id);
  await input('amount','400');
  await input('reference','Recorrido QA');
  await click('Fecha y comisión',dialog);
  await input('fee','1,25');
  assert.match(await text(dialog),/7\.264\.917,65/);
  assert.match(await text(dialog),/66\.100,50/);
  await submit();
  await panel('movements');
  const route = find(page,'[role="img"][aria-label="Cuenta principal QA → Billetera QA"]');
  await browser.waitFor(route);
  assert.equal(await browser.evaluate(route+'.querySelectorAll("img").length'),2);
  assert.equal(await browser.evaluate('[...'+route+'.querySelectorAll("span")].some(e=>e.style.borderColor==="rgb(21, 79, 187)")'),true);
  await click('Detalle de transferencia');
  await browser.waitFor(page+'.innerText.includes("Recorrido QA")');
  assert.match(await text(page),/Cambio en el dinero total/);
  assert.doesNotMatch(await text(page),/8946/);
  await click('Corregir transferencia');
  assert.equal(await browser.evaluate(get('[name=reference]')+'.value'),'Recorrido QA');
  await input('to',id(603));
  await input('amount','415');
  assert.match(await text(dialog),/7\.264\.902,65/);
  assert.match(await text(dialog),/65\.700,50/);
  assert.match(await text(dialog),/295,00/);
  await layout('wallet-transfer-correction',390,true);
  await submit('Confirmar corrección');
  const corrected = await current();
  assert.equal(corrected.transfers.length,2);
  assert.equal(corrected.transfers[0].reversed,true);
  assert.equal(corrected.transfers[1].at,corrected.transfers[0].at);
  assert.equal(corrected.relations.at(-1).relatedId,corrected.transfers[1].id);
  const summary = financeSummary(corrected,period);
  assert.equal(summary.ARS.fees,'1.25');
  assert.equal(summary.ARS.income,'0.00');
  assert.equal(summary.accounts.find(a=>a.id===id(603)).amount,'295.00');
  await click('+ Gasto');
  await input('label','Colación privada QA');
  await input('amount','54,32');
  await trigger(get('button[aria-expanded][aria-label*=" · "]'));
  await trigger('[...'+dialog+'.querySelectorAll("button")].find(b=>b.innerText.includes("Débito sintético QA"))');
  assert.equal(await browser.evaluate(get('[name=account]')+'.value'),id(61));
  assert.equal(await browser.evaluate(get('[name=instrumentId]')+'.value'),id(606));
  await submit();
  const withDebit = await current();
  assert.equal(withDebit.payments.at(-1).instrumentId,id(606));
  assert.equal(financeSummary(withDebit,period).accounts.find(a=>a.id===id(61)).amount,'7264848.33');
  await click('Detalle y pagos',account('Colación privada QA'));
  await browser.waitFor(page+'.innerText.includes("Débito sintético QA")');
  assert.doesNotMatch(await text(page),/7123/);
  await shots('route-debit');
  await trigger('document.querySelector("button[aria-label=\'Ocultar importes\']")');
  assert.doesNotMatch(await browser.evaluate(page+'.outerHTML'),/Recorrido QA|Colación privada QA|Débito sintético QA|Cuenta principal QA|Billetera QA|54,32|7123/);
  await verifyWrites(routed);
}
