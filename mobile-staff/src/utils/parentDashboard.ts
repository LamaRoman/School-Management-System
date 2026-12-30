import NepaliDate from 'nepali-date-converter';
const months=['Baisakh','Jestha','Ashadh','Shrawan','Bhadra','Ashwin','Kartik','Mangsir','Poush','Magh','Falgun','Chaitra'];
type Ledger={monthGrid:{monthIndex:number;totalDue:number;totalPaid:number}[];fixedFees:{dueMonth:string;amount:number;paid:number}[]};
export function todayNepalBs(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kathmandu',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now); const [year,month,day]=['year','month','day'].map(key=>Number(parts.find(p=>p.type===key)?.value));
 return new NepaliDate(new Date(year,month-1,day,12)).format('YYYY/MM/DD');
}
export function parentFeeSummary(ledger:Ledger,yearBS:string,todayBS=todayNepalBs()){
 const [year,month]=todayBS.split('/').map(Number);const through=Number(yearBS)<year?12:Number(yearBS)>year?0:month;
 let dueNow=0,totalPaid=0,yearBalance=0;
 for(const row of ledger.monthGrid){const balance=Math.max(0,row.totalDue-row.totalPaid);yearBalance+=balance;totalPaid+=row.totalPaid;if(row.monthIndex<=through)dueNow+=balance;}
 for(const row of ledger.fixedFees){const balance=Math.max(0,row.amount-row.paid);yearBalance+=balance;totalPaid+=row.paid;if(months.indexOf(row.dueMonth)+1<=through)dueNow+=balance;}
 const money=(n:number)=>Math.round(n*100)/100;return {dueNow:money(dueNow),totalPaid:money(totalPaid),yearBalance:money(yearBalance),upcoming:money(Math.max(0,yearBalance-dueNow))};
}
export function groupParentReceipts<T extends {id:string;receiptNumber:string;category:string;amount:number;paymentDate?:string}>(rows:T[]){
 const map=new Map<string,{id:string;receiptNumber:string;amount:number;paymentDate?:string;items:T[]}>();
 for(const r of rows){const id=r.receiptNumber||r.id;const group=map.get(id)??{id,receiptNumber:r.receiptNumber,amount:0,paymentDate:r.paymentDate,items:[]};group.amount+=r.amount;group.items.push(r);map.set(id,group)}
 return [...map.values()];
}
