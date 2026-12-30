import { crc32, deflateSync } from "node:zlib";

type Word = { text: string; left: number; top: number; width: number; height: number; confidence: number };
type Candidate = { word: Word; digits: string; currency: string; uncertain: boolean };
export type TicketPage = { text: string; candidate?: Candidate };

const sensitive = /\b(?:DNI|CUIT|CUIL|CBU|CVU|ALIAS|TARJETA|CUENTA|DOMICILIO|NOMBRE|CLIENTE|CORREO|MAIL|DIRECCION|TELEFONO|TEL|CELULAR|DOCUMENTO|PASAPORTE|TITULAR|LEGAJO|EMPLEADO|EMPLEADOR|CLAVE)\b|@|(?:\d[\s().+-]*){10}/;
const context = /\b(?:TICKET|TIQUE|FACTURA|COMPROBANTE DE (?:COMPRA|PAGO)|SUBTOTAL|PUNTO DE VENTA)\b/;
export const payroll = /\b(?:SUELDOS?|SALARIOS?|SALARIAL|HABERES|REMUNERACION(?:ES)?|REMUNERATIV[OA]S?|LIQUIDACION DE HABERES|NETO A COBRAR|EMPLEADOR|EMPLEADO|LEGAJO|APORTES|JUBILACION|AGUINALDO|OBRA SOCIAL)\b/;

function locate(lines: Word[][], text: string): Candidate | undefined {
  const plain = text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase();
  if (!context.test(plain) || payroll.test(plain) || sensitive.test(plain)
    || (plain.match(/\b(?:TOTAL|MONTO|IMPORTE|PAGASTE)\b/g) ?? []).length !== 1) return;
  for (const line of lines) {
    const final = line.at(-1);
    if (!final || !/^\d{1,6}[.,]{1,2}\d{2}$/.test(final.text)) continue;
    const before = line.slice(0, -1).map(w => w.text).join(" ").toUpperCase();
    const match = /^TOTAL(?: A PAGAR| PAGADO| FINAL)?:? (ARS|USD|AR\$|US\$|U\$S|\$)$/.exec(before);
    const unit = line.at(-2);
    if (!match || !unit || unit.left + unit.width >= final.left || unit.confidence < 35 || line[0]!.confidence < 45) continue;
    // A word from another column or a second text line must never enter the crop.
    if (lines.some(row => row.some(w => w !== final && w.left < final.left + final.width && w.left + w.width > final.left
      && w.top < final.top + final.height && w.top + w.height > final.top))) return;
    const digits = final.text.replace(/[.,]/g, "");
    if (/^0+$/.test(digits) || (digits.startsWith("0") && digits.length > 3)) return;
    return { word: final, digits, currency: match[1]!, uncertain: final.confidence < 60 || /[.,]{2}/.test(final.text) };
  }
}

// Never pass TSV, text, coordinates, original image bytes or user data to the external reader.
export function ticketPage(tsv: string, width: number, height: number): TicketPage | null {
  const lines: Word[][] = [];
  let previous = "";
  for (const row of tsv.split("\n")) {
    if (!row.startsWith("5\t")) continue;
    const fields = row.split("\t");
    if (fields.length !== 12 || fields[1] !== "1") return null;
    const text = fields[11]!.trim();
    if (!text) continue;
    const [x, y, w, h, confidence] = fields.slice(6, 11).map(Number) as [number, number, number, number, number];
    if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height
      || !Number.isFinite(confidence) || confidence < 0 || confidence > 100) return null;
    const line = fields.slice(2, 5).join("/");
    if (line !== previous) lines.push([]);
    lines.at(-1)!.push({ text, left: x, top: y, width: w, height: h, confidence });
    previous = line;
  }
  const text = lines.map(line => line.map(w => w.text).join(" ")).join("\n");
  const candidate = locate(lines, text);
  return candidate ? { text, candidate } : { text };
}

function pngChunk(type: string, data: Buffer) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

// Make a fresh binary mask with a white margin. Reject adjoining glyphs, extra marks,
// multiple rows, missing cents or a separator that is not at the foot of the amount.
function digitsPng(pixels: Buffer, stride: number, { word, digits }: Candidate) {
  const { top, left, width, height } = word;
  if (width < 20 || width > 768 || height < 12 || height > 120 || width * height > 48_000
    || width * height * 12 > pixels.length || left < 0 || top < 0 || left + width > stride
    || (top + height) * stride > pixels.length) return null;
  const runs: { first: number; last: number; low: number; high: number }[] = [];
  const margin = 8, row = 1 + width + margin * 2;
  const mask = Buffer.alloc(row * (height + margin * 2), 255);
  for (let y = 0; y < height + margin * 2; y++) mask[y * row] = 0;
  for (let x = 0; x < width; x++) {
    let low = height, high = -1;
    for (let y = 0; y < height; y++) {
      if (pixels[(top + y) * stride + left + x]! >= 128) continue;
      mask[(y + margin) * row + margin + x + 1] = 0;
      low = Math.min(low, y);
      high = y;
    }
    if (high === -1) continue;
    const run = runs.at(-1);
    if (!run || x > run.last + 1) runs.push({ first: x, last: x, low, high });
    else { run.last = x; run.low = Math.min(run.low, low); run.high = Math.max(run.high, high); }
  }
  if (runs.length !== digits.length + 1) return null;
  for (const [i, run] of runs.entries()) {
    const w = run.last - run.first + 1, h = run.high - run.low + 1;
    if (w > height || (i && run.first - runs[i - 1]!.last > height / 2)) return null;
    for (let y = run.low; y <= run.high; y++) {
      const start = (y + margin) * row + margin + run.first + 1;
      if (!mask.subarray(start, start + w).includes(0)) return null;
    }
    if (i === digits.length - 2) {
      if (run.low < height / 2 || w > height / 3) return null;
    } else if (h < height / 2 || run.low > height / 3 || w < height / 14) return null;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(row - 1, 0);
  header.writeUInt32BE(height + 2 * margin, 4);
  header[8] = 8; // 8-bit grayscale, no ancillary chunks.
  // The live service rejected a valid 929-byte mask. Keep the same pixels and
  // avoid sub-KiB files by changing only compression, never adding receipt data.
  let image = deflateSync(mask, { level: 1 });
  if (image.length + 57 < 1024) image = deflateSync(mask, { level: 0 });
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), pngChunk("IHDR", header),
    pngChunk("IDAT", image), pngChunk("IEND", Buffer.alloc(0))]);
  return png.length >= 1024 ? png : null;
}

export async function confirmTicketAmount(first: TicketPage, second: TicketPage, pixels: Buffer, width: number,
  fallback: (crop: Buffer) => Promise<string | null>): Promise<string | null> {
  const a = first.candidate, b = second.candidate;
  if (!a?.uncertain || !b?.uncertain || a.digits !== b.digits || a.currency !== b.currency
    || a.word.top !== b.word.top || a.word.left !== b.word.left || a.word.width !== b.word.width
    || a.word.height !== b.word.height) return null;
  const png = digitsPng(pixels, width, a);
  if (!png || png.length > 65_536) return null;
  try {
    const response = await fallback(png);
    if (!response || response.length > 48) return null;
    // GLM-OCR sometimes marks a standalone number as a Markdown heading.
    const value = response.trim().replace(/^#{1,6}[ \t]+/, "");
    if (!value || !/^(?:0|[1-9]\d{0,5})[.,]\d{2}$/.test(value) || value.replace(/[.,]/g, "") !== a.digits) return null;
    return value;
  } finally { png.fill(0); }
}
