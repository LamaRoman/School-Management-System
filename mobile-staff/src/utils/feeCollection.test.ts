import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feeGroups, selectPayment, remainingFee, matchingReceipt, shouldReloadBalance, type FeeLedger } from './feeCollection.ts';
const f=(categoryId:string,amount:number,paid=0)=>({categoryId,categoryName:categoryId,amount,paid});
const ledger: FeeLedger={feeStartMonth:'Baisakh',student:{id:'s',name:'Synthetic',className:'V',section:'A'},monthGrid:[
 {month:'Poush',monthIndex:9,totalDue:1000,totalPaid:0,status:'UNPAID',categories:[f('tuition',1000)]},
 {month:'Mangsir',monthIndex:8,totalDue:1000,totalPaid:300,status:'PARTIAL',categories:[f('tuition',1000,300)]},
 {month:'Kartik',monthIndex:7,totalDue:1000,totalPaid:0,status:'UNPAID',categories:[f('tuition',800),f('transport',200)]},
 {month:'Magh',monthIndex:10,totalDue:1000,totalPaid:0,status:'UNPAID',categories:[f('tuition',1000)]},
 {month:'Baisakh',monthIndex:1,totalDue:1000,totalPaid:0,status:'NOT_APPLICABLE',categories:[f('tuition',1000)]},
],fixedFees:[{...f('annual',450.25,50.1),dueMonth:'Kartik'}],recentPayments:[]};
const groups=feeGroups(ledger);
test('single prior month selection never includes current, earlier or future month',()=>{
 const x=selectPayment(groups,['month:Mangsir'],'');assert.equal(x.total,700);assert.deepEqual(x.items,[{feeCategoryId:'tuition',amount:700,paidMonth:'Mangsir'}]);
 assert.equal(selectPayment(groups,[],'').valid,false);
});
test('multiple selected month partial uses calendar order followed by explicitly selected fixed fee',()=>{
 const x=selectPayment(groups,['fixed:annual','month:Mangsir','month:Kartik'],'1850.15');assert.equal(x.total,1850.15);
 assert.deepEqual(x.items,[{feeCategoryId:'tuition',amount:800,paidMonth:'Kartik'},{feeCategoryId:'transport',amount:200,paidMonth:'Kartik'},{feeCategoryId:'tuition',amount:700,paidMonth:'Mangsir'},{feeCategoryId:'annual',amount:150.15}]);
});
test('fixed-only payment omits paidMonth and handles exact paisa',()=>{
 assert.equal(remainingFee(450.25,50.1),400.15);const x=selectPayment(groups,['fixed:annual'],'123.45');assert.deepEqual(x.items,[{feeCategoryId:'annual',amount:123.45}]);
});
test('reject invalid, excessive, sub-paisa, non-applicable and stale paid selections',()=>{
 for(const v of ['700.01','0','-1','0.001','1e2','Infinity',' 100'])assert.equal(selectPayment(groups,['month:Mangsir'],v).valid,false);
 assert.equal(selectPayment(groups,['month:Baisakh'],'').valid,false);
 const updated=feeGroups({...ledger,monthGrid:ledger.monthGrid.map(m=>m.month==='Mangsir'?{...m,categories:[f('tuition',1000,1000)]}:m)});
 assert.equal(selectPayment(updated,['month:Mangsir'],'500').valid,false);
});
test('duplicate guard only matches explicit server 409; uncertain network preserves replay',()=>{
 assert.equal(matchingReceipt({response:{status:409,data:{matchingReceipt:'RCP-1'}}}),'RCP-1');assert.equal(matchingReceipt({response:{status:400,data:{matchingReceipt:'RCP-1'}}}),null);
 assert.equal(shouldReloadBalance({response:{status:409}}),true);assert.equal(shouldReloadBalance(new Error('network')),false);assert.equal(shouldReloadBalance({response:{status:503}}),false);
});
