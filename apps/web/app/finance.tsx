'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addMonths, buenosAiresDate, financeSummary, financialPeriod, type FinanceChanges, type FinanceData } from '@salarivo/finance';
import { periodLabel } from './format';
import { usePrivacyMode } from './privacy-mode';
import { FinanceSettings } from './finance-settings';
import { type Editor, type Filters, type Panel, type Workspace } from './finance-controls';
import { FinanceDialog } from './finance-dialog';
import { Overview, Movements } from './finance-ledger';
import { Planning } from './finance-planning';
import { Accounts, Cards, Categories, Loans } from './finance-assets';
import styles from './finance.module.css';

const FinanceImport = lazy(() => import('./finance-import').then(m => ({ default: m.FinanceImport })));
const panels: Record<Panel, string> = {
  summary: 'Resumen', movements: 'Movimientos', accounts: 'Cuentas', cards: 'Tarjetas',
  loans: 'Préstamos', plan: 'Proyecciones', categories: 'Categorías', import: 'Importar', settings: 'Ajustes',
};
const currentPeriod = (data: FinanceData) => data.settings[0]?.basePeriod ?? financialPeriod(buenosAiresDate(), data.settings);
type Props = {
  ownerId: string;
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  onBusyChange: (busy: boolean) => void;
  onUploadReceipt: () => void;
};

