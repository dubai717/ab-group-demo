import test from 'node:test';
import assert from 'node:assert/strict';
import {personnelFixture} from './personnel-fixture.js';
test('AB-003: confirmed archive is owner only, preserves history and blocks linked accounts',async()=>{
 const f=await personnelFixture();
 try{
  const base='/api/personnel/employees';
  const create=()=>f.req('POST',base,{companyId:f.co1,nameAr:'سجل تجريبي',nameEn:'Synthetic',jobTitle:'QA',hiredOn:'2025-01-01'});
  const free=await create(),linked=await create(),user=await f.employee();
  const archive=(row:any,code=200,revision=1)=>f.req('POST',base+'/'+row.id+'/archive',{number:row.number,confirm:true,reason:'duplicate',revision},code);
  await f.req('POST',base+'/'+linked.id+'/login-link',{confirm:true,revision:1,userId:user.id});
  await archive(linked,409,2);
  await f.login(user.username,user.password);await archive(free,403);await f.login();
  await archive({...free,number:'99999'},409);
  assert.equal((await archive(free)).state,'Inactive');
  await archive(free,409);
  const inactive=await f.req('POST',base,{companyId:f.co1,nameAr:'غير نشط',nameEn:'Inactive',state:'Inactive',jobTitle:'QA',hiredOn:'2025-01-01'});
  const list=(await f.req('GET',base)).rows;
  assert.equal(list.find((row:any)=>row.id===free.id).archived,true);
  assert.equal(list.find((row:any)=>row.id===inactive.id).archived,false);
  assert.equal((await f.req('GET',base+'/'+inactive.id)).archived,false);
  const sample=await create();
  await f.login(user.username,user.password);
  await f.req('POST',base+'/'+sample.id+'/archive',{number:sample.number,revision:1,confirm:true,reason:'test'},403);
  await f.login();
  await f.req("POST",base+"/"+sample.id+"/archive",{number:sample.number,revision:1,confirm:true,reason:"test"});
  assert.equal((await f.admin.query("select * from ab.hr_terminations where employee_id in ($1,$2)",[sample.id,free.id])).rowCount,0);
  assert.equal((await f.req('GET',base+'/'+sample.id)).archived,true);
  assert.equal((await f.req('GET',base+'/'+sample.id)).state,'Inactive');
  assert.equal((await f.admin.query("select * from ab.hr_audit_events where employee_id=$1 and kind='employee_archived'",[sample.id])).rowCount,1);
  assert.equal((await f.req('GET',base+'/'+free.id)).state,'Inactive');
  assert.equal((await f.admin.query("select * from ab.hr_audit_events where employee_id=$1 and kind='employee_archived'",[free.id])).rowCount,1);
 }finally{await f.close();}
});
