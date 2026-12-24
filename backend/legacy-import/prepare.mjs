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
  const hashPattern=/^[a-f0-9]{64}$/;
  const expectedFields=[...scalarFields,...attachmentFields];
  const exactKeys=(value,fields)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
      Object.keys(value).length===fields.length&&fields.every(f=>Object.hasOwn(value,f));
  const isScalar=v=>v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||
    (v&&typeof v==='object'&&(exactKeys(v,['$accessDate'])&&typeof v.$accessDate==='string'||
    exactKeys(v,['$accessBigInt'])&&/^-?\d+$/.test(v.$accessBigInt)||
    exactKeys(v,['$accessBinary'])&&typeof v.$accessBinary==='string'&&Buffer.from(v.$accessBinary,'base64').toString('base64')===v.$accessBinary));
  if(manifest.version!==1||!manifest.source||!hashPattern.test(manifest.source.sha256)||
      !Number.isSafeInteger(manifest.source.bytes)||manifest.source.bytes<=0||!Array.isArray(manifest.source.columns)||
      manifest.source.columns.length!==expectedFields.length||new Set(manifest.source.columns.map(c=>c.name)).size!==expectedFields.length||
      expectedFields.some(f=>!manifest.source.columns.some(c=>c.name===f))||
      !Array.isArray(manifest.records)||manifest.records.length>10000||
      !Array.isArray(manifest.attachments)||manifest.attachments.length>20000)throw Error('Invalid manifest schema');
  const ids=new Map();let prior=0;
  for(const r of manifest.records){
    if(!Number.isSafeInteger(r.fileNumber)||r.fileNumber<=prior||!exactKeys(r.raw,scalarFields)||
        !Object.values(r.raw).every(isScalar)||r.raw['Costomer ID']!==r.fileNumber||r.operatingCompanyId!==null||
        r.legacyResidencyCompanyRaw!==r.raw['Visa Branch']||
        !exactKeys(r.attachmentFieldPresence,attachmentFields)||!Object.values(r.attachmentFieldPresence).every(v=>v==='null'||v==='present'))
      throw Error('Invalid manifest records');
    const status=typeof r.raw['Costomer Stute']==='string'?r.raw['Costomer Stute'].trim().toLowerCase():'';
    if(r.legacyStatusHint!==(({ok:'active',terminated:'terminated',panding:'pending'})[status]??null))throw Error('Invalid status mapping');
    ids.set(r.fileNumber,r);prior=r.fileNumber;
  }
  const ordinals=new Map(),customersWithAttachments=new Set();
  let total=0,missing=0,unresolved=0,unknown=0;
  for(const entry of manifest.attachments){
    const ref=JSON.stringify([entry.fileNumber,entry.field]);
    const r=ids.get(entry.fileNumber);
    if(!r||!attachmentFields.includes(entry.field)||r.attachmentFieldPresence[entry.field]!=='present'||
        entry.ordinal!==(ordinals.get(ref)??0)+1||!['decoded','missing','unresolved-wrapper'].includes(entry.extraction)||
        !entry.originalMetadata||!Object.values(entry.originalMetadata).every(isScalar)||!Array.isArray(entry.chunks)||
        !Number.isSafeInteger(entry.bytes)||entry.bytes<0||entry.bytes>maxTotal)
      throw Error('Invalid attachment linkage');
    ordinals.set(ref,entry.ordinal);customersWithAttachments.add(entry.fileNumber);
    const hash=createHash('sha256'); let bytes=0,first=Buffer.alloc(0);
    for(const [i,chunk] of entry.chunks.entries()){
      if(!/^\d{6}-\d{5}\.bin$/.test(chunk.path)||paths.has(chunk.path)||
          !Number.isSafeInteger(chunk.bytes)||chunk.bytes<=0||chunk.bytes>chunkSize||
          i!==entry.chunks.length-1&&chunk.bytes!==chunkSize||!hashPattern.test(chunk.sha256)) throw Error('Invalid chunk path or size');
      paths.add(chunk.path);
      const data=read(chunk.path);
      if(data.length!==chunk.bytes||sha(data)!==chunk.sha256) throw Error('Chunk integrity mismatch');
      if(!i)first=data.subarray(0,8);
      hash.update(data);bytes+=data.length;
    }
    if(bytes!==entry.bytes || (entry.sha256!==null && (!hashPattern.test(entry.sha256)||hash.digest('hex')!==entry.sha256)) ||
        (entry.sha256===null && (bytes!==0 || entry.extraction!=='missing')) ||
        (entry.extraction==='missing'&&entry.sha256!==null))throw Error('Attachment integrity mismatch');
    const detected=entry.extraction==='decoded'?format(first):null;
    if(entry.detectedFormat!==detected)throw Error('Attachment format mismatch');
    if(entry.extraction==='missing')missing++;
    else if(entry.extraction==='unresolved-wrapper')unresolved++;
    else if(detected==='unknown'||detected==='empty')unknown++;
    total+=bytes;if(total>maxTotal)throw Error('Total attachment size mismatch');
  }
  if(readdirSync(root).some(name=>!paths.has(name))) throw new Error('Unexpected bundle content');
  const actual={customers:ids.size,attachments:manifest.attachments.length,bytes:total,missing,unresolved,unknown,
    firstFileNumber:manifest.records[0]?.fileNumber??null,lastFileNumber:manifest.records.at(-1)?.fileNumber??null,
    customersWithAttachments:customersWithAttachments.size};
  if(!exactKeys(manifest.summary,Object.keys(actual))||Object.entries(actual).some(([k,v])=>manifest.summary[k]!==v))
    throw Error('Manifest summary mismatch');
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
