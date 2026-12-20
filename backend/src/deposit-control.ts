import {activeSites,eligible,siteBalances} from './collection-sites.js';
import {financeRight} from './finance.js';
import {L} from './ledger-domain.js';
import {collectionSettings} from './ledger-collection-settings.js';
import {today} from './vehicle-domain.js';

// A follow-up is a projection of an unsettled source, like the other operational
// items in My Work. It cannot be closed or reassigned independently of the money.
export async function cashAging(c:any,cipher:any,co:string,date=today(),openOnly=false){
 const {local,group}=await collectionSettings(c,cipher,co);
 const calendar=group||local;
 const rows=(await c.query(`select r.id,r.receipt_number,r.payload_cipher,r.received_on::text received,
    m.holder_id,m.currency,sum(m.amount)::text remaining,
    sum(greatest(m.amount,0))::text received_amount,
    coalesce(-sum(m.amount) filter(where m.source_key like 'deposit:%'),0)::text deposited
   from ab.finance_custody_moves m join ab.finance_receipts r on r.id=m.receipt_id and r.company_id=m.company_id
   where m.company_id=$1 and r.kind='cash' and r.received_on<=$2 and m.effective_on<=$2
   group by r.id,m.holder_id,m.currency having not $3::boolean or sum(m.amount)>0 order by r.received_on,r.receipt_number`,[co,date,openOnly])).rows;
 return rows.map(({payload_cipher,...r}:any)=>{
  const dueOn=L.nextWorkingDay(r.received,calendar.workdays,calendar.holidays,calendar.depositDays||1);
  const site=payload_cipher?cipher.open(payload_cipher):{};
  return {...r,dueOn,siteId:site.siteId,overdue:date>dueOn&&L.units(r.remaining)>0n};
 });
}
export async function depositOverview(c:any,cipher:any,m:any,co:string){
 const all=await cashAging(c,cipher,co);
 const mine=all.filter((r:any)=>r.holder_id===m.actor.id);
 const held=await siteBalances(c,cipher,co,m.actor.id);
 const pending=(await c.query("select currency,sum(amount)::text amount from ab.finance_deposits where company_id=$1 and holder_id=$2 and status='Review' group by currency",[co,m.actor.id])).rows;
 const totals=[...new Set<string>(mine.map((r:any)=>r.currency))].map(currency=>{
  const sum=(field:string,late=false)=>L.money(mine.filter((r:any)=>r.currency===currency&&(!late||r.overdue))
   .reduce((n:bigint,r:any)=>n+L.units(r[field]),0n));
  const reserved=pending.find((r:any)=>r.currency===currency)?.amount||'0.000';
  const available=held.filter((r:any)=>r.currency===currency&&r.depositable).reduce((n:bigint,r:any)=>n+L.units(r.amount),0n)-L.units(reserved);
  return {currency,received:sum('received_amount'),deposited:sum('deposited'),remaining:sum('remaining'),overdue:sum('remaining',true),reserved,available:L.money(available>0n?available:0n)};
 });
 const late=all.filter((r:any)=>r.overdue&&(r.holder_id===m.actor.id||financeRight(m,'ledger_audit',co)))
  .map((r:any)=>({number:r.receipt_number,dueOn:r.dueOn,amount:r.remaining,currency:r.currency}));
 const {local}=await collectionSettings(c,cipher,co);
 const accounts=financeRight(m,'ledger_deposit',co)?m.state.bankAccounts.filter((b:any)=>
   b.companyId===co&&b.status==='Active'&&(!local.depositBankAccountId||local.depositBankAccountId===b.id)&&
   held.some((r:any)=>r.depositable&&r.currency===b.currency))
   .map((b:any)=>({id:b.id,name:b.accountName+' •••• '+String(b.iban||'').slice(-4),currency:b.currency,status:b.status})):undefined;
 return {totals,late,accounts};
}
export function slipStatus(review:any){
 if(review?.differences?.length)return 'difference';
 if(!review?.facts||review.facts.ambiguous||!['account','reference','amount','date'].every(k=>review.facts[k]))return 'checkSlip';
 return 'slipMatched';
}
// A reviewed or pending statement can flag a discrepancy. Only the approval
// transaction in ledger.ts can turn an independently verified line into funds.
export async function bankDifferences(c:any,cipher:any,co:string){
 const pending=(await c.query(`select id,holder_id,bank_account_id,amount,effective_on::text as date,payload_cipher
    from ab.finance_deposits where company_id=$1 and status='Review'`,[co])).rows;
 if(!pending.length)return [];
 const lines=(await c.query(`select st.bank_account_id,l.reference,l.amount,l.effective_on::text as date,l.entry_id
   from ab.finance_statements st join ab.finance_statement_lines l on l.statement_id=st.id
   where st.company_id=$1 and st.bank_account_id is not null and st.status in ('Review','Approved')
   and st.period_to>=(select min(effective_on) from ab.finance_deposits where company_id=$1 and status='Review')`,[co])).rows;
 const byRef=new Map<string,any[]>();
 const key=(account:string,ref:string)=>account+':'+String(ref||'').normalize('NFKC').trim().toUpperCase();
 for(const line of lines){
  const id=key(line.bank_account_id,line.reference);
  if(!byRef.has(id))byRef.set(id,[]);
  byRef.get(id)!.push(line);
 }
 return pending.map((p:any)=>{
  const details=cipher.open(p.payload_cipher);
  const candidates=byRef.get(key(p.bank_account_id,details.reference))||[];
  const mismatch=candidates.length>1||candidates.some(l=>l.entry_id||l.date!==p.date||L.units(l.amount)!==L.units(p.amount));
  return {id:p.id,holder_id:p.holder_id,dueOn:p.date,mismatch,exception:mismatch||slipStatus(details.receiptReview)!=='slipMatched'};
 });
}
export async function depositCases(c:any,cipher:any,m:any,co:string,date=today()){
 const rows=(await cashAging(c,cipher,co,date,true)).filter((r:any)=>r.overdue);
 for(const item of await bankDifferences(c,cipher,co))if(item.exception)rows.push(item);
 if(!rows.length)return [];
 const sites=(await c.query('select value from ab.settings where key=$1',['ledger:collection-sites'])).rows[0];
 const active=sites?activeSites(cipher.open(sites.value.cipher),date):[];
 const users=m.state.users.filter((u:any)=>u.status==='Active');
 const managers=new Map<string,string>();
 if((await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok){
  for(const e of(await c.query("select user_id,manager_id from ab.hr_employees where company_id=$1 and state in ('Active','Notice','OnLeave') and user_id is not null and manager_id is not null",[co])).rows)
   managers.set(e.user_id,e.manager_id);
 }
 const cases=[];
 for(const r of rows){
  const manager=managers.get(r.holder_id)||users.find((u:any)=>u.id===r.holder_id)?.managerId;
  const receiver=active.find(a=>a.siteId===r.siteId&&a.companyIds.includes(co))?.currentId;
  const recipients=users.filter((u:any)=>{
   const can=(right:string)=>financeRight({...m,actor:u},'ledger_'+right,co);
   return u.roleId==='owner'||can('audit')||can('deposit_verify')||
    (u.id===r.holder_id&&(can('deposit')||can('collect')||can('receive')||can('view')))||
    (u.id===manager&&can('view'))||(u.id===receiver&&eligible(m,co,u.id));
  }).map((u:any)=>u.id);
  cases.push({id:r.id,companyId:co,dueOn:r.dueOn,holder:r.holder_id,recipients,
   action:r.exception?'ledger:deposit_exception':'ledger:deposit_overdue'});
 }
 return cases;
}
export async function syncDeposits(c:any,cipher:any,m:any,s:any,co:string,date=today()){
 let count=0;
 for(const row of await depositCases(c,cipher,m,co,date)){
  const result=await c.query(`insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)
    select gen_random_uuid(),$1,$2,u,$3,$4,$5 from unnest($6::uuid[]) u
    on conflict(tenant_id,user_id,event_key) do nothing`,
    [s.tenant_id,co,row.action,row.action+':'+row.id+':'+row.holder,row.id,row.recipients]);
  count+=result.rowCount;
 }
 return count;
}
export async function myDepositCases(c:any,cipher:any,m:any,companyId?:string){
 if(!(await c.query("select to_regclass('ab.finance_deposits') ok")).rows[0].ok)return [];
 const rows=[];
 for(const co of m.state.companies){
  if((companyId&&co.id!==companyId)||co.status!=='Active'||!['view','audit','deposit_verify','collect','deposit','receive'].some(p=>financeRight(m,'ledger_'+p,co.id)))continue;
  for(const row of await depositCases(c,cipher,m,co.id))if(row.recipients.includes(m.actor.id))
   rows.push({id:row.id+':'+row.holder,sourceId:row.id,companyId:co.id,dueOn:row.dueOn,action:row.action});
 }
 return rows;
}

// Narrow write only. No bank browsing, document listing or version replacement.
export async function canAttachSlip(c:any,cipher:any,m:any,bankId:string){
 const bank=m.state.bankAccounts.find((b:any)=>b.id===bankId&&b.status==='Active');
 if(!bank||!financeRight(m,'ledger_deposit',bank.companyId))return false;
 const {local}=await collectionSettings(c,cipher,bank.companyId);
 if(local.depositBankAccountId&&local.depositBankAccountId!==bankId)return false;
 const held=await siteBalances(c,cipher,bank.companyId,m.actor.id);
 return held.some((r:any)=>r.depositable&&r.currency===bank.currency);
}
