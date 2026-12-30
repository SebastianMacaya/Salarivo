'use client';
import { MoneyRoute } from './finance-route';

import { useEffect, useMemo, useRef, useState } from 'react';
import { isCreditCard, type Currency, type FinanceData } from '@salarivo/finance';
import { money, periodLabel, timestampLabel } from './format';
import { usePrivacyMode } from './privacy-mode';
import { id, type Workspace } from './finance-controls';
import { BrandMark, NetworkMark, orderedProducts } from './finance-identity';
import { SourcePicker } from './finance-source-picker';
import { suggestStatementCard } from './finance-card-match';
import {
  columns, inferHeader, inferMapping, lineKinds, sheetLines,
  type Column, type LineKind, type Mapping, type PdfPreview,
} from './finance-import-lines';
import { readFinanceFile } from './finance-import-read';
import {
  prepareImport, compareLines, reviewLines, type Edit, type Origin, type ReviewedLine,
} from './finance-import-review';
import type { Sheet } from './finance-import-xlsx';
import styles from './finance-import.module.css';

type Props = Workspace;
type FileReview = Awaited<ReturnType<typeof readFinanceFile>>;
type Book = Extract<FileReview, { source: 'xlsx' }>;
type ReviewProps = Props & Origin & { cardId: string; preview: PdfPreview };
const perPage = 15;

