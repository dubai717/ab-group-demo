import {requireOk} from './core.js';
import {financeRight} from './finance.js';
import {balance,event} from './ledger-domain.js';
import {centralCashFund} from './central-cash-fund.js';
import {pendingInvestorAmounts,investorFundingOverview,investorProfileData,investorRegistryReady} from './investor-registry.js';
import {investorStatement} from './investors.js';
import {V} from './vehicle-domain.js';

const prefix='ledger:fund-investor:';
export async function fundAssignments(c:any):Promise<Map<string,string>>{
 const rows=await c.query("select key,value->>'investorId' investor from ab.settings where key like $1 and value->>'investorId' is not null",[prefix+'%']);
 return new Map(rows.rows.map((r:any)=>[r.key.slice(prefix.length),r.investor]));
}

export async function assignInvestorFund(c:any,cipher:any,m:any,s:any,fundId:string,investorId:string|null){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 const fund=(await c.query("select * from ab.finance_funds where id=$1 and active and kind='cash' for update",[fundId])).rows[0];
 requireOk(fund&&financeRight(m,'ledger_fund_manage',fund.company_id),403,'fundScopeDenied');
 const before=(await fundAssignments(c)).get(fundId)||null;
 if(investorId){
  requireOk((await centralCashFund(c))?.id!==fundId,409,'centralFundDedicated');
  const profile=(await c.query('select * from ab.investor_profiles where id=$1',[investorId])).rows[0];
  requireOk(profile&&(await investorProfileData(c,cipher,profile)).status==='Active',422,'investorInactive');
 }
 if(before!==investorId){
  await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
   [s.tenant_id,prefix+fundId,{investorId}]);
  await event(c,cipher,s,fund.company_id,fundId,'cash_fund_investor_assigned',{investorId:before},{investorId});
 }
 return {saved:true};
}

// An accepted reservation belongs to this request and is already deducted from free capital.
export async function availableForRequest(c:any,cipher:any,r:any,p:any,lock=false){
 const agreement=(await c.query("select * from ab.investor_agreements where id=$1 and investor_id=$2 and currency=$3 and state='Active'"+
  (lock?' for update':''),[p.investorAgreementId,p.investorId,p.currency])).rows[0];
 requireOk(agreement,409,'investorFundingAcceptanceRequired');
 const {capital}=await investorStatement(c,cipher,agreement);
 const own=(await c.query(`select amount::text from ab.investor_funding_requests where agreement_id=$1 and request_id=$2
  and state='Accepted' and financing_state='Active' and not direct_cash`,[agreement.id,r.id])).rows[0];
 return V.units(capital.unusedAfterReservations)+V.units(own?.amount||'0');
}

