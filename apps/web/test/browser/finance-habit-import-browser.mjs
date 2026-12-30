import assert from 'node:assert/strict';
import { buenosAiresDate, financeSummary, financialPeriod, habitReport, habitRange } from '@salarivo/finance';

export async function habitImportScenarios({browser,visit,verifyWrites,click,panel,layout,page,render,change,sample,submit,input}) {
  const book = sample();
  const date = buenosAiresDate();
  const period=financialPeriod(date);
  const initial=financeSummary(book,period).ARS;
  const selector = name => page + '.querySelector("[name='+name+']")';
  const form = page + '.querySelector("[aria-label=\\"Importación de seguimiento\\"]")';
  const list = [date+' 00:00:00 43,06',date+' 00:00:01 43,06',date+' 00:00:02 34,03'].join('\n');
  const inspect = async first => {
    await panel('habitImport');
    if (first) {
      await change(selector('trackingLabel'),'Hábito de prueba');
      await change(selector('asOf'),date);
      await change(selector('income'),'320,40');
    }
    await change(selector('wallet'),'Billetera de ejemplo');
    await browser.evaluate('Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call('+selector('lines')+','+JSON.stringify(list)+')');
    await click('Revisar transferencias',form);
    await browser.waitFor(form+'.innerText.includes("Nuevas")');
  };
  await browser.viewport(390,844);
  await visit(book);
  await inspect(true);
  await layout('habit-preview',390,true);
  assert.match(await browser.evaluate(form+'.innerText'),/Nuevas · 3/);
  await click('Confirmar carga privada',form);
  await browser.waitFor('window.__book.revision===1');
  await render();
  await panel('summary');
  assert.match(await browser.evaluate(page+'.innerText'),/120,15/);
  assert.match(await browser.evaluate(page+'.innerText'),/Pérdida real pendiente/);
  await browser.evaluate(page + '.querySelector("[aria-label=\\"Gastos que quiero controlar\\"]").scrollIntoView()');
  await render();
  await layout('habit-dashboard',390,true);
  await click('Detalle por día e importe');
  assert.match(await browser.evaluate(page+'.innerText'),/40,05/);
  await inspect(false);
  assert.match(await browser.evaluate(form+'.innerText'),/Sin operaciones nuevas/);
  assert.equal(await browser.evaluate('window.__writes.length'),1);
  await panel('movements');
  await click('Seguimiento personal');
  await click('Podría haber evitado este gasto');
  await browser.waitFor('window.__book.revision===2');
  await render();
  await click('Quitar de evitables');
  await browser.waitFor('window.__book.revision===3');
  await render();
  await browser.evaluate(page+'.querySelector("article input[type=checkbox]").click()');
  await render();
  await click('Marcar selección');
  await input('choice','watch');
  await submit('Guardar marca');
  assert.equal(await browser.evaluate('window.__book.movements[0].personalUse'),'watch');
  await verifyWrites(book);
  const {from,to}=habitRange(book,period,date,'period');
  const report=habitReport(book,book.habits[0],from,to);
  assert.equal(report.allocated,'120.15');
  assert.equal(report.lastIncomePercent,'37.50');
  assert.equal(report.loss,null);
  assert.equal(report.pending,3);
  assert.equal(book.habitEvents.length,3);
  assert.equal(book.movements.length,1);
  assert.equal(book.movements[0].categoryId,sample().movements[0].categoryId);
  const updated=financeSummary(book,period).ARS;
  assert.equal(updated.available,initial.available);
  assert.equal(updated.assets,initial.assets);
  assert.equal(updated.projected,initial.projected);
  assert.doesNotMatch(await browser.evaluate('[location.href,...Object.values(localStorage),...Object.values(sessionStorage)].join()'),/Billetera de ejemplo|Hábito de prueba|320[,.]40/);
  if (date.slice(-2) !== '01') {
    const split = structuredClone(book);
    split.settings = [{ id:crypto.randomUUID(),mode:'payday',paydays:[date],holidays:[],workdays:[],businessDays:3,carry:true }];
    split.habitEvents[0].date = date.slice(0,8)+'01';
    await visit(split);
    await render();
    const card = page+'.querySelector("[aria-label=\\"Gastos que quiero controlar\\"]")';
    assert.match(await browser.evaluate(card+'.innerText'),/Mes calendario/);
    assert.match(await browser.evaluate(card+'.innerText'),/120,15/);
    assert.match(await browser.evaluate(card+'.innerText'),/77,09/);
    await click('Ver movimientos',card);
    await render();
    assert.equal(await browser.evaluate(selector('habitPreset')+'.value'),'calendar');
  }
}
