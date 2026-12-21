import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personnelFixture} from './personnel-fixture.js';
test('empty unit and linked position status changes require owner confirmation and preserve metadata and grants',async()=>{
 const f=await personnelFixture();try{
  const unit=await f.req('POST','/api/personnel/departments',{companyId:f.co1,typeCode:'OPS',description:'Original responsibilities'}),position=await f.req('POST','/api/personnel/positions',{nameAr:'منصب الحالة',nameEn:'Status position'});
  const staff=await f.req('POST','/api/personnel/employees',{companyId:f.co1,positionId:position.id,nameAr:'موظف مرتبط',nameEn:'Linked employee',jobTitle:'Status position',hiredOn:'2026-01-01'});
  await f.admin.query("update ab.settings set value=value||'{\"legacyMarker\":\"preserve\"}'::jsonb where key=$1",['department-profile:'+unit.id]);
  const user=await f.employee();
  const before=(await f.admin.query('select * from ab.hr_employees where id=$1',[staff.id])).rows;
  const roles=(await f.admin.query('select * from ab.role_permissions order by role_id,permission_id')).rows;
  const grants=(await f.admin.query('select * from ab.permission_grants order by id')).rows;
  for(const [kind,key]of [['departments',unit.id],['positions',position.id]]){
   const url='/api/personnel/'+kind+'/'+key+'/status';
   await f.req('POST',url,{status:'Inactive',revision:1,confirm:false},422);
   await f.req('POST',url,{status:'Inactive',revision:1,confirm:true,nameAr:'Do not overwrite'},422);
   await f.login(user.username,user.password);await f.req('POST',url,{status:'Inactive',revision:1,confirm:true},403);await f.login();
   const token=randomUUID(),body={status:'Inactive',revision:1,confirm:true};const first=await f.req('POST',url,body,200,token);assert.equal(first.revision,2);assert.deepEqual(await f.req('POST',url,body,200,token),first);
   await f.req('POST',url,{status:'Active',revision:1,confirm:true},409);
   const second=await f.req('POST',url,{status:'Active',revision:2,confirm:true});assert.equal(second.revision,3);
   const current=(await f.req('GET','/api/personnel/'+kind)).rows.find((r:any)=>r.id===key);assert.equal(current.status,'Active');assert.equal(current.revision,3);
  }
  assert.deepEqual((await f.admin.query('select * from ab.hr_employees where id=$1',[staff.id])).rows,before);
  assert.deepEqual((await f.admin.query('select * from ab.role_permissions order by role_id,permission_id')).rows,roles);
  assert.deepEqual((await f.admin.query('select * from ab.permission_grants order by id')).rows,grants);
  const meta=(await f.admin.query('select value from ab.settings where key=$1',['department-profile:'+unit.id])).rows[0].value;assert.equal(meta.legacyMarker,'preserve');assert.equal(meta.description,'Original responsibilities');
  const count=(await f.admin.query("select count(*) from ab.audit_events where entity_id in ($1,$2) and action in ('department_status_changed','position_status_changed')",[unit.id,position.id])).rows[0];assert.equal(Number(count.count),4);
 }finally{await f.close();}
});

