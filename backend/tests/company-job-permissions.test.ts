import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
import {chromium} from 'playwright';

const rights=['view_company','create_company','edit_company','view_company_documents',
    'manage_company_documents','activate_company','deactivate_company'];
const catalog='supabase/proposed/043_group_company_permissions.sql';
const templateUrl='/api/job-permission-templates';
const company={englishName:'Synthetic company',arabicName:'شركة اختبار',tradeLicenseNumber:'TEST-006'};
const file=(companyId:string)=>({companyId,category:'tradeLicense',title:'Test licence',description:'',
    date:'2026-01-01',name:'fixture.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 fixture').toString('base64')});

test('S01-006 template, overrides and revocation stay scoped to the selected group company',async()=>{
 const f=await businessCentersFixture();
 try{
    const user=await f.employee(),base='/api/users/'+user.id,one='/api/companies/'+f.co1,two='/api/companies/'+f.co2;
    const asUser=()=>f.login(user.username,user.password);
    await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:user.id,
        nameAr:'موظف اختبار',nameEn:'Test representative',jobTitle:'Representative',hiredOn:'2026-01-01'});
    const before=await f.req('GET',templateUrl);
    const summary=()=>f.req('GET',base+'/permission-summary');
    const initial=await summary();
    await f.req('POST',base+'/grants',{action:'manage_company_documents',scope:{type:'company',id:f.co1},delegable:false},422);
    const sql=await readFile(catalog,'utf8');
    await f.admin.query(sql);
    await f.admin.query(sql);
    const available=await f.req('GET',templateUrl);
    assert.deepEqual(available.templates,before.templates);
    assert.deepEqual((await summary()).directGrants,initial.directGrants);
    for(const action of rights)assert(available.actions.includes(action),action);
    const configure=async(actions:string[])=>{
        const template={id:'representative',jobTitle:'Representative',actions};
        const plan=await f.req('POST',templateUrl+'/plan',template);
        await f.req('POST',templateUrl+'/apply',{...template,planHash:plan.planHash});
    };
    await configure(['view_company','edit_company']);
    await asUser();
    await f.req('GET',one,undefined,403);
    await f.req('GET',templateUrl,undefined,403);
    await f.login();
    const info=await summary();
    const enroll={revision:info.user.revision,grantVersion:info.grantVersion,adds:[],revokeIds:[],
        jobScope:{companyIds:[f.co1],enroll:true}};
    const plan=await f.req('POST',base+'/permission-plan',enroll);
    await f.req('POST',base+'/permission-apply',{...enroll,planHash:plan.planHash,confirm:true});
    await f.req('POST',base+'/grants',{action:'view_company',scope:{type:'group',id:''},delegable:false},403);
    const other=await f.req('POST','/api/documents',file(f.co2));
    await asUser();
    const boot=await f.req('GET','/api/bootstrap');
    assert.deepEqual(boot.companies.map((c:any)=>c.id),[f.co1]);
    assert(!boot.users.some((u:any)=>u.id===f.org.user));
    assert.deepEqual((await f.req('GET','/api/registers/companies')).rows.map((c:any)=>c.id),[f.co1]);
    await f.req('GET',two,undefined,403);
    await f.req('PATCH',two,{revision:1,notes:'out of scope'},403);
    await f.req('POST','/api/companies',company,403);
    const record=()=>f.req('GET',one);
    const patch=async(data:any,status=200)=>f.req('PATCH',one,{revision:(await record()).revision,...data},status);
    await patch({tradeLicenseNumber:'UPDATED-006'});
    assert.equal((await record()).tradeLicenseNumber,'UPDATED-006');
    await patch({status:'Inactive'},403);
    await patch({notes:'mixed',status:'Inactive'},403);
    await f.req('POST','/api/documents',file(f.co1),403);
    await f.req('GET','/api/documents?companyId='+f.co1,undefined,403);
    await f.login();
    await configure(['view_company','manage_company_documents','deactivate_company']);
    await asUser();
    await patch({notes:'no metadata right'},403);
    const own=await f.req('POST','/api/documents',file(f.co1));
    assert((await f.req('GET','/api/documents?companyId='+f.co1)).some((x:any)=>x.versionId===own.versionId));
    await f.req('GET','/api/documents?companyId='+f.co2,undefined,403);
    await f.req('GET','/api/documents/'+other.versionId+'/file',undefined,403);
    await f.req('POST','/api/documents',file(f.co2),403);
    await f.req('POST','/api/documents/'+other.versionId+'/withdraw',{reason:'Test'},403);
    await patch({status:'Inactive'});
    await patch({status:'Active'},403);
    await f.login();
    await configure(['view_company','view_company_documents','activate_company','create_company']);
    await asUser();
    await patch({status:'Active'});
    await patch({status:'Inactive'},403);
    await f.req('GET','/api/documents?companyId='+f.co1);
    await f.req('POST','/api/documents/'+own.versionId+'/withdraw',{reason:'Test'},403);
    const created=await f.req('POST','/api/companies',company);
    assert.equal(created.canRead,false);
    assert.equal(created.canManageFiles,false);
    await f.req('GET','/api/companies/'+created.id,undefined,403);
    await f.req('POST','/api/documents',file(created.id),403);
    await f.login();
    await configure(rights);
    await f.req('PATCH',base+'/company-permissions',{revision:(await summary()).user.revision,
       edit:'deny',activate:'inherit',deactivate:'deny'});
    await asUser();
    await patch({notes:'blocked'},403);
    await patch({status:'Inactive'},403);
    await f.req('POST','/api/documents/'+own.versionId+'/withdraw',{reason:'Test'});
    await f.login();
    await configure([]);
    await asUser();
    await f.req('GET',one,undefined,403);
    await f.req('GET','/api/documents?companyId='+f.co1,undefined,403);
    assert.equal((await f.req('GET','/api/registers/companies')).total,0);
    const revoked=await f.req('GET','/api/bootstrap');
    assert(!revoked.companies.some((row:any)=>row.id===f.co2||row.tradeLicenseNumber));
    await f.login();
    const pr=await f.employee('pr_manager');
    await f.login(pr.username,pr.password);
    await f.req('GET',one);
    await f.req('GET',two,undefined,403);
    await f.req('PATCH',one,{revision:(await record()).revision,notes:'blocked'},403);
 }finally{await f.close();}
});

