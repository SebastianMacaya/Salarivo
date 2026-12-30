import { useMemo, useState } from 'react';
import {
  buenosAiresDate, cents, financialPeriod, moneyJourney, relationKey, relationSuggestions, settlementResult,
  type FinanceData, type Operation, type Proposal, type Relation, type StepLink,
} from '@salarivo/finance';
import { id, kinds, statusLabels, type Workspace } from './finance-controls';
import { eventLabels } from './finance-habit-forms-event';
import { PairTransfer } from './finance-correction';
import { simplePayment } from './finance-correction-data';
import { MoneyRoute } from './finance-route';
import { dateLabel, money, periodLabel, timestampLabel } from './format';
import { usePrivacyMode } from './privacy-mode';
import s from './finance-journey.module.css';
import styles from './finance.module.css';

type Props = { workspace: Workspace; record: Operation };
type Step = ReturnType<typeof moneyJourney>['steps'][number];
type Decide = (kind: Relation['kind'], status: Relation['status'], target?: string) => Promise<boolean>;
const linkLabels = {
  route: 'Mismo recorrido', refund: 'Reintegro o devolución', duplicate: 'Posible duplicado',
  correction: 'Corrección registrada', review: 'Revisar',
};
const sourceLabels = { statement: 'Resumen y consumos', payment: 'Control de pago', group: 'Pago conjunto', habit: 'Seguimiento' };
const questions = {
  transfer: '¿Estos movimientos corresponden a una transferencia entre tus cuentas?',
  continuation: '¿Usaste el dinero recibido para esta operación?',
  reference: '¿Las dos operaciones con la misma referencia forman parte del mismo recorrido?',
  refund: '¿Este reintegro corresponde a la compra?',
};
const detail = {
  transfer: 'Coinciden el importe y la moneda en cuentas distintas, con horarios cercanos o una referencia en común.',
  continuation: 'Coinciden la cuenta intermedia, el importe y la moneda en menos de media hora.',
  reference: 'Coinciden cuenta, importe, moneda y referencia en un día.',
  refund: 'Coinciden comercio o descripción, importe, moneda y tarjeta o cuenta.',
};
const matches = (r: Relation | Proposal, current: string) => r.recordId === current || r.relatedId === current;
const other = (r: Relation | Proposal, current: string) => r.recordId === current ? r.relatedId : r.recordId;
const inactive = (r?: Operation) => !r || ('fromId' in r ? r.reversed : r.cancelled);
function title(r: Operation) {
  return 'fromId' in r ? 'Transferencia' : 'unit' in r ? eventLabels[r.kind] : r.label;
}
function stamp(r: Operation, fallback?: string) {
  if ('fromId' in r) return timestampLabel(r.at);
  if ('unit' in r) return [dateLabel(r.date), r.time].filter(Boolean).join(' · ');
  return r.date ? dateLabel(r.date) : fallback ? timestampLabel(fallback) : 'Período ' + periodLabel(r.period);
}
function value(r: Operation, accounts: Map<string, FinanceData['accounts'][number]>) {
  if ('fromId' in r) {
    const from = accounts.get(r.fromId), to = accounts.get(r.toId);
    return from && to ? money(r.amount, from.currency) + (from.currency !== to.currency ? ' → ' + money(r.received, to.currency) : '') : 'Sin moneda';
  }
  if ('unit' in r) return money(r.settlement ? settlementResult(r.settlement) :
    r.kind === 'manualLoss' && !r.value.startsWith('-') ? '-' + r.value : r.value, r.unit);
  return r.amount === null ? 'Sin importe' : money(r.amount, r.currency);
}

function PairOption({ workspace, record, target }: Props & { target: Operation }) {
  const expense = 'kind' in record && record.kind === 'expense' ? record : target;
  const income = 'kind' in record && record.kind === 'income' ? record : target;
  if (!('kind' in expense) || expense.kind !== 'expense' || !('kind' in income) || income.kind !== 'income'
    || expense.currency !== income.currency) return null;
  const first = simplePayment(workspace.data, expense), second = simplePayment(workspace.data, income);
  if (!first || !second || first.accountId === second.accountId || cents(first.amount) !== cents(second.amount)) return null;
  return <div className={s.conversion}>
    <strong>Si fue una transferencia propia</strong>
    <small>La conversión reemplaza el gasto y el ingreso por una sola operación. Revisá el cambio antes de confirmar.</small>
    <PairTransfer workspace={workspace} expense={expense} income={income}/>
  </div>;
}

