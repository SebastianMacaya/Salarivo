import { spawn } from "node:child_process";
import { cents, decimal } from "@salarivo/finance";
import { confirmTicketAmount, payroll, ticketPage, type TicketPage } from "./telegram-amount.ts";

export const telegramPhotoLimits = { bytes: 4 * 1024 * 1024, pixels: 12_000_000, side: 8192 } as const;
const maxText = 48 * 1024;
type Receipt = { amount: string; currency: "ARS" | "USD"; label?: string; origin?: "santander"; clues?: ReturnType<typeof receiptClues> };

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

const total = /^(?:TOTAL(?: A PAGAR| PAGADO| DE LA COMPRA| FINAL)?|(?:IMPORTE|MONTO)(?: TOTAL| PAGADO| TRANSFERIDO)?|PAGASTE|TRANSFERISTE)(?=$|[ $:])\s*:?\s*/;
const debited = /^IMPORTE DEBITADO(?=$|[ $:])\s*:?\s*/;
const currencyPrefix = /^(?:\$|US\$|U\$S|USD\b|ARS\b|AR\$)/;
const paid = /^(?:PAGO(?: DE SERVICIOS?)? (?:APROBADO|REALIZADO|EXITOSO)|COMPROBANTE DE (?:PAGO(?: DE (?:SERVICIOS?|FACTURAS?))?|TRANSFERENCIA)|TRANSFERENCIA (?:REALIZADA(?: CON EXITO)?|EXITOSA)|YA PAGASTE)$/;

const months = "ENERO FEBRERO MARZO ABRIL MAYO JUNIO JULIO AGOSTO SEPTIEMBRE OCTUBRE NOVIEMBRE DICIEMBRE".split(" ");
const paymentDate = /^(?:(?:FECHA(?: Y HORA)?(?: DE(?: LA|L)? (?:PAGO|TRANSFERENCIA|OPERACION|EJECUCION))?|LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADO|DOMINGO)[:, ]+)?(\d{1,2})(?:[./-](\d{1,2})[./-]| DE ([A-Z]+) DE )(\d{4})\b/;
const providers = new Map(Object.entries({
  EDERSA: "Luz", EDENOR: "Luz", EDESUR: "Luz", CAMUZZI: "Gas", METROGAS: "Gas", AYSA: "Agua",
}));
const utilities = new Map([...providers, ...Object.entries({
  LUZ: "Luz", ELECTRICIDAD: "Luz", ELECTRICA: "Luz", GAS: "Gas", AGUA: "Agua", AGUAS: "Agua",
  INTERNET: "Internet", TELEFONIA: "Telefonía", CELULAR: "Telefonía", EXPENSAS: "Expensas",
  CABLE: "Cable", MUNICIPALES: "Municipales", MUNICIPALIDAD: "Municipales", SEGURO: "Seguro", SEGUROS: "Seguro",
})]);
// PostgreSQL prefilter for expenses outside a lease. Only fixed catalog keys
// may enter this expression. OCR and private service names never enter SQL.
export const servicePattern = "\\m(" + [...utilities.keys()].join("|").replace("TELEFONIA", "TELEFON[IÍ]A")
  .replace("ELECTRICA", "EL[EÉ]CTRICA") + ")\\M";
const services = new Map([...utilities, ...Object.entries({
  ALQUILER: "Alquiler", ALQUILERES: "Alquiler", PRESTAMO: "Préstamo",
})]);
const payee = /^(?:PARA|DESTINATARIO|BENEFICIARIO|DESTINO|COMERCIO|EMPRESA(?: PRESTADORA)?|PROVEEDOR|ENTE|PAGASTE A|TRANSFERISTE A|CONCEPTO(?: DE)?(?: TRANSFERENCIA)?|(?:NOMBRE DEL )?SERVICIO|MOTIVO)(?:$|[: ]+)/;
const ignore = /\b(?:DEL|LOS|LAS|POR|CON|PAGO|PAGOS|COMPRA|GASTO|CUOTA|TARJETA|TICKET|FACTURA|NRO|BANCO|CREDITO|DEBITO|MONTO|IMPORTE|TOTAL|MERCADO ?PAGO|COMPROBANTE|SERVICIOS?|EFECTIVO|PAGADO|PAGASTE|TRANSFERENCIA|SRL|SAS|ARS|USD)\b/g;
function nameWords(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z]+/g, " ")
    .replace(ignore, " ").split(" ").filter(w => w.length >= 3 && !months.includes(w));
}

