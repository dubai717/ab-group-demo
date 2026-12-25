import {legacyCompany} from './legacy-company.js';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {sourceChunkBytes} from './legacy-source-intake.js';

const frame=z.object({
 kind:z.string(),record:z.record(z.string(),z.unknown()),original:z.record(z.string(),z.unknown()),
 attachments:z.array(z.object({reference:z.string(),path:z.string(),bytes:z.number().int().nonnegative(),
   sha256:z.string().regex(/^[a-f0-9]{64}$/).nullable(),metadata:z.record(z.string(),z.unknown())}).strict())
}).strict();
type Reader={size:number,name:string,read:(offset:number,length:number)=>Promise<Buffer>};
const norm=(v:any)=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();

// JSONL remains supported. Access packages have length-prefixed row metadata
// followed by binary attachments. No document bytes enter the preview or DB.
export async function sectionPage(source:Reader,start:number,kind:string,limit:number,companies:any[],selected:string){
 const packed=source.name.endsWith('.abpack');
 requireOk(packed||source.name.endsWith('.jsonl'),422,'preparedSourceRequired');
 const buf=packed?null:await source.read(start,Math.min(source.size-start,1024*1024));
 const rows:{record:any;archive?:any;companyName?:string}[]=[];
 let pos=start,attachments=0,empty=0;
 while(pos<source.size&&rows.length<limit&&pos-start<sourceChunkBytes){
  if(buf){
   const at=pos-start;
   if(at>=buf.length)break;
   let end=buf.indexOf(10,at);
   if(end<0){if(start+buf.length<source.size)break;end=buf.length;}
   requireOk(end>at&&end-at<=128*1024,422,'invalidHistoricalRow');
   try{rows.push({record:JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(buf.subarray(at,end)))});}
   catch{requireOk(false,422,'invalidHistoricalRow');}
   pos=start+Math.min(end+1,buf.length);continue;
  }
  const offset=pos,n=(await source.read(pos,4)).readUInt32BE();pos+=4;
  requireOk(n>0&&n<=sourceChunkBytes,422,'invalidFrame');
  let data;
  try{data=frame.parse(JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(await source.read(pos,n))));}
  catch{requireOk(false,422,'invalidFrame');}
  pos+=n;
  const r=data.record;
  requireOk(data.kind===kind&&r.kind===kind,422,'companyMismatch');
  const labels=[r.companyId,r.companyName,kind==='vehicles'?r.registrationLicense:null].filter(x=>norm(x));
  const review=kind==='vehicles'&&r.accessReview==='v1';
  if(review){
   const raw:any=data.original.raw,customer=data.original.originalCustomerFileNumber;
   requireOk(raw&&String(raw['Servece ID'])===r.fileNumber&&data.original.fileNumber===r.fileNumber&&
    String(customer??'')===r.customerFileNumber&&String(raw['Costomer ID']??'')===r.customerFileNumber&&
    norm(raw['Vhicel Branch'])===norm(r.companyName)&&norm(data.original.legacyCompanyName)===norm(r.companyName)&&
    !r.companyId&&!r.registrationLicense,422,'invalidHistoricalRow');
  }
  const matches=companies.filter(co=>labels.length?labels.every(x=>kind==='vehicles'?legacyCompany(x,companies)?.id===co.id:[co.id,co.arabicName,co.englishName,co.tradeLicenseNumber].some(y=>norm(x)===norm(y))):!review&&co.id===selected);
  requireOk(review||matches.length===1,422,'companyMismatch');
  const co=matches[0];
  const companyName=co?.arabicName||co?.englishName||String(r.companyName||"");
  delete r.companyName;if(co)r.companyId=co.id;
  const files=[],seen=new Set<string>();
  for(const a of data.attachments){
   requireOk(a.reference===(kind==='vehicles'?r.fileNumber:r.sourceKey)&&pos+a.bytes<=source.size&&
    (!a.bytes||a.path&&!seen.has(a.path)),422,'attachmentMismatch');
   seen.add(a.path);
   const meta=a.metadata,at=pos,h=createHash('sha256');
   const chunks=kind==='vehicles'&&Array.isArray(meta.chunks)&&meta.chunks.length?meta.chunks:[{bytes:a.bytes}];
   let prefix:Buffer=Buffer.alloc(0);
   for(const chunk of chunks){
    const bytes=Number(chunk?.bytes??chunk?.size);
    requireOk(Number.isSafeInteger(bytes)&&bytes>=0&&pos-at+bytes<=a.bytes,422,'attachmentMismatch');
    const hash=createHash('sha256');
    for(let left=bytes;left>0;){
     const size=Math.min(left,sourceChunkBytes),part=await source.read(pos,size);
     if(prefix.length<12)prefix=Buffer.concat([prefix,part.subarray(0,12-prefix.length)]);
     h.update(part);hash.update(part);pos+=size;left-=size;
    }
    requireOk(chunk.sha256==null||hash.digest('hex')===String(chunk.sha256).toLowerCase(),422,'attachmentMismatch');
   }
   requireOk(pos-at===a.bytes,422,'attachmentMismatch');
   const digest=h.digest('hex');
   requireOk(a.sha256===null||a.sha256===digest,422,'attachmentMismatch');
   const attrs:any=meta.originalMetadata;
   const header=prefix.toString('hex');
   const detected=header.startsWith('89504e470d0a1a0a')?'png':header.startsWith('ffd8ff')?'jpeg':
    header.startsWith('255044462d')?'pdf':header.startsWith('424d')?'bmp':/^52494646.{8}57454250/.test(header)?'webp':'';
   files.push({offset:at,bytes:a.bytes,sha256:digest,path:a.path,
    originalMetadata:{FileName:attrs?.FileName||meta.fileName||meta.filename||meta.name},
    detectedFormat:detected||meta.detectedFormat||String(meta.mime||meta.mimeType||'').split('/')[1],field:typeof a.metadata.field==="string"?a.metadata.field.slice(0,180):undefined,metadata:a.metadata});
   attachments++;if(!a.bytes)empty++;
  }
  rows.push({record:r,companyName,archive:{offset,end:pos,files,original:data.original}});
 }
 requireOk(rows.length>0,422,'emptyBatch');
 return {rows,end:pos,attachments,empty,packed};
}
