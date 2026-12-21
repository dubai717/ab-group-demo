import {unitDisplay} from './display-values.js';
import {government,unify} from './public-relations.js';
import {assertEmployeeLoginHierarchy} from './personnel-structure.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ApiError,requireOk} from './core.js';
import {audit} from './data.js';
import {employee,hrRight,auditHR} from './personnel-domain.js';
const text=z.string().trim().min(1).max(160),id=z.uuid();
export function normalizePhone(value:string){const v=value.trim();if(!v)return '';requireOk(/^[+\d ()-]+$/.test(v),422,'invalidPhone');const compact=v.replace(/[ ()-]/g,'');if(/^05/.test(compact))requireOk(/^05\d{8}$/.test(compact),422,'invalidPhone');if(/^\+971/.test(compact))requireOk(/^\+971(?:5\d{8}|[234679]\d{7})$/.test(compact),422,'invalidPhone');if(/^05\d{8}$/.test(compact))return '+971'+compact.slice(1);if(/^00971/.test(compact)){const normalized='+'+compact.slice(2);requireOk(/^\+971(?:5\d{8}|[234679]\d{7})$/.test(normalized),422,'invalidPhone');return normalized;}if(/^0[234679]\d{7}$/.test(compact))return '+971'+compact.slice(1);requireOk(/^\+?\d{6,15}$/.test(compact),422,'invalidPhone');return compact;}
export function validEmiratesId(value:string){if(!value)return true;const n=value.replace(/[ -]/g,'');if(!/^784\d{12}$/.test(n))return false;let sum=0;for(let i=0;i<15;i++){let x=Number(n[14-i]);if(i%2){x*=2;if(x>9)x-=9;}sum+=x;}return sum%10===0;}
export const departmentTypes=[['ADM','الإدارة العامة','General administration'],['COL','إدارة التحصيل','Collections'],['FIN','الإدارة المالية والخزينة','Finance and treasury'],['HR','شؤون الموظفين','Human resources'],['OPS','العمليات والتشغيل','Operations'],['BD','التسويق وتطوير الأعمال','Business development']].map(([code,nameAr,nameEn])=>({code,nameAr,nameEn,status:'Active'}));
export async function unitTypes(c:any){
 const custom=(await c.query("select value from ab.settings where key='department-types'")).rows[0]?.value||[];
 const types=[...departmentTypes,...custom].filter(d=>!government(d));
 // Retain an existing tenant-defined Public relations type and its original code.
 if(!types.some(t=>t.nameAr==='العلاقات العامة'||t.nameEn.toLowerCase()==='public relations')){
  let code='PR';
  for(let i=1;types.some(t=>t.code===code);i++)code='PR_'+i;
  types.push({code,nameAr:'العلاقات العامة',nameEn:'Public Relations',status:'Active',builtIn:true});
 }
 return types;
}

// HR assignments, login membership and unit responsibility are independent.
// Never infer an HR assignment from a linked login, or hide a login behind it.
function hrKinds(person:any,unit:any){
 const kinds=[];
 if(person.departmentId===unit.id)kinds.push('primary');
 if(person.additionalDepartmentIds?.includes(unit.id))kinds.push('additional');
 if(person.id===unit.managerEmployeeId)kinds.push('employeeManager');
 return kinds;
}

function accountKinds(id:string,member:boolean,unit:any){
 const kinds=[];
 if(member)kinds.push('membership');
 if(id===unit.managerId)kinds.push('loginManager');
 return kinds;
}

export async function employeeUnitRoles(c:any,m:any,person:any){
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 const login=person.userId&&m.state.users.find((u:any)=>u.id===person.userId);
 const units=await personnelDepartments(c,m);
 return units.flatMap((unit:any)=>{
  const kinds=login?accountKinds(login.id,login.departmentIds.includes(unit.id),unit):[];
  if(person.id===unit.managerEmployeeId)kinds.push('employeeManager');
  return kinds.map(kind=>({unitId:unit.id,kind}));
 });
}