// Only compare local recipient/header words. The caller receives a predicate, never
// the name or OCR text. An explicit recipient overrides a wallet or sender heading.
function receiptClues(lines: string[]) {
  const dates = new Set<string>();
  const recipients: string[] = [], headings: string[] = [];
  let ambiguous = false, paymentDocument = false, sender = false;
  let rentConcept = false, paymentEvidence = false;
  for (const [i, line] of lines.entries()) {
    const date = paymentDate.exec(line);
    if (date) {
      const month = date[2] ?? String(months.indexOf(date[3]!) + 1);
      const iso = date[4] + "-" + month.padStart(2, "0") + "-" + date[1]!.padStart(2, "0");
      if (!Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) ambiguous = true;
      else dates.add(iso);
      continue;
    }
    if (paid.test(line) || /\b(?:TRANSFERENCIA|TRANSFERISTE|PAGASTE|PAGADO)\b/.test(line)) paymentDocument = true;
    if (paid.test(line) || debited.test(line) || /^(?:PAGASTE|TRANSFERISTE|(?:TOTAL|IMPORTE|MONTO) PAGADO)\b/.test(line)) paymentEvidence = true;
    if (/^(?:DE|DESDE|ORIGEN|REMITENTE|CLIENTE|TITULAR|PAGADOR|PAGASTE CON|CON|MEDIO DE PAGO|FORMA DE PAGO|TARJETA|VISA|MASTERCARD|CUENTA)\b/.test(line)) sender = true;
    if (i > 60) continue;
    const prefix = payee.exec(line);
    const name = prefix ? line.slice(prefix[0].length) || lines[i + 1] : line;
    if (!name || name.length > 160 || /@|\b(?:CUIL|DNI|CUIT|CBU|CVU|ALIAS|CUENTA|CLIENTE|TITULAR|DOMICILIO|FECHA|DIRECCION|TELEFONO|OPERACION)\b/.test(name)) continue;
    // Opening a new debit requires an explicit rent concept on a payment document.
    // A landlord's name, a rental business or the amount alone cannot authorize this path.
    if (prefix && /^(?:CONCEPTO|SERVICIO|MOTIVO)\b/.test(line) &&
      /^ALQUILER(?:ES)?(?: DE (?:VIVIENDA|CASA|DEPARTAMENTO))?(?: [0-9]{1,2}[/.-][0-9]{4})?$/.test(name)) rentConcept = true;
    if (prefix) recipients.push(name);
    else if (!sender && i < 4 && !paid.test(line) && !total.test(line)) headings.push(name);
  }
  const names = (recipients.length ? recipients : headings).map(nameWords);
  const tags = new Set(names.flatMap(words => words.flatMap(w => services.get(w) ?? labels.get(w) ?? [])));
  const issuers = new Set(names.flat().filter(w => providers.has(w)));
  const service = names.flat().map(w => utilities.get(w)).find(Boolean);
  // Private service names and providers stay local. Without a public utility clue
  // require a whole recipient name, never an amount or a sender/header alone.
  function matchService(label: string, provider?: string, merchant?: string) {
    const fields = [label, provider, merchant].flatMap(v => v ? [nameWords(v)] : []);
    const tokens = fields.flat();
    if (issuers.size && tokens.some(w => providers.has(w) && !issuers.has(w))) return;
    const kinds = new Set(tokens.flatMap(w => utilities.get(w) ?? []));
    if (kinds.size > 1 || (service && kinds.size && !kinds.has(service))) return;
    const exact = recipients.length && fields.some(words => words.length &&
      names.some(name => words.length === name.length && words.every((word, i) => word === name[i])));
    if (exact) return service ?? kinds.values().next().value ?? "Servicio";
    if (service && kinds.has(service) && names.some(words =>
      words.some(w => providers.has(w)) || utilities.get(words[0]!) === service ||
      (words[0] === "ENERGIA" && words[1] === "ELECTRICA") ||
      (words[0] === "TASAS" && words[1] === "MUNICIPALES"))) return service;
  }
  const date = dates.values().next().value;
  return {
    ...(date && { date }), ambiguous: ambiguous || dates.size > 1 || tags.size > 1 || issuers.size > 1, paymentDocument,
    rent: rentConcept && paymentEvidence,
    ...(paymentEvidence && !rentConcept && (service || recipients.length) && { matchService }),
    match(value: string) {
      const words = nameWords(value);
      if (!words.length) return;
      if (words.length === 1 && services.has(words[0]!) && tags.size === 1 && tags.has(services.get(words[0]!)!)) {
        return services.get(words[0]!);
      }
      if (!names.some(name => words.every(w => name.includes(w)))) return;
      return tags.size === 1 ? tags.values().next().value : "Destinatario del comprobante";
    },
  };
}

