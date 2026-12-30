'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { telegramState, type TelegramState } from './finance-telegram-link';
import styles from './finance-settings.module.css';

type Props = { api: <T>(path: string, init?: RequestInit) => Promise<T> };
type Action = { action: 'ticketAi' | 'paymentDetails'; enabled: boolean } | { action: 'connect' | 'photos'; token: string } | { action: 'renew' | 'disconnect' | 'disablePhotos' };

function TokenForm({ action, busy, update, cancel }: {
  action: 'connect' | 'photos'; busy: boolean; update: (action: Action) => void; cancel?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const photos = action === 'photos';
  const note = photos ? 'telegram-photos-note' : 'telegram-token-note';
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!input.current) return;
    const token = input.current.value.trim();
    input.current.value = '';
    update({ action, token });
  }
  return <form autoComplete="off" onSubmit={submit}>
    <p id={note}>{photos
      ? 'Para descargar los tickets y responderte, Salarivo guarda el token cifrado hasta que desactives las fotos o desconectes el bot. Usá el token de tu bot vinculado.'
      : 'Para vincular el chat de texto, Salarivo usa el token una sola vez y lo descarta. Mantenelo en privado.'}</p>
    <label>Token de BotFather<input ref={input} type="password" autoComplete="off" autoCapitalize="none"
      spellCheck={false} maxLength={128} required disabled={busy} aria-describedby={note}/></label>
    <div className={styles.line}>
      <button className="button primary" disabled={busy}>{photos ? 'Activar fotos' : 'Vincular bot'}</button>
      {cancel && <button type="button" className="text-button" disabled={busy} onClick={cancel}>Cancelar</button>}
    </div>
  </form>;
}

