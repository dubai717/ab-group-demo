import {chromium,type Page} from 'playwright';
import assert from 'node:assert/strict';
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
const f=await businessCentersFixture(),origin='http://127.0.0.1:3672';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await app.listen({host:'127.0.0.1',port:3672});
 try{
  const co=f.co1,day=f.date,bank=await f.bank(),proof=await f.proof();
  await f.bill('1000');await f.bill('150',f.items.commission);
  async function session(actions?:string[]){
   const account=actions?await f.employee():f;
   if(actions)for(const action of ['ledger_view','customer_view',...actions])
    await f.req('POST','/api/users/'+(account as {id:string}).id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
   const page=await browser.newPage();
   page.setDefaultTimeout(10000);
   await page.goto(origin);
   await page.fill('#username',account.username);
   await page.fill('#password',account.password);
   await page.click('#login-form [type=submit]');
   await page.locator('.stats-grid').waitFor();
   return page;
  }
  async function post(page:Page,path:string,body:any,status=200){
   const result=await page.evaluate(async({path,body})=>{
    try{return {status:200,data:await (window as any).ABCentral.api('ledger/'+path,'POST',body,crypto.randomUUID())};}
    catch(e:any){return {status:e.status,data:e.message};}
   },{path,body});
   assert.equal(result.status,status,path+' '+(typeof result.data==='string'?result.data:''));
   return result.data;
  }
  const collector=await session(['ledger_collect','ledger_invoice_create','bank_view']);
  const clerk=await session(['ledger_voucher_create','ledger_cheques','ledger_voucher_approve','bank_view','bank_view_documents']);
  const owner=await session(),delivery=await session(['ledger_cheques']),banker=await session(['ledger_cheques','ledger_settle','bank_view']);
  const group=(itemId:string,amount:string)=>({itemId,amount,vehicleId:null});
  const batch=await post(collector,'collections/register',{companyId:co,customerId:f.client,currency:'AED',method:'cheque',receivedOn:day,amount:'3000',
   cheque:{number:'IN-3000',bankAccountId:bank.id,issuedOn:day,dueOn:day,beneficiary:'Synthetic payer'},
   groups:[group(f.items.loan,'1000'),group(f.items.commission,'150')],refundInvoice:group(f.items.work_amount,'1850')});
  const resolve='cheques/'+batch.chequeId+'/resolve',clear={outcome:'Collected',effectiveOn:day,reason:'Bank test',bankConfirmation:'Synthetic reference'};
  await post(collector,resolve,clear,403);
  await post(banker,resolve,clear);
  const issue={companyId:co,receiptId:batch.receipts.find((r:any)=>r.itemId===f.items.work_amount).id,amount:'1850',issuedOn:day};
  const voucher=await post(clerk,'vouchers/refund',issue),pv='vouchers/'+voucher.id+'/';
  await post(clerk,pv+'prepare',{bankAccountId:bank.id,chequeNumber:'OUT-1850',issuedOn:day,dueOn:day,documentVersionId:proof});
  const preview={ids:[voucher.id],signedEvidence:true};
  await post(clerk,'vouchers/approval-preview',preview,403);
  const plan=await post(owner,'vouchers/approval-preview',preview);
  await post(owner,'vouchers/approval-confirm',{batchId:plan.id,digest:plan.digest,confirm:true});
  const settlement={effectiveOn:day,bankConfirmation:'Bank paid'};
  await post(banker,pv+'settle',settlement,409);
  await post(delivery,pv+'delivery',{reference:'Customer acknowledgment'});
  await post(delivery,pv+'settle',settlement,403);
  await post(banker,pv+'settle',settlement);
  await post(banker,pv+'settle',settlement,409);
  console.log('PASS AB-021 five isolated browser sessions, role checks and single settlement');
 }finally{await app.close();}
}finally{await browser.close();await f.close();}
