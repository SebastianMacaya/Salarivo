import { useState } from 'react';
import { cents, decimal, isCreditCard, ratio, type Account, type Card, type Currency, type FinanceData, type Loan, type Settings } from '@salarivo/finance';
import { MoneyValue, SensitiveValue, usePrivacyMode } from './privacy-mode';
import { currencies, id, type Workspace } from './finance-controls';
import { BrandMark, entityColor, identityStyle, institutionOf, NetworkMark, orderedProducts } from './finance-identity';
import { cardNetwork } from './finance-card-match';
import styles from './finance.module.css';
import ui from './finance-wallet.module.css';

const typeNames = {bank:'Cuenta bancaria', wallet:'Billetera', investment:'Inversión', cash:'Efectivo', other:'Cuenta'};
type Product = Account | Card | Loan;
type Position = Workspace['summary']['accounts'][number];
export function preference(data: FinanceData): Settings {
  return data.settings[0] ? {...data.settings[0]} : {
    id:id(), mode:'calendar', businessDays:3, holidays:[], workdays:[], paydays:[], carry:false,
  };
}
function groupName(product: Product) {
  const issuer = institutionOf(product);
  return (issuer && !issuer.generic ? issuer.name : product.bank) || ('type' in product && product.type==='cash' ? 'Efectivo' : product.label);
}
export function AccountFace({account,amount,current,compact,hideLast4}:{
  account:Account; amount:string|null; current?:Position; compact?:boolean; hideLast4?:boolean;
}) {
  const {enabled:hidden} = usePrivacyMode();
  const issuer = institutionOf(account);
  const brand = issuer && !issuer.generic ? issuer.name : account.bank;
  const product = account.product || typeNames[account.type??'other'];
  const money = (value:string|null)=><MoneyValue value={value} currency={account.currency}/>;
  return <span className={compact?ui.compact:ui.face} style={compact?undefined:identityStyle(account)}>
    <span className={ui.top}>
      <BrandMark entity={account} size={compact?35:42}/>
      <span className={ui.title}><b>{account.favorite && '★ '}<SensitiveValue value={account.label||'Mi cuenta'}/></b>
        <span>{brand && !account.label.toLowerCase().includes(brand.toLowerCase()) && <><SensitiveValue value={brand}/> · </>}
          <SensitiveValue value={product}/>{!hidden && !hideLast4 && account.last4 && ' · •• '+account.last4}</span>
      </span><b className={ui.unit}>{account.currency}</b>
    </span>
    <span className={ui.balance}>{amount===null?'Sin saldo registrado':money(amount)}</span>
    {current && <span className={ui.bottom}>
      {current.included ? <span>Disponible<b>{current.available===null?'Sin calcular':money(current.available)}</b></span> :
        <span>{account.archived?'Archivada':'Fuera del disponible'}</span>}
      {(current.reserved!=='0.00'||current.habitHeld!=='0.00') && <span>Reservado<b>{money(decimal(cents(current.reserved)+cents(current.habitHeld)))}</b></span>}
    </span>}
  </span>;
}
function sum(values:(string|null)[]) {
  const known = values.filter(v=>v!==null);
  return known.length ? decimal(known.reduce((t,v)=>t+cents(v),0n)) : null;
}
const metrics = {
  assets:['Saldo total','Saldos de cuentas e inversiones, incluidas las que dejaste fuera del disponible.'],
  available:['Disponible','Lo que podés gastar hoy después de compromisos. La barra muestra el disponible de cada cuenta antes de pagos sin asignar.'],
  reserved:['Reservado','Reservas para compromisos. La barra muestra las que asignaste a una cuenta.'],
  invested:['Invertido','Valor actual de las inversiones, ya incluido en tus activos.'],
  net:['Patrimonio conocido','Activos menos los saldos de préstamos informados y los resúmenes pendientes confirmados. La barra muestra solo los activos.'],
};
type Metric = keyof typeof metrics;
const groupings = {bank:'Entidad',type:'Tipo de activo',liquidity:'Liquidez'};
type Grouping = keyof typeof groupings;
function outstanding(workspace:Workspace,card:Card,currency:Currency) {
  return workspace.summary.allItems.filter(m=>m.cardId===card.id && m.currency===currency && m.kind==='statement'
    && !m.historical && (m.status==='partial'||m.status==='pending') && m.certainty==='confirmed');
}
function assetsBy(workspace:Workspace,unit:Currency,metric:Metric,by:Grouping,home:boolean) {
  const {data,summary} = workspace;
  const positions = new Map(summary.accounts.map(a=>[a.id,a]));
  const groups = new Map<string,{account:Account; values:(string|null)[]}>();
  for (const a of orderedProducts(data.accounts)) {
    if (a.currency!==unit || a.archived || home && a.hidden) continue;
    const p = positions.get(a.id)!;
    if (metric==='invested' && !p.investment || metric==='available' && !p.included) continue;
    const label = by==='bank' ? groupName(a) : by==='type' ? (a.product || typeNames[a.type??'other']) :
      p.included?'Disponible ahora':a.investment?.liquidity==='locked'?'Inmovilizado':a.investment?.liquidity==='delayed'?'Con plazo':'Fuera del disponible';
    const amount = metric==='reserved' ? p.reserved : metric==='available' ? p.available : p.amount;
    if(!groups.has(label)) groups.set(label,{account:a,values:[]});
    groups.get(label)!.values.push(amount);
  }
  const list = [...groups].map(([label,{account,values}])=>({label,account,amount:sum(values),partial:values.includes(null)}));
  const pos = sum(list.map(a=>a.amount && cents(a.amount)>0n?a.amount:null));
  return list.map(a=>({...a,share:pos && a.amount && cents(a.amount)>0n ? ratio(a.amount,pos) : null}));
}
export function WalletOverview({workspace,home=false}:{workspace:Workspace;home?:boolean}) {
  const {data,summary,navigate} = workspace;
  const {enabled:hidden} = usePrivacyMode();
  const [metric,change] = useState<Metric>('assets');
  const [group,setGroup] = useState<Grouping>('bank');
  const accounts = orderedProducts(data.accounts).filter(a=>!a.archived);
  const cards = orderedProducts(data.cards).filter(c=>!c.archived && !c.hidden);
  const units = currencies.filter(c=>accounts.some(a=>a.currency===c));
  if(!accounts.length && !(home && cards.length)) return null;
  return <section className={'panel '+ui.overview}>
    <div className={styles.line}><h2>{home?'Tu dinero':'Tu dinero hoy'}</h2>
      {home && <button className="text-button" onClick={()=>navigate('accounts')}>Ver cuentas →</button>}</div>
    {!!accounts.length && <>
      {!hidden && <div className={ui.options}>
        <select aria-label="Indicador de dinero" value={metric} onChange={e=>change(e.target.value as Metric)}>
          {Object.entries(metrics).map(([id,[name]])=><option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Distribución por" value={group} onChange={e=>setGroup(e.target.value as Grouping)}>
          {Object.entries(groupings).map(([id,name])=><option value={id} key={id}>{name}</option>)}
        </select>
      </div>}
      <div className={ui.units}>{units.map(unit=>{
        const total = summary[unit];
        const money = (v:string|null)=>v===null?'Sin saldo':<MoneyValue value={v} currency={unit}/>;
        const rows = hidden ? [] : assetsBy(workspace,unit,metric,group,home);
        const partial = summary.accounts.some(p=>p.currency===unit && !p.archived && p.amount===null);
        const debt = metric==='net' ? sum([...data.loans.filter(l=>!l.archived && l.currency===unit).map(l=>l.debt??null),
          ...data.cards.filter(isCreditCard).flatMap(c=>outstanding(workspace,c,unit).map(m=>m.remaining))]) : null;
        const invested = summary.accounts.some(p=>p.currency===unit && !p.archived && p.investment && p.amount===null)
          && !summary.accounts.some(p=>p.currency===unit && !p.archived && p.investment && p.amount!==null) ? null : total.invested;
        const value = metric==='net' ? total.assets===null?null:decimal(cents(total.assets)-cents(debt??'0')) :
          metric==='invested'?invested : total[metric];
        return <div key={unit} className={ui.summary}>
          <div className={ui.top}><b className={ui.unit}>{unit}</b><strong>{money(value)}</strong></div>
          <div className={ui.metrics}>{(['available','reserved','invested','assets'] as const).filter(k=>k!==metric).map(k=>
            <span key={k}>{metrics[k][0]}<b>{money(k==='invested'?invested:total[k])}</b></span>)}</div>
          {partial && <small>Subtotal en {unit}. Faltan saldos por registrar.</small>}
          {!hidden && rows.some(a=>a.share) && <div className={ui.bar} aria-hidden="true">{rows.map(a=>a.share &&
            <span key={a.label} style={{backgroundColor:entityColor(a.account),width:a.share+'%'}}/>)}</div>}
          {rows.slice(0,home?4:rows.length).map(row=><button className={ui.row} key={row.label}
            onClick={()=>navigate('accounts',{accountId:row.account.id})}>
            {group==='bank'?<BrandMark entity={row.account} size={30}/>:<i style={{backgroundColor:entityColor(row.account)}}/>}
            <span>{row.label}{row.partial && ' · Parcial'}{row.share && <small>{row.share.replace('.',',')} %</small>}</span>
            <b>{money(row.amount)}</b></button>)}
        </div>;
      })}</div>
      <small>{metrics[metric][1]} Los porcentajes se calculan sobre saldos positivos visibles en cada moneda.</small>
      {home && accounts.some(a=>a.hidden) && <small>Las cuentas ocultas siguen en los totales.</small>}
    </>}
    {home && !hidden && <div>
      {accounts.some(a=>!a.hidden) && <div className={styles.line}><strong>Mis cuentas</strong></div>}
      {accounts.filter(a=>!a.hidden).slice(0,4).map(a=><button className={ui.row} key={a.id} onClick={()=>navigate('accounts',{accountId:a.id})}>
        <BrandMark entity={a} size={32}/><span>{a.favorite && '★ '}{a.label}</span>
        <b><MoneyValue value={summary.accounts.find(p=>p.id===a.id)?.amount} currency={a.currency}/></b></button>)}
      {cards.length>0 && <div className={styles.line}><strong>Mis tarjetas</strong><button className="text-button" onClick={()=>navigate('cards')}>Ver tarjetas →</button></div>}
      {cards.slice(0,3).map(c=><button key={c.id} className={ui.row} onClick={()=>navigate('cards')}>
        <BrandMark entity={c} size={32}/><span>{c.label}</span><NetworkMark network={cardNetwork(c)} customNetwork={c.customNetwork}/></button>)}
    </div>}
  </section>;
}
export function BankGroups({workspace}:{workspace:Workspace}) {
  const {data,summary,navigate} = workspace;
  const {enabled:hidden} = usePrivacyMode();
  const groups = new Map<string,{sample:Product;accounts:Account[];cards:Card[];loans:Loan[]}>();
  function insert(row: Product) {
    const key = groupName(row);
    if(!groups.has(key))groups.set(key,{sample:row,accounts:[],cards:[],loans:[]});
    return groups.get(key)!;
  }
  for(const a of orderedProducts(data.accounts)) if(!a.archived) insert(a).accounts.push(a);
  for(const c of orderedProducts(data.cards)) if(!c.archived) insert(c).cards.push(c);
  for(const l of data.loans) if(!l.archived) insert(l).loans.push(l);
  return <div className={ui.grid}>{[...groups].map(([name,group])=>{
    const positions = summary.accounts.filter(p=>group.accounts.some(a=>a.id===p.id));
    return <details key={name} className={'panel '+ui.bank}>
      <summary><BrandMark entity={group.sample}/><strong><SensitiveValue value={name}/></strong>⌄</summary>
      {currencies.map(unit=>{
        const rows = positions.filter(p=>p.currency===unit);
        const loans = group.loans.filter(l=>l.currency===unit);
        const bills = group.cards.filter(isCreditCard).flatMap(c=>outstanding(workspace,c,unit));
        const credit = group.cards.filter(c=>isCreditCard(c) && c.limitCurrency===unit && c.available!=null);
        if(!rows.length && !loans.length && !bills.length && !credit.length) return null;
        const money = (amount:string|null)=>amount===null?'Sin confirmar':<MoneyValue value={amount} currency={unit}/>;
        return <div key={unit} className={ui.summary}>
          <strong>{unit}</strong>
          {!!rows.length && <>
            <div className={styles.line}>Dinero propio{money(sum(rows.map(p=>p.amount)))}</div>
            {rows.some(p=>p.amount===null) && <small>Faltan saldos</small>}
            <div className={styles.line}>Reservado{money(sum(rows.map(p=>decimal(cents(p.reserved)+cents(p.habitHeld)))))}</div>
            {rows.some(p=>p.investment) && <div className={styles.line}>Del total, invertido{money(sum(rows.filter(p=>p.investment).map(p=>p.amount)))}</div>}
          </>}
          {!!bills.length && <div className={styles.line}>Resúmenes pendientes{money(sum(bills.map(m=>m.remaining)))}</div>}
          {loans.map(l=><div className={styles.line} key={l.id}>Deuda · <SensitiveValue value={l.label}/>{money(l.debt??null)}</div>)}
          {credit.map(c=><div className={styles.line} key={c.id}>Crédito {c.sharedLimit?'compartido':'disponible'} · <SensitiveValue value={c.label}/>{money(c.available!)}</div>)}
        </div>;
      })}
      {group.accounts.map(a=><button className={ui.row} key={a.id} onClick={()=>navigate('accounts',{accountId:a.id})}>
        <span><SensitiveValue value={a.label}/> · {a.currency}</span><MoneyValue value={positions.find(p=>p.id===a.id)?.amount} currency={a.currency}/></button>)}
      {group.cards.map(c=><button className={ui.row} key={c.id} onClick={()=>navigate('cards')}>
        <span><SensitiveValue value={c.label}/></span><NetworkMark network={cardNetwork(c)} customNetwork={hidden?undefined:c.customNetwork}/></button>)}
      {group.loans.map(l=><button className={ui.row} key={l.id} onClick={()=>navigate('loans')}>
        <span><SensitiveValue value={l.label}/></span>Préstamo {l.type==='uva'?'UVA':''} →</button>)}
    </details>;
  })}</div>;
}
