import { MoneyRoute } from './finance-route';
import { Journey } from './finance-journey';
import { useMemo, useRef, useState } from 'react';
import {
  avoidableReport, cents, decimal, equivalences, habitLimits, habitRange, habitReport, habitValue, ratio, settlementResult,
  type Currency, type Habit, type HabitEvent, type HabitReport, type Movement,
} from '@salarivo/finance';
import { dateLabel, money, periodLabel, timestampLabel } from './format';
import { MoneyValue, PercentageValue, usePrivacyMode } from './privacy-mode';
import { CategoryOptions, Check, Empty, Progress, categoryName, type Filters, type Workspace } from './finance-controls';
import { CurrencyChoice } from './finance-ledger';
import { eventLabels, limitLabels, windowLabels } from './finance-habit-forms';
import { HabitSupport } from './finance-habit-support';
import { canMark, personalUses } from './finance-habit-mark';
import styles from './finance.module.css';
import ui from './finance-habits.module.css';

const presets = {
  today: 'Hoy', yesterday: 'Ayer', week: 'Últimos 7 días', month: 'Últimos 30 días', period: 'Por presupuesto',
  calendar: 'Mes calendario', quarter: 'Últimos 3 meses', year: 'Año', all: 'Histórico', custom: 'Elegir fechas',
};
const impacts = {
  pending: 'Saldo por conciliar', reflected: 'Ya reflejado en el saldo', debit: 'Débito en origen',
  held: 'Separado del disponible', linked: 'Impacto en el movimiento vinculado', none: 'Sin ajuste de saldo',
};
type Range = { from: string; to: string };
type Scope = Range & { workspace: Workspace; currency: Currency; habit?: Habit; historical: boolean };
type Report = Scope & { report: HabitReport };
const dates = ({ from, to }: Range) => from === to ? dateLabel(from) : dateLabel(from) + ' – ' + dateLabel(to);
const magnitude = (value: string) => value.replace(/^-/, '');

