import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addMonths, emptyFinance, financialPeriod, buenosAiresDate } from '@salarivo/finance';
import { applyChanges, parseCommand } from '../../../api/src/finance-validation.ts';
import { openBrowser } from './cdp.mjs';
import { fixtureSource, id } from './fixtures.mjs';
import { importSmoke } from './finance-import-browser.mjs';
import { settingsSmoke } from './finance-settings-browser.mjs';

const base = process.env.SALARIVO_TEST_URL || 'http://localhost:3000';
const output = process.env.SALARIVO_TEST_OUTPUT || join(tmpdir(), 'salarivo-finance-qa');
const period = financialPeriod(buenosAiresDate());
const at = '2020-02-09T18:00:00.000Z';

function sample() {
  const data = emptyFinance();
  data.cards.push({ id: id(60), label: 'Plástico QA' });
  data.accounts.push({ id: id(61), label: 'Cuenta QA', currency: 'ARS' });
  data.balances.push({ id: id(62), accountId: id(61), amount: '8704.55', at });
  data.categories.push({ id: id(63), label: 'Cine QA' });
  data.movements.push({ period, currency: 'ARS', label: 'Entrada QA', kind: 'expense', amount: '87.39', categoryId: id(63),
    id: id(64), certainty: 'confirmed', due: buenosAiresDate() });
  data.budgets.push({ id: id(65), label: 'Tope QA', period, amount: '106.38', currency: 'ARS', categoryId: id(63) });
  data.loans.push({ id: id(66), label: 'Crédito QA', currency: 'ARS', type: 'uva', total: 8, paid: 2, principal: '323.37' });
  data.receipts.push({ documentId: id(67), currency: 'ARS', period, type: 'NORMAL', date: null, net: '834.07', gross: '1914.47' });
  return data;
}

// Keep all requests inside the isolated synthetic browser. Replay writes through
// the API's real validation rules before accepting a successful sequence.
function install(book, owner, failure) {
  const other = window.fetch;
  window.__book = book;
  window.__writes = [];
  window.__failure = failure;
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.pathname === '/api/v1/finance/telegram' && !init.body) return Response.json({ data: { status: 'disconnected' } });
    if (url.pathname !== '/api/v1/finance') return other(input, init);
    if (new Headers(init.headers).get('X-Finance-Owner') !== owner) throw new Error('Missing owner binding');
    if (window.__failure) return Response.json({ error: { code: 'QA', message: 'Error QA' } }, { status: 503 });
    if (init.method === 'POST') {
      const command = JSON.parse(init.body);
      window.__writes.push(command);
      if (window.__hold) await new Promise(resolve => { window.__release = resolve; });
      for (const [key, rows] of Object.entries(command.changes)) {
        for (const row of rows) {
          const index = book[key].findIndex(record => record.id === row.id);
          book[key][index < 0 ? book[key].length : index] = row;
        }
      }
      book.revision++;
    }
    return Response.json({ data: book }, { headers: { 'Cache-Control': 'no-store' } });
  };
}