function LinkPicker({ workspace, record, decide }: Props & { decide: Decide }) {
  const { data, busy } = workspace;
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState('');
  const [kind, setKind] = useState<Relation['kind']>('route');
  const [limit, setLimit] = useState(8);
  const normalize = (q: string) => q.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const choices = useMemo(() => {
    const linked = new Set([record.id]);
    for (const r of data.relations ?? []) if (r.status === 'confirmed' && matches(r, record.id)) linked.add(other(r, record.id)!);
    const accounts = new Map(data.accounts.map(a => [a.id, a]));
    const names = new Map([...data.accounts, ...data.cards].map(a => [a.id, a.label]));
    const paid = new Map(data.payments.filter(p => !p.reversed).map(p => [p.movementId, p]));
    return [...data.movements, ...data.transfers, ...data.habitEvents].filter(r => !linked.has(r.id) && !inactive(r)).map(row => {
      const p = paid.get(row.id);
      const day = 'fromId' in row ? buenosAiresDate(row.at) : row.date ?? (p && buenosAiresDate(p.at));
      const caption = title(row) + ' · ' + stamp(row, p?.at) + ' · ' + value(row, accounts);
      const fields = 'fromId' in row ? [names.get(row.fromId), names.get(row.toId), row.amount, row.received, row.reference] :
        [names.get(p?.accountId ?? row.accountId ?? ''), row.voucher, ...('unit' in row ?
          [row.wallet, row.platform, row.value] : [row.merchant, names.get(row.cardId ?? ''), row.amount])];
      return { row, caption, day: day ?? '', search: normalize([day, caption, ...fields].join(' ')) };
    }).sort((a,b) => b.day.localeCompare(a.day));
  }, [data, record.id]);
  const input = normalize(query.trim());
  const found = choices.filter(c => c.search.includes(input));
  const selected = found.find(c => c.row.id === target);
  return <div className={s.body}>
    <label>Buscar operación para vincular<input type="search" value={query} placeholder="Cuenta, importe, fecha o nombre"
      onChange={e => { setQuery(e.target.value); setTarget(''); setLimit(8); }} /></label>
    <div className={s.choices}>
      {!found.length && <small>Sin otras operaciones. Revisá la búsqueda.</small>}
      {found.slice(0, limit).map(({ row, caption }) =>
        <button type="button" key={row.id} aria-pressed={target === row.id} onClick={() => setTarget(row.id)}>
          <MoneyRoute data={data} record={row}/><span>{caption}</span>
        </button>)}
      {found.length > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + 12)}>Ver más opciones</button>}
    </div>
    {selected && <>
      <strong>{selected.caption}</strong>
      <PairOption key={selected.row.id} workspace={workspace} record={record} target={selected.row}/>
      <label>Relación<select value={kind} onChange={e => setKind(e.target.value as Relation['kind'])}>
        <option value="route">Mismo recorrido</option><option value="refund">Reintegro o devolución</option>
        <option value="duplicate">Posible duplicado</option>
      </select></label>
      <small>{kind === 'duplicate' ? 'Quedan marcados para revisión. Revisá ambos antes de anular un registro.' :
        'El vínculo documenta tu elección. Se conservan los importes y los saldos.'}</small>
      <button type="button" className="button primary" disabled={busy} onClick={async () => {
        if (await decide(kind, 'confirmed', target)) { setQuery(''); setTarget(''); }
      }}>Confirmar vínculo</button>
    </>}
  </div>;
}

