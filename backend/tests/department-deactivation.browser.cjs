// Run against serve-organization-security-fixture.ts only.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const f = JSON.parse(require('node:fs').readFileSync('work/organization-security-browser-fixture.json'));
assert.equal(f.origin, 'http://127.0.0.1:3631');

(async () => {
 const browser = await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE || '/usr/bin/chromium',args:['--no-sandbox']});
 try {
  const p = await browser.newPage({viewport:{width:1440,height:1080}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(10000);
  await p.goto(f.origin);
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');
  await p.waitForSelector('.stats-grid');
  const [gov,pr]=await p.evaluate(async companyId=>{
    const path='personnel/departments';
    const {rows}=await ABCentral.api(path);
    const ids=[];
    for(const typeCode of ['OPS','PR']){
      const old=rows.find(d=>d.typeCode===typeCode&&d.companyId===companyId);
      if(old?.status==='Inactive') await ABCentral.api(path+'/'+old.id+'/status','POST',{status:'Active',revision:old.revision,confirm:true},crypto.randomUUID());
      ids.push(old?.id||(await ABCentral.api(path,'POST',{typeCode,companyId},crypto.randomUUID())).id);
    }
    await ABCentral.api(path+'/'+ids[0],'POST',{companyId,typeCode:'OPS',managerId:ABCentral.actor.id,revision:1},crypto.randomUUID());
    await ABCentral.api('personnel/employees','POST',{companyId,state:'Inactive',departmentId:ids[1],
      additionalDepartmentIds:[ids[0]],nameAr:'موظف غير نشط',nameEn:'Inactive staff',jobTitle:'QA',hiredOn:'2026-01-01'},crypto.randomUUID());
    await ABCentral.reload();
    setLocale('ar');
    return ids;
  },f.companyId);
  async function go(page){
    const item=p.locator('[data-page="'+page+'"]');
    if(!await item.isVisible())await p.click('[data-sidebar-group=systemSettings]');
    await item.click();
  }
  async function checkOptions(selector,active=false){
    await p.locator(selector+' option[value="'+pr+'"]').waitFor({state:'attached'});
    assert.equal(await p.locator(selector+' option[value="'+gov+'"]').count(),Number(active));
  }
  await go('users');
  await p.click('[data-value=user-new]');
  await checkOptions('#um-departmentIds',true);
  await go('companies');
  await p.click('[data-value=departments]');
  const change=id=>p.locator('[data-hr=department-status][data-id="'+id+'"]');
  p.once('dialog',d=>d.accept());
  await change(f.unitId).click();
  const blocked=p.locator('dialog[open]').filter({hasText:'موظف هيكل معزول'});
  await blocked.waitFor();
  assert.equal(await blocked.locator('[data-link-kind=primary]').count(),1);
  await blocked.locator('form button').click();
  let message;
  p.once('dialog',d=>{message=d.message();return d.accept();});
  assert.equal(await change(gov).textContent(),'تعطيل الوحدة');
  await change(gov).click();
  assert(message.includes('العمليات والتشغيل'));
  const links=p.locator('[data-unit-links="'+gov+'"]');
  const unlink=kind=>links.locator('[data-link-kind="'+kind+'"]');
  await unlink('additional').waitFor();
  assert((await links.innerText()).includes('غير نشط'));
  for(const locale of ['ar','en']){
   if(locale==='en'){
    await links.locator('form button').click();
    await p.evaluate(()=>setLocale('en'));
    await go('companies');
    await p.click('[data-value=departments]');
    p.once('dialog',d=>d.accept());
    await change(gov).click();
    await unlink('additional').waitFor();
    assert.match(await links.innerText(),/Inactive/);
   }
  for(const width of [390,1440]){
   await p.setViewportSize({width,height:900});
   assert(await links.locator('.unit-edge').evaluateAll(rows=>rows.length>0&&rows.every(row=>{
    const boxes=Array.from(row.children,x=>x.getBoundingClientRect());
    return boxes.length===4&&row.scrollWidth<=row.clientWidth+1&&Math.max(...boxes.map(b=>b.top))<Math.min(...boxes.map(b=>b.bottom));
   })));
  }
  }
  await links.locator('form button').click();
  await p.evaluate(()=>setLocale('ar'));
  await go('companies');
  await p.click('[data-value=departments]');
  p.once('dialog',d=>d.accept());
  await change(gov).click();
  await unlink('additional').waitFor();
  p.once('dialog',d=>d.dismiss());
  await unlink('additional').click();
  assert.equal(await unlink('additional').count(),1);
  p.once('dialog',d=>d.accept());
  await unlink('additional').click();
  await unlink('additional').waitFor({state:'detached'});
  assert.equal(await unlink('loginManager').count(),1);
  p.once('dialog',d=>d.accept());
  await unlink('loginManager').click();
  await unlink('deactivate').waitFor();
  assert.equal(await change(gov).textContent(),'تعطيل الوحدة');
  p.once('dialog',d=>d.accept());
  await unlink('deactivate').click();
  await change(gov).filter({hasText:'تفعيل الوحدة'}).waitFor();
  await go('users');
  await p.click('[data-value=user-new]');
  await checkOptions('#um-departmentIds');
  await p.click('[data-value=roles]');
  await p.selectOption('#permission-context-mode','department');
  await checkOptions('#permission-context');
  await go('personnel');
  await p.click('[data-hr=departments]');
  await change(gov).filter({hasText:'تفعيل الوحدة'}).waitFor();
  p.once('dialog',d=>d.accept());
  await change(gov).click();
  await change(gov).filter({hasText:'تعطيل الوحدة'}).waitFor();
  p.once('dialog',d=>d.dismiss());
  await change(gov).click();
  assert.equal(await change(gov).textContent(),'تعطيل الوحدة');
  p.once('dialog',d=>d.accept());
  await change(gov).click();
  await change(gov).filter({hasText:'تفعيل الوحدة'}).waitFor();
  await p.click('[data-hr=section][data-id=employees]');
  await p.click('[data-hr=new]');
  await checkOptions('#hr-form [name=departmentId]');
  const additional=p.locator('#hr-form [name=additionalDepartmentIds]');
  const extra=await additional.evaluateAll(nodes=>nodes.map(n=>n.value));
  assert(extra.includes(pr)&&!extra.includes(gov));
  assert.deepEqual(errors,[]);
  console.log('PASS owner confirmation, linked staff, inactive history and assignment filters');
 }finally{await browser.close();}
})();