test('S01-006 bilingual template and scoped staff controls', {skip:!process.env.AB_BROWSER_EXECUTABLE},async()=>{
 const f=await businessCentersFixture();
 const origin='http://127.0.0.1:3529';
 const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE,args:['--no-sandbox']});
 try{
    await f.admin.query(await readFile(catalog,'utf8'));
    await app.listen({host:'127.0.0.1',port:3529});
    const staff=await f.employee();
    const errors:string[]=[];
    const session=async({username,password}:{username:string,password:string})=>{
        const page=await browser.newPage({viewport:{width:1440,height:960}});
        page.on('pageerror',err=>errors.push(err.message));
        page.setDefaultTimeout(8000);
        const res=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username,password}});
        assert.equal(res.status(),200);
        await page.goto(origin);
        await page.locator('.stats-grid').waitFor();
        return page;
    };
    const owner=await session(f);
    for(const locale of ['ar','en']){
        await owner.evaluate(lang=>(globalThis as any).setLocale(lang),locale);
        await owner.locator('[data-page=users]').click();
        await owner.click('[data-ws=page][data-value=roles]');
        await owner.click('[data-job-templates]');
        const form=owner.locator('[data-job-template-form]');
        for(const id of ['collector','representative']){
            await form.locator('[name=template]').selectOption(id);
            await form.locator('[data-job-permission-search]').fill(locale==='ar'?'شركات المجموعة':'Group companies');
            const rows=form.locator('[data-job-actions] [name=action]');
            assert.deepEqual((await rows.evaluateAll(xs=>xs.map(x=>(x as HTMLInputElement).value))).sort(),[...rights].sort());
            assert.equal(await form.locator('[name=action]:checked').count(),0);
            assert((await form.innerText()).includes(locale==='ar'?'تعديل بيانات الشركة والرخصة':'Edit company and licence details'));
        }
        await owner.click('[data-job-close]');
    }
    await owner.close();
    const grant=(action:string)=>f.req('POST','/api/users/'+staff.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
    await grant('view_company');
    await grant('manage_company_documents');
    const page=await session(staff);
    await page.click('[data-page=companies]');
    const row=page.locator('[data-company-row]');
    await row.first().waitFor();
    assert.equal(await row.count(),1);
    assert.equal(await row.getAttribute('data-company-row'),f.co1);
    assert.equal(await page.locator('[data-action=open-company-form],[data-value=company-new],[data-action=toggle-company-status]').count(),0);
    await row.locator('td').first().click();
    await page.click('[data-cd=edit]');
    assert.equal(await page.locator('#cd-profile-form [name^=cd-file-]').count(),3);
    assert(await page.locator('#cd-profile-form [name=status]').isDisabled());
    assert.equal(await page.locator('#central-doc-form').count(),0);
    assert(await page.locator('#cd-profile-form [name=tradeLicenseNumber]').isDisabled());
    await page.click('[data-cd=close]');
    await grant('edit_company');
    await grant('deactivate_company');
    await page.reload();
    await page.click('[data-page=companies]');
    await row.locator('td').first().click();
    await page.click('[data-cd=edit]');
    assert(await page.locator('#cd-profile-form [name=tradeLicenseNumber]').isEnabled());
    assert.equal(await page.locator('#cd-profile-form [name^=cd-file-]').count(),3);
    assert.deepEqual(errors,[]);
 }finally{await browser.close();await app.close();await f.close();}
});

