import {randomUUID,createHash, timingSafeEqual} from 'node:crypto';
import {createRequire} from 'node:module';
import {z} from 'zod';
import {requireOk,security} from './core.js';
import {audit} from './data.js';
import {recordBatch} from './import-lifecycle.js';
import {LegacySourceIntake,requireImportOwner,sourceChunkBytes} from './legacy-source-intake.js';
import {mapLegacyCustomer,attachmentFields} from './legacy-projection.mjs';
const P=createRequire(import.meta.url)('../../customer-policy.js');
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const scalar=z.union([z.string(),z.number(),z.boolean(),z.null(),
 z.object({$accessDate:z.string()}).strict(),z.object({$accessBigInt:z.string()}).strict(),z.object({$accessBinary:z.string()}).strict()]);
const frame=z.object({fileNumber:z.number().int().positive(),raw:z.record(z.string(),scalar),
 source:hash,attachments:z.array(z.object({
 fileNumber:z.number().int().positive(),field:z.enum(attachmentFields),ordinal:z.number().int().positive(),
 bytes:z.number().int().nonnegative(),sha256:hash.nullable(),extraction:z.enum(['missing','decoded','unresolved-wrapper']),
 originalMetadata:z.record(z.string(),scalar),detectedFormat:z.string().nullable()
 }).strict()).max(256)}).strict();
const input=z.object({manifestDigest:hash,token:z.string().max(256).optional(),confirmed:z.literal(true).optional()}).strict();
type Cipher=ReturnType<typeof security>;
export async function preparedCustomers(c:any,s:any,store:LegacySourceIntake,cipher:Cipher,id:string,body:unknown){
 const d=input.parse(body),p={tenant:s.tenant_id,actor:s.user_id,kind:'customers' as const};
 const file=await store.inTransaction(c).reader(p,z.uuid().parse(id),d.manifestDigest);
 requireOk(file.name.endsWith('.abpack'),422,'preparedSourceRequired');
 const state=(await c.query('select next_byte, imported_rows from ab.initial_sources where tenant_id=$1 and id=$2 and current_source for update',[p.tenant,id])).rows[0];
 requireOk(state,409,'staleImport');
 const start=Number(state.next_byte),batch=[],seen=new Set<number>();
 let pos=start;
 while(pos<file.size&&batch.length<25&&pos-start<4*1024*1024){
  const n=(await file.read(pos,4)).readUInt32BE();pos+=4;
  requireOk(n>0&&n<=256*1024,422,'invalidFrame');
  const data=frame.parse(JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(await file.read(pos,n))));pos+=n;
  const mapped=mapLegacyCustomer(data.raw);
  requireOk(mapped.originalFileNumber===data.fileNumber&&!seen.has(data.fileNumber),409,'duplicateOrMismatchedNumber');
  seen.add(data.fileNumber);
  const ordinals=new Set<string>(),attachments=[];
  for(const a of data.attachments){
   const key=a.field+':'+a.ordinal;
   requireOk(!ordinals.has(key)&&a.fileNumber===data.fileNumber,409,'attachmentMismatch');ordinals.add(key);
   const offset=pos,h=createHash('sha256');
   for(let remaining=a.bytes;remaining>0;){
    const count=Math.min(sourceChunkBytes,remaining);h.update(await file.read(pos,count));pos+=count;remaining-=count;
   }
   requireOk(a.extraction==='missing'?a.bytes===0&&a.sha256===null:h.digest('hex')===a.sha256,409,'attachmentMismatch');
   attachments.push({...a,offset});
  }
  batch.push({mapped,attachments,source:data.source});
 }
 requireOk(batch.length>0,409,'emptyBatch');
 const conflicts=(await c.query('select file_number::text n from ab.customers where tenant_id=$1 and file_number=any($2::bigint[])',[p.tenant,[...seen]])).rows.map((r:any)=>r.n);
 const token=cipher.digest(JSON.stringify([p,id,d.manifestDigest,start,pos,batch]));
 const rows=batch.map(({mapped,attachments})=>({number:mapped.originalFileNumber,name:mapped.candidate.fullName,
    status:mapped.candidate.status,residence:mapped.candidate.residencyEmployer,phone:mapped.candidate.phone?.number,
    attachments:attachments.length,missing:attachments.filter(a=>a.extraction!=='decoded').length,issues:mapped.issues}));
 if(!d.confirmed)return {token,rows,conflicts,previous:state.imported_rows,last:pos===file.size};
 requireOk(!conflicts.length&&d.token&&Buffer.byteLength(d.token)===Buffer.byteLength(token)&&timingSafeEqual(Buffer.from(token),Buffer.from(d.token)),409,'reviewLatestBatch');
 for(const {mapped,attachments,source} of batch){
  const v=mapped.candidate,customer=randomUUID();
  const profile={fullName:v.fullName,nationality:v.nationality,birthDate:v.birthDate,residencyEmployer:v.residencyEmployer,
   residencyCompanyId:null,sponsorCompanyId:null,notes:v.notes,identityDocuments:[],address:{details:v.addressText},
   phones:v.phone?[{...v.phone,id:randomUUID(),primary:true,whatsapp:false}]:[],
   legacy:{source,raw:mapped.raw,attachments,issues:mapped.issues,openedOn:v.openedOn,endedOn:v.endedOn}};
  const tokens=[v.fullName,v.nationality,v.phone?.number].filter(Boolean).map(x=>cipher.digest(P.normalize(x)));
  await c.query(`insert into ab.customers(id,tenant_id,initial_source_id,file_number,type,status,payload_cipher,search_tokens,created_by)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[customer,p.tenant,id,mapped.originalFileNumber,v.type,v.status,cipher.seal(profile),tokens,p.actor]);
  await c.query("insert into ab.customer_numbers(tenant_id,next_number) values($1,$2::bigint+1) on conflict(tenant_id) do update set next_number=greatest(ab.customer_numbers.next_number,excluded.next_number)",[p.tenant,mapped.originalFileNumber]);
  await audit(c,p.tenant,p.actor,'initial_customer','customer',customer,['originalFileNumber','source','attachments']);
 }
 await c.query('update ab.initial_sources set next_byte=$2,imported_rows=imported_rows+$3,current_source=$4 where id=$1',[id,pos,batch.length,pos<file.size]);
 await recordBatch(c,s,p.kind,id);
 return {saved:batch.length,total:state.imported_rows+batch.length,last:pos===file.size};
}
export function registerPrepared(app:any,route:any,store:LegacySourceIntake|undefined,cipher:Cipher){
 app.post('/api/legacy-source-intake/customers/:id/records',route(async(c:any,m:any,s:any,r:any)=>{
  requireImportOwner(m);requireOk(store,503,'legacyIntakeUnavailable');
  return preparedCustomers(c,s,store,cipher,r.params.id,r.body);
 }));
}
