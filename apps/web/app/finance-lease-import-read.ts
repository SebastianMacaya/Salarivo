import { groupByLine, importAmount, importDate, normalized, safeDescription } from './finance-import-lines.ts';
import { extractFinancePdf, readFinancePages } from './finance-import-read.ts';
import { importLimits } from './finance-import-xlsx.ts';
import type { HousingLine } from '@salarivo/finance/model';

export type Field = 'initialAmount' | 'start' | 'end' | 'dueDay' | 'frequency' | 'index' | 'agency' |
  'currency' | 'deposit' | 'conditions' | 'period' | 'due' | 'total';
export type Suggestion = { value: string; page: number };
export type Part = HousingLine['part'] | 'credit';
export type Charge = { page?: number; row: number; label: string; part: Part; amount: string };
export type Suggestions = {
  fields: Partial<Record<Field, Suggestion>>;
  ambiguous: Field[];
  charges: Charge[];
};
export type LeaseMode = 'statement' | 'contract';

const standardDate = /\b(?:\d{4}-\d\d-\d\d|\d{1,2}[-/.]\d{1,2}[-/.](?:\d\d|\d{4})|\d{1,2}\s+(?:de\s+)?[a-z]{3,10}\s+(?:de\s+)?\d{4})\b/gi;
const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const amountEnd = /((?:[-(]\s*)?(?:ARS|USD|US\$|U\$S|\$)?\s*-?\s*(?:\d{1,3}(?:\.\d{3}){1,5}|\d{1,16})(?:[,.]\d\d?)?\s*[-)]?)\s*(?:ARS|USD|pesos?)?$/i;
const amountMention = /(?:ARS|USD|US\$|U\$S|\$|pesos?|d[oó]lares?)\s*((?:\d{1,3}(?:\.\d{3}){1,5}|\d{1,16})(?:[,.]\d\d?)?)(?![\d,.]\d)/i;
const priceWords = /\b(?:canon|alquiler|locacion|precio|renta|importe inicial)\b/;
const terms = /\b(?:ajustes?|actualiza\w*|increment\w*|aumento\w*|indexa\w*|reajuste\w*|clausula economica)\b/;
const frequencies = ['mensual','bimestral','trimestral','cuatrimestral','','semestral','','','','','','anual'];

function period(words: string) {
  const numeric = words.match(/\b(20\d\d) (0?[1-9]|1[0-2])\b/);
  if (numeric) return numeric[1] + '-' + numeric[2].padStart(2, '0');
  const direct = words.match(/\b([a-z]{3,10}|0?[1-9]|1[0-2]) (?:de )?(20\d\d)\b/);
  if (!direct) return '';
  const month = /^\d+$/.test(direct[1]) ? Number(direct[1]) : months.indexOf(direct[1].slice(0,3).replace(/^set$/, 'sep')) + 1;
  return month ? direct[2] + '-' + String(month).padStart(2, '0') : '';
}

export function chargePart(label: string): Part {
  const words = normalized(label);
  if (/\b(?:bonific\w*|descuent\w*|credito|a favor|reintegro)\b/.test(words)) return 'credit';
  if (/\b(?:ajustes?|comisi\w*|impuestos?|administr\w*|otros?|saldos?|interes\w*|punitorios?)\b/.test(words)) return 'other';
  if (/\b(?:expensas?|gastos comunes)\b/.test(words)) return 'fee';
  if (/\b(?:agua|luz|gas|municip\w*|servicios?|abl|aysa|electricidad|energia|internet|seguro|cochera)\b/.test(words)) return 'service';
  return priceWords.test(words) ? 'rent' : 'other';
}

function contractFields(line: string, words: string, dates: string[], suggest: (field: Field, value?: string) => void) {
  const start = /\b(?:inicio|comien\w*|inicia\w*|desde|vigencia|a partir del)\b/.test(words);
  if (start) suggest('start', dates[0]);
  if (/\b(?:fin|final\w*|hasta|culmina\w*|extingu\w*|termina\w*|vencimiento del contrato)\b/.test(words)) {
    suggest('end', dates[start ? 1 : 0]);
  }
  const due = words.match(/\b(?:vencimiento|vence|vto|pag\w* (?:el|hasta el)|del \d{1,2} al) (?:el |dia )*(\d{1,2})\b/);
  if (due && !dates.length && Number(due[1]) >= 1 && Number(due[1]) <= 31) suggest('dueDay', String(Number(due[1])));
  const deposit = /\bdeposito\b/.test(words);
  const amount = line.match(amountMention)?.[1] ?? line.match(amountEnd)?.[1];
  const parsed = amount && importAmount(amount.trim());
  if (parsed && !parsed.negative && !dates.length && !/\b(?:multa|penalidad|ejemplo|intereses|comision)\b/.test(words)) {
    if (deposit) suggest('deposit', parsed.amount);
    else if (priceWords.test(words) && !terms.test(words)) suggest('initialAmount', parsed.amount);
  }
  if (terms.test(words) || /^(?:indice|frecuencia|periodicidad)\b/.test(words)) {
    const every = words.match(/\bcada (\d{1,3}) meses?\b/)?.[1];
    const frequency = frequencies.findIndex(v => v && words.includes(v));
    if (every) suggest('frequency', every);
    else if (frequency >= 0) suggest('frequency', String(frequency + 1));
    if (/\bipc\b|indice de precios al consumidor/.test(words)) suggest('index', 'ipc');
    if (/\bicl\b|indice (?:de|para) contratos? de locacion/.test(words)) suggest('index', 'icl');
    if (line.length > 25) suggest('conditions', line.slice(0, 450));
  }
}