function StepDetails({ workspace, step, steps, decide }: {
  workspace: Workspace; step: Step; steps: Map<string, number>; decide: Decide;
}) {
  const { data, busy, navigate, open } = workspace;
  const { row, entries } = step;
  const transfer = 'fromId' in row, event = 'unit' in row;
  const item = !transfer && !event && workspace.summary.allItems.find(m => m.id === row.id);
  const status = inactive(row) ? 'Anulado' : transfer ? 'Registrada' : event ?
    row.confirmed ? row.impact === 'pending' ? 'Falta conciliar' : 'Confirmada' : 'Pendiente' :
    item ? statusLabels[item.status] : kinds[row.kind];
  const reference = transfer ? row.reference : row.voucher;
  const describe = (link: StepLink) => link.type === 'manual' ? linkLabels[link.decision!.kind] : sourceLabels[link.type];
  const [all, showAll] = useState(false);
  const direct = all ? step.links : step.links.slice(0, 8);
  return <div className={s.body}>
    <small>{status}{!transfer && !event && <> · {kinds[row.kind]} · {periodLabel(row.period)}</>}</small>
    {reference && <small>Referencia · {reference}</small>}
    {transfer && row.fee && <small>Comisión · {money(row.fee, data.accounts.find(a => a.id === row.fromId)?.currency)}</small>}
    {(transfer || event) && row.rate && <small>Cotización · {row.rate}{event && row.rateSource && ' · ' + row.rateSource}</small>}
    {!transfer && !event && row.originalAmount && <small>Importe original · {money(row.originalAmount, row.currency)}</small>}
    {!transfer && !event && row.reserved && <small>Reserva · {money(row.reserved, row.currency)}
      {row.reserveAccountId && ' · ' + (data.accounts.find(a => a.id === row.reserveAccountId)?.label ?? 'Cuenta sin identificar')}
      {row.released ? ' · Liberada' : item && ' · Queda ' + money(item.reservedRemaining, row.currency)}</small>}
    {!transfer && !event && entries.map(p => <div key={p.id}>
      <MoneyRoute data={data} record={row} payment={p} variant="inline"/>
      <small>{p.rent ? 'Parte del pago de alquiler' : ['income', 'refund'].includes(row.kind) ? 'Cobro' : 'Pago'} · {timestampLabel(p.at)} · {money(p.amount, row.currency)}</small>
    </div>)}
    {event && row.confirmed && !row.cancelled && data.habits.find(h => h.id === row.habitId)?.kind === 'gaming' &&
      <small>Destino informado · Casino y apuestas. {['wallet', 'allocated', 'deposit'].includes(row.kind) && 'El envío por sí solo no confirma una pérdida.'}</small>}
    {direct.map((link,i) => <div key={i} className={styles.line}>
      <span>{describe(link)} · Paso {steps.get(link.other)}</span>
      {link.decision && <button type="button" className="text-button" disabled={busy}
        onClick={() => void decide(link.decision!.kind, 'removed', link.other)}>Quitar vínculo</button>}
    </div>)}
    {direct.length < step.links.length && <button type="button" className="text-button"
      onClick={() => showAll(true)}>Ver todos los vínculos ({step.links.length})</button>}
    <div className={styles.actions}>
      <button type="button" className="text-button" onClick={() => event
        ? navigate('habits', { habitId: row.habitId }, financialPeriod(row.date, data.settings))
        : navigate('movements', { allPeriods: true, ids: [row.id] })}>Ver operación</button>
      {transfer && !row.reversed && <button type="button" className="text-button"
        onClick={() => open({ type: 'transfer', transfer: row })}>Corregir transferencia</button>}
    </div>
  </div>;
}

