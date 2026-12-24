import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {sha} from '../src/core.js';
import {TrainingLegacyStorage,legacyDocumentBucket,type LegacyDocumentPart} from '../src/training-legacy-storage.js';

function fake(){
 const objects=new Map<string,Uint8Array>();let publicBucket=false,loseNextResponse=false,postCount=0;
 const origin='https://kjqtupegxnnvghxfonui.supabase.co',key=randomBytes(32).toString('base64');
 const requests:string[]=[];
 const request:typeof fetch=async(input,init)=>{
  const u=new URL(String(input));assert.equal(u.origin,origin);requests.push(u.pathname);
  const path=u.pathname.replace('/storage/v1/','');
  assert.equal(init?.redirect,'error');
  if(path.startsWith('bucket/'))return new Response(JSON.stringify({id:legacyDocumentBucket,public:publicBucket,file_size_limit:5*1024**2,allowed_mime_types:['application/octet-stream']}));
  if(init?.method==='POST'){
   postCount++;assert.equal((init.headers as any)['x-upsert'],'false');
   if(objects.has(path))return new Response('',{status:400});
   objects.set(path,Uint8Array.from(init.body as Uint8Array));
   if(loseNextResponse){loseNextResponse=false;throw Error('synthetic lost response');}
   return new Response('',{status:200});
  }
  const data=objects.get(path.replace('object/authenticated/','object/'));
  return data?new Response(data as BodyInit):new Response('',{status:404});
 };
 const config={origin,bucket:legacyDocumentBucket,secret:'sb_secret_synthetic',key,approved:true};
 return {request,config,objects,requests,makePublic(){publicBucket=true;},loseResponse(){loseNextResponse=true;},posts:()=>postCount};
}
function sample(bytes:Buffer):LegacyDocumentPart{return {tenant:randomUUID(),kind:'customers',session:randomUUID(),attachment:randomUUID(),index:0,digest:sha(bytes),bytes:bytes.length};}
test('training store rejects original project, no approval and public bucket before writes',async()=>{
 const f=fake();
 await assert.rejects(TrainingLegacyStorage.open({...f.config,origin:'https://gwcujfbckejzacdoobua.supabase.co'},f.request),/legacyStorageNotApproved/);
 await assert.rejects(TrainingLegacyStorage.open({...f.config,approved:false},f.request),/legacyStorageNotApproved/);
 assert.equal(f.requests.length,0);
 f.makePublic();await assert.rejects(TrainingLegacyStorage.open(f.config,f.request),/legacyStorageNotPrivate/);
 assert.equal(f.posts(),0);
});
test('binary 4 MiB original, no base64 duplication, immutable restart and lost response',async()=>{
 const f=fake(),data=randomBytes(4*1024**2),ref=sample(data);
 let store=await TrainingLegacyStorage.open(f.config,f.request);
 f.loseResponse();assert.equal((await store.putVerified(ref,data)).verified,true);
 assert.equal(f.objects.size,1);const encrypted=[...f.objects.values()][0];
 assert.equal(encrypted.length,data.length+28);assert.notDeepEqual(encrypted.subarray(28,64),data.subarray(0,36));
 store=await TrainingLegacyStorage.open(f.config,f.request);
 assert.equal((await store.putVerified(ref,data)).created,false);
 assert.deepEqual(await store.getVerified(ref),data);
 const other=Buffer.from(data);other[0]^=255;
 await assert.rejects(store.putVerified({...ref,digest:sha(other)},other),/legacyObjectIntegrity/);
 assert.deepEqual(await store.getVerified(ref),data);
});
test('rejects moved ciphertext, damaged ciphertext and changed bucket privacy',async()=>{
 const f=fake(),data=Buffer.from('synthetic attachment'),ref=sample(data);
 const store=await TrainingLegacyStorage.open(f.config,f.request);await store.putVerified(ref,data);
 const [path,encrypted]=[...f.objects.entries()][0],other={...ref,attachment:randomUUID()};
 f.objects.set(path.replace(ref.attachment,other.attachment),encrypted);
 await assert.rejects(store.getVerified(other),/legacyObjectIntegrity/);
 encrypted[encrypted.length-1]^=1;
 await assert.rejects(store.getVerified(ref),/legacyObjectIntegrity/);
 f.makePublic();await assert.rejects(store.putVerified(ref,data),/legacyStorageNotPrivate/);
});

import {initialImportMigration} from '../deploy/business-centers-catalog.mjs';
import {personnelFixture} from './personnel-fixture.js';
import {security,transaction} from '../src/core.js';

import {LegacySourceIntake,sourceChunkBytes} from '../src/legacy-source-intake.js';
import {preparedCustomers} from '../src/prepared-customers.js';
import {scalarFields} from '../src/legacy-projection.mjs';

