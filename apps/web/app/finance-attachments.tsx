'use client';

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { attachmentFile, AttachmentError } from './finance-attachments-file';
import { timestampLabel } from './format';
import { usePrivacyMode } from './privacy-mode';
import { ResponsiveDialog } from './responsive-dialog';
import { uploadFile, type AuthorizedUpload } from './storage-upload';
import styles from './finance-attachments.module.css';

export type AttachmentServices = {
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  runSensitive: (action: () => Promise<void>) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
};

type Target = { movementIds: string[]; paymentIds: string[]; leaseIds: string[] };
type Selection = Target & { label: string };
type Attachment = Target & {
  id: string; kind: keyof typeof kinds; textAvailable?: boolean; createdAt: string; size: number;
  status: 'pending' | 'ready' | 'rejected';
};
export type AttachmentList = { attachments: Attachment[]; maxBytes: number; maxTargets: number };
export const attachmentPath = '/finance/attachments';
const kinds = {
  invoice: 'Factura', receipt: 'Comprobante de pago', contract: 'Contrato original',
  renewal: 'Renovación', addendum: 'Adenda', statement: 'Liquidación de alquiler',
  guarantee: 'Garantía', deposit: 'Comprobante de depósito', other: 'Otro documento',
};
const Services = createContext<AttachmentServices | null>(null);
export const useAttachmentServices = () => useContext(Services);
const states = { pending: 'En revisión', ready: 'Listo', rejected: 'Archivo rechazado' };
const OpenAttachments = createContext<((selection: Selection) => void) | null>(null);
const kb = (bytes: number) => Math.ceil(bytes / 1024).toLocaleString('es-AR') + ' KB';

export function AttachmentPicker({ limit, change, inputRef, size, busy }: {
  limit: number; change: (field: HTMLInputElement) => void; inputRef?: Ref<HTMLInputElement>; size?: number; busy?: boolean;
}) {
  const help = useId();
  return <>
    <label className={styles.picker}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeLinejoin="round" aria-hidden="true"><path d="M12 16V3m-6 6 6-6 6 6M3 16v4a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-4"/></svg>
      {size ? 'Cambiar archivo · ' + kb(size) : 'Elegir PDF o foto'}
      <input type="file" required accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        ref={inputRef} disabled={busy} aria-describedby={help} onChange={e=>change(e.currentTarget)} />
    </label>
    <small id={help}>Hasta {limit >= 1048576 ? Math.floor(limit / 1048576) + ' MB' : kb(limit)} por archivo. Las fotos JPG y PNG se convierten a PDF en tu dispositivo.</small>
  </>;
}

export function FinanceAttachmentsProvider({ children, ...services }: AttachmentServices & { children: ReactNode }) {
  const [selection, select] = useState<Selection>();
  const { enabled: hidden } = usePrivacyMode();
  if (hidden && selection) select(undefined);
  return <Services.Provider value={hidden ? null : services}><OpenAttachments.Provider value={hidden ? null : select}>
    {children}
    {!hidden && selection && <AttachmentDialog {...services} selection={selection} close={() => select(undefined)} />}
  </OpenAttachments.Provider></Services.Provider>;
}

export function FinanceAttachments({ movementIds = [], paymentIds = [], leaseIds = [], label }: Partial<Target> & { label: string }) {
  const open = useContext(OpenAttachments);
  if (!open || (!movementIds.length && !paymentIds.length && !leaseIds.length)) return null;
  return <button type="button" className={'text-button ' + styles.open} aria-label={'Adjuntos de ' + label}
    aria-haspopup="dialog" onClick={() => open({ movementIds, paymentIds, leaseIds, label })}>
    <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="m21 11-9 9a6 6 0 1 1-8.5-8.5l9.4-9.4a4.2 4.2 0 0 1 6 6l-9.4 9.4a2.25 2.25 0 0 1-3.2-3.2l8.6-8.6"/>
    </svg>
    Adjuntos
  </button>;
}

function privateUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && location.protocol === 'http:' &&
    ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw new AttachmentError('El enlace privado no está disponible.');
  return url.href;
}

