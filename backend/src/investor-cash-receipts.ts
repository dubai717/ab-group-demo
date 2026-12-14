import {createHash,randomUUID} from 'node:crypto';
import {requireOk} from './core.js';
import {balance,chart,event,journal,ledgerRights,line,L} from './ledger-domain.js';
import {centralCashFund,lockCentralCash} from './central-cash-fund.js';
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
 return [{id:f.id,name:f.name,currency:f.currency,company:names(company),holder:names(holder),
  groupFund:true,posted:L.money(await balance(c,f.chart_id)),
  agreementId:agreement.id,versionId:current.id,agreement:current.number,version:current.version,f}];
}

export async function investorCashView(c:any,cipher:any,m:any,investor:string){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 const enabled=await ready(c);
 const funds=enabled?(await eligible(c,cipher,m,investor)).map(({f,...item})=>item):[];
 const receipts=enabled?(await c.query(`select r.*,r.received_on::text as day,j.number
  from ab.investor_cash_receipts r join ab.finance_journals j on j.id=r.journal_id
  where r.investor_id=$1 order by r.created_at desc`,[investor])).rows.map((r:any)=>({
   ...cipher.open(r.payload_cipher),id:r.id,receipt:'ICR-'+r.number,journal:r.number,amount:r.amount,
   date:r.day,currency:r.currency,createdAt:r.created_at,createdBy:r.created_by,holderId:r.holder_id
  })):[];
 return {enabled,funds,receipts,groupConfigured:!!funds.length||!!(await centralCashFund(c))};
}

export async function receiveCapital(c:any,cipher:any,m:any,s:any,investor:string,d:any){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 requireOk(await ready(c),409,'cashReceiptUnavailable');
 requireOk(d.date<=investorToday(),422,'futureReceipt');
 const hash=createHash('sha256').update(d.reference.normalize('NFKC').toUpperCase()).digest('hex');
 await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+investor+hash]);
 const old=(await c.query(`select *,received_on::text as day from ab.investor_cash_receipts
  where investor_id=$1 and reference_hash=$2`,[investor,hash])).rows[0];
 const amount=L.units(d.amount);
 if(old){
  requireOk(old.fund_id===d.fundId&&old.currency===d.currency&&old.version_id===d.versionId&&old.day===d.date&&
   L.units(old.amount)===amount&&cipher.open(old.payload_cipher).note===d.note,409,'receiptReferenceUsed');
  return {id:old.id};
 }
 const option=(await eligible(c,cipher,m,investor,d.fundId))[0];
 requireOk(option&&option.currency===d.currency&&option.versionId===d.versionId,409,'cashFundChanged');
 const {f,agreementId,versionId,holder,company,agreement,version}=option,co=f.company_id;
 const profile=(await c.query('select * from ab.investor_profiles where id=$1',[investor])).rows[0];
 requireOk(profile,404,'notFound');
 const cash=await chart(c,co,d.currency,f.chart_id,'asset');
 requireOk(!cash.bank_account_id,422,'invalidReference');
 requireOk(L.units(option.posted)+amount<=L.units(f.ceiling),422,'fundCeiling');
 const account=await investorDepositAccount(c,m,s,agreementId,co,d.currency);
 const liability=await chart(c,co,d.currency,account.chartId,'liability');
 const id=randomUUID(),info={groupFund:true,receiptId:id,investorId:investor,fundId:f.id,agreementId,versionId,holderId:f.holder_id};
 const journalId=await journal(c,cipher,s,co,d.date,d.currency,'investor-cash-receipt:'+id,
  [line(cash,amount),line(liability,-amount)],{...info,reference:d.reference,reason:'Investor cash capital'});
 const snapshot={groupFund:true,reference:d.reference,note:d.note,agreement,version,holder,company,fund:f.name,
  investor:names(await investorProfileData(c,cipher,profile)),confirmedBy:names(m.state.users.find((u:any)=>u.id===s.user_id))};
 await c.query(`insert into ab.investor_cash_receipts(id,tenant_id,company_id,investor_id,agreement_id,version_id,
  fund_id,holder_id,journal_id,amount,currency,received_on,reference_hash,payload_cipher,created_by)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
  [id,s.tenant_id,co,investor,agreementId,versionId,f.id,f.holder_id,journalId,d.amount,d.currency,d.date,hash,cipher.seal(snapshot),s.user_id]);
 await event(c,cipher,s,co,id,'investor_cash_received',null,{...info,journalId,amount:d.amount,currency:d.currency,date:d.date});
 return {id};
}
