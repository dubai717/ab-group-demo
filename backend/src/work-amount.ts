// Work proceeds remain a customer liability. Invoice, RV, credit allocation,
// journal and payment voucher are the existing ledger records of authority.
import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {approvedItemMapping,postingItem,itemAccountCharts,postingReady} from './item-accounting-mapping.js';
import {financeRight} from './finance.js';
import {number,today,vehicleRight,vehicleData} from './vehicle-domain.js';
import {contractingParty,contractingRight} from './contracting-access.js';
import {receivables} from './receivables.js';
import {financialApproval,priorityPolicy,orderDues} from './financial-package.js';
import {L,company,financialItemChoices,customer,event,evidence,invoice,invoices,item,journal,line,need,open,resolve,reverse,allocateReceipt,ledgerRights} from './ledger-domain.js';
import {refundRows,refundable,allowIncomingReturn} from './customer-refunds.js';

const id=z.uuid(),date=z.iso.date().refine(v=>v<=today(),'futureDate');
const amount=z.string().regex(/^\d{1,14}(\.\d{1,2})?$/).refine(v=>L.units(v)>0n);
const ref=z.string().trim().min(1).max(100);
const scope=z.object({companyId:id,customerId:id}).strict();
const create=scope.extend({payerId:id,vehicleId:id,issuedOn:date,amount,
 invoiceId:id.optional(),notes:z.string().trim().max(2000).default(''),attachments:z.array(id).max(20).default([]),
 retainTax:z.boolean(),confirm:z.literal(true)});
const receive=scope.extend({invoiceId:id,amount,receivedOn:date,reference:ref,confirmed:z.literal(true),
 method:z.enum(['cash','cheque','transfer']),siteId:id.optional(),operationId:id.optional(),
 cheque:z.object({bankAccountId:id,issuedOn:date,dueOn:z.iso.date()}).strict().optional()});
const settle=scope.extend({receiptId:id,invoiceId:id,effectiveOn:date,reference:ref,confirm:z.literal(true),
 expectedBalance:z.string().optional(),lines:z.array(z.object({invoiceId:id,amount}).strict()).min(1).max(100)});
