import {requireOk,sha} from './core.js';
import {sourceChunkBytes} from './legacy-source-intake.js';

// Only server-parsed offsets from a sealed, authenticated package enter this index.
// Stored inside the encrypted business record. Never accept locators from HTTP.
export function indexedFiles(state:any,files:any[],clean=new Set<string>()){
 const f=state.files[0];
 return files.map((a,i)=>{
  const {offset,bytes:size,sha256}=a;
  requireOk(state.state==='sealed'&&Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(size)&&size>=0&&offset+size<=f.size,409,'attachmentMismatch');
  const parts=[];
  for(let index=Math.floor(offset/sourceChunkBytes);index*sourceChunkBytes<offset+size&&size;index++){
   const p=f.parts[index];requireOk(p,409,'attachmentMismatch');
   parts.push({index,digest:p.digest,bytes:p.bytes});
  }
  const kind=({'Recestration':'ownership','ownership':'ownership','insurance':'insurance','Photo':'photo','Costomer PIC':'photo','Passport Copy':'passport','Driving LIC Copy':'driving','Natonal ID':'emiratesId'} as any)[a.field]||'other';
  const name=String(a.originalMetadata?.FileName||a.path||a.field||'document').split(/[\\/]/).pop()!.replace(/[\x00-\x1f]/g,'').slice(-200)||'document';
  const format=String(a.detectedFormat||name.split('.').pop()).toLowerCase();
  const mime=({pdf:'application/pdf',png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',bmp:'image/bmp',webp:'image/webp'} as any)[format]||'application/octet-stream';
  const status=!size?'empty':clean.has(sha256)?'clean':'pending';
  return {id:'access-'+i,version:1,retained:true,kind,name,title:a.field||name,size,mime,scanStatus:status,
   locator:{tenant:state.tenant,kind:state.kind,session:state.id,attachment:f.objectId,parts,offset,sha256}};
 });
}
export async function indexImport(state:any,files:any[],store:any,scan:any){
 const docs=indexedFiles(state,files);
 if(scan)for(const f of docs){
  if(f.scanStatus!=='pending'||f.size>10*1024*1024)continue;
  const b=Buffer.alloc(f.size);
  for(let n=0;n<b.length;n+=sourceChunkBytes){
   const chunk=await store.read(f.locator.offset+n,Math.min(sourceChunkBytes,b.length-n));
   chunk.copy(b,n);
  }
  requireOk(sha(b)===f.locator.sha256,409,'attachmentMismatch');
  f.scanStatus=await scan(b,f.mime);
 }
 return docs;
}
export function summaries(files:any[]=[]){
 return files.map(({locator,...publicFields})=>publicFields);
}
export async function retainedFile(store:any,tenant:string,kind:string,files:any[]=[],id:string,scan?:any){
 const file=files.find(x=>x.id===id);
 requireOk(file&&file.locator.tenant===tenant&&file.locator.kind===kind,404,'notFound');
 requireOk(file.scanStatus==='clean'||(file.scanStatus==='pending'&&scan),423,'fileQuarantined');
 requireOk(store,503,'legacyIntakeUnavailable');
 const bytes=await store.readRetained(file.locator,file.size);
 requireOk(sha(bytes)===file.locator.sha256,409,'attachmentMismatch');
 if(file.scanStatus!=='clean')requireOk(await scan(bytes,file.mime)==='clean',423,'fileQuarantined');
 return {name:file.name,mime:file.mime,base64:bytes.toString('base64')};
}
