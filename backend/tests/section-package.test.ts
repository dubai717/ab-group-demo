import test from 'node:test';
import assert from 'node:assert/strict';
import {sectionPage} from '../src/section-package.js';
import {sha} from '../src/core.js';
import {sourceChunkBytes} from '../src/legacy-source-intake.js';

test('bounded frame reader verifies every byte and rejects damaged and misdirected attachments',async()=>{
 const bytes=Buffer.alloc(sourceChunkBytes+512,7),companies=[{id:'A',englishName:'Owner A'},{id:'B',englishName:'Owner B'}];
 const run=(ref:string,companyName:string,content:Buffer)=>{
  const m=Buffer.from(JSON.stringify({kind:'vehicles',record:{kind:'vehicles',fileNumber:'11',companyName},original:{},
   attachments:[{reference:ref,path:'x.jpg',bytes:bytes.length,sha256:sha(bytes),metadata:{}}]}));
  const b=Buffer.concat([Buffer.alloc(4),m,content]);b.writeUInt32BE(m.length);
  return sectionPage({name:'test.abpack',size:b.length,read:async(i,n)=>{assert.ok(n<=sourceChunkBytes);return b.subarray(i,i+n);}},0,'vehicles',25,companies,'A');
 };
 const p=await run('11','Owner B',bytes);
 assert.equal(p.rows[0].record.companyId,'B');assert.equal(p.rows[0].archive.files[0].sha256,sha(bytes));
 await assert.rejects(run('12','Owner B',bytes),/attachmentMismatch/);
 await assert.rejects(run('11','Unmatched',bytes),/companyMismatch/);
 await assert.rejects(run('11','Owner B',Buffer.alloc(bytes.length)),/attachmentMismatch/);
});

import {ownerEvents} from '../src/prepared-vehicles.js';
test('source transfers keep previous owners, chronology and leading zeroes and reject a different vehicle',()=>{
 const retainedOwnerEvents=[{vehicleFileNumber:'23',fromCustomerFileNumber:'004',toCustomerFileNumber:'10',date:'2010-01-01'},{vehicleFileNumber:'23',fromCustomerFileNumber:'10',toCustomerFileNumber:'0090',date:'2012-04-12'}];
 const events=ownerEvents({retainedOwnerEvents},'23');
 assert.deepEqual(events.map((x:any)=>[x.from,x.to]),[['004','10'],['10','0090']]);
 assert.throws(()=>ownerEvents({retainedOwnerEvents},'24'));
});
test('chunk metadata is checked even with a valid aggregate digest',async()=>{
 const bytes=Buffer.from('binary');
 const run=(hash:string)=>{
  const m=Buffer.from(JSON.stringify({kind:'vehicles',record:{kind:'vehicles',fileNumber:'10',companyName:'77 Bus'},original:{},
   attachments:[{reference:'10',path:'0.bin',bytes:6,sha256:sha(bytes),metadata:{originalMetadata:{FileName:'scan.jpg'},chunks:[{bytes:2,sha256:hash},{bytes:4,sha256:sha('nary')}]}}]}));
  const b=Buffer.concat([Buffer.alloc(4),m,bytes]);b.writeUInt32BE(m.length);
  return sectionPage({name:'vehicles.abpack',size:b.length,read:async(i,n)=>b.subarray(i,i+n)},0,'vehicles',25,[{id:'A',tradeLicenseNumber:'537194'},{id:'B',tradeLicenseNumber:'579355'}],'A');
 };
 const page=await run(sha('bi'));assert.equal(page.rows[0].record.companyId,'B');
 assert.equal(page.rows[0].archive.files[0].originalMetadata.FileName,'scan.jpg');
 await assert.rejects(run(sha('ib')),/attachmentMismatch/);
});

test('Access service records retain unknown branches without using the selected company',async()=>{
 const original={fileNumber:'72',originalCustomerFileNumber:'19',legacyCompanyName:null,raw:{'Servece ID':72,'Costomer ID':19,'Vhicel Branch':null}};
 const read=async(companyName?:string)=>{
  const frame=Buffer.from(JSON.stringify({kind:'vehicles',original,attachments:[],record:{kind:'vehicles',customerFileNumber:'19',fileNumber:'72',companyName,accessReview:'v1'}}));
  const buf=Buffer.concat([Buffer.alloc(4),frame]);buf.writeUInt32BE(frame.length);
  return sectionPage({size:buf.length,name:'v.abpack',read:async(p,n)=>buf.subarray(p,p+n)},0,'vehicles',25,[{id:'A',englishName:'A'}],'A');
 };
 assert.equal((await read()).rows[0].record.companyId,undefined);
 await assert.rejects(read('A'));
});
