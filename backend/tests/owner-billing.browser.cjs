const {chromium}=require('playwright'),assert=require('node:assert/strict');
module.exports=async function verify(f,origin,id){
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await browser.newPage({viewport:{width:1440,height:980}});
  p.setDefaultTimeout(10000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const login=await p.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username:f.username,password:f.password}});
  assert.equal(login.status(),200);
  await p.goto(origin);await p.locator('.stats-grid').waitFor();
  await p.evaluate(()=>setLocale('ar'));
  await p.evaluate(id=>VehicleUI.openNotification(id),id);
  const box=p.locator('[data-owner-billing]');
  await box.waitFor();
  await p.waitForLoadState('networkidle');
  await box.screenshot({path:'work/start-billing.png'});
  await box.getByRole('button',{name:'بدء الفوترة'}).click();
  await box.locator('[data-schedule] tbody tr').first().waitFor();
  const date=box.locator('input[type=date]');
  await date.fill('2026-04-01');
  await box.locator('tbody tr').first().getByText('01/04/2026',{exact:true}).waitFor();
  assert.equal(await box.locator('tbody tr').count(),10);
  await date.blur();
  assert.equal(await box.locator('tbody td').first().innerText(),'1');
  await box.screenshot({path:'work/billing-plan.png'});
  await box.locator('[data-confirm-billing]').click();
  await box.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
};
