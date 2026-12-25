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
