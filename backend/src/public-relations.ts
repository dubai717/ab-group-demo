import {randomUUID} from 'node:crypto';
import {requireOk} from './core.js';
import {audit} from './data.js';
import {auditHR,taskEvent} from './personnel-domain.js';

const names=(d:any)=>[d.name,d.nameAr,d.nameEn].map(n=>String(n||'').normalize('NFKC').replace(/[\u200e\u200f]/g,'').trim().toLowerCase().replace(/\s+/g,' '));
export const government=(d:any)=>names(d).some(n=>['العلاقات الحكومية','government relations','governmental relations'].includes(n));
const publicUnit=(d:any)=>names(d).some(n=>['العلاقات العامة','public relations'].includes(n));
const replace=(ids:string[],from:string,to:string)=>[...new Set(ids.map(id=>id===from?to:id))];

async function moveLinks(c:any,s:any,cipher:any,from:string,to:string){
 const affected=new Set<string>();
 for(const e of (await c.query("select * from ab.hr_employees where state in ('Active','OnLeave','Notice') order by id for update")).rows){
  const before=cipher.open(e.payload_cipher);
  if(e.department_id!==from&&!before.additionalDepartmentIds?.includes(from))continue;
  const departmentId=e.department_id===from?to:e.department_id;
  const after={...before,departmentId,additionalDepartmentIds:replace(before.additionalDepartmentIds||[],from,to).filter(id=>id!==departmentId)};
  await c.query('update ab.hr_employees set department_id=$2,payload_cipher=$3,revision=revision+1 where id=$1',[e.id,departmentId,cipher.seal(after)]);
  await auditHR(c,cipher,s,e,'employee_updated',before,after);
 }
 for(const u of (await c.query('update ab.user_departments set active=false where department_id=$1 and active returning user_id',[from])).rows){
  affected.add(u.user_id);
  await c.query('insert into ab.user_departments(tenant_id,user_id,department_id,active) values($1,$2,$3,true) on conflict(user_id,department_id) do update set active=true',[s.tenant_id,u.user_id,to]);
 }
 for(const g of (await c.query("update ab.permission_grants set revoked_at=now() where scope_type='department' and department_id=$1 and revoked_at is null returning *",[from])).rows){
  affected.add(g.user_id);
  await c.query(`insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,department_id,delegable)
   select $1,$2,$3,$4,$5,'department',$6,$7 where not exists(select 1 from ab.permission_grants
    where user_id=$3 and permission_id=$5 and department_id=$6 and revoked_at is null and (delegable or not $7))`,
   [randomUUID(),s.tenant_id,g.user_id,g.issuer_id,g.permission_id,to,g.delegable]);
 }
 await c.query('update ab.users set revision=revision+1 where id=any($1::uuid[])',[[...affected]]);
 const tasks=await c.query("update ab.tasks set source_id=$2,revision=revision+1 where source_type='department' and source_id=$1 and state not in ('Completed','Closed') returning id",[from,to]);
 for(const r of tasks.rows)await taskEvent(c,cipher,s,r.id,'department_moved',{from,to});
 for(const prefix of ['dashboard-owner-department:','dashboard-department:']){
  await c.query('insert into ab.settings(tenant_id,key,value) select tenant_id,$2,value from ab.settings where key=$1 on conflict(tenant_id,key) do nothing',[prefix+from,prefix+to]);
 }
 for(const {key,value} of (await c.query("select key,value from ab.settings where key='personnel-positions' or key like 'dashboard-security-%' for update")).rows){
  const next=key==='personnel-positions'?value.map((p:any)=>p.departmentId===from&&p.status!=='Inactive'?{...p,departmentId:to,revision:(p.revision||1)+1}:p):
   value.departmentIds?.includes(from)?{...value,departmentIds:replace(value.departmentIds,from,to)}:value;
  if(JSON.stringify(next)!==JSON.stringify(value))await c.query('update ab.settings set value=$2 where key=$1',[key,JSON.stringify(next)]);
 }
}

export async function unify(c:any,s:any,cipher:any,rows:any[],types:any[]){
 const type=types.find(d=>publicUnit(d)&&d.status==='Active');
 requireOk(type,409,'invalidDepartmentType');
 const sources=rows.filter(government);
 const save=async(id:string,value:any)=>c.query('insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',[s.tenant_id,'department-profile:'+id,value]);
 for(const source of sources){
  const matches=rows.filter(d=>d.id!==source.id&&publicUnit(d)&&d.scope===source.scope&&(d.scope==='group'||d.companyId===source.companyId));
  const target=matches[0];
  requireOk(matches.length<=1&&(!target||target.status==='Active'&&target.companyId===source.companyId),409,'departmentScopeConflict');
  const before=async(id:string)=>(await c.query('select value from ab.settings where key=$1 for update',['department-profile:'+id])).rows[0]?.value||{};
  const original=await before(source.id);
  const profile={...original,revision:source.revision+1};
  const dest=target?.id||source.id;
  await c.query('insert into ab.settings(tenant_id,key,value) values($1,$2,$3)',[s.tenant_id,'department-history:'+source.id,{source,dest,actor:s.user_id,at:new Date()}]);
  if(target){
   for(const field of ['managerId','managerEmployeeId'])requireOk(!target[field]||!source[field]||target[field]===source[field],409,'departmentManagerConflict');
   await moveLinks(c,s,cipher,source.id,dest);
   if(source.status==='Active'){
    const managerId=target.managerId||source.managerId||null,managerEmployeeId=target.managerEmployeeId||source.managerEmployeeId||null;
    await c.query('update ab.departments set manager_id=$2 where id=$1',[dest,managerId]);
    Object.assign(target,{managerId,managerEmployeeId,revision:target.revision+1});
    await save(dest,{...await before(dest),managerId,managerEmployeeId,revision:target.revision});
   }
   await save(source.id,{...profile,status:'Inactive',mergedInto:dest});
  }else{
   // Preserve the unit ID and its company when only the approved PR type exists.
   const identity={nameAr:'العلاقات العامة',nameEn:'Public relations',typeCode:type.code,code:type.code};
   await c.query('update ab.departments set name=$2 where id=$1',[source.id,identity.nameAr]);
   await save(source.id,{...profile,...identity});
   Object.assign(source,identity,{name:identity.nameAr,revision:profile.revision});
  }
  await audit(c,s.tenant_id,s.user_id,'department_unified','department',source.id,['department-history:'+source.id,dest]);
 }
 return {count:sources.length};
}
