import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {audit} from './data.js';
import {financeRight} from './finance.js';
import {today} from './vehicle-domain.js';
import {L} from './ledger-domain.js';

const key='ledger:collection-sites';
const ids=z.array(z.uuid()).max(500).refine(a=>new Set(a).size===a.length);
const input=z.object({
 name:z.string().trim().min(1).max(120),unitIds:ids,companyIds:ids,
 effectiveOn:z.iso.date(),receiverId:z.uuid(),substituteId:z.uuid().optional(),
 substituteUntil:z.iso.date().optional(),previousId:z.uuid().optional(),includeFuture:z.boolean().optional()
}).strict();
type Assignment=z.infer<typeof input>&{id:string;siteId:string};
export function activeSites(history:Assignment[],date:string){
 const latest=new Map<string,Assignment>();
 for(const a of history)if(a.effectiveOn<=date)latest.set(a.siteId,a);
 return [...latest.values()].map(a=>({...a,currentId:a.substituteId&&a.substituteUntil!>=date?a.substituteId:a.receiverId}));
}
export function eligible(m:any,co:string,id:string){
 const user=m.state.users.find((u:any)=>u.id===id);
 return !!user&&['ledger_receive','ledger_deposit'].every(right=>financeRight({...m,actor:user},right,co));
}
async function history(c:any,cipher:any,s:any):Promise<Assignment[]>{
 const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',[s.tenant_id,key])).rows[0];
 return row?cipher.open(row.value.cipher):[];
}
const normalized=(v:string)=>v.normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
async function siteHistory(c:any,cipher:any,m:any,s:any){
 const list=await history(c,cipher,s);
 return list.map((a:Assignment&{knownCompanies?:string[]})=>{
  if(!a.includeFuture||!a.knownCompanies)return a;
  const added=m.state.companies.filter((co:any)=>co.status==='Active'&&!a.companyIds.includes(co.id)&&!a.knownCompanies!.includes(co.id)
   &&eligible(m,co.id,a.receiverId)&&(!a.substituteId||(a.substituteUntil||'')<today()||eligible(m,co.id,a.substituteId)));
  return {...a,companyIds:[...a.companyIds,...added.map((co:any)=>co.id)]};
 });
}
export async function assignSite(c:any,cipher:any,m:any,s:any,body:unknown){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 const d=input.parse(body);
 requireOk(d.companyIds.length&&d.companyIds.every(id=>m.state.companies.some((co:any)=>co.id===id&&co.status==='Active')),422,'invalidReference');
 requireOk(d.unitIds.every(id=>m.state.departments.some((u:any)=>u.id===id&&u.status==='Active')),422,'invalidReference');
 requireOk(d.effectiveOn>=today()&&!!d.substituteId===!!d.substituteUntil&&
  (!d.substituteId||(d.substituteId!==d.receiverId&&d.substituteUntil!>=d.effectiveOn)),422,'invalidDate');
 for(const co of d.companyIds)requireOk(eligible(m,co,d.receiverId)&&(!d.substituteId||eligible(m,co,d.substituteId)),403,'siteReceiverDenied');
 await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+key]);
 const list=await history(c,cipher,s);
 const last=list.filter(a=>normalized(a.name)===normalized(d.name)).at(-1);
 requireOk(last?.id===d.previousId&&(!last||last.effectiveOn<d.effectiveOn),409,'siteConflict');
 const includeFuture=d.includeFuture&&m.state.companies.every((x:any)=>x.status!=='Active'||d.companyIds.includes(x.id));
 const entry={...d,...(includeFuture?{knownCompanies:m.state.companies.filter((x:any)=>x.status==='Active').map((x:any)=>x.id)}:{}),id:randomUUID(),siteId:last?.siteId||randomUUID()};
 list.push(entry);
 // A successor ends the preceding assignment on the previous UAE calendar day.
 for(const date of new Set(list.map(a=>a.effectiveOn).filter(date=>date>=d.effectiveOn))){
  const units=activeSites(list,date).flatMap(a=>a.unitIds);
  requireOk(new Set(units).size===units.length,409,'siteConflict');
 }
 await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
  [s.tenant_id,key,{cipher:cipher.seal(list)}]);
 await audit(c,s.tenant_id,s.user_id,'collection_site_assigned','organization',s.tenant_id,[entry.siteId,entry.id]);
 return entry;
}
export async function siteContext(c:any,cipher:any,m:any,s:any,includeSetup=false){
 const list=await siteHistory(c,cipher,m,s);
 const units=new Set<string>(m.actor.departmentIds||[]);
 if(list.length&&(await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok){
  for(const r of (await c.query("select department_id,payload_cipher from ab.hr_employees where user_id=$1 and tenant_id=$2 and state in ('Active','Notice','OnLeave')",[s.user_id,s.tenant_id])).rows){
   units.add(r.department_id);
   for(const id of cipher.open(r.payload_cipher).additionalDepartmentIds||[])units.add(id);
  }
 }
 const date=today();
 const active=activeSites(list,date);
 const home=active.filter(a=>a.unitIds.some(id=>units.has(id)));
 // A removed company can settle existing custody only. Never offer a retired link for new cash.
 const options=(co:string,heldIds:string[]=[])=>activeSites(list.filter(a=>a.companyIds.includes(co)),date)
  .filter(a=>heldIds.includes(a.siteId)||active.some(current=>current.id===a.id)).map(a=>({
  id:a.siteId,name:a.name,receiverId:eligible(m,co,a.currentId)?a.currentId:null,
  home:home.length===1&&home[0].siteId===a.siteId
 }));
 const setup=includeSetup&&m.actor.roleId==='owner'?{
  date,assignments:list,units:m.state.departments.filter((u:any)=>u.status==='Active').map(({id,name}:any)=>({id,name})),
  companies:m.state.companies.filter((co:any)=>co.status==='Active').map((co:any)=>({id:co.id,name:co.arabicName||co.englishName})),
  people:m.state.users.filter((u:any)=>u.status==='Active').map((u:any)=>({id:u.id,name:u.nameAr||u.nameEn||u.username,
   companies:m.state.companies.filter((co:any)=>eligible(m,co.id,u.id)).map((co:any)=>co.id)})).filter((u:any)=>u.companies.length)
 }:undefined;
 const forCollection=(co:string,id?:string):{siteId:string,siteReceiverId:string}|undefined=>{
  const choices=options(co);
  // Preserve legacy routes only for companies never activated at a site.
  requireOk(choices.length||!list.some(a=>a.effectiveOn<=date&&a.companyIds.includes(co)),422,'collectionSiteRequired');
  return collectionSite(choices,id);
 };
 return {options,setup,forCollection};
}
export function collectionSite(options:ReturnType<Awaited<ReturnType<typeof siteContext>>['options']>,id?:string){
 if(!options.length&&!id)return;
 const site=options.find(a=>id?a.id===id:a.home);
 requireOk(site,422,'collectionSiteRequired');
 requireOk(site.receiverId,403,'siteReceiverDenied');
 return {siteId:site.id,siteReceiverId:site.receiverId};
}

// Use the receipt's original location even after an employee changes work units.
export async function siteBalances(c:any,cipher:any,co:string,holder:string){
 const rows=(await c.query(`select r.id,r.holder_id,r.payload_cipher,m.currency,sum(m.amount)::text amount,min(m.created_at) since
  from ab.finance_custody_moves m join ab.finance_receipts r on r.id=m.receipt_id
  where m.company_id=$1 and m.holder_id=$2 and r.kind='cash'
  group by r.id,m.currency having sum(m.amount)>0 order by since,r.id`,[co,holder])).rows;
 return rows.map((r:any)=>{
  const data=r.payload_cipher?cipher.open(r.payload_cipher):{};
  return {id:r.id,currency:r.currency,amount:r.amount,siteId:data.siteId||null,
   depositable:!data.siteId||holder!==r.holder_id||holder===data.siteReceiverId};
 });
}
export function selectCash(rows:any[],amount:string){
 let left=L.units(amount);
 const selected=[];
 for(const row of rows){
  if(!left)break;
  const take=L.units(row.amount)<left?L.units(row.amount):left;
  selected.push({receiptId:row.id,amount:L.money(take)});
  left-=take;
 }
 requireOk(!left,409,'insufficientCustody');
 return selected;
}

// Project one physical till per location from its original RVs. Never add
// the collection and the transfer of the same money as two balances.
export async function siteCashSummary(c:any,cipher:any,m:any,s:any,selected:string){
 const list=await siteHistory(c,cipher,m,s);
 const visible=m.state.companies.filter((x:any)=>financeRight(m,'ledger_view',x.id)&&
  (financeRight(m,'ledger_audit',x.id)||financeRight(m,'ledger_fund_manage',x.id)));
 if(!visible.some((x:any)=>x.id===selected)||!list.length)return [];
 const sites=activeSites(list,today()).filter(a=>a.companyIds.includes(selected));
 if(!sites.length)return [];
 const rows=(await c.query(`select r.company_id,r.holder_id collector,r.payload_cipher,
   mv.holder_id,mv.currency,sum(mv.amount)::text amount
   from ab.finance_custody_moves mv join ab.finance_receipts r on r.id=mv.receipt_id
    and r.company_id=mv.company_id and r.currency=mv.currency
   where r.kind='cash' and mv.company_id=any($1::uuid[])
   group by r.id,mv.holder_id,mv.currency having sum(mv.amount)>0`,[visible.map((x:any)=>x.id)])).rows;
 const grouped=new Map<string,any[]>();
 for(const row of rows){
  const snapshot=row.payload_cipher&&cipher.open(row.payload_cipher);
  if(!snapshot?.siteId)continue;
  if(!grouped.has(snapshot.siteId))grouped.set(snapshot.siteId,[]);
  grouped.get(snapshot.siteId)!.push({...row,receiver:snapshot.siteReceiverId});
 }
 const funds=new Map<string,any>();
 for(const site of sites){
  const add=(currency:string,co:string)=>{
   const key=site.siteId+':'+currency;
   if(!funds.has(key))funds.set(key,{siteId:site.siteId,name:site.name,currency,total:'0.000',companies:[]});
   const fund=funds.get(key);
   let entry=fund.companies.find((x:any)=>x.companyId===co);
   if(!entry){
    const company=visible.find((x:any)=>x.id===co);
    entry={companyId:co,nameAr:company.arabicName,nameEn:company.englishName,balance:'0.000',withCollectors:'0.000'};
    fund.companies.push(entry);
   }
   return {fund,entry};
  };
  for(const co of site.companyIds)if(visible.some((x:any)=>x.id===co))add('AED',co);
  for(const row of grouped.get(site.siteId)||[]){
   const {fund,entry}=add(row.currency,row.company_id);
   const received=row.holder_id!==row.collector||row.holder_id===row.receiver;
   const field=received?'balance':'withCollectors';
   entry[field]=L.money(L.units(entry[field])+L.units(row.amount));
   if(received)fund.total=L.money(L.units(fund.total)+L.units(row.amount));
  }
 }
 return [...funds.values()];
}
