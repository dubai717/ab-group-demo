import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {businessCentersFixture} from './business-centers-fixture.js';
import {today} from '../src/vehicle-domain.js';
import {build} from '../src/app.js';
const f=await businessCentersFixture();
const origin='http://127.0.0.1:3670';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const server=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await server.listen({host:'127.0.0.1',port:3670});
 try{
  const bank=await f.bank(),proof=await f.proof();await f.bill("1000");await f.bill("150",f.items.commission);
  const p=await browser.newPage();
  p.setDefaultTimeout(16000);
  p.on("pageerror",e=>console.log("JS",e.message));p.on("response",r=>{if(r.status()>=400)console.log("HTTP",r.url().split("?")[0],r.status());});
  await p.goto(origin);
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');
  await p.locator('.stats-grid').waitFor();
  await p.locator('[data-page=financialManagement]').evaluate(el=>(el as HTMLElement).click());
  await p.selectOption('#ld-company',f.co1);
  const tab=async(id:string)=>{const el=p.locator('.ld-navigation [data-ld=tab][data-id="'+id+'"]');await el.click();await p.locator('.ld-navigation [aria-current=true][data-id="'+id+'"]').waitFor();};
  const checked=async(selector:string)=>{const el=p.locator(selector);await el.waitFor();console.log(selector,await el.evaluate(x=>[x.scrollWidth,x.clientWidth]));assert.ok(await el.evaluate(x=>x.scrollWidth<=x.clientWidth+2),selector+' overflow');return el;};
  for(const [lang,width] of [['en',390],['ar',1366]] as const){
   await p.setViewportSize({width,height:960});
   await p.evaluate(lang=>(window as any).setLocale(lang),lang);
   await tab('priorities');
   const priority=await checked('#fp-priority');
   const first=priority.locator('tbody tr').first();
   const before=await first.getAttribute('data-item');
   await first.locator('[data-fp=down]').click();
   assert.notEqual(await first.getAttribute('data-item'),before);
   await priority.screenshot({path:'work/priority-'+lang+'.png'});
   await tab('setup');
   await p.click('[data-fp=new-item]');
   const box=p.locator('dialog[open] [name=refundable]');
   const original=await p.locator("dialog[open] input[type=checkbox]:checked").evaluateAll(els=>els.map((x:any)=>x.name));
   await box.check();
   assert.ok(await p.locator('dialog[open] [name=payment]').isChecked());
   await box.uncheck();for(const name of ["invoice","receipt","payment"])await p.locator("dialog[open] [name="+name+"]").setChecked(original.includes(name));
   await p.locator('dialog[open] [data-cancel]').click();
   await tab('collect');
   await p.locator('[data-cr=pay]').first().click();
   const pay=await checked('[data-cr-payment]');
   assert.equal(await pay.locator('[name=mode],[name=overridePriority]').count(),0);
   await pay.locator('[name=amount]').fill('3000');
   const groups=pay.locator('[name^="allocation-"]');
   assert.equal(await groups.count(),2);
   for(const input of await groups.all()){
    assert.equal(await input.inputValue(),'');
    const text=await input.locator('..').innerText();
    await input.fill(text.includes('150')?'150':'1000');
   }
   await pay.locator('[data-refund-fields] summary').click();
   await pay.locator('[name=refundItemId]').selectOption(f.items.work_amount);
   await pay.locator('[name=refundAmount]').fill('1850');
   await pay.locator('[name=method]').selectOption('cheque');
   await pay.locator('[name=bankAccountId]').selectOption(bank.id);
   await pay.locator('[name=chequeNumber]').fill('TEST3000');
   await pay.locator('[name=beneficiary]').fill('Synthetic customer');
   assert.ok(await pay.evaluate((el:any)=>el.checkValidity()));
   await pay.locator('[type=submit]').scrollIntoViewIfNeeded();
   await p.locator('.ld-collection-dialog[open]').last().screenshot({path:'work/collection-'+lang+'.png'});
   if(lang==='en'){await p.keyboard.press('Escape');continue;}
   const response=p.waitForResponse(r=>r.url().endsWith('/collections/register')&&r.request().method()==='POST');
   await pay.locator('[type=submit]').click();
   const saved=await response;
   assert.equal(saved.status(),200);
   const batch=await saved.json();assert.equal(batch.receipts.length,3);
   await p.locator('dialog[open] [data-cr=line]').first().waitFor();
   await p.locator('.ld-collection-dialog[open]').screenshot({path:'work/batch-ar.png'});
   await p.keyboard.press('Escape');
   await tab('vouchers');
   assert.equal(await p.locator('[data-ld=refund]').count(),0);
   assert.equal(await p.locator('.ld-navigation [data-id=work]').count(),0);
   const submit=async(selector:string,path:string)=>{
    const done=p.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST');
    await p.locator(selector).first().click();
    const response=await done;
    assert.equal(response.status(),200,path+' '+(response.status()===200?'':await response.text()));
    await p.waitForLoadState('networkidle');
   };
   const action=async(name:string,fields:Record<string,string>,path:string)=>{
    await p.locator('[data-ld="'+name+'"]').first().click();
    const form='[data-ld-form="'+name+'"]';
    for(const [key,value] of Object.entries(fields)){
     const field=p.locator(form+' [name="'+key+'"]');
     if(await field.evaluate(el=>el.tagName==='SELECT'))await field.selectOption(value);
     else await field.fill(value);
    }
    await submit(form+' [type=submit]',path);
   };
   await tab('collect');
   await action('cheque-resolve',{outcome:'Collected',reason:'Bank test',bankConfirmation:'Synthetic bank reference'},'/cheques/'+batch.chequeId+'/resolve');
   await p.reload();await p.locator('.stats-grid').waitFor();await p.locator('[data-page=financialManagement]').evaluate(el=>(el as HTMLElement).click());
   await p.selectOption('#ld-company',f.co1);
   await tab('collect');
   await p.locator('[data-cr-receipts] [data-cr=batch][data-id="'+batch.id+'"]').click();
   const combined=p.locator('.ld-collection-dialog[open]');
   const number='RV-'+batch.receipts[0].number;
   assert.ok((await combined.innerText()).includes(number));
   await combined.screenshot({path:'work/cleared-batch-ar.png'});
   const count=async()=> (await f.admin.query('select count(*) n from ab.finance_entries')).rows[0].n;
   const entriesBefore=await count();
   for(const mode of ['export','print']){
    const response=p.waitForResponse(r=>r.url().includes('/forms/batch/'+batch.id+'?mode='+mode));
    const effect=mode==='export'?p.waitForEvent('download'):p.waitForEvent('popup');
    await combined.locator('[data-ledger-pdf='+mode+']').click();
    const doc=await (await response).json();
    assert.equal(doc.number,number);
    assert.equal(Buffer.from(doc.base64,'base64').subarray(0,4).toString(),'%PDF');
    const result=await effect;
    if('suggestedFilename' in result)assert.equal(result.suggestedFilename(),'batch-'+number+'.pdf');
    else await result.close();
   }
   assert.equal(await count(),entriesBefore);
   console.log('PASS AB-021 cleared batch clicked, print and download share reference, no extra entries');
   await p.keyboard.press('Escape');
   await tab('vouchers');
   const refund=p.locator('[data-ld=refund]');
   await refund.waitFor();await p.waitForLoadState('networkidle');
   await refund.scrollIntoViewIfNeeded();await p.screenshot({path:'work/refund-ar.png'});
   await refund.click();
   const form=p.locator('[data-ld-form=refund]');
   await form.locator('[name=bankAccountId]').selectOption(bank.id);
   await form.locator('[name=chequeNumber]').fill('TEST1850');
   await form.locator('[name=documentVersionId]').selectOption(proof);
   const issued=p.waitForResponse(r=>r.url().endsWith('/vouchers/save'));
   await p.locator('[data-ld-form=refund] button[type=submit]').click();
   assert.equal((await issued).status(),200);
   await refund.waitFor({state:'detached'});
   const voucher=await (await issued).json();
   const root='/vouchers/'+voucher.id+'/';
   assert.equal(await p.locator('[data-ld=prepare]').count(),0);
   await p.locator('[name=voucherId][value="'+voucher.id+'"]').check();
   await submit('[data-ld-form=approval] .primary-btn','/vouchers/approval-preview');
   await p.locator('[name=signedEvidence]').check();
   await submit('[data-ld=approval-confirm]','/vouchers/approval-confirm');
   await action('delivery',{reference:'Synthetic acknowledgment'},root+'delivery');
   await p.locator('[data-ld=settle]').first().waitFor();
   await p.screenshot({path:'work/delivered-ar.png'});
   await action('settle',{bankConfirmation:'Synthetic bank clearing'},root+'settle');
   await p.locator('[data-ld=settle]').waitFor({state:'detached'});
   const record=(await f.admin.query('select status,amount,operation_id from ab.finance_vouchers where id=$1',[voucher.id])).rows[0];
   assert.equal(record.status,'Paid');
   assert.equal(Number(record.amount),1850);
   assert.ok(record.operation_id);
   console.log('PASS AB-021 clicks through preparation, preview, approval, delivery and clearing');
  }
  console.log('PASS AB-020 + AB-021 en 390 / ar 1366, item, priority, grouped cheque and pending payout');
 }finally{await server.close();}
}finally{await browser.close();await f.close();}
