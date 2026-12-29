import { useState, type CSSProperties } from 'react';
import type { Appearance } from '@salarivo/finance';
import { findInstitution, luminance, matchInstitution, networks, searchInstitutions } from './finance-institutions';
import s from './finance-identity.module.css';

type Entity = { institutionId?: string; bank?: string; label: string; appearance?: Appearance };
const presets: Record<string, [string, string?, string?]> = {
  brand: ['Institucional'], solid: ['Sólido'], gradient: ['Degradado'],
  black: ['Negro mate', '#222328','#111215'], premium: ['Negro premium','#11141c','#494136'],
  silver: ['Plateado','#f0f2f6','#a5afbf'], gold: ['Dorado','#ffe9ae','#cda362'],
  blue: ['Azul','#154fbb','#12215d'], red: ['Rojo','#cf1539','#861843'],
  violet: ['Violeta','#6730cb','#401989'], minimal: ['Minimalista','#f6f9fb','#f6f9fb'],
};
const icons: Record<string,[string,string]> = {
  bank: ['Banco','M2 9 12 3l10 6H2zm4 3v6m6-6v6m6-6v6M3 21h18'],
  wallet: ['Billetera','M20 9V6H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h15v-6M3 9h18v6h-6V9m2 3h.5'],
  cash: ['Efectivo','M2 5h20v14H2zm7 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M5 12h.5M18 12h.5'],
  savings: ['Ahorro','M3 18h18M5 15l5-5 3 3 7-8m-5 0h5v5'],
  star: ['Estrella','m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z'],
};
export function institutionOf(entity: Entity) {
  return entity.institutionId ? findInstitution(entity.institutionId)
    : findInstitution(entity.bank) ?? matchInstitution(entity.bank || entity.label);
}
const hex = /^#[a-f0-9]{6}$/i;
function palette(entity: Entity) {
  const bank = institutionOf(entity);
  const {style = 'brand',primary,secondary} = entity.appearance ?? {};
  const preset = Object.hasOwn(presets,style) ? presets[style] : presets.brand;
  const a = primary && hex.test(primary) ? primary : preset[1] ?? bank?.color ?? '#246257';
  const b = secondary && hex.test(secondary) ? secondary : preset[2] ?? bank?.secondary ?? '#183744';
  return { a, b, solid: style === 'solid' || style === 'brand' && bank?.background === 'solid' && !secondary };
}
export const entityColor = (entity: Entity) => palette(entity).a;
export function identityStyle(entity: Entity): CSSProperties {
  const {a,b,solid} = palette(entity);
  // Linear sRGB keeps the entire gradient between its endpoints. Adjust only
  // the stops that would fall below 4.5:1, leaving room for the fine pattern.
  const white = luminance(a) < (solid ? .18 : .25);
  const stop = (color:string) => {
    const light = luminance(color);
    if (white ? light <= .16 : light >= .20) return color;
    const share = white ? .16/light : .80/(1-light);
    return 'color-mix(in srgb-linear,' + color + ' ' + Math.floor(share*100) + '%,' + (white?'black':'white') + ')';
  };
  return {
    color: white ? '#fff' : '#000',
    backgroundColor: stop(a),
    backgroundImage: solid ? 'none' : 'linear-gradient(124deg in srgb-linear,' + stop(a) + ',' + stop(b) + ')',
  };
}
export function orderedProducts<T extends {favorite?:boolean;order?:number}>(rows: readonly T[]) {
  return [...rows].sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite) || (a.order ?? Infinity)-(b.order ?? Infinity));
}
function LocalImage({src,fallback}:{src?:string;fallback:string}) {
  const [broken, fail] = useState('');
  // Local, pre-optimized logos need a synchronous initials fallback on load errors.
  // eslint-disable-next-line @next/next/no-img-element
  return src && broken !== src ? <img src={src} alt="" onError={()=>fail(src)} /> : <>{fallback}</>;
}
export function BrandMark({entity,size=38}:{entity:Entity;size?:number}) {
  const bank = institutionOf(entity);
  const icon = entity.appearance?.icon;
  const path = icon && Object.hasOwn(icons,icon) && icons[icon][1];
  const logo = !path && entity.appearance?.logo !== 'initials' ? bank?.logo : undefined;
  const letters = bank && bank.id !== 'other' ? bank.short :
    (entity.bank || entity.label).trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase() || '•';
  return <span aria-hidden="true" className={s.mark} style={{
    width:size, height:size, fontSize: size * (letters.length>2 ? .27 : .36),
    ...logo ? { background:'#fff',color:'#182939' } : identityStyle(entity),
  }}>
    {path ? <svg viewBox="0 0 24 24" width="62%" height="62%" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg> : <LocalImage src={logo} fallback={letters} />}
  </span>;
}
export function NetworkMark({network,customNetwork}:{network?:string;customNetwork?:string}) {
  const net = networks.find(n=>n.id===network);
  if (!net && !customNetwork) return null;
  const name = network === 'other' && customNetwork ? customNetwork : net?.name ?? customNetwork ?? '';
  return <span className={s.network} style={{color:net?.color ?? '#172946'}} role="img" aria-label={name}>
    <LocalImage src={net?.logo} fallback={name} />
  </span>;
}
export function InstitutionPicker({value,onChange,issuerOnly}:{value:string;onChange:(id:string)=>void;issuerOnly?:boolean}) {
  const [q,search] = useState('');
  const [open,show] = useState(!value);
  const [more,expand] = useState(false);
  const bank = findInstitution(value);
  const rows = searchInstitutions(q).filter(b=>b.id!=='other' && (!issuerOnly || !b.generic && b.kind!=='cash'));
  function choose(id:string) {onChange(id); show(false); search(''); expand(false);}
  return <div className={s.picker}>
    <div className={s.line}><strong>Banco o entidad</strong>
      {bank && <button type="button" className="text-button" onClick={()=>show(!open)}>{open?'Volver':'Cambiar entidad'}</button>}
    </div>
    {bank && !open ? <button type="button" className={s.selected} onClick={()=>show(true)}>
      <BrandMark entity={{institutionId:bank.id,label:bank.name}}/>{bank.name}</button> : <>
      <input type="search" placeholder="Buscar banco, billetera o plataforma" aria-label="Buscar entidad" value={q}
        onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault(); if(rows.length===1) choose(rows[0].id);}}}/>
      <div className={s.brands}>{(more || q ? rows : rows.slice(0,7)).map(b=>
        <button key={b.id} type="button" aria-pressed={value===b.id} onClick={()=>choose(b.id)}>
          <BrandMark entity={{institutionId:b.id,label:b.name}} size={36}/>{b.name}
        </button>)}
        <button type="button" aria-pressed={value==='other'} onClick={()=>choose('other')}><span className={s.plus}>+</span>Otra entidad</button>
      </div>
      {!q && rows.length>7 && <button type="button" className="text-button" onClick={()=>expand(!more)}>{more?'Ver menos':'Ver todas las entidades'}</button>}
    </>}
  </div>;
}
function ColorField({value,label,onChange}:{value:string;label:string;onChange:(color:string)=>void}) {
  const [draft,edit] = useState(value);
  return <div className={s.color}>
    <input type="color" aria-label={'Elegir ' + label} value={value} onChange={e=>onChange(e.target.value)}/>
    <label>{label}<input value={draft} maxLength={7} pattern="#[A-Fa-f0-9]{6}" placeholder="#155588" onChange={e=>{
      edit(e.target.value); if(hex.test(e.target.value)) onChange(e.target.value);
    }}/></label>
  </div>;
}
export function AppearanceEditor({value,onChange,institutionId}:{
  value?: Appearance; onChange:(v:Appearance|undefined)=>void;institutionId?:string;
}) {
  const entity = {institutionId,label:'',appearance:value};
  const {a,b} = palette(entity);
  const style = value?.style ?? 'brand';
  const colors = [...new Set([findInstitution(institutionId)?.color,'#015647','#1955b1','#7122bf','#bd1633','#e86716','#27a5ea','#22262d','#faf3db'].filter(Boolean))];
  return <div className={s.picker}>
    <div className={s.line}><strong>Apariencia</strong>
      <button type="button" className="text-button" onClick={()=>onChange(undefined)}>Restaurar apariencia del banco</button>
    </div>
    <div className={s.swatches}>
      {Object.entries(presets).map(([id,[label]])=><button type="button" key={id} aria-pressed={style===id}
        onClick={()=>onChange({...value,style:id,...id==='solid' || id==='gradient'?{primary:a,secondary:b}:{primary:undefined,secondary:undefined}})}>
        <span style={identityStyle({...entity,appearance:{style:id}})}/>{label}</button>)}
    </div>
    <div className={s.palette}>{colors.map(c=><button key={c} aria-label={'Usar '+c} type="button" aria-pressed={a===c}
      onClick={()=>onChange({...value,primary:c})}><span style={{backgroundColor:c}}/></button>)}</div>
    <div className={s.colors}>
      <ColorField key={'a'+a} value={a} label="Principal" onChange={primary=>onChange({...value,primary})}/>
      <ColorField key={'b'+b} value={b} label="Secundario" onChange={secondary=>onChange({...value,secondary,style:'gradient'})}/>
    </div>
    <label>Logo o ícono<select value={value?.icon ?? value?.logo ?? 'brand'} onChange={e=>{
      const key = e.target.value;
      onChange({...value,icon: Object.hasOwn(icons,key) ? key : undefined,logo:key==='initials'?key:undefined});
    }}>
      <option value="brand">Logo de la entidad o iniciales</option><option value="initials">Iniciales</option>
      {Object.entries(icons).map(([id,[name]])=><option key={id} value={id}>{name}</option>)}
    </select></label>
  </div>;
}
