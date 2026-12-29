import { cents, decimal, installmentPlan, suggestCategory, type Category, type Currency, type FinanceData, type Movement, type Payment } from '@salarivo/finance';
import { importAmount, normalized, type ImportLine } from './finance-import-lines.ts';

export type Origin = { source: 'xlsx' | 'pdf'; sourceId: string };
export type Edit = Partial<ImportLine> & { action?: string; categoryId?: string; project?: boolean; markBilled?: boolean };
export type Options = Origin & { cardId: string; period: string; historical: boolean; due?: string; close?: string };

function sameTransaction(m: Movement, row: ImportLine, amount: string) {
  if (row.kind === 'statement') return m.kind === 'statement';
  if (row.kind === 'control') return m.kind === 'control' && m.method !== 'payment';
  if (row.kind === 'payment') return m.kind === 'statement' || (m.kind === 'control' && m.method === 'payment'
    && m.amount !== null && amount !== '' && cents(m.amount) === cents(amount));
  if (!['purchase', 'installment', 'adjustment', 'refund'].includes(m.kind)) return false;
  if ((row.kind === 'refund') !== (m.kind === 'refund')) return false;
  const sameAmount = m.amount !== null && amount !== '' && cents(m.amount) === cents(amount);
  const name = normalized(row.label);
  const existing = normalized(m.merchant || m.label);
  const similar = name === existing || (Math.min(name.length, existing.length) >= 4 && (name.includes(existing) || existing.includes(name)));
  if (row.kind === 'installment' && m.kind === 'installment') {
    // A forecast can differ in both description and amount from the actual
    // charge. Allow explicit matching by position, never automatic merging.
    return row.installment === m.installment && row.total === m.total && (similar || sameAmount || m.source === 'projection');
  }
  return (sameAmount && (similar || !row.date || !m.date || m.date === row.date)) || (similar && !!row.date && m.date === row.date);
}

export function reviewLines(
  data: FinanceData, raw: ImportLine[], edits: Record<string, Edit>, options: Options,
) {
  const prior = new Map<string, Movement>();
  const categories = new Map<string, string>();
  for (const category of data.categories) {
    if (category.archived) continue;
    const name = normalized(category.label);
    categories.set(name, categories.has(name) ? '' : category.id);
  }
  // Search only the relevant buckets. Reviewing or editing a single row
  // should not compare every imported line to the user's full history.
  const candidates = new Map<string, Movement[]>();
  const statements = new Map<string, Movement>();
  const reconciled = new Set<string>();
  function index(key: string, m: Movement) {
    const bucket = candidates.get(key);
    if (bucket) bucket.push(m);
    else candidates.set(key, [m]);
  }
  for (const m of data.movements) {
    if (m.sourceId === options.sourceId && m.sourceRow) prior.set(m.sourceRow, m);
    for (const source of m.evidence ?? []) {
      if (source.sourceId === options.sourceId) prior.set(source.sourceRow, m);
    }
    if (m.cancelled || m.cardId !== options.cardId) continue;
    if (m.kind === 'statement') {
      index('payment', m);
      statements.set(m.id, m);
    }
    if (m.kind === 'control' && m.paymentId) reconciled.add(m.paymentId);
    if (m.period !== options.period) continue;
    if (m.kind === 'control' || m.kind === 'statement') {
      index(m.kind === 'control' && m.method === 'payment' ? 'payment' : m.kind, m);
    } else {
      if (m.amount) index('amount:' + cents(m.amount), m);
      if (m.date) index('date:' + m.date, m);
      if (m.kind === 'installment') index('quota:' + m.installment + '/' + m.total, m);
    }
  }
  const payments = new Map<string, { payment: Payment; statement: Movement }[]>();
  for (const payment of data.payments) {
    const statement = statements.get(payment.movementId);
    if (!statement || payment.reversed || reconciled.has(payment.id)) continue;
    const key = statement.currency + cents(payment.amount);
    if (!payments.has(key)) payments.set(key, []);
    payments.get(key)!.push({ payment, statement });
  }
  const seen = new Set<string>();
  return raw.map((original) => {
    const row = { ...original, ...edits[original.key] };
    const existing = prior.get(row.key);
    const parsed = importAmount(row.amount);
    const amount = parsed && !parsed.negative ? parsed.amount : '';
    const lookup = ['control','statement','payment'].includes(row.kind)
      ? [row.kind] : ['amount:' + (amount && cents(amount)), 'date:' + row.date, 'quota:' + row.installment + '/' + row.total];
    const matches = existing ? [] : [...new Set(lookup.flatMap(key => candidates.get(key) ?? []))]
      .filter(m => row.currency === m.currency && sameTransaction(m, row, amount));
    const manual = !existing && row.kind === 'payment' && amount ? payments.get(row.currency + cents(amount)) ?? [] : [];
    const signature = [row.date, row.currency, normalized(row.label), amount, row.installment].join(':');
    const duplicate = seen.has(signature);
    seen.add(signature);
    const issue = !row.label.trim() || row.label.length > 160 ? 'Revisá la descripción'
      : (row.holder?.length ?? 0) > 160 ? 'Revisá el titular'
      : !amount || (amount === '0.00' && !['control','statement'].includes(row.kind)) ? 'Revisá el importe'
      : !row.currency ? 'Elegí la moneda'
      : row.kind === 'installment' && (!Number.isInteger(row.installment) || !Number.isInteger(row.total)
          || !row.installment || !row.total || row.installment < 1 || row.installment > row.total || row.total > 240)
        ? 'Revisá el número y el total de cuotas'
        : row.kind === 'other' ? 'Elegí un tipo' : undefined;
    const categoryId = row.categoryId ?? (row.category ? categories.get(normalized(row.category)) : suggestCategory(data, row.label));
    const warning = existing ? (existing.cancelled ? 'Anulado anteriormente' : 'Ya importado')
      : row.kind === 'subtotal' ? 'Sólo para comparar' : issue
      || (matches.length || duplicate ? 'Posible duplicado' : row.period && row.period !== options.period ? 'Otro período'
        : row.warning || (row.category && !categoryId ? 'Categoría sin confirmar' : undefined));
    const action = existing && !existing.cancelled || row.kind === 'subtotal' ? 'skip'
      : row.action ?? (warning || ['control','statement','payment'].includes(row.kind) ? 'skip' : 'new');
    const canCreateCategory = !!row.category && row.category.length <= 160 && !categories.has(normalized(row.category))
      && !/^(?:sin clasificar|sin categoria|pendiente|revisar|n d|desconocido|)$/.test(normalized(row.category));
    return { ...row, action, amountValue: amount, matches, manual, existing, issue, warning, categoryId, canCreateCategory };
  });
}
export type ReviewedLine = ReturnType<typeof reviewLines>[number];