export function FinanceImport(props: Props) {
  const { enabled } = usePrivacyMode();
  const [file, setFile] = useState<FileReview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [card, setCard] = useState('');
  const [pendingId, setPendingId] = useState('');
  const request = useRef<AbortController | null>(null);
  const cards = orderedProducts(props.data.cards.filter(item => !item.archived && isCreditCard(item)));
  const pdf = file?.source === 'pdf' ? file : undefined;
  const hint = pdf?.identity;
  const match = hint && suggestStatementCard(props.data.cards, hint);
  const suggested = match?.suggested;
  const cardId = cards.find(item => item.id === pendingId)?.id ?? cards.find(item => item.id === card)?.id
    ?? (!pdf && cards.length === 1 ? cards[0]!.id : '');
  const choose = (value: string) => { setCard(value); setPendingId(''); };
  const suffix = (last4?: string) => last4 && !props.data.settings[0]?.hideLast4 ? ' · •••• ' + last4 : '';
  const label = [hint?.bank, 'Visa'].filter(Boolean).join(' ');
  useEffect(() => () => request.current?.abort(), []);

  function create() {
    const key = id();
    setCard(cardId);
    setPendingId(key);
    props.open({ type: 'card', draft: {
      id: key, kind: 'credit', label: hint ? label : undefined, network: hint?.network,
      institutionId: hint?.institutionId, bank: hint?.bank, last4: hint?.last4,
      close: pdf?.preview.close, due: pdf?.preview.due,
    } });
  }

  async function read(input: File) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setFile(undefined); setBusy(true); setError('');
    try {
      const result = await readFinanceFile(input, controller.signal);
      if (controller.signal.aborted) return;
      if (result.source === 'pdf') {
        const suggestion = suggestStatementCard(props.data.cards, result.identity).suggested;
        // A prior choice must never carry over to an ambiguous or unrelated file.
        if (suggestion?.id !== (pendingId || card)) choose('');
      }
      setFile(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof Error ? error.message : '';
      setError(code === 'NO_TEXT' ? 'Este PDF no tiene texto legible. Probá con el original digital o una planilla. No lo enviamos a servicios de OCR.'
        : code === 'SIZE' ? 'Elegí un archivo no vacío de hasta 10 MB.'
        : code === 'PDF_TOO_LARGE' ? 'Este PDF supera el límite de texto o de 3000 filas. Probá con un solo resumen.'
        : code === 'UNSUPPORTED_STATEMENT' ? 'No identificamos un resumen Visa. Verificá que sea el original con texto.'
        : 'No pudimos abrir el archivo. Usá un XLSX sin macros o un resumen Visa PDF digital, sin contraseña y de hasta 32 páginas.');
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  if (enabled) return null;
  return <div className={styles.root}>
    <section className="panel">
      <h2>Consumos de tarjeta</h2>
      <p>El archivo se lee en este dispositivo. Sólo se guardan los datos que confirmes y las referencias para evitar duplicados. Si salís de Finanzas se descarta la vista previa.</p>
      <div className={styles.fields}>
          {!!cards.length && <SourcePicker workspace={props} value={cardId} cards={cards} onChange={choose}
            label="Tarjeta de crédito" name="card" empty="Elegí una tarjeta" disabled={busy || props.busy} />}
          <label>Excel o Visa PDF · hasta 10 MB<input type="file" disabled={busy || props.busy}
            accept=".xlsx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={event => {
              const input = event.target.files?.[0];
              event.target.value = '';
              if (input) void read(input);
            }} /></label>
      </div>
      {hint && <div className={styles.totals} role="status">
        <div className={styles.actions}>
          <BrandMark entity={{ label, institutionId: hint.institutionId }} size={36} />
          <strong>{label}{suffix(hint.last4)}</strong>
          <NetworkMark network={hint.network} />
        </div>
        {hint.plastics.length > 0 && <span>{hint.plastics.map((p, index) =>
          (p.role ?? 'Plástico ' + (index + 1)) + suffix(p.last4)).join(' · ')}</span>}
        {suggested && <span>Posible coincidencia con <b>{suggested.label}{suffix(suggested.last4)}</b>{suggested.archived && ' · Archivada'}.</span>}
        {!suggested && <span>{hint.ambiguous || match && match.candidates.length > 1
          ? 'Hay varias posibilidades. Elegí la tarjeta titular para revisar el resumen.'
          : 'Revisá la entidad y elegí la tarjeta titular o creala.'}</span>}
        {suggested && suggested.id !== cardId && <button type="button" className="button secondary" disabled={props.busy}
          onClick={() => suggested.archived ? props.open({ type: 'card', card: suggested }) : choose(suggested.id)}>
          {suggested.archived ? 'Revisar tarjeta archivada' : 'Usar esta tarjeta'}
        </button>}
        {cardId && !match?.candidates.some(item => item.id === cardId) &&
          <span className={styles.warning}>Los datos de la tarjeta elegida difieren del PDF. Verificá la selección antes de confirmar.</span>}
      </div>}
      {!cards.length && <p role="status">Podés leer primero el PDF para completar la tarjeta de crédito.</p>}
      <button type="button" className="text-button" disabled={busy || props.busy} onClick={create}>
        {hint ? 'Crear tarjeta desde el resumen' : 'Agregar tarjeta'}
      </button>
      {busy && <p role="status">Leyendo el archivo…</p>}
      {error && <p role="alert" className="message error">{error}</p>}
      {(file || busy) && <button type="button" className="text-button"
        onClick={() => { request.current?.abort(); setBusy(false); setFile(undefined); }}>Descartar vista previa</button>}
    </section>
    {file && cardId && (file.source === 'xlsx'
      ? <Excel {...props} book={file} cardId={cardId} key={cardId} />
      : <Review {...props} cardId={cardId} preview={file.preview} source="pdf" sourceId={file.sourceId} key={cardId + props.period} />)}
  </div>;
}

