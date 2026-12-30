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
    if (body.action === 'connect' && body.token !== 'ejemplo-sintetico-qa') {
      return Response.json({ error: { code: 'INVALID', message: 'Verificá el token de prueba.' } }, { status: 400 });
    }
    if (body.action === 'connect' || body.action === 'renew') {
      qa.status = 'pending';
      const link = 'https://t.me/' + username + '?start=' + crypto.randomUUID().replaceAll('-', '');
      return Response.json({ data: { status: qa.status, username, link } });
    }
    if (body.action === 'disconnect') qa.status = 'disconnected';
    return Response.json({ data: { status: qa.status, username } });
  };
}

export async function telegramChecks({ browser, visit, click, change, panel, layout, page, render }) {
  await visit();
  await browser.evaluate('(' + installTelegram.toString() + ')(' + JSON.stringify(id(1)) + ')');
  await panel('settings');
  const summary = 'Gastos por Telegram';
  const field = page + '.querySelector("input[aria-describedby=telegram-token-note]")';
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
  await click('Desconectar bot');
  await click('Confirmar desconexión');
  await browser.waitFor(field);
  assert.deepEqual(await browser.evaluate('window.__telegram.calls'), ['get','connect','connect','get','renew','get','disconnect']);
  assert.equal(await browser.evaluate('window.__writes.length'), 0);
  assert.doesNotMatch(await browser.evaluate('[location.href,...Object.values(localStorage),...Object.values(sessionStorage)].join()'),
    /ejemplo-sintetico-qa|ejemplo_de_vinculacion_qa_bot|\?start=/);
  await browser.viewport(390,844);
}
