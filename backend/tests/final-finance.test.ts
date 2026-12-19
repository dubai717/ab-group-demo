import test from 'node:test';
import assert from 'node:assert/strict';
import {personnelFixture} from './personnel-fixture.js';
import {independentReview} from '../src/finance.js';

test('AB-016: create only, scope, balances and independent approval',async()=>{
 const f=await personnelFixture();
 try{
  const u=await f.employee(),url='/api/users/'+u.id+'/grants';
  const grant=(action:string)=>f.req('POST',url,{action,scope:{type:'company',id:f.co1},delegable:false});
  await grant('bank_create');
  await f.login(u.username,u.password);
  const path='/api/bank-accounts',input={companyId:f.co1,bankId:'demo-bank',accountName:'Synthetic account',accountNumber:'AB016',iban:'AE070331234567890123456',openedAt:'2025-01-01',status:'Active',purposeId:'operations',openingBalance:'0',currency:'AED'};
  await f.req('POST',path,{...input,openingBalance:'10'},403);
  await f.req('POST',path,{...input,companyId:f.co2},403);
  const created=await f.req('POST',path,input);
  assert.equal(created.canRead,false);
  await f.req('GET',path+'/'+created.id,undefined,403);
  await f.req('PATCH',path+'/'+created.id,{revision:1,notes:'No'},403);
  assert.deepEqual((await f.req('GET','/api/bootstrap')).bankAccounts,[]);
  await f.login();await grant('bank_view');await grant('finance_view');
  await f.login(u.username,u.password);
  assert.equal((await f.req('GET',path+'/'+created.id)).openingBalance,undefined);
  const book=await f.req('GET','/api/finance/workbench?companyId='+f.co1);
  assert.ok(book.balances.length&&book.balances.every((b:any)=>!('bookBalance' in b)&&!('openingBalance' in b)));
  assert.deepEqual((await f.req('GET','/api/finance/group-report')).rows,[]);
  assert.throws(()=>independentReview({actor:{roleId:'employee'}},{user_id:u.id},{created_by:u.id}),/independentVerifierRequired/);
 }finally{await f.close();}
});
