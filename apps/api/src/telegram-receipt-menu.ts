import { buenosAiresDate, type Payment } from "@salarivo/finance";
import type { PaymentProof } from "./finance-attachments.ts";

export type ReceiptMatch = { payments: Payment[]; hint: string; period: string };
export type MenuAction = "next" | "prev" | "back" | number;
type Option = { date: string; time: string; detail: string; payments: PaymentProof["payments"] };
export type ReceiptMenu = {
  heading: string; options: Option[]; start: number; selected: number | null;
};
const pageSize = 5;
const time = new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const sources = new Map([["bank", "Banco"], ["wallet", "Billetera"], ["cash", "Efectivo"]]);

// No raw OCR, account names, private movement labels or IDs in the keyboard.
export function receiptMenu(heading: string, matches: ReceiptMatch[], types: Map<string, string>): ReceiptMenu {
  const options = matches.map(({ payments, period, hint }) => {
    const first = payments[0]!;
    const source = sources.get(types.get(first.accountId) ?? "");
    const cycle = period.split("-").reverse().join("/");
    return {
      date: buenosAiresDate(first.at).split("-").reverse().join("/"),
      time: time.format(new Date(first.at)),
      detail: [hint, source, "período " + cycle].filter(Boolean).join(" · "),
      payments: payments.map(({ id, movementId }) => ({ id, movementId })),
    };
  });
  return { heading, options, start: 0, selected: null };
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
    return {
      text: heading + "\nElegiste el pago " + (selected + 1) + " del " + choice.date + " a las " + choice.time +
        "\n" + choice.detail + "\n¿Adjuntás la foto como PDF privado a este pago? Tu saldo queda igual.",
      reply_markup: { inline_keyboard: [[button("Adjuntar comprobante", "save"), cancel], [button("Volver a elegir", "back")]] },
    };
  }
  const page = options.slice(start, start + pageSize);
  const rows = page.map((option, offset) => [{
    text: (start + offset + 1) + " · " + option.date + " · " + option.time,
    callback_data: "pick:" + nonce + ":" + (start + offset),
  }]);
  const nav = [];
  if (start) nav.push(button("Anterior", "prev"));
  if (start + pageSize < options.length) nav.push(button("Siguiente", "next"));
  if (nav.length) rows.push(nav);
  rows.push([cancel]);
  return {
    text: heading + "\nEncontré " + options.length + " pagos posibles. Elegí uno para revisarlo.\n\n" +
      page.map((o, i) => (start + i + 1) + ". " + o.date + " · " + o.time + "\n" + o.detail).join("\n\n") +
      "\n\nTenés 10 minutos desde la primera propuesta. Si no los distinguís, cancelá y revisalos en Salarivo.",
    reply_markup: { inline_keyboard: rows },
  };
}
