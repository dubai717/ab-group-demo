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
 await f.bill("40");
await f.app.close();
const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
const p=await browser.newPage();
p.setDefaultTimeout(5500);
p.on('pageerror',err=>console.error(err.message));
try{
 await app.listen({host:'127.0.0.1',port:3591});
 await p.goto(origin);
 await p.fill('#username',f.username);
 await p.fill('#password',f.password);
 await p.click('#login-form [type=submit]');
 await p.locator('.stats-grid').waitFor();
 await p.click('[data-page=financialManagement]');
 await p.locator('#ld-company').selectOption(f.co1);
 const button=p.locator('.ld-navigation-group [data-id=collect] + [data-id=work]');
 await button.waitFor();
 assert.equal(await p.locator('.ld-navigation [data-id=work]').count(),1);
 assert.match(await button.innerText(),/مستحقات العمل/);
 await button.click();
 await p.selectOption('#wa-client',f.client!);
 async function send(action:string,values:Record<string,string>){
  const form=p.locator('[data-wa='+action+']');
  await form.locator('../summary').click();
  for(const [name,value] of Object.entries(values)){
   const el=form.locator('[name="'+name+'"]');
   if(['itemId','tax','payerId','method'].includes(name))await el.selectOption(value||{index:1});
   else await el.fill(value);
  }
  await form.locator('[name=confirm]').check();
  const handle=await form.elementHandle();
  await form.locator('[type=submit]').click();
  await handle!.waitForElementState('hidden');
 }
 await send('invoice',{payerId:'',itemId:f.items.work_amount,reference:'UI-1',issuedOn:f.date,amount:'100',tax:'none'});
 await send('receipt',{method:'cash',receivedOn:f.date,reference:'UI-2',amount:'100'});
 const key=await p.locator('[data-wa=settlement] input[type=number]').getAttribute('name');
 await send('settlement',{reference:'UI-3',effectiveOn:f.date,[key!]:'25'});
 await p.locator('#wa').getByText(/WS-/).click();
 assert.match(await p.locator('#wa').innerText(),/75/);
 await p.evaluate("setLocale('en')");
 await p.setViewportSize({width:390,height:840});
 await p.locator('#wa').getByText(/Work Amount Settlement.*25/).first().waitFor();
 await p.click('[data-ld=work-rv]');
 await p.locator('dialog[open]').first().waitFor();
 console.log('PASS bilingual invoice, receipt, settlement and source document');
} catch(err){console.error((await p.locator('body').innerText()).slice(-740));throw err;}
finally{await browser.close();await app.close();await f.close();}