export function Habits(workspace: Workspace & { filters: Filters }) {
  const { data, filters, period, summary, open } = workspace;
  const [habitId, choose] = useState(filters.habitId ?? '');
  const [currency, change] = useState<Currency>(filters.currency ?? 'ARS');
  const [preset, setPreset] = useState<keyof typeof presets>(filters.habitCalendar ? 'calendar' : 'period');
  const [custom, setCustom] = useState(() => habitRange(data, period, summary.today, 'period'));
  const habit = data.habits.find(row => row.id === habitId);
  const range = preset === 'custom' ? custom : habitRange(data, period, summary.today, preset);
  const valid = dateLabel(range.from) !== '—' && dateLabel(range.to) !== '—' && range.from <= range.to;
  const { enabled: hidden } = usePrivacyMode();
  // Even the names and kinds of private habits may be sensitive on a shared screen.
  if (hidden) return <section className="panel"><h2>Seguimiento privado</h2>
    <Empty>Los hábitos y sus operaciones están ocultos mientras tenés activado el modo privacidad.</Empty></section>;

  return <>
    <div className={ui.toolbar}>
      <label>Seguimiento<select name="habitId" value={habitId} onChange={e => choose(e.target.value)}>
        <option value="">Gastos evitables</option>
        {data.habits.map(h => <option value={h.id} key={h.id}>{h.label}{h.archived && ' · Archivado'}</option>)}
      </select></label>
      <label>Fechas<select name="habitPreset" value={preset} onChange={e => setPreset(e.target.value as keyof typeof presets)}>
        {Object.entries(presets).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {!habit && <CurrencyChoice value={currency} change={change} />}
      <div className={styles.actions}>
        {habit && <button className="text-button" onClick={() => open({ type: 'habit', habit })}>Editar hábito</button>}
        <button className="button secondary" onClick={() => open({ type: 'habit' })}>Nuevo hábito</button>
      </div>
    </div>
    {preset === 'custom' && <div className={ui.pair}>
      <label>Desde<input type="date" value={custom.from} max={custom.to} onChange={e => setCustom({ ...custom, from: e.target.value })} /></label>
      <label>Hasta<input type="date" value={custom.to} min={custom.from} onChange={e => setCustom({ ...custom, to: e.target.value })} /></label>
    </div>}
    {valid ? <Tracking key={[habitId, currency, range.from, range.to].join('/')} {...range}
      workspace={workspace} habit={habit} currency={habit?.currency ?? currency} historical={preset === 'all'} /> :
      <div role="alert" className="message warning">Revisá las fechas. El final debe ser igual o posterior al inicio.</div>}
  </>;
}

function Tracking(scope: Scope) {
  const { habit, currency, from, to, historical, workspace: { data, summary, open, navigate } } = scope;
  const gaming = habit?.kind === 'gaming';
  const [categoryId, setCategory] = useState('');
  const [movementId, setMovement] = useState('');
  const list = useRef<HTMLElement>(null);
  const base = useMemo(() => habit ? habitReport(data, habit, from, to, summary.asOf)
    : avoidableReport(data, currency, from, to, summary.asOf, categoryId || undefined),
  [data, habit, from, to, summary.asOf, currency, categoryId]);
  const linked = new Set(base.events.map(event => event.movementId));
  const options = habit ? [] : [...base.expenses, ...data.movements.filter(m => linked.has(m.id) && !m.cancelled)];
  const selected = options.find(m => m.id === movementId);
  const report = selected ? avoidableReport(data, currency, from, to, summary.asOf, categoryId || undefined, selected.id) : base;
  const context = { ...scope, report };
  const any = !!(report.events.length || report.expenses.length);
  const showMovements = () => {
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: 'start' });
  };
  const amount = (value: string | null) => value === null ? 'Sin datos' : <MoneyValue value={value} currency={currency} />;
  const lossKnown = report.loss !== null;
  const hasTransfers = report.transferCount > 0;
  const hasExpenses = report.confirmedExpenses !== null;
  const title = !habit && hasExpenses && hasTransfers ? 'Gastos y dinero destinado'
    : gaming || hasTransfers ? 'Dinero destinado' : 'Gastos del período';
  const edit = (kind: HabitEvent['kind'], linked = false) => habit && open({ type: 'habitEvent', habit, kind, linked, to: to > summary.today ? summary.today : to,
    from: historical ? report.events.reduce((date, e) => e.date < date ? e.date : date, to) : from });
  return <>
    {!habit && (any || categoryId || selected) && <div className={ui.pair}>
      <label>Categoría<select name="habitCategory" value={categoryId} onChange={e => { setCategory(e.target.value); setMovement(''); }}>
        <option value="">Todas</option><CategoryOptions data={data} />
      </select></label>
      <label>Movimiento<select name="habitMovement" value={selected?.id ?? ''} onChange={e => setMovement(e.target.value)}>
        <option value="">Todos</option>
        {options.map(m => <option key={m.id} value={m.id}>{m.label} · {m.date ? dateLabel(m.date) : periodLabel(m.period)} · {money(m.amount, m.currency)}</option>)}
      </select></label>
    </div>}
    <div className={habit ? ui.summary : undefined}>
      <section className={'panel ' + ui.overview}>
        <div className={styles.line}>
          <h2>{habit?.label ?? 'Gastos evitables'}</h2><small>{historical ? 'Histórico hasta el ' + dateLabel(to) : dates(scope)}</small>
        </div>
        {any ? <>
          <div className={ui.totals}>
            <div>{title}
              <strong>{amount(report.allocated)}</strong>
            </div>
            {(gaming || hasTransfers || lossKnown) && <div>{lossKnown ? 'Pérdida neta confirmada' : 'Resultado en plataforma'}
              {lossKnown ? <strong className={report.loss?.startsWith('-') ? styles.negative : undefined}>{amount(report.loss)}</strong>
                : <span className={styles.amber}>Pérdida real pendiente de confirmar</span>}
              {lossKnown && !!report.missing.length && <span className={styles.amber}>Resultado parcial</span>}
            </div>}
          </div>
          {!habit && hasTransfers && hasExpenses && <div className={styles.line}>Gastos confirmados {amount(report.confirmedExpenses)}</div>}
          <div className={styles.line}>
            <span>{report.count} {report.count === 1 ? 'movimiento' : 'movimientos'}</span>
            <span className={report.pending ? styles.amber : styles.tag}>{report.pending} por conciliar</span>
          </div>
          {report.lastIncomePercent !== null && <div className={styles.line}>Del último ingreso acreditado
            <strong><PercentageValue value={report.lastIncomePercent} /></strong>
          </div>}
          <div className={styles.line}>Del ingreso acreditado del período
            {report.incomePercent !== null ? <PercentageValue value={report.incomePercent} /> : 'Sin datos'}
          </div>
          {!historical && <div className={styles.line}>Cambio frente al período anterior {amount(report.delta)}</div>}
          {!!report.unconverted && <p className="message warning">Sin sumar por falta de cotización · {report.unconverted}</p>}
          <button className="text-button" onClick={showMovements}>Ver movimientos</button>
        </> : <Empty>Sin operaciones para estas fechas y filtros. Probá con Histórico o revisá la moneda.</Empty>}
        {!gaming && <>
          {!habit && <p className={styles.hint}>Marcá un gasto en Movimientos o creá un hábito para seguir las categorías que elijas.</p>}
          <button className="text-button" onClick={() => navigate('movements', { currency })}>Marcar gastos en Movimientos →</button>
        </>}
      </section>
      {habit && <Limits habit={habit} workspace={scope.workspace} />}
    </div>
    {gaming && <>
      {!habit.archived && <div className={ui.actions}>
        <button className="button secondary" onClick={() => edit('allocated')}>Registrar dinero destinado</button>
        <button className="button secondary" onClick={() => edit('deposit')}>Registrar depósito</button>
        <button className="button secondary" onClick={() => edit('withdrawal')}>Registrar retiro</button>
        <button className="button secondary" onClick={() => edit('closing')}>Actualizar saldo</button>
        <button className="button secondary" onClick={() => edit('settlement')}>Confirmar resultado</button>
        <button className="button secondary" onClick={() => edit('wallet')}>Otra operación</button>
        <button className="text-button" onClick={() => edit('wallet', true)}>Vincular transferencia</button>
        <button className="text-button" onClick={() => navigate('habitImport', { habitId: habit.id })}>Importar operaciones</button>
      </div>}
      <HabitSupport />
    </>}
    {(any || habit) && <div className={styles.grid}>
      {gaming && <Settlement {...context} />}
      <Impact {...context} title={title} />
      {habit && <Protection {...context} habit={habit} />}
      {any && <Breakdown {...context} />}
    </div>}
    {any && <section className={'panel ' + ui.entries} ref={list} tabIndex={-1}>
      <Entries {...context} />
    </section>}
  </>;
}