async function departmentLinks(c:any,cipher:any,unit:any){
 const employees=[],accounts=[],assigned=new Set<string>();
 const users=await c.query(`select u.id,u.username,u.revision,u.status,d.active
   from ab.users u left join ab.user_departments d on d.user_id=u.id
   and d.tenant_id=u.tenant_id and d.department_id=$1
   where d.active or u.id=$2 order by u.username`,[unit.id,unit.managerId||null]);
 for(const u of users.rows){
  const kinds=accountKinds(u.id,u.active,unit);
  accounts.push({id:u.id,username:u.username,revision:u.revision,status:u.status,kinds});
 }
 for(const row of (await c.query('select id,user_id,state,revision,employee_number,department_id,payload_cipher from ab.hr_employees order by employee_number')).rows){
  const p=cipher.open(row.payload_cipher);
  const kinds=hrKinds({...p,id:row.id,departmentId:row.department_id},unit);
  const login=accounts.find(u=>u.id===row.user_id);
  if(!kinds.length&&!login)continue;
  assigned.add(row.id);
  const person={number:String(row.employee_number),nameAr:p.nameAr,nameEn:p.nameEn};
  if(login)Object.assign(login,{employee:person});
  if(kinds.length)employees.push({...person,id:row.id,state:row.state,revision:row.revision,kinds});
 }
 const tasks=await c.query(`select id,task_number,state,payload_cipher,
   (source_type='department' and source_id=$2) direct from ab.tasks
   where state not in ('Completed','Closed') and
   (employee_id=any($1::uuid[]) or (source_type='department' and source_id=$2))
   order by task_number`,[[...assigned],unit.id]);
 return {revision:unit.revision,employees,accounts,tasks:tasks.rows.map((task:any)=>({
   id:task.id,number:String(task.task_number),title:cipher.open(task.payload_cipher).title,
   state:task.state,direct:!!task.direct
 }))};
}

async function checkDepartmentLinks(c:any,cipher:any,unit:any){
 const links=await departmentLinks(c,cipher,unit);
 if(links.employees.length||links.accounts.length||links.tasks.length)
  throw Object.assign(new ApiError(409,'departmentInUse'),{links});
}

