import {
  adjustForPriceIndex, convertMoney, formatFixed, parseMoney, roundDivide, validateEconomicDateRange,
} from "@salarivo/economic-data";
import type { Budget, Currency, FinanceData, HabitEvent, Loan, Movement, Scenario, Settings } from "./model.ts";

// The same cent arithmetic and half-away-from-zero rounding as salary analytics.
export function cents(value: string): bigint {
  return parseMoney(value, "amount", "aggregate");
}

export function decimal(value: bigint): string {
  return formatFixed(value, 2);
}

function percentage(part: bigint, total: bigint): string | null {
  return total > 0n ? decimal(roundDivide(part * 10000n, total)) : null;
}

export function indexedAmount(base: string, sourceIndex: string | null, targetIndex: string | null) {
  return adjustForPriceIndex({ nominalAmount: base, sourceIndex, targetIndex });
}

export function convertUsd(amount: string, rate: string | null) {
  return convertMoney({
    amount, fromCurrencyCode: "USD", toCurrencyCode: "ARS",
    rate: rate === null ? null : { value: rate, baseCurrencyCode: "USD", quoteCurrencyCode: "ARS" },
  }, "aggregate");
}

// Preserve all entered digits, including negative CPI changes, until the final monetary rounding.
export function salaryEstimate(base: string, increases: readonly string[], compound = false): string {
  const scale = 100n * 10n ** 12n;
  let numerator = scale;
  let denominator = scale;
  for (const percent of increases) {
    const match = /^(-?)(\d{1,5})(?:\.(\d{1,12}))?$/.exec(percent);
    if (!match) throw new TypeError("Invalid percentage");
    const change = BigInt(match[1]! + match[2]! + (match[3] ?? "").padEnd(12, "0"));
    if (change <= -scale) throw new RangeError("Invalid percentage");
    if (compound) {
      numerator *= scale + change;
      denominator *= scale;
    } else numerator += change;
  }
  return decimal(roundDivide(cents(base) * numerator, denominator));
}

export function scenarioAmount(scenario: Scenario, period: string): string | null {
  if (scenario.baseAmount === null || period < scenario.basePeriod) return null;
  const steps = scenario.steps.filter((step) => step.period >= scenario.basePeriod && step.period <= period);
  return salaryEstimate(scenario.baseAmount, steps.map((step) => step.percent), scenario.cumulative);
}

const localDay = new Intl.DateTimeFormat("en-CA", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Argentina/Buenos_Aires",
});

export function buenosAiresDate(asOf = new Date().toISOString()): string {
  return localDay.format(new Date(asOf));
}

// Match the local clock used by balance cutoffs and transfers in the editor.
export function habitInstant(event: HabitEvent): number | null {
  return event.time ? Date.parse(event.date + "T" + event.time + "-03:00") : null;
}

function monthStart(period: string, months: number): Date {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !Number.isInteger(months)) {
    throw new TypeError("Invalid month");
  }
  const first = new Date(period + "-01T00:00:00Z");
  first.setUTCMonth(first.getUTCMonth() + months);
  return first;
}

export function addMonths(period: string, months: number): string {
  return monthStart(period, months).toISOString().slice(0, 7);
}

