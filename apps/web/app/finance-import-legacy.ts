import { cents, decimal } from '@salarivo/finance';
import { importAmount, importDate, safeDescription, type TextPiece, type PdfPreview, type ImportLine } from './finance-import-lines.ts';

function span(row: TextPiece[], left = 0, right = Infinity) {
  return row.filter(t => t.x >= left && t.x < right).map(t => t.text.trim()).join(' ').trim();
}

// The fixed-width layout sometimes omits the first thousands separator.
// Amounts in the description (e.g. foreign-currency prices) are never billed columns.
function column(row: TextPiece[], usd: boolean) {
  const raw = span(row, usd ? 485 : 370, usd ? 580 : 485)
    .replace(/^(U\$S|\$)\s*/i, '').replace(/\s*\*$/, '').trim();
  if (!/^-?\d{1,13}(?:\.\d{3}){0,4},\d\d-?$/.test(raw)) return null;
  return importAmount(raw.replaceAll('.', ''));
}

export function legacyPreview(pages: TextPiece[][][]): PdfPreview | undefined {
  const front = pages[0]?.slice(0, 28).map(line => span(line)).join('\n') ?? '';
  const pair = front.match(/\bCIERRE\s+(\d\d? [a-z]{3}\.? \d\d)\s+VENCIMIENTO\s+(\d\d? [a-z]{3}\.? \d\d)\b/i);
  if (!pair || !/\bsantander\b/i.test(front) || !/\bvisa\b/i.test(front)
      || !/^Fecha Comprobante .*?\$ U\$S/im.test(front)) return;
  const result: PdfPreview = { bank: 'Santander', close: importDate(pair[1]!), due: importDate(pair[2]!), lines: [] };
  const totals = { ARS: 0n, USD: 0n };
  const counts = { ARS: 0, USD: 0 };
  let year = '', month = '', plastic = 1;
  for (const [p, page] of pages.entries()) {
    let inTable = false;
    for (const [i, row] of page.entries()) {
      const text = span(row);
      if (text.length > 700) continue;
      if (/^Fecha Comprobante .*?\$ U\$S/i.test(text)) { inTable = true; continue; }
      const statement = /\bSALDO ACTUAL\s+\$\s+\d/i.test(text);
      const subtotal = /^Tarjeta\s+\d{4}\s+Total Consumos\b/i.test(text);
      if (!statement && !inTable) continue;
      const prefix = span(row, 0, 120);
      // Statement dates use YY Month DD. A lone DD inherits YY Month,
      // including when a page break repeats the heading.
      const parts = prefix.match(/^(?:(\d\d) ([a-záéíóúñ]+)\.? )?(\d\d)(?: (\d{6})\s*[*a-z]?)?$/i);
      if (!parts && !statement && !subtotal) continue;
      if (parts?.[1]) { year = parts[1]; month = parts[2]!; }
      const date = parts && month ? importDate(parts[3] + ' ' + month + ' ' + year) : '';
      const detail = span(row, 120, 370);
      const quota = detail.match(/\bC\.\s*(\d{1,3})\/(\d{1,3})\b/i);
      const holder = 'Plástico ' + plastic;
      for (const currency of ['ARS','USD'] as const) {
        const parsed = column(row, currency === 'USD');
        if (!parsed) continue;
        const key = 'p' + (p + 1) + 'r' + (i + 1) + currency[0];
        const label = safeDescription(detail.replace(quota?.[0] ?? '', '')
          .replace(/(?:[A-Z]{3}\s*)?\s+\d+,\d{2}\s*$/,'').replace(/\d{7,}/g, '••••'));
        const base = { key, currency, date, amount: parsed.amount };
        if (statement) {
          result.lines.push({ ...base, label: 'Saldo actual', kind: 'statement',
            amount: parsed.negative ? '-' + parsed.amount : parsed.amount,
            warning: parsed.negative ? 'Saldo a favor. Revisá el signo' : undefined });
        } else if (subtotal) {
          totals[currency] += cents(parsed.amount) * (parsed.negative ? -1n : 1n);
          counts[currency]++;
          result.lines.push({ ...base, label: 'Subtotal ' + holder, holder, kind: 'subtotal',
            amount: parsed.negative ? '-' + parsed.amount : parsed.amount });
        } else if (parts?.[4]) {
          const item: ImportLine = { ...base, label, holder, kind: parsed.negative ? 'refund' : quota ? 'installment' : 'purchase' };
          if (quota && !parsed.negative) { item.installment = +quota[1]!; item.total = +quota[2]!; }
          if (!date) item.warning = 'Fecha sin reconocer';
          result.lines.push(item);
        } else {
          const kind = /^su pago\b/i.test(label) ? 'payment' : parsed.negative ? 'other' : 'adjustment';
          result.lines.push({ ...base, label, kind, warning: kind === 'other' ? 'Crédito del resumen anterior' : !date ? 'Sin fecha de operación' : undefined });
        }
      }
      if (subtotal) plastic++;
    }
  }
  for (const currency of ['ARS','USD'] as const) {
    if (counts[currency] && counts[currency] === plastic - 1) {
      result.lines.push({ key: 'control' + currency, currency, label: 'Total de consumos', kind: 'control',
        amount: decimal(totals[currency]), date: '', warning: totals[currency] < 0n ? 'Saldo a favor. Revisá el signo' : undefined });
    }
  }
  return result;
}
