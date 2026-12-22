// Isolated alternative to the HTTP-only funding path in group-investor-agreement.test.ts.
import assert from 'node:assert/strict';
export async function exerciseReceipt(f:any,receiver:any,request:any,fund:any,pay:string,cashBody:any){
  const {chromium}=await import('playwright');
  const {build}=await import('../src/app.js');
  const origin='http://127.0.0.1:3594';
  const app19=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
  const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE});
  let page!:import('playwright').Page;
  async function login19(user:any,width=1440){
   page=await browser.newPage({viewport:{width,height:950}});
   page.setDefaultTimeout(8000);
   page.on('pageerror',(err:any)=>console.error(err.stack));
   page.on('response',(r:any)=>{if(r.status()>=400)console.log(r.url(),r.status())});
   await page.goto(origin);
   await page.fill('#username',user.username);await page.fill('#password',user.password);
   await page.click('#login-form [type=submit]');await page.locator('#central-dashboard').waitFor();
  }
  const shot=async(key:string,selector:string)=>{if(!process.env.AB_CAPTURE_19)return;await page.waitForTimeout(250);await page.locator(selector).first().screenshot({path:'work/ui19/'+key+'.png',animations:'disabled'})};
  try{
   await app19.listen({host:'127.0.0.1',port:3594});
   await login19(f);
   await page.click('[data-page=approvalCenter]');
   await page.click('[data-lane=execution]');
   await page.locator('.approval-table summary').first().click();
   await shot('approvals','#business-center');
   await page.evaluate((id:string)=>(globalThis as any).VehicleUI.openNotification(id),request.id);
   await page.selectOption('#ve-investor-deposited-cash [name=receiverId]',receiver.id);
   await page.selectOption('#ve-investor-deposited-cash [name=cashFundId]',fund.id);
   await shot('funding','[data-funding-preview]');
   await f.login();
   const delivery=await f.req('POST',pay,cashBody);
   await f.bill('500',f.items.loan);
   await f.collection('500',{mode:'automatic',items:[]});
   await login19(f);
   await page.waitForSelector('.custody-group');
   for(const s of await page.locator('.custody-group > summary').all())await s.click();
   await shot('custody','.custody-panel');
   await login19(receiver);
   await page.click('[data-page=tasks]');
   const row=page.locator('[data-work-receipt]').first();
   await row.waitFor({state:'attached'});
   if(await row.isVisible())await row.click();else await row.locator('xpath=ancestor::tr').locator('td').first().click();
   await page.waitForSelector('[data-funding-confirm]');
   await shot('task-desktop','.funding-task');
   await page.close();
   await login19(receiver,390);
   await page.locator('[data-board-receipt]').first().click();
   await page.waitForSelector('[data-funding-confirm]');
   await page.setViewportSize({width:390,height:1650});await shot('task','.funding-task');
   await page.setViewportSize({width:390,height:840});await page.fill('[name=actual]','9999');
   await page.click('[data-funding-confirm]');
   assert((await page.locator('.funding-task [role=alert]').innerText()).length>0);
   await page.fill('[name=actual]','10000');
   const completed=page.waitForResponse((r:any)=>r.url().endsWith('/receive')&&r.request().method()==='POST');
   await page.click('[data-funding-confirm]');assert.equal((await completed).status(),200);
   await page.locator('[data-funding-confirm]').waitFor({state:'detached'});
   const states=(await f.admin.query('select source_type,state from ab.tasks where source_id=$1',[request.id])).rows;
   assert.equal(states.filter((r:any)=>r.source_type==='vehicle_receipt'&&r.state==='Completed').length,1);
   assert.equal(states.filter((r:any)=>r.source_type==='vehicle_registration').length,1);
   await f.req('POST','/api/vehicle-funds/'+delivery.id+'/receive',{confirm:true,receivedAmount:'10000'},403);
   const held=(await f.req('GET','/api/central-dashboard')).custody;
   assert.equal(held.groups.filter((g:any)=>g.holderId===receiver.id&&!g.pending).length,1);
  }finally{await browser.close();await app19.close()}

}