// Only modest, page-local hints reach the review screen. Treat ambiguous
// values as missing. Raw pages and OCR content are never persisted by the UI.
export function leaseSuggestions(pages: string[], mode: LeaseMode): Suggestions {
  const fields: Suggestions['fields'] = {};
  const ambiguous = new Set<Field>();
  const charges: Charge[] = [];
  let rows = 0, characters = 0;
  if (pages.length > importLimits.pages) throw new Error('SIZE');
  pages.forEach((page, i) => {
    if ((characters += page.length) > importLimits.characters) throw new Error('SIZE');
    const suggest = (field: Field, value?: string) => {
      if (!value || ambiguous.has(field)) return;
      if (fields[field] && fields[field]?.value !== value) {
        delete fields[field];
        ambiguous.add(field);
      } else if (!fields[field]) fields[field] = { value, page: i + 1 };
    };
    for (const raw of page.split(/\r?\n/)) {
      if (++rows > importLimits.rows) throw new Error('SIZE');
      if (!raw || raw.length > 1200) continue;
      const line = safeDescription(raw).replace(/\s+/g, ' ');
      const words = normalized(line);
      const usd = /U\$S|US\$|\b(?:USD|d[oó]lares?)\b/i.test(line);
      if (usd) suggest('currency', 'USD');
      if (/\b(?:ARS|pesos?)\b/i.test(line) || !usd && /\$\s*\d/.test(line)) suggest('currency', 'ARS');
      const agency = line.match(/^(?:inmobiliaria|administraci[oó]n)\b\s*[:–-]?\s*(.{2,120})$/i);
      if (agency && !/\d|\$/.test(agency[1])) suggest('agency', agency[1]);
      const dates = (line.match(standardDate) ?? []).map(s => importDate(s.replace(/\s+de\s+/gi,' '))).filter(Boolean);
      if (mode === 'contract') {
        contractFields(line, words, dates, suggest);
        continue;
      }
      if (/^(?:periodo|mes|liquidacion|correspondiente)\b/.test(words)) {
        suggest('period', period(words));
        continue;
      }
      if (/\b(?:vencimiento|vence|vto|venc)\b/.test(words)) {
        suggest('due', dates[0]);
        continue;
      }
      if (dates.length || !/^[a-z]/.test(words) || /^(?:sub ?total|pagina|cuit|cbu|alias|domicilio|direccion|telefono|tel|dni|cliente|propiedad|unidad|cuenta|factura|recibo|deposito|garantia|contrato|saldo final)\b/.test(words)) continue;
      const match = line.match(amountEnd);
      if (!match || !match.index) continue;
      const parsed = importAmount(match[1].replace(/(?:ARS|USD|U\$S|US\$|\$)\s*/gi,'').replaceAll(' ',''));
      if (!parsed) continue;
      if (/^(?:total|importe total|monto total|a pagar)\b/.test(words)) {
        if (!parsed.negative) suggest('total', parsed.amount);
        continue;
      }
      const label = line.slice(0,match.index).replace(/[\s:.\-·]+$/,'');
      if (!label || label.length > 100 || /\btotal\b/.test(normalized(label))) continue;
      const part = parsed.negative ? 'credit' : chargePart(label);
      if (part === 'other' && !/\$|ARS|USD|[,.]\d\d/.test(line) && !/comisi|saldo|ajuste|cargo|otros/.test(words)) continue;
      if (charges.length >= 100) throw new Error('SIZE');
      charges.push({ label, amount: parsed.amount, part, row: rows, page: i + 1 });
    }
  });
  return { fields, ambiguous: [...ambiguous], charges };
}

export async function readLeasePdf(bytes: ArrayBuffer, mode: LeaseMode, signal: AbortSignal) {
  const pages = await readFinancePages(extractFinancePdf(bytes), signal);
  return leaseSuggestions(pages.map(page => groupByLine(page)
    .map(row => row.map(piece => piece.text).join(' ')).join('\n')), mode);
}
