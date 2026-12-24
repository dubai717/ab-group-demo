import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,chmod,rm,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes,randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {ApiError,sha} from '../src/core.js';
import {LegacySourceIntake,registerLegacySourceIntake,sourceChunkBytes,sourceMaxBytes,intakeKinds,requireImportOwner} from '../src/legacy-source-intake.js';

const scope='synthetic-private-volume';
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'ab-legacy-intake-'));
 await chmod(root,0o700);await writeFile(join(root,'scope'),scope,{mode:0o600});
 const key=randomBytes(32).toString('base64');
 const store=await LegacySourceIntake.open(root,scope,key);
 return {root,key,store,close:()=>rm(root,{recursive:true,force:true})};
}
const part=(data:Buffer,file:number,index:number)=>({file,index,digest:sha(data),base64:data.toString('base64')});
test('owner-only and separates every section and tenant, refuses unapproved storage',async()=>{
 const f=await fixture();
 try {
  for(const bad of [{roleId:'manager',status:'Active'},{roleId:'owner',status:'Inactive'},{}])assert.throws(()=>requireImportOwner({actor:bad}),/ownerOnly/);
  requireImportOwner({actor:{roleId:'owner',status:'Active'}});
  await assert.rejects(LegacySourceIntake.open(f.root,'wrong',f.key),/intakeStorageScopeMismatch/);
  const tenant=randomUUID(),actor=randomUUID(),ids=new Set();
  for(const kind of intakeKinds.options){
   const p={tenant,actor,kind};
   const j=await f.store.begin(p,{files:[{name:'test.csv',size:12}]});ids.add(j.id);
   assert.equal(j.kind,kind);
   assert.equal(await f.store.status({...p,tenant:randomUUID()}),null);
   await assert.rejects(f.store.status({...p,actor:randomUUID()}),/intakeOwnerMismatch/);
  }assert.equal(ids.size,intakeKinds.options.length);
 }finally{await f.close();}
});
test('large source chunks resume after restart, reject partial and mismatched chunks, verify exact bytes',async()=>{
 const f=await fixture();
 try {
  const p={tenant:randomUUID(),actor:randomUUID(),kind:'customers' as const};
  const data=Buffer.concat([Buffer.alloc(sourceChunkBytes,17),Buffer.alloc(sourceChunkBytes,23),Buffer.alloc(sourceChunkBytes,34),Buffer.from('final synthetic legacy bytes')]);
  const files=[{name:'synthetic.accdb',size:data.length}];
  const j=await f.store.begin(p,{files}),payload=part(data.subarray(0,sourceChunkBytes),0,0);
  await f.store.chunk(p,j.id,payload);
  await assert.rejects(f.store.seal(p,j.id),/intakeIncomplete/);
  const resumed=await LegacySourceIntake.open(f.root,scope,f.key);
  assert.equal((await resumed.begin(p,{files})).id,j.id);
  assert.equal((await resumed.status(p))!.files[0].uploaded,sourceChunkBytes);
  assert.deepEqual(await resumed.chunk(p,j.id,payload),await resumed.status(p));
  await assert.rejects(resumed.chunk(p,j.id,part(Buffer.alloc(sourceChunkBytes,26),0,0)),/intakeChunkConflict/);
  await assert.rejects(resumed.chunk(p,j.id,{...payload,index:99}),/invalidChunkIndex/);
  for(let i=1;i<4;i++)await resumed.chunk(p,j.id,part(data.subarray(i*sourceChunkBytes,(i+1)*sourceChunkBytes),0,i));
  const sealed=await resumed.seal(p,j.id);
  assert.equal(sealed.state,'sealed');assert.equal(await resumed.fileDigest(p,j.id,0,sealed.manifestDigest!),sha(data));
  // Encrypted files contain neither raw data nor the original file name in clear.
  const dir=join(f.root,p.tenant,p.kind);
  for(const name of await readdir(dir))assert.equal((await readFile(join(dir,name),'utf8')).includes('synthetic.accdb'),false);
  await writeFile(join(dir,j.id+'-0-1.enc'),'tampered');
  await assert.rejects(resumed.fileDigest(p,j.id,0,sealed.manifestDigest!));
  await resumed.cancel(p,j.id);assert.equal(await resumed.status(p),null);
 }finally{await f.close();}
});
test('bounded file limits, attachment ZIP only for vehicle/customer, and disabled HTTP intake fails closed',async()=>{
 const f=await fixture();
 try {
  const p={tenant:randomUUID(),actor:randomUUID(),kind:'invoice' as const};
  await assert.rejects(f.store.begin(p,{files:[{name:'big.csv',size:sourceMaxBytes+1}]}));
  await assert.rejects(f.store.begin(p,{files:[{name:'x.csv',size:1},{name:'files.zip',size:1}]}),/invalidFileType/);
  await assert.rejects(f.store.begin(p,{files:[{name:'../x.csv',size:1}]}),/invalidFileName/);
  const app=Fastify();let role='employee';
  app.setErrorHandler((err,req,reply)=>reply.code(err instanceof ApiError?err.status:400).send({error:err instanceof Error?err.message:'error'}));
  registerLegacySourceIntake(app,(handler:any)=>(req:any)=>handler(null,{actor:{roleId:role,status:'Active'}},{tenant_id:p.tenant,user_id:p.actor},req));
  try{
   assert.equal((await app.inject({method:'GET',url:'/api/legacy-source-intake/customers'})).statusCode,403);
   role='owner';
   assert.deepEqual((await app.inject({method:'GET',url:'/api/legacy-source-intake/customers'})).json(),{available:false,upload:null});
   assert.equal((await app.inject({method:'POST',url:'/api/legacy-source-intake/customers/begin',payload:{files:[{name:'x.accdb',size:1}]}})).statusCode,503);
  }finally{await app.close();}
 }finally{await f.close();}
});
test('the same HTTP chunk intake handles vehicle media and large textual accounting sources without posting',async()=>{
 const f=await fixture(),app=Fastify({bodyLimit:15*1024*1024}),tenant=randomUUID(),actor=randomUUID();
 let role='owner';
 app.setErrorHandler((err,req,reply)=>reply.code(err instanceof ApiError?err.status:400).send({error:err instanceof Error?err.message:'error'}));
 registerLegacySourceIntake(app,(handler:any)=>(req:any)=>handler(null,{actor:{roleId:role,status:'Active'}},{tenant_id:tenant,user_id:actor},req),f.store);
 async function post(url:string,payload:any,status=200){const r=await app.inject({method:'POST',url,payload});assert.equal(r.statusCode,status,r.body.slice(0,120));return r.json();}
 try{
  for(const kind of ['vehicles','invoice','receipt','voucher'] as const){
   const base='/api/legacy-source-intake/'+kind;
   const data=Buffer.alloc(sourceChunkBytes+sourceChunkBytes/2+1,kind.length);
   const j=await post(base+'/begin',{files:[{name:kind==='vehicles'?'synthetic.accdb':'synthetic.csv',size:data.length}]});
   role='employee';await post(base+'/'+j.id+'/chunk',part(data.subarray(0,sourceChunkBytes),0,0),403);role='owner';
   await post(base+'/'+j.id+'/chunk',part(data.subarray(0,sourceChunkBytes),0,0));
   await post(base+'/'+j.id+'/chunk',part(data.subarray(sourceChunkBytes),0,1));
   const ready=await post(base+'/'+j.id+'/seal',{});
   assert.equal(await f.store.fileDigest({tenant,actor,kind},j.id,0,ready.manifestDigest),sha(data));
   assert.equal(ready.state,'sealed');
  }
 }finally{await app.close();await f.close();}
});

test('only sealed verified CSV can be previewed and no import is reported',async()=>{
 const f=await fixture();
 try{
  const p={tenant:randomUUID(),actor:randomUUID(),kind:'receipt' as const};
  const data=Buffer.from('reference,amount,date\n0001,100.00,2019-09-23\n0002,,2020-01-02\n');
  const j=await f.store.begin(p,{files:[{name:'legacy.csv',size:data.length}]});
  await f.store.chunk(p,j.id,part(data,0,0));
  await assert.rejects(f.store.previewCsv(p,j.id,{manifestDigest:'a'.repeat(64),referenceColumn:'reference'}),/intakeManifestMismatch/);
  const sealed=await f.store.seal(p,j.id);
  const report=await f.store.previewCsv(p,j.id,{manifestDigest:sealed.manifestDigest,referenceColumn:'reference'});
  assert.equal(report.rows,2);assert.equal(report.imported,false);assert.equal(report.sourceSha256,sha(data));assert.equal(report.columns[1].blankRows,1);
  await assert.rejects(f.store.previewCsv({...p,actor:randomUUID()},j.id,{manifestDigest:sealed.manifestDigest,referenceColumn:'reference'}),/intakeOwnerMismatch/);
 }finally{await f.close();}
});
