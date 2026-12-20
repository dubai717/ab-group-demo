import test from 'node:test';
import assert from 'node:assert/strict';
import {personnelFixture} from './personnel-fixture.js';

test('AB-011: group HR membership filters logins without granting membership',async()=>{
 const f=await personnelFixture();
 try{
  const path='/api/personnel/departments';
  const group=await f.req('POST',path,{companyId:f.co2,typeCode:'PR',scope:'group'});
  const duplicate=await f.req('POST',path,{companyId:f.co1,typeCode:'PR',scope:'company',status:'Inactive'});
  const user=await f.employee();
  const staff=await f.req('POST','/api/personnel/employees',{companyId:f.co1,departmentId:group.id,nameAr:'موظف تجريبي',nameEn:'Test employee',jobTitle:'Test',hiredOn:'2026-01-01',workCompanyIds:[f.co1]});
  await f.req('POST','/api/personnel/employees/'+staff.id+'/login-link',{userId:user.id,revision:1,confirm:true});
  const b=await f.req('GET','/api/bootstrap'),u=b.users.find((x:any)=>x.id===user.id);
  assert.deepEqual(u.staffUnitIds,[group.id]);
  assert.ok(!u.departmentIds.includes(group.id));
  assert.equal(b.departments.find((x:any)=>x.id===group.id).scope,'group');
  const archive={revision:1,confirm:true};
  await f.req('POST',path+'/'+group.id+'/archive',archive,409);
  await f.req('POST',path+'/'+duplicate.id+'/archive',archive);
  assert.ok(!(await f.req('GET',path)).rows.some((x:any)=>x.id===duplicate.id));
  assert.deepEqual((await f.req('GET','/api/bootstrap')).users.find((x:any)=>x.id===user.id).staffUnitIds,[group.id]);
  await f.login(user.username,user.password);
  await f.req('POST',path+'/'+group.id+'/archive',archive,403);
 }finally{await f.close();}
});

test('AB-012: edit group responsibilities without narrowing scope or changing code',async()=>{
 const f=await personnelFixture();
 try{
  const path='/api/personnel/departments',body={companyId:f.co2,typeCode:'PR',scope:'group'};
  const {id}=await f.req('POST',path,body);
  const local=await f.req('POST',path,{...body,scope:'company',companyId:f.co1});
  await f.req('POST',path+'/'+local.id,{...body,scope:'company',companyId:f.co1,revision:1,description:'Local tasks'});
  const check=(await f.req('GET',path)).rows.find((r:any)=>r.id===local.id);
  assert.deepEqual([check.scope,check.companyId,check.description],['company',f.co1,'Local tasks']);
  await f.req('POST',path+'/'+id,{...body,scope:'company',revision:1},409);
  await f.req('POST',path+'/'+id,{...body,revision:1,description:'Group tasks'});
  const row=(await f.req('GET',path)).rows.find((r:any)=>r.id===id);
  assert.deepEqual([row.nameEn,row.scope,row.companyId,row.description],['Public Relations','group',f.co2,'Group tasks']);
 }finally{await f.close();}
});
