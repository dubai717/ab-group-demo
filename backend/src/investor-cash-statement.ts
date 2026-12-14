import {custodyBalance,custodyReady} from './investor-custody.js';
import {investorStatement} from './investors.js';
import {fundingPayments} from './investor-payments.js';
import {investorToday} from './investor-registry.js';
import {V} from './vehicle-domain.js';

import {centralCashFund} from './central-cash-fund.js';
// Collected installments enter custody only after an executed settlement.
export async function refundable(c:any,cipher:any,agreement:any,company:string,date:string,existing?:any){
 const terms=cipher.open(agreement.payload_cipher);
 if(terms.capitalReturnFrom&&terms.capitalReturnFrom>date)return 0n;
 const view=existing||await investorStatement(c,cipher,agreement);
 const receipts=await c.query(`select coalesce(sum(amount),0)::text amount from ab.investor_cash_receipts
  where agreement_id=$1 and company_id=$2 and received_on<=$3`,[agreement.id,company,date]);
 const returned=view.cashRefunds.filter((r:any)=>r.company_id===company).reduce((n:bigint,r:any)=>n+V.units(r.amount),0n);
 const cash=await custodyReady(c)?await custodyBalance(c,(await centralCashFund(c))?.id,agreement.id,date)
  :V.units(receipts.rows[0].amount)-BigInt(returned);
 const unused=V.units(view.capital.unusedAfterReservations);
 const remaining=V.units(view.capital.remainingPrincipal)-V.units(view.capital.refundReserved);
 const limit=[cash,unused,remaining].reduce((a,b)=>a<b?a:b);
 return limit>0n?limit:0n;
}