function message(error: unknown, fallback: string) {
  if (error instanceof AttachmentError) return error.message;
  const status = (error as { status?: number })?.status;
  if (status === 401 || status === 403) return 'Revisá tu sesión y volvé a abrir Finanzas.';
  if (status === 413 || status === 429) return 'Alcanzaste el límite de carga. Revisá el tamaño o intentá más tarde.';
  return fallback;
}

export async function saveAttachment(api: AttachmentServices['api'], targets: Target, kind: Attachment['kind'],
  file: File, signal: AbortSignal, setStatus: (message: string) => void, readText?: true) {
  const ticket = await api<AuthorizedUpload & { id: string }>(attachmentPath, { method: 'POST', signal,
    body: JSON.stringify({ ...targets, kind, readText, mimeType: file.type, size: file.size }) });
  signal.throwIfAborted();
  const request = new XMLHttpRequest();
  const stop = () => request.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = window.setTimeout(stop, 120000);
  try {
    setStatus('Subiendo archivo…');
    const result = await uploadFile({ ...ticket, url: privateUrl(ticket.url) }, file, p => setStatus('Subiendo · ' + p + '%'), request);
    if (!result.ok) throw new AttachmentError('Se interrumpió la carga. Volvé a intentar.');
  } finally {
    signal.removeEventListener('abort', stop);
    window.clearTimeout(timer);
  }
  await api(attachmentPath + '/' + ticket.id + '/complete', { method: 'POST', signal, body: '{}' });
  return ticket.id;
}