const cancel=scope.extend({settlementId:id,effectiveOn:date,reason:ref,confirm:z.literal(true)});
const normalized=(v:string)=>v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const lock=(c:any,key:string)=>c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
export async function workAvailable(c:any){
 return !!(await c.query("select to_regclass('ab.contracting_companies') ok")).rows[0].ok;
}
async function access(c:any,m:any,d:any){
 company(m,d.companyId);need(m,'view',d.companyId);
 requireOk(L.canOpen('work',ledgerRights(m,d.companyId))&&contractingRight(m,'view',d.companyId),403,'denied');
 requireOk(await workAvailable(c),503,'contractingMigrationPending');
 await customer(c,m,d.customerId,d.companyId);
}
// Only resolve an unambiguous, approved AED liability. A company override
// takes precedence over a shared definition. Never infer accounts by name.
async function workItem(c:any,cipher:any,m:any,co:string){
 const charts=await itemAccountCharts(c,co),overrides:string[]=[],shared:string[]=[];
 const rows=await c.query("select id,payload_cipher from ab.finance_items where active and category='work_amount' order by id for share");
 for(const row of rows.rows){
  const definition=cipher.open(row.payload_cipher);
  const override=await approvedItemMapping(c,cipher,row.id,co);
  const data=postingItem('work_amount',definition,override);
  if(postingReady('work_amount',data,charts))(override?overrides:shared).push(row.id);
 }
 const matches=overrides.length?overrides:shared;
 if(matches.length!==1)return null;
 const payload=cipher.open(rows.rows.find((r:any)=>r.id===matches[0]).payload_cipher);
 return !payload.permission||financeRight(m,payload.permission,co)?matches[0]:null;
}
async function workVehicles(c:any,cipher:any,m:any,customerId:string){
 const companies=m.state.companies.filter((x:any)=>x.status==='Active'&&vehicleRight(m,'view',x.id)
  &&contractingRight(m,'view',x.id)&&L.canOpen('work',ledgerRights(m,x.id))).map((x:any)=>x.id);
 const rows=await c.query('select * from ab.vehicles where customer_id=$1 and company_id=any($2::uuid[]) order by file_number',[customerId,companies]);
 return rows.rows.map((r:any)=>{
  const v=vehicleData(r,cipher);
  return {id:v.id,companyId:v.companyId,fileNumber:v.fileNumber,plate:v.plate};
 });
}
async function mapping(c:any,cipher:any,m:any,co:string,key:string){
 const it=await item(c,cipher,m,key,co);
 requireOk(it.category==='work_amount'&&await refundable(c,it,co,'AED'),422,'workAmountLiabilityMappingRequired');
 return it;
}
async function events(c:any,cipher:any,co:string,action:string){
 const rows=await c.query("select payload_cipher from ab.finance_events where company_id=$1 and entity_type='ledger' and action=$2 order by created_at,id",[co,action]);
 return rows.rows.map((r:any)=>cipher.open(r.payload_cipher).after);
}
async function workReceipts(c:any,cipher:any,d:any){
 const rows=await c.query(`select r.id,r.batch_id,r.receipt_number,r.received_on::text,r.payment_state,r.payload_cipher,
  r.amount::text,r.kind,r.cheque_id,b.operation_id from ab.finance_receipts r join ab.finance_receipt_batches b on b.id=r.batch_id
  where r.company_id=$1 and r.customer_id=$2 and r.currency='AED' order by r.receipt_number`,[d.companyId,d.customerId]);
 return rows.rows.flatMap((r:any)=>{
  const w=cipher.open(r.payload_cipher).work;
  return w?[{...w,id:r.id,batchId:r.batch_id,number:String(r.receipt_number),date:r.received_on,
   state:r.payment_state,method:r.kind,chequeId:r.cheque_id,operationId:r.operation_id,amount:r.amount}]:[];
 });
}
async function billRows(c:any,d:any){
 return invoices(c,{companyId:d.companyId,customerId:d.customerId,currency:'AED'});
}
async function source(c:any,cipher:any,d:any){
 const w=(await events(c,cipher,d.companyId,'work_registered')).find((r:any)=>r.invoiceId===d.invoiceId&&r.customerId===d.customerId);
 requireOk(w,404,'notFound');return w;
}
async function register(c:any,cipher:any,m:any,s:any,input:z.infer<typeof create>){
 const owner=(await c.query('select company_id from ab.vehicles where id=$1 and customer_id=$2 for share',[input.vehicleId,input.customerId])).rows[0];
 requireOk(owner&&owner.company_id===input.companyId&&vehicleRight(m,'view',owner.company_id),403,'denied');
 const co=owner.company_id;
 need(m,'invoice_create',co);
 const itemId=await workItem(c,cipher,m,co);
 requireOk(itemId,409,'workMappingUnavailable');
 const d={...input,itemId};
 await contractingParty(c,m,d.payerId,co);
 await mapping(c,cipher,m,co,d.itemId);
 await open(c,co,d.issuedOn);
 for(const version of d.attachments)await evidence(c,m,co,version);
 await lock(c,co+':work-registration');
 // Use the selected vehicle and source document to guard retries even when
 // the employee no longer enters an external invoice number.
 const identity=[d.payerId,d.customerId,d.vehicleId,d.issuedOn,L.money(L.units(d.amount)),d.invoiceId||'issue'];
 const key=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
 const cases=await events(c,cipher,co,'work_registered');
 requireOk(!cases.some((x:any)=>x.key===key||d.invoiceId&&x.invoiceId===d.invoiceId),409,'duplicate');
 // The customer item is zero-rate. Retention is a separate, explicitly
 // authorized split of cleared funds, never another tax invoice.
 let rate=0n,taxChartId;
 if(d.retainTax){
  const work=await mapping(c,cipher,m,co,d.itemId);
  const tax=await workTaxChart(c,cipher,co,work.data.payableId);
  requireOk(tax,422,'workTaxUnavailable');
  rate=5000n;
  taxChartId=tax.id;
 }
 const cents=L.units(d.amount)/10n,den=100000n+rate,taxAmount=L.money(((cents*rate+den/2n)/den)*10n);
 let invoiceId=d.invoiceId;
 if(invoiceId){
  await lock(c,s.tenant_id+':invoice-allocation:'+invoiceId);
  const b=(await billRows(c,d)).find((x:any)=>x.id===invoiceId);
  requireOk(b&&b.vehicle_id===d.vehicleId&&b.item_id===d.itemId&&b.status==='Unpaid'&&L.units(b.amount)===L.units(d.amount)&&
   L.units(b.credited)===0n&&L.units(b.written_off)===0n&&b.issued_on.toISOString().slice(0,10)===d.issuedOn,409,'invalidTargetInvoice');
  requireOk(!(await c.query("select 1 from ab.finance_work_amounts where invoice_id=$1",[invoiceId])).rowCount,409,'duplicate');
  const pending=await c.query("select 1 from ab.finance_receipts where customer_id=$1 and company_id=$2 and item_id=$3 and vehicle_id=$4 and payment_state='Pending'",[d.customerId,co,d.itemId,d.vehicleId]);
  requireOk(!pending.rowCount,409,'allocationChanged');
 }else{
  const existing=(await billRows(c,d)).some((b:any)=>b.vehicle_id===d.vehicleId&&b.item_id===itemId&&
   b.status==='Unpaid'&&b.issued_on.toISOString().slice(0,10)===d.issuedOn&&L.units(b.amount)===L.units(d.amount)&&
   !cases.some((w:any)=>w.invoiceId===b.id));
  requireOk(!existing,409,'workLinkExisting');
  invoiceId=(await invoice(c,cipher,m,s,{companyId:co,customerId:d.customerId,vehicleId:d.vehicleId,itemId:d.itemId,amount:d.amount,
   issuedOn:d.issuedOn,dueOn:d.issuedOn,currency:'AED',sourceKey:'work-invoice:'+key,description:d.notes})).id;
 }
 const bill=(await c.query('select invoice_number::text as number from ab.vehicle_invoices where id=$1 and company_id=$2 and vehicle_id=$3',[invoiceId,co,d.vehicleId])).rows[0];
 requireOk(bill,409,'invalidTargetInvoice');
 const record={...d,key,invoiceId,reference:bill.number,taxChartId,taxRate:L.money(rate),taxAmount,net:L.money(L.units(d.amount)-L.units(taxAmount))};
 await event(c,cipher,s,co,invoiceId!,'work_registered',null,record);
 return record;
}
async function receipt(c:any,cipher:any,m:any,s:any,d:z.infer<typeof receive>,collect:any){
 const co=d.companyId;
 need(m,'collect',co);
 const w=await source(c,cipher,d);
 await contractingParty(c,m,w.payerId,co);
 await mapping(c,cipher,m,co,w.itemId);
 const b=(await billRows(c,d)).find((x:any)=>x.id===w.invoiceId);
 requireOk(b&&d.receivedOn>=w.issuedOn&&L.units(b.outstanding)>=L.units(d.amount),409,'amountExceedsDues');
 const rows=await workReceipts(c,cipher,d);
 requireOk(!rows.some((x:any)=>x.payerId===w.payerId&&normalized(x.reference)===normalized(d.reference)),409,'duplicate');
 const prior=rows.filter((x:any)=>x.invoiceId===w.invoiceId&&x.state!=='Returned');
 const sum=(k:string)=>prior.reduce((n:bigint,r:any)=>n+L.units(r[k]),0n);
 requireOk(sum('amount')+L.units(d.amount)<=L.units(w.amount)-L.units(b.credited),409,'amountExceedsDues');
 const tax=L.taxPortion(L.units(w.amount)/10n,L.units(w.taxAmount)/10n,sum('amount')/10n,sum('tax')/10n,L.units(d.amount)/10n)*10n;
 requireOk(!w.vehicleId||w.vehicleId===b.vehicle_id,409,'invalidTargetInvoice');
 const work={vehicleId:b.vehicle_id,invoiceId:w.invoiceId,payerId:w.payerId,tax:L.money(tax),taxChartId:w.taxChartId,reference:d.reference};
 requireOk((d.method==='cheque')===!!d.cheque&&(d.method==='transfer')===!!d.operationId,422,'invalidReference');
 if(d.operationId){
  const bank=await c.query('select 1 from ab.finance_operations where id=$1 and company_id=$2 and reference=$3 and effective_on=$4',[d.operationId,co,d.reference,d.receivedOn]);
  requireOk(bank.rowCount,422,'invalidReference');
 }
 const input={companyId:co,customerId:d.customerId,vehicleId:b.vehicle_id,method:d.method,receivedOn:d.receivedOn,
  operationId:d.operationId,amount:d.amount,siteId:d.siteId,items:[{itemId:w.itemId,amount:d.amount}],currency:'AED',mode:'manual',
  originalReference:d.reference,reason:'Work Amount '+w.reference,work,cheque:d.cheque?{...d.cheque,number:d.reference,beneficiary:m.state.companies.find((r:any)=>r.id===co).englishName}:undefined};
 const deferred=d.method==='cash'&&await financialApproval(c,cipher,m,co,'deposit-allocation');
 await checkPriority(c,cipher,m,s,d,[{invoiceId:w.invoiceId,amount:d.amount}],d.receivedOn);
 return collect(c,m,s,input,false,[{invoiceId:w.invoiceId,amount:d.amount}],deferred,false,false,true);
}

