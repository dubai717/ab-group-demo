import {custodyBalance,custodyReady,recordCustody} from './investor-custody.js';
import {createHash,randomUUID} from 'node:crypto';
import {requireOk} from './core.js';
import {balance,chart,event,journal,ledgerRights,line,L} from './ledger-domain.js';
import {centralCashFund,lockCentralCash} from './central-cash-fund.js';
import {cashStatement,refundable} from './investor-cash-statement.js';
import {fundAssignments} from './funding-balances.js';
import {investorDepositAccount} from './investor-capital-account.js';
import {effectiveInvestorAgreements,investorProfileData,investorToday} from './investor-registry.js';

const names=(u:any)=>({nameAr:u.nameAr||u.arabicName||u.name,nameEn:u.nameEn||u.englishName||u.name});
const ready=async(c:any)=>!!(await c.query("select to_regclass('ab.investor_cash_receipts') ok")).rows[0].ok;

async function eligible(c:any,cipher:any,m:any,investor:string,fundId?:string){
 if(fundId)await lockCentralCash(c,fundId);
 const f=await centralCashFund(c,!!fundId);
 if(!f||(fundId&&fundId!==f.id))return [];
 const company=m.state.companies.find((x:any)=>x.id===f.company_id&&x.status==='Active');
 const holder=m.state.users.find((x:any)=>x.id===f.holder_id&&x.status==='Active');
 if(!company||!holder||!['view','fund_manage','journal_create','journal_approve'].every(ledgerRights(m,f.company_id)))return [];
 if((await fundAssignments(c)).has(f.id))return [];
 const choices=await effectiveInvestorAgreements(c,cipher,investor,f.company_id,f.currency,fundId?'save':'preview');
 if(choices.length!==1||choices[0].agreement.company_id)return [];
 const {agreement,current}=choices[0];
 return [{id:f.id,name:f.name,companyId:f.company_id,currency:f.currency,company:names(company),holder:names(holder),
  groupFund:true,posted:L.money(await custodyReady(c)?await custodyBalance(c,f.id):await balance(c,f.chart_id)),
  agreementId:agreement.id,versionId:current.id,agreement:current.number,version:current.version,f}];
}

export async function investorCashView(c:any,cipher:any,m:any,investor:string){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 const enabled=await ready(c);
 const funds=enabled?(await eligible(c,cipher,m,investor)).map(({f,...item})=>item):[];
 const refundsEnabled=enabled&&!!(await c.query("select to_regclass('ab.investor_cash_refunds') ok")).rows[0].ok;
 const receipts=enabled?(await c.query(`select r.*,r.received_on::text as day,j.number,
  ${refundsEnabled?`exists(select 1 from ab.investor_cash_refunds h join ab.finance_journals j2 on j2.id=h.journal_id
    where j2.reversal_of=j.id and h.reference_hash=encode(sha256(convert_to('test-cancellation:'||r.id::text,'UTF8')),'hex'))`:'false'} test_void,
  (select rev.number from ab.finance_journals rev where rev.reversal_of=j.id and rev.status='Posted') reversal
  from ab.investor_cash_receipts r join ab.finance_journals j on j.id=r.journal_id
  where r.investor_id=$1 order by r.created_at desc`,[investor])).rows.map((r:any)=>({
   ...cipher.open(r.payload_cipher),testVoid:r.test_void,reversal:r.reversal,id:r.id,receipt:'ICR-'+r.number,journal:r.number,journalId:r.journal_id,amount:r.amount,
   date:r.day,currency:r.currency,createdAt:r.created_at,createdBy:r.created_by,holderId:r.holder_id
  })):[];
 if(enabled&&await custodyReady(c)){
  const entries=await c.query(`select *,effective_on::text as day from ab.investor_custody
   where investor_id=$1 and kind='receipt' order by created_at desc`,[investor]);
  for(const r of entries.rows)receipts.push({...cipher.open(r.payload_cipher),id:r.id,receipt:'ICR-'+r.id,amount:r.amount,
   date:r.day,currency:r.currency,createdAt:r.created_at,createdBy:r.created_by,holderId:r.holder_id});
 }
 const statement=enabled?await cashStatement(c,cipher,investor,receipts,funds[0]):null;
 return {enabled,refundsEnabled,funds,receipts,statement,groupConfigured:!!funds.length||!!(await centralCashFund(c))};
}

