import { formatFixed, roundDivide } from "@salarivo/economic-data";
import { addMonths, cents, decimal, scenarioAmount } from "./engine.ts";
import type { Lease, LeaseRounding, LeaseUpdate, MovingOption, Quote, Scenario } from "./model.ts";
import { ratio } from "./statistics.ts";

const hundred = 100_000_000n;
const difference = (after: string, before: string) => decimal(cents(after) - cents(before));
const sum = (...values: (string | undefined)[]) => decimal(values.reduce((n, v) => n + cents(v ?? "0"), 0n));
const percent = (n: bigint, d: bigint) => d > 0n ? decimal(roundDivide(n * 10000n, d)) : null;
const positive = (value: string | null | undefined): value is string => !!value && cents(value) > 0n;
const month = (date: string) => date.slice(0, 7);

function fixed(value: string, digits: number): bigint | null {
  const match = /^(-?)(\d{1,10})(?:\.(\d+))?$/.exec(value);
  if (!match || (match[3]?.length ?? 0) > digits) return null;
  return BigInt(match[1]! + match[2]! + (match[3] ?? "").padEnd(digits, "0"));
}

function factor(rate?: string) {
  const n = rate ? fixed(rate, 6) : null;
  return n === null || n <= -hundred || n >= 1_000_000_000_000n ? null : hundred + n;
}

function level(value?: string) {
  const n = value ? fixed(value, 12) : null;
  return n !== null && n > 0n ? n : null;
}

// Carry exact rational factors through all months. Round only at the effective
// date, never after each monthly change or before a contractual peso rounding.
function adjusted(base: string, numerator: bigint, denominator: bigint, rounding: LeaseRounding = "cent") {
  const raw = cents(base) * numerator;
  const unit = rounding === "cent" ? 1n : 100n;
  const divisor = unit * denominator;
  const result = unit * (rounding === "up" ? (raw + divisor - 1n) / divisor
    : rounding === "down" ? raw / divisor : roundDivide(raw, divisor));
  return result > 0n && result < 10n ** 18n ? decimal(result) : null;
}

export function changeLeaseAmount(base: string, rate: string, rounding?: LeaseRounding) {
  const n = factor(rate);
  return n === null ? null : adjusted(base, n, hundred, rounding);
}

