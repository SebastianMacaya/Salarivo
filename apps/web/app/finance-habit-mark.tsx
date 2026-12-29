import { useState } from 'react';
import type { Movement } from '@salarivo/finance';
import { field, type Workspace } from './finance-controls';
import type { DialogBody } from './finance-entry';

export const personalUses = {
  essential:'Esencial', commitment:'Compromiso', entertainment:'Entretenimiento',
  optional:'Prescindible', avoid:'Gasto evitable', watch:'Gasto que quiero controlar',
};

export function canMark(m:Movement & {paid?:string}) {
  return !m.cancelled && ['expense','purchase','installment','adjustment'].includes(m.kind) &&
    (!m.reservationOnly || !!m.paid && m.paid !== '0.00');
}

export function mark(m:Movement, personalUse?:Movement['personalUse'], habitId?:string) {
  const avoidable = personalUse ? ['avoid','watch'].includes(personalUse) : undefined;
  return {...m, personalUse, avoidable, habitId:avoidable ? habitId : undefined};
}

export function MarkForm({items,workspace,form}:{items:Movement[];workspace:Workspace;form:DialogBody}) {
  const {data} = workspace;
  const first = items[0];
  const common = items.every(m => m.personalUse === first.personalUse);
  const [use,setUse] = useState(common ? first.personalUse ?? (first.avoidable ? 'avoid' : first.avoidable === false ? 'exclude' : '') : '');
  const habits = data.habits.filter(h => !h.archived && h.kind === 'general' && items.every(m=>m.currency===h.currency));
  return form(f => {
    const choice = field(f,'choice');
    if (choice === 'exclude') return {movements:items.map(m=>({...mark(m), avoidable:false}))};
    return {movements:items.map(m=>mark(m, choice as Movement['personalUse'] || undefined, field(f,'tracking') || undefined))};
  },<>
    <strong>{items.length === 1 ? first.label : items.length + ' gastos seleccionados'}</strong>
    <p>Esta marca personal conserva las categorías y solo afecta los movimientos elegidos.</p>
    <label>Cómo lo considerás<select name="choice" value={use} onChange={e=>setUse(e.target.value)}>
      <option value="">Sin marca · usar la categoría</option>
      {Object.entries(personalUses).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      <option value="exclude">Dejar fuera de mis hábitos</option>
    </select></label>
    {(use==='avoid' || use==='watch') && habits.length > 0 &&
      <label>Seguimiento<select name="tracking" defaultValue={items.every(m=>m.habitId===first.habitId) ? first.habitId ?? '' : ''}>
        <option value="">Gastos evitables</option>
        {habits.map(h=><option key={h.id} value={h.id}>{h.label}</option>)}
      </select></label>}
    <small>Podés crear seguimientos por categoría en Análisis → Hábitos.</small>
  </>, 'Guardar marca');
}
