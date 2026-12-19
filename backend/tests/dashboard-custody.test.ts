import {today} from '../src/vehicle-domain.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {ledgerFixture} from './ledger-fixture.js';

test('personal custody follows confirmed transfer and bank posting only, including partial and direct deposits',async()=>{
 const f=await ledgerFixture();
 try{
  const a=await f.employee(),b=await f.employee(),bank=await f.bank(),companyId=f.co1,currency='AED';
  const proofs=[await f.proof(),await f.proof(),await f.proof()];
  await f.bill('1000');
  for(const person of [a,b])for(const action of ['bank_view','bank_view_documents'])await f.req('POST','/api/users/'+person.id+'/grants',{action,scope:{type:'company',id:companyId},delegable:false});
  for(const [person,actions] of [[a,['collect','hand_over','deposit']],[b,['receive','deposit']]] as const)
   for(const action of actions)await f.req('POST','/api/users/'+person.id+'/grants',{action:'ledger_'+action,scope:{type:'company',id:companyId},delegable:false});
  await f.req('POST','/api/users/'+a.id+'/grants',{action:'customer_view',scope:{type:'company',id:companyId},delegable:false});
  await f.req('POST','/api/ledger/custody/routes',{companyId,senderId:a.id,receiverId:b.id,effectiveOn:'2020-01-01'});
  const read=async()=>(await f.req('GET','/api/central-dashboard')).custody;
  async function check(person:typeof a,expected:number){
   await f.login(person.username,person.password);
   const panel=await read();
   assert.equal(panel.owner,false);
   assert.deepEqual(panel.groups.map((g:any)=>+g.amount),expected?[expected]:[]);
   assert.deepEqual(panel.totals.map((g:any)=>+g.amount),expected?[expected]:[]);
  }
  await check(a,0);
  await f.collection('1000',{mode:'automatic',items:[]});
  const handover=await f.req('POST','/api/ledger/custody/handovers',{companyId,receiverId:b.id,currency,amount:'700'});
  await check(a,1000);
  await check(b,0);
  const accept='/api/ledger/custody/handovers/'+handover.id+'/receive',received={actual:'600',reason:'Synthetic partial handover'};
  await f.req('POST',accept,received);
  await f.req('POST',accept,received,409);
  await check(b,600);
  assert.equal((await read()).groups[0].rows[0].customerFile,null);
  await f.req('GET','/api/central-dashboard?holderId='+a.id,undefined,422);
  await check(a,400);
  await f.login();
  const panel=await read();
  assert.equal(panel.owner,true);
  assert.deepEqual((await f.req('GET','/api/central-dashboard?companyId='+f.co2)).custody.groups,[]);
  assert.equal((await f.req('GET','/api/central-dashboard?asUserId='+b.id)).custody,null);
  assert.ok(panel.groups.every((g:any)=>g.rows[0].customerFile));
  assert.deepEqual(panel.groups.map((g:any)=>+g.amount).sort(),[400,600]);
  assert.equal(+panel.totals[0].amount,1000);
  assert.equal(+panel.byCompany[0].amount,1000);
  assert.equal(panel.groups[0].rows[0].id,panel.groups[1].rows[0].id);
  const journals=async()=>Number((await f.admin.query('select count(*) from ab.finance_journals')).rows[0].count);
  async function deposit(person:typeof a,balance:number,actual:number){
   await check(person,balance);
   const path='/api/ledger/deposits';
   const request={companyId,bankAccountId:bank.id,currency,amount:String(balance),effectiveOn:f.date,documentVersionId:proofs.pop(),reference:'Synthetic '+balance};
   if(person===b)await f.req('POST',path,request,409);
   const effectiveOn=person===b?today():f.date;
   const filed=await f.req('POST',path,{...request,effectiveOn});
   await check(person,balance);
   await f.login();
   const confirm=path+'/'+filed.id+'/confirm',body={confirmedAmount:String(actual),effectiveOn,bankConfirmation:'Synthetic manual bank review',accountAndDateVerified:true};
   await f.req('POST',confirm,body);
   const before=await journals();
   await f.req('POST',confirm,body,409);
   assert.equal(await journals(),before);
   await check(person,balance-actual);
  }
  await deposit(a,400,150);
  await check(b,600);
  await deposit(a,250,250);
  await deposit(b,600,600);
  await f.login();
  assert.deepEqual((await read()).groups,[]);
  const trail=await f.req('GET','/api/ledger/custody/details?companyId='+companyId+'&holderId='+a.id);
  assert.equal(trail.moves.length,4);
  assert.deepEqual(trail.receipts,[]);
 }finally{await f.close();}
});