test('owner must resolve primary, additional, login and open task links before retiring Operations',async()=>{
 const f=await personnelFixture();
 try{
  const base='/api/personnel/departments';
  const gov=await f.req('POST',base,{companyId:f.co1,typeCode:'OPS'});
  const pr=await f.req('POST',base,{companyId:f.co1,typeCode:'PR'});
  const url=base+'/'+gov.id+'/status',body={status:'Inactive',revision:1,confirm:true};
  const person={companyId:f.co1,departmentId:pr.id,nameAr:'موظف تجريبي',nameEn:'Test employee',jobTitle:'Officer',hiredOn:'2026-01-01'};
  const first=await f.req('POST','/api/personnel/employees',{...person,departmentId:gov.id});
  const other=await f.req('POST','/api/personnel/employees',{...person,additionalDepartmentIds:[gov.id]});
  const task=await f.req('POST','/api/personnel/tasks',{companyId:f.co1,employeeId:other.id,title:'Open assignment',expectedResult:'Test outcome',dueOn:'2027-01-01'});
  const blocked=await f.req('POST',url,body,409);
  assert.equal(blocked.error,'departmentInUse');
  assert.equal(blocked.links.employees.length,2);
  assert.equal(blocked.links.tasks[0].title,'Open assignment');
  await f.req('POST',base+'/'+gov.id,{companyId:f.co1,typeCode:'OPS',status:'Inactive',revision:1},409);
  await f.admin.query("update ab.tasks set state='Closed' where id=$1",[task.id]);
  assert.deepEqual((await f.req('POST',url,body,409)).links.tasks,[]);
  for(const row of [first,other]){
   const path='/api/personnel/employees/'+row.id;
   const current=await f.req('GET',path);
   await f.req('POST',path,{...person,additionalDepartmentIds:[],revision:current.revision});
  }
  // A direct department task still blocks deactivation after the employees move.
  await f.admin.query("update ab.tasks set source_type='department',source_id=$2,state='Review' where id=$1",[task.id,gov.id]);
  const dependent=(await f.req('POST',url,body,409)).links;
  assert.equal(dependent.employees.length,0);
  assert.equal(dependent.tasks[0].state,'Review');
  await f.admin.query("update ab.tasks set state='Completed' where id=$1",[task.id]);
  const login=await f.employee();
  await f.admin.query('insert into ab.user_departments(tenant_id,user_id,department_id) select tenant_id,id,$2 from ab.users where id=$1',[login.id,gov.id]);
  assert.deepEqual((await f.req('POST',url,body,409)).links.accounts.map((u:any)=>u.username),[login.username]);
  await f.admin.query('update ab.user_departments set active=false where user_id=$1 and department_id=$2',[login.id,gov.id]);
  await f.admin.query('insert into ab.user_departments(tenant_id,user_id,department_id) select tenant_id,id,$2 from ab.users where id=$1',[login.id,pr.id]);
  await f.login(login.username,login.password);
  await f.req('POST',url,body,403);
  await f.login();
  await f.req('POST',url,body);
  const units=(await f.req('GET','/api/bootstrap')).departments;
  assert.equal(units.find((d:any)=>d.id===gov.id).status,'Inactive');
  assert.equal(units.find((d:any)=>d.id===gov.id).name,'العمليات والتشغيل');
  assert.equal(units.find((d:any)=>d.id===pr.id&&d.status==='Active').name,'العلاقات العامة');
  assert.equal((await f.req('GET','/api/personnel/employees/'+other.id)).departmentId,pr.id);
  const currentUser=(await f.req('GET','/api/bootstrap')).users.find((u:any)=>u.id===login.id);
  assert.deepEqual(currentUser.departmentIds,[pr.id]);
  const assign={revision:currentUser.revision,departmentIds:[pr.id,gov.id]};
  const refused=await f.req('PATCH','/api/users/'+login.id,assign,422);
  assert.equal(refused.error,'invalidDepartment');
  await f.req('POST','/api/personnel/positions',{nameAr:'منصب اختبار',nameEn:'Test job',departmentId:gov.id},422);
  await f.req('POST','/api/personnel/employees',{...person,departmentId:gov.id},422);
  await f.req('POST','/api/personnel/employees',{...person,additionalDepartmentIds:[gov.id]},422);
  await f.req('POST','/api/personnel/employees',person);
  const history=await f.admin.query('select d.name from ab.user_departments m join ab.departments d on m.department_id=d.id where m.user_id=$1 and not m.active',[login.id]);
  assert.equal(history.rows[0].name,'العمليات والتشغيل');
  const audit=await f.admin.query("select a.action,d.name from ab.audit_events a join ab.departments d on a.entity_id=d.id::text where d.id=$1 and a.action in ('department_created','department_status_changed')",[gov.id]);
  assert.equal(audit.rows.length,2);
  assert(audit.rows.every(r=>r.name==='العمليات والتشغيل'));
 }finally{await f.close();}
});

