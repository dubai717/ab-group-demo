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
  await post({amount:'60',priorityRevision:2,vehicleAmounts:[{vehicleId:a,amount:'60'}]});
  assert.equal(Number(await paid(one.id)),10);
  assert.equal(Number(await paid(three.id)),60);
  assert.equal(Number(await paid(two.id)),0);
  await policy(true,[loan],2);
  await post({amount:'20',priorityRevision:2,vehicleAmounts:[{vehicleId:b,amount:'20'}]},409);
  await post({amount:'20',priorityRevision:3,vehicleAmounts:[{vehicleId:b,amount:'20'}]});
  assert.equal(Number(await paid(two.id)),20);
  assert.equal(Number(await paid(one.id)),10);
  const staff=await f.employee();
  await f.req('POST','/api/users/'+staff.id+'/grants',{action:'ledger_configure',scope:{type:'company',id:co},delegable:false});
  await f.login(staff.username,staff.password);
  await policy(false,[loan],3,403);
 }finally{await f.close();}
});
