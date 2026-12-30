import { buenosAiresDate, findInstitution, type Currency, type Payment } from "@salarivo/finance";
import type { PaymentProof } from "./finance-attachments.ts";

export type ReceiptMatch = { payments: Payment[]; hint: string; period: string };
export type MenuAction = "next" | "prev" | "back" | number;
export type PaymentDisplay = {
  id: string; type: string | null; concept: string | null; account: string | null; institution: string | null;
};
type PeriodChoice = { period: string; pending: string; concept?: string; command: NonNullable<PaymentProof["command"]> };
type Option = { detail: string; button: string; payments: PaymentProof["payments"] } &
  ({ command?: never; date: string; time: string } |
    { command: PeriodChoice["command"]; cycle: string; month: string; concept?: string });
export type ReceiptMenu = {
  heading: string; options: Option[]; start: number; selected: number | null;
};
const pageSize = 5;
const time = new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const monthName = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", month: "long", year: "numeric" });
const serviceHints = new Set(["Luz", "Gas", "Agua", "Internet", "Telefonía", "Expensas", "Cable", "Seguro", "Municipales"]);
const sources = new Map([["bank", "Banco"], ["wallet", "Billetera"], ["cash", "Efectivo"], ["investment", "Inversión"]]);
const segments = new Intl.Segmenter("es", { granularity: "grapheme" });
const letters = (text: string) => Array.from(segments.segment(text), part => part.segment);

