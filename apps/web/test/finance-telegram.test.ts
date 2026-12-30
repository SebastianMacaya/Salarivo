import assert from 'node:assert/strict';
import test from 'node:test';
import { telegramState } from '../app/finance-telegram-link.ts';

const username = 'ejemplo_qa_bot';
const link = 'https://t.me/' + username + '?start=' + 'ab_-'.repeat(8);

test('Telegram conserva solo los datos de vinculación aplicables al estado actual', () => {
  const pending = { status: 'pending', username };
  assert.deepEqual(telegramState({ ...pending, link, extra: true }), { ...pending, link });
  assert.deepEqual(telegramState(pending), pending);
  assert.deepEqual(telegramState({ status: 'connected', username, link }), { status: 'connected', username });
  assert.deepEqual(telegramState({ status: 'disconnected', username, link }), { status: 'disconnected' });
});

test('Telegram expone solo el estado de las fotos y del teléfono del chat vinculado', () => {
  const connected = { status: 'connected', username };
  for (const fields of [{ phone: 'unset' }, { ticketAi: true, phone: 'verified', photos: true }, { photos: false, phone: 'verified' },
    { phone: 'required', activationPending: true }, { photos: true, activationPending: false, phone: 'verified' }]) {
    assert.deepEqual(telegramState({ ...connected, ...fields, link, token: 'qa', contact: 'omitido' }),
      { ...connected, ...fields });
  }
  for (const fields of [{ phone: 'incorrecto' }, { photos: 'false' }, { ticketAi: 1 }, { activationPending: 1 }]) {
    assert.throws(() => telegramState({ ...connected, ...fields }));
  }
  assert.deepEqual(telegramState({ status: 'pending', username, photos: true, phone: 'verified' }),
    { status: 'pending', username });
});

test('Telegram rechaza invitaciones de otro bot, destinos externos y parámetros inesperados', () => {
  for (const invalid of [link.replace('t.me', 't.me.example'), link.replace(username, 'otra_cuenta_bot'),
    link.replace('https:', 'http:'), link.slice(0, -1), link + '&more=1', link + '#', null]) {
    assert.throws(() => telegramState({ status: 'pending', username, link: invalid }));
  }
  for (const data of [null, {}, { status: 'pending' }, { status: 'connected', username: '../otra_cuenta_bot' }]) {
    assert.throws(() => telegramState(data));
  }
});

test('Telegram solo conserva el permiso de compartir nombres del vínculo conectado', () => {
  const connected = { status: 'connected', username, photos: true, phone: 'verified' };
  assert.deepEqual(telegramState(connected), connected);
  for (const paymentDetails of [true, false]) {
    assert.deepEqual(telegramState({ ...connected, paymentDetails, account: 'omitida', label: 'omitido' }),
      { ...connected, paymentDetails });
  }
  for (const paymentDetails of ['false', 1, null]) {
    assert.throws(() => telegramState({ ...connected, paymentDetails }));
  }
  assert.deepEqual(telegramState({ status: 'pending', username, paymentDetails: true }), { status: 'pending', username });
  assert.deepEqual(telegramState({ status: 'disconnected', paymentDetails: true }), { status: 'disconnected' });
});