// The category is created only for selected new movements after an explicit
// choice. It never becomes a rule and cannot alter a linked movement.
export function prepareImport(rows: ReviewedLine[], options: Options) {
  const byName = new Map<string, Category>();
  const resolved = rows.map(row => {
    if (row.categoryId !== 'create') return row;
    if (!row.canCreateCategory || !row.category || row.action !== 'new' || row.existing
        || !['purchase', 'installment', 'adjustment', 'refund'].includes(row.kind)) return { ...row, categoryId: '' };
    const name = normalized(row.category);
    const category = byName.get(name) ?? { id: crypto.randomUUID(), label: row.category.trim() };
    byName.set(name, category);
    return { ...row, categoryId: category.id };
  });
  const movements = buildImport(resolved, options);
  const categories = [...byName.values()];
  if (categories.length + movements.length > 300) throw new Error('Elegí hasta 300 registros por vez, incluidas las categorías nuevas.');
  if (new TextEncoder().encode(JSON.stringify({ movements, categories })).length > 250 * 1024) {
    throw new Error('El detalle seleccionado es muy grande. Confirmá menos filas por tanda.');
  }
  return { movements, categories };
}

export function compareLines(rows: ReviewedLine[], currency: Currency) {
  let selected = 0n, detected = 0n;
  const controls: string[] = [];
  for (const row of rows) {
    if (row.currency !== currency || !row.amountValue) continue;
    const amount = cents(row.amountValue);
    if (row.kind === 'control') controls.push(row.amountValue);
    if (!['purchase', 'installment', 'refund'].includes(row.kind)) continue;
    const delta = row.kind === 'refund' ? -amount : amount;
    detected += delta;
    const linked = row.existing ?? row.matches.find(m => m.id === row.action);
    if (linked) {
      if (linked.currency === currency && linked.amount && (!linked.cancelled || row.action === 'restore')
        && ['purchase', 'installment', 'refund'].includes(linked.kind)) {
        selected += cents(linked.amount) * (linked.kind === 'refund' ? -1n : 1n);
      }
    } else if (row.action !== 'skip') selected += delta;
  }
  return {
    detected: decimal(detected), selected: decimal(selected), controls,
    difference: controls.length === 1 ? decimal(cents(controls[0]!) - selected) : null,
  };
}

