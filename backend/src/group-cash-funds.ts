import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {audit} from './data.js';
import {L, config, event} from './ledger-domain.js';

const settingsKey='ledger:group-cash-fund';
const money=z.string().regex(/^\d{1,15}(\.\d{1,3})?$/);
const blankToNull=(value:unknown)=>typeof value==='string'?value.trim()||null:value??null;
export const fundLimits={
 ceiling:z.preprocess(blankToNull,money.refine(value=>L.units(value)>0n).nullable()),
 threshold:z.preprocess(blankToNull,money.nullable())
};

export async function checkFundLimits(c:any,{ceiling,threshold}:{ceiling:string|null;threshold:string|null}){
 if(ceiling!==null&&threshold!==null){
  requireOk(L.units(threshold)<=L.units(ceiling),422,'amountMismatch');
  return;
 }
 // An older schema must not turn missing amounts into legacy defaults.
 const cols=await c.query(`select 1 from pg_attribute where attrelid='ab.finance_funds'::regclass
  and attname in ('ceiling','threshold') and not attnotnull and not attisdropped`);
 requireOk(cols.rowCount===2,503,'fundLimitsSchemaPending');
}

export const groupCashFundInput=z.object({
 name:z.string().trim().min(1).max(200),
 holderId:z.uuid(),
 definitionId:z.uuid(),
 currency:z.string().regex(/^[A-Z]{3}$/),
 ...fundLimits,
 companyIds:z.array(z.uuid()).max(500),
 autoApply:z.boolean()
}).strict();

type Defaults=z.infer<typeof groupCashFundInput>;
const accountChoicesSQL=`select a.id,a.code,a.name_ar,a.name_en,array_agg(distinct ch.currency order by ch.currency) currencies
 from ab.finance_accounts a join ab.finance_chart ch on ch.definition_id=a.id
 where a.active and a.kind='asset' and ch.active and ch.kind='asset' and ch.bank_account_id is null
 and not exists(select 1 from ab.settings where key='ledger-account-local:'||a.id::text)
 and not exists(select 1 from ab.finance_chart bank where bank.definition_id=a.id and bank.bank_account_id is not null)
 group by a.id,a.code,a.name_ar,a.name_en order by a.code`;

async function settings(c:any,cipher:any):Promise<Defaults|null>{
 const row=(await c.query('select value from ab.settings where key=$1',[settingsKey])).rows[0];
 return row?cipher.open(row.value.cipher):null;
}

async function save(c:any,cipher:any,s:any,defaults:Defaults){
 await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
  [s.tenant_id,settingsKey,{cipher:cipher.seal(defaults)}]);
}

async function lock(c:any,s:any){
 await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':'+settingsKey]);
}

export async function lockCashFunds(c:any,companyId:string,currency:string){
 await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['company-cash-fund:'+companyId+':'+currency]);
}

async function inspectCompany(c:any,cipher:any,companyId:string,d:Defaults){
 const fund=(await c.query(`select f.id,f.holder_id,f.chart_id from ab.finance_funds f
  join ab.finance_chart ch on ch.id=f.chart_id and ch.company_id=f.company_id and ch.currency=f.currency
  left join ab.finance_accounts definition on definition.id=ch.definition_id
  where f.company_id=$1 and f.currency=$2 and f.kind='cash' and f.active
  and ch.active and ch.kind='asset' and ch.bank_account_id is null and definition.active is distinct from false
  order by f.created_at,f.id limit 1`,[companyId,d.currency])).rows[0];
 const cash=fund||(await c.query(`select ch.id chart_id from ab.finance_chart ch join ab.finance_accounts a on a.id=ch.definition_id
  where ch.company_id=$1 and ch.currency=$2 and ch.definition_id=$3 and ch.kind='asset'
  and a.active and a.kind='asset' and ch.active and ch.bank_account_id is null`,[companyId,d.currency,d.definitionId])).rows[0];
 const missing:string[]=[];
 if(!cash)missing.push('cashAccount');
 else if(!fund&&(await c.query('select 1 from ab.finance_funds where chart_id=$1',[cash.chart_id])).rowCount)missing.push('cashAccountInUse');
 const {custodyAccountId}=await config(c,cipher,companyId);
 const custody=(await c.query(`select ch.id from ab.finance_chart ch left join ab.finance_accounts a on a.id=ch.definition_id
  where ch.id=$1 and ch.company_id=$2 and ch.currency=$3 and ch.active and ch.kind='asset'
  and ch.bank_account_id is null and a.active is distinct from false`,[custodyAccountId||null,companyId,d.currency])).rows[0];
 if(!custody||custody.id===cash?.chart_id)missing.push('custodyAccount');
 const holderId=fund?.holder_id||d.holderId;
 const holder=(await c.query(`select 1 from ab.users u where u.id=$1 and u.status='Active'
  and (u.role_id='owner' or exists(select 1 from ab.user_companies uc where uc.user_id=u.id and uc.company_id=$2))`,[holderId,companyId])).rowCount;
 if(!holder)missing.push('holder');
 return {companyId,fundId:fund?.id??null,chartId:cash?.chart_id??null,missing};
}

