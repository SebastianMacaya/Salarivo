import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFinance, parseQuickExpense } from "../src/index.ts";

function fixture() {
  const data = emptyFinance();
  data.accounts.push(
    { id:'wallet', label:'Mi billetera', institutionId:'mercado-pago', alias:'Compras diarias', currency:'ARS' },
    { id:'cash', label:'Billetes de prueba', type:'cash', currency:'ARS' },
    { id:'bank', label:'Banco Nación ARS', currency:'ARS' },
    { id:'usd', label:'Ahorros de prueba', bank:'Banco Nación', currency:'USD' },
  );
  data.categories.push({id:'meal',label:'Comida'},{id:'other',label:'Otros'});
  data.rules.push({id:'rule',pattern:'gaseosa',categoryId:'meal'});
  return data;
}

test('quick expense recognizes local formats, aliases, cash and personal rules without mutating the book', () => {
  const data = fixture();
  assert.deepEqual(parseQuickExpense('3900 gaseosa MP',data),{
    amount:'3900.00', currency:'ARS', label:'gaseosa', accountId:'wallet', categoryId:'meal',
  });
  const bread = parseQuickExpense('pan $ 4.300,50 efectivo',data);
  assert.equal(bread.amount,'4300.50');
  assert.equal(bread.label,'pan');
  assert.equal(bread.accountId,'cash');
  assert.equal(bread.categoryId,undefined);
  assert.equal(parseQuickExpense('0,01 comida compras diarias',data).categoryId,'meal');
  assert.equal(parseQuickExpense('0,01 comida compras diarias',data).accountId,'wallet');
  assert.deepEqual(data,fixture());
});

test('quick expense handles Spanish amounts and speech from a chat', () => {
  const book = fixture();
  const draft = parseQuickExpense('Agregá consumo de seis mil cuatrocientos Té-frío Mercado Pago.',book);
  assert.equal(draft.amount,'6400.00');
  assert.equal(draft.accountId,'wallet');
  assert.equal(draft.label,'Té-frío');
  assert.equal(parseQuickExpense('pagué veintidós mil ciento treinta y dos pesos en pan por mercadopago',book).amount,'22132.00');
  assert.equal(parseQuickExpense('mil quinientos en helado con efectivo',book).label,'helado');
  assert.equal(parseQuickExpense('3,5 mil nafta',book).amount,'3500.00');
});

test('quick expense never crosses currencies or resolves an ambiguous or inactive account', () => {
  const book = fixture();
  for (const text of ['USD 9.25 viaje BNA','U$S9,25 viaje Banco Nación','9,25 dólares viaje BNA','US$ 9,25 viaje BNA']) {
    const draft = parseQuickExpense(text,book);
    assert.equal(draft.currency,'USD');
    assert.equal(draft.amount,'9.25');
    assert.equal(draft.accountId,'usd');
  }
  assert.equal(parseQuickExpense('90 viaje BNA',book).accountId,'bank');
  assert.equal(parseQuickExpense('90 viaje',book).accountId,undefined);
  book.accounts.push({id:'second',label:'Otra cuenta',institutionId:'mercado-pago',currency:'ARS'});
  book.accounts[1]!.archived = true;
  for (const text of ['10 pan efectivo','42 cine MP','USD 2 taxi MP','6 pan BNA Belo','90 cine BNA MP','55 cine BBVA']) {
    const draft = parseQuickExpense(text,book);
    assert.equal(draft.accountId,undefined);
    assert.ok(draft.issue);
  }
  assert.equal(parseQuickExpense('64 fruta compras diarias',book).accountId,'wallet');
});

test('quick expense isolates users and avoids inventing categories', () => {
  const a = fixture(), b = fixture();
  b.rules[0]!.categoryId = 'other';
  assert.equal(parseQuickExpense('88 gaseosa',a).categoryId,'meal');
  assert.equal(parseQuickExpense('88 gaseosa',b).categoryId,'other');
  b.categories[1]!.archived = true;
  assert.equal(parseQuickExpense('88 gaseosa',b).categoryId,undefined);
  a.rules.push({id:'competing',pattern:'gaseosa',categoryId:'other'});
  assert.equal(parseQuickExpense('88 gaseosa',a).categoryId,undefined);
});

test('quick expense rejects ambiguous, unsafe and malformed amounts without echoing sensitive text', () => {
  const book = fixture();
  for (const text of ['','sin importe','-55 té','USD 40 ARS','1,234 helado','1.200,345 helado','15 y 20 helado',
    '0 pan','helado 2/3','cinco dos té','mil mil té','menos veinte té','dos millones té','1e4 té',
    'tarjeta 0000 0000 0000 0000','123 clave 456','https://example.com/88','4 té\n90 pan','1'+'p'.repeat(330),
    'pan 88 ejemplo.test/abc','88 CVU abc','PIN 1234','crédito 40','35 pago VISA','77 transferencia',
    '899.999.999.999 MP','1\u200B2 comida MP','CVV 444','444 comida @alias']) {
    const draft = parseQuickExpense(text,book);
    assert.equal(draft.amount,'');
    assert.equal(draft.label,'');
    assert.ok(draft.issue);
  }
});
