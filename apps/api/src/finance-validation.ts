import {
  buenosAiresDate, cents, habitInstant, initialRecordLimit, isCardLine, isCreditCard,
  type FinanceChanges, type FinanceData, type FinanceRecords, type HabitEvent, type Movement,
} from "@salarivo/finance";
import { convertMoney } from "@salarivo/economic-data";

type Collection = keyof FinanceRecords;
type Row = FinanceRecords[Collection][number];
export type FinanceCommand = { requestId: string; revision: number; changes: FinanceChanges };
export type ChangedRecord = { collection: Collection; row: Row };

export class FinanceError extends Error {}

function check(ok: unknown, message = "Revisá los datos del registro financiero."): asserts ok {
  if (!ok) throw new FinanceError(message);
}

type Validator = (v: unknown) => boolean;
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const match = (pattern: RegExp): Validator => (v) => typeof v === "string" && pattern.test(v);
const oneOf = (...values: string[]): Validator => (v) => typeof v === "string" && values.includes(v);
const integer = (min: number, max: number): Validator => (v) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const list = (test: Validator, max: number): Validator => (v) => Array.isArray(v) && v.length <= max && v.every(test);
const optional = (test: Validator): Validator => (v) => v === undefined || test(v);
const nullable = (test: Validator): Validator => (v) => v === null || test(v);
const fields = (schema: Record<string, Validator>): Validator => (v) => isObject(v)
  && Object.keys(v).every((k) => Object.hasOwn(schema, k))
  && Object.entries(schema).every(([k, test]) => test(v[k]));
