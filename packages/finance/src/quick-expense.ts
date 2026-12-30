import { cents, decimal, suggestCategory } from "./engine.ts";
import { emptyFinance, type Currency, type FinanceData } from "./model.ts";
import { findInstitution, institutions, matchInstitution } from "./institutions.ts";

type Book = Pick<FinanceData, 'accounts' | 'categories' | 'rules'>;
export type QuickExpense = {
  amount: string; label: string; currency: Currency; accountId?: string; categoryId?: string; issue?: string;
};

function fold(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}
function words(value: string) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const values = new Map<string,bigint>();
function series(names: string, start: bigint, step = 1n) {
  for (const name of names.split(' ')) { values.set(name, start); start += step; }
}
series('uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince', 1n);
series('dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve', 16n);
series('treinta cuarenta cincuenta sesenta setenta ochenta noventa', 30n, 10n);
series('ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos', 100n, 100n);
values.set('cien', 100n);
values.set('mil', 1000n);

// A spoken amount consists of at most two groups of up to three digits.
function hundreds(tokens: string[]): bigint | undefined {
  let n = 0n;
  if ((values.get(tokens[0] ?? '') ?? 0n) >= 100n) {
    if (tokens[0] === 'cien' && tokens.length > 1) return;
    n = values.get(tokens.shift()!)!;
  }
  if (!tokens.length) return n;
  const tens = values.get(tokens[0]!);
  if (!tens || tens >= 100n) return;
  if (tokens.length === 1) return n + tens;
  const unit = values.get(tokens[2] ?? '');
  if (tokens.length === 3 && tens >= 30n && tokens[1] === 'y' && unit && unit < 10n) return n + tens + unit;
}

function readValue(tokens: string[]): string | undefined {
  const number = tokens[0]!;
  if (/^\d/.test(number)) {
    if (tokens.length > 1 && (tokens.length !== 2 || tokens[1] !== 'mil')) return;
    const compact = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(number) ? number.replaceAll('.', '') : number;
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(compact)) return;
    return decimal(cents(compact.replace(',', '.')) * (tokens.length === 2 ? 1000n : 1n));
  }
  const at = tokens.indexOf('mil');
  if (at !== tokens.lastIndexOf('mil')) return;
  const thousands = at < 0 ? 0n : at === 0 ? 1n : hundreds(tokens.slice(0,at));
  const rest = hundreds(tokens.slice(at+1));
  if (thousands !== undefined && rest !== undefined) return decimal((thousands * 1000n + rest) * 100n);
}

// Longest complete name first, so an explicit account alias can qualify its bank.
function source(parts: string[], data: Book, currency: Currency) {
  const names = new Map<string,Set<string>>();
  function add(name: string | undefined, id?: string) {
    const key = name && words(name);
    if (!key) return;
    if (!names.has(key)) names.set(key,new Set());
    if (id) names.get(key)!.add(id);
  }
  for (const bank of institutions) {
    if (!bank.generic || bank.kind === 'cash') for (const name of [bank.name,...bank.aliases]) add(name);
  }
  for (const account of data.accounts) {
    const id = account.currency === currency && !account.archived && account.type !== 'investment' ? account.id : undefined;
    const bank = account.type === 'cash' ? findInstitution('efectivo') : account.institutionId
      ? findInstitution(account.institutionId) : matchInstitution(account.bank || account.label);
    for (const name of [account.label,account.alias,account.bank]) add(name,id);
    if (bank && (!bank.generic || bank.kind === 'cash')) for (const name of [bank.name,...bank.aliases]) add(name,id);
  }
  let accountId: string | undefined;
  for (let i=0; i<parts.length; i++) {
    for (let j=parts.length; j>i; j--) {
      const ids = names.get(words(parts.slice(i,j).join(' ')));
      if (!ids) continue;
      if (ids.size !== 1 || accountId) return { issue:'Elegí la cuenta de origen para este gasto en ' + currency + '.' };
      accountId = ids.values().next().value;
      if (i > 0 && /^(?:con|por|desde|via|en)$/.test(fold(parts[i-1]!))) i--;
      parts.splice(i,j-i);
      i--;
      break;
    }
  }
  return accountId ? { accountId } : {};
}

// Treat a chat line as untrusted. Never include rejected fragments in a diagnostic.
function unsafe(input: string) {
  const plain = fold(input);
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|@|:\/\/|www\.|\p{L}[\p{L}\d-]*\.\p{L}{2,}/u.test(plain)
    || /\p{Nd}{10}/u.test(plain.replace(/[\s\p{P}\p{S}]/gu, ''))
    || /\b(?:cvv2?|cvc2?|pin|clave|contrasena|password|token|passcode|cbu|cvu|cuit|cuil|dni|iban|pan\s+de\s+tarjeta|codigo\s+de\s+seguridad)\b/.test(plain)
    || /\b(?:tarjeta\w*|visa|master\s*card|amex|american express|maestro|cabal|credito|cuotas?|transfer\w*|ingreso|reintegro)\b/.test(plain);
}

/** A draft for the expense form. Only the user can confirm the account and payment. */
export function parseQuickExpense(text: string, data: Book): QuickExpense {
  const invalid: QuickExpense = { amount:'', label:'', currency:'ARS', issue:'Escribí un solo importe positivo y una descripción breve.' };
  if (text.length > 320) return invalid;
  const input = text.normalize('NFKC');
  if (input.length > 320 || unsafe(input)) return {
    ...invalid, issue:'Usá solo importe, descripción y medio de pago, sin enlaces, claves ni datos bancarios.',
  };
  const units = new Set<Currency>();
  const cleaned = input.replace(/US\$|U\$S|(?<!\p{L})(?:USD|ARS|d[oó]lar(?:es)?|pesos?)(?!\p{L})/giu, token => {
    units.add(/^(?:ARS|pesos?)$/i.test(token) ? 'ARS' : 'USD');
    return ' ';
  }).replaceAll('$',' ').replace(/^[,\s]+|[.,\s]+$/g,'');
  if (units.size > 1) return { ...invalid, issue:'Usá una sola moneda, ARS o USD.' };
  const currency = units.has('USD') ? 'USD' : 'ARS';
  if (/[-−(]\s*\d/.test(cleaned)) return { ...invalid, currency };
  const parts = cleaned.trim().split(/\s+/);
  if (parts.length > 32) return { ...invalid, currency };
  const normalized = parts.map(p => fold(p).replace(/[,;:]$/,''));
  const indexes = normalized.flatMap((w,i) => values.has(w) || /\d/.test(w) ? [i] : []);
  if (!indexes.length || normalized.some(w=>/^(?:menos|millon|millones)$/.test(w))) return { ...invalid, currency };
  const first = indexes[0]!, count = indexes[indexes.length-1]! - first + 1;
  const amount = readValue(normalized.slice(first,first+count));
  if (!amount || amount === '0.00') return { ...invalid, currency };
  parts.splice(first,count);
  const selected = source(parts,data,currency);
  const label = parts.join(' ').replace(/^(?:(?:agreg[aá]|carg[aá])\s+)?(?:(?:gast[eé]|pagu[eé]|consumo|gasto)\s+(?:de\s+)?)?(?:en\s+)?/i,'').trim();
  if (label.length > 160) return { ...invalid, currency };
  const category = data.categories.filter(c=>!c.archived && words(c.label) === words(label));
  const categoryId = category.length === 1 ? category[0]!.id : suggestCategory({...emptyFinance(),...data},label);
  return { amount, currency, label, ...categoryId && {categoryId}, ...selected };
}
