import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
import {today} from '../src/vehicle-domain.js';
const f=await businessCentersFixture(),origin='http://127.0.0.1:3674';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const server=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await server.listen({host:'127.0.0.1',port:3674});
 try{
  const bank=await f.bank();
  await f.bill('150');await f.collection('150');
  const p=await browser.newPage();
  const errors:string[]=[];p.on('pageerror',e=>errors.push(e.message));
  p.on('response',r=>{if(r.status()>=400)console.log(r.status(),r.url().split('?')[0]);});
  p.setDefaultTimeout(12000);
  await p.goto(origin);
  await p.fill('#username',f.username);await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');await p.locator('.stats-grid').waitFor();
  await p.locator('[data-page=financialManagement]').evaluate(el=>(el as HTMLElement).click());
  await p.selectOption('#ld-company',f.co1);
  await p.click('.ld-navigation [data-ld=tab][data-id=deposits]');
  for(const [lang,width] of [['en',1366],['ar',390]] as const){
   await p.setViewportSize({width,height:950});
   await p.evaluate(lang=>(window as any).setLocale(lang),lang);
   await p.locator('[data-cr-deposits]').waitFor();
   const form=p.locator('[data-ld-form=deposit]');
   if(!await form.isVisible())await form.locator('..').locator('summary').click();
   assert.equal(await form.locator('[name=bankAccountId]').inputValue(),bank.id);
   assert.equal(Number(await form.locator('[name=amount]').inputValue()),lang==='ar'?100:150);
   assert.equal(await form.locator('[name=currency]').count(),0);
   const ref='QA-'+lang.toUpperCase()+'-022';
   const pdf=await PDFDocument.create();pdf.addPage([1200,400]).drawText('Bank: Synthetic Amount: 50 Reference: '+ref+' '+today()+' AE070331234567890123456',{size:11});
   await form.locator('[name=amount]').fill('50');
   await form.locator('[name=reference]').fill(ref);
   await form.locator('[name=slip]').setInputFiles({name:'deposit.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});
   await form.locator('[data-ld=deposit-review]').click();
   await form.locator('[data-deposit-review]').filter({hasText:lang==='ar'?'تطابقت':'Slip matched'}).waitFor();
   assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
   await form.screenshot({path:'work/ab022-'+lang+'.png'});
   const saved=p.waitForResponse(r=>r.url().endsWith('/api/ledger/deposits')&&r.request().method()==='POST');
   await form.locator('[type=submit]').click();assert.equal((await saved).status(),200);
   await p.locator('[data-cr-deposits]').getByText(ref,{exact:true}).first().waitFor();
   await p.fill('[data-cr-search]',ref);
   assert.equal(await p.locator('[data-cr-deposits] tbody tr').count(),1);
   await p.fill('[data-cr-search]','');
   const values=p.locator('[data-deposit-summary] .deposit-values').first();
   assert.equal(await values.locator('dd').count(),7);
   assert.ok(await values.evaluate(el=>[el,...el.querySelectorAll('*')].every(n=>n.scrollWidth<=n.clientWidth+2)));
   await p.locator('[data-deposit-summary]').screenshot({path:'work/ab022-summary-'+lang+'.png'});
   if(lang==='ar')assert.doesNotMatch(await p.locator('body').innerText(),/\bconfirmed\b|awaitingBank|slipMatched/i);
  }
  assert.deepEqual(errors,[]);
  assert.equal((await f.admin.query('select count(*) from ab.finance_deposits')).rows[0].count,'2');
  console.log('PASS AB-022 en 1366 and ar 390 deposit UI, upload once, review, partial amounts, search');
 }finally{await server.close();}
}finally{await browser.close();await f.close();}