function registerUnitUnlink(app:any,route:any,cipher:any){
 app.post('/api/personnel/departments/:id/unlink',route(async(c:any,m:any,s:any,req:any)=>{
  requireOk(m.actor.roleId==='owner',403,'ownerOnly');
  const key=id.parse(req.params.id),revision=z.number().int().positive();
  const d=z.object({kind:z.enum(['primary','additional','membership','employeeManager','loginManager']),
   targetId:id,revision,unitRevision:revision,confirm:z.literal(true)}).strict().parse(req.body);
  const login=d.kind==='membership'||d.kind==='loginManager';
  // Same lock order as employee edits. Recheck both revisions and the exact edge.
  const target=(await c.query(login
   ?'select id,revision from ab.users where id=$1 for update'
   :'select * from ab.hr_employees where id=$1 for update',[d.targetId])).rows[0];
  requireOk(target&&target.revision===d.revision,409,'revisionConflict');
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':department-directory']);
  const unit=(await personnelDepartments(c,m,true)).find((r:any)=>r.id===key);
  requireOk(unit&&unit.status==='Active'&&unit.revision===d.unitRevision,409,'revisionConflict');
  if(d.kind==='membership'){
   requireOk(m.policy.can(s.user_id,'assign',m.policy.actor(target.id)),403,'denied');
   const changed=await c.query('update ab.user_departments set active=false where tenant_id=$1 and user_id=$2 and department_id=$3 and active',[s.tenant_id,target.id,key]);
   requireOk(changed.rowCount===1,409,'revisionConflict');
   await c.query('update ab.users set revision=revision+1,updated_at=now() where id=$1',[target.id]);
  }else if(d.kind==='loginManager'||d.kind==='employeeManager'){
   const field=d.kind==='loginManager'?'managerId':'managerEmployeeId';
   requireOk(unit[field]===target.id,409,'revisionConflict');
   const patch={revision:unit.revision+1,[field]:null};
   if(field==='managerId')await c.query('update ab.departments set manager_id=null where id=$1',[key]);
   await c.query(`insert into ab.settings(tenant_id,key,value)values($1,$2,$3)
     on conflict(tenant_id,key)do update set value=ab.settings.value||excluded.value`,
     [s.tenant_id,'department-profile:'+key,patch]);
   Object.assign(unit,patch);
  }else{
   const prior=cipher.open(target.payload_cipher);
   const primary=d.kind==='primary';
   requireOk(hrKinds({...prior,id:target.id,departmentId:target.department_id},unit).includes(d.kind),409,'revisionConflict');
   const before={departmentId:target.department_id,additionalDepartmentIds:prior.additionalDepartmentIds||[]};
   const after={departmentId:primary?null:before.departmentId,
    additionalDepartmentIds:primary?before.additionalDepartmentIds:before.additionalDepartmentIds.filter((x:string)=>x!==key)};
   await c.query('update ab.hr_employees set department_id=$2,payload_cipher=$3,revision=revision+1 where id=$1',
    [target.id,after.departmentId,cipher.seal({...prior,...after})]);
   await auditHR(c,cipher,s,target,'employee_department_unlinked',before,after);
  }
  await audit(c,s.tenant_id,s.user_id,'department_link_removed','department',key,[d.kind,d.targetId]);
  return {saved:true,links:await departmentLinks(c,cipher,unit)};
 }));
}
export async function personnelDepartments(c:any,m:any,raw=false){const own=new Set((await c.query('select department_id from ab.hr_employees where user_id=$1',[m.actor.id])).rows.map((e:any)=>e.department_id));const rows=(await c.query("select d.*,s.value metadata from ab.departments d left join ab.settings s on s.tenant_id=d.tenant_id and s.key='department-profile:'||d.id::text where s.value->>'mergedInto' is null and s.value->>'archived' is distinct from 'true' order by d.name")).rows;return rows.filter((d:any)=>m.actor.roleId==='owner'||own.has(d.id)||(d.metadata?.scope==='group'?m.state.companies.some((co:any)=>['view','create','edit'].some(r=>hrRight(m,r,co.id))):['view','create','edit'].some(r=>hrRight(m,r,d.company_id)))).map((d:any)=>({id:d.id,companyId:d.company_id,name:d.name,legacyRelations:government({...d.metadata,name:d.name}),managerId:d.manager_id,...d.metadata,scope:d.metadata?.scope||'company',revision:d.metadata?.revision||1,nameAr:d.metadata?.nameAr||d.name,nameEn:d.metadata?.nameEn||d.name,status:d.metadata?.status||'Active'})).map((d:any)=>raw?d:{...unitDisplay(d),legacyRelations:false});}
export function registerPersonnelDirectory(app:any,route:any,cipher:any){
 registerUnitUnlink(app,route,cipher);
 app.get('/api/personnel/departments',route(async(c:any,m:any)=>({rows:await personnelDepartments(c,m),types:await unitTypes(c),canManage:m.actor.roleId==='owner'})));
 app.post('/api/personnel/unify-relations',route(async(c:any,m:any,s:any,req:any)=>{
  requireOk(m.actor.roleId==='owner',403,'ownerOnly');
  z.object({confirm:z.literal(true)}).strict().parse(req.body);
  for(const name of ['personnel-positions','department-directory'])await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':'+name]);
  return unify(c,s,cipher,await personnelDepartments(c,m,true),await unitTypes(c));
 }));
 const schema=z.object({companyId:id,scope:z.enum(['group','company']).default('company'),typeCode:z.string().max(30).optional(),nameAr:text.optional(),nameEn:text.optional(),code:text.optional(),managerEmployeeId:id.nullish(),description:z.string().max(2000).default(''),managerId:id.nullish(),status:z.enum(['Active','Inactive']).default('Active'),revision:z.number().int().positive().optional()}).strict();
 const save=async(c:any,m:any,s:any,req:any)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');const d:any=schema.parse(req.body),key=req.params.id?id.parse(req.params.id):randomUUID();requireOk(m.state.companies.some((co:any)=>co.id===d.companyId),422,'invalidCompany');await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':department-directory']);const rows=await personnelDepartments(c,m),old=rows.find((x:any)=>x.id===key);requireOk(old||d.typeCode,422,'departmentTypeRequired');if(old?.typeCode&&old.typeCode===d.typeCode&&old.nameAr==='العلاقات العامة'){Object.assign(d,{code:old.code,nameAr:old.nameAr,nameEn:old.nameEn});}else if(d.typeCode){const type=(await unitTypes(c)).find((x:any)=>x.code===d.typeCode&&x.status==='Active');requireOk(type,422,'invalidDepartmentType');Object.assign(d,{code:type.code,nameAr:type.nameAr,nameEn:type.nameEn});}requireOk(!government(d),422,"invalidDepartmentType");if(old&&!old.code&&!d.code)d.code='';requireOk(d.nameAr&&d.nameEn&&(d.code||old&&!old.code),422,'departmentTypeRequired');if(old)requireOk(old.typeCode===d.typeCode&&old.scope===d.scope,409,'departmentIdentityImmutable');if(req.params.id)requireOk(old&&old.revision===d.revision&&old.companyId===d.companyId,409,'revisionConflict');if(old){if(req.body.status===undefined)d.status=old.status;requireOk(old.status===d.status,409,'useDepartmentStatus');}
 const norm=(x:string)=>x.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();requireOk(!rows.some((x:any)=>x.id!==key&&(x.scope==='group'&&d.scope==='group'||x.scope!=='group'&&d.scope!=='group'&&x.companyId===d.companyId)&&([x.name,x.nameAr,x.nameEn].some(v=>v&&[norm(d.nameAr),norm(d.nameEn)].includes(norm(v)))||x.code&&norm(x.code)===norm(d.code))),409,'duplicateDepartment');if(d.managerEmployeeId){const manager=(await c.query("select * from ab.hr_employees where id=$1",[d.managerEmployeeId])).rows[0];requireOk(manager&&(['Active','OnLeave','Notice'].includes(manager.state)||old?.managerEmployeeId===manager.id)&&(d.scope==='group'||manager.company_id===d.companyId||(cipher.open(manager.payload_cipher).workCompanyIds||[]).includes(d.companyId)),422,'invalidManager');d.managerId=old?.managerId||null;}else if(old?.managerEmployeeId)d.managerId=old.managerId||null;if(d.managerId&&d.managerId!==old?.managerId)requireOk(m.state.users.some((u:any)=>u.id===d.managerId&&u.status==='Active'&&(u.roleId==='owner'||d.scope==='group'||u.companyIds?.includes(d.companyId))),422,'invalidManager');if(old)await c.query('update ab.departments set name=$2,manager_id=$3 where id=$1',[key,d.nameAr,d.managerId||null]);else await c.query('insert into ab.departments(id,tenant_id,company_id,name,manager_id)values($1,$2,$3,$4,$5)',[key,s.tenant_id,d.companyId,d.nameAr,d.managerId||null]);await c.query('insert into ab.settings(tenant_id,key,value)values($1,$2,$3)on conflict(tenant_id,key)do update set value=excluded.value',[s.tenant_id,'department-profile:'+key,{...d,revision:(old?.revision||0)+1}]);await audit(c,s.tenant_id,s.user_id,old?'department_updated':'department_created','department',key,Object.keys(d));return {id:key,saved:true};};
 app.get('/api/personnel/department-types',route(async(c:any,m:any)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');return {rows:await unitTypes(c)};}));
 app.post('/api/personnel/department-types',route(async(c:any,m:any,s:any,req:any)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');const d=z.object({code:z.string().trim().regex(/^[A-Z][A-Z0-9_-]{1,15}$/),nameAr:text,nameEn:text}).strict().parse(req.body);requireOk(!government(d),422,"invalidDepartmentType");await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':department-directory']);const rows=await unitTypes(c),norm=(v:string)=>v.normalize('NFKC').toLowerCase().trim();requireOk(!rows.some((r:any)=>r.code===d.code||norm(r.nameAr)===norm(d.nameAr)||norm(r.nameEn)===norm(d.nameEn)),409,'duplicateDepartmentType');await c.query("insert into ab.settings(tenant_id,key,value)values($1,'department-types',$2)on conflict(tenant_id,key)do update set value=excluded.value",[s.tenant_id,JSON.stringify([...rows.slice(departmentTypes.length).filter((t:any)=>!t.builtIn),{...d,status:'Active'}])]);await audit(c,s.tenant_id,s.user_id,'department_type_added','department_type',d.code,['code','nameAr','nameEn']);return {saved:true,code:d.code};}));
 app.post('/api/personnel/departments',route(save));app.post('/api/personnel/departments/:id',route(save));
 // Logical removal keeps the original row and audit trail. No cascade or reassignment.
 app.post('/api/personnel/departments/:id/archive',route(async(c:any,m:any,s:any,req:any)=>{
  requireOk(m.actor.roleId==='owner',403,'ownerOnly');
  const key=id.parse(req.params.id),d=z.object({revision:z.number().int().positive(),confirm:z.literal(true)}).strict().parse(req.body);
  for(const name of ['personnel-positions','department-directory'])
   await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':'+name]);
  const rows=await personnelDepartments(c,m),old=rows.find((r:any)=>r.id===key);
  requireOk(old?.status==='Inactive'&&old.revision===d.revision,409,'revisionConflict');
  requireOk(rows.some((r:any)=>r.status==='Active'&&r.nameAr===old.nameAr&&r.nameEn===old.nameEn),409,'duplicateRequired');
  await checkDepartmentLinks(c,cipher,old);
  const refs=await c.query(`select 1 from ab.user_departments where department_id=$1
    union all select 1 from ab.permission_grants where department_id=$1
    union all select 1 from ab.tasks where source_id=$1
    union all select 1 from ab.settings where value::text like '%'||$1::uuid::text||'%'`,[key]);
  requireOk(!refs.rowCount,409,'departmentInUse');
  await c.query("update ab.settings set value=value||$2::jsonb where key=$1 and tenant_id=$3",
    ['department-profile:'+key,{archived:true,revision:d.revision+1},s.tenant_id]);
  await audit(c,s.tenant_id,s.user_id,'department_archived','department',key,['archived']);
  return {id:key,archived:true};
 }));
 app.post('/api/personnel/departments/:id/status',route(async(c:any,m:any,s:any,req:any)=>{
  requireOk(m.actor.roleId==='owner',403,'ownerOnly');const key=id.parse(req.params.id),d=z.object({status:z.enum(['Active','Inactive']),revision:z.number().int().positive(),confirm:z.literal(true)}).strict().parse(req.body);
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':department-directory']);const old=(await personnelDepartments(c,m)).find((r:any)=>r.id===key);requireOk(old,404,'notFound');requireOk(old.revision===d.revision,409,'revisionConflict');
  if(old.status===d.status)return {id:key,status:old.status,revision:old.revision,saved:true,unchanged:true};
  if(d.status==='Inactive')await checkDepartmentLinks(c,cipher,old);
  const stored=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',[s.tenant_id,'department-profile:'+key])).rows[0]?.value||{};const revision=old.revision+1;
  await c.query('insert into ab.settings(tenant_id,key,value)values($1,$2,$3)on conflict(tenant_id,key)do update set value=excluded.value',[s.tenant_id,'department-profile:'+key,{...stored,status:d.status,revision}]);
  await audit(c,s.tenant_id,s.user_id,'department_status_changed','department',key,['status','no_permissions_changed']);return {id:key,status:d.status,revision,saved:true};
 }));

 // Retain the employee number, references, evidence and immutable history.
 app.post('/api/personnel/employees/:id/archive',route(async(c:any,m:any,s:any,req:any)=>{
  requireOk(m.actor.roleId==='owner',403,'ownerOnly');
  const key=id.parse(req.params.id);
  const d=z.object({revision:z.number().int().positive(),number:z.string().regex(/^\d+$/),
    reason:z.enum(['duplicate','test']),confirm:z.literal(true)}).strict().parse(req.body);
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['employee-supervision']);
  const row=(await c.query('select * from ab.hr_employees where id=$1 for update',[key])).rows[0];
  requireOk(row&&row.revision===d.revision&&String(row.employee_number)===d.number,409,'revisionConflict');
  requireOk(!row.user_id&&row.state==='Active',409,'employeeInUse');
  const staff=(await c.query('select payload_cipher from ab.hr_employees where id<>$1',[key])).rows;
  requireOk(!staff.some((r:any)=>cipher.open(r.payload_cipher).supervisorEmployeeId===key),409,'employeeInUse');
  requireOk(!(await c.query("select 1 from ab.settings where value::text like '%'||$1::text||'%'",[key])).rowCount,409,'employeeInUse');
  // Resolve all FK columns pointing at the employee UUID, including optional modules.
  const refs=await c.query(`select distinct t.relname,a.attname from pg_constraint k
    join pg_class t on t.oid=k.conrelid
    join lateral unnest(k.conkey,k.confkey) as link(src,dst) on true
    join pg_attribute a on a.attrelid=t.oid and a.attnum=link.src
    join pg_attribute b on b.attrelid=k.confrelid and b.attnum=link.dst
    where k.contype='f' and k.confrelid='ab.hr_employees'::regclass
      and t.relnamespace='ab'::regnamespace and b.attname='id'`);
  let history=false;
  for(const {relname,attname} of refs.rows){
    requireOk(/^[a-z_0-9]+$/.test(relname)&&/^[a-z_0-9]+$/.test(attname),409,'employeeInUse');
    if(!(await c.query(`select 1 from ab."${relname}" where "${attname}"=$1 limit 1`,[key])).rowCount)continue;
    if(['hr_audit_events','hr_eos_estimates'].includes(relname))history=true;
    else throw new ApiError(409,'employeeInUse');
  }
  await c.query("update ab.hr_employees set state='Inactive',revision=revision+1 where id=$1",[key]);
  await auditHR(c,cipher,s,row,'employee_archived',{state:row.state},{state:'Inactive',reason:d.reason,history});
  return {id:key,state:'Inactive',history};
 }));
 app.get('/api/personnel/login-directory',route(async(c:any,m:any)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');const rows=(await c.query("select * from ab.hr_employees where state not in('Ended','Inactive')order by employee_number")).rows;return{rows:rows.map((r:any)=>{const p=cipher.open(r.payload_cipher),user=m.state.users.find((u:any)=>u.id===r.user_id),company=m.state.companies.find((co:any)=>co.id===r.company_id);return{id:r.id,number:String(r.employee_number),revision:r.revision,companyId:r.company_id,companyName:company?.englishName||'',nameAr:p.nameAr,nameEn:p.nameEn,phone:p.phone||'',email:p.email||'',jobTitle:r.job_title,hiredOn:r.hired_on.toISOString().slice(0,10),userId:r.user_id,username:user?.username||'',userStatus:user?.status||''};}),canCreateIndependent:true};}));
 app.get('/api/personnel/employees/:id/login-options',route(async(c:any,m:any,s:any,req:any)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');const e=await employee(c,m,id.parse(req.params.id),'edit'),linked=new Set((await c.query('select user_id from ab.hr_employees where user_id is not null')).rows.map((x:any)=>x.user_id));return {rows:m.state.users.filter((u:any)=>u.status==='Active'&&!['owner','investor'].includes(u.roleId)&&u.companyIds?.includes(e.company_id)&&!linked.has(u.id)).map((u:any)=>({id:u.id,name:u.username+' — '+(u.nameEn||u.fullName||'')}))};}));
 app.post('/api/personnel/employees/:id/login-link',route(async(c:any,m:any,s:any,req:any)=>{requireOk(m.actor.roleId==='owner',403,'ownerOnly');const employeeId=id.parse(req.params.id),d=z.object({userId:id,revision:z.number().int().positive(),confirm:z.literal(true)}).strict().parse(req.body);await c.query('select id from ab.hr_employees where id=$1 for update',[employeeId]);const e=await employee(c,m,employeeId,'edit');requireOk(!e.user_id&&e.revision===d.revision,409,'identityLinkImmutable');const u=m.state.users.find((u:any)=>u.id===d.userId);requireOk(u&&u.status==='Active'&&!['owner','investor'].includes(u.roleId)&&u.companyIds?.includes(e.company_id),422,'invalidUserCompany');requireOk(!(await c.query('select 1 from ab.hr_employees where user_id=$1',[u.id])).rowCount,409,'loginAlreadyLinked');requireOk(!['Ended','Inactive'].includes(e.state),409,'employmentInactive');await assertEmployeeLoginHierarchy(c,cipher,e.id,u.id);await c.query('update ab.hr_employees set user_id=$2,revision=revision+1 where id=$1',[e.id,u.id]);await syncEmployeeIdentity(c,cipher,u.id,cipher.open(e.payload_cipher));await auditHR(c,cipher,s,e,'employee_login_linked',{userId:null},{userId:u.id,permissionsUnchanged:true});return {id:e.id,saved:true,permissionsUnchanged:true};}));
}
export async function syncEmployeeIdentity(c:any,cipher:any,userId:string|undefined|null,p:any){if(!userId)return;const u=(await c.query('select data,private_cipher from ab.users where id=$1 for update',[userId])).rows[0];if(!u)return;const identity={nationality:p.nationality||'',nameAr:p.nameAr,nameEn:p.nameEn,fullName:p.nameEn||p.nameAr,jobTitle:p.jobTitle,phone:p.phone||'',hireDate:p.hiredOn};await c.query('update ab.users set data=data||$2::jsonb,private_cipher=$3,revision=revision+1 where id=$1',[userId,JSON.stringify(identity),cipher.seal({...u.private_cipher?cipher.open(u.private_cipher):{},...identity})]);}
export async function assertEmployeeIdentity(c:any,cipher:any,value:string|undefined,except?:string){if(!value)return;const normalized=value.replace(/[ -]/g,'');requireOk(validEmiratesId(normalized),422,'invalidEmiratesId');await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['employee-identity:'+cipher.digest(normalized)]);const rows=(await c.query('select id,private_cipher from ab.hr_employees')).rows;requireOk(!rows.some((e:any)=>e.id!==except&&String(cipher.open(e.private_cipher).emiratesId||'').replace(/[ -]/g,'')===normalized),409,'duplicateEmployeeIdentity');}