const browser = await openBrowser();
const errors = [];
browser.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description || exceptionDetails.text));
let injection;
async function visit(book = sample(), failure = false) {
  if (injection) await browser.command('Page.removeScriptToEvaluateOnNewDocument', { identifier: injection });
  injection = (await browser.command('Page.addScriptToEvaluateOnNewDocument', {
    source: fixtureSource() + '(' + install.toString() + ')(' + JSON.stringify(book) + ',' + JSON.stringify(id(1)) + ',' + JSON.stringify(failure) + ');',
  })).identifier;
  await browser.navigate(new URL('/?section=finance', base).href);
  await browser.waitFor(failure ? 'document.querySelector(".message.error")' : 'document.querySelector(".finance-page nav select")', 30000);
}
async function verifyWrites(data) {
  const writes = await browser.evaluate('window.__writes');
  for (const payload of writes) {
    const command = parseCommand(payload);
    assert.equal(command.revision, data.revision);
    applyChanges(data, command.changes, new Date().toISOString());
    data.revision++;
  }
}
const page = 'document.querySelector(".finance-page")';
const dialog = 'document.querySelector("dialog[open].modal-layer")';
const render = () => browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
async function click(text, scope = page) {
  const button = '[...' + scope + '.querySelectorAll("button,summary")].find(el => el.getClientRects().length && el.textContent.trim() === ' + JSON.stringify(text) + ')';
  await browser.waitFor(button);
  await browser.evaluate(button + '.click()');
  await render();
}
async function change(selector, value) {
  await browser.waitFor(selector);
  await browser.evaluate(`(() => {
    const el = ${selector};
    const select = el.tagName === 'SELECT';
    Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }));
  })()`);
  await render();
}
const input = (name, value) => change(dialog + '.querySelector("[name=' + name + ']")', value);
const panel = async name => {
  await change(page + '.querySelector("nav select")', name);
  await browser.waitFor(page + '.querySelector("nav select").value === ' + JSON.stringify(name));
};
async function layout(label, width, capture = false) {
  const result = await browser.evaluate(`({
    overflow: document.documentElement.scrollWidth - innerWidth,
    dialog: [...document.querySelectorAll("dialog[open] .modal")].some(e => e.scrollWidth > e.clientWidth + 1),
    tiny: [...document.querySelectorAll(".finance-page input, .finance-page select,dialog[open] input,dialog[open] select")]
      .filter(e => e.getClientRects().length && e.type !== "checkbox" && parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.name),
    unhandled: window.__salarivoFixture.unhandled,
  })`);
  assert.ok(!result.dialog && result.overflow <= 1, label + ' overflow at ' + width + 'px ' + JSON.stringify(result));
  assert.deepEqual(result.tiny, []);
  assert.deepEqual(result.unhandled, []);
  if (capture) await browser.screenshot(join(output, label + '-' + width + '.png'));
}
async function submit(label = 'Guardar') {
  await click(label, dialog);
  await browser.waitFor('!' + dialog);
}
async function responsiveChecks() {
  for (const width of [360,390,430,768,1366,1920]) {
    await browser.viewport(width, width < 768 ? 844 : 1000);
    await visit();
    await layout('summary', width, true);
    await click('+ Gasto');
    await browser.waitFor(dialog);
    await layout('expense', width, true);
    await click('Cancelar', dialog);
    for (const name of ['movements','accounts','commitments','cards','loans','analysis','plan','categories','settings','import']) {
      await panel(name);
      if (name === 'import') await browser.waitFor(page + '.querySelector("input[type=file][accept*=xlsx]")');
      await layout(name, width, true);
    }
    await panel('summary');
    await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Ocultar importes\\"]")].find(b=>b.getClientRects().length).click()');
    await render();
    await layout('privacy', width);
    const privateState = await browser.evaluate('[' + page + '.outerHTML,location.href,...Object.values(localStorage),...Object.values(sessionStorage)]');
    assert.doesNotMatch(JSON.stringify(privateState), /8704|8\.704|87,39|Entrada QA|Cine QA|106,38|style="width:/);
    await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Mostrar importes\\"]")].find(b=>b.getClientRects().length).click()');
    await render();
  }
}
async function interactions() {
  await browser.viewport(390, 844);
  await visit(emptyFinance(), true);
  await browser.evaluate('window.__failure = false');
  await click('Reintentar', 'document');
  await browser.waitFor(page + '?.textContent.includes("Empezá con tu saldo real")');
  assert.match(await browser.evaluate(page + '.innerText'), /privados y se guardan en tu cuenta/);
  await click('Agregar cuenta');
  await input('label', 'Cuenta de prueba');
  await input('amount', '1.222,00');
  await submit();
  await browser.waitFor(page + '.textContent.includes("1.222,00")');
  await verifyWrites(emptyFinance());
  await visit();
  await click('+ Gasto');
  await input('label', 'Cuaderno QA');
  await input('amount', '34,27');
  await browser.evaluate('window.__hold = true');
  await click('Guardar', dialog);
  await browser.waitFor('window.__release');
  await browser.evaluate(dialog + '.querySelector("button[type=submit]").click()');
  assert.equal(await browser.evaluate('window.__writes.length'), 1);
  await browser.evaluate('window.__hold = false; window.__release()');
  await browser.waitFor('!' + dialog);
  assert.equal(await browser.evaluate('window.__book.payments.length'), 1);
  assert.match(await browser.evaluate(page + '.innerText'), /8\.670,28/);
  await panel('movements');
  await change(page + '.querySelector("input[type=search]")', 'Cuaderno');
  await click('Editar');
  await input('category', id(63));
  await submit();
  assert.equal(await browser.evaluate('window.__book.movements.at(-1).categoryId'), id(63));
  await click('Detalle y pagos');
  await click('Revertir');
  await submit('Revertir registro');
  assert.equal(await browser.evaluate('window.__book.payments[0].reversed'), true);
  await click('Registrar pago');
  await input('amount0', '9,01');
  await submit('Registrar pago');
  assert.match(await browser.evaluate(page + '.innerText'), /25,26/);
  await click('+ Ingreso');
  await input('receipt', id(67));
  await click('Usar neto del recibo', dialog);
  await input('label', 'Haber QA');
  await submit();
  assert.equal(await browser.evaluate('window.__book.movements.at(-1).documentId'), id(67));
  await panel('accounts');
  await click('Ajustar saldo');
  await input('amount', '460,04');
  await submit();
  await panel('cards');
  await click('+ Cuotas');
  await input('label', 'Accesorio QA');
  await input('amount', '11,31');
  await input('total', '5');
  await submit();
  assert.match(await browser.evaluate(page + '.innerText'), /45,24/);
  await panel('loans');
  await click('Editar préstamo');
  await click('+ Cuota', dialog);
  await input('reference0', '32,90');
  await submit();
  assert.match(await browser.evaluate(page + '.innerText'), /32,90/);
  await click('Actualizar cuota');
  await input('certainty', 'confirmed');
  await input('amount', '37,65');
  await submit();
  await panel('plan');
  await click('Editar presupuesto');
  await input('amount', '209,90');
  await submit();
  await panel('summary');
  assert.match(await browser.evaluate(page + '.innerText'), /460,04/);
  assert.doesNotMatch(await browser.evaluate('[location.href,...Object.values(localStorage),...Object.values(sessionStorage)].join()'), /Cuaderno QA|460,04|209.90/);
  await verifyWrites(sample());
}

