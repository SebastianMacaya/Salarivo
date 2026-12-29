import { useState, type ReactNode } from 'react';
import { cents, decimal, type FinanceChanges, type FinanceData, type Lease } from '@salarivo/finance';
import { MoneyValue } from './privacy-mode';
import { importAmount } from './finance-import-lines';
import { availableCharges, compareCharges, matchCharge, statementChanges, statementDraft, type Line, type Statement } from './finance-lease-import-changes';
import type { Field, Part, Suggestions } from './finance-lease-import-read';
import styles from './finance-lease-import.module.css';

type Review = {
  lease: Lease; hints: Suggestions; documentKey: string; options: ReactNode;
  save: (build: () => FinanceChanges) => void;
};
const fields = {
  agency: 'Inmobiliaria', initialAmount: 'Importe inicial', start: 'Fecha de inicio', end: 'Fecha de finalización',
  dueDay: 'Día de vencimiento', frequency: 'Meses entre aumentos', index: 'Índice', deposit: 'Depósito en garantía',
  conditions: 'Condiciones de actualización',
};
type ContractKey = keyof typeof fields;
const indexNames = { ipc: 'IPC', icl: 'ICL', fixed: 'Importe fijo', percent: 'Porcentaje fijo', manual: 'Manual', other: 'Otro índice' };
const parts: Record<Part, string> = { rent:'Alquiler', fee:'Expensas', service:'Servicio', other:'Otro cargo', credit:'Bonificación' };
const inputMoney = (v?: string) => v?.replace('.', ',') ?? '';

function ref(hints: Suggestions, field: Field) {
  const hint = hints.fields[field];
  return hint ? ' · pág. ' + hint.page : hints.ambiguous.includes(field) ? ' · varios valores' : '';
}

function currencyCheck(lease: Lease, hints: Suggestions) {
  const suggested = hints.fields.currency?.value;
  return <div>
    <small>Contrato {lease.currency}{suggested && ' · Documento ' + suggested + ref(hints,'currency')}</small>
    {(hints.ambiguous.includes('currency') || suggested && suggested !== lease.currency) &&
      <p className="message warning">Hay monedas distintas. Convertí o corregí los importes antes de confirmar en {lease.currency}.</p>}
  </div>;
}

function confirmedMoney(value: string) {
  const result = importAmount(value);
  if (!result || result.negative || !cents(result.amount)) throw new Error('Revisá los importes. Usá solo números positivos y hasta dos decimales.');
  return result.amount;
}

