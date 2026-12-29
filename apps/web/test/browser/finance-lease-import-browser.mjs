import assert from 'node:assert/strict';
import { id, syntheticPdf } from './fixtures.mjs';
import { installAttachments } from './finance-attachments-browser.mjs';

export async function leaseImportScenarios({ browser, sample, visit, panel, click, dialog, change, layout, render, verifyWrites }) {
  const book = sample();
  const { period } = book.movements[0];
  const lease = { id:id(224), label:'Depto de ejemplo', primary:true, currency:'ARS', status:'active', index:'manual',
    currentAmount:'55.20', basePeriod:period, estimated:true };
  book.leases.push(lease);
  book.movements.push({id:id(225),period,currency:'ARS', kind:'expense',amount:'55.20',certainty:'estimated',
    reserved:'54.00',label:'Alquiler',housing:{leaseId:lease.id,part:'rent',joint:true}});
  const original = 'Salarivo - synthetic test document';
  const statement = syntheticPdf().replace(original, 'Alquiler $ 61,83'.padEnd(original.length));
  const wait = text => browser.waitFor(dialog + '?.innerText.includes(' + JSON.stringify(text) + ')');
  const check = async name => {
    const selector = '[...' + dialog + '.querySelectorAll("label")].find(l=>l.textContent.includes(' +
      JSON.stringify(name) + '))?.querySelector("input[type=checkbox]")';
    await browser.waitFor(selector);
    await browser.evaluate(selector + '.click()');
    await render();
  };
  const choose = async type => {
    await browser.waitFor(dialog + '?.querySelector("input[type=file]")');
    await browser.evaluate('window.__proof.choose(' + JSON.stringify(type) + ')');
  };
  await browser.viewport(390,844);
  await visit(book);
  await browser.evaluate('(' + installAttachments.toString() + ')(' + JSON.stringify(id(1)) + ',' + JSON.stringify(statement) + ')');
  await panel('leases');
  await click('Subir liquidación');
  await choose('pdf');
  await wait('Confirmar liquidación');
  const text = () => browser.evaluate(dialog + '.innerText');
  assert.match(await text(), /55,20/);
  assert.match(await text(), /61,83/);
  assert.match(await text(), /6,63/);
  assert.match(await text(), /pág. 1/);
  assert.equal(await browser.evaluate('window.__proof.files.length'),0);
  await change(dialog + '.querySelector("section input[inputmode=decimal]")', '59,34');
  assert.match(await text(), /4,14/);
  await check('Actualizar reservas vigentes');
  await check('Revisé los datos');
  for (const width of [360,390,430,768,1366,1920]) {
    await browser.viewport(width,width<768?844:1000);
    await layout('lease-import',width,true);
  }
  await click('Confirmar liquidación',dialog);
  await browser.waitFor('window.__book.revision===1');
  assert.equal(await browser.evaluate('window.__proof.rows[0].kind'),'statement');
  assert.deepEqual(await browser.evaluate('window.__proof.rows[0].leaseIds'),[lease.id]);
  await browser.waitFor('!'+dialog);
  await click('Subir liquidación');
  await choose('pdf');
  await wait('Ya confirmaste esta liquidación');
  assert.equal(await browser.evaluate('window.__proof.files.length'),1);
  await browser.evaluate(dialog+'.querySelector("[aria-label=\\"Cerrar lectura\\"]").click()');
  await render();
  await click('Contrato');
  await click('Leer contrato');
  await choose('jpeg');
  await wait('Guardar adjunto y leer escaneo');
  assert.equal(await browser.evaluate('window.__proof.files.length'),1);
  await click('Guardar adjunto y leer escaneo',dialog);
  await wait('Documento en revisión privada');
  assert.equal(await browser.evaluate('window.__proof.rows[1].readText'),true);
  await browser.evaluate('window.__proof.ocr=' + JSON.stringify({
    sha256:'b'.repeat(64), partial:true, pages:['Alquiler inicial $54.35\nAjuste trimestral por IPC', 'Inicio 01/02/2028'],
  }));
  await browser.evaluate('Object.assign(window.__proof.rows[1],{status:"ready",textAvailable:true})');
  await click('Actualizar revisión',dialog);
  await wait('Revisar sugerencias');
  await click('Revisar sugerencias',dialog);
  await wait('Confirmar datos del contrato');
  assert.match(await text(),/pág. 2/);
  assert.match(await text(),/Solo se leyeron algunas páginas/);
  await check('Aplicar importe inicial');
  await check('Aplicar índice');
  await check('Aplicar meses entre aumentos');
  await change(dialog+'.querySelector("[name=initialAmount]")','53,33');
  await check('Revisé los datos');
  await click('Confirmar datos del contrato',dialog);
  await browser.waitFor('window.__book.revision===2');
  await verifyWrites(book);
  assert.equal(book.movements.length,2);
  assert.equal(book.movements[1].id,id(225));
  assert.equal(book.movements[1].amount,'59.34');
  assert.equal(book.movements[1].originalAmount,'55.20');
  assert.equal(book.movements[1].reserved,'59.34');
  assert.equal(book.payments.length,0);
  assert.equal(book.leases[0].initialAmount,'53.33');
  assert.equal(book.leases[0].currentAmount,'55.20');
  assert.equal(book.leases[0].index,'ipc');
  assert.equal(book.leases[0].frequency,3);
  assert.equal(book.leases[0].start,undefined);
  assert.match(book.leases[0].evidence,/pág. 1/);
  assert.deepEqual(await browser.evaluate('window.__proof.errors'),[]);
  assert.doesNotMatch(await browser.evaluate('[location.href, ...Object.values(localStorage), ...Object.values(sessionStorage),JSON.stringify(window.__proof.calls)].join()'),
    /nombre-sintetico|signed-upload|Alquiler inicial|Ajuste trimestral/);
}
