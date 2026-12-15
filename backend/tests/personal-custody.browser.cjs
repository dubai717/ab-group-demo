const {chromium}=require('playwright'),assert=require('node:assert/strict');
module.exports=async function verify(employee,origin,complete){
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await browser.newPage();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const login=await p.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username:employee.username,password:employee.password}});
  assert.equal(login.status(),200);
  for(const state of ['before','after']){
   if(state==='after')await complete();
   await p.goto(origin);
   const panel=p.locator('#central-dashboard .custody-panel');
   await panel.waitFor({timeout:16000});
   for(const lang of ['ar','en'])for(const width of [1440,390]){
    await p.setViewportSize({width,height:960});
    await p.evaluate(lang=>setLocale(lang),lang);
    const ar=lang==='ar';
    await panel.getByText(ar?'عهدتي المالية':'My financial custody',{exact:true}).waitFor();
    if(state==='before'){
     const row=panel.locator('tbody tr');
     assert.equal(await row.count(),1);
     for(const label of [ar?'طلب 7':'Request 7','10,000.00 AED',ar?'بولحية للنقل':'Boulahia Transport'])assert.ok((await row.innerText()).includes(label));
    }else{
     assert.equal(await panel.locator('tbody tr').count(),0);
     await panel.getByText(ar?'لا توجد عهدة قائمة':'No outstanding custody',{exact:true}).waitFor();
    }
    assert.ok(await panel.evaluate(x=>x.scrollWidth<=x.clientWidth+1));
    await p.waitForLoadState('networkidle');
    await panel.screenshot({path:'work/personal-'+state+'-'+lang+'-'+width+'.png'});
   }
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
};
