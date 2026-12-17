const {chromium}=require('playwright');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const fixture=require('../../work/financial-package-fixture.json');

(async()=>{
    const origin='http://127.0.0.1:3646';
    const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||(fs.existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--no-sandbox']});
    try{
        const viewports=[{width:1440,height:960},{width:390,height:844}];
        const selected=process.env.AB_MANUAL_INVOICE_VIEWPORT;
        for(const viewport of viewports.filter(view=>!selected||String(view.width)===selected)){
            for(const locale of ['ar','en']){
                const page=await browser.newPage({viewport,isMobile:viewport.width<500,hasTouch:viewport.width<500});
                try{
                    const login=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},
                        data:{username:fixture.username,password:fixture.password}});
                    assert.equal(login.status(),200);
                    await page.goto(origin);
                    await page.locator('.stats-grid').waitFor();
                    await page.evaluate(lang=>setLocale(lang),locale);
                    if(viewport.width<500)await page.locator('[data-ws-menu]').click();
                    await page.locator('[data-page=financialManagement]').click();
                    const company=page.locator('#ld-company');
                    await company.waitFor();
                    if(await company.inputValue()!==fixture.companyId)await company.selectOption(fixture.companyId);
                    const invoiceTab=page.locator('.ld-navigation [data-id=invoices]');
                    await invoiceTab.waitFor();
                    if(await invoiceTab.getAttribute('aria-current')!=='true')await invoiceTab.click();
                    await page.locator('.ld-section:not([inert]) [data-ld-form=invoice]').waitFor();
                    const form=page.locator('[data-ld-form=invoice]'), get=name=>form.locator('[name="'+name+'"]');
                    const save=form.locator('[type=submit]'), client=fixture.customerId;
                    await save.waitFor();
                    const customerNumber=await get('customerId').locator('option[value="'+client+'"]').textContent();
                    assert.match(customerNumber,/^\d+ — Fictional vehicle customer$/);
                    const search=page.waitForResponse(r=>r.url().includes('/api/customers?')&&new URL(r.url()).searchParams.get('q')===customerNumber.split(' — ')[0]);
                    await get('customerSearch').fill(customerNumber.split(' — ')[0]);
                    await search;
                    await get('customerId').selectOption(client);
                    await get('vehicleId').selectOption(fixture.manualInvoice.vehicleId);
                    await get('customerSearch').fill('Fictional vehicle buyer');
                    await get('customerId').selectOption(fixture.manualInvoice.otherCustomerId);
                    await form.getByText(locale==='ar'?'لا توجد مركبات مرتبطة بهذا العميل':'No vehicles linked to this customer').waitFor();
                    assert.equal(await get('vehicleId').inputValue(),'');
                    await get('customerSearch').fill(customerNumber.split(' — ')[0]);
                    await get('customerId').selectOption(client);
                    assert.equal(await form.locator('[name=sourceKey]').count(),0);
                    await get('itemId').selectOption(fixture.manualInvoice.itemId);
                    await get('amount').fill('300');
                    await get('externalReference').fill('SYNTHETIC-'+viewport.width+'-'+locale);
                    await get('currency').fill('USD');
                    await save.click();
                    const problem=form.locator('[data-invoice-error]');
                    await problem.waitFor();
                    assert.match(await problem.textContent(), locale==='ar'?/رسوم الأرقام.*حساب اختبار income/:/Number Charge.*Synthetic income/);
                    assert.equal(await get('itemId').getAttribute('aria-invalid'),'true');
                    assert.equal(await get('amount').inputValue(),'300');
                    await get('currency').fill('AED');
                    const filtered=locale==='en'&&viewport.width<500;
                    if(filtered){
                        const registerSearch=page.locator('[data-ft-search]');
                        await registerSearch.locator('input').fill('SYNTHETIC-NO-MATCH');
                        await registerSearch.locator('button').click();
                    }
                    let posted, firstBody;
                    await page.route('**/api/ledger/invoices/manual',async route=>{
                        if(firstBody){assert.deepEqual(route.request().postDataJSON(),firstBody);await route.continue();return;}
                        firstBody=route.request().postDataJSON();
                        const response=await route.fetch();
                        assert.equal(response.status(),200,await response.text());
                        posted=await response.json();
                        await new Promise(resolve=>setTimeout(resolve,350));
                        await route.abort();
                    });
                    await save.click();
                    await form.getByText(locale==='ar'?'جارٍ الحفظ…':'Saving…',{exact:true}).waitFor();
                    assert.equal(await save.isDisabled(),true);
                    await problem.getByText(locale==='ar'?/لم يتأكد/:/unconfirmed/).waitFor();
                    await save.click();
                    await page.locator('.ld-invoice-success').getByText(new RegExp(posted.invoiceNumber+'$')).waitFor();
                    if(filtered)assert.equal(await page.locator('[data-new-invoice]').count(),0);
                    else await page.locator('tr:has([data-new-invoice])').getByText(posted.invoiceNumber,{exact:true}).waitFor();
                    assert.equal(await form.locator('xpath=parent::details').getAttribute('open'),null);
                    await page.locator('.ld-invoice-success [data-ld=invoice-details]').click();
                    await page.locator('dialog[open]').getByText('SYNTHETIC-'+viewport.width+'-'+locale,{exact:true}).waitFor();
                    const modal=page.locator('.ld-invoice-details[open]');
                    const [file]=await Promise.all([page.waitForEvent('download'),modal.locator('[data-ledger-pdf=export]').click()]);
                    assert.equal(file.suggestedFilename(),'invoice-'+posted.invoiceNumber+'.pdf');
                    assert.equal(fs.readFileSync(await file.path()).subarray(0,4).toString(),'%PDF');
                    assert(await modal.locator('[data-ledger-pdf=print]').isVisible());
                    await modal.locator('form button').click();
                    const rows=await page.evaluate(async companyId=>(await ABCentral.api('ledger/invoices?companyId='+companyId)).rows,fixture.companyId);
                    assert.equal(rows.filter(row=>row.id===posted.id).length,1);
                    assert.equal(rows.filter(row=>row.financial_source==='manual-invoice:'+firstBody.draftId).length,1);
                    console.log('PASS manual invoice',locale,viewport.width,'invoice',posted.invoiceNumber);
                }finally{await page.close();}
            }
        }
    }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