// undefined allows a different page segmentation. Conflicts are final, even on retry.
function extract(text: string, identify = false): Receipt | null | undefined {
  if (text.length > maxText) return null;
  const lines = text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().split(/\r?\n/)
    .map(s => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (lines.some(line => payroll.test(line))) return null;
  let result: Receipt | undefined;
  for (const [i, line] of lines.entries()) {
    const debit = debited.exec(line);
    const anchor = debit ?? total.exec(line);
    let value: string;
    if (anchor) {
      value = line.slice(anchor[0].length);
      if (!value || /^(?:ARS|AR\$|US\$|U\$S|USD|\$)$/.test(value)) value += lines[i + 1] ?? "";
      // A debit field can sit above account identifiers. Require a monetary marker.
      if (debit && !currencyPrefix.test(value) && !/\s(?:ARS|USD|PESOS|DOLARES)$/.test(value)) return null;
    } else if (paid.test(line)) {
      // Wallet receipts may print a date between the heading and the charge.
      value = lines[i + 1] ?? "";
      if (paymentDate.test(value)) value = lines[i + 2] ?? "";
      if (!currencyPrefix.test(value)) continue;
    } else continue;
    // Exclude taxes, subtotals, tendered cash and other unrelated fields.
    if (!/^(?:[0-9$]|US\$|U\$S|USD\b|ARS\b|AR\$)/.test(value)) continue;
    const next = receiptMoney(value);
    if (!next || (result && (next.currency !== result.currency || next.amount !== result.amount))) return null;
    result ??= next;
    // A logo can produce a stray glyph. Never infer the issuer from destination fields.
    if (debit && (i === 2 || i === 3 && lines[0]!.length === 1) &&
      lines[i - 1] === "COMPROBANTE DE TRANSFERENCIA" && /^(?:\S |BANCO )?SANTANDER$/.test(lines[i - 2]!)) {
      result.origin = "santander";
    }
  }
  if (!result) return undefined;
  if (identify) result.clues = receiptClues(lines);
  for (const line of lines.slice(0, 4)) {
    const label = labels.get(line.split(" ")[0]!);
    if (label) return { ...result, label };
  }
  return result;
}

export function parseReceiptTotal(text: string, identify = false): Receipt | null {
  return extract(text, identify) ?? null;
}

// Called by the background queue only. The optional reader gets a numeric mask after both local attempts.
export async function readTelegramReceipt(bytes: Buffer, fallback?: (crop: Buffer) => Promise<string | null>,
  identify = false): Promise<Receipt | null> {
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
    const result = extract(page.text, identify);
    if (!fallback || !page.candidate?.uncertain) {
      if (first?.candidate && (page.candidate?.digits !== first.candidate.digits ||
        page.candidate?.currency !== first.candidate.currency)) return null;
      if (result !== undefined) return result;
    } else {
      // A doubled punctuation mark sometimes replaces the decimal separator.
      // Check the *entire* local ticket for conflicts before releasing a crop.
      const checked = result ?? extract(page.text.replace(/([.,])([.,])(?=\d{2}$)/gm, "$1"), identify);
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
