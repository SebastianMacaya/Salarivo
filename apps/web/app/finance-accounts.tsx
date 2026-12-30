import { MoneyRoute } from './finance-route';
import { FlowAnalysis } from './finance-flow';
import { useEffect, useRef, useState } from 'react';
import { cashStatistics, cents, decimal, type Account, type Balance } from '@salarivo/finance';
import { dateLabel, periodLabel, timestampLabel } from './format';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { BrandMark, orderedProducts } from './finance-identity';
import { AccountFace, BankGroups, WalletOverview, preference } from './finance-wallet';
import wallet from './finance-wallet.module.css';
import { currencies, type Workspace } from './finance-controls';
import styles from './finance.module.css';
import view from './finance-accounts.module.css';

export const accountTypes = {
  bank: 'Cuenta bancaria', wallet: 'Billetera virtual', cash: 'Efectivo', investment: 'Inversión', other: 'Otro',
};
export const liquidityLabels = {
  immediate: 'Disponible ahora', delayed: 'Después de un plazo', locked: 'Al vencimiento', excluded: 'No incluir por ahora',
};
const treatmentLabels = {
  correction: 'Solo saldo', review: 'Para revisar', income: 'Ingreso registrado',
  expense: 'Gasto registrado', linked: 'Movimiento vinculado',
};

export function Accounts(workspace: Workspace & { focusId?:string }) {
  const { data, summary, open } = workspace;
  const { enabled: hidden } = usePrivacyMode();
  const active = orderedProducts(data.accounts.filter(a => !a.archived));
  const [mode,change] = useState<'all'|'money'|'invest'|'bank'>('all');
  const [drag,start] = useState('');
  const compact = data.settings[0]?.accountView==='compact';
  const update = (patch:Partial<ReturnType<typeof preference>>) => void workspace.save({settings:[{...preference(data),...patch}]});
  const archived = data.accounts.filter(a => a.archived);
  const cash = active.filter(a => a.type !== 'investment');
  const investments = active.filter(a => a.type === 'investment');

  const balances = new Map<string, Balance[]>();
  for (const b of data.balances) {
    if (!balances.has(b.accountId)) balances.set(b.accountId, []);
    balances.get(b.accountId)!.push(b);
  }
  const state = new Map(summary.accounts.map(a => [a.id, a]));
  const render = (account: Account) => <AccountRow key={account.id} workspace={workspace} account={account} focused={workspace.focusId === account.id}
    current={state.get(account.id)!} canTransfer={active.length > 1} cuts={balances.get(account.id) ?? []} />;
  const list = (rows:Account[]) => {
    function allowed(i:number,j:number) { return !!rows[i] && !!rows[j] && i!==j && !!rows[i].favorite===!!rows[j].favorite; }
    function move(i:number,j:number){
      if (hidden || workspace.busy || !allowed(i,j)) return;
      const sorted = [...rows];sorted.splice(j,0,...sorted.splice(i,1));
      void workspace.save({accounts:sorted.flatMap((a,order)=>order===a.order ? [] : [{...a,order}])},'Orden guardado');
    }
    return <div className={compact?wallet.list:wallet.grid}>{rows.map((a,i)=>
      <div key={a.id} className={wallet.product}
        onDragOver={e=>{if(allowed(rows.findIndex(b=>b.id===drag),i))e.preventDefault();}}
        onDrop={e=>{e.preventDefault();move(rows.findIndex(b=>b.id===drag),i);start('');}}>
        <div draggable={!hidden && rows.length>1 && !workspace.busy} onDragStart={e=>{e.dataTransfer.setData('text/plain','');start(a.id);}}
          onDragEnd={()=>start('')}>{render(a)}</div>
        {!hidden && <div className={wallet.tools}>
          <button type="button" aria-label="Favorita" aria-pressed={!!a.favorite} onClick={()=>void workspace.save({accounts:[{...a,favorite:!a.favorite}]})}>{a.favorite?'★':'☆'}</button>
          {rows.length>1 && <>
            <button type="button" aria-label="Subir cuenta" disabled={!allowed(i,i-1)} onClick={()=>move(i,i-1)}>↑</button>
            <button type="button" aria-label="Bajar cuenta" disabled={!allowed(i,i+1)} onClick={()=>move(i,i+1)}>↓</button>
          </>}
          <button type="button" onClick={()=>void workspace.save({accounts:[{...a,hidden:!a.hidden}]})}>
            {a.hidden?'Mostrar en inicio':'Ocultar del inicio'}</button>
        </div>}
      </div>)}</div>;
  };
  return <>
    <div className={wallet.nav}>
      <div className={wallet.filters}>
        {([['all','Todas'],['money','Mi dinero'],['invest','Inversiones'],['bank','Por entidad']] as const).map(([key,title])=>
          <button type="button" key={key} aria-pressed={mode===key} onClick={()=>change(key)}>{title}</button>)}
        <button type="button" onClick={()=>workspace.navigate('cards')}>Tarjetas →</button>
      </div>
      {!hidden && <div className={wallet.display}>
        <button className="text-button" onClick={()=>update({accountView:compact?'cards':'compact'})}>
          {compact?'Vista de tarjetas':'Compacta'}</button>
        <label className={styles.check}><input type="checkbox" checked={!!data.settings[0]?.hideLast4}
          onChange={e=>update({hideLast4:e.target.checked})}/>Ocultar últimos 4 dígitos</label>
      </div>}
    </div>
    {!hidden && <div className={styles.actions}>
      <button className="button primary" onClick={() => open({ type: 'account' })}>Agregar cuenta</button>
      <button className="button secondary" onClick={() => open({ type: 'account', investment: true })}>Agregar inversión</button>
      {active.length > 1 && <button className="text-button" onClick={() => open({ type: 'transfer' })}>Transferir</button>}
    </div>}
    {!active.length && <section className="panel">
      <div className="panel-heading"><h2>¿Dónde tenés tu dinero?</h2></div>
      <p>Agregá tu banco, una billetera o efectivo. Podés registrar un saldo por moneda sin contar ese dinero como ingreso.</p>
    </section>}
    {mode==='bank'?<BankGroups workspace={workspace}/>:<>
      {mode!=='invest' && !!cash.length && <section className={wallet.section} aria-label="Tus cuentas">{list(cash)}</section>}
      {mode!=='money' && !!investments.length && <section className={wallet.section}><h2>Inversiones</h2>{list(investments)}</section>}
      {mode==='invest' && !investments.length && <p>Podés sumar fondos, plazos fijos u otras inversiones.</p>}
    </>}
    <WalletOverview workspace={workspace}/>
    {!!archived.length && <details className={'panel ' + styles.extra}><summary>Archivadas ({archived.length})</summary>{archived.map(render)}</details>}
    <CashHistory {...workspace} />
  </>;
}

