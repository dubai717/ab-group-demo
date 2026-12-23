import {investorKey} from './investor-numbers.js';
import {recordCustody} from './investor-custody.js';
import {randomUUID} from 'node:crypto';
import {requireOk} from './core.js';
import {balance,bankPosting,chart,journal,line,L,ledgerRights} from './ledger-domain.js';
import {centralCashFund,lockCentralCash} from './central-cash-fund.js';

// Same-entity funding changes the classification of the debt, not its total.
export async function localFinancing(c:any,cipher:any,s:any,co:string,investor:string,currency:string,amount:bigint){
 const code='INV-'+investor.replaceAll('-','');
 const held=(await c.query("select * from ab.finance_chart where company_id=$1 and code=$2 and active and kind='liability' for update",
  [co,code+'-'+currency])).rows[0];
 if(!held){
  const installed=(await c.query("select to_regclass('ab.investor_cash_receipts') ok")).rows[0].ok;
  if(installed)requireOk(!(await c.query('select 1 from ab.investor_cash_receipts where investor_id=$1 and company_id=$2 and currency=$3',[investor,co,currency])).rowCount,
   409,'investorCapitalAccountMismatch');
  return null;
 }
 requireOk(-await balance(c,held.id)>=amount,409,'investorCapitalAccountMismatch');
 return {held,payable:await financingPayable(c,cipher,s,co,investor,currency)};
}
export async function financingPayable(c:any,cipher:any,s:any,co:string,investor:string,currency:string){
 const key=await investorKey(c,cipher,s.tenant_id,investor,false);
 const localKey='IF-'+investor.replaceAll('-','')+'-'+currency;
 await c.query(`insert into ab.finance_accounts(id,tenant_id,code,name_ar,name_en,kind,cash_flow,created_by)
  values($1,$2,$3,'التزام تمويل مركبات','Vehicle financing payable','liability','financing',$4)
  on conflict(tenant_id,code) do nothing`,[randomUUID(),s.tenant_id,key,s.user_id]);
 const def=(await c.query("select id from ab.finance_accounts where code=$1 and active and kind='liability' and tenant_id=$2",[key,s.tenant_id])).rows[0];
 requireOk(def,409,'investorCapitalAccountMismatch');
 await c.query(`insert into ab.finance_chart(id,tenant_id,company_id,code,name_ar,name_en,kind,currency,created_by,definition_id)
  values($1,$2,$3,$4,'التزام تمويل مركبات','Vehicle financing payable','liability',$5,$6,$7)
  on conflict(tenant_id,company_id,code) do nothing`,[randomUUID(),s.tenant_id,co,localKey,currency,s.user_id,def.id]);
 const payable=(await c.query("select * from ab.finance_chart where company_id=$1 and definition_id=$2 and currency=$3 and kind='liability' and active and code=$4",
  [co,def.id,currency,localKey])).rows[0];
 requireOk(payable,409,'investorCapitalAccountMismatch');
 return payable;
}

export async function fundingDebt(c:any,cipher:any,fundingId:string){
 const r=(await c.query(`select f.id,f.request_id,a.investor_id,a.currency,j.id journal_id,j.company_id,j.payload_cipher,
  u.payload_cipher payment from ab.investor_funding_requests f join ab.investor_agreements a on a.id=f.agreement_id
  join ab.vehicle_funds u on u.request_id=f.request_id
  join ab.finance_journals j on j.source_key='vehicle-cash-draft:'||f.request_id::text and j.status='Posted'
  where f.id=$1 and a.company_id is null`,[fundingId])).rows[0];
 if(!r)return null;
 const payment=cipher.open(r.payment),p=cipher.open(r.payload_cipher).vehicleCashFunding;
 if(!payment.fundingSource?.groupFund)return null;
 const payableId=p.central?p.creditChartId:p.payableId;
 requireOk(payableId,409,'historicalAccountingReviewRequired');
 return {fundingId,requestId:r.request_id,investorId:r.investor_id,companyId:r.company_id,currency:r.currency,
  fundingJournalId:r.journal_id,fundId:payment.cashFundId,payableId,ownerCustody:p.ownerCustody,heldId:p.heldId,central:p.central};
}

