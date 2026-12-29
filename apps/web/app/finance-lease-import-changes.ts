import { cents, decimal, type FinanceData, type Lease, type Movement } from '@salarivo/finance';
import { importAmount, normalized } from './finance-import-lines.ts';
import type { Charge, Suggestions } from './finance-lease-import-read.ts';

export type Line = Charge & { target: string; joint: boolean; skip?: boolean };
export type Statement = { period: string; due: string; provider: string; total: string; lines: Line[]; adjust: boolean };
type Value = { line: Line; prior?: Movement; estimate?: string; amount: bigint; credits: Line[] };

export function sameDocument(data: FinanceData, key: string) {
  return !!key && data.movements.some(m => m.housing?.statementKey === key || m.evidence?.some(e => e.sourceId === key));
}

export function availableCharges(data: FinanceData, lease: Lease, period: string) {
  return data.movements.filter(m => m.period === period && m.kind === 'expense' && m.currency === lease.currency &&
    !m.cancelled && !m.cardId && !m.loanId && !m.excluded && !(m.released && m.reservationOnly) &&
    (!m.housing || m.housing.leaseId === lease.id));
}

export function chargeMatch(m: Movement, line: Charge) {
  if (m.housing?.part === 'rent' || line.part === 'rent') {
    return line.part === 'rent' && (m.housing ? m.housing.part === 'rent' : /^alquiler\b/.test(normalized(m.label)));
  }
  return normalized(m.label) === normalized(line.label);
}

export function matchCharge(line: Charge, choices: Movement[]): Line {
  const matches = choices.filter(m => chargeMatch(m, line));
  const known = matches.length === 1 && matches[0].housing ? matches[0] : undefined;
  return { ...line, joint: known?.housing?.joint ?? true,
    target: known?.id ?? (matches.length || line.part === 'credit' ? '' : 'new') };
}

export function statementDraft(data: FinanceData, lease: Lease, period: string, hints: Suggestions): Statement {
  const choices = availableCharges(data, lease, period);
  const { due, agency, total } = hints.fields;
  return { period, due: due?.value ?? '', provider: agency?.value ?? lease.agency ?? '',
    total: total?.value ?? '', adjust: false, lines: hints.charges.map(line => matchCharge(line, choices)) };
}

function positive(value: string) {
  const parsed = importAmount(value);
  if (!parsed || parsed.negative || !cents(parsed.amount)) throw new Error('Ingresá importes positivos. Para restar usá Bonificación.');
  return cents(parsed.amount);
}

export function compareCharges(data: FinanceData, lease: Lease, draft: Statement) {
  const candidates = availableCharges(data, lease, draft.period);
  const paid = new Set(data.payments.filter(p => !p.reversed).map(p => p.movementId));
  const lines = draft.lines.filter(line => !line.skip);
  const mapped = new Set<string>(), names = new Set<string>();
  const values: Value[] = [];
  if (!lines.length) throw new Error('Agregá al menos un concepto de la liquidación.');
  if (lines.length > 100) throw new Error('Podés confirmar hasta 100 conceptos por vez.');
  for (const line of lines) {
    if (line.part === 'credit') continue;
    const prior = candidates.find(m => m.id === line.target);
    const name = normalized(line.label);
    if (!name) throw new Error('Completá el nombre de cada concepto.');
    if (names.has(name) || !!prior && mapped.has(prior.id) || line.part === 'rent' && values.some(v => v.line.part === 'rent')) {
      throw new Error('Hay conceptos repetidos. Revisá las asociaciones o quitá la línea duplicada.');
    }
    if (!prior && (line.target !== 'new' || candidates.some(m => chargeMatch(m, line)))) {
      throw new Error('Hay una posible coincidencia. Vinculá el compromiso existente o corregí el concepto.');
    }
    if (prior) {
      if (prior.housing?.settledExternally || paid.has(prior.id)) throw new Error('El compromiso ya tiene pagos. Revisalo antes de cambiar la liquidación.');
      if (prior.housing && (prior.housing.part === 'rent') !== (line.part === 'rent')) {
        throw new Error('Vinculá el alquiler únicamente con el concepto de alquiler.');
      }
      if (prior.splits?.length) throw new Error('Revisá la distribución por categorías antes de modificar este compromiso.');
      mapped.add(prior.id);
    }
    names.add(name);
    values.push({ line, prior, amount: positive(line.amount), estimate: prior?.amount ?? prior?.reference, credits: [] });
  }
  for (const line of lines) {
    if (line.part !== 'credit') continue;
    const target = values.find(v => String(v.line.row) === line.target);
    if (!target) throw new Error('Elegí a qué concepto se aplica cada bonificación.');
    target.amount -= positive(line.amount);
    if (target.amount <= 0n) throw new Error('La bonificación debe ser menor que el concepto. Revisá el importe neto.');
    target.credits.push(line);
  }
  const total = values.reduce((sum,v) => sum + v.amount, 0n);
  const difference = draft.total ? positive(draft.total) - total : null;
  return { values, total, difference };
}

export function statementChanges(data: FinanceData, lease: Lease, draft: Statement, key: string): Movement[] {
  if (sameDocument(data, key)) throw new Error('Ya confirmaste esta liquidación. Revisá el historial.');
  const { values, difference } = compareCharges(data, lease, draft);
  if (difference !== 0n && difference !== null) throw new Error('El total del documento no coincide con los conceptos. Revisá la diferencia.');
  return values.map(({line, prior, amount, credits, estimate}) => {
    if ((prior?.evidence?.length ?? 0) >= 8) throw new Error('Este compromiso ya tiene ocho referencias. Revisá sus adjuntos.');
    const value = decimal(amount);
    const evidence = [...(prior?.evidence ?? []), { source:'pdf' as const, sourceId:key,
      sourceRow:'p' + (line.page ?? 0) + 'r' + line.row }];
    // A credit reduces the obligation. It never becomes a second movement or a bank receipt.
    const discount = credits.length ? 'Bonificación de la liquidación · ' + decimal(positive(line.amount) - amount) : undefined;
    return {
      ...(prior ?? { id:crypto.randomUUID(), kind:'expense' as const, currency:lease.currency, period:draft.period }),
      label: line.label.trim(), amount:value, certainty:'confirmed' as const, evidence,
      originalAmount: prior?.originalAmount ?? estimate,
      due:draft.due || prior?.due, reservationOnly:undefined,
      ...(draft.adjust && prior?.reserved && !prior.released ? {reserved:value} : {}),
      housing: { ...prior?.housing, leaseId:lease.id, part: line.part as NonNullable<Movement['housing']>['part'],
        joint:line.joint, statementKey:key, provider:draft.provider.trim() || prior?.housing?.provider,
        adjustment: prior?.housing?.adjustment ?? discount },
    };
  });
}
