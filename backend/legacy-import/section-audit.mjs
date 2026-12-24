// Local, read-only inspection for legacy vehicle and accounting tables.
// No guessed source field, account, date, company, or document reference mapping.
import {createHash} from 'node:crypto';
import {readCustomerAccess} from './read-access.mjs';
import {safeValue,format,sha} from './prepare.mjs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const kinds=new Set(['vehicles','invoice','receipt','voucher','deposit']);
export function inspectSection(input,kind,keyField){
  if(!kinds.has(kind))throw Error('Unsupported section');
  const fields=input.columns.map(c=>c.name);
  if(!fields.includes(keyField)||new Set(fields).size!==fields.length)throw Error('Explicit original reference column required');
  const seen=new Set(),records=[],attachments=[];
  let missing=0,unresolved=0,bytes=0,unknown=0;
  for(const [index,row] of input.rows.entries()){
    if(Object.keys(row).length!==fields.length||fields.some(f=>!Object.hasOwn(row,f)))throw Error('Incomplete row');
    const value=row[keyField];
    // Do not normalize textual references or drop leading zeros; duplicates must be reviewed.
    if(!(typeof value==='string'&&value.trim().length||typeof value==='number'&&Number.isSafeInteger(value)||typeof value==='bigint'))throw Error('Missing original reference');
    const originalReference=String(value);
    if(seen.has(originalReference))throw Error('Duplicate original reference');
    seen.add(originalReference);
    const raw={};
    for(const column of input.columns){
      const field=column.name,v=row[field];
      const entries=column.type==='complex'?(v===null?[]:v):Buffer.isBuffer(v)?[{extraction:'raw-ole-or-binary',data:v,rawMetadata:{}}]:null;
      if(entries===null){raw[field]=safeValue(v);continue;}
      if(!Array.isArray(entries))throw Error('Invalid attachment column');
      raw[field]={attachmentField:column.type,presence:v===null?'null':'present'};
      for(const [ordinal,a] of entries.entries()){
        if(!['decoded','missing','unresolved-wrapper','raw-ole-or-binary'].includes(a.extraction))throw Error('Unknown attachment representation');
        if(a.extraction==='missing'?a.data!==null:!Buffer.isBuffer(a.data))throw Error('Invalid attachment bytes');
        if(attachments.length>=20000)throw Error('Attachment limit exceeded');
        const count=a.data?.length??0;bytes+=count;if(bytes>2*1024**3)throw Error('Attachment byte limit exceeded');
        const detected=a.data?format(a.data):null;
        if(a.extraction==='missing')missing++;
        else if(a.extraction==='unresolved-wrapper'||(a.extraction==='raw-ole-or-binary'&&detected==='unknown'))unresolved++;
        else if(detected==='unknown'||detected==='empty')unknown++;
        attachments.push({originalReference,field,ordinal:ordinal+1,extraction:a.extraction,format:detected,bytes:count,sha256:a.data?sha(a.data):null,
          originalMetadata:Object.fromEntries(Object.entries(a.rawMetadata??{}).map(([k,v])=>[k,safeValue(v)]))});
      }
    }
    records.push({sourceRow:index+1,originalReference,raw});
  }
  const dataDigest=createHash('sha256').update(JSON.stringify({columns:input.columns,records,attachments})).digest('hex');
  return {kind,summary:{records:records.length,fields:fields.length,attachments:attachments.length,bytes,missing,unresolved,unknown},records,attachments,dataDigest};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
   const [kind,file,table,key,...more]=process.argv.slice(2);
   if(!kind||!file||!table||!key||more.length)throw Error('Usage: section-audit KIND ACCESS TABLE ORIGINAL_REFERENCE_COLUMN');
   const inspected=inspectSection(await readCustomerAccess(file,table),kind,key);
   console.log(JSON.stringify(inspected.summary,null,2));
 }catch{console.error('Legacy section audit failed; no data was imported.');process.exitCode=1;}
}
