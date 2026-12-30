import assert from 'node:assert/strict';
import { id } from './fixtures.mjs';

// Never follow a link or submit a real credential in this test.
function installTelegram(owner) {
  const other = window.fetch;
  const qa = window.__telegram = { status: 'disconnected', calls: [] };
  const username = 'ejemplo_de_vinculacion_qa_bot';
  window.fetch = async (input, init = {}) => {
    const url = new URL(input, location.href);
    if (url.pathname !== '/api/v1/finance/telegram') return other(input, init);
    if (url.search || new Headers(init.headers).get('X-Finance-Owner') !== owner || init.cache !== 'no-store'
      || init.redirect !== 'error' || init.credentials !== 'include') throw new Error('Invalid Telegram request');
    const body = JSON.parse(init.body || '{}');
    qa.calls.push(body.action || 'get');
    if (body.action && init.method !== 'POST') throw new Error('Expected POST');
    if (['connect', 'photos'].includes(body.action) && body.token !== 'ejemplo-sintetico-qa') {
      return Response.json({ error: { code: 'INVALID', message: 'Verificá el token de prueba.' } }, { status: 400 });
    }
    if (!['connect', 'photos'].includes(body.action) && 'token' in body) throw new Error('Unexpected credential');
    if (body.action === 'connect' || body.action === 'renew') {
      qa.status = 'pending';
      const link = 'https://t.me/' + username + '?start=' + crypto.randomUUID().replaceAll('-', '');
      return Response.json({ data: { status: qa.status, username, link } });
    }
    if (body.action === 'photos') qa.options = { activationPending: true, phone: 'required' };
    if (body.action === 'ticketAi') qa.options.ticketAi = body.enabled;
    if (body.action === 'paymentDetails') {
      if (!qa.options.photos || typeof body.enabled !== 'boolean' || (body.enabled && qa.options.phone !== 'verified')) {
        throw new Error('Invalid payment details request');
      }
      qa.options.paymentDetails = body.enabled;
    }
    if (body.action === 'disablePhotos') qa.options = { photos: false, phone: 'verified' };
    if (body.action === 'disconnect') qa.status = 'disconnected';
    return Response.json({ data: { status: qa.status, username, ...qa.options } });
  };
}

