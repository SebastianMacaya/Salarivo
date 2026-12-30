import { buenosAiresDate, cents, cycleKey, isCardLine, statementFor } from "./engine.ts";
import type { FinanceData, HabitEvent, Movement, Payment, Relation, Transfer } from "./model.ts";

export type Operation = Movement | Transfer | HabitEvent;
export type Proposal = {
  recordId: string; relatedId: string; reason: "transfer" | "continuation" | "reference" | "refund";
};

export function relationKey(a: string, b: string) {
  return a < b ? a + ":" + b : b + ":" + a;
}

const normal = (v?: string) => v?.trim().toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
const day = 86_400_000;

function paymentsByMovement(data: FinanceData) {
  const byMovement = new Map<string, Payment[]>();
  for (const p of data.payments) if (!p.reversed) {
    const list = byMovement.get(p.movementId) ?? [];
    list.push(p);
    byMovement.set(p.movementId, list);
  }
  return byMovement;
}

// Only evidence from this book. Keep the work bounded for dense buckets of
// repeated amounts. A suggestion affects neither the ledger nor the timeline.
export function relationSuggestions(data: FinanceData): Proposal[] {
  const known = new Set<string>();
  for (const r of data.relations ?? []) if (r.relatedId) known.add(relationKey(r.recordId, r.relatedId));
  const result: Proposal[] = [];
  function suggest(a: string, b: string, reason: Proposal["reason"]) {
    const key = relationKey(a, b);
    if (a === b || known.has(key)) return;
    known.add(key);
    result.push({ recordId: a, relatedId: b, reason });
  }
  type Evidence = {
    id: string; time: number; account: string; amount: string;
    role: "credit" | "debit" | "in" | "out" | "purchase" | "refund"; reference?: string;
  };
  const rows: Evidence[] = [];
  const payments = paymentsByMovement(data);
  const accounts = new Map(data.accounts.map(a => [a.id, a]));
  for (const m of data.movements) {
    if (m.cancelled || !m.amount || m.certainty !== "confirmed" || m.reservationOnly || m.reconciled) continue;
    const entries = payments.get(m.id);
    const p = entries?.length === 1 ? entries[0] : undefined;
    const reference = normal(m.voucher);
    const amount = m.currency + cents(m.amount);
    const shop = normal(m.merchant ?? m.label);
    if (shop && shop.length >= 3 && (m.cardId || p) && ["refund", "expense", "purchase", "installment"].includes(m.kind)) {
      const when = m.date || (p && buenosAiresDate(p.at));
      if (when) rows.push({ id: m.id, time: Date.parse(when), account: m.cardId ?? p!.accountId,
        amount: "shop:" + amount + ":" + shop, role: m.kind === "refund" ? "refund" : "purchase" });
    }
    if (!p || p.groupId || p.debit || m.cardId || m.excluded || m.housing || m.documentId || m.reserved ||
      m.habitId || cents(p.amount) !== cents(m.amount) || !accounts.has(p.accountId)) continue;
    if (m.kind !== "expense" && !(m.kind === "income" && (!m.incomeType || m.incomeType === "other"))) continue;
    rows.push({ id: m.id, time: Date.parse(p.at), account: p.accountId, amount,
      role: m.kind === "expense" ? "debit" : "credit", ...(reference && { reference }) });
  }
  for (const t of data.transfers) if (!t.reversed) {
    const from = accounts.get(t.fromId), to = accounts.get(t.toId);
    if (!from || !to) continue;
    const reference = normal(t.reference);
    const common = { id: t.id, time: Date.parse(t.at), ...(reference && { reference }) };
    rows.push({ ...common, account: from.id, amount: from.currency + (cents(t.amount) + cents(t.fee ?? "0")), role: "out" },
      { ...common, account: to.id, amount: to.currency + cents(t.received), role: "in" });
  }
  const buckets = new Map<string, Evidence[]>();
  for (const row of rows.sort((a,b) => a.time - b.time || a.id.localeCompare(b.id))) {
    const group = buckets.get(row.amount) ?? [];
    for (const earlier of group) {
      const gap = row.time - earlier.time;
      if (gap > 90 * day) continue;
      if (row.role === "refund" && earlier.role === "purchase" && row.account === earlier.account) {
        suggest(earlier.id, row.id, "refund");
      } else if (row.role === "purchase" && earlier.role === "refund" && gap === 0 && row.account === earlier.account) {
        suggest(row.id, earlier.id, "refund");
      } else if (gap <= day) {
        const sameReference = row.reference && row.reference.length >= 5 && row.reference === earlier.reference;
        if (((row.role === "credit" && earlier.role === "debit") || (row.role === "debit" && earlier.role === "credit"))
          && row.account !== earlier.account && (gap <= 15 * 60_000 || sameReference)) {
          const [debit, credit] = row.role === "debit" ? [row, earlier] : [earlier, row];
          suggest(debit.id, credit.id, "transfer");
        } else if (earlier.role === "in" && (row.role === "debit" || row.role === "out") &&
          row.account === earlier.account && (gap <= 30 * 60_000 || sameReference)) {
          suggest(earlier.id, row.id, sameReference ? "reference" : "continuation");
        }
      }
    }
    group.push(row);
    if (group.length > 12) group.shift();
    buckets.set(row.amount, group);
  }
  return result;
}