// Only a server-verified match to the current ordered allocation can be
// passed to the collection engine as ranked. Never take this flag from UI.
async function checkPriority(c:any,cipher:any,m:any,s:any,d:any,lines:any[],on:string){
 await lock(c,s.tenant_id+':priority:'+d.companyId);
 if(!await financialApproval(c,cipher,m,d.companyId,'priority'))return;
 const policy=await priorityPolicy(c,cipher,d.companyId,m);
 if(!policy?.enabled)return;
 const bills=orderDues(await billRows(c,d),policy);
 for(const vehicle of new Set(lines.map(l=>bills.find((b:any)=>b.id===l.invoiceId)?.vehicle_id))){
  const group=bills.filter((b:any)=>b.vehicle_id===vehicle);
  const requested=lines.filter(l=>group.some((b:any)=>b.id===l.invoiceId));
  let remaining=requested.reduce((v:bigint,l:any)=>v+L.units(l.amount),0n);
  for(const b of group){
   if(!remaining)break;
   if(!policy.itemIds.includes(b.item_id)||b.dueOn>on||L.units(b.written_off)||L.units(b.outstanding)<=0n)continue;
   const take=remaining<L.units(b.outstanding)?remaining:L.units(b.outstanding);
   requireOk(take===L.units(requested.find(l=>l.invoiceId===b.id)?.amount||'0'),409,'allocationPolicyReview');
   remaining-=take;
  }
  requireOk(!remaining,409,'allocationPolicyReview');
 }
}

