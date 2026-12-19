import test from 'node:test';
import assert from 'node:assert/strict';
import {personnelFixture} from './personnel-fixture.js';
import {independentReview,operationalRefsSql} from '../src/finance.js';

test('AB-016: create only, scope, balances and independent approval',async()=>{
 const f=await personnelFixture();
 try{
  const tagged=await f.admin.query(`select integration_refs from jsonb_array_elements($1::jsonb) as t(integration_refs)
    where ${operationalRefsSql}`,[JSON.stringify([{investorId:'legacy'},{OwnerId:'legacy'},{principalReleaseId:'legacy'},
     {profitDistribution:'legacy'},{expenseId:'operational'},{},{unclassified:'legacy'}])]);
  assert.deepEqual(tagged.rows.map((row:any)=>row.integration_refs),[{expenseId:'operational'}]);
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
  await f.login();
  for(const right of ['ledger_view','ledger_report','ledger_export','ledger_cheques'])await grant(right);
  await f.login(u.username,u.password);
  const reports='/api/ledger/reports?companies='+f.co1+'&from=2025-01-01&to=2099-01-01&kind=';
  for(const kind of ['trial','balance','profit','cashflow','ledger','journal','profitability'])
   await f.req('GET',reports+kind,undefined,403);
  for(const format of ['excel','print','csv'])await f.req('GET',reports+'balance&format='+format,undefined,403);
  await f.req('GET',reports+'cheques');
  await f.req('GET',reports.replace(f.co1,f.co2)+'balance',undefined,403);
  await f.login();await grant('finance_sensitive');
  await f.login(u.username,u.password);
  await f.req('GET',reports+'balance');
  await f.req('GET',reports.replace(f.co1,f.co1+','+f.co2)+'balance',undefined,403);
  assert.throws(()=>independentReview({actor:{roleId:'employee'}},{user_id:u.id},{created_by:u.id}),/independentVerifierRequired/);
 }finally{await f.close();}
});
