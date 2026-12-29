import { roundDivide } from "@salarivo/economic-data";
import { addMonths, buenosAiresDate, cents, decimal, financialPeriod, habitInstant, movementParts, payday, settledPayments } from "./engine.ts";
import type { Currency, FinanceData, Habit, HabitEvent, HabitLimit, Movement } from "./model.ts";
import { ratio } from "./statistics.ts";

type Preset = "today" | "yesterday" | "week" | "month" | "period" | "calendar" | "quarter" | "year" | "all";
type Range = { from: string; to: string };
const offset = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const inRange = (date: string, range: Range) => date >= range.from && date <= range.to;

export function habitRange(data: FinanceData, period: string, today: string, preset: Preset): Range {
  const start = period + "-01";
  const end = offset(addMonths(period, 1) + "-01", -1);
  switch (preset) {
    case "today": return { from: today, to: today };
    case "yesterday": return { from: offset(today, -1), to: offset(today, -1) };
    case "week": return { from: offset(today, -6), to: today };
    case "month": return { from: offset(today, -29), to: today };
    case "quarter": return { from: addMonths(period, -2) + "-01", to: end };
    case "year": return { from: period.slice(0, 4) + "-01-01", to: period.slice(0, 4) + "-12-31" };
    case "all": return { from: "1000-01-01", to: today };
    case "calendar": return { from: start, to: end };
    case "period": {
      if (data.settings[0]?.mode !== "payday") return { from: start, to: end };
      const next = payday(period, data.settings);
      return { from: payday(addMonths(period, -1), data.settings) || start, to: next ? offset(next, -1) : end };
    }
  }
}

export function habitWindow(data: FinanceData, today: string, window: HabitLimit["window"]): Range {
  if (window === "week") {
    const from = offset(today, -(new Date(today).getUTCDay() + 6) % 7);
    return { from, to: offset(from, 6) };
  }
  if (window === "period") return habitRange(data, financialPeriod(today, data.settings), today, "period");
  return habitRange(data, today.slice(0, 7), today, window === "day" ? "today" : "calendar");
}

function previousRange(data: FinanceData, range: Range): Range | null {
  if (range.from <= "1000-01-01") return null;
  for (const preset of ["period", "calendar"] as const) {
    const period = preset === "period" ? financialPeriod(range.from, data.settings) : range.from.slice(0, 7);
    const candidate = habitRange(data, period, range.from, preset);
    if (range.from === candidate.from && range.to === candidate.to) return habitRange(data, addMonths(period, -1), range.from, preset);
  }
  const days = 1 + (Date.parse(range.to) - Date.parse(range.from)) / 86400000;
  return { from: offset(range.from, -days), to: offset(range.from, -1) };
}

export function settlementResult(s: NonNullable<HabitEvent["settlement"]>) {
  // Fees, bonuses and adjustments are a breakdown of the reported balances.
  // Adding them again would change the net result of the platform.
  return decimal(cents(s.withdrawals) + cents(s.closing) - cents(s.opening) - cents(s.deposits));
}

export function habitValue(event: Pick<HabitEvent, "value" | "unit" | "rate" | "rateSource">, currency: Currency): string | null {
  if (event.unit === currency) return decimal(cents(event.value));
  if (!event.rate || !event.rateSource) return null;
  // Preserve all eight token digits and twelve rate digits until final rounding.
  const units = BigInt(event.value.replace(".", ""));
  const rate = BigInt(event.rate.replace(".", ""));
  const scale = (event.value.split(".")[1]?.length ?? 0) + (event.rate.split(".")[1]?.length ?? 0);
  return decimal(roundDivide(units * rate * 100n, 10n ** BigInt(scale)));
}

type Income = { income: string | null; lastIncome: string | null };

export function equivalences(amount: string | null, report: Income, habit?: Habit) {
  const times = (base: string | undefined | null, multiple = 1n) =>
    base && amount && cents(base) > 0n ? decimal(roundDivide(cents(amount) * multiple * 100n, cents(base))) : null;
  const ref = habit?.references;
  return {
    incomePercent: times(report.income, 100n), lastIncomePercent: times(report.lastIncome, 100n),
    incomeDays: times(report.lastIncome, 30n), rent: times(ref?.rent), housing: times(ref?.housing),
    loan: times(ref?.loan), goal: times(ref?.goal, 100n),
  };
}

