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
