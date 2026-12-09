import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {security} from '../src/core.js';
import {personnelFixture} from './personnel-fixture.js';import {customerFinancingTerms,customerFinancingSchedule}from'../src/customer-financing-terms.js';
test('New proposal first installment balances fixed obligation; independent down payment, rounding and historical terms remain intact',()=>{const p={workflowVersion:3,financeType:'group',installmentPolicy:'first_balance',expectedFunding:'20000',totalObligation:'20000',months:15,expectedMonthly:'1200',downPayment:'0'};assert.equal(customerFinancingTerms(p).firstInstallment,'3200.000');const rows=customerFinancingSchedule(p,'2027-01-01');assert.equal(rows.length,15);assert.equal(rows[0].amount,'3200.000');assert(rows.slice(1).every((r:any)=>r.amount==='1200.000'));assert.equal(rows.reduce((n:number,r:any)=>n+Number(r.amount),0),20000);assert.equal(customerFinancingTerms({...p,downPayment:'2000',totalObligation:'22000'}).firstInstallment,'3200.000');assert.equal(customerFinancingTerms({...p,expectedMonthly:'1333.33'}).firstInstallment,'1333.380');assert.throws(()=>customerFinancingTerms({...p,expectedMonthly:'1500'}));assert.throws(()=>customerFinancingTerms({...p,firstInstallment:'1200'}));assert.equal(customerFinancingTerms({...p,months:1,expectedMonthly:'20000'}).firstInstallment,'20000.000');assert.equal(customerFinancingTerms({...p,installmentPolicy:undefined,expectedMonthly:'1333.33'}).lastInstallment,'1333.380');});
test('Owned incomplete drafts convert atomically once to native service requests and every submitted type requires owner approval',async()=>{const f=await personnelFixture();try{const root='/api/customers/'+f.client,drafts=root+'/request-drafts',native=root+'/requests',roles=(await f.admin.query('select * from ab.role_permissions order by role_id,permission_id')).rows;
 const id=randomUUID(),empty={draftId:id,type:'general',fields:{subject:''},revision:0};const saved=await f.req('POST',drafts,empty);assert.equal(saved.revision,1);assert.equal((await f.req('POST',drafts,empty)).revision,1);assert.equal((await f.req('GET',native)).total,0);assert.equal((await f.admin.query('select count(*)::int n from ab.vehicle_invoices')).rows[0].n,0);assert((await f.req('GET','/api/my-work?bucket=all')).rows.some((r:any)=>r.sourceType==='service_request_draft'&&r.sourceId===id));await f.req('POST',drafts+'/'+id+'/submit',{revision:1},422);assert.equal((await f.req('GET',drafts)).rows.length,1);
 const updated=await f.req('POST',drafts,{...empty,revision:1,fields:{subject:'Synthetic free service',description:'No financial movement',expectedAmount:'0',requiresApproval:false}});const submitKey=randomUUID(),results=await Promise.all([f.req('POST',drafts+'/'+id+'/submit',{revision:updated.revision},200,submitKey),f.req('POST',drafts+'/'+id+'/submit',{revision:updated.revision},200,submitKey)]);assert.deepEqual(results[0],results[1]);const result=results[0];assert.match(result.number,/REQ-/);assert.deepEqual(await f.req('POST',drafts+'/'+id+'/submit',{revision:updated.revision}),result);assert.equal((await f.req('GET',drafts)).rows.length,0);let r=await f.req('GET',native+'/'+result.id);assert.equal(r.requiresApproval,true);assert.equal(r.state,'Submitted');assert.equal(r.approvalState,'Pending');assert((await f.req('GET','/api/my-work?bucket=decisions')).rows.some((r:any)=>r.sourceId===result.id));assert(!(await f.req('GET','/api/my-work?bucket=all')).rows.some((r:any)=>r.sourceType==='service_request_draft'&&r.sourceId===id));
 await f.req('POST',native+'/'+result.id+'/approval',{decision:'Returned',comment:'Correct the subject',revision:r.history.length});r=await f.req('GET',native+'/'+result.id);assert.equal(r.state,'Waiting');await f.req('POST',native+'/'+result.id+'/revise',{subject:'Corrected synthetic subject',description:'Corrected in original record',notes:'',expectedAmount:'0',transactionType:null,reason:'Requested correction completed',revision:r.history.length});r=await f.req('GET',native+'/'+result.id);assert.equal(r.subject,'Corrected synthetic subject');await f.req('POST',native+'/'+result.id+'/status',{state:'Submitted',comment:'Resubmit same request',revision:r.history.filter((a:any)=>a.action==='status').length});r=await f.req('GET',native+'/'+result.id);await f.req('POST',native+'/'+result.id+'/approval',{decision:'Approved',revision:r.history.length});r=await f.req('GET',native+'/'+result.id);assert.equal(r.state,'InProgress');assert.equal(r.approvalState,'Approved');await f.req('POST',native+'/'+result.id+'/approval',{decision:'Approved',revision:r.history.length},409);assert.equal((await f.req('GET',native)).total,1);
 for(const type of ['residence','general']){const key=randomUUID(),d=await f.req('POST',drafts,{draftId:key,type,revision:0,fields:{subject:'Synthetic '+type,transactionType:type==='residence'?'amendment':null,expectedAmount:'100',requiresApproval:false}}),final=await f.req('POST',drafts+'/'+key+'/submit',{revision:d.revision});const record=await f.req('GET',native+'/'+final.id);assert.equal(record.state,'Submitted');assert.equal(record.requiresApproval,true);assert((await f.req('GET','/api/approval-center')).rows.some((a:any)=>a.sourceId===final.id&&a.pending));}
 assert.equal((await f.admin.query('select count(*)::int n from ab.vehicle_invoices')).rows[0].n,0);assert.deepEqual((await f.admin.query('select * from ab.role_permissions order by role_id,permission_id')).rows,roles);
 }finally{await f.close();}});
