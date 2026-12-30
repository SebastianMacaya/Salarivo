import { Recent } from './finance-flow';
import { WalletOverview } from './finance-wallet';
import { useState } from 'react';
import { buenosAiresDate, cents, decimal, nextPayday, type Currency } from '@salarivo/finance';
import { dateLabel, periodLabel, timestampLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { type Item, type Workspace } from './finance-controls';
import { paymentRows } from './finance-rent';
import { HousingHighlight } from './finance-lease-notices';
import { mainLease } from './finance-housing';
import { HabitHighlights } from './finance-habit-highlights';
import { CurrencyChoice, needsCategory } from './finance-ledger';
import styles from './finance.module.css';
import ui from './finance-home.module.css';

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86400000;
const pending = (item: Item) => item.status === 'pending' || item.status === 'partial';

export function QuickActions({ data, open, navigate }: Workspace) {
  const [more, setMore] = useState(false);
  const accounts = data.accounts.filter(a => !a.archived);
  return <div>
    <div className={ui.quick}>
      <button className="button primary" aria-label="Agregar gasto" onClick={() => open({ type: 'entry', kind: 'expense' })}>+ Gasto</button>
      <button className="button secondary" aria-label="Agregar ingreso" onClick={() => open({ type: 'entry', kind: 'income' })}>+ Ingreso</button>
      <button className="button secondary" aria-label="Reservar dinero" onClick={() => open({ type: 'reserve' })}>Reservar</button>
      <button className="button secondary" aria-expanded={more} onClick={() => setMore(!more)}>Más {more ? '−' : '+'}</button>
    </div>
    {more && <div className={ui.options}>
      {accounts.length > 0 && <button onClick={() => open({ type: 'balance' })}>Ajustar saldo</button>}
      {accounts.length > 1 && <button onClick={() => open({ type: 'transfer' })}>Transferir</button>}
      <button onClick={() => open({ type: 'account' })}>Agregar cuenta</button>
      <button onClick={() => open({ type: 'account', investment: true })}>Agregar inversión</button>
      <button onClick={() => open({ type: 'card' })}>Agregar tarjeta</button>
      <button onClick={() => open({ type: 'loan' })}>Agregar préstamo</button>
      {data.cards.some(c => !c.archived) && <button onClick={() => open({ type: 'entry', kind: 'purchase' })}>Compra con tarjeta</button>}
      <button onClick={() => open({ type: 'budget' })}>Crear presupuesto</button>
      <button onClick={() => navigate('import')}>Importar resumen</button>
      <button onClick={() => navigate('habits')}>Hábitos de consumo</button>
      <button onClick={() => navigate('categories')}>Categorías y reglas</button>
      <button onClick={() => navigate('settings')}>Ajustes y exportación</button>
    </div>}
  </div>;
}

function Welcome({ data, open, navigate, skip }: Workspace & {skip: () => void}) {
  return <section className={'panel ' + ui.intro}>
    <p className="eyebrow">Primeros pasos</p><h2>Empezá con tu saldo real</h2>
    <p>¿Cuánta plata tenés hoy? Con una cuenta ya podés empezar. Tus datos son privados y se guardan en tu cuenta.</p>
    <button className="button primary" onClick={() => open({ type: 'account' })}>Agregar cuenta</button>
    <p>Podés completar el resto cuando quieras.</p>
    <button className={styles.listButton} onClick={() => open({ type: 'entry', kind: 'expense', pending: true })}>Agregar un pago pendiente <span>→</span></button>
    <button className={styles.listButton} onClick={() => navigate('settings')}>Configurar mi próximo cobro <span>→</span></button>
    {!!data.receipts.length && <button className={styles.listButton} onClick={() => open({ type: 'entry', kind: 'income' })}>Usar un recibo de sueldo <span>→</span></button>}
    <div className={styles.line}><button className="text-button" onClick={() => navigate('import')}>Importar resumen</button>
      <button className="text-button" onClick={() => navigate('settings')}>Cargar copia inicial</button>
      <button className="text-button" onClick={skip}>Omitir y ver resumen</button></div>
  </section>;
}

function Breakdown({ currency, summary, data, navigate }: Workspace & { currency: Currency }) {
  const totals = summary[currency];
  const amount = (value: string | null) => <MoneyValue currency={currency} value={value} />;
  return <div className={ui.breakdown}>
    <h3>Tu dinero disponible en cuentas</h3>
    {summary.accounts.filter(a => !a.archived && !data.accounts.find(b=>b.id===a.id)?.hidden && a.included && a.currency === currency).map(a =>
      <button key={a.id} className={styles.listButton} onClick={() => navigate('accounts', {accountId: a.id})}>
        <span><SensitiveValue value={data.accounts.find(r => r.id === a.id)?.label} />
          <small>{a.at ? 'Saldo al ' + timestampLabel(a.at) : 'Falta cargar el saldo'}</small></span>
        {a.liquid === null ? 'Sin saldo informado' : amount(a.liquid)}
      </button>)}
    {totals.habitHeld !== '0.00' && <button className={styles.listButton} onClick={()=>navigate('habits')}>
      Ya separado por hábitos {amount(totals.habitHeld)}
    </button>}
    <div className={styles.line}>Total líquido {amount(totals.liquid)}</div>
    {totals.invested !== '0.00' && <div className={styles.line}>Inversiones en total {amount(totals.invested)}</div>}
    <small>De las inversiones solo se suma lo que podés retirar ahora y decidiste incluir.</small>
    <h3>Dinero separado para pagar</h3>
    {summary.todayItems.filter(m => m.currency === currency).map(m =>
      <button key={m.id} className={styles.listButton} onClick={() => navigate('commitments', {ids:[m.id]})}>
        <span><SensitiveValue value={m.label} />
          <small>{m.certainty === 'confirmed' ? 'Pendiente' : 'Por confirmar'}{m.creditApplied !== '0.00' && <> · Reintegro {amount(m.creditApplied)}</>}{m.reservedRemaining !== '0.00' && <> · Reservaste {amount(m.reservedRemaining)}</>}</small></span>
        {m.committed == null ? 'Sin importe' : amount(m.committed)}
      </button>)}
    {summary.todayBudgets.filter(b => b.currency === currency && !b.excluded && b.reserve !== '0.00').map(b =>
      <button key={b.id} className={styles.listButton} onClick={() => navigate('plan', {currency}, b.period)}>
        <span>Presupuesto · <SensitiveValue value={b.label} /></span>{amount(b.reserve)}
      </button>)}
    <div className={styles.line}>Total comprometido {amount(totals.committed)}</div>
    <small>Ya incluye las reservas aplicadas a pagos y lo que falta usar de los presupuestos que separan dinero. Los cobros futuros quedan afuera.</small>
    <div className={styles.line}><strong>Disponible {totals.incomplete && 'estimado'}</strong>{amount(totals.available)}</div>
    <div className={styles.line}>Ya pagaste este período {amount(totals.paid)}</div>
    <div className={styles.line}>Ya cobraste este período {amount(totals.income)}</div>
    <button className="text-button" onClick={() => navigate('accounts')}>Ver cuentas e inversiones →</button>
  </div>;
}

function Availability({ currency, change, ...workspace }: Workspace & { currency: Currency; change: (currency:Currency) => void }) {
  const { summary, data, navigate } = workspace;
  const totals = summary[currency];
  const [daily, setDaily] = useState(false);
  const payday = nextPayday(data, summary.today);
  const days = payday ? daysBetween(summary.today, payday) : 0;
  const amount = (value: string | null) => <MoneyValue currency={currency} value={value} />;
  const {enabled:hidden} = usePrivacyMode();
  const available = totals.available;
  const canEstimate = available !== null && !totals.incomplete && cents(available) > 0n && days > 0
    && summary.currentPeriod === summary.period && data.settings[0]?.mode === 'payday' && !data.settings[0]?.basePeriod;
  return <section className={ui.hero} aria-label="Mi dinero hoy">
    <div className={ui.headline}>
      <span>Disponible para gastar</span>
      <CurrencyChoice value={currency} change={change} />
    </div>
    <details>
      <summary>
        <strong className={!hidden && available ? [available.startsWith('-') && ui.deficit,available.length > 10 && ui.large].filter(Boolean).join(' ') : ''}>{available == null ? 'Falta tu saldo' : amount(available)}</strong>
        <span>{available == null ? 'Cargá tu saldo para calcularlo' : 'Después de separar tus pagos'} · <u>Ver cálculo</u></span>
      </summary>
      <Breakdown {...workspace} currency={currency} />
    </details>
    {available != null && totals.incomplete && <div className={ui.warning}>
      Disponible estimado · {totals.unconfirmed ? totals.unconfirmed + ' por confirmar' : 'faltan datos o hay estimaciones'}
    </div>}
    <div className={ui.numbers + (!hidden && [totals.assets,totals.liquid,totals.committed,totals.reserved].some(v => v && v.length > 12) ? ' ' + ui.wide : '')}>
      <button onClick={() => navigate('accounts')}>En cuentas disponibles <strong>{amount(totals.liquid)}</strong></button>
      <button onClick={() => navigate('commitments', {currency})}>Comprometido <strong>{amount(totals.committed)}</strong></button>
      <button onClick={() => navigate('commitments', {currency, status:'reserved'})}>Ya reservado <strong>{amount(totals.reserved)}</strong></button>
      <button onClick={() => navigate('accounts')}>Activos totales <strong>{amount(totals.assets)}</strong></button>
    </div>
    <button className={ui.payday} onClick={() => navigate('settings')}>
      {payday ? <>Próximo cobro{data.settings[0]?.paydays.includes(payday) ? '' : ' estimado'} · {dateLabel(payday)} · {days === 0 ? 'hoy' : days === 1 ? 'mañana' : 'en ' + days + ' días'}</> : 'Configurar próximo cobro'} <span>›</span>
    </button>
    {canEstimate && <button className={ui.payday} aria-expanded={daily} onClick={() => setDaily(!daily)}>
      {daily ? <>Referencia diaria hasta cobrar · {amount(decimal(cents(available!) / BigInt(days)))} · Ocultar</> : 'Ver cuánto gastar por día'}
    </button>}
  </section>;
}

function Upcoming({ summary, navigate, open, rentals, data, currency }: Workspace & {currency:Currency}) {
  const { enabled: hidden } = usePrivacyMode();
  const featured = mainLease(data);
  const rows = paymentRows(summary.allItems.filter(m => !(featured && !hidden && m.currency===currency && m.housing?.leaseId===featured.id && m.housing.joint && m.period===summary.livePeriod) && pending(m) && m.included && m.kind !== 'income' && m.kind !== 'refund' && !m.historical && (!m.reservationOnly || !m.released)),rentals)
    .sort((a,b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.period.localeCompare(b.period));
  return <section className={'panel ' + ui.upcoming}>
    <div className={styles.line}><h2>Próximos pagos</h2><button className="text-button" onClick={() => navigate('commitments')}>Ver todos →</button></div>
    {!rows.length && <p className={styles.hint}>No hay pagos pendientes registrados.</p>}
    {rows.slice(0,3).map(m => <button className={styles.listButton} key={m.id}
      onClick={() => !hidden && m.payable ? open({type:'payment',items:rentals.byItem.get(m.id)?.pending ?? [m], rent:rentals.byItem.has(m.id)}) : navigate('commitments',{ids:[m.id]})}>
      <span><SensitiveValue value={m.label} />{rentals.byItem.has(m.id) && ' · ' + periodLabel(m.period)}<small className={m.overdue ? styles.negative : ''}>
        {m.due ? m.overdue ? 'Vencido · ' + dateLabel(m.due) : m.due === summary.today ? 'Vence hoy' : 'Vence ' + dateLabel(m.due) : 'Sin fecha'}
        {m.reservedRemaining !== '0.00' && ' · Con reserva'}</small></span>
      <span>{m.amount === null || m.remaining === null ? 'Por confirmar' : <MoneyValue value={m.remaining} currency={m.currency} />}
        <small>{m.certainty === 'estimated' && 'Estimado · '}{m.payable && !hidden ? 'Ya lo pagué' : 'Ver detalle'} ›</small></span>
    </button>)}
    {!hidden && <button className="text-button" onClick={() => open({type:'entry',kind:'expense',pending:true})}>+ Agregar pago pendiente</button>}
  </section>;
}

function Attention({ summary, navigate, data, open, rentals }: Workspace) {
  const { enabled: hidden } = usePrivacyMode();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const tasks: {id:string; text:string; run:() => void}[] = [];
  const unclassified = summary.ARS.unclassified + summary.USD.unclassified;
  const previous = summary.allItems.filter(m => m.period < summary.livePeriod && needsCategory(m))
    .map(m => m.period).sort().at(-1);
  const uncertain = summary.todayItems.filter(m => m.certainty !== 'confirmed');
  const controls = summary.items.filter(m => !m.cancelled && m.kind === 'control' && !m.reconciled);
  const expected = summary.items.filter(m => m.kind === 'income' && pending(m));
  const overdue = paymentRows(summary.allItems.filter(m => m.included && m.overdue && m.kind !== 'income'), rentals);
  const stale = summary.accounts.filter(a => !a.archived && (!a.at || daysBetween(buenosAiresDate(a.at),summary.today) >= 10));
  const review = data.balances.filter(b => b.treatment === 'review');
  if (unclassified) tasks.push({id:'classify', text: unclassified + (unclassified === 1 ? ' movimiento sin clasificar' : ' movimientos sin clasificar'),
    run:() => navigate('movements', {status:'unclassified',review:!hidden})});
  if (previous) tasks.push({id:'previous',text:'Sin clasificar · ' + periodLabel(previous),
    run:() => navigate('movements',{status:'unclassified',review:!hidden},previous)});
  if (overdue.length) tasks.push({id:'due', text:'Pagos vencidos · ' + overdue.length, run:() => navigate('commitments', { status:'overdue' })});
  if (uncertain.length) tasks.push({id:'confirm',text:'Confirmar importes · ' + uncertain.length, run:() => navigate('commitments', { ids:uncertain.map(m => m.id) })});
  if (expected.length) tasks.push({id:'income',text:'Ingresos por cobrar · ' + expected.length,run:() => navigate('movements', {ids:expected.map(m => m.id)})});
  if (review.length) tasks.push({id:'review',text:'Revisar ajustes de saldo · ' + review.length,run:() => navigate('accounts')});
  if (stale.length) tasks.push({id:'balance',text:'Actualizar saldos · ' + stale.length,run:() => hidden ? navigate('accounts') : open({type:'balance',account:data.accounts.find(a => a.id === stale[0].id)})});
  if (controls.length) tasks.push({id:'controls',text:'Revisar resumen · ' + controls.length,run:() => navigate('movements', {ids:controls.map(m => m.id)})});
  if (!tasks.length) return null;
  const visible = tasks.filter(t => !dismissed.includes(t.id));
  return <section className="panel">
    <div className={styles.line}><h2>Para revisar</h2>{dismissed.length > 0 && <button className="text-button" onClick={() => setDismissed([])}>Mostrar ocultos</button>}</div>
    {visible.map(t => <div key={t.id} className={ui.notice}>
      <button className="text-button" onClick={t.run}>{t.text} →</button>
      <button aria-label={'Ocultar aviso · ' + t.text} className="icon-button" onClick={() => setDismissed([...dismissed, t.id])}>×</button>
    </div>)}
  </section>;
}

export function Home(workspace: Workspace) {
  const { data, summary, navigate, open, period } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const [skipped, skip] = useState(false);
  const [currency, change] = useState<Currency>(() => data.accounts.some(a => a.currency === 'USD' && !a.archived)
    && !data.accounts.some(a => a.currency === 'ARS' && !a.archived) ? 'USD' : 'ARS');
  if (!hidden && !skipped && data.revision === 0 && !Object.entries(data).some(([key, rows]) => !['receipts','quotes'].includes(key) && Array.isArray(rows) && rows.length))
    return <Welcome {...workspace} skip={() => skip(true)} />;
  const totals = summary[currency];
  return <div className={ui.dashboard}>
    <div className={ui.primary}>
      <Availability {...workspace} currency={currency} change={change} />
      {!hidden && <QuickActions {...workspace} />}
      {!hidden && !data.accounts.some(a => !a.archived && a.currency === currency) && <button className="button primary" onClick={() => open({type:'account'})}>Agregar cuenta</button>}
      <WalletOverview workspace={workspace} home/>
      <Recent workspace={workspace} currency={currency}/>
    </div>
    <div className={ui.side}><HousingHighlight workspace={workspace} currency={currency}/><Upcoming {...workspace} currency={currency}/><Attention {...workspace} /></div>
    <div className={ui.secondary}>

    {!hidden && <HabitHighlights {...workspace} currency={currency} />}
    <section className="panel">
      <div className={styles.line}><h2>Tu período</h2><small>{periodLabel(period)}</small></div>
      <button className={styles.listButton} onClick={() => navigate('analysis', {currency})}>Consumos confirmados <MoneyValue value={totals.categories.length ? totals.consumption : null} currency={currency} /></button>
      <button className={styles.listButton} onClick={() => navigate('movements', {currency,kind:'income'})}>Por cobrar <MoneyValue currency={currency} value={totals.expected} /></button>
      <button className="text-button" onClick={() => navigate('plan', {currency})}>Ver próximos meses →</button>
    </section>
    </div>
  </div>;
}
