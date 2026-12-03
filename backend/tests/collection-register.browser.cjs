const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const f=require('../../work/collection-register-browser-fixture.json');
const origin='http://127.0.0.1:3501';

(async()=>{
 const width=Number(process.env.AB_COLLECTION_WIDTH||1440),locale=process.env.AB_COLLECTION_LOCALE||'en';
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
  const login=async()=>{
   const result=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},
    data:{username:f.collectionCase.employee.username,password:f.collectionCase.employee.password}});
   assert.equal(result.status(),200);
   await page.goto(origin);
   await page.locator('.stats-grid').waitFor();
   await page.evaluate(lang=>setLocale(lang),locale);
   if(width<500)await page.locator('[data-ws-menu]').click();
   await page.locator('[data-page=financialManagement]').click();
   const tab=page.locator('.ld-navigation [data-id=collect]');
   await tab.waitFor();
   if(await tab.getAttribute('aria-current')!=='true')await tab.click();
   await page.locator('[data-collection-register=collect] [data-cr-all]').waitFor();
  };
  await login();
  const register=page.locator('[data-collection-register=collect]'),customer=register.getByText('Fictional vehicle buyer',{exact:true});
  assert.equal(await register.locator('[data-cr-company]').count(),2);
  await register.locator('[data-cr-company][value="'+f.companyId+'"]').check();
  await customer.waitFor({state:'hidden'});
  await register.locator('[data-cr=save-filter]').click();
  await register.locator('[data-cr-status]').getByText(locale==='ar'?'تم حفظ الفلتر':'Filter saved').waitFor();
  await page.evaluate(()=>ABCentral.api('logout','POST',{}));
  await login();
  assert.equal(await register.locator('[data-cr-company][value="'+f.companyId+'"]').isChecked(),true);
  await customer.waitFor({state:'hidden'});
  await register.locator('[data-cr=pay]').click();
  const incomplete=page.locator('[data-cr-payment]');
  await incomplete.locator('[name=amount]').fill('100');
  await incomplete.locator('[type=submit]').click();
  const mapping=incomplete.locator('[data-cr-payment-error]');
  await mapping.getByText(locale==='ar'?/رسوم الأرقام.*AED/:/Number Charge.*AED/).waitFor();
  assert.match(await mapping.textContent(),/custody/);
  assert.equal(await incomplete.locator('[name=amount]').inputValue(),'100');
  await page.locator('.ld-collection-dialog[open] form[method=dialog] button').click();
  await register.locator('[data-cr-all]').check();
  await customer.click();
  const account=page.locator('.ld-collection-dialog[open]').last();
  await account.getByText(locale==='ar'?'بدون مركبة':'No vehicle',{exact:true}).click();
  const dues=page.locator('.ld-collection-dialog[open]').last();
  await dues.getByText(locale==='ar'?'رسوم الأرقام':'Number Charge',{exact:true}).waitFor();
  await dues.locator('[data-cr=invoice-pay]').click();
  const pay=page.locator('[data-cr-payment]'),submit=pay.locator('[type=submit]');
  await pay.locator('[name=amount]').fill('301');
  await submit.click();
  await pay.locator('[data-cr-payment-error]').getByText(locale==='ar'?/تجاوز/:/exceeding/).waitFor();
  await pay.locator('[name=amount]').fill('100');
  let requestBody,receipt;
  await page.route('**/api/ledger/collections/register',async route=>{
   if(requestBody){assert.deepEqual(route.request().postDataJSON(),requestBody);return route.continue();}
   requestBody=route.request().postDataJSON();
   const response=await route.fetch();assert.equal(response.status(),200,await response.text());
   receipt=(await response.json()).receipts[0];
   await route.abort();
  });
  await submit.click();
  await pay.locator('[data-cr-payment-error]').getByText(locale==='ar'?/لم يتأكد/:/unconfirmed/).waitFor();
  await submit.click();
  const success=register.locator('.ld-invoice-success');
  await success.getByText(new RegExp('#'+receipt.number)).waitFor();
  await success.locator('[data-cr=receipt]').click();
  await page.locator('.ld-collection-dialog[open]').getByText('100.000 AED',{exact:true}).waitFor();
  const data=await page.evaluate(()=>ABCentral.api('ledger/collection-register?screen=collect'));
  assert.equal(data.rows.find(row=>row.id===f.collectionCase.invoiceId).outstanding,'200.000');
  assert.equal(data.receipts.filter(row=>row.id===receipt.id).length,1);
  console.log('PASS',locale,width,'saved company filter, next-company collection, unallocated vehicle, amount limits, safe retry and receipt readback');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