function dateValid(value: string) {
  return /^[1-9]\d{3}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

const validMonth = (p: string) => /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(p);
export const monthSpan = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

function shift(value: string, months: number) {
  const target = addMonths(month(value), months);
  if (value.length === 7) return target;
  const last = new Date(Date.parse(addMonths(target, 1) + "-01") - 86400000).getUTCDate();
  return target + "-" + String(Math.min(Number(value.slice(8)), last)).padStart(2, "0");
}

export function leaseAmountAt(lease: Lease, period: string) {
  const applicable = lease.updates?.filter(u => !u.estimated && month(u.date) <= period)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (applicable && (period < lease.basePeriod || month(applicable.date) >= lease.basePeriod)) return applicable.amount;
  if (period >= lease.basePeriod) return lease.currentAmount;
  return lease.start && month(lease.start) === period ? lease.initialAmount ?? null : null;
}

function observations(quotes: Quote[], type: "ipc" | "icl") {
  const result = new Map<string, Quote>();
  for (const q of quotes) {
    if (q.type !== type || !level(q.value)) continue;
    const key = type === "ipc" ? month(q.date) : q.date;
    const prior = result.get(key);
    if (!prior || (q.queriedAt ?? "") >= (prior.queriedAt ?? "")) result.set(key, q);
  }
  return result;
}

export function housingIncome(current: string, projected: string, salary: string | null,
  expectedSalary: string | null, target?: string) {
  const goal = target ? fixed(target, 6) : null;
  const need = goal && goal > 0n && goal <= hundred
    ? roundDivide(cents(projected) * hundred, goal)
    : !target && positive(salary) && positive(current) ? roundDivide(cents(projected) * cents(salary), cents(current)) : null;
  const required = need === null ? null : decimal(need);
  const increase = required && positive(salary) ? difference(required, salary) : null;
  return { required, increase, rate: increase && salary ? ratio(increase, salary) : null,
    shortfall: required && positive(expectedSalary) ? difference(required, expectedSalary) : null,
    flatShare: positive(salary) ? ratio(projected, salary) : null };
}

export function simulateLease(base: string, rate: string, salary: string | null, salaryRate: string, extras: string,
  future?: string | null) {
  const rent = changeLeaseAmount(base, rate);
  if (!rent) return null;
  const current = sum(base, extras);
  const total = sum(rent, extras);
  const income = future !== undefined ? (positive(future) ? future : null)
    : positive(salary) ? changeLeaseAmount(salary, salaryRate) : null;
  const delta = difference(rent, base);
  const share = income ? ratio(total, income) : null;
  const original = positive(salary) ? ratio(current, salary) : null;
  const points = original && income && salary ? percent(cents(total) * cents(salary) - cents(current) * cents(income),
    cents(salary) * cents(income)) : null;
  return { rent, current, total, income, share, original, points, delta, yearly: decimal(cents(delta) * 12n),
    remaining: income ? difference(income, total) : null };
}

type History = { period: string; rent: string | null; total: string | null; income: string | null; estimated: boolean;
  rentEstimated?: boolean };

export function leaseComparison(history: History[], quotes: Quote[], from: string, to: string) {
  const byPeriod = new Map(history.map(h => [h.period, h]));
  const ipc = observations(quotes, "ipc");
  const rows = [];
  if (validMonth(from) && validMonth(to) && monthSpan(from, to) < 600) {
    for (let i = 0; i <= monthSpan(from, to); i++) {
      const p = addMonths(from, i);
      const h = byPeriod.get(p);
      const rent = !(h?.rentEstimated ?? h?.estimated) && positive(h?.rent) ? h.rent : null;
      const total = !h?.estimated && positive(h?.total) ? h.total : null;
      const salary = positive(h?.income) ? h.income : null;
      const price = level(ipc.get(p)?.value);
      rows.push({ period: p, salary, total, rent, price, estimated: !!h?.estimated,
        share: total && salary ? ratio(total, salary) : null });
    }
  }
  const start = rows[0], end = rows.at(-1);
  const normalized = rows.map(r => ({
    period: r.period, estimated: r.estimated, share: r.share,
    salary: r.salary && start?.salary ? ratio(r.salary, start.salary) : null,
    rent: r.rent && start?.rent ? ratio(r.rent, start.rent) : null,
    total: r.total && start?.total ? ratio(r.total, start.total) : null,
    ipc: r.price && start?.price ? percent(r.price, start.price) : null,
    effort: r.total && r.salary && start?.total && start.salary ?
      percent(cents(r.total) * cents(start.salary), cents(start.total) * cents(r.salary)) : null,
  }));
  const growth = (key: "salary" | "rent" | "total" | "ipc") => {
    const value = normalized.at(-1)?.[key];
    return rows.length > 1 && value ? difference(value, "100") : null;
  };
  const real = (key: "salary" | "rent" | "total") => {
    if (rows.length < 2 || !start?.price || !end?.price || !start[key] || !end[key]) return null;
    const base = cents(start[key]) * end.price;
    return percent(cents(end[key]) * start.price - base, base);
  };
  const gap = start?.rent && start.salary && end?.rent && end.salary && rows.length > 1
    ? percent(cents(end.rent) * cents(start.salary) - cents(end.salary) * cents(start.rent), cents(start.rent) * cents(start.salary)) : null;
  const shareChange = start?.total && start.salary && end?.total && end.salary && rows.length > 1
    ? percent(cents(end.total) * cents(start.salary) - cents(start.total) * cents(end.salary), cents(end.salary) * cents(start.salary)) : null;
  return { normalized, gap, shareChange, salary: growth("salary"), rent: growth("rent"), total: growth("total"),
    inflation: growth("ipc"), realSalary: real("salary"), realRent: real("rent"), realTotal: real("total") };
}

export function movingImpact(option: MovingOption, current: string, income: string | null, available: string | null) {
  const recurring = sum(option.fees, option.services, option.transport, option.other);
  const monthly = sum(option.rent, recurring);
  const sunk = sum(option.commission, option.guarantee, option.moving, option.initial, option.equipment);
  const upfront = sum(sunk, option.deposit);
  const saving = cents(current) - cents(monthly);
  let rent: string | null = option.rent;
  let spent = cents(sunk);
  let recovery: number | null = null;
  let yearly: string | null = null;
  const months = option.months ?? 12;
  for (let i = 1; i <= months; i++) {
    if (option.frequency && i > 1 && (i - 1) % option.frequency === 0 && option.rate) {
      rent = changeLeaseAmount(rent, option.rate);
      if (!rent) return null;
    }
    spent += cents(rent) + cents(recurring);
    if (cents(sunk) > 0n && recovery === null && cents(current) * BigInt(i) >= spent) recovery = i;
    if (i === 12) yearly = decimal(spent - cents(sunk) - cents(current) * 12n);
  }
  return { monthly, sunk, upfront, saving: decimal(saving), difference: decimal(-saving), yearly, recovery,
    contractCost: decimal(spent), contractDifference: decimal(spent - cents(current) * BigInt(months)),
    remaining: available !== null ? difference(available, upfront) : null,
    share: positive(income) ? ratio(monthly, income) : null, after: positive(income) ? difference(income, monthly) : null };
}

export type LeaseProjectionInput = {
  mode: "flat" | "published" | "custom" | "ipc" | "renew" | "move" | "saved";
  rentScenario?: Scenario;
  from: string; months: number; apply?: string; rate?: string; renewal?: string; option?: MovingOption;
  salary: string | null; salaryRate?: string; salaryScenario?: Scenario; extras: string | null;
  estimates?: { period: string; rent: string | null; extras: string | null; estimated: boolean }[];
};

export function leaseProjection(lease: Lease, quotes: Quote[], config: LeaseProjectionInput) {
  const { mode, from, months, apply, option, estimates } = config;
  const known = new Map(estimates?.map(m => [m.period, m]));
  const results = [];
  let rent: string | null = leaseAmountAt(lease, addMonths(from, -1)) ?? leaseAmountAt(lease, from);
  let next = mode === "flat" || mode === "saved" ? undefined : mode === "published" ? lease.nextUpdate :
    apply ? apply + "-01" : lease.nextUpdate;
  let refFrom = lease.referenceFrom, refTo = lease.referenceTo;
  let moved = false;
  let changed = false;
  const fixedSalary = positive(config.salary) && config.salaryRate
    ? changeLeaseAmount(config.salary, config.salaryRate) : config.salary;
  for (let i = 0; i < Math.min(600, months); i++) {
    const period = addMonths(from, i);
    const saved = known.get(period);
    const before = rent;
    const due: boolean = !!next && month(next) === period;
    let source = changed ? "Escenario elegido" : "Base del contrato";
    if (mode === "published" && lease.estimated) source = "Base estimada";
    if (lease.end && period > month(lease.end) && mode !== "move" && mode !== "renew") {
      rent = null;
      source = "Fuera del contrato";
    } else if (mode === "saved") {
      const selected = config.rentScenario;
      if (!selected || selected.type !== "rent" || selected.archived || selected.currency !== lease.currency) {
        rent = null;
        source = "Elegí un escenario de alquiler";
      } else {
        if (selected.basePeriod <= period) {
          rent = scenarioAmount(selected, period);
          source = selected.label;
        }
        next = selected.steps.filter(step => step.period > period).map(step => step.period).sort()[0];
      }
    } else if (due) {
      changed = true;
      const effective: string = next!;
      const update = lease.updates?.find(u => u.date === effective && !u.estimated);
      if (mode === "published" && update) {
        rent = update.amount;
        source = "Ajuste confirmado";
      } else if (mode === "published") {
        const proposal = rent && (!lease.estimated || period > lease.basePeriod && !!lease.updates?.some(u => !u.estimated && u.date < effective))
          ? leaseAdjustment({ ...lease, currentAmount: rent, estimated: false }, quotes, effective,
            { date: effective, previous: rent, ...(refFrom ? { from: refFrom } : {}), ...(refTo ? { to: refTo } : {}) }) : null;
        rent = proposal?.amount ?? null;
        source = rent ? "Regla contractual" : proposal?.reason ?? "Faltan datos del ajuste";
      } else if (mode === "move" && !moved) {
        moved = true;
        rent = option?.rent ?? null;
        source = "Mudanza simulada";
      } else if (mode === "renew") {
        rent = config.renewal ?? null;
        source = "Renovación simulada";
      } else if (mode === "ipc") {
        const step = factor(config.rate);
        const count = BigInt(lease.frequency ?? 0);
        rent = rent && count && step ? adjusted(rent, step ** count, hundred ** count, lease.rounding) : null;
        source = "IPC mensual supuesto";
      } else {
        const rate = moved ? option?.rate : config.rate;
        rent = rent && rate ? changeLeaseAmount(rent, rate, moved ? "cent" : lease.rounding) : null;
        source = "Porcentaje supuesto";
      }
      const frequency = mode === "renew" ? undefined : moved ? option?.rate ? option.frequency : undefined : lease.frequency;
      next = frequency ? shift(effective, frequency) : undefined;
      if (frequency && refFrom && refTo) {
        refFrom = shift(refFrom, frequency);
        refTo = shift(refTo, frequency);
      }
    } else if (mode === "published" && next && month(next) < period) {
      rent = null;
      source = "Revisá los ajustes vencidos";
    }
    if (mode === "published") {
      const official = lease.updates?.find(u => month(u.date) === period && !u.estimated);
      if (official) { rent = official.amount; source = "Ajuste confirmado"; }
      if (saved?.rent && !saved.estimated) { rent = saved.rent; source = "Liquidación registrada"; }
    }
    const extras = moved && option ? sum(option.fees, option.services, option.other, option.transport) :
      saved ? saved.extras : config.extras;
    const income = config.salaryScenario ? scenarioAmount(config.salaryScenario, period) : fixedSalary;
    const total = rent && extras !== null ? sum(rent, extras) : null;
    results.push({ period, rent, extras, income, total, source, next, due, before,
      share: total && positive(income) ? ratio(total, income) : null,
      remaining: total && positive(income) ? difference(income, total) : null });
  }
  return results;
}

export type LeaseInput = {
  date?: string; previous?: string; index?: Lease["index"]; rounding?: LeaseRounding;
  rate?: string; increment?: string; amount?: string; from?: string; to?: string;
  startValue?: string; endValue?: string; monthly?: LeaseUpdate["monthly"];
};

// INDEC's initial month is the base. The first monthly variation belongs to
// the following month. Daily ICL observations require the exact contract dates.
export function leaseAdjustment(lease: Lease, quotes: Quote[], today: string, input: LeaseInput = {}) {
  const date = input.date ?? lease.nextUpdate ?? "";
  const index = input.index ?? lease.index;
  const rounding = input.rounding ?? lease.rounding ?? "cent";
  const previous = input.previous ?? (dateValid(date) ? leaseAmountAt(lease, addMonths(month(date), -1)) : null)
    ?? lease.currentAmount;
  const from = input.from ?? lease.referenceFrom ?? "";
  const to = input.to ?? lease.referenceTo ?? "";
  const pending: string[] = [];
  const rows: { period: string; rate: string | null; assumed: boolean; manual: boolean }[] = [];
  const series = observations(quotes, index === "icl" ? "icl" : "ipc");
  const source = index === "other" ? undefined : series.get(from);
  const target = index === "other" ? undefined : series.get(to);
  const startValue = input.startValue ?? source?.value;
  const endValue = input.endValue ?? target?.value;
  const initial = level(startValue), last = level(endValue);
  const days = dateValid(date) ? (Date.parse(date) - Date.parse(today)) / 86400000 : null;
  let amount: string | null = null;
  let published: string | null = null;
  let reason: string | null = null;
  if (days === null) reason = "Falta la fecha de actualización contractual.";
  else if ((lease.start && date < lease.start) || (lease.end && date > lease.end)) reason = "La fecha queda fuera del contrato.";
  else if (!positive(previous)) reason = "Revisá el alquiler de base.";
  else if (index !== "manual" && !input.previous && (lease.estimated || month(date) <= lease.basePeriod)) {
    reason = "Confirmá una base anterior que todavía no incluya el aumento.";
  } else if (index === "percent") {
    amount = changeLeaseAmount(previous, input.rate ?? lease.rate ?? "", rounding);
  } else if (index === "fixed" || index === "manual") {
    const increase = input.increment ?? lease.increment;
    const value = index === "manual" ? input.amount : increase ? sum(previous, increase) : null;
    if (positive(value)) amount = adjusted(value, 1n, 1n, rounding);
  } else if (from >= to || (index === "icl" ? !dateValid(from) || !dateValid(to)
    : !validMonth(from) || !validMonth(to) || monthSpan(from, to) > 120)) {
    reason = index === "icl" ? "Indicá las dos fechas diarias del ICL." : "Indicá los meses inicial y final de referencia.";
  } else if (index !== "ipc") {
    if (!initial) pending.push(from);
    if (!last) pending.push(to);
    if (initial && last) amount = adjusted(previous, last, initial, rounding);
  } else {
    let n = 1n, d = 1n, through = true;
    const manual = new Map(input.monthly?.map(m => [m.period, m]));
    for (let i = 1; i <= monthSpan(from, to); i++) {
      const period = addMonths(from, i);
      const prior = addMonths(period, -1);
      const a = prior === from ? initial : level(series.get(prior)?.value);
      const b = period === to ? last : level(series.get(period)?.value);
      const entry = manual.get(period);
      const top = entry ? factor(entry.rate) : a && b;
      const bottom = entry ? hundred : a;
      const rate = top && bottom ? formatFixed(roundDivide((top - bottom) * hundred, bottom), 6) : null;
      const assumed = !!entry?.estimated;
      rows.push({ period, rate, assumed, manual: !!entry });
      if (assumed || !top || !bottom) pending.push(period);
      if (assumed || !top || !bottom) through = false;
      if (top && bottom) {
        n *= top;
        d *= bottom;
        if (through) published = adjusted(previous, n, d, rounding);
      }
    }
    if (!manual.size && initial && last) {
      // Intermediate observations are optional for a ratio of comparable levels.
      amount = published = adjusted(previous, last, initial, rounding);
      pending.length = 0;
    } else if (rows.every(row => row.rate !== null)) amount = adjusted(previous, n, d, rounding);
  }
  if (!amount && !reason && !pending.length) reason = "Completá el importe o revisá las condiciones de actualización.";
  const delta = amount ? difference(amount, previous) : null;
  return { date: days === null ? null : date, previous, days, amount, difference: delta, reason, index, rounding,
    estimated: !!pending.length || !!reason || (lease.estimated && !input.previous && index !== "manual"),
    percent: delta ? ratio(delta, previous) : null, pending, published, rows, source, target, startValue, endValue, from, to };
}

export function nextLeaseUpdate(lease: Lease, quotes: Quote[], today: string) {
  const scheduled = lease.updates?.filter(u => u.date > today && !u.estimated && (!lease.nextUpdate || u.date <= lease.nextUpdate))
    .sort((a,b) => a.date.localeCompare(b.date))[0];
  const stored = scheduled ?? lease.updates?.find(u => u.date === lease.nextUpdate);
  const proposal = leaseAdjustment(lease, quotes, today, stored ? {
    date: stored.date, index: stored.index, previous: stored.previous,
    ...(stored.from ? { from: stored.from } : {}), ...(stored.to ? { to: stored.to } : {}),
    ...(stored.rounding ? { rounding: stored.rounding } : {}),
  } : {});
  const amount = stored && (!stored.estimated || !proposal.amount) ? stored.amount : proposal.amount;
  const previous = stored?.previous ?? proposal.previous;
  const delta = amount ? difference(amount, previous) : null;
  return { ...proposal, ...(stored && !stored.estimated ? { reason: null, pending: [] } : {}),
    previous, amount, difference: delta, percent: delta ? ratio(delta, previous) : null,
    estimated: stored?.estimated ?? true, stored };
}

export function recordLeaseUpdate(lease: Lease, update: LeaseUpdate, today: string, replace = false): Lease {
  const prior = lease.updates ?? [];
  if (prior.some(u => u.date === update.date) && !replace) throw new Error("Ya hay una actualización para esa fecha.");
  if (prior.some(u => !u.estimated && u.date > update.date)) throw new Error("Ya existe un ajuste confirmado posterior. Revisá el historial.");
  if (update.date < (lease.start ?? "") || lease.end && update.date > lease.end) throw new Error("La fecha queda fuera del contrato.");
  const updates = [...prior.filter(u => u.date !== update.date), update].sort((a, b) => a.date.localeCompare(b.date));
  const result: Lease = { ...lease, updates };
  if (update.estimated) {
    result.nextUpdate = update.date;
    if (update.index === lease.index && update.from && update.to) {
      result.referenceFrom = update.from;
      result.referenceTo = update.to;
    }
  } else {
    if (update.date <= today && month(update.date) >= lease.basePeriod) {
      result.basePeriod = month(update.date);
      result.currentAmount = update.amount;
      result.estimated = false;
    }
    if (!lease.nextUpdate || lease.nextUpdate <= update.date) {
      if (lease.frequency) {
        const following = shift(update.date, lease.frequency);
        if (!lease.end || following <= lease.end) result.nextUpdate = following;
        else delete result.nextUpdate;
        if (update.from && update.to) {
          result.referenceFrom = shift(update.from, lease.frequency);
          result.referenceTo = shift(update.to, lease.frequency);
        }
      } else delete result.nextUpdate;
    }
  }
  return result;
}
