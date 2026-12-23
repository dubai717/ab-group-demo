import {financingPayable,localFinancing} from './investor-settlement.js';
import {fundAssignments} from './funding-balances.js';
import {centralCashFund,centralCashMappings,lockCentralCash} from './central-cash-fund.js';
import {requireOk} from './core.js';
import {financeRight} from './finance.js';
import {balance,chart,config,evidence,journal,line} from './ledger-domain.js';
import {V} from './vehicle-domain.js';
export async function cashFundingOptions(c:any,m:any,r:any,p:any){if(!(await c.query("select to_regclass('ab.finance_funds') ok")).rows[0].ok)return [];if(!financeRight(m,'ledger_view',r.company_id))return [];const funds=(await c.query("select * from ab.finance_funds where company_id=$1 and active and kind='cash' and currency=$2",[r.company_id,p.currency])).rows.filter((f:any)=>f.holder_id===m.actor.id||financeRight(m,'ledger_fund_manage',r.company_id)),rows=[];const links=await fundAssignments(c);for(const f of funds){
 if(links.has(f.id)&&links.get(f.id)!==p.investorId)continue;
 const journals=(await c.query("select j.id,j.number,j.effective_on::text from ab.finance_journals j where j.company_id=$1 and j.status='Posted' and j.source_key not like 'vehicle-cash-draft:%' and j.currency=$2 and j.reversal_of is null and not exists(select 1 from ab.finance_journals x where x.reversal_of=j.id) and exists(select 1 from ab.finance_entries e where e.journal_id=j.id and e.chart_id=$3 and e.credit=$4 and e.debit=0) and not exists(select 1 from ab.vehicle_events e where e.source_key='cash-funding-journal:'||j.id::text)",[r.company_id,p.currency,f.chart_id,p.expectedFunding])).rows;for(const j of journals)rows.push({id:j.id,fundId:f.id,date:j.effective_on,name:f.name+' — #'+j.number+' — '+p.expectedFunding+' '+p.currency});}return rows;}
export async function assertCashFunding(c:any,cipher:any,m:any,r:any,p:any,d:any,depositedInvestorCash=false){requireOk(d.cashJournalId&&d.cashFundId&&(depositedInvestorCash||d.cashConfirmed===true&&d.documentVersionId),422,'postedCashProofRequired');requireOk(financeRight(m,'ledger_view',r.company_id),403,'denied');await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['cash-funding:'+d.cashJournalId]);requireOk(!(await c.query('select 1 from ab.vehicle_events where source_key=$1',['cash-funding-journal:'+d.cashJournalId])).rowCount,409,'paymentAlreadyUsed');const f=(await c.query('select * from ab.finance_funds where id=$1 for update',[d.cashFundId])).rows[0],j=(await c.query('select *,effective_on::text as funding_date from ab.finance_journals where id=$1 for update',[d.cashJournalId])).rows[0];const assigned=(await fundAssignments(c)).get(d.cashFundId);
 requireOk(!assigned||assigned===p.investorId,403,'fundScopeDenied');
 requireOk(f&&f.active&&f.kind==='cash'&&f.company_id===r.company_id&&f.currency===p.currency&&(f.holder_id===m.actor.id||financeRight(m,'ledger_fund_manage',r.company_id)),403,'fundScopeDenied');requireOk(j&&j.company_id===r.company_id&&j.currency===p.currency&&j.status==='Posted'&&!j.reversal_of&&j.funding_date===d.date,422,'postedCashProofRequired');requireOk(!(await c.query('select 1 from ab.finance_journals where reversal_of=$1',[j.id])).rowCount,409,'paymentReversed');const entries=(await c.query('select e.debit::text,e.credit::text,e.chart_id,c.kind from ab.finance_entries e join ab.finance_chart c on c.id=e.chart_id where e.journal_id=$1',[j.id])).rows;requireOk((entries.length===2||depositedInvestorCash&&entries.length===4&&entries.filter((e:any)=>e.kind==='liability'&&V.units(e.debit)===V.units(p.expectedFunding)).length===1&&entries.some((e:any)=>e.kind==='liability'&&V.units(e.credit)===V.units(p.expectedFunding)))&&entries.some((e:any)=>e.chart_id===f.chart_id&&V.units(e.credit)===V.units(p.expectedFunding)&&V.units(e.debit)===0n)&&entries.some((e:any)=>e.chart_id!==f.chart_id&&e.kind==='asset'&&V.units(e.debit)===V.units(p.expectedFunding)&&V.units(e.credit)===0n),422,'fundingPrincipalMappingRequired');requireOk(await balance(c,f.chart_id)>=0n,422,'insufficientFund');if(!depositedInvestorCash)await evidence(c,m,r.company_id,d.documentVersionId);return f;}

export const cashDraftKey=(requestId:string)=>'vehicle-cash-draft:'+requestId;

export async function cashDraftOptions(c:any,m:any,r:any,p:any,lockSelection=false){
 if(!financeRight(m,'ledger_view',r.company_id))return [];
 if(!(await c.query("select to_regclass('ab.finance_funds') ok")).rows[0].ok)return [];
 const funds=(await c.query("select id,name,holder_id,chart_id,company_id from ab.finance_funds where company_id=$1 and kind='cash' and active and currency=$2 order by name",[r.company_id,p.currency])).rows;
 const links=await fundAssignments(c);
 const allowed=funds.filter((f:any)=>(!links.has(f.id)||links.get(f.id)===p.investorId)&&
  (f.holder_id===m.actor.id||financeRight(m,'ledger_fund_manage',r.company_id)))
  .map((f:any)=>({...f,dedicated:links.has(f.id)}));
 const central=await centralCashFund(c,lockSelection);
 if(central&&!links.has(central.id)&&central.currency===p.currency&&(central.company_id===r.company_id||financeRight(m,'ledger_fund_manage',central.company_id)))
  return [...allowed.filter((f:any)=>f.id!==central.id),{...central,groupFund:true}];
 return allowed;
}