function Excel(props: Props & { book: Book; cardId: string }) {
  const { book } = props;
  const [index, setIndex] = useState(book.workbook.sheets[0]!.index);
  const [sheet, setSheet] = useState<Sheet>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    book.workbook.open(index).then(result => {
      if (live) setSheet(result);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [book, index]);
  return <>
    <section className="panel">
      <label>Hoja de Excel<select value={index} onChange={event => {
        setSheet(undefined); setFailed(false); setIndex(Number(event.target.value));
      }}>
        {book.workbook.sheets.map(item => <option key={item.index} value={item.index}>{item.name}</option>)}
      </select></label>
      {failed && <p role="alert">No se pudo leer esta hoja. Probá con una tabla de hasta 3000 filas y 80 columnas.</p>}
      {!sheet && !failed && <p role="status">Leyendo la hoja…</p>}
      {sheet && !sheet.rows.length && <p role="status">No encontramos filas de datos.</p>}
      {!!sheet?.formulas && <p role="status">Celdas con fórmulas omitidas · {sheet.formulas}. Podés importar una copia con valores.</p>}
    </section>
    {sheet && sheet.rows.length > 0 && <MappingStep {...props} sheet={sheet} index={index} />}
  </>;
}

function MappingStep(props: Props & { book: Book; cardId: string; sheet: Sheet; index: number }) {
  const { book, index, sheet } = props;
  const [header, setHeader] = useState(() => inferHeader(sheet));
  const [mapping, setMapping] = useState<Mapping>(() => inferMapping(sheet.rows[header]!));
  const [preview, setPreview] = useState<PdfPreview>();
  const headings = sheet.rows[header]!.cells;
  const example = sheet.rows[header + 1]?.cells;
  const count = sheet.rows.reduce((max, item) => Math.max(max, item.cells.length), headings.length);
  const amounts = mapping.amount !== undefined;
  const separate = mapping.ars !== undefined || mapping.usd !== undefined;
  const mapped = Object.values(mapping).filter(value => value !== undefined);
  const unique = new Set(mapped).size === mapped.length;
  const ready = mapping.label !== undefined && amounts !== separate && unique;
  return <>
    <section className="panel">
      <h2>Columnas de la planilla</h2>
      {!preview ? <>
        <label>Fila de encabezados<select value={header} onChange={event => {
          const next = Number(event.target.value); setHeader(next); setMapping(inferMapping(sheet.rows[next]!));
        }}>
          {sheet.rows.slice(0, 100).map((item, n) => <option key={item.row} value={n}>
            {item.row} · {item.cells.filter(Boolean).join(' · ').slice(0, 80)}
          </option>)}
        </select></label>
        <p>Elegí una columna de importe con moneda o columnas separadas en pesos y dólares. A la derecha del encabezado ves un ejemplo.</p>
        <div className={styles.fields}>
          {(Object.keys(columns) as Column[]).map(key => <label key={key}>{columns[key]}
            <select value={mapping[key] ?? ''} onChange={event => setMapping({ ...mapping, [key]: event.target.value === '' ? undefined : Number(event.target.value) })}>
              <option value="">Sin columna</option>
              {Array.from({ length: count }, (_, n) => <option key={n} value={n}>
                {n + 1}. {headings[n]?.slice(0, 48) || 'Sin título'} {example?.[n] ? '· ' + example[n].slice(0, 40) : ''}
              </option>)}
            </select>
          </label>)}
        </div>
        {!ready && <p role="status">{!unique ? 'Cada columna se puede usar una sola vez.'
          : 'Elegí una descripción y un único formato de importes.'}</p>}
        <button type="button" className="button primary" disabled={!ready}
          onClick={() => setPreview({ lines: sheetLines(sheet, index, header, mapping) })}>Revisar filas</button>
      </> : <button type="button" className="text-button" onClick={() => setPreview(undefined)}>Volver a elegir columnas</button>}
    </section>
    {preview && <Review {...props} preview={preview} source="xlsx" sourceId={book.sourceId} key={props.period} />}
  </>;
}

function Review({ data, period, cardId, busy, save, source, sourceId, preview }: ReviewProps) {
  const [historical, setHistorical] = useState(true);
  const [close, setClose] = useState(preview.close ?? '');
  const [due, setDue] = useState(preview.due ?? '');
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [problem, setProblem] = useState('');
  const [undo, setUndo] = useState<{ revision: number; records: ReturnType<typeof prepareImport> }>();
  const options = useMemo(() => ({ period, source, sourceId, cardId, historical, close, due }), [period, source, sourceId, cardId, historical, close, due]);
  const rows = useMemo(() => reviewLines(data, preview.lines, edits, options), [data, preview, edits, options]);
  const chosen = rows.filter(row => row.action !== 'skip');
  const pending = rows.filter(row => !row.existing && row.kind !== 'subtotal' && (row.warning || row.action === 'skip'));
  const visible = filter === 'review' ? pending : filter === 'selected' ? chosen : rows;
  const pages = Math.ceil(visible.length / perPage);
  const current = Math.max(0, Math.min(page, pages - 1));
  const slice = visible.slice(current * perPage, (current + 1) * perPage);
  const selectedCount = chosen.reduce((n, row) => n + 1 + (!historical && row.project && row.kind === 'installment' && row.action === 'new'
    ? Math.max(0, (row.total ?? 0) - (row.installment ?? 0)) : 0), 0);

  function change(key: string, edit: Edit) {
    setProblem('');
    setEdits(values => ({ ...values, [key]: { ...values[key], ...edit } }));
  }
  async function submit() {
    setProblem('');
    let records: ReturnType<typeof prepareImport>;
    try { records = prepareImport(rows, options); }
    catch (error) { setProblem(error instanceof Error ? error.message : 'Revisá la selección.'); return; }
    if (!await save(records)) return;
    const onlyNew = !records.movements.some(item => data.movements.some(existing => existing.id === item.id));
    setUndo(onlyNew ? { records, revision: data.revision + 1 } : undefined);
    setEdits(Object.fromEntries(Object.entries(edits).filter(([key]) => !chosen.some(row => row.key === key))));
    setFilter('all'); setPage(0);
  }
  if (!rows.length) return <div className="panel" role="status">No se encontraron movimientos. Revisá el formato o elegí otro archivo.</div>;
  return <>
    <section className="panel">
      <h2>Revisá el resumen{preview.bank && ' · ' + preview.bank}</h2>
      <p>Período asignado a las filas elegidas <strong>{periodLabel(period)}</strong>. Si lo cambiás arriba, la selección y las correcciones sin guardar se reinician.</p>
      <div className={styles.fields}>
        <label>Cierre<input type="date" value={close} onChange={event => setClose(event.target.value)} /></label>
        <label>Vencimiento<input type="date" value={due} onChange={event => setDue(event.target.value)} /></label>
        <label>Uso de datos nuevos<select value={historical ? 'history' : 'current'} onChange={event => setHistorical(event.target.value === 'history')}>
          <option value="history">Historial sin proyectar deuda</option>
          <option value="current">Incluir en la proyección</option>
        </select></label>
      </div>
      {due && !due.startsWith(period) && <p className="message warning">El vencimiento corresponde a otro mes. Verificá que el período elegido sea el que querés presupuestar.</p>}
      <p>Podés conciliar cada pago detectado con un pago registrado o guardar la referencia sin debitar tu cuenta. El resumen y los totales de control requieren selección explícita.</p>
      <div className={styles.fields}>
        {(['ARS','USD'] as Currency[]).map(currency => {
          if (!rows.some(item => item.currency === currency)) return null;
          const totals = compareLines(rows, currency);
          return <div key={currency} className={styles.totals}>
            <strong>{money(totals.selected, currency)}</strong>
            <span>Consumos seleccionados o ya importados, netos de reintegros</span>
            <span>Detectados en el archivo · {money(totals.detected, currency)}</span>
            {totals.difference !== null ? <span>Control · {money(totals.controls[0], currency)}<br />Diferencia · {money(totals.difference, currency)}</span>
              : <span>Sin un total de control único. Revisión parcial.</span>}
          </div>;
        })}
      </div>
      <p>{rows.length} filas · {pending.length} para revisar · {rows.filter(row => !!row.existing).length} ya importadas</p>
      <div className={styles.fields}>
        <label>Mostrar<select value={filter} onChange={event => { setFilter(event.target.value); setPage(0); }}>
          <option value="all">Todas las filas</option><option value="review">Para revisar</option><option value="selected">Seleccionadas</option>
        </select></label>
        <button type="button" className="button secondary" onClick={() => setEdits(values => Object.fromEntries(
          rows.map(row => [row.key, { ...values[row.key], action: 'skip' }]),
        ))}>Quitar selección</button>
        <button type="button" className="button secondary" onClick={() => setEdits(values => {
          const next = { ...values };
          for (const row of slice) {
            if (!row.warning && !row.existing && !['statement', 'payment', 'control'].includes(row.kind)) next[row.key] = { ...next[row.key], action: 'new' };
          }
          return next;
        })}>Elegir filas claras de esta página</button>
      </div>
      <div className={styles.rows}>
        {slice.map(row => <Row key={row.key} row={row} data={data} historical={historical} edit={edit => change(row.key, edit)} />)}
      </div>
      {!slice.length && <p>Sin filas para este filtro.</p>}
      {pages > 1 && <div className={styles.actions}>
        <button type="button" className="button secondary" disabled={!current} onClick={() => setPage(current - 1)}>Anterior</button>
        <span>{current + 1} de {pages}</span>
        <button type="button" className="button secondary" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Siguiente</button>
      </div>}
      {problem && <p className="message error" role="alert">{problem}</p>}
      {selectedCount > 300 && <p role="status">Elegí hasta 300 registros por tanda. Podés quitar la selección y elegir por página.</p>}
      <div className={styles.actions}>
        <button type="button" className="button primary" disabled={busy || !chosen.length || selectedCount > 300} onClick={() => void submit()}>
          {busy ? 'Guardando…' : 'Confirmar selección (' + selectedCount + ')'}</button>
        {undo && undo.revision === data.revision && <button type="button" className="button secondary" disabled={busy} onClick={async () => {
          if (await save({
            movements: undo.records.movements.map(row => ({
              ...row, cancelled: true, ...(row.paymentId && { paymentId: undefined, reconciled: false }),
            })),
            categories: undo.records.categories.map(row => ({ ...row, archived: true })),
          })) setUndo(undefined);
        }}>Deshacer última importación</button>}
      </div>
    </section>
  </>;
}

function Row({ row, data, historical, edit }: {
  row: ReviewedLine; data: FinanceData; historical: boolean; edit: (value: Edit) => void;
}) {
  const location = row.key.replace(/^s(\d+)r(\d+)c(\d+)$/, 'Hoja $1 · fila $2 · col. $3')
    .replace(/^p(\d+)r/, 'Pág. $1 · línea ').replace(/[AU]$/, '');
  const existing = row.existing;
  const target = row.matches.find(m => m.id === row.action.replace(/^replace:/, ''));
  const readonly = existing && !existing.cancelled;
  const detail = !['payment', 'control', 'statement', 'subtotal'].includes(row.kind);
  return <article className={styles.row}>
    <div className={styles.line}>
      <div>
        <small>{location} · {lineKinds[row.kind]} {row.period && '· ' + row.period}</small>
        {(existing || target) && <MoneyRoute data={data} record={(existing ?? target)!}/>}
        <strong>{row.label || 'Sin descripción'}</strong>
        <span>{row.date && row.date.split('-').reverse().join('/') + ' · '}{row.amountValue && row.currency ? money(row.amountValue, row.currency) : 'Importe o moneda por revisar'}
          {row.installment && ' · ' + row.installment + '/' + (row.total || '?')}</span>
        {row.warning && <span className={styles.warning}>{row.warning}</span>}
        {detail && <small>{existing ? 'Guardado' : 'Categoría'} · {!existing && row.categoryId === 'create'
          ? 'Crear ' + row.category : data.categories.find(c => c.id === (existing ? existing.categoryId : row.categoryId))?.label || 'Sin clasificar'}</small>}
        {existing && <small>{existing.label} · {existing.period} · {money(existing.amount, existing.currency)}</small>}
      </div>
      {!readonly && row.kind !== 'subtotal' && <label>Acción<select value={row.action} onChange={event => edit({ action: event.target.value, markBilled: false })}>
        <option value="skip">Omitir</option>
        {existing?.cancelled ? <option value="restore">Restaurar original corregido</option> : <>
          {!(row.kind === 'statement' && row.matches.length) && <option value="new">
            {row.kind === 'payment' ? 'Guardar referencia' : row.matches.length ? 'Crear otro movimiento' : 'Importar'}
          </option>}
          {row.manual.map(({payment, statement}) => <option key={payment.id} value={'payment:' + payment.id}>
            Conciliar pago · {timestampLabel(payment.at)} · {money(payment.amount, statement.currency)} · {statement.label} · {statement.period}
          </option>)}
          {row.matches.flatMap(target => {
            const title = target.label + ' · ' + target.period + ' · ' + money(target.amount, target.currency);
            return [
              <option key={target.id} value={target.id}>Vincular a {title}</option>,
              target.certainty !== 'confirmed' && target.kind === row.kind && !target.splits?.length &&
                <option key={'replace' + target.id} value={'replace:' + target.id}>Confirmar y actualizar importe de {title}</option>,
            ];
          })}
        </>}
      </select></label>}
    </div>
    {target?.unbilled && <label className={styles.check}>
      <input type="checkbox" checked={!!row.markBilled} onChange={event => edit({ markBilled: event.target.checked })} />
      Confirmo que ya está incluido en el resumen de esta tarjeta
    </label>}
    {!existing && <details>
      <summary>Revisar y corregir</summary>
      <div className={styles.fields}>
        <label>Descripción<input maxLength={160} value={row.label} onChange={event => edit({ label: event.target.value, action: 'skip' })} /></label>
        <label>Tipo<select value={row.kind} onChange={event => edit({ kind: event.target.value as LineKind, action: 'skip' })}>
          {(Object.keys(lineKinds) as LineKind[]).map(key => <option key={key} value={key}>{lineKinds[key]}</option>)}
        </select></label>
        <label>Importe positivo<input inputMode="decimal" maxLength={32} value={row.amount} onChange={event => edit({ amount: event.target.value, action: 'skip' })} /></label>
        <label>Moneda<select value={row.currency} onChange={event => edit({ currency: event.target.value as Currency, action: 'skip' })}>
          <option value="">Elegí la moneda</option><option>ARS</option><option>USD</option>
        </select></label>
        <label>Fecha<input type="date" value={row.date} onChange={event => edit({ date: event.target.value, warning: undefined, action: 'skip' })} /></label>
        <label>Titular o adicional<input maxLength={160} value={row.holder ?? ''} onChange={event => edit({ holder: event.target.value })} /></label>
        {detail && <label>Categoría{row.category && ' · ' + row.category}
          <select value={row.categoryId ?? ''} onChange={event => edit({ categoryId: event.target.value })}>
            <option value="">Sin clasificar</option>
            {row.canCreateCategory && <option value="create">Crear «{row.category}» para esta compra</option>}
            {data.categories.filter(item => !item.archived).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>}
        {row.kind === 'installment' && <>
          <label>Cuota actual<input type="number" min={1} max={240} value={row.installment ?? ''} onChange={event => edit({ installment: Number(event.target.value) || undefined })} /></label>
          <label>Total de cuotas<input type="number" min={1} max={240} value={row.total ?? ''} onChange={event => edit({ total: Number(event.target.value) || undefined })} /></label>
          {!historical && row.action === 'new' && <label className={styles.check}>
            <input type="checkbox" checked={!!row.project} onChange={event => edit({ project: event.target.checked })} />Proyectar las siguientes con este importe
          </label>}
        </>}
      </div>
      <p>Al vincular se conserva la clasificación previa. Para guardar una corrección de esta fila elegí la acción arriba.</p>
    </details>}
  </article>;
}
