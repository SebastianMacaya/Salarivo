import { useId, useRef, useState } from 'react';
import { isCreditCard, type Account, type Card } from '@salarivo/finance';
import { BrandMark, institutionOf, NetworkMark, orderedProducts } from './finance-identity';
import type { Workspace } from './finance-controls';
import { MoneyValue, usePrivacyMode } from './privacy-mode';
import s from './finance-identity.module.css';

type Props = {
  workspace: Pick<Workspace,'data'|'summary'>; accounts?: Account[]; cards?: Card[];
  label: string; name?: string; value?: string; empty?: string; required?: boolean; disabled?: boolean;
  onChange: (value:string)=>void; onCredit?: (id:string)=>void; spending?: boolean;
  instrumentId?: string;
  otherCurrency?: Account[]; onSwitch?: (a:Account)=>void;
};
const types = {bank:'Cuenta bancaria',wallet:'Billetera',cash:'Efectivo',investment:'Inversión',other:'Cuenta'};
const normalize = (name:string)=>name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function SourcePicker({workspace:{data,summary},accounts,cards,label,name,value,empty,required,disabled,onChange,onCredit,spending,instrumentId,otherCurrency=[],onSwitch}:Props) {
  const {enabled:hidden} = usePrivacyMode();
  const [open,show] = useState(false);
  const [q,search] = useState('');
  const control = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const last = new Map<string,string>();
  function touch(id:string|undefined,at?:string) { if(id && at && at>(last.get(id)??'')) last.set(id,at); }
  if(open) {
    for(const p of data.payments) if(!p.reversed) touch(p.accountId,p.at);
    for(const m of data.movements) if(!m.cancelled) touch(m.cardId,m.createdAt);
    for(const t of data.transfers) if(!t.reversed){ touch(t.fromId,t.at); touch(t.toId,t.at); }
  }
  const rows: (Account|Card)[] = accounts ?? cards ?? [];
  const [instrument, setInstrument] = useState(instrumentId);
  function selectAccount(key:string, card?:string) { setInstrument(card); onChange(key); }
  const shown = !hidden && !data.settings[0]?.hideLast4;
  const credit = onCredit ? data.cards.filter(c=>isCreditCard(c) && !c.archived && (!c.status||c.status==='active')) : [];
  const linked = spending ? data.cards.filter(c=>c.kind && c.kind!=='credit' && !c.archived && (!c.status||c.status==='active') &&
    accounts?.some(a=>a.id===c.accountId)) : [];
  const used = linked.find(c=>c.id===instrument && c.accountId===value);
  const selected = used ?? rows.find(a=>a.id===value);
  const balances = new Map(summary.accounts.map(a=>[a.id,a]));
  const detail = (a:Account|Card) => {
    const account = 'currency' in a ? a : accounts?.find(b=>b.id===a.accountId);
    const balance = account && balances.get(account.id);
    const kind = 'currency' in a ? (a.product ?? types[a.type ?? 'other']) :
      a.kind==='debit'?'Débito':a.kind==='prepaid'?'Prepaga':a.additionalOf?'Adicional':'Crédito';
    return <>
      <BrandMark entity={a} size={34}/>
      <span className={s.sourceText}><b>{a.favorite && '★ '}{a.label}</b>
        <small>{kind}{account ? ' · '+account.currency : 'currencies' in a && a.currencies?.length ? ' · '+a.currencies.join(' / '):''}
          {shown && a.last4 && ' · •• '+a.last4}
          {account && account!==a && ' · Sale de '+account.label}
        </small>
        {balance && <small>{balance.amount===null ? 'Sin saldo registrado' : <>
          {balance.included ? 'Disponible ' : 'Saldo '}<MoneyValue currency={balance.currency} value={balance.included?balance.available:balance.amount}/>
        </>}</small>}
      </span>
      {'network' in a && <NetworkMark network={a.network} customNetwork={a.customNetwork}/>}
    </>;
  };
  function close(){ show(false);search('');control.current?.focus(); }
  const options = (items:(Account|Card)[],select:(id:string)=>void) => orderedProducts(
    items.filter(a=>normalize([a.label,a.bank,institutionOf(a)?.name,'currency' in a?a.alias:a.network,
      'currency' in a ? a.currency : '',shown?a.last4:''].join(' ')).includes(normalize(q.trim())))
      .sort((a,b)=>(last.get(b.id)??'').localeCompare(last.get(a.id)??'')),
  ).map(a=><button key={a.id} className={s.selected} type="button" aria-pressed={selected?.id===a.id}
    onClick={()=>{close();select(a.id);}}>{detail(a)}</button>);
  return <div className={s.source} onKeyDown={event=>{
    if(event.key==='Escape' && open){ event.preventDefault();event.stopPropagation();close(); }
  }}>
    {used && <input type="hidden" name="instrumentId" value={used.id}/>}
    <label htmlFor={uid+"-show"}>{label}</label>
    <select aria-label={label} className={s.native} tabIndex={-1} required={required} value={value??''} disabled={disabled} name={name}
      onInvalid={()=>{show(true);control.current?.focus();}} onChange={e=>{close();selectAccount(e.target.value);}}>
      {empty!==undefined && <option value="">{empty}</option>}
      {rows.map(a=><option key={a.id} value={a.id}>{a.label}{'currency' in a && ' · '+a.currency}</option>)}
    </select>
    <button id={uid+"-show"} className={s.selected} type="button" disabled={disabled} aria-expanded={open} ref={control}
      aria-label={label+' · '+(selected?.label??empty??'Elegir')} onClick={()=>open?close():show(true)}>
      {selected ? detail(selected) : <span className={s.sourceText}>{empty??'Elegir'}</span>}<span aria-hidden="true">{open?'⌃':'⌄'}</span>
    </button>
    {open && <div className={s.options}>
      {rows.length+credit.length+linked.length+otherCurrency.length>5 && <input type="search" placeholder="Buscar por nombre o entidad" aria-label="Buscar medio de pago"
        value={q} onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>}
      {empty && !required && <button className={s.selected} type="button" onClick={()=>{close();selectAccount('');}}>{empty}</button>}
      {!!(credit.length+linked.length) && <strong>Desde tu saldo</strong>}
      {options(rows,selectAccount)}
      {options(linked,id=>selectAccount(linked.find(c=>c.id===id)!.accountId!,id))}
      {onSwitch && !!otherCurrency.length && <><strong>Cambiar moneda a {otherCurrency[0].currency}</strong>
        {options(otherCurrency,id=>{setInstrument(undefined);onSwitch(otherCurrency.find(a=>a.id===id)!);})}</>}
      {!!credit.length && onCredit && <><strong>Crédito · pagás con el resumen</strong>{options(credit,onCredit)}</>}
    </div>}
  </div>;
}