export function buildImport(rows: ReviewedLine[], options: Options, id = (): string => crypto.randomUUID()) {
  if (!options.cardId) throw new Error('Elegí una tarjeta para este resumen.');
  const changes = new Map<string, Movement>();
  const linked = new Set<string>();
  const statementCurrencies = new Set<Currency>();
  for (const row of rows) {
    if (row.action === 'skip') continue;
    if (row.existing) {
      if (row.existing.cancelled && row.action === 'restore') changes.set(row.existing.id, { ...row.existing, cancelled: false });
      continue;
    }
    if (row.issue || !row.currency || row.kind === 'other' || row.kind === 'subtotal') {
      throw new Error('Revisá los datos de las filas seleccionadas.');
    }
    const origin = { source: options.source, sourceId: options.sourceId, sourceRow: row.key };
    const paymentId = row.manual.find(({payment}) => row.action === 'payment:' + payment.id)?.payment.id;
    if (paymentId) {
      if (linked.has(paymentId)) throw new Error('Dos filas apuntan al mismo pago.');
      linked.add(paymentId);
    } else if (row.action !== 'new') {
      const replace = row.action.startsWith('replace:');
      const target = row.matches.find((item) => item.id === row.action.replace(/^replace:/, ''));
      if (!target) throw new Error('Volvé a elegir el movimiento a conciliar.');
      if (linked.has(target.id) && row.kind !== 'payment') throw new Error('Dos filas apuntan al mismo movimiento.');
      if (row.kind !== 'payment') linked.add(target.id);
      const current = changes.get(target.id) ?? target;
      const evidence = [...(current.evidence ?? []), origin];
      if (evidence.length > 8) throw new Error('Este movimiento ya tiene el máximo de referencias.');
      let updated: Movement = { ...current, evidence };
      if (current.unbilled && row.markBilled) updated.unbilled = false;
      if (replace) {
        if (current.certainty === 'confirmed' || row.kind === 'payment' || current.kind !== row.kind || current.splits?.length) {
          throw new Error('Este importe no se puede reemplazar automáticamente.');
        }
        updated = { ...updated, amount: row.amountValue, certainty: 'confirmed' };
        if (row.date && !updated.date) updated.date = row.date;
        if (row.holder && !updated.holder) updated.holder = row.holder;
        if (current.kind === 'statement') {
          updated.billed = row.amountValue;
          if (options.due) updated.due = options.due;
          if (options.close) updated.close = options.close;
        }
      }
      changes.set(updated.id, updated);
      continue;
    }
    if (row.kind === 'statement') {
      if (row.matches.length || statementCurrencies.has(row.currency)) throw new Error('Sólo puede haber un resumen por tarjeta, moneda y período.');
      statementCurrencies.add(row.currency);
    }
    const control = row.kind === 'payment' || row.kind === 'control';
    const movement: Movement = {
      ...origin, id: id(), label: row.label.trim(), amount: row.amountValue, currency: row.currency,
      kind: row.kind === 'payment' ? 'control' : row.kind, certainty: 'confirmed',
      cardId: options.cardId, period: options.period, excluded: options.historical || control,
      ...(row.date && { date: row.date }), ...(row.holder && { holder: row.holder }),
      ...(row.categoryId && !control && row.kind !== 'statement' && { categoryId: row.categoryId }),
      ...(control && { reconciled: !!paymentId }), ...(row.kind === 'payment' && { method: 'payment', paymentId }),
      ...(row.kind === 'statement' && { billed: row.amountValue }),
      ...((row.kind === 'statement' || row.kind === 'control') && options.due && { due: options.due }),
      ...((row.kind === 'statement' || row.kind === 'control') && options.close && { close: options.close }),
    };
    if (row.kind === 'installment') {
      movement.installment = row.installment;
      movement.total = row.total;
      movement.planId = movement.id;
    }
    const batch = row.project && !options.historical && row.kind === 'installment'
      ? installmentPlan(movement, id) : [movement];
    for (const item of batch) changes.set(item.id, item);
    if (changes.size > 300) throw new Error('Confirmá hasta 300 registros por vez, incluidas las cuotas futuras.');
  }
  if (!changes.size || changes.size > 300) throw new Error('Elegí entre 1 y 300 registros por vez.');
  return [...changes.values()];
}