test('owner unlinks only the confirmed edge, including inactive HR records and legacy manager logins',async()=>{
 const f=await personnelFixture();
 try{
  const base='/api/personnel/departments',hr='/api/personnel/employees';
  const login=await f.employee();
  const group=await f.req('POST',base,{companyId:f.co1,scope:'group',typeCode:'PR'});
  const unit=await f.req('POST',base,{companyId:f.co1,typeCode:'PR'});
  const person={companyId:f.co1,departmentId:group.id,workCompanyIds:[f.co1,f.co2],nameAr:'موظف',nameEn:'Employee',jobTitle:'QA',hiredOn:'2026-01-01'};
  const active=await f.req('POST',hr,person);
  await f.req('POST',hr+'/'+active.id+'/login-link',{revision:1,userId:login.id,confirm:true});
  const inactive=await f.req('POST',hr,{...person,state:'Inactive',additionalDepartmentIds:[unit.id]});
  const primary=await f.req('POST',hr,{...person,state:'Inactive',departmentId:unit.id,additionalDepartmentIds:[group.id]});
  const owner=(await f.req('GET','/api/bootstrap')).actor;
  await f.admin.query('update ab.departments set manager_id=$2 where id=$1',[unit.id,owner.id]);
  await f.admin.query("update ab.settings set value=value||$2::jsonb where key=$1",['department-profile:'+unit.id,{managerId:owner.id,managerEmployeeId:active.id}]);
  await f.admin.query('insert into ab.user_departments(tenant_id,user_id,department_id) select tenant_id,id,$2 from ab.users where id=$1',[login.id,unit.id]);
  const grants=async()=> (await f.admin.query('select * from ab.permission_grants order by id')).rows;
  const companies=async()=>(await f.admin.query('select * from ab.user_companies order by user_id,company_id')).rows;
  const before=await grants(),coverage=await companies();
  const status=base+'/'+unit.id+'/status',url=base+'/'+unit.id+'/unlink';
  const stop={revision:1,confirm:true,status:'Inactive'};
  let links=(await f.req('POST',status,stop,409)).links;
  assert.deepEqual(links.employees.find((r:any)=>r.id===active.id).kinds,['employeeManager']);
  assert.deepEqual(links.accounts.find((r:any)=>r.id===login.id).employee.number,String(active.number));
  const edge=(kind:string,targetId:string)=>({kind,targetId,confirm:true,unitRevision:links.revision,
   revision:[...links.employees,...links.accounts].find(r=>r.id===targetId).revision});
  const roles=(await f.req('GET',hr+'/'+active.id)).unitRoles;
  assert.deepEqual(roles.filter((r:any)=>r.unitId===unit.id).map((r:any)=>r.kind).sort(),['employeeManager','membership']);
  const extra=edge('additional',inactive.id);
  await f.login(login.username,login.password);await f.req('POST',url,extra,403);await f.login();
  await f.req('POST',url,{...extra,confirm:false},422);
  await f.req('POST',url,{...extra,kind:'primary'},409);
  await f.req('POST',url,{...extra,unitRevision:99},409);
  links=(await f.req('POST',url,extra)).links;
  await f.req('POST',url,extra,409);
  const current=await f.req('GET',hr+'/'+inactive.id);
  assert.equal(current.state,'Inactive');assert.equal(current.departmentId,group.id);
  assert.deepEqual(current.additionalDepartmentIds,[]);assert.deepEqual(current.workCompanyIds,person.workCompanyIds);
  links=(await f.req('POST',url,edge('primary',primary.id))).links;
  const detached=await f.req('GET',hr+'/'+primary.id);
  assert.equal(detached.departmentId,null);
  assert.deepEqual(detached.additionalDepartmentIds,[group.id]);
  assert.equal(detached.state,'Inactive');
  links=(await f.req('POST',url,edge('employeeManager',active.id))).links;
  assert.equal(links.employees.length,0);
  assert.equal(links.accounts.length,2);
  await f.admin.query("update ab.users set status='Disabled',revision=revision+1 where id=$1",[login.id]);
  await f.req('POST',url,edge('membership',login.id),409);
  links=(await f.req('POST',status,{...stop,revision:links.revision},409)).links;
  links=(await f.req('POST',url,edge('membership',login.id))).links;
  const u=(await f.admin.query('select u.status,d.active from ab.users u join ab.user_departments d on u.id=d.user_id where u.id=$1 and d.department_id=$2',[login.id,unit.id])).rows[0];
  assert.deepEqual(u,{status:'Disabled',active:false});
  assert.equal(links.accounts.length,1);
  links=(await f.req('POST',url,edge('loginManager',owner.id))).links;
  assert.equal(links.accounts.length,0);
  assert.equal((await f.req('POST',status,{...stop,revision:links.revision})).status,'Inactive');
  assert.equal((await f.req('GET',hr+'/'+active.id)).departmentId,group.id);
  assert.deepEqual(await grants(),before);assert.deepEqual(await companies(),coverage);
  assert.equal((await f.admin.query("select count(*)::int n from ab.audit_events where action='department_link_removed' and entity_id=$1",[unit.id])).rows[0].n,5);
 }finally{await f.close();}
});
