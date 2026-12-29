import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, type Card } from '@salarivo/finance';
import { cardIssuer, cardNetwork, sameCard, suggestStatementCard } from '../app/finance-card-match.ts';
import { statementReview } from '../app/finance-import-lines.ts';
import { prepareImport, reviewLines, type Options } from '../app/finance-import-review.ts';

function review(...text: string[]) {
  return statementReview([text.map((text, i) => ({ text, x: 22, y: 650 - 14 * i, width: 120 }))]);
}
const owner: Card = {
  id: crypto.randomUUID(), institutionId: 'santander', label: 'Compras', network: 'visa', last4: '0031',
};
const legacy: Card = { id: crypto.randomUUID(), label: 'VISA • Santander Río (ficticia)' };
const second: Card = { ...owner, id: crypto.randomUUID(), label: 'Viajes', last4: '0042' };

test('Visa admite el alias anterior sin crear una tarjeta por cada variante de banco y red', () => {
  const { identity } = review('Banco Santander Río · VISA', 'Tarjeta titular', 'Visa terminada en 0031');
  assert.equal(identity.bank, 'Santander');
  assert.equal(identity.network, 'visa');
  assert.equal(identity.last4, '0031');
  assert.equal(cardIssuer(legacy), owner.institutionId);
  assert.equal(cardNetwork(legacy), 'visa');
  assert.equal(sameCard(legacy, owner), true);
  assert.equal(sameCard({ ...legacy, label: 'VISA QA' }, { label: 'VÍSA · qa' }), true);
  assert.equal(sameCard(owner, second), false);
  assert.equal(sameCard(owner, { ...second, last4: '0031', network: 'mastercard' }), false);
  assert.equal(suggestStatementCard([legacy], identity).suggested?.id, legacy.id);
  assert.equal(suggestStatementCard([second, owner], identity).suggested?.id, owner.id);
  assert.equal(suggestStatementCard([{ ...owner, archived: true }], identity).suggested?.archived, true);
  assert.equal(suggestStatementCard([second], identity).suggested, undefined);
});

test('Una tarjeta sin terminación, varias titulares o un emisor contradictorio exigen elegir', () => {
  const { identity } = review('Santander Visa', 'Titular', 'Visa terminada en 0031');
  assert.equal(suggestStatementCard([legacy, owner], identity).suggested, undefined);
  const noSuffix = review('Resumen VISA Santander').identity;
  assert.equal(suggestStatementCard([owner, second], noSuffix).suggested, undefined);
  const issuers = review('Santander Visa', 'Banco de Galicia').identity;
  assert.equal(issuers.ambiguous, true);
  assert.equal(issuers.institutionId, undefined);
  assert.equal(suggestStatementCard([owner], issuers).suggested, undefined);
  assert.equal(suggestStatementCard([owner], review('Visa / Mastercard Santander').identity).suggested, undefined);
  const two = review('Resumen Visa', 'Visa titular terminada en 0031', 'Visa titular terminada en 0042').identity;
  assert.equal(two.last4, undefined);
  assert.equal(suggestStatementCard([owner], two).suggested, undefined);
});

test('Las adicionales se distinguen sin generar otra deuda ni tomar la primera terminación por titular', () => {
  const { identity } = review('Visa Santander', 'Tarjeta 0042 Total Consumos de adicional',
    'Tarjeta 0031 Total Consumos de titular', 'Visa terminada en 0031');
  assert.deepEqual(identity.plastics, [{ role: 'Adicional', last4: '0042' }, { role: 'Titular', last4: '0031' }]);
  assert.equal(identity.last4, '0031');
  const excluded: Card[] = [
    { ...owner, additionalOf: second.id }, { ...owner, kind: 'debit' }, { ...owner, kind: 'prepaid' },
    { ...owner, institutionId: 'galicia' }, { ...owner, network: 'mastercard' },
  ];
  assert.deepEqual(suggestStatementCard(excluded, identity).candidates, []);
  assert.equal(suggestStatementCard([owner, ...excluded], identity).suggested?.id, owner.id);
  const unknown = review('Visa Santander', 'Visa terminada en 0042', 'Visa terminada en 0031');
  assert.equal(unknown.identity.last4, undefined);
  assert.equal(suggestStatementCard([owner, second], unknown.identity).suggested, undefined);
});

test('Solo las terminaciones explícitas llegan a la sugerencia local, nunca a las líneas ni a la conciliación', () => {
  const { preview, identity } = review('VISA', 'CIERRE 12/03/2024 Vencimiento 22/03/2024',
    'Movimientos de Persona Sintética', 'Visa titular terminada en 0031',
    '02/03/24 TIENDA ARS 19,29', 'Visa terminada en 1111 2222 3333 4444', 'VISA 1111222233334444',
    'Tarjeta 9999', 'VISA comprobante 1234', 'Visa terminada en 0909 CVV 123', '03/03/24 Santander ARS 19,99');
  assert.equal(identity.institutionId, undefined);
  assert.deepEqual(identity.plastics, [{ role: 'Titular', last4: '0031' }]);
  assert.equal(preview.close, '2024-03-12');
  assert.equal(preview.due, '2024-03-22');
  assert.doesNotMatch(JSON.stringify(identity), /Sintética|1111|2222|3333|4444|9999|1234|0909|CVV/);
  const data = emptyFinance();
  data.cards.push(owner);
  const options: Options = { cardId: owner.id, source: 'pdf', sourceId: 'b'.repeat(64), period: '2024-03', historical: true };
  const records = prepareImport(reviewLines(data, preview.lines, {}, options), options);
  assert.equal(records.movements.length, 2);
  const output = JSON.stringify([preview, records], (key, value) => /id$/i.test(key) ? undefined : value);
  assert.doesNotMatch(output, /0031|Sintética|11112222|9999|0909|CVV/);
  data.movements.push(...records.movements);
  assert.ok(reviewLines(data, preview.lines, {}, options).every(m => m.action === 'skip' && m.existing));
  assert.equal(suggestStatementCard(emptyFinance().cards, identity).suggested, undefined);
});
