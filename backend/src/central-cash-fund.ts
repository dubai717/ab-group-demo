import {requireOk} from './core.js';
import {today} from './vehicle-domain.js';
import {financeRight} from './finance.js';
import {balance,chart,config,evidence,journal,L,line} from './ledger-domain.js';

const key='ledger:central-cash-fund';

export async function centralCashFund(c:any,lockSelection=false){
 return (await c.query(`select f.* from ab.settings s join ab.finance_funds f
 on f.tenant_id=s.tenant_id and f.id::text=s.value->>'fundId'
 join ab.companies co on co.id=f.company_id and co.tenant_id=f.tenant_id
 where s.key=$1 and f.active and f.kind='cash' and co.data->>'status'='Active' ${lockSelection?'for share of s':''}`,[key])).rows[0];
}

export async function designateCentralCashFund(c:any,s:any,companyId:string,fundId:string){
 await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':'+key]);
 if((await c.query("select to_regclass('ab.investor_custody') ok")).rows[0].ok){
  const current=await centralCashFund(c);
  if(current&&current.id!==fundId){
   await lockCentralCash(c,current.id);
   requireOk(!(await c.query('select 1 from ab.investor_custody where fund_id=$1 limit 1',[current.id])).rowCount,409,'cashFundChanged');
  }
 }
 const f=(await c.query("select * from ab.finance_funds where id=$1 and company_id=$2 and active and kind='cash'",[fundId,companyId])).rows[0];
 requireOk(f,422,'invalidReference');
 const cash=await chart(c,companyId,f.currency,f.chart_id,'asset');
 requireOk(!cash.bank_account_id,422,'accountMappingRequired');
 await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',[s.tenant_id,key,{fundId}]);
}

export async function centralCashDeposit(c:any,cipher:any,m:any,s:any,d:any){
 requireOk(d.effectiveOn<=today(),422,'invalidDate');
 const fund=await centralCashFund(c);
 requireOk(fund?.id===d.fundId,422,'fundScopeDenied');
 requireOk(financeRight(m,'ledger_fund_manage',fund.company_id)&&financeRight(m,'ledger_journal_create',fund.company_id),403,'denied');
 const cash=await chart(c,fund.company_id,fund.currency,fund.chart_id,'asset');
 const source=await chart(c,fund.company_id,fund.currency,d.sourceId);
 requireOk(source.id!==cash.id&&['asset','liability','equity'].includes(source.kind),422,'accountMappingRequired');
 await evidence(c,m,fund.company_id,d.documentVersionId);
 return journal(c,cipher,s,fund.company_id,d.effectiveOn,fund.currency,'central-cash-deposit:'+d.documentVersionId,
  [line(cash,L.units(d.amount)),line(source,-L.units(d.amount))],{reason:d.reason,centralCashDeposit:{fundId:fund.id,documentVersionId:d.documentVersionId,sourceId:source.id,amount:d.amount}},false);
}

async function intercompanyAccount(c:any,companyId:string,currency:string,kind:string){
 const rows=(await c.query(`select ch.id from ab.finance_chart ch join ab.finance_accounts a on a.id=ch.definition_id
 where ch.company_id=$1 and ch.currency=$2 and ch.active and a.active and a.eliminate
 and ch.kind=$3 and a.kind=$3 and ch.bank_account_id is null`,[companyId,currency,kind])).rows;
 requireOk(rows.length===1,422,'intercompanyMappingRequired');
 return chart(c,companyId,currency,rows[0].id,kind);
}

export async function centralCashMappings(c:any,cipher:any,fund:any,companyId:string){
 const cash=await chart(c,fund.company_id,fund.currency,fund.chart_id,'asset');
 const {custodyAccountId}=await config(c,cipher,companyId);
 requireOk(custodyAccountId,422,'fundingPrincipalMappingRequired');
 const custody=await chart(c,companyId,fund.currency,custodyAccountId,'asset');
 const dueFrom=await intercompanyAccount(c,fund.company_id,fund.currency,'asset');
 const dueTo=await intercompanyAccount(c,companyId,fund.currency,'liability');
 requireOk(cash.id!==dueFrom.id&&custody.id!==dueTo.id,422,'intercompanyMappingRequired');
 return {cash,custody,dueFrom,dueTo};
}

export async function lockCentralCash(c:any,fundId:string){
 await c.query('select id from ab.finance_funds where id=$1 for update',[fundId]);
}

export async function postCentralCashDeposit(c:any,m:any,j:any,data:any){
 await lockCentralCash(c,data.fundId);
 const fund=await centralCashFund(c,true);
 requireOk(fund?.id===data.fundId&&fund.company_id===j.company_id,409,'fundScopeDenied');
 await evidence(c,m,j.company_id,data.documentVersionId);
 const amount=L.units(data.amount);
 if(fund.ceiling!=null)requireOk(await balance(c,fund.chart_id)+amount<=L.units(fund.ceiling),422,'amountMismatch');
 const source=await chart(c,j.company_id,j.currency,data.sourceId);
 if(source.kind==='asset')requireOk(await balance(c,source.id)>=amount,422,'insufficientFund');
}