// Free text is never a source of links, bank numbers or commands in the chat.
// A rejected name falls back to the receipt hint or an institutional preset.
function displayName(value?: string | null) {
  const text = value?.normalize("NFKC").trim().replace(/\s+·\s+/gu, " ").replace(/\s+(?:0[1-9]|1[012])\/\d{4}$/u, "");
  if (!text || text.length > 160 || !/^[\p{L}\p{M}\p{Nd} &'’(),+\-]+$/u.test(text)
    || !/\p{L}/u.test(text) || text.replace(/[^\p{Nd}]/gu, "").length >= 4
    || /\b(?:cbu|cvu|cuit|cuil|dni|iban|alias|cvv2?|cvc2?|pin|clave|contraseña|password|token|passcode)\b/iu.test(text)) return;
  return text.replace(/ +/g, " ");
}

function compact(parts: string[], limit: number) {
  return parts.length <= limit ? parts.join("") : parts.slice(0, limit - 1).join("").trimEnd() + "…";
}

// The caller supplies a private label only when the owner permits it. Never
// substitute a recipient or arbitrary text from the receipt for a generic hint.
export function serviceName(hint: string, privateLabel?: string) {
  const name = displayName(privateLabel) ?? (serviceHints.has(hint) ? hint : "Servicio");
  return compact(letters(name), 64);
}

// Reserve room for the whole amount and both names. The numbered message above
// the keyboard retains the date, time, period and longer versions of the names.
function choiceText(index: number, concept: string, total: string, account: string) {
  const left = letters(concept), right = letters(account);
  const prefix = (index + 1) + ". ";
  const room = 34 - prefix.length - total.length - 6;
  const leftRoom = Math.max(Math.floor(room / 2), room - right.length);
  return prefix + compact(left, leftRoom) + " · " + total + " · " + compact(right, room - Math.min(leftRoom, left.length));
}

function buttonTotal(currency: Currency, amount: string) {
  return (currency === "ARS" ? "$" : "US$") + amount.replace(/,00$/, "");
}

export function receiptMenu(heading: string, matches: ReceiptMatch[], display: Map<string, PaymentDisplay>,
  currency: Currency, amount: string): ReceiptMenu {
  // Each candidate matches this exact receipt total, including joint rent and partial payments.
  const total = buttonTotal(currency, amount);
  const options = matches.map(({ payments, period, hint }, index) => {
    const first = payments[0]!;
    const names = display.get(first.id);
    const bank = names?.institution ? findInstitution(names.institution) : undefined;
    const source = displayName(names?.account) ?? (bank && !bank.generic ? bank.name : undefined)
      ?? sources.get(names?.type ?? "") ?? "Cuenta";
    const concept = first.rent ? "Alquiler conjunto" : displayName(names?.concept)
      ?? (hint === "Destinatario del comprobante" ? "Pago" : displayName(hint) ?? "Pago");
    const cycle = period.split("-").reverse().join("/");
    return {
      date: buenosAiresDate(first.at).split("-").reverse().join("/"),
      time: time.format(new Date(first.at)),
      button: choiceText(index, concept, total, source),
      detail: [compact(letters(concept), 64), total, compact(letters(source), 48), "período " + cycle].join(" · "),
      payments: payments.map(({ id, movementId }) => ({ id, movementId })),
    };
  });
  return { heading, options, start: 0, selected: null };
}

// The payment date is shared by all choices. Each month carries its own
// server-side allocation, distinct from a receipt for an existing payment.
export function periodMenu(heading: string, choices: PeriodChoice[], currency: Currency, amount: string,
  source: string, date: string): ReceiptMenu {
  const total = buttonTotal(currency, amount);
  const account = letters(source === "Cuenta predeterminada" ? "Predet." : source);
  const options = choices.map(({ period, pending, command, concept }) => {
    const cycle = period.split("-").reverse().join("/");
    const prefix = cycle + " · " + total + " · ";
    const month = monthName.format(new Date(period + "-01T00:00:00Z"));
    return {
      cycle, month: month[0]!.toUpperCase() + month.slice(1), ...(concept && { concept }),
      button: prefix + compact(account, 34 - prefix.length),
      detail: pending === "0,00" ? "Pago total" : "Pago parcial · quedan " + currency + " " + pending,
      command, payments: command.changes.payments!.map(({ id, movementId }) => ({ id, movementId })),
    };
  });
  return { heading: heading + "\n" + [currency + " " + amount, source, date].join(" · "), options, start: 0, selected: null };
}

// Ignore forged navigation and indices outside the page actually shown.
export function advanceMenu(menu: ReceiptMenu, action: MenuAction): ReceiptMenu | undefined {
  const { start, options, selected } = menu;
  if (selected !== null) return action === "back" ? { ...menu, selected: null } : undefined;
  if (action === "next" && start + pageSize < options.length) return { ...menu, start: start + pageSize };
  if (action === "prev" && start >= pageSize) return { ...menu, start: start - pageSize };
  if (typeof action === "number" && action >= start && action < start + pageSize && options[action]) {
    return { ...menu, selected: action };
  }
}

export function renderMenu(menu: ReceiptMenu, nonce: string) {
  const { heading, start, options, selected } = menu;
  const button = (text: string, action: string) => ({ text, callback_data: action + ":" + nonce });
  const cancel = button("Cancelar", "cancel");
  if (selected !== null) {
    const choice = options[selected]!;
    const prompt = choice.command
      ? (choice.concept ?? "Alquiler conjunto") + " · " + choice.cycle + "\n" + choice.detail +
        "\n¿Registrás el pago de este mes y adjuntás la foto como PDF privado? No se transfiere dinero."
      : "Elegiste el pago " + (selected + 1) + " del " + choice.date + " a las " + choice.time +
        "\n" + choice.detail + "\n¿Adjuntás la foto como PDF privado a este pago? Tu saldo queda igual.";
    const save = button(choice.command ? "Registrar pago" : "Adjuntar comprobante", "save");
    return {
      text: heading + "\n" + prompt,
      reply_markup: { inline_keyboard: [[save, cancel], [button("Volver a elegir", "back")]] },
    };
  }
  const page = options.slice(start, start + pageSize);
  const rows = page.map((option, offset) => [{
    text: option.button,
    callback_data: "pick:" + nonce + ":" + (start + offset),
  }]);
  const nav = [];
  if (start) nav.push(button("Anterior", "prev"));
  if (start + pageSize < options.length) nav.push(button("Siguiente", "next"));
  if (nav.length) rows.push(nav);
  rows.push([cancel]);
  const first = page[0];
  const question = first?.command
    ? "¿A qué mes corresponde el " + (first.concept ? "servicio" : "alquiler") + "? Elegí uno para revisarlo."
    : "Encontré " + options.length + " pagos posibles. Elegí uno para revisarlo.";
  const list = page.map((o, i) => o.command ? [o.month, o.concept, o.detail].filter(Boolean).join(" · ") :
    (start + i + 1) + ". " + o.date + " · " + o.time + "\n" + o.detail).join(first?.command ? "\n" : "\n\n");
  return {
    text: heading + "\n" + question + "\n\n" + list +
      "\n\nTenés 10 minutos desde la primera propuesta. Si no los distinguís, cancelá y revisalos en Salarivo.",
    reply_markup: { inline_keyboard: rows },
  };
}
