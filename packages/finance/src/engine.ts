import {
  adjustForPriceIndex, convertMoney, formatFixed, parseMoney, roundDivide, validateEconomicDateRange,
} from "@salarivo/economic-data";
import type { Budget, Currency, FinanceData, Loan, Movement, Scenario, Settings } from "./model.ts";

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

function cycleKey(row: Movement): string {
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
  included: boolean;
  reason: string | null;
  overdue: boolean;
  status: "pending" | "partial" | "paid" | "cancelled" | "included" | "control";
  payable: boolean;
  projected: string | null;
};

export type BudgetView = Budget & {
  spent: string;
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

function settled(data: FinanceData, now: number) {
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
  const payments = settled(data, Date.parse(asOf));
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

// Bank snapshots are cutoffs, never flows. Resolve each transfer leg against
// its own account's cutoff, including transfers settled in different currencies.
function cashLedger(data: FinanceData, now: number, period: string) {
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
  const flows = { ARS: { income: 0n, paid: 0n }, USD: { income: 0n, paid: 0n } };
  const dates = new Map<string, string>();
  for (const payment of data.payments) {
    const time = Date.parse(payment.at);
    const row = movements.get(payment.movementId);
    const currency = currencies.get(payment.accountId);
    if (!row || !currency || payment.reversed || time > now) continue;
    const amount = cents(payment.debit ?? payment.amount);
    if (!payment.reflected) post(payment.accountId, time, credit(row) ? amount : -amount);
    const date = buenosAiresDate(payment.at);
    if (!dates.has(date)) dates.set(date, financialPeriod(date, data.settings));
    if (dates.get(date) !== period) continue;
    if (row.kind === "income") flows[currency].income += amount;
    else flows[currency].paid += row.kind === "refund" ? -amount : amount;
  }
  for (const transfer of data.transfers) {
    const time = Date.parse(transfer.at);
    if (transfer.reversed || time > now) continue;
    post(transfer.fromId, time, -cents(transfer.amount));
    post(transfer.toId, time, cents(transfer.received));
  }
  const accounts = data.accounts.map((account) => {
    const cut = cuts.get(account.id);
    const delta = deltas.get(account.id) ?? 0n;
    return {
      id: account.id, archived: Boolean(account.archived), currency: account.currency,
      at: cut?.at ?? null, amount: cut ? decimal(cut.amount + delta) : null, delta: decimal(delta),
    };
  });
  return { accounts, flows };
}

function movementViews(data: FinanceData, start: string, end: string, today: string, now: number): MovementView[] {
  const payments = settled(data, now);
  const loans = new Map(data.loans.map((loan) => [loan.id, loan]));
  const statements = new Map<string, Movement>();
  const payoffs = new Map<string, Movement>();
  for (const row of data.movements) {
    if (row.kind === "statement" && !row.cancelled) statements.set(cycleKey(row), row);
    if (row.loanId && activePayoff(row)) payoffs.set(row.loanId, row);
  }
  return data.movements.filter((row) => row.period >= start && row.period <= end).map((row): MovementView => {
    const paid = payments.get(row.id) ?? 0n;
    const amount = effectiveAmount(row);
    const outstanding = amount === null ? null : cents(amount) - paid;
    const bill = isCardLine(row) && !row.unbilled && statements.get(cycleKey(row));
    const statement = bill && coversLine(bill, row);
    const historical = historicalStatement(row);
    const loan = row.loanId ? loans.get(row.loanId) : undefined;
    const payoff = row.kind === "loan" && row.loanId ? payoffs.get(row.loanId) : undefined;
    const closed = payoff && paidInFull(payoff, payments);
    const historic = row.kind === "loan" && row.installment && loan && row.installment <= loan.paid;
    const complete = historic || paidInFull(row, payments);
    const status = row.cancelled ? "cancelled" : row.kind === "control" || historical ? "control"
      : statement ? "included" : complete ? "paid" : paid > 0n ? "partial" : "pending";
    const reason = row.cancelled ? "Anulado" : row.kind === "control" ? "Control de conciliación"
      : historical ? "Resumen histórico excluido de la proyección"
      : statement ? "Incluido en el resumen" : complete ? "Ya registrado en caja"
      : row.excluded ? "Excluido de la proyección" : loan?.archived ? "Préstamo archivado"
      : closed ? "Préstamo cancelado" : payoff && row.period >= payoff.period ? "Cancelación anticipada prevista"
      : null;
    const remaining = historic ? "0.00" : historical || outstanding === null ? null : decimal(outstanding);
    const open = status === "pending" || status === "partial";
    const actionable = open && !closed && !loan?.archived && !(row.kind === "payoff" && row.excluded);
    return {
      ...row, status, reason, remaining, paid: historic && amount !== null ? amount : decimal(paid),
      included: reason === null,
      overdue: actionable && Boolean(row.due && row.due < today),
      payable: actionable && row.amount !== null && !isCardLine(row),
      projected: reason !== null || outstanding === null ? null : decimal(credit(row) ? outstanding : -outstanding),
    };
  });
}

function consumptionFor(items: MovementView[]) {
  const totals = new Map<string | null, { amount: bigint; count: number }>();
  let unclassified = 0, consumption = 0n;
  for (const row of items) {
    if (row.cancelled || !["expense", "purchase", "installment", "adjustment", "refund"].includes(row.kind)) continue;
    if (!row.splits?.length && !row.categoryId) unclassified++;
    if (row.certainty !== "confirmed" || row.amount === null) continue;
    for (const part of parts(row)) {
      if (part.amount === null) continue;
      const amount = cents(part.amount) * (row.kind === "refund" ? -1n : 1n);
      consumption += amount;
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
  const currentPeriod = config?.basePeriod ?? financialPeriod(today, config);
  const payDate = payday(config?.mode === "payday" ? addMonths(period, -1) : period, config);
  const carry = period > currentPeriod && (options.carry ?? config?.carry ?? false);
  const start = carry ? currentPeriod : period;
  const { accounts, flows } = cashLedger(data, now, period);
  const views = movementViews(data, start, period, today, now);
  const plans = budgetViews(data.budgets.filter((row) => !row.archived && row.period >= start && row.period <= period), views);
  const items = views.filter((row) => row.period === period);
  const budgets = plans.filter((row) => row.period === period);

  function summarize(currency: Currency) {
    const active = accounts.filter((account) => account.currency === currency && !account.archived);
    const reconciled = active.filter((account) => account.amount !== null);
    const balance = reconciled.reduce((sum, account) => sum + cents(account.amount!), 0n);
    const custom = options.opening?.[currency];
    const live = custom === undefined && (carry || period === currentPeriod);
    let opening = custom !== undefined ? cents(custom) : live ? balance : 0n;
    let partial = !payDate || (live && (active.length === 0 || active.length !== reconciled.length));
    let expected = 0n, pending = 0n, estimated = 0n, reserve = 0n, unknown = 0;
    for (const row of views) {
      if (row.currency !== currency || row.cancelled || (row.period < period && custom !== undefined)) continue;
      if (row.kind === "control" && !row.reconciled) partial = true;
      if (!row.included) continue;
      if (row.certainty !== "confirmed" || row.amount === null || row.unbilled) partial = true;
      if (row.period === period && (row.amount === null || row.certainty === "unknown")) unknown++;
      if (row.projected === null) continue;
      const value = cents(row.projected);
      if (row.period < period) opening += value;
      else if (row.kind === "income") expected += value;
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
      currency, balance: reconciled.length ? decimal(balance) : null,
      opening: decimal(opening), income: decimal(flows[currency].income), paid: decimal(flows[currency].paid),
      expected: decimal(expected), pending: decimal(pending), estimated: decimal(estimated), reserve: decimal(reserve),
      projected: decimal(opening + expected - pending - reserve), partial, unknown,
      ...consumptionFor(items.filter((row) => row.currency === currency)),
      ...installmentTotals(data, period, currency),
    };
  }

  return {
    period, currentPeriod, today, asOf, payday: payDate, accounts, items, budgets,
    ARS: summarize("ARS"), USD: summarize("USD"),
  };
}

function parts(row: Movement) {
  return row.splits?.length ? row.splits : [{ categoryId: row.categoryId ?? null, amount: effectiveAmount(row) }];
}

// Explicit assignment wins. Automatic allocation chooses just one budget per split
// (card + category, then card, then category, then general), never both nested scopes.
function budgetViews(budgets: Budget[], items: MovementView[]): BudgetView[] {
  const scope = (entry: Movement | Budget, card?: string, category?: string | null) =>
    `${entry.period}:${entry.currency}:${card ?? ""}:${category ?? ""}`;
  const usage = new Map(budgets.map((budget) => [budget.id, { spent: 0n, ids: new Set<string>() }]));
  const scopes = new Map(budgets.map((budget) => [scope(budget, budget.cardId, budget.categoryId), budget.id]));
  for (const row of items) {
    if (row.cancelled || row.outsideBudget || (row.excluded && !row.budgetId)) continue;
    if (!["expense", "purchase", "refund"].includes(row.kind) && !row.budgetId) continue;
    for (const part of parts(row)) {
      if (part.amount === null) continue;
      const id = row.budgetId ?? scopes.get(scope(row, row.cardId, part.categoryId))
        ?? scopes.get(scope(row, row.cardId)) ?? scopes.get(scope(row, undefined, part.categoryId))
        ?? scopes.get(scope(row));
      const used = id && usage.get(id);
      if (!used) continue;
      used.ids.add(row.id);
      used.spent += cents(part.amount) * (row.kind === "refund" ? -1n : 1n);
    }
  }
  return budgets.map((budget) => {
    const { spent, ids } = usage.get(budget.id)!;
    const limit = cents(budget.amount);
    return {
      ...budget, spent: decimal(spent), ids: [...ids], percent: percentage(spent, limit),
      reserve: decimal(limit > spent ? limit - spent : 0n), excess: decimal(spent > limit ? spent - limit : 0n),
    };
  });
}
