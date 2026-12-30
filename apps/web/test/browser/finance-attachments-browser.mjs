import assert from 'node:assert/strict';
import { id, syntheticPdf } from './fixtures.mjs';

// The local browser tests use a synthetic storage service. No data leaves the page.
export function installAttachments(owner, pdf) {
  const other = window.fetch;
  const state = window.__proof = { calls: [], rows: [], errors: [], files: [], downloads: 0 };
  const base = '/api/v1/finance/attachments';
  let ticket;
  window.fetch = async (input, init = {}) => {
    const url = new URL(input, location.href);
    if (!url.pathname.startsWith(base)) return other(input, init);
    const route = url.pathname.slice(base.length);
    const body = JSON.parse(init.body || '{}');
    if (new Headers(init.headers).get('X-Finance-Owner') !== owner || init.cache !== 'no-store' || init.credentials !== 'include')
      state.errors.push('session');
    state.calls.push({ route, method: init.method, body });
    if (state.denied) return Response.json({ error: { code: 'OWNER_REQUIRED' } }, { status: 403 });
    const ok = data => Response.json({ data });
    if (route === '/list') return ok({
      attachments: state.rows.filter(r => r.movementIds.some(v => body.movementIds.includes(v)) ||
        r.paymentIds.some(v => body.paymentIds.includes(v)) || r.leaseIds?.some(v=>body.leaseIds?.includes(v))), maxBytes: 100000, maxTargets: 300,
    });
    if (!route && init.method === 'POST') {
      ticket = { ...body, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
      return ok({ id: ticket.id, url: 'https://example.test/signed-upload', method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, fields: {} });
    }
    if (route === '/' + ticket.id + '/complete') {
      state.rows.push({ ...ticket, status: 'pending' });
      return ok({ id: ticket.id, status: 'pending' });
    }
    if (route === '/' + ticket.id + '/download') return ok({ url: 'https://example.test/signed-download' });
    if (route === '/' + ticket.id + '/text' && state.ocr) return ok(state.ocr);
    if (route === '/' + ticket.id && init.method === 'DELETE') {
      state.rows = state.rows.filter(v => v.id !== ticket.id);
      return ok({ id: ticket.id });
    }
    state.errors.push('route');
    return Response.json({}, { status: 400 });
  };
  window.XMLHttpRequest = class {
    upload = {};
    open(method, url) { if (method !== 'PUT' || url !== 'https://example.test/signed-upload') state.errors.push('upload'); }
    setRequestHeader(key, value) { if (key !== 'Content-Type' || value !== 'application/pdf') state.errors.push('type'); }
    send(file) {
      if (file.name !== 'adjunto.pdf' || file.type !== 'application/pdf' || file.size !== ticket.size) state.errors.push('file');
      state.files.push(file);
      this.status = 200;
      this.onload();
    }
  };
  HTMLAnchorElement.prototype.click = function () {
    if (this.href !== 'https://example.test/signed-download' || this.rel !== 'noreferrer') state.errors.push('download');
    state.downloads++;
  };
  state.choose = async (type, custom) => {
    const file = document.querySelector('dialog[open] input[type=file]');
    const dt = new DataTransfer();
    let content = custom || pdf;
    if (type === 'svg') content = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    if (type === 'large') content = new Uint8Array(100001);
    if (type === 'png' || type === 'jpeg') {
      const canvas = document.createElement('canvas');
      canvas.width = 30;
      canvas.height = 40;
      canvas.getContext('2d').fillRect(3,5,18,22);
      content = await new Promise(resolve => canvas.toBlob(resolve, 'image/' + type));
    }
    dt.items.add(new File([content], 'nombre-sintetico.' + type, { type: content.type || 'application/pdf' }));
    file.files = dt.files;
    file.dispatchEvent(new Event('change', { bubbles: true }));
  };
}

export async function attachmentScenarios({ browser, visit, sample, click, panel, layout, render, page, dialog }) {
  const book = sample();
  book.payments.push({ id: id(70), accountId: id(61), movementId: id(64), amount: '17.39', at: new Date().toISOString() });
  await browser.viewport(360,780);
  await visit(book);
  await browser.evaluate('(' + installAttachments.toString() + ')(' + JSON.stringify(id(1)) + ',' + JSON.stringify(syntheticPdf()) + ')');
  await panel('movements');
  assert.equal(await browser.evaluate('window.__proof.calls.length'),0);
  await click('Adjuntos');
  const wait = text => browser.waitFor(dialog + '?.innerText.includes(' + JSON.stringify(text) + ')');
  const upload = async type => {
    await browser.evaluate('window.__proof.choose(' + JSON.stringify(type) + ')');
    await render();
    await click('Subir archivo',dialog);
  };
  await wait('Todavía no hay archivos');
  await upload('svg');
  await wait('Elegí un PDF');
  await upload('large');
  await wait('Revisá el tamaño');
  assert.equal(await browser.evaluate('window.__proof.files.length'),0);
  await upload('pdf');
  await wait('En revisión');
  assert.deepEqual(await browser.evaluate('window.__proof.rows[0].movementIds'), [id(64)]);
  assert.equal(await browser.evaluate('window.__proof.rows[0].kind'), 'invoice');
  assert.equal(await browser.evaluate('window.__proof.files[0].text()'), syntheticPdf());
  assert.doesNotMatch(await browser.evaluate(dialog + '.innerText'), /Descargar PDF/);
  await browser.evaluate('window.__proof.rows[0].status="ready"');
  await click('Actualizar',dialog);
  await wait('Descargar PDF');
  await layout('attachments',360,true);
  await click('Descargar PDF',dialog);
  await browser.waitFor('window.__proof.downloads===1');
  await click('Eliminar',dialog);
  await click('Cancelar',dialog);
  assert.equal(await browser.evaluate('window.__proof.rows.length'),1);
  await click('Eliminar',dialog);
  await click('Eliminar archivo',dialog);
  await wait('Todavía no hay archivos');
  await browser.evaluate(dialog + '.querySelector("[aria-label=\\"Cerrar adjuntos\\"]").click()');
  await render();
  await click('Detalle y pagos');
  await click('Adjuntos',page + '.querySelector("details[open]")');
  await wait('Todavía no hay archivos');
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  for (const format of ['png','jpeg']) {
    const count = format === 'png' ? 1 : 2;
    await upload(format);
    await browser.waitFor('window.__proof.rows.length===' + count);
    await wait('En revisión');
    assert.deepEqual(await browser.evaluate('window.__proof.rows.at(-1).paymentIds'), [id(70)]);
    assert.equal(await browser.evaluate('window.__proof.rows.at(-1).kind'), 'receipt');
    const data = await browser.evaluate('window.__proof.files.at(-1).arrayBuffer().then(b=>Array.from(new Uint8Array(b)))');
    const task = getDocument({ data: new Uint8Array(data), stopAtErrors: true });
    try {
      const doc = await task.promise;
      assert.equal(doc.numPages, 1);
      const operators = await (await doc.getPage(1)).getOperatorList();
      assert.ok(operators.fnArray.includes(OPS.paintImageXObject));
    } finally { await task.destroy(); }
    await browser.evaluate('window.__proof.rows.at(-1).status="rejected"');
    await click('Actualizar',dialog);
    await wait('Archivo rechazado');
    await browser.waitFor('!' + dialog + '.innerText.includes("En revisión")');
  }
  await browser.viewport(1366,768);
  await layout('attachments',1366,true);
  await browser.evaluate('window.__proof.denied=true');
  await click('Actualizar',dialog);
  await wait('Revisá tu sesión');
  assert.doesNotMatch(await browser.evaluate(dialog + '.innerText'), /Archivo rechazado|Descargar PDF/);
  await browser.evaluate(dialog + '.querySelector("[aria-label=\\"Cerrar adjuntos\\"]").click()');
  await render();
  await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Ocultar importes\\"]")].find(b => b.getClientRects().length).click()');
  await render();
  assert.equal(await browser.evaluate(page + '.querySelectorAll("[aria-label^=\\"Adjuntos de \\"]").length'),0);
  assert.doesNotMatch(await browser.evaluate('[location.href,document.body.outerHTML,...Object.values(localStorage),...Object.values(sessionStorage),JSON.stringify(window.__proof.calls)].join()'), /nombre-sintetico|signed-(?:upload|download)/);
  assert.deepEqual(await browser.evaluate('window.__proof.errors'), []);
  assert.equal(await browser.evaluate('window.__writes.length'),0);
  await browser.evaluate('[...document.querySelectorAll("button[aria-label=\\"Mostrar importes\\"]")].find(b => b.getClientRects().length).click()');
  await render();

  // Telegram receipts already exist when the book opens. A joint payment has
  // several payment IDs but only one file, even if part of the rent is unpaid.
  const at = new Date().toISOString();
  const rent = { ...book.movements[0], group: 'Alquiler de prueba', amount: '100.00' };
  book.movements.push({ ...rent, id:id(71), label:'Alquiler' }, { ...rent, id:id(72), label:'Expensas' });
  const payment = { accountId:id(61), amount:'40.00', at, rent:true, groupId:id(73) };
  book.payments.push({ ...payment, id:id(74), movementId:id(71) }, { ...payment, id:id(75), movementId:id(72) });
  const receipt = { kind:'receipt', size:1900, status:'ready', createdAt:at, leaseIds:[] };
  const receipts = [
    { ...receipt, id:id(76), movementIds:[id(64)], paymentIds:[id(70)] },
    { ...receipt, id:id(77), movementIds:[id(71),id(72)], paymentIds:[id(74),id(75)] },
  ];
  await browser.viewport(390,844);
  await visit(book);
  await browser.evaluate('(' + installAttachments.toString() + ')(' + JSON.stringify(id(1)) + ')');
  await browser.evaluate('window.__proof.rows = ' + JSON.stringify(receipts));
  await panel('movements');
  await click('Detalle y pagos');
  for (const [label, ids] of [['pago de ' + book.movements[0].label, [id(70)]], ['pago de alquiler', [id(74),id(75)]]]) {
    const button = page + '.querySelector(' + JSON.stringify('[aria-label="Adjuntos de ' + label + '"]') + ')';
    await browser.waitFor(button + '?.getClientRects().length');
    await browser.evaluate(button + '.click()');
    await wait('Descargar PDF');
    assert.deepEqual(await browser.evaluate('window.__proof.calls.at(-1).body.paymentIds.slice().sort()'), ids);
    assert.deepEqual(await browser.evaluate('[...' + dialog + '.querySelectorAll("article strong")].map(el=>el.innerText)'), ['Comprobante de pago']);
    await browser.evaluate(dialog + '.querySelector("[aria-label=\\"Cerrar adjuntos\\"]").click()');
    await render();
  }
  assert.equal(await browser.evaluate('window.__writes.length'),0);
  assert.deepEqual(await browser.evaluate('window.__proof.errors'),[]);
}