function credited(data: FinanceData, currency: Currency, range: Range, asOf: string, habit?: Habit): Income {
  const earned = new Set(data.movements.filter(m => !m.cancelled && m.currency === currency
    && m.kind === "income" && m.incomeType !== "loan" && m.certainty === "confirmed").map(m => m.id));
  let total: bigint | null = null, lastIncome: string | null = null, last = "";
  for (const payment of data.payments) {
    if (payment.reversed || payment.at > asOf || !earned.has(payment.movementId)) continue;
    const day = buenosAiresDate(payment.at);
    if (day > range.to) continue;
    if (payment.at > last) {
      last = payment.at;
      lastIncome = decimal(cents(payment.amount));
    }
    if (inRange(day, range)) total = (total ?? 0n) + cents(payment.amount);
  }
  const ref = habit?.references;
  if (ref?.income && ref.asOf <= range.to && ref.asOf <= buenosAiresDate(asOf)) {
    if (!last || ref.asOf > buenosAiresDate(last)) lastIncome = decimal(cents(ref.income));
  }
  return { income: total === null ? null : decimal(total), lastIncome };
}

type Amount = { date: string; amount: string | null };
const total = (rows: Amount[]) => rows.length && rows.every(r => r.amount !== null)
  ? decimal(rows.reduce((sum, r) => sum + cents(r.amount!), 0n)) : null;

function group<T, K>(rows: T[], key: (row: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(row);
  }
  return groups;
}

const netLoss = (result: string | null) => result === null ? null : cents(result) < 0n ? result : "0.00";
const order = (a: HabitEvent, b: HabitEvent) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "");
const precedes = (a: HabitEvent, b: HabitEvent) => a.date < b.date ||
  (a.date === b.date && !!a.time && !!b.time && a.time < b.time);

function reconcile(rows: HabitEvent[], currency: Currency, range: Range) {
  const confirmed = rows.filter(e => e.confirmed);
  const statements = confirmed.filter(e => e.settlement && e.settlement.from >= range.from);
  const results: Amount[] = [];
  const covered: Range[] = [];
  for (const e of confirmed) {
    if (e.kind === "manualLoss" && (!e.lossFrom || e.lossFrom >= range.from)) {
      const amount = habitValue(e, currency);
      if (amount !== null) {
        results.push({ date: e.date, amount: decimal(-cents(amount)) });
        covered.push({ from: e.lossFrom ?? e.date, to: e.date });
      }
    }
    if (e.settlement && e.settlement.from >= range.from) {
      results.push({ date: e.date, amount: settlementResult(e.settlement) });
      covered.push(e.settlement);
    }
  }
  // The statement replaces detailed flows in its inclusive range. Distinct
  // reconciliations have disjoint spans, enforced by the API.
  let cursor = 0;
  const details = confirmed.filter(e => {
    while (statements[cursor] && statements[cursor]!.date < e.date) cursor++;
    return !statements[cursor] || e.date < statements[cursor]!.settlement!.from;
  });
  function amount(kind: HabitEvent["kind"], key?: "deposits" | "withdrawals" | "fees" | "bonuses" | "adjustments") {
    const values = details.filter(e => e.kind === kind).map(e => ({ date: e.date, amount: habitValue(e, currency) }));
    if (key) for (const e of statements) {
      const value = e.settlement![key];
      if (value !== undefined) values.push({ date: e.date, amount: value });
    }
    return total(values);
  }
  const openings = [...details.filter(e => e.kind === "opening"), ...statements].sort(order);
  const closings = [...details.filter(e => e.kind === "closing"), ...statements].sort(order);
  const first = openings[0], last = closings.at(-1);
  const opening = first?.settlement ? decimal(cents(first.settlement.opening)) : first ? habitValue(first, currency) : null;
  const balance = last?.settlement ? decimal(cents(last.settlement.closing)) : last ? habitValue(last, currency) : null;
  const deposits = amount("deposit", "deposits"), withdrawals = amount("withdrawal", "withdrawals");
  const missing: string[] = [];
  if (!results.length) {
    if (opening === null) missing.push("Saldo inicial");
    if (deposits === null) missing.push("Depósitos efectivos");
    if (withdrawals === null) missing.push("Retiros, incluso si fueron cero");
    if (balance === null) missing.push("Saldo final");
    const entries = rows.filter(e => ["opening", "deposit", "withdrawal", "closing"].includes(e.kind));
    if (entries.some(e => !e.confirmed)) missing.push("Confirmación de las operaciones");
    if (new Set(entries.map(e => e.platform?.trim().toLowerCase() ?? "")).size > 1
      || new Set(entries.map(e => e.unit)).size > 1 || openings.length > 1 || closings.length > 1
      || (first && last && entries.some(e => precedes(e, first) || precedes(last, e)))) {
      missing.push("Conciliación con saldos comparables");
    }
    if (first && last && opening && deposits && withdrawals && balance && !missing.length) {
      results.push({ date: last.date, amount: settlementResult({
        from: first.date, to: last.date, opening, deposits, withdrawals, closing: balance,
      }) });
      covered.push({ from: first.date, to: last.date });
    }
  }
  let index = 0;
  if (covered.length && rows.some(e => {
    if (e.kind === "kept") return false;
    while (covered[index] && covered[index]!.to < e.date) index++;
    return !covered[index] || e.date < covered[index]!.from;
  })) missing.push("Resultado de operaciones fuera de los intervalos conciliados");
  return {
    results, missing, opening, balance, deposits, withdrawals, fees: amount("fee", "fees"),
    bonuses: amount("bonus", "bonuses"), adjustments: amount("adjustment", "adjustments"),
  };
}

