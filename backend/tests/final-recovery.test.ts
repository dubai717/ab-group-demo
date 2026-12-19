import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {personnelFixture} from './personnel-fixture.js';
import {security} from '../src/core.js';
import {today} from '../src/vehicle-domain.js';

test('FR10-011 payment appointment and promises block recovery, evidence expires on reschedule',async()=>{
 const f=await personnelFixture();
 try{
  await f.admin.query(await readFile('supabase/additive/014_followup_and_eos.sql','utf8'));
  const employee=(await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:f.org.user,nameAr:'محصل اختبار',nameEn:'Collector',jobTitle:'Collections',hiredOn:'2024-01-01'})).id;
  const cipher=security(f.secret.key);
  const cu=(await f.admin.query('select payload_cipher from ab.customers where id=$1',[f.client])).rows[0];
  await f.admin.query('update ab.customers set payload_cipher=$2 where id=$1',[f.client,cipher.seal({...cipher.open(cu.payload_cipher),phones:[{id:'qa',number:'+971500000001',status:'valid'}]})]);
  const req=await f.request(),v=await f.register(req.id);
  await f.fund(req.id);
  await f.contract(v.id,{startOn:'2027-01-01',serviceMonthly:'0'});
  const fileId=await f.file(v.id,'handover'),path='/api/vehicles/'+v.id;
  const bill=await f.bill('200',f.items.salik,{vehicleId:v.id});
  const attempt=(await f.req('POST','/api/collections/tasks',{invoiceId:bill.id,employeeId:employee,dueOn:today()})).id;
  const request={kind:'wanted',contactReview:'Failed calls',promiseReview:'History checked',rescheduleReview:'Reviewed alternatives',reason:'Synthetic test',legalBasis:'Synthetic authority',fileId};
  const submit=(status:number)=>f.req('POST',path+'/actions',request,status);
  const contact=(details:any)=>f.req('POST','/api/collections/tasks/'+attempt+'/attempts',{phoneId:'qa',note:'Test follow up',...details});
  const nextAt=new Date(Date.now()+172800000).toISOString();
  await submit(409);
  await contact({outcome:'no_answer'});
  await f.req('POST',path+'/reschedule',{months:3,startOn:'2027-01-01',consentFileId:fileId,reason:'Signed consent'});
  await submit(409);
  await f.req('POST',path+'/notes',{text:'Follow-up after rescheduling',collectionStage:'intensive'});
  const action=await submit(200);
  await contact({chainVersion:2,outcome:'answered',followupType:'payment',nextAt});
  await f.req('POST','/api/vehicle-actions/'+action.id+'/decision',{decision:'Approved',reason:'Recheck appointment'},409);
  const second=await f.bill('150',f.items.salik,{vehicleId:v.id});
  const other=await f.req('POST','/api/collections/tasks',{invoiceId:second.id,employeeId:employee,dueOn:today()});
  await f.req('POST','/api/collections/tasks/'+other.id+'/attempts',{phoneId:'qa',outcome:'promise',nextAt,note:'payment promised'});
  await submit(409);
  assert.equal((await f.admin.query('select count(*) from ab.vehicle_recovery_tasks where vehicle_id=$1',[v.id])).rows[0].count,'0');
 }finally{await f.close();}
});
