'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addMonths, buenosAiresDate, financeSummary, financialPeriod, type FinanceChanges, type FinanceData } from '@salarivo/finance';
import { periodLabel } from './format';
import { usePrivacyMode } from './privacy-mode';
import { FinanceSettings } from './finance-settings';
import { type Editor, type Filters, type Panel, type Workspace } from './finance-controls';
import { FinanceAttachments, FinanceAttachmentsProvider, type AttachmentServices } from './finance-attachments';
import { rentIndex } from './finance-rent';
import { Leases } from './finance-leases';
import { FinanceDialog } from './finance-dialog';
import { Movements } from './finance-ledger';
import { Habits } from './finance-habits';
import { HabitImport } from './finance-habit-import';
import { Home, QuickActions } from './finance-home';
import { Analysis } from './finance-analysis';
import { Commitments } from './finance-commitments';
import ui from './finance-home.module.css';
import { Planning } from './finance-planning';
import { Accounts, Cards, Categories, Loans } from './finance-assets';
import styles from './finance.module.css';

const FinanceImport = lazy(() => import('./finance-import').then(m => ({ default: m.FinanceImport })));
const panels: Record<Panel, string> = {
  summary: 'Resumen', movements: 'Movimientos', accounts: 'Cuentas', cards: 'Tarjetas',
  leases: 'Alquileres', loans: 'Préstamos', commitments: 'Compromisos', analysis: 'Análisis', plan: 'Proyecciones', habits: 'Hábitos', habitImport: 'Cargar lista', categories: 'Categorías', import: 'Importar', settings: 'Ajustes',
};
const sections = [
  ['summary', 'Hoy', 'M3 10 12 3l9 7v11h-7v-7h-4v7H3Z'],
  ['movements', 'Actividad', 'M4 7h16l-4-4m4 14H4l4 4M4 7l4 4m12 6-4-4'],
  ['accounts', 'Cuentas', 'M20 9V5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h15v-6M3 9h18v6h-6V9m2 3h.5'],
  ['commitments', 'Pagos', 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-11 5 2 2 4-4'],
  ['analysis', 'Análisis', 'M3 21h18M6 17v-5m6 5V4m6 13V9'],
] as const;
const payments: Panel[] = ['commitments','cards','loans','leases'];
const insights: Panel[] = ['analysis','habits','plan'];
const currentPeriod = (data: FinanceData) => financialPeriod(buenosAiresDate(), data.settings);
type Props = AttachmentServices & {
  ownerId: string;
  onUploadReceipt: () => void;
  viewReceipt: Workspace['viewReceipt'];
};

export default function Finance(props: Props) {
  const [data, setData] = useState<FinanceData>();
  const [index,setIndex] = useState<{quotes:FinanceData['quotes'];pending:boolean}>();
  const icl = data?.leases.some(lease=>lease.index==='icl' && !['ended','archived','terminated'].includes(lease.status));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { api: request, ownerId } = props;
  // Session cookies can change in a second tab while this book is open.
  const api = useCallback<Props['api']>((path, init = {}) =>
    request(path, { ...init, headers: { ...init.headers, 'X-Finance-Owner': ownerId } }), [ownerId, request]);
  useEffect(() => {
    const controller = new AbortController();
    api<FinanceData>('/finance', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) {
        if (!Array.isArray(result.leases) || !Array.isArray(result.habits) || !Array.isArray(result.habitEvents)) { setFailed(true); return; }
        setData(result);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [api, attempt]);
  useEffect(()=>{
    if(!icl) return;
    const controller=new AbortController();
    const update=()=>api<{quotes:FinanceData['quotes'];pending:boolean}>('/finance/quotes/icl',{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted) setIndex(old=>value.pending && old ? {...old,pending:true}:value);})
      .catch(()=>{if(!controller.signal.aborted) setIndex(old=>({quotes:old?.quotes??[],pending:true}));});
    void update();
    const timer=window.setInterval(()=>void update(),3600000);
    return ()=>{window.clearInterval(timer);controller.abort();};
  },[api,icl]);
  const book=useMemo(()=>data && icl && index ? {...data,quotes:[...data.quotes,...index.quotes]}:data,[data,icl,index]);
  function refresh() {
    setFailed(false); setData(undefined); setAttempt(n => n + 1);
  }

  return book ? <FinanceAttachmentsProvider api={api} runSensitive={props.runSensitive} onBusyChange={props.onBusyChange}>
    {icl&&index?.pending&&<p className="message warning">Actualización de ICL pendiente. Revisá las fechas o cargá los niveles a mano.</p>}
    <Board {...props} api={api} data={book} setData={setData} refresh={refresh} />
  </FinanceAttachmentsProvider> :
    <div className="page">
      <header className="page-header"><h1>Finanzas</h1></header>
      {failed ? <div className="message error" role="alert">No pudimos consultar tus finanzas. <button type="button" className="text-button" onClick={refresh}>Reintentar</button></div>
        : <div className="panel empty-state" role="status"><div className="loader" aria-hidden="true" />Consultando cuentas y compromisos…</div>}
    </div>;
}

function Board({ data, api, onBusyChange, onUploadReceipt, viewReceipt, setData, refresh }: Props & {
  data: FinanceData; setData: (next: FinanceData) => void; refresh: () => void;
}) {
  const { enabled: hidden } = usePrivacyMode();
  const [panel, setPanel] = useState<Panel>('summary');
  const [filters, setFilters] = useState<Filters>({});
  const [editor, setEditor] = useState<Editor>();
  const [period, setPeriod] = useState(() => currentPeriod(data));
  const [importStarted, setImportStarted] = useState(false);
  const [alert, setAlert] = useState('');
  const [stale, setStale] = useState(false);
  const [saved, setSaved] = useState('');
  const [attach, setAttach] = useState<{movementIds?:string[]; paymentIds?:string[]; label:string}>();
  const [undo, setUndo] = useState<FinanceChanges>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const summary = useMemo(() => financeSummary(data, period), [data, period]);
  const rentals = useMemo(() => rentIndex(summary.allItems, data.payments), [summary, data.payments]);
  const title = useRef<HTMLHeadingElement>(null);

  async function save(changes: FinanceChanges, message = 'Cambios guardados') {
    if (inFlight.current || stale || hidden) return false;
    inFlight.current = true;
    setBusy(true); onBusyChange(true); setAlert(''); setSaved('');
    try {
      const next = await api<FinanceData>('/finance', {
        method: 'POST', body: JSON.stringify({ requestId: crypto.randomUUID(), revision: data.revision, changes }),
      });
      setData(next);
      if (changes.settings) {
        const updated = currentPeriod(next);
        setPeriod(selected => selected === summary.livePeriod ? updated : selected);
      }
      if (editor?.type === 'habit' && !editor.habit && changes.habits?.[0]) {
        navigate('habits',{habitId:changes.habits[0].id});
      }
      setEditor(undefined);
      const created = changes.movements?.[0];
      const reversible = editor?.type === 'entry' && !editor.item && created && changes.movements?.length === 1
        && !created.cancelled && (created.kind === 'expense' || created.kind === 'income') && !created.planId
        && !data.movements.some(m => m.id === created.id);
      setUndo(reversible ? {
        movements: next.movements.filter(m => m.id === created.id).map(m => ({ ...m, cancelled: true })),
        payments: next.payments.filter(p => p.movementId === created.id && !p.reversed).map(p => ({ ...p, reversed: true })),
      } : undefined);
      const paid = changes.payments?.filter(p => !p.reversed);
      setAttach(paid?.length && (paid.length === 1 || paid.every(p => p.rent)) ?
        {paymentIds:paid.map(p=>p.id), label:paid[0].rent ? 'pago de alquiler' : 'pago registrado'} :
        created && !created.cancelled && changes.movements?.length === 1 &&
          (editor?.type === 'entry' || editor?.type === 'reserve' || panel === 'leases' && created.housing?.part === 'service')
          ? {movementIds:[created.id], label:created.label} : undefined);
      setSaved(message);
      return true;
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : undefined;
      // Unknown network outcomes must be checked against the account before another write.
      if (status === 409 || !status || status >= 500) {
        setStale(true);
        setAlert(status === 409 ? 'Los datos cambiaron. Actualizá antes de volver a editar.'
          : 'No pudimos confirmar si se guardó. Actualizá y revisá los datos antes de repetir la operación.');
      } else setAlert(error instanceof Error ? error.message : 'No pudimos guardar los cambios.');
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false); onBusyChange(false);
    }
  }

  function changePeriod(value: string) {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value)) return;
    setPeriod(value); if (panel !== 'habits') setFilters(panel==='leases' && filters.leaseId ? {leaseId:filters.leaseId} : {}); setSaved('');
  }
  function navigate(next: Panel, nextFilters: Filters = {}, nextPeriod = period) {
    if (next === 'import') setImportStarted(true);
    changePeriod(next === 'summary' ? summary.livePeriod : nextPeriod);
    setPanel(next); setFilters(nextFilters);
    if (!stale) setAlert('');
    title.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }
  function open(entry: Editor) {
    if (busy || stale) return;
    if (!hidden) { setEditor(entry); setAlert(''); setSaved(''); }
  }
  const group = panel === 'habitImport' ? insights : payments.includes(panel) ? payments : insights.includes(panel) ? insights : undefined;
  const timed = !['summary', 'accounts', 'commitments', 'categories'].includes(panel) && !(panel === 'movements' && filters.allPeriods);
  const workspace: Workspace = { data, summary, period, save, busy, open, navigate, rentals, viewReceipt };
  const controls = { data, period, save, busy: busy || stale };
  const problem = alert && <div className="message error" role="alert">{alert}{' '}
    {stale && <button type="button" className="text-button" onClick={refresh}>Actualizar datos</button>}</div>;

  return <div className={`page finance-page ${styles.page}`} aria-busy={busy}>
    <header className={`page-header ${styles.header} ${timed ? ui.timed : ui.live}`}>
      <div><p className="eyebrow">Finanzas personales</p><h1 tabIndex={-1} ref={title}>{panel==='accounts'?'Cuentas y tarjetas':panels[panel]}</h1></div>
      {timed && <div className={styles.period}>
        <button type="button" className="icon-button" aria-label="Período anterior" onClick={() => changePeriod(addMonths(period, -1))}>‹</button>
        <label><span className="sr-only">Período financiero</span><span aria-hidden="true" className={styles.shortPeriod}>{periodLabel(period).slice(0,3)} {period.slice(0,4)}</span>
          <input type="month" value={period} onChange={e => changePeriod(e.target.value)} /></label>
        <button type="button" className="icon-button" aria-label="Período siguiente" onClick={() => changePeriod(addMonths(period, 1))}>›</button>
      </div>}
    </header>
    <nav aria-label="Secciones financieras" className={ui.navigation}>
      <div className={ui.destinations}>
        {sections.map(([key, label, icon]) => <button key={key} type="button" aria-label={panels[key]}
          aria-current={(group?.[0] ?? panel) === key ? 'page' : undefined} disabled={busy}
          onClick={() => navigate(key)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
          <span className={ui.full}>{panels[key]}</span><span className={ui.short}>{label}</span>
        </button>)}
      </div>
      <label className={ui.more}><span className="sr-only">Sección de finanzas</span>
        <span aria-hidden="true"><span className={ui.short}>{timed ? panels[panel] : 'Más opciones'}</span><span className={ui.full}>Más opciones</span> ▾</span>
        <select disabled={busy} value={panel} onChange={e => navigate(e.target.value as Panel)}>
          {Object.entries(panels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
    </nav>
    {group && <div role="group" aria-label="Vistas" className={ui.tabs}>{group.map(key =>
      <button key={key} aria-pressed={key === panel} onClick={() => navigate(key,filters.currency ? {currency:filters.currency} : {})}>{key === 'commitments' ? 'Todo' : key === 'plan' ? 'Proyecciones' : panels[key]}</button>)}</div>}
    {timed && period !== summary.livePeriod && <button className="text-button" onClick={() => changePeriod(summary.livePeriod)}>Volver a {periodLabel(summary.livePeriod)}</button>}
    {hidden && <div className="message warning" role="status">Los importes están ocultos. Para editar, importar o exportar, activá “Mostrar importes”.</div>}
    {problem && !editor && problem}
    {saved && <div role="status" className={styles.saved}>{saved && !hidden ? saved : 'Cambios guardados'}{attach && !hidden && <FinanceAttachments {...attach} />}{undo && !hidden && <button className="text-button" onClick={() => void save(undo, 'Registro anulado')}>Deshacer</button>} <button type="button" className="icon-button" aria-label="Cerrar aviso" onClick={() => setSaved('')}>×</button></div>}
    <fieldset className={styles.body} disabled={busy || stale}>
      {panel === 'summary' && <Home {...workspace} />}
      {panel === 'movements' && !hidden && <QuickActions {...workspace} />}
      {panel === 'commitments' && <Commitments {...workspace} filters={filters} key={JSON.stringify(filters)} />}
      {panel === 'analysis' && <Analysis {...workspace} filters={filters} key={period} />}
      {panel === 'movements' && <Movements key={period + JSON.stringify(filters)} {...workspace} filters={filters} onUploadReceipt={onUploadReceipt} />}
      {panel === 'accounts' && <Accounts {...workspace} focusId={filters.accountId} key={filters.accountId} />}
      {panel === 'cards' && <Cards {...workspace} />}
      {panel === 'leases' && <Leases {...workspace} filters={filters} key={period+JSON.stringify(filters)}/>}
      {panel === 'loans' && <Loans {...workspace} />}
      {panel === 'habits' && <Habits {...workspace} filters={filters} key={filters.habitId} />}
      {panel === 'habitImport' && !hidden && <HabitImport {...workspace} filters={filters} />}
      {panel === 'plan' && <Planning {...workspace} key={period} filters={filters} />}
      {panel === 'categories' && <Categories {...workspace} />}
      {importStarted && <div hidden={panel !== 'import'}><Suspense fallback={<p role="status">Cargando importador…</p>}><FinanceImport {...workspace} busy={busy || stale} /></Suspense></div>}
      {panel === 'settings' && !hidden && <FinanceSettings {...controls} api={api} />}
    </fieldset>
    {editor && !hidden && <FinanceDialog key={editor.type} {...workspace} editor={editor} problem={problem} close={() => {
      setEditor(undefined); if (!stale) setAlert('');
    }} />}
  </div>;
}