function AccountRow({ workspace, account, cuts, current, canTransfer, focused }: {
  workspace: Workspace; account: Account; focused:boolean; cuts: Balance[]; current: Workspace['summary']['accounts'][number]; canTransfer: boolean;
}) {
  const { enabled: hidden } = usePrivacyMode();
  const { open,summary,navigate,data }=workspace;
  const row = useRef<HTMLElement>(null);
  useEffect(() => { if (focused) row.current?.scrollIntoView({block: 'center'}); }, [focused]);
  const [expanded, setExpanded] = useState(focused);
  const [limit, setLimit] = useState(20);
  const { currency, investment, archived } = account;
  const withdrawable = current.amount !== null && investment?.withdrawable && cents(investment.withdrawable) < cents(current.amount)
    ? investment.withdrawable : current.amount;
  const amount = (value: string | null) => <MoneyValue value={value} currency={currency} />;
  const adjust = () => open({ type: 'balance', account });
  const pending = cuts.filter(b => b.treatment === 'review');
  const review = (b: Balance) => open({ type: 'balance', account, review: b });
  const go = (movementId: string) => navigate('movements', { ids: [movementId], allPeriods: true });
  return <article className={view.account} ref={row}>
    <button type="button" className={wallet.faceButton} onClick={()=>setExpanded(!expanded)} aria-expanded={expanded}>
      <AccountFace account={account} amount={current.amount} current={current} compact={data.settings[0]?.accountView==='compact'} hideLast4={data.settings[0]?.hideLast4}/>
    </button>
    {investment && <div className={styles.line}>
      {investment.liquidity && investment.liquidity !== 'excluded' && <span>{liquidityLabels[investment.liquidity]}</span>}
      {investment.maturity && <span>Vence {dateLabel(investment.maturity)}</span>}
    </div>}
    {!archived && current.habitHeld !== '0.00' && <button className={styles.listButton} onClick={()=>navigate('habits')}>Separado por hábitos {amount(current.habitHeld)}</button>}
    <div className={wallet.status} data-expanded={expanded}>
      <small>{current.at ? 'Actualizado el ' + timestampLabel(current.at) : 'Falta el saldo inicial'}</small>
      <small>{archived?'Archivada':current.included?'Incluida en el disponible':'Fuera del disponible'}{pending.length?' · Para revisar':''}</small>
    </div>
    <div className={styles.actions+' '+wallet.quick} data-expanded={expanded}>
      {!hidden && !archived && !investment && <button className="button compact" onClick={()=>open({type:'entry',kind:'expense',accountId:account.id,currency})}>Agregar gasto</button>}
      {!hidden && !archived && <button className="button compact" onClick={adjust}>{investment ? 'Actualizar inversión' : 'Ajustar saldo'}</button>}
    </div>
    {!hidden && !archived && pending.length > 0 && <button className="text-button" onClick={() => review(pending[0])}>Revisar diferencia de saldo ({pending.length})</button>}
    <div className={styles.actions+' '+wallet.more} data-expanded={expanded}>
      <button className="text-button" onClick={() => navigate('movements', { accountId: account.id, allPeriods: true })}>Ver movimientos</button>
      <button className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Ver menos' : 'Más opciones'}</button>
    </div>
    {expanded && <div className={view.detail}>
      {!hidden && <div className={styles.actions}>
        {!archived && <>
          {!investment && <>
            {account.alias && <SensitiveValue value={account.alias}/>}
            <button className="button compact" onClick={() => open({ type: 'entry', kind: 'income', accountId: account.id, currency })}>Agregar ingreso</button>
          </>}
          {canTransfer && <button className="button compact" onClick={() => open({ type: 'transfer', account })}>{investment ? 'Retirar a otra cuenta' : 'Transferir'}</button>}
          {current.included && <button className="button compact" onClick={() => open({ type: 'reserve', accountId: account.id })}>Reservar dinero</button>}
        </>}
        <button className="text-button" onClick={() => open({ type: 'account', account })}>{investment ? 'Editar inversión' : 'Editar cuenta'}</button>
      </div>}
      {investment && <>
        <div className={styles.line}>Capital aportado{current.capital === null ? 'Sin confirmar' : amount(current.capital)}</div>
        {current.gain !== null && <div className={styles.line}>Variación sin realizar{amount(current.gain)}</div>}
        {investment.liquidity === 'immediate' && <div className={styles.line}>Para retirar ahora{amount(withdrawable)}</div>}
        <small>La variación compara el valor actual con el capital que sigue invertido. Actualizar el valor no registra un ingreso.</small>
      </>}
      {current.reserved !== '0.00' && <>
        <strong>Dinero reservado</strong>
        {current.reservations.map(r =>
          <button className={styles.listButton} key={r.movementId} onClick={() => go(r.movementId)}>
            <SensitiveValue value={summary.allItems.find(m => m.id === r.movementId)?.label} />{amount(r.amount)}
          </button>)}
        <button className="text-button" onClick={() => navigate('commitments', { accountId: account.id })}>Compromisos de la cuenta</button>
      </>}
      {!hidden && <FlowAnalysis workspace={{...workspace,period:summary.livePeriod}} accountId={account.id} currency={currency}/>}
      {current.delta !== '0.00' && <div className={styles.line}>Movimientos posteriores al saldo{amount(current.delta)}</div>}
      {!!cuts.length && <details className={styles.extra}>
        <summary>{investment ? 'Historial de valuaciones' : 'Historial de saldos'} ({cuts.length})</summary>
        {investment && <small>Actualizar el valor informado modifica el capital conocido. Una valuación por sí sola no acredita un rendimiento en otra cuenta.</small>}
        <small>El último saldo y los movimientos posteriores determinan el valor actual. Para corregirlo, registrá un nuevo saldo.</small>
        {cuts.slice().sort((a,b) => b.at.localeCompare(a.at)).slice(0, limit).map(b => <div className={styles.row} key={b.id}>
          <span>{investment && <span className={styles.actions}><BrandMark entity={account} size={26}/>Valuación · <SensitiveValue value={account.label}/></span>}<small>{timestampLabel(b.at)}</small>{amount(b.amount)}
            {b.difference && <small>Diferencia {amount(b.difference)}{b.treatment && ' · ' + treatmentLabels[b.treatment]}</small>}
          </span>
          {b.movementId ? <button className="text-button" onClick={() => go(b.movementId!)}>Ver movimiento</button>
            : !hidden && !archived && b.difference && cents(b.difference) !== 0n &&
              <button className="text-button" onClick={() => review(b)}>Revisar diferencia</button>}
        </div>)}
        {cuts.length > limit && <button className="text-button" onClick={() => setLimit(limit + 20)}>Ver más saldos</button>}
      </details>}
    </div>}
  </article>;
}