async function provision(c:any,cipher:any,s:any,companyId:string,d:Defaults){
 await lockCashFunds(c,companyId,d.currency);
 const result=await inspectCompany(c,cipher,companyId,d);
 if(result.fundId||result.missing.length)return result;
 const id=randomUUID();
 await c.query(`insert into ab.finance_funds(id,tenant_id,company_id,name,kind,holder_id,chart_id,currency,ceiling,threshold,created_by)
  values($1,$2,$3,$4,'cash',$5,$6,$7,$8,$9,$10)`,
  [id,s.tenant_id,companyId,d.name,d.holderId,result.chartId,d.currency,d.ceiling,d.threshold,s.user_id]);
 await event(c,cipher,s,companyId,id,'group_cash_fund_created',null,{chartId:result.chartId,currency:d.currency,holderId:d.holderId});
 return {...result,fundId:id};
}

export async function groupCashFundView(c:any,cipher:any,m:any){
 const defaults=await settings(c,cipher);
 const companies=m.state.companies.filter((co:any)=>co.status==='Active').map((co:any)=>({
  id:co.id,nameAr:co.arabicName,nameEn:co.englishName,license:co.tradeLicenseNumber
 }));
 const readiness=[];
 if(defaults)for(const co of companies)if(defaults.companyIds.includes(co.id)){
  readiness.push(await inspectCompany(c,cipher,co.id,defaults));
 }
 const accounts=(await c.query(accountChoicesSQL)).rows;
 const holders=m.state.users.filter((u:any)=>u.status==='Active'&&!['investor','customer'].includes(u.roleId))
  .map((u:any)=>({id:u.id,nameAr:u.nameAr||u.fullName||u.username,nameEn:u.nameEn||u.fullName||u.username}));
 return {defaults,companies,accounts,holders,readiness};
}

export async function applyGroupCashFunds(c:any,cipher:any,m:any,s:any,input:unknown){
 const parsed=groupCashFundInput.parse(input);
 requireOk(parsed.companyIds.length||parsed.autoApply,422,'invalidReference');
 await checkFundLimits(c,parsed);
 requireOk(m.state.users.some((u:any)=>u.id===parsed.holderId&&u.status==='Active'&&!['investor','customer'].includes(u.roleId)),422,'invalidReference');
 const accounts=(await c.query(accountChoicesSQL)).rows;
 requireOk(accounts.some((a:any)=>a.id===parsed.definitionId&&a.currencies.includes(parsed.currency)),422,'accountMappingRequired');
 const companyIds=[...new Set(parsed.companyIds)].sort();
 requireOk(companyIds.every(id=>m.state.companies.some((co:any)=>co.id===id&&co.status==='Active')),422,'inactiveCompany');
 const defaults={...parsed,companyIds};
 await lock(c,s);
 await save(c,cipher,s,defaults);
 const readiness=[];
 for(const companyId of companyIds)readiness.push(await provision(c,cipher,s,companyId,defaults));
 await audit(c,s.tenant_id,s.user_id,'group_cash_fund_defaults_saved','organization',s.tenant_id,Object.keys(defaults));
 return {saved:true,readiness};
}

export async function provisionActivatedCompanyCashFund(c:any,cipher:any,s:any,companyId:string){
 if(!(await c.query("select to_regclass('ab.finance_funds') ok")).rows[0].ok)return;
 await lock(c,s);
 const defaults=await settings(c,cipher);
 if(!defaults?.autoApply)return;
 if(!defaults.companyIds.includes(companyId)){
  defaults.companyIds=[...defaults.companyIds,companyId];
  await save(c,cipher,s,defaults);
 }
 await provision(c,cipher,s,companyId,defaults);
}

export async function retryTrackedCompanyCashFund(c:any,cipher:any,s:any,companyId:string){
 await lock(c,s);
 const defaults=await settings(c,cipher);
 if(!defaults?.companyIds.includes(companyId))return;
 const active=(await c.query("select 1 from ab.companies where id=$1 and data->>'status'='Active'",[companyId])).rowCount;
 if(active)await provision(c,cipher,s,companyId,defaults);
}
