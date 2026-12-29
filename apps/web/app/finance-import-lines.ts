import type { Currency } from '@salarivo/finance/model';
import { cents, decimal } from '@salarivo/finance';
import { legacyPreview } from './finance-import-legacy.ts';
import { statementIdentity } from './finance-card-match.ts';
import type { Sheet, SheetRow } from './finance-import-xlsx.ts';

export const lineKinds = {
  purchase: 'Compra', installment: 'Cuota', refund: 'Reintegro o bonificación',
  adjustment: 'Impuesto, interés o cargo', payment: 'Pago informado',
  subtotal: 'Subtotal', control: 'Control de consumos', statement: 'Total a pagar', other: 'Revisar',
};
export type LineKind = keyof typeof lineKinds;
export type ImportLine = {
  key: string; label: string; date: string; currency: Currency | ''; amount: string;
  kind: LineKind; installment?: number; total?: number; category?: string; holder?: string;
  period?: string; warning?: string;
};
export const columns = {
  date: 'Fecha de compra', label: 'Descripción', amount: 'Importe', currency: 'Moneda',
  ars: 'Importe ARS', usd: 'Importe USD', kind: 'Tipo', category: 'Categoría',
  installment: 'Cuota actual', total: 'Total de cuotas', holder: 'Titular o adicional', period: 'Período del resumen',
};
export type Column = keyof typeof columns;
export type Mapping = Partial<Record<Column, number>>;

export function normalized(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}0-9]+/gu, ' ').trim();
}

export function safeDescription(value: string) {
  return value.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/(?:\d[ .-]?){12,}\d/g, '••••').trim();
}

// No parseFloat or guessing that empty / malformed cells mean zero.
export function importAmount(input: string, numericCell = false) {
  if (input.length > 64) return null;
  let value = input.trim().replace(/^(ARS|USD|U\$S|US\$|\$)\s*|\s*(ARS|USD|U\$S|US\$|\$)$/gi, '');
  const negative = /^-|\-$|^\(.*\)$/.test(value);
  if (negative) value = value.startsWith('(') ? value.slice(1, -1) : value.replace(/^-|-$/, '').trim();
  // Excel numeric cells use an invariant decimal point. For example 1.234
  // is a fractional cent, never the text-format amount of 1234 pesos.
  if (numericCell) value = value.replace(/(\.\d\d)0+$/, '$1');
  else if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)) value = value.replaceAll('.', '');
  const match = value.match(/^(\d{1,16})(?:[,.](\d{1,2}))?$/);
  return match ? { amount: match[1]!.replace(/^0+(?=\d)/, '') + '.' + (match[2] ?? '').padEnd(2, '0'), negative } : null;
}

function currencyFor(text: string): Currency | '' {
  const usd = /U\$S|US\$|\b(?:USD|d[oó]lar(?:es)?)\b/i.test(text);
  const ars = /\b(?:ARS|pesos?)\b/i.test(text);
  if (usd) return ars ? '' : 'USD';
  return /\$/.test(text) || ars ? 'ARS' : '';
}

function validDate(iso: string) {
  const date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : '';
}

export function importDate(input: string, date1904 = false) {
  const text = input.trim();
  if (/^\d{4}-\d\d-\d\d(?:T00:00:00)?$/.test(text)) return validDate(text.slice(0, 10));
  if (/^\d{5}(?:\.\d+)?$/.test(text)) {
    const offset = Number(text.split('.')[0]);
    return new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + offset * 86400000).toISOString().slice(0, 10);
  }
  const parts = normalized(text).split(' ');
  if (parts.length !== 3 || !/^\d{1,2}$/.test(parts[0]!) || !/^(?:\d\d|\d{4})$/.test(parts[2]!)) return '';
  const month = parts[1]!;
  const monthNumber = /^\d{1,2}$/.test(month) ? +month : ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'].indexOf(month.slice(0, 3).replace(/^set$/, 'sep')) + 1;
  const year = parts[2]!.length === 2 ? (+parts[2]! < 70 ? '20' : '19') + parts[2] : parts[2];
  return validDate(year + '-' + String(monthNumber).padStart(2, '0') + '-' + parts[0]!.padStart(2, '0'));
}

