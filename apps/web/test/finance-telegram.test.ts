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

test('Telegram rechaza invitaciones de otro bot, destinos externos y parámetros inesperados', () => {
  for (const invalid of [link.replace('t.me', 't.me.example'), link.replace(username, 'otra_cuenta_bot'),
    link.replace('https:', 'http:'), link.slice(0, -1), link + '&more=1', link + '#', null]) {
    assert.throws(() => telegramState({ status: 'pending', username, link: invalid }));
  }
  for (const data of [null, {}, { status: 'pending' }, { status: 'connected', username: '../otra_cuenta_bot' }]) {
    assert.throws(() => telegramState(data));
  }
});
