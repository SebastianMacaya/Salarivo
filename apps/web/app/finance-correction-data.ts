import { cents, financeSummary, relationKey, type FinanceChanges, type FinanceData, type Movement, type Payment,
  type Transfer } from '@salarivo/finance';

export function simplePayment(data:FinanceData, record:Movement) {
  if (!['income','expense'].includes(record.kind) || !record.amount || record.certainty!=='confirmed' ||
    record.cancelled || record.cardId || record.loanId || record.documentId || record.housing || record.reserved ||
    record.habitId || record.planId || record.incomeType==='salary' || record.incomeType==='loan' ||
    data.habitEvents.some(e=>e.movementId===record.id && !e.cancelled)) return;
  const paid=data.payments.filter(p=>p.movementId===record.id && !p.reversed);
  const p=paid[0];
  if (paid.length!==1 || p.debit || p.groupId || p.rent || cents(p.amount)!==cents(record.amount) ||
    data.balances.some(b=>b.paymentId===p.id || b.movementId===record.id) ||
    !data.accounts.some(a=>a.id===p.accountId && !a.archived && a.currency===record.currency)) return;
  return p;
}

// The previous entries stay available with their evidence. Only originals,
// never computed MovementView fields, may enter the versioned command.
export function correctPayment(data:FinanceData, originalId:string, target:{account?:string;pair?:string;obligation?:string}, id:()=>string):FinanceChanges | undefined {
  const original=data.movements.find(m=>m.id===originalId);
  const first=original && simplePayment(data,original);
  if (!original || !first) return;
  const prior=[original], reversed=[{...first,reversed:true}];
  let replacement:Transfer | Payment;
  if (target.obligation) {
    const pending=data.movements.find(m=>m.id===target.obligation);
    if (!pending || pending.id===original.id || original.kind!=='expense' || pending.cancelled || pending.currency!==original.currency ||
      pending.certainty!=='confirmed' || !pending.amount || !['loan','statement','expense'].includes(pending.kind) ||
      pending.housing?.joint || pending.housing?.settledExternally) return;
    const paid=data.payments.filter(p=>p.movementId===pending.id && !p.reversed).reduce((sum,p)=>sum+cents(p.amount),0n);
    if (paid+cents(first.amount)>cents(pending.amount)) return;
    replacement={id:id(),accountId:first.accountId,movementId:pending.id,amount:first.amount,at:first.at,
      instrumentId:first.instrumentId,method:first.method,reflected:first.reflected};
  } else {
    const pair=target.pair && data.movements.find(m=>m.id===target.pair);
    const second=pair && simplePayment(data,pair);
    if (target.pair) {
      if (!pair || !second || pair.kind!=='income' || original.kind!=='expense' ||
          pair.currency!==original.currency || cents(second.amount)!==cents(first.amount)) return;
      prior.push(pair);
      reversed.push({...second,reversed:true});
    }
    const other=second ? second.accountId : target.account;
    if (!other || other===first.accountId || !data.accounts.some(a=>a.id===other && !a.archived && a.currency===original.currency)) return;
    const outgoing=original.kind==='expense';
    replacement={id:id(),amount:first.amount,received:first.amount,at:first.at,
      fromId:outgoing?first.accountId:other,toId:outgoing?other:first.accountId};
  }
  const relatedId='movementId' in replacement?replacement.movementId:replacement.id;
  return {movements:prior.map(m=>({...m,cancelled:true})),
    ...('movementId' in replacement ? {payments:[...reversed,replacement]} : {payments:reversed,transfers:[replacement]}),
    relations:prior.map(m=>{
      const previous=data.relations?.find(r=>r.relatedId && relationKey(r.recordId,r.relatedId)===relationKey(m.id,relatedId));
      return {...(previous ?? {id:id(),recordId:m.id,relatedId}),kind:'correction' as const,status:'confirmed' as const};
    })};
}

export function correctionSummary(data:FinanceData,changes:FinanceChanges,period:string,asOf:string) {
  const affected=new Set(changes.movements?.map(m=>m.id));
  const previous=new Set(changes.payments?.map(p=>p.id));
  return financeSummary({...data,
    movements:[...data.movements.filter(m=>!affected.has(m.id)),...changes.movements ?? []],
    payments:[...data.payments.filter(p=>!previous.has(p.id)),...changes.payments ?? []],
    transfers:[...data.transfers,...changes.transfers ?? []]},period,{asOf});
}
