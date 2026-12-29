import { useEffect, useRef, useState } from 'react';
import type { FinanceChanges, Lease } from '@salarivo/finance';
import { ResponsiveDialog } from './responsive-dialog';
import type { Workspace } from './finance-controls';
import { attachmentFile, AttachmentError } from './finance-attachments-file';
import { AttachmentPicker, attachmentPath, saveAttachment, useAttachmentServices, type AttachmentList, type AttachmentServices } from './finance-attachments';
import { type LeaseMode, type Suggestions, leaseSuggestions, readLeasePdf } from './finance-lease-import-read';
import { sameDocument } from './finance-lease-import-changes';
import { ContractReview, StatementReview } from './finance-lease-import-review';
import { timestampLabel } from './format';
import styles from './finance-lease-import.module.css';

type Props = { workspace: Workspace; lease: Lease; mode: LeaseMode; inline?: boolean };
type Reading = { file?: File; key: string; stored?: string; hints?: Suggestions; partial?: boolean };
type TextResult = { pages: string[]; partial: boolean; sha256: string };
const blank = (): Suggestions => ({fields:{},ambiguous:[],charges:[]});
const title = { statement:'Subir liquidación', contract:'Leer contrato' };
const hasSuggestions = (h: Suggestions) => h.charges.length || Object.keys(h.fields).length;

export function LeaseImport(props: Props) {
  const services = useAttachmentServices();
  const [open, setOpen] = useState(false);
  if (!services) return null;
  if (!open && !props.inline) return <button type="button" className="button secondary" disabled={props.workspace.busy}
    aria-haspopup="dialog" onClick={()=>setOpen(true)}>{title[props.mode]}</button>;
  return <Reader key={props.lease.id+props.mode} {...props} services={services} close={()=>setOpen(false)}/>;
}

