import {chromium} from 'playwright';
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
for(const target of ["companies","customers","vehicles","personnel"]){
const f=await businessCentersFixture();
const origin='http://127.0.0.1:3671';
const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const v=await f.register((await f.request()).id);
 const staff=await f.req('POST','/api/personnel/employees',{companyId:f.co1,nameAr:'اختبار',nameEn:'Test employee',jobTitle:'QA',hiredOn:'2025-01-01'});
 const server=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
 await server.listen({host:'127.0.0.1',port:3671});
 try{
  const context=await browser.newContext();
  const p=await context.newPage();
  await p.goto(origin);
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');
  await p.locator('.stats-grid').waitFor();
  for(const locale of ['ar','en']){
   for(const [page,row,button,editor] of [
    ['personnel','[data-hr=open][data-id="'+staff.id+'"]','[data-hr=edit]','#hr-form'],
    ['customers','','[data-cu=edit]','#cu-editor'],
    ['vehicles','[data-ve=open][data-id="'+v.id+'"]','[data-ve=edit-record]','#ve-edit'],
    ['companies','[data-company-row="'+f.co1+'"] td','[data-cd=edit]','#cd-profile-form']
   ]){
    if(target!==page)continue;
    const tab=await browser.newPage();
    await tab.context().addCookies(await context.cookies());
    tab.on('response',r=>{if(r.status()>=400)console.log(page,r.status(),r.url().split('?')[0]);});
    console.log('Opening',page,locale);
    tab.setDefaultTimeout(8500);
    await tab.goto(origin);
    await tab.locator('.stats-grid').waitFor();
    await tab.evaluate(l=>(window as any).setLocale(l),locale);
    await tab.locator('[data-page="'+page+'"]').first().evaluate(el=>(el as HTMLElement).click());
    if(row){
     const cell=tab.locator(row).first();
     await cell.waitFor({state:'attached'});
     await cell.evaluate(el=>(el.closest('tr')?.querySelector('td')||el as HTMLElement).click());
    }else await tab.evaluate(id=>(window as any).CustomerUI.open(id),f.client);
    await tab.locator(button).first().click();
    await tab.waitForFunction(sel=>document.activeElement===document.querySelector(sel),editor);
    for(const width of [1366,768,390]){
     await tab.setViewportSize({width,height:880});
     await tab.evaluate(sel=>(window as any).WorkspaceUI.revealEditor(sel),editor);
     await tab.waitForFunction(sel=>{
      const r=document.querySelector(sel)?.getBoundingClientRect();
      return r&&r.width>0&&r.top>=-5&&r.top<420&&document.activeElement===document.querySelector(sel);
     },editor);
    }
    console.log('PASS editor',page,locale,1366,768,390);
    await tab.context().close();
   }
  }
 }finally{await browser.close();await server.close();}
}finally{await browser.close();await f.close();}
}