function Limits({ habit, workspace: { data, summary, open } }: { habit: Habit; workspace: Workspace }) {
  const limits = habitLimits(data, habit, summary.today);
  return <section className="panel">
    <div className={styles.line}><h2>Límites personales</h2>
      <button className="text-button" onClick={() => open({ type: 'habit', habit, section: 'limits' })}>Configurar límites</button>
    </div>
    {limits.map(limit => {
      const display = (v: string) => limit.metric === 'count' ? v.replace(/\.00$/, '') + ' op.' : <MoneyValue value={v} currency={habit.currency} />;
      return <div key={limit.metric + limit.window} className={ui.limit}>
        <div className={styles.line}><strong>{limitLabels[limit.metric]} · {windowLabels[limit.window]}</strong>{display(limit.value)}</div>
        <small>{dates(limit)} · {limit.actual === null ? 'Sin datos' : <>Registrado {display(limit.actual)}</>}</small>
        {limit.excess !== null && cents(limit.excess) > 0n ? <strong className={styles.negative}>Superaste el límite en {display(limit.excess)}.</strong>
          : limit.alert !== null && <span className={styles.amber}>Alcanzaste el {limit.alert}% del límite.</span>}
      </div>;
    })}
    {!limits.length && <Empty>No definiste límites. Podés fijarlos en cero.</Empty>}
    <small>Los avisos se calculan para las fechas vigentes. Salarivo no puede bloquear operaciones externas.</small>
  </section>;
}

