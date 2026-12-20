import {financeRight} from './finance.js';
import {canTrackCollections} from './collection-accounts.js';
import {companyJobScope,employeeJob,employeeJobPlan,enrollmentSummary,jobPermissionStore,jobPermissionCatalog,registerJobPermissions,saveEmployeeJobPlan} from './job-permissions.js';
import {assignedCollectorCompanies,assignedFollowup,collectorEligibility,receiptPermission} from './collector-access.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {audit,assertRevision} from './data.js';
const scope=z.object({type:z.enum(['group','company','department','reports']),id:z.string().max(100)}).strict();
const changes=z.object({revision:z.number().int().positive(),grantVersion:z.string().length(64),adds:z.array(z.object({action:z.string().max(100),scope,delegable:z.literal(false).default(false)}).strict()).max(300),revokeIds:z.array(z.uuid()).max(300),jobScope:companyJobScope.optional(),accountScope:z.object({enroll:z.boolean(),operations:z.array(z.object({
 action:z.string().max(100),operation:z.enum(['grant','revoke','exclude','restore'])
 }).strict()).max(300)}).strict().optional(),collector:z.object({companyIds:z.array(z.uuid()).min(1).max(100),includeReceipt:z.boolean().default(false)}).strict().optional()}).strict();
export function registerPermissionAdmin(app:any,call:any,cipher:any){
 registerJobPermissions(app,call,cipher);
 const target=(m:any,s:any,id:string,write=false)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');const u=m.state.users.find((u:any)=>u.id===z.uuid().parse(id));requireOk(u,404,'notFound');if(write)requireOk(u.id!==s.user_id&&u.roleId!=='owner',403,'ownerProtected');return u;};
 const version=(m:any,u:any)=>cipher.digest(JSON.stringify({revision:u.revision,role:u.roleId,roles:m.state.roles,grants:m.grants.slice().sort((a:any,b:any)=>a.id.localeCompare(b.id))}));
 app.get('/api/users/:id/permission-summary',call(async(c:any,m:any,s:any,r:any)=>{const u=target(m,s,r.params.id),collectorAvailable=await collectorAvailability(c),employee=await employeeJob(c,u.id);const catalog=await jobPermissionCatalog(c,m);return {employee,jobPermissions:enrollmentSummary(await jobPermissionStore(c),u.id,employee?.jobTitle||''),user:{id:u.id,nameAr:u.nameAr,nameEn:u.nameEn,username:u.username,roleId:u.roleId,departmentIds:u.departmentIds,companyIds:u.companyIds,revision:u.revision},grantVersion:version(m,u),directGrants:m.policy.grants(s.user_id,u.id),companyOverrides:u.companyPermissions||{edit:'inherit',activate:'inherit',deactivate:'inherit'},bankAccess:m.state.companies.map((co:any)=>({companyId:co.id,name:co.englishName||co.arabicName,permissions:m.policy.bankPermissions(u.id,co.id)})).filter((co:any)=>co.permissions.length),rolePermissions:m.state.roles.find((v:any)=>v.id===u.roleId)?.permissions||[],accountScopeCatalog:catalog,catalog:m.policy.actions.filter((a:string)=>(collectorAvailable||a!==assignedFollowup)&&(!m.policy.companyActions.includes(a)||catalog.includes(a))),collectorAvailable,roles:m.state.roles,companies:m.state.companies.map((v:any)=>({id:v.id,name:v.englishName||v.arabicName,nameAr:v.arabicName,licenseId:v.licenseId,licenseNumber:v.tradeLicenseNumber,emirate:v.emirate,active:v.status==='Active'})),departments:m.state.departments,capabilities:{changeRole:false,geographicBounds:false},canEdit:u.id!==s.user_id&&u.roleId!=='owner'};}));
 const collectorAvailability=async(c:any)=>Boolean((await c.query("select 1 from ab.permissions where id=$1 and to_regclass('ab.hr_employees') is not null",[assignedFollowup])).rowCount);
 const plan=async(c:any,m:any,s:any,u:any,d:any)=>{
  let companies:{companyId:string;reason:string|null}[]=[];
  const adds=[...d.adds],revokeIds=[...d.revokeIds];
  const companyAdds=adds.filter(g=>m.policy.companyActions.includes(g.action));
  if(companyAdds.length){
   const catalog=await jobPermissionCatalog(c,m);
   requireOk(companyAdds.every(g=>catalog.includes(g.action)),422,'invalidJobPermission');
  }
  const store=await jobPermissionStore(c),prior=store.employees[u.id];
  let jobScope:z.infer<typeof companyJobScope>|undefined=d.jobScope;
  if(d.accountScope){
   requireOk(!d.jobScope&&!d.collector&&!adds.length&&!revokeIds.length,422,'invalidAccountPermissionPlan');
   const companyIds=m.state.companies.filter((co:any)=>co.status==='Active'&&u.companyIds?.includes(co.id)).map((co:any)=>co.id);
   requireOk(companyIds.length,422,'accountCompanyScopeEmpty');
   const catalog=await jobPermissionCatalog(c,m),exceptions=[];
   const actionKeys=new Set<string>();
   for(const {action,operation} of d.accountScope.operations){
    requireOk(catalog.includes(action)&&!actionKeys.has(action+':'+operation),422,'invalidJobPermission');
    actionKeys.add(action+':'+operation);
    if(operation==='grant')for(const id of companyIds)adds.push({action,scope:{type:'company',id},delegable:false});
    if(operation==='revoke')for(const grant of m.grants){
     if(grant.user_id===u.id&&grant.permission_id===action&&companyIds.includes(grant.company_id)&&prior?.accountGrantIds?.includes(grant.id))revokeIds.push(grant.id);
    }
    if(operation==='exclude'||operation==='restore')for(const companyId of companyIds){
     if(d.accountScope.enroll||prior?.templateCompanyIds.includes(companyId))
      exceptions.push({companyId,action,excluded:operation==='exclude'});
    }
   }
   jobScope={companyIds,enroll:d.accountScope.enroll,exceptions};
  }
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
 assertRevision(u.revision,d.revision);requireOk(version(m,u)===d.grantVersion,409,'permissionsChanged');const direct=m.policy.grants(s.user_id,u.id);
 const managed=new Set(Object.values(store.employees[u.id]?.managed||{}));
 requireOk(!revokeIds.some((id:string)=>managed.has(id)),422,'useJobPermissionException');
 const workCompanies=jobScope?.companyIds;
 if(workCompanies)requireOk(adds.every(g=>g.scope.type==='company'&&workCompanies.includes(g.scope.id))&&revokeIds.every((id:string)=>direct.some((g:any)=>g.id===id&&g.scope.type==='company'&&workCompanies.includes(g.scope.id))),422,'invalidCompany');
 for(const id of revokeIds){requireOk(direct.some((g:any)=>g.id===id),403,'invalidGrant');m.policy.revoke(s.user_id,u.id,id);}for(const g of adds){const current=m.policy.grants(s.user_id,u.id);if(!current.some((v:any)=>v.action===g.action&&v.scope.type===g.scope.type&&v.scope.id===g.scope.id))m.policy.grant(s.user_id,u.id,g);}const next=m.getNextGrants()||m.initialGrants;const retained=new Set(next.map((v:any)=>v.entry.id)),revoked=m.grants.filter((v:any)=>!retained.has(v.id)),added=next.filter((v:any)=>!z.uuid().safeParse(v.entry.id).success);const job=jobScope?await employeeJobPlan(c,m,u.id,store,jobScope,revoked,added):null;
 if(d.accountScope&&d.accountScope.enroll&&job){
  job.entry.accountTemplate=true;
  const existing=new Set(prior?.templateCompanyIds||[]);
  job.entry.accountTemplateCompanyIds=[...new Set([...(prior?.accountTemplateCompanyIds||[]),...job.companies.filter(id=>!existing.has(id))])];
 }
 if(d.accountScope&&job){
  const actions=new Set(prior?.accountActions||[]),exceptions=new Set(prior?.accountExceptions||[]);
  for(const {action,operation} of d.accountScope.operations){
   if(operation==='grant')actions.add(action);
   if(operation==='revoke')actions.delete(action);
   if(operation==='exclude'&&job.entry.accountTemplate)exceptions.add(action);
   if(operation==='restore')exceptions.delete(action);
  }
  job.entry.accountActions=[...actions].sort();
  job.entry.accountExceptions=[...exceptions].sort();
  job.entry.accountGrantIds=(prior?.accountGrantIds||[]).filter(id=>!revokeIds.includes(id));
 }
 return {next,revoked,added,companies,job,store,jobScope,revokeIds,hash:cipher.digest(JSON.stringify({user:u.id,request:d,companies,job,revoked:revoked.map((v:any)=>v.id).sort(),added:added.map((v:any)=>({user:v.userId,action:v.entry.action,scope:v.entry.scope}))}))};};
 async function review(c:any,m:any,u:any,d:z.infer<typeof changes>,p:Awaited<ReturnType<typeof plan>>){
  const employee=p.job?.job||await employeeJob(c,u.id);
  const enrollment=p.job?.entry||p.store.employees[u.id];
  const template=p.store.templates.find(row=>row.id===enrollment?.templateId)||null;
  const removed=new Set(p.job?.delta.revoke.map(row=>row.grantId)||[]);
  const grants=p.next.filter((row:any)=>row.userId===u.id&&!removed.has(row.entry.id)).map((row:any)=>({
   user_id:u.id,permission_id:row.entry.action,scope_type:row.entry.scope.type,company_id:row.entry.scope.id
  }));
  for(const row of p.job?.delta.add||[])grants.push({user_id:u.id,permission_id:row.action,scope_type:'company',company_id:row.companyId});
  const projected={...m,actor:u,grants};
  const companyIds=[...new Set<string>([
   ...(p.job?.companies||[]),...p.companies.map(row=>row.companyId),
   ...d.adds.filter(row=>row.scope.type==='company').map(row=>row.scope.id),
   ...p.revoked.filter((row:any)=>row.user_id===u.id&&row.scope_type==='company').map((row:any)=>row.company_id)
  ])];
  const assigned=await assignedCollectorCompanies(c,projected,companyIds,enrollment?.companyIds||[]);
  const changes=[
   ...p.added.map((row:any)=>({action:row.entry.action,scope:row.entry.scope,kind:'add',source:'individual',userId:row.userId})),
   ...p.revoked.map((row:any)=>({action:row.permission_id,scope:{type:row.scope_type,id:row.company_id||row.department_id||row.manager_id||''},
     kind:'revoke',source:p.revokeIds.includes(row.id)?'individual':'downstream',userId:row.user_id})),
   ...['add','revoke'].flatMap(kind=>(p.job?.delta[kind as 'add'|'revoke']||[]).map(row=>({
     action:row.action,scope:{type:'company',id:row.companyId},kind,source:'template',userId:row.userId}))),
   ...(p.jobScope?.exceptions||[]).filter(row=>Boolean(p.store.employees[u.id]?.exceptions[row.companyId]?.includes(row.action))!==row.excluded)
    .map(row=>({action:row.action,scope:{type:'company',id:row.companyId},kind:row.excluded?'exclude':'restore',source:'templateException',userId:u.id}))
  ];
  if(d.accountScope&&p.job){
   const previous=p.store.employees[u.id]?.accountActions||[];
   for(const action of new Set([...previous,...(p.job.entry.accountActions||[])])){
    const enabled=!!p.job.entry.accountActions?.includes(action);
    const kind=enabled?'add':'revoke';
    if(previous.includes(action)!==enabled&&!changes.some(row=>row.action===action&&row.kind===kind&&row.source==='individual'))
     changes.push({action,scope:{type:'company',id:p.job.companies[0]},kind,source:'individual',userId:u.id});
   }
  }
  const unique=new Map(changes.map(row=>[JSON.stringify(row),row]));
  return {employee,template,accountScope:!!d.accountScope,companies:companyIds.map(id=>({
    id,reason:p.companies.find(row=>row.companyId===id)?.reason||null,
    followup:assigned.includes(id)||canTrackCollections(projected,id),
    receipt:financeRight(projected,receiptPermission,id)&&m.state.companies.some((row:any)=>row.id===id&&row.status==='Active')
   })),changes:[...unique.values()]};
 }
 app.post('/api/users/:id/permission-plan',call(async(c:any,m:any,s:any,r:any)=>{const u=target(m,s,r.params.id,true),d=changes.parse(r.body),p=await plan(c,m,s,u,d);return {planHash:p.hash,review:await review(c,m,u,d,p),collector:p.companies,job:p.job?{companyIds:p.job.companies,exceptions:d.jobScope?.exceptions||[],added:p.job.delta.add,revoked:p.job.delta.revoke}:null,added:p.added.map((v:any)=>({action:v.entry.action,scope:v.entry.scope})),revoked:p.revoked.map((v:any)=>({id:v.id,userId:v.user_id,action:v.permission_id,companyId:v.company_id})),saved:false};}));
 app.post('/api/users/:id/permission-apply',call(async(c:any,m:any,s:any,r:any)=>{const parsed=changes.extend({confirm:z.literal(true),planHash:z.string().length(64)}).strict().parse(r.body),{confirm,planHash,...d}=parsed;const u=target(m,s,r.params.id,true),p=await plan(c,m,s,u,d);requireOk(p.hash===planHash,409,'permissionsChanged');requireOk(!p.companies.some(row=>row.reason),422,'collectorNotEligible');
  for(const row of p.revoked){await c.query('update ab.permission_grants set revoked_at=now() where id=$1 and revoked_at is null',[row.id]);await audit(c,s.tenant_id,s.user_id,'revoked','user',row.user_id,[row.permission_id,'grant:'+row.id]);}
  for(const row of p.added){const g=row.entry,id=randomUUID();await c.query('insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,company_id,department_id,manager_id,delegable)values($1,$2,$3,$4,$5,$6,$7,$8,$9,false)',[id,s.tenant_id,row.userId,s.user_id,g.action,g.scope.type,g.scope.type==='company'?g.scope.id:null,g.scope.type==='department'?g.scope.id:null,g.scope.type==='reports'?g.scope.id:null]);if(d.accountScope&&p.job)p.job.entry.accountGrantIds!.push(id);await audit(c,s.tenant_id,s.user_id,'granted','user',row.userId,[g.action,g.scope.type,g.scope.id]);}
  if(p.job)await saveEmployeeJobPlan(c,s,p.store,u.id,p.job);
  if(d.accountScope)await audit(c,s.tenant_id,s.user_id,'account_permission_scope_saved','user',u.id,
   [JSON.stringify(d.accountScope)]);
  if(p.job||p.revoked.length||p.added.length)await c.query('update ab.users set revision=revision+1,updated_at=now() where id=$1',[u.id]);await audit(c,s.tenant_id,s.user_id,'owner_permission_plan_applied','user',u.id,['added:'+p.added.length,'revoked:'+p.revoked.length,'before:'+JSON.stringify(m.initialGrants.filter((g:any)=>g.userId===u.id).map((g:any)=>({action:g.entry.action,scope:g.entry.scope}))), 'after:'+JSON.stringify(p.next.filter((g:any)=>g.userId===u.id).map((g:any)=>({action:g.entry.action,scope:g.entry.scope})))]);return {saved:true,id:u.id,added:p.added.length+(p.job?.delta.add.length||0),revoked:p.revoked.length+(p.job?.delta.revoke.length||0)};
 }));
}