const uuid = match(/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
const money = match(/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/);
const signed = match(/^-?(0|[1-9]\d{0,15})(\.\d{1,2})?$/);
const positive: Validator = (v) => money(v) && cents(String(v)) > 0n;
const rate: Validator = (v) => match(/^(0|[1-9]\d{0,9})(\.\d{1,12})?$/)(v) && /[1-9]/.test(String(v));
const currency = oneOf("ARS", "USD");
const bool: Validator = (v) => typeof v === "boolean";
const flag = optional(bool);
const period = match(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
const date: Validator = (v) => typeof v === "string" && /^[1-9]\d{3}-\d\d-\d\d$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const at: Validator = (v) => typeof v === "string" && date(v.slice(0, 10))
  && /^\d{4}-\d\d-\d\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d{3}Z$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const text = (limit: number): Validator => (v) => typeof v === "string" && v.trim().length > 0
  && v.length <= limit && v.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v);
const label = text(160);
const detail = optional(label);
const notes = optional(text(500));
const meta = { id: uuid, createdAt: optional(at), updatedAt: optional(at) };
const ref = optional(uuid);
// Check only submitted text. A legacy note must not block unrelated operations on the book.
const walletText = (test: Validator): Validator => v => {
  if (typeof v !== "string" || !test(v)) return false;
  const normalized = v.normalize("NFKC");
  check(!/\p{Nd}{12}/u.test(normalized.replace(/[\s\p{P}\p{S}\p{Cf}]/gu, ""))
    && !/\b(?:cvv2?|cvc2?|pin|clave|contraseña|password|c[oó]digo de seguridad)\s*(?:[:=]\s*\S|-?\s*\p{Nd}{3})/iu.test(normalized),
    "Usá un alias sin números bancarios completos, claves ni códigos de seguridad.");
  return true;
};
const walletLabel = walletText(label);
const walletDetail = optional(walletLabel);
const catalogKey = optional(walletText(match(/^[a-z][a-z0-9-]{0,63}$/)));
const color = optional(match(/^#[a-fA-F0-9]{6}$/));
const walletItem = {
  ...meta, label: walletLabel, bank: walletDetail, institutionId: catalogKey, last4: optional(match(/^\d{4}$/)),
  favorite: flag, hidden: flag, order: optional(integer(0, 2147483647)), archived: flag,
  appearance: optional(fields({ primary: color, secondary: color, style: catalogKey, icon: catalogKey, logo: catalogKey })),
};
const sourceId = match(/^[a-f0-9]{64}$/);
const sourceRow = match(/^[a-zA-Z0-9_-]{1,32}$/);
const habitAmount = match(/^-?(0|[1-9]\d{0,15})(\.\d{1,8})?$/);
const habitLimit = fields({
  metric: oneOf("allocated", "deposits", "loss", "count"), window: oneOf("day", "week", "month", "period"),
  value: money, alerts: list(v => typeof v === "number" && [50, 80, 100, 101].includes(v), 4),
});
const leaseIndex = oneOf("ipc","icl","fixed","percent","manual","other");
const leasePercent = match(/^-?\d{1,6}(?:\.\d{1,6})?$/);
const rounding = optional(oneOf("cent","peso","up","down"));
const frequency = optional(integer(1,120));
const reference = optional(v => date(v) || period(v));
const leaseSchema = fields({
  ...meta, label, currency, currentAmount: positive, basePeriod: period, estimated: bool, primary: flag,
  status: oneOf("active","future","ended","renewed","terminated","archived"), start: optional(date), end: optional(date),
  duration: optional(integer(1,600)), initialAmount: optional(positive), dueDay: optional(integer(1,31)),
  address: detail, city: detail, province: detail, country: detail, property: detail, agency: detail, landlord: detail,
  contact: detail, guarantees: notes, administration: optional(money), commission: optional(money), penalties: notes,
  notes, evidence: notes, index: leaseIndex, frequency, customIndex: detail, rate: optional(leasePercent), increment: optional(money),
  nextUpdate: optional(date), referenceFrom: reference, referenceTo: reference, rounding, conditions: notes,
  updates: optional(list(fields({
    date, previous: positive, amount: positive, index: leaseIndex, from: reference, to: reference,
    startValue: optional(rate), endValue: optional(rate), estimated: bool, source: detail, queriedAt: optional(at),
    monthly: optional(list(fields({period,rate:leasePercent,estimated:flag}),120)), percent: optional(leasePercent),
    notes, movementId: ref, rounding,
  }), 600)),
  alternatives: optional(list(fields({
    id: uuid, label, rent: positive, fees: optional(money), services: optional(money), transport: optional(money),
    other: optional(money), deposit: optional(money), commission: optional(money), guarantee: optional(money),
    moving: optional(money), initial: optional(money), equipment: optional(money), frequency, index: optional(leaseIndex),
    rate: optional(leasePercent), months: optional(integer(1,600)),
  }), 50)),
  deposit: optional(fields({amount:money,currency,date:optional(date),terms:notes,adjustment:notes,expected:optional(money),
    returned:optional(money),deductions:optional(money),due:optional(date),status:optional(oneOf("held","claim","partial","returned","deducted"))})),
  income: optional(fields({mode:oneOf("salary","receipt","three","six","usual","month","family","manual","future"),
    amount:optional(positive),period:optional(period),extra:flag,target:optional(positive),scenarioId:ref})),
  reserve: optional(fields({accountId:uuid,scope:oneOf("rent","fees","total","fixed","last","estimate"),
    amount:optional(positive),margin:optional(money)})),
  reminders: optional(list(fields({event:oneOf("rent","fees","service","update","index","invoice","renewal","end","deposit"),
    days:integer(0,365)}),9)),
});
const housing = optional(fields({
  leaseId:uuid,part:oneOf("rent","fee","service","other"),joint:bool,settledExternally:flag,include:flag,frequency,statementKey:optional(sourceId),
  provider:detail,billedFrom:optional(date),billedTo:optional(date),units:optional(match(/^\d{1,12}(?:\.\d{1,6})?$/)),
  unit:detail,fixed:optional(money),variable:optional(money),taxes:optional(money),adjustment:detail,referencePeriod:optional(period),
}));
const schemas: Record<Collection, Validator> = {
  relations: fields({
    ...meta, recordId: uuid, relatedId: ref, kind: oneOf("route", "refund", "duplicate", "correction", "review"),
    status: oneOf("confirmed", "deferred", "rejected", "removed"),
  }),
  leases: leaseSchema,
  habits: fields({
    ...meta, label, kind: oneOf("general", "gaming"), currency, categoryIds: optional(list(uuid, 100)),
    archived: flag, limits: optional(list(habitLimit, 16)), pauseUntil: optional(date), noDeposits: flag, repeatWarning: flag,
    references: optional(fields({
      income: optional(positive), housing: optional(positive), rent: optional(positive),
      loan: optional(positive), goal: optional(positive), asOf: date,
    })),
  }),
  habitEvents: fields({
    ...meta, habitId: uuid, kind: oneOf("allocated", "wallet", "deposit", "withdrawal", "opening", "closing",
      "fee", "conversion", "bonus", "adjustment", "manualLoss", "kept", "settlement"),
    date, time: optional(match(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)), unit: oneOf("ARS", "USD", "USDT"),
    value: habitAmount, rate: optional(rate), rateSource: detail, accountId: ref, wallet: detail, platform: detail,
    voucher: detail, notes, group: detail, movementId: ref, transferId: ref, parentId: ref,
    confirmed: bool, excluded: flag, cancelled: flag, impact: oneOf("pending", "reflected", "debit", "held", "linked", "none"),
    sourceKey: optional(match(/^[a-zA-Z0-9_-]{1,96}$/)), lossFrom: optional(date),
    settlement: optional(fields({
      from: date, to: date, opening: money, deposits: money, withdrawals: money, closing: money,
      fees: optional(money), bonuses: optional(money), adjustments: optional(signed),
    })),
  }),
  accounts: fields({
    ...walletItem, currency, alias: walletDetail, product: walletDetail, notes: optional(walletText(text(500))), excluded: flag,
    type: optional(oneOf("bank", "wallet", "cash", "investment", "other")),
    investment: optional(fields({
      capital: optional(money), maturity: optional(date), withdrawable: optional(money),
      liquidity: optional(oneOf("immediate", "delayed", "locked", "excluded")),
    })),
  }),
  balances: fields({
    ...meta, accountId: uuid, at, amount: signed, difference: optional(signed), movementId: ref, paymentId: ref,
    treatment: optional(oneOf("correction", "review", "expense", "income", "linked")),
  }),
  cards: fields({
    ...walletItem, holder: walletDetail, additional: optional(list(walletLabel, 20)), additionalOf: ref,
    kind: optional(oneOf("credit", "debit", "prepaid")), virtual: flag, status: optional(oneOf("active", "paused", "expired")),
    network: catalogKey, customNetwork: walletDetail, tier: walletDetail, accountId: ref,
    currencies: optional(list(currency, 2)), close: optional(date), due: optional(date),
    limit: optional(money), available: optional(money), limitCurrency: optional(currency), sharedLimit: flag,
  }),
  categories: fields({ ...meta, label, parentId: ref, archived: flag }),
  rules: fields({ ...meta, pattern: label, categoryId: uuid, archived: flag }),
  budgets: fields({ ...meta, label, period, currency, amount: positive, cardId: ref, categoryId: ref, archived: flag, excluded: flag }),
  loans: fields({
    ...meta, label: walletLabel, currency, bank: walletDetail, institutionId: catalogKey, principal: positive, type: oneOf("fixed","variable","uva"),
    total: integer(1, 600), paid: integer(0, 600), lastPaid: optional(positive), debt: optional(money),
    referenceDate: optional(date), notes, archived: flag, interest: optional(money),
    payoffStatus: optional(oneOf("planned","requested","quoted","discarded")),
  }),
  payments: fields({
    ...meta, movementId: uuid, accountId: uuid, amount: positive, at, reflected: flag, reversed: flag,
    groupId: ref, rent: flag, debit: optional(positive), method: detail, instrumentId: ref,
  }),
  transfers: fields({
    ...meta, fromId: uuid, toId: uuid, amount: positive, received: positive, at, reversed: flag,
    fee: optional(money), rate: optional(rate), capital: optional(money), reference: optional(walletText(text(100))),
  }),
  rates: fields({ ...meta, label, buy: rate, sell: rate, at, source: label }),
  settings: fields({
    ...meta, mode: oneOf("calendar", "payday"), businessDays: integer(1, 15), holidays: list(date, 366),
    workdays: list(date, 366), paydays: list(date, 240), carry: bool, basePeriod: optional(period),
    accountView: optional(oneOf("cards", "compact")), hideLast4: flag, expenseAccountId: ref, incomeAccountId: ref,
  }),
  scenarios: fields({
    ...meta, type: oneOf("salary", "rent"), label, currency, basePeriod: period, baseAmount: nullable(positive),
    cumulative: bool, archived: flag, notes, frequency: optional(integer(1, 120)),
    steps: list(fields({ period, percent: match(/^(?:-?[0-9]{1,2}|[0-9]{3,5})(?:\.\d{1,12})?$/),
      source: detail, date: optional(date) }), 100),
  }),
  movements: fields({
    ...meta, housing, label, currency, period, amount: nullable(money), reference: optional(positive),
    kind: oneOf("income","expense","purchase","refund","statement","installment","loan","payoff","adjustment","control"),
    certainty: oneOf("estimated","unknown","confirmed"), date: optional(date), due: optional(date), dueMonth: optional(period),
    close: optional(date), excluded: flag, cancelled: flag, unbilled: flag, categoryId: ref, cardId: ref, loanId: ref,
    installment: optional(integer(1,600)), total: optional(integer(1,600)), planId: ref, budgetId: ref, outsideBudget: flag,
    splits: optional(list(fields({ categoryId: uuid, amount: positive }), 30)), merchant: detail, notes,
    holder: walletDetail, method: detail, group: detail, documentId: ref, paymentId: ref,
    source: optional(oneOf("manual","xlsx","pdf","receipt","projection","initial")), sourceId: optional(sourceId),
    sourceRow: optional(sourceRow), evidence: optional(list(fields({ source: oneOf("xlsx", "pdf"), sourceId, sourceRow }), 8)),
    reconciled: flag, observed: optional(money), billed: optional(money), originalAmount: optional(positive),
    referenceDate: optional(date), recurring: flag, accountId: ref,
    incomeType: optional(oneOf("salary", "freelance", "third_party", "sale", "yield", "interest", "loan", "other")),
    tags: optional(list(text(40), 10)), voucher: detail,
    habitId: ref, avoidable: flag, personalUse: optional(oneOf("essential", "commitment", "entertainment", "optional", "avoid", "watch")),
    reserved: optional(positive), reserveAccountId: ref, reservationOnly: flag, released: flag,
  }),
};

export const collectionCount = Object.keys(schemas).length;

export function parseCommand(value: unknown): FinanceCommand {
  check(isObject(value) && Object.keys(value).length === 3 && uuid(value.requestId)
    && integer(0, 2147483646)(value.revision) && isObject(value.changes));
  let size = 0;
  const limit = value.revision === 0 ? initialRecordLimit : 300;
  for (const [key, rows] of Object.entries(value.changes)) {
    check(Object.hasOwn(schemas, key) && Array.isArray(rows));
    size += rows.length;
    check(size <= limit, "Guardá hasta " + limit + " registros por vez.");
    for (const row of rows) check(schemas[key as Collection](row));
  }
  check(size > 0);
  return value as FinanceCommand;
}

function unique(keys: Set<string>, key: string, message: string) {
  check(!keys.has(key), message);
  keys.add(key);
}

function validateHabits(data: FinanceData, now: string, newImpacts: Set<string>) {
  if (!data.habits.length && !data.habitEvents.length && !data.movements.some(m => m.habitId)) return;
  const today = buenosAiresDate(now);
  const habits = new Map(data.habits.map(h => [h.id, h]));
  const events = new Map(data.habitEvents.map(e => [e.id, e]));
  const accounts = new Map(data.accounts.map(a => [a.id, a]));
  const movements = new Map(data.movements.map(m => [m.id, m]));
  const transfers = new Map(data.transfers.map(t => [t.id, t]));
  const categories = new Set(data.categories.map(c => c.id));
  const keys = new Set<string>();
  const results = new Map<string, { from: string; to: string }[]>();
  const cuts = new Map<string, number>();
  for (const b of data.balances) cuts.set(b.accountId, Math.max(cuts.get(b.accountId) ?? -Infinity, Date.parse(b.at)));
  const invalid = "El registro asociado no está disponible en tus finanzas.";
  for (const habit of data.habits) {
    check(!habit.references || habit.references.asOf <= today, "Revisá la fecha de las referencias.");
    for (const id of habit.categoryIds ?? []) {
      check(categories.has(id), invalid);
      unique(keys, "category:" + habit.id + id, "La categoría ya está seleccionada.");
    }
    for (const limit of habit.limits ?? []) {
      unique(keys, [habit.id, limit.metric, limit.window].join(":"), "Ya hay un límite para esa métrica y período.");
      check(limit.metric !== "count" || !limit.value.includes("."), "La cantidad debe ser entera.");
      check(new Set(limit.alerts).size === limit.alerts.length, "No repitas los umbrales de aviso.");
    }
  }
  for (const m of data.movements) {
    check(!m.habitId || habits.get(m.habitId)?.currency === m.currency, invalid);
  }
  for (const e of data.habitEvents) {
    const habit = habits.get(e.habitId);
    const account = e.accountId ? accounts.get(e.accountId) : undefined;
    check(habit && (!e.accountId || account), invalid);
    const instant = habitInstant(e);
    check(e.date <= today && (instant === null || instant <= Date.parse(now)), "La operación no puede tener fecha futura.");
    check(e.unit === "USDT" || signed(e.value), "Usá hasta dos decimales en pesos o dólares.");
    check(!e.value.startsWith("-") || e.kind === "adjustment", "Revisá el signo del importe.");
    check(/[1-9]/.test(e.value) || ["opening", "closing", "deposit", "withdrawal", "settlement"].includes(e.kind),
      "El importe debe ser mayor que cero.");
    check(Boolean(e.rate) === Boolean(e.rateSource) && (!e.rate || e.unit !== habit.currency),
      "Para convertir el importe indicá la cotización y su fuente.");
    check(!e.lossFrom || (e.kind === "manualLoss" && e.lossFrom <= e.date), "Revisá el período de la pérdida.");
    if (e.sourceKey) unique(keys, "import:" + e.sourceKey, "Esta operación ya se importó.");
    const settlement = e.settlement;
    check(e.kind === "settlement" ? settlement && settlement.to === e.date && settlement.from <= settlement.to
      && habit.currency === e.unit && !cents(e.value) : !settlement, "Revisá el período, la moneda y los datos de conciliación.");
    if (!e.cancelled && !e.excluded && e.confirmed && (settlement || e.kind === "manualLoss")) {
      const spans = results.get(habit.id) ?? [];
      spans.push({ from: settlement?.from ?? e.lossFrom ?? e.date, to: e.date });
      results.set(habit.id, spans);
    }
    if (e.parentId) {
      const parent = events.get(e.parentId);
      check(parent && parent !== e && !parent.parentId && parent.habitId === e.habitId && (e.cancelled || !parent.cancelled)
        && (parent.kind === "allocated" || parent.kind === "wallet"), "Vinculá la etapa al destino original del mismo seguimiento.");
    }
    const linked = e.impact === "linked" || (e.impact === "held" && !!e.transferId);
    check(!(e.movementId && e.transferId) && linked === Boolean(e.movementId || e.transferId),
      "Elegí un solo vínculo y revisá su impacto sobre el saldo.");
    if (e.movementId) {
      const m = movements.get(e.movementId);
      check(m, invalid);
      check(e.cancelled || (!m.cancelled && m.amount && e.unit === m.currency && cents(e.value) === cents(m.amount)
        && ["expense", "purchase", "adjustment", "installment"].includes(m.kind)),
        "Revisá en Hábitos el vínculo con el gasto antes de anularlo o cambiar su importe.");
      if (!e.cancelled) unique(keys, "movement:" + m.id, "El movimiento ya está vinculado.");
    }
    if (e.transferId) {
      const transfer = transfers.get(e.transferId);
      check(transfer, invalid);
      if (!e.cancelled) {
        const held = e.impact === "held";
        const accountId = held ? transfer.toId : transfer.fromId;
        check(!transfer.reversed && (!e.accountId || e.accountId === accountId) && accounts.get(accountId)?.currency === e.unit
          && cents(e.value) === cents(held ? transfer.received : transfer.amount),
          "Revisá en Hábitos el vínculo con la transferencia, su importe, cuenta y moneda.");
        unique(keys, "transfer:" + transfer.id, "La transferencia ya está vinculada.");
      }
    }
    if (!e.cancelled && (e.impact === "held" || e.impact === "debit")) {
      check(account && account.currency === e.unit && e.confirmed && !e.parentId
        && (e.kind === "wallet" || e.kind === "allocated") && cuts.has(account.id),
        "Elegí una cuenta con saldo y confirmá la operación en su moneda.");
      if (newImpacts.has(e.id)) {
        check(!account.archived, "Reactivá la cuenta antes de usarla.");
        if (e.impact === "held") check(!account.excluded && account.type !== "investment",
          "Elegí una cuenta de uso cotidiano para separar el dinero.");
        else check(instant !== null && instant > cuts.get(account.id)!,
          "Para debitar, indicá una hora posterior al último saldo. Si ya se reflejó, marcá esa opción.");
      }
    }
  }
  for (const spans of results.values()) {
    spans.sort((a, b) => a.from.localeCompare(b.from));
    for (let i = 1; i < spans.length; i++) check(spans[i - 1]!.to < spans[i]!.from,
      "Ya hay un resultado confirmado en ese período. Revisalo antes de reemplazarlo.");
  }
}

function validateGraph(data: FinanceData, priorMovements: Map<string, Movement>, newPayments: Set<string>) {
  const index = <T extends { id: string }>(list: T[]) => new Map(list.map(row => [row.id, row]));
  const accounts = index(data.accounts), movements = index(data.movements), categories = index(data.categories);
  const loans = index(data.loans), budgets = index(data.budgets);
  const payments = index(data.payments);
  const keys = new Set<string>();
  const plans = new Map<string, Movement>();
  const payoffs = new Map<string, Movement>();
  const invalid = "El registro asociado no está disponible en tus finanzas.";
  check(data.settings.length <= 1);
  // UUIDs are unique across collections within this book. Never resolve an
  // endpoint against another tenant, a payment, or a relation itself.
  if (data.relations.length) {
    const operations = new Set([...movements.keys(), ...data.transfers.map(t => t.id), ...data.habitEvents.map(e => e.id)]);
    for (const r of data.relations) {
      check(operations.has(r.recordId), invalid);
      if (r.kind === "review") {
        check(!r.relatedId && (r.status === "deferred" || r.status === "removed"), invalid);
        unique(keys, "review:" + r.recordId, "La operación ya tiene una marca de revisión.");
      } else {
        check(r.relatedId && r.recordId !== r.relatedId && operations.has(r.relatedId), invalid);
        unique(keys, "relation:" + [r.recordId, r.relatedId].sort().join(":"), "Ya existe una decisión sobre este vínculo.");
      }
    }
  }
  const leases = index(data.leases);
  check(data.leases.filter(l=>l.primary).length<=1, "Elegí una sola vivienda principal.");
  for (const l of data.leases) {
    check(!l.start || !l.end || l.start <= l.end,"Revisá la vigencia del contrato.");
    if (l.income?.scenarioId) check(data.scenarios.some(s=>s.type==="salary" && s.id===l.income!.scenarioId && s.currency===l.currency),invalid);
    if (l.reserve) {
      check(accounts.get(l.reserve.accountId)?.currency === l.currency,invalid);
      check(l.reserve.scope!=="fixed" || l.reserve.amount,"Indicá cuánto querés reservar.");
    }
    for (const update of l.updates ?? []) {
      if (update.movementId) check(movements.get(update.movementId)?.housing?.leaseId===l.id,invalid);
      unique(keys,"update:"+l.id+":"+update.date,"Ya hay un ajuste con esa fecha.");
    }
  }
  for (const m of data.movements) {
    const h = m.housing;
    if (!h) continue;
    check(leases.get(h.leaseId)?.currency===m.currency && m.kind==="expense" && !m.cardId && !m.loanId,invalid);
    check(!h.billedFrom || !h.billedTo || h.billedFrom<=h.billedTo,"Revisá el período facturado.");
    if (h.settledExternally) {
      check(h.part === "service" && !h.joint && !m.cancelled && m.certainty === "confirmed" && positive(m.amount),
        "Solo podés marcar como pagado al proveedor un servicio independiente con importe confirmado.");
      check(!m.reservationOnly && (!m.reserved || m.released),
        "Liberá la reserva antes de marcar el servicio como pagado al proveedor.");
    }
    if (!m.cancelled && h.part==="rent") unique(keys,"lease:"+h.leaseId+":"+m.period,"Ese mes ya tiene un alquiler vinculado.");
  }
  for (const account of data.accounts) {
    check(!account.investment || account.type === "investment", "Revisá el tipo de cuenta.");
    check(account.investment?.liquidity !== "locked" || account.investment.maturity, "Indicá el vencimiento de la inversión.");
  }
  for (const settings of data.settings) {
    check(new Set(settings.paydays.map(d => d.slice(0, 7))).size === settings.paydays.length
      && !settings.workdays.some(d => settings.holidays.includes(d)), "Revisá las excepciones del calendario.");
    check((!settings.expenseAccountId || accounts.has(settings.expenseAccountId))
      && (!settings.incomeAccountId || accounts.has(settings.incomeAccountId)), invalid);
  }
  const statementCards = new Set(data.cards.filter(isCreditCard).map(card => card.id));
  for (const card of data.cards) {
    const account = card.accountId ? accounts.get(card.accountId) : undefined;
    check(!card.accountId || account, invalid);
    check(!card.currencies || (card.currencies.length && new Set(card.currencies).size === card.currencies.length),
      "Elegí cada moneda una sola vez.");
    if (card.additionalOf) {
      check((card.kind ?? "credit") === "credit" && statementCards.has(card.additionalOf)
        && !card.accountId && !card.additional?.length, "Vinculá la adicional a una tarjeta de crédito titular.");
    } else if (!isCreditCard(card)) {
      check(account && account.type !== "investment" && (!card.currencies || card.currencies.includes(account.currency)),
        "Vinculá la tarjeta de débito o prepaga a una cuenta de la moneda correspondiente.");
      check(!card.sharedLimit && !card.additional?.length, "Revisá el tipo de tarjeta.");
    }
    if (!isCreditCard(card)) {
      check(!card.close && !card.due && !card.limitCurrency && card.limit === undefined && card.available === undefined,
        "Los datos del resumen y del crédito corresponden a la tarjeta titular.");
      continue;
    }
    check(!card.close || !card.due || card.close <= card.due, "Revisá las fechas de cierre y vencimiento.");
    check((card.limit === undefined && card.available === undefined) || card.limitCurrency, "Indicá la moneda del crédito.");
    check(!card.limitCurrency || !card.currencies || card.currencies.includes(card.limitCurrency),
      "La moneda del crédito debe estar entre las monedas de la tarjeta.");
  }
  for (const c of data.categories) if (c.parentId) {
    const parent = categories.get(c.parentId);
    check(parent && parent !== c && !parent.parentId, "La categoría superior debe ser una categoría principal.");
  }
  for (const rule of data.rules) check(categories.has(rule.categoryId), invalid);
  for (const b of data.budgets) {
    check((!b.cardId || statementCards.has(b.cardId)) && (!b.categoryId || categories.has(b.categoryId)), invalid);
    if (!b.archived) unique(keys, ["budget",b.currency,b.period,b.cardId,b.categoryId].join(":"),
      "Ya existe un presupuesto para ese período y alcance.");
  }
  for (const loan of data.loans) check(loan.paid <= loan.total);
  for (const b of data.balances) {
    check(accounts.has(b.accountId), invalid);
    unique(keys, "balance:" + b.accountId + ":" + b.at, "Ya hay un saldo registrado para ese instante. Revisá la hora de corte.");
    check(!b.treatment || b.difference, "Revisá la diferencia del saldo.");
    if (b.treatment === "expense" || b.treatment === "income" || b.treatment === "linked") {
      const movement = b.movementId && movements.get(b.movementId);
      const payment = b.paymentId && payments.get(b.paymentId);
      check(movement && payment && payment.movementId === movement.id && payment.accountId === b.accountId
        && payment.reflected && !payment.reversed && !payment.debit && payment.at <= b.at && b.difference, invalid);
      const sign = movement.kind === "income" || movement.kind === "refund" ? 1n : -1n;
      check((b.treatment === "linked" || b.treatment === movement.kind)
        && cents(b.difference) === sign * cents(payment.amount), "El pago debe corresponder a la diferencia del saldo.");
      unique(keys, "adjustment:" + payment.id, "Ese pago ya está asociado a un ajuste de saldo.");
    } else check(!b.movementId && !b.paymentId, invalid);
  }
  for (const t of data.transfers) {
    const from = accounts.get(t.fromId), to = accounts.get(t.toId);
    check(from && to && from !== to, invalid);
    check(from.currency !== to.currency || cents(t.amount) === cents(t.received), "La transferencia debe conservar el importe.");
    check(!t.capital || from.type === "investment", "El capital retirado corresponde a una inversión.");
    if (t.rate) {
      check(from.currency !== to.currency, "La cotización solo corresponde a transferencias entre monedas distintas.");
      const converted = convertMoney({
        amount: t.amount, fromCurrencyCode: from.currency, toCurrencyCode: to.currency,
        rate: { value: t.rate, baseCurrencyCode: "USD", quoteCurrencyCode: "ARS" },
      }, "aggregate");
      check(converted && cents(t.received) === cents(converted), "Revisá el importe recibido y la cotización.");
    }
  }
  for (const m of data.movements) {
    check((m.amount === null) === (m.certainty === "unknown"), "Usá importe desconocido cuando falte el valor.");
    check(!m.amount || cents(m.amount) > 0n || ["control","statement"].includes(m.kind), "El importe debe ser mayor que cero.");
    check(!m.categoryId || categories.has(m.categoryId), invalid);
    check(!m.cardId || statementCards.has(m.cardId), "Vinculá el movimiento a una tarjeta de crédito titular.");
    check(!m.loanId || loans.get(m.loanId)?.currency === m.currency, invalid);
    check(!m.documentId || m.kind === "income", invalid);
    check(!m.accountId || accounts.get(m.accountId)?.currency === m.currency, invalid);
    check(!m.incomeType || m.kind === "income", invalid);
    check(!m.reserveAccountId || (m.reserved && accounts.get(m.reserveAccountId)?.currency === m.currency), invalid);
    check(!m.reservationOnly || (m.kind === "expense" && m.reserved && m.amount), "Revisá el importe de la reserva.");
    check(!m.released || m.reserved, invalid);
    check(!m.reserved || ["expense", "statement", "loan", "payoff", "purchase", "installment"].includes(m.kind),
      "Solo podés reservar dinero para un pago.");
    if (m.paymentId) {
      const payment = payments.get(m.paymentId);
      const statement = payment && movements.get(payment.movementId);
      check(m.kind === "control" && m.method === "payment" && m.reconciled && m.excluded && !m.cancelled
        && m.amount && m.certainty === "confirmed" && payment && !payment.reversed && cents(m.amount) === cents(payment.amount)
        && statement?.kind === "statement" && statement.cardId === m.cardId && statement.currency === m.currency,
        "Vinculá un pago vigente de la misma tarjeta, moneda e importe.");
      unique(keys, "payment:" + m.paymentId, "Ese pago ya se concilió con otro control.");
    }
    check(!m.unbilled || isCardLine(m), "Solo los consumos y ajustes de tarjeta pueden quedar pendientes de liquidación.");
    check(!["statement","purchase","adjustment","installment"].includes(m.kind) || m.cardId, invalid);
    check((m.kind === "loan" || m.kind === "payoff") === !!m.loanId, invalid);
    if (m.splits?.length) {
      check(!m.categoryId && m.splits.length >= 2 && m.splits.every(part => categories.has(part.categoryId)) && m.amount
        && new Set(m.splits.map(part => part.categoryId)).size === m.splits.length
        && m.splits.reduce((a,p) => a + cents(p.amount), 0n) === cents(m.amount), "La distribución debe coincidir con el importe.");
    }
    if (m.budgetId) {
      const b = budgets.get(m.budgetId);
      check(b && b.currency === m.currency && b.period === m.period && (!b.cardId || b.cardId === m.cardId)
        && (!b.categoryId || b.categoryId === m.categoryId) && !m.outsideBudget
        && ["expense","purchase","refund","adjustment","installment"].includes(m.kind), "El presupuesto no corresponde a ese movimiento.");
    }
    const imported = m.source === "xlsx" || m.source === "pdf";
    check(imported === !!m.sourceId && imported === !!m.sourceRow);
    const evidence = [...(m.evidence ?? [])];
    if (m.sourceId && m.sourceRow && imported) evidence.push({ source: m.source as "pdf"|"xlsx", sourceId: m.sourceId, sourceRow: m.sourceRow });
    for (const e of evidence) unique(keys, e.sourceId + ":" + e.sourceRow, "La fila ya está asociada a otro movimiento.");
    if (m.cancelled) continue;
    if (m.documentId) unique(keys, "document:" + m.documentId, "Este recibo ya está vinculado.");
    if (m.kind === "statement") unique(keys, ["statement",m.period,m.cardId,m.currency].join(":"), "Ese resumen ya existe.");
    if (m.kind === "payoff" && m.loanId) {
      unique(keys, "payoff:" + m.loanId, "Ya existe una cancelación para el préstamo.");
      payoffs.set(m.loanId, m);
      const loan = loans.get(m.loanId)!;
      check(!loan.payoffStatus || (loan.payoffStatus === "discarded") === Boolean(m.excluded),
        "Revisá la decisión de cancelación y su inclusión en la proyección.");
    }
    if (m.kind === "installment") {
      check(m.installment && m.total && m.installment <= m.total && m.total <= 240, "Revisá el número de cuota.");
      if (m.planId) {
        unique(keys, "plan:" + m.planId + ":" + m.installment, "Esta cuota ya fue registrada.");
        const plan = plans.get(m.planId);
        check(!plan || (plan.currency === m.currency && plan.cardId === m.cardId && plan.total === m.total),
          "La tarjeta, la moneda y el total de cuotas deben coincidir en la misma compra.");
        plans.set(m.planId, m);
      }
    }
    if (m.kind === "loan" && m.loanId) {
      const loan = loans.get(m.loanId)!;
      check(m.installment && m.installment <= loan.total && m.installment > loan.paid
        && (!m.total || m.total === loan.total), "La cuota no corresponde al tramo pendiente.");
      unique(keys, "loan:" + m.loanId + ":" + m.installment, "Esta cuota ya fue registrada.");
    }
  }
  const paid = new Map<string, bigint>();
  const hasCut = new Set(data.balances.map(b => b.accountId));
  const settlementDates = new Map<string, string>();
  // A joint rent payment has one source and one lifecycle, even after a label changes.
  const groupedPayments = new Map<string, FinanceData["payments"][number]>();
  const instruments = index(data.cards);
  for (const p of data.payments) {
    const m = movements.get(p.movementId), a = accounts.get(p.accountId);
    check(m && a, invalid);
    if (p.instrumentId) {
      const card = instruments.get(p.instrumentId);
      check(card, invalid);
      if (!p.reversed || newPayments.has(p.id)) {
        check((card.kind === "debit" || card.kind === "prepaid") && card.accountId === p.accountId,
          "La tarjeta de débito o prepaga debe corresponder a la cuenta del pago.");
        if (newPayments.has(p.id) && !p.reversed) check(!card.archived && (!card.status || card.status === "active"),
          "Elegí una tarjeta activa para el pago.");
      }
    }
    if (p.rent) check(p.groupId && m.kind === "expense" && !m.cardId && !p.debit, invalid);
    if (p.groupId) {
      const first = groupedPayments.get(p.groupId);
      if (!first) groupedPayments.set(p.groupId, p);
      else if (p.rent || first.rent) {
        check(p.rent && first.rent && first.accountId === p.accountId && first.at === p.at &&
          !!first.reflected === !!p.reflected && first.method === p.method && first.instrumentId === p.instrumentId &&
          !!first.reversed === !!p.reversed,
          "El pago del alquiler debe corregirse o revertirse completo.");
      }
    }
    if (p.reversed) continue;
    check(!m.housing?.settledExternally, "El servicio ya figura pagado al proveedor. Revisá el concepto antes de registrar un pago.");
    check(!m.cancelled && (["income","expense","loan","statement","payoff"].includes(m.kind)
      || (m.kind === "refund" && !m.cardId)) && m.amount, "Confirmá el importe del compromiso antes de registrar un pago.");
    if (newPayments.has(p.id)) {
      check(!a.archived && (!m.loanId || !loans.get(m.loanId)?.archived),
        "Reactivá la cuenta o el préstamo antes de registrar el pago.");
    } else {
      const prior = priorMovements.get(m.id);
      check(!prior || (prior.currency === m.currency && prior.kind === m.kind && prior.loanId === m.loanId
        && prior.cardId === m.cardId && prior.installment === m.installment),
        "Revertí los pagos antes de cambiar el tipo, moneda, tarjeta o préstamo.");
    }
    if (m.kind === "payoff" && m.loanId) {
      check(!m.excluded, "Revertí los pagos antes de descartar la cancelación.");
      if (p.at > (settlementDates.get(m.loanId) ?? "")) settlementDates.set(m.loanId, p.at);
    }
    check(!p.reflected || hasCut.has(a.id), "Registrá primero el saldo que incluye el pago.");
    check(m.currency === a.currency ? !p.debit
      : (m.kind === "statement" && m.currency === "USD" && a.currency === "ARS" && p.debit),
      "Revisá la moneda de la cuenta y el importe debitado.");
    const total = (paid.get(m.id) ?? 0n) + cents(p.amount);
    check(total <= cents(m.amount), "Los pagos superan el importe. Corregí o revertí el pago primero.");
    check(m.certainty === "confirmed" || (m.certainty === "estimated" && !["income", "refund"].includes(m.kind)
      && total < cents(m.amount)), "Confirmá el importe definitivo antes de completar el pago.");
    paid.set(m.id, total);
  }
  for (const p of data.payments) {
    if (p.reversed) continue;
    const m = movements.get(p.movementId)!;
    if (m.kind !== "loan" || !m.loanId) continue;
    const payoff = payoffs.get(m.loanId);
    if (payoff?.amount && paid.get(payoff.id) === cents(payoff.amount)) {
      check(p.at < settlementDates.get(m.loanId)!, "No se pueden pagar cuotas después de cancelar el préstamo.");
    }
  }
}

export function applyChanges(data: FinanceData, changes: FinanceChanges, now: string): ChangedRecord[] {
  const current = new Map<string, { collection: Collection; pos: number }>();
  const seen = new Set<string>();
  const changed: ChangedRecord[] = [];
  const priorMovements = new Map<string, Movement>();
  const newPayments = new Set<string>();
  const newImpacts = new Set<string>();
  const reversals = new Set<string>();
  const detached = new Map<string, FinanceData["balances"][number]>();
  for (const collection of Object.keys(schemas) as Collection[]) {
    data[collection].forEach((row, pos) => current.set(row.id, { collection, pos }));
  }
  for (const collection of Object.keys(changes) as Collection[]) {
    const list: Row[] = data[collection];
    for (const input of changes[collection]!) {
      unique(seen, input.id, "Un registro aparece más de una vez en la operación.");
      const entry = current.get(input.id);
      check(!entry || entry.collection === collection);
      const old = entry && list[entry.pos];
      const row = { ...input, createdAt: old?.createdAt ?? now, updatedAt: now };
      if (collection === "payments" && !old) newPayments.add(row.id);
      if (old && collection === "relations") {
        check("recordId" in row && "recordId" in old && old.recordId === row.recordId && old.relatedId === row.relatedId,
          "Quitá la relación anterior antes de vincular otra operación.");
      }
      if ("at" in row) check(row.at <= now, "La operación efectiva no puede tener una fecha futura.");
      if (old && collection === "balances") {
        const before = old as FinanceData["balances"][number], after = row as typeof before;
        check(before.accountId === after.accountId && before.at === after.at
          && before.amount === after.amount && before.difference === after.difference,
          "Actualizá el saldo con un nuevo corte.");
        if (before.paymentId && before.paymentId !== after.paymentId) detached.set(before.paymentId, before);
      }
      if (old && (collection === "payments" || collection === "transfers")) {
        const previous = old as FinanceData["payments"][number];
        check("reversed" in row && row.reversed && !previous.reversed
          && Object.entries(previous).every(([k,v]) => ["reversed","updatedAt"].includes(k) || row[k as keyof Row] === v)
          && Object.keys(row).every(k => k === "reversed" || Object.hasOwn(previous,k)),
          "Para corregir una operación, revertí la anterior y registrá la nueva.");
        if (collection === "payments") reversals.add(row.id);
      }
      if (old && collection === "accounts") check("currency" in row && "currency" in old && row.currency === old.currency);
      if (old && collection === "habits") check("currency" in row && "currency" in old && row.currency === old.currency,
        "Para cambiar la moneda creá otro seguimiento.");
      if (collection === "habitEvents") {
        const previous = old as HabitEvent | undefined, event = row as HabitEvent;
        check(!previous?.sourceKey || event.sourceKey === previous.sourceKey, "Conservá la referencia de importación.");
        if (!previous || previous.cancelled || event.impact !== previous.impact || previous.accountId !== event.accountId
          || previous.date !== event.date || previous.time !== event.time || previous.value !== event.value) newImpacts.add(event.id);
      }
      if (collection === "movements") {
        const m = row as Movement, prior = old as Movement | undefined;
        if (prior) priorMovements.set(m.id, prior);
        if (m.documentId && (m.documentId !== prior?.documentId || m.currency !== prior.currency || prior.cancelled)) {
          check(data.receipts.some(r => r.documentId === m.documentId && r.currency === m.currency), "Recibo no disponible para este ingreso.");
        }
        if (prior?.sourceId) check(prior.source === m.source && prior.sourceId === m.sourceId && prior.sourceRow === m.sourceRow);
        check(!prior?.evidence || prior.evidence.every(e => m.evidence?.some(n =>
          n.source === e.source && e.sourceId === n.sourceId && e.sourceRow === n.sourceRow)));
      }
      list[entry?.pos ?? list.length] = row;
      changed.push({ collection, row });
    }
  }
  check(current.size + changed.filter(({row}) => !current.has(row.id)).length <= 20000,
    "Se alcanzó el límite de registros financieros de la cuenta.");
  // Invalidate the reconciliation in the same revision as the reversal.
  // An explicit replacement link in this command takes precedence.
  if (reversals.size) data.movements.forEach((movement, pos) => {
    if (!movement.paymentId || !reversals.has(movement.paymentId) || seen.has(movement.id)) return;
    const row = { ...movement, reconciled: false, updatedAt: now };
    delete row.paymentId;
    data.movements[pos] = row;
    changed.push({ collection: "movements", row });
  });
  if (reversals.size) data.balances.forEach((balance, pos) => {
    if (!balance.paymentId || !reversals.has(balance.paymentId) || seen.has(balance.id)) return;
    detached.set(balance.paymentId, balance);
    const row = { ...balance, treatment: "review" as const, updatedAt: now };
    delete row.movementId;
    delete row.paymentId;
    data.balances[pos] = row;
    changed.push({ collection: "balances", row });
  });
  if (detached.size) {
    // Only entries created by the adjustment disappear with its payment.
    // Keep linked obligations, corrections and entries with other payments.
    const active = new Set(data.payments.filter(p => !p.reversed).map(p => p.movementId));
    for (const [id, balance] of detached) {
      check(reversals.has(id), "Revertí el pago anterior antes de cambiar el ajuste.");
      const { movementId, treatment } = balance;
      if (!movementId || (treatment !== "expense" && treatment !== "income")
        || seen.has(movementId) || active.has(movementId)) continue;
      const pos = current.get(movementId)!.pos;
      const movement = data.movements[pos]!;
      const payment = data.payments[current.get(id)!.pos]!;
      if (cents(movement.amount!) !== cents(payment.amount)) continue;
      const row = { ...movement, cancelled: true, updatedAt: now };
      data.movements[pos] = row;
      changed.push({ collection: "movements", row });
    }
  }
  validateGraph(data, priorMovements, newPayments);
  validateHabits(data, now, newImpacts);
  return changed;
}
