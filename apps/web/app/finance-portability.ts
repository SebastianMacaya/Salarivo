import { addMonths, financeSummary, initialRecordLimit, type FinanceChanges, type FinanceData, type FinanceRecords } from '@salarivo/finance';

export const collections: Record<keyof FinanceRecords, string> = {
  relations: 'Vínculos y conciliaciones',
  leases: 'Alquileres', habits: 'Hábitos de consumo', habitEvents: 'Operaciones de seguimiento',
  accounts: 'Cuentas', balances: 'Saldos', movements: 'Movimientos', payments: 'Pagos y cobros',
  transfers: 'Transferencias', cards: 'Tarjetas', categories: 'Categorías', loans: 'Préstamos',
  budgets: 'Presupuestos', rates: 'Cotizaciones', settings: 'Configuración', rules: 'Reglas', scenarios: 'Escenarios',
};
export type ExportKind = keyof FinanceRecords | 'expenses' | 'income' | 'installments' | 'projections';
export const exportOptions: Record<ExportKind, string> = {
  ...collections, expenses: 'Gastos y consumos', income: 'Ingresos', installments: 'Cuotas', projections: 'Proyecciones',
};

function cell(value: unknown) {
  let raw = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Prevent formulas even when the merchant or another free-text field starts with whitespace.
  if (/^\s*[=+@\-\uFF1D\uFF0B\uFF0D\uFF20]/u.test(raw) && !/^-\d+([.]\d+)?$/.test(raw)) raw = "'" + raw;
  return '"' + raw.replaceAll('"', '""') + '"';
}

const names: Record<string, string> = {
  period: 'Período', label: 'Descripción', kind: 'Tipo', amount: 'Importe', currency: 'Moneda',
  certainty: 'Certeza', due: 'Vencimiento', date: 'Fecha', included: 'Incluido', reference: 'Referencia',
  merchant: 'Comercio', installment: 'Cuota', total: 'Total', notes: 'Notas', source: 'Origen', at: 'Instante',
  remaining: 'Pendiente', status: 'Estado', paid: 'Pagado', projected: 'Proyectado', reason: 'Motivo',
  createdAt: 'Creación', updatedAt: 'Actualización', holder: 'Titular o adicional', referenceDate: 'Fecha de referencia',
};

export function financeCsv(data: FinanceData, kind: ExportKind, period: string, all: boolean) {
  const periods = all ? [...new Set([...data.movements, ...data.budgets].map(m => m.period))].sort() : [period];
  const rows: Record<string, unknown>[] = [];
  if (kind === 'projections') {
    for (const month of all ? Array.from({length:12}, (_, i) => addMonths(period, i)) : [period]) {
      const summary = financeSummary(data, month);
      for (const currency of ['ARS','USD'] as const) {
        const v = summary[currency];
        rows.push({ period: month, currency, Base: v.opening, 'Ingreso esperado': v.expected,
          Compromisos: v.pending, Estimados: v.estimated, Reserva: v.reserve, projected: v.projected,
          Parcial: v.partial, 'Sin importe': v.unknown });
      }
    }
  } else if (kind === 'movements' || kind === 'expenses' || kind === 'income' || kind === 'installments' || kind === 'budgets') {
    const categories = new Map(data.categories.map(c => [c.id,c.label]));
    const cards = new Map(data.cards.map(c => [c.id,c.label]));
    for (const month of periods) {
      const summary = financeSummary(data, month);
      if (kind === 'budgets') {
        for (const b of summary.budgets) rows.push({ ...b });
        continue;
      }
      for (const row of summary.items) {
        if (kind === 'expenses' && !['expense','purchase','installment','refund','adjustment'].includes(row.kind)) continue;
        if (kind === 'income' && row.kind !== 'income') continue;
        if (kind === 'installments' && !['installment','loan'].includes(row.kind)) continue;
        rows.push({
          Categoría: categories.get(row.categoryId ?? ''), Tarjeta: cards.get(row.cardId ?? ''), ...row });
      }
    }
  } else {
    for (const row of data[kind] ?? []) rows.push({ ...row });
  }
  if (!rows.length) return '';
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const header = keys.map(key => cell(names[key] ?? key)).join(';');
  return '\uFEFF' + header + '\r\n' + rows.map(row => keys.map(key => cell(row[key])).join(';')).join('\r\n');
}

export function portableBook(data: FinanceData) {
  const { revision, quotes, receipts, ...changes } = data;
  // Payroll documents remain in their own lifecycle, never packaged with a finance backup.
  return JSON.stringify({ format: 'salarivo-finance-v1', changes, revision,
    references: { receipts: receipts.length, quotes: quotes.length } });
}

export function readInitialBook(raw: string): {changes: FinanceChanges; counts: string[]} {
  const value = JSON.parse(raw);
  if (value?.format !== 'salarivo-finance-v1' || !value.changes || typeof value.changes !== 'object') throw new Error();
  let records = 0;
  const counts: string[] = [];
  for (const [key, rows] of Object.entries(value.changes)) {
    if (!Object.hasOwn(collections, key) || !Array.isArray(rows)) throw new Error();
    records += rows.length;
    if (records > initialRecordLimit || !rows.every(r => r && typeof r.id === 'string')) throw new Error();
    if (rows.length) counts.push(collections[key as keyof FinanceRecords] + ' · ' + rows.length);
  }
  if (!records) throw new Error();
  return { changes: value.changes, counts };
}
