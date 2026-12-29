import { validateLayoutAliases, type LayoutAliases } from '@salarivo/database/document-layouts';
import { hasSignedPayrollSummary, detectDocumentCountry, type DocumentCountry } from './document-country.ts';

export type FieldSource = 'PDF_TEXT' | 'OCR' | 'RULE';

export type MissingFieldReason = 'VALUE_NOT_INTERPRETABLE' | 'LABEL_OR_LAYOUT_NOT_RECOGNIZED';

export type Classification = {
  country?: DocumentCountry;
  confidence: number;
  decision: 'SUPPORTED' | 'NEEDS_CONFIRMATION' | 'UNSUPPORTED';
  documentType: 'PAYROLL' | 'UNKNOWN';
  signals: string[];
};

export type ExtractedField = {
  confidence: number;
  fieldPath: string;
  interpretedValue: unknown;
  pageNumber?: number;
  rawValue: string;
  signals?: { missingReason: MissingFieldReason };
  source: FieldSource;
  sourceRegion?: SourceRegion;
};

export type SourceRegion = {
  version: 1;
  space: 'PAGE_NORMALIZED';
  origin: 'TOP_LEFT';
  x: number;
  y: number;
  width: number;
  height: number;
};

export type TextEvidenceWord = {
  height: number;
  left: number;
  lineKey: string;
  text: string;
  top: number;
  width: number;
};

export type TextEvidencePage = {
  height: number;
  left: number;
  pageNumber: number;
  top: number;
  width: number;
  words: TextEvidenceWord[];
};

export type PayrollLineItem = {
  amount: string;
  confidence: number;
  isRecurring: boolean | null;
  itemType: 'EARNING' | 'DEDUCTION';
  normalizedConceptCode: string | null;
  rawDescription: string;
  sourceField?: 'settlement.remunerativeAmount' | 'settlement.nonRemunerativeAmount';
};

export type PayrollExtraction = {
  basicAmount: string | null;
  currencyCode: 'ARS';
  deductionsAmount: string | null;
  employerName: string | null;
  fields: ExtractedField[];
  grossAmount: string | null;
  lineItems: PayrollLineItem[];
  needsReview: boolean;
  netAmount: string | null;
  nonRemunerativeAmount: string | null;
  payrollPeriod: string | null;
  remunerativeAmount: string | null;
  settlementType:
    | 'NORMAL'
    | 'SAC'
    | 'VACACIONES'
    | 'BONO'
    | 'RETROACTIVO'
    | 'COMISION'
    | 'HORAS_EXTRA'
    | 'LIQUIDACION_FINAL'
    | 'INDEMNIZACION'
    | 'AJUSTE'
    | 'REINTEGRO'
    | 'OTRO_LABORAL';
};

export type EffectiveCorrection = {
  correctedValue: unknown;
  fieldPath: string;
};

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es-AR');

