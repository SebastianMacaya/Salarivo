import { cents, decimal, ratio, type Card } from '@salarivo/finance';
import { BrandMark, identityStyle, NetworkMark } from './finance-identity';
import { findInstitution } from './finance-institutions';
import { cardIssuer, cardNetwork } from './finance-card-match';
import { MoneyValue, PercentageValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { Progress } from './finance-controls';
import ui from './finance-card.module.css';

export const cardKinds = { credit: 'Crédito', debit: 'Débito', prepaid: 'Prepaga' };
export const statuses = { active: 'Activa', paused: 'Pausada', expired: 'Vencida' };

export function CardFace({ card, hideLast4, preview }: {
  card: Partial<Card> & {label: string}; hideLast4?: boolean; preview?: boolean;
}) {
  const { enabled: hidden } = usePrivacyMode();
  const issuer = findInstitution(cardIssuer(card));
  const name = issuer?.id === 'other' ? card.bank : issuer?.name || card.bank;
  const entity = { ...card, institutionId: issuer?.id, label: hidden ? 'Tarjeta' : card.label };
  const network = cardNetwork(card);
  const Title = preview ? 'strong' : 'h2';
  return <div className={ui.face} style={identityStyle(entity)}>
    <div className={ui.faceRow}>
      <span className={ui.issuer}>
        <BrandMark entity={entity} size={40} />
        {name && <SensitiveValue value={name} />}
      </span>
      {card.virtual !== undefined && <span className={ui.format}>{card.virtual ? 'Virtual' : 'Física'}</span>}
    </div>
    <div>
      <Title className={ui.cardName}><SensitiveValue value={card.label} /></Title>
      <span className={ui.meta}>
        {cardKinds[card.kind ?? 'credit']}{card.additionalOf && ' · Adicional'}
        {card.tier && <> · <SensitiveValue value={card.tier} /></>}
      </span>
    </div>
    <div className={ui.faceRow}>
      <span className={ui.suffix}>••••{!hidden && !hideLast4 && card.last4 && ' ' + card.last4}</span>
      {network && <NetworkMark network={network} customNetwork={hidden ? undefined : card.customNetwork} />}
    </div>
  </div>;
}

export function CreditLimit({ card, confirmed }: { card: Card; confirmed: string | null }) {
  const currency = card.limitCurrency;
  if (!currency || (!card.limit && !card.available)) return null;
  const use = card.limit && card.available && cents(card.available) <= cents(card.limit)
    ? ratio(decimal(cents(card.limit) - cents(card.available)), card.limit) : null;
  const spending = card.limit && !card.available && confirmed && cents(confirmed) > 0n
    ? ratio(confirmed, card.limit) : null;
  return <div className={ui.limit}>
    <div className={ui.faceRow}>
      <b>Crédito {card.sharedLimit ? 'compartido' : 'informado'} · {currency}</b>
      {use && <span><PercentageValue value={use} /> usado</span>}
      {spending && <span>Consumos del período · <PercentageValue value={spending} /> del límite</span>}
    </div>
    <Progress percent={use ?? spending} />
    <div className={ui.metrics}>
      {card.limit && <div>Límite<strong><MoneyValue value={card.limit} currency={currency} /></strong></div>}
      {card.available && <div>Crédito disponible<strong><MoneyValue value={card.available} currency={currency} /></strong></div>}
    </div>
    <small>{spending && 'Solo consumos confirmados. El disponible depende del banco. '}El crédito queda fuera de tu dinero disponible.</small>
  </div>;
}
