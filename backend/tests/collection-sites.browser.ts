import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
const f=await businessCentersFixture();
const origin='http://127.0.0.1:3664';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const server=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await server.listen({host:'127.0.0.1',port:3664});
 try{
  const p=await browser.newPage();
  p.setDefaultTimeout(6000);
  await p.goto(origin);
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');
  await p.locator('.stats-grid').waitFor();
  await p.locator('[data-page=financialManagement]').evaluate(el=>(el as HTMLElement).click());
  await p.selectOption('#ld-company',f.co1);
  await p.click('.ld-navigation [data-ld="tab"][data-id="custody"]');
  const setup=p.locator('[data-ld-form="site"]');
  await setup.locator('..').locator('summary').first().click();
  await setup.locator('[name=name]').fill('Synthetic office');
  const box=setup.locator('[name=companyIds][value="'+f.co1+'"]');
  assert.equal(await setup.locator('[name=companyIds]:checked').count(),0);
  await box.check();
  await setup.locator('[name=receiverId]').selectOption(f.org.user);
  const post=p.waitForResponse(r=>r.url().endsWith('/custody/sites')&&r.request().method()==='POST');
  await setup.locator('[type=submit]').click();
  const response=await post;
  assert.equal(response.status(),200);
  const saved=await response.json();
  assert.deepEqual(saved.companyIds,[f.co1]);
  const form=p.locator('[data-ld-form=handover]');
  await form.locator('..').locator('summary').first().click();
  assert.equal(await form.locator('[name=siteId]').inputValue(),saved.siteId);
  assert.ok(await form.locator('[type=submit]').isDisabled());
  for(const width of [1366,768,390]){
   await p.setViewportSize({width,height:900});
   assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await setup.locator('..').locator('summary').first().click();
  await setup.locator('[name=previousId]').selectOption(saved.id);
  assert.ok(await box.isChecked());
  assert.equal(await setup.locator('[name=name]').inputValue(),'Synthetic office');
  assert.equal(await setup.locator('[name=receiverId]').inputValue(),f.org.user);
  console.log('PASS AB-019 site setup, explicit companies, direct deposit and revision');
 }finally{await server.close();}
}finally{await browser.close();await f.close();}
