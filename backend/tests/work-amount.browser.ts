// Standalone isolated fixture. No remote database or real credentials.
import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {personnelFixture} from './personnel-fixture.js';
import {build} from '../src/app.js';

const f=await personnelFixture();
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE});
const origin='http://127.0.0.1:3591';

  for(const path of ['016_marketing','022_contracting_companies'])await f.admin.query(await readFile('supabase/additive/'+path+'.sql','utf8'));
  const companyId=f.co1;
  await f.req('POST','/api/contracting-companies',{companyId,nameAr:'شركة اختبار',nameEn:'External payer',licenseNumber:'WA01',licenseAuthority:'Synthetic',contacts:[{name:'Test',phone:'+971500000000',primary:true}]});
 const car=async(plate:string,companyId=f.co1)=>(await f.register((await f.request({financeType:'cash',companyId})).id,{plate})).id;
 const first=await car('WORK-11'),second=await car('WORK-22'),another=await car('WORK-33',f.co2);
 await f.bill('20',f.items.loan,{vehicleId:first});
 const target=await f.bill('40',f.items.loan,{vehicleId:second});
const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
const p=await browser.newPage();
p.setDefaultTimeout(5500);
p.on('pageerror',err=>console.error(err.stack));
try{
 await app.listen({host:'127.0.0.1',port:3591});
 await p.goto(origin);
 await p.fill('#username',f.username);
 await p.fill('#password',f.password);
 await p.click('#login-form [type=submit]');
 await p.locator('.stats-grid').waitFor();
 await p.click('[data-page=financialManagement]');
 await p.locator('#ld-company').selectOption(f.co1);
 await p.click('[data-ld=tab][data-id=setup]');
 await p.locator('[data-fp-open="'+f.items.work_amount+'"]').locator('xpath=ancestor::tr').locator('td').first().click();
 const policy=p.locator('[data-ld-form=work-tax]');
 await policy.locator('../summary').click();
 await policy.locator('[name=definitionId]').selectOption(f.accounts.payable.id);
 await policy.locator('[name=companyIds][value="'+companyId+'"]').check();
 p.once('dialog',dialog=>dialog.accept());
 const saved=p.waitForResponse(r=>r.url().endsWith('/work-amount/tax-policy')&&r.request().method()==='POST');
 await policy.locator('[type=submit]').click();
 assert.equal((await saved).status(),200);
 await p.waitForFunction(()=>document.querySelector('[data-ld-form=work-tax] [name=companyIds][checked]'));
 const button=p.locator('.ld-navigation-group [data-id=collect] + [data-id=work]');
 await button.waitFor();
 assert.equal(await p.locator('.ld-navigation [data-id=work]').count(),1);
 assert.match(await button.innerText(),/مستحقات العمل/);
 await button.click();
 await p.selectOption('#wa-client',f.client!);
 await p.locator('#wa-vehicle').waitFor();
 assert.equal(await p.locator('#ld-company').isVisible(),false);
 assert.match(await p.locator('#wa-client option:checked').innerText(),/\d+ — /);
 await p.selectOption('#wa-vehicle',another);
 await p.waitForFunction(id=>(document.querySelector('#ld-company') as HTMLSelectElement)?.value===id,f.co2);
 assert.equal(await p.locator('#wa [data-ld=invoice-details]').count(),0);
 await p.selectOption('#wa-vehicle',second);
 await p.locator('#wa [data-wa=invoice]').waitFor({state:'attached'});
 assert.equal(await p.locator('#wa [data-ld=invoice-details]').first().getAttribute('data-id'),target.id);
 for(const locale of ['ar','en']){
  await p.evaluate(l=>(globalThis as any).setLocale(l),locale);
  for(const width of [1440,390]){
   await p.setViewportSize({width,height:860});
   await p.locator('#wa-vehicle').waitFor();
   assert.match(await p.locator('#wa-vehicle option:checked').innerText(),/WORK-22/);
   assert.equal(await p.locator('#wa [name=itemId],#wa [data-wa=invoice] [name=reference]').count(),0);
   const invoice=p.locator('[data-wa=invoice]');
   await invoice.locator('../summary').click();
   const tax=invoice.locator('[name=tax]');
   assert.equal(await tax.locator('option').count(),2);
   await invoice.locator('[name=amount]').fill('10000');
   await tax.selectOption('inclusive');
   assert.match(await invoice.locator('output').innerText(),/476\.19.*9523\.81/);
   await tax.selectOption('none');
   assert.match(await invoice.locator('output').innerText(),/0\.00.*10000\.00/);
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await invoice.locator('../summary').click();
  }
 }
 await p.evaluate("setLocale('ar')");
 async function send(action:string,values:Record<string,string>){
  const form=p.locator('[data-wa='+action+']');
  await form.locator('../summary').click();
  if(action==='invoice'){
   await form.locator('[name=payerSearch]').fill('WA01');
   assert.equal(await form.locator('[name=payerId] option').count(),2);
   await form.locator('[data-add-payer]').click();
   const add=p.locator('[data-payer]');
   for(const [k,v] of Object.entries({nameAr:'شركة إضافية',nameEn:'Additional payer',licenseNumber:'NEW2',licenseAuthority:'Test'}))await add.locator('[name='+k+']').fill(v);
   await add.locator('[name=licenseNumber]').fill('WA01');
   await add.locator('[name=licenseAuthority]').fill('Synthetic');
   await add.locator('[type=submit]').click();
   await add.locator('[role=alert]').getByText(/مسجلة بالفعل/).waitFor();
   await add.locator('[name=licenseNumber]').fill('NEW2');
   await add.locator('[type=submit]').click();
   await add.waitFor({state:'detached'});
   assert.match(await form.locator('[name=payerId] option:checked').innerText(),/NEW2/);
   await form.locator('[name=proof]').setInputFiles({name:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 Synthetic file')});
  }
  for(const [name,value] of Object.entries(values)){
   const el=form.locator('[name="'+name+'"]');
   if(['itemId','tax','payerId','method'].includes(name))await el.selectOption(value||{index:1});
   else await el.fill(value);
  }
  if(action==='settlement')await form.locator('input[type=number]').last().fill('0');
  if(action==='receipt')await form.locator('[name=confirm]').check();
  const handle=await form.elementHandle();
  await form.locator('[type=submit]').last().click();
  await handle!.waitForElementState('hidden');
 }
 await send('invoice',{issuedOn:f.date,amount:'100',tax:'none'});
 await p.locator('#wa a[href*=documents]').waitFor();
 await send('receipt',{method:'cash',receivedOn:f.date,received:'100'});
 const key=await p.locator('[data-wa=settlement] input[type=number]').first().getAttribute('name');
 assert.equal(key,target.id);
 await send('settlement',{effectiveOn:f.date,[key!]:'25'});
 await p.locator('#wa').getByText(/WS-/).first().click();
 assert.match(await p.locator('#wa').innerText(),/75/);
 await p.evaluate("setLocale('en')");
 await p.setViewportSize({width:390,height:840});
 await p.locator('#wa').getByText(/Work Amount Settlement.*25/).first().waitFor();
 await p.click('[data-ld=work-rv]');
 await p.locator('dialog[open]').first().waitFor();
 await p.evaluate("document.querySelector('dialog[open]').close()");
 const settlement=p.locator('[data-wa=settlement]');
 if(!await settlement.isVisible())await settlement.locator('../summary').click();
 await settlement.locator('input[type=number]').first().fill('1');
 await settlement.locator('[value=complete]').click();
 await p.locator('#wa [data-ld=pv-edit]').first().click();
 const editor=p.locator('[data-ld-form=pv-edit]');
 await editor.waitFor();
 assert.match(await editor.innerText(),/No bank account is registered/);
 assert(await editor.locator('[type=submit]').isDisabled());
 if(process.env.AB_CAPTURE_19)await p.screenshot({path:'work/ui19/cheque.png'});
 const voucherId=await p.locator('#wa [data-ld=pv-edit]').first().getAttribute('data-id');
 await f.login();
 await f.bank(f.co2);
 const eligible=await f.bank(companyId);
 await p.setViewportSize({width:1440,height:900});
 await p.goto(origin);
 if(await p.locator('#username').isVisible()){
  await p.fill('#username',f.username);await p.fill('#password',f.password);await p.click('#login-form [type=submit]');
 }
 await p.click('[data-page=financialManagement]');
 await button.click();
 await p.selectOption('#wa-client',f.client!);
 await p.selectOption('#wa-vehicle',second);
 await p.locator('#wa [data-ld=pv-edit][data-id="'+voucherId+'"]').click();
 await editor.waitFor();
 assert.equal(await editor.locator('[name=bankAccountId]').inputValue(),eligible.id);
 assert.equal(await editor.locator('[name=bankAccountId] option:not([value=""])').count(),1);
 assert(await editor.locator('[type=submit]').isEnabled());
 if(process.env.AB_CAPTURE_19)await p.screenshot({path:'work/ui19/eligible.png'});
 console.log('PASS bilingual invoice, receipt, settlement and source document');
} catch(err){console.error((await p.locator('body').innerText()).slice(-740));throw err;}
finally{await browser.close();await app.close();await f.close();}
