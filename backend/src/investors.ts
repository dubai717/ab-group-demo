import {investorNumbers,investorLabels} from './investor-numbers.js';
import {custodyReady} from './investor-custody.js';
import {fundingDebt} from './investor-settlement.js';
import {groupInvestorAgreementsReady,approvedInvestorBank,registerInvestorRegistry,investorRegistryReady,investorSeries,investorRecycledPrincipal,investorReleasedForFunding,investorFixedRegistrationShare,registryFundingSnapshot,recordInvestorFundingVersion,investorCurrentVersionInfo,investorProfileData,investorCapitalMovements,investorRegisterTotals} from './investor-registry.js';
import {investorRating} from './investor-rating.js';
import {splitInvestorCollections} from './investment-policy.js';
import {createFinancialVoucher,chart,item,financialItemChoices,config,journal,line} from './ledger-domain.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {has,audit,assertRevision} from './data.js';
import {financeRight} from './finance.js';
import {V,vehicleInvoices} from './vehicle-domain.js';
const id=z.uuid(),text=z.string().trim().min(1).max(2000),money=z.string().regex(/^\d{1,15}(\.\d{1,3})?$/),positive=money.refine(v=>V.units(v)>0n);
export function investorManager(m:any,company:string,write=false){return has(m.actor,write?'create_investment':'view_investors')&&m.actor.roleId!=='investor'&&(m.actor.roleId==='owner'||m.actor.companyIds?.includes(company));}
const directCashSource=(requestId:string)=>'investor-direct-cash:'+requestId;

export async function directInvestorCashDetails(c:any,cipher:any,request:any,lock=false){
 if(request.finance_type!=='investor'||!(await c.query("select to_regclass('ab.investor_funding_requests') ok")).rows[0].ok)return null;
 const row=(await c.query(`select f.*,a.state agreement_state,a.currency,a.company_id agreement_company_id,a.investor_id,a.payload_cipher agreement_cipher,
  p.id profile_id,p.user_id,p.payload_cipher profile_cipher
  from ab.investor_funding_requests f join ab.investor_agreements a on a.id=f.agreement_id
  join ab.investor_profiles p on p.id=a.investor_id where f.request_id=$1`+(lock?' for update of f,a':''),[request.id])).rows[0];
 const terms=cipher.open(request.payload_cipher);
 if(!row||row.state!=='Accepted'||row.financing_state!=='Active'||row.agreement_state!=='Active'||
  row.company_id!==request.company_id||(!row.agreement_company_id&&!row.direct_cash)||row.currency!==terms.currency||V.units(row.amount)!==V.units(terms.expectedFunding))return null;
 const profile=await investorProfileData(c,cipher,{id:row.profile_id,user_id:row.user_id,payload_cipher:row.profile_cipher});
 if(profile.status&&profile.status!=='Active')return null;
 const agreementTerms=cipher.open(row.agreement_cipher);
 const groupScope=row.agreement_company_id===null;
 return {agreementId:row.agreement_id,fundingId:row.id,investorId:row.investor_id,nameAr:profile.nameAr,nameEn:profile.nameEn,groupScope,
  capitalChartId:groupScope?(agreementTerms.directCashAccounts?.[request.company_id]||agreementTerms.companyAccounting?.[request.company_id]?.capitalChartId):agreementTerms.accounting?.capitalChartId};

}

export async function postDirectInvestorCash(c:any,cipher:any,s:any,r:any,p:any,d:any){
 const investor=await directInvestorCashDetails(c,cipher,r,true);
 requireOk(investor,409,'investorFundingAcceptanceRequired');
 const capitalChartId=investor.capitalChartId||(investor.groupScope?d.capitalChartId:null);
 requireOk(capitalChartId&&(!d.capitalChartId||d.capitalChartId===capitalChartId),409,'investorAccountingMappingRequired');
 const {custodyAccountId}=await config(c,cipher,r.company_id);
 requireOk(custodyAccountId,422,'fundingPrincipalMappingRequired');
 const custody=await chart(c,r.company_id,p.currency,custodyAccountId,'asset');
 requireOk(!custody.bank_account_id,422,'fundingPrincipalMappingRequired');
 const capitalAccount=await chart(c,r.company_id,p.currency,capitalChartId,'liability');
 requireOk(!capitalAccount.bank_account_id,422,'investorCapitalAccountMismatch');
 if(investor.groupScope&&!investor.capitalChartId){
  const agreement=(await c.query('select payload_cipher from ab.investor_agreements where id=$1',[investor.agreementId])).rows[0];
  const terms=cipher.open(agreement.payload_cipher);
  await c.query('update ab.investor_agreements set payload_cipher=$2,revision=revision+1 where id=$1',
   [investor.agreementId,cipher.seal({...terms,directCashAccounts:{...terms.directCashAccounts,[r.company_id]:capitalAccount.id}})]);
 }
 const amount:bigint=V.units(p.expectedFunding);
 requireOk(amount>0n,422,'invalidAmount');
 const journalId=await journal(c,cipher,s,r.company_id,d.date,p.currency,directCashSource(r.id),
  [line(custody,amount),line(capitalAccount,-amount)],{
   reason:'Direct investor cash handover / تسليم نقدي مباشر من المستثمر',
   requestId:r.id,agreementId:investor.agreementId,fundingId:investor.fundingId,investorId:investor.investorId,
   receiverId:d.receiverId,documentVersionId:d.documentVersionId
  });
 return journalId;
}