export function FinanceTelegram({ api }: Props) {
  const [state, setState] = useState<TelegramState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, confirm] = useState(false);
  const [configure, showForm] = useState(false);
  const request = useRef<AbortController | null>(null);
  const link = state?.status === 'pending' ? state.link : undefined;

  async function update(action?: Action) {
    if (request.current) return;
    request.current = new AbortController();
    const { signal } = request.current;
    setBusy(true);
    setError('');
    try {
      const next = telegramState(await api('/finance/telegram', {
        signal, redirect: 'error', cache: 'no-store',
        ...(action && { method: 'POST', body: JSON.stringify(action) }),
      }));
      if (signal.aborted) return;
      setState(previous => !action && previous?.status === 'pending' && next.status === 'pending'
        && previous.username === next.username ? previous : next);
      confirm(false);
      showForm(false);
    } catch (err) {
      if (signal.aborted) return;
      setError(err instanceof Error && 'status' in err && err.message
        ? err.message : 'No pudimos verificar la conexión con Telegram. Volvé a intentarlo.');
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(() => {
      setState(s => s?.status === 'pending' && s.link === link ? { status: s.status, username: s.username } : s);
    }, 10 * 60 * 1000);
    return () => window.clearTimeout(timer);
  }, [link]);

  function toggle(open: boolean) {
    if (open) return void update();
    request.current?.abort();
    request.current = null;
    setState(undefined);
    setBusy(false);
    setError('');
    confirm(false);
    showForm(false);
  }

  return <details className="panel" onToggle={event => toggle(event.currentTarget.open)}>
    <summary>Gastos por Telegram</summary>
    <div className={styles.stack}>
      {state?.status === 'disconnected' && <>
        <p>Usá un bot propio para anotar gastos en un chat privado. Telegram recibe lo que escribís. Evitá enviar claves, datos de tarjetas o recibos de sueldo.</p>
        <p>En <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a> enviá <strong>/newbot</strong>, elegí un nombre y un usuario terminado en <strong>bot</strong>. Pegá acá el token que te devuelve.</p>
        <TokenForm action="connect" busy={busy} update={update}/>
      </>}
      {state?.status === 'pending' && <>
        <p role="status">Falta iniciar el chat privado con <strong>@{state.username}</strong>.</p>
        {!link && <p>Si ya tocaste Iniciar, verificá la conexión. Si todavía no lo hiciste, generá un nuevo enlace privado.</p>}
        {link && <>
          <p>Abrí el enlace desde tu Telegram y tocá <strong>Iniciar</strong>. Volvé acá para verificar la conexión. El enlace es de un solo uso y vence en 10 minutos. No lo compartas.</p>
          <a className="button primary" href={link} target="_blank" rel="noopener noreferrer">Abrir en Telegram</a>
        </>}
        <div className={styles.line}>
          <button type="button" className="button secondary" disabled={busy} onClick={() => update()}>Verificar conexión</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => update({ action: 'renew' })}>Generar nuevo enlace</button>
        </div>
      </>}
      {state?.status === 'connected' && <>
        <p className={styles.result} role="status">Chat privado conectado con <strong>@{state.username}</strong></p>
        <p>Para un gasto nuevo, escribí <strong>3500 merienda efectivo</strong>. Revisá el gasto y tocá <strong>Guardar</strong> o <strong>Cancelar</strong>.</p>
        <div className={styles.block}>
          <h3>Pagos de pendientes</h3>
          <p>Escribí <strong>Ya pagué la luz con MP</strong> o, si pagaste una parte, <strong>Pagué 5000 de luz MP</strong>. Para otro período agregá el mes y el año, por ejemplo, <strong>11/2026</strong>.</p>
          <p>{state.phone !== 'verified' && 'Primero verificá tu teléfono. '}El chat muestra el importe y el período. <strong>Registrar pago</strong> actualiza el pendiente sin crear otro gasto ni transferir dinero.</p>
        </div>
        <div className={styles.block}>
          <h3>{state.phone === 'verified' ? 'Teléfono verificado' : 'Verificación por teléfono'}</h3>
          {state.activationPending ? <p role="status">Para activar las fotos, enviá <strong>/verificar</strong> a tu bot y compartí tu contacto. Tenés 10 minutos desde que enviaste el token. Si venció el plazo, renová la activación.</p>
            : state.phone === 'required' ? <p role="status">Para volver a cargar gastos, enviá <strong>/verificar</strong> al bot y compartí tu contacto.</p>
            : state.phone !== 'verified' && <p>Podés proteger el chat aunque solo uses texto. Enviá <strong>/verificar</strong> al bot y compartí tu contacto.</p>}
          <p>Telegram no incluye tu número en cada mensaje. Una vez activada esta protección, se vuelve a verificar cada 30 días.</p>
          <div className={styles.line}>
            <a className="button secondary" href={'https://t.me/' + state.username} target="_blank" rel="noopener noreferrer">Abrir en Telegram</a>
            <button type="button" className="text-button" disabled={busy} onClick={() => update()}>Verificar conexión</button>
          </div>
        </div>
        <div className={styles.block}>
          <h3>Fotos de tickets y comprobantes</h3>
          {state.photos && state.phone !== 'required' && <p role="status">Fotos activadas. Si ya registraste el pago, enviá la <strong>foto sin texto</strong>. Si hay varios pagos posibles, elegí uno con los botones del chat. Revisalo y tocá <strong>Adjuntar comprobante</strong>. Tu saldo queda igual.</p>}
          {state.photos && <>
            <p>También podés mandar la foto sola para un <strong>alquiler</strong> o un <strong>servicio</strong>. Si hay varios pendientes compatibles, elegí el mes. Revisá la cuenta y el importe antes de tocar <strong>Registrar pago</strong>.</p>
            <p>El bot reconoce luz, gas y otros servicios que pagás aparte. Para un servicio personalizado, guardá el nombre o el proveedor tal como aparece en el comprobante. Lo que pagás junto con el alquiler sigue en la liquidación.</p>
            <p>Tenés 10 minutos para confirmar. Con <strong>Volver a elegir</strong> podés cambiar de pago sin reenviar la foto.</p>
            <p>El bot compara destinatario, importe, moneda y fecha. Sin fecha legible busca en los últimos 31 días. Para precisar el pago, escribí <strong>Comprobante de luz</strong> en la foto y agregá el período si hace falta.</p>
            <p>Para un gasto nuevo, escribí <strong>merienda MP</strong>. Para un pendiente, <strong>pagué luz MP</strong>. Si omitís la cuenta de un pago y el bot reconoce Santander, busca una cuenta de ese banco en la moneda del comprobante. Si no reconoce el banco, propone la predeterminada cuando existe.</p>
          </>}
          {!state.photos && !state.activationPending && !configure && <p>Cargá el importe desde una foto. Para activar esta opción vas a confirmar tu número en el chat.</p>}
          {(configure || state.photos) && <>
            <p>Telegram recibe la foto. Salarivo intenta leer el total con reconocimiento de texto (OCR). Revisá el importe antes de confirmar.</p>
            <p>Al confirmar, la foto se adjunta al pago como PDF privado. Después de la revisión de seguridad, podés descargarlo desde <strong>Adjuntos</strong> del pago. Si cancelás, Salarivo descarta la foto.</p>
          </>}
          {state.photos && <div className={styles.stack}>
            <h3>Elegir el pago de un comprobante</h3>
            <p>Cada botón muestra el concepto, el importe y la cuenta. La fecha y la hora aparecen en el detalle.</p>
            <p id="telegram-names-note">Si activás esta opción, Telegram recibe los nombres del pago y de la cuenta que usás en Salarivo. Ocultarlos solo afecta a los próximos mensajes.</p>
            <p role="status">{state.paymentDetails ? 'Nombres de Salarivo visibles en tu chat privado' : 'Nombres de Salarivo ocultos'}</p>
            <button type="button" className="button secondary" aria-describedby="telegram-names-note"
              disabled={busy || (!state.paymentDetails && state.phone !== 'verified')}
              onClick={() => update({ action: 'paymentDetails', enabled: !state.paymentDetails })}>
              {state.paymentDetails ? 'Ocultar nombres en Telegram' : 'Mostrar nombres en Telegram'}
            </button>
          </div>}
          {state.photos && <div className={styles.stack}>
            <h3>Ayuda de IA para el total</h3>
            <p>Si la lectura local deja dudas y se pueden aislar las cifras, Salarivo envía solo ese recorte a GLM-OCR de Z.ai. El resto del ticket queda fuera de la consulta.</p>
            <p role="status">{state.ticketAi ? 'Ayuda de IA activada' : 'Solo lectura local'}</p>
            <button type="button" className="button secondary" disabled={busy || (!state.ticketAi && state.phone !== 'verified')}
              onClick={() => update({ action: 'ticketAi', enabled: !state.ticketAi })}>
              {state.ticketAi ? 'Desactivar ayuda de IA' : 'Activar ayuda de IA'}
            </button>
          </div>}
          {!state.photos && (configure
            ? <TokenForm action="photos" busy={busy} update={update} cancel={() => showForm(false)}/>
            : <button type="button" className="button secondary" disabled={busy} onClick={() => showForm(true)}>
              {state.activationPending ? 'Renovar activación' : 'Configurar fotos'}
            </button>)}
          {(state.photos || state.activationPending) && !configure && <>
            <p>Al desactivar las fotos se borra el token y se mantiene la protección por teléfono.</p>
            <button type="button" className="text-button" disabled={busy} onClick={() => update({ action: 'disablePhotos' })}>
              {state.activationPending ? 'Cancelar activación' : 'Desactivar fotos'}
            </button>
          </>}
        </div>
      </>}
      {state && state.status !== 'disconnected' && (confirming ? <div className={styles.block}>
        <p>El bot dejará de registrar gastos. En Telegram quedará una conexión inactiva. Se conservan los gastos ya guardados.</p>
        <div className={styles.line}>
          <button type="button" className="text-button" disabled={busy} onClick={() => confirm(false)}>Cancelar</button>
          <button type="button" className="button danger-button" disabled={busy} onClick={() => update({ action: 'disconnect' })}>Confirmar desconexión</button>
        </div>
      </div> : <button type="button" className="text-button" disabled={busy} onClick={() => confirm(true)}>Desconectar bot</button>)}
      {busy && <p role="status">Verificando conexión…</p>}
      {error && <div className="message error" role="alert">{error} <button type="button" className="text-button" disabled={busy} onClick={() => update()}>Consultar estado</button></div>}
    </div>
  </details>;
}