const patterns: Record<Column, RegExp> = {
  label: /^(?:comercio|descripcion|establecimiento|detalle|concepto|movimiento|consumo(?! (?:ars|usd|pesos|dolares))|proveedor|nombre|merchant)\b/,
  date: /^(?:fecha|dia|date)(?: (?:de )?(?:compra|consumo|operacion|movimiento|transaccion))?$/,
  currency: /^(?:moneda|divisa|currency)$/,
  ars: /^(?:(?:importe|monto|valor|consumo|cuota)(?: en)? )?(?:ars|pesos?)$/,
  usd: /^(?:(?:importe|monto|valor|consumo|cuota)(?: en)? )?(?:usd|dolares?|u s)$/,
  amount: /^(?:importe|monto|valor|amount)(?: (?:de )?(?:la )?cuota)?$/,
  kind: /^(?:tipo|clase|tipo de movimiento)$/,
  category: /^(?:categoria|rubro|etiqueta|clasificacion)\b/,
  installment: /^(?:cuotas?|nro cuota|numero de cuota)(?: actual| n| nro)?$/,
  total: /^(?:total (?:de )?cuotas|cantidad (?:de )?cuotas|cuotas totales)$/,
  holder: /^(?:titular|adicional|persona|titular adicional)$/,
  period: /^(?:periodo|mes|vencimiento|fecha de vencimiento)(?: del? resumen| financiero| presupuestario)?$/,
};

export function inferMapping(header: SheetRow) {
  const mapping: Mapping = {};
  for (const column of Object.keys(columns) as Column[]) {
    const index = header.cells.findIndex((cell) => cell && patterns[column].test(normalized(cell)));
    if (index >= 0) mapping[column] = index;
  }
  return mapping;
}

export function inferHeader(sheet: Sheet) {
  let best = 0, score = -1;
  sheet.rows.slice(0, 50).forEach((row, index) => {
    const mapping = inferMapping(row);
    const rank = Object.keys(mapping).length + (mapping.label === undefined ? 0 : 2);
    if (rank > score) { best = index; score = rank; }
  });
  return best;
}

function classify(description: string, negative: boolean, installment?: number): LineKind {
  const value = normalized(description);
  if (/^(?:total (?:a pagar|del resumen)|saldo actual|importe a pagar)\b/.test(value)) return 'statement';
  if (/^total (?:de )?consumos\b/.test(value)) return 'control';
  if (/^(?:sub ?total|total(?:es)?|saldo anterior|pago minimo|tarjeta \d+ total|saldo financiado)\b/.test(value)) return 'subtotal';
  if (/^(?:su pago|pagos?|abono de saldo|pago recibido|debito automatico de tarjeta)\b/.test(value)) return 'payment';
  if (negative || /\b(?:reintegro|bonificacion|devolucion|reembolso|credito a favor|anulacion)\b/.test(value)) return 'refund';
  if (/^(?:iva|comision|impuesto|imp|interes(?:es)?|percepcion|sellos|iibb|ajuste|db|cargo de|saldo previo)\b/.test(value)) return 'adjustment';
  return installment || /^cuota\b/.test(value) ? 'installment' : 'purchase';
}

function quota(label: string) {
  return label.match(/(?:\b(?:cuota|c)\.?\s*|\s|^)(\d{1,3})\s*(?:\/|de)\s*(\d{1,3})\b/i);
}

export function sheetLines(sheet: Sheet, index: number, header: number, mapping: Mapping): ImportLine[] {
  return sheet.rows.slice(header + 1).flatMap(({ cells, row, numeric }) => {
    const field = (key: Column) => cells[mapping[key] ?? -1] ?? '';
    const label = safeDescription(field('label'));
    const rawDate = field('date');
    const date = importDate(rawDate, sheet.date1904);
    const rawPeriod = field('period');
    const month = rawPeriod.match(/^(0?[1-9]|1[0-2])[/-](\d{4})$/);
    const period = month ? month[2] + '-' + month[1]!.padStart(2, '0')
      : /^\d{4}-(?:0[1-9]|1[0-2])$/.test(rawPeriod) ? rawPeriod : importDate(rawPeriod, sheet.date1904).slice(0, 7);
    const parts = quota(field('installment')) ?? quota(label);
    const installment = +(parts?.[1] ?? field('installment')) || undefined;
    const total = +(parts?.[2] ?? field('total')) || undefined;
    const separate = mapping.ars !== undefined || mapping.usd !== undefined;
    const amounts: [Column, Currency | ''][] = [];
    if (mapping.ars !== undefined) amounts.push(['ars', 'ARS']);
    if (mapping.usd !== undefined) amounts.push(['usd', 'USD']);
    if (!separate) amounts.push(['amount', currencyFor(field('currency') || field('amount'))]);
    if (!label && !amounts.some(([key]) => field(key))) return [];
    return amounts.filter(([key], i) => field(key) || (!i && !field('usd'))).map(([key, currency]) => {
      const raw = field(key);
      const parsed = importAmount(raw, numeric?.has(mapping[key]!));
      const statedCurrency = currencyFor(raw);
      const byLabel = classify(label, !!parsed?.negative, installment);
      const fieldKind = classify(field('kind'), false);
      const kind = field('kind') && fieldKind !== 'purchase' && (byLabel === 'purchase' || byLabel === 'refund') ? fieldKind : byLabel;
      const warning = currency && statedCurrency && currency !== statedCurrency ? 'La moneda no coincide con el importe'
        : rawDate && !date ? 'Fecha sin reconocer' : rawPeriod && !period ? 'Revisá el período'
        : parsed?.negative && (kind === 'statement' || kind === 'control') ? 'Saldo a favor. Revisá el signo' : undefined;
      // The physical amount column identifies the same cell even if a user
      // remaps a dual-currency workbook as one generic amount column.
      return { key: 's' + (index + 1) + 'r' + row + 'c' + ((mapping[key] ?? -1) + 1), label, currency, date, period, kind,
        amount: parsed?.negative && (kind === 'statement' || kind === 'control') ? '-' + parsed.amount : parsed?.amount ?? '',
        category: safeDescription(field('category')), holder: safeDescription(field('holder')),
        installment, total, warning };
    });
  });
}