function Settlement({ report, currency }: Report) {
  const lines = [
    ['Saldo inicial', report.opening], ['Depósitos efectivos', report.deposits], ['Retiros efectivos', report.withdrawals],
    ['Saldo final en plataforma', report.balance], ['Comisiones', report.fees], ['Bonificaciones', report.bonuses],
    ['Ajustes', report.adjustments], ['Resultado neto confirmado', report.result],
  ];
  return <section className="panel">
    <h2>Conciliación en plataforma</h2>
    {!!report.missing.length && <p className="message warning">Falta confirmar · {report.missing.join(' · ')}</p>}
    {lines.map(([label, value]) => <div key={label} className={styles.line}>{label}
      {value === null ? <small>Sin informar</small> : <MoneyValue currency={currency} value={value}
        className={value.startsWith('-') ? styles.negative : undefined} />}
    </div>)}
    <details className={styles.extra}>
      <summary>Cómo se calcula la pérdida</summary>
      <p>Saldo inicial más depósitos efectivos, menos retiros y saldo final. El resultado neto tiene el signo opuesto.
        Las comisiones, bonificaciones y ajustes se informan por separado.</p>
      <small>Una transferencia o un retiro por sí solos no confirman el resultado. Usá saldos de la misma plataforma, período y moneda.</small>
    </details>
  </section>;
}

function Impact({ habit, report, currency, title, workspace: { open } }: Report & { title: string }) {
  const [showLoss, setLoss] = useState(false);
  const loss = showLoss && report.loss !== null;
  const selected = loss ? magnitude(report.loss!) : report.allocated;
  const factors = equivalences(selected, report, habit);
  const amount = (v: string | null) => v === null ? 'Sin datos' : <MoneyValue currency={currency} value={v} />;
  const decimalLabel = (v: string) => v.replace('.', ',');
  return <section className="panel">
    <div className={styles.line}><h2>Impacto en tus ingresos</h2>
      {habit && <button className="text-button" onClick={() => open({ type: 'habit', habit, section: 'references' })}>Referencias</button>}
    </div>
    {report.loss !== null && <div className={styles.switcher} role="group" aria-label="Base de comparación">
      <button aria-pressed={!loss} onClick={() => setLoss(false)}>Destinado</button>
      <button aria-pressed={loss} onClick={() => setLoss(true)}>Pérdida</button>
    </div>}
    <div className={styles.line}><strong>{loss ? 'Pérdida confirmada' : title}</strong>
      <strong className={loss && report.loss?.startsWith('-') ? styles.negative : undefined}>{amount(loss ? report.loss : selected)}</strong>
    </div>
    <div className={styles.line}><span>Último ingreso acreditado<small>{amount(report.lastIncome)}</small></span>
      <PercentageValue value={factors.lastIncomePercent} /></div>
    <div className={styles.line}><span>Ingresos del período<small>{amount(report.income)}</small></span>
      <PercentageValue value={factors.incomePercent} /></div>
    {factors.incomeDays !== null && <>
      <div className={styles.line}>Días de ingreso equivalente <strong>{decimalLabel(factors.incomeDays)}</strong></div>
      <small>Tomamos el último ingreso y lo dividimos por 30 días corridos.</small>
    </>}
    {factors.rent !== null && <div className={styles.line}>Meses de alquiler <strong>{decimalLabel(factors.rent)}</strong></div>}
    {factors.housing !== null && <div className={styles.line}>Meses de gastos básicos <strong>{decimalLabel(factors.housing)}</strong></div>}
    {factors.loan !== null && <div className={styles.line}>Cuotas de préstamo <strong>{decimalLabel(factors.loan)}</strong></div>}
    {factors.goal !== null && <div className={styles.line}>Del objetivo de ahorro <PercentageValue value={factors.goal} /></div>}
    {habit?.references && <small>Referencias personales del {dateLabel(habit.references.asOf)}.</small>}
    {habit && !habit.references && <small>En Referencias podés comparar con el alquiler, los gastos básicos, una cuota o tu objetivo de ahorro.</small>}
    {report.avoided !== null && <div className={styles.note}>
      <strong>Si hubieras evitado estos gastos, habrías conservado aproximadamente {amount(report.avoided)}.</strong>
      <small>Escenario hipotético con pagos de gastos, consumos de tarjeta y pérdidas confirmadas. Excluye transferencias internas y dinero que conservás.</small>
    </div>}
  </section>;
}

