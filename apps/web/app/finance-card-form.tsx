import { useState } from 'react';
import { isCreditCard, type Card, type Currency } from '@salarivo/finance';
import { Amount, Check, currencies, field, id, optionalAmount, written, type Editor, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';
import { AppearanceEditor, InstitutionPicker, NetworkMark, orderedProducts } from './finance-identity';
import { findInstitution, networks } from './finance-institutions';
import { SourcePicker } from './finance-source-picker';
import { CardFace, cardKinds, statuses } from './finance-card-face';
import { cardIssuer, cardNetwork, sameCard } from './finance-card-match';
import styles from './finance.module.css';
import ui from './finance-card.module.css';

type Issuer = Pick<Card, 'institutionId' | 'bank'>;
const tiers = ['Clásica', 'Internacional', 'Gold', 'Platinum', 'Signature', 'Black', 'Infinite', 'World Elite'];

export function issuerFields(card?: Issuer & {label?: string}): Issuer {
  const issuer = findInstitution(card && cardIssuer(card));
  return { institutionId: card?.institutionId ?? issuer?.id ?? (card?.bank ? 'other' : undefined),
    bank: card?.bank ?? issuer?.name };
}

export function IssuerPicker({ value, change }: {value: Issuer; change: (issuer: Issuer) => void}) {
  return <div className={ui.group}>
    <InstitutionPicker issuerOnly value={value.institutionId ?? ''} onChange={institutionId => change({
      institutionId: institutionId || undefined, bank: institutionId === 'other' ? undefined : findInstitution(institutionId)?.name,
    })} />
    {value.institutionId === 'other' && <label>Nombre de la entidad
      <input name="bank" maxLength={160} value={value.bank ?? ''} onChange={e => change({ ...value, bank: e.target.value || undefined })} />
    </label>}
  </div>;
}

function NetworkPicker({ value, change }: { value?: string; change: (id?: string) => void }) {
  return <div className={ui.networks} role="group" aria-label="Red de pago">
    {networks.map(n => <button key={n.id} type="button" aria-pressed={value === n.id}
      aria-label={n.name} onClick={() => change(n.id === value ? undefined : n.id)}>
      <NetworkMark network={n.id} />
      {n.logo && <span>{n.name}</span>}
    </button>)}
  </div>;
}

export function CardForm({ editor, workspace, form }: {
  editor: Extract<Editor, { type: 'card' }>; workspace: Workspace; form: DialogBody;
}) {
  const { data } = workspace;
  const initial = editor.card ?? editor.draft;
  const [issuer, setIssuer] = useState(() => issuerFields(initial));
  const [label, setLabel] = useState(initial?.label ?? '');
  const [kind, setKind] = useState<NonNullable<Card['kind']>>(initial?.kind ?? 'credit');
  const [virtual, setVirtual] = useState(initial?.virtual);
  const [network, setNetwork] = useState(() => initial && cardNetwork(initial));
  const [customNetwork, setCustomNetwork] = useState(initial?.customNetwork ?? '');
  const [last4, setLast4] = useState(initial?.last4 ?? '');
  const [appearance, setAppearance] = useState(initial?.appearance);
  const [tier, setTier] = useState(initial?.tier && !tiers.includes(initial.tier) ? 'other' : initial?.tier ?? '');
  const [otherTier, setOtherTier] = useState(tier === 'other' ? initial?.tier ?? '' : '');
  const [additional, setAdditional] = useState(!!initial?.additionalOf);
  const [primary, setPrimary] = useState(initial?.additionalOf ?? '');
  const [accountId, setAccountId] = useState(initial?.accountId ?? '');
  const accounts = orderedProducts(data.accounts.filter(a => a.type !== 'investment' && (!a.archived || a.id === initial?.accountId)));
  const credit = kind === 'credit';
  const owner = credit && !additional;
  const canChange = !editor.card || !(data.movements.some(m => m.cardId === editor.card!.id)
    || data.budgets.some(b => b.cardId === editor.card!.id) || data.cards.some(c => c.additionalOf === editor.card!.id));
  const primaryCards = orderedProducts(data.cards.filter(c => c.id !== initial?.id && isCreditCard(c) && (!c.archived || c.id === initial?.additionalOf)));
  const networkName = network === 'other' ? customNetwork : networks.find(n => n.id === network)?.name;
  const placeholder = issuer.bank || networkName ? [issuer.bank, networkName ?? cardKinds[kind]].filter(Boolean).join(' ') : 'Mi tarjeta';
  const draft = {
    ...initial, ...issuer, bank: issuer.bank?.trim() || undefined, label: label.trim() || placeholder.trim(), kind, virtual, appearance,
    network, customNetwork: network === 'other' ? customNetwork.trim() || undefined : undefined,
    last4: last4 || undefined, tier: (tier === 'other' ? otherTier.trim() : tier) || undefined,
    additionalOf: additional && credit ? primary : undefined,
  };
  const duplicate = !editor.card && owner && data.cards.find(c => sameCard(c, draft));
  const hideLast4 = data.settings[0]?.hideLast4;
  return form(f => {
    if (!draft.label || draft.label.length > 160 || !label.trim() && !issuer.bank && !networkName) {
      throw new Error('Escribí un alias breve para identificar la tarjeta.');
    }
    if (network === 'other' && !draft.customNetwork) throw new Error('Escribí el nombre de la red de pago.');
    if (last4 && !/^\d{4}$/.test(last4)) throw new Error('Indicá solo los cuatro dígitos finales o dejá el campo vacío.');
    if (duplicate && !f.has('differentCard')) throw new Error('Revisá si esta tarjeta ya está registrada.');
    if (credit && additional && !primary) throw new Error('Elegí la tarjeta titular que recibe el resumen.');
    const account = accounts.find(a => a.id === accountId);
    if (!credit && !account) throw new Error('Vinculá una cuenta para usar su saldo.');
    const limit = owner ? optionalAmount(f, 'limit') : undefined;
    const available = owner ? optionalAmount(f, 'available') : undefined;
    const limitCurrency = limit || available ? field(f, 'limitCurrency') as Currency : undefined;
    const selected = currencies.filter(c => f.has(c));
    if (limitCurrency && selected.length && !selected.includes(limitCurrency)) throw new Error('Agregá la moneda del límite a las monedas de tu tarjeta.');
    const close = owner ? written(f, 'close') : undefined;
    const due = owner ? written(f, 'due') : undefined;
    if (close && due && close > due) throw new Error('El vencimiento debe ser posterior o igual al cierre.');
    const card: Card = {
      ...draft, id: initial?.id ?? id(), status: field(f, 'status') as Card['status'],
      holder: written(f, 'holder'), accountId: owner || !credit ? account?.id : undefined,
      additional: owner ? field(f, 'additional').split(',').map(s => s.trim()).filter(Boolean) : undefined,
      currencies: owner && selected.length ? selected : !credit && account ? [account.currency] : undefined,
      close, due, limit, available, limitCurrency, sharedLimit: owner ? f.has('sharedLimit') : undefined,
      favorite: f.has('favorite'), hidden: f.has('hidden'), archived: f.has('archived'),
      order: written(f, 'order') ? Number(field(f, 'order')) : undefined,
    };
    return { cards: [card] };
  }, <>
    <div className={ui.preview}><CardFace card={draft} hideLast4={hideLast4} preview /></div>
    <div className={ui.group}>
      <IssuerPicker value={issuer} change={setIssuer} />
      <h3>Red de pago</h3>
      <NetworkPicker value={network} change={setNetwork} />
      {network === 'other' && <label>Nombre de la red
        <input name="customNetwork" required maxLength={160} value={customNetwork} onChange={e => setCustomNetwork(e.target.value)} /></label>}
    </div>
    <div className="field-row">
      <label>Nombre o alias<input name="label" maxLength={160} value={label} placeholder={placeholder}
        onChange={e => setLabel(e.target.value)} /></label>
      <label>Últimos 4 dígitos (opcional)
        <input name="last4" type={hideLast4 ? 'password' : 'text'} autoComplete="off" inputMode="numeric" pattern="[0-9]{4}"
          maxLength={4} value={last4} placeholder="••••" onChange={e => setLast4(e.target.value)} /></label>
    </div>
    <small>Omití el número completo, códigos de seguridad y claves.</small>
    <div className="field-row">
      <label>Tipo de tarjeta<select name="kind" value={kind} disabled={!canChange}
        onChange={e => setKind(e.target.value as typeof kind)}>
        {Object.entries(cardKinds).map(([k,name]) => <option key={k} value={k}>{name}</option>)}
      </select></label>
      <label>Formato<select name="format" value={virtual === undefined ? '' : virtual ? 'virtual' : 'physical'}
        onChange={e => setVirtual(e.target.value ? e.target.value === 'virtual' : undefined)}>
        <option value="">Sin especificar</option>
        <option value="physical">Física</option><option value="virtual">Virtual</option>
      </select></label>
      <label>Categoría comercial<select name="tier" value={tier} onChange={e => setTier(e.target.value)}>
        <option value="">Sin categoría</option>{tiers.map(t => <option key={t}>{t}</option>)}
        <option value="other">Otra</option>
      </select></label>
      {tier === 'other' && <label>Otra categoría<input name="otherTier" maxLength={160} value={otherTier}
        onChange={e => setOtherTier(e.target.value)} /></label>}
      <label>Estado<select name="status" defaultValue={initial?.status ?? 'active'}>
        {Object.entries(statuses).map(([s,name]) => <option key={s} value={s}>{name}</option>)}
      </select></label>
    </div>
    {!canChange && <small>Se conserva el tipo de tarjeta porque tiene registros vinculados.</small>}
    {tier === 'Black' && !['black','premium'].includes(appearance?.style ?? '') &&
      <button type="button" className="button secondary" onClick={() => setAppearance({ style: 'premium', icon: appearance?.icon, logo: appearance?.logo })}>
        Probar negro premium
      </button>}
    <details className={styles.extra}><summary>Personalizar apariencia</summary>
      <AppearanceEditor value={appearance} onChange={setAppearance} institutionId={issuer.institutionId} />
    </details>
    {credit && <Check name="isAdditional" checked={additional} onChange={setAdditional} disabled={!canChange}>
      Es una adicional
    </Check>}
    {credit && additional ? <>
      <SourcePicker workspace={workspace} name="additionalOf" label="Tarjeta titular" cards={primaryCards}
        value={primary} onChange={setPrimary} required empty="Elegí la titular" />
      <small>{primaryCards.length ? 'Los consumos entran en el resumen de la titular.' : 'Primero registrá la tarjeta titular de crédito.'}</small>
    </> : <SourcePicker workspace={workspace} name="accountId" label={credit ? 'Cuenta asociada (opcional)' : 'Cuenta asociada'}
      accounts={accounts} value={accountId} onChange={setAccountId} required={!credit} empty={credit ? 'Sin cuenta' : 'Elegí una cuenta'} />}
    {!credit && <small>{accounts.length ? 'Usa el saldo de esa cuenta. Si tiene fondos propios, elegí su cuenta separada.'
      : 'Primero agregá la cuenta que contiene el saldo.'}</small>}
    {owner && <details className={styles.extra} open={!!editor.draft}>
      <summary>Monedas, cierre, vencimiento y crédito</summary>
      <div className={styles.stack}>
        <div className={styles.actions}>
          <span>Monedas (opcional)</span>
          {currencies.map(c => <Check key={c} name={c} checked={initial?.currencies?.includes(c)}>{c}</Check>)}
        </div>
        <div className="field-row">
          <label>Cierre<input name="close" type="date" defaultValue={initial?.close} /></label>
          <label>Vencimiento<input name="due" type="date" defaultValue={initial?.due} /></label>
          <Amount name="limit" label="Límite informado" optional value={initial?.limit} />
          <Amount name="available" label="Crédito disponible informado" optional value={initial?.available} />
          <label>Moneda del crédito<select name="limitCurrency" defaultValue={initial?.limitCurrency ?? initial?.currencies?.[0]}>
            {currencies.map(c => <option key={c}>{c}</option>)}
          </select></label>
          <Check name="sharedLimit" checked={initial?.sharedLimit}>Límite compartido</Check>
        </div>
        <small>Completá solo los importes que informó el banco. No se suman a tu saldo.</small>
      </div>
    </details>}
    <details className={styles.extra} open={credit && additional}>
      <summary>{owner ? 'Titular y adicionales' : 'Datos de la persona'}</summary>
      <div className={styles.stack}>
        <label>{credit && additional ? 'Alias de la adicional' : 'Alias del titular'}
          <input name="holder" maxLength={160} defaultValue={initial?.holder} /></label>
        {owner && <label>Alias de adicionales, separados por comas
          <input name="additional" defaultValue={initial?.additional?.join(', ')} /></label>}
      </div>
    </details>
    <div className={ui.group}>
      <label>Orden<input name="order" type="number" min="0" max="2147483647" defaultValue={initial?.order} /></label>
      <Check name="favorite" checked={initial?.favorite}>Favorita</Check>
      <Check name="hidden" checked={initial?.hidden}>Ocultar en el inicio de Finanzas</Check>
      {editor.card && <Check name="archived" checked={editor.card.archived}>Archivar tarjeta</Check>}
      <small>Ocultar o archivar conserva los compromisos y el historial.</small>
    </div>
    {duplicate && <div className={styles.note}>
      <strong>Ya tenés una tarjeta similar · {duplicate.label}{duplicate.archived && ' (archivada)'}</strong>
      <Check key={[duplicate.id, network, last4].join('-')} name="differentCard">Confirmo que es otra tarjeta</Check>
    </div>}
  </>);
}
