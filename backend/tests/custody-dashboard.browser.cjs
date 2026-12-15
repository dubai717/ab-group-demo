// Opt in with AB_CUSTODY_BROWSER=1 on the local funding-balances cycle test.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
module.exports=async function verify(f,origin){
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  let storageState;
  for(const locale of ['ar','en'])for(const width of [1440,390]){
   const p=await browser.newPage({storageState,viewport:{width,height:960}});
   p.setDefaultTimeout(16000);
   const errors=[];
   p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
   if(!storageState){
    const login=await p.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username:f.username,password:f.password}});
    assert.equal(login.status(),200);
    storageState=await p.context().storageState();
   }
   await p.goto(origin);
   await p.locator('.stats-grid').waitFor();
   await p.evaluate(lang=>setLocale(lang),locale);
   const ar=locale==='ar',title=ar?'استكمال التسجيل والمستندات والفوترة #7':'Complete registration, documents and billing #7';
   const name=ar?'عبدالسلام':'Abdulsalam',company=ar?'بولحية للنقل':'Boulahia Transport';
   const shot=async(node,key)=>{
    await p.waitForLoadState('networkidle');
    await node.screenshot({path:'work/'+key+'-'+locale+'-'+width+'.png',animations:'disabled'});
   };
   await p.waitForLoadState('networkidle');
   const group=p.locator('.custody-group').filter({hasText:name});
   await group.locator('summary').first().click();
   assert.equal(await group.locator('tbody tr').count(),1);
   await group.locator('td summary').click();
   await group.getByText(ar?'استلام التمويل':'Funding received',{exact:false}).first().waitFor();
   await p.locator('[data-task-filter=pending]').click();
   const table=p.locator('[data-board-tasks] .board-task-list');
   const button=table.getByRole('button',{name:title,exact:true});
   await button.waitFor();
   assert.equal(await p.locator('.stats-grid').innerText().then(s=>/[٠-٩۰-۹]/.test(s)),false);
   assert.equal(await table.locator('th').count(),6);
   assert.equal(await table.locator('tbody tr').filter({hasText:title}).locator('td').nth(2).innerText(),'5');
   await shot(table,'tasks');
   await button.click();
   const dialog=p.locator('.ab-board-dialog').last();
   await dialog.locator('tbody').nth(1).waitFor();
   assert.equal(await dialog.locator('header h2').innerText(),title);
   for(const el of [table,dialog]){
    assert.ok((await el.innerText()).includes(company));
    assert.ok((await el.innerText()).includes(name));
    assert.ok(await el.evaluate(x=>x.scrollWidth<=x.clientWidth+1&&[...x.querySelectorAll('.board-task-list td,td>div,h2')].every(y=>y.scrollWidth<=y.clientWidth+1)));
   }
   await shot(dialog,'task');
   await dialog.locator('header button').click();
   if(width<500)await p.locator('[data-ws-menu]').click();
   await p.locator('[data-page=financialManagement]').click();
   const select=p.locator('#ld-company');
   if(await select.inputValue()!==f.companyId)await select.selectOption(f.companyId);
   await p.locator('.ld-navigation [data-id=custody]').click();
   const held=p.locator('.vehicle-funding-custody');
   await held.locator('tbody tr').first().waitFor();
   assert.ok(await held.evaluate(x=>x.scrollWidth<=x.clientWidth+1));
   assert.equal(await held.locator('tbody tr').count(),1);
   for(const text of [name,company,'7','10,000.00 AED'])assert.equal(await held.locator('tbody').getByText(text,{exact:true}).count(),1);
   assert.match(await held.innerText(),/PAY-[a-f0-9-]{36}/);
   await shot(held,'custody');
   assert.deepEqual(errors,[]);
   await p.close();
  }
 }finally{await browser.close()}
};