function dayOffset(date: Date, days: number) {
  return new Date(date.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

// Gregorian computus (Meeus/Jones/Butcher) for Carnival and Holy Week.
function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const offset = h + l - 7 * m + 114;
  return new Date(Date.UTC(year, Math.floor(offset / 31) - 1, offset % 31 + 1));
}

// Recurring dates only (Argentina, Ley 27.399 arts. 1 and 6). Discretionary
// transfers, tourism days and exceptional bank closures need calendar overrides.
function bankHolidays(year: string) {
  const fixed = ["01-01", "03-24", "04-02", "05-01", "05-25", "06-20", "07-09", "11-06", "12-08", "12-25"];
  const days = new Set(fixed.map((day) => year + "-" + day));
  const sunday = easter(Number(year));
  for (const shift of [-48, -47, -3, -2]) days.add(dayOffset(sunday, shift));
  for (const date of ["06-17", "08-17", "10-12", "11-20"]) {
    const day = new Date(year + "-" + date + "T00:00:00Z");
    const weekday = day.getUTCDay();
    days.add(dayOffset(day, [0, 0, -1, -2, 4, 3, 0][weekday]!));
  }
  return days;
}

type Calendar = Settings | Settings[] | undefined;
const calendar = (settings: Calendar) => Array.isArray(settings) ? settings[0] : settings;

export function payday(period: string, settings?: Calendar): string {
  const config = calendar(settings);
  const override = config?.paydays.find((day) => day.startsWith(period + "-"));
  if (override) return override;
  const holidays = bankHolidays(period.slice(0, 4));
  for (const date of config?.holidays ?? []) holidays.add(date);
  const end = monthStart(period, 1);
  let remaining = config?.businessDays ?? 3;
  for (let offset = -1; offset >= -31; offset--) {
    const date = dayOffset(end, offset);
    if (!date.startsWith(period)) break;
    const weekday = new Date(date).getUTCDay();
    if ((config?.workdays.includes(date) || (weekday > 0 && weekday < 6 && !holidays.has(date)))
        && --remaining === 0) return date;
  }
  return "";
}

export function financialPeriod(date: string, settings?: Calendar): string {
  validateEconomicDateRange({ from: date, to: date });
  const month = date.slice(0, 7);
  const starts = calendar(settings)?.mode === "payday" && payday(month, settings);
  return starts && date >= starts ? addMonths(month, 1) : month;
}

// A due date supplied by the owner takes precedence over the calendar estimate.
// The projection engine's default working day alone is not evidence of a salary.
export function nextPayday(data: FinanceData, today: string): string | null {
  const payments = settledPayments(data, Date.parse(today + "T23:59:59.999-03:00"));
  let next: string | null = null;
  for (const row of data.movements) {
    if (row.kind !== "income" || row.cancelled || row.excluded || paidInFull(row, payments)
        || !(row.incomeType === "salary" || row.documentId || row.source === "receipt")) continue;
    // A reference date defaults to today when the form opens. Only an
    // explicit due date or a future date indicates an upcoming deposit.
    const date = row.due ?? (row.date && row.date > today ? row.date : undefined);
    if (date && date >= today && (!next || date < next)) next = date;
  }
  if (next || !data.settings.length) return next;
  const month = today.slice(0, 7);
  const estimate = payday(month, data.settings);
  return estimate > today ? estimate : payday(addMonths(month, 1), data.settings) || null;
}

function normalized(text: string) {
  return text.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function suggestCategory(data: FinanceData, label: string): string | undefined {
  const target = normalized(label);
  const ids = new Set(data.categories.filter((category) => !category.archived).map((category) => category.id));
  const matches = new Set<string>();
  for (const rule of data.rules) {
    const pattern = normalized(rule.pattern);
    if (!rule.archived && ids.has(rule.categoryId) && pattern && target.includes(pattern)) matches.add(rule.categoryId);
  }
  return matches.size === 1 ? matches.values().next().value : undefined;
}

// Only the input installment is observed. Future rows have no actual charge,
// due date, budget membership, or document row inherited from this cycle.
export function installmentPlan(first: Movement, id: () => string): Movement[] {
  const { installment, total } = first;
  if (!installment || !total || !Number.isSafeInteger(installment) || !Number.isSafeInteger(total)
      || installment < 1 || total < installment || total > 240 || !first.cardId) {
    throw new RangeError("Invalid installment plan");
  }
  const planId = first.planId ?? first.id;
  const rows: Movement[] = [{ ...first, kind: "installment", planId }];
  for (let n = installment + 1; n <= total; n++) {
    const next: Movement = {
      id: id(), label: first.label, planId, cardId: first.cardId, installment: n, total,
      kind: "installment", currency: first.currency, period: addMonths(first.period, n - installment),
      amount: first.amount, certainty: first.amount === null ? "unknown" : "estimated", source: "projection",
    };
    if (first.merchant) next.merchant = first.merchant;
    if (first.holder) next.holder = first.holder;
    if (first.categoryId) next.categoryId = first.categoryId;
    if (first.splits) next.splits = first.splits.map((split) => ({ ...split }));
    if (first.originalAmount) next.originalAmount = first.originalAmount;
    if (first.date) next.date = first.date;
    rows.push(next);
  }
  return rows;
}

export function isCardLine(row: Movement): boolean {
  return Boolean(row.cardId) && ["purchase", "installment", "refund", "adjustment"].includes(row.kind);
}

export function cycleKey(row: Movement): string {
  return `${row.period}:${row.currency}:${row.cardId}`;
}

function historicalStatement(row: Movement) {
  return row.kind === "statement" && row.excluded && (row.source === "pdf" || row.source === "xlsx");
}

function coversLine(statement: Movement, row: Movement) {
  return statement.kind === "statement" && !statement.cancelled && cycleKey(statement) === cycleKey(row)
    && (row.excluded || !historicalStatement(statement));
}

export function statementFor(data: FinanceData, row: Movement): Movement | undefined {
  return isCardLine(row) && !row.unbilled ? data.movements.find(candidate => coversLine(candidate, row)) : undefined;
}

export type MovementView = Movement & {
  paid: string;
  remaining: string | null;
  reservedRemaining: string;
  committed: string | null;
  creditApplied: string;
  historical: boolean;
  included: boolean;
  reason: string | null;
  overdue: boolean;
  status: "pending" | "partial" | "paid" | "cancelled" | "included" | "control";
  payable: boolean;
  projected: string | null;
};

export type BudgetView = Budget & {
  spent: string;
  allocated: string;
  reserve: string;
  excess: string;
  percent: string | null;
  ids: string[];
};

export type SummaryOptions = {
  asOf?: string;
  carry?: boolean;
  opening?: Partial<Record<Currency, string>>;
};

const credit = (row: Movement) => row.kind === "income" || row.kind === "refund";
const effectiveAmount = (row: Movement) => row.amount ?? row.reference ?? null;

export function settledPayments(data: FinanceData, now: number) {
  const paid = new Map<string, bigint>();
  for (const payment of data.payments) {
    if (payment.reversed || Date.parse(payment.at) > now) continue;
    paid.set(payment.movementId, (paid.get(payment.movementId) ?? 0n) + cents(payment.amount));
  }
  return paid;
}

function paidInFull(row: Movement, paid: Map<string, bigint>) {
  return row.amount !== null && (paid.get(row.id) ?? 0n) >= cents(row.amount);
}

function activePayoff(row: Movement) {
  return row.kind === "payoff" && !row.cancelled && !row.excluded;
}

export function loanStatus(data: FinanceData, loan: Loan, asOf = new Date().toISOString()) {
  const payments = settledPayments(data, Date.parse(asOf));
  const schedule = data.movements.filter((row) => !row.cancelled && row.loanId === loan.id)
    .sort((a, b) => (a.installment ?? 0) - (b.installment ?? 0) || a.period.localeCompare(b.period));
  const payoff = schedule.find(activePayoff);
  const rows = schedule.filter((row) => row.kind === "loan" && (row.installment === undefined || row.installment > loan.paid));
  const unpaid = rows.filter((row) => !paidInFull(row, payments));
  const paid = Math.min(loan.total, loan.paid + rows.length - unpaid.length);
  const closed = paid === loan.total || Boolean(payoff && paidInFull(payoff, payments));
  const pending = closed ? 0 : loan.total - paid;
  const known = unpaid.filter((row) => row.amount !== null && row.certainty === "confirmed");
  const subtotal = known.reduce((sum, row) => sum + cents(row.amount!) - (payments.get(row.id) ?? 0n), 0n);
  return {
    paid, pending, closed, payoff, next: closed ? undefined : unpaid[0],
    known: decimal(closed ? 0n : subtotal), unknown: Math.max(pending - known.length, 0),
  };
}

type AccountReserve = { movementId: string; amount: string };

// Bank snapshots are cutoffs, never flows. Resolve each transfer leg against
// its own account's cutoff, including transfers settled in different currencies.
function cashLedger(data: FinanceData, now: number, period: string, reserved: Map<string, AccountReserve[]>) {
  const cuts = new Map<string, { time: number; at: string; amount: bigint }>();
  for (const balance of data.balances) {
    const time = Date.parse(balance.at);
    if (time <= now && time >= (cuts.get(balance.accountId)?.time ?? -Infinity)) {
      cuts.set(balance.accountId, { time, at: balance.at, amount: cents(balance.amount) });
    }
  }
  const deltas = new Map<string, bigint>();
  function post(id: string, time: number, amount: bigint) {
    if (time > (cuts.get(id)?.time ?? -Infinity)) deltas.set(id, (deltas.get(id) ?? 0n) + amount);
  }
  const movements = new Map(data.movements.map((row) => [row.id, row]));
  const currencies = new Map(data.accounts.map((account) => [account.id, account.currency]));
  const net = () => ({ income: 0n, paid: 0n, fees: 0n, disbursed: 0n, earnings: 0n, realized: 0n });
  const flows = { ARS: net(), USD: net() };
  const capital = new Map<string, bigint | null>();
  for (const account of data.accounts) {
    const initial = account.investment?.capital;
    if (account.type === "investment" && initial !== undefined) capital.set(account.id, cents(initial));
  }
  const dates = new Map<string, string>();
  function inPeriod(at: string) {
    const date = buenosAiresDate(at);
    if (!dates.has(date)) dates.set(date, financialPeriod(date, data.settings));
    return dates.get(date) === period;
  }
  for (const payment of data.payments) {
    const time = Date.parse(payment.at);
    const row = movements.get(payment.movementId);
    const currency = currencies.get(payment.accountId);
    if (!row || !currency || payment.reversed || time > now) continue;
    const amount = cents(payment.debit ?? payment.amount);
    if (!payment.reflected) post(payment.accountId, time, credit(row) ? amount : -amount);
    if (!inPeriod(payment.at)) continue;
    const flow = flows[currency];
    if (row.kind !== "income") flow.paid += row.kind === "refund" ? -amount : amount;
    else if (row.incomeType === "loan") flow.disbursed += amount;
    else {
      flow.income += amount;
      if (row.incomeType === "yield" || row.incomeType === "interest") flow.earnings += amount;
    }
  }
  for (const transfer of data.transfers) {
    const time = Date.parse(transfer.at);
    if (transfer.reversed || time > now) continue;
    const fee = cents(transfer.fee ?? "0");
    const outgoing = cents(transfer.amount), incoming = cents(transfer.received);
    post(transfer.fromId, time, -outgoing - fee);
    post(transfer.toId, time, incoming);

    // A valuation is a cutoff for cash, not for the original cost basis.
    // Without an explicit split on withdrawal the remaining basis is unknown.
    const source = capital.get(transfer.fromId), destination = capital.get(transfer.toId);
    const withdrawn = transfer.capital === undefined ? null : cents(transfer.capital);
    if (destination != null) capital.set(transfer.toId, destination + incoming);
    if (source != null) capital.set(transfer.fromId, withdrawn === null ? null : source - withdrawn);
    const currency = currencies.get(transfer.fromId);
    if (currency && inPeriod(transfer.at)) {
      flows[currency].paid += fee;
      flows[currency].fees += fee;
      if (withdrawn !== null) flows[currency].realized += outgoing - withdrawn;
    }
  }
  // Only an explicitly reconciled debit is a new cash flow. Transfers,
  // payments and platform results must never debit the same money again.
  const holds = new Map<string, bigint>();
  const today = buenosAiresDate(new Date(now).toISOString());
  for (const event of data.habitEvents) {
    const id = event.accountId;
    if (!id || !event.confirmed || event.cancelled || event.date > today || currencies.get(id) !== event.unit
      || event.movementId || event.parentId || (event.kind !== "allocated" && event.kind !== "wallet")) continue;
    const time = habitInstant(event);
    if (time !== null && time > now) continue;
    if (event.impact === "debit" && time !== null && !event.transferId) post(id, time, -cents(event.value));
    if (event.impact === "held") holds.set(id, (holds.get(id) ?? 0n) + cents(event.value));
  }
  const accounts = data.accounts.map((account) => {
    const cut = cuts.get(account.id);
    const delta = deltas.get(account.id) ?? 0n;
    const amount = cut ? cut.amount + delta : null;
    const investment = account.type === "investment";
    const included = !account.archived && (investment
      ? account.excluded === false && account.investment?.liquidity === "immediate" : !account.excluded);
    const cap = account.investment?.withdrawable;
    const accessible = !included ? 0n : amount !== null && cap !== undefined && cents(cap) < amount ? cents(cap) : amount;
    const habitHeld = included ? holds.get(account.id) ?? 0n : 0n;
    const liquid = accessible === null ? null : accessible - habitHeld;
    const reservations = reserved.get(account.id) ?? [];
    const held = reservations.reduce((sum, row) => sum + cents(row.amount), 0n);
    const basis = capital.get(account.id);
    const known = basis != null && basis >= 0n;
    return {
      id: account.id, archived: Boolean(account.archived), currency: account.currency,
      at: cut?.at ?? null, amount: amount === null ? null : decimal(amount), delta: decimal(delta),
      included, investment, liquid: liquid === null ? null : decimal(liquid), habitHeld: decimal(habitHeld),
      reserved: decimal(held), reservations,
      available: liquid === null ? null : decimal(liquid - held),
      capital: known ? decimal(basis) : null, gain: known && amount !== null ? decimal(amount - basis) : null,
    };
  });
  return { accounts, flows };
}

function movementViews(data: FinanceData, livePeriod: string, today: string, now: number) {
  const payments = settledPayments(data, now);
  const loans = new Map(data.loans.map((loan) => [loan.id, loan]));
  const statements = new Map<string, Movement>();
  const payoffs = new Map<string, Movement>();
  const reserved = new Map<string, AccountReserve[]>();
  const lineReserves = new Map<string, Movement[]>();
  for (const row of data.movements) {
    if (row.kind === "statement" && !row.cancelled) statements.set(cycleKey(row), row);
    if (row.loanId && activePayoff(row)) payoffs.set(row.loanId, row);
    if (isCardLine(row) && row.reserved && !row.released && !row.cancelled && !row.excluded && !row.unbilled) {
      const key = cycleKey(row);
      if (!lineReserves.has(key)) lineReserves.set(key, []);
      lineReserves.get(key)!.push(row);
    }
  }
  // If a statement arrives after an earmarked purchase, its payment settles
  // the same reserve. An explicit reserve on the bill takes precedence.
  function hold(row: Movement, paid: bigint) {
    const sources = row.reserved ? [row] : row.kind === "statement" ? lineReserves.get(cycleKey(row)) ?? [] : [];
    let total = 0n;
    for (const source of sources) {
      if (source.released) continue;
      const amount = cents(source.reserved!);
      if (paid >= amount) {
        paid -= amount;
        continue;
      }
      const remaining = amount - paid;
      total += remaining;
      const id = source.reserveAccountId;
      if (id) {
        if (!reserved.has(id)) reserved.set(id, []);
        reserved.get(id)!.push({ movementId: source.id, amount: decimal(remaining) });
      }
      paid = 0n;
    }
    return total;
  }
  const todayItems: MovementView[] = [];
  const refunds = new Map<string, bigint>();
  const allItems = data.movements.map((row): MovementView => {
    const paid = payments.get(row.id) ?? 0n;
    const amount = effectiveAmount(row);
    const outstanding = amount === null ? null : cents(amount) - paid;
    const bill = isCardLine(row) && !row.unbilled && statements.get(cycleKey(row));
    const statement = bill && coversLine(bill, row);
    const historical = historicalStatement(row);
    const loan = row.loanId ? loans.get(row.loanId) : undefined;
    const payoff = row.kind === "loan" && row.loanId ? payoffs.get(row.loanId) : undefined;
    const closed = payoff && paidInFull(payoff, payments);
    // Provider settlement and previous loan installments close a liability without a ledger payment.
    const external = row.housing?.settledExternally;
    const settledOutsideLedger = external || (row.kind === "loan" && row.installment && loan && row.installment <= loan.paid);
    const complete = settledOutsideLedger || paidInFull(row, payments);
    const released = row.reservationOnly && row.released;
    const status = row.cancelled || released ? "cancelled" : row.kind === "control" || historical ? "control"
      : statement ? "included" : complete ? "paid" : paid > 0n ? "partial" : "pending";
    const reason = row.cancelled ? "Anulado" : released ? "Reserva liberada" : row.kind === "control" ? "Control de conciliación"
      : historical ? "Resumen histórico excluido de la proyección"
      : statement ? "Incluido en el resumen" : external ? "Pagado al proveedor fuera de caja" : complete ? "Ya registrado en caja"
      : row.excluded ? "Excluido de la proyección" : loan?.archived ? "Préstamo archivado"
      : closed ? "Préstamo cancelado" : payoff && row.period >= payoff.period ? "Cancelación anticipada prevista"
      : null;
    const remaining = settledOutsideLedger || released ? "0.00" : historical || outstanding === null ? null : decimal(outstanding);
    const open = status === "pending" || status === "partial";
    const actionable = open && !closed && !loan?.archived && !(row.kind === "payoff" && row.excluded);
    const held = reason === null ? hold(row, paid) : 0n;
    const oldImport = (row.source === "pdf" || row.source === "xlsx")
      && (row.excluded || row.kind === "control" || (isCardLine(row) && row.period < livePeriod && !held));
    const due = !oldImport && (row.period <= livePeriod || Boolean(row.due && row.due <= today));
    if (due && reason === null && row.kind === "refund" && row.cardId
        && row.certainty === "confirmed" && outstanding !== null) {
      const key = cycleKey(row);
      refunds.set(key, (refunds.get(key) ?? 0n) + outstanding);
    }
    const applies = reason === null && !credit(row) && (due || held > 0n);
    const expected = held > 0n && (outstanding === null || held > outstanding) ? held : outstanding;
    const commitment = due ? expected : held;
    const committed = applies && commitment !== null ? decimal(commitment) : null;
    const view: MovementView = {
      ...row, status, reason, remaining, paid: settledOutsideLedger && amount !== null ? amount : decimal(paid),
      committed, reservedRemaining: decimal(held), historical: oldImport, creditApplied: "0.00",
      included: reason === null,
      overdue: actionable && reason === null && !oldImport && Boolean(row.due && row.due < today),
      payable: actionable && row.amount !== null && !isCardLine(row),
      projected: reason !== null || expected === null ? null : decimal(credit(row) ? expected : -expected),
    };
    if (applies) todayItems.push(view);
    return view;
  });
  // A credit before closing can reduce charges on that same card cycle. It
  // never creates cash, reduces a different bill or releases an explicit hold.
  for (const item of todayItems) {
    if (!isCardLine(item) || !item.committed) continue;
    const key = cycleKey(item);
    const credit = refunds.get(key);
    if (!credit) continue;
    const value = cents(item.committed);
    const uncovered = value - cents(item.reservedRemaining);
    const applied = credit > uncovered ? uncovered : credit;
    refunds.set(key, credit - applied);
    item.committed = decimal(value - applied);
    item.creditApplied = decimal(applied);
  }
  return { allItems, todayItems, reserved };
}

// A standalone reservation has no underlying purchase until money actually
// leaves the account. Cash refunds likewise count only once received.
function cashOnly(row: MovementView) {
  return row.reservationOnly || (row.kind === "refund" && !row.cardId);
}

export function consumptionAmount(row: MovementView): string | null {
  if (row.cancelled || !["expense", "purchase", "installment", "adjustment", "refund"].includes(row.kind)) return null;
  const amount = cashOnly(row) ? row.paid : row.certainty === "confirmed" ? row.amount : null;
  if (amount === null || !cents(amount)) return null;
  return decimal(cents(amount) * (row.kind === "refund" ? -1n : 1n));
}

function consumptionFor(items: MovementView[]) {
  const totals = new Map<string | null, { amount: bigint; count: number }>();
  let unclassified = 0, consumption = 0n;
  for (const row of items) {
    if (row.cancelled || !["expense", "purchase", "installment", "adjustment", "refund"].includes(row.kind)) continue;
    if (cashOnly(row) && !cents(row.paid)) continue;
    if (!row.splits?.length && !row.categoryId) unclassified++;
    const total = consumptionAmount(row);
    if (total === null) continue;
    consumption += cents(total);
    for (const part of movementParts(row, total)) {
      if (part.amount === null) continue;
      const amount = cents(part.amount);
      const category = totals.get(part.categoryId) ?? { amount: 0n, count: 0 };
      category.amount += amount;
      category.count++;
      totals.set(part.categoryId, category);
    }
  }
  const categories = [...totals.entries()]
    .sort(([, a], [, b]) => a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0)
    .map(([categoryId, { amount, count }]) => ({
      categoryId, amount: decimal(amount), count, percent: percentage(amount, consumption),
    }));
  return { unclassified, consumption: decimal(consumption), categories };
}

function installmentTotals(data: FinanceData, period: string, currency: Currency) {
  const next = addMonths(period, 1);
  let installments = 0n, nextInstallments = 0n, futureInstallments = 0n, endingInstallments = 0n;
  for (const row of data.movements) {
    if (row.currency !== currency || row.cancelled || row.kind !== "installment" || row.period < period) continue;
    const amount = effectiveAmount(row);
    if (amount === null) continue;
    const value = cents(amount);
    if (row.period === period) {
      installments += value;
      if (row.total && row.installment === row.total) endingInstallments += value;
    } else {
      futureInstallments += value;
      if (row.period === next) nextInstallments += value;
    }
  }
  return {
    installments: decimal(installments), nextInstallments: decimal(nextInstallments),
    futureInstallments: decimal(futureInstallments), endingInstallments: decimal(endingInstallments),
  };
}

// A projection starts at the live bank balance exactly once. Future periods
// are independent unless requested, in which case previous net commitments
// roll forward. A payment changes the bank and settles the related liability.
export function financeSummary(data: FinanceData, period: string, options: SummaryOptions = {}) {
  const asOf = options.asOf ?? new Date().toISOString();
  const now = Date.parse(asOf);
  const today = buenosAiresDate(asOf);
  const config = data.settings[0];
  const livePeriod = financialPeriod(today, config);
  const currentPeriod = config?.basePeriod ?? livePeriod;
  const payDate = payday(config?.mode === "payday" ? addMonths(period, -1) : period, config);
  const carry = period > currentPeriod && (options.carry ?? config?.carry ?? false);
  const start = carry ? currentPeriod : period;
  const { allItems, todayItems, reserved } = movementViews(data, livePeriod, today, now);
  const { accounts, flows } = cashLedger(data, now, period, reserved);
  const views = allItems.filter(row => row.period >= start && row.period <= period);
  const allPlans = budgetViews(data.budgets.filter(row => !row.archived), allItems);
  const plans = allPlans.filter(row => row.period >= start && row.period <= period);
  const todayBudgets = allPlans.filter(row => row.period === livePeriod && !row.excluded);
  const items = views.filter((row) => row.period === period);
  const budgets = plans.filter((row) => row.period === period);

  function summarize(currency: Currency) {
    const active = accounts.filter((account) => account.currency === currency && !account.archived);
    const reconciled = active.filter((account) => account.amount !== null);
    const assets = reconciled.reduce((sum, account) => sum + cents(account.amount!), 0n);
    const invested = reconciled.reduce((sum, account) => account.investment ? sum + cents(account.amount!) : sum, 0n);
    const liquid = reconciled.reduce((sum, account) => sum + cents(account.liquid!), 0n);
    const habitHeld = reconciled.reduce((sum, account) => sum + cents(account.habitHeld), 0n);
    const hasLiquid = active.some(a => a.included) ? reconciled.some(a => a.included) : reconciled.length > 0;
    const balanceUnknown = !hasLiquid || active.some(a => a.included && a.amount === null);
    const budgetReserve = todayBudgets.reduce((sum, budget) =>
      budget.currency === currency ? sum + cents(budget.reserve) : sum, 0n);
    let committed = budgetReserve, earmarked = 0n, unconfirmed = 0;
    for (const row of todayItems) {
      if (row.currency !== currency) continue;
      if (row.certainty !== "confirmed" || row.unbilled) unconfirmed++;
      if (row.committed !== null) committed += cents(row.committed);
      earmarked += cents(row.reservedRemaining);
    }
    const custom = options.opening?.[currency];
    const live = custom === undefined && (carry || period === currentPeriod);
    let opening = custom !== undefined ? cents(custom) : live ? liquid : 0n;
    let partial = !payDate || (live && balanceUnknown);
    let expected = 0n, expectedLoans = 0n, pending = 0n, estimated = 0n, reserve = 0n, unknown = 0;
    for (const row of views) {
      if (row.currency !== currency || row.cancelled || (row.period < period && custom !== undefined)) continue;
      if (row.kind === "control" && !row.reconciled) partial = true;
      if (!row.included) continue;
      if (row.certainty !== "confirmed" || row.amount === null || row.unbilled) partial = true;
      if (row.period === period && (row.amount === null || row.certainty === "unknown")) unknown++;
      if (row.projected === null) continue;
      const value = cents(row.projected);
      if (row.period < period) opening += value;
      else if (row.kind === "income") {
        expected += value;
        if (row.incomeType === "loan") expectedLoans += value;
      }
      else {
        pending -= value;
        if (row.certainty !== "confirmed") estimated -= value;
      }
    }
    for (const budget of plans) {
      if (budget.currency !== currency || (budget.period < period && custom !== undefined)) continue;
      const amount = cents(budget.reserve);
      if (amount > 0n) partial = true;
      if (budget.period < period) opening -= amount;
      else reserve += amount;
    }
    return {
      currency, balance: reconciled.length ? decimal(assets) : null,
      assets: reconciled.length ? decimal(assets) : null, invested: decimal(invested),
      liquid: hasLiquid ? decimal(liquid) : null, available: hasLiquid ? decimal(liquid - committed) : null,
      reserved: decimal(earmarked), committed: decimal(committed), budgetReserve: decimal(budgetReserve), habitHeld: decimal(habitHeld),
      unconfirmed, incomplete: balanceUnknown || unconfirmed > 0,
      fees: decimal(flows[currency].fees), disbursed: decimal(flows[currency].disbursed),
      earnings: decimal(flows[currency].earnings), realized: decimal(flows[currency].realized),
      opening: decimal(opening), income: decimal(flows[currency].income), paid: decimal(flows[currency].paid),
      expected: decimal(expected), expectedLoans: decimal(expectedLoans),
      pending: decimal(pending), estimated: decimal(estimated), reserve: decimal(reserve),
      projected: decimal(opening + expected - pending - reserve), partial, unknown,
      ...consumptionFor(items.filter((row) => row.currency === currency)),
      ...installmentTotals(data, period, currency),
    };
  }

  return {
    period, currentPeriod, livePeriod, today, asOf, payday: payDate, accounts, items, budgets, todayItems, todayBudgets, allItems,
    ARS: summarize("ARS"), USD: summarize("USD"),
  };
}

export function movementParts(row: Movement, amount = effectiveAmount(row)) {
  if (!row.splits?.length) return [{ categoryId: row.categoryId ?? null, amount }];
  if (amount === row.amount || amount === null || !row.amount) return row.splits;
  // Allocate a partial payment in the original proportions. Rounding cumulative
  // totals rather than each share independently preserves every cent.
  let accumulated = 0n, assigned = 0n;
  return row.splits.map(part => {
    accumulated += cents(part.amount);
    const target = roundDivide(accumulated * cents(amount), cents(row.amount!));
    const value = target - assigned;
    assigned = target;
    return { categoryId: part.categoryId, amount: decimal(value) };
  });
}

// Explicit assignment wins. Automatic allocation chooses just one budget per split
// (card + category, then card, then category, then general), never both nested scopes.
function budgetViews(budgets: Budget[], items: MovementView[]): BudgetView[] {
  const scope = (entry: Movement | Budget, card?: string, category?: string | null) =>
    `${entry.period}:${entry.currency}:${card ?? ""}:${category ?? ""}`;
  const usage = new Map(budgets.map((budget) => [budget.id, { spent: 0n, allocated: 0n, ids: new Set<string>() }]));
  const scopes = new Map(budgets.map((budget) => [scope(budget, budget.cardId, budget.categoryId), budget.id]));
  for (const row of items) {
    if (row.cancelled || row.outsideBudget || (row.excluded && !row.budgetId)) continue;
    if (!["expense", "purchase", "refund"].includes(row.kind) && !row.budgetId) continue;
    const cash = cashOnly(row);
    const paidOnly = cash && (row.released || row.kind === "refund");
    if (paidOnly && !cents(row.paid)) continue;
    const actual = movementParts(row, cash || row.certainty !== "confirmed" ? row.paid : row.amount);
    const cost = paidOnly ? row.paid : row.reservedRemaining !== "0.00" && row.projected
      ? decimal(cents(row.paid) - cents(row.projected)) : effectiveAmount(row);
    const covered = movementParts(row, cost);
    for (const [i, part] of covered.entries()) {
      if (part.amount === null) continue;
      const id = row.budgetId ?? scopes.get(scope(row, row.cardId, part.categoryId))
        ?? scopes.get(scope(row, row.cardId)) ?? scopes.get(scope(row, undefined, part.categoryId))
        ?? scopes.get(scope(row));
      const used = id && usage.get(id);
      if (!used) continue;
      used.ids.add(row.id);
      const sign = row.kind === "refund" ? -1n : 1n;
      const spent = cents(actual[i]?.amount ?? part.amount);
      used.spent += spent * sign;
      used.allocated += (cents(part.amount) - spent) * sign;
    }
  }
  return budgets.map((budget) => {
    const { spent, allocated, ids } = usage.get(budget.id)!;
    const limit = cents(budget.amount);
    return {
      ...budget, spent: decimal(spent), allocated: decimal(allocated), ids: [...ids], percent: percentage(spent, limit),
      reserve: decimal(limit > spent + allocated ? limit - spent - allocated : 0n),
      excess: decimal(spent > limit ? spent - limit : 0n),
    };
  });
}
