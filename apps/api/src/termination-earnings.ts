import { parseAmount } from "./salary-analytics.ts";
import { reconciledVariablePairs, type TerminationSalarySettlement } from "./termination-calculator.ts";

type SourceEarning = {
  lineItemId: string;
  code: string;
  amount: string;
  currencyCode: string;
  isRecurring: boolean | null;
  sourceField: string | null;
  sourceDescription: string;
};

type SourceSettlement = Required<Pick<TerminationSalarySettlement,
  "settlementType" | "currencyCode" | "grossAmount" | "remunerativeAmount" | "nonRemunerativeAmount">> & {
  totalsBalance: boolean;
  deductionsMatchTotal: boolean;
  earnings: SourceEarning[];
};

const pairs = [
  ["HOLIDAY_PAY", "dia feriado", "desc. feriado pago"],
  ["INSURANCE_DAY_PAY", "dia del seguro", "desc. dia del seguro"],
] as const;

/** One active settlement at a time. Only normalized fields may cross into the calculator. */
export function normalizeTerminationEarnings(source: SourceSettlement) {
  const earnings = source.earnings.map(({ code, lineItemId, amount, isRecurring, sourceField }) =>
    ({ code, lineItemId, amount, isRecurring, sourceField }));
  if (source.settlementType !== "NORMAL" || source.currencyCode !== "ARS"
    || source.earnings.some(item => item.currencyCode !== source.currencyCode)) return earnings;

  // Some older runs retained both the five-digit item code and the units column.
  // Strip only that complete layout. Never interpret a trailing date or amount alone as units.
  const labels = new Map<string, number[]>();
  const units = new Map<string, string>();
  for (const [index, item] of source.earnings.entries()) {
    const description = item.sourceDescription.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().trim().replace(/\s+/g, " ");
    const legacy = /^\d{5} ([a-z. ]{3,50}) ([0-9]|[12][0-9]|3[01]),00$/.exec(description);
    const label = legacy?.[1] ?? description;
    if (legacy) units.set(label, legacy[2]!);
    const rows = labels.get(label) ?? [];
    rows.push(index);
    labels.set(label, rows);
  }
  function unique(label: string, code = "UNKNOWN") {
    const indices = labels.get(label);
    if (indices?.length !== 1) return;
    const row = earnings[indices[0]!]!;
    if (row.code === code && row.sourceField === "settlement.remunerativeAmount") return row;
  }
  const minimum = unique("cct sueldo minimo conformado", "BASIC_SALARY");
  if (minimum && parseAmount(minimum.amount, "amount")! > 0n) minimum.code = "MINIMUM_CONFORMED";
  for (const label of ["cct almuerzo", "cct incremento horario"]) {
    const item = unique(label);
    if (item && item.isRecurring === null && parseAmount(item.amount, "amount")! > 0n) {
      item.code = "ADDITIONAL";
      item.isRecurring = true;
    }
  }

  if (!source.totalsBalance || !source.deductionsMatchTotal) return earnings;
  for (const [code, paymentLabel, offsetLabel] of pairs) {
    const payment = unique(paymentLabel);
    const offset = unique(offsetLabel);
    if (units.get(paymentLabel) !== units.get(offsetLabel) || units.get(paymentLabel) === "0") continue;
    if (!payment || !offset || payment.isRecurring !== null || offset.isRecurring !== null
      || parseAmount(payment.amount, "amount")! <= 0n || parseAmount(offset.amount, "amount")! >= 0n) continue;
    payment.code = offset.code = code;
    if (!reconciledVariablePairs({ settlementType: source.settlementType, earnings,
      grossAmount: source.grossAmount, remunerativeAmount: source.remunerativeAmount,
      nonRemunerativeAmount: source.nonRemunerativeAmount }).has(code)) {
      payment.code = offset.code = "UNKNOWN";
    }
  }
  return earnings;
}