export function ContractReview({ lease, hints, save, options }: Review) {
  const entries = Object.keys(fields) as ContractKey[];
  const [selected, setSelected] = useState<Partial<Record<ContractKey, boolean>>>({});
  function update(form: FormData) {
    const next = { ...lease };
    const refs: string[] = [];
    for (const k of entries) {
      if (!selected[k]) continue;
      const value = String(form.get(k) ?? '').trim();
      if (!value) throw new Error('Revisá los datos seleccionados.');
      if (k === 'initialAmount') next.initialAmount = confirmedMoney(value);
      else if (k === 'deposit') next.deposit = { ...lease.deposit, amount: confirmedMoney(value), currency: lease.deposit?.currency ?? lease.currency };
      else if (k === 'frequency' || k === 'dueDay') next[k] = Number(value);
      else if (k === 'index') next.index = value as Lease['index'];
      else next[k] = value;
      if (hints.fields[k]) refs.push(fields[k] + ref(hints,k));
    }
    if (!Object.values(selected).some(Boolean)) throw new Error('Marcá los datos del contrato que querés guardar.');
    if (next.start && next.end && next.end < next.start) throw new Error('Revisá el inicio y el fin del contrato.');
    const evidence = [lease.evidence, refs.length ? 'Contrato · ' + refs.join(', ') : null].filter(Boolean).join('\n');
    if (evidence.length > 500) throw new Error('Revisá las referencias del contrato en Editar contrato → Garantías, costos y observaciones. Se admiten hasta 500 caracteres.');
    if (evidence) next.evidence = evidence;
    return { leases: [next] };
  }
  return <form className={styles.stack} autoComplete="off" onSubmit={e => {
    e.preventDefault(); const form = new FormData(e.currentTarget); save(() => update(form));
  }}>
    <p>Marcá únicamente los datos que quieras incorporar o reemplazar. Verificá el texto del contrato antes de aceptar una cláusula.</p>
    {currencyCheck(lease,hints)}
    {entries.map(key => {
      const amount = key === 'initialAmount' || key === 'deposit';
      const date = key === 'start' || key === 'end';
      const numeric = key === 'dueDay' || key === 'frequency';
      const old = key === 'deposit' ? lease.deposit?.amount : lease[key];
      const proposed = hints.fields[key]?.value ?? String(old ?? '');
      const attrs = { name:key, required:true, 'aria-label':fields[key], defaultValue: amount ? inputMoney(proposed) : proposed,
        disabled: !selected[key] };
      return <div className={styles.field} key={key}>
        <label className={styles.check}>
          <input type="checkbox" checked={!!selected[key]} onChange={e => setSelected({...selected,[key]:e.target.checked})} />
          Aplicar {fields[key].toLowerCase()}{ref(hints,key)}
        </label>
        {old !== undefined && <small>Actual · {amount ? <MoneyValue value={String(old)}
          currency={key === 'deposit' ? lease.deposit?.currency ?? lease.currency : lease.currency} />
          : key === 'index' ? indexNames[lease.index] : old}</small>}
        {key === 'index' ? <select {...attrs}>{Object.entries(indexNames).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select>
          : key === 'conditions' ? <textarea {...attrs} rows={3} maxLength={500} />
          : <input {...attrs} type={date ? 'date' : numeric ? 'number' : 'text'} min={numeric ? 1 : undefined}
            max={numeric ? key === 'dueDay' ? 31 : 120 : undefined} maxLength={amount ? 26 : 160}
            inputMode={amount ? 'decimal' : numeric ? 'numeric' : undefined} />}
      </div>;
    })}
    {options}
    <button className="button primary" type="submit">Confirmar datos del contrato</button>
  </form>;
}

export function StatementReview({ data, lease, hints, period, documentKey, options, save }: Review & { data: FinanceData; period: string }) {
  const [draft, setDraft] = useState(() => {
    const initial = statementDraft(data, lease, period, hints);
    return {...initial, total:inputMoney(initial.total), lines:initial.lines.map(l=>({...l, amount:inputMoney(l.amount)}))};
  });
  const candidates = availableCharges(data, lease, draft.period);
  const targets = draft.lines.filter(line => !line.skip && line.part !== 'credit');
  const patch = (changes: Partial<Statement>) => setDraft({...draft, ...changes});
  const update = (row:number, changes: Partial<Line>) => patch({lines:draft.lines.map(l => l.row === row ? {...l,...changes} : l)});
  const [preview, error] = (() => {
    try { return [compareCharges(data,lease,draft),null] as const; }
    catch (e) { return [null, (e as Error).message] as const; }
  })();
  const money = (value:bigint) => <MoneyValue value={decimal(value)} currency={lease.currency}/>;
  const reserved = preview?.values.filter(v => v.prior?.reserved && !v.prior.released) ?? [];
  const previousReserve = reserved.reduce((sum,v) => sum + cents(v.prior!.reserved!), 0n);
  const nextReserve = reserved.reduce((sum,v) => sum + v.amount, 0n);
  const expected = preview?.values.every(v=>v.estimate)
    ? preview.values.reduce((sum,v)=>sum+cents(v.estimate!),0n) : undefined;
  return <form className={styles.stack} autoComplete="off" onSubmit={e => {
    e.preventDefault();
    save(() => ({movements: statementChanges(data,lease,draft,documentKey)}));
  }}>
    {preview && <div className={styles.overview}>
      <span>Total de conceptos</span>
      <strong>{money(preview.total)}</strong>
      {expected !== undefined ? <div>Estimado · {money(expected)}<br/>
        Diferencia · {money(preview.total - expected)}</div>
        : <div>Hay conceptos sin estimación previa.</div>}
    </div>}
    {error && <p className="message warning">{error}</p>}
    {currencyCheck(lease,hints)}
    <div className={styles.columns}>
      <label>Período en Finanzas
        <input type="month" required value={draft.period} onChange={e => {
          const next = availableCharges(data,lease,e.target.value);
          patch({period:e.target.value,lines:draft.lines.map(l => matchCharge(l,next))});
        }}/>
      </label>
      <label>Vencimiento{ref(hints,'due')}<input type="date" value={draft.due} onChange={e=>patch({due:e.target.value})}/></label>
    </div>
    {hints.fields.period && <p className={hints.fields.period.value !== draft.period ? 'message warning' : ''}>
      Período del documento · {hints.fields.period.value}{ref(hints,'period')}. Revisá si coincide con tu período de cobro.
    </p>}
    <label>Inmobiliaria{ref(hints,'agency')}<input value={draft.provider} maxLength={160} onChange={e=>patch({provider:e.target.value})}/></label>
    <small>Los conceptos vinculados reemplazan sus estimaciones. Corregí las sugerencias antes de confirmar.</small>
    {draft.lines.map((line,i) => {
      const comparison = preview?.values.find(v=> v.line === line);
      const prior = candidates.find(m=>m.id===line.target);
      const estimate = prior?.amount ?? prior?.reference;
      const credit = line.part === 'credit';
      const number = i + 1;
      return <section key={line.row} className={styles.line}>
        <label className={styles.check}><input type="checkbox" checked={!line.skip} onChange={e=>update(line.row,{skip:!e.target.checked})}/>
          {line.skip ? 'Omitido · ' + (line.label || number) : 'Incluir concepto ' + number}{line.page ? ' · pág. ' + line.page : ''}
        </label>
        {!line.skip && <>
          <div className={styles.columns}>
            <label>Concepto<input required maxLength={160} value={line.label} onChange={e=>update(line.row,{label:e.target.value})}/></label>
            <label>Liquidación<input required inputMode="decimal" maxLength={26} value={line.amount}
              onChange={e=>update(line.row,{amount:e.target.value})}/></label>
          </div>
          <div className={styles.columns}>
            <label>Tipo<select value={line.part} onChange={e=>update(line.row, matchCharge({...line,part:e.target.value as Part},candidates))}>
              {Object.entries(parts).map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select></label>
            <label>{credit ? 'Descontar de' : 'Compromiso'}
              <select required value={line.target} onChange={e=>{
                const target = e.target.value;
                update(line.row,{target, joint:candidates.find(m=>m.id===target)?.housing?.joint ?? true});
              }}>
                <option value="">Revisar coincidencia</option>
                {!credit && <option value="new">Crear un concepto</option>}
                {credit ? targets.map(t=><option key={t.row} value={String(t.row)}>{t.label}</option>) :
                  candidates.map(m=><option key={m.id} value={m.id}>{m.label}{!m.housing ? ' · Sin vincular' : ''}</option>)}
              </select>
            </label>
          </div>
          {!credit && <>
            <div className={styles.summary}>
              <span>Estimado <strong>{estimate ? money(cents(estimate)) : 'Sin dato'}</strong></span>
              <span>Neto <strong>{comparison ? money(comparison.amount) : 'Pendiente'}</strong></span>
              <span>Diferencia <strong>{comparison && estimate ? money(comparison.amount - cents(estimate)) : 'Sin dato'}</strong></span>
            </div>
            {prior && <small>Se actualizará «{prior.label}»{prior.certainty === 'confirmed' && ' con importe ya confirmado'}.</small>}
            <label className={styles.check}><input type="checkbox" checked={line.joint} onChange={e=>update(line.row,{joint:e.target.checked})}/>Pagar junto con el alquiler</label>
          </>}
        </>}
      </section>;
    })}
    <button className="button secondary" type="button" disabled={draft.lines.length>=100} onClick={()=>patch({
      lines:[...draft.lines, {row:Math.max(0,...draft.lines.map(l=>l.row))+1, amount:'', label:'', part:'other', joint:true, target:'new'}],
    })}>Agregar concepto</button>
    <label>Total del documento{ref(hints,'total')}<input inputMode="decimal" maxLength={26} placeholder="Si figura en la liquidación"
      value={draft.total} onChange={e=>patch({total:e.target.value})}/></label>
    {preview && preview.difference !== null && <p className={preview.difference ? 'message warning' : styles.summary}>
      {preview.difference ? <>Revisá la diferencia con el documento · {money(preview.difference)}</> : 'El total coincide con los conceptos.'}
    </p>}
    {!!reserved.length && <div className={styles.line}>
      <label className={styles.check}>
        <input type="checkbox" checked={draft.adjust} onChange={e=>patch({adjust:e.target.checked})}/>
        Actualizar reservas vigentes al importe de cada concepto
      </label>
      <div className={styles.summary}>
        <span>Reserva actual <strong>{money(previousReserve)}</strong></span>
        <span>Al confirmar <strong>{money(draft.adjust ? nextReserve : previousReserve)}</strong></span>
        {draft.adjust && nextReserve !== previousReserve && (nextReserve > previousReserve ?
          <span>Se separan <strong>{money(nextReserve - previousReserve)}</strong></span> :
          <span>Se liberan <strong>{money(previousReserve - nextReserve)}</strong></span>)}
      </div>
    </div>}
    {options}
    <button type="submit" className="button primary" disabled={!preview || !!preview.difference}>Confirmar liquidación</button>
    <small>Quedará pendiente de pago. La liquidación no genera ningún débito.</small>
  </form>;
}