test('training Access frames persist encrypted, resume across restarts, require matching approval and keep group customers unassigned',async()=>{
 const f=await personnelFixture(),transport=fake(),tenant=f.org.tenant,actor=f.org.user;
 const p={tenant,actor,kind:'customers' as const},s={tenant_id:tenant,user_id:actor};
 const tx=<T>(fn:(c:any)=>Promise<T>)=>transaction(f.runtime,tenant,actor,fn);
 try{
  const sql=initialImportMigration().sql;
  await assert.rejects(f.admin.query(sql),/training cycle required/);
  await f.admin.query("insert into ab.settings values($1,'training-cycle-v1',$2)",[tenant,{cycle:randomUUID()}]);
  await f.admin.query(sql);
  const open=async()=>LegacySourceIntake.training(await TrainingLegacyStorage.open(transport.config,transport.request),f.secret.key,20*1024**2);
  const store=await open(),cipher=security(f.secret.key);
  const payload=randomBytes(sourceChunkBytes*2+51),fileNumber=789012;
  const raw={...Object.fromEntries(scalarFields.map(k=>[k,null])),'Costomer ID':fileNumber,'Costomer Name':'عميل اصطناعي','Costomer Mobil NO':'003-OLD','Costomer Stute':'Terminated','Visa Branch':'Old Company'};
  const meta=Buffer.from(JSON.stringify({raw,fileNumber,source:sha('synthetic'),attachments:[{fileNumber,field:'Passport Copy',ordinal:1,bytes:payload.length,sha256:sha(payload),extraction:'decoded',originalMetadata:{},detectedFormat:'unknown'}]}));
  const frame=Buffer.concat([Buffer.alloc(4),meta,payload]);frame.writeUInt32BE(meta.length);
  const start=await tx(c=>store.inTransaction(c).begin(p,{files:[{name:'customers.abpack',size:frame.length}]}));
  for(let offset=0,index=0;offset<frame.length;offset+=sourceChunkBytes,index++){
   const b=frame.subarray(offset,offset+sourceChunkBytes),instance=await open();
   await tx(c=>instance.inTransaction(c).chunk(p,start.id,{file:0,index,digest:sha(b),base64:b.toString('base64')}));
  }
  const sealed=await tx(c=>store.inTransaction(c).seal(p,start.id));
  const call=(args:any)=>tx(c=>preparedCustomers(c,s,store,cipher,start.id,{manifestDigest:sealed.manifestDigest,...args}));
  const preview=await call({});
  assert.equal(preview.rows?.[0].number,fileNumber);
  await assert.rejects(call({confirmed:true,token:'incorrect'}),/reviewLatestBatch/);
  const find=()=>f.admin.query('select * from ab.customers where file_number=$1',[fileNumber]);
  assert.equal((await find()).rowCount,0);
  assert.equal((await call({confirmed:true,token:preview.token})).saved,1);
  await assert.rejects(call({confirmed:true,token:preview.token}));
  const row=(await find()).rows[0],data=cipher.open(row.payload_cipher);
  assert.equal(row.company_id,null);assert.equal(row.status,'Ended');assert.equal(row.type,null);
  assert.deepEqual(data.legacy.raw,raw);assert.equal(data.phones[0].number,'003-OLD');
  assert.equal(data.residencyEmployer,'Old Company');assert.equal(data.legacy.attachments[0].sha256,sha(payload));
  assert.equal((await f.req('GET','/api/customers?q='+fileNumber)).rows[0].id,row.id);
  const list=await f.req('GET','/api/registers/customers');assert.ok(list.rows.some((r:any)=>r.id===row.id));
  const profile=await f.req('GET','/api/customers/'+row.id);assert.equal(profile.groupEditable,true);assert.ok(!profile.legacy);
  await f.req('PATCH','/api/customers/'+row.id+'/group-profile',{revision:profile.revision,fullName:'Revised',nationality:'',birthDate:'',residencyEmployer:'Old Company',notes:''});
  assert.deepEqual(cipher.open((await find()).rows[0].payload_cipher).legacy.raw,raw);
  assert.equal((await f.req('GET','/api/customers?q='+fileNumber+'&companies='+f.co1)).total,0);
 }finally{await f.close();}
});