export async function postInvestorCash(c:any,cipher:any,m:any,s:any,investor:string,d:any,refund:boolean){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 requireOk(await ready(c),409,'cashReceiptUnavailable');
 requireOk(d.date<=investorToday(),422,'futureReceipt');
 if(refund)requireOk((await c.query("select to_regclass('ab.investor_cash_refunds') ok")).rows[0].ok,409,'cashRefundUnavailable');
 const table=refund?'investor_cash_refunds':'investor_cash_receipts';
 const day=refund?'returned_on':'received_on';
 const hash=createHash('sha256').update(table+':'+d.actionId).digest('hex');
 await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+investor+hash]);
 const old=(await c.query(`select r.*,r.${day}::text as day,j.number from ab.${table} r
  join ab.finance_journals j on j.id=r.journal_id where r.investor_id=$1 and r.reference_hash=$2`,[investor,hash])).rows[0];
 const amount=L.units(d.amount),prefix=refund?'ICF-':'ICR-';
 if(old){
  requireOk(old.day===d.date&&L.units(old.amount)===amount&&cipher.open(old.payload_cipher).note===d.note,409,'receiptReferenceUsed');
  return {id:old.id,reference:prefix+old.number};
 }
 const custody=await custodyReady(c);
 if(custody){
  const prior=(await c.query('select *,effective_on::text as day from ab.investor_custody where investor_id=$1 and reference_hash=$2',[investor,hash])).rows[0];
  if(prior){
   requireOk(prior.day===d.date&&L.units(prior.amount)===amount&&cipher.open(prior.payload_cipher).note===d.note,409,'receiptReferenceUsed');
   return {id:prior.id,reference:prefix+prior.id};
  }
 }
 const central=await centralCashFund(c);
 requireOk(central,409,'cashFundChanged');
 const option=(await eligible(c,cipher,m,investor,central.id))[0];
 requireOk(option,409,'cashFundChanged');
 const {f,agreementId,versionId,holder,company,agreement,version,currency}=option,co=f.company_id;
 const profile=(await c.query('select * from ab.investor_profiles where id=$1',[investor])).rows[0];
 requireOk(profile,404,'notFound');
 const cash=await chart(c,co,currency,f.chart_id,'asset');
 requireOk(!cash.bank_account_id,422,'invalidReference');
 const root=(await c.query("select * from ab.investor_agreements where id=$1 and investor_id=$2 and state='Active' for update",[agreementId,investor])).rows[0];
 requireOk(root,409,'cashFundChanged');
 if(refund){
  requireOk(amount<=await refundable(c,cipher,root,co,d.date),409,'unusedCapitalInsufficient');
  requireOk((custody?await custodyBalance(c,f.id,agreementId,d.date):await balance(c,cash.id))>=amount,422,'insufficientFund');
 }
 if(custody){
  const id=randomUUID(),reference=prefix+id;
  await recordCustody(c,cipher,s,{id,kind:refund?'refund':'receipt',fund:f,investorId:investor,agreementId,versionId,
   amount:d.amount,date:d.date,hash,snapshot:{groupFund:true,reference,note:d.note,agreement,version,holder,fund:f.name,
    investor:names(await investorProfileData(c,cipher,profile)),confirmedBy:names(m.state.users.find((u:any)=>u.id===s.user_id))}});
  return {id,reference};
 }
 // External capital is new cash. Only internal replenishment targets the fund ceiling.
 const account=await investorDepositAccount(c,cipher,m,s,agreementId,co,currency);
 const liability=await chart(c,co,currency,account.chartId,'liability');
 const id=randomUUID(),info={groupFund:true,...(refund?{refundId:id}:{receiptId:id}),investorId:investor,fundId:f.id,agreementId,versionId,holderId:f.holder_id};
 const source=refund?'investor-cash-refund:':'investor-cash-receipt:';
 const journalId=await journal(c,cipher,s,co,d.date,currency,source+id,
  refund?[line(liability,amount),line(cash,-amount)]:[line(cash,amount),line(liability,-amount)],
  {...info,reason:refund?'Unused investor capital returned in cash':'Investor cash capital'});
 const reference=prefix+(await c.query('select number from ab.finance_journals where id=$1',[journalId])).rows[0].number;
 const snapshot={groupFund:true,reference,note:d.note,agreement,version,holder,company,fund:f.name,
  investor:names(await investorProfileData(c,cipher,profile)),confirmedBy:names(m.state.users.find((u:any)=>u.id===s.user_id))};
 await c.query(`insert into ab.${table}(id,tenant_id,company_id,investor_id,agreement_id,version_id,
  fund_id,holder_id,journal_id,amount,currency,${day},reference_hash,payload_cipher,created_by)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
  [id,s.tenant_id,co,investor,agreementId,versionId,f.id,f.holder_id,journalId,d.amount,currency,d.date,hash,cipher.seal(snapshot),s.user_id]);
 await event(c,cipher,s,co,id,refund?'investor_cash_refunded':'investor_cash_received',null,{...info,journalId,reference,amount:d.amount,currency,date:d.date});
 return {id,reference};
}
