import test from 'node:test';
import assert from 'node:assert/strict';
import {sha} from '../src/core.js';
import {previewLegacyCsv} from '../src/legacy-csv-preview.js';
async function* split(data:Buffer,n=1){for(let i=0;i<data.length;i+=n)yield data.subarray(i,i+n);}
test('preserves exact source references, unicode, empty fields and multiline csv across chunks',async()=>{
 const data=Buffer.from('\uFEFFref,amount,date,note\r\n001,100.00,2020-01-01,"ملاحظة,\r\n""old"""\r\n1,,2020-02-01,plain\n');
 const result=await previewLegacyCsv(split(data),'ref');
 assert.equal(result.rows,2);assert.equal(result.duplicateReferences,0);assert.equal(result.missingReferences,0);assert.equal(result.columns[1].blankRows,1);
 assert.equal(result.sourceSha256,sha(data));assert.equal(result.rowDigest,sha(JSON.stringify(['001','100.00','2020-01-01','ملاحظة,\r\n"old"'])+'\n'+JSON.stringify(['1','','2020-02-01','plain'])+'\n'));
 assert.equal(result.imported,false);
});
test('reports blanks and duplicates and stops on invalid rows or encoding',async()=>{
 const r=await previewLegacyCsv(split(Buffer.from('old;name\n001;a\n001;b\n ;c\n')),'old',';');
 assert.equal(r.missingReferences,1);assert.equal(r.duplicateReferences,1);assert.equal(r.readyForMapping,false);
 for(const text of ['ref,amount\n1','ref,ref\n1,2','ref,amount\n"1,2','ref,amount\n"1"x,2','ref,amount\n1,2,3'])
  await assert.rejects(previewLegacyCsv(split(Buffer.from(text)),'ref'));
 await assert.rejects(previewLegacyCsv(split(Buffer.from([0xff,0xfe])),'ref'));
});
test('streams data larger than the original workbench limit without building an array of rows',async()=>{
 const count=20000,note='X'.repeat(500),row='00001,100.01,'+note+'\n';
 async function* big(){yield Buffer.from('ref,amount,note\n');for(let i=0;i<count;i++)yield Buffer.from(String(i).padStart(5,'0')+row.slice(5));}
 const r=await previewLegacyCsv(big(),'ref');assert.equal(r.rows,count);assert.equal(r.readyForMapping,true);assert.equal(r.imported,false);
});