function Protection({ habit, currency, report, from, to, workspace: { summary, open } }: Report & { habit: Habit }) {
  const asOf = summary.today;
  const since = report.lastDepositDate && (Date.parse(asOf) - Date.parse(report.lastDepositDate)) / 86400000;
  return <section className="panel">
    <div className={styles.line}><h2>Medidas de cuidado</h2>
      <button className="text-button" onClick={() => open({ type: 'habit', habit, section: 'pause' })}>Pausa y alertas</button>
    </div>
    {habit.pauseUntil ? <p>{habit.pauseUntil >= summary.today ? 'Pausa hasta el ' : 'Pausa finalizada el '}{dateLabel(habit.pauseUntil)}</p>
      : <small>Podés elegir una fecha de pausa para este hábito.</small>}
    {habit.kind === 'gaming' && <>
    {habit.noDeposits && <p>Objetivo personal · no hacer nuevos depósitos.</p>}
    <div className={styles.line}>Último depósito registrado
      <strong>{report.lastDepositDate ? dateLabel(report.lastDepositDate) : 'Sin datos'}</strong>
    </div>
    {typeof since === 'number' && since >= 0 && <small>{since} {since === 1 ? 'día' : 'días'} desde el último depósito al {dateLabel(asOf)}.</small>}
    {report.kept !== null && <div className={styles.line}>Decidiste conservar <MoneyValue currency={currency} value={report.kept} /></div>}
    {report.depositClusters && <p className={habit.repeatWarning ? 'message warning' : styles.hint}>Registraste varios depósitos el mismo día.</p>}
    {report.rapidTransfers && <p className={styles.hint}>Hay transferencias con pocas horas de diferencia.</p>}
    {report.increasing && <p className={styles.hint}>Hay operaciones consecutivas con importes en aumento.</p>}
    {!habit.archived && <button className="text-button" onClick={() => open({ type: 'habitEvent', kind: 'kept', habit, from, to: to < asOf ? to : asOf })}>Registrar dinero conservado</button>}
    </>}
  </section>;
}