test('Direct bank settlement keeps independent schedules and reaches registration without a fabricated employee payment',async()=>{const f=await personnelFixture();try{const root='/api/vehicle-requests/',body={companyId:f.co1,vehicleType:'Truck',financeType:'bank',approximateValue:'36000',expectedFunding:'36000',months:48,expectedMonthly:'950',totalObligation:'45600',registrationMonthlyFee:'0',currency:'AED'},created=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',body),path=root+created.id;await f.req('POST',path+'/register',{},409);await f.req('POST',path+'/funding-decision',{decision:'approve',revision:1});const proof=await f.proof(),arrangement={revision:2,bankExecution:'bank_direct',bankSettlementConfirmed:true,bankSettlementReference:'Synthetic bank paid supplier directly',bankName:'Synthetic lender',bankContractNumber:'TEST-DIRECT',bankPrincipal:'36000',bankTotal:'39600',bankMonthly:'1100',bankMonths:36,bankStartOn:'2027-01-01',bankFundingOn:f.date,bankFees:'0',documentVersionId:proof,confirm:true};await f.req('POST',path+'/bank-arrangement',{...arrangement,bankSettlementConfirmed:false},422);const postingsBefore=(await f.admin.query('select count(*)::int n from ab.finance_operations')).rows[0].n;await f.req('POST',path+'/bank-arrangement',arrangement);const r=await f.req('GET',path);assert.equal(r.stage,'registration');assert.equal(r.bankSchedule.length,36);assert.equal(r.months,48);assert.equal((await f.req('GET','/api/my-work?bucket=all')).rows.filter((t:any)=>t.sourceId===created.id&&t.type==='vehicle_delivery').length,0);await f.req('POST',path+'/disburse',{receiverId:f.org.user,method:'cash',date:f.date,source:'Must not create cash',evidence:'Synthetic denied handover'},409);const emirate=(await f.admin.query('select id from ab.emirates order by id limit 1')).rows[0].id,v=await f.register(created.id,{emirate,insuranceExpiresOn:'2027-01-01'});await f.file(v.id,'ownership');await f.file(v.id,'insurance');await f.req('POST','/api/vehicles/'+v.id+'/activate-registration',{revision:1,confirm:true});await f.req('POST','/api/vehicles/'+v.id+'/contracts',{principal:'36000',total:'45600',months:48,startOn:'2027-01-01',serviceMonthly:'0',legalBasis:'Synthetic separately approved customer terms'});const invoices=(await f.read(v.id)).invoices.filter((i:any)=>i.kind==='finance');assert.equal(invoices.length,48);assert.equal(invoices.reduce((n:number,i:any)=>n+Number(i.amount),0),45600);assert.equal((await f.admin.query('select count(*)::int n from ab.vehicle_funds where request_id=$1',[created.id])).rows[0].n,0);assert.equal((await f.admin.query('select count(*)::int n from ab.finance_operations')).rows[0].n,postingsBefore);assert.equal((await f.req('GET',path+'/bank-contract')).principalRepaid,'0.000');}finally{await f.close();}});
test('Cash funding links one posted journal, names the active employee and transfers registration only after exact receipt',async()=>{const f=await personnelFixture();try{const receiver=await f.employee(),staff=await f.req('POST','/api/personnel/employees',{companyId:f.co1,nameAr:'مستلم نقدي تجريبي',nameEn:'Synthetic cash recipient',jobTitle:'Operations',hiredOn:'2024-01-01'});await f.grant(receiver.id,'receive_funds');const created=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{companyId:f.co1,vehicleType:'Truck',financeType:'group',approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'}),path='/api/vehicle-requests/'+created.id;assert.equal((await f.req('GET',path)).registrationMonthlyFee,'300');await f.req('POST',path+'/funding-decision',{decision:'approve',revision:1});
 const unlinked=await f.req('GET',path+'/disbursement-options');
 assert.deepEqual(unlinked.receivers,[]);
 assert(unlinked.receiverBlockers.includes('unlinkedEmployee'));
 const employee=await f.req('GET','/api/personnel/employees/'+staff.id);
 await f.req('POST','/api/personnel/employees/'+staff.id+'/login-link',{userId:receiver.id,revision:employee.revision,confirm:true});
 const missingRights=await f.req('GET',path+'/disbursement-options');
 assert.deepEqual(missingRights.receivers,[]);
 assert(missingRights.receiverBlockers.includes('viewPermission'));
 assert(missingRights.receiverBlockers.includes('createPermission'));
 for(const action of ['view','create'])await f.grant(receiver.id,action);
 const fund=(await f.req('POST','/api/ledger/funds',{companyId:f.co1,name:'Synthetic cash only',kind:'cash',holderId:f.org.user,chartId:f.accounts.cash.charts[f.co1],currency:'AED',ceiling:'30000',threshold:'100',openingBalance:'20000',openingEquityId:f.accounts.equity.charts[f.co1],effectiveOn:'2026-01-05'})).id,j=await f.req('POST','/api/ledger/journals',{companyId:f.co1,currency:'AED',effectiveOn:'2026-01-05',reason:'Synthetic posted principal',lines:[{chartId:f.accounts.ar.charts[f.co1],debit:'10000',credit:'0'},{chartId:f.accounts.cash.charts[f.co1],debit:'0',credit:'10000'}]});await f.req('POST','/api/ledger/journals/'+j.id+'/post',{});const proof=await f.proof(),options=await f.req('GET',path+'/disbursement-options');assert.deepEqual(options.receiverBlockers,[]);assert.equal(options.receivers.find((u:any)=>u.id===receiver.id).nameEn,'Synthetic cash recipient');assert(!options.receivers.some((u:any)=>u.name===u.id));const before=(await f.admin.query('select count(*)::int n from ab.finance_journals')).rows[0].n,body={receiverId:receiver.id,method:'cash',source:'Approved source derived by server',date:'2026-01-05',evidence:'Synthetic cash physically handed over',cashJournalId:j.id,cashFundId:fund,cashConfirmed:true,documentVersionId:proof};await f.req('POST',path+'/disburse',{...body,cashConfirmed:false},422);const delivery=await f.req('POST',path+'/disburse',body);const handover=(await f.req('GET',path)).funds[0];assert.equal(handover.receiverNameEn,'Synthetic cash recipient');assert.equal(handover.handoverDate,'2026-01-05');assert.match(handover.reference,/^JRN-\d+$/);assert.equal(handover.payload_cipher,undefined);const observer=await f.employee();await f.grant(observer.id,'view');await f.login(observer.username,observer.password);const restricted=(await f.req('GET',path)).funds[0];assert.equal(restricted.reference,undefined);assert.equal(restricted.receiverNameEn,undefined);assert.equal(restricted.payload_cipher,undefined);await f.login();await f.req('POST',path+'/disburse',body,409);await f.req('POST',path+'/register',{},409);assert.equal((await f.admin.query('select count(*)::int n from ab.finance_journals')).rows[0].n,before);await f.login(receiver.username,receiver.password);await f.req('POST','/api/vehicle-funds/'+delivery.id+'/receive',{confirm:true,receivedAmount:'9999'},422);await f.req('POST','/api/vehicle-funds/'+delivery.id+'/receive',{confirm:true,receivedAmount:'10000'});const registration=(await f.admin.query("select employee_id from ab.tasks where source_id=$1 and source_type='vehicle_registration'",[created.id])).rows;assert.equal(registration.length,1);assert.equal(registration[0].employee_id,staff.id);assert.equal((await f.req('GET',path)).stage,'registration');}finally{await f.close();}});

test('Explicit submission of an old optional request adopts owner review without rewriting its immutable creation or financial history',async()=>{const f=await personnelFixture();try{const id=randomUUID(),cipher=security(f.secret.key),definition={type:'general',companyId:f.co1,subject:'Synthetic historical optional service',requiresApproval:false,expectedAmount:'0',currency:'AED',number:'REQ-LEGACY',customerId:f.client};await f.admin.query("insert into ab.customer_events(id,tenant_id,customer_id,company_id,actor_id,kind,payload_cipher,source_key)values($1,$2,$3,$4,$5,'service_request_created',$6,$7)",[id,f.org.tenant,f.client,f.co1,f.org.user,cipher.seal({before:null,after:{...definition,definition}}),'synthetic-legacy:'+id]);const original=(await f.admin.query('select payload_cipher from ab.customer_events where id=$1',[id])).rows[0].payload_cipher,path='/api/customers/'+f.client+'/requests/'+id;assert.equal((await f.req('GET',path)).requiresApproval,false);await f.req('POST',path+'/status',{state:'Submitted',comment:'Explicit new submission, not a bulk migration',revision:0});const read=await f.req('GET',path);assert.equal(read.requiresApproval,true);assert.equal(read.approvalState,'Pending');assert.equal((await f.req('GET','/api/customers/'+f.client+'/requests')).rows.find((r:any)=>r.id===id).approvalState,'Pending');assert((await f.req('GET','/api/approval-center')).rows.some((r:any)=>r.sourceId===id&&r.pending));assert.equal((await f.admin.query('select payload_cipher from ab.customer_events where id=$1',[id])).rows[0].payload_cipher,original);assert.equal((await f.admin.query('select count(*)::int n from ab.vehicle_invoices')).rows[0].n,0);}finally{await f.close();}});

test('Final vehicle approval is Owner-only for retained pending proposals without rewriting old terms or grants',async()=>{const f=await personnelFixture();try{const r=await f.request({workflowVersion:2,expectedFunding:'100',months:3,expectedMonthly:'35',approximateValue:'1000'}),path='/api/vehicle-requests/'+r.id,original=(await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[r.id])).rows[0].payload_cipher,reviewer=await f.employee();for(const right of ['view','funding_approve'])await f.grant(reviewer.id,right);const grants=(await f.admin.query('select * from ab.permission_grants where user_id=$1 order by id',[reviewer.id])).rows;await f.login(reviewer.username,reviewer.password);assert(!(await f.req('GET','/api/my-work?bucket=decisions')).rows.some((row:any)=>row.sourceId===r.id));const denied=await f.req('POST',path+'/funding-decision',{decision:'approve',revision:1},403);assert.equal(denied.error,'ownerOnly');await f.login();assert((await f.req('GET','/api/my-work?bucket=decisions')).rows.some((row:any)=>row.sourceId===r.id));await f.req('POST',path+'/funding-decision',{decision:'approve',revision:1});assert.equal((await f.req('GET',path)).fundingState,'Approved');assert.equal((await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[r.id])).rows[0].payload_cipher,original);assert.deepEqual((await f.admin.query('select * from ab.permission_grants where user_id=$1 order by id',[reviewer.id])).rows,grants);assert.equal((await f.admin.query('select count(*)::int n from ab.vehicle_funds')).rows[0].n,0);}finally{await f.close();}});

test('vehicle draft with 24 equal installments stays editable after a field error and submits once',async()=>{
 const f=await personnelFixture();
 try{
  const root='/api/customers/'+f.client+'/request-drafts',draftId=randomUUID();
  const fields={companyId:f.co1,vehicleType:'Bus',make:'Toyota',model:'Hiace',year:'2022',approximateValue:'36000',
   expectedFunding:'36000',financeType:'group',currency:'AED',months:24,expectedMonthly:'1500.000',
   downPayment:'0',totalObligation:'36000.000',firstInstallment:'1500.000',installmentTotal:'36000.000',
   registrationMonthlyFee:'300',reviewSchemaVersion:1,workflowVersion:3,serviceCycleVersion:1,installmentPolicy:'first_balance'};
  const first=await f.req('POST',root,{draftId,type:'vehicle',revision:0,fields:{...fields,year:'22'}});
  const rejected=await f.req('POST',root+'/'+draftId+'/submit',{revision:first.revision},422);
  assert.deepEqual(rejected.fieldErrors,{year:'invalid'});
  assert.equal((await f.req('GET',root)).rows[0].id,draftId);
  const draft=(await f.req('GET','/api/my-work?bucket=all')).rows.find((row:any)=>row.sourceId===draftId);
  assert.equal(draft.requestType,'vehicle');
  assert.equal(draft.requestSubtype,'group');
  const corrected=await f.req('POST',root,{draftId,type:'vehicle',revision:first.revision,fields});
  const submitted=await f.req('POST',root+'/'+draftId+'/submit',{revision:corrected.revision});
  assert.deepEqual(await f.req('POST',root+'/'+draftId+'/submit',{revision:corrected.revision}),submitted);
  assert.equal((await f.req('GET','/api/vehicle-requests/'+submitted.id)).approvalState,'Pending');
  const approval=(await f.req('GET','/api/my-work?bucket=all')).rows.find((row:any)=>row.sourceId===submitted.id);
  assert.equal(approval.requestType,'vehicle');
  assert.equal(approval.requestSubtype,'group');
 }finally{await f.close();}
});

for(const central of [false,true])test((central?'Central group':'Company')+' cash disbursement waits for accounting before assigning receipt', async () => {
 const f=await personnelFixture();
 try {
  const receiver=await f.employee();
  const staff=await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:receiver.id,nameAr:'موظف استلام',nameEn:'Draft cash recipient',jobTitle:'Operations',hiredOn:'2024-01-01'});
  for(const action of ['view','receive_funds','create'])await f.grant(receiver.id,action);
  const created=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{companyId:f.co1,vehicleType:'Truck',financeType:'group',approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'});
  const request='/api/vehicle-requests/'+created.id;
  await f.req('POST',request+'/funding-decision',{decision:'approve',revision:1});
  const date='2026-01-05';
  const fundCompany=central?f.co2:f.co1;
  const fund=await f.req('POST','/api/ledger/funds',{companyId:fundCompany,name:'Cash for draft',kind:'cash',holderId:f.org.user,chartId:f.accounts.cash.charts[fundCompany],currency:'AED',ceiling:'30000',threshold:'100',openingBalance:central?'0':'20000',...(!central?{openingEquityId:f.accounts.equity.charts[fundCompany]}:{}),effectiveOn:date});
  let depositPosting='';
  if(central){
   await f.req('POST','/api/ledger/funds/central',{companyId:fundCompany,fundId:fund.id});
   const documentVersionId=await f.proof(fundCompany);
   const deposit=await f.req('POST','/api/ledger/funds/central/deposit',{fundId:fund.id,sourceId:f.accounts.equity.charts[fundCompany],amount:'12000',effectiveOn:date,reason:'Synthetic group cash deposit',documentVersionId});
   assert.equal((await f.admin.query('select status from ab.finance_journals where id=$1',[deposit.id])).rows[0].status,'Draft');
   depositPosting='/api/ledger/journals/'+deposit.id+'/post';
  }
  const proof=await f.proof();
  const options=await f.req('GET',request+'/disbursement-options');
  assert(options.cashFunds.some((row:any)=>row.id===fund.id));
  const proposal={receiverId:receiver.id,cashFundId:fund.id,date,documentVersionId:proof,evidence:'Synthetic cash handover'};
  const draft=await f.req('POST',request+'/cash-disbursement-draft',proposal);
  const posting='/api/ledger/journals/'+draft.id+'/post';
  await f.req('POST',request+'/cash-disbursement-draft',proposal,409);
  assert.equal((await f.req('GET',request+'/disbursement-options')).cashDraft.id,draft.id);
  const receiptTasks=()=>f.admin.query("select employee_id from ab.tasks where source_id=$1 and source_type='vehicle_receipt'",[created.id]);
  assert.equal((await receiptTasks()).rowCount,0);
  const accountant=await f.employee();
  for(const action of ['ledger_journal_approve','bank_view_documents']){
   await f.req('POST','/api/users/'+accountant.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
  }
  await f.login(receiver.username,receiver.password);
  await f.req('POST',posting,{confirmCashHandover:true,documentVersionId:proof},403);
  await f.login(accountant.username,accountant.password);
  await f.req('POST',posting,{},422);
  if(central){
   await f.req('POST',posting,{confirmCashHandover:true,documentVersionId:proof},403);
   await f.login();
   await f.req('POST','/api/users/'+accountant.id+'/grants',{action:'ledger_journal_approve',scope:{type:'company',id:fundCompany},delegable:false});
   await f.login(accountant.username,accountant.password);
   await f.req('POST',posting,{confirmCashHandover:true,documentVersionId:proof},422);
   await f.login();
   await f.req('POST',depositPosting,{});
   await f.login(accountant.username,accountant.password);
  }
  assert.equal((await receiptTasks()).rowCount,0);
  await f.admin.query("update ab.document_versions set scan_status='pending' where id=$1",[proof]);
  await f.req('POST',posting,{confirmCashHandover:true,documentVersionId:proof},423);
  assert.equal((await f.admin.query('select status from ab.finance_journals where id=$1',[draft.id])).rows[0].status,'Draft');
  assert.equal((await receiptTasks()).rowCount,0);
  await f.login();
  const replacement=await f.proof();
  await f.req('PATCH',request+'/cash-disbursement-draft/proof',{documentVersionId:replacement});
  await f.login(accountant.username,accountant.password);
  await f.req('POST',posting,{confirmCashHandover:true,documentVersionId:proof},409);
  await f.req('POST',posting,{confirmCashHandover:true,documentVersionId:replacement});
  if(central){
   const entries=(await f.admin.query(`select j.company_id,e.chart_id,e.debit::text,e.credit::text from ab.finance_journals j
    join ab.finance_entries e on e.journal_id=j.id where j.status='Posted' and j.source_key in ($1,$2)`,
    ['vehicle-cash-draft:'+created.id,'vehicle-cash-draft:'+created.id+':central'])).rows;
   assert.deepEqual(entries.map((row:any)=>[row.company_id,row.chart_id,Number(row.debit)-Number(row.credit)]).sort(),[
    [f.co1,f.accounts.custody.charts[f.co1],10000],[f.co1,f.accounts.dueto.charts[f.co1],-10000],
    [fundCompany,f.accounts.duefrom.charts[fundCompany],10000],[fundCompany,f.accounts.cash.charts[fundCompany],-10000]
   ].sort());
   const cash=(await f.admin.query(`select sum(e.debit-e.credit)::text balance from ab.finance_entries e
    join ab.finance_journals j on j.id=e.journal_id where e.chart_id=$1 and j.status='Posted'`,[f.accounts.cash.charts[fundCompany]])).rows[0].balance;
   assert.equal(Number(cash),2000);
  }
  assert.equal((await receiptTasks()).rows[0].employee_id,staff.id);
  await f.req('POST',posting,{confirmCashHandover:true,documentVersionId:proof},409);
  const posted=(await f.admin.query('select status,approved_by from ab.finance_journals where id=$1',[draft.id])).rows[0];
  assert.deepEqual(posted,{status:'Posted',approved_by:accountant.id});
  await f.login();
  const results=await f.req('GET',request);
  assert.equal(results.funds[0].receiverId,receiver.id);
  assert.equal(results.funds[0].state,'AwaitingReceipt');
  assert.equal((await receiptTasks()).rowCount,1);
  await f.login(receiver.username,receiver.password);
  await f.req('POST','/api/vehicle-funds/'+results.funds[0].id+'/receive',{confirm:true,receivedAmount:'10000'});
  assert.equal((await f.admin.query("select state from ab.vehicle_funds where id=$1",[results.funds[0].id])).rows[0].state,'Held');

 } finally {await f.close();}
});
