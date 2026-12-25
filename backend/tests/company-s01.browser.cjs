// Run with serve-forms-fixture.ts on loopback only.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const fixture = JSON.parse(fs.readFileSync('work/forms-browser-fixture.json'));
  const browser = await chromium.launch({
    executablePath: process.env.AB_BROWSER_EXECUTABLE || '/usr/bin/chromium',
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:3625');
    await page.fill('#username', fixture.username);
    await page.fill('#password', fixture.password);
    await page.click('#login-form [type=submit]');
    await page.click('[data-page=companies]');
    await page.evaluate(() => setLocale('ar'));
    await page.click('[data-action=open-company-form]');
    const create = page.locator('#company-form');
    const profile = page.locator('#cd-profile-form');
    const name = 'Active Dubai Prospect ' + Date.now();
    const values = {
      arabicName: 'شركة اختبار معزولة', englishName: name, tradeLicenseNumber: 'UI-' + Date.now(),
      taxNumber:'001122',entityNumber:'000967',issueDate:'2019-01-01', expiryDate: '2020-01-01'
    };
    async function checkFields(form) {
      assert.equal(await form.locator('[role=tab],[name=shortName],[name=address],[name=street],[name=phone],[name=legalType],[name=businessActivities],[name=establishmentDate],[name=issuingEmirate],[name=issuingAuthority],[name=licenseStatus]').count(),0);
      assert.equal(await form.locator('[name=emirate] option').count(),7);
      assert.equal(await form.locator('[type=submit]').count(),1);
      assert.equal(await form.locator('.cd-document').count(),3);
      for(const width of [390,768,1440]){
        await page.setViewportSize({width,height:960});
        await page.waitForTimeout(150);
        assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'no overflow '+width);
        if(width===1440)for(const selector of ['.cd-document','.cd-refs input']){
          const tops=await form.locator(selector).evaluateAll(nodes=>nodes.map(n=>Math.round(n.getBoundingClientRect().top)));
          assert.equal(new Set(tops).size,1,selector);
        }
      }
      for (const key of ['emirate','areaId','issueDate','expiryDate','status','taxNumber','trafficCode','salikAccountNumber','entityNumber','establishmentCardExpiryDate','labourCardExpiryDate','cd-file-tradeLicense','cd-file-establishmentCard','cd-file-labourCard']) {
        assert.equal(await form.locator('[name='+key+']').count(), 1, key);
      }
    }
    await checkFields(create);
    for (const [key, value] of Object.entries(values)) await create.locator('[name='+key+']').fill(value);
    await create.locator('[name=emirate]').selectOption('Ajman');
    await create.locator('[name=emirate]').selectOption('Dubai');
    const area = create.locator('[name=areaId]');
    await create.locator("[data-area-caption]").click();
    await area.selectOption({index:1});
    const areaId = await area.inputValue();
    const areaAr = await area.locator('option:checked').textContent();
    await create.locator('[type=submit]').click();
    const row = page.locator('[data-company-row]').filter({hasText:name});
    await row.waitFor();
    const id = await row.getAttribute('data-company-row');
    const record = () => page.evaluate(id => ABCentral.api('companies/'+id), id);
    const initial=await record();
    const legacy={shortName:'Alias',issuingAuthority:'Department of Economic Development',legalType:'LLC',address:'Suite 101',street:'Sample Street',issuingEmirate:'ajman',businessActivities:'Legacy',notes:'Archive',phone:'+971501234567'};
    await page.evaluate(({id,data})=>ABCentral.api('companies/'+id,'PATCH',data,crypto.randomUUID()),{id,data:{...legacy,revision:initial.revision}});
    await page.reload();await page.click('[data-page=companies]');await row.waitFor();
    const original = await record();
    for (const [key,value] of Object.entries({...values,...legacy,areaId,emirate:'Dubai',status:'Active',licenseStatus:'Active'})) {
      assert.equal(original[key],value,key);
    }
    for (const locale of ['ar','en']) {
      const ar = locale === 'ar';
      await page.evaluate(l => setLocale(l), locale);
      const cells = await row.locator('td').allTextContents();
      assert.equal(cells[1],name);
      assert.equal(cells[3],ar?'دبي':'Dubai');
      assert.deepEqual(cells.slice(5,7),ar?['نشطة','نشط']:['Active','Active']);
      const facet = page.locator('[data-rg-value=emirate][value=Dubai]').first();
      assert.equal((await facet.locator('..').textContent()).trim(),cells[3]);
      await row.locator('td').first().click();
      await profile.waitFor();
      assert.equal(await profile.locator('[name=emirate]').inputValue(),ar?'دبي':'Dubai');
      assert.equal(await profile.locator('[name=status]').isDisabled(),true);
      assert.equal(await profile.locator('#cd-area-display').inputValue(),ar?areaAr:original.region);
      await page.click('[data-cd=edit]');
      await checkFields(profile);
      assert.equal(await profile.locator('[name=emirate]').inputValue(),'Dubai');
      await profile.locator('[name=entityNumber]').fill('Suite '+locale);
      await profile.locator('[type=submit]').click();
      await page.locator('#cd-profile-form[data-profile-editing=false]').waitFor();
      const saved = await record();
      for(const [key,value] of Object.entries(legacy))assert.equal(saved[key],value);
      assert.equal(saved.entityNumber,'Suite '+locale);
      for (const key of ['id','licenseId','issuingAuthority','issuingEmirate','areaId','emirate','region','street','legalType','status','licenseStatus','expiryDate','englishName']) {
        assert.equal(saved[key],original[key],key);
      }
      await page.click('[data-cd=close]');
    }
    await page.reload();
    await page.click('[data-page=companies]');
    await row.locator('td').first().click();
    assert.equal(await profile.locator('[name=entityNumber]').inputValue(),'Suite en');
    await page.click('[data-cd=close]');
    await page.evaluate(() => setLocale('ar'));
    await page.click('[data-action=open-company-form]');
    const second = 'Inactive fixture ' + Date.now();
    for (const [key,value] of Object.entries({arabicName:'شركة اختبار ثانية',englishName:second,tradeLicenseNumber:'TEST-'+Date.now()})) {
      await create.locator('[name='+key+']').fill(value);
    }
    await create.locator('[name=status]').selectOption('Inactive');
    await create.locator('[name=status]').selectOption('Cancelled');
    await create.locator('[type=submit]').click();
    const inactive = page.locator('[data-company-row]').filter({hasText:second});
    await inactive.waitFor();
    assert.deepEqual((await inactive.locator('td').allTextContents()).slice(5,7),['ملغاة','غير نشط']);
    await page.evaluate(() => setLocale('en'));
    assert.deepEqual((await inactive.locator('td').allTextContents()).slice(5,7),['Cancelled','Inactive']);
    assert.equal((await record()).status,'Active');
    assert.deepEqual(errors,[]);
    console.log('PASS S-01 bilingual company creation, filters, edit, persistence and licence identity');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
