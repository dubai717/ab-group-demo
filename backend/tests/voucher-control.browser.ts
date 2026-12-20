import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
const f=await businessCentersFixture();
const origin='http://127.0.0.1:3670';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const server=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await server.listen({host:'127.0.0.1',port:3670});
 try{
  const bank=await f.bank(),proof=await f.proof();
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
   await tab('vouchers');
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
   await p.setViewportSize({width:390,height:900});
   const create=p.locator('[data-ld-form=voucher]');
   await create.locator('..').locator('summary').click();
   await create.locator('[name=itemId]').selectOption(f.items.expense);
   await create.locator('[name=amount]').fill('75');
   await create.locator('[name=beneficiary]').fill('Synthetic supplier');
   await create.locator('[name=reason]').fill('Synthetic manual');
   await create.locator('[name=bankAccountId]').selectOption(bank.id);
   await create.locator('[name=chequeNumber]').fill('PV-023-M');
   await create.locator('[name=documentVersionId]').selectOption(proof);
   await submit('[data-ld-form=voucher] [type=submit]','/vouchers/save');
   const id=await p.locator('[data-ld=pv-reject]').first().getAttribute('data-id');
   await action('pv-reject',{},'/vouchers/'+id+'/reject');
   await p.locator('[data-ld=pv-approve]').waitFor({state:'detached',timeout:4000});
   assert.equal(await p.locator('[data-ld=pv-approve]').count(),0);
   await action('pv-edit',{amount:'80',beneficiary:'Edited supplier'},'/vouchers/save');
   await submit('[data-ld=pv-approve]','/vouchers/approval-preview');
   assert.match(await p.locator('#pv-review').innerText(),/Edited supplier/);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await p.locator('[name=signedEvidence]').check();
   await submit('[data-ld=approval-confirm]','/vouchers/approval-confirm');
   await p.locator("[data-ld=pv-approve]").waitFor({state:"detached"});
   const manual=await f.admin.query("select status,amount::text,operation_id from ab.finance_vouchers where status='Approved'");
   assert.deepEqual(manual.rows,[{status:'Approved',amount:'80.000',operation_id:null}]);
   console.log('PASS AB-023 mobile save, return, edit, single approval and no bank clearing');

 }finally{await server.close();}
}finally{await browser.close();await f.close();}