import {historicalBatch} from '../src/historical-import.js';
import {model} from '../src/data.js';
test('four company-bound historical registers preserve original links, dates and amounts with zero new ledger rows',async()=>{
 const f=await personnelFixture(),transport=fake(),tenant=f.org.tenant,actor=f.org.user;
 const s={tenant_id:tenant,user_id:actor},cipher=security(f.secret.key);
 const tx=<T>(fn:(c:any)=>Promise<T>)=>transaction(f.runtime,tenant,actor,fn);
 try{
  await f.admin.query("insert into ab.settings values($1,'training-cycle-v1',$2)",[tenant,{cycle:randomUUID()}]);
  await f.admin.query(initialImportMigration().sql);
  const store=LegacySourceIntake.training(await TrainingLegacyStorage.open(transport.config,transport.request),f.secret.key,20*1024**2);
  const totals=async()=> (await f.admin.query('select (select count(*) from ab.finance_receipts) r,(select count(*) from ab.finance_vouchers) v,(select count(*) from ab.finance_deposits) d,(select count(*) from ab.vehicle_invoices) i,(select count(*) from ab.finance_journals) j')).rows;
  const before=await totals();
  const number=(await f.admin.query('select file_number from ab.customers where company_id=$1 limit 1',[f.co1])).rows[0].file_number;
  const docs:any[]=[];
  for(const kind of ['invoice','receipt','voucher','deposit','invoice'] as const){
   const p={tenant,actor,kind},companyId=f.co1,sourceKey='0001-'+kind;
   const links=kind==='invoice'?[]:[{kind:'invoice',reference:'0001-invoice'}];
   const row={companyId,kind,sourceKey,date:'2014-01-02',customerNumber:number,amount:'1000.05',currency:'AED',links};
   const b=Buffer.from(JSON.stringify(row)+'\n');
   const result=await tx(async c=>{
    const n=store.inTransaction(c);
    const a=await n.begin(p,{files:[{name:'archive.jsonl',size:b.length}]});
    await n.chunk(p,a.id,{file:0,index:0,digest:sha(b),base64:b.toString('base64')});
    return n.seal(p,a.id);
   });
   const call=(body:any)=>tx(async c=>historicalBatch(c,await model(c,actor,cipher),s,store,cipher,kind,result.id,{manifestDigest:result.manifestDigest,companyId,...body}));
   await assert.rejects(call({companyId:f.co2}),/companyMismatch/);
   if(docs.length===4){await assert.rejects(call({}),/duplicate/);break;}
   const review=await call({});
   assert.deepEqual(review.rows,[row]);
   assert.equal((await call({confirmed:true,token:review.token})).saved,1);
   docs.push(row);
  }
  assert.deepEqual(await totals(),before);
  const rows=(await f.admin.query('select * from ab.initial_documents')).rows;
  assert.equal(rows.length,4);
  for(const entry of rows){
   const {related,...saved}=cipher.open(entry.payload_cipher);
   assert.deepEqual(saved,docs.find(d=>d.kind===entry.kind));
   if(entry.kind!=='invoice')assert.deepEqual(related,[rows.find(x=>x.kind==='invoice').id]);
  }
 }finally{await f.close();}
});

import {build} from '../src/app.js';
test('owner HTTP login through resumable vehicle upload, preview, commit, register, scope and closure',async()=>{
 const f=await personnelFixture(),transport=fake(),tenant=f.org.tenant;
 const origin='http://127.0.0.1:3100';
 const store=LegacySourceIntake.training(await TrainingLegacyStorage.open(transport.config,transport.request),f.secret.key,20*1024**2);
 const app=await build({legacySourceIntake:store,pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects});
 try{
  await f.admin.query("insert into ab.settings values($1,'training-cycle-v1',$2)",[tenant,{cycle:randomUUID()}]);
  await f.admin.query(initialImportMigration().sql);
  const login=await app.inject({method:'POST',url:'/api/login',payload:{username:f.username,password:f.password},headers:{origin,'x-ab-request':'1'}});
  assert.equal(login.statusCode,200);
  const cookie=String(login.headers['set-cookie']).split(';')[0];
  const csrf=(await app.inject({method:'GET',url:'/api/bootstrap',headers:{cookie}})).json().csrfToken;
  const base='/api/legacy-source-intake/vehicles';
  const call=async(path:string,payload?:any,status=200)=>{
   const r=await app.inject({method:payload?'POST':'GET',url:base+path,payload,headers:{cookie,origin,'x-ab-request':'1','x-csrf-token':csrf,'idempotency-key':randomUUID()}});
   assert.equal(r.statusCode,status,path+' '+r.json()?.error);return r.json();
  };
  const customerFileNumber=(await f.admin.query('select file_number from ab.customers where company_id=$1 limit 1',[f.co1])).rows[0].file_number;
  const row={kind:'vehicles',companyId:f.co1,customerFileNumber,fileNumber:'70903',currency:'AED',vin:'SYNTHETIC70903',plate:'00031',vehicleType:'Bus',financeType:'cash',status:'Terminated',registeredOn:'2017-01-01'};
  const b=Buffer.from(JSON.stringify(row));
  const start=await call('/begin',{files:[{name:'vehicle.jsonl',size:b.length}]});
  await call('/'+start.id+'/chunk',{file:0,index:0,digest:sha(b),base64:b.toString('base64')});
  const {manifestDigest}=await call('/'+start.id+'/seal',{});
  const path='/'+start.id+'/history',body={manifestDigest,companyId:f.co1};
  await call(path,{...body,companyId:f.co2},422);
  const preview=await call(path,body);assert.deepEqual(preview.rows,[row]);
  const confirmed=await call(path,{...body,token:preview.token,confirmed:true});assert.equal(confirmed.saved,1);
  const actual=(await f.admin.query('select * from ab.vehicles where file_number=$1',[row.fileNumber])).rows[0];
  assert.equal(actual.status,row.status);assert.equal(actual.company_id,f.co1);
  assert.equal(security(f.secret.key).open(actual.payload_cipher).plate,row.plate);
  const state=await call('/lifecycle');
  await call('/lifecycle',{kind:'vehicles',token:state.token,allCompaniesReconciled:true});
  await call('/begin',{files:[{name:'vehicle.jsonl',size:b.length}]},409);
 }finally{await app.close();await f.close();}
});