export async function bindInvestorFundingAtHandover(c:any,cipher:any,m:any,s:any,request:any,terms:any,directCash:boolean){
 const existing=(await c.query("select id,agreement_id,direct_cash from ab.investor_funding_requests where request_id=$1 and state='Accepted' and financing_state='Active' for update",[request.id])).rows[0];
 if(existing){
  requireOk((!terms.investorAgreementId||terms.investorAgreementId===existing.agreement_id)&&existing.direct_cash===directCash,409,'investorAgreementScopeMismatch');
  return existing.id;
 }
 requireOk(m.actor.roleId==='owner'&&terms.investorAgreementId&&terms.investorAgreementVersionId,409,'approvedInvestorVersionRequired');
 const a=(await c.query(`select a.*,p.user_id from ab.investor_agreements a join ab.investor_profiles p on p.id=a.investor_id
  where a.id=$1 and a.company_id is null and a.state='Active' for update of a`,[terms.investorAgreementId])).rows[0];
 requireOk(a&&!a.user_id&&[a.investor_id,a.user_id].includes(terms.investorId)&&a.currency===terms.currency,409,'investorAgreementScopeMismatch');
 const snapshot=await registryFundingSnapshot(c,cipher,a,request,true);
 requireOk(snapshot?.agreementVersionId===terms.investorAgreementVersionId,409,'investorVersionChanged');
 if(!directCash){
  const funds=await capital(c,cipher,a.id);
  requireOk(funds.received+funds.recycled-funds.spent-funds.withdrawn>=V.units(terms.expectedFunding),409,'investorActualFundsRequired');
 }
 const key=randomUUID();
 await c.query(`insert into ab.investor_funding_requests
  (id,tenant_id,company_id,agreement_id,request_id,amount,terms_cipher,created_by,direct_cash)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[key,s.tenant_id,request.company_id,a.id,request.id,terms.expectedFunding,
  cipher.seal({...snapshot,agreementRevision:a.revision,requestId:request.id,amount:terms.expectedFunding}),s.user_id,directCash]);
 await recordInvestorFundingVersion(c,s,a,key,snapshot,cipher);
 return key;
}

export async function investorFundingGuard(c:any,cipher:any,request:any,disbursement?:any,preparingCashDraft=false,depositedInvestorCash=false){
 if(request.finance_type!=='investor'||!(await c.query("select to_regclass('ab.investor_funding_requests') ok")).rows[0].ok)return;
 const r=(await c.query('select f.*,a.state agreement_state,a.company_id agreement_company_id from ab.investor_funding_requests f join ab.investor_agreements a on a.id=f.agreement_id where f.request_id=$1 for update of f,a',[request.id])).rows[0];
 requireOk(r&&!r.direct_cash&&r.state==='Accepted'&&r.financing_state==='Active'&&r.agreement_state==='Active',409,'investorFundingAcceptanceRequired');
 const terms=cipher.open(request.payload_cipher),cashHandover=terms.serviceCycleVersion===1&&terms.reviewSchemaVersion===1&&disbursement?.method==='cash'&&disbursement.cashJournalId&&disbursement.cashFundId&&(depositedInvestorCash||disbursement.documentVersionId&&disbursement.cashConfirmed===true);requireOk(preparingCashDraft||cashHandover||disbursement?.method!=='cash'&&disbursement?.paymentOperationId,409,'investorPostedDisbursementRequired');
 if(!r.agreement_company_id&&!depositedInvestorCash){
  requireOk(!preparingCashDraft&&disbursement?.paymentOperationId,409,'investorPostedDisbursementRequired');
  const payment=(await c.query("select 1 from ab.finance_operations where id=$1 and company_id=$2 and status='Approved' and kind='payment' and integration_refs->>'investorAgreementId'=$3",[disbursement.paymentOperationId,request.company_id,r.agreement_id])).rows[0];
  requireOk(payment,409,'investorPostedDisbursementRequired');
 }
 const cash=await capital(c,cipher,r.agreement_id);requireOk(cash.received+cash.recycled-cash.spent-cash.withdrawn>=V.units(r.amount),409,'investorActualFundsRequired');
}
async function capital(c:any,cipher:any,agreement:string){
 const receipts=(await c.query("select o.amount::text,o.id,o.effective_on from ab.investor_capital_links l join ab.finance_operations o on o.id=l.operation_id where l.agreement_id=$1 and o.status='Approved' and o.kind='receipt'",[agreement])).rows;
 const funds=(await c.query("select f.amount::text,f.request_id,r.id funding_id,r.state,f.state funds_state,f.payload_cipher from ab.investor_funding_requests r join ab.vehicle_funds f on f.request_id=r.request_id where r.agreement_id=$1",[agreement])).rows;
 const directReceipts=funds.flatMap((fund:any)=>{
  const data=cipher.open(fund.payload_cipher);
  return data.directInvestorCash&&data.cashJournalId?[{id:data.cashJournalId,amount:fund.amount,effective_on:data.date,fundingId:fund.funding_id,direct:true}]:[];
 });
 receipts.push(...directReceipts);
 const cashRefunds=(await c.query("select to_regclass('ab.investor_cash_refunds') ok")).rows[0].ok
  ?(await c.query('select id,amount::text,returned_on::text as date,company_id from ab.investor_cash_refunds h where agreement_id=$1 and not exists(select 1 from ab.finance_journals j where j.id=h.journal_id and j.reversal_of is not null)',[agreement])).rows:[];
 if(await custodyReady(c)){
  const rows=await c.query(`select id,kind,amount::text,effective_on::text as day,payload_cipher
   from ab.investor_custody where agreement_id=$1 and kind in ('receipt','refund')`,[agreement]);
  for(const row of rows.rows){
   if(row.kind==='receipt')receipts.push({id:row.id,amount:row.amount,effective_on:row.day,cash_receipt:true});
   else cashRefunds.push({id:row.id,amount:row.amount,date:row.day,custody:true});
  }
 }
 const returned=cashRefunds.reduce((n:bigint,r:any)=>n+V.units(r.amount),0n);
 if((await c.query("select to_regclass('ab.investor_cash_receipts') ok")).rows[0].ok){
  const deposits=await c.query(`select r.id,r.amount::text,r.received_on::text effective_on,true cash_receipt
   from ab.investor_cash_receipts r where r.agreement_id=$1 and not exists(select 1 from ab.finance_journals j where j.reversal_of=r.journal_id and j.status='Posted')`,[agreement]);
  receipts.push(...deposits.rows);
 }
 const payouts=(await c.query("select p.*,v.status,v.amount::text,v.cheque_id,v.number,v.currency,ch.number cheque_number,ch.due_on cheque_due_on,ch.status cheque_status,v.issued_on from ab.investor_payouts p join ab.finance_vouchers v on v.id=p.voucher_id left join ab.finance_cheques ch on ch.id=v.cheque_id where p.agreement_id=$1",[agreement])).rows;
 const recycled=await investorRecycledPrincipal(c,agreement);return {receipts,funds,payouts,recycled,cashRefunds,returned:BigInt(returned),received:receipts.reduce((n:bigint,r:any)=>n+V.units(r.amount),0n),spent:funds.reduce((n:bigint,r:any)=>n+V.units(r.amount),0n),withdrawn:BigInt(returned)+payouts.filter((p:any)=>p.kind==='capital_refund'&&p.capital_source==='unused'&&p.status!=='Cancelled').reduce((n:bigint,r:any)=>n+V.units(r.amount),0n)};
}
async function bankedVehicleInvoices(c:any,vehicleId:string,cutoff:string|null){
 const rows=(await c.query(`select i.id,coalesce(sum(case
  when o.status='Approved' and o.kind='receipt' and ($2::date is null or o.effective_on<=$2) and (o.cheque_id is null or ch.status='Collected') then a.amount
  when r.kind='cash' and r.payment_state='Cleared' and banked.amount>=r.amount then a.amount
  else 0 end),0)::text paid
  from ab.vehicle_invoices i
  left join ab.vehicle_allocations a on a.invoice_id=i.id and a.tenant_id=i.tenant_id and a.company_id=i.company_id
   and not exists(select 1 from ab.finance_allocation_reversals rev where rev.allocation_id=a.id)
  left join ab.finance_receipts applied on applied.id=a.receipt_id and applied.company_id=i.company_id and applied.tenant_id=i.tenant_id
  -- An internal credit earns the contractual share only when its source RV is banked.
  left join ab.finance_receipts r on r.tenant_id=i.tenant_id and r.company_id=i.company_id and
   (case when applied.kind='credit' and applied.reference like 'WA-%' then
      applied.payment_state='Cleared' and ($2::date is null or applied.received_on<=$2)
      and applied.reference like 'WA-'||r.id::text||':%' and r.customer_id=i.customer_id and r.payment_state='Cleared'
      and r.kind<>'credit' and r.currency=i.currency
    else r.id=applied.id end)
  left join ab.finance_receipt_batches source on source.id=r.batch_id and source.company_id=i.company_id and applied.kind='credit'
  left join ab.finance_operations o on o.id=coalesce(a.operation_id,r.deposit_operation_id,source.operation_id) and o.company_id=i.company_id and o.tenant_id=i.tenant_id and o.currency=i.currency
  left join ab.finance_cheques ch on ch.id=o.cheque_id and ch.tenant_id=i.tenant_id
  left join lateral (
   select sum(-m.amount) amount from ab.finance_custody_moves m
   join ab.finance_deposits d on d.tenant_id=m.tenant_id and d.company_id=m.company_id
    and m.source_key='deposit:'||d.id||':out:'||r.id and d.status='Confirmed'
   join ab.finance_operations b on b.id=d.operation_id and b.tenant_id=d.tenant_id
    and b.company_id=d.company_id and b.status='Approved' and b.kind='receipt'
    and ($2::date is null or b.effective_on<=$2)
   where m.receipt_id=r.id and m.tenant_id=r.tenant_id and m.company_id=r.company_id and m.amount<0
  ) banked on true
  where i.vehicle_id=$1 group by i.id`,[vehicleId,cutoff])).rows;
 return new Map<string,string>(rows.map((row:any)=>[row.id,row.paid]));
}
export async function investorStatement(c:any,cipher:any,a:any,cutoff:string|null=null){
 const cash=await capital(c,cipher,a.id),requests=(await c.query('select * from ab.investor_funding_requests where agreement_id=$1 order by created_at',[a.id])).rows,financings=[];let installmentsCollected=0n,principalCollected=0n,returnsEarned=0n,principalDue=0n,returnsDue=0n,policyIncomplete=false;
 const today=cutoff||new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'});
 for(const f of requests){const terms=cipher.open(f.terms_cipher),v=(await c.query('select id,file_number,company_id,payload_cipher from ab.vehicles where request_id=$1',[f.request_id])).rows[0],bills=v?await vehicleInvoices(c,v.id):[];let collected=0n,scheduled=0n,feeShare=0n,overdue=0n;
  const group=!a.company_id;
  const banked=group&&v?await bankedVehicleInvoices(c,v.id,cutoff):null;
  const eligibleBills=banked?bills.map((i:any)=>({...i,paid:banked.get(i.id)||'0'})):bills;
  for(const i of eligibleBills){const paid=V.units(i.paid);if(i.kind==='finance'){collected+=paid;scheduled+=V.units(i.amount);}else if(['service','admin'].includes(i.kind)&&terms.registrationShareAmount===undefined){let base=paid;if(terms.feeBasis==='collected_net_tax'){const j=(await c.query('select payload_cipher from ab.finance_journals where source_key=$1',['invoice:'+i.id])).rows[0];if(!j&&paid>0n){policyIncomplete=true;continue;}if(j){const tax=V.units(cipher.open(j.payload_cipher).taxAmount||'0');base=V.units(i.amount)>0n?paid*(V.units(i.amount)-tax)/V.units(i.amount):0n;}}feeShare+=base*BigInt(i.kind==='service'?terms.serviceBps:terms.registrationBps)/10000n;}if(i.dueOn<today)overdue+=V.units(i.legalOutstanding);}
  const fixed=await investorFixedRegistrationShare(c,f,terms,eligibleBills);if(fixed){feeShare=fixed.share;if(fixed.sourcePending&&(!group||V.units(terms.registrationShareAmount)>0n))policyIncomplete=true;}
  const split=splitInvestorCollections({funded:V.units(f.amount),scheduledInstallments:scheduled,collectedInstallments:collected,method:terms.principalRecoveryMethod||(group?'principal_first':undefined),yieldBps:terms.yieldBps??(group?0:undefined)});if(!split.available&&collected>0n)policyIncomplete=true;
  installmentsCollected+=collected;principalCollected+=split.principal;returnsEarned+=feeShare+split.returns;
  if(group?(!terms.capitalReturnFrom||terms.capitalReturnFrom<=today):terms.capitalReturnFrom&&terms.capitalReturnFrom<=today)principalDue+=split.principal;
  const returnsDueForVehicle=(group?(!terms.returnsDueFrom||terms.returnsDueFrom<=today):terms.returnsDueFrom&&terms.returnsDueFrom<=today)?feeShare+split.returns:0n;
  returnsDue+=returnsDueForVehicle;
  const returnsReservedForVehicle=cash.payouts.filter((p:any)=>p.kind==='returns_payout'&&p.status!=='Cancelled'&&p.funding_request_id===f.id).reduce((n:bigint,p:any)=>n+V.units(p.amount),0n);
  const principalReserved=cash.payouts.filter((p:any)=>p.kind==='capital_refund'&&p.capital_source==='collected_principal'&&p.status!=='Cancelled'&&p.funding_request_id===f.id).reduce((n:bigint,p:any)=>n+V.units(p.amount),0n);const capitalAvailable=((group?(!terms.capitalReturnFrom||terms.capitalReturnFrom<=today):terms.capitalReturnFrom&&terms.capitalReturnFrom<=today)?split.principal:0n)-principalReserved-await investorReleasedForFunding(c,f.id);const vehicle=v?cipher.open(v.payload_cipher):null;
  const spent=cash.funds.filter((entry:any)=>entry.request_id===f.request_id).reduce((sum:bigint,entry:any)=>sum+V.units(entry.amount),0n);
  const remaining=bills.reduce((sum:bigint,bill:any)=>sum+V.units(bill.legalOutstanding),0n);
  financings.push({id:f.id,requestId:f.request_id,state:f.financing_state!=='Active'?f.financing_state:cash.funds.some((x:any)=>x.request_id===f.request_id)?f.financing_state:f.state,fundingState:cash.funds.some((x:any)=>x.request_id===f.request_id)?'Funded':f.state,amount:V.money(V.units(f.amount)),vehicle:v?{id:v.id,number:String(v.file_number),type:vehicle.vehicleType,plate:vehicle.plate||'',companyId:v.company_id}:null,actualSpent:V.money(spent),plateCollections:fixed?.plateCollections??null,plateInvoiceId:fixed?.invoiceId??null,customerRemaining:V.money(remaining),collected:V.money(collected),capitalCollected:V.money(split.principal),capitalAvailable:V.money(capitalAvailable),...(group?{returnsAvailable:V.money(returnsDueForVehicle-returnsReservedForVehicle)}:{}),feeShare:V.money(feeShare),yieldShare:V.money(split.returns),overdue:V.money(overdue),installments:bills.map((i:any)=>({id:i.id,number:i.invoiceNumber,kind:i.kind,dueOn:i.dueOn,amount:i.amount,paid:i.paid,outstanding:i.legalOutstanding})),termsSnapshot:{investorId:a.investor_id,companyId:a.company_id,companyLicenseId:terms.companyLicenseId||null,companyLicenseNumber:terms.companyLicenseNumber||'',contractScope:terms.contractScope||null,agreementRevision:terms.agreementRevision||null,legacySnapshot:!terms.agreementVersionId,agreementNumber:terms.agreementNumber||null,agreementVersionId:terms.agreementVersionId||null,agreementVersion:terms.agreementVersion||null,agreementEffectiveOn:terms.agreementEffectiveOn||null,registrationBaseFee:terms.registrationBaseFee??null,registrationShareAmount:terms.registrationShareAmount??null,registrationBps:terms.registrationBps,serviceBps:terms.serviceBps,feeBasis:terms.feeBasis,principalRecoveryMethod:terms.principalRecoveryMethod||null,yieldBps:terms.yieldBps??null,capitalReturnFrom:terms.capitalReturnFrom||null,returnsDueFrom:terms.returnsDueFrom||null},createdAt:f.created_at});
 }
 const terms=cipher.open(a.payload_cipher),versioned=!!await investorSeries(c,a.id),capitalPayouts=cash.payouts.filter((p:any)=>p.kind==='capital_refund'&&p.status!=='Cancelled'),returnsPayouts=cash.payouts.filter((p:any)=>p.kind==='returns_payout'&&p.status!=='Cancelled'),sum=(rows:any[])=>rows.reduce((n:bigint,r:any)=>n+V.units(r.amount),0n),capitalReserved=cash.returned+sum(capitalPayouts),capitalPaid=cash.returned+sum(capitalPayouts.filter((p:any)=>p.status==='Paid')),returnsReserved=sum(returnsPayouts),returnsPaid=sum(returnsPayouts.filter((p:any)=>p.status==='Paid'));
 const unusedRefunds=cash.returned+capitalPayouts.filter((p:any)=>p.capital_source==='unused').reduce((n:bigint,p:any)=>n+V.units(p.amount),0n),pendingFunding=requests.filter((r:any)=>!r.direct_cash&&(r.state==='Accepted'||versioned&&r.state==='Requested')&&r.financing_state!=='Terminated'&&!cash.funds.some((x:any)=>x.request_id===r.request_id)).reduce((n:bigint,r:any)=>n+V.units(r.amount),0n),unspent=BigInt(cash.received)+cash.recycled-BigInt(cash.spent)-unusedRefunds,unusedDue=terms.capitalReturnFrom&&terms.capitalReturnFrom<=today?unspent-pendingFunding:0n;
 return {cashRefunds:cash.cashRefunds,capital:{...(versioned?{recycled:V.money(cash.recycled)}:{}),pledged:V.money(V.units(terms.pledged)),received:V.money(cash.received),financed:V.money(cash.spent),recoveredFromInstallments:V.money(principalCollected),refunded:V.money(capitalPaid),refundReserved:V.money(capitalReserved-capitalPaid),remainingPrincipal:V.money(cash.received-capitalPaid),unused:V.money(unspent),reservedForFunding:V.money(pendingFunding),unusedAfterReservations:V.money(unspent-pendingFunding),eligibleUnusedRefund:V.money(unusedDue>0n?unusedDue:0n),eligibleRefund:V.money((unusedDue>0n?unusedDue:0n)+financings.reduce((n:bigint,r:any)=>n+V.units(r.capitalAvailable),0n)),currency:a.currency},entitlement:{collected:V.money(installmentsCollected),feeShare:V.money(returnsEarned),paid:V.money(returnsPaid),reserved:V.money(returnsReserved-returnsPaid),available:V.money(returnsDue-returnsReserved),accrued:V.money(returnsEarned),reinvestment:false},financings,payouts:cash.payouts.map((p:any)=>({id:p.id,kind:p.kind,voucherId:p.voucher_id,status:p.status,number:String(p.number),amount:p.amount,currency:p.currency,issuedOn:p.issued_on||null,chequeId:p.cheque_id,chequeNumber:p.cheque_number||null,chequeDate:p.cheque_due_on||null,chequeStatus:p.cheque_status||null,sourceCapitalOperationId:p.source_capital_operation_id||null,capitalSource:p.capital_source||null,fundingRequestId:p.funding_request_id||null})),receipts:cash.receipts.map((r:any)=>({...(r.cash_receipt?{cashReceiptId:r.id}:{operationId:r.id}),amount:r.amount,date:r.effective_on,...(r.direct?{direct:true,fundingId:r.fundingId}:{})})),policyIncomplete,risk:{arrearsAreBadDebt:false,automaticWriteoff:false},accountingConfigured:!!terms.accounting};
}

export function registerInvestors(app:any,call:any,cipher:any){
 const route=(fn:any)=>call(async(c:any,m:any,s:any,req:any)=>{requireOk((await c.query("select to_regclass('ab.investor_profiles') ok")).rows[0].ok,503,'investorMigrationPending');if(req.method!=='GET')requireOk(req.headers['idempotency-key'],422,'idempotencyRequired');return fn(c,m,s,req);});
 registerInvestorRegistry(app,call,cipher,{statement:investorStatement,event,manager:investorManager});
 async function agreement(c:any,m:any,key:string,write=false){const r=(await c.query('select a.*,p.user_id from ab.investor_agreements a join ab.investor_profiles p on p.id=a.investor_id where a.id=$1'+(write?' for update of a':''),[id.parse(key)])).rows[0];requireOk(r,404,'notFound');requireOk(write?investorManager(m,r.company_id,true):r.user_id===m.actor.id||investorManager(m,r.company_id));return r;}
 async function event(c:any,s:any,investor:string,agreement:string|null,kind:string,data:any){await c.query('insert into ab.investor_events(id,tenant_id,investor_id,agreement_id,kind,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),s.tenant_id,investor,agreement,kind,cipher.seal(data),s.user_id]);await audit(c,s.tenant_id,s.user_id,'investor:'+kind,'investor',investor,Object.keys(data));}
 app.get('/api/investors/capabilities',call(async(c:any,m:any)=>({available:!!(await c.query("select to_regclass('ab.investor_profiles') ok")).rows[0].ok,ownPortal:m.actor.roleId==='investor',evidenceAvailable:!!(await c.query("select to_regclass('ab.investor_evidence_links')ok")).rows[0].ok,companies:m.state.companies.filter((co:any)=>investorManager(m,co.id)).map((co:any)=>({id:co.id,name:co.englishName,nameAr:co.arabicName,nameEn:co.englishName,licenseId:co.licenseId||null,licenseNumber:co.tradeLicenseNumber||'',canManage:investorManager(m,co.id,true)})),automaticReinvestment:false,ratings:'configurationRequired',versionedRegistryAvailable:await investorRegistryReady(c)})));
 app.get('/api/investors/profiles',route(async(c:any,m:any)=>{const rows=(await c.query('select * from ab.investor_profiles order by created_at')).rows;return {rows:rows.map((r:any)=>({r,p:cipher.open(r.payload_cipher)})).filter(({r,p}:any)=>r.user_id===m.actor.id||investorManager(m,p.companyId)).map(({r,p}:any)=>({id:r.id,userId:r.user_id,nameAr:p.nameAr,nameEn:p.nameEn,companyId:p.companyId}))};}));
 app.post('/api/investors/profiles',route(async(c:any,m:any,s:any,req:any)=>{requireOk(!await investorRegistryReady(c),409,'versionedInvestorRouteRequired');const d=z.object({userId:id,nameAr:text,nameEn:text,phone:z.string().max(40).default(''),email:z.union([z.email(),z.literal('')]).default(''),companyId:id,notes:z.string().max(2000).default('')}).strict().parse(req.body);requireOk(investorManager(m,d.companyId,true));const u=m.state.users.find((u:any)=>u.id===d.userId&&u.roleId==='investor'&&u.status==='Active');requireOk(u&&(u.companyIds||[]).includes(d.companyId),422,'existingInvestorLoginRequired');requireOk(!(await c.query('select 1 from ab.investor_profiles where user_id=$1',[u.id])).rowCount,409,'investorExists');const key=randomUUID();await c.query('insert into ab.investor_profiles(id,tenant_id,user_id,payload_cipher,created_by)values($1,$2,$3,$4,$5)',[key,s.tenant_id,u.id,cipher.seal(d),s.user_id]);await investorNumbers(c,cipher,s.tenant_id,true);await event(c,s,key,null,'profile_created',{userId:u.id,companyId:d.companyId});return {id:key,saved:true,authenticationReused:true};}));
 app.post('/api/investors/agreements',route(async(c:any,m:any,s:any,req:any)=>{requireOk(!await investorRegistryReady(c),409,'versionedInvestorRouteRequired');const d=z.object({companyId:id,investorId:id,mode:z.enum(['prefunded','committed']),currency:z.string().regex(/^[A-Z]{3}$/),pledged:money,registrationBps:z.number().int().min(0).max(10000),serviceBps:z.number().int().min(0).max(10000),feeBasis:z.enum(['collected_gross','collected_net_tax']),principalRecoveryMethod:z.enum(['principal_first','pro_rata']).optional(),yieldBps:z.number().int().min(0).max(10000).optional(),capitalReturnFrom:z.iso.date().optional(),returnsDueFrom:z.iso.date().optional(),legalBasis:text,documentVersionId:id}).strict().parse(req.body);requireOk(investorManager(m,d.companyId,true));const p=(await c.query('select p.*,u.status from ab.investor_profiles p join ab.users u on u.id=p.user_id where p.id=$1',[d.investorId])).rows[0];requireOk(p?.status==='Active',422,'invalidInvestor');requireOk(m.state.users.find((u:any)=>u.id===p.user_id)?.companyIds?.includes(d.companyId),422,'invalidInvestorCompany');const proof=(await c.query('select d.company_id,v.scan_status from ab.document_versions v join ab.documents d on d.id=v.document_id where v.id=$1',[d.documentVersionId])).rows[0];requireOk(proof?.company_id===d.companyId&&proof.scan_status==='clean',422,'signedAgreementRequired');const key=randomUUID();await c.query('insert into ab.investor_agreements(id,tenant_id,company_id,investor_id,mode,currency,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)',[key,s.tenant_id,d.companyId,d.investorId,d.mode,d.currency,cipher.seal(d),s.user_id]);await event(c,s,p.id,key,'agreement_created',d);return {id:key,saved:true};}));
 app.post('/api/investors/agreements/:id/terms',route(async(c:any,m:any,s:any,req:any)=>{requireOk(!await investorRegistryReady(c),409,'newInvestorVersionRequired');const a=await agreement(c,m,req.params.id,true),d=z.object({pledged:money,registrationBps:z.number().int().min(0).max(10000),serviceBps:z.number().int().min(0).max(10000),principalRecoveryMethod:z.enum(['principal_first','pro_rata']).optional(),yieldBps:z.number().int().min(0).max(10000).optional(),capitalReturnFrom:z.iso.date().optional(),returnsDueFrom:z.iso.date().optional(),legalBasis:text,revision:z.number().int().positive()}).strict().parse(req.body);assertRevision(a.revision,d.revision);requireOk(a.state==='Active',409,'investmentInactive');const prior=cipher.open(a.payload_cipher),next={...prior,...d};delete next.revision;await c.query('update ab.investor_agreements set payload_cipher=$2,revision=revision+1 where id=$1',[a.id,cipher.seal(next)]);await event(c,s,a.investor_id,a.id,'terms_updated',{before:prior,after:next,priorFundingUnchanged:true});return {saved:true,existingSnapshotsUnchanged:true};}));
 app.post('/api/investors/agreements/:id/state',route(async(c:any,m:any,s:any,req:any)=>{const a=await agreement(c,m,req.params.id,true),d=z.object({state:z.enum(['Active','Inactive','Terminated']),reason:text,revision:z.number().int().positive()}).strict().parse(req.body);assertRevision(a.revision,d.revision);requireOk(a.state!=='Terminated'&&a.state!==d.state,409,'investmentTerminal');await c.query('update ab.investor_agreements set state=$2,revision=revision+1 where id=$1',[a.id,d.state]);await event(c,s,a.investor_id,a.id,'state_changed',{before:a.state,...d});return {saved:true,collectionsPreserved:true};}));
 app.post('/api/investors/agreements/:id/capital',route(async(c:any,m:any,s:any,req:any)=>{const a=await agreement(c,m,req.params.id,true),d=z.object({operationId:id}).strict().parse(req.body);const o=(await c.query('select o.*,ch.kind counterpart_kind from ab.finance_operations o join ab.finance_chart ch on ch.id=o.counterpart_id where o.id=$1 for update of o',[d.operationId])).rows[0];requireOk(o&&financeRight(m,'finance_approve',o.company_id),403,'denied');
 if(a.company_id){
  const config=cipher.open(a.payload_cipher).accounting;
  requireOk(config,409,'investorAccountingMappingRequired');
  requireOk(o.counterpart_id===config.capitalChartId,422,'investorCapitalAccountMismatch');
 }else requireOk(m.actor.roleId==='owner'&&o.counterpart_kind==='liability',403,'denied');
 requireOk(o?.status==='Approved'&&o.kind==='receipt'&&(!a.company_id||o.company_id===a.company_id)&&o.currency===a.currency&&o.integration_refs?.investorAgreementId===a.id&&['liability','equity'].includes(o.counterpart_kind),422,'actualInvestorReceiptRequired');if(o.integration_refs.investorFundingRequestId)requireOk((await c.query('select 1 from ab.investor_funding_requests where id=$1 and agreement_id=$2',[id.parse(o.integration_refs.investorFundingRequestId),a.id])).rowCount,422,'investorFundingReferenceMismatch');requireOk(!o.cheque_id||(await c.query("select 1 from ab.finance_cheques where id=$1 and status='Collected'",[o.cheque_id])).rowCount,409,'chequeNotCollected');await c.query('insert into ab.investor_capital_links(id,tenant_id,agreement_id,operation_id,created_by)values($1,$2,$3,$4,$5)',[randomUUID(),s.tenant_id,a.id,o.id,s.user_id]);await event(c,s,a.investor_id,a.id,'capital_received',{operationId:o.id,amount:String(o.amount),currency:o.currency});return {saved:true,cashVerified:true};}));
 app.post('/api/investors/agreements/:id/funding-requests',route(async(c:any,m:any,s:any,req:any)=>{const a=await agreement(c,m,req.params.id,true),d=z.object({requestId:id,directCash:z.boolean().optional(),confirm:z.boolean().optional(),requiredBy:z.iso.datetime({offset:true}).optional()}).strict().parse(req.body);requireOk(a.state==='Active',409,'investmentInactive');const r=(await c.query('select * from ab.vehicle_requests where id=$1 for update',[d.requestId])).rows[0],versionTerms=await registryFundingSnapshot(c,cipher,a,r,!!d.confirm),terms=versionTerms||cipher.open(a.payload_cipher),p=r?cipher.open(r.payload_cipher):null;requireOk(r&&(!a.company_id||r.company_id===a.company_id)&&r.finance_type==='investor'&&(p.investorId===a.user_id||p.investorId===a.investor_id)&&p.currency===a.currency&&(!p.investorAgreementId||p.investorAgreementId===a.id)&&['Requested','Approved'].includes(r.funding_state),422,'investorFinancingRequestRequired');const approved=r.funding_state==='Approved';
 if(approved){
  requireOk(m.actor.roleId==='owner'&&d.confirm===true,403,'ownerOnly');
  requireOk(p.workflowVersion===3&&p.serviceCycleVersion===1&&p.reviewSchemaVersion===1&&!p.legacyImported,422,'investorFinancingRequestRequired');
  requireOk(!(await c.query('select 1 from ab.vehicle_funds where request_id=$1',[r.id])).rowCount,409,'alreadyDisbursed');
  requireOk(!(await c.query("select 1 from ab.finance_journals where company_id=$1 and source_key=$2 and status='Draft'",[r.company_id,'vehicle-cash-draft:'+r.id])).rowCount,409,'cashDraftPending');
 }
 const groupDirect=d.directCash===true;
 if(groupDirect)requireOk(!a.company_id&&approved&&versionTerms&&m.actor.roleId==='owner'&&d.confirm===true,422,'investorFinancingRequestRequired');
 const directCommitment=approved&&a.mode==='committed'&&a.company_id!==null;
 const value=V.units(p.expectedFunding),reserved=(await c.query("select coalesce(sum(amount),0)::text amount from ab.investor_funding_requests where agreement_id=$1 and financing_state<>'Terminated' and state in('Requested','Accepted','Funded')",[a.id])).rows[0].amount;const funds=await capital(c,cipher,a.id);if(versionTerms&&!directCommitment&&!groupDirect){requireOk(m.actor.roleId==='owner',403,'ownerOnly');const available=await investorStatement(c,cipher,a);requireOk(value<=V.units(available.capital.unusedAfterReservations),409,'investorActualFundsRequired');}requireOk(value>0n&&(groupDirect|| (versionTerms&&!directCommitment?true:a.mode==='prefunded'?value+V.units(reserved)<=funds.received-funds.withdrawn:value+V.units(reserved)<=V.units(terms.pledged))),409,'investorFundingLimit');const key=randomUUID();const groupSchema=await groupInvestorAgreementsReady(c);await c.query('insert into ab.investor_funding_requests(id,tenant_id,company_id,agreement_id,request_id,amount,terms_cipher,created_by'+(groupSchema?',direct_cash':'')+')values($1,$2,$3,$4,$5,$6,$7,$8'+(groupSchema?',$9':'')+')',[key,s.tenant_id,r.company_id,a.id,r.id,p.expectedFunding,cipher.seal({...terms,agreementRevision:a.revision,requestId:r.id,amount:p.expectedFunding,requiredBy:d.requiredBy||null}),s.user_id,...(groupSchema?[groupDirect]:[])]);await recordInvestorFundingVersion(c,s,a,key,terms,cipher);if(a.user_id)await c.query("insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)values($1,$2,$3,$4,'investor:funding_request',$5,$6)on conflict do nothing",[randomUUID(),s.tenant_id,r.company_id,a.user_id,'investor:request:'+key,key]);await event(c,s,a.investor_id,a.id,'funding_requested',{fundingId:key,requestId:r.id,amount:p.expectedFunding});return {id:key,saved:true,accepted:!!versionTerms&&!a.user_id};}));
 app.post('/api/investors/funding-requests/:id/respond',route(async(c:any,m:any,s:any,req:any)=>{const d=z.object({accept:z.boolean(),reason:text,documentVersionId:id.optional()}).strict().parse(req.body),f=(await c.query('select * from ab.investor_funding_requests where id=$1 for update',[id.parse(req.params.id)])).rows[0];requireOk(f,404,'notFound');const a=await agreement(c,m,f.agreement_id);requireOk(a.user_id===m.actor.id,403,'investorResponseRequired');requireOk(a.state==='Active'&&f.financing_state==='Active'&&f.state==='Requested',409,'fundingResponseAlreadyRecorded');if(d.documentVersionId){const v=(await c.query('select d.user_id,v.scan_status from ab.documents d join ab.document_versions v on v.document_id=d.id where v.id=$1',[d.documentVersionId])).rows[0];requireOk(v?.user_id===m.actor.id&&v.scan_status==='clean',422,'invalidInvestorEvidence');}await c.query('update ab.investor_funding_requests set state=$2,response_cipher=$3 where id=$1',[f.id,d.accept?'Accepted':'Declined',cipher.seal(d)]);await event(c,s,a.investor_id,a.id,'funding_response',{fundingId:f.id,accept:d.accept,reason:d.reason,evidenceRecorded:!!d.documentVersionId,cashIncreased:false});return {saved:true,cashIncreased:false};}));
 app.get('/api/investors',route(async(c:any,m:any)=>{const agreements=(await c.query('select a.*,p.user_id,p.payload_cipher profile_cipher from ab.investor_agreements a join ab.investor_profiles p on p.id=a.investor_id order by a.created_at')).rows;const rows=[];for(const a of agreements)if(a.user_id===m.actor.id||investorManager(m,a.company_id)){const p=cipher.open(a.profile_cipher);rows.push({id:a.id,investorId:a.investor_id,nameAr:p.nameAr,nameEn:p.nameEn,companyId:a.company_id,mode:a.mode,state:a.state,currency:a.currency,revision:a.revision,financialTotals:investorRegisterTotals([await investorStatement(c,cipher,a)]),canManage:investorManager(m,a.company_id,true)});}return {rows};}));
 app.get('/api/investors/agreements/:id',route(async(c:any,m:any,_s:any,req:any)=>{const a=await agreement(c,m,req.params.id),data=await investorStatement(c,cipher,a);const terms=cipher.open(a.payload_cipher);return {capitalMovements:await investorCapitalMovements(c,a,data,m.actor.roleId==='owner'?cipher:undefined),currentVersion:await investorCurrentVersionInfo(c,cipher,a.id),investorId:a.investor_id,versioned:!!await investorSeries(c,a.id),id:a.id,state:a.state,mode:a.mode,revision:a.revision,currency:a.currency,...data,terms:{pledged:terms.pledged,registrationBps:terms.registrationBps,serviceBps:terms.serviceBps,feeBasis:terms.feeBasis,principalRecoveryMethod:terms.principalRecoveryMethod||null,yieldBps:terms.yieldBps??null,capitalReturnFrom:terms.capitalReturnFrom||null,returnsDueFrom:terms.returnsDueFrom||null,legalBasis:terms.legalBasis},managementOnly:investorManager(m,a.company_id),canManage:investorManager(m,a.company_id,true),companyId:a.company_id,...(investorManager(m,a.company_id)?{rating:await investorRating(c,cipher,a)}:{})};}));
 app.post('/api/investors/agreements/:id/accounting',route(async(c:any,m:any,s:any,req:any)=>{const a=await agreement(c,m,req.params.id,true);const d=z.object({companyId:id.optional(),capitalChartId:id,returnsChartId:id,returnsCounterpartChartId:id,capitalItemId:id,returnsItemId:id,accountingBasis:text,revision:z.number().int().positive()}).strict().parse(req.body);assertRevision(a.revision,d.revision);const before=cipher.open(a.payload_cipher),companyId=a.company_id||d.companyId;
 requireOk(companyId&&(!a.company_id||!d.companyId||d.companyId===a.company_id)&&financeRight(m,'ledger_configure',companyId),403,'denied');
 requireOk(!(!a.company_id&&before.directCashAccounts?.[companyId]&&before.directCashAccounts[companyId]!==d.capitalChartId),422,'investorAccountingMappingRequired');
 requireOk(!(a.company_id?before.accounting:before.companyAccounting?.[companyId]),409,'investorAccountingAlreadyConfigured');requireOk(d.capitalChartId!==d.returnsChartId,422,'separateInvestorLiabilitiesRequired');await chart(c,companyId,a.currency,d.capitalChartId,'liability');await chart(c,companyId,a.currency,d.returnsChartId,'liability');const counter=await chart(c,companyId,a.currency,d.returnsCounterpartChartId);requireOk(['expense','equity','income'].includes(counter.kind),422,'invalidInvestorReturnsCounterpart');for(const key of [d.capitalItemId,d.returnsItemId])requireOk((await item(c,cipher,m,key,companyId)).data.payment,422,'paymentItemRequired');const all=(await c.query('select investor_id,payload_cipher from ab.investor_agreements where (company_id=$1 or company_id is null) and id<>$2',[companyId,a.id])).rows;requireOk(!all.some((r:any)=>{const data=cipher.open(r.payload_cipher),x=data.accounting||data.companyAccounting?.[companyId];return r.investor_id!==a.investor_id&&[x?.capitalChartId,x?.returnsChartId,data.directCashAccounts?.[companyId]].some(k=>k&&[d.capitalChartId,d.returnsChartId].includes(k));}),409,'investorLiabilityAccountAlreadyAssigned');await c.query('update ab.investor_agreements set payload_cipher=$2,revision=revision+1 where id=$1',[a.id,cipher.seal({...before,...(a.company_id?{accounting:d}:{companyAccounting:{...before.companyAccounting,[companyId]:d}})})]);await event(c,s,a.investor_id,a.id,'accounting_configured',{accounting:d,separateCapitalAndReturns:true});return {saved:true};}));
 const payoutSchema=z.object({kind:z.enum(['capital_refund','returns_payout']),amount:positive,issuedOn:z.iso.date(),sourceCapitalOperationId:id.optional(),capitalSource:z.enum(['unused','collected_principal']).optional(),fundingRequestId:id.optional(),reason:text}).strict();
 async function prepareInvestorPayout(c:any,m:any,s:any,a:any,d:z.infer<typeof payoutSchema>,cutoff:string|null=null,month:string|null=null){
 const terms=cipher.open(a.payload_cipher);if(await investorSeries(c,a.id))requireOk(d.issuedOn===new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'}),422,'currentDateRequired');requireOk(d.issuedOn<=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'}),422,'futurePayoutNotAllowed');const view=await investorStatement(c,cipher,a,cutoff),group=!a.company_id;
 const financing=view.financings.find((f:any)=>f.id===d.fundingRequestId);
 const companyId=a.company_id||financing?.vehicle?.companyId;
 const cfg=group?terms.companyAccounting?.[companyId]:terms.accounting;
 requireOk(cfg,409,'investorAccountingMappingRequired');
 if(group){
  requireOk(financing?.vehicle&&companyId&&V.units(financing.actualSpent)>0n&&!d.sourceCapitalOperationId&&!d.capitalSource,422,'investorFinancingRequestRequired');
  const available=d.kind==='capital_refund'?financing.capitalAvailable:financing.returnsAvailable;
  requireOk(V.units(d.amount)<=V.units(available),409,'investorInsufficientEligibleBalance');
 }
 const available=d.kind==='capital_refund'?view.capital.eligibleRefund:view.entitlement.available;requireOk(d.kind!=='returns_payout'||!view.policyIncomplete,409,'investorContractPolicyRequired');requireOk(V.units(d.amount)<=V.units(available),409,'investorInsufficientEligibleBalance');if(!group&&d.kind==='capital_refund'){requireOk(d.sourceCapitalOperationId&&d.capitalSource,422,'originalCapitalReceiptRequired');if(d.capitalSource==='unused'){requireOk(!d.fundingRequestId&&V.units(d.amount)<=V.units(view.capital.eligibleUnusedRefund),409,'unusedCapitalInsufficient');}else{const funding=view.financings.find((f:any)=>f.id===d.fundingRequestId);requireOk(funding&&V.units(d.amount)<=V.units(funding.capitalAvailable),409,'collectedPrincipalInsufficient');}const source=(await c.query('select o.amount::text,o.effective_on from ab.investor_capital_links l join ab.finance_operations o on o.id=l.operation_id where l.agreement_id=$1 and l.operation_id=$2',[a.id,d.sourceCapitalOperationId])).rows[0];requireOk(source&&d.issuedOn>=source.effective_on.toISOString().slice(0,10),422,'originalCapitalReceiptRequired');const allocated=(await c.query("select coalesce(sum(v.amount),0)::text amount from ab.investor_payouts p join ab.finance_vouchers v on v.id=p.voucher_id where p.agreement_id=$1 and p.source_capital_operation_id=$2 and v.status<>'Cancelled'",[a.id,d.sourceCapitalOperationId])).rows[0].amount;requireOk(V.units(allocated)+V.units(d.amount)<=V.units(source.amount),409,'capitalSourceAlreadyRefunded');}else if(!group)requireOk(!d.sourceCapitalOperationId&&!d.capitalSource&&!d.fundingRequestId,422,'capitalAndReturnsMustRemainSeparate');const p=(await c.query('select * from ab.investor_profiles where id=$1',[a.investor_id])).rows[0],profile=await investorProfileData(c,cipher,p),bankApproval=await approvedInvestorBank(c,cipher,a.investor_id),key=randomUUID();const investorDebt=group&&d.kind==='capital_refund'?await fundingDebt(c,cipher,d.fundingRequestId!):null;
 const voucher=await createFinancialVoucher(c,cipher,m,s,{companyId,itemId:d.kind==='capital_refund'?cfg.capitalItemId:cfg.returnsItemId,amount:d.amount,currency:a.currency,issuedOn:d.issuedOn,beneficiary:profile.nameEn||profile.nameAr,reason:d.reason,sourceKey:'investor:'+d.kind+':'+key},{investorAgreementId:a.id,investorId:a.investor_id,investorPayoutKind:d.kind,alreadyAccrued:d.kind==='capital_refund',investorDebt,payableOverrideId:d.kind==='capital_refund'?(investorDebt?.payableId||cfg.capitalChartId):cfg.returnsChartId,...(d.kind==='returns_payout'?{expenseOverrideId:cfg.returnsCounterpartChartId}:{})});await c.query('insert into ab.investor_payouts(id,tenant_id,agreement_id,voucher_id,kind,source_capital_operation_id,capital_source,funding_request_id,payload_cipher,created_by,month)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[key,s.tenant_id,a.id,voucher.id,d.kind,d.sourceCapitalOperationId||null,(group&&d.kind==='capital_refund'?'collected_principal':d.capitalSource)||null,d.fundingRequestId||null,cipher.seal({reason:d.reason,eligibleAtCreation:available,bankFingerprint:bankApproval?.fingerprint||null}),s.user_id,month]);await event(c,s,a.investor_id,a.id,'payout_prepared',{voucherId:voucher.id,kind:d.kind,amount:d.amount,sourceCapitalOperationId:d.sourceCapitalOperationId||null,notPaid:true});return {id:key,voucherId:voucher.id,status:voucher.status,paid:false,originalApprovalRequired:true};
 }
 app.post('/api/investors/agreements/:id/payouts',route(async(c:any,m:any,s:any,req:any)=>
  prepareInvestorPayout(c,m,s,await agreement(c,m,req.params.id,true),payoutSchema.parse(req.body))));
 app.post('/api/investors/agreements/:id/monthly-payouts',route(async(c:any,m:any,s:any,req:any)=>{
  const a=await agreement(c,m,req.params.id,true);
  const d=z.object({companyId:id,month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),confirm:z.literal(true)}).strict().parse(req.body);
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'});
  requireOk(!a.company_id&&d.month<today.slice(0,7)&&d.month>='2000-01',422,'closedSettlementMonthRequired');
  requireOk(financeRight(m,'ledger_voucher_create',d.companyId),403,'denied');
  const month=d.month+'-01';
  const cutoff=(await c.query("select ($1::date+interval '1 month'-interval '1 day')::date::text as day",[month])).rows[0].day;
  const view=await investorStatement(c,cipher,a,cutoff);
  const vouchers=[];
  for(const financing of view.financings){
   if(financing.vehicle?.companyId!==d.companyId||V.units(financing.actualSpent)<=0n)continue;
   for(const [kind,amount] of [['capital_refund',financing.capitalAvailable],['returns_payout',financing.returnsAvailable]] as const){
    if(V.units(amount)<=0n)continue;
    vouchers.push(await prepareInvestorPayout(c,m,s,a,{kind,amount,issuedOn:today,fundingRequestId:financing.id,
     reason:'Investor settlement through '+d.month},cutoff,month));
   }
  }
  return {companyId:d.companyId,month:d.month,cutoff,vouchers};
 }));

 app.post('/api/investors/funding-requests/:id/state',route(async(c:any,m:any,s:any,req:any)=>{const f=(await c.query('select * from ab.investor_funding_requests where id=$1 for update',[id.parse(req.params.id)])).rows[0];requireOk(f,404,'notFound');const a=await agreement(c,m,f.agreement_id,true),d=z.object({state:z.enum(['Active','Inactive','Terminated']),reason:text}).strict().parse(req.body);requireOk(f.financing_state!=='Terminated'&&f.financing_state!==d.state,409,'financingTerminal');if(d.state==='Terminated'&&await investorRegistryReady(c)&&(await c.query('select 1 from ab.investor_funding_versions where funding_id=$1',[f.id])).rowCount&&(await c.query('select 1 from ab.vehicle_funds where request_id=$1',[f.request_id])).rowCount)requireOk((await c.query('select 1 from ab.investor_financing_settlements where funding_id=$1',[f.id])).rowCount,409,'formalInvestorSettlementRequired');await c.query('update ab.investor_funding_requests set financing_state=$2 where id=$1',[f.id,d.state]);await event(c,s,a.investor_id,a.id,'financing_state_changed',{fundingId:f.id,before:f.financing_state,after:d.state,reason:d.reason,collectionsPreserved:true});return {saved:true,collectionsPreserved:true};}));
 app.get('/api/investors/agreements/:id/options',route(async(c:any,m:any,_s:any,req:any)=>{const a=await agreement(c,m,req.params.id,true),settings=cipher.open(a.payload_cipher),cfg=settings.accounting;
 const company=z.object({companyId:id.optional()}).parse(req.query).companyId||a.company_id;
 requireOk(!a.company_id||company===a.company_id,422,'invalidCompany');
 const accountingCompanies=a.company_id?[]:m.state.companies.filter((co:any)=>financeRight(m,'ledger_configure',co.id)&&!settings.companyAccounting?.[co.id]).map((co:any)=>({id:co.id,nameAr:co.arabicName,nameEn:co.englishName}));
 const canConfigure=!!company&&financeRight(m,'ledger_configure',company),canLinkCapital=a.company_id?financeRight(m,'finance_approve',a.company_id):m.actor.roleId==='owner';
 const canPayout=a.company_id?financeRight(m,'ledger_voucher_create',a.company_id):Object.keys(settings.companyAccounting||{}).some(co=>financeRight(m,'ledger_voucher_create',co));
 const charts=canConfigure?(await c.query('select id,code,name_ar,name_en,kind from ab.finance_chart where company_id=$1 and currency=$2',[company,a.currency])).rows:[];
 await investorLabels(c,cipher,_s.tenant_id,charts);
 const items=canConfigure?(await financialItemChoices(c,cipher,m,company)).filter((item:any)=>item.payment)
  .map((item:any)=>({...item,name:item.nameAr||item.nameEn})):[];
 const operations=canLinkCapital&&(cfg||!a.company_id)?(await c.query("select o.id,o.reference,o.amount::text,o.effective_on from ab.finance_operations o join ab.finance_chart ch on ch.id=o.counterpart_id where ($1::uuid is null or o.company_id=$1) and o.currency=$2 and ($1::uuid is null and ch.kind='liability' or o.counterpart_id=$3) and o.status='Approved'and o.kind='receipt'and o.integration_refs->>'investorAgreementId'=$4 and not exists(select 1 from ab.investor_capital_links l where l.operation_id=o.id)",[a.company_id,a.currency,cfg?.capitalChartId??null,a.id])).rows:[];
 const requests=(await c.query("select r.id,r.request_number,r.payload_cipher,r.funding_state from ab.vehicle_requests r where ($1::uuid is null or r.company_id=$1) and r.finance_type='investor' and r.funding_state in ('Requested','Approved') and not exists(select 1 from ab.vehicle_funds v where v.request_id=r.id) and not exists(select 1 from ab.investor_funding_requests f where f.request_id=r.id)",[a.company_id])).rows.filter((x:any)=>{const p=cipher.open(x.payload_cipher);return (x.funding_state==='Requested'||m.actor.roleId==='owner'&&p.workflowVersion===3&&p.serviceCycleVersion===1&&p.reviewSchemaVersion===1&&!p.legacyImported)&&(p.investorId===a.user_id||p.investorId===a.investor_id)&&p.currency===a.currency&&(!p.investorAgreementId||p.investorAgreementId===a.id);}).map((x:any)=>({id:x.id,approved:x.funding_state==='Approved',number:String(x.request_number),amount:cipher.open(x.payload_cipher).expectedFunding}));const depositBanks=!a.company_id&&canLinkCapital&&a.state==='Active'
  ?m.bank.list().filter((b:any)=>b.currency===a.currency&&b.status==='Active'&&financeRight(m,'finance_create',b.companyId))
   .map((b:any)=>({id:b.id,companyId:b.companyId,name:b.accountName}))
  :[];
 const monthlyPayoutCompanies=!a.company_id?Object.keys(settings.companyAccounting||{})
  .filter(companyId=>financeRight(m,'ledger_voucher_create',companyId)):[];
 return {groupScope:a.company_id===null,canConfigure,accountingCompanies,canLinkCapital,depositBanks,monthlyPayoutCompanies,canPayout,charts,items,operations,requests};}));
 app.post('/api/investors/agreements/:id/requests',route(async(c:any,m:any,s:any,req:any)=>{const a=await agreement(c,m,req.params.id),d=z.object({kind:z.enum(['capital_increase','capital_reduction','termination']),amount:positive.optional(),reason:text}).strict().parse(req.body);requireOk(a.user_id===m.actor.id,403,'investorSelfRequestOnly');requireOk(a.state!=='Terminated',409,'investmentTerminal');requireOk(d.kind==='termination'?!d.amount:!!d.amount,422,'requestAmountRequired');if(d.kind==='capital_reduction'&&await investorSeries(c,a.id)){const balances=await investorStatement(c,cipher,a);requireOk(V.units(d.amount||'0')<=V.units(balances.capital.unusedAfterReservations),409,'investorInsufficientEligibleBalance');}await event(c,s,a.investor_id,a.id,d.kind+'_requested',{...d,currency:a.currency,financialEffect:false});for(const u of m.state.users.filter((u:any)=>u.status==='Active'&&investorManager({...m,actor:{...u,permissions:m.state.roles.find((r:any)=>r.id===u.roleId)?.permissions||[]}},a.company_id,true)))await c.query("insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)values($1,$2,$3,$4,'investor:change_request',$5,$6)",[randomUUID(),s.tenant_id,a.company_id,u.id,'investor-request:'+req.headers['idempotency-key']+':'+u.id,a.id]);return {saved:true,financialEffect:false,newCapitalRecorded:false};}));
 app.get('/api/investors/agreements/:id/rating',route(async(c:any,m:any,_s:any,req:any)=>{const a=await agreement(c,m,req.params.id);requireOk(investorManager(m,a.company_id));return investorRating(c,cipher,a);}));
 app.get('/api/investors/agreements/:id/history',route(async(c:any,m:any,_s:any,req:any)=>{const a=await agreement(c,m,req.params.id),rows=(await c.query('select * from ab.investor_events where agreement_id=$1 order by created_at,id',[a.id])).rows;return {rows:rows.map((r:any)=>({id:r.id,kind:r.kind,createdAt:r.created_at,createdBy:r.created_by,...cipher.open(r.payload_cipher)}))};}));
}

// Called from the original voucher workflow immediately before approval and bank settlement.
export async function assertInvestorPayoutEligible(c:any,cipher:any,voucherId:string){
 if(!(await c.query("select to_regclass('ab.investor_payouts') ok")).rows[0].ok)return;
 const p=(await c.query('select p.*,a.payload_cipher agreement_cipher,a.company_id,a.investor_id,a.currency,v.company_id paying_company from ab.investor_payouts p join ab.investor_agreements a on a.id=p.agreement_id join ab.finance_vouchers v on v.id=p.voucher_id where p.voucher_id=$1',[voucherId])).rows[0];if(!p)return;
 const a=(await c.query('select * from ab.investor_agreements where id=$1 for update',[p.agreement_id])).rows[0];
 const bankApproval=await approvedInvestorBank(c,cipher,p.investor_id),snapshot=cipher.open(p.payload_cipher);requireOk(!snapshot.bankFingerprint||snapshot.bankFingerprint===bankApproval?.fingerprint,409,'investorPayoutBankChanged');
 const view=await investorStatement(c,cipher,a),available=p.kind==='capital_refund'?view.capital.eligibleRefund:view.entitlement.available;
 requireOk(V.units(available)>=0n&&(p.kind==='capital_refund'||!view.policyIncomplete),409,'investorPayoutEligibilityChanged');
 if(!a.company_id){
  const financing=view.financings.find((f:any)=>f.id===p.funding_request_id);
  requireOk(financing?.vehicle&&financing.vehicle.companyId===p.paying_company&&V.units(p.kind==='capital_refund'?financing.capitalAvailable:financing.returnsAvailable)>=0n,409,'investorPayoutEligibilityChanged');
 }
 if(p.kind==='capital_refund'){if(p.capital_source==='unused')requireOk(V.units(view.capital.unusedAfterReservations)>=0n,409,'investorPayoutEligibilityChanged');else{const financing=view.financings.find((f:any)=>f.id===p.funding_request_id);requireOk(financing&&V.units(financing.capitalAvailable)>=0n,409,'investorPayoutEligibilityChanged');}}
}
export async function notifyInvestorCheque(c:any,s:any,voucherId:string){
 if(!(await c.query("select to_regclass('ab.investor_payouts') ok")).rows[0].ok)return;
 const r=(await c.query("select v.company_id,p.user_id from ab.investor_payouts x join ab.finance_vouchers v on v.id=x.voucher_id join ab.investor_agreements a on a.id=x.agreement_id join ab.investor_profiles p on p.id=a.investor_id where x.voucher_id=$1",[voucherId])).rows[0];if(!r?.user_id)return;
 await c.query("insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)values($1,$2,$3,$4,'investor:cheque_approved',$5,$6)on conflict(tenant_id,user_id,event_key)do nothing",[randomUUID(),s.tenant_id,r.company_id,r.user_id,'investor:approved-cheque:'+voucherId,voucherId]);
}
