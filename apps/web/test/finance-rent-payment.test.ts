import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cents, emptyFinance, financeSummary, type FinanceData, type Movement, type Payment } from '@salarivo/finance';
import { applyChanges, parseCommand } from '../../api/src/finance-validation.ts';
import { rentChanges, rentDistribution, rentPlan } from '../app/finance-rent-payment.ts';

const id = () => crypto.randomUUID();
const period = '2024-06';
const at = '2024-06-07T12:10:00.000Z';
const asOf = '2024-06-08T12:10:00.000Z';
const summary = (data: FinanceData) => financeSummary(data, period, { asOf });
function book(...entries: Partial<Movement>[]) {
  const data = emptyFinance();
  const accountId = id();
  data.accounts.push({ id: accountId, currency: 'ARS', label: 'Cuenta QA' });
  data.balances.push({ id: id(), accountId, amount: '300.00', at: '2024-06-01T12:10:00.000Z' });
  entries.forEach((entry, i) => data.movements.push({
    id: id(), label: 'Concepto ' + i, group: 'Alquiler', currency: 'ARS', kind: 'expense',
    amount: '10.00', certainty: 'confirmed', period, ...entry,
  }));
  return data;
}

function pay(data: FinanceData, amount: string, options: { corrections?: Payment[]; partial?: boolean; reflected?: boolean } = {}) {
  const plan = rentPlan(summary(data).allItems, options.corrections);
  const allocation = rentDistribution(plan, cents(amount), !!options.partial);
  const changes = rentChanges(data, plan, allocation, { accountId: data.accounts[0].id, at, reflected: !!options.reflected }, id);
  const payload = { requestId: id(), revision: data.revision, changes };
  applyChanges(data, parseCommand(JSON.parse(JSON.stringify(payload))).changes, asOf);
  return changes;
}

test('one smaller final payment closes rent, releases reservations and keeps the original amounts and categories', () => {
  const data = book({ amount: '70.00', certainty: 'estimated', reserved: '70.00' }, { amount: '30.00' });
  const a = id(), b = id();
  data.categories.push({ id: a, label: 'Categoría A' }, { id: b, label: 'Categoría B' });
  data.movements[1].splits = [{ categoryId: a, amount: '10.00' }, { categoryId: b, amount: '20.00' }];
  assert.equal(summary(data).ARS.available, '200.00');
  const { payments } = pay(data, '94.99');
  assert.ok(payments[0].groupId && payments.every(p => p.rent && p.groupId === payments[0].groupId));
  assert.deepEqual(payments.map(p => p.amount), ['66.49', '28.50']);
  assert.deepEqual(data.movements.map(m => m.originalAmount), ['70.00', '30.00']);
  assert.deepEqual(data.movements[1].splits?.map(p => p.amount), ['9.50', '19.00']);
  assert.ok(summary(data).allItems.every(m => m.status === 'paid'));
  assert.equal(summary(data).ARS.available, '205.01');
  assert.equal(summary(data).ARS.reserved, '0.00');
});

test('partial amounts keep the remainder open and a later correction replaces exactly one whole group', () => {
  const data = book({ amount: '80.00' }, { amount: '20.00' });
  pay(data, '60', { partial: true });
  assert.deepEqual(summary(data).allItems.map(m => m.remaining), ['32.00', '8.00']);
  assert.equal(rentPlan(summary(data).allItems).suggested, '40.00');
  const first = pay(data, '35').payments;
  assert.equal(summary(data).ARS.available, '205.00');
  const incomplete = rentPlan(summary(data).allItems.slice(0, 1), first.slice(0, 1));
  assert.throws(() => rentChanges(data, incomplete, rentDistribution(incomplete, 700n, false),
    { accountId: data.accounts[0].id, at }, id), /pago completo/);
  const changes = pay(data, '37.25', { corrections: first });
  assert.equal(changes.payments.filter(p => p.reversed).length, 2);
  assert.ok(changes.payments.filter(p => !p.reversed).every(p => p.groupId !== first[0].groupId));
  assert.deepEqual(data.movements.map(m => m.amount), ['77.80', '19.45']);
  assert.deepEqual(data.movements.map(m => m.originalAmount), ['80.00', '20.00']);
  assert.equal(summary(data).ARS.available, '202.75');
});

test('a reference or a single missing component can be settled without silently guessing other missing amounts', () => {
  const unknown = { certainty: 'unknown' as const, amount: null };
  const data = book({ amount: '25' }, { ...unknown, reference: '15' }, unknown);
  const plan = rentPlan(summary(data).allItems);
  assert.equal(plan.suggested, '');
  assert.throws(() => rentDistribution(plan, 3800n, false), /referencia/);
  assert.deepEqual(rentDistribution(plan, 2000n, true, 5000n).amounts, [1000n, 600n, 400n]);
  pay(data, '51.25', { reflected: true });
  assert.deepEqual(data.movements.map(m => cents(m.amount!)), [2500n, 1500n, 1125n]);
  assert.ok(data.movements.every(m => m.certainty === 'confirmed'));
  assert.equal(summary(data).ARS.available, '300.00');
  assert.throws(() => rentDistribution(rentPlan(summary(book(unknown, unknown)).allItems), 3000n, false), /referencias/);
});

test('allocations conserve cents, are stable across reordering and never send zero payments', () => {
  const data = book({}, {}, {});
  const rows = summary(data).allItems;
  const plan = rentPlan(rows);
  const one = rentDistribution(plan, 1552n, false);
  const two = rentDistribution(rentPlan([...rows].reverse()), 1552n, false);
  assert.deepEqual(one.amounts, two.amounts.reverse());
  assert.equal(one.amounts.reduce((a, b) => a + b), 1552n);
  assert.throws(() => rentDistribution(plan, 3000n, true), /saldo pendiente/);
  assert.throws(() => rentDistribution(plan, 1n, false), /demasiado bajo/);
  assert.equal(pay(data, '0.01', { partial: true }).payments.length, 1);
  const single = book({ amount: '90' });
  const [payment] = pay(single, '70').payments;
  assert.ok(payment.rent && payment.groupId);
  assert.equal(summary(single).allItems[0].status, 'paid');
});
