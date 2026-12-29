import { useState, type FormEvent } from 'react';
import {
  cents, decimal, leaseAdjustment, leaseAmountAt, nextLeaseUpdate, recordLeaseUpdate,
  type Lease, type LeaseIndex, type LeaseRounding, type LeaseUpdate,
} from '@salarivo/finance';
import { dateLabel, money, periodLabel, timestampLabel } from './format';
import { readAmount, type Workspace } from './finance-controls';
import styles from './finance.module.css';
import ui from './finance-lease-scenarios.module.css';

export const mechanisms: Record<LeaseIndex, string> = {
  ipc: 'IPC', icl: 'ICL', percent: 'Porcentaje fijo', fixed: 'Importe fijo', manual: 'Importe informado', other: 'Otro índice',
};
const roundingLabels = { cent: 'Al centavo', peso: 'Al entero más cercano', up: 'Al entero superior', down: 'Al entero inferior' };
export const display = (value?: string | null) => value?.replace('.', ',') ?? '';
const rateLabel = (value: string) => display(value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')) + ' %';
export function readMoney(raw: string) {
  const form = new FormData();
  form.set('amount', raw);
  try {
    const v = readAmount(form);
    return cents(v) < 10n ** 18n ? v : undefined;
  } catch { return undefined; }
}
export const numeric = (raw: string) => raw.trim().replace(',', '.');
const reference = (date: string) => date.length === 7 ? periodLabel(date) : dateLabel(date);
type Props = { workspace: Workspace; lease: Lease };

export function Updates({ workspace, lease }: Props) {
  const { data, summary } = workspace;
  const next = nextLeaseUpdate(lease, data.quotes, summary.today);
  const [chosen, choose] = useState('');
  const [expanded, expand] = useState(false);
  const stored = lease.updates?.find(u => u.date === (chosen || lease.nextUpdate));
  const current = leaseAmountAt({...lease,updates:lease.updates?.filter(u=>u.date<=summary.today)},summary.today.slice(0,7));
  const show = (n: string | null) => n ? money(n, lease.currency) : 'Pendiente';
  const latest = data.quotes.filter(q => q.type === lease.index).sort((a,b) => b.date.localeCompare(a.date))[0];
  const origin = lease.index === 'ipc' ? 'INDEC · IPC nacional mensual' : 'BCRA · ICL diario';
  const indexed = lease.index === 'ipc' || lease.index === 'icl';
  return <div className={styles.stack}>
    <section className={'panel ' + ui.emphasis}>
      <div className={styles.line}><h2>Próximo aumento</h2><span className={styles.badge}>
        {lease.customIndex && lease.index === 'other' ? lease.customIndex : mechanisms[lease.index]}
        {lease.frequency && ' · cada ' + lease.frequency + (lease.frequency === 1 ? ' mes' : ' meses')}</span></div>
      <strong className={ui.major}>{next.date ? dateLabel(next.date) : 'Fecha pendiente'}</strong>
      {next.days !== null && <p>{next.days < 0 ? 'Revisá la actualización pendiente' : next.days === 0 ? 'Hoy' :
        next.days === 1 ? 'Falta un día' : 'Faltan ' + next.days + ' días'}</p>}
      <div className={styles.line}>{lease.estimated ? 'Alquiler estimado' : current ? 'Alquiler vigente' : 'Alquiler de base'}<strong>{show(current ?? lease.currentAmount)}</strong></div>
      <div className={styles.line}>{next.estimated ? 'Nuevo alquiler estimado' : 'Próximo alquiler confirmado'}<strong>{show(next.amount)}</strong></div>
      {next.difference && <div className={styles.line}>Diferencia<strong>{show(next.difference)}</strong></div>}
      {next.reason && <p className={styles.hint}>{next.reason}</p>}
      {!!next.pending.length && <p className={styles.amber}>Faltan datos de {next.pending.map(reference).join(', ')}.</p>}
      {next.stored?.estimated && next.amount && !next.pending.length && !next.reason &&
        <p className="message success">Ya podés revisar la estimación con los datos disponibles.</p>}
      {indexed && <small>{origin}. {latest ? 'Último nivel disponible · ' + display(latest.value) + ' · ' +
        reference(lease.index === 'ipc' ? latest.date.slice(0,7) : latest.date) : 'Sin valores disponibles. Podés cargarlos a mano.'}
        {latest?.publishedAt && ' · Publicado el ' + dateLabel(latest.publishedAt.slice(0,10))}
        {latest?.queriedAt && ' · Consultado el ' + timestampLabel(latest.queriedAt)}</small>}
    </section>
    <section className="panel">
      <button type="button" aria-expanded={expanded} className={styles.listButton} onClick={() => expand(!expanded)}>
        Historial de aumentos · {lease.updates?.length ?? 0}<span>{expanded ? '−' : '+'}</span>
      </button>
      {expanded && <div className={styles.stack}>
        {!lease.updates?.length && <small>Los ajustes guardados aparecerán acá.</small>}
        {lease.updates?.slice().reverse().map(u => <div key={u.date} className={ui.line}>
          <div className={styles.line}><strong>{dateLabel(u.date)}</strong><span>{u.estimated ? 'Estimado' : 'Confirmado'}</span></div>
          <div>{show(u.previous)} → {show(u.amount)} · {show(decimal(cents(u.amount) - cents(u.previous)))}</div>
          <small>{mechanisms[u.index]} {u.percent && '· ' + rateLabel(u.percent)} {u.rounding && '· ' + roundingLabels[u.rounding]}</small>
          {u.from && u.to && <small>{reference(u.from)} – {reference(u.to)} · {display(u.startValue)} {u.endValue && '→ ' + display(u.endValue)}</small>}
          {u.monthly?.map(r => <small key={r.period}>{periodLabel(r.period)} · {rateLabel(r.rate)} {r.estimated && 'estimado'}</small>)}
          <small>{u.source} {u.queriedAt && '· ' + timestampLabel(u.queriedAt)}</small>
          {u.notes && <small>{u.notes}</small>}
          <button type="button" className="text-button" onClick={() => { choose(u.date); expand(false); }}>Revisar ajuste</button>
        </div>)}
      </div>}
    </section>
    <UpdateForm key={[lease.id, chosen, data.revision].join('/')} workspace={workspace} lease={lease} stored={stored}
      finish={() => choose('')} />
  </div>;
}

function UpdateForm({ workspace, lease, stored, finish }: Props & { stored?: LeaseUpdate; finish: () => void }) {
  const { data, save, summary, busy } = workspace;
  const [date, setDate] = useState(stored?.date ?? lease.nextUpdate ?? '');
  const [index, change] = useState<LeaseIndex>(stored?.index ?? lease.index);
  const [rounding, round] = useState<LeaseRounding>(stored?.rounding ?? lease.rounding ?? 'cent');
  const [from, setFrom] = useState(stored?.from ?? lease.referenceFrom ?? '');
  const [to, setTo] = useState(stored?.to ?? lease.referenceTo ?? '');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [previous, setPrevious] = useState(display(stored?.previous));
  const [manual, setManual] = useState(display(stored?.amount));
  const [rate, setRate] = useState(display(lease.rate));
  const [increment, setIncrement] = useState(display(lease.increment));
  const [source, setSource] = useState('');
  const [override, setOverride] = useState(false);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [actual, setActual] = useState<Record<string, boolean>>({});
  const [confirm, setConfirm] = useState(false);
  const [error, fail] = useState('');
  const show = (value: string) => money(value, lease.currency);
  const levels = ['icl', 'ipc', 'other'].includes(index);
  const monthly = index === 'ipc' ? Object.entries(rates).filter(([period, value]) => value && period > from && period <= to)
    .map(([period, value]) => ({period, rate: numeric(value), estimated: !actual[period]})) : [];
  const requiresSource = levels && (!!first || !!last || monthly.length > 0 || index === 'other');
  const proposal = leaseAdjustment(lease, data.quotes, summary.today, {
    date, index, rounding, from, to, previous: previous ? readMoney(previous) ?? '0' : undefined,
    rate: numeric(rate), increment: readMoney(increment) ?? '', amount: readMoney(manual),
    startValue: first ? numeric(first) : undefined, endValue: last ? numeric(last) : undefined, monthly,
  });
  const existing = lease.updates?.find(u => u.date === date);
  const linked = data.movements.find(m => !m.cancelled && m.housing?.leaseId === lease.id && m.housing.part === 'rent' && m.period === date.slice(0,7));
  const linkedItem = linked && summary.allItems.find(item=>item.id===linked.id);
  const covered = cents(linkedItem?.paid ?? '0') + cents(linkedItem?.reservedRemaining ?? '0');
  const needed = proposal.amount && linkedItem?.status !== 'paid' ? cents(proposal.amount) - covered : 0n;
  const canUpdate = linked && !linked.splits?.length && linked.certainty !== 'confirmed' && !data.payments.some(p => p.movementId === linked.id && !p.reversed);
  const tentative = proposal.estimated || !confirm;
  function resetIndices() { setFirst(''); setLast(''); setRates({}); setActual({}); setSource(''); setConfirm(false); }
  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    fail('');
    const fields = new FormData(event.currentTarget);
    try {
      if (!proposal.date || !proposal.amount || proposal.reason) throw new Error(proposal.reason || 'Faltan datos para calcular el ajuste.');
      if (existing && !override) throw new Error('Revisá la actualización guardada antes de reemplazarla.');
      if (existing && !existing.estimated && tentative) throw new Error('No podés convertir un aumento confirmado en estimación.');
      if (requiresSource && !source.trim()) throw new Error('Indicá la fuente o el supuesto de los datos manuales.');
      const applyMovement = fields.has('movement') && canUpdate;
      const change: LeaseUpdate = {
        date, index, rounding, previous: proposal.previous, amount: proposal.amount, estimated: tentative,
        from: levels ? from : undefined, to: levels ? to : undefined,
        startValue: levels ? proposal.startValue : undefined, endValue: levels ? proposal.endValue : undefined,
        monthly: monthly.length ? monthly : undefined, percent: proposal.percent ?? undefined,
        source: source.trim() || (levels ? proposal.target?.source ?? proposal.source?.source ?? 'Índices disponibles' : 'Carga manual'),
        queriedAt: (!requiresSource && levels ? proposal.target?.queriedAt : undefined) ?? new Date().toISOString(),
        notes: String(fields.get('notes') ?? '').trim() || undefined, movementId: linked?.id,
      };
      const updated = recordLeaseUpdate(lease, change, summary.today, override);
      if (await save({ leases: [updated], ...(applyMovement ? { movements: [{ ...linked!, amount: proposal.amount,
        certainty: tentative ? 'estimated' : 'confirmed', originalAmount: linked!.originalAmount ?? linked!.amount ?? linked!.reference }] } : {}) },
        tentative ? 'Estimación guardada.' : 'Actualización confirmada.')) finish();
    } catch (err) { fail(err instanceof Error ? err.message : 'Revisá el ajuste.'); }
  }
  return <form className="panel stack-form" onSubmit={apply} autoComplete="off" onChange={event=>{
    if (!['notes','source','replace','verified','movement'].includes(event.target.getAttribute('name') ?? '')) setConfirm(false);
  }}>
    <h2>{stored ? 'Revisar actualización' : 'Calcular actualización'}</h2>
    <fieldset className={styles.body} disabled={busy}>
      <div className={ui.pair}>
        <label>Fecha de vigencia<input type="date" name="effective" required value={date} min={lease.start} max={lease.end}
          onChange={e => { setDate(e.target.value); setConfirm(false); setOverride(false); }} /></label>
        <label>Mecanismo<select name="mechanism" value={index} onChange={e => { change(e.target.value as LeaseIndex); setFrom(''); setTo(''); resetIndices(); }}>
          {Object.entries(mechanisms).map(([k,v]) => <option value={k} key={k}>{v}</option>)}</select></label>
      </div>
      <label>Alquiler anterior sin este ajuste<input name="priorRent" inputMode="decimal" value={previous} maxLength={24}
        onChange={e => setPrevious(e.target.value)} placeholder={display(lease.currentAmount)} /></label>
      {lease.estimated && <small>La ficha tiene una estimación. Ingresá la base comprobada o elegí Importe informado.</small>}
      {levels && <>
        <div className={ui.pair}>
          <label>Referencia inicial<input type={index === 'icl' ? 'date' : 'month'} name="refFrom" required value={from} onChange={e => {setFrom(e.target.value);resetIndices();}} /></label>
          <label>Referencia final<input type={index === 'icl' ? 'date' : 'month'} name="refTo" required value={to} onChange={e => {setTo(e.target.value);resetIndices();}} /></label>
        </div>
        <small>{index === 'icl' ? 'Usá los días exactos indicados en el contrato. Fuente de consulta ' :
          'El primer mes es la base. La acumulación comienza al mes siguiente. '}
          {index === 'icl' && <a href="https://www.bcra.gob.ar/tasas-de-interes/" target="_blank" rel="noreferrer">ICL del BCRA</a>}
          {index === 'ipc' && <a href="https://www.indec.gob.ar/indec/web/Institucional-Indec-calculadora_variaciones_IPC" target="_blank" rel="noreferrer">IPC del INDEC</a>}
        </small>
        <div className={ui.pair}>
          <label>Nivel inicial<input inputMode="decimal" maxLength={23} placeholder={display(proposal.source?.value) || 'Pendiente'} name="startLevel" value={first} onChange={e => setFirst(e.target.value)} /></label>
          <label>Nivel final<input inputMode="decimal" maxLength={23} placeholder={display(proposal.target?.value) || 'Pendiente'} name="endLevel" value={last} onChange={e => setLast(e.target.value)} /></label>
        </div>
        {!!proposal.rows.length && <details className={styles.extra} open={!!proposal.pending.length || !!monthly.length}>
          <summary>Variaciones mensuales · {proposal.rows.length} meses</summary>
          <small>Podés reemplazar un porcentaje. Si usás una hipótesis, dejá sin marcar la publicación.</small>
          {proposal.rows.map(row => <div className={ui.line} key={row.period}>
            <div className={ui.pair}>
              <label>{periodLabel(row.period)}<input name={'rate-' + row.period} inputMode="decimal" value={rates[row.period] ?? ''}
                maxLength={14} placeholder={row.rate ? rateLabel(row.rate) : 'Pendiente'}
                onChange={e => { setRates({...rates, [row.period]:e.target.value}); setConfirm(false); }} /></label>
              <span>{row.manual ? row.assumed ? 'Hipótesis' : 'Manual' : row.rate ? 'Disponible' : 'Sin variación disponible'}</span>
            </div>
            {row.manual && <label className={styles.check}><input type="checkbox" checked={!!actual[row.period]}
              onChange={e => setActual({...actual, [row.period]:e.currentTarget.checked})}/>Verifiqué la publicación</label>}
          </div>)}
        </details>}
      </>}
      {index === 'percent' && <label>Aumento del alquiler (%)<input inputMode="decimal" name="fixedRate" required value={rate} onChange={e=>setRate(e.target.value)} /></label>}
      {index === 'fixed' && <label>Importe que se suma<input inputMode="decimal" name="increment" required value={increment} onChange={e=>setIncrement(e.target.value)} /></label>}
      {index === 'manual' && <label>Nuevo alquiler<input inputMode="decimal" name="manualRent" required value={manual} onChange={e=>setManual(e.target.value)} /></label>}
      <label>Redondeo<select name="rounding" value={rounding} onChange={e=>round(e.target.value as LeaseRounding)}>
        {Object.entries(roundingLabels).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      <div className={styles.note} role="status">
        {proposal.reason && <p>{proposal.reason}</p>}
        {proposal.pending.length > 0 && <p>Falta verificar {proposal.pending.map(reference).join(', ')}.</p>}
        {proposal.published && !!proposal.pending.length && <div>Con los meses publicados · {show(proposal.published)}</div>}
        {proposal.amount && <>
          <div className={styles.line}>Alquiler calculado <strong>{show(proposal.amount)}</strong></div>
          <div className={styles.line}>Diferencia <strong>{show(proposal.difference!)} · {proposal.percent && rateLabel(proposal.percent)}</strong></div>
          <div className={styles.line}>A separar para alquiler <strong>{show(decimal(needed>0n ? needed : 0n))}</strong></div>
          {covered>0n && <small>Ya pagado o reservado para ese alquiler · {show(decimal(covered))}</small>}
          <details className={styles.extra}><summary>Ver cómo se calculó</summary>
            <p>{show(proposal.previous)} {index === 'manual' ? '→ importe informado' :
              index === 'percent' ? '× (1 + ' + rate + ' / 100)' : index === 'fixed' ? '+ ' + increment :
              !monthly.length && proposal.startValue && proposal.endValue ?
                '× ' + display(proposal.endValue) + ' ÷ ' + display(proposal.startValue) :
                '× ' + proposal.rows.map(r=>'(1 + ' + display(r.rate) + ' / 100)').join(' × ')} = {show(proposal.amount)}</p>
            <small>{roundingLabels[rounding]}. Las variaciones calculadas se muestran con hasta seis decimales. El redondeo monetario se aplica al final.</small>
          </details>
        </>}
      </div>
      <label>Fuente o supuesto{!requiresSource && ' (opcional)'}<input name="source" maxLength={160} value={source} required={requiresSource} onChange={e=>setSource(e.target.value)}/></label>
      <label>Observaciones<textarea name="notes" maxLength={500} defaultValue={stored?.notes} /></label>
      {existing && <label className={styles.check}><input name="replace" type="checkbox" required checked={override} onChange={e=>setOverride(e.target.checked)} />
        Reemplazar el ajuste de {show(existing.amount)} conservando el historial</label>}
      {proposal.amount && !proposal.estimated && <label className={styles.check}><input name="verified" type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>
        Confirmé el importe y la fecha en el contrato o la liquidación</label>}
      {canUpdate && <label className={styles.check}><input name="movement" type="checkbox"/>Actualizar también el alquiler pendiente de {periodLabel(linked.period)}</label>}
      {linked && !canUpdate && <small>La liquidación registrada se conserva sin cambios.</small>}
      {error && <div role="alert" className="message error">{error}</div>}
      <div className={styles.actions}>
        <button type="submit" className="button primary" disabled={!proposal.amount || busy}>{tentative ? 'Guardar estimación' : 'Confirmar actualización'}</button>
        {stored && <button type="button" className="text-button" onClick={finish}>Volver al próximo ajuste</button>}
      </div>
    </fieldset>
  </form>;
}
