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
  const labels=[r.companyId,r.companyName].filter(x=>norm(x));
  const matches=companies.filter(co=>labels.length?labels.every(x=>[co.id,co.arabicName,co.englishName,co.tradeLicenseNumber].some(y=>norm(x)===norm(y))):co.id===selected);
  requireOk(matches.length===1,422,'companyMismatch');
  const co=matches[0];
  delete r.companyName;r.companyId=co.id;
  const files=[],seen=new Set<string>();
  for(const a of data.attachments){
   requireOk(a.reference===(kind==='vehicles'?r.fileNumber:r.sourceKey)&&pos+a.bytes<=source.size&&
    (!a.bytes||a.path&&!seen.has(a.path)),422,'attachmentMismatch');
   seen.add(a.path);
   const at=pos,h=createHash('sha256');
   for(let left=a.bytes;left>0;){
    const size=Math.min(left,sourceChunkBytes);
    h.update(await source.read(pos,size));pos+=size;left-=size;
   }
   const digest=h.digest('hex');
   requireOk(a.sha256===null||a.sha256===digest,422,'attachmentMismatch');
   files.push({offset:at,bytes:a.bytes,sha256:digest,path:a.path,field:typeof a.metadata.field==="string"?a.metadata.field.slice(0,180):undefined,metadata:a.metadata});
   attachments++;if(!a.bytes)empty++;
  }
  rows.push({record:r,companyName:co.arabicName||co.englishName,archive:{offset,end:pos,files,original:data.original}});
 }
 requireOk(rows.length>0,422,'emptyBatch');
 return {rows,end:pos,attachments,empty,packed};
}