type Allocation = Amount & { accountId?: string; platform?: string; expense?: boolean; undated?: boolean };

function collect(data: FinanceData, currency: Currency, range: Range, asOf: string, habit?: Habit, categoryId?: string, movementId?: string) {
  const habits = habit ? [habit] : data.habits.filter(h => h.currency === currency && !h.archived);
  const tracked = new Map(habits.map(h => [h.id, h]));
  const categories = new Set(habits.flatMap(h => h.categoryIds ?? []));
  const movements = new Map(data.movements.map(m => [m.id, m]));
  const transfersById = new Map(data.transfers.map(t => [t.id, t]));
  const today = buenosAiresDate(asOf), now = Date.parse(asOf);
  const previous = previousRange(data, range);
  const allocations: Allocation[] = [], before: Allocation[] = [];
  function record(row: Allocation) {
    if (inRange(row.date, range)) allocations.push(row);
    else if (previous && inRange(row.date, previous)) before.push(row);
  }
  const pendingIds: string[] = [], expenses: Movement[] = [];
  const categoryAmounts = new Map<string | undefined, bigint>();
  const linked = new Set<string>();
  const events: HabitEvent[] = [];
  const transfers: HabitEvent[] = [];
  let unconverted = 0, lastDepositDate: string | null = null;
  const destinations = new Map<string, Set<string>>();
  for (const e of data.habitEvents) {
    if (e.parentId && e.platform && e.confirmed && !e.excluded && !e.cancelled && e.date <= today && e.date <= range.to) {
      if (!destinations.has(e.parentId)) destinations.set(e.parentId, new Set());
      destinations.get(e.parentId)!.add(e.platform);
    }
  }
  for (const event of data.habitEvents) {
    if (event.cancelled || event.date > today || (habitInstant(event) ?? 0) > now) continue;
    if (event.movementId) linked.add(event.movementId);
    if (!tracked.has(event.habitId) || (movementId && event.movementId !== movementId)) continue;
    if (categoryId && (!event.movementId || movements.get(event.movementId)?.categoryId !== categoryId)) continue;
    if (!event.excluded && event.confirmed && event.kind === "deposit" && /[1-9]/.test(event.value)
      && (!lastDepositDate || event.date > lastDepositDate)) lastDepositDate = event.date;
    if (event.date > range.to) continue;
    const current = inRange(event.date, range);
    if (current) events.push(event);
    if (event.excluded) continue;
    const value = habitValue(event, currency);
    if (current) {
      if (value === null) unconverted++;
      if (!event.confirmed || event.impact === "pending" || value === null) pendingIds.push(event.id);
    }
    if (!event.confirmed) continue;
    if (!event.parentId && ["allocated", "wallet", "deposit"].includes(event.kind) && /[1-9]/.test(event.value)) {
      const accountId = event.accountId ?? (event.transferId ? transfersById.get(event.transferId)?.fromId
        : event.movementId ? movements.get(event.movementId)?.accountId : undefined);
      const known = destinations.get(event.id);
      const platform = event.platform ?? (known?.size === 1 ? known.values().next().value : undefined);
      record({ date: event.date, amount: value, ...(accountId && { accountId }), ...(platform && { platform }) });
      if (current) transfers.push(event);
    }
  }

  const payments = settledPayments(data, Math.min(now, Date.parse(range.to + "T23:59:59.999-03:00")));
  let spent: bigint | null = null;
  for (const m of data.movements) {
    if (m.currency !== currency || m.cancelled || m.avoidable === false || linked.has(m.id)
      || !["expense", "purchase", "adjustment", "installment"].includes(m.kind)
      || (movementId && movementId !== m.id) || (m.habitId && !tracked.has(m.habitId))) continue;
    const explicit = m.habitId || (!habit && (m.avoidable || m.personalUse === "avoid" || m.personalUse === "watch"));
    const paid = payments.get(m.id);
    if (m.reservationOnly && !paid) continue;
    const matches = (part: { categoryId: string | null }) =>
      (!categoryId || part.categoryId === categoryId) && (explicit || (part.categoryId && categories.has(part.categoryId)));
    const parts = movementParts(m, m.reservationOnly ? decimal(paid!) : m.amount).filter(matches);
    if (!parts.length) continue;
    const span = !m.date && habitRange(data, m.period, today, "period");
    const date = m.date ?? (span ? span.from : "");
    if (date > today) continue;
    const current = inRange(date, range) && (!span || span.to <= range.to);
    if (!current && (!previous || !inRange(date, previous) || (span && span.to > previous.to))) continue;
    if (current) expenses.push(m);
    if ((!m.reservationOnly && m.certainty !== "confirmed") || !m.amount || m.unbilled || m.reconciled === false) {
      if (current) pendingIds.push(m.id);
      continue;
    }
    let amount = 0n;
    for (const part of parts) {
      amount += cents(part.amount!);
      const category = part.categoryId ?? undefined;
      if (current) categoryAmounts.set(category, (categoryAmounts.get(category) ?? 0n) + cents(part.amount!));
    }
    const gaming = (m.habitId ? tracked.get(m.habitId)?.kind : habit?.kind) === "gaming";
    // A confirmed commitment is tracked at face value. For a savings
    // hypothetical, count only settled cash or confirmed card consumption.
    if (current && !gaming && (m.kind !== "expense" || paid)) {
      const cost = m.kind === "expense" ? movementParts(m, decimal(paid!)).filter(matches)
        .reduce((sum, part) => sum + cents(part.amount!), 0n) : amount;
      spent = (spent ?? 0n) + cost;
    }
    record({ date, amount: decimal(amount), expense: !gaming, undated: !m.date, ...(m.accountId && { accountId: m.accountId }) });
  }
  return {
    allocations, before, spent, expenses, pendingIds, unconverted, lastDepositDate, events: events.sort(order), transfers: transfers.sort(order),
    categories: Array.from(categoryAmounts, ([categoryId, value]) => ({ ...(categoryId ? { categoryId } : {}), amount: decimal(value) })),
  };
}

