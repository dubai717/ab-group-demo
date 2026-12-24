import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectSection} from './section-audit.mjs';
import {readCustomerAccess} from './read-access.mjs';
import {fileURLToPath} from 'node:url';
test('every accounting section preserves textual identifiers, original amounts, dates, notes, empty fields',()=>{
 const input={columns:['Ref','Amount','Date','Notes','Empty'].map(name=>({name,type:'text'})),rows:[
   {Ref:'00001',Amount:'100.000',Date:'2021-01-02',Notes:'line 1\r\nline 2',Empty:null},
   {Ref:'00002',Amount:'-0.10',Date:'',Notes:'',Empty:''}]};
 for(const kind of ['invoice','receipt','voucher','deposit']){
  const result=inspectSection(input,kind,'Ref');
  assert.equal(result.records[0].originalReference,'00001');
  assert.deepEqual(result.records.map(r=>r.raw),input.rows);
  assert.equal(result.summary.attachments,0);
 }
 assert.throws(()=>inspectSection(input,'invoice','Missing'),/reference/);
 assert.throws(()=>inspectSection({...input,rows:[input.rows[0],input.rows[0]]},'receipt','Ref'),/Duplicate/);
});
test('synthetic Access vehicle fixture is read without assuming column order or removing leading zero in plate',async()=>{
 const input=await readCustomerAccess(fileURLToPath(new URL('../tests/fixtures/imports/customers.accdb',import.meta.url)),'Vehicles');
 const result=inspectSection(input,'vehicles','Plate');
 assert.equal(result.records[0].originalReference,'00123');
 assert.equal(result.records[0].raw.Plate,'00123');
 assert.equal(result.summary.records,1);
});