export async function cashStatement(c:any,cipher:any,investor:string,receipts:any[],fund:any){
 const positions=new Map<string,Map<string,bigint>>(),splits:any[]=[];
 const rows:any[]=[],totals=new Map<string,any>();
 const payments=await fundingPayments(c,cipher,investor);
 const byVehicle=new Map(payments.filter(p=>p.vehicleId).map(p=>[p.vehicleId,p]));
 const add=(kind:string,date:any,amount:string,reference:any,effect:string,currency:string,link?:any,extra:any={})=>{
  const day=date instanceof Date?date.toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'}):String(date||'').slice(0,10);
  rows.push({kind,date:day,amount,reference,effect:String(effect),currency,request:link?.request,customerFile:link?.customerFile,
   vehicleFile:link?.vehicleFile,plate:link?.plate,vehicleType:link?.vehicleType,requestId:link?.requestId,
   financingReference:link?.reference,...extra});
 };
 for(const r of receipts)add(r.reversal?(r.testVoid?'testVoid':'cancelled'):'receipt',r.date,r.amount,r.reversal?r.receipt+' ↔ JRN-'+r.reversal:r.receipt,r.reversal?'0':r.amount,r.currency,null,{
  id:r.id,journal:r.journal,journalId:r.journalId,createdBy:r.createdBy,confirmedBy:r.confirmedBy,createdAt:r.createdAt
 });
 for(const a of (await c.query('select * from ab.investor_agreements where investor_id=$1',[investor])).rows){
  const view=await investorStatement(c,cipher,a),cap=view.capital;
  const t=totals.get(a.currency)||{currency:a.currency,received:0n,returned:0n,spent:0n,available:0n,reserved:0n,refundable:0n};
  t.received+=V.units(cap.received);t.returned+=V.units(cap.refunded);t.spent+=V.units(cap.financed);
  t.available+=V.units(cap.unusedAfterReservations);t.reserved+=V.units(cap.reservedForFunding);
  if(fund?.agreementId===a.id)t.refundable=await refundable(c,cipher,a,fund.companyId,investorToday(),view);
  totals.set(a.currency,t);
  for(const f of view.financings)if(f.fundingState==='Funded')
   splits.push({fundingId:f.id,requestId:f.requestId,currency:a.currency,principal:f.capitalCollected,
    fees:f.feeShare,yield:f.yieldShare,eligible:f.capitalAvailable,method:f.termsSnapshot.principalRecoveryMethod});
  for(const r of view.receipts)if(!r.cashReceiptId)add(r.direct?'direct':'deposit',r.date,r.amount,r.operationId,r.amount,a.currency,
   payments.find(p=>p.fundingId===r.fundingId));
  for(const r of view.payouts)if(r.kind==='capital_refund'&&r.status==='Paid')
   add('refund',r.issuedOn,r.amount,r.number,r.capitalSource==='unused'?'-'+r.amount:'0',a.currency,
    payments.find(p=>p.fundingId===r.fundingRequestId),{directPayment:r.capitalSource==='collected_principal',fundingId:r.fundingRequestId});
  if(view.cashRefunds.length){
   for(const r of view.cashRefunds)if(r.custody)add('refund',r.date,r.amount,'ICF-'+r.id,'-'+r.amount,a.currency,null,{id:r.id});
   const refunds=await c.query(`select r.id,r.amount::text,r.returned_on::text as day,j.number,r.payload_cipher
    from ab.investor_cash_refunds r join ab.finance_journals j on j.id=r.journal_id where j.reversal_of is null and r.agreement_id=$1`,[a.id]);
   for(const r of refunds.rows)add('refund',r.day,r.amount,'ICF-'+r.number,'-'+r.amount,a.currency,null,
    {id:r.id,investor:cipher.open(r.payload_cipher).investor});
  }
 }
 for(const p of payments){
  add('funding',p.date,p.amount,p.reference,'-'+p.amount,p.currency,p,{companyId:p.companyId,journal:p.journal});
  const map=positions.get(p.currency)||new Map<string,bigint>();
  map.set(p.companyId,(map.get(p.companyId)||0n)+V.units(p.amount));
  positions.set(p.currency,map);
 }
 if(payments.length){
  const requests=payments.map(p=>p.requestId);
  const settled=await c.query(`select f.request_id,f.payload_cipher,e.created_at from ab.vehicle_funds f
   join ab.vehicle_events e on e.request_id=f.request_id and e.kind='custody_settled'
   where f.request_id=any($1::uuid[]) and f.state='Settled'`,[requests]);
  for(const r of settled.rows){
   const d=cipher.open(r.payload_cipher).settlement,p=payments.find(p=>p.requestId===r.request_id);
   if(p&&d&&V.units(d.used)>0n)add('delivery',r.created_at,d.used,p.reference,'0',p.currency,p);
  }
  const released=await c.query(`select f.request_id,r.id,r.effective_on::text as day,r.amount::text,r.payload_cipher,j.number
   from ab.investor_principal_releases r join ab.investor_funding_requests f on f.id=r.funding_id
   left join ab.finance_journals j on j.source_key='principal-settlement:'||r.id::text and j.status='Posted'
   where f.request_id=any($1::uuid[]) and not exists(select 1 from ab.investor_principal_release_reversals x where x.release_id=r.id)`,[requests]);
  for(const r of released.rows){
   const p=payments.find(p=>p.requestId===r.request_id);
   const settlement=cipher.open(r.payload_cipher).settlement;
   if(p)add('release',r.day,r.amount,r.number?'JRN-'+r.number:settlement?.reference||r.id,r.amount,p.currency,p,
    {journal:r.number,allocations:settlement?.allocations,operationId:settlement?.operationId});
  }
 }
 if(byVehicle.size){
  const ids=[...byVehicle.keys()];
  const collections=await c.query(`select i.vehicle_id,x.amount::text,x.id,coalesce(ch.number,o.reference,r.receipt_number::text,x.id::text) ref,
    coalesce(o.effective_on,r.received_on,x.created_at::date)::text as day
   from ab.vehicle_allocations x join ab.vehicle_invoices i on i.id=x.invoice_id
   left join ab.finance_receipts r on r.id=x.receipt_id
   left join ab.finance_operations o on o.id=coalesce(x.operation_id,r.deposit_operation_id)
   left join ab.finance_cheques ch on ch.id=coalesce(r.cheque_id,o.cheque_id)
   where i.vehicle_id=any($1::uuid[]) and not exists(select 1 from ab.finance_allocation_reversals rev where rev.allocation_id=x.id)
   and ((o.status='Approved' and (coalesce(r.cheque_id,o.cheque_id) is null or ch.status='Collected')) or (r.kind='cash' and r.payment_state='Cleared'))`,[ids]);
  const cheques=await c.query(`select b.vehicle_id,b.received_on::text as day,ch.number,ch.amount::text,ch.status
   from ab.finance_receipt_batches b join ab.finance_cheques ch on ch.id=b.cheque_id
   where b.vehicle_id=any($1::uuid[])`,[ids]);
  for(const ch of cheques.rows){
   const p=byVehicle.get(ch.vehicle_id);
   if(p)add('cheque',ch.day,ch.amount,ch.number,'0',p.currency,p,{status:ch.status});
  }
  const expenses=await c.query(`select e.vehicle_id,x.amount::text,x.payload_cipher,coalesce(o.reference,x.id::text) ref,
    coalesce(o.effective_on,x.created_at::date)::text as day
   from ab.vehicle_expense_payments x join ab.vehicle_expenses e on e.id=x.expense_id
   left join ab.finance_operations o on o.id=x.operation_id where e.vehicle_id=any($1::uuid[])`,[ids]);
  for(const [kind,result] of [['collection',collections],['expense',expenses]] as const){
   for(const r of result.rows){
    const p=byVehicle.get(r.vehicle_id);
    if(p)add(kind,r.day,r.amount,r.payload_cipher?cipher.open(r.payload_cipher).reference||r.ref:r.ref,'0',p.currency,p,{allocationId:r.id});
   }
  }
  const vouchers=await c.query(`select b.vehicle_id,v.number,v.amount::text,v.currency,
    coalesce(o.effective_on,v.issued_on)::text as day
   from ab.finance_work_amounts w join ab.finance_receipt_batches b on b.id=w.batch_id and b.tenant_id=w.tenant_id
   join ab.finance_vouchers v on v.id=w.voucher_id and v.tenant_id=w.tenant_id
   left join ab.finance_operations o on o.id=v.operation_id
   where v.status='Paid' and b.vehicle_id=any($1::uuid[])`,[ids]);
  for(const v of vouchers.rows){
   const p=byVehicle.get(v.vehicle_id);
   if(p)add('expense',v.day,v.amount,v.number,'0',v.currency,p);
  }
 }
 const rank=(kind:string)=>['receipt','funding','delivery','cheque','collection','release','refund'].indexOf(kind);
 rows.sort((a,b)=>a.date.localeCompare(b.date)||rank(a.kind)-rank(b.kind));
 for(const row of rows.filter(x=>x.allocations)){
  row.collectionReferences=rows.filter(x=>x.allocationId&&row.allocations.includes(x.allocationId)).map(x=>x.reference);
 }
 for(const row of rows.filter(x=>x.kind==='release'||x.directPayment)){
  const payment=payments.find(p=>p.requestId===row.requestId&&row.requestId);
  const map=positions.get(row.currency);
  if(payment&&map)map.set(payment.companyId,(map.get(payment.companyId)||0n)-V.units(row.amount));
 }
 const companies=(await c.query('select id,data from ab.companies')).rows;
 const principal=[...totals.values()].map(t=>{
  const debts=[...(positions.get(t.currency)||[])];
  const remaining=BigInt(t.received)-BigInt(t.returned);
  return {currency:t.currency,remaining:V.money(remaining),
   custody:V.money(remaining-debts.reduce((sum,[,n])=>sum+n,0n)),
   companies:debts.map(([companyId,n])=>{
    const data=companies.find((x:any)=>x.id===companyId)?.data;
    return {companyId,amount:V.money(n),nameAr:data?.arabicName,nameEn:data?.englishName};
   })};
 });
 return {rows,principal,splits,totals:[...totals.values()].map(t=>({currency:t.currency,received:V.money(t.received),
  returned:V.money(t.returned),spent:V.money(t.spent),reserved:V.money(t.reserved),
  available:V.money(t.available),refundable:V.money(t.refundable)}))};
}
