import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, realpathSync, renameSync, rmSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, resolve, join, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCustomerAccess } from './read-access.mjs';

export const attachmentFields = ['Costomer PIC','Passport Copy','Driving LIC Copy','Labour Card Copy','Labor Contract','Natonal ID','Terminated Doc'];
export const scalarFields = ['Costomer ID','Costomer Stute','Kind of Costomer','Granteuar ID','Costomer Name','Costomer Mobil NO','1st Nominee','1st NomineeMobil NO','Passport No','Nationality','Date of birth','Passport Ex Date','Visa Issued Date','Driving LIC NO','ISSUED PLACE','Kind of Visa','Visa Branch','Visa Ex Date','Accomandation','Work place','Labour Card NO','Labour Card Ex Date','Salary Amount','Salary Paid','Salary RV','Salary PV','BANK NAME','BRANCH','Costomer Termenated Date','Natonal ID NO','Open File Date','Natonal ID Ex Date','Nots','Traffic Number','Recmodation Name','Recmodation Contact','Helper ID','Driver ID'];
export const sha = data => createHash('sha256').update(data).digest('hex');
const chunkSize = 4 * 1024 * 1024;
const maxTotal = 2 * 1024 ** 3;
const repo = realpathSync(new URL('../../', import.meta.url));
export function safeValue(value) {
  if (value === undefined) throw new Error('Missing field value');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return { $accessBigInt: value.toString() };
  if (value instanceof Date) return { $accessDate: value.toISOString() };
  if (Buffer.isBuffer(value)) return { $accessBinary: value.toString('base64') };
  throw new Error('Unsupported scalar type; export stopped without dropping it');
}
export function format(data) {
  if (!data?.length) return 'empty';
  if (data[0]===0xff && data[1]===0xd8 && data[2]===0xff) return 'jpeg';
  if (data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (data.subarray(0,2).toString()==='BM') return 'bmp';
  if (data.subarray(0,5).toString()==='%PDF-') return 'pdf';
  return 'unknown';
}
function encodeRecord(row, fields) {
  const raw = Object.fromEntries(fields.map(field => [field,safeValue(row[field])]));
  const status = typeof raw['Costomer Stute']==='string' ? raw['Costomer Stute'].trim().toLowerCase() : '';
  // Suggestions only. No identity, company, or financial transactions are created here.
  return { fileNumber: raw['Costomer ID'], raw,
    legacyStatusHint: ({ok:'active',terminated:'terminated',panding:'pending'})[status] ?? null,
    legacyResidencyCompanyRaw: raw['Visa Branch'], operatingCompanyId: null,
    attachmentFieldPresence: Object.fromEntries(attachmentFields.map(f=>[f,row[f]===null?'null':'present'])) };
}

export function prepareAccess(input, writeChunk=()=>{}) {
  const fields = input.columns.map(c=>c.name);
  const expected = [...scalarFields,...attachmentFields];
  if (fields.length!==expected.length || new Set(fields).size!==fields.length || expected.some(f=>!fields.includes(f)))
    throw new Error('Unsupported customer schema; no columns may be ignored');
  const seen = new Set();
  const records = [], attachments = [];
  let total = 0, missing = 0, unresolved = 0, unknown = 0;
  for (const row of input.rows) {
    if (Object.keys(row).length !== fields.length || fields.some(field => !Object.hasOwn(row,field)))
      throw new Error('Incomplete source row');
    const record = encodeRecord(row, scalarFields);
    if (!Number.isSafeInteger(record.fileNumber) || record.fileNumber <= 0 || seen.has(record.fileNumber))
      throw new Error('Missing, invalid or duplicate original file number');
    seen.add(record.fileNumber);
    records.push(record);
    for (const field of attachmentFields) {
      if (row[field]===null) continue;
      if (!Array.isArray(row[field])) throw new Error('Unexpected attachment field type');
      for (const [ordinal, entry] of row[field].entries()) {
        if (attachments.length>=20000) throw new Error('Attachment limit exceeded');
        if (!['decoded','missing','unresolved-wrapper'].includes(entry.extraction)) throw new Error('Unclassified attachment');
        const data = entry.data;
        if (entry.extraction==='missing' ? data!==null : !Buffer.isBuffer(data)) throw new Error('Invalid attachment data');
        const byteCount=data?.length ?? 0;
        total+=byteCount;
        if (total>maxTotal) throw new Error('Total attachment limit exceeded');
        const detected = entry.extraction==='decoded' ? format(data) : null;
        if (entry.extraction==='missing') missing++;
        else if (entry.extraction==='unresolved-wrapper') unresolved++;
        else if (detected==='unknown' || detected==='empty') unknown++;
        const key = String(attachments.length+1).padStart(6,'0');
        const chunks=[];
        if (data) for(let offset=0,index=0;offset<data.length;offset+=chunkSize,index++){
          const bytes=data.subarray(offset,offset+chunkSize);
          const path=key+'-'+String(index).padStart(5,'0')+'.bin';
          writeChunk(path,bytes);
          chunks.push({path,bytes:bytes.length,sha256:sha(bytes)});
        }
        const metadata=Object.fromEntries(Object.entries(entry.rawMetadata??{}).map(([k,v])=>[k,safeValue(v)]));
        attachments.push({fileNumber:record.fileNumber, field,ordinal:ordinal+1, extraction:entry.extraction, originalMetadata:metadata,
          detectedFormat:detected,bytes:byteCount,sha256:data?sha(data):null,chunks});
      }
    }
  }
  records.sort((a,b)=>a.fileNumber-b.fileNumber);
  return {version:1, source:{sha256:input.sourceSha256,bytes:input.sourceBytes,table:input.tableName,columns:input.columns},
    summary:{customers:records.length,attachments:attachments.length,bytes:total,missing,unresolved,unknown,
      firstFileNumber:records[0]?.fileNumber??null,lastFileNumber:records.at(-1)?.fileNumber??null,
      customersWithAttachments:new Set(attachments.map(x=>x.fileNumber)).size},
    records,attachments};
}
function outsideRepo(path) {
  const absolute=resolve(path), parent=realpathSync(dirname(absolute));
  const actual=join(parent,absolute.split(sep).at(-1));
  const rel=relative(repo,actual);
  if (!rel||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel))) throw new Error('Private exports must be outside the project repository');
  return actual;
}
export function exportBundle(input, path) {
  const dest=outsideRepo(path);
  const temp=dest+'.partial';
  // No overwriting and no symlink following for newly written files.
  try { lstatSync(dest); throw new Error('Output already exists'); } catch(e) { if(e.code!=='ENOENT') throw e; }
  mkdirSync(temp,{mode:0o700});
  try {
    const manifest=prepareAccess(input,(name,bytes)=>writeFileSync(join(temp,name),bytes,{flag:'wx',mode:0o600}));
    const json=Buffer.from(JSON.stringify(manifest));
    writeFileSync(join(temp,'manifest.json'),json,{flag:'wx',mode:0o600});
    writeFileSync(join(temp,'manifest.sha256'),sha(json)+'\n',{flag:'wx',mode:0o600});
    verifyBundle(temp);
    renameSync(temp,dest);
    return manifest.summary;
  } catch(e) { rmSync(temp,{recursive:true,force:true}); throw e; }
}
export function verifyBundle(path) {
  const root=realpathSync(path);
  const read=name=>{
    const p=join(root,name);
    if(!lstatSync(p).isFile()) throw new Error('Invalid private bundle file');
    return readFileSync(p);
  };
  const json=read('manifest.json');
  if(sha(json)!==read('manifest.sha256').toString().trim()) throw new Error('Manifest integrity mismatch');
  const manifest=JSON.parse(json);
  const paths=new Set(['manifest.json','manifest.sha256']);
  const ids=new Set(manifest.records.map(x=>x.fileNumber));
  if(ids.size!==manifest.records.length || manifest.version!==1) throw new Error('Invalid manifest records');
  const refs=new Set();
  for(const entry of manifest.attachments){
    const ref=JSON.stringify([entry.fileNumber,entry.field,entry.ordinal]);
    if(!ids.has(entry.fileNumber)||!attachmentFields.includes(entry.field)||refs.has(ref)) throw new Error('Invalid attachment linkage');
    refs.add(ref);
    const hash=createHash('sha256'); let bytes=0;
    for(const chunk of entry.chunks){
      if(!/^\d{6}-\d{5}\.bin$/.test(chunk.path)||paths.has(chunk.path)) throw new Error('Invalid chunk path');
      paths.add(chunk.path);
      const data=read(chunk.path);
      if(data.length!==chunk.bytes||data.length>chunkSize||sha(data)!==chunk.sha256) throw new Error('Chunk integrity mismatch');
      hash.update(data);bytes+=data.length;
    }
    if(bytes!==entry.bytes || (entry.sha256!==null && hash.digest('hex')!==entry.sha256) || (entry.sha256===null && (bytes!==0 || entry.extraction!=='missing')))
      throw new Error('Attachment integrity mismatch');
  }
  if(readdirSync(root).some(name=>!paths.has(name))) throw new Error('Unexpected bundle content');
  return manifest.summary;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {
    const [mode,source,out,...rest]=process.argv.slice(2);
    if(rest.length||!source||!['audit','export','verify'].includes(mode)||((mode==='export')!==Boolean(out))) throw new Error('Usage: prepare.mjs audit SOURCE | export SOURCE PRIVATE_DIR | verify PRIVATE_DIR');
    const result= mode==='verify'?verifyBundle(source): mode==='audit'?prepareAccess(await readCustomerAccess(source)).summary:exportBundle(await readCustomerAccess(source),out);
    console.log(JSON.stringify(result,null,2));
  } catch {
    // Avoid leaking names, paths, personal values, or raw reader errors into logs.
    console.error('Legacy Access preparation failed. No import was performed.');
    process.exitCode=1;
  }
}
