import { buenosAiresDate, cents, decimal, type FinanceData, type Habit, type HabitEvent } from '@salarivo/finance';
import { importAmount, normalized } from './finance-import-lines.ts';

type Match = { key:string; label:string; used:boolean };
export type ReviewedEvent = {event:HabitEvent; existing:boolean; candidates:Match[]};

export async function reviewTransfers(data:FinanceData, habit:Habit, wallet:string, raw:string, notes?:string) {
  if (!normalized(wallet)) throw new Error('Indicá la billetera intermediaria.');
  const rows = raw.split(/\r?\n/).map(row => row.trim()).filter(Boolean);
  if (!rows.length || rows.length > 250 || raw.length > 24000) throw new Error('Ingresá entre 1 y 250 filas.');
  const known = new Set(data.habitEvents.map(e => e.sourceKey).filter(Boolean));
  const linked = new Set(data.habitEvents.filter(e => !e.cancelled).flatMap(e => [e.movementId,e.transferId]));
  const accounts = new Map(data.accounts.map(a=>[a.id,a]));
  const candidates = new Map<string,Match[]>();
  const add = (date:string, amount:string, key:string, label:string, used:boolean) => {
    const slot = date + '/' + decimal(cents(amount));
    const list = candidates.get(slot) ?? [];
    list.push({ key, label, used }); candidates.set(slot,list);
  };
  for (const m of data.movements) {
    if (m.cancelled || !m.amount || m.currency !== habit.currency || !['expense','purchase','adjustment','installment'].includes(m.kind)) continue;
    const day = m.date ?? m.due;
    if (day) add(day,m.amount,'m:'+m.id,m.label,linked.has(m.id));
  }
  const movements = new Map(data.movements.map(m=>[m.id,m]));
  for (const p of data.payments) {
    const m = movements.get(p.movementId);
    if (p.reversed || !m || m.cancelled || m.kind !== 'expense' || !m.amount || m.currency !== habit.currency) continue;
    const day = buenosAiresDate(p.at);
    if (day !== (m.date ?? m.due)) add(day,m.amount,'m:'+m.id,m.label,linked.has(m.id));
  }
  for (const t of data.transfers) {
    const a = accounts.get(t.fromId), b = accounts.get(t.toId);
    if (t.reversed || !a || !b || a.currency !== habit.currency) continue;
    add(buenosAiresDate(t.at),t.amount,'t:'+t.id,a.label+' → '+b.label,linked.has(t.id));
  }
  const result:ReviewedEvent[] = [];
  for (const [index,line] of rows.entries()) {
    const parts = line.replace(/^\||\|$/g,'').trim().split(/\s*[;|\t]\s*|\s+/);
    const [day, time, text] = parts;
    const date = day?.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$2-$1');
    const parsed = importAmount(text ?? '');
    const stamp = Date.parse(date+'T'+time+'-03:00');
    if (parts.length !== 3 || !date || !/^\d{4}-\d\d-\d\d$/.test(date) || !time ||
        !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time) || !Number.isFinite(stamp) || stamp > Date.now() ||
        buenosAiresDate(new Date(stamp).toISOString()) !== date || !parsed || parsed.negative || cents(parsed.amount) <= 0n)
      throw new Error('Revisá la fila ' + (index+1) + '. Usá fecha, hora con segundos e importe positivo, sin encabezados.');
    const value = parsed.amount, unit = habit.currency;
    // A changed note, reordered list or different decimal separator is not a new transfer.
    const key = JSON.stringify(['wallet', normalized(wallet), date, time, value, unit]);
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
    const sourceKey = Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    const equivalent = data.habitEvents.filter(e => e.unit === unit && e.date === date
      && ['allocated','wallet','deposit'].includes(e.kind) && cents(e.value) === cents(value));
    const existing = known.has(sourceKey) || equivalent.some(e => e.time === time && normalized(e.wallet ?? '') === normalized(wallet));
    known.add(sourceKey);
    const event:HabitEvent = {id:crypto.randomUUID(),habitId:habit.id,kind:'wallet',date,time,unit,value,wallet,notes,
      confirmed:true,impact:'pending',sourceKey};
    const matches = candidates.get(date + '/' + value) ?? [];
    const others = equivalent.filter(e=> !e.cancelled && (!e.time || e.time===time)).map(e =>
      ({key:'e:'+e.id,label:e.wallet || e.platform || 'Operación de seguimiento',used:true}));
    result.push({event,existing,candidates:existing ? [] : [...new Map([...matches,...others].map(c=>[c.key,c])).values()]});
  }
  return result;
}

export function selectedTransfers(rows: ReviewedEvent[], choices:Record<string,string>) {
  const linked = new Set<string>();
  return rows.flatMap(({event,existing,candidates}) => {
    const selected = choices[event.id];
    if (existing || selected === 'skip') return [];
    if (!candidates.length || selected === 'new') return [event];
    if (!selected || !candidates.some(c=>!c.used && c.key===selected))
      throw new Error('Revisá todas las posibles coincidencias antes de confirmar.');
    if (linked.has(selected)) throw new Error('Cada operación puede vincularse una sola vez.');
    linked.add(selected);
    return [{...event, impact:'linked' as const, ...(
      selected.startsWith('m:') ? {movementId:selected.slice(2)} : {transferId:selected.slice(2)}
    )}];
  });
}
