import {randomUUID} from 'node:crypto';
import {requireOk} from './core.js';
import {customerCan} from './customers.js';
import {createFinancialVoucher,event,item,L,need,resolve} from './ledger-domain.js';
import {today} from './vehicle-domain.js';

// Refundable receipts use one existing customer liability throughout the cycle.
export function refundMapping(d:any){
 if(!d.refundable)return;
 requireOk(d.invoice&&d.receipt&&d.payment&&L.units(d.taxRate||'0')===0n&&
  d.payableId&&d.revenueId===d.payableId&&d.expenseId===d.payableId,422,'refundLiabilityRequired');
}
export async function refundable(c:any,it:any,co:string,currency:string){
 if(!(it.data.refundable??it.category==='work_amount'))return false;
 refundMapping({...it.data,refundable:true});
 requireOk((await resolve(c,co,currency,it.data.payableId)).kind==='liability',422,'refundLiabilityRequired');
 return true;
}

async function lockBatch(c:any,batch:string){
 await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['refund:'+batch]);
}
export async function allowIncomingReturn(c:any,batch:string){
 await lockBatch(c,batch);
 const linked=await c.query(`select 1 from ab.finance_vouchers v where v.status<>'Cancelled' and
  (v.source_key like $1 or exists(select 1 from ab.finance_work_amounts w where w.voucher_id=v.id and w.batch_id=$2))`,
  ['refund:'+batch+':%',batch]);
 requireOk(!linked.rowCount,409,'refundReversalRequired');
}

export async function refundRows(c:any,cipher:any,m:any,co:string,receiptId?:string,customerId?:string){
 const rows=(await c.query(`select r.id,r.batch_id,r.item_id,r.customer_id,r.amount,r.currency,r.receipt_number,r.received_on::text,
  (select effective_on::text from ab.finance_journals j where j.company_id=r.company_id and j.source_key='receipt:'||r.id::text and j.status='Posted') cleared_on,
  (select coalesce(sum(y.amount),0) from ab.finance_receipts y where y.company_id=r.company_id and y.customer_id=r.customer_id
    and y.kind='credit' and y.reference like 'WA-'||r.id::text||':%' and y.payment_state='Cleared') settled,
  r.payment_state,r.payload_cipher,cu.payload_cipher customer,cu.company_id customer_co,
  it.name_ar,it.name_en, legacy.voucher_id legacy,
  (select number from ab.finance_cheques where id=r.cheque_id and company_id=r.company_id) incoming,
  (select array_agg(distinct i.invoice_number::text) from ab.vehicle_allocations a join ab.vehicle_invoices i on i.id=a.invoice_id
   where a.receipt_id=r.id and i.company_id=r.company_id and i.customer_id=r.customer_id) invoices,
  (select coalesce(sum(a.amount),0) from ab.vehicle_allocations a where a.receipt_id=r.id
   and not exists(select 1 from ab.finance_allocation_reversals x where x.allocation_id=a.id)) applied
  from ab.finance_receipts r join ab.customers cu on cu.id=r.customer_id join ab.finance_items it on it.id=r.item_id
  left join ab.finance_work_amounts legacy on legacy.batch_id=r.batch_id and exists
   (select 1 from ab.finance_invoice_links l where l.invoice_id=legacy.invoice_id and l.item_id=r.item_id)
  where r.company_id=$1 and r.batch_id is not null and ($2::uuid is null or r.id=$2)
  and ($3::uuid is null or r.customer_id=$3) and r.kind in ('cash','cheque','transfer') order by r.receipt_number desc`,[co,receiptId||null,customerId||null])).rows;
 const vouchers=(await c.query(`select id,source_key,status,number,cheque_id,
  (select number from ab.finance_cheques where id=v.cheque_id and company_id=v.company_id) outgoing
  from ab.finance_vouchers v where company_id=$1 and ($2::uuid is null or customer_id=$2)
  and (source_key like 'refund:%' or id in (select voucher_id from ab.finance_work_amounts where company_id=$1))
  order by number desc`,[co,customerId||null])).rows;
 const claims=new Map<string,any>();
 for(const v of vouchers){
  const key=v.source_key.startsWith('refund:')?v.source_key.split(':')[2]:v.id;
  if(!claims.has(key))claims.set(key,v);
 }
 return rows.flatMap((r:any)=>{
  if(!customerCan(m,'view',r.customer_co))return [];
  const info=cipher.open(r.payload_cipher);
  if(!info.refundable&&!r.legacy)return [];
  const voucher=claims.get(r.id)??claims.get(r.legacy);
  const balance=L.units(r.applied)-(info.work&&r.payment_state==='Cleared'?L.units(info.work.tax)+L.units(r.settled):0n);
  const available=r.payment_state==='Cleared'&&balance>0n&&(!voucher||voucher.status==='Cancelled');
  return [{id:r.id,companyId:co,invoices:r.invoices,incoming:r.incoming,outgoing:voucher?.outgoing,customerId:r.customer_id,customer:cipher.open(r.customer).fullName,itemId:r.item_id,
   nameAr:r.name_ar,nameEn:r.name_en,number:r.receipt_number,batchId:r.batch_id,date:r.received_on,
   clearedOn:r.cleared_on,work:info.work,settled:L.money(L.units(r.settled)),amount:L.money(balance),currency:r.currency,state:r.payment_state,available,
   voucherId:voucher?.id,voucherNumber:voucher?.number,status:voucher?.status,chequeId:voucher?.cheque_id}];
 });
}
export async function refundVoucher(c:any,cipher:any,m:any,s:any,d:any){
 need(m,'view',d.companyId);
 need(m,'voucher_create',d.companyId);
 const source=(await c.query('select batch_id from ab.finance_receipts where id=$1 and company_id=$2',[d.receiptId,d.companyId])).rows[0];
 requireOk(source?.batch_id,404,'notFound');
 await lockBatch(c,source.batch_id);
 const [r]=await refundRows(c,cipher,m,d.companyId,d.receiptId);
 requireOk(r?.available&&L.units(r.amount)===L.units(d.amount),409,'refundUnavailable');
 requireOk((!r.work||!r.clearedOn||d.issuedOn>=r.clearedOn)&&d.issuedOn>=r.date&&d.issuedOn<=today(),422,'invalidDate');
 const it=await item(c,cipher,m,r.itemId,d.companyId);
 requireOk(await refundable(c,it,d.companyId,r.currency),422,'refundLiabilityRequired');
 const invoiceIds=(await c.query('select invoice_id from ab.vehicle_allocations where receipt_id=$1',[r.id])).rows.map((a:any)=>a.invoice_id);
 return createFinancialVoucher(c,cipher,m,s,{companyId:d.companyId,itemId:r.itemId,customerId:r.customerId,
  amount:r.amount,currency:r.currency,issuedOn:d.issuedOn,beneficiary:r.customer,reason:'Customer refund RV '+r.number,
  sourceKey:'refund:'+r.batchId+':'+r.id+':'+randomUUID()},
  {alreadyAccrued:true,vehicleId:r.work?.vehicleId,work:r.work,refundReceiptId:r.id,receiptBatchId:r.batchId,invoiceIds});
}

