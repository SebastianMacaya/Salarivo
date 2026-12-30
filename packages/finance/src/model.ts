export type Currency = "ARS" | "USD";
export type Money = string;
export const initialRecordLimit = 1000;
export type RecordMeta = { id: string; createdAt?: string; updatedAt?: string };
export type Appearance = {
  primary?: string; secondary?: string; style?: string; icon?: string; logo?: string;
};
type WalletItem = RecordMeta & {
  label: string; bank?: string; institutionId?: string; appearance?: Appearance; last4?: string;
  favorite?: boolean; order?: number; hidden?: boolean; archived?: boolean;
};
export type Account = WalletItem & {
  currency: Currency; alias?: string; product?: string; notes?: string;
  type?: "bank" | "wallet" | "cash" | "investment" | "other";
  excluded?: boolean;
  investment?: {
    capital?: Money; maturity?: string; withdrawable?: Money;
    liquidity?: "immediate" | "delayed" | "locked" | "excluded";
  };
};
export type Balance = RecordMeta & {
  accountId: string; at: string; amount: Money;
  difference?: Money; treatment?: "correction" | "review" | "expense" | "income" | "linked";
  movementId?: string; paymentId?: string;
};
export type Card = WalletItem & {
  holder?: string; additional?: string[]; additionalOf?: string;
  kind?: "credit" | "debit" | "prepaid"; virtual?: boolean; status?: "active" | "paused" | "expired";
  network?: string; customNetwork?: string; tier?: string; accountId?: string; currencies?: Currency[];
  close?: string; due?: string; limit?: Money; available?: Money; limitCurrency?: Currency; sharedLimit?: boolean;
};
// Legacy cards own their statement. Supplementary cards share the primary card's debt.
export function isCreditCard(card: Card): boolean {
  return (card.kind ?? "credit") === "credit" && !card.additionalOf;
}
export type Category = RecordMeta & { label: string; archived?: boolean; parentId?: string };
export type Rule = RecordMeta & { pattern: string; categoryId: string; archived?: boolean };
export type MovementKind = "income" | "expense" | "purchase" | "refund" | "statement"
  | "installment" | "loan" | "payoff" | "adjustment" | "control";
