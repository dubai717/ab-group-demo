import test from 'node:test';
import assert from 'node:assert/strict';
import {operationalProfile} from '../src/operational-profile.js';
import {indexedFiles,summaries,retainedFile} from '../src/retained.js';
import {sha} from '../src/core.js';

test('455: unique Visa Branch, preserved numbers, dates and no invented financial values',()=>{
 const raw={'Costomer ID':455,'Visa Branch':'Co. A','Passport No':'001','Natonal ID NO':'784-1990-1234567-1','Salary Amount':500,
  'Visa Ex Date':{$accessDate:'2027-01-01T00:00:00'},'Labour Card NO':'0002','Driving LIC NO':'D001'};
 const co={id:'a',shortName:'Co A',tradeLicenseNumber:'0123'};
 const p=operationalProfile({legacy:{raw},identityDocuments:[]},[co]);
 assert.equal(p.residencyTradeLicense,'0123');assert.equal(p.recordedSalary,undefined);
 assert.equal(p.workPermitNumber,'0002');assert.equal(p.identityDocuments.length,4);
 assert.deepEqual(operationalProfile(structuredClone(p),[co]),p);
 assert.equal(p.identityDocuments.find((d:any)=>d.kind==='passport').number,'001');
 for(const [data,companies] of [[raw,[co,co]],[{BRANCH:'Co A','Work place':'Co A'},[co]]] as any)
  assert.ok(!operationalProfile({legacy:{raw:data},identityDocuments:[]},companies).residencyCompanyId);
});
test('scoped cross-chunk retained attachment never exposes locators, empty or unverified bytes',async()=>{
 const bytes=Buffer.from('abc'),digest=sha(bytes);
 const state={state:'sealed',tenant:'t',kind:'customers',files:[{parts:[{},{}],size:4194306}]};
 const docs=indexedFiles(state,[{field:'Costomer PIC',offset:4194303,bytes:3,sha256:digest},{offset:4194306,bytes:0}],new Set([digest]));
 assert.equal(docs[0].locator.parts.length,2);assert.equal(docs[1].scanStatus,'empty');
 assert.ok(!('locator' in summaries(docs)[0]));
 const read=(tenant='t',kind='customers',data=bytes,id='access-0')=>retainedFile({readRetained:async()=>data},tenant,kind,docs,id);
 assert.equal((await read()).base64,bytes.toString('base64'));
 await assert.rejects(read('other'));await assert.rejects(read('t','vehicles'));
 await assert.rejects(read('t','customers',Buffer.from('abb')));
 await assert.rejects(read('t','customers',bytes,'access-1'));
 docs[0].scanStatus='pending';await assert.rejects(read());
});