async function settleFromReceipt(c:any,cipher:any,m:any,s:any,d:z.infer<typeof settle>){
 const co=d.companyId;
 need(m,'collect',co);need(m,'settle',co);
 const w=await source(c,cipher,d);
 const receipt=(await workReceipts(c,cipher,d)).find((r:any)=>r.id===d.receiptId&&r.invoiceId===d.invoiceId);
 requireOk(receipt&&receipt.state==='Cleared'&&receipt.date<=d.effectiveOn,409,'refundUnavailable');
 await lock(c,'refund:'+receipt.batchId);
 const [balance]=await refundRows(c,cipher,m,co,d.receiptId,d.customerId);
 const total=d.lines.reduce((n,x)=>n+L.units(x.amount),0n);
 requireOk(d.expectedBalance===undefined||balance?.amount===d.expectedBalance,409,'allocationChanged');
 requireOk(!balance?.clearedOn||balance.clearedOn<=d.effectiveOn,409,'refundUnavailable');
 requireOk(balance?.available&&L.units(balance.amount)>=total,409,'insufficientCustomerCredit');
 requireOk(new Set(d.lines.map(x=>x.invoiceId)).size===d.lines.length,422,'duplicate');
 await checkPriority(c,cipher,m,s,d,d.lines,d.effectiveOn);
 const prior=await events(c,cipher,co,'work_settlement');
 requireOk(!prior.some((x:any)=>normalized(x.reference)===normalized(d.reference)),409,'duplicate');
 const work=await mapping(c,cipher,m,co,w.itemId);
 const liability=await resolve(c,co,'AED',work.data.payableId);
 const bills=await billRows(c,d);
 const settlementId=randomUUID(),documentNumber='WS-'+await number(c,s.tenant_id,'work-settlement');
 const links={settlementId,vehicleId:w.vehicleId,documentNumber,companyId:co,customerId:d.customerId,workInvoiceId:w.invoiceId,
  sourceReceiptId:d.receiptId,effectiveOn:d.effectiveOn,method:'Work Amount Settlement',newMoneyReceived:false};
 const lines=[];
 for(const entry of d.lines){
  const b=bills.find((x:any)=>x.id===entry.invoiceId);
  requireOk(b&&b.id!==w.invoiceId&&L.units(b.outstanding)>=L.units(entry.amount)&&!L.units(b.written_off)
   &&b.issued_on.toISOString().slice(0,10)<=d.effectiveOn,409,'allocationChanged');
  const target=await item(c,cipher,m,b.item_id,co);
  requireOk(target.data.receipt&&!target.data.refundable&&target.category!=='work_amount',422,'invalidTargetInvoice');
  const ar=await resolve(c,co,'AED',target.data.receivableId);
  requireOk(ar.kind==='asset'&&!ar.bank_account_id,422,'accountMappingRequired');
  const key=randomUUID(),n=await number(c,s.tenant_id,'receipt');
  const detail={...links,targetVehicleId:b.vehicle_id,originalReference:documentNumber,applicationReceiptId:key,targetInvoiceId:b.id,invoiceNumber:b.invoiceNumber,amount:entry.amount};
  // Internal credit only. No batch, custody movement, KPI or bank operation.
  await c.query(`insert into ab.finance_receipts(id,tenant_id,company_id,holder_id,amount,currency,kind,reference,
   created_by,item_id,customer_id,vehicle_id,receipt_number,received_on,payment_state,payload_cipher)
   values($1,$2,$3,$4,$5,'AED','credit',$6,$4,$7,$8,$9,$10,$11,'Cleared',$12)`,
   [key,s.tenant_id,co,s.user_id,entry.amount,'WA-'+d.receiptId+':'+n,b.item_id,d.customerId,b.vehicle_id,n,d.effectiveOn,cipher.seal(detail)]);
  const r=(await c.query('select * from ab.finance_receipts where id=$1',[key])).rows[0];
  requireOk(await allocateReceipt(c,s,r,cipher)===0n,409,'allocationChanged');
  // Source is a posted customer payable, not an excess receipt. The RV has
  // already been fully applied to its original invoice. Its locked balance
  // is reduced by these linked internal debits, never by customer credit.
  const journalId=await journal(c,cipher,s,co,d.effectiveOn,'AED','work-settlement:'+key,
   [line(liability,L.units(entry.amount)),line(ar,-L.units(entry.amount))],detail);
  lines.push({...detail,journalId});
 }
 const document={...links,reference:d.reference,amount:L.money(total),lines};
 await event(c,cipher,s,co,settlementId,'work_settlement',null,document);
 return document;
}
async function correct(c:any,cipher:any,m:any,s:any,d:z.infer<typeof cancel>){
 need(m,'settle',d.companyId);need(m,'journal_approve',d.companyId);need(m,'invoice_correct',d.companyId);
 const doc=(await events(c,cipher,d.companyId,'work_settlement')).find((x:any)=>x.settlementId===d.settlementId&&x.customerId===d.customerId);
 requireOk(doc&&doc.effectiveOn<=d.effectiveOn,409,'invalidTransition');
 await mapping(c,cipher,m,d.companyId,(await source(c,cipher,{...d,invoiceId:doc.workInvoiceId})).itemId);
 const rv=(await workReceipts(c,cipher,d)).find((r:any)=>r.id===doc.sourceReceiptId);
 requireOk(rv&&rv.state==='Cleared',409,'invalidTransition');
 await allowIncomingReturn(c,rv.batchId);
 for(const entry of doc.lines){
  const row=(await c.query('select item_id from ab.finance_receipts where company_id=$1 and customer_id=$2 and id=$3',[d.companyId,d.customerId,entry.applicationReceiptId])).rows[0];
  requireOk(row,404,'notFound');
  await item(c,cipher,m,row.item_id,d.companyId,true);
  await reverse(c,cipher,s,entry.journalId,d.effectiveOn,d.reason);
  await c.query(`insert into ab.finance_allocation_reversals(id,tenant_id,company_id,allocation_id,reason,created_by)
   select $1,tenant_id,company_id,id,$2,$3 from ab.vehicle_allocations where receipt_id=$4 and invoice_id=$5`,
   [randomUUID(),d.reason,s.user_id,entry.applicationReceiptId,entry.targetInvoiceId]);
  await c.query("update ab.finance_receipts set payment_state='Returned' where id=$1 and kind='credit'",[entry.applicationReceiptId]);
 }
 await event(c,cipher,s,d.companyId,doc.settlementId,'work_reversed',doc,d);
 return {id:doc.settlementId,reversed:true};
}

