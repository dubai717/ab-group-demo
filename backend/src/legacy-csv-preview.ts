import {createHash} from 'node:crypto';
import {ApiError,requireOk} from './core.js';

const maxColumns=200,maxRows=100000,maxRowChars=256*1024,maxReferenceChars=1024;
// A bounded strict UTF-8 CSV parser. Accept embedded CRLF/commas/escaped quotes,
// keep all source values verbatim, and reject ragged rows rather than guessing.
export async function previewLegacyCsv(parts:AsyncIterable<Buffer>,referenceColumn:string,separator:','|';' = ','){
 requireOk(referenceColumn.length>0&&referenceColumn.length<=256&&[',',';'].includes(separator),422,'invalidCsvMapping');
 const decoder=new TextDecoder('utf-8',{fatal:true}),sourceHash=createHash('sha256'),rowHash=createHash('sha256');
 let state:'start'|'plain'|'quoted'|'closed'='start',field='',row:string[]=[],headers:string[]|null=null,referenceIndex=-1;
 let rows=0,missing=0,duplicates=0,rowChars=0,referenceChars=0,totalBytes=0,skipLF=false,hasRow=false;
 const seen=new Set<string>();const blanks:number[]=[];
 function cell(){requireOk(row.length<maxColumns,422,'csvColumnLimit');row.push(field);field='';state='start';}
 function record(){
  cell();if(!headers){
   requireOk(row.length>0&&row.every(v=>v.length>0&&v.length<=256)&&new Set(row).size===row.length,422,'invalidCsvHeader');
   headers=row.slice();referenceIndex=headers.indexOf(referenceColumn);requireOk(referenceIndex>=0,422,'missingReferenceColumn');
   blanks.push(...headers.map(()=>0));
  }else{
   requireOk(row.length===headers.length,422,'raggedCsvRow');requireOk(++rows<=maxRows,422,'csvRowLimit');
   const original=row[referenceIndex];requireOk(original.length<=maxReferenceChars,422,'csvReferenceLimit');
   if(!original.trim())missing++;else if(seen.has(original))duplicates++;else {referenceChars+=original.length;requireOk(referenceChars<=16*1024**2,422,'csvReferenceMemoryLimit');seen.add(original);}
   for(let i=0;i<row.length;i++)if(!row[i].trim())blanks[i]++;
   // Hash every field including original text, leading zeros, empty values and row order.
   rowHash.update(JSON.stringify(row)+'\n');
  }
  row=[];rowChars=0;hasRow=false;
 }
 function feed(s:string){
  for(const ch of s){
   if(skipLF){skipLF=false;if(ch==='\n')continue;}
   requireOk(++rowChars<=maxRowChars,422,'csvRowSize');hasRow=true;
   if(state==='quoted'){
    if(ch==='"')state='closed';else field+=ch;
    continue;
   }
   if(state==='closed'&&ch==='"'){field+='"';state='quoted';continue;}
   if(ch===separator){cell();continue;}
   if(ch==='\n'||ch==='\r'){record();skipLF=ch==='\r';continue;}
   requireOk(state!=='closed'&&(ch!=='"'||state==='start'),422,'invalidCsvQuotes');
   if(ch==='"'){state='quoted';continue;}
   field+=ch;state='plain';
  }
 }
 try{
  for await(const part of parts){totalBytes+=part.length;requireOk(totalBytes<=128*1024**2,422,'csvPreviewSize');sourceHash.update(part);feed(decoder.decode(part,{stream:true}));}
  feed(decoder.decode());
 }catch(e:any){if(e instanceof ApiError)throw e;requireOk(false,422,'invalidCsvEncoding');}
 requireOk((state as string)!=='quoted',422,'invalidCsvQuotes');if(hasRow)record();
 const finalHeaders=headers as string[]|null;requireOk(finalHeaders,422,'invalidCsvHeader');
 return {format:'csv',sourceSha256:sourceHash.digest('hex'),rowDigest:rowHash.digest('hex'),rows,
  columns:finalHeaders.map((name,i)=>({name,blankRows:blanks[i]})),referenceColumn,missingReferences:missing,duplicateReferences:duplicates,
  readyForMapping:rows>0&&!missing&&!duplicates,imported:false};
}