async function calendarSelection() {
  await visit(emptyFinance());
  await panel('settings');
  const calendar = page + '.querySelector("[aria-label=\\"Ajustes financieros\\"] details")';
  const month = page + '.querySelector("header input[type=month]")';
  await browser.evaluate(calendar + '.open = true');
  await change(calendar + '.querySelector("select")', 'payday');
  // Force the start of the next financial period on any test date.
  await change(calendar + '.querySelector("input[type=date]")', buenosAiresDate());
  await click('Agregar fecha', calendar);
  await click('Guardar calendario', calendar);
  await browser.waitFor(month + '.value === ' + JSON.stringify(addMonths(period, 1)));
  const older = addMonths(period, -2);
  await change(month, older);
  await change(calendar + '.querySelector("select")', 'calendar');
  await click('Guardar calendario', calendar);
  await browser.waitFor('window.__book.settings[0].mode === "calendar"');
  assert.equal(await browser.evaluate(month + '.value'), older);
  await verifyWrites(emptyFinance());
}

try {
  await mkdir(output, { recursive: true });
  await browser.viewport(390, 844);
  const scenario = process.env.SALARIVO_FINANCE_SCENARIO;
  if (!scenario && !process.env.SALARIVO_ONLY_SETTINGS) {
    await visit();
    await importSmoke(browser);
    await verifyWrites(sample());
  }
  if (!scenario && !process.env.SALARIVO_ONLY_IMPORT) {
    await visit(emptyFinance());
    await settingsSmoke(browser);
    await verifyWrites(emptyFinance());
    console.log('Settings passed.');
  }
  if (!process.env.SALARIVO_ONLY_IMPORT && !process.env.SALARIVO_ONLY_SETTINGS) {
    const tools = {browser,visit,verifyWrites,click,input,change,submit,panel,layout,page,dialog,render,sample};
    if (!scenario || scenario === 'telegram') await (await import('./finance-telegram-browser.mjs')).telegramChecks(tools);
    if (!scenario || scenario === 'lease-contract') await (await import('./finance-lease-contract-browser.mjs')).leaseContractChecks(tools);
    if (!scenario || scenario === 'leases') await (await import('./finance-leases-browser.mjs')).leaseChecks(tools);
    if (!scenario || scenario === 'lease-import') await (await import('./finance-lease-import-browser.mjs')).leaseImportScenarios(tools);
    if (!scenario || scenario === 'lease-scenarios') await (await import('./finance-lease-scenarios-browser.mjs')).leaseScenarioChecks(tools);
    if (!scenario || scenario === 'rent') await (await import('./finance-rent-browser.mjs')).rentScenarios(tools);
    if (!scenario || scenario === 'attachments') await (await import('./finance-attachments-browser.mjs')).attachmentScenarios(tools);
    if (!scenario || scenario === 'habit-forms') await (await import('./finance-habit-forms-browser.mjs')).habitFormScenarios(tools);
    if (!scenario || scenario === 'habits') await (await import('./finance-habits-browser.mjs')).habitScenarios(tools);
    if (!scenario || scenario === 'habit-import') await (await import('./finance-habit-import-browser.mjs')).habitImportScenarios(tools);
    if (!scenario || scenario === 'overview') await (await import('./finance-overview-browser.mjs')).overviewScenarios(tools);
    if (!scenario || scenario === 'daily') await (await import('./finance-daily-browser.mjs')).dailyScenarios(tools);
    if (!scenario || scenario === 'assets') await (await import('./finance-assets-browser.mjs')).assetScenarios(tools);
    if (!scenario || scenario === 'wallet-cards') await (await import('./finance-wallet-card-browser.mjs')).walletCards(tools);
    if (!scenario || scenario === 'wallet') await (await import('./finance-wallet-browser.mjs')).walletChecks(tools);
    if (!scenario || scenario === 'flow') await (await import('./finance-flow-browser.mjs')).flowChecks(tools);
    if (!scenario || scenario === 'journey') await (await import('./finance-journey-browser.mjs')).journeyChecks(tools);
    if (!scenario || scenario === 'screens') await responsiveChecks();
    if (!scenario || scenario === 'actions') {
      await calendarSelection();
      await interactions();
    }
    if (!scenario) console.log('Finance interface checks passed at 360, 390, 430, 768, 1366 and 1920px.');
  }
  assert.deepEqual(errors, []);
  console.log(scenario ? 'Finance ' + scenario + ' passed.' : 'Finance import browser checks passed.');
} catch (error) {
  console.error(errors);
  await browser.screenshot(join(output, 'failed.png'));
  throw error;
} finally {
  await browser.close();
}
