import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectCustomer} from './training-044.js';
const row={file_number:'101',status:null,type:null,company_id:null,revision:1};
const company={id:'A',data:{arabicName:'شركة تجريبية',englishName:'Test Company'}};
function source(values:object){
 return {legacy:{raw:{'Costomer ID':101,BRANCH:'Test Company','Work place':'Test Company',...values},attachments:[]},identityDocuments:[]};
}
test('explicit absence of residence assigns owner without links and retains legacy evidence',()=>{
 const original=source({'Visa Branch':'Nil','Kind of Costomer':'Driver'});
 const next=projectCustomer({...row,type:'driver'},original,[company]);
 assert.equal(next.company,null);assert.equal(next.type,'owner');assert.equal(next.status,null);
 assert.deepEqual(next.profile,original);
});
test('Visa Branch alone binds both companies and preserves Access dates and type',()=>{
 const original=source({'Visa Branch':' Test  company ','Kind of Costomer':'Driver','Costomer Stute':'Pending',
 'Visa Issued Date':{$accessDate:'2021-01-01T00:00:00'},'Visa Ex Date':'2022-01-01'});
 const next=projectCustomer(row,original,[company]);
 assert.equal(next.status,'Suspended');assert.equal(next.type,'driver');
 assert.equal(next.company,'A');assert.equal(next.profile.residencyCompanyId,'A');
 assert.equal(next.profile.identityDocuments[0].issuedOn,'2021-01-01');
 assert.equal(next.profile.identityDocuments[0].expiresOn,'2022-01-01');
 assert.deepEqual(next.profile.legacy,original.legacy);
});
test('unresolved residence and uncertain classifications stay unresolved',()=>{
 for(const name of ['Unknown','Test Company',null]){
  const sourceRow=source({'Visa Branch':name,'Visa Ex Date':'2022-02-30','Costomer Stute':'Panding'});
  const next=projectCustomer(row,sourceRow,[company,{...company,id:'B'}]);
  assert.equal(next.company,null);assert.equal(next.type,null);assert.equal(next.status,null);
  assert.ok(next.review.includes('visaDates'));assert.equal(next.profile.identityDocuments.length,0);
  assert.throws(()=>projectCustomer({...row,revision:2},sourceRow,[company]));
  assert.throws(()=>projectCustomer({...row,file_number:'999'},sourceRow,[company]));
 }
});

import {indexedFiles,operationalProfile} from './training-044.js';
test('only unique visa labels resolve to a primary licence without altering source, status or type',()=>{
 const companies=[{id:'A',shortName:'Co A',tradeLicenseNumber:'00123'}];
 const raw={'Visa Branch':'Co. A','Driving LIC NO':'00012','Passport No':'009','Natonal ID NO':'784-1990-1234567-1'};
 const p=operationalProfile(source(raw),companies);
 assert.equal(p.residencyCompanyId,'A');assert.equal(p.residencyTradeLicense,'00123');
 assert.equal(p.identityDocuments.find((x:any)=>x.kind==='driving').number,'00012');
 assert.equal(p.legacy.raw['Passport No'],'009');
 assert.deepEqual(operationalProfile(structuredClone(p),companies),p);
 assert.ok(!operationalProfile(source(raw),[...companies,...companies]).residencyCompanyId);
});
test('the sealed file index binds approved byte intervals only, preserving empty entries',()=>{
 const state={state:'sealed',files:[{parts:[{},{}],size:4194306}]};
 const a={field:'Costomer PIC',sha256:'test',offset:4194303,bytes:3};
 const files=indexedFiles(state,[a,{offset:4194306,bytes:0}],new Set(['test']));
 assert.equal(files[0].kind,'photo');assert.equal(files[0].locator.parts.length,2);
 assert.equal(files[0].scanStatus,'clean');assert.equal(files[1].scanStatus,'empty');
 assert.equal(indexedFiles(state,[a])[0].scanStatus,'pending');
 assert.throws(()=>indexedFiles(state,[{...a,bytes:4}]));
});

import {legacyCompany,applyVisa} from './training-044.js';
test('Visa Branch: only explicit unique licence associations, no fallback to bank or workplace',()=>{
 const companies=['537194','579355','580217'].map((tradeLicenseNumber,i)=>({tradeLicenseNumber,id:'c'+i}));
 for(const [name,i] of [['Saba Wasabeein Bus Rental',1],['Saba Wasabeein Land Transport',0],['77 Bus Rental',1],['77 General Land Transport',0],['دار بار',2],['٧٧ لتأجير الحافلات',1]] as const){
  assert.equal(legacyCompany(name,companies),companies[i]);
  const p=applyVisa(source({'Visa Branch':name,'Visa Ex Date':{$accessDate:'2029-04-22T00:00:00'}}),'owner_driver',companies);
  assert.equal(p.residencyTradeLicense,companies[i].tradeLicenseNumber);
  assert.equal(p.identityDocuments[0].residenceCompanyId,companies[i].id);
  assert.equal(p.identityDocuments[0].expiresOn,'2029-04-22');
  assert.deepEqual(applyVisa(structuredClone(p),'owner_driver',companies),p);
 }
 const p=applyVisa(source({'Visa Branch':'77',BRANCH:'Darbar','Work place':'77 Bus'}),'driver',companies);
 assert.equal(p.identityDocuments.length,1);assert.equal(p.identityDocuments[0].expiresOn,'');assert.ok(!p.residencyCompanyId);
});
