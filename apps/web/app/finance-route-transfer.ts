import { cents, decimal, financeSummary, type FinanceChanges, type FinanceData, type Transfer } from '@salarivo/finance';

export function transferChanges(data: FinanceData, next: Transfer, makeId: () => string, prior?: Transfer): FinanceChanges {
  if (next.fromId === next.toId) throw new Error('Elegí dos cuentas diferentes.');
  if (!prior) return { transfers: [next] };
  if (prior.reversed || !data.transfers.some(t => t.id === prior.id && !t.reversed)) {
    throw new Error('La transferencia ya no está vigente.');
  }
  if (data.habitEvents.some(e => !e.cancelled && e.transferId === prior.id)) {
    throw new Error('Revisá el vínculo en Hábitos antes de corregir esta transferencia.');
  }
  if ((['fromId', 'toId', 'amount', 'received', 'at', 'rate', 'fee', 'capital', 'reference'] as const)
    .every(key => next[key] === prior[key])) throw new Error('Modificá algún dato antes de confirmar la corrección.');
  return {
    transfers: [{ ...prior, reversed: true }, next],
    relations: [{ id: makeId(), recordId: prior.id, relatedId: next.id, kind: 'correction', status: 'confirmed' }],
  };
}

// Use the same per-account balance cutoffs and investment rules as the ledger.
// An edit can affect up to four accounts, including those removed from the form.
export function projectedTransfer(data: FinanceData, summary: ReturnType<typeof financeSummary>, next: Transfer, prior?: Transfer) {
  const transfers = data.transfers.filter(t => t.id !== prior?.id);
  const after = financeSummary({ ...data, transfers: [...transfers, next] }, summary.period);
  const ids = new Set([next.fromId, next.toId, prior?.fromId, prior?.toId]);
  const changes = data.accounts.filter(a => ids.has(a.id)).map(account => ({
    account, before: summary.accounts.find(a => a.id === account.id)!.amount,
    after: after.accounts.find(a => a.id === account.id)!.amount,
  }));
  const currencies = [...new Set(changes.map(c => c.account.currency))];
  const totals = currencies.map(currency => {
    const rows = changes.filter(c => c.account.currency === currency);
    const sum = (side: 'before' | 'after') => rows.length < 2 || rows.some(c => c[side] === null) ? null :
      decimal(rows.reduce((n, c) => n + cents(c[side]!), 0n));
    const available = summary[currency].incomplete || after[currency].incomplete ? null :
      { before: summary[currency].available, after: after[currency].available };
    return { currency, before: sum('before'), after: sum('after'), available };
  });
  return { changes, totals };
}
