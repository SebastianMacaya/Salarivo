import assert from 'node:assert/strict';
import { spreadsheet, visaDocument } from '../finance-import-fixtures.mjs';

// Runs in the isolated local finance fixture, after creating a card. Generate
// both files in memory and never open a file picker on the user's machine.
export async function importSmoke(browser) {
  const page = "document.querySelector('.finance-page')";
  const input = `${page}.querySelector('input[type=file][accept*="xlsx"]')`;
  const confirmation = `[...${page}.querySelectorAll('button')].find(b => b.textContent.includes('Confirmar selección'))`;
  const render = () => browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const click = async text => {
    const button = `[...${page}.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(text)}) && !b.disabled)`;
    await browser.waitFor(button);
    await browser.evaluate(`${button}.click()`);
    await render();
  };
  const read = async (name, buffer) => {
    const bytes = Buffer.from(buffer).toString('base64');
    await browser.evaluate(`(() => {
      const transfer = new DataTransfer();
      const input = ${input};
      transfer.items.add(new File([Uint8Array.from(atob('${bytes}'), c => c.charCodeAt(0))], '${name}'));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await render();
  };
  const noOverflow = async () => {
    for (const width of [360, 768, 1366, 1920, 390]) {
      await browser.viewport(width, 844);
      await render();
      const overflow = await browser.evaluate('document.documentElement.scrollWidth - innerWidth');
      assert.ok(overflow <= 1, 'Import review at ' + width + 'px overflows by ' + overflow + 'px');
    }
  };
  await browser.waitFor(`${page}.querySelector('nav select')`);
  await browser.evaluate(`(() => {
    const nav = ${page}.querySelector('nav select');
    nav.value = 'import';
    nav.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await browser.waitFor(input);
  await browser.evaluate(`(() => {
    const cards = ${input}.closest('section').querySelector('select');
    const card = [...cards.options].find(o => o.textContent === 'Plástico QA');
    cards.value = card?.value || cards.options[1].value;
    cards.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await browser.waitFor(`!${input}.disabled`);
  const baseline = await browser.evaluate('window.__book.movements.length');
  await read('invalido.xlsx', Buffer.from('%PDF-1.4\n'));
  await browser.waitFor(`${page}.textContent.includes('No pudimos abrir el archivo')`);
  await read('tabla-sintetica.xlsx', spreadsheet());
  await browser.waitFor(`${page}.textContent.includes('Celdas con fórmulas omitidas · 1')`);
  await noOverflow();
  await click('Revisar filas');
  await browser.waitFor(`${page}.textContent.includes('Tienda Sintetica') && ${confirmation}?.textContent.includes('(1)')`);
  await noOverflow();
  assert.equal(await browser.evaluate('window.__book.movements.length'), baseline, 'Preview must never write data');
  await click('Confirmar selección');
  await browser.waitFor(`window.__book.movements.length === ${baseline + 1}`);
  const importedId = await browser.evaluate("window.__book.movements.find(row => row.label === 'Tienda Sintetica').id");
  const target = `window.__book.movements.find(row => row.id === '${importedId}')`;
  assert.deepEqual(await browser.evaluate(`[${target}.amount,${target}.source,${target}.sourceRow,${target}.excluded]`),
    ['937.08','xlsx','s1r2c3',true]);
  await click('Deshacer última importación');
  await browser.waitFor(`${target}.cancelled && ${page}.textContent.includes('Anulado anteriormente')`);
  await browser.evaluate(`(() => {
    const action = ${page}.querySelector('option[value=restore]').closest('select');
    action.value = 'restore';
    action.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await click('Confirmar selección');
  await browser.waitFor(`${target}.cancelled === false && ${page}.textContent.includes('Ya importado')`);
  assert.equal(await browser.evaluate('window.__book.movements.length'), baseline + 1, 'Restoration reuses the original row');
  await click('Descartar vista previa');
  await read('renombrado.xlsx', spreadsheet());
  await click('Revisar filas');
  await browser.waitFor(`${page}.textContent.includes('Ya importado') && ${confirmation}?.disabled`);
  await click('Descartar vista previa');
  await read('visa-sintetica.pdf', visaDocument());
  await browser.waitFor(`${page}.textContent.includes('Reintegro QA') || !!${page}.querySelector('[role=alert]')`, 35000);
  assert.equal(await browser.evaluate(`${page}.querySelector('[role=alert]')?.textContent ?? ''`), '');
  await browser.waitFor(`${page}.textContent.includes('Posible duplicado')`);
  await browser.evaluate("document.querySelector('button[aria-label=\"Ocultar importes\"]').click()");
  await browser.waitFor(`!${page}.textContent.includes('Reintegro QA')`);
  assert.equal(await browser.evaluate(`${page}.outerHTML.includes('937,08')`), false, 'Privacy removes the preview');
  await browser.evaluate("document.querySelector('button[aria-label=\"Mostrar importes\"]').click()");
  await browser.waitFor(`${page}.textContent.includes('Posible duplicado')`);
  await noOverflow();
  await browser.evaluate(`(() => {
    const link = ${page}.querySelector('option[value="${importedId}"]').closest('select');
    link.value = '${importedId}';
    link.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await browser.waitFor(`${confirmation}?.textContent.includes('(2)')`);
  await click('Confirmar selección');
  await browser.waitFor(`${target}.evidence?.[0]?.source === 'pdf'`);
  assert.equal(await browser.evaluate('window.__book.movements.length'), baseline + 2, 'A link adds evidence and no second purchase');
  assert.equal(await browser.evaluate("window.__book.movements.find(r => r.label.includes('Reintegro QA')).amount"), '87.08');
  assert.equal(await browser.evaluate(`[location.href, ...Object.values(localStorage), ...Object.values(sessionStorage)].join().includes('Tienda Sintetica')`), false);
  await click('Descartar vista previa');
  assert.equal(await browser.evaluate(`${page}.textContent.includes('Reintegro QA')`), false);
  const wrapped = Buffer.concat([
    Buffer.from('------=_Part_1_23.456\r\nContent-Type: text/xml; charset=utf-8\r\n\r\n<qa/>\r\n------=_Part_1_23.456\r\nContent-Type: application/pdf\r\nContent-ID: qa-00000\r\n\r\n'),
    visaDocument(), Buffer.from('\r\n------=_Part_1_23.456--'),
  ]);
  await read('visa-con-envoltorio.pdf', wrapped);
  await browser.waitFor(`${page}.textContent.includes('Reintegro QA') && ${confirmation}?.disabled`);
  assert.equal(await browser.evaluate(`${page}.textContent.split('Ya importado').length - 1`), 2,
    'The same PDF in a multipart envelope already has both transactions');
  await click('Descartar vista previa');
}