export function reviewIds(data: FinanceData) {
  const pending = new Set<string>();
  const inactive = new Set([
    ...data.movements.filter(m => m.cancelled).map(m => m.id),
    ...data.transfers.filter(t => t.reversed).map(t => t.id),
    ...data.habitEvents.filter(e => e.cancelled).map(e => e.id),
  ]);
  for (const r of data.relations ?? []) if (r.status === "deferred" || (r.kind === "duplicate" && r.status === "confirmed")) {
    if (r.relatedId && (inactive.has(r.recordId) || inactive.has(r.relatedId))) continue;
    pending.add(r.recordId);
    if (r.relatedId) pending.add(r.relatedId);
  }
  for (const p of relationSuggestions(data)) {
    pending.add(p.recordId);
    pending.add(p.relatedId);
  }
  return pending;
}

export type StepLink = {
  other: string;
  type: "statement" | "payment" | "group" | "habit" | "manual";
  decision?: Relation;
};

// The timeline is the connected component of an operation, not a claim
// that fungible funds can be traced through an account down to each cent.
export function moneyJourney(data: FinanceData, start: string) {
  const operations = new Map<string, Operation>();
  for (const rows of [data.movements, data.transfers, data.habitEvents]) {
    for (const row of rows) operations.set(row.id, row);
  }
  const graph = new Map<string, StepLink[]>();
  function join(a: string, b: string | undefined, type: StepLink["type"], decision?: Relation) {
    if (!b || a === b || !operations.has(a) || !operations.has(b)) return;
    const connect = (id: string, other: string) => {
      const edges = graph.get(id) ?? [];
      edges.push({ other, type, ...(decision && { decision }) });
      graph.set(id, edges);
    };
    connect(a,b);
    connect(b,a);
  }
  for (const r of data.relations ?? []) if (r.status === "confirmed") join(r.recordId, r.relatedId, "manual", r);
  for (const e of data.habitEvents) {
    if (e.cancelled) continue;
    join(e.id, e.parentId, "habit");
    join(e.id, e.transferId ?? e.movementId, "habit");
  }
  const groups = new Map<string, string>();
  const paid = new Map<string, string>();
  for (const p of data.payments) if (!p.reversed) {
    paid.set(p.id, p.movementId);
    if (!p.groupId) continue;
    const first = groups.get(p.groupId);
    if (first) join(first, p.movementId, "group");
    else groups.set(p.groupId, p.movementId);
  }
  const cycles = new Map<string, Movement>();
  for (const m of data.movements) if (m.kind === "statement" && !m.cancelled) cycles.set(cycleKey(m), m);
  for (const m of data.movements) {
    if (m.cancelled) continue;
    if (m.paymentId) join(m.id, paid.get(m.paymentId), "payment");
    if (!isCardLine(m)) continue;
    const statement = cycles.get(cycleKey(m));
    if (statement && statementFor({ ...data, movements: [statement] }, m)) join(m.id, statement.id, "statement");
  }
  const members = new Set<string>();
  if (operations.has(start)) members.add(start);
  for (const id of members) for (const edge of graph.get(id) ?? []) members.add(edge.other);
  const payments = paymentsByMovement(data);
  const steps = [...members].map(id => {
    const row = operations.get(id)!;
    const entries = (payments.get(id) ?? []).sort((a,b) => a.at.localeCompare(b.at));
    const at = "fromId" in row ? row.at : "unit" in row ? undefined : entries[0]?.at;
    const atDate = at && buenosAiresDate(at);
    const date = "fromId" in row ? atDate : row.date ?? atDate;
    const time = "unit" in row ? row.time : atDate === date ? at : undefined;
    const order = date ? Date.parse(time && at ? at : date + "T" + (time ?? "00:00:00") + "-03:00") : Infinity;
    return { row, date, order, entries, links: graph.get(id) ?? [] };
  }).sort((a,b) => a.order - b.order);
  return { operations, steps };
}
