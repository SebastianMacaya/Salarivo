export type Currency = "ARS" | "USD";
export type Money = string;
export const initialRecordLimit = 1000;
export type RecordMeta = { id: string; createdAt?: string; updatedAt?: string };
export type Account = RecordMeta & {
  label: string; bank?: string; currency: Currency; archived?: boolean; notes?: string;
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
export type Card = RecordMeta & {
  label: string; bank?: string; holder?: string; additional?: string[]; archived?: boolean;
};
export type Category = RecordMeta & { label: string; archived?: boolean; parentId?: string };
export type Rule = RecordMeta & { pattern: string; categoryId: string; archived?: boolean };
export type MovementKind = "income" | "expense" | "purchase" | "refund" | "statement"
  | "installment" | "loan" | "payoff" | "adjustment" | "control";
export type Movement = RecordMeta & {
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
  reflected?: boolean; reversed?: boolean; groupId?: string; debit?: Money; method?: string;
};
export type Transfer = RecordMeta & {
  fromId: string; toId: string; amount: Money; received: Money; at: string; reversed?: boolean;
  fee?: Money; rate?: string; capital?: Money;
};
export type Loan = RecordMeta & {
  label: string; currency: Currency; bank?: string; principal: Money;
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
export type Quote = { type: "fx" | "ipc"; date: string; value: string; source: string };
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
  habits: Habit[]; habitEvents: HabitEvent[];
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
    revision: 0, habits: [], habitEvents: [], accounts: [], balances: [], movements: [], payments: [], transfers: [],
    cards: [], categories: [], loans: [], budgets: [], rates: [], settings: [], rules: [],
    scenarios: [], receipts: [], quotes: [],
  };
}
