import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCustomerAccess } from './read-access.mjs';
import { prepareAccess, exportBundle, verifyBundle, scalarFields, attachmentFields, sha } from './prepare.mjs';

function row(id=17) {
  return {...Object.fromEntries([...scalarFields,...attachmentFields].map(k=>[k,null])),
    'Costomer ID':id,'Costomer Name':'', 'Costomer Stute':'Terminated',
    'Costomer Mobil NO':'(old) 123', 'Visa Branch':'LEGACY spelling',
    'Nots':'notes\r\noriginal','Date of birth':new Date('1990-01-01T00:00:00Z'),
    'Costomer PIC':[{extraction:'decoded',data:Buffer.from('BMoriginal'),rawMetadata:{FileName:'../untrusted.bmp',FileFlags:0}}],
    'Passport Copy':[{extraction:'missing',data:null,rawMetadata:{FileName:'empty.jpg'}}]};
}
function source(rows=[row()]) {return {columns:[...scalarFields,...attachmentFields].map(name=>({name,type:'fixture'})),rows,sourceSha256:'a'.repeat(64),sourceBytes:10,tableName:'Costomer'};}
test('retains raw values, dates, blank names, old numbers, company spelling, even missing media',()=>{
  const m=prepareAccess(source([row(17),row(2)]));
  assert.deepEqual(m.records.map(r=>r.fileNumber),[2,17]);
  assert.equal(m.records[0].raw['Costomer Name'],'');
  assert.equal(m.records[0].raw['Costomer Mobil NO'],'(old) 123');
  assert.equal(m.records[0].raw['Nots'],'notes\r\noriginal');
  assert.equal(m.records[0].legacyResidencyCompanyRaw,'LEGACY spelling');
  assert.equal(m.records[0].operatingCompanyId,null);
  assert.equal(m.records[0].legacyStatusHint,'terminated');
  assert.equal(m.records[0].raw['Date of birth'].$accessDate,'1990-01-01T00:00:00.000Z');
  assert.equal(m.summary.missing,2);
  assert.equal(m.attachments[0].detectedFormat,'bmp');
  assert.equal(m.attachments[0].originalMetadata.FileName,'../untrusted.bmp');
});
test('rejects duplicate numbers, schema drift and incomplete row rather than skipping',()=>{
  assert.throws(()=>prepareAccess(source([row(),row()])),/duplicate/);
  const changed=source(); changed.columns.push({name:'extra'});
  assert.throws(()=>prepareAccess(changed),/schema/);
  const incomplete=row();delete incomplete.Nots;
  assert.throws(()=>prepareAccess(source([incomplete])),/Incomplete/);
});
test('keeps undecodable wrapper and unsupported bytes; no approval inferred',()=>{
  const r=row(); r['Terminated Doc']=[
    {extraction:'unresolved-wrapper',data:Buffer.from('wrapper'),rawMetadata:{FileName:'old.ole'}},
    {extraction:'decoded',data:Buffer.from('unknown'),rawMetadata:{FileName:'old.bin'}}];
  const m=prepareAccess(source([r]));
  assert.equal(m.summary.unresolved,1);assert.equal(m.summary.unknown,1);
  assert.equal(m.attachments.at(-2).sha256,sha(Buffer.from('wrapper')));
});
test('private chunked export is verifiable and detects corruption, cannot overwrite',()=>{
  const temp=mkdtempSync(join(tmpdir(),'legacy-import-test-'));
  try {
    const r=row(), bytes=Buffer.alloc(4*1024*1024+1,42);
    r['Passport Copy']=[{extraction:'decoded',data:bytes,rawMetadata:{FileName:'synthetic.bin'}}];
    const path=join(temp,'bundle');
    const result=exportBundle(source([r]),path);
    assert.deepEqual(verifyBundle(path),result);
    const m=JSON.parse(readFileSync(join(path,'manifest.json')));
    assert.equal(m.attachments.at(-1).chunks.length,2);
    assert.throws(()=>exportBundle(source(),path),/exists/);
    writeFileSync(join(path,m.attachments.at(-1).chunks[1].path),'corruption');
    assert.throws(()=>verifyBundle(path),/integrity/);
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('pinned Access reader opens an existing synthetic ACCDB without executing anything and refuses a different schema',async()=>{
  const path=new URL('../tests/fixtures/imports/customers.accdb',import.meta.url);
  const {fileURLToPath}=await import('node:url');
  const source=await readCustomerAccess(fileURLToPath(path),'ActualCustomers');
  assert.equal(source.rows.length,1);
  assert.ok(source.columns.some(c=>c.name==='ClientKey'));
  assert.throws(()=>prepareAccess(source),/schema/);
});

test('verifier rejects a rehashed but internally inconsistent manifest',()=>{
 const temp=mkdtempSync(join(tmpdir(),'legacy-review-test-'));
 try{
  const root=join(temp,'bundle');exportBundle(source(),root);
  const original=readFileSync(join(root,'manifest.json'));
  for(const modify of [
   m=>m.summary.customers++,
   m=>delete m.records[0].raw.Nots,
   m=>m.records[0].fileNumber++,
   m=>m.records[0].operatingCompanyId='fake',
   m=>m.records[0].attachmentFieldPresence['Costomer PIC']='null',
   m=>m.attachments[0].detectedFormat='jpeg',
   m=>m.attachments[0].ordinal=2
  ]){
   const m=JSON.parse(original);modify(m);const json=Buffer.from(JSON.stringify(m));
   writeFileSync(join(root,'manifest.json'),json);writeFileSync(join(root,'manifest.sha256'),sha(json)+'\n');
   assert.throws(()=>verifyBundle(root));
  }
 }finally{rmSync(temp,{recursive:true,force:true});}
});

test('single MDB binary fields keep raw OLE wrappers and direct image bytes associated with the file',()=>{
 const r=row(315),ole=Buffer.from([208,207,17,224,161,177,26,225]);
 r['Costomer PIC']=Buffer.from('BMsample');r['Passport Copy']=ole;
 const m=prepareAccess(source([r]));
 assert.equal(m.summary.unresolved,1);
 const wrapper=m.attachments.find(x=>x.field==='Passport Copy');
 assert.equal(wrapper.fileNumber,315);
 assert.equal(wrapper.sha256,sha(ole));
 assert.equal(m.attachments.find(x=>x.field==='Costomer PIC').detectedFormat,'bmp');
});
