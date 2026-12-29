import { isCreditCard, type Card } from '@salarivo/finance';
import { findInstitution, matchInstitution } from './finance-institutions.ts';
import type { TextPiece } from './finance-import-lines.ts';

type Plastic = { last4: string; role?: 'Titular' | 'Adicional' };
export type StatementIdentity = {
  institutionId?: string; bank?: string; network: 'visa'; last4?: string;
  plastics: Plastic[]; ambiguous: boolean;
};

// The statement reader accepts Visa only. Extract a small, temporary hint from
// explicit card headings, never a payment reference, a full number or a name.
// Keep it separate from the rows returned to the reconciliation engine.
export function statementIdentity(pages: TextPiece[][][], bank?: string): StatementIdentity {
  const issuers = new Set<string>();
  const cards = new Map<string, Plastic['role']>();
  let ambiguous = false;
  for (const [p, page] of pages.entries()) {
    let preceding: Plastic['role'];
    for (const [i, line] of page.entries()) {
      const text = line.map(piece => piece.text.trim()).join(' ').trim();
      const role = preceding;
      preceding = undefined;
      if (text.length > 200) continue;
      if (!p && i < 14 && !/\d/.test(text) && (i < 3 || /^(banco|resumen|visa|entidad|emisor)\b/i.test(text))) {
        const issuer = matchInstitution(text);
        if (issuer && !issuer.generic) issuers.add(issuer.id);
        if (/\b(master\s*card|amex|american express|cabal|maestro)\b/i.test(text)) ambiguous = true;
      }
      if (!/^(?:tarjeta|visa|consumos|movimientos de|titular|adicional)\b/i.test(text)) continue;
      const explicit = /\badicional\b/i.test(text) ? 'Adicional' : /\btitular\b/i.test(text) ? 'Titular' : undefined;
      const suffix = text.match(/^tarjeta\s+(\d{4})\s+total consumos\b/i)?.[1]
        ?? text.match(/^[^\d]{0,80}(?:terminad[ao] en|finalizada en|\*{4}|•{4}|x{4})\s*(\d{4})(?:\s+(?:titular|adicional))?$/i)?.[1];
      if (!suffix) { preceding = explicit; continue; }
      const found = explicit ?? role;
      if (cards.size >= 21 && !cards.has(suffix)) { ambiguous = true; continue; }
      if (found && cards.get(suffix) && cards.get(suffix) !== found) ambiguous = true;
      cards.set(suffix, found ?? cards.get(suffix));
    }
  }
  const plastics = [...cards].map(([last4, role]) => ({ last4, role }));
  const primary = plastics.filter(item => item.role === 'Titular');
  if (issuers.size > 1 || primary.length > 1) ambiguous = true;
  const issuer = issuers.size === 1 ? findInstitution([...issuers][0]) : issuers.size ? undefined : findInstitution(bank);
  const single = plastics.length === 1 && plastics[0]?.role !== 'Adicional' ? plastics[0] : undefined;
  return {
    institutionId: issuer?.id, bank: issuer?.name, network: 'visa', plastics, ambiguous,
    last4: ambiguous ? undefined : (primary[0] ?? single)?.last4,
  };
}

export function cardIssuer(card: Partial<Card>) {
  return card.institutionId ?? matchInstitution(card.bank || card.label)?.id;
}

export function cardNetwork(card: Partial<Card>) {
  if (card.network) return card.network;
  const match = (card.label ?? '').match(/\b(visa|master\s*card|amex|american express|cabal|maestro)\b/i);
  return match?.[1]?.toLowerCase().replace(/\s+/g, '').replace('americanexpress', 'amex');
}

// Missing information is compatible, never evidence to disambiguate. A
// supplementary card belongs to the primary statement, not another debt.
export function suggestStatementCard(cards: Card[], hint: StatementIdentity) {
  const candidates = cards.filter(card => {
    if (!isCreditCard(card)) return false;
    const issuer = cardIssuer(card), network = cardNetwork(card);
    if (network && network !== hint.network || issuer && hint.institutionId && issuer !== hint.institutionId) return false;
    if (card.last4 && hint.last4 && card.last4 !== hint.last4) return false;
    if (card.last4 && !hint.last4 && hint.plastics.some(p => p.last4 === card.last4 && p.role === 'Adicional')) return false;
    return true;
  });
  return { candidates, suggested: !hint.ambiguous && candidates.length === 1 ? candidates[0] : undefined };
}

export function sameCard(card: Card, draft: Partial<Card>) {
  if (card.id === draft.id || !isCreditCard(card) || draft.additionalOf || draft.kind && draft.kind !== 'credit') return false;
  const issuer = cardIssuer(draft), network = cardNetwork(draft);
  const otherIssuer = cardIssuer(card), otherNetwork = cardNetwork(card);
  const issuerMatch = issuer && otherIssuer && issuer === otherIssuer;
  const networkMatch = network && otherNetwork && network === otherNetwork;
  if (issuerMatch === false || networkMatch === false) return false;
  if (card.last4 && draft.last4 && card.last4 !== draft.last4) return false;
  if (card.last4 && draft.last4 && (issuerMatch || networkMatch)) return true;
  // Multiple credit cards may share both attributes. Ask for confirmation
  // instead of blocking legitimate products or silently merging them.
  const alias = (label: string) => label.normalize('NFD').toLowerCase().replace(/[^\p{L}\d]/gu, '');
  return !!(issuerMatch && networkMatch || draft.label && alias(draft.label) === alias(card.label));
}
