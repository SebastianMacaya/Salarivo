import assert from 'node:assert/strict';
import { buenosAiresDate, financeSummary, financialPeriod } from '@salarivo/finance';
import { id } from './fixtures.mjs';

export async function dailyScenarios({ browser, visit, verifyWrites, click, input, change, submit, panel, layout, page, dialog, render, sample }) {
  const period = financialPeriod(buenosAiresDate());
  function book() {
    const data = sample();
    data.budgets = [];
    data.movements = [];
    data.balances[0].amount = '8704.55';
    return data;
  }
  const read = scope => browser.evaluate(scope + '.innerText');
  async function checkWidths(name) {
    for (const width of [360, 430, 768, 1366, 1920, 390]) {
      await browser.viewport(width, width < 768 ? 844 : 1000);
      await render();
      await layout(name, width, true);
    }
  }
  async function available(value) {
    await panel('summary');
    const hero = page + '.querySelector("[aria-label=\\"Mi dinero hoy\\"] summary strong")';
    assert.ok((await read(hero)).includes(value), 'Incorrect available amount, expected ' + value);
  }
  async function reserve(amount) {
    await click('Reservar');
    await input('label', 'Alquiler de prueba');
    await input('amount', amount);
    await input('account', id(61));
    await input('due', buenosAiresDate());
    if (amount === '950') await checkWidths('reserve');
    await submit('Reservar dinero');
  }

  await browser.viewport(390, 844);
  const everyday = book();
  await visit(everyday);
  await click('+ Gasto');
  assert.equal(await browser.evaluate('document.activeElement.name'), 'amount');
  await input('amount', '18,50');
  await input('category', id(63));
  await browser.viewport(390, 440);
  await render();
  await layout('expense-keyboard', 390, true);
  assert.ok(await browser.evaluate(dialog + '.querySelector("button[type=submit]").getBoundingClientRect().bottom <= innerHeight'));
  await submit();
  await browser.viewport(390, 844);
  await available('8.686,05');
  await click('+ Ingreso');
  await input('amount', '200,00');
  await input('incomeType', 'freelance');
  await checkWidths('income');
  await submit();
  await available('8.886,05');
  await click('+ Ingreso');
  await input('amount', '450');
  await input('incomeType', 'loan');
  await click('Por cobrar', dialog);
  await submit();
  await available('8.886,05');
  await verifyWrites(everyday);
  assert.equal(everyday.payments.length, 2);
  assert.equal(everyday.movements[0].categoryId, id(63));
  assert.equal(everyday.movements[1].incomeType, 'freelance');
  assert.equal(financeSummary(everyday, period).ARS.income, '200.00');

  const rentals = book();
  await visit(rentals);
  await reserve('950');
  await available('7.754,55');
  assert.equal(await browser.evaluate('window.__book.payments.length'), 0);
  await panel('commitments');
  await checkWidths('commitments');
  await click('Ya lo pagué');
  await input('amount0', '930');
  const preview = await read(dialog);
  assert.ok(preview.includes('7.774,55') && preview.includes('20,00 menos'));
  await checkWidths('payment');
  await submit('Registrar pago');
  assert.match(await read(page), /20,00 menos/);
  await available('7.774,55');
  await reserve('500');
  await panel('commitments');
  await click('Ya lo pagué');
  await input('total0', 'partial');
  await input('amount0', '200');
  assert.match(await read(dialog), /300,00/);
  await submit('Registrar pago');
  assert.match(await read(page), /300,00/);
  await available('7.274,55');
  await panel('commitments');
  await click('Ya lo pagué');
  await browser.evaluate(dialog + '.querySelector("[name=reflected]").click()');
  await render();
  assert.match(await read(dialog), /ya incluye esta operación/);
  await submit('Registrar pago');
  await available('7.574,55');
  await reserve('100');
  await available('7.474,55');
  await panel('commitments');
  await click('Editar reserva');
  await click('Liberar reserva', dialog);
  await submit('Liberar reserva');
  await available('7.574,55');
  await verifyWrites(rentals);
  assert.equal(rentals.movements[0].originalAmount, '950.00');
  assert.equal(rentals.payments.length, 3);
  assert.equal(rentals.payments[2].reflected, true);
  assert.equal(rentals.movements[2].released, true);
  assert.equal(financeSummary(rentals, period).ARS.reserved, '0.00');

  const card = book();
  card.movements.push({ id: id(71), kind: 'statement', cardId: id(60), label: 'Resumen de prueba',
    period, certainty: 'confirmed', currency: 'ARS', amount: '500.00', due: buenosAiresDate() });
  await visit(card);
  await available('8.204,55');
  await click('Reservar');
  await input('link', id(71));
  await submit('Reservar dinero');
  await available('8.204,55');
  await panel('commitments');
  assert.match(await read(page), /Pago cubierto/);
  await click('Editar reserva');
  await click('Liberar reserva', dialog);
  await submit('Liberar reserva');
  assert.match(await read(page), /Resumen de prueba/);
  await available('8.204,55');
  await verifyWrites(card);
  assert.equal(card.movements.length, 1);
  assert.equal(card.movements[0].released, true);
  assert.equal(card.payments.length, 0);

  const linked = book();
  await visit(linked);
  await reserve('320');
  await click('+ Gasto');
  await input('amount', '327,15');
  await click('Más detalles', dialog);
  await input('reservation', await browser.evaluate('window.__book.movements[0].id'));
  assert.match(await read(dialog), /7,15 más/);
  await submit('Registrar pago');
  await available('8.377,40');
  await verifyWrites(linked);
  assert.equal(linked.movements.length, 1);
  assert.equal(linked.movements[0].amount, '327.15');
  assert.equal(linked.payments[0].movementId, linked.movements[0].id);

  const categories = book();
  await visit(categories);
  await click('+ Gasto');
  await input('label', 'Compra sintética');
  await input('amount', '-1');
  await click('Guardar', dialog);
  assert.match(await read(dialog), /importe positivo/);
  assert.equal(await browser.evaluate('window.__writes.length'), 0);
  await input('amount', '1,27');
  await submit();
  await panel('movements');
  async function classify() {
    const chip = page + '.querySelector("article button[aria-label^=\\"Cambiar categoría\\"]")';
    await browser.waitFor(chip);
    await browser.evaluate(chip + '.click()');
    await browser.waitFor(dialog);
  }
  await classify();
  await change(dialog + '.querySelector("input[type=search]")', 'Ficción QA');
  await input('category', 'new');
  assert.equal(await browser.evaluate(dialog + '.querySelector("[name=newCategory]").value'), 'Ficción QA');
  await checkWidths('classify');
  await submit();
  assert.equal(await browser.evaluate('window.__book.rules.length'), 0);
  await classify();
  await input('category', 'none');
  await submit();
  assert.equal(await browser.evaluate('!!window.__book.movements[0].categoryId'), false);
  await classify();
  await change(dialog + '.querySelector("input[type=search]")', 'ficcion');
  const newId = await browser.evaluate('window.__book.categories.at(-1).id');
  await input('category', newId);
  await browser.evaluate(dialog + '.querySelector("[name=rule]").click()');
  await render();
  await submit();
  await verifyWrites(categories);
  assert.equal(categories.movements[0].categoryId, newId);
  assert.equal(categories.rules[0].categoryId, newId);

  const dollars = book();
  dollars.accounts.push({ id: id(90), currency: 'USD', label: 'Cuenta USD de prueba' });
  dollars.balances.push({ id: id(91), accountId: id(90), at: dollars.balances[0].at, amount: '100.00' });
  dollars.movements.push({ id: id(92), kind: 'statement', cardId: id(60), label: 'Resumen estimado',
    period, certainty: 'estimated', currency: 'USD', amount: '21.80', due: buenosAiresDate() });
  await visit(dollars);
  await panel('commitments');
  await click('Ya lo pagué');
  await input('total0', 'partial');
  await input('amount0', '9,25');
  await input('account', id(61));
  await input('debit', '73,11');
  await submit('Registrar pago');
  assert.match(await read(page), /USD 12,55/);
  await verifyWrites(dollars);
  const result = financeSummary(dollars, period);
  assert.equal(result.USD.available, '87.45');
  assert.equal(result.ARS.available, '8631.44');
  assert.equal(dollars.movements[0].certainty, 'estimated');
}