function report(data: FinanceData, currency: Currency, range: Range, asOf: string, habit?: Habit, categoryId?: string, movementId?: string) {
  const { allocations, before, transfers, spent, ...selection } = collect(data, currency, range, asOf, habit, categoryId, movementId);
  const included = selection.events.filter(e => !e.excluded);
  const reconciliations = Array.from(group(included, e => e.habitId).values(), rows => reconcile(rows, currency, range));
  const results = reconciliations.flatMap(r => r.results);
  const result = total(results), loss = netLoss(result);
  const detail = habit ? reconciliations[0] ?? reconcile([], currency, range) : null;
  const missing = habit?.kind === "gaming" ? detail!.missing : [];
  if (selection.unconverted) missing.push("Cotización y fuente para convertir las operaciones");
  const allocated = total(allocations), prior = total(before);
  const amounts = allocations.flatMap(a => a.amount === null ? [] : [cents(a.amount)]);
  const confirmedExpenses = total(allocations.filter(a => a.expense));
  const income = credited(data, currency, range, asOf, habit);
  const months = group(allocations, a => a.date.slice(0, 7));
  const monthlyResults = group(results, a => a.date.slice(0, 7));
  const deposits = included.filter(e => e.confirmed && e.kind === "deposit" && /[1-9]/.test(e.value));
  const timed = transfers.flatMap(e => e.time ? [habitInstant(e)!] : []);
  const sequence = transfers.map(e => habitValue(e, currency));
  const increasing = sequence.some((value, i) => {
    const prior = sequence[i - 1], first = sequence[i - 2];
    return value && prior && first && precedes(transfers[i - 2]!, transfers[i - 1]!) && precedes(transfers[i - 1]!, transfers[i]!)
      && cents(value) > cents(prior) && cents(prior) > cents(first);
  });
  return {
    ...selection, ...income, ...equivalences(allocated, income, habit), allocated, confirmedExpenses, result, loss, missing,
    avoided: spent !== null || loss ? decimal((spent ?? 0n) - cents(loss ?? "0")) : null,
    deposits: detail?.deposits ?? null, withdrawals: detail?.withdrawals ?? null, balance: detail?.balance ?? null,
    opening: detail?.opening ?? null, fees: detail?.fees ?? null, bonuses: detail?.bonuses ?? null,
    adjustments: detail?.adjustments ?? null,
    kept: total(included.filter(e => e.confirmed && e.kind === "kept").map(e => ({ date: e.date, amount: habitValue(e, currency) }))),
    count: allocations.length, pending: selection.pendingIds.length, transferCount: transfers.length,
    delta: allocated && prior ? decimal(cents(allocated) - cents(prior)) : null,
    maximum: allocated ? decimal(amounts.reduce((a, b) => a > b ? a : b)) : null,
    average: allocated ? decimal(roundDivide(cents(allocated), BigInt(allocations.length))) : null,
    accounts: Array.from(group(allocations, a => a.accountId), ([accountId, rows]) => ({
      ...(accountId ? { accountId } : {}), amount: total(rows),
    })),
    platforms: Array.from(group(allocations, a => a.platform), ([platform, rows]) => ({
      ...(platform ? { platform } : {}), amount: total(rows),
    })),
    days: Array.from(group(allocations.filter(a => !a.undated), a => a.date), ([date, rows]) => ({date, amount: total(rows)}))
      .sort((a, b) => a.date.localeCompare(b.date)),
    months: [...new Set([...months.keys(), ...monthlyResults.keys()])].sort().map(month => ({
      month, amount: total(months.get(month) ?? []), loss: netLoss(total(monthlyResults.get(month) ?? [])),
    })),
    depositClusters: new Set(deposits.map(e => e.date)).size < deposits.length,
    rapidTransfers: timed.some((time, i) => i > 0 && time - timed[i - 1]! <= 3 * 3600000), increasing,
  };
}

