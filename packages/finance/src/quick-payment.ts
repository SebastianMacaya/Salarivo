import { cents, decimal, financeSummary, type MovementView } from "./engine.ts";
import { rentChanges, rentDistribution, rentIndex, rentPlan, type Rental } from "./rent-payment.ts";
import type { Currency, FinanceChanges, FinanceData, Payment } from "./model.ts";

type Request = {
  label: string; amount: string; currency: Currency; period: string; accountId: string; at: string;
};
type Preview = { issue: string } | {
  amount: string; pending: string; rental: boolean; changes: FinanceChanges;
};

function words(text: string) {
  return text.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// Search a single book and period. The prompt may contain the user's own query,
// never raw labels, providers, account names or notes from the book.
function obligations(data: FinanceData, request: Omit<Request, "accountId">) {
  const { period, currency, at } = request;
  const query = words(request.label);
  const { items } = financeSummary(data, period, { asOf: at, carry: false });
  const { byItem } = rentIndex(items, data.payments);
  const cards = new Map(data.cards.map(c => [c.id, c]));
  const matches: { rows: MovementView[]; rent?: Rental }[] = [];
  const seen = new Set<Rental>();
  let component = false;
  const matchesName = (name?: string) => !!name && (" " + words(name) + " ").includes(" " + query + " ");
  for (const item of items) {
    if (item.currency !== currency || !["expense", "statement", "loan"].includes(item.kind)
      || item.historical || item.excluded || item.cancelled || item.status === "cancelled") continue;
    const rent = byItem.get(item.id);
    if (rent) {
      if (seen.has(rent)) continue;
      seen.add(rent);
      if (query === "alquiler" || matchesName(rent.label) || rent.items.some(m => m.housing?.part === "rent" && matchesName(m.label))) {
        matches.push({ rows: rent.pending, rent });
      } else if (rent.items.some(m => matchesName(m.label) || matchesName(m.housing?.provider))) component = true;
      continue;
    }
    const card = item.kind === "statement" && item.cardId ? cards.get(item.cardId) : undefined;
    const names = [item.label, item.housing?.provider];
    if (card) {
      names.push("tarjeta", "resumen", card.label, card.network);
      if (card.network) names.push("tarjeta " + card.network, "resumen " + card.network);
    }
    if (item.kind === "loan") names.push("cuota", "préstamo", "cuota del préstamo");
    if (names.some(matchesName)) matches.push({ rows: [item] });
  }
  return { component, matches };
}

// A photo captioned "comprobante" can only point to an existing payment.
// A joint rent payment is one candidate even when it spans several lines.
export function receiptPayments(data: FinanceData, request: Omit<Request, "accountId"> & { accountId?: string }) {
  if (!words(request.label) || !request.amount) return;
  const { component, matches } = obligations(data, request);
  if (component) return;
  const candidates = new Set(matches.flatMap(m => (m.rent?.items ?? m.rows).map(r => r.id)));
  const groups = new Map<string, Payment[]>();
  for (const p of data.payments) {
    if (p.reversed || p.debit || p.at > request.at || (request.accountId && p.accountId !== request.accountId)) continue;
    const key = p.rent && p.groupId ? "rent:" + p.groupId : p.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  const result = [...groups.values()].filter(group => group.every(p => candidates.has(p.movementId))
    && group.reduce((sum, p) => sum + cents(p.amount), 0n) === cents(request.amount));
  return result.length === 1 ? result[0] : undefined;
}

export function quickPayment(data: FinanceData, request: Request, id: () => string): Preview {
  const { accountId, currency, at } = request;
  const review = { issue: "Revisá el importe y el estado del compromiso en Salarivo antes de registrar el pago." };
  if (!words(request.label) || !data.accounts.some(a => a.id === accountId && a.currency === currency && !a.archived && a.type !== "investment")) return review;
  const { component, matches } = obligations(data, request);
  if (component) return { issue: "Ese concepto se paga junto con el alquiler. Escribí «pagué alquiler» y la cuenta o revisá la liquidación en Salarivo." };
  if (!matches.length) return { issue: "No encontré ese compromiso en el período indicado. Revisá el nombre o indicá el mes (MM/AAAA). Para un gasto nuevo escribí, por ejemplo, 2500 merienda MP." };
  if (matches.length > 1) return { issue: "Hay más de una coincidencia. Escribí el nombre completo del compromiso o elegilo en Salarivo." };
  const { rows, rent } = matches[0]!;
  if (!rows.length || rows[0]!.status === "paid") return { issue: "Ese compromiso ya figura pagado. No se registró otro pago." };
  if (rows.some(m => !m.payable || !m.included || !m.remaining || m.certainty !== "confirmed")) return review;
  const ids = new Set(rows.map(m => m.id));
  if (data.payments.some(p => ids.has(p.movementId) && !p.reversed && Date.parse(p.at) > Date.parse(at))) return review;
  const owed = rows.reduce((total, row) => total + cents(row.remaining!), 0n);
  const amount = request.amount ? cents(request.amount) : owed;
  if (amount <= 0n || amount > owed) return { issue: "El importe debe ser positivo y no superar el saldo pendiente. Revisalo en Salarivo." };
  const preview = { amount: decimal(amount), pending: decimal(owed - amount), rental: !!rent };
  if (rent) {
    const plan = rentPlan(rows);
    const allocation = rentDistribution(plan, amount, amount < owed);
    return { ...preview, changes: rentChanges(data, plan, allocation, { accountId, at }, id) };
  }
  return { ...preview, changes: {
    payments: [{ id: id(), movementId: rows[0]!.id, accountId, at, amount: preview.amount }],
  } };
}
