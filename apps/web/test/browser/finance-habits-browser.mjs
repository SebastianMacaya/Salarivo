import assert from 'node:assert/strict';
import { addMonths, buenosAiresDate, emptyFinance } from '@salarivo/finance';
import { id } from './fixtures.mjs';

function tracking(sample, settled) {
  const data = sample();
  const date = buenosAiresDate();
  const period = date.slice(0, 7);
  data.habits.push({
    id: id(71), label: 'Juego QA', currency: 'ARS', kind: 'gaming', noDeposits: true, repeatWarning: true,
    references: { asOf: date, rent: '640.00', housing: '160.00', loan: '80.00', goal: '800.00' },
    limits: [{ metric: 'allocated', window: 'month', value: '0.00', alerts: [101] }],
  }, { id: id(72), label: 'Salidas QA', currency: 'ARS', kind: 'general', categoryIds: [id(63)] });
  data.movements[0].date = date;
  data.movements.push({ id: id(73), kind: 'expense', date, period, currency: 'ARS', certainty: 'confirmed',
    label: 'Accesorio QA', amount: '31.11', avoidable: true, personalUse: 'avoid' },
  { id: id(74), kind: 'income', date, period, currency: 'ARS', certainty: 'confirmed', label: 'Ingreso QA', amount: '2000.00' });
  data.payments.push({ id: id(75), movementId: id(74), at: date + 'T03:00:00.000Z', amount: '2000.00', accountId: id(61) });
  data.payments.push({ id: id(76), movementId: id(64), at: date + 'T03:00:00.000Z', amount: '87.39', accountId: id(61) });
  const operation = { date, habitId: id(71), confirmed: true, unit: 'ARS', impact: 'none' };
  const wallet = { ...operation, kind: 'wallet', impact: 'pending', wallet: 'Billetera QA', accountId: id(61) };
  data.habitEvents.push(
    { ...wallet, id: id(81), value: '215.75' },
    { ...wallet, id: id(82), value: '104.25' },
    { ...wallet, id: id(83), date: addMonths(period, -1) + '-01', value: '71.35' },
  );
  if (settled) data.habitEvents.push(
    { ...operation, id: id(84), kind: 'deposit', value: '215.75', parentId: id(81) },
    { ...operation, id: id(85), kind: 'deposit', value: '104.25', parentId: id(82) },
    { ...operation, id: id(86), kind: 'settlement', value: '0.00', settlement: {
      from: date, to: date, opening: '25.00', deposits: '320.00', withdrawals: '71.00', closing: '64.00',
    } },
  );
  return data;
}

export async function habitScenarios({ browser, visit, click, panel, layout, change, page, render, sample }) {
  const read = () => browser.evaluate('[...' + page + '.querySelectorAll("section")].map(e => e.innerText).join()');
  const choose = (name, value) => change(page + '.querySelector("[name=' + name + ']")', value);
  async function widths(label) {
    for (const width of [360, 430, 768, 1366, 1920, 390]) {
      await browser.viewport(width, width < 768 ? 844 : 1000);
      await render();
      await layout(label, width, true);
    }
  }
  await browser.viewport(390, 844);
  await visit(emptyFinance());
  await panel('analysis');
  await click('Hábitos');
  assert.match(await browser.evaluate(page + '.innerText'), /Nuevo hábito/);
  assert.doesNotMatch(await read(), /Casino|ARS 0,00/);
  await layout('habits-empty', 390, true);

  await visit(tracking(sample, false));
  assert.match(await read(), /Gastos que quiero controlar/);
  assert.match(await read(), /Pérdida real pendiente de confirmar/);
  await click('Ver movimientos', page + '.querySelector("[aria-label=\\"Gastos que quiero controlar\\"]")');
  assert.match(await read(), /ARS 320,00/);
  assert.match(await read(), /2 por conciliar/);
  assert.match(await read(), /Pérdida real pendiente de confirmar/);
  assert.doesNotMatch(await read(), /ARS -320,00|habrías conservado/);
  await widths('habits-unsettled');

  await visit(tracking(sample, true));
  assert.match(await read(), /ARS -210,00/);
  await widths('habits-home');
  await panel('habits');
  assert.match(await read(), /ARS 118,50/);
  // One tracked expense remains unpaid. The two wallet transfers and their deposits are the same funds.
  assert.match(await read(), /habrías conservado aproximadamente ARS 297,39/);
  await widths('habits-expenses');
  await choose('habitCategory', id(63));
  assert.match(await read(), /ARS 87,39/);
  assert.doesNotMatch(await read(), /ARS -210,00/);
  await choose('habitCategory', '');
  await choose('habitMovement', id(73));
  assert.match(await read(), /ARS 31,11/);
  assert.doesNotMatch(await read(), /ARS 87,39/);
  await choose('habitId', id(72));
  assert.match(await read(), /ARS 87,39/);
  assert.doesNotMatch(await read(), /Confirmar resultado/);
  await choose('habitId', id(71));
  for (const expected of ['ARS 320,00', 'ARS -210,00', '16,00%', '4,80', '40,00%', 'ARS 248,65',
    'Superaste el límite en ARS 320,00', 'varios depósitos el mismo día']) assert.ok((await read()).includes(expected), expected);
  assert.ok(await browser.evaluate('(() => {const e = [...' + page + '.querySelectorAll("strong span")].find(el => el.textContent === "ARS -210,00");' +
    'const reference = document.createElement("span"); reference.style.color = getComputedStyle(document.documentElement).getPropertyValue("--danger");' +
    'return e && getComputedStyle(e).color === reference.style.color})()'));
  await widths('habits-result');
  await click('Pérdida');
  assert.match(await read(), /10,50%/);
  await change(page + '.querySelector("[aria-label=\\"Agrupar por\\"]")', 'days');
  await click('Ver movimientos');
  await browser.evaluate(page + '.querySelector("[name=pending]").click()');
  await render();
  assert.equal(await browser.evaluate(page + '.querySelectorAll("[aria-label^=\\"Seleccionar operación\\"]").length'), 2);
  assert.doesNotMatch(await read(), /Resultado conciliado/);
  await layout('habits-pending', 390, true);
  await choose('habitPreset', 'all');
  assert.match(await read(), /ARS 391,35/);
  await choose('habitPreset', 'custom');
  const dates = page + '.querySelectorAll("input[type=date]")';
  await change(dates + '[1]', '2001-01-01');
  assert.match(await browser.evaluate(page + '.innerText'), /Revisá las fechas/);
  await change(dates + '[0]', '2001-01-01');
  assert.match(await read(), /Sin operaciones/);
  await choose('habitPreset', 'today');
  assert.match(await read(), /ARS -210,00/);
  await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Ocultar importes\\"]")].find(b => b.getClientRects().length).click()');
  await render();
  const privateState = await browser.evaluate('[' + page + '.outerHTML,location.href,...Object.values(localStorage),...Object.values(sessionStorage)]');
  assert.doesNotMatch(JSON.stringify(privateState), /Juego QA|Billetera QA|320,00|210,00|16,00%|style="width:/);
  await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Mostrar importes\\"]")].find(b => b.getClientRects().length).click()');
  await render();
  assert.equal(await browser.evaluate('window.__writes.length'), 0);
}