export type LeaseIndex = "ipc" | "icl" | "percent" | "fixed" | "manual" | "other";
export type LeaseRounding = "cent" | "peso" | "up" | "down";
export type LeaseUpdate = {
  date: string; previous: Money; amount: Money; index: LeaseIndex; from?: string; to?: string;
  startValue?: string; endValue?: string; monthly?: {period:string; rate:string; estimated?:boolean}[];
  percent?: string; source?: string; queriedAt?: string; estimated: boolean; notes?: string;
  movementId?: string; rounding?: LeaseRounding;
};
export type MovingOption = {
  id: string; label: string; rent: Money; fees?: Money; services?: Money; transport?: Money; other?: Money;
  deposit?: Money; commission?: Money; guarantee?: Money; moving?: Money; initial?: Money; equipment?: Money;
  frequency?: number; index?: LeaseIndex; rate?: string; months?: number;
};
export type HousingLine = {
  leaseId: string; part: "rent"|"fee"|"service"|"other"; joint: boolean;
  settledExternally?: boolean;
  include?: boolean; frequency?: number; statementKey?: string; provider?: string;
  billedFrom?: string; billedTo?: string; units?: string; unit?: string; fixed?: Money; variable?: Money;
  taxes?: Money; adjustment?: string; referencePeriod?: string;
};
export type Lease = RecordMeta & {
  label: string; currency: Currency; currentAmount: Money; basePeriod: string; estimated: boolean;
  status: "active"|"future"|"ended"|"renewed"|"terminated"|"archived"; primary?: boolean;
  start?: string; end?: string; duration?: number; initialAmount?: Money; dueDay?: number;
  address?: string; city?: string; province?: string; country?: string; property?: string;
  agency?: string; landlord?: string; contact?: string; guarantees?: string; administration?: Money;
  commission?: Money; penalties?: string; notes?: string; evidence?: string;
  index: LeaseIndex; frequency?: number; customIndex?: string; rate?: string; increment?: Money;
  nextUpdate?: string; referenceFrom?: string; referenceTo?: string; rounding?: LeaseRounding; conditions?: string;
  updates?: LeaseUpdate[]; alternatives?: MovingOption[];
  deposit?: {amount:Money; currency:Currency; date?:string; terms?:string; adjustment?:string;
    expected?:Money; returned?:Money; deductions?:Money; due?:string; status?:"held"|"claim"|"partial"|"returned"|"deducted"};
  income?: {mode:"salary"|"receipt"|"three"|"six"|"usual"|"month"|"family"|"manual"|"future"; amount?:Money;
    period?:string; extra?:boolean; target?:string; scenarioId?:string};
  reserve?: {accountId:string; scope:"rent"|"fees"|"total"|"fixed"|"last"|"estimate"; amount?:Money; margin?:string};
  reminders?: {event:"rent"|"fees"|"service"|"update"|"index"|"invoice"|"renewal"|"end"|"deposit"; days:number}[];
};
export type Movement = RecordMeta & {
  housing?: HousingLine;
  kind: MovementKind;
  habitId?: string;
  avoidable?: boolean;
  personalUse?: "essential" | "commitment" | "entertainment" | "optional" | "avoid" | "watch";
  label: string;
  currency: Currency;
  period: string;
  amount: Money | null;
  certainty: "confirmed" | "estimated" | "unknown";
  reference?: Money;
  date?: string;
  due?: string;
  dueMonth?: string;
  close?: string;
  excluded?: boolean;
  unbilled?: boolean;
  cancelled?: boolean;
  categoryId?: string;
  cardId?: string;
  loanId?: string;
  installment?: number;
  total?: number;
  planId?: string;
  budgetId?: string;
  outsideBudget?: boolean;
  splits?: {categoryId: string; amount: Money}[];
  merchant?: string;
  notes?: string;
  holder?: string;
  method?: string;
  group?: string;
  documentId?: string;
  paymentId?: string;
  source?: "manual" | "xlsx" | "pdf" | "receipt" | "projection" | "initial";
  sourceId?: string;
  sourceRow?: string;
  evidence?: { source: "xlsx" | "pdf"; sourceId: string; sourceRow: string }[];
  reconciled?: boolean;
  observed?: Money;
  billed?: Money;
  originalAmount?: Money;
  referenceDate?: string;
  recurring?: boolean;
  accountId?: string;
  incomeType?: "salary" | "freelance" | "third_party" | "sale" | "yield" | "interest" | "loan" | "other";
  tags?: string[];
  voucher?: string;
  // A reservation shares the obligation's identity, payments and version history.
  reserved?: Money;
  reserveAccountId?: string;
  reservationOnly?: boolean;
  released?: boolean;
};
export type Payment = RecordMeta & {
  movementId: string; accountId: string; amount: Money; at: string;
  reflected?: boolean; reversed?: boolean; groupId?: string; rent?: boolean; debit?: Money; method?: string; instrumentId?: string;
};
export type Transfer = RecordMeta & {
  fromId: string; toId: string; amount: Money; received: Money; at: string; reversed?: boolean;
  fee?: Money; rate?: string; capital?: Money; reference?: string;
};
// Decisions belong to the book. They never represent an additional posting.
export type Relation = RecordMeta & {
  recordId: string; relatedId?: string;
  kind: "route" | "refund" | "duplicate" | "correction" | "review";
  status: "confirmed" | "deferred" | "rejected" | "removed";
};
export type Loan = RecordMeta & {
  label: string; currency: Currency; bank?: string; institutionId?: string; principal: Money;
  type: "fixed" | "variable" | "uva"; total: number; paid: number;
  lastPaid?: Money; debt?: Money; interest?: Money; referenceDate?: string; notes?: string; archived?: boolean;
  payoffStatus?: "planned" | "requested" | "quoted" | "discarded";
};
export type Budget = RecordMeta & {
  label: string; period: string; currency: Currency; amount: Money; cardId?: string; categoryId?: string;
  archived?: boolean; excluded?: boolean;
};
export type Rate = RecordMeta & { label: string; buy: string; sell: string; at: string; source: string };
export type Settings = RecordMeta & {
  mode: "calendar" | "payday"; businessDays: number; holidays: string[]; workdays: string[];
  paydays: string[]; carry: boolean; basePeriod?: string;
  accountView?: "cards" | "compact"; hideLast4?: boolean; expenseAccountId?: string; incomeAccountId?: string;
};
export type Scenario = RecordMeta & {
  label: string; type: "salary" | "rent"; currency: Currency;
  basePeriod: string; baseAmount: Money | null; cumulative: boolean;
  steps: {period: string; percent: string; source?: string; date?: string}[];
  notes?: string; archived?: boolean; frequency?: number;
};
export type Receipt = {
  documentId: string; period: string; currency: Currency; net: Money | null;
  gross: Money | null; date: string | null; type: string;
};
export type Quote = { type: "fx" | "ipc" | "icl"; date: string; value: string; source: string; queriedAt?: string; publishedAt?: string };
export type HabitLimit = {
  metric: "allocated" | "deposits" | "loss" | "count";
  window: "day" | "week" | "month" | "period";
  value: string;
  alerts: number[];
};
export type Habit = RecordMeta & {
  label: string;
  kind: "general" | "gaming";
  currency: Currency;
  categoryIds?: string[];
  archived?: boolean;
  limits?: HabitLimit[];
  pauseUntil?: string;
  noDeposits?: boolean;
  repeatWarning?: boolean;
  references?: { income?: Money; housing?: Money; rent?: Money; loan?: Money; goal?: Money; asOf: string };
};
export type HabitEvent = RecordMeta & {
  habitId: string;
  kind: "allocated" | "wallet" | "deposit" | "withdrawal" | "opening" | "closing" | "fee"
    | "conversion" | "bonus" | "adjustment" | "manualLoss" | "kept" | "settlement";
  date: string;
  time?: string;
  unit: Currency | "USDT";
  value: string;
  rate?: string;
  rateSource?: string;
  accountId?: string;
  wallet?: string;
  platform?: string;
  voucher?: string;
  notes?: string;
  group?: string;
  movementId?: string;
  transferId?: string;
  parentId?: string;
  confirmed: boolean;
  excluded?: boolean;
  cancelled?: boolean;
  impact: "pending" | "reflected" | "debit" | "held" | "linked" | "none";
  sourceKey?: string;
  lossFrom?: string;
  settlement?: {
    opening: string; deposits: string; withdrawals: string; closing: string;
    fees?: string; bonuses?: string; adjustments?: string; from: string; to: string;
  };
};
export type FinanceRecords = {
  relations: Relation[];
  leases: Lease[]; habits: Habit[]; habitEvents: HabitEvent[];
  accounts: Account[]; balances: Balance[]; movements: Movement[]; payments: Payment[];
  transfers: Transfer[]; cards: Card[]; categories: Category[]; loans: Loan[]; budgets: Budget[];
  rates: Rate[]; settings: Settings[]; rules: Rule[]; scenarios: Scenario[];
};
export type FinanceChanges = Partial<FinanceRecords>;
export type FinanceData = FinanceRecords & {
  revision: number; receipts: Receipt[]; quotes: Quote[];
};

export function emptyFinance(): FinanceData {
  return {
    revision: 0, relations: [], leases: [], habits: [], habitEvents: [], accounts: [], balances: [], movements: [], payments: [], transfers: [],
    cards: [], categories: [], loans: [], budgets: [], rates: [], settings: [], rules: [],
    scenarios: [], receipts: [], quotes: [],
  };
}