test('S01-006 creation is final before uploads or refresh and never extends company scope',
 {skip:!process.env.AB_BROWSER_EXECUTABLE},async()=>{
 const f=await businessCentersFixture();
 const origin='http://127.0.0.1:3530';
 const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE,args:['--no-sandbox']});
 try{
  await f.admin.query(await readFile(catalog,'utf8'));
  const staff=await f.employee();
  const grants='/api/users/'+staff.id+'/grants';
  await f.req('POST',grants,{action:'create_company',scope:{type:'company',id:f.co1},delegable:false});
  const count=async()=>Number((await f.admin.query('select count(*) n from ab.companies')).rows[0].n);
  const run=async(mode:'restricted'|'owner'|'upload'|'refresh')=>{
   const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
   try{
   await app.listen({host:'127.0.0.1',port:3530});
   const restricted=mode==='restricted';
   const {username,password}=restricted?staff:f;
   const page=await browser.newPage();
   page.setDefaultTimeout(12000);
   const login=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username,password}});
   assert.equal(login.status(),200);
   await page.goto(origin);
   await page.locator('.stats-grid').waitFor();
   await page.evaluate(lang=>(globalThis as any).setLocale(lang),restricted?'ar':'en');
   await page.click('[data-page=companies]');
   await page.click('[data-action=open-company-form]');
   const form=page.locator('#company-form');
   const before=await count();
   console.log('Testing company creation',mode);
   let posts=0,uploads=0;
   page.on('request',req=>{
    if(req.method()!=='POST')return;
    if(req.url()===origin+'/api/companies')posts++;
    if(req.url()===origin+'/api/documents')uploads++;
   });
   for(const [key,value] of Object.entries({...company,englishName:'Fixture '+mode,tradeLicenseNumber:'S01-'+mode}))
    await form.locator('[name='+key+']').fill(value);
   if(restricted){
    assert.equal(await form.locator('[name=documents],[name^=cd-file-]').count(),0);
   }else if(mode!=='refresh'){
    const pdf={name:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 fixture')};
    await form.locator('[name=cd-file-establishmentCard]').setInputFiles(pdf);
    if(mode==='owner')await form.locator('[name=cd-file-tradeLicense]').setInputFiles({...pdf,name:'licence.pdf'});
   }
   if(mode==='upload'||mode==='refresh')
    await page.route(origin+'/api/'+(mode==='upload'?'documents':'bootstrap'),route=>route.fulfill({status:503,json:{error:'unavailable'}}));
   const response=page.waitForResponse(r=>r.url()===origin+'/api/companies'&&r.request().method()==='POST');
   await form.evaluate(el=>{(el as HTMLFormElement).requestSubmit();(el as HTMLFormElement).requestSubmit();});
   const res=await response;
   assert.equal(res.status(),200);
   const saved=await res.json();
   assert.equal(saved.canRead,!restricted);
   assert.equal(saved.canManageFiles,!restricted);
   await form.waitFor({state:'detached'});
   const notice=await page.locator('#central-notice').innerText();
   if(restricted){
    assert.match(notice,/تم إنشاء الشركة.*صلاحية عرضها/);
    assert.doesNotMatch(notice,/فلاتر/);
    assert.equal(await page.locator('[data-company-row]').count(),0);
    assert.equal((await page.request.get(origin+'/api/companies/'+saved.id)).status(),403);
    assert.equal((await page.request.get(origin+'/api/documents?companyId='+saved.id)).status(),403);
   }else if(mode==='owner'){
    assert.equal((await f.req('GET','/api/documents?companyId='+saved.id)).length,2);
   }else assert.match(notice,mode==='upload'?/Company created.*uploads/:/Company created.*refresh/);
   await page.unrouteAll();
   await page.reload();
   await page.locator('[data-page=companies]').waitFor();
   assert.equal(posts,1);
   assert.equal(uploads,mode==='owner'?2:mode==='upload'?1:0);
   assert.equal(await count(),before+1);
   await page.close();
   return saved.id;
   }finally{await app.close();}
  };
  const id=await run('restricted');
  await f.login(staff.username,staff.password);
  await f.req('POST','/api/documents',file(id),403);
  await f.req('GET','/api/companies/'+id,undefined,403);
  await f.login();
  await f.req('POST',grants,{action:'view_company',scope:{type:'company',id},delegable:false});
  await f.login(staff.username,staff.password);
  await f.req('GET','/api/companies/'+id);
  await f.req('POST','/api/documents',file(id),403);
  await f.login();
  for(const mode of ['owner','upload','refresh'] as const)await run(mode);
 }finally{await browser.close();await f.close();}
});
