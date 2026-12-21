// Run against the personnel directory suite's disposable local database only.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const f=JSON.parse(fs.readFileSync('work/personnel-directory-browser-fixture.json'));
 assert.equal(f.origin,'http://127.0.0.1:3610');
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try {
  const p=await browser.newPage(), errors=[];
  p.on('pageerror',err=>errors.push(err.message));
  await p.goto(f.origin);
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.locator('#login-form [type=submit]').click();
  await p.locator('.stats-grid').waitFor();
  const staff=await p.evaluate(async companyId=>{
    const result=[];
    for(const state of ['Active','Active','Inactive','OnLeave','Notice','Ended']){
      result.push(await ABCentral.api('personnel/employees','POST',{
        companyId,state,nameAr:'موظف اختبار الحالة '+result.length,nameEn:'Status fixture '+result.length,
        jobTitle:'QA',hiredOn:'2025-01-01'
      },crypto.randomUUID()));
    }
    return result;
  },f.companyId);
  await p.evaluate(()=>setLocale('ar'));
  await p.locator('[data-page=personnel]').click();
  const filter=p.locator('#hr-status'), badges=p.locator('#hr-register [data-staff-state]');
  const open=row=>p.locator('#hr-register [data-hr=open][data-id="'+row.id+'"]');
  assert.equal(await filter.inputValue(),'Active');
  assert.equal(await open(staff[2]).count(),0);
  assert.equal(await open(staff[0]).count(),1);
  assert((await badges.allTextContents()).every(label=>label==='نشط'));
  for(const [i,reason] of ['duplicate','test'].entries()){
    const row=staff[i];
    if(i) {
      await p.evaluate(()=>setLocale('en'));
      await filter.selectOption('');
    }
    await open(row).locator('xpath=ancestor::tr').click();
    const archive=p.locator('[data-hr=archive-'+reason+']');
    p.once('dialog',d=>d.dismiss());
    await archive.click();
    assert.equal(await archive.isVisible(),true);
    p.once('dialog',d=>d.accept(String(row.number)));
    await archive.click();
    await p.locator('#personnel-workspace > [role=status]').filter({hasText:i?'archived successfully':'تمت أرشفة'}).waitFor();
    assert.equal(await open(row).count(),i);
    if(!i)await filter.selectOption('');
    const mark=open(row).locator('xpath=ancestor::tr').locator('[data-staff-state]');
    assert.equal(await mark.innerText(),i?'Archived':'مؤرشف');
  }
  for(const [locale,labels] of Object.entries({
    ar:['مؤرشف','غير نشط','في إجازة','فترة الإنذار','انتهت الخدمة'],
    en:['Archived','Inactive','On leave','Notice period','Employment ended']
  })){
    await p.evaluate(lang=>setLocale(lang),locale);
    const colors=new Set();
    for(const [i,code] of ['Archived','Inactive','OnLeave','Notice','Ended'].entries()){
      await filter.selectOption(code);
      assert.equal(await open(staff[i+1]).count(),1);
      assert((await badges.allTextContents()).every(label=>label===labels[i]));
      colors.add(await badges.first().evaluate(n=>getComputedStyle(n).backgroundColor));
    }
    assert.equal(colors.size,5);
    await filter.selectOption('');
    for(const row of staff)assert.equal(await open(row).count(),1);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS staff status, bilingual filters, archive cancellation, confirmation and immediate readback');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
