const {chromium}=require('playwright'),assert=require('node:assert/strict');
module.exports=async function verify(user,origin){
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await browser.newPage();
  p.setDefaultTimeout(12000);
  const errors=[];
  p.on('pageerror',e=>{console.log(e.message);errors.push(e.message)});
  const login=await p.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username:user.username,password:user.password}});
  assert.equal(login.status(),200);
  for(const locale of ['ar','en']){
   await p.goto(origin);await p.locator('.stats-grid').first().waitFor();
   await p.evaluate(lang=>setLocale(lang),locale);
   await p.waitForLoadState('networkidle');
   await p.evaluate(()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());MyWorkUI.openCollections()});
   const panel=p.locator('[data-collection-sections]');
   await panel.waitFor();
   assert.equal(await panel.locator('h5').count(),3);
   assert(!/\bnormal\b/.test(await panel.innerText()));
   for(const width of [1440,390]){
    await p.setViewportSize({width,height:980});
    await panel.locator('[data-work-open]').first().waitFor();
    await panel.screenshot({path:'work/collections-'+locale+'-'+width+'.png'});
   }
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
};