function Breakdown({ report, habit, currency, workspace: { data } }: Report) {
  const groups = {
    months: 'Evolución mensual', days: 'Por día', categories: 'Por categoría', accounts: 'Por cuenta', platforms: 'Por plataforma',
  };
  const [filter, choose] = useState<keyof typeof groups>('months');
  const [page, go] = useState(0);
  const accounts = new Map(data.accounts.map(a => [a.id, a.label]));
  const names = new Map(data.categories.map(c => [c.id, c.label]));
  const rows: { label: string; amount: string | null; loss?: string | null }[] = filter === 'months'
    ? report.months.map(row => ({ ...row, label: periodLabel(row.month) }))
    : filter === 'days' ? report.days.map(row => ({ ...row, label: dateLabel(row.date) }))
    : filter === 'categories' ? report.categories.map(row => ({ ...row, label: names.get(row.categoryId ?? '') ?? 'Sin clasificar' }))
    : filter === 'accounts' ? report.accounts.map(row => ({ ...row, label: accounts.get(row.accountId ?? '') ?? 'Sin cuenta informada' }))
    : report.platforms.map(row => ({ ...row, label: row.platform ?? 'Sin plataforma informada' }));
  const peak = decimal(rows.reduce((max, row) => [row.amount, row.loss].reduce<bigint>((acc, v) =>
    v && cents(magnitude(v)) > acc ? cents(magnitude(v)) : acc, max), 0n));
  const last = Math.max(0, Math.ceil(rows.length / 8) - 1);
  const offset = Math.min(page, last) * 8;
  const bar = (label: string, amount: string) => <div className={amount.startsWith('-') ? ui.loss : styles.segment}>
    <span className={styles.line}>{label}<MoneyValue value={amount} currency={currency} /></span>
    <Progress percent={ratio(magnitude(amount), peak)} />
  </div>;
  return <section className="panel">
    <div className={styles.line}><h2>Distribución</h2>
      <select aria-label="Agrupar por" value={filter} onChange={e => { choose(e.target.value as keyof typeof groups); go(0); }}>
        {Object.entries(groups).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
    {habit?.kind === 'gaming' && <div className={styles.line}>Transferencias de origen <strong>{report.transferCount || 'Sin registros'}</strong></div>}
    <div className={styles.line}>Promedio <MoneyValue value={report.average} currency={currency} /></div>
    <div className={styles.line}>Máximo <MoneyValue value={report.maximum} currency={currency} /></div>
    {filter === 'categories' && <small>Solo gastos por categoría. Cada parte de un gasto dividido cuenta por su importe.</small>}
    {!rows.length && <Empty>Sin datos para esta distribución.</Empty>}
    {rows.slice(offset, offset + 8).map(({ label, amount, loss }, index) => <div className={ui.slice} key={index}>
      <strong>{label}</strong>
      {amount !== null && bar(habit?.kind === 'general' || filter === 'categories' ? 'Gastos' : 'Destinado', amount)}
      {loss && bar('Pérdida confirmada', loss)}
      {!amount && !loss && <small>Sin datos</small>}
    </div>)}
    {last > 0 && <Pagination current={Math.min(page, last)} last={last} go={go} />}
  </section>;
}

function Pagination({ current, last, go }: { current: number; last: number; go: (page: number) => void }) {
  return <div className={styles.line}>
    <button className="button compact" disabled={!current} onClick={() => go(current - 1)}>Anterior</button>
    <small>{current + 1} / {last + 1}</small>
    <button className="button compact" disabled={current >= last} onClick={() => go(current + 1)}>Siguiente</button>
  </div>;
}

function Entries(context: Report) {
  const { workspace: { data, open, navigate, summary }, report, habit } = context;
  const [pending, setPending] = useState(false);
  const [page, go] = useState(0);
  const [selected, select] = useState<string[]>([]);
  const unresolved = new Set(report.pendingIds);
  const eligible = (e: HabitEvent) => !!habit && e.impact === 'pending' && (e.kind === 'allocated' || e.kind === 'wallet')
    && !e.cancelled && !e.parentId;
  const chosen = report.events.filter(e => eligible(e) && selected.includes(e.id));
  const rows = [
    ...report.events.map(event => ({ id: event.id, date: event.date + (event.time ?? ''), event })),
    ...report.expenses.map(expense => ({ id: expense.id, date: expense.date ?? expense.due ?? expense.period, expense })),
  ].filter(row => !pending || unresolved.has(row.id)).sort((a, b) => b.date.localeCompare(a.date));
  const last = Math.max(0, Math.ceil(rows.length / 10) - 1);
  const current = Math.min(page, last);
  const original = (m: Movement) => <div className={styles.actions}>
    <button className="text-button" onClick={() => navigate('movements', { ids: [m.id], allPeriods: true })}>Ver movimiento original</button>
    {canMark(summary.allItems.find(item => item.id === m.id) ?? m) &&
      <button className="text-button" onClick={() => open({ type: 'mark', items: [m] })}>Editar marca</button>}
  </div>;
  return <>
    <div className={styles.line}>
      <h2>Movimientos y operaciones</h2>
      <Check name="pending" checked={pending} onChange={next => { setPending(next); go(0); select([]); }}>Solo pendientes</Check>
    </div>
    {habit && !!chosen.length && <div className={styles.note}>
      <strong>Operaciones seleccionadas · {chosen.length}</strong>
      <div className={styles.actions}>
        <button className="button primary" onClick={() => open({ type: 'reconcile', habit, events: chosen })}>Conciliar</button>
        <button className="text-button" onClick={() => select([])}>Limpiar selección</button>
      </div>
    </div>}
    {report.expenses.some(m => m.splits?.length) && <small>Se muestra cada movimiento original completo. En los totales solo se incluyen las partes seleccionadas.</small>}
    {!rows.length && <Empty>Sin operaciones para revisar.</Empty>}
    {rows.slice(current * 10, (current + 1) * 10).map((row, index) => {
      if ('event' in row) {
        const e = row.event;
        const movement = e.movementId && data.movements.find(m => m.id === e.movementId);
        return <article className={styles.movement} key={e.id}>
          {eligible(e) && <input type="checkbox" aria-label={'Seleccionar operación ' + (current * 10 + index + 1)}
            checked={selected.includes(e.id)} disabled={chosen.length >= 300 && !selected.includes(e.id)}
            onChange={ev => select(ev.target.checked ? [...selected, e.id] : selected.filter(id => id !== e.id))} />}
          <div className={styles.flex}>
            <MoneyRoute data={data} record={e}/>
            <Operation {...context} event={e} />
            <Journey workspace={context.workspace} record={e}/>
            {movement && original(movement)}
          </div>
        </article>;
      }
      const m = row.expense;
      return <article className={styles.movement} key={m.id}>
        <div className={styles.flex}>
          <small>{m.date ? dateLabel(m.date) : periodLabel(m.period)} · {m.splits?.length ? 'Varias categorías' : categoryName(data, m.categoryId)}</small>
          <div className={styles.line}><strong>{m.label}</strong><MoneyValue currency={m.currency} value={m.amount} /></div>
          <div className={styles.line}>{m.personalUse ? personalUses[m.personalUse] : m.avoidable ? 'Gasto evitable' : 'Por categoría'}
            {unresolved.has(m.id) && <span className={styles.amber}>Por confirmar</span>}</div>
          <MoneyRoute data={data} record={m}/>
          {original(m)}
        </div>
      </article>;
    })}
    {last > 0 && <Pagination current={current} last={last} go={go} />}
  </>;
}

function Operation({ workspace: { data, open, navigate }, habit, currency, event: e, from, to }: Report & { event: HabitEvent }) {
  const owner = habit ?? data.habits.find(row => row.id === e.habitId);
  const account = (id?: string) => data.accounts.find(a => a.id === id);
  const transfer = e.transferId && data.transfers.find(t => t.id === e.transferId);
  const parent = e.parentId && data.habitEvents.find(row => row.id === e.parentId);
  const value = e.settlement ? settlementResult(e.settlement) : e.kind === 'manualLoss' ? '-' + e.value : e.value;
  const converted = e.unit !== currency && habitValue(e, currency);
  const status = e.excluded ? 'Fuera de indicadores' : e.confirmed ? 'Operación confirmada' : 'Operación por confirmar';
  return <>
    <small>{dateLabel(e.date)} {e.time}{!habit && owner && ' · ' + owner.label}</small>
    <div className={styles.line}><strong>{eventLabels[e.kind]}</strong>
      <strong className={value.startsWith('-') ? styles.negative : undefined}><MoneyValue currency={e.unit} value={value} /></strong>
    </div>
    <small>{[account(e.accountId)?.label, e.wallet, e.platform].filter(Boolean).join(' → ')}</small>
    <div className={styles.line}>
      <span className={e.impact === 'pending' || !e.confirmed ? styles.amber : undefined}>{impacts[e.impact]}</span>
      <span>{status}</span>
    </div>
    {e.unit !== currency && <small>{converted ? <>Equivalente <MoneyValue currency={currency} value={e.kind === 'manualLoss' ? '-' + converted : converted} /> · {e.rate} · {e.rateSource}</> : 'Falta la cotización'}</small>}
    {e.settlement && <small>{dates(e.settlement)}</small>}
    {e.lossFrom && <small>{dates({ from: e.lossFrom, to: e.date })}</small>}
    {parent && <small>Etapa vinculada a {eventLabels[parent.kind]} · {dateLabel(parent.date)} {parent.time}</small>}
    {transfer && <small>Transferencia · {timestampLabel(transfer.at)} · {account(transfer.fromId)?.label} → {account(transfer.toId)?.label}</small>}
    {(e.notes || e.voucher || e.group) && <details className={styles.extra}>
      <summary>Referencias y notas</summary>
      {e.group && <p>Conciliación · {e.group}</p>}{e.voucher && <p>Comprobante · {e.voucher}</p>}{e.notes && <p>{e.notes}</p>}
    </details>}
    <div className={styles.actions}>
      {owner && <button className="text-button" onClick={() => open({ type: 'habitEvent', habit: owner, kind: e.kind, event: e, from, to })}>Editar operación</button>}
      {transfer && <button className="text-button" onClick={() => navigate('movements', { ids: [transfer.id], allPeriods: true })}>Ver transferencia original</button>}
    </div>
  </>;
}
