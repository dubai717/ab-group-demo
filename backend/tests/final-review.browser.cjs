const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const f=require('../../work/personnel-directory-browser-fixture.json');
assert.equal(f.origin,"http://127.0.0.1:3610");
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await browser.newPage();
  p.setDefaultTimeout(6000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(f.origin);
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');
  await p.waitForSelector('.stats-grid');
  assert.ok(await p.evaluate(async()=>Date.parse((await ABCentral.api("bootstrap")).sessionExpiresAt)>Date.now()));
  const staff=await p.evaluate(async companyId=>{
   const api=ABCentral.api;
   const rows=(await api('personnel/departments')).rows;
   const unit=rows.find(d=>d.typeCode==='PR'&&d.scope==='group')||await api('personnel/departments','POST',{companyId,scope:'group',typeCode:'PR'},crypto.randomUUID());
   return api('personnel/employees','POST',{companyId,departmentId:unit.id,nameAr:'موظف اصطناعي',nameEn:'Synthetic QA',jobTitle:'QA',hiredOn:'2025-01-01'},crypto.randomUUID());
  },f.companyId);
  await p.click('[data-page=personnel]');
  await p.locator('[data-hr=open][data-id="'+staff.id+'"]').locator('xpath=ancestor::tr[1]').click();
  await p.click('[data-hr=edit]');
  await p.waitForFunction(()=>document.activeElement?.id==="hr-form"&&document.activeElement.getBoundingClientRect().top<350);
  for(const width of [1366,768,390]){
   await p.setViewportSize({width,height:850});
   await p.evaluate(()=>WorkspaceUI.revealEditor('#hr-form'));
   await p.waitForFunction(()=>document.activeElement?.id==='hr-form'&&document.activeElement.getBoundingClientRect().top<350);
  }
  let guideWrites=0;
  p.on('request',r=>{if(r.method()==='POST')guideWrites++;});
  for(const locale of ['ar','en']){
   await p.evaluate(lang=>setLocale(lang),locale);
   await p.click('[data-current-guide]');
   const help=p.locator('#current-guide');
   await help.waitFor();
   assert.match(await help.innerText(),locale==='ar'?/الحقول المطلوبة/:/required fields/);
   assert.doesNotMatch(await help.innerText(),/IBAN|الآيبان|Synthetic QA/);
   assert.ok(await help.locator('svg').count()>0);
   await help.screenshot({path:"work/guide-10-"+locale+".png"});
   await help.locator('li button').first().click();
   await help.waitFor({state:'detached'});
   assert.ok(await p.evaluate(()=>document.activeElement.getAnimations().length>0));
   const guide=p.locator('#guide-step');
   await guide.waitFor();
   await p.waitForTimeout(2500);
   assert(await p.locator('#guide-target').isVisible());
   const navigation=guide.locator('button');
   if(await navigation.nth(1).isEnabled()){
    await navigation.nth(1).click();
    await p.waitForFunction(()=>document.querySelector('#guide-step strong')?.textContent.includes('2 /'));
    await navigation.first().click();
    await p.waitForFunction(()=>document.querySelector('#guide-step strong')?.textContent.includes('1 /'));
   }
   await navigation.last().click();
   assert.equal(await p.locator('#guide-target').count(),0);
   assert.equal(guideWrites,0);
   await p.evaluate(()=>document.getAnimations().forEach(a=>a.cancel()));
   // Revocation after the dialog opens must also invalidate the highlight.
   await p.click('[data-current-guide]');
   await help.waitFor();
   await p.route('**/api/bootstrap',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),grants:[],actor:null}});
   },{times:1});
   await help.locator('li button').first().click();
   await help.waitFor({state:'detached'});
   assert.equal(await p.evaluate(()=>document.getAnimations().filter(a=>a.effect?.getTiming().duration===2400).length),0);
   await p.route('**/api/bootstrap',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),grants:[{action:'changed'}]}});
   },{times:1});
   await p.click('[data-current-guide]');
   await help.waitFor();
   assert.match(await help.innerText(),locale==='ar'?/تغيرت الصلاحيات/:/Access changed/);
   assert.equal(await help.locator('li button').count(),0);
   await p.keyboard.press('Escape');
   await help.waitFor({state:'detached'});
  }
  // Controlled DOM inventory of all registered guide groups, without triggering business actions.
  await p.evaluate(()=>{
   const fixture=document.createElement('section');fixture.id='guide-inventory';
   fixture.innerHTML='<button data-hr="new"></button><button data-hr="departments"></button><button data-hr="edit"></button><button data-bk="new"></button><button data-hr="new-task"></button><input type="search"><button data-cr="pay"></button><button data-ld="refund"></button><button data-ld="delivery"></button><div id="fp-priority"><button data-fp="down"></button></div>'+
    '<button data-ws="vehicle" data-value="requests"></button><button data-report="build"></button><button data-received-agent-reports></button><input type="checkbox" data-pv-company="all">'+
    ['pv-edit','pv-reject','pv-approve','approval-confirm'].map(k=>'<button data-ld="'+k+'"></button>').join('')+
    ['invoice','deposit','handover','voucher','site','approval'].map(k=>'<div data-ld-form="'+k+'"><button type="submit"></button></div>').join('');
   document.body.append(fixture);
  });
  await p.click('[data-current-guide]');
  await p.waitForSelector('#current-guide');
  assert.equal(await p.locator('#current-guide li button').count(),25);
  await p.keyboard.press('Escape');
  await p.evaluate(()=>document.querySelector('#guide-inventory').remove());
  console.log('PASS AB-008 all 25 guide groups, changed grants at open and before highlight');
  const name=p.locator('#hr-form [name=nameEn]');
  await name.fill('Unsaved sample');
  await p.context().clearCookies();
  let writes=0;
  p.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/personnel/employees/'))writes++;});
  assert.equal(await p.evaluate(id=>ABCentral.api('personnel/employees/'+id,'POST',{},crypto.randomUUID()).catch(e=>e.status),staff.id),401);
  await p.fill('#central-session-ended input',f.password);
  await p.click('#central-session-ended [type=submit]');
  await p.waitForSelector('#central-session-ended',{state:'detached'});
  assert.equal(await name.inputValue(),'Unsaved sample');
  assert.equal(writes,1);
  await p.route('**/api/personnel/employees/'+staff.id,route=>route.abort(),{times:1});
  assert.equal(await p.evaluate(id=>ABCentral.api('personnel/employees/'+id,'POST',{},crypto.randomUUID()).then(()=>false,()=>true),staff.id),true);
  assert.equal(await name.inputValue(),'Unsaved sample');
  const unchanged=await p.evaluate(id=>ABCentral.api('personnel/employees/'+id),staff.id);
  assert.equal(unchanged.nameEn,'Synthetic QA');
  assert.equal(writes,2);
  // Let the real server commit. Drop only the response, then explicitly retry with the identical key.
  const path='personnel/employees/'+staff.id;
  const token=crypto.randomUUID();
  const body={companyId:f.companyId,departmentId:unchanged.departmentId,nameAr:'موظف اصطناعي',nameEn:'Confirmed once',jobTitle:'QA',hiredOn:'2025-01-01',revision:unchanged.revision};
  let committed;
  await p.route('**/api/'+path,async route=>{
   const response=await route.fetch();
   committed=await response.json();
   await route.abort();
  },{times:1});
  const submit=()=>p.evaluate(async a=>ABCentral.api(a.path,'POST',a.body,a.token).catch(()=>null),{path,body,token});
  assert.equal(await submit(),null);
  assert.equal(writes,3);
  const read=()=>p.evaluate(url=>ABCentral.api(url),path);
  const saved=await read();
  assert.equal(saved.revision,unchanged.revision+1,JSON.stringify(committed));
  assert.equal(saved.nameEn,'Confirmed once');
  assert.deepEqual(await submit(),committed);
  assert.equal((await read()).revision,saved.revision);
  assert.equal(writes,4);
  console.log('PASS AB-015 lost response after commit, explicit same-key retry, single revision');
  assert.deepEqual(errors,[]);
  console.log('PASS AB-013/015 focus, responsive widths, reauthentication, retained input, no replay');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
