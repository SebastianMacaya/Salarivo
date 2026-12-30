import { spawn } from "node:child_process";
import { cents, decimal } from "@salarivo/finance";
import { confirmTicketAmount, payroll, ticketPage, type TicketPage } from "./telegram-amount.ts";

export const telegramPhotoLimits = { bytes: 4 * 1024 * 1024, pixels: 12_000_000, side: 8192 } as const;
const maxText = 48 * 1024;
type Receipt = { amount: string; currency: "ARS" | "USD"; label?: string };

// Baseline or progressive 8-bit JPEG only. Bound the frame before allocating pixels.
// djpeg subsequently validates the stream and strips all metadata.
export function receiptJpegSize(bytes: Buffer) {
  if (bytes.length < 16 || bytes.length > telegramPhotoLimits.bytes || bytes.readUInt16BE() !== 0xffd8
    || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null;
  let offset = 2;
  for (let markers = 0; markers < 128 && offset + 4 < bytes.length; markers++) {
    if (bytes[offset++] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset++;
    if (offset + 3 > bytes.length) return null;
    const marker = bytes[offset++]!;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length - 2) return null;
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 11 || bytes[offset + 2] !== 8) return null;
      const height = bytes.readUInt16BE(offset + 3), width = bytes.readUInt16BE(offset + 5);
      const components = bytes[offset + 7]!;
      if ((components !== 1 && components !== 3) || length !== 8 + components * 3 ||
        Math.min(height, width) < 64 || Math.max(height, width) > telegramPhotoLimits.side ||
        height * width > telegramPhotoLimits.pixels) return null;
      return { height, width };
    }
    if (!(marker >= 0xe0 && marker <= 0xef) && ![0xfe, 0xdb, 0xc4, 0xdd].includes(marker)) return null;
    offset += length;
  }
  return null;
}

export function runReceiptTool(input: Buffer, executable: "djpeg" | "cjpeg" | "tesseract", args: string[], maxBytes: number) {
  return new Promise<Buffer<ArrayBuffer> | null>(resolve => {
    const cpu = executable === "tesseract" ? 7 : 3;
    const child = spawn("/usr/bin/prlimit", [
      "--core=0", "--fsize=0", "--as=402653184", "--cpu=" + cpu, "--nofile=48", "--", "/usr/bin/" + executable, ...args,
    ], {
      cwd: "/", env: { OMP_THREAD_LIMIT: "1", LC_ALL: "C.UTF-8" },
      shell: false, stdio: ["pipe", "pipe", "ignore"], timeout: (cpu + 1) * 1000, killSignal: "SIGKILL",
    });
    const chunks: Buffer[] = [];
    let size = 0;
    function fail() {
      child.kill("SIGKILL");
      resolve(null);
    }
    child.once("error", () => resolve(null));
    child.stdin.once("error", fail);
    child.stdout.once("error", fail);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        chunk.fill(0);
        return fail();
      }
      chunks.push(chunk);
    });
    child.once("close", code => {
      const output = code === 0 && size <= maxBytes ? Buffer.concat(chunks, size) : null;
      for (const chunk of chunks) chunk.fill(0);
      resolve(output);
    });
    child.stdin.end(input);
  });
}

const currencyCode = /^(?:USD|US\$|U\$S|DOLARES)$/;
// Keep only an approved generic label. Never return a name, address or arbitrary OCR text.
const labels = new Map(Object.entries({
  SUPERMERCADO: "Supermercado", FARMACIA: "Farmacia", PANADERIA: "Panadería", CARNICERIA: "Carnicería",
  VERDULERIA: "Verdulería", KIOSCO: "Kiosco", MERIENDA: "Merienda", CAFETERIA: "Cafetería",
  RESTAURANTE: "Restaurante", ESTACIONAMIENTO: "Estacionamiento", PIZZERIA: "Pizzería",
}));

function receiptMoney(line: string): Receipt | null {
  const match = /^(?:(ARS|AR\$|US\$|U\$S|USD|\$)\s*)?(\d[\d.,]*)(?:\s*(ARS|USD|PESOS|DOLARES))?$/
    .exec(line.replace(/^(ARS|USD)\s*\$/, "$1"));
  if (!match) return null;
  const [, prefix, value, suffix] = match;
  if (prefix && prefix !== "$" && suffix && currencyCode.test(prefix) !== currencyCode.test(suffix)) return null;
  const currency = currencyCode.test(suffix ?? prefix ?? "") ? "USD" : "ARS";
  let amount = value!;
  if (/^\d{1,3}(?:\.\d{3}){1,2}(?:,\d{2})?$/.test(amount)) amount = amount.replaceAll(".", "");
  else if (/^\d{1,3}(?:,\d{3}){1,2}\.\d{2}$/.test(amount)) amount = amount.replaceAll(",", "");
  if (!/^(?:0|[1-9]\d{0,8})(?:[.,]\d{2})?$/.test(amount)) return null;
  const total = cents(amount.replace(",", "."));
  return total > 0n ? { amount: decimal(total), currency } : null;
}

