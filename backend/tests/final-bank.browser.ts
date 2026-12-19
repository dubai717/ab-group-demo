import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
const f=await businessCentersFixture();
const origin='http://127.0.0.1:3662';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const user=await f.employee();
 await f.req('POST','/api/users/'+user.id+'/grants',{action:'bank_create',scope:{type:'company',id:f.co1},delegable:false});
 const server=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await server.listen({host:'127.0.0.1',port:3662});
 try{
  const p=await browser.newPage(),calls:string[]=[];
  p.setDefaultTimeout(6000);
  p.on('request',r=>{if(r.url().includes('/api/bank-accounts'))calls.push(r.method());});
  await p.goto(origin);
  await p.fill('#username',user.username);
  await p.fill('#password',user.password);
  await p.click('#login-form [type=submit]');
  const bank=p.locator('[data-page=bankAccounts]');
  await bank.waitFor({state:'attached'});
  if(!await bank.isVisible())await p.click('[data-sidebar-group=systemSettings]');
  await bank.click();
  await p.click('[data-bk=new]');
  await p.selectOption('#bk-companyId',f.co1);
  assert.ok(await p.locator('#bk-openingBalance').isHidden());
  for(const k of ['bankId','purposeId'])if(!await p.inputValue('#bk-'+k))await p.selectOption('#bk-'+k,{index:1});
  for(const [k,v]of Object.entries({accountName:'Synthetic IBAN',accountNumber:'SYNTHETIC10',openedAt:'2026-01-01',iban:'AE070331234567890123456'}))await p.fill('#bk-'+k,v);
  await p.click('#bk-account-form [type=submit]');
  await p.locator('#bk-account-form').waitFor({state:'detached'});
  assert.deepEqual(calls,['POST']);
  assert.equal(await p.locator('[data-bank-row]').count(),0);
  console.log('PASS AB-016 create-only staff, no balance, one write, no account readback');
 }finally{await server.close();}
}finally{await browser.close();await f.close();}
