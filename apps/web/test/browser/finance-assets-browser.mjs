import assert from 'node:assert/strict';
import { addMonths, financeSummary } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function assetScenarios({ browser, visit, verifyWrites, click, input, submit, panel, layout, page, dialog, render, sample }) {
  const book = sample();
  const { period } = book.movements[0];
  const summary = async () => financeSummary(await browser.evaluate('window.__book'), period);
  const text = scope => browser.evaluate(scope + '.innerText');
  await browser.viewport(360, 750);
  await visit(book);
  await panel('accounts');
  await click('Agregar cuenta');
  await input('label', 'Billetera QA');
  await input('type', 'wallet');
  await input('amount', '300.000');
  await layout('wallet', 360, true);
  await submit();
  let state = await summary();
  assert.equal(state.ARS.assets, '308704.55');
  assert.equal(state.ARS.income, '0.00');

  await click('Ajustar saldo');
  await input('amount', '8.604,55');
  assert.match(await text(dialog), /-100,00/);
  await layout('balance-adjustment', 360, true);
  await submit();
  assert.equal(await browser.evaluate('window.__book.balances.at(-1).treatment'), 'correction');
  assert.equal(await browser.evaluate('window.__book.payments.length'), 0);

  await click('Ajustar saldo');
  await input('amount', '8704,55');
  await input('treatment', 'income');
  await input('label', 'Depósito QA');
  await submit();
  state = await summary();
  assert.equal(state.ARS.income, '100.00');
  assert.equal(state.accounts[0].amount, '8704.55');

  await click('Ajustar saldo');
  await input('amount', '8617,16');
  await click('Revisar coincidencia', dialog);
  assert.match(await text(dialog), /El movimiento quedará saldado/);
  await layout('balance-link', 360, true);
  await submit();
  state = await summary();
  assert.equal(state.items[0].status, 'paid');
  assert.equal(state.accounts[0].amount, '8617.16');
  assert.equal(await browser.evaluate('window.__book.payments.at(-1).reflected'), true);

  await click('Ajustar saldo');
  await input('amount', '8597,16');
  await input('treatment', 'review');
  await submit();
  await click('Revisar diferencia de saldo (1)');
  await input('treatment', 'expense');
  await submit();
  assert.equal(await browser.evaluate('window.__book.balances.length'), 6);
  assert.equal((await summary()).ARS.paid, '107.39');

  await browser.viewport(390, 844);
  await click('Transferir');
  await input('amount', '100');
  await layout('own-transfer', 390, true);
  await submit();
  state = await summary();
  assert.deepEqual(state.accounts.map(a => a.amount), ['8497.16', '300100.00']);
  assert.equal(state.ARS.income, '100.00');
  assert.equal(state.ARS.paid, '107.39');
  const available = state.ARS.available;

  await click('Agregar inversión');
  await input('label', 'Plazo QA');
  await input('amount', '1200');
  await input('capital', '1000');
  await input('liquidity', 'locked');
  await input('maturity', addMonths(period, 1) + '-18');
  await layout('investment-locked', 390, true);
  await submit();
  state = await summary();
  assert.equal(state.ARS.assets, '309797.16');
  assert.equal(state.ARS.available, available);
  assert.equal(state.accounts[2].included, false);
  assert.equal(state.accounts[2].gain, '200.00');
  await click('Transferir');
  await input('to', state.accounts[2].id);
  await input('amount', '100');
  await submit();
  state = await summary();
  assert.equal(state.ARS.assets, '309797.16');
  assert.equal(state.accounts[2].amount, '1300.00');
  assert.equal(state.accounts[2].capital, '1100.00');
  assert.equal(state.ARS.paid, '107.39');
  await click('Actualizar inversión');
  await input('amount', '1465');
  await submit();
  assert.equal((await summary()).ARS.income, '100.00');

  await click('Agregar cuenta');
  await input('label', 'Dólares QA');
  await input('currency', 'USD');
  await input('amount', '10');
  await submit();
  await click('Transferir');
  await input('to', (await summary()).accounts[3].id);
  await input('amount', '1263,45');
  await input('mode', 'rate');
  await input('rate', '1263,45');
  await click('Fecha y comisión', dialog);
  await input('fee', '2,10');
  assert.match(await text(dialog), /USD 1,00/);
  await layout('currency-transfer', 390, true);
  await submit();
  state = await summary();
  assert.equal(state.USD.assets, '11.00');
  assert.equal(state.ARS.fees, '2.10');
  assert.equal(state.accounts[0].amount, '7131.61');
  await layout('multiple-accounts', 390, true);
  await click('Ver movimientos');
  assert.match(await text(page), /Transferencia/);
  await panel('accounts');
  const investment = '[...' + page + '.querySelectorAll("article")].find(el => el.textContent.includes("Plazo QA"))';
  await click('Más opciones', investment);
  await click('Editar inversión', investment);
  await input('liquidity', 'immediate');
  await input('withdrawable', '465');
  assert.equal(await browser.evaluate(dialog + '.querySelector("[name=include]").checked'), false);
  await browser.evaluate(dialog + '.querySelector("[name=include]").click()');
  await render();
  await submit();
  assert.equal((await summary()).accounts[2].liquid, '465.00');
  await click('Retirar a otra cuenta', investment);
  await input('amount', '500');
  await input('capital', '450');
  await submit();
  const withdrawn = await summary();
  assert.equal(withdrawn.accounts[2].amount, '965.00');
  assert.equal(withdrawn.accounts[2].capital, '650.00');
  assert.equal(withdrawn.ARS.realized, '50.00');
  assert.equal(withdrawn.ARS.income, state.ARS.income);
  assert.equal(withdrawn.ARS.assets, state.ARS.assets);
  await verifyWrites(book);

  const edge = sample();
  edge.accounts[0].label = 'Cuenta sintética ' + 'X'.repeat(100);
  edge.balances[0].amount = '-9876543210123456.78';
  await browser.viewport(360, 640);
  await visit(edge);
  await panel('accounts');
  await click('Más opciones');
  await layout('account-large-negative', 360, true);
  await click('Ajustar saldo');
  await browser.viewport(360, 400);
  await input('amount', '-9876543210123456,77');
  await layout('balance-short', 360, true);
  assert.match(await text(dialog), /ARS 0,01/);
  await click('Cancelar', dialog);
  await browser.viewport(360, 640);
  await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Ocultar importes\\"]")].find(b=>b.getClientRects().length).click()');
  await render();
  assert.doesNotMatch(await browser.evaluate(page + '.outerHTML'), /987654|9\.876|Cuenta sintética/);
  await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Mostrar importes\\"]")].find(b=>b.getClientRects().length).click()');
  await render();

  const debts = sample();
  debts.movements.push({
    id: id(94), label: 'Resumen QA', currency: 'ARS', kind: 'statement', cardId: id(60), period,
    amount: '654.32', certainty: 'confirmed', due: period + '-10', reserved: '100.00',
  }, {
    id: id(95), label: 'Compra QA', currency: 'ARS', kind: 'purchase', cardId: id(60), period,
    amount: '654.32', certainty: 'confirmed',
  }, {
    id: id(96), label: 'Consumo nuevo QA', currency: 'ARS', kind: 'purchase', cardId: id(60), period,
    amount: '13.56', certainty: 'confirmed', unbilled: true,
  }, {
    id: id(97), label: 'Cuota QA', currency: 'ARS', kind: 'loan', loanId: id(66), period,
    amount: null, certainty: 'unknown', installment: 3, total: 8, reference: '45.67',
  });
  await visit(debts);
  for (const width of [360, 390, 430, 768, 1366, 1920]) {
    await browser.viewport(width, width < 768 ? 844 : 1000);
    await panel('cards');
    await render();
    await layout('card-with-balance', width, true);
    assert.match(await text(page), /654,32/);
    assert.match(await text(page), /13,56/);
    await panel('loans');
    await layout('loan-estimated', width, true);
    assert.match(await text(page), /45,67/);
  }
  await browser.viewport(390, 844);
  await panel('cards');
  await click('Registrar pago');
  await submit('Registrar pago');
  state = await summary();
  assert.equal(state.accounts[0].amount, '8050.23');
  assert.equal(state.items.find(m => m.id === id(94)).reservedRemaining, '0.00');
  assert.equal(state.items.find(m => m.id === id(95)).status, 'included');
  await verifyWrites(debts);
}
