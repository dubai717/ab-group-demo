import {createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {requireOk,sha} from './core.js';
import {intakeKinds,sourceChunkBytes} from './legacy-source-intake.js';

// Separate from the original project's Auth/document client. The prepared
// chunks can fit the existing 512 MiB web service without reading the Access
// database into memory. Only explicitly approved private provisioning. No public URLs or upserts.
const trainingOrigin='https://kjqtupegxnnvghxfonui.supabase.co';
export const legacyDocumentBucket='ab-legacy-training-private';
const maxCipherBytes=sourceChunkBytes+28;
const refSchema=z.object({tenant:z.uuid(),kind:intakeKinds,session:z.uuid(),attachment:z.uuid(),
  index:z.number().int().min(0).max(511),digest:z.string().regex(/^[0-9a-f]{64}$/),bytes:z.number().int().min(1).max(sourceChunkBytes)}).strict();
export type LegacyDocumentPart=z.infer<typeof refSchema>;
type Fetcher=typeof fetch;

function pathAndAad(raw:LegacyDocumentPart){
 const r=refSchema.parse(raw);
 const key=['legacy-v1',r.tenant,r.kind,r.session,r.attachment,String(r.index)].join('/');
 const aad=Buffer.from(JSON.stringify([trainingOrigin,legacyDocumentBucket,key,r.digest,r.bytes]));
 return {key,aad,r};
}
function seal(key:Buffer,aad:Buffer,bytes:Buffer){
 const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);
 c.setAAD(aad);const body=Buffer.concat([c.update(bytes),c.final()]);
 return Buffer.concat([nonce,c.getAuthTag(),body]);
}
function unseal(key:Buffer,aad:Buffer,data:Buffer){
 const d=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));d.setAAD(aad);d.setAuthTag(data.subarray(12,28));
 return Buffer.concat([d.update(data.subarray(28)),d.final()]);
}
async function readBounded(r:Response,limit:number){
 const declared=r.headers.get('content-length');
 requireOk(!declared||Number(declared)<=limit,409,'legacyObjectSize');
 requireOk(r.body,409,'legacyObjectEmpty');
 const reader=r.body.getReader();let total=0;const chunks:Buffer[]=[];
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;requireOk(total<=limit,409,'legacyObjectSize');chunks.push(Buffer.from(value));}
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return Buffer.concat(chunks,total);
}
export class TrainingLegacyStorage {
 private constructor(private secret:string,private encryptionKey:Buffer,private request:Fetcher){}
 // Config is explicit and fail-closed. The using route must separately
 // verify current owner, tenant, session, expected document and approval.
 static async open(config:{origin:string;bucket:string;secret:string;key:string;approved:boolean;createPrivate?:boolean},request:Fetcher=fetch){
  requireOk(config.approved&&config.origin===trainingOrigin&&config.bucket===legacyDocumentBucket,503,'legacyStorageNotApproved');
  requireOk(config.secret.startsWith('sb_secret_')||/^eyJ[A-Za-z0-9_.-]+\.[A-Za-z0-9_.-]+$/.test(config.secret),503,'legacyStorageInvalidSecret');
  const key=Buffer.from(config.key,'base64');requireOk(key.length===32,503,'invalidEncryptionKey');
  const store=new TrainingLegacyStorage(config.secret,key,request);
  if(config.createPrivate){
   const existing=await store.call('bucket/'+legacyDocumentBucket,'GET');
   // Storage may wrap a missing bucket as HTTP 400 with a 404 envelope.
   let absent=existing.status===404;
   if(existing.status===400){
    const body=await readBounded(existing,4096);
    try{
     const error=JSON.parse(body.toString());
     absent=String(error.statusCode)==='404'&&
       (error.code==='NoSuchBucket'||error.message==='Bucket not found');
    }catch{ /* Unknown errors must never initiate provisioning. */ }
   }else await existing.body?.cancel();
   if(absent){
    const made=await request(trainingOrigin+'/storage/v1/bucket',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
     headers:{apikey:config.secret,...(!config.secret.startsWith('sb_secret_')?{Authorization:'Bearer '+config.secret}:{}),'content-type':'application/json'},
     body:JSON.stringify({id:legacyDocumentBucket,name:legacyDocumentBucket,public:false,file_size_limit:5*1024**2,allowed_mime_types:['application/octet-stream']})});
    await made.body?.cancel();requireOk(made.ok||made.status===409,503,'legacyBucketCreationFailed');
   }else requireOk(existing.ok,503,'legacyStorageUnavailable');
  }
  await store.verifyBucket();return store;
 }
 private async call(path:string,method:string,body?:Buffer){
  return this.request(trainingOrigin+'/storage/v1/'+path,{
   method,redirect:'error',signal:AbortSignal.timeout(30000),
   headers:{apikey:this.secret,...(!this.secret.startsWith('sb_secret_')?{Authorization:'Bearer '+this.secret}:{}),
    ...(body?{'content-type':'application/octet-stream','x-upsert':'false'}:{})},
   ...(body?{body:new Uint8Array(body)}:{})
  });
 }
 async verifyBucket(){
  const r=await this.call('bucket/'+legacyDocumentBucket,'GET');
  requireOk(r.ok,503,'legacyStorageUnavailable');
  let b:any;try{b=JSON.parse((await readBounded(r,65536)).toString());}catch{requireOk(false,503,'legacyStorageInvalidBucket');}
  requireOk(b?.id===legacyDocumentBucket&&b.public===false,503,'legacyStorageNotPrivate');
  requireOk(b.file_size_limit==null||b.file_size_limit>=maxCipherBytes,503,'legacyStorageChunkLimit');
  requireOk(b.allowed_mime_types==null||b.allowed_mime_types.includes('application/octet-stream'),503,'legacyStorageMediaLimit');
 }
 private async readPart(ref:LegacyDocumentPart){
  const {key,aad,r}=pathAndAad(ref);
  const response=await this.call('object/authenticated/'+legacyDocumentBucket+'/'+key,'GET');
  requireOk(response.ok,409,'legacyObjectUnavailable');
  const encrypted=await readBounded(response,maxCipherBytes);
  requireOk(encrypted.length===r.bytes+28,409,'legacyObjectSize');
  let raw:Buffer;try{raw=unseal(this.encryptionKey,aad,encrypted);}catch{requireOk(false,409,'legacyObjectIntegrity');}
  requireOk(raw!.length===r.bytes&&sha(raw!)===r.digest,409,'legacyObjectIntegrity');return raw!;
 }
 async getVerified(ref:LegacyDocumentPart){await this.verifyBucket();return this.readPart(ref);}
 async putVerified(ref:LegacyDocumentPart,bytes:Buffer){
  const {key,aad,r}=pathAndAad(ref);
  requireOk(bytes.length===r.bytes&&sha(bytes)===r.digest,422,'legacyObjectIntegrity');
  await this.verifyBucket();
  const payload=seal(this.encryptionKey,aad,bytes);
  let uploaded=false;
  try{uploaded=(await this.call('object/'+legacyDocumentBucket+'/'+key,'POST',payload)).ok;}catch{/* ambiguous transport failure; verified read decides */}
  // Never overwrite, including retries after a lost response. A conflicting
  // object, corrupt data, or wrong AAD fails closed; no error body is logged.
  const returned=await this.readPart(ref);
  requireOk(timingSafeEqual(returned,bytes),409,'legacyObjectIntegrity');
  return {verified:true,created:uploaded,digest:r.digest,bytes:r.bytes};
 }
}
