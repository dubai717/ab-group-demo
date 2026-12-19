const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const f=require('../../work/organization-security-browser-fixture.json');
assert.equal(f.origin,'http://127.0.0.1:3631');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await browser.newPage({viewport:{width:1366,height:900}});
  p.setDefaultTimeout(6000);
  await p.goto(f.origin);
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');
  await p.waitForSelector('.stats-grid');
  await p.evaluate(async f=>{
   const path='personnel/employees/'+f.employeeId;
   const staff=await ABCentral.api(path);
   if(!staff.userId)await ABCentral.api(path+'/login-link','POST',{userId:f.user.id,revision:staff.revision,confirm:true},crypto.randomUUID());
   await ABCentral.reload();
   setLocale('en');
  },f);
  if(!await p.locator('[data-page=users]').isVisible())await p.click('[data-sidebar-group=systemSettings]');
  await p.click('[data-page=users]');
  await p.click('[data-value=roles]');
  await p.selectOption('#permission-context-mode','department');
  await p.selectOption('#permission-context',f.groupId);
  assert.match(await p.locator('#permission-context option:checked').innerText(),/Group/);
  assert.equal(await p.locator('#permission-user option[value="'+f.user.id+'"]').count(),1);
  await p.selectOption('#permission-context',f.unitId);
  assert.equal(await p.locator('#permission-user option[value="'+f.user.id+'"]').count(),1);
  console.log('PASS AB-011 primary and additional HR unit filters');
  // Synthetic preview only. No template apply request.
  await p.route('**/api/job-permission-templates/plan',route=>route.fulfill({json:{
   planHash:'0'.repeat(64),employees:[{name:'Synthetic preview',userId:f.user.id,
    add:[f.companyId,f.otherCompany].map(companyId=>({companyId,action:'bank_create'})),
    revoke:[{companyId:f.otherCompany,action:'bank_edit'}]}]
  }}));
  await p.click('[data-job-templates]');
  await p.click('[data-job-template-form] [type=submit]');
  const impact=p.locator('[data-job-template-affected] details');
  await impact.locator('summary').click();
  assert.equal(await impact.locator('li').count(),2);
  assert.match(await impact.innerText(),/\+2 \/ −1/);
  await p.click('[data-job-template-cancel]');
  await p.click('[data-job-close]');
  console.log('PASS AB-014 grouped two-company preview');
  await p.click('[data-page=personnel]');
  await p.click('[data-hr=departments]');
  await p.locator('[data-hr=department-open][data-id="'+f.groupId+'"]').evaluate(el=>el.click());
  await p.click('[data-directory-edit]');
  const dialog=p.locator('dialog:visible').last();
  assert.ok(await dialog.locator('select[name=companyId]').isHidden());
  assert.equal(await dialog.locator('[name=nameEn]').inputValue(),'General administration');
  await dialog.locator('[name=description]').fill('Group responsibilities');
  await dialog.locator('[type=submit]').click();
  await p.waitForFunction(()=>!document.querySelector('dialog[open] textarea[name=description]'));
  assert.equal(await p.evaluate(async id=>(await ABCentral.api('personnel/departments')).rows.find(d=>d.id===id).description,f.groupId),'Group responsibilities');
  console.log('PASS AB-012 group profile readback');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