const total = /^(?:TOTAL(?: A PAGAR| PAGADO| DE LA COMPRA| FINAL)?|(?:IMPORTE|MONTO)(?: TOTAL| PAGADO)?|PAGASTE)(?=$|[ $:])\s*:?\s*/;
const paid = /^(?:PAGO APROBADO|COMPROBANTE DE PAGO|PAGO REALIZADO|YA PAGASTE)$/;

// undefined allows a different page segmentation. Conflicts are final, even on retry.
function extract(text: string): Receipt | null | undefined {
  if (text.length > maxText) return null;
  const lines = text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().split(/\r?\n/)
    .map(s => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (lines.some(line => payroll.test(line))) return null;
  let result: Receipt | undefined;
  for (const [i, line] of lines.entries()) {
    const anchor = total.exec(line);
    let value: string;
    if (anchor) {
      value = line.slice(anchor[0].length);
      if (!value || /^(?:ARS|AR\$|US\$|U\$S|USD|\$)$/.test(value)) value += lines[i + 1] ?? "";
    } else if (paid.test(line)) {
      // Wallet receipts may print a date between the heading and the charge.
      value = lines[i + 1] ?? "";
      if (/^\d{1,2}(?: DE [A-Z]+ DE |[/-]\d{1,2}[/-])\d{4}\b/.test(value)) value = lines[i + 2] ?? "";
      if (!/^(?:\$|US\$|U\$S|USD\b|ARS\b|AR\$)/.test(value)) continue;
    } else continue;
    // Exclude taxes, subtotals, tendered cash and other unrelated fields.
    if (!/^(?:[0-9$]|US\$|U\$S|USD\b|ARS\b|AR\$)/.test(value)) continue;
    const next = receiptMoney(value);
    if (!next || (result && (next.currency !== result.currency || next.amount !== result.amount))) return null;
    result = next;
  }
  if (!result) return undefined;
  for (const line of lines.slice(0, 4)) {
    const label = labels.get(line.split(" ")[0]!);
    if (label) return { ...result, label };
  }
  return result;
}

export function parseReceiptTotal(text: string): Receipt | null {
  return extract(text) ?? null;
}

// Called by the background queue only. The optional reader gets a numeric mask after both local attempts.
export async function readTelegramReceipt(bytes: Buffer, fallback?: (crop: Buffer) => Promise<string | null>): Promise<Receipt | null> {
  const size = receiptJpegSize(bytes);
  if (!size) return null;
  const { width, height } = size;
  const header = Buffer.from("P5\n" + width + " " + height + "\n255\n");
  const length = header.length + width * height;
  const image = await runReceiptTool(bytes, "djpeg", ["-strict", "-maxscans", "24", "-grayscale", "-pnm"], length);
  if (image?.length !== length || !image.subarray(0, header.length).equals(header)) return null;
  let first: TicketPage | undefined;
  for (const mode of ["6", "4"]) {
    const args = ["stdin", "stdout", "-l", "spa", "--oem", "1", "--psm", mode];
    if (fallback) args.push("tsv");
    const output = await runReceiptTool(image, "tesseract", args, fallback ? 256 * 1024 : maxText);
    if (!output) return null;
    const text = output.toString("utf8");
    const page: TicketPage | null = fallback ? ticketPage(text, width, height) : { text };
    if (!page || page.text.length > maxText) return null;
    const result = extract(page.text);
    if (!fallback || !page.candidate?.uncertain) {
      if (first?.candidate && (page.candidate?.digits !== first.candidate.digits ||
        page.candidate?.currency !== first.candidate.currency)) return null;
      if (result !== undefined) return result;
    } else {
      // A doubled punctuation mark sometimes replaces the decimal separator.
      // Check the *entire* local ticket for conflicts before releasing a crop.
      const checked = result ?? extract(page.text.replace(/([.,])([.,])(?=\d{2}$)/gm, "$1"));
      if (!checked) return null;
      if (first) {
        const value = await confirmTicketAmount(first, page, image.subarray(header.length), width, fallback);
        return value && receiptMoney(value)?.amount === checked.amount ? checked : null;
      }
    }
    first = page;
  }
  return null;
}