export async function draftCashFunding(c:any,cipher:any,m:any,s:any,r:any,p:any,d:any,depositedInvestorCash=false,ownerCustody=false){
 requireOk(financeRight(m,'ledger_journal_create',r.company_id),403,'denied');
 const fund=(await cashDraftOptions(c,m,r,p)).find((f:any)=>f.id===d.cashFundId);
 requireOk(fund,422,'fundScopeDenied');
 const amount:bigint=V.units(p.expectedFunding);
 requireOk(amount>0n,422,'invalidAmount');
 if(!depositedInvestorCash)await evidence(c,m,r.company_id,d.documentVersionId,false);
 const reason='Vehicle funding custody #'+r.request_number+' / عهدة تمويل المركبة';
 const snapshot={investorId:p.investorId,fundId:fund.id,companyId:r.company_id,requestId:r.id,revision:r.revision,draft:d,amount:p.expectedFunding};
 if(ownerCustody){
  requireOk(depositedInvestorCash&&fund.groupFund,403,'fundScopeDenied');
  const {custodyAccountId}=await config(c,cipher,r.company_id);
  requireOk(custodyAccountId,422,'fundingPrincipalMappingRequired');
  const custody=await chart(c,r.company_id,p.currency,custodyAccountId,'asset');
  requireOk(custody.id!==fund.chart_id,422,'fundingPrincipalMappingRequired');
  const payable=await financingPayable(c,cipher,s,r.company_id,p.investorId,p.currency);
  return journal(c,cipher,s,r.company_id,d.date,p.currency,cashDraftKey(r.id),
   [line(custody,amount),line(payable,-amount)],
   {reason,vehicleCashFunding:{...snapshot,ownerCustody:true,debitChartId:custody.id,creditChartId:payable.id,payableId:payable.id}},false);
 }
 if(fund.company_id&&fund.company_id!==r.company_id){
  requireOk(fund.groupFund,403,'fundScopeDenied');
  const {custody,dueFrom,dueTo,cash}=await centralCashMappings(c,cipher,fund,r.company_id);
  return journal(c,cipher,s,r.company_id,d.date,p.currency,cashDraftKey(r.id),
   [line(custody,amount),line(dueTo,-amount)],
   {reason,intercompany:true,otherCompanyId:fund.company_id,vehicleCashFunding:{...snapshot,debitChartId:custody.id,creditChartId:dueTo.id,
    central:{companyId:fund.company_id,cashId:cash.id,dueFromId:dueFrom.id}}},false);
 }
 const {custodyAccountId}=await config(c,cipher,r.company_id);
 requireOk(custodyAccountId,422,'fundingPrincipalMappingRequired');
 const cash=await chart(c,r.company_id,p.currency,fund.chart_id,'asset');
 const custody=await chart(c,r.company_id,p.currency,custodyAccountId,'asset');
 requireOk(custody.id!==cash.id,422,'fundingPrincipalMappingRequired');
 const transfer=depositedInvestorCash&&fund.groupFund?await localFinancing(c,cipher,s,r.company_id,p.investorId,p.currency,amount):null;
 const lines=[line(custody,amount),line(cash,-amount)];
 if(transfer)lines.push(line(transfer.held,amount),line(transfer.payable,-amount));
 return journal(c,cipher,s,r.company_id,d.date,p.currency,cashDraftKey(r.id),lines,
  {reason,vehicleCashFunding:{...snapshot,debitChartId:custody.id,creditChartId:cash.id,
   heldId:transfer?.held.id,payableId:transfer?.payable.id}},false);
}

export async function postCentralVehicleCash(c:any,cipher:any,m:any,ownerContext:any,s:any,r:any,p:any,j:any,prepared:any,depositedInvestorCash=false){
 const d=prepared.draft, expected=prepared.central;
 await lockCentralCash(c,d.cashFundId);
 const fund=await centralCashFund(c);
 requireOk(fund?.id===d.cashFundId&&fund.company_id===expected.companyId&&fund.currency===p.currency&&fund.company_id!==r.company_id,409,'fundScopeDenied');
 requireOk(financeRight(m,'ledger_journal_approve',fund.company_id)&&financeRight(ownerContext,'ledger_fund_manage',fund.company_id),403,'denied');
 const {cash,custody,dueFrom,dueTo}=await centralCashMappings(c,cipher,fund,r.company_id);
 requireOk(cash.id===expected.cashId&&dueFrom.id===expected.dueFromId&&custody.id===prepared.debitChartId&&dueTo.id===prepared.creditChartId,409,'revisionConflict');
 if(!depositedInvestorCash)await evidence(c,m,r.company_id,d.documentVersionId);
 const amount:bigint=V.units(p.expectedFunding);
 requireOk(await balance(c,cash.id)>=amount,422,'insufficientFund');
 await journal(c,cipher,s,fund.company_id,d.date,p.currency,cashDraftKey(r.id)+':central',
  [line(dueFrom,amount),line(cash,-amount)],
  {reason:'Central cash funding #'+r.request_number,intercompany:true,otherCompanyId:r.company_id,linkedJournalId:j.id,requestId:r.id});
}
