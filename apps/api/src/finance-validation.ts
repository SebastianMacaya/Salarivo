import { cents, initialRecordLimit, isCardLine, type FinanceChanges, type FinanceData, type FinanceRecords, type Movement } from "@salarivo/finance";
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
const sourceId = match(/^[a-f0-9]{64}$/);
const sourceRow = match(/^[a-zA-Z0-9_-]{1,32}$/);
const schemas: Record<Collection, Validator> = {
  accounts: fields({
    ...meta, label, currency, bank: detail, archived: flag, notes, excluded: flag,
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
  cards: fields({ ...meta, label, bank: detail, holder: detail, additional: optional(list(label, 20)), archived: flag }),
  categories: fields({ ...meta, label, parentId: ref, archived: flag }),
  rules: fields({ ...meta, pattern: label, categoryId: uuid, archived: flag }),
  budgets: fields({ ...meta, label, period, currency, amount: positive, cardId: ref, categoryId: ref, archived: flag, excluded: flag }),
  loans: fields({
    ...meta, label, currency, bank: detail, principal: positive, type: oneOf("fixed","variable","uva"),
    total: integer(1, 600), paid: integer(0, 600), lastPaid: optional(positive), debt: optional(money),
    referenceDate: optional(date), notes, archived: flag, interest: optional(money),
    payoffStatus: optional(oneOf("planned","requested","quoted","discarded")),
  }),
  payments: fields({
    ...meta, movementId: uuid, accountId: uuid, amount: positive, at, reflected: flag, reversed: flag,
    groupId: ref, debit: optional(positive), method: detail,
  }),
  transfers: fields({
    ...meta, fromId: uuid, toId: uuid, amount: positive, received: positive, at, reversed: flag,
    fee: optional(money), rate: optional(rate), capital: optional(money),
  }),
  rates: fields({ ...meta, label, buy: rate, sell: rate, at, source: label }),
  settings: fields({
    ...meta, mode: oneOf("calendar", "payday"), businessDays: integer(1, 15), holidays: list(date, 366),
    workdays: list(date, 366), paydays: list(date, 240), carry: bool, basePeriod: optional(period),
  }),
  scenarios: fields({
    ...meta, type: oneOf("salary", "rent"), label, currency, basePeriod: period, baseAmount: nullable(positive),
    cumulative: bool, archived: flag, notes, frequency: optional(integer(1, 120)),
    steps: list(fields({ period, percent: match(/^(?:-?[0-9]{1,2}|[0-9]{3,5})(?:\.\d{1,12})?$/),
      source: detail, date: optional(date) }), 100),
  }),
  movements: fields({
    ...meta, label, currency, period, amount: nullable(money), reference: optional(positive),
    kind: oneOf("income","expense","purchase","refund","statement","installment","loan","payoff","adjustment","control"),
    certainty: oneOf("estimated","unknown","confirmed"), date: optional(date), due: optional(date), dueMonth: optional(period),
    close: optional(date), excluded: flag, cancelled: flag, unbilled: flag, categoryId: ref, cardId: ref, loanId: ref,
    installment: optional(integer(1,600)), total: optional(integer(1,600)), planId: ref, budgetId: ref, outsideBudget: flag,
    splits: optional(list(fields({ categoryId: uuid, amount: positive }), 30)), merchant: detail, notes,
    holder: detail, method: detail, group: detail, documentId: ref, paymentId: ref,
    source: optional(oneOf("manual","xlsx","pdf","receipt","projection","initial")), sourceId: optional(sourceId),
    sourceRow: optional(sourceRow), evidence: optional(list(fields({ source: oneOf("xlsx", "pdf"), sourceId, sourceRow }), 8)),
    reconciled: flag, observed: optional(money), billed: optional(money), originalAmount: optional(positive),
    referenceDate: optional(date), recurring: flag, accountId: ref,
    incomeType: optional(oneOf("salary", "freelance", "third_party", "sale", "yield", "interest", "loan", "other")),
    tags: optional(list(text(40), 10)), voucher: detail,
    reserved: optional(positive), reserveAccountId: ref, reservationOnly: flag, released: flag,
  }),
};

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

function validateGraph(data: FinanceData, priorMovements: Map<string, Movement>, newPayments: Set<string>) {
  const index = <T extends { id: string }>(list: T[]) => new Map(list.map(row => [row.id, row]));
  const accounts = index(data.accounts), movements = index(data.movements), categories = index(data.categories);
  const cards = index(data.cards), loans = index(data.loans), budgets = index(data.budgets);
  const payments = index(data.payments);
  const keys = new Set<string>();
  const plans = new Map<string, Movement>();
  const payoffs = new Map<string, Movement>();
  const invalid = "El registro asociado no está disponible en tus finanzas.";
  check(data.settings.length <= 1);
  for (const account of data.accounts) {
    check(!account.investment || account.type === "investment", "Revisá el tipo de cuenta.");
    check(account.investment?.liquidity !== "locked" || account.investment.maturity, "Indicá el vencimiento de la inversión.");
  }
  for (const settings of data.settings) {
    check(new Set(settings.paydays.map(d => d.slice(0, 7))).size === settings.paydays.length
      && !settings.workdays.some(d => settings.holidays.includes(d)), "Revisá las excepciones del calendario.");
  }
  const safeAlias = (alias?: string) => check(!alias || !/\d(?:[\s-]*\d){12}/.test(alias.normalize("NFKC")),
    "Usá un alias sin el número completo de la tarjeta.");
  for (const card of data.cards) {
    for (const alias of [card.label, card.bank, card.holder, ...(card.additional ?? [])]) safeAlias(alias);
  }
  for (const c of data.categories) if (c.parentId) {
    const parent = categories.get(c.parentId);
    check(parent && parent !== c && !parent.parentId, "La categoría superior debe ser una categoría principal.");
  }
  for (const rule of data.rules) check(categories.has(rule.categoryId), invalid);
  for (const b of data.budgets) {
    check((!b.cardId || cards.has(b.cardId)) && (!b.categoryId || categories.has(b.categoryId)), invalid);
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
    safeAlias(m.holder);
    check((m.amount === null) === (m.certainty === "unknown"), "Usá importe desconocido cuando falte el valor.");
    check(!m.amount || cents(m.amount) > 0n || ["control","statement"].includes(m.kind), "El importe debe ser mayor que cero.");
    check(!m.categoryId || categories.has(m.categoryId), invalid);
    check(!m.cardId || cards.has(m.cardId), invalid);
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
  for (const p of data.payments) {
    const m = movements.get(p.movementId), a = accounts.get(p.accountId);
    check(m && a, invalid);
    if (p.reversed) continue;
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
  return changed;
}
