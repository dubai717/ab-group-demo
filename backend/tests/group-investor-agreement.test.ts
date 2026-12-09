import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {personnelFixture} from './personnel-fixture.js';
import {investorToday} from '../src/investor-registry.js';

test('An approved group agreement is available to financing requests in two companies',async()=>{
 const f=await personnelFixture();
 try{
  for(const file of ['017_investors.sql','026_investor_registry_versions.sql','027_investor_electronic_access.sql'])
   await f.admin.query(await readFile('supabase/additive/'+file,'utf8'));
  await f.admin.query(await readFile('docs/proposals/group-investor-agreements.review-only.sql','utf8'));
  const p=await f.req('POST','/api/investor-registry/profiles',{
   nameAr:'مستثمر مجموعة تجريبي',nameEn:'Synthetic group investor',type:'individual',
   identityNumber:'SYN-GROUP-INVESTOR',identityAuthority:'UAE',nationality:'AE',phone:'+971500000001',address:'Synthetic address'
  });
  const document=await f.req('POST','/api/documents',{
   userId:f.org.user,category:'contract',title:'Synthetic group agreement',description:'Test only',
   date:investorToday(),name:'group.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 Synthetic').toString('base64')
  });
  const input={investorId:p.id,mode:'prefunded',currency:'AED',openingBalance:'100000',
   effectiveOn:investorToday(),registrationBaseFee:'300',registrationShareAmount:'0',documentVersionId:document.versionId};
  const result=await f.req('POST','/api/investor-registry/agreements',input);
  await f.req('POST','/api/investor-registry/agreements',input,409);
  await f.req('POST','/api/investor-registry/versions/'+result.id+'/approve',{confirm:true});
  assert.equal((await f.admin.query('select company_id from ab.investor_agreements where id=$1',[result.agreementId])).rows[0].company_id,null);
  let balance=0;
  const banks=new Map<string,string>();
  for(const [companyId,amount] of [[f.co1,'100000'],[f.co2,'40000']] as const){
   const bank=await f.bank(companyId),proof=await f.proof(companyId);
   banks.set(companyId,bank.id);
   const receipt=await f.req('POST','/api/finance/operations',{companyId,bankAccountId:bank.id,kind:'receipt',
    amount,currency:'AED',effectiveOn:f.date,reason:'Synthetic deposit',reference:crypto.randomUUID(),
    counterpartId:f.accounts.payable.charts[companyId],documentVersionId:proof,integrationRefs:{investorAgreementId:result.agreementId}});
   await f.req('POST','/api/finance/operations/'+receipt.id+'/approve',{revision:1});
   await f.req('POST','/api/investors/agreements/'+result.agreementId+'/capital',{operationId:receipt.id});
   balance+=Number(amount);
  }
  for(const companyId of [f.co1,f.co2]){
   const options=await f.req('GET','/api/investor-registry/funding-options?'+new URLSearchParams({companyId,investorId:p.id}));
   assert.equal(options.rows[0].agreementId,result.agreementId);
   assert.equal(Number(options.rows[0].available),balance);
  }
  const receiver=await f.employee();
  await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:receiver.id,nameAr:'مستلم تجريبي',nameEn:'Synthetic recipient',jobTitle:'Operations',hiredOn:'2024-01-01'});
  for(const action of ['view','receive_funds','create'])await f.grant(receiver.id,action);
  const request=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{
   companyId:f.co1,vehicleType:'Truck',financeType:'investor',investorId:p.id,investorAgreementId:result.agreementId,
   approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'
  });
  const route='/api/vehicle-requests/'+request.id;
  await f.req('POST',route+'/funding-decision',{decision:'approve',revision:1});
  await f.req('POST','/api/investors/agreements/'+result.agreementId+'/funding-requests',{requestId:request.id,confirm:true});
  const proof=await f.proof();
  const payment=await f.req('POST','/api/finance/operations',{companyId:f.co1,bankAccountId:banks.get(f.co1),kind:'payment',
   amount:'10000',currency:'AED',effectiveOn:f.date,reason:'Synthetic group investor payment',reference:crypto.randomUUID(),
   counterpartId:f.accounts.custody.charts[f.co1],documentVersionId:proof,integrationRefs:{investorAgreementId:result.agreementId}});
  await f.req('POST','/api/finance/operations/'+payment.id+'/approve',{revision:1});
  await f.req('POST',route+'/disburse',{receiverId:receiver.id,method:'transfer',paymentOperationId:payment.id,source:'Group investor',date:f.date,evidence:'Synthetic verified payment'});
  const next=await f.req('GET','/api/investor-registry/funding-options?'+new URLSearchParams({companyId:f.co2,investorId:p.id}));
  assert.equal(next.rows[0].available,'130000.000');
  const directRequest=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{
   companyId:f.co1,vehicleType:'Truck',financeType:'investor',investorId:p.id,investorAgreementId:result.agreementId,
   approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'
  });
  const directRoute='/api/vehicle-requests/'+directRequest.id;
  await f.req('POST',directRoute+'/funding-decision',{decision:'approve',revision:1});
  await f.req('POST','/api/investors/agreements/'+result.agreementId+'/funding-requests',{requestId:directRequest.id,confirm:true,directCash:true});
  const ready=await f.req('GET',directRoute+'/disbursement-options');
  assert.equal(ready.directInvestorCash.ready,true);
  const capitalChartId=f.accounts.payable.charts[f.co1];
  assert(ready.directInvestorCash.capitalAccounts.some((row:any)=>row.id===capitalChartId));
  const body={receiverId:receiver.id,date:f.date,documentVersionId:await f.proof(),evidence:'Synthetic direct handover',confirmCashHandover:true};
  await f.req('POST',directRoute+'/investor-direct-cash',{...body,capitalChartId:f.accounts.payable.charts[f.co2]},422);
  const cash=await f.req('POST',directRoute+'/investor-direct-cash',{...body,capitalChartId});
  await f.req('POST',directRoute+'/investor-direct-cash',{...body,capitalChartId},409);
  const journal=(await f.admin.query(`select e.chart_id,e.debit-e.credit amount from ab.finance_entries e
   join ab.finance_journals j on j.id=e.journal_id where j.source_key=$1 and j.status='Posted'`,['investor-direct-cash:'+directRequest.id])).rows;
  assert.deepEqual(journal.map(row=>[row.chart_id,Number(row.amount)]).sort(),[[f.accounts.custody.charts[f.co1],10000],[capitalChartId,-10000]].sort());
  await f.login(receiver.username,receiver.password);
  await f.req('POST','/api/vehicle-funds/'+cash.id+'/receive',{confirm:true,receivedAmount:'10000'});
  await f.login();
  const balanceAfterCash=await f.req('GET','/api/investor-registry/funding-options?'+new URLSearchParams({companyId:f.co2,investorId:p.id}));
  assert.equal(balanceAfterCash.rows[0].available,'130000.000');
 }finally{await f.close();}
});
