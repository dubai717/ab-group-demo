import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {ledgerFixture} from './ledger-fixture.js';
import {build} from '../src/app.js';
const f=await ledgerFixture();
const origin='http://127.0.0.1:3663';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const server=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await server.listen({host:'127.0.0.1',port:3663});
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
  await p.click('.ld-navigation [data-ld="tab"][data-id="funds"]');
  const form=p.locator('[data-ld-form="group-cash-funds"]');
  await form.locator('..').locator('summary').first().click();
  for(const name of ['ceiling','threshold']){
   const input=form.locator('[name='+name+']');
   assert.equal(await input.inputValue(),'');
   assert.equal(await input.getAttribute('required'),null);
  }
  await form.locator('[name=name]').fill('');
  await form.locator('[type=submit]').click();
  const error=form.locator('.form-error-summary');
  await error.waitFor();
  for(const width of [1366,768,390]){
   await p.setViewportSize({width,height:900});
   const hints=form.locator('.field-error');
   assert.equal(await hints.count(),2);
   assert.ok(await hints.evaluateAll(els=>els.every(el=>el.clientWidth>el.clientHeight&&el.scrollWidth<=el.clientWidth)));
   const rect=await error.boundingBox();
   console.log(width,rect);
   assert.ok(rect&&rect.width>180&&rect.width>rect.height&&rect.x>=0&&rect.x+rect.width<=width);
  }
  await form.locator('[name=name]').fill('Synthetic cash');
  await form.locator('[name=definitionId]').selectOption(f.accounts.cash.id);
  const post=p.waitForResponse(r=>r.url().endsWith('/api/ledger/funds/group-defaults')&&r.request().method()==='POST');
  await form.locator('[type=submit]').click();
  const response=await post;
  assert.equal(response.status(),200);
  const {defaults}=await p.evaluate(()=>(window as any).ABCentral.api("ledger/funds/group-defaults"));
  assert.deepEqual([defaults.ceiling,defaults.threshold],[null,null]);
  console.log('PASS AB-018');
 }finally{await server.close();}
}finally{await browser.close();await f.close();}
