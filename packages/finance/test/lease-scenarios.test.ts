import assert from "node:assert/strict";
import test from "node:test";
import {
  changeLeaseAmount, housingIncome, leaseAdjustment, leaseAmountAt, leaseComparison, leaseProjection,
  movingImpact, nextLeaseUpdate, recordLeaseUpdate, simulateLease, type Lease, type LeaseUpdate, type Quote,
} from "../src/index.ts";

const today = "2024-05-08";
const lease: Lease = { id: "contract", label: "Alquiler QA", index: "ipc", currency: "ARS", currentAmount: "1234.56",
  basePeriod: "2024-01", estimated: false, status: "active", nextUpdate: "2024-04-30", frequency: 3,
  referenceFrom: "2023-12", referenceTo: "2024-03" };
const ipc = (period: string, value: string): Quote => ({ type: "ipc", date: period + "-01", value, source: "QA" });
const indices = [ipc("2023-12", "200"), ipc("2024-01", "208"), ipc("2024-02", "212.16")];

test("lease indexing compounds monthly variations after the initial month and rounds once", () => {
  const monthly = [
    { period: "2024-01", rate: "4" }, { period: "2024-02", rate: "2" }, { period: "2024-03", rate: "-1" },
  ];
  const result = leaseAdjustment(lease, [], today, { monthly });
  assert.equal(result.amount, "1296.53");
  assert.equal(result.estimated, false);
  assert.equal(leaseAdjustment(lease, [indices[0]!, ipc("2024-03", "210.0384")], today).amount, result.amount);
  assert.equal(changeLeaseAmount("3.15", "11.111111"), "3.50");
  assert.equal(changeLeaseAmount("3.15", "11.111111", "peso"), "3.00");
  assert.equal(changeLeaseAmount("3.15", "11.111111", "up"), "4.00");
  assert.equal(changeLeaseAmount("3.15", "13", "down"), "3.00");
});

test("pending or revised CPI preserves the confirmed part, hypotheses and corrections are distinct", () => {
  const result = nextLeaseUpdate(lease, indices, today);
  assert.deepEqual(result.pending, ["2024-03"]);
  assert.equal(result.amount, null);
  assert.equal(result.published, "1309.62");
  const estimated = leaseAdjustment(lease, indices, today, { monthly: [{ period: "2024-03", rate: "1", estimated: true }] });
  assert.equal(estimated.amount, "1322.72");
  assert.equal(estimated.estimated, true);
  assert.equal(estimated.published, result.published);
  const series = [...indices, ipc("2024-03", "230"), { ...ipc("2024-03", "240"), queriedAt: today }];
  assert.equal(nextLeaseUpdate(lease, series, today).amount, "1481.47");
  assert.equal(nextLeaseUpdate({ ...lease, estimated: true }, series, today).amount, null);
  const { nextUpdate: _date, ...noDate } = lease;
  assert.equal(nextLeaseUpdate(noDate, series, today).date, null);
});

test("ICL uses exact contract days and supports manual levels, fixed amounts and non-indexed changes", () => {
  const icl: Lease = { ...lease, index: "icl", referenceFrom: "2024-01-30", referenceTo: "2024-04-30" };
  const levels: Quote[] = [{ type: "icl", date: "2024-01-30", value: "7.10", source: "QA" },
    { type: "icl", date: "2024-04-29", value: "8.52", source: "QA" }];
  assert.equal(nextLeaseUpdate(icl, levels, today).amount, null);
  assert.equal(leaseAdjustment(icl, levels, today, { endValue: "8.52" }).amount, "1481.47");
  assert.equal(leaseAdjustment(lease, [], today, { index: "fixed", increment: "12.31" }).amount, "1246.87");
  assert.equal(leaseAdjustment(lease, [], today, { index: "manual", amount: "1890" }).amount, "1890.00");
  assert.equal(leaseAdjustment(lease, [], today, { index: "percent", rate: "10" }).amount, "1358.02");
});

