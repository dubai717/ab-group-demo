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
