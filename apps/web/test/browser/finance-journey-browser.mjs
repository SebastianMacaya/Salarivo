import assert from 'node:assert/strict';
import { buenosAiresDate, financeSummary, financialPeriod } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function journeyChecks({ browser, visit, verifyWrites, click, change, panel, layout, page, render, sample }) {
  const data = sample();
  const date = buenosAiresDate(), period = financialPeriod(date);
  const movement = { currency: 'ARS', certainty: 'confirmed', period, date, amount: '64.17' };
  data.accounts.push({ id: id(811), label: 'Caja de destino QA', currency: 'ARS' });
  data.balances.push({ id: id(812), accountId: id(811), amount: '321.18', at: data.balances[0].at });
  data.movements = [
    { ...movement, kind: 'expense', id: id(813), label: 'Egreso sintético' },
    { ...movement, kind: 'income', id: id(814), label: 'Abono sintético' },
  ];
  data.payments = [
    { id: id(815), accountId: id(61), movementId: id(813), amount: movement.amount, at: new Date(Date.now() - 120000).toISOString() },
    { id: id(816), accountId: id(811), movementId: id(814), amount: movement.amount, at: new Date(Date.now() - 60000).toISOString() },
  ];
  const before = financeSummary(data, period).ARS;
  await browser.viewport(390, 844);
  await visit(data);
  await panel('movements');
  await change(page + '.querySelector("[aria-label=\\"Buscar movimiento\\"]")', 'Egreso sintético');
  await click('Detalle y pagos');
  await click('Ver recorrido del dinero');
  const scope = '[...' + page + '.querySelectorAll("summary")].find(el => el.textContent.trim()==="Ver recorrido del dinero" && el.getClientRects().length).parentElement';
  const journey = label => click(label, scope);
  await browser.waitFor(scope + '.textContent.includes("¿Estos movimientos corresponden")');
  await journey('Revisar');
  await journey('Convertir ambos en una transferencia');
  await browser.waitFor(scope + '.innerText.includes("Confirmar conversión a transferencia")');
  assert.equal(await browser.evaluate('window.__writes.length'), 0);
  await journey('Cancelar conversión');
  await journey('Posponer');
  await browser.waitFor(scope + '.innerText.includes("Sugerencia pospuesta")');
  await journey('Rechazar');
  assert.equal(await browser.evaluate('window.__book.relations[0].status'), 'rejected');
  await journey('Marcar para revisión');
  await journey('Quitar de revisión');
  await journey('Agregar una relación');
  const search = scope + '.querySelector("input[type=search]")';
  await change(search, 'Abono sintético');
  const option = scope + '.querySelector("button[aria-pressed]")';
  await browser.waitFor(option);
  await browser.evaluate(option + '.click()');
  await journey('Confirmar vínculo');
  await browser.waitFor(scope + '.textContent.includes("Operaciones relacionadas · 2")');
  await journey('Cerrar búsqueda');
  await browser.evaluate(scope + '.querySelector("ol summary").click()');
  await browser.waitFor(scope + '.innerText.includes("Quitar vínculo")');
  for (const width of [360,430,768,1366,1920,390]) {
    await browser.viewport(width, width < 768 ? 844 : 1000);
    await render();
    await layout('journey', width, true);
  }
  await journey('Quitar vínculo');
  await browser.waitFor(scope + '.innerText.includes("Operación sin otros vínculos")');
  assert.doesNotMatch(await browser.evaluate(scope + '.innerText'), /Sugerencia pospuesta|¿Estos movimientos corresponden/);
  await verifyWrites(data);
  assert.deepEqual(data.relations.map(r => r.status), ['removed', 'removed']);
  assert.deepEqual(financeSummary(data, period).ARS, before);
}
