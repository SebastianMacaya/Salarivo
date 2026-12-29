import assert from 'node:assert/strict';
import { buenosAiresDate, emptyFinance, financialPeriod } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function overviewScenarios({ browser, visit, verifyWrites, click, input, submit, panel, layout, page, dialog, render, sample }) {
  const period = financialPeriod(buenosAiresDate());
  const hero = page + '.querySelector("[aria-label=\\"Mi dinero hoy\\"]")';
  const text = (scope=page) => browser.evaluate(scope + '.innerText');
  await browser.viewport(390, 844);
  const data = sample();
  data.movements.push(...Array.from({length:5}, (_,i) => ({
    id:id(100+i),label:'Consumo sintético ' + i,kind:'purchase',certainty:'confirmed',
    amount:'12.55',date:buenosAiresDate(),cardId:id(60),currency:'ARS',period,
  })));
  await visit(data);
  await click('5 movimientos sin clasificar →');
  await layout('inbox',390,true);
  await click('Omitir');
  await click('Anterior');
  assert.match(await text(), /Consumo sintético 0/);
  for (let n=1; n<=5; n++) {
    await click('Cine QA');
    await browser.waitFor('window.__book.revision === ' + n);
    await render();
  }
  assert.match(await text(), /Fin de la revisión/);
  assert.equal(await browser.evaluate('window.__book.rules.length'),0);
  await panel('analysis');
  await browser.evaluate('[...'+page+'.querySelectorAll("button")].find(el=>el.innerText.includes("Cine QA")).click()');
  await render();
  await browser.waitFor(page+'.querySelector("nav select").value === "movements"');
  assert.match(await text(), /6 movimientos/);
  await verifyWrites(data);
  assert.ok(data.movements.every(m => m.categoryId === id(63)));

  const fresh = sample();
  await visit(fresh);
  const before = await text(hero);
  await click('+ Gasto');
  await input('amount','3,25');
  await submit();
  assert.notEqual(await text(hero),before);
  await click('Deshacer');
  await browser.waitFor('window.__book.revision === 2');
  await render();
  assert.equal(await text(hero),before);
  await verifyWrites(fresh);
  assert.equal(fresh.movements.at(-1).cancelled,true);
  assert.equal(fresh.payments.at(-1).reversed,true);
  await click('+ Gasto');
  await input('amount','0');
  await click('Guardar',dialog);
  await browser.waitFor(dialog+'.querySelector("[role=alert]")');
  await layout('error',390,true);
  await click('Cancelar',dialog);

  const multiple = sample();
  multiple.balances[0].amount='-123456789012.33';
  multiple.accounts.push({id:id(110),currency:'USD',label:'Cuenta extranjera QA'});
  multiple.balances.push({...multiple.balances[0], id:id(111),accountId:id(110),amount:'703.33'});
  multiple.movements.push({id:id(112),currency:'ARS',certainty:'unknown',label:'Importe incierto',amount:null,kind:'expense',period});
  multiple.movements.push({id:id(113),currency:'ARS',certainty:'estimated',label:'Ingreso futuro',amount:'999.00',kind:'income',period});
  for (const width of [360,390,430,768,1366,1920]) {
    await browser.viewport(width,width<768?844:1000);
    await visit(emptyFinance());
    await layout('empty',width,true);
    await visit(multiple);
    assert.match(await text(hero), /estimado/);
    assert.doesNotMatch(await text(hero), /999,00/);
    assert.match(await text(hero), /123\.456\.789/);
    await layout('large',width,true);
    await browser.evaluate(hero+'.querySelector("summary").click()');
    await render();
    assert.match(await text(hero), /Importe incierto/);
    await layout('explanation',width,true);
    await click('USD',hero);
    assert.match(await text(hero), /703,33/);
    assert.doesNotMatch(await text(hero), /123\.456\.789/);
    await browser.evaluate(page + '.querySelector("nav button[aria-label=Movimientos]").click()');
    await render();
    assert.match(await text(), /Importe desconocido/);
    await click('Sin clasificar ▾');
    await layout('classify',width,true);
    await click('Cancelar',dialog);
    assert.equal(await browser.evaluate('window.__writes.length'),0);
  }
}
