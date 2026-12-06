import {companyJobScope,employeeJob,employeeJobPlan,enrollmentSummary,jobPermissionStore,registerJobPermissions,saveEmployeeJobPlan} from './job-permissions.js';
import {assignedFollowup,collectorEligibility,receiptPermission} from './collector-access.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {audit,assertRevision} from './data.js';
const scope=z.object({type:z.enum(['group','company','department','reports']),id:z.string().max(100)}).strict();
const changes=z.object({revision:z.number().int().positive(),grantVersion:z.string().length(64),adds:z.array(z.object({action:z.string().max(100),scope,delegable:z.literal(false).default(false)}).strict()).max(300),revokeIds:z.array(z.uuid()).max(300),jobScope:companyJobScope.optional(),collector:z.object({companyIds:z.array(z.uuid()).min(1).max(100),includeReceipt:z.boolean().default(false)}).strict().optional()}).strict();
export function registerPermissionAdmin(app:any,call:any,cipher:any){
 registerJobPermissions(app,call,cipher);
 const target=(m:any,s:any,id:string,write=false)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');const u=m.state.users.find((u:any)=>u.id===z.uuid().parse(id));requireOk(u,404,'notFound');if(write)requireOk(u.id!==s.user_id&&u.roleId!=='owner',403,'ownerProtected');return u;};
 const version=(m:any,u:any)=>cipher.digest(JSON.stringify({revision:u.revision,role:u.roleId,roles:m.state.roles,grants:m.grants.slice().sort((a:any,b:any)=>a.id.localeCompare(b.id))}));
 app.get('/api/users/:id/permission-summary',call(async(c:any,m:any,s:any,r:any)=>{const u=target(m,s,r.params.id),collectorAvailable=await collectorAvailability(c),employee=await employeeJob(c,u.id);return {employee,jobPermissions:enrollmentSummary(await jobPermissionStore(c),u.id,employee?.jobTitle||''),user:{id:u.id,nameAr:u.nameAr,nameEn:u.nameEn,username:u.username,roleId:u.roleId,departmentIds:u.departmentIds,companyIds:u.companyIds,revision:u.revision},grantVersion:version(m,u),directGrants:m.policy.grants(s.user_id,u.id),companyOverrides:u.companyPermissions||{edit:'inherit',activate:'inherit',deactivate:'inherit'},bankAccess:m.state.companies.map((co:any)=>({companyId:co.id,name:co.englishName||co.arabicName,permissions:m.policy.bankPermissions(u.id,co.id)})).filter((co:any)=>co.permissions.length),rolePermissions:m.state.roles.find((v:any)=>v.id===u.roleId)?.permissions||[],catalog:collectorAvailable?m.policy.actions:m.policy.actions.filter((a:string)=>a!==assignedFollowup),collectorAvailable,roles:m.state.roles,companies:m.state.companies.map((v:any)=>({id:v.id,name:v.englishName||v.arabicName,nameAr:v.arabicName,licenseId:v.licenseId,licenseNumber:v.tradeLicenseNumber,emirate:v.emirate,active:v.status==='Active'})),departments:m.state.departments,capabilities:{changeRole:false,geographicBounds:false},canEdit:u.id!==s.user_id&&u.roleId!=='owner'};}));
 const collectorAvailability=async(c:any)=>Boolean((await c.query("select 1 from ab.permissions where id=$1 and to_regclass('ab.hr_employees') is not null",[assignedFollowup])).rowCount);
 const plan=async(c:any,m:any,s:any,u:any,d:any)=>{
  let companies:{companyId:string;reason:string|null}[]=[];
  const adds=[...d.adds];
  if(d.collector){
   requireOk(await collectorAvailability(c),503,'collectorPermissionMigrationPending');
   const ids=[...new Set<string>(d.collector.companyIds)];
   requireOk(ids.every(id=>m.state.companies.some((co:any)=>co.id===id)),422,'invalidCompany');
   companies=(await collectorEligibility(c,u,ids)).map(row=>({...row,reason:row.reason||
    (m.state.companies.some((co:any)=>co.id===row.companyId&&co.status==='Active')?null:'collectorCompanyInactive')}));
   for(const row of companies)if(!row.reason){
    adds.push(...[assignedFollowup,...(d.collector.includeReceipt?[receiptPermission]:[])].map(action=>({action,scope:{type:'company',id:row.companyId},delegable:false})));
   }
  }
 assertRevision(u.revision,d.revision);requireOk(version(m,u)===d.grantVersion,409,'permissionsChanged');const direct=m.policy.grants(s.user_id,u.id),store=await jobPermissionStore(c);
 const managed=new Set(Object.values(store.employees[u.id]?.managed||{}));
 requireOk(!d.revokeIds.some((id:string)=>managed.has(id)),422,'useJobPermissionException');
 const workCompanies=d.jobScope?.companyIds;
 if(workCompanies)requireOk(adds.every(g=>g.scope.type==='company'&&workCompanies.includes(g.scope.id))&&d.revokeIds.every((id:string)=>direct.some((g:any)=>g.id===id&&g.scope.type==='company'&&workCompanies.includes(g.scope.id))),422,'invalidCompany');
 for(const id of d.revokeIds){requireOk(direct.some((g:any)=>g.id===id),403,'invalidGrant');m.policy.revoke(s.user_id,u.id,id);}for(const g of adds){const current=m.policy.grants(s.user_id,u.id);if(!current.some((v:any)=>v.action===g.action&&v.scope.type===g.scope.type&&v.scope.id===g.scope.id))m.policy.grant(s.user_id,u.id,g);}const next=m.getNextGrants()||m.initialGrants;const retained=new Set(next.map((v:any)=>v.entry.id)),revoked=m.grants.filter((v:any)=>!retained.has(v.id)),added=next.filter((v:any)=>!z.uuid().safeParse(v.entry.id).success);const job=d.jobScope?await employeeJobPlan(c,m,u.id,store,d.jobScope,revoked,added):null;
 return {next,revoked,added,companies,job,store,hash:cipher.digest(JSON.stringify({user:u.id,request:d,companies,job,revoked:revoked.map((v:any)=>v.id).sort(),added:added.map((v:any)=>({user:v.userId,action:v.entry.action,scope:v.entry.scope}))}))};};
 app.post('/api/users/:id/permission-plan',call(async(c:any,m:any,s:any,r:any)=>{const u=target(m,s,r.params.id,true),d=changes.parse(r.body),p=await plan(c,m,s,u,d);return {planHash:p.hash,collector:p.companies,job:p.job?{companyIds:p.job.companies,exceptions:d.jobScope?.exceptions||[],added:p.job.delta.add,revoked:p.job.delta.revoke}:null,added:p.added.map((v:any)=>({action:v.entry.action,scope:v.entry.scope})),revoked:p.revoked.map((v:any)=>({id:v.id,userId:v.user_id,action:v.permission_id,companyId:v.company_id})),saved:false};}));
 app.post('/api/users/:id/permission-apply',call(async(c:any,m:any,s:any,r:any)=>{const parsed=changes.extend({confirm:z.literal(true),planHash:z.string().length(64)}).strict().parse(r.body),{confirm,planHash,...d}=parsed;const u=target(m,s,r.params.id,true),p=await plan(c,m,s,u,d);requireOk(p.hash===planHash,409,'permissionsChanged');requireOk(!p.companies.some(row=>row.reason),422,'collectorNotEligible');
  for(const row of p.revoked){await c.query('update ab.permission_grants set revoked_at=now() where id=$1 and revoked_at is null',[row.id]);await audit(c,s.tenant_id,s.user_id,'revoked','user',row.user_id,[row.permission_id,'grant:'+row.id]);}
  for(const row of p.added){const g=row.entry,id=randomUUID();await c.query('insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,company_id,department_id,manager_id,delegable)values($1,$2,$3,$4,$5,$6,$7,$8,$9,false)',[id,s.tenant_id,row.userId,s.user_id,g.action,g.scope.type,g.scope.type==='company'?g.scope.id:null,g.scope.type==='department'?g.scope.id:null,g.scope.type==='reports'?g.scope.id:null]);await audit(c,s.tenant_id,s.user_id,'granted','user',row.userId,[g.action,g.scope.type,g.scope.id]);}
  if(p.job)await saveEmployeeJobPlan(c,s,p.store,u.id,p.job);
  if(p.job||p.revoked.length||p.added.length)await c.query('update ab.users set revision=revision+1,updated_at=now() where id=$1',[u.id]);await audit(c,s.tenant_id,s.user_id,'owner_permission_plan_applied','user',u.id,['added:'+p.added.length,'revoked:'+p.revoked.length,'before:'+JSON.stringify(m.initialGrants.filter((g:any)=>g.userId===u.id).map((g:any)=>({action:g.entry.action,scope:g.entry.scope}))), 'after:'+JSON.stringify(p.next.filter((g:any)=>g.userId===u.id).map((g:any)=>({action:g.entry.action,scope:g.entry.scope})))]);return {saved:true,id:u.id,added:p.added.length+(p.job?.delta.add.length||0),revoked:p.revoked.length+(p.job?.delta.revoke.length||0)};
 }));
}