const finite = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export function parseTextEvidenceTsv(tsv: string, forcedPageNumber?: number): TextEvidencePage[] {
  const lines = tsv.replaceAll('\0', '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = lines.shift()?.split('\t') ?? [];
  const column = new Map(header.map((name, index) => [name.trim(), index]));
  const required = ['level', 'page_num', 'block_num', 'par_num', 'line_num', 'left', 'top', 'width', 'height', 'text'];
  if (required.some((name) => !column.has(name))) return [];
  const value = (cells: string[], name: string) => cells[column.get(name)!];
  const pages = new Map<number, TextEvidencePage>();
  const wordRows: Array<{ cells: string[]; pageNumber: number }> = [];

  for (const line of lines) {
    if (!line) continue;
    const cells = line.split('\t');
    const level = finite(value(cells, 'level'));
    const parsedPage = finite(value(cells, 'page_num'));
    const pageNumber = forcedPageNumber ?? parsedPage;
    if (!Number.isInteger(pageNumber) || pageNumber! < 1) continue;
    if (level === 1) {
      const left = finite(value(cells, 'left'));
      const top = finite(value(cells, 'top'));
      const width = finite(value(cells, 'width'));
      const height = finite(value(cells, 'height'));
      if (left === null || top === null || width === null || height === null || width <= 0 || height <= 0) continue;
      pages.set(pageNumber!, { height, left, pageNumber: pageNumber!, top, width, words: [] });
    } else if (level === 5) {
      wordRows.push({ cells, pageNumber: pageNumber! });
    }
  }

  for (const { cells, pageNumber } of wordRows) {
    const page = pages.get(pageNumber);
    const text = value(cells, 'text')?.trim();
    const left = finite(value(cells, 'left'));
    const top = finite(value(cells, 'top'));
    const width = finite(value(cells, 'width'));
    const height = finite(value(cells, 'height'));
    if (!page || !text || left === null || top === null || width === null || height === null || width <= 0 || height <= 0) continue;
    page.words.push({
      height,
      left,
      lineKey: `${pageNumber}:${value(cells, 'block_num') ?? ''}:${value(cells, 'par_num') ?? ''}:${value(cells, 'line_num') ?? ''}`,
      text,
      top,
      width,
    });
  }

  return [...pages.values()].sort((left, right) => left.pageNumber - right.pageNumber);
}

export function textFromEvidencePages(pages: readonly TextEvidencePage[]): string {
  return pages.map((page) => {
    const widths = page.words
      .map((word) => word.width / Math.max(1, Array.from(word.text).length))
      .filter((width) => Number.isFinite(width) && width > 0)
      .sort((left, right) => left - right);
    const characterWidth = widths[Math.floor(widths.length / 2)] ?? 1;
    const lines = new Map<string, TextEvidenceWord[]>();
    for (const word of page.words) {
      const line = lines.get(word.lineKey) ?? [];
      line.push(word);
      lines.set(word.lineKey, line);
    }
    return [...lines.values()].map((words) => {
      let output = '';
      for (const word of words.sort((left, right) => left.left - right.left)) {
        const physicalColumn = Math.min(1_000, Math.max(0, Math.round((word.left - page.left) / characterWidth)));
        const column = Math.max(output.length ? output.length + 1 : 0, physicalColumn);
        output += ' '.repeat(column - output.length) + word.text;
      }
      return output.trimEnd();
    }).join('\n');
  }).filter(Boolean).join('\n');
}

const literal = (value: string) => value.replace(/\s+/gu, ' ').trim();
const rounded = (value: number) => Number(value.toFixed(6));
const clamped = (value: number) => Math.max(0, Math.min(1, value));

type LiteralMatch = { page: TextEvidencePage; words: TextEvidenceWord[] };

function literalMatches(pages: readonly TextEvidencePage[], rawValue: string): LiteralMatch[] {
  const target = literal(rawValue);
  if (!target) return [];
  const matches: LiteralMatch[] = [];
  for (const page of pages) {
    const lines = new Map<string, TextEvidenceWord[]>();
    for (const word of page.words) {
      const words = lines.get(word.lineKey) ?? [];
      words.push(word);
      lines.set(word.lineKey, words);
    }
    for (const words of lines.values()) {
      let text = '';
      const spans: Array<{ end: number; start: number; word: TextEvidenceWord }> = [];
      for (const word of words) {
        const normalized = literal(word.text);
        if (!normalized) continue;
        if (text) text += ' ';
        const start = text.length;
        text += normalized;
        spans.push({ end: text.length, start, word });
      }
      let offset = 0;
      while (offset <= text.length - target.length) {
        const start = text.indexOf(target, offset);
        if (start < 0) break;
        const end = start + target.length;
        const first = spans.findIndex((span) => span.start === start);
        const last = spans.findIndex((span) => span.end === end);
        if (first >= 0 && last >= first) matches.push({ page, words: spans.slice(first, last + 1).map(({ word }) => word) });
        offset = start + 1;
      }
    }
  }
  return matches;
}

export function attachSpatialEvidence(
  extraction: PayrollExtraction,
  pages: readonly TextEvidencePage[],
): PayrollExtraction {
  return {
    ...extraction,
    fields: extraction.fields.map((field) => {
      if (field.source === 'RULE' || field.interpretedValue === null || !literal(field.rawValue)) return field;
      const matches = literalMatches(pages, field.rawValue);
      if (matches.length !== 1) return field;
      const match = matches[0];
      if (!match?.words.length) return field;
      const { page, words } = match;
      const left = Math.min(...words.map((word) => word.left));
      const top = Math.min(...words.map((word) => word.top));
      const right = Math.max(...words.map((word) => word.left + word.width));
      const bottom = Math.max(...words.map((word) => word.top + word.height));
      const x = clamped((left - page.left) / page.width);
      const y = clamped((top - page.top) / page.height);
      const boundedRight = clamped((right - page.left) / page.width);
      const boundedBottom = clamped((bottom - page.top) / page.height);
      if (boundedRight <= x || boundedBottom <= y) return field;
      return {
        ...field,
        pageNumber: page.pageNumber,
        sourceRegion: {
          version: 1,
          space: 'PAGE_NORMALIZED',
          origin: 'TOP_LEFT',
          x: rounded(x),
          y: rounded(y),
          width: rounded(boundedRight - x),
          height: rounded(boundedBottom - y),
        },
      };
    }),
  };
}

const settlementTypes = new Set<PayrollExtraction['settlementType']>([
  'NORMAL', 'SAC', 'VACACIONES', 'BONO', 'RETROACTIVO', 'COMISION',
  'HORAS_EXTRA', 'LIQUIDACION_FINAL', 'INDEMNIZACION', 'AJUSTE', 'REINTEGRO', 'OTRO_LABORAL',
]);
const amountCorrectionPaths = new Map<string, keyof Pick<PayrollExtraction,
  'basicAmount' | 'grossAmount' | 'netAmount' | 'remunerativeAmount' | 'nonRemunerativeAmount' | 'deductionsAmount'>>([
  ['settlement.basicAmount', 'basicAmount'],
  ['settlement.grossAmount', 'grossAmount'],
  ['settlement.netAmount', 'netAmount'],
  ['settlement.remunerativeAmount', 'remunerativeAmount'],
  ['settlement.nonRemunerativeAmount', 'nonRemunerativeAmount'],
  ['settlement.deductionsAmount', 'deductionsAmount'],
]);

export function applySettlementCorrections(
  extraction: PayrollExtraction,
  corrections: readonly EffectiveCorrection[],
): PayrollExtraction {
  const effective = { ...extraction };
  for (const { correctedValue, fieldPath } of corrections) {
    const amountProperty = amountCorrectionPaths.get(fieldPath);
    if (amountProperty) {
      if (!correctedValue || typeof correctedValue !== 'object') throw new Error('INVALID_STORED_CORRECTION');
      const { amount, currencyCode } = correctedValue as { amount?: unknown; currencyCode?: unknown };
      const pattern = fieldPath === 'settlement.deductionsAmount'
        ? /^-?\d{1,18}(?:\.\d{1,2})?$/
        : /^\d{1,18}(?:\.\d{1,2})?$/;
      if (typeof amount !== 'string' || !pattern.test(amount) || currencyCode !== 'ARS') {
        throw new Error('INVALID_STORED_CORRECTION');
      }
      const [integer, fraction = ''] = amount.split('.');
      effective[amountProperty] = `${integer}.${fraction.padEnd(2, '0')}`;
    } else if (fieldPath === 'settlement.payrollPeriod') {
      if (typeof correctedValue !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(correctedValue)) {
        throw new Error('INVALID_STORED_CORRECTION');
      }
      effective.payrollPeriod = correctedValue;
    } else if (fieldPath === 'settlement.type') {
      if (typeof correctedValue !== 'string' || !settlementTypes.has(correctedValue as PayrollExtraction['settlementType'])) {
        throw new Error('INVALID_STORED_CORRECTION');
      }
      effective.settlementType = correctedValue as PayrollExtraction['settlementType'];
    } else if (fieldPath === 'employer.name') {
      if (typeof correctedValue !== 'string' || !correctedValue.trim() || correctedValue.trim().length > 200) {
        throw new Error('INVALID_STORED_CORRECTION');
      }
      effective.employerName = correctedValue.trim();
    }
  }
  return effective;
}

const numericAmountPattern = String.raw`(?:\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:[ \u00a0]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
const amountPattern = String.raw`(?:(?:\(?-?\$\s*|\(?-?)${numericAmountPattern}\)?-?)`;
const amountAtEnd = new RegExp(String.raw`(?<![\p{L}\p{N}.,/(\-])${amountPattern}\s*$`, 'u');
const amountToken = new RegExp(String.raw`(?<![\p{L}\p{N}.,/(\-])${amountPattern}(?![\p{L}\p{N}.,/\-])`, 'gu');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Amount = {
  confidence?: number;
  raw: string;
  source?: FieldSource;
  value: string;
};

type PositionedAmount = Amount & { index: number };

type PayrollTable = {
  columnTolerance: number;
  columns: number[];
  combinedEarnings: boolean;
  descriptionEnd: number;
  headerIndex: number;
  mappingColumns: number[];
  totalIndex: number;
  totals: PositionedAmount[];
};

type EmployerCandidate = {
  confidence: number;
  raw: string;
  value: string;
};

export function hasPdfMagic(header: Uint8Array): boolean {
  return Buffer.from(header).subarray(0, 1024).indexOf('%PDF-') >= 0;
}

export function parseJobMessage(message: string): string | null {
  try {
    const parsed: unknown = JSON.parse(message);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed);
    return entries.length === 1 && entries[0]?.[0] === 'jobId' && typeof entries[0][1] === 'string' && uuid.test(entries[0][1])
      ? entries[0][1]
      : null;
  } catch {
    return null;
  }
}

export function selectDispatchCandidates(
  candidates: ReadonlyArray<{ id: string; userId: string }>,
  activeJobsByUser: ReadonlyMap<string, number>,
  globalConcurrency: number,
  concurrencyPerUser: number,
): string[] {
  const scheduledByUser = new Map(activeJobsByUser);
  let remaining = globalConcurrency;
  for (const active of activeJobsByUser.values()) remaining -= active;
  if (remaining <= 0) return [];

  const selected: string[] = [];
  for (const candidate of candidates) {
    const userJobs = scheduledByUser.get(candidate.userId) ?? 0;
    if (userJobs >= concurrencyPerUser) continue;
    selected.push(candidate.id);
    scheduledByUser.set(candidate.userId, userJobs + 1);
    if (selected.length === remaining) break;
  }
  return selected;
}

export function uploadCleanupStatus(
  expiresAtMs: number,
  nowMs: number,
  graceMs: number,
  markerProtected = false,
): 'EXPIRED' | 'CANCELLED' {
  return markerProtected || nowMs >= expiresAtMs + graceMs ? 'CANCELLED' : 'EXPIRED';
}

export function pendingUploadCutoff(nowMs: number, uploadTtlMs: number, graceMs: number): Date {
  return new Date(nowMs - uploadTtlMs - graceMs);
}

export function validatePdfInfo(
  output: string,
  maxPages: number,
): { errorCode?: 'DOCUMENT_CORRUPTED' | 'DOCUMENT_ENCRYPTED' | 'DOCUMENT_TOO_MANY_PAGES'; pages?: number } {
  const pageMatch = /^Pages:\s+(\d+)\s*$/im.exec(output);
  const encryptedMatch = /^Encrypted:\s+(yes|no)\s*$/im.exec(output);
  if (!pageMatch?.[1] || !encryptedMatch?.[1]) return { errorCode: 'DOCUMENT_CORRUPTED' };
  if (encryptedMatch[1].toLowerCase() === 'yes') return { errorCode: 'DOCUMENT_ENCRYPTED' };
  const pages = Number.parseInt(pageMatch[1], 10);
  if (!Number.isSafeInteger(pages) || pages < 1) return { errorCode: 'DOCUMENT_CORRUPTED' };
  if (pages > maxPages) return { errorCode: 'DOCUMENT_TOO_MANY_PAGES' };
  return { pages };
}

export function validateRenderPixels(output: string, dpi: number, maxPixels: number): boolean {
  const dimensions = [...output.matchAll(/^Page(?:\s+\d+)?\s+size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/imsg)];
  if (!dimensions.length) return false;
  return dimensions.every((match) => {
    const width = Number(match[1]);
    const height = Number(match[2]);
    const pixels = (width / 72) * dpi * (height / 72) * dpi;
    const aspectRatio = Math.max(width, height) / Math.min(width, height);
    return Number.isFinite(pixels) && Number.isFinite(aspectRatio)
      && width > 0 && height > 0 && aspectRatio <= 100 && pixels <= maxPixels;
  });
}

export function parseArgentineAmount(raw: string): string | null {
  const compact = raw.replace(/[\s\u00a0]/g, '');
  if (!/^\(?-?\$?\d[\d.,]*\)?-?$/.test(compact)) return null;
  const currencyless = compact.replace('$', '');
  const parenthesized = currencyless.startsWith('(') || currencyless.endsWith(')');
  if (parenthesized && !(currencyless.startsWith('(') && currencyless.endsWith(')'))) return null;
  let unsigned = parenthesized ? currencyless.slice(1, -1) : currencyless;
  const leadingNegative = unsigned.startsWith('-');
  const trailingNegative = unsigned.endsWith('-');
  if (Number(parenthesized) + Number(leadingNegative) + Number(trailingNegative) > 1) return null;
  if (leadingNegative) unsigned = unsigned.slice(1);
  if (trailingNegative) unsigned = unsigned.slice(0, -1);

  let integer: string;
  let fraction = '00';
  let match: RegExpExecArray | null;
  if (/^\d+$/.test(unsigned)) {
    integer = unsigned;
  } else if ((match = /^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(unsigned))) {
    integer = match[1]!.replaceAll('.', '');
    fraction = (match[2] ?? '').padEnd(2, '0') || '00';
  } else if ((match = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(unsigned))) {
    integer = match[1]!.replaceAll(',', '');
    fraction = (match[2] ?? '').padEnd(2, '0') || '00';
  } else if ((match = /^(\d+)[.,](\d{1,2})$/.exec(unsigned))) {
    integer = match[1]!;
    fraction = match[2]!.padEnd(2, '0');
  } else {
    return null;
  }
  integer = integer.replace(/^0+(?=\d)/, '');
  if (!integer || integer.length > 18 || !/^\d+$/.test(integer) || !/^\d{2}$/.test(fraction)) return null;
  const negative = parenthesized || leadingNegative || trailingNegative;
  return `${negative && (integer !== '0' || fraction !== '00') ? '-' : ''}${integer}.${fraction}`;
}

export function classifyPayrollText(text: string, lowThreshold = 0.2, highThreshold = 0.55): Classification {
  const normalized = fold(text);
  const rules: Array<[string, RegExp, number]> = [
    ['recibo_sueldo', /recibo\s+(?:de\s+)?(?:sueldo|haberes)/, 0.4],
    ['liquidacion_haberes', /liquidacion\s+(?:de\s+)?(?:haberes|sueldos?)/, 0.4],
    ['sueldo_basico', /\b(?:(?:sueldo|salario|haber|remuneracion)\s+basic[oa]|salario\s+base|basic[oa]\s+convenio)\b/, 0.2],
    ['tabla_haberes', /\bconceptos?\b[^\r\n]{0,120}\b(?:cant(?:idad)?|unidades)\b\.?[^\r\n]{0,120}\bhaberes\b[^\r\n]{0,120}\bdescuentos?\b/, 0.25],
    ['haberes', /\bhaberes\b/, 0.1],
    ['remunerativo', /\bremunerativ[oa]s?\b/, 0.12],
    ['descuentos', /\bdescuentos?\b/, 0.08],
    ['neto', /\b(?:neto|liquido)\b/, 0.08],
    ['empleador', /\bempleador\b/, 0.05],
    ['identificador_laboral', /\b(?:cuil|cuit)\b/, 0.05],
  ];
  const signals: string[] = [];
  let confidence = 0;
  for (const [name, pattern, weight] of rules) {
    if (pattern.test(normalized)) {
      if (signals.includes('tabla_haberes') && (name === 'haberes' || name === 'descuentos')) continue;
      signals.push(name);
      confidence += weight;
    }
  }
  if (hasSignedPayrollSummary(normalized)) {
    signals.push('resumen_sueldos');
    confidence += 0.36;
  }
  if (/\b(?:factura|comprobante\s+de\s+compra|iva\s+responsable)\b/.test(normalized)) {
    signals.push('documento_comercial');
    confidence -= 0.45;
  }
  const hasPayrollTitle = signals.includes('recibo_sueldo') || signals.includes('liquidacion_haberes');
  const certificateHeading = /^certifica(?:do|cion)\s+(?:de\s+)?(?:(?:servicios?|trabajo)\s+y\s+)?(?:trabajo|haberes|ingresos|remuneraciones|sueldos?|laboral|servicios?)\b/;
  if (normalized.split(/\r?\n/).some((line) => certificateHeading.test(line.trim()))) {
    signals.push('certificado_laboral');
    confidence = 0;
  }
  if (!hasPayrollTitle && /\bliquidacion\s+de\s+(?:impuesto\s+a\s+las\s+)?ganancias\b/.test(normalized)) {
    signals.push('documento_fiscal');
    confidence -= 0.45;
  }
  confidence = Math.max(0, Math.min(1, Number(confidence.toFixed(2))));
  const decision = confidence >= highThreshold
    ? 'SUPPORTED'
    : confidence <= lowThreshold
      ? 'UNSUPPORTED'
      : 'NEEDS_CONFIRMATION';
  return { confidence, country: detectDocumentCountry(text), decision, documentType: decision === 'SUPPORTED' ? 'PAYROLL' : 'UNKNOWN', signals };
}

function extractPeriod(text: string): { raw: string; value: string } | null {
  const numeric = /(?:per[ií]odo(?:\s+de\s+liquidaci[oó]n)?|liquidaci[oó]n|mes)\s*[:\-]?\s*(0?[1-9]|1[0-2])[\/-](20\d{2})/iu.exec(text);
  if (numeric?.[1] && numeric[2]) {
    return { raw: numeric[0], value: `${numeric[2]}-${numeric[1].padStart(2, '0')}` };
  }
  const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const named = new RegExp(`(?:per[ií]odo(?:\\s+de\\s+liquidaci[oó]n)?|liquidaci[oó]n|mes)?\\s*[:\\-]?\\s*(${months.join('|')})\\s+(20\\d{2})`, 'iu').exec(text);
  if (!named?.[1] || !named[2]) return null;
  return { raw: named[0].trim(), value: `${named[2]}-${String(months.indexOf(fold(named[1])) + 1).padStart(2, '0')}` };
}

function amountsInLine(line: string): PositionedAmount[] {
  return [...line.matchAll(amountToken)].flatMap((match) => {
    const raw = match[0].trim();
    const value = parseArgentineAmount(raw);
    return value && match.index !== undefined ? [{ index: match.index, raw, value }] : [];
  });
}

function hasMoneyFormatting(raw: string): boolean {
  return raw.includes('$') || /[.,]/.test(raw) || /\d[ \u00a0]\d{3}/.test(raw);
}

function cleanEmployerCandidate(raw: string): string | null {
  const value = raw
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+(?:c\.?u\.?i\.?t\.?)\s*[:\-]?.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  return value.length >= 2 && /\p{L}/u.test(value) ? value : null;
}

function extractEmployer(lines: string[], signed = false): EmployerCandidate | null {
  for (const line of lines.slice(0, 16)) {
    const match = /^\s*(?:empleador|raz[oó]n\s+social|empresa)\s*[:\-]\s*(.+)$/i.exec(line)
      ?? (signed ? /^\s*empresa[ \t]{2,}(.+)$/i.exec(line) : null);
    const raw = match?.[1]?.split(/\s{2,}/, 1)[0]?.trim();
    const value = raw ? cleanEmployerCandidate(raw) : null;
    if (raw && value) return { confidence: 0.82, raw: raw.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160), value };
  }

  const legalSuffix = /\b(?:s\.?\s*a\.?|s\.?\s*r\.?\s*l\.?|s\.?\s*a\.?\s*s\.?|sociedad\s+anonima|sociedad\s+de\s+responsabilidad\s+limitada)(?:\s|$)/;
  const cuitIndex = lines.slice(0, 16).findIndex((line) => /\bcuit\b/.test(fold(line)));
  if (cuitIndex < 1) return null;
  for (let index = cuitIndex - 1; index >= Math.max(0, cuitIndex - 5); index -= 1) {
    const segment = (lines[index] ?? '').trim().split(/\s{2,}/).find((part) => legalSuffix.test(fold(part)));
    const value = segment ? cleanEmployerCandidate(segment) : null;
    if (segment && value) return { confidence: 0.74, raw: segment.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160), value };
  }
  return null;
}

const basicAmountLabels = [
  /(?:^|\s{2,})(?:\d{1,8}\s+)?(?:sueldo|salario|haber|remuneracion)\s+basic[oa]\s*$/,
  /^\s*(?:\d{1,8}\s+)?(?:sueldo|salario|haber|remuneracion)\s+basic[oa]\b/,
  /^\s*(?:\d{1,8}\s+)?basic[oa]\b/,
  /^\s*(?:\d{1,8}\s+)?salario\s+base\b/,
];
const grossAmountLabels = [/\b(?:total\s+(?:de\s+)?(?:haberes|remuneraciones)|haberes\s+totales|total\s+bruto|sueldo\s+bruto|remuneracion\s+bruta|importe\s+bruto)\b/];
const netAmountLabels = [/\b(?:neto|liquido)\s+(?:a\s+)?(?:cobrar|pagar|percibir)\b/, /\b(?:total|importe|haber)\s+neto\b/, /\b(?:neto|liquido)\s+a\s*$/, /^\s*(?:neto|liquido)\s*$/];
const deductionAmountLabels = [/\b(?:total\s+(?:de\s+)?(?:descuentos|deducciones|retenciones)|(?:descuentos|deducciones|retenciones)\s+totales)\b/];
const remunerativeAmountLabels = [/\bhaberes\s+con\s+aportes\b/];
const nonRemunerativeAmountLabels = [/\bhaberes\s+sin\s+aportes\b/];
const settlementAmountLabels = [...basicAmountLabels, ...grossAmountLabels, ...netAmountLabels, ...deductionAmountLabels];

function extractAmount(lines: string[], labels: RegExp[]): Amount | null {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const normalized = fold(line);
    for (const label of labels) {
      const match = label.exec(normalized);
      if (!match) continue;
      const narrativeNet = /\bimporte\s+neto\s+de\s+(?:esta\s+)?liquidacion\b/.exec(normalized);
      const hasExplicitAmount = amountsInLine(line.slice(match.index + match[0].length))
        .some(({ raw }) => hasMoneyFormatting(raw));
      if (narrativeNet && match.index <= narrativeNet.index && !hasExplicitAmount) continue;
      const inlineNumber = /\d/.test(line.slice(match.index + match[0].length));
      for (const [offset, candidate] of [line, lines[index + 1] ?? '', lines[index + 2] ?? ''].entries()) {
        if (offset && (inlineNumber || settlementAmountLabels.some((candidateLabel) => candidateLabel.test(fold(candidate))))) break;
        const formattedAmounts = amountsInLine(candidate).filter(({ raw }) => hasMoneyFormatting(raw));
        if (formattedAmounts.length > 1) break;
        const raw = amountAtEnd.exec(candidate)?.[0]?.trim();
        const value = raw ? parseArgentineAmount(raw) : null;
        const formatted = raw && hasMoneyFormatting(raw);
        if (raw && value && formatted) return offset ? { confidence: 0.82, raw, value } : { raw, value };
      }
    }
  }
  return null;
}

function addAmounts(left: string, right: string): string | null {
  const cents = BigInt(left.replace('.', '')) + BigInt(right.replace('.', ''));
  const absolute = cents < 0n ? -cents : cents;
  const integer = String(absolute / 100n);
  return integer.length <= 18
    ? `${cents < 0n ? '-' : ''}${integer}.${String(absolute % 100n).padStart(2, '0')}`
    : null;
}

function subtractAmounts(left: string, right: string): string | null {
  return addAmounts(left, right.startsWith('-') ? right.slice(1) : `-${right}`);
}

function headerColumn(lines: string[], patterns: RegExp[]): number | null {
  for (const line of lines) {
    const normalized = fold(line);
    for (const pattern of patterns) {
      const match = pattern.exec(normalized);
      if (match) return match.index;
    }
  }
  return null;
}

function mapAmountsToColumns(
  amounts: PositionedAmount[],
  columns: number[],
  tolerance = 32,
): Array<PositionedAmount | null> {
  const mapped: Array<PositionedAmount | null> = columns.map(() => null);
  for (const amount of amounts) {
    const amountPosition = amount.index + amount.raw.length;
    let nearest = 0;
    for (let position = 1; position < columns.length; position += 1) {
      if (Math.abs(amountPosition - columns[position]!) < Math.abs(amountPosition - columns[nearest]!)) nearest = position;
    }
    if (Math.abs(amountPosition - columns[nearest]!) > tolerance) continue;
    const current = mapped[nearest];
    const currentPosition = current && current.index + current.raw.length;
    if (!current || Math.abs(amountPosition - columns[nearest]!) < Math.abs(currentPosition! - columns[nearest]!)) {
      mapped[nearest] = amount;
    }
  }
  return mapped;
}

function findPayrollTable(lines: string[]): PayrollTable | null {
  for (let index = 0; index < lines.length - 2; index += 1) {
    const headerLines = lines.slice(index, index + 3);
    const requiredColumns = [
      headerColumn(headerLines, [/\bhaberes?\s+con\b/, /(?<!no )\bremunerativ[oa]s?\b/]),
      headerColumn(headerLines, [/\bhaberes?\s+sin\b/, /\bno\s+remunerativ[oa]s?\b/]),
      headerColumn(headerLines, [/\b(?:descuentos?|deducciones?|retenciones?)\b/]),
    ];
    if (requiredColumns.some((column) => column === null) || requiredColumns.some((column, position) => position > 0 && column! <= requiredColumns[position - 1]!)) continue;
    const optionalColumn = headerColumn(headerLines, [/\b(?:contrib(?:uciones?)?|otros?)\b/]);
    if (optionalColumn !== null && optionalColumn <= requiredColumns[2]!) continue;
    const columns = optionalColumn === null ? requiredColumns as number[] : [...requiredColumns, optionalColumn] as number[];

    for (let row = index + 1; row < Math.min(lines.length, index + 64); row += 1) {
      if (!/\btotal(?:es)?\b/.test(fold(lines[row] ?? ''))) continue;
      const amounts = amountsInLine(lines[row] ?? '');
      if (amounts.length !== columns.length) continue;
      if (amounts.some((amount, position) => Math.abs(amount.index - columns[position]!) > (position ? 32 : 64))) continue;
      const actualHeaderIndex = index + Math.max(0, headerLines.findIndex((line) =>
        /\b(?:haberes?\s+(?:con|sin)|no\s+remunerativ[oa]s?|remunerativ[oa]s?|descuentos?|deducciones?|retenciones?)\b/.test(fold(line))));
      return {
        columnTolerance: 32,
        columns: amounts.map((amount) => amount.index + amount.raw.length),
        combinedEarnings: false,
        descriptionEnd: requiredColumns[0]!,
        headerIndex: actualHeaderIndex,
        mappingColumns: amounts.map((amount) => amount.index + amount.raw.length),
        totalIndex: row,
        totals: amounts,
      };
    }
  }

  for (let index = 0; index < lines.length; index += 1) {
    const header = fold(lines[index] ?? '');
    const description = /\bconceptos?\b/.exec(header);
    const quantity = /\b(?:cant(?:idad)?|unidades)\b\.?/.exec(header);
    const earnings = /\bhaberes\b/.exec(header);
    const deductions = /\bdescuentos?\b/.exec(header);
    if (!description || !quantity || !earnings || !deductions
      || description.index >= quantity.index || quantity.index >= earnings.index || earnings.index >= deductions.index) continue;
    const headerColumns = [earnings.index + earnings[0].length, deductions.index + deductions[0].length];
    let totalIndex = -1;
    let totals: PositionedAmount[] = [];
    for (let row = index + 1; row < Math.min(lines.length, index + 64); row += 1) {
      if (!/^\s*totales?\b/.test(fold(lines[row] ?? ''))) continue;
      const amounts = amountsInLine(lines[row] ?? '').filter(({ raw }) => hasMoneyFormatting(raw));
      if (amounts.length !== 2 || amounts.some((amount, position) =>
        Math.abs(amount.index + amount.raw.length - headerColumns[position]!) > 16)) continue;
      totalIndex = row;
      totals = amounts;
      break;
    }
    if (totalIndex < 0) {
      totalIndex = lines.findIndex((line, row) => row > index
        && /\b(?:haberes\s+con\s+aportes|total\s+descuentos|neto\s+(?:a\s+)?(?:cobrar|pagar))\b/.test(fold(line)));
    }
    if (totalIndex < 0) continue;
    return {
      columnTolerance: 8,
      columns: totals.length ? totals.map((amount) => amount.index + amount.raw.length) : headerColumns,
      combinedEarnings: true,
      descriptionEnd: quantity.index,
      headerIndex: index,
      mappingColumns: [quantity.index, earnings.index, deductions.index],
      totalIndex,
      totals,
    };
  }
  return null;
}

function mapTableAmounts(line: string, table: PayrollTable): Array<PositionedAmount | null> {
  const amounts = amountsInLine(line).filter(({ raw }) => !table.combinedEarnings || hasMoneyFormatting(raw));
  if (!table.combinedEarnings) return mapAmountsToColumns(
    amounts.filter(({ index, raw }) => index + raw.length > table.descriptionEnd),
    table.mappingColumns, table.columnTolerance,
  );
  const [, earningsStart, deductionsStart] = table.mappingColumns;
  const mapped: Array<PositionedAmount | null> = [null, null];
  for (const amount of amounts) {
    const amountEnd = amount.index + amount.raw.length;
    const position = amountEnd <= earningsStart! ? -1 : amountEnd <= deductionsStart! ? 0 : 1;
    if (position < 0 || Math.abs(amountEnd - table.columns[position]!) > 16) continue;
    const current = mapped[position];
    if (!current || Math.abs(amountEnd - table.columns[position]!)
      < Math.abs(current.index + current.raw.length - table.columns[position]!)) mapped[position] = amount;
  }
  return mapped;
}

function extractTotalsTable(table: PayrollTable | null): {
  deductions: Amount;
  gross: Amount;
  nonRemunerative?: Amount;
  remunerative?: Amount;
} | null {
  if (!table) return null;
  if (table.combinedEarnings) {
    const [gross, deductions] = table.totals;
    if (!gross || !deductions || gross.value.startsWith('-')) return null;
    return {
      deductions: { ...deductions, confidence: 0.84 },
      gross: { ...gross, confidence: 0.84 },
    };
  }
  const [remunerative, nonRemunerative, deductions] = table.totals;
  if (!remunerative || !nonRemunerative || !deductions) return null;
  const gross = addAmounts(remunerative.value, nonRemunerative.value);
  if (!gross || gross.startsWith('-')) return null;
  return {
    deductions: { ...deductions, confidence: 0.84 },
    gross: {
      confidence: 0.8,
      raw: `${remunerative.raw} + ${nonRemunerative.raw}`,
      source: 'RULE',
      value: gross,
    },
    nonRemunerative: { ...nonRemunerative, confidence: 0.84 },
    remunerative: { ...remunerative, confidence: 0.84 },
  };
}

function extractTableBasic(lines: string[], table: PayrollTable | null): Amount | null {
  if (!table) return null;
  for (let index = table.headerIndex + 1; index < table.totalIndex; index += 1) {
    const line = lines[index] ?? '';
    if (!basicAmountLabels.some((label) => label.test(fold(line)))) continue;
    const mapped = mapTableAmounts(line, table);
    const basic = table.combinedEarnings ? mapped[0] : mapped[0] ?? mapped[1];
    if (basic) return { ...basic, confidence: 0.86 };
  }
  return null;
}

function extractStackedAmount(lines: string[], labels: RegExp[], table: PayrollTable | null): Amount | null {
  if (!table?.combinedEarnings) return null;
  const anchor = table.columns.at(-1)!;
  const boundaries = [...remunerativeAmountLabels, ...nonRemunerativeAmountLabels, ...deductionAmountLabels, ...netAmountLabels];
  for (let index = 0; index < lines.length; index += 1) {
    if (!labels.some((label) => label.test(fold(lines[index] ?? '')))) continue;
    for (let row = index; row < Math.min(lines.length, index + 6); row += 1) {
      const line = lines[row] ?? '';
      if (row > index && boundaries.some((label) => label.test(fold(line)))) break;
      const amounts = amountsInLine(line).filter((amount) =>
        hasMoneyFormatting(amount.raw)
        && Math.abs(amount.index + amount.raw.length - anchor) <= table.columnTolerance);
      if (amounts.length === 1) return { ...amounts[0]!, confidence: 0.82 };
    }
  }
  return null;
}

function settlementType(
  text: string,
  lineItems: PayrollLineItem[],
  completeLineItems: boolean,
  gross: Amount | null,
): PayrollExtraction['settlementType'] {
  const descriptors = text.split(/\r?\n/)
    .map((line) => fold(line).trim())
    .filter((line) => /^(?:tipo\s+(?:de\s+)?liquidacion|liquidacion|recibo\s+de)\b/.test(line)
      || /^(?:vacaciones|retroactiv[oa]|comision(?:es)?|horas?\s+extra|indemnizacion|ajuste(?:\s+a\s+favor)?|reintegro|devolucion|credito)$/.test(line))
    .join('\n');
  if (/\bliquidacion\s+final\b/.test(descriptors)) return 'LIQUIDACION_FINAL';
  if (/\bindemnizacion\b/.test(descriptors)) return 'INDEMNIZACION';
  const declared = /^(?:(?:tipo\s+(?:de\s+)?)?liquidacion|recibo\s+de)\s*[:\-]?\s*(?:de\s+)?(sac|aguinaldo|sueldo\s+anual\s+complementario|bono|premio|gratificacion)\b/m.exec(descriptors);
  if (declared) return /^(?:bono|premio|gratificacion)$/.test(declared[1]!) ? 'BONO' : 'SAC';
  if (/\bvacaciones\b/.test(descriptors)) return 'VACACIONES';
  if (/\bretroactiv[oa]\b/.test(descriptors)) return 'RETROACTIVO';
  if (/\bcomision(?:es)?\b/.test(descriptors)) return 'COMISION';
  if (/\bhoras?\s+extra\b/.test(descriptors)) return 'HORAS_EXTRA';
  if (/\b(?:reintegro|devolucion|credito|ajuste\s+a\s+favor)\b/.test(descriptors)) return 'REINTEGRO';
  if (/\bajuste\b/.test(descriptors)) return 'AJUSTE';
  const earnings = lineItems.filter(({ itemType }) => itemType === 'EARNING');
  // Outside a table unknown items are skipped. A single special earning must
  // account for the entire positive gross before it can identify the payslip.
  const only = earnings.length === 1 ? earnings[0] : undefined;
  if (only && (only.normalizedConceptCode === 'SAC' || only.normalizedConceptCode === 'BONUS')) {
    if (!gross || gross.value === '0.00' || gross.value.startsWith('-') || only.amount !== gross.value) return 'NORMAL';
    return only.normalizedConceptCode === 'SAC' ? 'SAC' : 'BONO';
  }
  const codes = new Set(earnings.map(({ normalizedConceptCode }) => normalizedConceptCode));
  if (completeLineItems && earnings.length
    && earnings.every(({ isRecurring }) => isRecurring === false) && codes.size === 1) {
    switch (earnings[0]?.normalizedConceptCode) {
      case 'SAC': return 'SAC';
      case 'VACATION': return 'VACACIONES';
      case 'BONUS': return 'BONO';
      case 'RETROACTIVE': return 'RETROACTIVO';
      case 'COMMISSION': return 'COMISION';
      case 'OVERTIME': return 'HORAS_EXTRA';
      case 'REIMBURSEMENT': return 'REINTEGRO';
    }
  }
  return 'NORMAL';
}

const concepts: Array<{
  code: string;
  pattern: RegExp;
  recurring: boolean;
  type: PayrollLineItem['itemType'];
}> = [
  { code: 'RETIREMENT', pattern: /jubilacion/, recurring: true, type: 'DEDUCTION' },
  { code: 'HEALTH_INSURANCE', pattern: /obra\s+social/, recurring: true, type: 'DEDUCTION' },
  { code: 'PAMI', pattern: /(?:ley\s*19\.?032|pami)/, recurring: true, type: 'DEDUCTION' },
  { code: 'INCOME_TAX', pattern: /(?:ganancias|impuesto\s+a\s+las\s+ganancias|(?:imp\.?|impuesto)\s+a\s+los\s+ingresos\s+personales)/, recurring: true, type: 'DEDUCTION' },
  { code: 'UNION_DUES', pattern: /(?:sindicato|cuota\s+sindical)/, recurring: true, type: 'DEDUCTION' },
  { code: 'SAC', pattern: /^\s*(?:\d{1,8}\s*(?:[-–:]\s*)?)?(?:sac|aguinaldo|sueldo\s+anual\s+complementario)\b/, recurring: false, type: 'EARNING' },
  { code: 'RETROACTIVE', pattern: /\bretroactiv[oa]s?\b/, recurring: false, type: 'EARNING' },
  { code: 'VACATION', pattern: /\bvacacion(?:es|al)?\b/, recurring: false, type: 'EARNING' },
  { code: 'BONUS', pattern: /^\s*(?:\d{1,8}\s*(?:[-–:]\s*)?)?(?:bonos?|premios?|gratificacion(?:es)?)\b(?!\s+(?:mensual|habitual|ordinaria|recurrente)\b)/, recurring: false, type: 'EARNING' },
  { code: 'COMMISSION', pattern: /\bcomision(?:es)?\b/, recurring: false, type: 'EARNING' },
  { code: 'OVERTIME', pattern: /horas?\s+extra/, recurring: false, type: 'EARNING' },
  { code: 'REIMBURSEMENT', pattern: /\b(?:reintegros?|devoluciones?|creditos?|ajustes?\s+a\s+favor)\b/, recurring: false, type: 'EARNING' },
  { code: 'SENIORITY', pattern: /antiguedad/, recurring: true, type: 'EARNING' },
  { code: 'ATTENDANCE', pattern: /presentismo/, recurring: true, type: 'EARNING' },
  { code: 'BASIC_SALARY', pattern: /\b(?:(?:sueldo|salario|haber|remuneracion)\s+basic[oa]|salario\s+base|basico\s+convenio|sueldo\s+minimo\s+conformado)\b/, recurring: true, type: 'EARNING' },
  { code: 'ADDITIONAL', pattern: /\b(?:adicional\s+(?:de\s+)?empresa|adic(?:ional)?\.?\s+voluntario)\b/, recurring: true, type: 'EARNING' },
];

function lineDescription(line: string, end: number): string | null {
  const description = line.slice(0, Math.max(1, end)).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
  return /\p{L}/u.test(description) ? description : null;
}

function extractLineItems(lines: string[], table: PayrollTable | null): PayrollLineItem[] {
  if (table) {
    const items: PayrollLineItem[] = [];
    for (let index = table.headerIndex; index < table.totalIndex; index += 1) {
      const line = lines[index] ?? '';
      const normalized = fold(line);
      if (/^\s*(?:\d{1,8}\s+)?contrib/.test(normalized)) continue;
      const mapped = mapTableAmounts(line, table);
      const rawDescription = lineDescription(line, table.descriptionEnd);
      if (!rawDescription) continue;
      const concept = concepts.find(({ pattern }) => pattern.test(normalized));
      const deduction = mapped[table.combinedEarnings ? 1 : 2];
      if (deduction) {
        items.push({
          amount: deduction.value,
          confidence: 0.86,
          isRecurring: null,
          itemType: 'DEDUCTION',
          normalizedConceptCode: null,
          rawDescription: 'Deducción',
        });
        continue;
      }
      if (concept?.type === 'DEDUCTION') continue;
      for (const [column, earning] of mapped.slice(0, table.combinedEarnings ? 1 : 2).entries()) {
        if (!earning) continue;
        items.push({
          amount: earning.value,
          confidence: 0.86,
          isRecurring: concept?.recurring ?? null,
          itemType: 'EARNING',
          normalizedConceptCode: concept?.code ?? null,
          rawDescription,
          ...(!table.combinedEarnings ? {
            sourceField: column === 1 ? 'settlement.nonRemunerativeAmount' as const : 'settlement.remunerativeAmount' as const,
          } : {}),
        });
      }
    }
    return items;
  }

  const items: PayrollLineItem[] = [];
  for (const line of lines) {
    const normalized = fold(line);
    if (/^\s*(?:\d{1,8}\s+)?contrib/.test(normalized)) continue;
    const concept = concepts.find(({ pattern }) => pattern.test(normalized));
    const rawAmount = concept ? amountAtEnd.exec(line)?.[0]?.trim() : undefined;
    const amount = rawAmount ? parseArgentineAmount(rawAmount) : null;
    if (!concept || !amount) continue;
    items.push({
      amount,
      confidence: 0.84,
      isRecurring: concept.type === 'DEDUCTION' ? null : concept.recurring,
      itemType: concept.type,
      normalizedConceptCode: concept.type === 'DEDUCTION' ? null : concept.code,
      rawDescription: concept.type === 'DEDUCTION'
        ? 'Deducción'
        : lineDescription(line, line.length - (rawAmount?.length ?? 0)) ?? 'Concepto salarial',
    });
  }
  return items;
}

function deductionsMatchTotal(lineItems: PayrollLineItem[], deductions: Amount | null): boolean {
  const items = lineItems.filter(({ itemType }) => itemType === 'DEDUCTION');
  if (!deductions) return items.length === 0;
  let total = '0.00';
  for (const item of items) {
    const next = addAmounts(total, item.amount);
    if (!next) return false;
    total = next;
  }
  return total === deductions.value;
}

function totalsBalance(gross: Amount | null, deductions: Amount | null, net: Amount | null): boolean {
  return Boolean(gross && deductions && net && subtractAmounts(gross.value, deductions.value) === net.value);
}

function componentsBalance(gross: Amount | null, remunerative: Amount | null, nonRemunerative: Amount | null): boolean {
  if (!remunerative && !nonRemunerative) return true;
  return Boolean(gross && remunerative && nonRemunerative
    && addAmounts(remunerative.value, nonRemunerative.value) === gross.value);
}

export function payrollExtractionNeedsReview(extraction: PayrollExtraction): boolean {
  if (!extraction.payrollPeriod || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(extraction.payrollPeriod)) return true;
  const amount = (value: string | null, allowNegative = false): Amount | null => value
    && new RegExp(`^${allowNegative ? '-?' : ''}\\d{1,18}\\.\\d{2}$`).test(value)
    ? { raw: value, value }
    : null;
  const gross = amount(extraction.grossAmount);
  const net = amount(extraction.netAmount);
  const deductions = amount(extraction.deductionsAmount, true);
  const remunerative = amount(extraction.remunerativeAmount, true);
  const nonRemunerative = amount(extraction.nonRemunerativeAmount, true);
  if (!gross || !net || !deductions || extraction.lineItems.some((item) => !/^-?\d{1,18}\.\d{2}$/.test(item.amount))) {
    return true;
  }
  return !totalsBalance(gross, deductions, net)
    || !componentsBalance(gross, remunerative, nonRemunerative)
    || !deductionsMatchTotal(extraction.lineItems, deductions);
}

function hasAmountLabel(lines: string[], labels: RegExp[]): boolean {
  return lines.some((line) => labels.some((label) => label.test(fold(line))));
}

function missingField(fieldPath: string, fieldRecognized: boolean): ExtractedField {
  return {
    confidence: 0,
    fieldPath,
    interpretedValue: null,
    rawValue: '',
    signals: { missingReason: fieldRecognized ? 'VALUE_NOT_INTERPRETABLE' : 'LABEL_OR_LAYOUT_NOT_RECOGNIZED' },
    source: 'RULE',
  };
}

function aliasValues(lines: string[], aliases: readonly string[] | undefined): string[] {
  if (!aliases) return [];
  const labels = aliases.map((alias) => fold(alias).replace(/[.:]+$/, '').trim());
  return lines.flatMap((line, index) => {
    const trimmed = line.trim();
    const normalized = fold(trimmed);
    const label = labels.find((entry) => normalized.startsWith(entry)
      && (!normalized[entry.length] || /[\s:\-]/.test(normalized[entry.length]!)));
    if (!label) return [];
    // Folding removes combining marks, so slice the original only after locating the literal label boundary.
    let end = 0;
    while (end < trimmed.length && fold(trimmed.slice(0, end)).length < label.length) end++;
    const inline = trimmed.slice(end).replace(/^[\s:]+/, '').trim();
    return [inline || lines[index + 1]?.trim() || ''];
  });
}

function extractAliasAmount(lines: string[], aliases: readonly string[] | undefined): Amount | null {
  const candidates = aliasValues(lines, aliases).flatMap((value) => {
    const match = value.match(amountAtEnd);
    if (!match || match.index !== 0 || !hasMoneyFormatting(value)) return [];
    const amounts = amountsInLine(value);
    return amounts.length === 1 ? [{ raw: value, value: amounts[0]!.value, confidence: 0.88 }] : [];
  });
  // Repeated contradictory labels require review; never select the first convenient amount.
  return candidates.length === 1 ? candidates[0]! : null;
}

function extractAliasPeriod(lines: string[], aliases: readonly string[] | undefined): { raw: string; value: string } | null {
  const candidates = aliasValues(lines, aliases).flatMap((raw) => {
    const monthYear = /^(0?[1-9]|1[0-2])\/(20\d{2})$/.exec(raw);
    if (monthYear) return [{ raw, value: `${monthYear[2]}-${monthYear[1]!.padStart(2, '0')}` }];
    return /^20\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? [{ raw, value: raw }] : [];
  });
  return candidates.length === 1 ? candidates[0]! : null;
}

// A signed "Monto" table follows a separate employer-contributions table.
// The same period heading can be repeated on a second, informational page.
function signedPeriod(lines: string[]) {
  let period: { raw: string; value: string } | null = null;
  for (const [index, header] of lines.entries()) {
    if (!/\bm(?:es)?\s+ano\s+apellido\s+y\s+nombre\b/.test(fold(header))) continue;
    const matches = lines.slice(index + 1, index + 7)
      .map((line) => /^\s*(0?[1-9]|1[0-2])\s+(20\d{2})(?=\s|$)/.exec(line)).filter((m) => m !== null);
    const row = matches[0];
    if (matches.length !== 1 || !row) return null;
    const value = row[2] + '-' + row[1]!.padStart(2, '0');
    if (period && period.value !== value) return null;
    period = { raw: row[0].trim(), value };
  }
  return period;
}

function signedSummary(lines: string[]) {
  const start = lines.findIndex(l => /^\s*total\s+sueldos\s+\$/i.test(l));
  const end = lines.findIndex(l => /^\s*remunerativo\s*:/i.test(l));
  if (start < 0 || end < start + 3 || end > start + 302
    || !/^\s*concepto\s+unidad\s+base\s+monto\s*$/i.test(lines[start + 1]!)
    || lines.slice(start + 1).some(l => /^\s*total\s+sueldos\s+\$/i.test(l))
    || lines.slice(end + 1).some(l => /^\s*remunerativo\s*:/i.test(l))) return null;

  function labeledAmount(part: string | undefined): Amount | null {
    if (!part || !/^\s*\$\s*-?[\d.]+,\d{2}\s*$/.test(part)) return null;
    const raw = part.trim();
    const value = parseArgentineAmount(raw);
    return value ? { raw, value } : null;
  }
  const [rem, nonRem, discount, ...more] = lines[end]!
    .replace(/^\s*remunerativo\s*:/i, '').split(/\s+(?:no\s+remunerativo|descuentos)\s*:/i);
  const remunerative = labeledAmount(rem);
  const nonRemunerative = labeledAmount(nonRem);
  const deductions = labeledAmount(discount);
  const gross = labeledAmount(lines[start]!.replace(/^\s*total\s+sueldos\s+/i, ''));
  const net = labeledAmount(lines[end + 1]?.split(/\bsueldo\s+neto\s*/i)[1]);
  if (more.length || !gross || !remunerative || !nonRemunerative || !deductions || !net
    || !/no\s+remunerativo\s*:.*descuentos\s*:/i.test(lines[end]!)) return null;
  return { gross, remunerative, nonRemunerative, deductions, net, body: lines.slice(start + 2, end) };
}

// Negative earnings (leave reversals, for example) are not necessarily
// deductions. Only accept one unambiguous split reconciling all three groups.
function signedItems(table: NonNullable<ReturnType<typeof signedSummary>>): PayrollLineItem[] | null {
  const rows: { label: string; amount: string; concept: typeof concepts[number] | undefined }[] = [];
  const sums = [0n];
  const cents = (value: string) => BigInt(value.replace('.', ''));
  for (const line of table.body) {
    const row = /^\s*\d{1,8}\s*[-–]\s*(.+)$/.exec(line);
    const token = row && amountAtEnd.exec(row[1]!);
    if (!token || !row || !/,\d{2}$/.test(token[0].trim())) return null;
    const raw = token[0].trim();
    const value = parseArgentineAmount(raw);
    const label = lineDescription(row[1]!.slice(0, token.index).split(/\s{2,}/)[0]!, 240);
    if (!value || !label) return null;
    const normalized = fold(label);
    rows.push({ label, amount: value, concept: concepts.find(c => c.pattern.test(normalized)) });
    sums.push(sums.at(-1)! + cents(value));
  }
  const rem = cents(table.remunerative.value);
  const discount = cents(table.deductions.value);
  if (sums.at(-1) !== rem - discount + cents(table.nonRemunerative.value)) return null;
  const left = sums.flatMap((s,i) => s === rem ? [i] : []);
  const right = sums.flatMap((s,i) => s === rem - discount ? [i] : []);
  if (left.length !== 1 || right.length !== 1 || left[0]! > right[0]!) return null;
  const result: PayrollLineItem[] = [];
  for (const [i, row] of rows.entries()) {
    const deduction = i >= left[0]! && i < right[0]!;
    if (row.concept && (row.concept.type === 'DEDUCTION') !== deduction) return null;
    if (deduction && !row.amount.startsWith('-')) return null;
    result.push(deduction ? {
      amount: row.amount.slice(1), confidence: 0.86, itemType: 'DEDUCTION',
      rawDescription: 'Deducción', normalizedConceptCode: null, isRecurring: null,
    } : {
      amount: row.amount, confidence: 0.86, itemType: 'EARNING',
      rawDescription: row.label, normalizedConceptCode: row.concept?.code ?? null,
      isRecurring: row.concept?.recurring ?? null,
      sourceField: i < left[0]! ? 'settlement.remunerativeAmount' : 'settlement.nonRemunerativeAmount',
    });
  }
  return result;
}

export function extractArgentinePayroll(text: string, source: Exclude<FieldSource, 'RULE'>, layoutAliases?: LayoutAliases): PayrollExtraction {
  const aliases = validateLayoutAliases(layoutAliases) ?? {};
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const signed = hasSignedPayrollSummary(fold(text));
  const summary = signed ? signedSummary(lines) : null;
  const signedRows = summary && signedItems(summary);
  const period = signed ? signedPeriod(lines) : extractPeriod(text) ?? extractAliasPeriod(lines, aliases['settlement.payrollPeriod']);
  const payrollTable = signed ? null : findPayrollTable(lines);
  const tableTotals = summary ?? extractTotalsTable(payrollTable);
  const linesOutsideTable = payrollTable
    ? lines.map((line, index) => index >= payrollTable.headerIndex && index < payrollTable.totalIndex ? '' : line)
    : lines;
  const basicItems = signedRows?.filter(item => item.normalizedConceptCode === 'BASIC_SALARY'
    && /(?:sueldo|salario|remuneracion)\s+basic[oa]/.test(fold(item.rawDescription)));
  const explicitBasic = basicItems?.length === 1 ? basicItems[0] : undefined;
  const basic = explicitBasic ? { raw: explicitBasic.amount, value: explicitBasic.amount, confidence: 0.86 }
    : extractTableBasic(lines, payrollTable) ?? extractAmount(linesOutsideTable, basicAmountLabels)
    ?? extractAliasAmount(linesOutsideTable, aliases['settlement.basicAmount']);
  const remunerative = tableTotals?.remunerative
    ?? extractStackedAmount(lines, remunerativeAmountLabels, payrollTable)
    ?? extractAliasAmount(linesOutsideTable, aliases['settlement.remunerativeAmount']);
  const nonRemunerative = tableTotals?.nonRemunerative
    ?? extractStackedAmount(lines, nonRemunerativeAmountLabels, payrollTable)
    ?? extractAliasAmount(linesOutsideTable, aliases['settlement.nonRemunerativeAmount']);
  const summarizedGrossValue = remunerative && nonRemunerative
    ? addAmounts(remunerative.value, nonRemunerative.value)
    : null;
  const summarizedGross = summarizedGrossValue && !summarizedGrossValue.startsWith('-') ? {
    confidence: 0.8,
    raw: `${remunerative!.raw} + ${nonRemunerative!.raw}`,
    source: 'RULE' as const,
    value: summarizedGrossValue,
  } : null;
  const gross = signed && !signedRows ? null : tableTotals?.gross ?? extractAmount(lines, grossAmountLabels) ?? summarizedGross
    ?? extractAliasAmount(linesOutsideTable, aliases['settlement.grossAmount']);
  const deductions = tableTotals?.deductions ?? extractAmount(lines, deductionAmountLabels)
    ?? extractAliasAmount(linesOutsideTable, aliases['settlement.deductionsAmount']);
  const netLabelFound = !!summary || hasAmountLabel(lines, netAmountLabels);
  const derivedNet = payrollTable && gross && deductions && netLabelFound
    ? subtractAmounts(gross.value, deductions.value)
    : null;
  const net = summary?.net ?? extractAmount(lines, netAmountLabels) ?? (derivedNet ? {
    confidence: 0.8,
    raw: `${gross!.raw} - ${deductions!.raw}`,
    source: 'RULE' as const,
    value: derivedNet,
  } : null) ?? extractAliasAmount(linesOutsideTable, aliases['settlement.netAmount']);
  const employer = extractEmployer(lines, signed);
  const employerName = employer?.value ?? null;
  const lineItems = signed ? signedRows ?? [] : extractLineItems(lines, payrollTable);
  const type = settlementType(text, lineItems, payrollTable !== null || !!signedRows, gross);
  const fields: ExtractedField[] = [{
    confidence: 0.8,
    fieldPath: 'settlement.type',
    interpretedValue: type,
    rawValue: type,
    source: 'RULE',
  }];

  if (period) fields.push({ confidence: 0.92, fieldPath: 'settlement.payrollPeriod', interpretedValue: period.value, rawValue: period.raw, source });
  else fields.push(missingField('settlement.payrollPeriod', /\b(?:periodo(?:\s+de\s+liquidacion)?|mes)\b/.test(fold(text))
    || aliasValues(lines, aliases['settlement.payrollPeriod']).length > 0));
  if (employer) fields.push({ confidence: employer.confidence, fieldPath: 'employer.name', interpretedValue: employer.value, rawValue: employer.raw, source });
  else fields.push(missingField('employer.name', lines.some((line) => /^\s*(?:empleador|razon\s+social|empresa)\s*[:\-]/.test(fold(line)))));
  const splitTable = Boolean(summary || payrollTable && !payrollTable.combinedEarnings);
  for (const [fieldPath, amount, labelFound] of [
    ['settlement.basicAmount', basic, hasAmountLabel(lines, basicAmountLabels)],
    ['settlement.grossAmount', gross, Boolean(tableTotals?.gross) || hasAmountLabel(lines, grossAmountLabels)
      || (hasAmountLabel(lines, remunerativeAmountLabels) && hasAmountLabel(lines, nonRemunerativeAmountLabels))],
    ['settlement.netAmount', net, netLabelFound],
    ['settlement.remunerativeAmount', remunerative, splitTable || hasAmountLabel(lines, remunerativeAmountLabels)],
    ['settlement.nonRemunerativeAmount', nonRemunerative, splitTable || hasAmountLabel(lines, nonRemunerativeAmountLabels)],
    ['settlement.deductionsAmount', deductions, Boolean(tableTotals?.deductions) || hasAmountLabel(lines, deductionAmountLabels)],
  ] as const) {
    if (amount) {
      fields.push({
        confidence: amount.confidence ?? 0.88,
        fieldPath,
        interpretedValue: { amount: amount.value, currencyCode: 'ARS' },
        rawValue: amount.raw,
        source: amount.source ?? source,
      });
    } else {
      fields.push(missingField(fieldPath, labelFound || aliasValues(lines, aliases[fieldPath]).length > 0));
    }
  }

  return {
    basicAmount: basic?.value ?? null,
    currencyCode: 'ARS',
    deductionsAmount: deductions?.value ?? null,
    employerName,
    fields,
    grossAmount: gross?.value ?? null,
    lineItems,
    needsReview: (signed && !signedRows) || !period || !gross || !net || !deductions || !totalsBalance(gross, deductions, net)
      || !componentsBalance(gross, remunerative, nonRemunerative)
      || !deductionsMatchTotal(lineItems, deductions),
    netAmount: net?.value ?? null,
    nonRemunerativeAmount: nonRemunerative?.value ?? null,
    payrollPeriod: period?.value ?? null,
    remunerativeAmount: remunerative?.value ?? null,
    settlementType: type,
  };
}
