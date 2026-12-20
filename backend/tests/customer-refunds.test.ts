import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ledgerFixture} from './ledger-fixture.js';

test('AB-021 one cheque batch, customer liability, signed cheque, delivery and bank settlement',async()=>{
 const f=await ledgerFixture();
 try{
  const co=f.co1,bank=await f.bank(),proof=await f.proof(),day=f.date,api='/api/ledger/',pv=api+'vouchers/';
  const loan=await f.bill('1000');
  // A separately authorised synthetic document, not a VAT rate or an automatic deduction.
  const charge=await f.bill('150',f.items.commission);
  const group=(itemId:string,amount:string)=>({itemId,amount,vehicleId:null});
  const request={companyId:co,customerId:f.client,currency:'AED',method:'cheque',receivedOn:day,amount:'3000',
   cheque:{number:'IN-3000',bankAccountId:bank.id,issuedOn:day,dueOn:day,beneficiary:'Synthetic payer'},
   groups:[group(f.items.loan,'1000'),group(f.items.commission,'150')],refundInvoice:group(f.items.work_amount,'1850')};
  const key=randomUUID();
  const batch=await f.req('POST',api+'collections/register',request,200,key);
  assert.equal((await f.req('POST',api+'collections/register',request,200,key)).id,batch.id);
  assert.equal(batch.receipts.length,3);
  const rv=batch.receipts.find((r:any)=>r.itemId===f.items.work_amount);
  const balance=async(chart:string)=>Number((await f.admin.query('select coalesce(sum(credit-debit),0) n from ab.finance_entries where chart_id=$1',[chart])).rows[0].n);
  const work=f.accounts.work.charts[co];
  assert.equal(await balance(work),1850);
  const rows=async()=>(await f.req('GET',api+'workbench?companyId='+co)).refunds;
  const issue={companyId:co,receiptId:rv.id,amount:'1850',issuedOn:day};
  await f.req('POST',pv+'refund',issue,409);
  assert.equal((await rows())[0].available,false);
  const resolve=(id:string,outcome:string,status=200)=>f.req('POST',api+'cheques/'+id+'/resolve',{outcome,effectiveOn:day,reason:'Bank test',bankConfirmation:'Synthetic reference'},status);
  const pdf=api+'forms/batch/'+batch.id+'?mode=';
  await f.req('GET',pdf+'print',undefined,409);
  await resolve(batch.chequeId,'Collected');
  const combined='RV-'+batch.receipts[0].number;
  for(const mode of ['print','export']){
   const doc=await f.req('GET',pdf+mode);
   assert.equal(doc.number,combined);
   const bytes=Buffer.from(doc.base64,'base64');
   assert.equal(bytes.subarray(0,4).toString(),'%PDF');
   const {PDFDocument}=await import('pdf-lib');
   assert.ok((await PDFDocument.load(bytes)).getPageCount()>0);
  }
  const statement=api+'customer-statement?companies='+co+'&customerId='+f.client;
  const movements=(await f.req('GET',statement)).rows.filter((r:any)=>r.type==='RV');
  assert.equal(movements.length,3);
  assert.ok(movements.every((r:any)=>r.reference.includes(combined)));
  assert.equal(movements.reduce((sum:number,r:any)=>sum+Number(r.credit),0),3000);
  for(const mode of ['print','excel']){
   const output=await f.req('GET',statement+'&format='+mode);
   assert.ok(JSON.stringify(output.data||output.matrix).includes(combined));
  }
  assert.equal((await rows())[0].available,true);
  const bills=(await f.req('GET',api+'invoices?companyId='+co)).rows;
  assert.equal(bills.length,3);
  assert.ok([loan.id,charge.id].every(id=>bills.some((r:any)=>r.id===id&&Number(r.outstanding)===0)));
  await f.req('POST',pv+'refund',{...issue,amount:'1851'},409);
  await f.req('POST',pv+'refund',{...issue,companyId:f.co2},404);
  const draft=await f.req('POST',pv+'refund',issue);
  await f.req('POST',pv+'refund',issue,409);
  await f.req('POST',pv+draft.id+'/cancel',{effectiveOn:day,reason:'Replace draft'});
  const voucher=await f.req('POST',pv+'refund',issue);
  const {chequeId}=await f.req('POST',pv+voucher.id+'/prepare',{bankAccountId:bank.id,chequeNumber:'OUT-1850',issuedOn:day,dueOn:day,documentVersionId:proof});
  const outgoing=(await f.admin.query('select amount,beneficiary from ab.finance_cheques where id=$1',[chequeId])).rows[0];
  assert.equal(Number(outgoing.amount),1850);
  assert.equal(outgoing.beneficiary,(await rows())[0].customer);
  const preview={ids:[voucher.id],signedEvidence:true};
  assert.equal((await f.req('GET',api+'receipt-batches/'+batch.id)).chequeId,batch.chequeId);
  const staff=await f.employee();
  await f.req('POST','/api/users/'+staff.id+'/grants',{action:'ledger_voucher_approve',scope:{type:'company',id:co},delegable:false});
  for(const action of ['ledger_view','ledger_export','ledger_report','ledger_cheques','finance_view','bank_view'])await f.req('POST','/api/users/'+staff.id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
  await f.login(staff.username,staff.password);
  const limited=await f.req('GET',api+'workbench?companyId='+co);
  assert.deepEqual(limited.refunds,[]);
  assert.deepEqual(limited.finance_vouchers,[]);
  assert.deepEqual(limited.receipts,[]);
  assert.deepEqual((await f.req('GET',api+'invoices?companyId='+co)).rows,[]);
  await f.req('GET',api+'invoices/'+loan.id+'/details?companyId='+co,undefined,404);
  await f.req('GET',api+'receipt-batches/'+batch.id,undefined,403);
  const book=await f.req('GET','/api/finance/workbench?companyId='+co);
  assert.ok(!book.cheques.some((r:any)=>[batch.chequeId,chequeId].includes(r.id)));
  for(const kind of ['vouchers','receivables','cheques'])for(const format of ['json','print','csv','excel'])
   await f.req('GET',api+'reports?companies='+co+'&from=2020-01-01&to=2099-01-01&kind='+kind+'&format='+format,undefined,403);
  for(const type of ['PV','RV','Invoice'])assert.equal((await f.req('GET',api+'package/documents?companyId='+co+'&type='+type)).rows.length,0);
  await f.req('GET',pdf+'export',undefined,403);
  await f.req('GET',statement,undefined,404);
  await f.req('GET',api+'workbench?companyId='+f.co2,undefined,403);
  await f.req('POST',pv+'approval-preview',preview,403);
  await f.login();
  const approved=await f.req('POST',pv+'approval-preview',preview);
  await f.req('POST',pv+'approval-confirm',{batchId:approved.id,digest:approved.digest,confirm:true});
  const settle={effectiveOn:day,bankConfirmation:'Bank paid'};
  await f.req('POST',pv+voucher.id+'/settle',settle,409);
  await f.req('POST',pv+voucher.id+'/delivery',{reference:'Customer acknowledgment 1'});
  await f.req('POST',pv+voucher.id+'/settle',settle);
  await f.req('POST',pv+voucher.id+'/settle',settle,409);
  await f.req('POST',pv+'refund',issue,409);
  const snapshot=async()=> (await f.admin.query(`select
   (select count(*) from ab.finance_entries) entries,(select count(*) from ab.finance_custody_moves) custody,
   (select count(*) from ab.finance_vouchers) vouchers,(select count(*) from ab.finance_allocation_reversals) reversals,
   (select status from ab.finance_cheques where id=$1) incoming`,[batch.chequeId])).rows[0];
  const paidState=await snapshot();
  await resolve(batch.chequeId,'Returned',409);
  assert.deepEqual(await snapshot(),paidState);
  await f.req('POST',pv+'refund',issue,409);
  assert.equal(await balance(work),0);
  assert.equal(await balance(f.accounts.expense.charts[co]),0);
  assert.equal(await balance(f.accounts.income.charts[co]),1150);
  assert.equal(await balance(f.accounts.work.charts[f.co2]),0);
  assert.equal((await rows())[0].status,'Paid');
  const history=(await f.req('GET','/api/customers/'+f.client+'/overview')).refunds;
  assert.equal(history.length,1);
  assert.equal(history[0].outgoing,'OUT-1850');
  assert.equal(history[0].incoming,request.cheque.number);
  assert.equal(history[0].invoices.length,1);
  assert.equal(history[0].voucherId,voucher.id);
  const generic={nameAr:'أمانة اختبار',nameEn:'Synthetic deposit',category:'general',invoice:true,receipt:true,payment:true,
   refundable:true,companyIds:[co],methods:['manual'],receivableId:f.accounts.ar.id,revenueId:f.accounts.work.id,expenseId:f.accounts.work.id,payableId:f.accounts.work.id};
  await f.req('POST',api+'items',{...generic,revenueId:f.accounts.income.id},422);
  const other=await f.req('POST',api+'items',generic);
  await f.bill('50',other.id);
  const returned=await f.req('POST',api+'collections/register',{...request,refundInvoice:undefined,amount:'50',groups:[group(other.id,'50')],cheque:{...request.cheque,number:'RETURN'}});
  await resolve(returned.chequeId,'Collected');
  const pending=await f.req('POST',pv+'refund',{...issue,receiptId:returned.receipts[0].id,amount:'50'});
  await resolve(returned.chequeId,'Returned',409);
  await f.req('POST',pv+pending.id+'/cancel',{effectiveOn:day,reason:'Return before payment'});
  await resolve(returned.chequeId,'Returned');
  await f.req('POST',pv+'refund',{...issue,receiptId:returned.receipts[0].id,amount:'50'},409);
  assert.equal((await rows()).find((x:any)=>x.id===returned.receipts[0].id).state,'Returned');
 }finally{await f.close();}
});

test('Customer isolation covers installment and adjustment reports before rendering or export',async()=>{
 const f=await ledgerFixture();
 try{
  const co=f.co1,staff=await f.employee(),invoice=await f.bill('45');
  const row=(await f.admin.query('select * from ab.vehicle_invoices where id=$1',[invoice.id])).rows[0];
  const id=randomUUID();
  await f.admin.query(`insert into ab.vehicle_invoices(id,tenant_id,company_id,customer_id,invoice_number,kind,source_key,due_on,amount,currency,payload_cipher,created_by)
    values($1,$2,$3,$4,900001,'finance','scope-fixture',$5,45,'AED',$6,$7)`,[id,f.org.tenant,co,row.customer_id,f.date,row.payload_cipher,f.org.user]);
  await f.admin.query(`insert into ab.vehicle_invoice_adjustments(id,tenant_id,company_id,invoice_id,kind,amount,payload_cipher,created_by)
    values($1,$2,$3,$4,'waiver',1,$5,$6)`,[randomUUID(),f.org.tenant,co,id,row.payload_cipher,f.org.user]);
  const url='/api/ledger/reports?companies='+co+'&from=2020-01-01&to=2099-01-01&kind=';
  for(const kind of ['installments','adjustments'])assert.ok(JSON.stringify(await f.req('GET',url+kind)).includes(id));
  for(const action of ['ledger_view','ledger_export','ledger_report'])await f.req('POST','/api/users/'+staff.id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
  await f.login(staff.username,staff.password);
  for(const kind of ['installments','adjustments'])for(const format of ['json','print','csv','excel'])
   await f.req('GET',url+kind+'&format='+format,undefined,403);
 }finally{await f.close();}
});

test('AB-016 detailed financial sources are denied before search, paging and every export format',async()=>{
 const f=await ledgerFixture();
 try{
  const co=f.co1,staff=await f.employee(),bank=await f.bank(),api='/api/ledger/';
  const tax=await f.req('POST',api+'accounts',{code:'scope-tax',nameAr:'حساب اختبار',nameEn:'Test liability',kind:'liability',companyIds:[co],currency:'AED'});
  const item=await f.req('POST',api+'items',{code:'scope-sale',nameAr:'بند اختبار',nameEn:'Test sales',category:'vat',priority:100,
   companyIds:[co],invoice:true,receipt:true,payment:false,methods:['manual'],receivableId:f.accounts.ar.id,revenueId:f.accounts.income.id,taxRate:'5',taxAccountId:tax.id});
  const invoice=await f.bill('105',item.id);
  await f.bill('80');const receipt=(await f.collection('40')).receipts[0];
  const dep=await f.req('POST',api+'deposits',{companyId:co,bankAccountId:bank.id,currency:'AED',amount:'20',effectiveOn:f.date,documentVersionId:await f.proof(),reference:'SCOPE-AB016'});
  await f.req('POST',api+'deposits/'+dep.id+'/confirm',{confirmedAmount:'20',effectiveOn:f.date,bankConfirmation:'Synthetic',accountAndDateVerified:true});
  const url=api+'reports?companies='+co+'&from=2020-01-01&to=2099-12-31&kind=';
  const kinds=['ledger','journal','cashflow','vat','kpi','deposits'];
  for(const kind of kinds)assert.ok((await f.req('GET',url+kind)).rows.length,kind);
  for(const action of ['ledger_view','ledger_export','ledger_report','ledger_journal_create','ledger_audit','finance_view','finance_sensitive','bank_view','finance_export','finance_print'])
   await f.req('POST','/api/users/'+staff.id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
  await f.login(staff.username,staff.password);
  for(const format of ['json','print','csv','excel']){
   for(const kind of kinds)await f.req('GET',url+kind+'&full=true&search=missing&format='+format,undefined,403);
   const bankReport=await f.req('GET','/api/finance/report?companyId='+co+'&full=true&format='+format);
   assert.equal(bankReport.rows.length,0);
  }
  const book=await f.req('GET',api+'workbench?companyId='+co);
  assert.ok(!JSON.stringify(book.finance_journals).includes(invoice.id));
  assert.ok(!JSON.stringify(book.finance_kpi_facts).includes(receipt.id));
  await f.req('GET',api+'custody/details?companyId='+co+'&holderId='+f.org.user,undefined,403);
  await f.req('GET',url.replace(co,f.co2)+'journal',undefined,403);
  await f.login();
  await f.req('POST','/api/users/'+staff.id+'/grants',{action:'customer_view',scope:{type:'company',id:co},delegable:false});
  await f.login(staff.username,staff.password);
  for(const kind of kinds)assert.ok((await f.req('GET',url+kind)).rows.length,kind);
 }finally{await f.close();}
});
