import assert from 'node:assert/strict';
import { financeSummary } from '@salarivo/finance';
import { id } from './fixtures.mjs';
import { visaDocument } from '../finance-import-fixtures.mjs';

// Synthetic, in-memory book. Replay every edit through the server validators.
export async function walletCards({ browser, visit, verifyWrites, click, input, change, submit, panel, layout, page, dialog, render, sample }) {
  const book = sample();
  book.cards = [];
  const period = book.movements[0].period;
  const before = financeSummary(book, period);
  const inside = (scope, selector) => scope + '.querySelector(' + JSON.stringify(selector) + ')';
  const inDialog = selector => inside(dialog, selector);
  const product = alias => '[...' + page + '.querySelectorAll("article")].find(a=>a.querySelector("h2")?.innerText.includes(' + JSON.stringify(alias) + '))';
  const activate = async selector => {
    await browser.waitFor(selector);
    await browser.evaluate(selector + '.click()');
    await render();
  };
  const checkbox = name => activate(inDialog('input[name="' + name + '"]'));
  const network = name => inDialog('button[aria-label="' + name + '"]');
  const snapshot = async (name, width) => {
    await browser.viewport(width, width < 768 ? 844 : 980);
    await render();
    await layout(name, width, true);
  };
  const widths = [360, 390, 430, 768, 1366, 1920];
  await browser.viewport(360, 844);
  await visit(book);
  await panel('cards');
  await click('Agregar tarjeta');
  await browser.waitFor(dialog);
  await snapshot('card-issuer', 360);
  await activate('[...' + dialog + '.querySelectorAll("button")].find(b=>b.textContent.includes("Santander"))');
  await browser.evaluate(network('Visa') + '.focus()');
  assert.equal(await browser.evaluate('document.activeElement === ' + network('Visa')), true);
  for (const type of ['keyDown', 'keyUp']) {
    await browser.command('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
      ...(type === 'keyDown' ? { text: '\r' } : {}) });
  }
  await browser.waitFor(network('Visa') + '.getAttribute("aria-pressed")==="true"');
  await input('label', 'Principal QA');
  await input('format', 'physical');
  await input('last4', '0083');
  await input('tier', 'Black');
  await click('Probar negro premium', dialog);
  assert.match(await browser.evaluate(dialog + '.innerText'), /0083/);
  for (const width of widths) await snapshot('card-network', width);
  await browser.viewport(390, 844);
  await render();
  await click('Personalizar apariencia', dialog);
  await browser.evaluate('[...' + dialog + '.querySelectorAll("button")].find(b=>b.textContent.includes("Violeta")).scrollIntoView({block:"center"})');
  await snapshot('card-designer', 390);
  await click('Monedas, cierre, vencimiento y crédito', dialog);
  await input('close', period + '-12');
  await input('due', period + '-26');
  await input('limit', '7.345.678,90');
  await input('available', '2.345.678,90');
  await checkbox('sharedLimit');
  await submit();
  const primary = await browser.evaluate('window.__book.cards[0]');
  assert.equal(primary.institutionId, 'santander');
  assert.equal(primary.network, 'visa');
  assert.equal(primary.appearance.style, 'premium');
  assert.equal(primary.virtual, false);
  assert.equal(primary.tier, 'Black');
  assert.equal(primary.last4, '0083');
  assert.equal(primary.limit, '7345678.90');
  assert.equal(primary.available, '2345678.90');
  assert.equal(primary.sharedLimit, true);
  assert.equal(primary.close, period + '-12');
  assert.match(await browser.evaluate(page + '.innerText'), /7\.345\.678,90/);
  await click('Editar tarjeta');
  await click('Personalizar apariencia', dialog);
  await click('Violeta', dialog);
  await snapshot('card-edit', 360);
  await submit();
  const edited = await browser.evaluate('window.__book.cards[0]');
  assert.equal(edited.appearance.style, 'violet');
  assert.deepEqual({ ...edited, appearance: primary.appearance }, primary);

  for (const [kind, label, brand] of [['prepaid', 'Billetera QA', 'Mastercard'], ['debit', 'Débito QA', 'Maestro']]) {
    await click('Agregar tarjeta');
    await input('kind', kind);
    await input('format', 'virtual');
    await input('label', label);
    await activate(network(brand));
    await input('accountId', book.accounts[0].id);
    await submit();
    const saved = await browser.evaluate('window.__book.cards.at(-1)');
    assert.equal(saved.kind, kind);
    assert.equal(saved.network, brand.toLowerCase());
    assert.equal(saved.virtual, true);
    assert.equal(saved.accountId, book.accounts[0].id);
    assert.equal(saved.limit, undefined);
    assert.match(await browser.evaluate(product(label) + '.innerText'), /8\.704,55/);
    await click('Agregar gasto', product(label));
    assert.equal(await browser.evaluate(inDialog('[name=account]') + '.value'), book.accounts[0].id);
    await click('Cancelar', dialog);
  }
  await click('Agregar tarjeta');
  await input('label', 'Adicional QA');
  await checkbox('isAdditional');
  await input('additionalOf', primary.id);
  await input('holder', 'Alias QA');
  await submit();
  assert.equal(await browser.evaluate('window.__book.cards.at(-1).additionalOf'), primary.id);
  await click('Agregar consumo', product('Adicional QA'));
  assert.equal(await browser.evaluate(inDialog('[name=card]') + '.value'), primary.id);
  assert.equal(await browser.evaluate(inDialog('[name=holder]') + '.value'), 'Alias QA');
  await click('Cancelar', dialog);
  await activate(inside(product('Principal QA'), 'button[aria-label="Bajar tarjeta"]'));
  await browser.waitFor('window.__book.cards[0].order===1');
  await activate(inside(product('Débito QA'), 'button[aria-label="Favorita"]'));
  await browser.waitFor('window.__book.cards[2].favorite');
  for (const width of widths) await snapshot('card-products', width);
  await activate('document.querySelector(' + JSON.stringify('button[aria-label="Ocultar importes"]') + ')');
  assert.doesNotMatch(await browser.evaluate(page + '.innerText'), /0083|8\.704,55|7\.345\.678,90|2\.345\.678,90/);
  await activate('document.querySelector(' + JSON.stringify('button[aria-label="Mostrar importes"]') + ')');
  const saved = await browser.evaluate('window.__book');
  assert.equal(saved.cards.length, 4);
  const after = financeSummary(saved, period);
  assert.deepEqual(after.accounts, before.accounts);
  assert.deepEqual(after.ARS, before.ARS);
  assert.deepEqual(after.USD, before.USD);
  await verifyWrites(book);
  saved.settings = [{id: id(82), mode: 'calendar', holidays: [], workdays: [], paydays: [], businessDays: 2, carry: false, hideLast4: true}];
  await visit(saved);
  await panel('cards');
  const visible = await browser.evaluate(page + '.innerText');
  assert.doesNotMatch(visible, /0083/);
  assert.match(visible, /7\.345\.678,90/);

  // Read before selecting a card. Creating one must preserve the local PDF
  // preview and must not commit a single purchase implicitly.
  const read = async fixture => {
    await visit(fixture);
    await panel('import');
    const file = inside(page, 'input[type=file][accept*=xlsx]');
    await browser.waitFor(file);
    const bytes = visaDocument('Banco Santander Visa', 'Tarjeta titular Visa terminada en 0083').toString('base64');
    await browser.evaluate(`(() => {
      const input = ${file};
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob('${bytes}'), c=>c.charCodeAt(0))], 'prueba.pdf'));
      input.files = data.files;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await browser.waitFor(page + '.innerText.includes("Crear tarjeta desde el resumen")', 35000);
  };
  await browser.viewport(390, 844);
  const fresh = sample();
  fresh.cards = [];
  await read(fresh);
  await click('Crear tarjeta desde el resumen');
  assert.equal(await browser.evaluate(inDialog('[name=close]') + '.value'), '2024-01-23');
  assert.equal(await browser.evaluate(inDialog('[name=due]') + '.value'), '2024-02-06');
  assert.equal(await browser.evaluate(inDialog('[name=last4]') + '.value'), '0083');
  await submit();
  await browser.waitFor(page + '.innerText.includes("Reintegro QA")');
  assert.equal(await browser.evaluate('window.__book.cards[0].network'), 'visa');
  assert.equal(await browser.evaluate('window.__book.cards[0].institutionId'), 'santander');
  assert.equal(await browser.evaluate('window.__book.movements.length'), fresh.movements.length);
  await click('Crear tarjeta desde el resumen');
  assert.match(await browser.evaluate(dialog + '.innerText'), /Ya tenés una tarjeta similar/);
  await click('Cancelar', dialog);
  await verifyWrites(fresh);
  assert.equal(fresh.cards.length, 1);

  const ambiguous = sample();
  ambiguous.cards.push(fresh.cards[0]);
  await read(ambiguous);
  assert.match(await browser.evaluate(page + '.innerText'), /Hay varias posibilidades/);
  assert.doesNotMatch(await browser.evaluate(page + '.innerText'), /Reintegro QA/);
  await snapshot('card-import-match', 390);
  await change(inside(page, 'select[name=card]'), fresh.cards[0].id);
  await browser.waitFor(page + '.innerText.includes("Reintegro QA")');
  assert.equal(await browser.evaluate('window.__writes.length'), 0);
}
