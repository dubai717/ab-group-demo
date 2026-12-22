const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const f=JSON.parse(require('node:fs').readFileSync('work/business-centers-browser-fixture.json'));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE});
 const page=await browser.newPage();
 page.on('pageerror',err=>console.error(err.stack));
 page.setDefaultTimeout(7000);
 try{
  await page.goto('http://127.0.0.1:3614');
  await page.fill('#username',f.username);await page.fill('#password',f.password);await page.click('#login-form [type=submit]');
  await page.locator('[data-page="reports"]').click();
  const click=a=>page.locator('[data-report="'+a+'"]').first().click();
  const submit=()=>page.locator('dialog[open] [type=submit]').last().click();
  for(const [lang,width] of [['ar',390],['en',1440]]){
   await page.setViewportSize({width,height:800});
   await page.evaluate(l=>setLocale(l),lang);
   await page.waitForSelector('[data-report=template]');
   assert.equal(await page.locator('[data-report=template]').count(),8);
   await page.click('[data-current-guide]');
   await page.locator('#current-guide li button').first().click();
   await page.waitForSelector('#guide-step');
   await page.waitForTimeout(2550);
   const check=async()=>assert(await page.evaluate(()=>{
    const f=document.querySelector('#guide-target').getBoundingClientRect(),el=document.activeElement.getBoundingClientRect(),p=document.querySelector('#guide-step').getBoundingClientRect();
    return el.left>=f.left&&el.top>=f.top&&el.right<=f.right&&el.bottom<=f.bottom&&(f.bottom<=p.top||f.top>=p.bottom);
   }));
   await check();
   const nav=page.locator('#guide-step button');
   await nav.nth(1).click();await page.waitForFunction(()=>document.querySelector('#guide-step strong').innerText.includes('2 /'));await check();
   await nav.nth(0).click();await page.waitForFunction(()=>document.querySelector('#guide-step strong').innerText.includes('1 /'));
   await nav.nth(2).click();
   assert.equal(await page.locator('#guide-target').count(),0);
   await page.click('[data-current-guide]');
   await page.locator('.guide-procedures button').first().waitFor();
   if(process.env.AB_CAPTURE_19)await page.screenshot({path:'work/ui19/topics-'+lang+'.png'});
   await page.locator('.guide-procedures button').first().click();
   await page.waitForSelector('#guide-target');
   await click('template');
   await page.waitForSelector('#report-search');
   await nav.nth(1).click();
   await page.waitForFunction(()=>document.querySelector('#guide-step strong').innerText.includes('2 /'));
   await check();
   if(process.env.AB_CAPTURE_19)await page.screenshot({path:'work/ui19/guide-'+lang+'.png'});
   await nav.nth(2).click();
   for(let i=0;i<8;i++){
    await page.locator('[data-report=template]').nth(i).click();
    await page.waitForSelector('[data-report=template][data-id="'+i+'"][aria-pressed=true]');
    assert.equal(await page.locator('[data-report=template]').count(),8);
    assert.equal(await page.locator('#central-report-center thead th').count(),await page.locator('#central-report-center tbody tr').first().locator('td').count()===1?await page.locator('#central-report-center thead th').count():await page.locator('#central-report-center tbody tr').first().locator('td').count());
    if(lang==='ar')assert(!/companyName|dueOn|documentDate|outstanding|customerName/.test(await page.locator('#central-report-center').innerText()));
    if(i===0){
     assert.notEqual(await page.locator('[data-report=template]').first().evaluate(el=>getComputedStyle(el).backgroundColor),await page.locator('[data-report=template]').nth(1).evaluate(el=>getComputedStyle(el).backgroundColor));
     if(process.env.AB_CAPTURE_19)await page.screenshot({path:'work/ui19/reports-'+lang+'.png'});
    }
    if(i===0){
     await click('save');await page.fill('dialog[open] [name=title]','Test '+lang);await submit();
     await page.waitForSelector('[data-report=schedule]');
     await click('library');
     const row=page.locator('#central-report-center tbody tr').filter({hasText:'Test '+lang}).first();
     await row.locator('td').first().click();await page.waitForSelector('[data-report=edit]');
     await click('edit');await submit();await page.locator('dialog[open] [name=field_nationality]').uncheck();await submit();
     await page.waitForSelector('[data-report=save]');
     await click('save');await page.fill('dialog[open] [name=title]','Edited '+lang);await submit();
     await page.waitForSelector('[data-report=schedule]');
    }
    if(i===0||i===7){await click('library');await page.waitForSelector('[data-report=template]');}
   }
   console.log('PASS',lang,width);
  }
 }catch(err){console.error(await page.locator('#central-report-center [role=alert],dialog[open] [role=alert]').allTextContents());throw err;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