function AttachmentDialog({ selection, close, api, runSensitive, onBusyChange }: AttachmentServices & {
  selection: Selection; close: () => void;
}) {
  const { movementIds, paymentIds, leaseIds, label } = selection;
  const targets = movementIds.length + paymentIds.length + leaseIds.length;
  const [listing, setListing] = useState<AttachmentList>();
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState(0);
  const [removing, remove] = useState<string>();
  const active = useRef<AbortController | null>(null);
  const read = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const kindInput = useRef<HTMLSelectElement>(null);

  // Open one list for the whole selection. Stop polling on close, privacy mode,
  // failed requests and after a minute of waiting for the security check.
  useEffect(() => {
    const controller = new AbortController();
    read.current = controller;
    const { signal } = controller;
    let timer: number | undefined;
    let remaining = 12;
    async function load() {
      try {
        const result = await api<AttachmentList>(attachmentPath + '/list', { method: 'POST', signal,
          body: JSON.stringify({ movementIds, paymentIds, leaseIds }) });
        if (signal.aborted) return;
        setListing(result);
        if (result.attachments.some(item => item.status === 'pending') && remaining-- > 0) {
          timer = window.setTimeout(() => {
            if (!signal.aborted && !document.hidden) void load();
          }, 5000);
        }
      } catch (error) {
        if (signal.aborted) return;
        setListing(undefined); setChosen(0);
        setFailed(message(error, 'No pudimos consultar los adjuntos. Volvé a intentar.'));
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, movementIds, paymentIds, leaseIds, refresh]);

  useEffect(() => () => { active.current?.abort(); }, []);

  async function perform(action: (signal: AbortSignal) => Promise<void>, fallback: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    read.current?.abort();
    setFailed(''); setStatus(''); setBusy(true); onBusyChange(true);
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) { setStatus(''); setFailed(message(error, fallback)); }
    } finally {
      active.current = null;
      onBusyChange(false);
      if (!controller.signal.aborted) {
        setBusy(false);
        setRefresh(r => r + 1);
      }
    }
  }

  async function add(signal: AbortSignal) {
    const original = fileInput.current?.files?.[0];
    if (!original || !listing) return;
    const kind = kindInput.current?.value;
    setStatus('Preparando el archivo…');
    const file = await attachmentFile(original, listing.maxBytes);
    signal.throwIfAborted();
    await saveAttachment(api, { movementIds, paymentIds, leaseIds }, kind as Attachment['kind'], file, signal, setStatus);
    if (signal.aborted) return;
    if (fileInput.current) fileInput.current.value = '';
    setChosen(0);
    setStatus('Archivo recibido. Podés cerrar esta ventana mientras se revisa.');
  }

  function download(id: string) {
    void perform(signal => runSensitive(async () => {
      signal.throwIfAborted();
      const result = await api<{ url: string }>(attachmentPath + '/' + id + '/download', { method: 'POST', signal, body: '{}' });
      signal.throwIfAborted();
      const link = document.createElement('a');
      link.href = privateUrl(result.url);
      link.rel = 'noreferrer';
      link.click();
    }), 'No pudimos descargar el archivo. Volvé a intentar.');
  }

  function erase(id: string) {
    void perform(signal => runSensitive(async () => {
      signal.throwIfAborted();
      await api(attachmentPath + '/' + id, { method: 'DELETE', signal });
      if (signal.aborted) return;
      remove(undefined);
      setStatus('El archivo se eliminó. Los registros se conservaron.');
    }), 'No pudimos eliminar el archivo. Volvé a intentar.');
  }

  const reload = () => { setFailed(''); setStatus(''); setRefresh(n => n + 1); };
  return <ResponsiveDialog labelId="finance-attachments-title" busy={busy} onClose={close}>
    <section className={'modal ' + styles.panel}>
      <div className="modal-head">
        <div><p className="eyebrow">Archivo privado</p><h2 id="finance-attachments-title">Adjuntos</h2>
          <p>{label}</p></div>
        <button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Cerrar adjuntos">×</button>
      </div>
      {!listing && !failed && <p role="status">Consultando adjuntos…</p>}
      {listing && <form className={'stack-form ' + styles.form} autoComplete="off"
        onSubmit={e => { e.preventDefault(); void perform(add, 'No pudimos completar la carga. Consultá la lista antes de volver a intentar.'); }}>
        <label>Tipo de archivo
          <select ref={kindInput} disabled={busy} defaultValue={leaseIds.length ? 'contract' : paymentIds.length ? 'receipt' : 'invoice'}>
            {Object.entries(kinds).filter(([key]) => leaseIds.length || key === 'invoice' || key === 'receipt').map(([key,value]) =>
              <option key={key} value={key}>{value}</option>)}
          </select>
        </label>
        <AttachmentPicker inputRef={fileInput} limit={listing.maxBytes} busy={busy} size={chosen} change={el => {
          setChosen(el.files?.[0]?.size ?? 0); setFailed(el.files?.[0]?.size === 0 ? 'El archivo está vacío.' : ''); setStatus('');
        }}/>
        {targets > 1 && <small>Se guardará un solo archivo vinculado a los {targets} registros de esta selección.</small>}
        <button type="submit" className="button primary" disabled={busy || !chosen}>Subir archivo</button>
      </form>}
      {failed && <p role="alert" className="message error">{failed}</p>}
      {status && <p role="status" className="message">{status}</p>}
      <div className={styles.heading}>
        <h3>Archivos adjuntos</h3>
        <button type="button" className="text-button" disabled={busy} onClick={reload}>Actualizar</button>
      </div>
      {listing && !listing.attachments.length && <p>Todavía no hay archivos.</p>}
      {listing?.attachments.map(item => {
        const links = item.movementIds.length + item.paymentIds.length + (item.leaseIds?.length ?? 0);
        return <article key={item.id} className={styles.row}>
          <div className={styles.heading}>
            <strong>{kinds[item.kind]}</strong>
            <span className={styles[item.status]}>{states[item.status]}</span>
          </div>
          <small>{timestampLabel(item.createdAt)} · {kb(item.size)}{links > 1 && ' · ' + links + ' vínculos'}</small>
          {item.status === 'rejected' && <p>El archivo no superó la revisión. Elegí otro PDF o una foto del comprobante.</p>}
          {removing === item.id ? <>
            <p>¿Eliminar el archivo{links > 1 ? ' de los ' + links + ' registros' : ''}? Esta acción es irreversible. Se conservan los movimientos y pagos.</p>
            <div className={styles.actions}>
              <button type="button" className="button secondary" disabled={busy} onClick={() => remove(undefined)}>Cancelar</button>
              <button type="button" className="button danger-button" disabled={busy} onClick={() => erase(item.id)}>Eliminar archivo</button>
            </div>
          </> : <div className={styles.actions}>
            {item.status === 'ready' && <button type="button" className="button compact" disabled={busy} onClick={() => download(item.id)}>Descargar PDF</button>}
            <button type="button" className={'text-button ' + styles.remove} disabled={busy} onClick={() => remove(item.id)}>Eliminar</button>
          </div>}
        </article>;
      })}
    </section>
  </ResponsiveDialog>;
}