function JourneyBody({ workspace, record }: Props) {
  const { data, busy, save } = workspace;
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(12);
  const { operations, steps } = useMemo(() => moneyJourney(data, record.id), [data, record.id]);
  const numbers = new Map(steps.map((step, i) => [step.row.id, i + 1]));
  const accounts = new Map(data.accounts.map(a => [a.id, a]));
  const decisions = data.relations ?? [];
  const byPair = new Map(decisions.filter(r => r.relatedId).map(r => [relationKey(r.recordId, r.relatedId!), r]));
  const review = decisions.find(r => r.recordId === record.id && r.kind === 'review');
  const marked = review?.status === 'deferred';
  const suggestions = useMemo(() => relationSuggestions(data).filter(p => matches(p, record.id)), [data, record.id]);
  const deferred = decisions.filter(r => r.relatedId && matches(r, record.id) && r.status === 'deferred'
    && !inactive(record) && !inactive(operations.get(other(r, record.id)!)!));
  function decideFor(current: string): Decide {
    return (kind, status, target) => {
      const existing = target ? byPair.get(relationKey(current, target)) : review;
      const pair = existing ?? { id: id(), recordId: current, ...(target && { relatedId: target }) };
      return save({ relations: [{ ...pair, kind, status }] }, status === 'removed' ? 'Vínculo o marca quitados' :
        status === 'rejected' ? 'Sugerencia rechazada' : status === 'deferred' ? 'Pendiente de revisión' : 'Vínculo guardado');
    };
  }
  const decide = decideFor(record.id);
  function proposal(pair: Proposal | Relation) {
    const target = other(pair, record.id)!;
    const row = operations.get(target);
    if (!row) return null;
    const reason = 'reason' in pair ? pair.reason : undefined;
    const kind = reason === 'refund' || ('kind' in pair && pair.kind === 'refund') ? 'refund' : 'route';
    return <div className={s.proposal} key={target}>
      <strong>{reason ? questions[reason] : 'Sugerencia pospuesta'}</strong>
      <MoneyRoute data={data} record={row} variant="inline"/>
      <small>{title(row)} · {stamp(row)} · {value(row, accounts)}</small>
      {reason && <small>{detail[reason]}</small>}
      <details>
        <summary>Revisar</summary>
        <div className={s.body}>
          <MoneyRoute data={data} record={row} variant="detail"/>
          <PairOption workspace={workspace} record={record} target={row}/>
          <small>El vínculo conserva ambos registros y sus efectos en el saldo.</small>
          <button type="button" className="button secondary" disabled={busy}
            onClick={() => void decide(kind, 'confirmed', target)}>Vincular sin cambiar saldos</button>
        </div>
      </details>
      <div className={styles.actions}>
        {reason && <button type="button" className="text-button" disabled={busy}
          onClick={() => void decide(kind, 'deferred', target)}>Posponer</button>}
        <button type="button" className="text-button" disabled={busy}
          onClick={() => void decide(kind, 'rejected', target)}>Rechazar</button>
      </div>
    </div>;
  }
  return <div className={s.body}>
    <div className={styles.actions}>
      <button type="button" className="button secondary" aria-expanded={adding}
        onClick={() => setAdding(!adding)}>{adding ? 'Cerrar búsqueda' : 'Agregar una relación'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => void decide('review', marked ? 'removed' : 'deferred')}>
        {marked ? 'Quitar de revisión' : 'Marcar para revisión'}
      </button>
    </div>
    {adding && <LinkPicker workspace={workspace} record={record} decide={decide}/>}
    {!!(suggestions.length + deferred.length) && <section className={s.body}>
      <strong>Por revisar</strong>
      {suggestions.map(proposal)}
      {deferred.map(proposal)}
    </section>}
    <strong>{steps.length === 1 ? 'Operación sin otros vínculos' : 'Operaciones relacionadas · ' + steps.length}</strong>
    {steps.length > 1 && <small>Orden por fecha conocida. Los vínculos muestran relaciones documentadas. En una cuenta con fondos mezclados, el origen exacto de cada importe puede ser incierto.</small>}
    <ol className={s.timeline}>
      {steps.slice(0, limit).map((step, i) => <li key={step.row.id}>
        <span className={s.number}>{i + 1}</span>
        <details className={s.step}>
          <summary>
            <span className={s.caption}>{stamp(step.row, step.entries[0]?.at)}
              {step.row.id === record.id && ' · Actual'}{inactive(step.row) && ' · Anulado'}</span>
            <MoneyRoute data={data} record={step.row} variant="inline"/>
            <span>{title(step.row)} · {value(step.row, accounts)}</span>
          </summary>
          <StepDetails workspace={workspace} step={step} steps={numbers} decide={decideFor(step.row.id)}/>
        </details>
      </li>)}
    </ol>
    {steps.length > limit && <button className="text-button" type="button" onClick={() => setLimit(limit + 12)}>Ver más pasos</button>}
  </div>;
}

export function Journey({ workspace, record }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { enabled: hidden } = usePrivacyMode();
  if (hidden) return null;
  return <details className={styles.extra} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>Ver recorrido del dinero</summary>
    {expanded && <JourneyBody key={record.id} workspace={workspace} record={record}/>}
  </details>;
}
