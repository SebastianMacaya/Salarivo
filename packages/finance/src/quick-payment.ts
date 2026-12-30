import { buenosAiresDate, cents, decimal, financeSummary, type MovementView } from "./engine.ts";
import { rentChanges, rentDistribution, rentIndex, rentPlan, type Rental } from "./rent-payment.ts";
import type { Currency, FinanceChanges, FinanceData, Payment } from "./model.ts";

type Request = {
  label: string; amount: string; currency: Currency; period: string; accountId: string; at: string;
};
type PaymentInput = Omit<Request, "label" | "period">;
type ServiceMatch = (label: string, provider?: string, merchant?: string) => string | undefined;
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
    const names = [item.label, item.merchant, item.housing?.provider];
    if (card) {
      names.push("tarjeta", "resumen", card.label, card.network);
      if (card.network) names.push("tarjeta " + card.network, "resumen " + card.network);
    }
    if (item.kind === "loan") names.push("cuota", "préstamo", "cuota del préstamo");
    if (names.some(matchesName)) matches.push({ rows: [item] });
  }
  return { component, matches };
}

// Never match a single line of a joint rent payment or add separate installments.
function receiptGroups(payments: Payment[], request: Pick<Request, "amount" | "at"> & { accountId?: string }) {
  const groups = new Map<string, Payment[]>();
  for (const p of payments) {
    if (p.reversed || p.debit || p.at > request.at || (request.accountId && p.accountId !== request.accountId)) continue;
    const key = p.rent && p.groupId ? "rent:" + p.groupId : p.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  return [...groups.values()].filter(group => group.reduce((sum, p) => sum + cents(p.amount), 0n) === cents(request.amount));
}

// One option per matching payment, including all parts of a joint rent payment.
export function receiptPayments(data: FinanceData, request: Omit<Request, "accountId"> & { accountId?: string }): Payment[][] {
  if (!words(request.label) || !request.amount) return [];
  const { component, matches } = obligations(data, request);
  if (component) return [];
  const candidates = new Set(matches.flatMap(m => (m.rent?.items ?? m.rows).map(r => r.id)));
  return receiptGroups(data.payments, request).filter(group => group.every(p => candidates.has(p.movementId)));
}

// A bare photo needs independent recipient evidence, even for a unique total.
// The payment day can differ from the obligation's billing period.
export function suggestReceiptPayments(data: Pick<FinanceData, "movements" | "payments">,
  request: Pick<Request, "currency" | "amount" | "at"> & { date?: string },
  match: (name: string) => string | undefined, matchService?: ServiceMatch) {
  const movements = new Map(data.movements.map(m => [m.id, m]));
  const groups = receiptGroups(data.payments, request).filter(group => group.every(p => {
    const m = movements.get(p.movementId);
    return m && m.currency === request.currency && ["expense", "statement", "loan"].includes(m.kind)
      && !m.cancelled && !m.excluded && !m.housing?.settledExternally && !(m.released && m.reservationOnly);
  }));
  if (!groups.length) return;
  const found = groups.flatMap(payments => {
    const first = payments[0]!;
    if (request.date && buenosAiresDate(first.at) !== request.date) return [];
    const items = payments.map(p => movements.get(p.movementId)!);
    const period = items[0]!.period;
    if (items.some(m => m.period !== period)) return [];
    const bill = items[0]!;
    // A re-sent proof must also find a bill originally chosen through a provider alias.
    if (matchService && !first.rent && bill.kind === "expense") {
      const hint = matchService(bill.label, bill.housing?.provider, bill.merchant);
      if (hint && (hint !== "Servicio" || bill.housing || words(bill.group ?? "") === "servicios")) {
        return [{ payments, period, hint }];
      }
      if (bill.housing?.part === "service" || bill.housing?.part === "fee") return [];
    }
    const names = items.filter(m => !first.rent || m.housing?.part === "rent")
      .flatMap(m => [m.housing?.provider, m.merchant, m.label]);
    if (first.rent) names.push("Alquiler");
    for (const name of names) {
      const hint = name && match(name);
      if (hint) return [{ payments, period, hint: first.rent ? "Alquiler conjunto" : hint }];
    }
    return [];
  });
  return found.length ? found : "review";
}

function validAccount(data: FinanceData, { accountId, currency }: PaymentInput) {
  return data.accounts.some(a => a.id === accountId && a.currency === currency && !a.archived && a.type !== "investment");
}

const review = "Revisá el importe y el estado del compromiso en Salarivo antes de registrar el pago.";

export function quickPayment(data: FinanceData, request: Request, id: () => string): Preview {
  if (!words(request.label) || !validAccount(data, request)) return { issue: review };
  const { component, matches } = obligations(data, request);
  if (component) return { issue: "Ese concepto se paga junto con el alquiler. Escribí «pagué alquiler» y la cuenta o revisá la liquidación en Salarivo." };
  if (!matches.length) return { issue: "No encontré ese compromiso en el período indicado. Revisá el nombre o indicá el mes (MM/AAAA). Para un gasto nuevo escribí, por ejemplo, 2500 merienda MP." };
  if (matches.length > 1) return { issue: "Hay más de una coincidencia. Escribí el nombre completo del compromiso o elegilo en Salarivo." };
  const { rows, rent } = matches[0]!;
  return paymentPreview(data, request, rows, !!rent, id);
}

function receiptObligations(data: FinanceData, at: string) {
  const { allItems } = financeSummary(data, buenosAiresDate(at).slice(0, 7), { asOf: at, carry: false });
  const { byItem } = rentIndex(allItems, data.payments);
  return { allItems, byItem, payments: Map.groupBy(data.payments, p => p.movementId) };
}

type MonthChoice = { period: string; pending: string; changes: FinanceChanges };

// A month button cannot distinguish two properties or two providers in the same period.
function distinctMonths<T extends MonthChoice>(choices: T[]) {
  return [...Map.groupBy(choices, c => c.period).values()].flatMap(group => group.length === 1 ? group : [])
    .sort((a, b) => a.period.localeCompare(b.period));
}

// A receipt identifies a debit, not a billing period. Offer only distinct months
// where the entire confirmed group can accept that debit without changing the bill.
export function pendingRentPayments(data: FinanceData, request: PaymentInput, id: () => string) {
  const choices: MonthChoice[] = [];
  if (!request.amount || !validAccount(data, request)) return [];
  const { byItem, payments } = receiptObligations(data, request.at);
  const originals = new Map(data.movements.map(m => [m.id, m]));
  for (const { pending } of new Set(byItem.values())) {
    const first = pending[0];
    if (!first || first.currency !== request.currency) continue;
    const group = { ...data, movements: pending.map(m => originals.get(m.id)!),
      payments: pending.flatMap(m => payments.get(m.id) ?? []) };
    const result = paymentPreview(group, request, pending, true, id);
    if ("issue" in result) continue;
    choices.push({ period: first.period, pending: result.pending, changes: result.changes });
  }
  return distinctMonths(choices);
}

// The matcher returns a public service hint. A provider alone ("Servicio") needs an
// explicit service classification in the book, never just a matching amount.
export function pendingServicePayments(data: FinanceData, request: PaymentInput,
  match: ServiceMatch, id: () => string) {
  const choices: (MonthChoice & { hint: string; label: string })[] = [];
  if (!request.amount || !validAccount(data, request)) return [];
  const { allItems, byItem, payments } = receiptObligations(data, request.at);
  for (const item of allItems) {
    const { housing, label, period } = item;
    if (item.kind !== "expense" || item.currency !== request.currency || item.cardId || item.loanId ||
      item.reservationOnly || item.historical || item.unbilled || byItem.has(item.id)) continue;
    const group = words(item.group ?? "");
    if (group === "vivienda" || /^alquiler(?: |$)/.test(group)) continue;
    if (housing && (housing.joint !== false || housing.settledExternally ||
      (housing.part !== "service" && housing.part !== "fee"))) continue;
    const hint = match(label, housing?.provider, item.merchant);
    if (!hint || (hint === "Servicio" && !housing && group !== "servicios")) continue;
    const result = paymentPreview({ ...data, payments: payments.get(item.id) ?? [] }, request, [item], false, id);
    if ("issue" in result) continue;
    choices.push({ period, pending: result.pending, changes: result.changes, hint, label });
  }
  return distinctMonths(choices);
}

function paymentPreview(data: FinanceData, request: PaymentInput, rows: MovementView[], rental: boolean, id: () => string): Preview {
  const { accountId, at } = request;
  if (!rows.length || rows[0]!.status === "paid") return { issue: "Ese compromiso ya figura pagado. No se registró otro pago." };
  if (rows.some(m => !m.payable || !m.included || !m.remaining || m.certainty !== "confirmed")) return { issue: review };
  const ids = new Set(rows.map(m => m.id));
  if (data.payments.some(p => ids.has(p.movementId) && !p.reversed && Date.parse(p.at) > Date.parse(at))) return { issue: review };
  const owed = rows.reduce((total, row) => total + cents(row.remaining!), 0n);
  const amount = request.amount ? cents(request.amount) : owed;
  if (amount <= 0n || amount > owed) return { issue: "El importe debe ser positivo y no superar el saldo pendiente. Revisalo en Salarivo." };
  const preview = { amount: decimal(amount), pending: decimal(owed - amount), rental };
  if (rental) {
    const plan = rentPlan(rows);
    const allocation = rentDistribution(plan, amount, amount < owed);
    return { ...preview, changes: rentChanges(data, plan, allocation, { accountId, at }, id) };
  }
  return { ...preview, changes: {
    payments: [{ id: id(), movementId: rows[0]!.id, accountId, at, amount: preview.amount }],
  } };
}
