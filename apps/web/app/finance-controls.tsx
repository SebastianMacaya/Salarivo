import { useState, type ReactNode } from 'react';
import type { HabitEditor } from './finance-habit-forms';
import type { Balance } from '@salarivo/finance';
import { cents, type Account, type Budget, type Card, type Category, type Currency, type FinanceChanges, type FinanceData, type financeSummary, type Loan, type Movement, type MovementKind, type Payment, type Transfer } from '@salarivo/finance';
import { buenosAiresDateTimeIso } from './format';
import { usePrivacyMode } from './privacy-mode';
import { normalizeReviewValue } from './document-evidence';
import styles from './finance.module.css';

export type Summary = ReturnType<typeof financeSummary>;
export type Item = Summary['items'][number];
export type Panel = 'leases' | 'summary' | 'movements' | 'accounts' | 'commitments' | 'cards' | 'loans' | 'analysis' | 'plan' | 'habits' | 'habitImport' | 'categories' | 'import' | 'settings';
export type Editor = HabitEditor
  | { type: 'mark'; items: Movement[] }
  | { type: 'entry'; item?: Movement; kind: MovementKind; holder?: string; cardId?: string; loanId?: string; currency?: Currency; accountId?: string; pending?: boolean }
  | { type: 'reserve'; item?: Movement; accountId?: string }
  | { type: 'payment'; items: Item[]; payment?: Payment; rent?: boolean; corrections?: Payment[] }
  | { type: 'balance'; account?: Account; review?: Balance }
  | { type: 'account'; account?: Account; investment?: boolean }
  | { type: 'card'; card?: Card; draft?: Partial<Card> }
  | { type: 'loan'; loan?: Loan; addInstallment?: boolean }
  | { type: 'budget'; budget?: Budget }
  | { type: 'category'; category?: Category }
  | { type: 'rule' }
  | { type: 'classify'; items: Movement[] }
  | { type: 'transfer'; account?: Account; transfer?: Transfer }
  | { type: 'reverse'; payment?: Payment; rentPayments?: Payment[]; transfer?: Transfer }
  | { type: 'next' };
export type Filters = {
  currency?: Currency; categoryId?: string; cardId?: string; status?: string; kind?: MovementKind; ids?: string[];
  accountId?: string; review?: boolean; allPeriods?: boolean; habitId?: string; habitCalendar?: boolean; leaseId?: string; reserveLease?: boolean; cash?: boolean;
};
export type Workspace = {
  data: FinanceData;
  period: string;
  summary: Summary;
  rentals: ReturnType<typeof import('./finance-rent').rentIndex>;
  viewReceipt: (documentId: string) => void;
  busy: boolean;
  open: (editor: Editor) => void;
  save: (changes: FinanceChanges, message?: string) => Promise<boolean>;
  navigate: (panel: Panel, filters?: Filters, period?: string) => void;
};
export const currencies: Currency[] = ['ARS', 'USD'];
export const kinds: Record<MovementKind, string> = {
  income: 'Ingreso', expense: 'Gasto', purchase: 'Compra con tarjeta', installment: 'Compra en cuotas',
  refund: 'Reintegro o bonificación', statement: 'Resumen de tarjeta', adjustment: 'Cargo o ajuste de tarjeta',
  loan: 'Cuota de préstamo', payoff: 'Cancelación anticipada', control: 'Total de control',
};
export const statusLabels: Record<Item['status'], string> = {
  cancelled: 'Anulado', paid: 'Pagado', pending: 'Pendiente', partial: 'Pago parcial',
  included: 'En resumen', control: 'Control',
};
export const unclassified = 'Sin clasificar';
export const id = () => crypto.randomUUID();
export const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
export const written = (form: FormData, name: string) => field(form, name) || undefined;
export const numeric = (form: FormData, name: string) => Number(field(form, name));

export function readAmount(form: FormData, name = 'amount', signed = false) {
  const input = field(form, name);
  if (!/^-?(?:\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)$/.test(input)) {
    throw new Error('Revisá el importe. Usá coma para los centavos y hasta dos decimales.');
  }
  const value = normalizeReviewValue('settlement.netAmount', input);
  if (!signed && cents(value) < 0n) throw new Error('Indicá un importe positivo.');
  return value;
}

export function optionalAmount(form: FormData, name: string) {
  return written(form, name) ? readAmount(form, name) : undefined;
}

export function localTime(iso?: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(iso ?? Date.now())).replace(' ', 'T');
}

export function readTime(form: FormData, original?: string) {
  const at = field(form, 'at');
  if (original && localTime(original) === at) return original;
  // A new bank cutoff followed immediately by a payment must keep their order.
  const now = new Date().toISOString();
  if ((!original && form.has('useNow')) || at === localTime(now)) return now;
  const iso = buenosAiresDateTimeIso(at);
  if (!iso) throw new Error('Revisá la fecha y la hora.');
  return iso;
}

export function Amount({ label = 'Importe', name = 'amount', value, optional, disabled }: {
  label?: string; name?: string; value?: string | null; optional?: boolean; disabled?: boolean;
}) {
  return <label>{label}<input name={name} inputMode="decimal" required={!optional} disabled={disabled}
    defaultValue={value?.replace('.', ',')} maxLength={26} placeholder="0,00" /></label>;
}

export function DateTime({ value, label = 'Fecha y hora de Argentina' }: { value?: string; label?: string }) {
  const [custom, setCustom] = useState(!!value);
  return <label>{label}<input type="datetime-local" required name="at" max={localTime()} defaultValue={localTime(value)}
    onChange={() => setCustom(true)} />{!custom && <input type="hidden" name="useNow" />}</label>;
}

export function CurrencyField({ value, onChange, locked }: {
  value: Currency; onChange?: (currency: Currency) => void; locked?: boolean;
}) {
  return <label>Moneda<select name="currency" value={value} disabled={locked}
    onChange={e => onChange?.(e.target.value as Currency)}>{currencies.map(c => <option key={c}>{c}</option>)}</select></label>;
}

export function Check({ name, children, checked, onChange, disabled }: {
  name: string; children: ReactNode; checked?: boolean; onChange?: (checked: boolean) => void; disabled?: boolean;
}) {
  return <label className={styles.check}><input type="checkbox" name={name} disabled={disabled}
    {...(onChange ? { checked: !!checked, onChange: e => onChange(e.target.checked) } : { defaultChecked: checked })} />{children}</label>;
}

export function Notes({ value }: { value?: string }) {
  return <label>Notas opcionales<textarea rows={2} name="notes" maxLength={500} defaultValue={value} /></label>;
}

export function categoryName(data: FinanceData, categoryId?: string | null) {
  const category = data.categories.find(c => c.id === categoryId);
  if (!category) return unclassified;
  const parent = data.categories.find(c => c.id === category.parentId);
  return parent ? parent.label + ' / ' + category.label : category.label;
}

export function CategoryOptions({ data, selected }: { data: FinanceData; selected?: string }) {
  const { enabled } = usePrivacyMode();
  return data.categories.filter(c => !c.archived || c.id === selected).map((c, i) =>
    <option key={c.id} value={c.id}>{enabled ? 'Categoría ' + (i + 1) : categoryName(data, c.id)}</option>);
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className={styles.hint}>{children}</p>;
}

export function Progress({ percent }: { percent?: string | null }) {
  const { enabled } = usePrivacyMode();
  if (enabled || !percent) return null;
  // CSS receives a clamped visual width only. Monetary arithmetic belongs to the engine.
  return <span className={styles.track} aria-hidden="true"><span style={{ width: Math.max(0, Math.min(100, Number(percent))) + '%' }} /></span>;
}
