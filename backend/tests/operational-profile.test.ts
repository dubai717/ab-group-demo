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

import {legacyCompany,applyVisa} from '../src/legacy-company.js';
const group=['537194','579355','580217'].map((tradeLicenseNumber,i)=>({id:'legal-'+i,tradeLicenseNumber}));
test('registration and Visa Branch resolve independently to one licence only',()=>{
 for(const [name,i] of [['SABA WASABEEIN BUS RENTAL',1],['SABA WASABEEIN LAND TRANSPORT',0],['٧٧ للنقل البري العام',0],['SABA WASABEIN GEN. LAND TRANSPORT',0],['77 Bus Rental',1],['سبعة وسبعين لتأجير الحافلات',1],['دار بار',2],['Darbar Transport',2],['579355',1]] as const)
  assert.equal(legacyCompany(name,group),group[i]);
 for(const name of ['77','دار','77 Other','77 Bus Transport',null,''])assert.equal(legacyCompany(name,group),null);
 assert.equal(legacyCompany('77 Bus Rental',[...group,{id:'other',englishName:'77 Bus Rental'}]),null);
});
test('driver residence is not evidence of company or current validity',()=>{
 const base={identityDocuments:[],legacy:{raw:{BRANCH:'77 Bus','Work place':'Darbar','Visa Ex Date':'04/03/2027'}}};
 for(const type of ['driver','owner_driver']){
  const d=applyVisa(structuredClone(base),type,group);
  assert.equal(d.identityDocuments.length,1);assert.equal(d.identityDocuments[0].expiresOn,'');assert.ok(!d.residencyCompanyId);
 }
 assert.equal(applyVisa(structuredClone(base),'owner',group).identityDocuments.length,0);
 const p=applyVisa({legacy:{raw:{'Visa Branch':'77 Bus','Visa Issued Date':{$accessDate:'2024-12-25T13:00:00'},'Visa Ex Date':'29/11/2027'}},identityDocuments:[{kind:'passport',number:'123'},{kind:'residence',issuedOn:'',expiresOn:''}]},'driver',group);
 assert.equal(p.residencyTradeLicense,'579355');assert.equal(p.identityDocuments[1].residenceCompanyId,group[1].id);
 assert.equal(p.identityDocuments[1].expiresOn,'2027-11-29');assert.equal(p.identityDocuments[1].issuedOn,'2024-12-25');
 assert.deepEqual(applyVisa(structuredClone(p),'driver',group),p);
});
