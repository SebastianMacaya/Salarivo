'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { telegramState, type TelegramState } from './finance-telegram-link';
import styles from './finance-settings.module.css';

type Props = { api: <T>(path: string, init?: RequestInit) => Promise<T> };
type Action = { action: 'connect'; token: string } | { action: 'renew' | 'disconnect' };

export function FinanceTelegram({ api }: Props) {
  const [state, setState] = useState<TelegramState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, confirm] = useState(false);
  const input = useRef<HTMLInputElement>(null);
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
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!input.current) return;
    const token = input.current.value.trim();
    input.current.value = '';
    void update({ action: 'connect', token });
  }

  return <details className="panel" onToggle={event => toggle(event.currentTarget.open)}>
    <summary>Gastos por Telegram</summary>
    <div className={styles.stack}>
      {state?.status === 'disconnected' && <form autoComplete="off" onSubmit={connect}>
        <p>Usá un bot propio para anotar gastos en un chat privado. Telegram recibe lo que escribís. Evitá enviar claves, datos de tarjetas o recibos.</p>
        <p>En <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a> enviá <strong>/newbot</strong>, elegí un nombre y un usuario terminado en <strong>bot</strong>. Pegá acá el token que te devuelve.</p>
        <label>Token de BotFather<input ref={input} type="password" autoComplete="off" autoCapitalize="none"
          spellCheck={false} maxLength={128} required disabled={busy} aria-describedby="telegram-token-note"/></label>
        <p id="telegram-token-note">Salarivo usa el token una sola vez para configurar el bot y no lo guarda. Mantenelo en privado.</p>
        <button className="button primary" disabled={busy}>Vincular bot</button>
      </form>}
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
        <p>Escribí importe, detalle y cuenta. Por ejemplo, <strong>3500 merienda efectivo</strong>. Revisá el gasto y tocá <strong>Guardar</strong> o <strong>Cancelar</strong> en el chat.</p>
        <a className="button secondary" href={'https://t.me/' + state.username} target="_blank" rel="noopener noreferrer">Abrir en Telegram</a>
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
