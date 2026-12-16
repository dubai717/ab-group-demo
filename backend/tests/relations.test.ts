import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personnelFixture} from './personnel-fixture.js';

test('owner consolidates current PR links once within company boundaries, retaining historical records',async()=>{
 const f=await personnelFixture();
 try{
  const base='/api/personnel/departments',action='/api/personnel/unify-relations';
  const old=async(companyId:string,scope='company')=>{
   const unit=await f.req('POST',base,{companyId,typeCode:'OPS',scope});
   await f.admin.query("update ab.departments set name='العلاقات الحكومية' where id=$1",[unit.id]);
   await f.admin.query('update ab.settings set value=value||$2::jsonb where key=$1',['department-profile:'+unit.id,{nameAr:'العلاقات الحكومية',nameEn:'Government relations',typeCode:'PRO',code:'PRO'}]);
   return unit.id;
  };
  const {id:to}=await f.req('POST',base,{companyId:f.co1,typeCode:'PR'});
  const from=await old(f.co1),group=await old(f.co2,'group');
  const shown=(await f.req('GET',base)).rows.find((d:any)=>d.id===from);
  assert.equal(shown.nameAr,'العلاقات العامة');
  assert.equal(shown.nameEn,'Public Relations');
  assert.equal((await f.admin.query('select name from ab.departments where id=$1',[from])).rows[0].name,'العلاقات الحكومية');
  const login=await f.employee();
  const position=await f.req('POST','/api/personnel/positions',{nameAr:'منصب اختبار',nameEn:'Officer',departmentId:from});
  const rule='dashboard-security-user:'+login.id;
  await f.admin.query('insert into ab.settings(tenant_id,key,value) select tenant_id,$2,$3 from ab.users where id=$1',[login.id,rule,{departmentIds:[from,to],companyIds:[f.co1]}]);
  const person={companyId:f.co1,departmentId:from,nameAr:'موظف اختبار',nameEn:'Officer',jobTitle:'Officer',hiredOn:'2026-01-01'};
  const employee=await f.req('POST','/api/personnel/employees',person);
  const secondary=await f.req('POST','/api/personnel/employees',{...person,departmentId:to,additionalDepartmentIds:[from]});
  for(const state of ['Open','Completed']){
   const task=await f.req('POST','/api/personnel/tasks',{companyId:f.co1,employeeId:employee.id,title:state,expectedResult:'Test outcome',dueOn:'2027-01-01'});
   await f.admin.query("update ab.tasks set source_type='department',source_id=$2,state=$3 where id=$1",[task.id,from,state]);
  }
  await f.admin.query('insert into ab.user_departments(tenant_id,user_id,department_id) select tenant_id,id,$2 from ab.users where id=$1',[login.id,from]);
  await f.admin.query(`insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,department_id)
   select gen_random_uuid(),tenant_id,id,id,(select id from ab.permissions limit 1),'department',$2 from ab.users where id=$1`,[login.id,from]);
  const companies=async()=>(await f.admin.query("select * from ab.permission_grants where scope_type='company' order by id")).rows;
  await f.admin.query(`insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,company_id)
   select gen_random_uuid(),tenant_id,id,id,(select id from ab.permissions limit 1),'company',$2 from ab.users where id=$1`,[login.id,f.co2]);
  const initial=await companies();
  assert.ok(initial.length);
  await f.login(login.username,login.password);
  await f.req('POST',action,{confirm:true},403);
  await f.login();
  assert.equal((await f.req('POST',action,{confirm:true})).count,2);
  assert.equal((await f.req('POST',action,{confirm:true})).count,0);
  const directory=await f.req('GET',base);
  assert(!directory.types.some((d:any)=>d.code==='PRO'));
  assert(!directory.rows.some((d:any)=>d.id===from));
  assert.equal(directory.rows.find((d:any)=>d.id===group).nameAr,'العلاقات العامة');
  assert.equal(directory.rows.find((d:any)=>d.id===group).companyId,f.co2);
  const bootstrap=await f.req('GET','/api/bootstrap');
  assert(!bootstrap.departments.some((d:any)=>d.id===from));
  assert.deepEqual(bootstrap.users.find((u:any)=>u.id===login.id).departmentIds,[to]);
  assert.equal((await f.req('GET','/api/personnel/employees/'+employee.id)).departmentId,to);
  assert.deepEqual((await f.req('GET','/api/personnel/employees/'+secondary.id)).additionalDepartmentIds,[]);
  assert.deepEqual(await companies(),initial);
  const setting=async(key:string)=>(await f.admin.query('select value from ab.settings where key=$1',[key])).rows[0].value;
  assert.deepEqual(await setting(rule),{departmentIds:[to],companyIds:[f.co1]});
  assert.equal((await setting('personnel-positions')).find((p:any)=>p.id===position.id).departmentId,to);
  assert.deepEqual((await f.admin.query("select department_id from ab.permission_grants where user_id=$1 and scope_type='department' and revoked_at is null",[login.id])).rows,[{department_id:to}]);
  assert.deepEqual((await f.admin.query("select state,source_id from ab.tasks where source_type='department' order by state")).rows,[{state:'Completed',source_id:from},{state:'Open',source_id:to}]);
  assert.equal((await f.admin.query("select value->'source'->>'name' name from ab.settings where key=$1",['department-history:'+group])).rows[0].name,'العلاقات الحكومية');
  await f.req('POST',base,{companyId:f.co2,typeCode:'PRO'},422);
 }finally{await f.close()}
});
