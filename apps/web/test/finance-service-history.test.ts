import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyFinance, financeSummary, type Lease, type Movement } from '@salarivo/finance';
import { housingBook } from '../app/finance-housing.ts';
import { compareBills, displayUnits, serviceHistory } from '../app/finance-service-history.ts';

const lease: Lease = {
  id:'lease', label:'Casa de prueba', currency:'ARS', status:'active', basePeriod:'2024-01',
  currentAmount:'90.00', estimated:false, index:'ipc', frequency:3,
};
function bill(period:string, label:string, amount:string|null, units?:string, unit?:string):Movement {
  return {id:'', label, period, amount, currency:'ARS', kind:'expense', certainty:'confirmed',
    housing:{leaseId:lease.id, part:'service', joint:false, units, unit}};
}
function history(...items:Movement[]) {
  const data=emptyFinance();
  data.leases.push(lease);
  data.movements=items.map((m,i)=>({...m,id:String(i)}));
  const period='2024-06';
  const summary=financeSummary(data,period,{asOf:'2024-06-15T12:00:00.000Z'});
  return serviceHistory(housingBook({data,period,summary},lease).history);
}

test('compara meses facturados sin inventar los intermedios ni mezclar servicios o viviendas',()=>{
  const prior=bill('2024-01','Electricidad','15.00','10','KWh');
  prior.housing!.settledExternally=true;
  const excluded=bill('2024-02','Luz','3.00','1','kWh');
  const { Luz, Gas }=history(
    bill('2024-03','Luz','18.00','8','kWh'),prior,
    {...excluded,housing:{...excluded.housing!,leaseId:'otra'}},
    {...excluded,housing:{...excluded.housing!,part:'fee'}},
    {...excluded,housing:{...excluded.housing!,include:false}},
    {...excluded,cancelled:true},
    bill('2024-02','Agua','9.00','2','m³'),
    bill('2024-02','Gas natural','8.00','3.2','m3'),
  );
  assert.deepEqual(Luz.map(r=>[r.period,r.paid,r.average]),[['2024-01',true,150n],['2024-03',false,225n]]);
  assert.deepEqual(compareBills(Luz[1],Luz[0]),{amount:'20.00',quantity:'-20.00',average:'50.00'});
  assert.equal(Gas.length,1);
  assert.equal(Gas[0].average,250n);
  assert.equal(displayUnits(Gas[0].quantity!),'3,2');
});

test('acumula importes y cantidades compatibles antes de calcular el costo medio',()=>{
  const { Gas }=history(
    bill('2024-01','Gas','1.00','1.000001','m³'),
    bill('2024-01','Gas adicional','3.00','1.999999','m3'),
    bill('2024-02','Gas','2.00','1','m³'),
  );
  assert.equal(Gas[0].amount,400n);
  assert.equal(displayUnits(Gas[0].quantity!),'3');
  assert.equal(Gas[0].average,133n);
  assert.deepEqual(compareBills(Gas[1],Gas[0]),{amount:'-50.00',quantity:'-66.67',average:'50.00'});
});

test('conserva ceros, lecturas desconocidas e importes pendientes sin dividir por cero',()=>{
  const { Luz }=history(
    bill('2024-01','Luz','9.00','0','kWh'),
    bill('2024-02','Luz','12.00','10','kWh'),
    bill('2024-03','Luz','3.00','1','kWh'),
    bill('2024-03','Luz adicional','4.00'),
    bill('2024-04','Luz','5.00','2','m³'),
    bill('2024-05','Luz',null,'6','kWh'),
    {...bill('2024-06','Luz','8.00','4','kWh'),certainty:'estimated'},
  );
  assert.equal(displayUnits(Luz[0].quantity!),'0');
  assert.equal(displayUnits(Luz[1].quantity!),'10');
  assert.deepEqual(compareBills(Luz[1],Luz[0]),{amount:'33.33',quantity:null,average:null});
  assert.equal(Luz[2].amount,700n);
  assert.equal(Luz[2].quantity,null);
  assert.equal(Luz[3].quantity,null);
  assert.equal(Luz[4].amount,null);
  assert.deepEqual(Luz.slice(2,5).map(r=>r.average),[null,null,null]);
  assert.equal(compareBills(Luz[5],Luz[1]),null);
});

test('mantiene centavos y seis decimales de consumo con montos grandes',()=>{
  const { Luz }=history(bill('2024-05','Luz','90071992547409.93','0.000001','kWh'));
  assert.equal(Luz[0].amount,9007199254740993n);
  assert.equal(displayUnits(Luz[0].quantity!),'0,000001');
  assert.equal(Luz[0].average,9007199254740993000000n);
});