test("a scheduled estimate does not compound, duplicate effective dates need explicit replacement", () => {
  const update: LeaseUpdate = { date: "2024-04-30", previous: "1234.56", amount: "1350.00", index: "ipc",
    from: "2023-12", to: "2024-03", estimated: true };
  const proposed = recordLeaseUpdate(lease, update, today);
  assert.equal(proposed.currentAmount, lease.currentAmount);
  assert.equal(nextLeaseUpdate(proposed, indices, today).amount, update.amount);
  assert.throws(() => recordLeaseUpdate(proposed, update, today));
  const actual = recordLeaseUpdate(proposed, { ...update, estimated: false }, today, true);
  assert.equal(actual.nextUpdate, "2024-07-30");
  assert.equal(actual.referenceFrom, "2024-03");
  assert.equal(actual.referenceTo, "2024-06");
  assert.equal(actual.updates?.length, 1);
  assert.equal(leaseAmountAt(actual, "2024-04"), "1350.00");
  assert.equal(leaseAmountAt(lease, "2023-12"), null);
  const future = recordLeaseUpdate(lease, { ...update, estimated: false }, "2024-04-02");
  assert.equal(future.currentAmount, lease.currentAmount);
  assert.equal(leaseAmountAt(future, "2024-04"), "1350.00");
  const scheduled = nextLeaseUpdate(future, [], "2024-04-02");
  assert.equal(scheduled.amount, update.amount);
  assert.equal(scheduled.days, 28);
  assert.equal(scheduled.estimated, false);
  assert.deepEqual(scheduled.pending, []);
  assert.equal(nextLeaseUpdate(future, [], "2024-05-02").previous, update.amount);
  const settings = { from: "2024-04", months: 1, salary: null, extras: "0" };
  assert.equal(leaseProjection(future, [], { ...settings, mode: "published" })[0]?.rent, update.amount);
  assert.equal(leaseProjection(future, [], { ...settings, mode: "custom", apply: "2024-04", rate: "10" })[0]?.rent, "1358.02");
});

test("housing income preserves effort, handles zero income and separates points from growth", () => {
  assert.equal(housingIncome("50", "75", "200", "210").required, "300.00");
  assert.equal(housingIncome("50", "75", "200", "210").shortfall, "90.00");
  assert.equal(housingIncome("50", "75", "0", "210").required, null);
  assert.equal(housingIncome("50", "75", "0", null, "20").required, "375.00");
  assert.equal(simulateLease("50", "10", "0", "0", "10")?.share, null);
  assert.equal(simulateLease("50", "10", "200", "0", "10")?.points, "2.50");
  const history = [
    { period: "2024-01", rent: "25", total: "40", income: "200", estimated: false },
    { period: "2024-03", rent: "35", total: "55", income: "250", estimated: false },
  ];
  const result = leaseComparison(history, [ipc("2024-01", "200"), ipc("2024-03", "250")], "2024-01", "2024-03");
  assert.equal(result.gap, "15.00");
  assert.equal(result.shareChange, "2.00");
  assert.equal(result.realSalary, "0.00");
  assert.equal(result.realRent, "12.00");
  assert.equal(result.normalized[1]?.rent, null);
  assert.equal(result.normalized[2]?.total, "137.50");
  assert.equal(leaseComparison(history, [], "2024-02", "2024-03").gap, null);
});

test("moving compares recurring and upfront costs without treating recoverable deposits as losses", () => {
  const option = { id: "qa", label: "Opción", rent: "70", fees: "10", deposit: "100", commission: "14",
    moving: "20", months: 12, rate: "10", frequency: 6 };
  const result = movingImpact(option, "100", "250", "200")!;
  assert.equal(result.sunk, "34.00");
  assert.equal(result.upfront, "134.00");
  assert.equal(result.remaining, "66.00");
  assert.equal(result.recovery, 2);
  assert.equal(result.contractDifference, "-164.00");
  assert.equal(result.yearly, "-198.00");
});

test("lease forecasts increase rent alone, honor recorded amounts and do not create movements", () => {
  const params = { from: "2024-03", months: 5, salary: "2000", extras: "100", rate: "10" };
  const rows = leaseProjection(lease, [], { ...params, mode: "custom" });
  assert.equal(rows[1]?.rent, "1358.02");
  assert.equal(rows[1]?.total, "1458.02");
  assert.equal(rows[4]?.rent, "1493.82");
  assert.equal(leaseProjection(lease, indices, { ...params, mode: "published" })[1]?.rent, null);
  assert.equal(leaseProjection(lease, indices, { ...params, mode: "published",
    estimates: [{ period: "2024-04", rent: "1238", extras: "30", estimated: false }] })[1]?.total, "1268.00");
  assert.equal(lease.currentAmount, "1234.56");
});

test("saved rent scenarios respect their own start date, currency and changes without compounding twice", () => {
  const setup = { mode: "saved" as const, from: "2024-03", months: 4, salary: "2000", extras: "125" };
  const rentScenario = { id: "example", label: "Guardado", type: "rent" as const, currency: "ARS" as const,
    basePeriod: "2024-04", baseAmount: "1100", cumulative: true, steps: [{ period: "2024-04", percent: "30" }] };
  const result = leaseProjection(lease, [], { ...setup, rentScenario });
  assert.deepEqual(result.map(row=>row.rent), ["1234.56", "1430.00", "1430.00", "1430.00"]);
  assert.equal(result[1]?.total, "1555.00");
  assert.equal(leaseProjection(lease, [], { ...setup, rentScenario: { ...rentScenario, currency: "USD" } })[1]?.rent, null);
  assert.equal(leaseProjection(lease, [], { ...setup, rentScenario: { ...rentScenario, archived: true } })[1]?.rent, null);
});
