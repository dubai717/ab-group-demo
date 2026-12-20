import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {businessCentersFixture} from './business-centers-fixture.js';
import {cashAging} from '../src/deposit-control.js';
import {security} from '../src/core.js';
import {today} from '../src/vehicle-domain.js';

test('AB-022 independent statement settlement, unique slips, no posting from OCR, custody and tasks',async()=>{
 const f=await businessCentersFixture();
 try{
  const co=f.co1,bank=await f.bank(),wrong=await f.bank(f.co2),url='/api/ledger/',date=f.date;
  const upload=await f.employee(),verify=await f.employee();
  for(const person of [upload,verify]){
   const actions=person===upload?['ledger_statement_upload']:['ledger_deposit_verify','ledger_reconcile','finance_sensitive'];
   for(const action of [...actions,'bank_view','bank_view_documents','bank_manage_documents','ledger_view'])
    await f.req('POST','/api/users/'+person.id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
  }
  const document=async(text:string,copy?:string)=>{
   const pdf=await PDFDocument.create();pdf.addPage([1200,400]).drawText(text,{size:10});
   const base64=copy||Buffer.from(await pdf.save()).toString('base64');
   const d=await f.req('POST','/api/documents',{bankAccountId:bank.id,category:'other',title:'Test receipt',
    description:'Isolated',date,name:'test.pdf',mime:'application/pdf',base64});
   await f.admin.query("update ab.document_versions set scan_status='clean' where id=$1",[d.versionId]);
   return {id:d.versionId,base64};
  };
  const slip=(ref:string,n:string)=>document('Bank: Synthetic Bank Amount: '+n+' Reference: '+ref+' '+date+' AE070331234567890123456');
  await f.bill('200');await f.collection('120');
  const first=await slip('CASH-100','100'),second=await slip('CASH-020','20');

  const data={companyId:co,bankAccountId:bank.id,currency:'AED',amount:'100',effectiveOn:date,documentVersionId:first.id,reference:'CASH-100'};
  const post=(d:any,status=200)=>f.req('POST',url+'deposits',{...data,...d},status);
  const book=()=>f.req('GET',url+'workbench?companyId='+co);
  const tasks=async()=> (await f.req('GET','/api/my-work?companyId='+co+'&type=deposit_control&bucket=all')).rows;
  await post({documentVersionId:undefined},422);
  await post({bankAccountId:wrong.id},422);
  await post({effectiveOn:'2025-12-01'},409);
  const a=await post({});
  assert.equal(a.slipStatus,'slipMatched');assert.equal(a.bankVerified,false);
  await post({reference:'REUSE',amount:'1'},409);
  await post({reference:'REUSE-COPY',amount:'1',documentVersionId:(await document('',first.base64)).id},409);
  await post({reference:' cash-100 ',documentVersionId:second.id},409);
  assert.equal((await book()).depositControl.totals[0].available,'20.000');
  const b=await post({amount:'20',reference:'CASH-020',documentVersionId:second.id});
  assert.equal((await book()).depositControl.totals[0].remaining,'120.000');
  await f.req('POST',url+'reminders/run',{companyId:co});
  await f.req('POST',url+'reminders/run',{companyId:co});
  assert.equal((await tasks()).length,1);
  const notices=async()=> (await f.req('GET','/api/notifications')).rows.filter((r:any)=>r.action==='ledger:deposit_overdue');
  assert.equal((await notices()).length,1);
  await f.login(upload.username,upload.password);
  assert.equal((await tasks()).length,0);
  const statement=await document('Bank statement CASH-100 and CASH-020');
  assert.equal((await f.admin.query('select created_by from ab.document_versions where id=$1',[statement.id])).rows[0].created_by,upload.id);
  const st=await f.req('POST',url+'bank-statements',{companyId:co,bankAccountId:bank.id,periodFrom:date,periodTo:date,
   openingBalance:'0',closingBalance:'120',documentVersionId:statement.id,csv:'date,amount,reference\n'+date+',100,CASH-100\n'+date+',20,CASH-020'});
  const approve=url+'bank-statements/'+st.id+'/approve';
  await f.req('POST',approve,{},403);
  await f.login();await f.req('POST',approve,{},409);
  assert.equal((await book()).depositControl.totals[0].remaining,'120.000');
  await f.login(verify.username,verify.password);
  assert.equal((await notices()).length,1);
  const result=await f.req('POST',approve,{});
  assert.deepEqual(result.settled,[a.id,b.id]);
  await f.req('POST',approve,{},409);
  assert.equal((await notices()).length,0);
  await f.login();
  assert.equal((await tasks()).length,0);
  const total=(await book()).depositControl.totals[0];
  assert.deepEqual([total.remaining,total.deposited,total.overdue],['0.000','120.000','0.000']);
  const entries=await f.admin.query(`select e.company_id,sum(e.debit-e.credit)::text net,count(distinct d.id) n
   from ab.finance_entries e join ab.finance_deposits d on e.operation_id=d.operation_id group by e.company_id`);
  assert.deepEqual(entries.rows,[{company_id:co,net:'0.000',n:'2'}]);
  const matched=await f.admin.query(`select d.id from ab.finance_deposits d
    join ab.finance_operations o on o.id=d.operation_id and o.company_id=d.company_id
    where o.integration_refs->>'depositId'=d.id::text`);
  assert.deepEqual(matched.rows.map(r=>r.id).sort(),[a.id,b.id].sort());
  await f.collection('40');
  const wrongBankAmount=await post({amount:'20',reference:'CASH-DIFF',documentVersionId:(await slip('CASH-DIFF','20')).id});
  const rollback=await post({amount:'10',reference:'CASH-ROLL',documentVersionId:(await slip('CASH-ROLL','10')).id});
  await f.login(upload.username,upload.password);
  const wrongStatement=await document('Statement for CASH-ROLL and CASH-DIFF');
  const unbalanced=await f.req('POST',url+'bank-statements',{companyId:co,bankAccountId:bank.id,periodFrom:date,periodTo:date,
   openingBalance:'0',closingBalance:'29',documentVersionId:wrongStatement.id,csv:'date,amount,reference\n'+date+',10,CASH-ROLL\n'+date+',19,CASH-DIFF'});
  await f.login(verify.username,verify.password);
  await f.req('POST',url+'bank-statements/'+unbalanced.id+'/approve',{},409);
  // The first line would settle, but the second differs. Neither may survive the rollback.
  assert.deepEqual((await f.admin.query('select status,operation_id from ab.finance_deposits where id=$1',[rollback.id])).rows,
    [{status:'Review',operation_id:null}]);
  assert.equal((await f.admin.query('select count(*) n from ab.finance_statement_lines where statement_id=$1 and entry_id is not null',[unbalanced.id])).rows[0].n,'0');
  assert.ok((await tasks()).some((r:any)=>r.sourceId===wrongBankAmount.id));
  assert.equal((await book()).finance_deposits.find((r:any)=>r.id===wrongBankAmount.id).bankStatus,'difference');
  await f.login();
  const mismatch=await post({amount:'10',reference:'CASH-FAIL',documentVersionId:(await slip('CASH-FAIL','9')).id});
  assert.equal(mismatch.slipStatus,'difference');
  assert.ok((await tasks()).some((r:any)=>r.sourceId===mismatch.id));
  await f.req('POST',url+'deposits/'+mismatch.id+'/confirm',{effectiveOn:date,confirmedAmount:'10',bankConfirmation:'Unverified',accountAndDateVerified:true},422);
  assert.equal((await book()).depositControl.totals[0].remaining,'40.000');
 }finally{await f.close();}
});

test('AB-022 original cash age survives holidays, unrelated receipts and custody transfer',async()=>{
 const f=await businessCentersFixture();
 try{
  const cipher=security(f.secret.key),co=f.co1,api='/api/ledger/';
  const policy=(depositDays:number,status=200)=>f.req('POST',api+'configuration/group',{currency:'AED',depositDays,
    holidays:['2026-01-06'],workdays:[1,2,3,4,5],custodyDefinitionId:f.accounts.custody.id,
    chequeTransitDefinitionId:f.accounts.cheques.id,customerCreditDefinitionId:f.accounts.credit.id},status);
  await policy(3,422);await policy(1);
  await f.bill('500');await f.collection('100');
  const age=(day:string)=>cashAging(f.admin,cipher,co,day);
  assert.equal((await age('2026-01-07'))[0].overdue,false);
  assert.equal((await age('2026-01-08'))[0].overdue,true);
  await policy(2);
  assert.equal((await age('2026-01-08'))[0].overdue,false);
  await f.collection('50',{receivedOn:'2026-01-09'});
  const aged=await age('2026-01-09');
  assert.deepEqual(aged.map((r:any)=>r.overdue),[true,false]);
  assert.equal(aged[0].dueOn,'2026-01-08');
  const receiver=await f.employee(),manager=await f.employee(),next=await f.employee();
  for(const user of [manager,next])await f.req('POST','/api/users/'+user.id+'/grants',
   {action:'ledger_view',scope:{type:'company',id:co},delegable:false});
  const changeManager=async(id:string)=>f.admin.query('update ab.users set manager_id=$1 where id=$2',[id,receiver.id]);
  await changeManager(manager.id);
  const notifications=async()=> (await f.req('GET','/api/notifications')).rows.filter((r:any)=>r.action==='ledger:deposit_overdue');
  for(const action of ['ledger_receive','ledger_deposit','ledger_view'])
   await f.req('POST','/api/users/'+receiver.id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
  const site=await f.req('POST',api+'custody/sites',{name:'QA',unitIds:[],companyIds:[co],effectiveOn:today(),receiverId:receiver.id});
  await f.collection('10',{siteId:site.siteId});
  const h=await f.req('POST',api+'custody/handovers',{companyId:co,amount:'10',currency:'AED',siteId:site.siteId});
  await f.login(receiver.username,receiver.password);
  await f.req('POST',api+'custody/handovers/'+h.id+'/receive',{actual:'10',reason:'QA test'});
  const held=(await age(today())).find((r:any)=>r.holder_id===receiver.id);
  assert.deepEqual([held.received,held.dueOn,held.overdue],[f.date,'2026-01-08',true]);
  assert.ok((await notifications()).some((r:any)=>r.entityId===held.id));
  await f.login(manager.username,manager.password);
  assert.deepEqual((await notifications()).map((r:any)=>r.entityId),[held.id]);
  await changeManager(next.id);
  assert.equal((await notifications()).length,0);
  await f.login();
  await f.req('POST',api+'reminders/run',{companyId:co});
  const bank=await f.bank();
  const upload={depositSlip:true,bankAccountId:bank.id,category:'other',title:'Deposit slip',date:today(),
   name:'receipt.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 deposit receipt').toString('base64')};
  await f.login(next.username,next.password);
  assert.deepEqual((await notifications()).map((r:any)=>r.entityId),[held.id]);
  await f.req('POST','/api/documents',upload,403);
  await f.login(receiver.username,receiver.password);
  const account=(await f.req('GET',api+'deposits/held-summary')).rows[0];
  assert.equal(account.bankAccountId,bank.id);
  await f.req('GET','/api/bank-accounts/'+bank.id,undefined,403);
  const attached=await f.req('POST','/api/documents',upload);
  await f.req('POST',api+'deposit-receipt-review',{companyId:co,bankAccountId:bank.id,reference:'PARTIAL-10',
      amount:'6',effectiveOn:today(),documentVersionId:attached.versionId});
  const saved=await f.req('POST',api+'deposits',{companyId:co,bankAccountId:bank.id,reference:'PARTIAL-10',
      amount:'6',currency:'AED',effectiveOn:today(),documentVersionId:attached.versionId});
  await f.login();
  await f.req('POST',api+'deposits/'+saved.id+'/confirm',{effectiveOn:today(),confirmedAmount:'6',bankConfirmation:'Independent exception',accountAndDateVerified:true});
  const remainder=(await age(today())).find((r:any)=>r.holder_id===receiver.id);
  assert.deepEqual([remainder.remaining,remainder.dueOn,remainder.overdue],['4.000','2026-01-08',true]);
 }finally{await f.close();}
});

test('AB-022 a different CSV importer cannot conceal the depositor or approver as statement file uploader',async()=>{
 const f=await businessCentersFixture();
 try{
  const co=f.co1,bank=await f.bank(),importer=await f.employee(),reviewer=await f.employee();
  for(const person of [importer,reviewer])for(const action of ['ledger_view','bank_view','bank_view_documents','bank_manage_documents',
    'ledger_statement_upload','ledger_deposit_verify','ledger_reconcile','finance_sensitive'])
   await f.req('POST','/api/users/'+person.id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
  const file=async()=>{
   const d=await f.req('POST','/api/documents',{bankAccountId:bank.id,category:'other',title:'Bank',date:f.date,
    description:'Synthetic evidence',name:'statement.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 '+crypto.randomUUID()).toString('base64')});
   await f.admin.query("update ab.document_versions set scan_status='clean' where id=$1",[d.versionId]);
   return d.versionId;
  };
  await f.bill('70');await f.collection('70');
  for(const byHolder of [true,false]){
   await f.login();
   const ref=byHolder?'HOLDER-FILE':'REVIEWER-FILE';
   const dep=await f.req('POST','/api/ledger/deposits',{companyId:co,bankAccountId:bank.id,currency:'AED',
    amount:'30',effectiveOn:f.date,documentVersionId:await file(),reference:ref});
   if(!byHolder)await f.login(reviewer.username,reviewer.password);
   const version=await file();
   await f.login(importer.username,importer.password);
   const st=await f.req('POST','/api/ledger/bank-statements',{companyId:co,bankAccountId:bank.id,periodFrom:f.date,periodTo:f.date,
    openingBalance:'0',closingBalance:'30',documentVersionId:version,csv:'date,amount,reference\n'+f.date+',30,'+ref});
   const approve='/api/ledger/bank-statements/'+st.id+'/approve';
   await f.req('POST',approve,{},403);
   await f.login(reviewer.username,reviewer.password);
   await f.req('POST',approve,{},byHolder?409:403);
   assert.deepEqual((await f.admin.query('select status,operation_id from ab.finance_deposits where id=$1',[dep.id])).rows,
    [{status:'Review',operation_id:null}]);
   assert.equal((await f.admin.query('select entry_id from ab.finance_statement_lines where statement_id=$1',[st.id])).rows[0].entry_id,null);
  }
  assert.equal((await f.admin.query('select sum(amount)::text held from ab.finance_custody_moves where company_id=$1',[co])).rows[0].held,'70.000');
 }finally{await f.close();}
});
