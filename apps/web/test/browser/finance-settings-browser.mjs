import assert from 'node:assert/strict';
import { buenosAiresDate, financialPeriod } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function settingsSmoke(browser) {
  const period = financialPeriod(buenosAiresDate(), { mode:'payday', businessDays:4, holidays:[], workdays:[], paydays:[] });
  const page = "document.querySelector('.finance-page')";
  const root = page + ".querySelector('[aria-label=\"Ajustes financieros\"]')";
  const render = () => browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const button = text => "[..." + root + ".querySelectorAll('button')].find(b=>b.textContent.includes(" + JSON.stringify(text) + "))";
  const click = async text => {
    await browser.waitFor(button(text) + ' && !' + button(text) + '.disabled');
    await browser.evaluate(button(text) + '.click()');
    await render();
  };
  const input = async (selector, value) => {
    await browser.evaluate(`(() => {
      const el = ${root}.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
    })()`);
    await render();
  };
  await browser.evaluate(`(() => {
    const el = ${page}.querySelector('nav select');
    el.value = 'settings';
    el.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await browser.waitFor(root);
  await browser.evaluate(`${root}.querySelectorAll('details').forEach(d=>d.open=true)`);
  const initial = {format:'salarivo-finance-v1',changes:{
    accounts:[{id:id(131),label:'Cuenta de prueba',currency:'ARS'}],
    movements:[{id:id(132),label:'Servicio QA',currency:'USD',amount:'12.03',period,kind:'expense',certainty:'confirmed'}],
  }};
  await browser.evaluate(`(() => {
    const el = ${root}.querySelector('input[type=file]');
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(JSON.stringify(initial))}], 'sintetico.json'));
    el.files = dt.files;
    el.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await browser.waitFor(button('Confirmar carga inicial'));
  await click('Confirmar carga inicial');
  assert.equal(await browser.evaluate('window.__book.revision'),0);
  await browser.evaluate(button('Confirmar carga inicial') + ".form.querySelector('input[type=checkbox]').click()");
  await click('Confirmar carga inicial');
  await browser.waitFor('window.__book.accounts.length === 1');
  await input('details:nth-of-type(1) select','payday');
  await input('details:nth-of-type(1) input[type=number]','4');
  await click('Guardar calendario');
  await browser.waitFor('window.__book.settings[0]?.businessDays === 4');
  await input('input[name=buy]','11,25');
  await input('input[name=sell]','12,0003');
  await click('Guardar nueva cotización');
  await browser.waitFor("window.__book.rates[0]?.sell==='12.0003'");
  await input('details:nth-of-type(2) select:has(option[value=all])', 'all');
  await browser.waitFor(root + ".textContent.includes('Después de convertir')");
  await click('Nuevo escenario');
  await input('details:nth-of-type(3) input[name=label]','Base de prueba');
  await input('input[name=base]','185,00');
  await click('Agregar ajuste');
  await input('details:nth-of-type(3) div input[inputmode=decimal]:not([name])','10');
  await click('Guardar escenario');
  await browser.waitFor("window.__book.scenarios.length === 1 && " + root + ".textContent.includes('203,50')");
  await input('details:nth-of-type(3) select:has(option[value=new])','new');
  await click('Aplicar al período');
  await browser.waitFor("window.__book.movements.some(m=>m.certainty==='estimated' && m.amount==='203.50')");
  assert.ok(await browser.evaluate('document.documentElement.scrollWidth - innerWidth <= 1'), 'Settings overflow');
}