function Reader({ workspace, lease, mode, inline, close, services }: Props & {
  close: () => void; services: AttachmentServices;
}) {
  const { data, save, period } = workspace;
  const { api, onBusyChange, runSensitive } = services;
  const [listing, setListing] = useState<AttachmentList>();
  const [count, refresh] = useState(0);
  const [reading, setReading] = useState<Reading>();
  const [attach, setAttach] = useState(true);
  const [notice, notify] = useState('');
  const [issue, fail] = useState('');
  const [working, work] = useState(false);
  const active = useRef<AbortController | null>(null);
  const targets = { movementIds:[], paymentIds:[], leaseIds:[lease.id] };
  const budget = listing?.maxBytes ?? 0;
  const waiting = reading?.stored && listing?.attachments.find(a => a.id === reading.stored);
  const resumable = listing?.attachments.filter(a=>a.kind === mode && a.textAvailable);
  const busy = working || workspace.busy;

  useEffect(()=>()=>{ active.current?.abort(); },[]);
  useEffect(()=>{
    const controller = new AbortController();
    const signal = controller.signal;
    let timer: number | undefined;
    let remaining = 20;
    async function list() {
      try {
        const next = await api<AttachmentList>(attachmentPath+'/list',{method:'POST',signal,
          body:JSON.stringify({movementIds:[],paymentIds:[],leaseIds:[lease.id]})});
        if (signal.aborted) return;
        setListing(next);
        if (next.attachments.some(a=>a.kind === mode && a.status === 'pending') && remaining-- > 0) {
          timer = window.setTimeout(()=>{ if (!signal.aborted && !document.hidden) void list(); },5000);
        }
      } catch {
        if (!signal.aborted) { setListing(undefined); setReading(undefined); fail('No pudimos consultar los documentos privados. Revisá la sesión y volvé a intentar.'); }
      }
    }
    void list();
    return ()=>{ controller.abort(); window.clearTimeout(timer); };
  },[api,lease.id,mode,count]);

  async function run(action: (signal:AbortSignal)=>Promise<void>) {
    if (busy || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    work(true); onBusyChange(true); fail(''); notify('');
    try {
      await action(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) fail(err instanceof AttachmentError ? err.message :
        'No pudimos completar la operación. Revisá tu sesión y los adjuntos antes de volver a intentar.');
    } finally {
      active.current = null; onBusyChange(false);
      if (!controller.signal.aborted) work(false);
    }
  }

  const storageNote = mode === 'statement'
    ? 'La liquidación queda en Archivos de la vivienda. El comprobante de pago se adjunta al registrar el pago o en Detalle y pagos.'
    : 'El contrato queda disponible en Archivos de la vivienda.';

  function checkKey(key:string) {
    if (mode==='statement' && sameDocument(data,key)) throw new AttachmentError('Ya confirmaste esta liquidación. Revisá el historial antes de volver a cargarla.');
  }
  function inspect(input:File) {
    void run(async signal=>{
      notify('Leyendo el archivo en este dispositivo…');
      const file = await attachmentFile(input,budget);
      const bytes = await file.arrayBuffer();
      signal.throwIfAborted();
      const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      checkKey(key);
      const hints = await readLeasePdf(bytes, mode, signal).catch(()=>undefined);
      signal.throwIfAborted();
      setReading({file,key,hints:hints && hasSuggestions(hints) ? hints : undefined});
      notify('');
    });
  }

  function readScan() {
    if (!reading?.file || reading.stored) return;
    const {file,key} = reading;
    void run(async signal=>{
      const stored = await saveAttachment(api,targets,mode,file,signal,notify,true);
      signal.throwIfAborted();
      setReading({stored,key}); refresh(n=>n+1); notify('');
    });
  }

  function suggestions(id:string) {
    void run(signal=>runSensitive(async()=>{
      signal.throwIfAborted();
      const text = await api<TextResult>(attachmentPath+'/'+id+'/text',{method:'POST',signal,body:'{}'});
      signal.throwIfAborted();
      checkKey(text.sha256);
      setReading({key:text.sha256,stored:id,hints:leaseSuggestions(text.pages,mode),partial:text.partial});
    }));
  }

  function confirm(build:()=>FinanceChanges) {
    if (!reading) return;
    let changes: FinanceChanges;
    try { checkKey(reading.key); changes = build(); }
    catch (err) { fail(err instanceof Error ? err.message : 'Revisá los valores.'); return; }
    void run(async signal=>{
      if (reading.file && !reading.stored && attach) {
        const stored = await saveAttachment(api,targets,mode,reading.file,signal,notify);
        signal.throwIfAborted();
        setReading({...reading,stored}); refresh(n=>n+1);
      }
      signal.throwIfAborted();
      notify('Guardando datos revisados…');
      const result = mode==='contract' ? 'Datos del contrato actualizados.' : 'Liquidación confirmada. El pago sigue pendiente.';
      const ok = await save(changes,result + (reading.stored || attach ? ' Consultá el PDF en Archivos de la vivienda.' : ''));
      if (signal.aborted) return;
      if (!ok) { fail('No se guardaron los cambios. Cerrá esta vista para revisar el mensaje de Finanzas.'); return; }
      if (inline) { setReading(undefined); notify('Datos confirmados.'); }
      else close();
    });
  }

  const options = <>
    {reading?.stored ? <small>Ya solicitaste guardar el adjunto. Revisá su estado en Archivos de la vivienda.</small> :
      <label className={styles.check}><input type="checkbox" checked={attach} onChange={e=>setAttach(e.target.checked)}/>
        Guardar el PDF en Archivos de la vivienda
      </label>}
    {(reading?.stored || attach) && <small>{storageNote}</small>}
    <label className={styles.check}><input type="checkbox" required/>Revisé los datos, la moneda y los cambios sobre los registros existentes.</label>
  </>;
  const review = reading?.hints && { lease,hints:reading.hints, documentKey:reading.key, options };
  const clear = () => { setReading(undefined); fail(''); notify(''); setAttach(true); };
  const body = <fieldset className={styles.stack} disabled={busy}>
    {!reading && listing && <>
      <AttachmentPicker limit={budget} change={el=>{ const file=el.files?.[0]; el.value=''; if (file) inspect(file); }}/>
      <small>Leemos el texto digital en este dispositivo. Podés revisar las sugerencias antes de guardar.</small>
      {mode === 'statement' && <small>Para pagar usá «Ya lo pagué». Acá podés revisar la liquidación y guardarla en Archivos de la vivienda.</small>}
      {resumable?.map(a=><button className="button secondary" type="button" key={a.id}
        onClick={()=>suggestions(a.id)}>Revisar lectura privada · {timestampLabel(a.createdAt)}</button>)}
      {listing.attachments.some(a=>a.kind===mode && a.status==='pending') && <p>Hay documentos en revisión. Al terminar podés retomar acá las lecturas disponibles.</p>}
    </>}
    {reading && !review && <>
      {!reading.stored ? <>
        <p>No encontramos texto digital suficiente para proponer datos. Podés completar los campos a mano o pedir una lectura con OCR privado.</p>
        <small>El OCR guarda el PDF en tu contrato y lee el documento en el servidor de Salarivo. No se envía a proveedores externos. Las sugerencias son temporales.</small>
        <button type="button" className="button secondary" onClick={readScan}>Guardar adjunto y leer escaneo</button>
      </> : <>
        <p>{waiting && waiting.textAvailable ? 'Hay sugerencias para revisar.' : waiting && waiting.status==='rejected'
          ? 'El archivo fue rechazado. Podés cargar otro o completar los datos a mano.'
          : waiting && waiting.status==='ready' ? 'No se encontraron sugerencias o venció la lectura temporal.'
          : 'Documento en revisión privada. Podés cerrar y volver a esta sección en unos minutos.'}</p>
        {waiting && waiting.textAvailable && <button type="button" className="button primary" onClick={()=>suggestions(waiting.id)}>Revisar sugerencias</button>}
        <button type="button" className="text-button" onClick={()=>refresh(n=>n+1)}>Actualizar revisión</button>
      </>}
      <button type="button" className="button secondary" onClick={()=>setReading({...reading,hints:blank()})}>Completar a mano</button>
    </>}
    {reading && <button type="button" className="text-button" onClick={clear}>Elegir otro documento</button>}
    {reading?.partial && <p className="message warning">Solo se leyeron algunas páginas. Revisá el documento completo antes de confirmar.</p>}
    {review && (mode==='statement' ? <StatementReview {...review} save={confirm} data={data} period={period}/> : <ContractReview {...review} save={confirm}/>)}
    {(!listing || working) && !issue && <p role="status">{notice || 'Consultando documentos…'}</p>}
    {issue && <p className="message error" role="alert">{issue}</p>}
    {!listing && issue && <button type="button" className="button secondary" onClick={()=>{fail('');refresh(n=>n+1);}}>Reintentar</button>}
  </fieldset>;
  if (inline) return body;
  return <ResponsiveDialog labelId="lease-read-title" busy={busy} onClose={close}>
    <section className={'modal ' + styles.panel}>
      <div className="modal-head"><div><p className="eyebrow">{lease.label}</p><h2 id="lease-read-title">{title[mode]}</h2></div>
        <button type="button" className="icon-button" aria-label="Cerrar lectura" onClick={close} disabled={busy}>×</button></div>
      {body}
    </section>
  </ResponsiveDialog>;
}