export async function checkRefund(c:any,cipher:any,m:any,v:any,stage:string){
 const data=cipher.open(v.payload_cipher);
 if(!data.receiptBatchId||!(data.refundReceiptId||data.workInvoiceId))return false;
 const client=(await c.query('select company_id from ab.customers where id=$1',[v.customer_id])).rows[0];
 requireOk(client&&customerCan(m,'view',client.company_id),403,'denied');
 if(stage==='approve')requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 await lockBatch(c,data.receiptBatchId);
 if(data.work){
  const [r]=await refundRows(c,cipher,m,v.company_id,data.refundReceiptId,v.customer_id);
  requireOk(r?.work?.invoiceId===data.work.invoiceId&&r.voucherId===v.id&&r.state==='Cleared'&&L.units(r.amount)===L.units(v.amount),409,'refundUnavailable');
  if(stage==='settle')requireOk(await delivered(c,v.id),409,'refundDeliveryRequired');
  return true;
 }
 const result=await c.query(`select 1 from ab.finance_receipts r where r.batch_id=$1 and r.item_id=$2
    and r.company_id=$3 and r.customer_id=$4 and r.currency=$5 and r.payment_state='Cleared'
    and ($6::uuid is null or r.id=$6) and (select coalesce(sum(a.amount),0) from ab.vehicle_allocations a
     where a.receipt_id=r.id and ($7::uuid is null or a.invoice_id=$7)
       and not exists(select 1 from ab.finance_allocation_reversals x where x.allocation_id=a.id))=$8`,
  [data.receiptBatchId,v.item_id,v.company_id,v.customer_id,v.currency,data.refundReceiptId||null,data.workInvoiceId||null,v.amount]);
 requireOk(result.rowCount===1,409,'refundUnavailable');
 if(stage==='settle')requireOk(await delivered(c,v.id),409,'refundDeliveryRequired');
 return true;
}
export async function delivered(c:any,id:string){
 return !!(await c.query("select 1 from ab.finance_events where entity_id=$1 and action='refund_cheque_delivered'",[id])).rowCount;
}
export async function recordDelivery(c:any,cipher:any,m:any,s:any,id:string,reference:string){
 const v=(await c.query('select * from ab.finance_vouchers where id=$1 for update',[id])).rows[0];
 requireOk(v,404,'notFound');
 need(m,'cheques',v.company_id);
 requireOk(v.status==='Approved'&&v.cheque_id&&await checkRefund(c,cipher,m,v,'deliver')&&!await delivered(c,id),409,'invalidTransition');
 await event(c,cipher,s,v.company_id,id,'refund_cheque_delivered',null,{chequeId:v.cheque_id,customerId:v.customer_id,reference,deliveredOn:today()});
 return {id,delivered:true};
}