function CashHistory({ data, summary, open, navigate, rentals }: Workspace) {
  const { enabled: hidden } = usePrivacyMode();
  const account = (id: string) => data.accounts.find(a => a.id === id);
  const payments = currencies.flatMap(c => cashStatistics(data, summary, c).flows)
    .filter(p=>!p.rent || rentals.byPayment.get(p.groupId!)?.[0]?.id===p.id)
    .sort((a, b) => b.at.localeCompare(a.at));
  const [limit, setLimit] = useState(25);
  return <>
    {!!payments.length && <details className={'panel ' + styles.extra}>
      <summary>Cobros y pagos · {periodLabel(summary.period)}</summary>
      {payments.slice(0, limit).map(p => {
        const movement = data.movements.find(m => m.id === p.movementId)!;
        const batch = p.rent && p.groupId ? rentals.byPayment.get(p.groupId) : undefined;
        const a = account(p.accountId)!;
        return <button key={p.id} type="button" className={styles.listButton} onClick={() => navigate('movements', { ids: batch?.map(x=>x.movementId) ?? [movement.id] }, movement.period)}>
          <span><MoneyRoute data={data} record={movement} payment={p}/><SensitiveValue value={batch ? "Alquiler" : movement.label} /><small><SensitiveValue value={a.label} /> · {timestampLabel(p.at)}{p.reflected && ' · Ya incluido en saldo'}</small></span>
          <span>{movement.kind === 'income' ? 'Cobro' : movement.kind === 'refund' ? 'Reintegro' : 'Pago'} · <MoneyValue value={batch ? decimal(batch.reduce((sum,x)=>sum+cents(x.amount),0n)) : p.debit ?? p.amount} currency={a.currency} /></span>
        </button>;
      })}
      {payments.length > limit && <button className="button secondary" onClick={() => setLimit(limit + 25)}>Ver más</button>}
    </details>}
    {!!data.transfers.length && <details className={'panel ' + styles.extra}><summary>Transferencias entre mis cuentas</summary>
      {data.transfers.slice().sort((a,b) => b.at.localeCompare(a.at)).slice(0, limit).map(t => {
        const from = account(t.fromId)!, to = account(t.toId)!;
        return <div className={styles.row} key={t.id}>
          <span><MoneyRoute data={data} record={t} variant="inline"/><MoneyValue value={t.amount} currency={from.currency} /> → <MoneyValue value={t.received} currency={to.currency} />
            <small>{timestampLabel(t.at)}{t.reversed && ' · Revertida'}</small>
            {t.rate && <small>Pesos por dólar · <SensitiveValue value={t.rate.replace('.', ',')} /></small>}
            {t.fee && <small>Comisión · <MoneyValue value={t.fee} currency={from.currency} /></small>}
            {t.capital && <small>Capital retirado · <MoneyValue value={t.capital} currency={from.currency} /> · Resultado antes de comisión <MoneyValue value={decimal(cents(t.amount) - cents(t.capital))} currency={from.currency} /></small>}
          </span>
          <button className="text-button" onClick={()=>navigate('movements',{ids:[t.id],allPeriods:true})}>Ver transferencia</button>
          {!t.reversed && !hidden && <button className="text-button" onClick={() => open({ type: 'reverse', transfer: t })}>Revertir</button>}
        </div>;
      })}
      {data.transfers.length > limit && <button className="button secondary" onClick={() => setLimit(limit + 25)}>Ver más</button>}
    </details>}
  </>;
}