export type TextPiece = { x: number; y: number; width: number; text: string };
export function groupByLine(pieces: TextPiece[]) {
  const lines: TextPiece[][] = [];
  for (const piece of pieces.sort((a, b) => b.y - a.y)) {
    const last = lines.at(-1);
    if (!last || Math.abs(piece.y - last[0]!.y) > 2) lines.push([piece]);
    else last.push(piece);
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

export type PdfPreview = { lines: ImportLine[]; close?: string; due?: string; bank?: string };

function printedMoney(piece: TextPiece) {
  const match = piece.text.trim().match(/^(-?)\s*(U\$S|US\$|\$)\s*(-?[\d.]+,\d{2}-?)$/i);
  if (!match) return null;
  const parsed = importAmount(match[1]! + match[3]!);
  const currency: Currency = match[2] === '$' ? 'ARS' : 'USD';
  return parsed && { ...parsed, currency, x: piece.x };
}

// The modern summary uses three different monetary columns on its cover,
// six dates and separate tables for purchases and other account activity.
// Never feed its minimum payment or the hypothetical plans into the ledger.
function santanderPreview(pages: TextPiece[][][]): PdfPreview | undefined {
  const cover = pages[0];
  if (!cover) return;
  const asText = (row: TextPiece[]) => row.map(p => p.text.trim()).join(' ').trim();
  const heading = normalized(cover.map(asText).join(' '));
  if (!heading.includes('total a pagar') || !heading.includes('minimo a pagar')
      || !heading.includes('cierre vencimiento cierre vencimiento')) return;
  const preview: PdfPreview = { lines: [], bank: 'Santander' };
  let amounts = false, dates = false;
  for (const [i, line] of cover.entries()) {
    const words = normalized(asText(line));
    if (words.includes('minimo a pagar')) amounts = true;
    if (words.includes('anterior anterior actual actual')) dates = true;
    if (amounts) {
      for (const piece of line) {
        const parsed = printedMoney(piece);
        if (!parsed || parsed.x > 360 || (parsed.currency === 'ARS' ? parsed.x > 180 : parsed.x < 180)) continue;
        preview.lines.push({
          key: 'p1r' + (i + 1) + (parsed.currency === 'ARS' ? 'A' : 'U'),
          kind: 'statement', label: 'Total a pagar', date: '', currency: parsed.currency,
          amount: (parsed.negative ? '-' : '') + parsed.amount,
          warning: parsed.negative ? 'Saldo a favor. Revisá el signo' : undefined,
        });
      }
      if (preview.lines.length) amounts = false;
    }
    if (dates) {
      const actual = line.filter(p => /^\d{2}\/\d{2}\/(?:\d{2}|\d{4})$/.test(p.text.trim()));
      if (actual.length === 6) {
        preview.close = importDate(actual[2]!.text) || undefined;
        preview.due = importDate(actual[3]!.text) || undefined;
        dates = false;
      }
    }
  }
  let section: 'charges' | 'payments' | 'taxes' | undefined;
  let chargesStarted = false;
  const cards = new Map<string, string>();
  let holder = '';
  let visa = false;
  for (const [page, rows] of pages.entries()) {
    let date = '';
    for (const [i, line] of rows.entries()) {
      const text = asText(line);
      if (/\bvisa\b/i.test(text)) visa = true;
      if (!page || text.length > 800) continue;
      const words = normalized(text);
      if (/^total consumido\b/.test(words)) {
        // There is one "Total consumido" per card, with amounts in columns
        // on the next two lines. A missing card amount is not a zero.
        const expected = words.match(/\btotal consumido\b/g)!.length;
        const amounts = rows.slice(i + 1, i + 3).flatMap(row => row.map(printedMoney));
        for (const currency of ['ARS','USD'] as const) {
          const values = amounts.filter(value => value?.currency === currency);
          if (values.length !== expected) continue;
          const sum = values.reduce((total, value) => total + cents(value!.amount) * (value!.negative ? -1n : 1n), 0n);
          preview.lines.push({
            key: 'p' + (page + 1) + 'r' + (i + 1) + (currency === 'ARS' ? 'A' : 'U'),
            label: 'Total consumido', kind: 'control', date: '', currency, amount: decimal(sum),
            warning: sum < 0n ? 'Saldo a favor. Revisá el signo' : undefined,
          });
        }
        continue;
      }
      const card = words.match(/\bvisa\b.*\ben (\d{4})\b/);
      if (card) {
        // Use the masked card suffix only in this file's transient lookup.
        // Neither a person's identity nor the printed digits leave the parser.
        if (!cards.has(card[1]!)) cards.set(card[1]!, 'Plástico ' + (cards.size + 1));
        holder = cards.get(card[1]!)!;
        date = '';
      }
      if (/fecha descripcion\b/.test(words)) {
        section = /comprobante|cuota/.test(words) ? 'charges' : chargesStarted ? 'taxes' : 'payments';
        if (section === 'charges') chargesStarted = true;
        date = '';
        continue;
      }
      if (/^(?:financia|simul|pago minimo|minimo a pagar|total a pagar|opciones de pago|plan v|tasas|informacion|proximos vencimientos|saldo del resumen anterior)/.test(words)) {
        section = undefined;
        date = '';
        continue;
      }
      if (!card && /^(?:tarjeta|consumos|movimientos de)\b/.test(words)) {
        holder = /\badicional\b/.test(words) ? 'Adicional' : /\btitular\b/.test(words) ? 'Titular' : '';
        date = '';
      }
      if (!section) continue;
      const operatingDate = line.find(p => p.x < 95 && /^\d{1,2}\/\d{1,2}\/(?:\d\d|\d{4})$/.test(p.text.trim()));
      if (operatingDate) date = importDate(operatingDate.text);
      if (/^(?:saldo anterior|saldo previo|sub ?total|total(?:es)?)\b/.test(words)) {
        if (/^sub ?total\b/.test(words)) section = undefined;
        date = '';
        continue;
      }
      const parsed = line.map(printedMoney).filter(m => !!m && m.x >= 345);
      if (!parsed.length) continue;
      const description = safeDescription(asText(line.filter(p => p.x >= 94 && p.x < (section === 'charges' ? 240 : 345))));
      if (!description || /^(?:saldo anterior|saldo previo|subtotal|total|pago minimo)\b/.test(normalized(description))) continue;
      const parts = section === 'charges' ? quota(asText(line.filter(p => p.x >= 240 && p.x < 298))) : null;
      for (const entry of parsed) {
        if (!entry) continue;
        let kind = classify(description, entry.negative, parts ? +parts[1]! : undefined);
        // Credits in the previous-balance block adjust that balance, not the
        // current cycle's consumption. Their exact cause needs confirmation.
        if (section === 'payments' && kind !== 'payment') kind = 'other';
        if (section === 'taxes' && kind === 'purchase') kind = 'adjustment';
        if (kind === 'subtotal' || kind === 'statement') continue;
        preview.lines.push({
          key: 'p' + (page + 1) + 'r' + (i + 1) + (entry.currency === 'ARS' ? 'A' : 'U'),
          label: description, currency: entry.currency, kind, amount: entry.amount, date,
          holder: section === 'charges' ? holder : undefined,
          installment: parts ? +parts[1]! : undefined, total: parts ? +parts[2]! : undefined,
          warning: date ? undefined : 'Sin fecha de operación',
        });
      }
    }
  }
  if (!visa) throw new Error('UNSUPPORTED_STATEMENT');
  return preview;
}

const datePattern = /^(\d{1,2}[./ -]+(?:\d{1,2}|[a-zA-Z]{3,10})[./ -]+(?:\d{4}|\d{2}))\s+/;
const amountPattern = /(?:^|\s)(-?\d{1,3}(?:\.\d{3})+,\d\d-?|-?\d+[,.]\d\d-?)$/;
export function statementLines(pages: TextPiece[][]): PdfPreview {
  return parseStatement(pages.map(groupByLine));
}

export function statementReview(pages: TextPiece[][]) {
  const grouped = pages.map(groupByLine);
  const preview = parseStatement(grouped);
  return { preview, identity: statementIdentity(grouped, preview.bank) };
}

function parseStatement(grouped: TextPiece[][][]): PdfPreview {
  const modern = santanderPreview(grouped);
  if (modern) return modern;
  const legacy = legacyPreview(grouped);
  if (legacy) return legacy;
  const result: PdfPreview = { lines: [] };
  let headerUsd: number | undefined;
  let headerArs: number | undefined;
  let holder = '';
  let visa = false;
  for (const [pageIndex, rows] of grouped.entries()) {
    for (const [i, line] of rows.entries()) {
      const text = line.map((item) => item.text.trim()).join(' ').trim();
      if (/\bvisa\b/i.test(text)) visa = true;
      if (!pageIndex && i < 14 && !/\d/.test(text) && /\bsantander\b/i.test(text)) result.bank = 'Santander';
      if (text.length > 800) continue;
      const dates = text.matchAll(/\b(cierre|vto\.?|vencimiento)\s*:?\s*(\d{1,2}[./ -]*(?:\d{1,2}|[a-z]{3,10})[./ -]*(?:\d{4}|\d{2}))\b/gi);
      for (const date of dates) {
        if (/(?:pr[oó]ximo|anterior)\s+$/i.test(text.slice(0, date.index))) continue;
        const value = importDate(date[2]!.replace(/([a-z]+)/i, ' $1 '));
        if (value) result[/cierre/i.test(date[1]!) ? 'close' : 'due'] ??= value;
      }
      if (/\bpesos\b/i.test(text) && /d[oó]lares/i.test(text) && !amountPattern.test(text)) {
        const ars = line.find((piece) => /\bpesos\b/i.test(piece.text));
        const usd = line.find((piece) => /d[oó]lares/i.test(piece.text));
        if (ars && usd && ars !== usd) { headerArs = ars.x + ars.width; headerUsd = usd.x + usd.width; }
      }
      if (/^(?:tarjeta|consumos)\b/i.test(text) && !amountPattern.test(text)) {
        holder = /\badicional\b/i.test(text) ? 'Adicional' : /\btitular\b/i.test(text) ? 'Titular' : '';
      }
      const dateText = text.match(datePattern);
      const tail = text.match(amountPattern);
      if (!tail) continue;
      let description = text.slice(dateText?.[0].length ?? 0, tail.index).trim().replace(/^(?:\d{4,10}[*Kk]?\s+)?(?:[*Kk]\s+)?/, '');
      const installment = quota(description);
      const classification = classify(description, !!importAmount(tail[1]!)?.negative, !!installment ? +installment[1]! : undefined);
      if (!dateText && !['subtotal','control','statement','payment','adjustment','refund'].includes(classification)) continue;
      const summary = ['subtotal', 'control', 'statement'].includes(classification);
      const previous = summary ? description.match(amountPattern) : null;
      if (previous) description = description.slice(0, previous.index).trim();
      const amounts = previous ? [previous[1]!, tail[1]!] : [tail[1]!];
      const date = dateText ? importDate(dateText[1]!) : '';
      const last = line.at(-1)!;
      for (const [n, value] of amounts.entries()) {
        const parsed = importAmount(value);
        const stated = currencyFor(description);
        let currency: Currency | '' = previous ? (n === 0 ? 'ARS' : 'USD') : stated;
        if (!previous && headerArs !== undefined && headerUsd !== undefined) {
          const x = last.x + last.width;
          const ars = Math.abs(x - headerArs), usd = Math.abs(x - headerUsd);
          if (Math.min(ars, usd) < 38 && Math.abs(ars - usd) > 8) currency = ars < usd ? 'ARS' : 'USD';
        }
        const warning = parsed?.negative && summary ? 'Saldo a favor. Revisá el signo'
          : !previous && stated && currency !== stated ? 'Verificá la moneda de liquidación'
          : dateText && !date ? 'Fecha sin reconocer' : !dateText && !summary ? 'Sin fecha de operación' : undefined;
        result.lines.push({
          key: 'p' + (pageIndex + 1) + 'r' + (i + 1) + (previous ? (n === 0 ? 'A' : 'U') : ''),
          label: safeDescription(description), amount: parsed?.negative && summary ? '-' + parsed.amount : parsed?.amount ?? '', currency, date, holder,
          kind: classification, installment: installment ? +installment[1]! : undefined, total: installment ? +installment[2]! : undefined,
          warning,
        });
      }
    }
  }
  if (!visa) throw new Error('UNSUPPORTED_STATEMENT');
  return result;
}
