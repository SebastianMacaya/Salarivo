import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, financeSummary, type HabitEvent, type Movement, type Payment, type Transfer } from '@salarivo/finance';
import { routeFor, transferEffects } from '../app/finance-route-data.ts';
import { projectedTransfer, transferChanges } from '../app/finance-route-transfer.ts';

const at = '2021-06-12T13:00:00.000Z', period = '2021-06';
const t: Transfer = { id: 'transfer', fromId: 'a', toId: 'b', amount: '40.50', received: '40.50', at };
const m: Movement = { id: 'movement', label: 'Comercio QA', accountId: 'a', kind: 'expense', period,
  amount: '40.50', currency: 'ARS', certainty: 'confirmed' };
const payment: Payment = { id: 'pay', movementId: m.id, accountId: 'b', amount: '40.50', at };
const event: HabitEvent = { id: 'event', habitId: 'follow', kind: 'wallet', unit: 'ARS', date: '2021-06-12',
  value: '40.50', impact: 'pending', confirmed: true };

function book() {
  const data = emptyFinance();
  data.accounts.push(
    { id: 'a', label: 'Principal', institutionId: 'santander', currency: 'ARS' },
    { id: 'b', label: 'Billetera QA', institutionId: 'mercado-pago', currency: 'ARS', type: 'wallet' },
    { id: 'c', label: 'Principal', institutionId: 'santander', currency: 'USD' },
    { id: 'd', label: 'Fondo QA', type: 'investment', currency: 'ARS', investment: { capital: '80.00', liquidity: 'locked' } },
  );
  data.cards.push(
    { id: 'credit', label: 'Crédito QA', bank: 'Santander', network: 'visa' },
    { id: 'debit', label: 'Plástico QA', kind: 'debit', accountId: 'b', network: 'mastercard' },
  );
  for (const account of data.accounts) data.balances.push({
    id: 'balance-' + account.id, accountId: account.id, at: '2021-06-01T13:00:00.000Z', amount: '100.00',
  });
  return data;
}

test('las cuentas propias comparten la identidad del producto sin mezclar monedas ni guardar copias', () => {
  const data = book();
  const conversion = { ...t, toId: 'c', received: '1.34', fee: '0.01' };
  const { from, to } = routeFor(data, conversion);
  assert.equal(from.institutionId, to.institutionId);
  assert.notEqual(from.id, to.id);
  assert.match(from.label, /ARS/);
  assert.match(to.label, /USD/);
  assert.equal(transferEffects(conversion, 'ARS', 'USD').net, undefined);
  const current = financeSummary(data, period);
  const preview = projectedTransfer(data, current, conversion);
  assert.deepEqual(preview.changes.map(c => c.after), ['59.49', '101.34']);
  assert.ok(preview.totals.every(total => total.after === null));
  data.accounts[0].appearance = { primary: '#204673' };
  data.accounts[0].label = 'Mi cuenta QA';
  assert.equal(routeFor(data, t).from.label, 'Mi cuenta QA');
  assert.deepEqual(routeFor(data, t).from.entity, data.accounts[0]);
  assert.equal(data.transfers.length, 0);
});

test('la compra, la devolución y el pago de tarjeta muestran direcciones distintas', () => {
  const data = book();
  const purchase: Movement = { ...m, kind: 'purchase', accountId: undefined, cardId: 'credit',
    label: 'MERCADOPAGO*mercadolibre 123 QA' };
  const charge = routeFor(data, purchase);
  assert.equal(charge.from.id, 'card:credit');
  assert.equal(charge.from.institutionId, 'santander');
  assert.match(charge.from.label, /^Visa/);
  assert.equal(charge.to.merchant, 'Mercado Libre');
  assert.equal(purchase.categoryId, undefined);
  const refund = routeFor(data, { ...purchase, kind: 'refund' });
  assert.deepEqual(refund, { from: charge.to, to: charge.from });
  const settlement = routeFor(data, { ...purchase, kind: 'statement' }, payment);
  assert.equal(settlement.from.id, 'account:b');
  assert.equal(settlement.to.id, charge.from.id);
  assert.equal(routeFor(data, { ...m, merchant: 'MP' }).to.institutionId, 'mercado-pago');
  assert.equal(routeFor(data, { ...m, merchant: 'Comercio sin logo' }).to.merchant, 'Comercio sin logo');
});

