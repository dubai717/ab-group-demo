import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {personnelFixture} from './personnel-fixture.js';
import {security} from '../src/core.js';
import {investorToday} from '../src/investor-registry.js';

test('An approved group agreement is available to financing requests in two companies',async()=>{
 const f=await personnelFixture();
 const originalEnvironment=process.env.APP_ENV,originalEndpoint=process.env.SUPABASE_URL;
 try{
  for(const file of ['017_investors.sql','026_investor_registry_versions.sql','027_investor_electronic_access.sql'])
   await f.admin.query(await readFile('supabase/additive/'+file,'utf8'));
  await f.admin.query(await readFile('docs/proposals/group-investor-agreements.review-only.sql','utf8'));
  await f.admin.query(await readFile('docs/proposals/investor-agreement-draft-before-scan.review-only.sql','utf8'));
  await f.admin.query(await readFile('docs/proposals/staging-investor-manual-approval.review-only.sql','utf8'));
  await f.admin.query(await readFile('docs/proposals/investor-draft-attachment.review-only.sql','utf8'));
  await f.admin.query(await readFile('docs/proposals/vehicle-investor-version-pin.review-only.sql','utf8'));
  const feeDefaults='/api/investor-registry/fee-defaults';
  await f.req('POST',feeDefaults,{scope:'vehicle_financing',baseFee:'350',currency:'AED',confirm:true});
  assert.deepEqual(await f.req('GET',feeDefaults),{baseFee:'350',currency:'AED'});
  assert.deepEqual(await f.req('GET',feeDefaults+'?companyId='+f.co1),{baseFee:'300',currency:'AED'});
  const p=await f.req('POST','/api/investor-registry/profiles',{
   nameAr:'مستثمر مجموعة تجريبي',nameEn:'Synthetic group investor',type:'individual',
   identityNumber:'SYN-GROUP-INVESTOR',identityAuthority:'UAE',nationality:'AE',phone:'+971500000001',address:'Synthetic address',bankName:'Synthetic Bank',accountHolder:'Synthetic group investor',accountNumber:'SYN-123456',iban:'AE070331234567890123456'
  });
  await f.req('POST','/api/investor-registry/profiles/'+p.id+'/bank-approve',{revision:1,confirm:true});
  const document=await f.req('POST','/api/documents',{
   userId:f.org.user,category:'contract',title:'Synthetic group agreement',description:'Test only',
   date:investorToday(),name:'group.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 Synthetic').toString('base64')
  });
  const input={investorId:p.id,mode:'prefunded',currency:'AED',openingBalance:'100000',
   effectiveOn:investorToday(),registrationBaseFee:'300',registrationShareAmount:'60',documentVersionId:document.versionId};
  await f.admin.query("update ab.document_versions set scan_status='pending' where id=$1",[document.versionId]);
  const proposal={companyId:f.co1,vehicleType:'Truck',financeType:'investor',investorId:p.id,
   approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'};
  const create='/api/customers/'+f.client+'/vehicle-requests';
  const result=await f.req('POST','/api/investor-registry/agreements',input);
  await f.req('POST',create,proposal,409);
  await f.req('POST','/api/investor-registry/agreements',input,409);
  await f.login();
  const profile=await f.req('GET','/api/investor-registry/profiles/'+p.id);
  const [draft]=profile.agreements.find((a:any)=>a.id===result.agreementId).versions;
  assert.equal(draft.status,'Draft');
  assert.equal(draft.documentVersionId,document.versionId);
  assert.equal(draft.documentScanStatus,'pending');
  const approvalPath='/api/investor-registry/versions/'+result.id+'/approve';
  await f.req('POST',approvalPath,{confirm:true},422);
  await f.admin.query("select ab.record_scan($1,'rejected','integrity_mismatch')",[document.versionId]);
  const url='/api/investor-registry/agreements/'+result.agreementId;
  const rejected=(await f.req('GET',url+'/versions')).rows[0];
  assert.equal(rejected.documentScanRejectionReason,'integrity_mismatch');
  const corrected=await f.req('POST','/api/documents',{
   userId:f.org.user,category:'contract',title:'Corrected synthetic group agreement',description:'Test only',
   date:investorToday(),name:'corrected.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 Corrected synthetic').toString('base64')
  });
  await f.admin.query("update ab.document_versions set scan_status='pending' where id=$1",[corrected.versionId]);
  const replacement={previousDocumentVersionId:document.versionId,documentVersionId:corrected.versionId};
  await f.req('PATCH','/api/investor-registry/versions/'+result.id+'/document',replacement);
  const rows=(await f.req('GET',url+'/versions')).rows;
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,result.id);
  assert.equal(rows[0].documentVersionId,corrected.versionId);
  assert.equal(rows[0].registrationBaseFee,input.registrationBaseFee);
  assert.equal(rows[0].registrationShareAmount,input.registrationShareAmount);
  assert.equal(rows[0].effectiveOn,input.effectiveOn);
  const root=(await f.admin.query('select payload_cipher from ab.investor_agreements where id=$1',[result.agreementId])).rows[0];
  assert.equal(security(f.secret.key).open(root.payload_cipher).openingBalance,input.openingBalance);
  assert.equal(rows[0].documentScanStatus,'pending');
  const updatedApproval=approvalPath;
  process.env.APP_ENV='local';
  await f.req('POST',updatedApproval,{confirm:true,manualUnscanned:true},409);
  process.env.APP_ENV='staging';
  process.env.SUPABASE_URL='https://gwcujfbckejzacdoobua.supabase.co';
  await f.req('POST',updatedApproval,{confirm:true},422);
  await f.req('POST',updatedApproval,{confirm:true,manualUnscanned:true});
  const approved=(await f.req('GET',url+'/versions')).rows[0];
  assert.equal(approved.manualApproval,true);
  assert.equal(approved.documentScanStatus,'pending');
  assert.equal((await f.admin.query('select company_id from ab.investor_agreements where id=$1',[result.agreementId])).rows[0].company_id,null);
  let balance=0;
  const banks=new Map<string,string>();
  for(const [companyId,amount] of [[f.co1,'100000'],[f.co2,'40000']] as const){
   const bank=await f.bank(companyId),proof=await f.proof(companyId);
   banks.set(companyId,bank.id);
   const input={companyId,bankAccountId:bank.id,kind:'receipt',
    amount,currency:'AED',effectiveOn:f.date,reason:'Synthetic deposit',reference:crypto.randomUUID(),
    documentVersionId:proof,integrationRefs:{investorAgreementId:result.agreementId,investorDeposit:'automatic'}};
   const receipt=companyId===f.co1
    ?await f.req('POST','/api/finance/operations',input)
    :await f.req('POST','/api/finance/operations',{...input,confirmInvestorDeposit:true});
   if(companyId===f.co1)await f.req('POST','/api/finance/operations/'+receipt.id+'/approve',{revision:1});
   else {
    const retry=await f.req('POST','/api/finance/operations',{...input,confirmInvestorDeposit:true});
    assert.equal(retry.id,receipt.id);
    await f.req('POST','/api/finance/operations',{...input,amount:'1',confirmInvestorDeposit:true},409);
   }
   await f.req('POST','/api/finance/operations/'+receipt.id+'/approve',{revision:1},409);
   assert.equal((await f.admin.query('select count(*)::int n from ab.investor_capital_links where operation_id=$1',[receipt.id])).rows[0].n,1);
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
   companyId:f.co1,vehicleType:'Truck',financeType:'investor',investorId:p.id,
   approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'
  });
  const overview=async()=>(await f.req('GET','/api/investor-registry/profiles/'+p.id)).fundingOverview;
  assert.deepEqual(await overview(),[{currency:'AED',balance:'140000.000',unpaid:'10000.000'}]);
  const unreserved=await f.req('GET','/api/investor-registry/funding-options?'+new URLSearchParams({companyId:f.co1,investorId:p.id}));
  assert.equal(unreserved.rows[0].available,'140000.000');
  const route='/api/vehicle-requests/'+request.id;
  await f.req('POST',route+'/investor-deposited-cash',{
   receiverId:receiver.id,cashFundId:f.co1,date:f.date,evidence:'Before approval'
  },409);
  await f.req('POST',route+'/funding-decision',{decision:'approve',revision:1});
  assert.equal((await f.req('GET',route)).investorAgreementVersionId,result.id);
  assert.deepEqual(await overview(),[{currency:'AED',balance:'140000.000',unpaid:'10000.000'}]);
  const before=await f.req('GET','/api/investor-registry/funding-options?'+new URLSearchParams({companyId:f.co1,investorId:p.id}));
  assert.equal(before.rows[0].available,'140000.000');
  const fund=await f.req('POST','/api/ledger/funds',{companyId:f.co1,name:'Synthetic recipient cash',kind:'cash',holderId:receiver.id,
   chartId:f.accounts.cash.charts[f.co1],currency:'AED',ceiling:'30000',threshold:'100',openingBalance:'20000',
   openingEquityId:f.accounts.equity.charts[f.co1],effectiveOn:f.date});
  const cashOptions=await f.req('GET',route+'/disbursement-options');
  assert(cashOptions.investorDepositedCashFunds.some((x:any)=>x.id===fund.id));
  const proof=await f.proof();
  const cashBody={receiverId:receiver.id,cashFundId:fund.id,date:f.date,evidence:'Synthetic deposited capital handover'};
  const pay=route+'/investor-deposited-cash';
  for(const field of ['receiverId','cashFundId','date']){
   await f.req('POST',pay,{...cashBody,[field]:undefined},422);
  }
  const empty=await f.req('POST','/api/ledger/funds',{companyId:f.co1,name:'Empty synthetic fund',kind:'cash',holderId:f.org.user,
   chartId:f.accounts.ar.charts[f.co1],currency:'AED',effectiveOn:f.date});
  assert.equal((await f.req('POST',pay,{...cashBody,cashFundId:empty.id},422)).error,'insufficientFund');
  const outside=await f.req('POST','/api/ledger/funds',{companyId:f.co2,name:'Other company fund',kind:'cash',holderId:f.org.user,
   chartId:f.accounts.cash.charts[f.co2],currency:'AED',effectiveOn:f.date});
  await f.req('POST',pay,{...cashBody,cashFundId:outside.id},403);
  await f.req('POST',pay,{...cashBody,receiverId:f.co2},403);
  assert.equal((await f.admin.query('select 1 from ab.vehicle_funds where request_id=$1',[request.id])).rowCount,0);
  assert.equal((await overview())[0].balance,'140000.000');
  // Fail after journal posting to check the transaction rolls back even on a late error.
  await f.admin.query(`create function ab.synthetic_funds_failure() returns trigger language plpgsql as $$
   begin raise exception 'synthetic failure' using errcode='23514'; end $$;
   create trigger synthetic_failure before insert on ab.vehicle_funds for each row execute function ab.synthetic_funds_failure()`);
  await f.req('POST',pay,cashBody,422);
  await f.admin.query('drop trigger synthetic_failure on ab.vehicle_funds');
  assert.equal((await f.admin.query('select 1 from ab.finance_journals where source_key=$1',['vehicle-cash-draft:'+request.id])).rowCount,0);
  assert.equal((await f.admin.query('select 1 from ab.investor_funding_requests where request_id=$1',[request.id])).rowCount,0);
  const pending=await f.req('GET',route);
  assert.equal(pending.fundingState,'Approved');
  assert.equal(pending.funds.length,0);
  if(process.env.AB_RECEIPT_BROWSER==='1'){
   const {exerciseReceipt}=await import('./funding-receipt.browser.js');
   await exerciseReceipt(f,receiver,request,fund,pay,cashBody);
   return;
  }
  const paymentKey=crypto.randomUUID();
  const delivery=await f.req('POST',pay,cashBody,200,paymentKey);
  assert.deepEqual(await f.req('POST',pay,cashBody,200,paymentKey),delivery);
  const notices=await f.admin.query("select user_id from ab.finance_notifications where entity_id=$1 and action='vehicle:funds_assignment'",[request.id]);
  assert.deepEqual(notices.rows,[{user_id:receiver.id}]);
  await f.req('POST',route+'/investor-deposited-cash',cashBody,409);
  const firstFunding=(await f.admin.query('select id from ab.investor_funding_requests where request_id=$1',[request.id])).rows[0];
  assert.equal((await f.admin.query("select count(*)::int n from ab.finance_journals where source_key=$1 and status='Posted'",['vehicle-cash-draft:'+request.id])).rows[0].n,1);
  const panel=async()=>(await f.req('GET','/api/central-dashboard')).custody;
  const waiting=await panel();
  assert.deepEqual(waiting.groups.filter((g:any)=>g.holderId===receiver.id).map((g:any)=>[g.pending,+g.amount]),[[true,10000]]);
  assert.equal(waiting.totals.length,0);
  assert.equal((await f.req('GET',route)).funds[0].canReceive,false);
  const receive='/api/vehicle-funds/'+delivery.id+'/receive',confirmation={confirm:true,receivedAmount:'10000'};
  await f.req('POST',receive,confirmation,403);
  await f.login(receiver.username,receiver.password);
  const delivered=(await f.req('GET',route)).funds;
  assert.equal(delivered.length,1);
  assert.equal(delivered[0].canReceive,true);
  assert.equal(delivered[0].reference,'PAY-'+delivery.id);
  assert.ok(delivered[0].journalNumber);
  assert.equal(delivered[0].note,cashBody.evidence);
  const receiptKey=crypto.randomUUID();
  const receipt=await f.req('POST',receive,confirmation,200,receiptKey);
  assert.deepEqual(await f.req('POST',receive,confirmation,200,receiptKey),receipt);
  await f.req('POST',receive,confirmation,403);
  await f.login();
  assert.equal((await f.req('GET',route)).funds[0].note,cashBody.evidence);
  const held=await panel();
  assert.deepEqual(held.groups.filter((g:any)=>g.holderId===receiver.id).map((g:any)=>[g.pending,+g.amount]),[[false,10000]]);
  assert.deepEqual(held.totals.map((g:any)=>+g.amount),[10000]);
  async function verifyAudit(requestId:string,deliveryId:string){
   const reference='PAY-'+deliveryId;
   const log=await f.admin.query(`select action,actor_id,created_at,fields from ab.audit_events
    where entity_id=$1 and action in ('funds_disbursed','funds_received') order by action`,[requestId]);
   assert.deepEqual(log.rows.map(r=>[r.action,r.actor_id]),[
    ['funds_disbursed',f.org.user],['funds_received',receiver.id]
   ]);
   for(const row of log.rows){
    assert.ok(row.created_at instanceof Date);
    assert.ok(row.fields.includes('paymentReference:'+reference));
    assert.ok(!row.fields.includes(cashBody.evidence));
   }
   assert.ok(log.rows[0].created_at<=log.rows[1].created_at);
   const events=await f.admin.query(`select payload_cipher from ab.vehicle_events
    where request_id=$1 and kind in ('funds_disbursed','funds_received')`,[requestId]);
   assert.equal(events.rowCount,2);
   for(const row of events.rows){
    const {after}=security(f.secret.key).open(row.payload_cipher);
    assert.equal(after.fundsId,deliveryId);
    assert.equal(after.paymentReference,reference);
   }
  }
  await verifyAudit(request.id,delivery.id);
  const assigned=(await f.admin.query("select e.user_id from ab.tasks t join ab.hr_employees e on e.id=t.employee_id where t.source_id=$1 and t.source_type='vehicle_registration'",[request.id])).rows;
  assert.deepEqual(assigned.map(row=>row.user_id),[receiver.id]);
  assert.deepEqual(await overview(),[{currency:'AED',balance:'130000.000',unpaid:'0.000'}]);
  const next=await f.req('GET','/api/investor-registry/funding-options?'+new URLSearchParams({companyId:f.co2,investorId:p.id}));
  assert.equal(next.rows[0].available,'130000.000');
  const pinnedRequest=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{
   companyId:f.co1,vehicleType:'Truck',financeType:'investor',investorId:p.id,
   approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'
  });
  const pinnedRoute='/api/vehicle-requests/'+pinnedRequest.id;
  await f.req('POST',pinnedRoute+'/funding-decision',{decision:'approve',revision:1});
  const amendmentDocument=await f.req('POST','/api/documents',{
   userId:f.org.user,category:'contract',title:'Synthetic same-day amendment',description:'Test only',
   date:investorToday(),name:'amendment.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 Amendment').toString('base64')
  });
  await f.admin.query("update ab.document_versions set scan_status='pending' where id=$1",[amendmentDocument.versionId]);
  const amendment=await f.req('POST',url+'/versions',{
   effectiveOn:input.effectiveOn,registrationBaseFee:'450',
   registrationShareAmount:input.registrationShareAmount,documentVersionId:amendmentDocument.versionId
  });
  await f.req('POST','/api/investor-registry/versions/'+amendment.id+'/approve',{confirm:true,manualUnscanned:true});
  const lookup='/api/vehicles/investor-agreement?'+new URLSearchParams({companyId:f.co1,investorId:p.id,currency:'AED'});
  assert.equal((await f.req('GET',lookup)).agreement.versionId,amendment.id);
  assert.equal((await f.req('GET',pinnedRoute)).investorAgreementVersionId,result.id);
  await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{
   companyId:f.co1,vehicleType:'Truck',financeType:'investor',investorId:p.id,investorAgreementVersionId:result.id,
   approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'
  },409);
  const bindVersion=async(fundingId:string)=>(await f.admin.query('select version_id from ab.investor_funding_versions where funding_id=$1',[fundingId])).rows[0].version_id;
  assert.equal(await bindVersion(firstFunding.id),result.id);
  const directRequest=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{
   companyId:f.co1,vehicleType:'Truck',financeType:'investor',investorId:p.id,investorAgreementId:result.agreementId,
   approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'
  });
  const directRoute='/api/vehicle-requests/'+directRequest.id;
  assert.equal((await f.req('GET',directRoute)).investorAgreementVersionId,amendment.id);
  await f.req('POST',directRoute+'/funding-decision',{decision:'approve',revision:1});
  // Simulate an older approved request that predates agreement selection.
  const legacy=(await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[directRequest.id])).rows[0];
  const cipher=security(f.secret.key),legacyTerms=cipher.open(legacy.payload_cipher);
  const {investorAgreementId,investorAgreementVersionId,...unlinked}=legacyTerms;
  await f.admin.query('update ab.vehicle_requests set payload_cipher=$2 where id=$1',[directRequest.id,cipher.seal(unlinked)]);
  const linked=await f.req('POST',directRoute+'/investor-agreement',{revision:2});
  const repeated=await f.req('POST',directRoute+'/investor-agreement',{revision:2});
  assert.equal(linked.revision,repeated.revision);
  assert.equal((await f.admin.query('select count(*)::int n from ab.investor_funding_requests where request_id=$1',[directRequest.id])).rows[0].n,0);
  const ready=await f.req('GET',directRoute+'/disbursement-options');
  assert.equal(ready.directInvestorCash.ready,true);
  const capitalChartId=f.accounts.payable.charts[f.co1];
  assert(ready.directInvestorCash.capitalAccounts.some((row:any)=>row.id===capitalChartId));
  const body={receiverId:receiver.id,date:f.date,documentVersionId:await f.proof(),evidence:'Synthetic direct handover',confirmCashHandover:true};
  await f.req('POST',directRoute+'/investor-direct-cash',{...body,capitalChartId:f.accounts.payable.charts[f.co2]},422);
  const cash=await f.req('POST',directRoute+'/investor-direct-cash',{...body,capitalChartId});
  const directFunding=(await f.admin.query('select id from ab.investor_funding_requests where request_id=$1',[directRequest.id])).rows[0];
  assert.equal(await bindVersion(directFunding.id),amendment.id);
  await f.req('POST',directRoute+'/investor-direct-cash',{...body,capitalChartId},409);
  const journal=(await f.admin.query(`select e.chart_id,e.debit-e.credit amount from ab.finance_entries e
   join ab.finance_journals j on j.id=e.journal_id where j.source_key=$1 and j.status='Posted'`,['investor-direct-cash:'+directRequest.id])).rows;
  assert.deepEqual(journal.map(row=>[row.chart_id,Number(row.amount)]).sort(),[[f.accounts.custody.charts[f.co1],10000],[capitalChartId,-10000]].sort());
  await f.login(receiver.username,receiver.password);
  await f.req('POST','/api/vehicle-funds/'+cash.id+'/receive',{confirm:true,receivedAmount:'10000'});
  await f.login();
  const balanceAfterCash=await f.req('GET','/api/investor-registry/funding-options?'+new URLSearchParams({companyId:f.co2,investorId:p.id}));
  assert.equal(balanceAfterCash.rows[0].available,'130000.000');
  const agreementURL='/api/investors/agreements/'+result.agreementId;
  const secondLiability=await f.req('POST','/api/ledger/accounts',{code:'group-returns',nameAr:'مستحق عوائد تجريبي',nameEn:'Synthetic returns payable',kind:'liability',companyIds:[f.co1],currency:'AED'});
  const agreement=await f.req('GET',agreementURL);
  await f.req('POST',agreementURL+'/accounting',{companyId:f.co1,revision:agreement.revision,
   capitalChartId,returnsChartId:secondLiability.charts[0].id,returnsCounterpartChartId:f.accounts.expense.charts[f.co1],
   capitalItemId:f.items.loan,returnsItemId:f.items.commission,accountingBasis:'Synthetic investor settlement accounts'});
  const emirate=(await f.admin.query('select id from ab.emirates order by id limit 1')).rows[0].id;
  const vehicle=await f.register(directRequest.id,{vehicleType:'Truck',emirate,insuranceExpiresOn:'2027-01-01'});
  for(const kind of ['ownership','insurance'])await f.file(vehicle.id,kind);
  await f.req('POST','/api/vehicles/'+vehicle.id+'/activate-registration',{revision:1,confirm:true});
  const requestRow=(await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[directRequest.id])).rows[0];
  const approvedTerms=security(f.secret.key).open(requestRow.payload_cipher);
  await f.contract(vehicle.id,{principal:'10000',total:approvedTerms.installmentTotal,serviceMonthly:approvedTerms.registrationMonthlyFee||'0'});
  const bill=(await f.read(vehicle.id)).invoices.find((row:any)=>row.kind==='finance');
  const payout={kind:'capital_refund',fundingRequestId:directFunding.id,amount:'100',issuedOn:investorToday(),reason:'Synthetic investor settlement'};
  await f.req('POST',agreementURL+'/payouts',payout,409);
  const monthStart=new Date(investorToday().slice(0,7)+'-01T00:00:00Z');
  const previousMonthEnd=new Date(monthStart.getTime()-86400000).toISOString().slice(0,10);
  const month=previousMonthEnd.slice(0,7);
  const monthlyURL=agreementURL+'/monthly-payouts';
  assert.deepEqual((await f.req('POST',monthlyURL,{companyId:f.co1,month,confirm:true})).vouchers,[]);
  const bankReceipt=await f.req('POST','/api/finance/operations',{companyId:f.co1,bankAccountId:banks.get(f.co1),kind:'receipt',
   amount:'100',currency:'AED',effectiveOn:previousMonthEnd,reason:'Synthetic banked vehicle collection',reference:crypto.randomUUID(),
   counterpartId:f.accounts.ar.charts[f.co1],documentVersionId:proof,integrationRefs:{clientReference:f.client,vehicleReference:vehicle.id}});
  await f.req('POST','/api/finance/operations/'+bankReceipt.id+'/approve',{revision:1});
  await f.req('POST','/api/vehicles/'+vehicle.id+'/allocate',{invoiceId:bill.id,operationId:bankReceipt.id,amount:'100'});
  assert.deepEqual((await f.req('POST',monthlyURL,{companyId:f.co2,month,confirm:true})).vouchers,[]);
  const monthly=await f.req('POST',monthlyURL,{companyId:f.co1,month,confirm:true});
  assert.equal(monthly.vouchers.length,1);
  const [settlement]=monthly.vouchers;
  assert.deepEqual((await f.req('POST',monthlyURL,{companyId:f.co1,month,confirm:true})).vouchers,[]);
  const saved=(await f.admin.query('select company_id from ab.finance_vouchers where id=$1',[settlement.voucherId])).rows[0];
  assert.equal(saved.company_id,f.co1);
  await f.req('POST',agreementURL+'/payouts',payout,409);
  await f.req('POST','/api/ledger/vouchers/'+settlement.voucherId+'/prepare',{bankAccountId:banks.get(f.co2),chequeNumber:'WRONG-COMPANY',issuedOn:investorToday(),dueOn:investorToday(),documentVersionId:proof},422);
  await f.req('POST','/api/ledger/vouchers/'+settlement.voucherId+'/prepare',{bankAccountId:banks.get(f.co1),chequeNumber:'GROUP-TEST-001',issuedOn:investorToday(),dueOn:investorToday(),documentVersionId:proof});
  const approval=await f.req('POST','/api/ledger/vouchers/approval-preview',{ids:[settlement.voucherId],signedEvidence:true});
  await f.req('POST','/api/ledger/vouchers/approval-confirm',{batchId:approval.id,digest:approval.digest,confirm:true});
  await f.req('POST','/api/ledger/vouchers/'+settlement.voucherId+'/settle',{effectiveOn:investorToday(),bankConfirmation:'Synthetic actual bank clearance'});
  const paid=await f.req('GET',agreementURL);
  assert.equal(paid.capital.refunded,'100.000');
  assert.equal(paid.financings.find((row:any)=>row.id===directFunding.id).capitalAvailable,'0.000');
  await f.req('POST',pinnedRoute+'/investor-direct-cash',{...body,capitalChartId});
  const pinnedFunding=(await f.admin.query('select id from ab.investor_funding_requests where request_id=$1',[pinnedRequest.id])).rows[0];
  assert.equal(await bindVersion(pinnedFunding.id),result.id);
  const pinnedCash=(await f.admin.query('select id from ab.vehicle_funds where request_id=$1',[pinnedRequest.id])).rows[0];
  await f.login(receiver.username,receiver.password);
  await f.req('POST','/api/vehicle-funds/'+pinnedCash.id+'/receive',{confirm:true,receivedAmount:'10000'});
  await f.login();
  const pinnedVehicle=await f.register(pinnedRequest.id,{vehicleType:'Truck',emirate,plate:'TEST-182-PIN',vin:'TEST182PINNED00001',insuranceExpiresOn:'2027-01-01'});
  const evidence=await f.file(pinnedVehicle.id,'ownership');
  const link='/api/investor-registry/funding/'+pinnedFunding.id+'/registration-source';
  const wrongInvoice=await f.req('POST','/api/vehicles/'+pinnedVehicle.id+'/invoices',{
   kind:'admin',amount:'450',dueOn:investorToday(),reference:'synthetic-registration-450',
   reason:'Synthetic registration fee',fileId:evidence
  });
  await f.req('POST',link,{invoiceId:wrongInvoice.id,confirm:true},422);
  await f.file(pinnedVehicle.id,'insurance');
  const activate='/api/vehicles/'+pinnedVehicle.id+'/activate-registration';
  const activation=await f.req('POST',activate,{revision:1,confirm:true});
  await f.req('POST',activate,{revision:1,confirm:true},409);
  const issued=(await f.admin.query('select id,amount::text from ab.vehicle_invoices where vehicle_id=$1 and source_key=$2',
   [pinnedVehicle.id,'investor-registration:'+pinnedFunding.id])).rows;
  assert.deepEqual(issued,[{id:activation.registrationFeeInvoiceId,amount:'300.000'}]);
  const pinnedStatement=await f.req('GET',agreementURL);
  assert.equal(pinnedStatement.financings.find((row:any)=>row.id===pinnedFunding.id).plateInvoiceId,issued[0].id);
  for(const path of ['016_marketing','022_contracting_companies'])await f.admin.query(await readFile('supabase/additive/'+path+'.sql','utf8'));
  const scope18={companyId:f.co1,customerId:f.client!},day18=investorToday();
  const account18=(code:string,kind:string,name:string)=>f.req('POST','/api/ledger/accounts',{code,kind,nameAr:name,nameEn:name,companyIds:[f.co1,f.co2],scope:'group',currency:'AED'});
  await account18('1101','asset','ذمم العملاء');
  await account18('4102','income','إيرادات التسجيل');
  const tax18=await account18('2106','liability','ضريبة مستحقات العمل المستبقاة');
  const wa='/api/ledger/work-amount';
  const read18=()=>f.req('GET',wa+'?'+new URLSearchParams(scope18));
  await f.req('POST',wa+'/tax-policy',{definitionId:tax18.id,companyIds:[f.co1,f.co2],revision:0,confirm:true});
  const payer18=await f.req('POST','/api/contracting-companies',{companyId:f.co1,nameAr:'شركة الاختبار للنقل',nameEn:'Test Transport',licenseNumber:'WA018',licenseAuthority:'Synthetic',contacts:[{name:'Test',phone:'+971500000000',primary:true}]});
  const session18=(await f.admin.query("select tenant_id,id user_id from ab.users where role_id='owner' limit 1")).rows[0];
  const {financingPayable}=await import('../src/investor-settlement.js');
  const {ensureInvestorCapitalAccount}=await import('../src/investor-capital-account.js');
  await ensureInvestorCapitalAccount(f.admin,cipher,session18,p.id);
  const held18=await financingPayable(f.admin,cipher,session18,f.co1,p.id,'AED');
  assert.equal((await financingPayable(f.admin,cipher,session18,f.co1,p.id,'AED')).id,held18.id);
  await account18('2110','income','Output VAT Payable');
  await f.req('POST','/api/ledger/accounts/prepare-group',{});
  const chart18=(await f.req('GET','/api/ledger/workbench?companyId='+f.co1)).finance_accounts;
  assert.equal(chart18.find((x:any)=>x.code==='2110').kind,'liability');
  const codes18=chart18.filter((x:any)=>x.investorId===p.id).map((x:any)=>x.code).sort();
  assert.match(codes18[0],/^22[0-9]{2,}$/);
  assert.equal(codes18[1],'23'+codes18[0].slice(2));
  assert.equal(chart18.filter((x:any)=>x.investorId===p.id&&x.name_ar.includes('مستثمر مجموعة تجريبي')).length,2);
  const mapping18=await f.req('POST','/api/ledger/items',{code:'FI-000001',nameAr:'القسط',nameEn:'Instalment',category:'general',companyIds:[f.co1,f.co2],
   invoice:true,receipt:true,payment:false,methods:['manual'],receivableId:f.accounts.ar.id,revenueId:f.accounts.income.id});
  const before18=await read18();
  const loan18=before18.bills.find((b:any)=>b.rankItem===mapping18.id&&b.eligible);
  assert.ok(loan18);
  assert.equal(before18.bills.find((x:any)=>x.id===issued[0].id).eligible,true);
  assert.ok(!before18.bills.find((x:any)=>x.id===wrongInvoice.id).eligible);
  const bill18={...scope18,vehicleId:pinnedVehicle.id,payerId:payer18.id,amount:'10000',issuedOn:day18,retainTax:true,requestId:crypto.randomUUID()};
  const payment18={method:'cash',receivedOn:day18,confirmed:true,amount:'10000'};
  await f.req('POST',wa+'/issue-and-collect',{bill:bill18,payment:{...payment18,amount:'11000'}},409);
  assert.equal((await read18()).cases.length,0);
  const wire18=await f.req('POST','/api/finance/operations',{companyId:f.co1,bankAccountId:banks.get(f.co1),kind:'receipt',
   amount:'10000',currency:'AED',effectiveOn:day18,reason:'Synthetic cleared proceeds',reference:'WIRE-18',
   counterpartId:f.accounts.ar.charts[f.co1],documentVersionId:proof,integrationRefs:{clientReference:f.client,vehicleReference:pinnedVehicle.id}});
  await f.req('POST','/api/finance/operations/'+wire18.id+'/approve',{revision:1,bankConfirmation:'Synthetic confirmation'});
  const bank18=async()=>(await f.admin.query('select sum(debit-credit)::text balance from ab.finance_entries where bank_account_id=$1',[banks.get(f.co1)])).rows[0].balance;
  const bankBefore18=await bank18();
  const collected=await f.req('POST',wa+'/issue-and-collect',{bill:bill18,payment:{...payment18,method:'transfer',operationId:wire18.id}});
  assert.equal(Number(collected.record.taxAmount),476.19);
  const rv18=(await read18()).receipts[0];
  assert.equal(Number(rv18.available),9523.81);
  assert.equal(rv18.reference,'WIRE-18');
  const done18={...scope18,invoiceId:collected.record.invoiceId,receiptId:rv18.id,effectiveOn:day18,expectedBalance:rv18.available,reviewed:true,confirm:true,lines:[{invoiceId:issued[0].id,amount:'300'}]};
  await f.req('POST',wa+'/complete',{...done18,lines:[...done18.lines,{invoiceId:wrongInvoice.id,amount:'1'}]},409);
  assert.equal((await f.admin.query('select 1 from ab.finance_invoice_links where invoice_id=$1',[issued[0].id])).rowCount,0);
  await f.req('POST',wa+'/complete',done18);
  await f.req('POST',wa+'/complete',done18,409);
  const after18=await read18();
  assert.equal(Number(after18.receipts[0].unpaid),9223.81);
  assert.equal(Number(after18.receipts[0].available),0);
  assert.equal(after18.settlements.length,1);
  assert.equal(after18.bills.find((x:any)=>x.id===issued[0].id).status,'Paid');
  assert.equal((await f.admin.query("select 1 from ab.finance_journals where source_key=$1",['invoice:'+issued[0].id])).rowCount,1);
  assert.equal((await f.req('GET',agreementURL)).financings.find((row:any)=>row.id===pinnedFunding.id).plateInvoiceId,issued[0].id);


  assert.equal(await bank18(),bankBefore18);
  const share18=async()=>Number((await f.req('GET',agreementURL)).financings.find((row:any)=>row.id===pinnedFunding.id).feeShare);
  assert.equal(await share18(),60);
  // Equal invoices are distinct only with a fresh operation identity.
  const another18={...bill18,requestId:crypto.randomUUID()};
  const second18=await f.req('POST',wa+'/issue-and-collect',{bill:another18,payment:payment18});
  await f.req('POST',wa+'/issue-and-collect',{bill:another18,payment:payment18},409);
  const instalment18={...done18,invoiceId:second18.record.invoiceId,receiptId:second18.rv.receipts[0].id,lines:[{invoiceId:loan18.id,amount:'100'}]};
  await f.req('POST',wa+'/settlement',Object.fromEntries(Object.entries(instalment18).filter(([k])=>k!=='reviewed')));
  const partial18=(await read18()).bills.find((b:any)=>b.id===loan18.id);
  assert.equal(partial18.itemId,mapping18.id);
  assert.equal(partial18.status,'Partial');
  assert.equal(await share18(),60);

  // Spend the remaining cash with an empty note and repeat both confirmations.
  const blank=await f.req('POST',create,proposal);
  const blankRoute='/api/vehicle-requests/'+blank.id;
  await f.req('POST',blankRoute+'/funding-decision',{decision:'approve',revision:1});
  const blankBody={...cashBody,evidence:''};
  const blankDelivery=await f.req('POST',blankRoute+'/investor-deposited-cash',blankBody);
  await f.req('POST',blankRoute+'/investor-deposited-cash',blankBody,409);
  assert.equal((await f.admin.query("select id from ab.finance_journals where source_key=$1 and status='Posted'",['vehicle-cash-draft:'+blank.id])).rowCount,1);
  await f.login(receiver.username,receiver.password);
  const notification=(await f.req('GET','/api/notifications')).rows.find((n:any)=>n.entityId===blank.id&&n.action==='vehicle:funds_assignment');
  assert.ok(notification);
  const details=await f.req('GET','/api/vehicle-requests/'+notification.entityId);
  assert.equal(details.funds.length,1);
  assert.equal(details.funds[0].note,undefined);
  const confirmPath='/api/vehicle-funds/'+blankDelivery.id+'/receive';
  await f.req('POST',confirmPath,confirmation);
  await f.req('POST',confirmPath,confirmation,403);
  await verifyAudit(blank.id,blankDelivery.id);
  await f.login();

  // Both company and group agreements qualify. Supplying an ID cannot override ambiguity.
  const other=await f.req('POST','/api/investor-registry/agreements',{
   ...input,openingBalance:undefined,pledged:'100000',companyId:f.co1,documentVersionId:await f.proof()
  });
  await f.req('POST','/api/investor-registry/versions/'+other.id+'/approve',{confirm:true});
  assert.deepEqual(await f.req('GET',lookup),{agreement:null,ambiguous:true});
  assert.equal((await f.req('POST',create,{...proposal,investorAgreementId:result.agreementId},422)).error,'investorAgreementRequired');


 }finally{
  if(originalEnvironment===undefined)delete process.env.APP_ENV;else process.env.APP_ENV=originalEnvironment;
  if(originalEndpoint===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=originalEndpoint;
  await f.close();
 }
});
