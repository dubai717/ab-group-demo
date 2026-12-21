import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {personnelFixture} from './personnel-fixture.js';
import {security} from '../src/core.js';
import {today} from '../src/vehicle-domain.js';

test('S01-014 central settings, independent tills and vehicle proceeds across three legal books',async()=>{
 const f=await personnelFixture();
 try{
  for(const path of ['016_marketing','022_contracting_companies'])await f.admin.query(await readFile('supabase/additive/'+path+'.sql','utf8'));
  const {co1,co2,accounts,items}=f,customerId=f.client!,date=f.date;
  const api='/api/ledger/',get=(path:string)=>f.req('GET',api+path),post=(path:string,data:any,status=200)=>f.req('POST',api+path,data,status);
  const book=(id:string)=>get('workbench?companyId='+id);
  const cipher=security(f.secret.key);
  // Reproduce a single management scope and a liability already approved
  // for invoicing, with missing payout aliases, without using live data.
  const raw=(await f.admin.query('select payload_cipher from ab.finance_items where id=$1',[items.work_amount])).rows[0];
  const work=cipher.open(raw.payload_cipher);
  work.companyIds=[co1];delete work.expenseId;delete work.payableId;work.payment=false;
  await f.admin.query('update ab.finance_items set payload_cipher=$2 where id=$1',[items.work_amount,cipher.seal(work)]);
  const bank=await f.bank();
  await post('configuration/bank',{companyId:co1,depositBankAccountId:bank.id});
  const old=await f.bill('10');
  const snapshot=async()=> (await f.admin.query(`select
    (select count(*) from ab.finance_journals) journals,
    (select count(*) from ab.finance_entries) entries,
    (select to_jsonb(i) from ab.vehicle_invoices i where i.id=$1) historical,
    (select jsonb_agg(to_jsonb(g) order by g.id) from ab.permission_grants g) grants`,[old.id])).rows[0];
  const before=await snapshot();
  const defaults={applyToAll:true,currency:'AED',custodyDefinitionId:accounts.custody.id,
   chequeTransitDefinitionId:accounts.cheques.id,customerCreditDefinitionId:accounts.credit.id,depositDays:2,workdays:[1,2,3,4],holidays:[]};
  await post('configuration/group',defaults);
  const groupItem=await post('items',{nameAr:'رسوم اختبار',nameEn:'Group fee',category:'general',companyIds:[co1],
   invoice:true,receipt:true,payment:false,methods:['manual']});
  const bind={companyId:co1,shared:true,currency:'AED',confirm:true,receivableId:accounts.ar.id,revenueId:accounts.income.id};
  const mappingPath='items/'+groupItem.id+'/accounting-mapping';
  await post(mappingPath,bind);
  await post(mappingPath,bind);
  const shared={companyId:co1,shared:true,enabled:false,confirm:true,itemIds:[groupItem.id,items.loan],revision:0};
  await post('package/priority',shared);
  const hr='/api/personnel/settings/';
  const cfg=(await f.req('GET',hr+co1)).config;
  await f.req('POST',hr+co1,{...cfg,publishShared:true,documentDays:[45,7],coachingSessions:5,noticeMonths:2});
  await post('package/tax-config',{companyId:co1,revision:0,trn:'123456789012345',vatPeriods:[],corporatePeriods:[],adjustments:[],
   notes:'Synthetic only',confirm:true,sharedItemId:groupItem.id,mappings:[{itemId:groupItem.id,category:'review',rateBasisPoints:null,inputRecovery:'review',reason:'Test'}]});
  const site=await post('custody/sites',{name:'Central',unitIds:[],companyIds:[co1,co2],includeFuture:true,receiverId:f.org.user,effectiveOn:today()});
  const co3=(await f.req('POST','/api/companies',{arabicName:'شركة اختبار جديدة',englishName:'Third synthetic company',tradeLicenseNumber:'GROUP-014',status:'Active'})).id;
  assert.equal((await book(co3)).config.depositDays,2);
  await post('configuration/group',{...defaults,depositDays:1});
  await post('package/priority',{...shared,revision:1,itemIds:[items.loan,groupItem.id]});
  await post('package/priority',{...shared,revision:1},409);
  await post('configuration/bank',{companyId:co3,depositBankAccountId:bank.id},422);
  for(const companyId of [co1,co2,co3]){
   const current=await book(companyId);
   assert.equal(current.config.depositDays,1);
   assert.equal(current.config.depositBankAccountId,companyId===co1?bank.id:undefined);
   assert.equal(current.custodyRouting.sites[0].id,site.siteId);
   for(const id of [groupItem.id,items.work_amount,items.loan])assert(current.finance_items.find((i:any)=>i.id===id).mappingReady);
   const data=await get('package/state?companyId='+companyId);
   assert.deepEqual(data.priority.itemIds,[items.loan,groupItem.id]);
   assert.equal(data.priority.enabled,false);
   assert.equal(data.taxPreparation.mappings[0].itemId,groupItem.id);
   if(companyId!==co1)assert(!data.taxPreparation.trn);
   const {config}=await f.req('GET',hr+companyId);
   assert.deepEqual(config.documentDays,[45,7]);assert.equal(config.coachingSessions,5);
   assert.equal(config.noticeMonths,companyId===co1?2:1);
  }
  assert.deepEqual(await snapshot(),before);
  await post('work-amount/tax-policy',{definitionId:accounts.payable.id,companyIds:[co1,co2,co3],revision:0,confirm:true});
  for(const [index,companyId] of [co1,co2,co3].entries()){
   const vehicleId=(await f.register((await f.request({financeType:'cash',companyId})).id)).id;
   const payerId=(await f.req('POST','/api/contracting-companies',{companyId,nameAr:'مورد '+index,nameEn:'Supplier '+index,licenseNumber:'LIC'+index,licenseAuthority:'Test'})).id;
   const scope={companyId,customerId};
   const read=()=>get('work-amount?'+new URLSearchParams(scope));
   assert.equal((await read()).workItemId,items.work_amount);
   const target=await f.bill('1650',groupItem.id,{companyId,vehicleId});
   const invoice=await post('work-amount/invoice',{...scope,vehicleId,payerId,amount:'10000',issuedOn:date,retainTax:true,confirm:true});
   assert.equal(invoice.taxAmount,'476.190');assert.equal(invoice.net,'9523.810');
   const receipt=await post('work-amount/receipt',{...scope,invoiceId:invoice.invoiceId,amount:'10000',method:'cash',confirmed:true,siteId:site.siteId,receivedOn:date,reference:'C'+index});
   const settle={...scope,invoiceId:invoice.invoiceId,receiptId:receipt.receipts[0].id,lines:[{invoiceId:target.id,amount:'1650'}],effectiveOn:date,reference:'S'+index,confirm:true};
   await post('work-amount/settlement',settle);await post('work-amount/settlement',settle,409);
   const rv=receipt.receipts[0].id;
   assert.equal((await read()).receipts[0].available,'7873.810');
   const pv='vouchers/';
   const voucher=await post(pv+'refund',{companyId,receiptId:rv,issuedOn:date,amount:'7873.81'});
   const account=index===0?bank:await f.bank(companyId,index===2?'DE89370400440532013000':undefined);
   const cheque={bankAccountId:account.id,chequeNumber:'WA-'+index,issuedOn:date,dueOn:date,documentVersionId:await f.proof(companyId)};
   await post(pv+'save',{existing:{id:voucher.id,revision:1},cheque});
   const approval=await post(pv+'approval-preview',{ids:[voucher.id],signedEvidence:true});
   await post(pv+'approval-confirm',{batchId:approval.id,digest:approval.digest,confirm:true});
   await post(pv+voucher.id+'/delivery',{reference:'Synthetic handover'});
   const payment={effectiveOn:date,bankConfirmation:'Synthetic confirmation'};
   await post(pv+voucher.id+'/settle',payment);
   await post(pv+voucher.id+'/settle',payment,409);
   const paid=await read();
   assert.equal(paid.receipts[0].unpaid,'0.000');
   assert.equal(paid.settlements[0].lines[0].voucherId,voucher.id);
  }
  await post(mappingPath,{...bind,revenueId:accounts.credit.id},409);
  const till=(await book(co1)).custodyRouting.siteFunds[0];
  assert.equal(till.total,'30000.000');assert.equal(till.companies.length,3);
  assert(till.companies.every((r:any)=>r.balance==='10000.000'));
  await post('package/priority',{...shared,enabled:true,revision:2});
  const priority=async(co:string)=>(await get('package/state?companyId='+co)).priority.enabled;
  assert.equal(await priority(co1),false);
  // Only the synthetic fixture installs reviewed activation records.
  for(const companyId of ['group',co2]){
   const approval={companyId,features:companyId==='group'?['priority']:[],approvedBy:f.org.user,
    approvedOn:today(),reviewedDigest:'isolated-policy-review',reason:'Synthetic only'};
   await f.admin.query('insert into ab.settings(tenant_id,key,value)values($1,$2,$3)',
    [f.org.tenant,'financial-package-v1:approval:'+companyId,{cipher:cipher.seal(approval)}]);
  }
  assert.equal(await priority(co1),true);
  assert.equal(await priority(co2),false);
  assert.equal(await priority(co3),true);
  assert.deepEqual((await snapshot()).grants,before.grants);
 }finally{await f.close();}
});