export type HabitReport = ReturnType<typeof report>;

export function habitReport(data: FinanceData, habit: Habit, from: string, to: string, asOf = new Date().toISOString()): HabitReport {
  return report(data, habit.currency, { from, to }, asOf, habit);
}

export function avoidableReport(data: FinanceData, currency: Currency, from: string, to: string,
  asOf = new Date().toISOString(), categoryId?: string, movementId?: string): HabitReport {
  return report(data, currency, { from, to }, asOf, undefined, categoryId, movementId);
}

export function habitLimits(data: FinanceData, habit: Habit, today: string) {
  const reports = new Map<HabitLimit["window"], HabitReport>();
  return (habit.limits ?? []).map(limit => {
    const { from, to } = habitWindow(data, today, limit.window);
    if (!reports.has(limit.window)) reports.set(limit.window, habitReport(data, habit, from, to,
      new Date(today + "T23:59:59.999-03:00").toISOString()));
    const current = reports.get(limit.window)!;
    const actual = limit.metric === "count" ? (current.count ? String(current.count) : null)
      : limit.metric === "loss" ? (current.loss && decimal(-cents(current.loss))) : current[limit.metric];
    const base = cents(limit.value);
    const used = actual === null ? null : cents(actual);
    const difference = used !== null && used > base ? used - base : null;
    const alert = used === null ? null : [101, 100, 80, 50].find(level =>
      limit.alerts.includes(level) && (level === 101 ? used > base : base > 0n && used * 100n >= base * BigInt(level))) ?? null;
    return {
      ...limit, from, to, actual, alert, percent: actual && ratio(actual, limit.value),
      excess: difference === null ? null : limit.metric === "count" ? String(difference / 100n) : decimal(difference),
    };
  });
}
