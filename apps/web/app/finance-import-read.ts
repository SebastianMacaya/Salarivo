import { statementReview, type TextPiece } from './finance-import-lines.ts';
import { importLimits, readWorkbook } from './finance-import-xlsx.ts';

function requirePdf(ok: boolean) {
  if (!ok) throw new Error('UNSUPPORTED_PDF');
}

// Accept a standalone PDF or exactly the two-part envelope used by the bank.
// Do not decode the XML, interpret MIME parameters, or search for a PDF in
// arbitrary bytes. Only the extracted PDF reaches the fingerprint and worker.
export function extractFinancePdf(buffer: ArrayBuffer): ArrayBuffer {
  if (!buffer.byteLength || buffer.byteLength > importLimits.file) throw new Error('SIZE');
  const bytes = new Uint8Array(buffer);
  let start = 0, end = bytes.length;
  function at(pos: number, text: string) {
    if (pos < 0 || pos + text.length > end) return false;
    for (let i = 0; i < text.length; i++) if (bytes[pos + i] !== text.charCodeAt(i)) return false;
    return true;
  }
  function header() {
    const length = bytes.subarray(start, start + 129).indexOf(13);
    requirePdf(length >= 0 && bytes[start + length + 1] === 10);
    const value = String.fromCharCode(...bytes.subarray(start, start + length));
    start += length + 2;
    return value;
  }
  if (bytes[0] === 45) {
    const boundary = header();
    requirePdf(/^------=_Part_\d{1,18}_-?\d{1,18}\.\d{1,18}$/.test(boundary));
    requirePdf(header() === 'Content-Type: text/xml; charset=utf-8' && header() === '');
    // Opaque single line, bounded before scanning. No DOM, URLs or entities.
    const length = bytes.subarray(start, start + importLimits.xml + 1).indexOf(13);
    requirePdf(length >= 3 && bytes[start] === 60 && bytes[start + length - 1] === 62
      && bytes[start + length + 1] === 10 && !bytes.subarray(start, start + length).includes(10));
    start += length + 2;
    requirePdf(header() === boundary && header() === 'Content-Type: application/pdf'
      && /^Content-ID: [A-Za-z]{1,32}-\d{1,64}$/.test(header()) && header() === '');
    if (at(end - 2, '\r\n')) end -= 2;
    const close = '\r\n' + boundary + '--';
    requirePdf(at(end - close.length, close));
    end -= close.length;
  }
  while (end > start && (bytes[end - 1] === 10 || bytes[end - 1] === 13)) end--;
  requirePdf(end - start >= 14 && /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]$/.test(
    String.fromCharCode(...bytes.subarray(start, start + 9))));
  requirePdf(at(end - 5, '%%EOF') && (bytes[end - 6] === 10 || bytes[end - 6] === 13));
  // Reject another part, concatenated documents and PDF/ZIP hybrids. The
  // supported statement format has a single PDF revision.
  for (const marker of ['%PDF-', '%%EOF', '------=_Part_', 'PK\x03\x04', 'PK\x05\x06']) {
    const first = marker.charCodeAt(0);
    for (let pos = bytes.indexOf(first, start + 1); pos >= 0 && pos < end - 5; pos = bytes.indexOf(first, pos + 1)) {
      requirePdf(!at(pos, marker));
    }
  }
  return buffer.slice(start, end);
}

export async function readFinancePages(buffer: ArrayBuffer, signal: AbortSignal) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer), verbosity: 0, enableXfa: false, disableFontFace: true,
    useSystemFonts: false, stopAtErrors: true, maxImageSize: 0,
    cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
  });
  const stop = () => { void task.destroy().catch(() => undefined); };
  const timer = window.setTimeout(stop, importLimits.milliseconds);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages || pdf.numPages > importLimits.pages || pdf.isPureXfa
        || await pdf.hasJSActions() || await pdf.getJSActions() || await pdf.getAttachments()) {
      throw new Error('UNSUPPORTED_PDF');
    }
    const pages: TextPiece[][] = [];
    let count = 0, characters = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(i);
      if (await page.getJSActions()) throw new Error('UNSUPPORTED_PDF');
      const pieces: TextPiece[] = [];
      const reader = page.streamTextContent().getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const item of value.items) {
            if (typeof item.str !== 'string') continue;
            if (++count > importLimits.cells || (characters += item.str.length) > importLimits.characters) {
              throw new Error('PDF_TOO_LARGE');
            }
            if (!item.str.trim()) continue;
            if (![item.transform[4], item.transform[5], item.width].every(Number.isFinite)) throw new Error('UNSUPPORTED_PDF');
            pieces.push({ x: item.transform[4], y: item.transform[5], width: item.width, text: item.str });
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        page.cleanup();
      }
      pages.push(pieces);
    }
    signal.throwIfAborted();
    if (!pages.some(page => page.length)) throw new Error('NO_TEXT');
    return pages;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    stop();
  }
}

async function readStatement(buffer: ArrayBuffer, signal: AbortSignal) {
  const review = statementReview(await readFinancePages(buffer, signal));
  if (review.preview.lines.length > importLimits.rows) throw new Error('PDF_TOO_LARGE');
  return review;
}

export async function readFinanceFile(file: File, signal: AbortSignal) {
  if (!file.size || file.size > importLimits.file) throw new Error('SIZE');
  const raw = await file.arrayBuffer();
  signal.throwIfAborted();
  const pdf = /\.pdf$/i.test(file.name);
  const bytes = pdf ? extractFinancePdf(raw) : raw;
  const sourceId = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (value) => value.toString(16).padStart(2, '0')).join('');
  signal.throwIfAborted();
  if (pdf) {
    return { source: 'pdf' as const, sourceId, ...await readStatement(bytes, signal) };
  }
  const magic = new Uint8Array(bytes);
  if (/\.xlsx$/i.test(file.name) && magic[0] === 80 && magic[1] === 75) {
    return { source: 'xlsx' as const, sourceId, workbook: await readWorkbook(bytes) };
  }
  throw new Error('TYPE');
}