async function movements(c:any,cipher:any,investor:string){
 const rows=(await c.query(`select r.company_id,r.request_number,v.currency,v.amount::text,v.payload_cipher,
  s.number agreement_number,av.version,central.number central_number,op.reference
  from ab.investor_funding_requests f join ab.investor_agreements a on a.id=f.agreement_id
  join ab.vehicle_requests r on r.id=f.request_id join ab.vehicle_funds v on v.request_id=r.id
  left join ab.investor_funding_versions fv on fv.funding_id=f.id
  left join ab.investor_agreement_versions av on av.id=fv.version_id
  left join ab.investor_agreement_series s on s.id=av.series_id
  left join ab.finance_operations op on op.id=v.payment_operation_id
  left join ab.finance_journals central on central.source_key='vehicle-cash-draft:'||r.id::text||':central' and central.status='Posted'
  where a.investor_id=$1 order by v.created_at desc`,[investor])).rows;
 const payments=rows.map((row:any)=>({row,d:cipher.open(row.payload_cipher)}));
 const ids=payments.map(({d}:any)=>d.cashJournalId).filter(Boolean);
 const journals=new Map((await c.query('select id,number from ab.finance_journals where id=any($1::uuid[]) and status=$2',[ids,'Posted'])).rows.map((j:any)=>[j.id,j.number]));
 const result=[];
 for(const {row,d} of payments){
  const journal=journals.get(d.cashJournalId);
  result.push({kind:'payment',companyId:row.company_id,currency:row.currency,amount:row.amount,date:d.date,request:row.request_number,
   agreement:row.agreement_number,version:row.version,reference:d.paymentReference||row.reference||(journal?'JRN-'+journal:null),
   journal,centralJournal:row.central_number});
 }
 const deposits=await c.query(`select o.company_id,o.currency,o.amount::text,o.effective_on::text,o.reference,s.number
  from ab.investor_capital_links l join ab.finance_operations o on o.id=l.operation_id
  join ab.investor_agreements a on a.id=l.agreement_id
  left join ab.investor_agreement_series s on s.agreement_id=a.id
  where a.investor_id=$1 and o.kind='receipt' and o.status='Approved'`,[investor]);
 for(const row of deposits.rows)result.push({kind:'deposit',companyId:row.company_id,currency:row.currency,amount:row.amount,
  date:row.effective_on,reference:row.reference,agreement:row.number});
 const releases=await c.query(`select p.amount::text,p.effective_on::text,r.company_id,r.request_number,a.currency,s.number,v.version
  from ab.investor_principal_releases p join ab.investor_funding_requests f on f.id=p.funding_id
  join ab.vehicle_requests r on r.id=f.request_id join ab.investor_agreements a on a.id=f.agreement_id
  left join ab.investor_funding_versions fv on fv.funding_id=f.id
  left join ab.investor_agreement_versions v on v.id=fv.version_id
  left join ab.investor_agreement_series s on s.id=v.series_id
  where a.investor_id=$1 and not exists(select 1 from ab.investor_principal_release_reversals x where x.release_id=p.id)`,[investor]);
 for(const row of releases.rows)result.push({kind:'release',companyId:row.company_id,currency:row.currency,amount:row.amount,
  date:row.effective_on,request:row.request_number,agreement:row.number,version:row.version});
 result.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 return result;
}

export async function fundingBalances(c:any,cipher:any,m:any){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 const central=await centralCashFund(c),links=await fundAssignments(c);
 const funds=[],investors=[],profiles=[];
 for(const f of (await c.query("select * from ab.finance_funds where active and kind='cash' order by currency,name,id")).rows){
  if(!financeRight(m,'ledger_view',f.company_id))continue;
  funds.push({id:f.id,name:f.name,companyId:f.company_id,currency:f.currency,posted:V.money(await balance(c,f.chart_id)),
   central:f.id===central?.id,investorId:links.get(f.id)||null});
 }
 if(await investorRegistryReady(c)){
  const people=(await c.query('select * from ab.investor_profiles order by created_at,id')).rows;
  const pending=people.length?await pendingInvestorAmounts(c,cipher,people[0].tenant_id):new Map();
  for(const profile of people){
   const data=await investorProfileData(c,cipher,profile);
   const person={id:profile.id,nameAr:data.nameAr,nameEn:data.nameEn,active:data.status==='Active'};
   profiles.push(person);
   const agreements=[];
   for(const a of (await c.query('select * from ab.investor_agreements where investor_id=$1',[profile.id])).rows){
    agreements.push({...a,statement:await investorStatement(c,cipher,a)});
   }
   const overview=await investorFundingOverview(c,cipher,profile,agreements,pending);
   const activity=await movements(c,cipher,profile.id);
   if(!overview.length)investors.push({...person,currency:'',activity:[]});
   for(const {currency,unpaid} of overview){
    const capital=agreements.filter(a=>a.currency===currency).map(a=>a.statement.capital);
    const total=(field:string)=>V.money(capital.reduce((n,a)=>n+V.units(a[field]||'0'),0n));
    investors.push({...person,currency,unpaid,deposited:total('received'),spent:total('financed'),
     recovered:total('recoveredFromInstallments'),recycled:total('recycled'),reserved:total('reservedForFunding'),
     available:total('unusedAfterReservations'),activity:activity.filter(item=>item.currency===currency)});
   }
  }
 }
 return {funds,investors,profiles};
}