test('private bucket bootstrap accepts only explicit absence and verifies the resulting policy',async()=>{
 for(const code of [403,404]){
  const f=fake();let created=false;
  const open=()=>TrainingLegacyStorage.open({...f.config,createPrivate:true},async(url,init)=>{
   if(created)return f.request(url,init);
   if(init?.method==='POST'){
    assert.equal(code,404);assert.equal(JSON.parse(String(init.body)).public,false);
    created=true;return Response.json({});
   }
   return Response.json({message:'Bucket not found',statusCode:String(code)},{status:400});
  });
  if(code===403)await assert.rejects(open,/legacyStorageUnavailable/);else await open();
  assert.equal(created,code===404);
 }
});

test('customer approval covers every page and rejects early approval, cursor replay and cross-page duplicates',async()=>{
 const f=await personnelFixture(),transport=fake(),tenant=f.org.tenant,actor=f.org.user;
 const p={tenant,actor,kind:'customers' as const},s={tenant_id:tenant,user_id:actor};
 const tx=<T>(fn:(c:any)=>Promise<T>)=>transaction(f.runtime,tenant,actor,fn);
 try{
  const sql=initialImportMigration().sql;
  await assert.rejects(f.admin.query(sql),/training cycle required/);
  await f.admin.query("insert into ab.settings values($1,'training-cycle-v1',$2)",[tenant,{cycle:randomUUID()}]);
  await f.admin.query(sql);
  const open=async()=>LegacySourceIntake.training(await TrainingLegacyStorage.open(transport.config,transport.request),f.secret.key,20*1024**2);
  const store=await open(),cipher=security(f.secret.key);

  async function stage(duplicate:boolean){
   const frame=Buffer.concat(Array.from({length:26},(_,i)=>{
    const fileNumber=900000+(duplicate&&i===25?0:i);
    const raw={...Object.fromEntries(scalarFields.map(k=>[k,null])),'Costomer ID':fileNumber,'Costomer Name':'Synthetic '+i};
    const meta=Buffer.from(JSON.stringify({raw,fileNumber,source:sha('synthetic'),attachments:[]}));
    const header=Buffer.alloc(4);header.writeUInt32BE(meta.length);
    return Buffer.concat([header,meta]);
   }));
   const {id}=await tx(c=>store.inTransaction(c).begin(p,{files:[{name:'customers.abpack',size:frame.length}]}));
   await tx(c=>store.inTransaction(c).chunk(p,id,{file:0,index:0,digest:sha(frame),base64:frame.toString('base64')}));
   const {manifestDigest}=await tx(c=>store.inTransaction(c).seal(p,id));
   const call=(args:any)=>tx(c=>preparedCustomers(c,s,store,cipher,id,{manifestDigest,...args}));
   const first=await call({});
   assert.equal(first.rows.length,25);assert.equal(first.token,undefined);assert.ok(first.cursor);
   await assert.rejects(call({confirmed:true}),/reviewLatestBatch/);
   return {call,id,cursor:first.cursor};
  }
  const bad=await stage(true);
  await assert.rejects(bad.call({cursor:bad.cursor}),/duplicate/);
  await tx(c=>store.inTransaction(c).cancel(p,bad.id));
  const {call,id,cursor}=await stage(false);
  const result=await call({cursor});assert.equal(result.expected,26);assert.ok(result.token);
  await assert.rejects(call({cursor}),/reviewLatestBatch/);
  const count=async()=>(await f.admin.query('select id from ab.customers where initial_source_id=$1',[id])).rowCount;
  assert.equal(await count(),0);
  const approved={confirmed:true,token:result.token};
  assert.equal((await call(approved)).total,25);
  assert.equal((await call(approved)).total,26);
  await assert.rejects(call(approved));assert.equal(await count(),26);
 }finally{await f.close();}
});
