import test from 'node:test';
import {security} from '../src/core.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {personnelFixture} from './personnel-fixture.js';
import {investorToday} from '../src/investor-registry.js';

for(const mode of [...(process.env.AB_CUSTODY_BROWSER==='1'?['cycle-browser','cycle-browser-personal','cycle-browser-billing']:[]),'cycle','cycle-cross','cash','bank'])test((mode.startsWith('cycle')?'Investor custody and cheque settlement '+mode:mode==='cash'?'AED 100000 investor receipts above internal ceiling with rollback and retry':'Bank deposits')+' — Investor balances separate group cash, reservations and posted intercompany funding',async()=>{
 const browser=mode.startsWith('cycle-browser');
 const cash=mode!=='bank';
 const f=await personnelFixture();
 try{
  for(const file of ['017_investors.sql','026_investor_registry_versions.sql','027_investor_electronic_access.sql'])
   await f.admin.query(await readFile('supabase/additive/'+file,'utf8'));
  for(const name of ['group-investor-agreements','investor-agreement-draft-before-scan','staging-investor-manual-approval','investor-draft-attachment','vehicle-investor-version-pin'])
   await f.admin.query(await readFile('docs/proposals/'+name+'.review-only.sql','utf8'));
  if(cash)await f.admin.query(await readFile('docs/proposals/investor-cash-receipts.review-only.sql','utf8'));
  if(cash)await f.admin.query(await readFile('docs/proposals/investor-cash-refunds.review-only.sql','utf8'));
  const ledger='/api/ledger/',view=ledger+'funding-balances',snapshot=()=>f.req('GET',view);
  const bank=await f.bank(),date=f.date;
  const agreements=new Map<string,string>();
  async function seed(n:number,amount:string){
   const person=await f.req('POST','/api/investor-registry/profiles',{
    nameAr:n===2?'ثاني':'مستثمر تجريبي '+n,nameEn:'Synthetic investor '+n,type:'individual',identityNumber:'BAL-'+n,
    identityAuthority:'UAE',nationality:'AE',phone:'+97150000000'+n,address:'Synthetic',
    ...(mode.startsWith('cycle')&&n===2?{bankName:'Synthetic Bank',accountHolder:'Synthetic investor',accountNumber:'SYN-123456',iban:'AE070331234567890123456'}:{})
   });
   if(mode.startsWith('cycle')&&n===2)await f.req('POST','/api/investor-registry/profiles/'+person.id+'/bank-approve',{revision:1,confirm:true});
   const doc=await f.req('POST','/api/documents',{userId:f.org.user,category:'contract',title:'Test agreement '+n,
    description:'Synthetic',date:investorToday(),name:'contract.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 test '+n).toString('base64')});
   const agreement=await f.req('POST','/api/investor-registry/agreements',{investorId:person.id,mode:'prefunded',
    currency:'AED',openingBalance:'0',effectiveOn:investorToday(),registrationBaseFee:'300',registrationShareAmount:'0',documentVersionId:doc.versionId});
   await f.req('POST','/api/investor-registry/versions/'+agreement.id+'/approve',{confirm:true});
   if(!cash)await f.req('POST','/api/finance/operations',{companyId:f.co1,bankAccountId:bank.id,kind:'receipt',
    amount,currency:'AED',effectiveOn:date,reason:'Synthetic deposit',reference:crypto.randomUUID(),documentVersionId:await f.proof(),
    integrationRefs:{investorAgreementId:agreement.agreementId,investorDeposit:'automatic'},confirmInvestorDeposit:true});
   agreements.set(person.id,agreement.agreementId);
   return person.id;
  }
  const first=await seed(1,'50000'),second=await seed(2,'3000');
  async function staff(companyId:string,collection=false){
   const username='staff_'+crypto.randomUUID().slice(0,8),password='Synthetic-Staff@2026';
   const {id}=await f.req('POST','/api/users',{nameAr:'موظف تجريبي',nameEn:'Synthetic employee',username,
    email:username+'@example.test',phone:'',status:'Active',jobTitle:'Operations',hireDate:'2025-01-01',
    managerId:f.org.user,companyIds:[companyId],departmentIds:[],password,baseRole:'employee'});
   await f.req('POST','/api/personnel/employees',{companyId,userId:id,nameAr:collection?'موظف التحصيل':browser?'عبدالسلام':'موظف استلام',nameEn:collection?'Collector':browser?'Abdulsalam':'Synthetic recipient',jobTitle:'Operations',hiredOn:'2025-01-01'});
   for(const action of ['view','receive_funds','create'])await f.req('POST','/api/users/'+id+'/grants',
    {action:'vehicle_'+action,scope:{type:'company',id:companyId},delegable:false});
   return {id,username,password};
  }
  if(browser){
   await f.admin.query("update ab.companies set data=data||jsonb_build_object('arabicName','بولحية للنقل','englishName','Boulahia Transport') where id=$1",[f.co1]);
   await f.admin.query("update ab.customers set file_number=5 where id=$1",[f.client]);
   await f.admin.query("insert into ab.vehicle_numbers select tenant_id,'request',7 from ab.customers where id=$1 on conflict(tenant_id,kind) do update set next_number=7",[f.client]);
  }
  const a=await staff(f.co1),b=await staff(f.co2);
  const fund=async(companyId:string,openingBalance:string)=>f.req('POST',ledger+'funds',{companyId,name:'Synthetic cash',kind:'cash',
   holderId:f.org.user,chartId:f.accounts.cash.charts[companyId],currency:'AED',ceiling:'60000',threshold:'100',
   openingBalance,openingEquityId:f.accounts.equity.charts[companyId],effectiveOn:date});
  const cross=mode==='cycle-cross',fundOwner=cross?f.co2:f.co1;
  const central=await fund(fundOwner,cash?'0':'20000'),local=await fund(cross?f.co1:f.co2,'0');
  if(cash){
   const missing=await f.req('GET',ledger+'investors/'+first+'/cash-receipts');
   assert.equal(missing.groupConfigured,false);
   assert.deepEqual(missing.funds,[]);
  }
  await f.req('POST',ledger+'funds/central',{companyId:fundOwner,fundId:central.id});
  const pathFor=(id:string)=>ledger+'investors/'+id+'/cash-receipts';
  if(mode.startsWith('cycle')){
   await f.admin.query(await readFile('docs/proposals/investor-principal-settlement.review-only.sql','utf8'));
   await f.req('POST',pathFor(first),{date:investorToday(),actionId:crypto.randomUUID(),amount:'3000',confirm:true});
  }
  if(mode.startsWith('cycle')){

   const at=investorToday(),viewSecond=()=>f.req('GET',pathFor(second));
   const receipt={actionId:crypto.randomUUID(),amount:'100000',date:at,confirm:true};
   const result=await f.req('POST',pathFor(second),receipt);
   assert.deepEqual(await f.req('POST',pathFor(second),receipt),result);
   const check=async(cash:number,custody:number,liability:number,total=100000)=>{
    const {statement,funds}=await viewSecond(),p=statement.principal[0];
    assert.deepEqual([+funds[0].posted,+p.custody,+(p.companies[0]?.amount||0),+p.remaining],[cash,custody,liability,total]);
    const balances=(await f.admin.query(`select ch.kind,ch.code,sum(e.credit-e.debit)::text value
      from ab.finance_entries e join ab.finance_chart ch on ch.id=e.chart_id
      left join ab.finance_operations o on o.id=e.operation_id left join ab.finance_journals j on j.id=e.journal_id
      where (o.status='Approved' or j.status='Posted') and (ch.kind='income' or ch.code like 'IF-%' or ch.id=any($1::uuid[])) group by ch.kind,ch.code`,[[f.accounts.dueto.charts[f.co1],f.accounts.duefrom.charts[f.co2]]])).rows;
    assert.equal(+(balances.find((x:any)=>x.kind==='liability')?.value||0),liability);
    if(cross)assert.equal(+(balances.find((x:any)=>x.kind==='asset')?.value||0),0);
    assert.equal(balances.filter((x:any)=>x.kind==='income').length,0);
    assert.equal(+(await f.req('GET',pathFor(first))).statement.principal[0].remaining,3000);
   };
   await check(103000,100000,0);
   assert.equal((await f.admin.query("select id from ab.finance_journals where source_key like 'investor-cash-%'")).rowCount,0);
   assert.equal((await viewSecond()).statement.rows[0].journal,undefined);
   const disbursementAmount=browser?'10000':'20000';
   const {id}=await f.req('POST','/api/customers/'+f.client+'/vehicle-requests',{companyId:f.co1,vehicleType:'Truck',
    financeType:'investor',investorId:second,approximateValue:disbursementAmount,expectedFunding:disbursementAmount,months:browser?10:3,expectedMonthly:browser?'1000':'6666.67',currency:'AED'});
   const path='/api/vehicle-requests/'+id,pay=path+'/investor-deposited-cash';
   await f.req('POST',path+'/funding-decision',{decision:'approve',revision:1});
   const delivery={date:at,receiverId:a.id,cashFundId:central.id,evidence:'Synthetic delivery'},k=crypto.randomUUID();
   const paid=await f.req('POST',pay,delivery,200,k);
   assert.deepEqual(await f.req('POST',pay,delivery,200,k),paid);
   await check(103000-Number(disbursementAmount),100000-Number(disbursementAmount),Number(disbursementAmount));
   const custody=async(company=f.co1)=>(await f.req('GET',ledger+'workbench?companyId='+company)).vehicleFundingCustody;
   assert.deepEqual(await custody(),[]);
   await f.login(a.username,a.password);
   await f.req('POST','/api/vehicle-funds/'+paid.id+'/receive',{confirm:true,receivedAmount:disbursementAmount});
   await f.login();
   const held=await custody();
   assert.equal(held.length,1);
   assert.equal(held[0].id,paid.id);
   assert.equal(held[0].reference,'PAY-'+paid.id);
   assert.equal(+held[0].amount,Number(disbursementAmount));
   assert.deepEqual(await custody(f.co2),[]);
   await f.login(b.username,b.password);
   assert.deepEqual((await f.req('GET','/api/central-dashboard')).custody.groups,[]);
   await f.login(a.username,a.password);
   const own=(await f.req('GET','/api/central-dashboard')).custody;
   assert.deepEqual(own.groups.flatMap((g:any)=>g.rows.map((row:any)=>row.id)),[paid.id]);
   await f.login();
   const panel=(await f.req('GET','/api/central-dashboard')).panels.tasks;
   const clientFile=(await f.admin.query('select file_number::text from ab.customers where id=$1',[f.client])).rows[0].file_number;
   assert.equal(panel.find((r:any)=>r.title.includes('Complete registration, documents'))?.customerFileNumber,clientFile);
   if(browser){
    const {build}=await import('../src/app.js');
    const origin='http://127.0.0.1:3508';
    const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
    const {createRequire}=await import('node:module');
    const verify=createRequire(import.meta.url)('./custody-dashboard.browser.cjs');
    await app.listen({host:'127.0.0.1',port:3508});
    try{
     if(mode==='cycle-browser')return await verify({username:f.username,password:f.password,companyId:f.co1},origin);
     if(mode==='cycle-browser-billing'){
      const emirate=(await f.admin.query('select id from ab.emirates order by id limit 1')).rows[0].id;
      await f.login(a.username,a.password);
      const vehicle=await f.register(id,{vehicleType:'Truck',emirate,plate:'TEST-007',insuranceExpiresOn:'2027-12-01'});
      const endpoint=path+'/owner-billing';
      await f.req('GET',endpoint,undefined,403);
      await f.login();
      const plan=await f.req('GET',endpoint);
      assert.equal(plan.minimum,'2026-03-01');
      assert.equal(plan.rows.length,10);
      const body={vehicleId:vehicle.id,revision:plan.revision,requestRevision:plan.requestRevision,startOn:'2026-04-01',activate:true,confirm:true};
      await f.login(a.username,a.password);
      await f.req('POST',endpoint,body,403);
      await f.login();
      const collector=await staff(f.co1,true);
      await f.admin.query(await readFile('supabase/proposed/033_assigned_collection_followup_permission.sql','utf8'));
      await f.admin.query(`insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,company_id)
       select gen_random_uuid(),tenant_id,id,$2,'ledger_assigned_followup','company',$3 from ab.users where id=$1`,[collector.id,f.org.user,f.co1]);
      const emp=(await f.admin.query('select id from ab.hr_employees where user_id=$1',[a.id])).rows[0].id;
      const legacy=await f.req('POST','/api/personnel/tasks',{companyId:f.co1,employeeId:emp,title:'Old approval',expectedResult:'Activate registration',dueOn:at});
      await f.admin.query("update ab.tasks set source_type='vehicle_registration_review',source_id=$1 where id=$2",[id,legacy.id]);
      await f.login(a.username,a.password);
      assert(!(await f.req('GET','/api/personnel/tasks')).rows.some((t:any)=>t.id===legacy.id));
      await f.login();
      await f.admin.query(`create function ab.pending_test() returns trigger language plpgsql as $$ begin new.scan_status='pending';return new;end $$;
        create trigger pending_test before insert on ab.vehicle_files for each row execute function ab.pending_test()`);
      const pendingFile=await f.file(vehicle.id,'ownership');
      await f.admin.query('drop trigger pending_test on ab.vehicle_files');
      const ownerRows=async()=> (await f.req('GET','/api/central-dashboard')).panels.alerts.filter((r:any)=>r.requestId===id);
      const independent=await f.req('POST','/api/personnel/tasks',{companyId:f.co1,employeeId:emp,title:'Separate collection',expectedResult:'Collection verified',dueOn:at});
      await f.admin.query("update ab.tasks set source_type='collection_account',source_id=$1 where id=$2",[f.client,independent.id]);
      const other=(await f.req('GET','/api/central-dashboard')).panels.alerts.find((x:any)=>x.id===independent.id);
      assert.equal(other.customerFileNumber,'5');
      assert.equal(other.requestId,undefined);
      await f.admin.query("update ab.tasks set state='Completed',completed_at=now() where id=$1",[independent.id]);
      const waiting=await ownerRows();
      assert.equal(waiting.length,1);
      assert.deepEqual([waiting[0].requestNumber,waiting[0].customerFileNumber,waiting[0].assignee],['7','5','المالك']);
      const employeeId=(await f.admin.query('select id from ab.hr_employees where user_id=$1',[a.id])).rows[0].id;
      assert.equal((await f.req('GET',path+'/stage-options')).canAssign,false);
      await f.req('POST',path+'/stage-assignment',{employeeId},403);
      const docs=async()=> (await f.admin.query("select t.*,e.user_id from ab.tasks t join ab.hr_employees e on e.id=t.employee_id where t.source_type='vehicle_documents' and source_id=$1",[id])).rows;
      await f.req('GET',endpoint+'?startOn=2026-02-01',undefined,422);
      await f.admin.query(`create sequence ab.rejected_bill; grant usage on sequence ab.rejected_bill to ab_runtime; create function ab.reject_second_bill() returns trigger language plpgsql as $$
       begin if new.kind='finance' and new.source_key like '%:2' then perform nextval('ab.rejected_bill'); raise exception 'synthetic failure';end if;return new;end $$;
       create trigger reject_second before insert on ab.vehicle_invoices for each row execute function ab.reject_second_bill()`);
      await f.req('POST',endpoint,body,422);
      assert.equal((await f.admin.query('select is_called from ab.rejected_bill')).rows[0].is_called,true);
      const state=async()=> (await f.admin.query(`select v.status,f.state,
        (select count(*)::int from ab.vehicle_invoices where vehicle_id=v.id) bills,
        (select count(*)::int from ab.tasks where source_id=v.request_id and source_type='vehicle_registration' and state='Open') pending,
        (select count(*)::int from ab.vehicle_events where request_id=v.request_id and kind='custody_settled') settlements
        from ab.vehicles v join ab.vehicle_funds f on f.request_id=v.request_id where v.id=$1`,[vehicle.id])).rows[0];
      assert.deepEqual(await state(),{status:'Pending',state:'Held',bills:0,pending:1,settlements:0});
      assert.equal((await docs()).length,0);
      await createRequire(import.meta.url)('./owner-billing.browser.cjs')(f,origin,id);
      await f.req('POST',endpoint,body,409);
      const invoices=(await f.admin.query("select due_on::text,amount::text from ab.vehicle_invoices where vehicle_id=$1 and kind='finance' order by due_on",[vehicle.id])).rows;
      assert.deepEqual(invoices.map((x:any)=>x.due_on),Array.from({length:10},(_,i)=>new Date(Date.UTC(2026,3+i,1)).toISOString().slice(0,10)));
      assert.ok(invoices.every((x:any)=>+x.amount===1000));
      const labels=['رسوم تسجيل المركبة','الرسوم الإدارية الشهرية'];
      const english=['Vehicle registration fee','Monthly Administrative Fees'];
      for(const locale of ['ar','en']){
       const report=await f.req('GET','/api/vehicle-report?kind=invoices&companyId='+f.co1+'&locale='+locale);
       for(const label of locale==='ar'?labels:english)assert.equal(report.rows.filter((r:any)=>r.kind===label).length,1);
      }
      const due=await f.req('GET','/api/ledger/receivables?level=invoice&companies='+f.co1+'&customerId='+f.client);
      for(const [index,label] of labels.entries()){
       const bills=due.rows.filter((r:any)=>r.itemNameAr===label);
       assert.equal(bills.length,1);
       assert.equal(bills[0].itemNameEn,english[index]);
       assert.equal(bills[0].kind,index===0?'admin':'service');
      }
      const after=await state();
      assert.deepEqual([after.status,after.state,after.pending,after.settlements],['Active','Settled',0,1]);
      assert.deepEqual(await custody(),[]);
      assert.equal((await f.req('GET',path)).stage,'closure_review');
      const list=await docs();
      assert.equal(list.length,1);
      assert.deepEqual([list[0].user_id,list[0].state],[collector.id,'Open']);
      assert.equal((await ownerRows()).length,1);
      const timeline=(await f.req('GET',path+'/action-history')).rows;
      assert(timeline.some((x:any)=>x.kind==='registered'&&x.nameAr==='عبدالسلام'&&x.at));
      assert.equal(timeline.filter((x:any)=>x.kind==='contract_confirmed'&&x.owner&&x.at).length,1);
      await f.login(collector.username,collector.password);
      await f.req('GET',path+'/action-history',undefined,403);
      assert((await f.req('GET','/api/personnel/tasks')).rows.some((t:any)=>t.id===list[0].id&&t.payload.vehicleId===vehicle.id&&String(t.payload.customerFileNumber)==='5'));
      await f.login();
      const legacyAfter=(await f.admin.query('select state,original_employee_id from ab.tasks where id=$1',[legacy.id])).rows[0];
      assert.deepEqual(legacyAfter,{state:'Completed',original_employee_id:emp});
      assert.deepEqual(security(f.secret.key).open(list[0].payload_cipher).documents.map((x:any)=>x.status),['pending','missing']);
      await f.file(vehicle.id,'insurance');
      assert.equal((await docs())[0].state,'Open');
      await f.admin.query("select ab.record_vehicle_scan($1,'clean')",[pendingFile]);
      await f.req('POST','/api/personnel/followup/'+f.co1,{confirm:true});
      await f.req('POST','/api/personnel/followup/'+f.co1,{confirm:true});
      assert.deepEqual((await docs()).map((t:any)=>t.state),['Completed']);
      assert.equal((await ownerRows())[0].title.split(' / ')[0],'مراجعة الإغلاق النهائي');
      return;
     }
     const personal=createRequire(import.meta.url)('./personal-custody.browser.cjs');
     await personal(a,origin,async()=>{
      const emirate=(await f.admin.query('select id from ab.emirates order by id limit 1')).rows[0].id;
      const vehicle=await f.register(id,{vehicleType:'Truck',emirate,plate:'TEST-007',insuranceExpiresOn:'2027-12-01'});
      await f.file(vehicle.id,'ownership');
      await f.file(vehicle.id,'insurance');
      assert.equal((await custody()).length,1);
      await f.req('POST','/api/vehicles/'+vehicle.id+'/activate-registration',{revision:1,confirm:true});
      assert.equal((await custody()).length,1);
      const terms=security(f.secret.key).open((await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[id])).rows[0].payload_cipher);
      await f.contract(vehicle.id,{principal:disbursementAmount,months:10,total:terms.installmentTotal,serviceMonthly:terms.registrationMonthlyFee||'0'});
      assert.deepEqual(await custody(),[]);
     });
    }
    finally{await app.close();}
    return;
   }
   const emirate=(await f.admin.query('select id from ab.emirates order by id limit 1')).rows[0].id;
   const vehicle=await f.register(id,{vehicleType:'Truck',emirate,plate:'TEST-041',insuranceExpiresOn:'2027-12-01'});
   const proofId=await f.file(vehicle.id,'ownership');
   const proof2=await f.file(vehicle.id,'insurance');
   await f.req('POST','/api/vehicles/'+vehicle.id+'/activate-registration',{revision:1,confirm:true});
   const terms=security(f.secret.key).open((await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[id])).rows[0].payload_cipher);
   const settle='/api/vehicle-funds/'+paid.id+'/settle';
   const part={used:'5000',returned:'0',partial:true,vehicleId:vehicle.id,fileId:proofId,reason:'Synthetic handover'};
   const journals=async()=>Number((await f.admin.query('select count(*) from ab.finance_journals')).rows[0].count);
   const before=await journals();
   await f.req('POST',settle,part,409);
   assert.deepEqual((await custody()).map((x:any)=>+x.amount),[20000]);
   if(cross){
    // An existing partial settlement from before the automatic completion rule.
    const sec=security(f.secret.key);
    const saved=sec.open((await f.admin.query('select payload_cipher from ab.vehicle_funds where id=$1',[paid.id])).rows[0].payload_cipher);
    await f.admin.query('update ab.vehicle_funds set payload_cipher=$2 where id=$1',[paid.id,sec.seal({...saved,settlement:part,settlementFiles:[proofId]})]);
    assert.deepEqual((await custody()).map((x:any)=>+x.amount),[15000]);
   }
   await f.contract(vehicle.id,{principal:'20000',total:terms.installmentTotal,serviceMonthly:terms.registrationMonthlyFee||'0'});
   assert.deepEqual(await custody(),[]);
   await f.req('POST','/api/vehicles/'+vehicle.id+'/contracts',{principal:'20000',total:terms.installmentTotal,months:3,startOn:'2026-03-01',serviceMonthly:terms.registrationMonthlyFee||'0',legalBasis:'Synthetic duplicate contract'},409);
   await f.req('POST',settle,{...part,partial:false,used:'20000',fileId:proof2},422);
   const events=await f.admin.query("select payload_cipher from ab.vehicle_events where request_id=$1 and kind='custody_settled'",[id]);
   assert.equal(events.rowCount,1);
   const resultEvent=security(f.secret.key).open(events.rows[0].payload_cipher).after;
   assert.equal(+resultEvent.used,cross?15000:20000);
   assert.equal(resultEvent.invoiceIds.length,3);
   assert.equal(await journals(),before);
   const bill=(await f.read(vehicle.id)).invoices.filter((i:any)=>i.kind==='finance').sort((x:any,y:any)=>x.dueOn.localeCompare(y.dueOn))[0];
   await f.req('POST',ledger+'invoices/adopt',{invoiceId:bill.id,itemId:f.items.loan,issuedOn:at,confirmHistoricalClassification:true});
   const collect=async(number:string)=>f.collection('3000',{method:'cheque',vehicleId:vehicle.id,receivedOn:at,
    cheque:{bankAccountId:bank.id,number,beneficiary:'Synthetic customer',issuedOn:at,dueOn:at}});
   const resolve=(ch:any,outcome:string)=>f.req('POST',ledger+'cheques/'+ch.chequeId+'/resolve',
    {outcome,effectiveOn:at,bankConfirmation:'Synthetic confirmation',reason:'Synthetic bank statement'});
   const bad=await collect('RT-041');
   const funding=(await viewSecond()).statement.splits[0].fundingId;
   const release='/api/investor-registry/funding/'+funding+'/release';
   const data={amount:'3000',effectiveOn:at,documentVersionId:await f.proof(),reason:'Synthetic actual cash transfer',confirm:true};
   await f.req('POST',release,data,409);
   await resolve(bad,'Returned');
   await f.req('POST',release,data,409);
   const reversed=await collect('REVERSE-041');
   await resolve(reversed,'Collected');
   await resolve(reversed,'Returned');
   await f.req('POST',release,data,409);
   await check(83000,80000,20000);
   const good=await collect('OK-041');
   await check(83000,80000,20000);
   await resolve(good,'Collected');
   await check(83000,80000,20000);
   const view=(await viewSecond()).statement;
   assert.equal(+view.splits[0].principal,3000);
   assert.equal(view.rows.filter((r:any)=>r.kind==='collection').length,1);
   await f.req('POST',release,{...data,amount:'3001'},409);
   await f.admin.query(`create function ab.fail_settlement() returns trigger language plpgsql as $$
    begin raise exception 'synthetic rollback' using errcode='23514';end $$;
    create trigger fail_transfer before insert on ab.investor_principal_releases for each row execute function ab.fail_settlement()`);
   await f.req('POST',release,data,422);
   await f.admin.query('drop trigger fail_transfer on ab.investor_principal_releases');
   await check(83000,80000,20000);
   const key=crypto.randomUUID(),transfer=await f.req('POST',release,data,200,key);
   assert.deepEqual(await f.req('POST',release,data,200,key),transfer);
   assert.deepEqual(await f.req('POST',release,data),transfer);
   await check(86000,83000,17000);
   const closing=(await viewSecond()).statement;
   assert.equal(+closing.totals[0].available,83000);
   assert.deepEqual(closing.rows.filter((r:any)=>r.kind==='release'&&r.operationId&&r.allocations.length).map((r:any)=>r.collectionReferences),[['OK-041']]);
   assert.equal(closing.rows.filter((r:any)=>r.kind==='cheque'&&r.status==='Returned').length,2);
   assert.equal((await f.admin.query("select id from ab.finance_journals where source_key like 'principal-settlement:%'")).rowCount,0);
   assert.equal((await f.admin.query("select id from ab.finance_operations where reference like 'principal-settlement:%'")).rowCount,1);
   const back=pathFor(second).replace('cash-receipts','cash-refunds');
   const refund={...receipt,actionId:crypto.randomUUID(),amount:'1000'};
   const payment=await f.req('POST',back,refund);
   assert.deepEqual(await f.req('POST',back,refund),payment);
   await check(85000,82000,17000,99000);
   assert.equal((await f.admin.query("select id from ab.finance_journals where source_key like 'investor-cash-%'")).rowCount,0);
   const history=await f.admin.query('select kind from ab.investor_custody where investor_id=$1 order by created_at',[second]);
   assert.deepEqual(history.rows.map((x:any)=>x.kind),['receipt','funding','release','refund']);
   for(const kind of ['profit','profitability','vat','vouchers','collections']){
    const report=await f.req('GET',ledger+'reports?companies='+f.co1+'&from=2026-01-01&to='+at+'&kind='+kind);
    assert.doesNotMatch(JSON.stringify(report),/ICR-|ICF-/);
    if(['profit','profitability','vat','vouchers'].includes(kind))assert.equal(report.rows.length,0);
   }
   const agreementURL='/api/investors/agreements/'+agreements.get(second);
   const agreement=await f.req('GET',agreementURL);
   const capitalChartId=(await f.admin.query("select id from ab.finance_chart where company_id=$1 and code like 'IF-%'",[f.co1])).rows[0].id;
   await f.req('POST',agreementURL+'/accounting',{companyId:f.co1,revision:agreement.revision,
    capitalChartId,returnsChartId:f.accounts.payable.charts[f.co1],returnsCounterpartChartId:f.accounts.expense.charts[f.co1],
    capitalItemId:f.items.loan,returnsItemId:f.items.commission,accountingBasis:'Synthetic investor settlement accounts'});
   const direct={kind:'capital_refund',fundingRequestId:funding,amount:'3000',issuedOn:at,reason:'Synthetic direct settlement'};
   await f.req('POST',agreementURL+'/payouts',direct,409);
   const next=await collect('DIRECT-041');
   await resolve(next,'Collected');
   const {voucherId}=await f.req('POST',agreementURL+'/payouts',direct);
   const vouchers=ledger+'vouchers/';
   await f.req('POST',vouchers+voucherId+'/prepare',{bankAccountId:bank.id,chequeNumber:'DIRECT-PAY-041',
    issuedOn:at,dueOn:at,documentVersionId:await f.proof()});
   const approval=await f.req('POST',vouchers+'approval-preview',{ids:[voucherId],signedEvidence:true});
   await f.req('POST',vouchers+'approval-confirm',{batchId:approval.id,digest:approval.digest,confirm:true});
   await check(85000,82000,17000,99000);
   const confirmation={effectiveOn:at,bankConfirmation:'Synthetic actual bank clearance'},once=crypto.randomUUID();
   const cleared=await f.req('POST',vouchers+voucherId+'/settle',confirmation,200,once);
   assert.deepEqual(await f.req('POST',vouchers+voucherId+'/settle',confirmation,200,once),cleared);
   await check(85000,82000,14000,96000);
   await f.req('POST',release,{...data,documentVersionId:await f.proof()},409);
   return;
  }
  if(cash){
   for(const [id,amount] of [[first,'50000'],[second,'3000']]){
    const path=pathFor(id),view=await f.req('GET',path),[fund]=view.funds;
    assert.equal(view.funds.length,1);
    assert.equal(fund.id,central.id);
    assert.equal(fund.groupFund,true);
    assert.equal(fund.posted,id===first?'0.000':'50000.000');
    const data={amount,date:investorToday(),actionId:crypto.randomUUID(),confirm:true,note:id===first?'First cash delivery':''};
    await f.req('POST',path,{...data,fundId:local.id},422);
    await f.req('POST',path,{...data,currency:'USD'},422);
    await f.req('POST',path,{...data,reference:'manual'},422);
    const key=crypto.randomUUID(),receipt=await f.req('POST',path,data,200,key);
    assert.deepEqual(await f.req('POST',path,data,200,key),receipt);
    assert.deepEqual(await f.req('POST',path,data),receipt);
    await f.req('POST',path,{...data,amount:'1'},409);
    const {receipts}=await f.req('GET',path);
    assert.equal(receipts.length,1);
    const r=receipts[0];
    assert.equal(r.groupFund,true);
    assert.equal(r.id,receipt.id);
    assert.equal(receipt.reference,r.receipt);
    assert.equal(r.note,data.note);
    assert.equal(r.investor.nameEn,id===first?'Synthetic investor 1':'Synthetic investor 2');
    assert.ok(r.company.nameAr||r.company.nameEn);
    assert.equal(r.createdBy,f.org.user);
    assert.equal(r.holderId,f.org.user);
    assert.equal(r.receipt,'ICR-'+r.journal);
   }
   assert.equal((await snapshot()).funds.find((x:any)=>x.central).posted,'53000.000');
   assert.equal((await f.admin.query("select * from ab.finance_journals where source_key like 'investor-cash-receipt:%'")).rowCount,2);
  }
  async function request(companyId:string,investorId:string){
   const client=companyId===f.co1?f.client:f.client2;
   const {id}=await f.req('POST','/api/customers/'+client+'/vehicle-requests',{companyId,vehicleType:'Truck',
    financeType:'investor',investorId,approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'});
   const path='/api/vehicle-requests/'+id;
   await f.req('POST',path+'/funding-decision',{decision:'approve',revision:1});
   return {path,id,pay:path+'/investor-deposited-cash'};
  }
  const one=await request(f.co1,first),two=await request(f.co2,first),short=await request(f.co2,second);
  const options=()=>f.req('GET',two.path+'/disbursement-options');
  const assign=(investorId:string|null)=>f.req('POST',ledger+'funds/investor',{fundId:local.id,investorId});
  await assign(second);
  assert.deepEqual((await options()).investorDepositedCashFunds.map((x:any)=>x.id),[central.id]);
  const body={date,receiverId:b.id,cashFundId:central.id,evidence:'Synthetic delivery'};
  await f.req('POST',two.pay,{...body,cashFundId:local.id},403);
  await assign(null);
  const before=await snapshot();
  assert.equal(before.investors.find((i:any)=>i.id===first).unpaid,'20000.000');
  assert.equal(before.investors.find((i:any)=>i.id===first).reserved,'0.000');
  assert.equal((await options()).investorAvailable,'50000.000');
  assert.equal((await f.req('POST',short.pay,body,409)).error,'investorActualFundsRequired');
  assert.equal((await f.req('POST',two.pay,{...body,cashFundId:local.id},422)).error,'insufficientFund');
  await f.req('POST','/api/investors/agreements/'+agreements.get(first)+'/funding-requests',{requestId:one.id,confirm:true});
  const reserved=(await snapshot()).investors.find((i:any)=>i.id===first);
  assert.equal(reserved.unpaid,'20000.000');
  assert.equal(reserved.reserved,'10000.000');
  assert.equal(reserved.available,'40000.000');
  const returnPath=pathFor(first).replace('cash-receipts','cash-refunds');
  const refund={amount:'1500',date:investorToday(),confirm:true,actionId:crypto.randomUUID()};
  if(cash){
   const preview=await f.req('GET',pathFor(first));
   assert.equal(preview.statement.totals[0].refundable,'40000.000');
   await f.req('POST',returnPath,{...refund,amount:'40001'},409);
  }
  assert.equal((await options()).investorAvailable,'40000.000');
  assert.equal((await f.req('GET',one.path+'/disbursement-options')).investorAvailable,'50000.000');
  const localPaid=await f.req('POST',one.pay,{...body,receiverId:a.id});
  await f.admin.query(`create function ab.fail_cash_delivery() returns trigger language plpgsql as $$
   begin raise exception 'synthetic failure' using errcode='23514'; end $$;
   create trigger fail_delivery before insert on ab.vehicle_funds for each row execute function ab.fail_cash_delivery()`);
  await f.req('POST',two.pay,body,422);
  await f.admin.query('drop trigger fail_delivery on ab.vehicle_funds');
  const keys=['vehicle-cash-draft:'+two.id,'vehicle-cash-draft:'+two.id+':central'];
  const journals=async()=> (await f.admin.query('select id from ab.finance_journals where source_key=any($1)',[keys])).rows;
  assert.equal((await journals()).length,0);
  const pending=await f.req('GET',two.path);
  assert.equal(pending.fundingState,'Approved');
  assert.equal(pending.funds.length,0);
  assert.equal((await options()).investorAvailable,'40000.000');
  const token=crypto.randomUUID(),paid=await f.req('POST',two.pay,body,200,token);
  assert.deepEqual(await f.req('POST',two.pay,body,200,token),paid);
  await f.req('POST',two.pay,body,409);
  assert.equal((await journals()).length,2);
  const entries=(await f.admin.query(`select j.company_id,e.chart_id,e.debit-e.credit net from ab.finance_journals j
   join ab.finance_entries e on e.journal_id=j.id where j.status='Posted' and j.source_key=any($1)`,[keys])).rows;
  assert.deepEqual(entries.map(x=>[x.company_id,x.chart_id,Number(x.net)]).sort(),[
   [f.co2,f.accounts.custody.charts[f.co2],10000],[f.co2,f.accounts.dueto.charts[f.co2],-10000],
   [f.co1,f.accounts.duefrom.charts[f.co1],10000],[f.co1,f.accounts.cash.charts[f.co1],-10000]
  ].sort());
  const after=await snapshot(),row=after.investors.find((i:any)=>i.id===first);
  assert.equal(row.available,'30000.000');
  assert.equal(row.spent,'20000.000');
  assert.equal(row.unpaid,'0.000');
  assert.equal(after.investors.find((i:any)=>i.id===second).available,'3000.000');
  assert.equal(after.funds.find((x:any)=>x.central).posted,cash?'33000.000':'0.000');
  const payments=row.activity.filter((x:any)=>x.kind==='payment');
  assert.equal(row.activity.filter((x:any)=>x.kind==='deposit').length,1);
  assert.deepEqual(payments.map((x:any)=>x.companyId).sort(),[f.co1,f.co2].sort());
  assert.ok(payments.every((x:any)=>x.journal&&x.reference.startsWith('PAY-')&&x.request&&x.version===1));
  assert.ok(payments.every((x:any)=>x.fundId===central.id&&x.groupFund&&x.investorId===first&&x.fundCompanyId===f.co1&&x.fundName==='Synthetic cash'));
  assert.ok(payments.find((x:any)=>x.companyId===f.co2).centralJournal);
  if(cash){
   for(const [id,received,spent,available] of [[first,50000,20000,30000],[second,3000,0,3000]] as const){
    const [summary]=(await f.req('GET','/api/investor-registry/profiles/'+id)).financialTotals;
    assert.deepEqual([+summary.capitalReceived,+summary.actualSpent,+summary.availableFunding],[received,spent,available]);
   }
   const companyId=(await f.req('POST','/api/companies',{englishName:'Synthetic company C',arabicName:'شركة اختبار ج',
    tradeLicenseNumber:'SYNTH-CASH-3',status:'Active'})).id;
   const client=await f.req('POST','/api/customers',{profile:{companyId,fullName:'Synthetic third buyer',type:'owner',status:'Active'}});
   const third=await f.req('POST','/api/customers/'+client.id+'/vehicle-requests',{companyId,vehicleType:'Truck',
    financeType:'investor',investorId:first,approximateValue:'10000',expectedFunding:'10000',months:3,expectedMonthly:'3333.33',currency:'AED'});
   const thirdPath='/api/vehicle-requests/'+third.id;
   await f.req('POST',thirdPath+'/funding-decision',{decision:'approve',revision:1});
   const thirdOptions=await f.req('GET',thirdPath+'/disbursement-options');
   assert.deepEqual(thirdOptions.investorDepositedCashFunds.map((x:any)=>[x.id,x.groupFund,x.posted]),[[central.id,true,'33000.000']]);
   const statement=async(id:string)=>f.req('GET','/api/investors/agreements/'+agreements.get(id));
   const activity=async()=>(await statement(first)).capitalMovements
    .filter((x:any)=>x.details?.requestId===one.id).map((x:any)=>x.details);
   const [beforeRegistration]=await activity();
   assert.ok(beforeRegistration.customerFile);
   assert.equal(beforeRegistration.companyId,f.co1);
   assert.equal(beforeRegistration.version,1);
   assert.equal(beforeRegistration.vehicleType,'Truck');
   assert.equal(String(beforeRegistration.customerFile),String((await f.req('GET',one.path)).customerNumber));
   assert.equal(beforeRegistration.plate,null);
   await f.login(a.username,a.password);
   await f.req('GET',pathFor(first),undefined,403);
   await f.req('POST',pathFor(first),refund,403);
   await f.req('POST',returnPath,refund,403);
   await f.req('POST','/api/vehicle-funds/'+localPaid.id+'/receive',{confirm:true,receivedAmount:'10000'});
   await f.login();
   const emirate=(await f.admin.query('select id from ab.emirates order by id limit 1')).rows[0].id;
   const vehicle=await f.register(one.id,{vehicleType:'Truck',emirate,plate:'TEST-CASH',insuranceExpiresOn:'2027-01-01'});
   const registered=await f.req('GET',one.path),items=await activity();
   assert.equal(items.length,1);
   assert.deepEqual((await snapshot()).investors.find((x:any)=>x.id===first).activity.find((x:any)=>x.requestId===one.id),items[0]);
   assert.equal(items[0].vehicleId,vehicle.id);
   assert.ok(registered.vehicleFile);
   assert.equal(items[0].vehicleFile,registered.vehicleFile);
   assert.equal(items[0].plate,'TEST-CASH');
   assert.equal(registered.vehiclePlate,items[0].plate);
   assert.equal(items[0].journal,beforeRegistration.journal);
   assert.equal(items[0].reference,beforeRegistration.reference);
   assert.equal((await statement(second)).capitalMovements.filter((x:any)=>x.details).length,0);
   const vehiclePath='/api/vehicles/'+vehicle.id;
   const proofId=await f.file(vehicle.id,'ownership');
   await f.file(vehicle.id,'insurance');
   await f.req('POST',vehiclePath+'/activate-registration',{revision:1,confirm:true});
   const raw=(await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[one.id])).rows[0];
   const terms=security(f.secret.key).open(raw.payload_cipher);
   await f.contract(vehicle.id,{principal:'10000',total:terms.installmentTotal,serviceMonthly:terms.registrationMonthlyFee||'0'});
   const bill=(await f.read(vehicle.id)).invoices.find((i:any)=>i.kind==='finance');
   const operation=await f.req('POST','/api/finance/operations',{companyId:f.co1,bankAccountId:bank.id,kind:'receipt',
    amount:'100',currency:'AED',effectiveOn:investorToday(),reason:'Synthetic collection',reference:crypto.randomUUID(),
    counterpartId:f.accounts.ar.charts[f.co1],documentVersionId:await f.proof(),integrationRefs:{clientReference:f.client,vehicleReference:vehicle.id}});
   await f.req('POST','/api/finance/operations/'+operation.id+'/approve',{revision:1});
   await f.req('POST',vehiclePath+'/allocate',{invoiceId:bill.id,operationId:operation.id,amount:'100'});
   await f.req('POST','/api/vehicle-funds/'+localPaid.id+'/settle',{used:'10000',returned:'0',vehicleId:vehicle.id,fileId:proofId,reason:'Synthetic handover'},422);
   const gpsFile=await f.file(vehicle.id,'gps');
   const gps=await f.req('POST',vehiclePath+'/gps',{provider:'Synthetic GPS',deviceNumber:'GPS-197',installedOn:investorToday(),
    cost:'75',customerCharge:'90',fileId:gpsFile,reference:'GPS-197'});
   const supplier={method:'cash',supplier:'Synthetic provider',fileId:gpsFile,reference:'GPS-PAID-197',receiptConfirmed:true};
   const supplierPath='/api/vehicle-expenses/'+gps.id+'/pay',paymentKey=crypto.randomUUID();
   const paidSupplier=await f.req('POST',supplierPath,supplier,200,paymentKey);
   assert.deepEqual(await f.req('POST',supplierPath,supplier,200,paymentKey),paidSupplier);
   await f.admin.query(`create function ab.reject_cash_refund() returns trigger language plpgsql as $$
    begin raise exception 'synthetic rollback' using errcode='23514'; end $$;
    create trigger reject_refund before insert on ab.investor_cash_refunds for each row execute function ab.reject_cash_refund()`);
   await f.req('POST',returnPath,refund,422);
   await f.admin.query('drop trigger reject_refund on ab.investor_cash_refunds');
   assert.equal((await f.admin.query("select id from ab.finance_journals where source_key like 'investor-cash-refund:%'")).rowCount,0);
   const key=crypto.randomUUID(),result=await f.req('POST',returnPath,refund,200,key);
   assert.deepEqual(await f.req('POST',returnPath,refund,200,key),result);
   assert.deepEqual(await f.req('POST',returnPath,refund),result);
   await f.req('POST',returnPath,{...refund,amount:'2000'},409);
   const report=(await f.req('GET',pathFor(first))).statement;
   assert.deepEqual(report.totals,[{currency:'AED',received:'50000.000',returned:'1500.000',spent:'20000.000',
    available:'28500.000',reserved:'0.000',refundable:'28500.000'}]);
   assert.deepEqual(report.rows.map((r:any)=>r.date),report.rows.map((r:any)=>r.date).sort());
   assert.equal(report.rows.filter((r:any)=>r.kind==='refund').length,1);
   assert.equal(report.rows.filter((r:any)=>r.kind==='funding').length,2);
   const delivery=report.rows.find((r:any)=>r.kind==='delivery');
   assert.equal(delivery.financingReference,items[0].reference);
   assert.equal(delivery.effect,'0');
   const expenses=report.rows.filter((r:any)=>r.kind==='expense');
   assert.equal(expenses.length,1);
   assert.equal(expenses[0].reference,'GPS-PAID-197');
   assert.equal(expenses[0].effect,'0');
   assert.equal(+expenses[0].amount,75);
   const collection=report.rows.find((r:any)=>r.kind==='collection');
   assert.equal(+collection.amount,100);
   assert.equal(collection.effect,'0');
   assert.equal(collection.vehicleFile,registered.vehicleFile);
   assert.equal(collection.customerFile,items[0].customerFile);
   const final=await snapshot();
   assert.equal(final.funds.find((x:any)=>x.central).posted,'31500.000');
   assert.equal(final.investors.find((x:any)=>x.id===second).available,'3000.000');
   assert.equal((await f.admin.query("select id from ab.finance_journals where source_key like 'investor-cash-refund:%'")).rowCount,1);
   assert.equal((await f.admin.query('select id from ab.investor_cash_refunds')).rowCount,1);

   // Internal replenishment must still stop at 60,000, even with sufficient source cash.
   const source=await f.req('POST',ledger+'funds',{companyId:f.co1,name:'Synthetic refill source',kind:'petty',
    holderId:f.org.user,chartId:f.accounts.petty.charts[f.co1],currency:'AED',ceiling:'40000',threshold:'100',
    openingBalance:'40000',openingEquityId:f.accounts.equity.charts[f.co1],effectiveOn:date});
   const refill={sourceFundId:source.id,amount:'28501',effectiveOn:date,reason:'Synthetic internal refill'};
   assert.equal((await f.req('POST',ledger+'funds/'+central.id+'/refill',refill,422)).error,'amountMismatch');
   const draft=await f.req('POST',ledger+'funds/central/deposit',{fundId:central.id,amount:'28501',
    sourceId:f.accounts.petty.charts[f.co1],effectiveOn:date,reason:'Synthetic internal deposit',documentVersionId:await f.proof()});
   assert.equal((await f.req('POST',ledger+'journals/'+draft.id+'/post',{},422)).error,'amountMismatch');
   assert.equal((await f.admin.query('select status from ab.finance_journals where id=$1',[draft.id])).rows[0].status,'Draft');

   // A new external receipt exceeds the entire ceiling. Fail during posting, then retry.
   const deposit={actionId:crypto.randomUUID(),amount:'100000',date:investorToday(),confirm:true};
   const counts=async()=> (await f.admin.query(`select
     (select count(*)::int from ab.investor_cash_receipts) receipts,
     (select count(*)::int from ab.finance_journals where source_key like 'investor-cash-receipt:%') journals`)).rows[0];
   await f.admin.query(`create function ab.reject_receipt_post() returns trigger language plpgsql as $$
    begin raise exception 'synthetic posting failure' using errcode='23514'; end $$;
    create trigger reject_receipt_post before update on ab.finance_journals for each row
    when (new.source_key like 'investor-cash-receipt:%' and new.status='Posted') execute function ab.reject_receipt_post()`);
   await f.req('POST',pathFor(second),deposit,422);
   await f.admin.query('drop trigger reject_receipt_post on ab.finance_journals');
   const rolledBack=await snapshot();
   assert.deepEqual(await counts(),{receipts:2,journals:2});
   assert.equal(rolledBack.funds.find((x:any)=>x.central).posted,'31500.000');
   assert.equal(rolledBack.investors.find((x:any)=>x.id===second).available,'3000.000');
   const token=crypto.randomUUID(),posted=await f.req('POST',pathFor(second),deposit,200,token);
   assert.deepEqual(await f.req('POST',pathFor(second),deposit,200,token),posted);
   assert.deepEqual(await f.req('POST',pathFor(second),deposit),posted);
   assert.deepEqual(await counts(),{receipts:3,journals:3});
   const updated=await snapshot(),viewSecond=await f.req('GET',pathFor(second));
   assert.equal(updated.funds.find((x:any)=>x.central).posted,'131500.000');
   assert.equal(updated.investors.find((x:any)=>x.id===second).available,'103000.000');
   assert.equal(updated.investors.find((x:any)=>x.id===first).available,'28500.000');
   assert.equal(viewSecond.funds[0].posted,'131500.000');
   assert.equal(viewSecond.statement.totals[0].available,'103000.000');
   const [entry]=viewSecond.statement.rows.filter((r:any)=>r.id===posted.id);
   assert.equal(entry.kind,'receipt');
   assert.equal(entry.amount,'100000.000');
   assert.equal(entry.date,deposit.date);
   assert.equal(entry.createdBy,f.org.user);
   assert.ok(entry.confirmedBy.nameAr&&entry.createdAt);
   assert.equal(entry.reference,posted.reference);
   assert.equal(entry.reference,'ICR-'+entry.journal);
   const record=(await f.admin.query(`select r.journal_id,r.investor_id,r.fund_id,j.status,j.created_by,
    (select sum(debit)::numeric(21,3)::text from ab.finance_entries where journal_id=j.id) debit,
    (select sum(credit)::numeric(21,3)::text from ab.finance_entries where journal_id=j.id) credit
    from ab.investor_cash_receipts r join ab.finance_journals j on j.id=r.journal_id where r.id=$1`,[posted.id])).rows[0];
   assert.deepEqual(record,{journal_id:entry.journalId,investor_id:second,fund_id:central.id,status:'Posted',
    created_by:f.org.user,debit:'100000.000',credit:'100000.000'});
   // Return only unused cash from the same investor after the above-ceiling receipt.
   const back=pathFor(second).replace('cash-receipts','cash-refunds');
   const partial={...refund,actionId:crypto.randomUUID(),amount:'10000'},retry=crypto.randomUUID();
   const returned=await f.req('POST',back,partial,200,retry);
   assert.deepEqual(await f.req('POST',back,partial,200,retry),returned);
   assert.deepEqual(await f.req('POST',back,partial),returned);
   const closing=await f.req('GET',pathFor(second));
   assert.deepEqual(closing.statement.totals,[{currency:'AED',received:'103000.000',returned:'10000.000',
    spent:'0.000',available:'93000.000',reserved:'0.000',refundable:'93000.000'}]);
   assert.equal(closing.funds[0].posted,'121500.000');
   assert.equal(closing.statement.rows.filter((r:any)=>r.kind==='refund').length,1);
   assert.equal((await snapshot()).investors.find((i:any)=>i.id===first).available,'28500.000');
   assert.deepEqual(await counts(),{receipts:3,journals:3});
   assert.equal((await f.admin.query("select id from ab.finance_journals where source_key like 'investor-cash-refund:%' and status='Posted'")).rowCount,2);
   assert.equal((await f.admin.query('select id from ab.investor_cash_refunds where investor_id=$1',[second])).rowCount,1);
  }
  await f.login(b.username,b.password);
  await f.req('GET',view,undefined,403);
  const receive='/api/vehicle-funds/'+paid.id+'/receive',confirmation={confirm:true,receivedAmount:'10000'};
  await f.req('POST',receive,confirmation);
  await f.req('POST',receive,confirmation,403);
  assert.equal((await f.admin.query("select id from ab.tasks where source_id=$1 and source_type='vehicle_registration'",[two.id])).rowCount,1);
 }finally{await f.close();}
});