export default function Finance(props: Props) {
  const [data, setData] = useState<FinanceData>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { api: request, ownerId } = props;
  // Session cookies can change in a second tab while this book is open.
  const api = useCallback<Props['api']>((path, init = {}) =>
    request(path, { ...init, headers: { ...init.headers, 'X-Finance-Owner': ownerId } }), [ownerId, request]);
  useEffect(() => {
    const controller = new AbortController();
    api<FinanceData>('/finance', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [api, attempt]);
  function refresh() {
    setFailed(false); setData(undefined); setAttempt(n => n + 1);
  }

  return data ? <Board {...props} api={api} data={data} setData={setData} refresh={refresh} /> :
    <div className="page">
      <header className="page-header"><h1>Finanzas</h1></header>
      {failed ? <div className="message error" role="alert">No pudimos consultar tus finanzas. <button type="button" className="text-button" onClick={refresh}>Reintentar</button></div>
        : <div className="panel empty-state" role="status"><div className="loader" aria-hidden="true" />Consultando cuentas y compromisos…</div>}
    </div>;
}

function Board({ data, api, onBusyChange, onUploadReceipt, setData, refresh }: Props & {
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
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const summary = useMemo(() => financeSummary(data, period), [data, period]);
  const title = useRef<HTMLHeadingElement>(null);

  async function save(changes: FinanceChanges) {
    if (inFlight.current || stale || hidden) return false;
    inFlight.current = true;
    setBusy(true); onBusyChange(true); setAlert(''); setSaved(false);
    try {
      const next = await api<FinanceData>('/finance', {
        method: 'POST', body: JSON.stringify({ requestId: crypto.randomUUID(), revision: data.revision, changes }),
      });
      setData(next);
      if (changes.settings) {
        const updated = currentPeriod(next);
        setPeriod(selected => selected === summary.currentPeriod ? updated : selected);
      }
      setEditor(undefined);
      setSaved(true);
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
    setPeriod(value); setFilters({}); setSaved(false);
  }
  function navigate(next: Panel, nextFilters: Filters = {}, nextPeriod = period) {
    if (next === 'import') setImportStarted(true);
    changePeriod(nextPeriod);
    setPanel(next); setFilters(nextFilters);
    if (!stale) setAlert('');
    title.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }
  function open(entry: Editor) {
    if (busy || stale) return;
    if (!hidden) { setEditor(entry); setAlert(''); setSaved(false); }
  }
  const workspace: Workspace = { data, summary, period, save, busy, open, navigate };
  const controls = { data, period, save, busy: busy || stale };
  const problem = alert && <div className="message error" role="alert">{alert}{' '}
    {stale && <button type="button" className="text-button" onClick={refresh}>Actualizar datos</button>}</div>;

  return <div className={`page finance-page ${styles.page}`} aria-busy={busy}>
    <header className={`page-header ${styles.header}`}>
      <div><p className="eyebrow">Finanzas personales</p><h1 tabIndex={-1} ref={title}>{panels[panel]}</h1></div>
      <div className={styles.period}>
        <button type="button" className="icon-button" aria-label="Período anterior" onClick={() => changePeriod(addMonths(period, -1))}>‹</button>
        <label><span className="sr-only">Período financiero</span><span aria-hidden="true" className={styles.shortPeriod}>{periodLabel(period).slice(0,3)} {period.slice(0,4)}</span>
          <input type="month" value={period} onChange={e => changePeriod(e.target.value)} /></label>
        <button type="button" className="icon-button" aria-label="Período siguiente" onClick={() => changePeriod(addMonths(period, 1))}>›</button>
      </div>
    </header>
    <nav aria-label="Secciones financieras" className={styles.nav}>
      {Object.entries(panels).map(([key, name]) => <button key={key} type="button" aria-current={panel === key ? 'page' : undefined}
        onClick={() => navigate(key as Panel)}>{name}</button>)}
      <label><span className="sr-only">Sección de finanzas</span><select value={panel} onChange={e => navigate(e.target.value as Panel)}>
        {Object.entries(panels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
    </nav>
    {period !== summary.currentPeriod && <button className="text-button" onClick={() => changePeriod(summary.currentPeriod)}>Volver a {periodLabel(summary.currentPeriod)}</button>}
    {hidden && <div className="message warning" role="status">Los importes están ocultos. Para editar, importar o exportar, activá “Mostrar importes”.</div>}
    {problem && !editor && problem}
    {saved && <div role="status" className={styles.saved}>Cambios guardados <button type="button" className="icon-button" aria-label="Cerrar aviso" onClick={() => setSaved(false)}>×</button></div>}
    <fieldset className={styles.body} disabled={busy || stale}>
      {(panel === 'summary' || panel === 'movements') && !hidden && <div className={styles.quick}>
        <button type="button" className="button primary" onClick={() => open({ type: 'entry', kind: 'expense' })}>+ Gasto</button>
        <button type="button" className="button secondary" onClick={() => open({ type: 'entry', kind: 'income' })}>+ Ingreso</button>
        <button type="button" className="button secondary" onClick={() => data.accounts.some(a => !a.archived) ? open({ type: 'balance' }) : open({ type: 'account' })}>Saldo</button>
        <button type="button" className="button secondary" onClick={() => data.cards.some(c => !c.archived) ? open({ type: 'entry', kind: 'purchase' }) : open({ type: 'card' })}>Tarjeta</button>
      </div>}
      {panel === 'summary' && <Overview {...workspace} />}
      {panel === 'movements' && <Movements key={period + JSON.stringify(filters)} {...workspace} filters={filters} onUploadReceipt={onUploadReceipt} />}
      {panel === 'accounts' && <Accounts {...workspace} />}
      {panel === 'cards' && <Cards {...workspace} />}
      {panel === 'loans' && <Loans {...workspace} />}
      {panel === 'plan' && <Planning {...workspace} key={period} />}
      {panel === 'categories' && <Categories {...workspace} />}
      {importStarted && <div hidden={panel !== 'import'}><Suspense fallback={<p role="status">Cargando importador…</p>}><FinanceImport {...controls} /></Suspense></div>}
      {panel === 'settings' && !hidden && <FinanceSettings {...controls} api={api} />}
    </fieldset>
    {editor && !hidden && <FinanceDialog {...workspace} editor={editor} problem={problem} close={() => {
      setEditor(undefined); if (!stale) setAlert('');
    }} />}
  </div>;
}
