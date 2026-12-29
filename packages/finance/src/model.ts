export type Currency = "ARS" | "USD";
export type Money = string;
export const initialRecordLimit = 1000;
export type RecordMeta = { id: string; createdAt?: string; updatedAt?: string };
export type Account = RecordMeta & {
  label: string; bank?: string; currency: Currency; archived?: boolean; notes?: string;
};
export type Balance = RecordMeta & { accountId: string; at: string; amount: Money };
export type Card = RecordMeta & {
  label: string; bank?: string; holder?: string; additional?: string[]; archived?: boolean;
};
export type Category = RecordMeta & { label: string; archived?: boolean; parentId?: string };
export type Rule = RecordMeta & { pattern: string; categoryId: string; archived?: boolean };
export type MovementKind = "income" | "expense" | "purchase" | "refund" | "statement"
  | "installment" | "loan" | "payoff" | "adjustment" | "control";
export type Movement = RecordMeta & {
  kind: MovementKind;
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
};
export type Payment = RecordMeta & {
  movementId: string; accountId: string; amount: Money; at: string;
  reflected?: boolean; reversed?: boolean; groupId?: string; debit?: Money;
};
export type Transfer = RecordMeta & {
  fromId: string; toId: string; amount: Money; received: Money; at: string; reversed?: boolean;
};
export type Loan = RecordMeta & {
  label: string; currency: Currency; bank?: string; principal: Money;
  type: "fixed" | "variable" | "uva"; total: number; paid: number;
  lastPaid?: Money; debt?: Money; referenceDate?: string; notes?: string; archived?: boolean;
  payoffStatus?: "planned" | "requested" | "quoted" | "discarded";
};
export type Budget = RecordMeta & {
  label: string; period: string; currency: Currency; amount: Money; cardId?: string; categoryId?: string;
  archived?: boolean;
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
export type FinanceRecords = {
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
    revision: 0, accounts: [], balances: [], movements: [], payments: [], transfers: [],
    cards: [], categories: [], loans: [], budgets: [], rates: [], settings: [], rules: [],
    scenarios: [], receipts: [], quotes: [],
  };
}
