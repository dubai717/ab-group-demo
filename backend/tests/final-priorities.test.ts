import assert from 'node:assert/strict';
import test from 'node:test';
import {businessCentersFixture} from './business-centers-fixture.js';
import {security} from '../src/core.js';
import {today} from '../src/vehicle-domain.js';

test('AB-020 per-vehicle manual, extra credit and automatic priority without rewriting prior allocations',async()=>{
 const f=await businessCentersFixture();
 try{
  const a=(await f.register((await f.request()).id)).id,b=(await f.register((await f.request()).id)).id;
  const loan=f.items.loan,fee=f.items.salik;
  const one=await f.bill('100',loan,{vehicleId:a}),two=await f.bill('90',loan,{vehicleId:b});
  const three=await f.bill('60',fee,{vehicleId:a}),four=await f.bill('20',fee);
  const co=f.co1,url='/api/ledger/collections/register';
  const post=(data:any,status=200)=>f.req('POST',url,{companyId:co,customerId:f.client,currency:'AED',receivedOn:today(),method:'cash',...data},status);
  const paid=async(id:string)=>(await f.admin.query('select coalesce(sum(amount),0)::text n from ab.vehicle_allocations where invoice_id=$1',[id])).rows[0].n;
  await f.admin.query('insert into ab.settings values($1,$2,$3)',[f.org.tenant,'financial-package-v1:approval:'+co,{cipher:security(f.secret.key).seal({companyId:co,features:['priority'],reviewedDigest:'isolated-policy-review',reason:'Synthetic approval',approvedBy:f.org.user,approvedOn:today()})}]);
  const policy=(enabled:boolean,itemIds:string[],revision:number,status=200)=>f.req('POST','/api/ledger/package/priority',{companyId:co,enabled,itemIds,revision,confirm:true},status);
  await policy(false,[loan,fee],0);
  const group={itemId:fee,vehicleId:a,amount:'10'};
  await post({amount:'10',groups:[group]});
  assert.equal(Number(await paid(three.id)),10);
  const plain={itemId:fee,vehicleId:null,amount:'20'};
  await post({amount:'25',groups:[plain],advance:{...plain,amount:'5'}});
  assert.equal(Number(await paid(four.id)),20);
  await policy(true,[fee,loan],1);
  await post({amount:'10',groups:[group]},409);
  await post({amount:'10',allocations:[{invoiceId:one.id,amount:'10'}]},409);
  const direct={companyId:co,customerId:f.client,currency:'AED',receivedOn:today(),actualCashReceived:true,invoices:[{invoiceId:one.id,amount:'10'}]};
  await f.req('POST','/api/ledger/collections/invoices',direct,409);
  await f.collection('10',{vehicleId:a},409);
  await f.collection('10',{targetInvoiceId:one.id},409);
  assert.equal(Number(await paid(one.id)),0);
  const auto={amount:'60',priorityRevision:2,vehicleAmounts:[{vehicleId:a,amount:'60'}]};
  await post({...auto,amount:'61'},422);
  await post({...auto,amount:'151',vehicleAmounts:[{vehicleId:a,amount:'151'}]},409);
  await post({...auto,refundInvoice:{itemId:f.items.work_amount,vehicleId:null,amount:'10'}},409);
  const token=crypto.randomUUID();
  const retry=()=>f.req('POST',url,{companyId:co,customerId:f.client,currency:'AED',receivedOn:today(),method:'cash',...auto},200,token);
  const result=await retry();
  assert.equal((await retry()).id,result.id);
  assert.equal(Number(await paid(one.id)),10);
  assert.equal(Number(await paid(three.id)),60);
  assert.equal(Number(await paid(two.id)),0);
  // Hold a concurrent policy transaction while a real receipt waits for its revision.
  const key='financial-package-v1:priority:'+co+':current';
  const cipher=security(f.secret.key);
  const gate=await f.admin.connect();
  let stale;
  try{
   await gate.query('begin');
   await gate.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[f.org.tenant+':priority:'+co]);
   async function queued(n:number){
    for(let i=0;i<100;i++){
     const q=await gate.query(`select count(*) from pg_locks w join pg_locks h using(locktype,database,classid,objid,objsubid)
      where h.pid=pg_backend_pid() and h.locktype='advisory' and h.granted and not w.granted`);
     if(Number(q.rows[0].count)===n)return;
     await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.fail('expected '+n+' priority lock waiters');
   }
   const old=cipher.open((await gate.query('select value from ab.settings where key=$1',[key])).rows[0].value.cipher);
   assert.equal(old.revision,2);
   await gate.query('update ab.settings set value=$1 where key=$2',[{cipher:cipher.seal({...old,revision:3,itemIds:[loan]})},key]);
   stale=post({amount:'20',priorityRevision:2,vehicleAmounts:[{vehicleId:b,amount:'20'}]},409);
   await queued(1);
   await gate.query('commit');
  }finally{await gate.query('rollback');gate.release();}
  await stale;
  assert.equal(Number(await paid(two.id)),0);
  await post({amount:'20',priorityRevision:2,vehicleAmounts:[{vehicleId:b,amount:'20'}]},409);
  await post({amount:'20',priorityRevision:3,vehicleAmounts:[{vehicleId:b,amount:'20'}]});
  assert.equal(Number(await paid(two.id)),20);
  assert.equal(Number(await paid(one.id)),10);
  await policy(true,[f.items.work_amount,loan],3);
  const refundable=await f.bill('30',f.items.work_amount);
  await post({amount:'30',priorityRevision:4,vehicleAmounts:[{vehicleId:null,amount:'30'}]});
  assert.equal(Number(await paid(refundable.id)),30);
  const refunds=(await f.req('GET','/api/ledger/workbench?companyId='+co)).refunds;
  assert.equal(refunds.length,1);
  assert.equal(refunds[0].available,true);
  assert.equal(Number(refunds[0].amount),30);
  await policy(true,[loan],3,409);
  const staff=await f.employee();
  await f.req('POST','/api/users/'+staff.id+'/grants',{action:'ledger_configure',scope:{type:'company',id:co},delegable:false});
  await f.login(staff.username,staff.password);
  await policy(false,[loan],4,403);
 }finally{await f.close();}
});
