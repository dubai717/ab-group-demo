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

test('owner must resolve primary, additional, login and open task links before retiring Government relations',async()=>{
 const f=await personnelFixture();
 try{
  const base='/api/personnel/departments';
  const gov=await f.req('POST',base,{companyId:f.co1,typeCode:'PRO'});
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
  await f.req('POST',base+'/'+gov.id,{companyId:f.co1,typeCode:'PRO',status:'Inactive',revision:1},409);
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
  assert.deepEqual((await f.req('POST',url,body,409)).links.accounts,[login.username]);
  await f.admin.query('update ab.user_departments set active=false where user_id=$1 and department_id=$2',[login.id,gov.id]);
  await f.admin.query('insert into ab.user_departments(tenant_id,user_id,department_id) select tenant_id,id,$2 from ab.users where id=$1',[login.id,pr.id]);
  await f.login(login.username,login.password);
  await f.req('POST',url,body,403);
  await f.login();
  await f.req('POST',url,body);
  const units=(await f.req('GET','/api/bootstrap')).departments;
  assert.equal(units.find((d:any)=>d.id===gov.id).status,'Inactive');
  assert.equal(units.find((d:any)=>d.id===gov.id).name,'العلاقات الحكومية');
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
  assert.equal(history.rows[0].name,'العلاقات الحكومية');
  const audit=await f.admin.query("select a.action,d.name from ab.audit_events a join ab.departments d on a.entity_id=d.id::text where d.id=$1 and a.action in ('department_created','department_status_changed')",[gov.id]);
  assert.equal(audit.rows.length,2);
  assert(audit.rows.every(r=>r.name==='العلاقات الحكومية'));
 }finally{await f.close();}
});