export async function settlePrincipal(c:any,cipher:any,m:any,s:any,f:any,d:any,id:string){
 const debt=await fundingDebt(c,cipher,f.id);
 requireOk(debt,409,'historicalAccountingReviewRequired');
 const {companyId:co,currency,fundId,central}=debt;
 requireOk(!central||central.companyId!==co,409,'fundScopeDenied');
 await lockCentralCash(c,fundId);
 const fund=await centralCashFund(c,true);
 requireOk(fund?.id===fundId&&fund.currency===currency&&(debt.ownerCustody||fund.company_id===(central?.companyId||co))
  &&(!central||fund.chart_id===central.cashId),409,'cashFundChanged');
 requireOk(ledgerRights(m,co)('settle')&&ledgerRights(m,fund.company_id)('fund_manage'),403,'denied');
 const rows=(await c.query(`select x.id,o.bank_account_id,o.id operation_id from ab.vehicle_allocations x
  join ab.vehicle_invoices i on i.id=x.invoice_id join ab.vehicles v on v.id=i.vehicle_id
  left join ab.finance_receipts r on r.id=x.receipt_id
  join ab.finance_operations o on o.id=coalesce(x.operation_id,r.deposit_operation_id)
  left join ab.finance_cheques ch on ch.id=o.cheque_id
  where v.request_id=$1 and i.kind='finance' and o.company_id=$2 and o.currency=$3 and o.kind='receipt'
   and o.status='Approved' and o.effective_on<=$4 and (o.cheque_id is null or ch.status='Collected')
   and (r.id is null or r.payment_state='Cleared')
   and not exists(select 1 from ab.finance_allocation_reversals rev where rev.allocation_id=x.id)
   order by x.id for update of o`,[f.request_id,co,currency,d.effectiveOn])).rows;
 const banks=[...new Set(rows.map((x:any)=>x.bank_account_id))];
 const bankId=d.bankAccountId||(banks.length===1?banks[0]:null);
 requireOk(bankId&&banks.includes(bankId),422,'settlementBankRequired');
 const bank=(await c.query("select id from ab.finance_chart where company_id=$1 and currency=$2 and bank_account_id=$3 and active for update",[co,currency,bankId])).rows[0];
 const amount=L.units(d.amount);
 requireOk(bank&&await balance(c,bank.id)>=amount,409,'insufficientFund');
 const payable=await chart(c,co,currency,debt.payableId,'liability');
 requireOk(-await balance(c,payable.id)>=amount,409,'collectedPrincipalInsufficient');
 const reference='principal-settlement:'+id;
 const operationId=await bankPosting(c,cipher,m,s,{companyId:co,bankAccountId:bankId,kind:'payment',currency,
  effectiveOn:d.effectiveOn,amount:d.amount,reference,reason:d.reason,counterpartId:payable.id,
  integrationRefs:{fundingId:f.id,principalReleaseId:id,requestId:f.request_id}});
 if(debt.ownerCustody){
  const pin=(await c.query('select investor_agreement_version_id version from ab.vehicle_requests where id=$1',[f.request_id])).rows[0];
  const details={...debt,bankId,date:d.effectiveOn,operationId,releaseId:id,allocations:rows.map((x:any)=>x.id),documentVersionId:d.documentVersionId,reference};
  await recordCustody(c,cipher,s,{id,kind:'release',fund,agreementId:f.agreement_id,versionId:pin.version,investorId:debt.investorId,
   amount:d.amount,date:d.effectiveOn,hash:reference,operationId,snapshot:details});
  return details;
 }
 const cash=await chart(c,fund.company_id,currency,fund.chart_id,'asset');
 requireOk(!cash.bank_account_id,409,'fundScopeDenied');
 const offset=await chart(c,fund.company_id,currency,central?.dueFromId||debt.heldId,central?'asset':'liability');
 const details={...debt,bankId,date:d.effectiveOn,operationId,releaseId:id,allocations:rows.map((x:any)=>x.id),documentVersionId:d.documentVersionId};
 const journalId=await journal(c,cipher,s,fund.company_id,d.effectiveOn,currency,reference,
  [line(cash,amount),line(offset,-amount)],{...details,reason:d.reason,intercompany:!!central});
 return {...details,journalId};
}

// A cleared direct voucher already debits the beneficiary's payable. Clear the
// paired due-from against the investor liability without moving central cash.
export async function closeDirectPayment(c:any,cipher:any,m:any,s:any,r:any,details:any,date:string){
 const debt=details.investorDebt;
 if(!debt?.central)return;
 const co=debt.central.companyId;
 requireOk(ledgerRights(m,co)('settle'),403,'denied');
 const code='INV-'+debt.investorId.replaceAll('-','')+'-'+r.currency;
 const held=(await c.query("select id from ab.finance_chart where company_id=$1 and code=$2 and kind='liability' and active for update",[co,code])).rows[0];
 requireOk(held&&-await balance(c,held.id)>=L.units(r.amount),409,'investorCapitalAccountMismatch');
 await journal(c,cipher,s,co,date,r.currency,'principal-direct:'+r.id,
  [line(await chart(c,co,r.currency,held.id,'liability'),L.units(r.amount)),
   line(await chart(c,co,r.currency,debt.central.dueFromId,'asset'),-L.units(r.amount))],
  {voucherId:r.id,intercompany:true,...debt});
}