const taxKey='ledger:work-tax-v1';
export async function workTaxPolicy(c:any,cipher:any){
 const record=(await c.query('select value from ab.settings where key=$1',[taxKey])).rows[0];
 return record?cipher.open(record.value.cipher):{companyIds:[],revision:0};
}
// The owner approves one definition and its legal scope. Resolve the local
// chart again on issue. Existing invoices retain their original snapshot.
async function workTaxChart(c:any,cipher:any,co:string,workLiability:string,policy?:any){
 const d=policy||await workTaxPolicy(c,cipher);
 if(!d.companyIds.includes(co)||!d.definitionId||d.definitionId===workLiability)return null;
 const rows=(await c.query(`select ch.id from ab.finance_chart ch join ab.finance_accounts a on a.id=ch.definition_id
  where ch.company_id=$1 and ch.definition_id=$2 and ch.currency='AED' and ch.active and a.active
  and ch.kind='liability' and a.kind='liability' and ch.bank_account_id is null
  and not exists(select 1 from ab.settings where key='ledger-account-local:'||a.id::text)`,[co,d.definitionId])).rows;
 return rows.length===1?rows[0]:null;
}
export function registerWorkAmount(app:any,route:any,cipher:any,collect:any){
 const path='/api/ledger/work-amount';
 app.post(path+'/tax-policy',route(async(c:any,m:any,s:any,req:any)=>{
  requireOk(m.actor.roleId==='owner',403,'ownerOnly');
  const d=z.object({definitionId:id,companyIds:z.array(id).max(500),revision:z.number().int().nonnegative(),confirm:z.literal(true)}).strict().parse(req.body);
  requireOk(new Set(d.companyIds).size===d.companyIds.length,422,'duplicate');
  const old=await workTaxPolicy(c,cipher);
  requireOk(old.revision===d.revision,409,'revisionConflict');
  for(const co of d.companyIds){
   company(m,co);need(m,'configure',co);
   const key=await workItem(c,cipher,m,co);
   requireOk(key,409,'workMappingUnavailable');
   const work=await mapping(c,cipher,m,co,key);
   requireOk(await workTaxChart(c,cipher,co,work.data.payableId,d),422,'workTaxUnavailable');
  }
  const value={...d,revision:d.revision+1,approvedBy:s.user_id,approvedAt:new Date().toISOString()};
  await c.query('insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
    [s.tenant_id,taxKey,{cipher:cipher.seal(value)}]);
  for(const co of new Set<string>([...old.companyIds,...d.companyIds]))
   await event(c,cipher,s,co,d.definitionId,'work_tax_policy_approved',old,value);
  return {revision:value.revision};
 }));
 app.get(path,route(async(c:any,m:any,s:any,req:any)=>{
  const d=scope.parse(req.query),co=d.companyId;
  await access(c,m,d);
  const choices=await financialItemChoices(c,cipher,m,co);
  const allowed=new Set(choices.map((x:any)=>x.id));
  const bills=(await billRows(c,d)).filter((b:any)=>allowed.has(b.item_id));
  const ledger=await receivables(c,m,cipher,{companies:co,customerId:d.customerId,level:'customer'});
  const other=ledger.rows.filter((b:any)=>(!b.itemId||b.currency!=='AED')&&(!b.itemId||allowed.has(b.itemId))&&L.units(b.outstanding)>0n)
   .map((b:any)=>({id:b.id,vehicleId:b.vehicleId,number:b.invoiceNumber,nameAr:b.itemNameAr,nameEn:b.itemNameEn,currency:b.currency,
    status:b.status,dueOn:b.dueOn,outstanding:b.outstanding,readOnly:true}));
  const cases=(await events(c,cipher,co,'work_registered')).filter((w:any)=>w.customerId===d.customerId&&allowed.has(w.itemId));
  const refunds=await refundRows(c,cipher,m,co,undefined,d.customerId);
  const canPay=L.canOpen('vouchers',ledgerRights(m,co));
  const receipts=(await workReceipts(c,cipher,d)).filter((r:any)=>cases.some((w:any)=>w.invoiceId===r.invoiceId)).map((r:any)=>{
   const refund=refunds.find((x:any)=>x.id===r.id);
   return {...r,settled:refund?.settled||'0.000',available:refund?.available?refund.amount:'0.000',unpaid:refund?.status==='Paid'?'0.000':refund?.amount||'0.000',
    ...(canPay?{voucherId:refund?.voucherId,voucherNumber:refund?.voucherNumber,voucherState:refund?.status}:{})};
  });
  const reversed=await events(c,cipher,co,'work_reversed');
  const settlements=(await events(c,cipher,co,'work_settlement')).filter((x:any)=>x.customerId===d.customerId&&receipts.some((r:any)=>r.id===x.sourceReceiptId)&&x.lines.every((l:any)=>bills.some((b:any)=>b.id===l.targetInvoiceId))).map((x:any)=>{
   const r=receipts.find((r:any)=>r.id===x.sourceReceiptId);
   const voided=r?.state==='Returned'||reversed.some((v:any)=>v.settlementId===x.settlementId);
   const voucherId=voided?undefined:r?.voucherId;
   return {...x,voided,voucherId,lines:x.lines.map((line:any)=>({...line,voucherId}))};
  });
  const client=await customer(c,m,d.customerId,co);
  const transfers=ledgerRights(m,co)('collect')?(await c.query(`select o.id,o.integration_refs->>'vehicleReference' vehicle_id,o.reference,o.amount::text,o.bank_account_id,o.effective_on::text from ab.finance_operations o
    where company_id=$1 and integration_refs->>'clientReference'=$2 and status='Approved' and kind='receipt' and currency='AED'
    and cheque_id is null and not exists(select 1 from ab.finance_receipt_batches b where b.operation_id=o.id)`,[co,d.customerId])).rows
    .filter((r:any)=>m.bank.list().some((b:any)=>b.id===r.bank_account_id)):[];
  const eligible=new Set<string>();
  for(const key of new Set<string>(bills.filter((b:any)=>choices.some((x:any)=>x.id===b.item_id&&x.mappingReady&&x.receipt)).map((b:any)=>b.item_id))){
   const it=await item(c,cipher,m,key,co,true);
   if(it.active&&it.data.receipt&&!it.data.refundable&&it.category!=='work_amount')eligible.add(key);
  }
  const workItemId=ledgerRights(m,co)('invoice_create')?await workItem(c,cipher,m,co):null;
  const taxReady=!!(workItemId&&await workTaxChart(c,cipher,co,(await mapping(c,cipher,m,co,workItemId)).data.payableId));
  return {customerNumber:String(client.file_number),vehicles:await workVehicles(c,cipher,m,d.customerId),
   canCreatePayer:contractingRight(m,'create',co),canUpload:m.company.canManageFiles(co)&&m.company.canFiles(co),
   workItemId,taxReady,
   customerName:cipher.open(client.payload_cipher).fullName,cases,receipts,settlements,transfers,
   bills:other.concat(bills.map((b:any)=>({id:b.id,vehicleId:b.vehicle_id,number:b.invoiceNumber,eligible:eligible.has(b.item_id)&&!L.units(b.written_off),nameAr:b.name_ar,nameEn:b.name_en,itemId:b.item_id,
    amount:b.amount,outstanding:b.outstanding,status:b.status,issuedOn:b.issued_on.toISOString().slice(0,10),dueOn:b.dueOn})))};
 }));
 for(const [action,schema,fn] of [['invoice',create,register],['receipt',receive,receipt],['settlement',settle,settleFromReceipt],['reverse',cancel,correct]] as const){
  app.post(path+'/'+action,route(async(c:any,m:any,s:any,req:any)=>{
   const d=schema.parse(req.body);
   await access(c,m,d);
   await lock(c,s.tenant_id+':customer-collection:'+d.customerId);
   const keys='lines' in d?d.lines.map(x=>x.invoiceId):'invoiceId' in d&&d.invoiceId?[d.invoiceId]:[];
   for(const key of keys.sort())await lock(c,s.tenant_id+':invoice-allocation:'+key);
   return (fn as any)(c,cipher,m,s,d,collect);
  }));
 }
}