test('la cuenta de cobro o pago prevalece sobre la prevista y el instrumento no tiene un segundo saldo', () => {
  const data = book();
  const debit = { ...payment, instrumentId: 'debit' };
  data.payments.push(debit, { ...payment, id: 'old', accountId: 'a', reversed: true });
  assert.equal(routeFor(data, m).from.id, 'account:b');
  assert.equal(routeFor(data, m).instrument?.id, 'debit');
  const salary = routeFor(data, { ...m, kind: 'income', incomeType: 'salary' });
  assert.equal(salary.to.id, 'account:b');
  assert.equal(salary.from.label, 'Empleador');
  data.payments.push({ ...payment, id: 'part', accountId: 'a' });
  assert.equal(routeFor(data, m).from.id, 'multiple');
  assert.equal(routeFor(data, m).instrument, undefined);
  assert.equal(routeFor(data, m, debit).from.id, 'account:b');
  assert.equal(routeFor(data, m, undefined, []).from.id, 'account:a');
});

test('una reserva sin pagar y el pago posterior mantienen la misma obligación', () => {
  const data = book();
  data.leases.push({ id: 'lease', label: 'Vivienda QA', currency: 'ARS', basePeriod: period, currentAmount: '20.00',
    estimated: false, status: 'active', frequency: 1, index: 'manual', agency: 'Agencia QA' });
  const rent: Movement = { ...m, reserved: '10.00', reserveAccountId: 'b', housing: { part: 'rent', leaseId: 'lease', joint: true } };
  assert.equal(routeFor(data, rent).from.id, 'account:b');
  assert.equal(routeFor(data, rent).to.id, 'reserve:' + m.id);
  assert.equal(routeFor(data, rent, { ...payment, accountId: 'a' }).to.label, 'Agencia QA');
  assert.equal(routeFor(data, rent, { ...payment, accountId: 'a' }).from.id, 'account:a');
});

test('la billetera de un hábito no revela por sí sola la plataforma ni la cuenta de origen', () => {
  const data = book();
  const funding = { ...event, wallet: 'Belo' };
  const route = routeFor(data, funding);
  assert.equal(route.from.id, 'unknown');
  assert.equal(route.to.institutionId, 'belo');
  assert.equal(routeFor(data, { ...funding, kind: 'deposit' }).to.id, 'unknown');
  assert.equal(routeFor(data, { ...m, accountId: undefined, label: 'Compra' }).to.id, 'unknown');
  data.transfers.push(t);
  assert.deepEqual(routeFor(data, { ...event, impact: 'linked', transferId: t.id }), routeFor(data, t));
});

test('corregir revierte en la misma operación, muestra las cuentas salientes y conserva cada corte', () => {
  const data = book();
  data.transfers.push(t);
  data.balances[1].at = '2021-06-13T13:00:00.000Z';
  const current = financeSummary(data, period);
  const next = { ...t, id: 'next', toId: 'd', fee: '2.31', reference: 'QA' };
  const preview = projectedTransfer(data, current, next, t);
  assert.deepEqual(preview.changes.map(c => [c.before, c.after]),
    [['59.50', '57.19'], ['100.00', '100.00'], ['100.00', '140.50']]);
  const changes = transferChanges(data, next, () => 'match', t);
  assert.deepEqual(changes.transfers, [{ ...t, reversed: true }, next]);
  assert.equal(changes.relations?.[0].kind, 'correction');
  assert.equal(changes.relations?.[0].recordId, t.id);
  assert.equal(changes.relations?.[0].relatedId, next.id);
  assert.equal(data.transfers[0].reversed, undefined);
  assert.equal(transferEffects(next, 'ARS', 'ARS').net, '-2.31');
  assert.equal(transferEffects({ ...t, fromId: 'd', capital: '39.50' }, 'ARS', 'ARS').result, '1.00');
  data.habitEvents.push({ ...event, transferId: t.id, impact: 'linked' });
  assert.throws(() => transferChanges(data, next, () => 'match', t), /Hábitos/);
});