export async function telegramChecks({ browser, visit, click, change, panel, layout, page, render }) {
  await visit();
  await browser.evaluate('(' + installTelegram.toString() + ')(' + JSON.stringify(id(1)) + ')');
  await panel('settings');
  const summary = 'Gastos por Telegram';
  const field = page + '.querySelector("input[aria-describedby=telegram-token-note]")';
  const photoField = page + '.querySelector("input[aria-describedby=telegram-photos-note]")';
  const namesButton = page + '.querySelector("button[aria-describedby=telegram-names-note]")';
  const link = page + '.querySelector("a[href*=\'?start=\']")';
  const title = '[...' + page + '.querySelectorAll("summary")].find(s=>s.textContent===' + JSON.stringify(summary) + ')';
  async function capture(name) {
    for (const width of [320, 390, 768, 1366]) {
      await browser.viewport(width, width < 768 ? 844 : 1000);
      await browser.evaluate(title + '.scrollIntoView({block:"start"})');
      await render();
      await layout('telegram-' + name, width, true);
    }
  }
  assert.equal(await browser.evaluate('window.__telegram.calls.length'), 0);
  await click(summary);
  await browser.waitFor(field);
  assert.equal(await browser.evaluate(field + '.type'), 'password');
  await capture('setup');
  await change(field, 'dato-incorrecto');
  await click('Vincular bot');
  await browser.waitFor(page + '.innerText.includes("Verificá el token de prueba.")');
  assert.equal(await browser.evaluate(field + '.value'), '');
  await change(field, ' ejemplo-sintetico-qa ');
  await click('Vincular bot');
  await browser.waitFor(link);
  assert.equal(await browser.evaluate(link + '.relList.contains("noreferrer")'), true);
  await capture('pending');
  await click(summary);
  await browser.waitFor('!' + link);
  await click(summary);
  await click('Generar nuevo enlace');
  await browser.waitFor(link);
  await browser.evaluate('window.__telegram.status = "connected"');
  await click('Verificar conexión');
  await browser.waitFor(page + '.innerText.includes("Chat privado conectado")');
  assert.equal(await browser.evaluate('!!' + link), false);
  await capture('connected');
  assert.equal(await browser.evaluate('!!' + photoField), false);
  assert.equal(await browser.evaluate('!!' + namesButton), false);
  assert.match(await browser.evaluate(page + '.innerText'), /\/verificar/);
  await browser.evaluate('window.__telegram.options = {phone:"verified"}');
  await click('Verificar conexión');
  await browser.waitFor(page + '.innerText.includes("Teléfono verificado")');
  assert.match(await browser.evaluate(page + '.innerText'), /Ya pagué la luz con MP/);
  assert.match(await browser.evaluate(page + '.innerText'), /Registrar pago/);
  await click('Configurar fotos');
  await browser.waitFor(photoField);
  assert.equal(await browser.evaluate(photoField + '.type'), 'password');
  assert.match(await browser.evaluate(page + '.innerText'), /token cifrado/);
  assert.match(await browser.evaluate(page + '.innerText'), /OCR/);
  assert.match(await browser.evaluate(page + '.innerText'), /Al confirmar, la foto se adjunta al pago como PDF privado/);
  await change(photoField, 'dato-incorrecto');
  await click('Activar fotos');
  await browser.waitFor(page + '.innerText.includes("Verificá el token de prueba.")');
  assert.equal(await browser.evaluate(photoField + '.value'), '');
  const sendToken = async () => {
    await change(photoField, ' ejemplo-sintetico-qa ');
    await click('Activar fotos');
    await browser.waitFor(page + '.innerText.includes("Renovar activación")');
    assert.equal(await browser.evaluate('!!' + photoField), false);
  };
  await sendToken();
  await click('Cancelar activación');
  await click('Configurar fotos');
  await sendToken();
  await click('Renovar activación');
  await sendToken();
  await capture('activation');
  await browser.evaluate('window.__telegram.options = {photos:true, phone:"verified"}');
  await click('Verificar conexión');
  await browser.waitFor(page + '.innerText.includes("Fotos activadas")');
  assert.match(await browser.evaluate(page + '.innerText'), /foto sin texto.*Adjuntar comprobante.*Tu saldo queda igual/);
  assert.match(await browser.evaluate(page + '.innerText'), /foto sola.*alquiler.*elegí el mes.*Registrar pago/);
  assert.match(await browser.evaluate(page + '.innerText'), /luz, gas y otros servicios.*nombre o el proveedor.*liquidación/);
  assert.match(await browser.evaluate(page + '.innerText'), /Volver a elegir.*sin reenviar la foto/);
  assert.match(await browser.evaluate(page + '.innerText'), /últimos 31 días/);
  assert.match(await browser.evaluate(page + '.innerText'), /Comprobante de luz/);
  assert.match(await browser.evaluate(page + '.innerText'), /revisión de seguridad.*Adjuntos.*Si cancelás, Salarivo descarta la foto/);
  assert.match(await browser.evaluate(page + '.innerText'), /concepto, el importe y la cuenta.*fecha y la hora/);
  assert.match(await browser.evaluate(page + '.innerText'), /Telegram recibe los nombres del pago y de la cuenta/);
  assert.match(await browser.evaluate(page + '.innerText'), /Nombres de Salarivo ocultos/);
  await click('Mostrar nombres en Telegram');
  await browser.waitFor(page + '.innerText.includes("Nombres de Salarivo visibles en tu chat privado")');
  await click('Activar ayuda de IA');
  await browser.waitFor(page + '.innerText.includes("Ayuda de IA activada")');
  await capture('photos');
  await click('Desactivar ayuda de IA');
  await browser.waitFor(page + '.innerText.includes("Solo lectura local")');
  await browser.evaluate('window.__telegram.options.phone = "required"');
  await click('Verificar conexión');
  await browser.waitFor(page + '.innerText.includes("Para volver a cargar gastos")');
  await click('Ocultar nombres en Telegram');
  await browser.waitFor(page + '.innerText.includes("Nombres de Salarivo ocultos")');
  assert.equal(await browser.evaluate(namesButton + '.disabled'), true);
  await browser.evaluate('window.__telegram.options.phone = "verified"');
  await click('Verificar conexión');
  await browser.waitFor('!' + namesButton + '.disabled');
  await click('Desactivar fotos');
  await browser.waitFor(page + '.innerText.includes("Configurar fotos")');
  assert.equal(await browser.evaluate('!!' + namesButton), false);
  assert.match(await browser.evaluate(page + '.innerText'), /Teléfono verificado/);
  await click('Desconectar bot');
  await click('Confirmar desconexión');
  await browser.waitFor(field);
  assert.deepEqual(await browser.evaluate('window.__telegram.calls'), [
    'get','connect','connect','get','renew','get','get','photos','photos','disablePhotos','photos','photos',
    'get','paymentDetails','ticketAi','ticketAi','get','paymentDetails','get','disablePhotos','disconnect',
  ]);
  assert.equal(await browser.evaluate('window.__writes.length'), 0);
  assert.doesNotMatch(await browser.evaluate('[location.href,...Object.values(localStorage),...Object.values(sessionStorage)].join()'),
    /ejemplo-sintetico-qa|ejemplo_de_vinculacion_qa_bot|\?start=/);
  await browser.viewport(390,844);
}
