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
      issuingAuthority: 'Department of Economic Development', legalType: 'LLC',
      address: 'Suite 101', street: 'Sample Street', expiryDate: '2020-01-01'
    };
    async function checkFields(form) {
      for (const key of ['issuingAuthority','issuingEmirate','emirate','areaId','street','address','expiryDate','licenseStatus']) {
        assert.equal(await form.locator('[name='+key+']').count(), 1, key);
      }
    }
    await checkFields(create);
    for (const [key, value] of Object.entries(values)) await create.locator('[name='+key+']').fill(value);
    await create.locator('[name=issuingEmirate]').selectOption('ajman');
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
    const original = await record();
    for (const [key,value] of Object.entries({...values,areaId,emirate:'Dubai',issuingEmirate:'ajman',status:'Active',licenseStatus:'Active'})) {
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
      assert.equal(await profile.locator('[name=issuingEmirate] option:checked').textContent(),ar?'عجمان':'Ajman');
      assert.equal(await profile.locator('[name=issuingAuthority]').inputValue(),ar?'دائرة التنمية الاقتصادية':values.issuingAuthority);
      assert.equal(await profile.locator('[name=status]').count(),0);
      assert.equal(await profile.getByText(ar?areaAr:original.region,{exact:false}).count(),1);
      await page.click('[data-cd=edit]');
      await checkFields(profile);
      assert.equal(await profile.locator('[name=issuingAuthority]').inputValue(),values.issuingAuthority);
      await profile.locator('[name=address]').fill('Suite '+locale);
      await profile.locator('[type=submit]').click();
      await page.locator('#cd-profile-form[data-profile-editing=false]').waitFor();
      const saved = await record();
      assert.equal(saved.address,'Suite '+locale);
      for (const key of ['id','licenseId','issuingAuthority','issuingEmirate','areaId','emirate','region','street','legalType','status','licenseStatus','expiryDate','englishName']) {
        assert.equal(saved[key],original[key],key);
      }
      await page.click('[data-cd=close]');
    }
    await page.reload();
    await page.click('[data-page=companies]');
    await row.locator('td').first().click();
    assert.equal(await profile.locator('[name=address]').inputValue(),'Suite en');
    await page.click('[data-cd=close]');
    await page.evaluate(() => setLocale('ar'));
    await page.click('[data-action=open-company-form]');
    const second = 'Inactive fixture ' + Date.now();
    for (const [key,value] of Object.entries({arabicName:'شركة اختبار ثانية',englishName:second,tradeLicenseNumber:'TEST-'+Date.now()})) {
      await create.locator('[name='+key+']').fill(value);
    }
    await create.locator('[name=status]').selectOption('Inactive');
    await create.locator('[name=licenseStatus]').selectOption('Cancelled');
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
