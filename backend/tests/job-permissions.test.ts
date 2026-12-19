import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {businessCentersFixture} from './business-centers-fixture.js';
import {today} from '../src/vehicle-domain.js';

test('job templates preserve direct grants, allow cross-company collection and isolate individual exceptions',async()=>{
    const f=await businessCentersFixture();
    try{
        for(const file of ['032_collection_account_followups','033_assigned_collection_followup_permission'])
            await f.admin.query(await readFile('supabase/proposed/'+file+'.sql','utf8'));
        const date=today();
        const employee=async(name:string)=>{
            const user=await f.employee();
            const person=await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:user.id,
                nameAr:name,nameEn:name,jobTitle:'Collector',hiredOn:'2026-01-01'});
            return {user,person};
        };
        const mohsin=await employee('Mohsin Synthetic'),other=await employee('Other Collector');
        for(const [id,emirate] of [[f.co1,'Dubai'],[f.co2,'Sharjah']]){
            const company=await f.req('GET','/api/companies/'+id);
            await f.req('PATCH','/api/companies/'+id,{revision:company.revision,englishName:'Synthetic Twin',
                arabicName:'شركة تجريبية',tradeLicenseNumber:'200000',emirate});
        }
        const co3=(await f.req('POST','/api/companies',{englishName:'Third company',arabicName:'الشركة الثالثة',
            tradeLicenseNumber:'300000',emirate:'Ajman',status:'Active'})).id;
        await f.req('POST','/api/users/'+mohsin.user.id+'/grants',{action:'customer_view',scope:{type:'company',id:f.co1},delegable:false});
        const template={id:'collector',jobTitle:'Collector',actions:['ledger_assigned_followup']};
        const planTemplate=(value:any)=>f.req('POST','/api/job-permission-templates/plan',value);
        const applyTemplate=(value:any,planHash:string)=>f.req('POST','/api/job-permission-templates/apply',{...value,planHash});
        const initial=await planTemplate(template);
        assert.deepEqual(initial.employees,[]);
        await applyTemplate(template,initial.planHash);
        const url=(id:string)=>'/api/users/'+id;
        const summary=(id:string)=>f.req('GET',url(id)+'/permission-summary');
        const grant=async(userId:string,companyIds:string[],opts:any={})=>{
            const info=await summary(userId);
            const body={revision:info.user.revision,grantVersion:info.grantVersion,
                adds:opts.adds||[],revokeIds:opts.revokeIds||[],
                jobScope:{companyIds,enroll:opts.enroll??true,exceptions:opts.exceptions||[]}};
            const plan=await f.req('POST',url(userId)+'/permission-plan',body);
            return {plan,apply:()=>f.req('POST',url(userId)+'/permission-apply',{...body,confirm:true,planHash:plan.planHash})};
        };
        await f.req('PATCH',url(mohsin.user.id),{revision:(await summary(mohsin.user.id)).user.revision,companyIds:[f.co1,f.co2]});
        if(process.env.AB_JOB_PERMISSION_SCREENSHOTS){
            const {build}=await import('../src/app.js'),{chromium}=await import('playwright');
            const origin='http://127.0.0.1:3528',directory=process.env.AB_JOB_PERMISSION_SCREENSHOTS;
            const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
            await app.listen({host:'127.0.0.1',port:3528});
            const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
            try{
                for(const [locale,width] of [['ar',1440],['ar',390],['en',1440],['en',390]] as const){
                const page=await browser.newPage({viewport:{width,height:960},isMobile:width<500,hasTouch:width<500});
                const login=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username:f.username,password:f.password}});
                assert.equal(login.status(),200);
                await page.goto(origin);
                await page.locator('.stats-grid').waitFor();
                await page.evaluate(lang=>(globalThis as any).setLocale(lang),locale);
                if(width<500)await page.locator('[data-ws-menu]').click();
                if(!await page.locator('[data-page=users]').isVisible())await page.locator('[data-sidebar-group=systemSettings]').click();
                await page.locator('[data-page=users]').click();
                await page.locator('[data-ws=page][data-value=roles]').click();
                await page.locator('[data-job-templates]').click();
                const dialog=page.locator('dialog').filter({has:page.locator('[data-job-template-form]')});
                const editor=dialog.locator('[data-job-template-form]'),search=editor.locator('[data-job-permission-search]');
                await editor.locator('[data-job-actions] h4').first().waitFor();
                const geometry=()=>dialog.evaluate(element=>[element.clientWidth,element.clientHeight]);
                const initialSize=await geometry();
                const listHeight=()=>editor.locator('[data-job-actions]').evaluate(element=>element.clientHeight);
                const initialListHeight=await listHeight();
                if(width>=720){
                    assert(Math.abs(initialSize[0]-800)<=4);
                    await dialog.locator('[data-window-max]').click();
                    assert((await listHeight())>initialListHeight);
                    await dialog.locator('[data-window-max]').click();
                    assert.deepEqual(await geometry(),initialSize);
                    await dialog.evaluate(element=>{element.style.width="860px";element.style.height="880px";});
                    assert((await listHeight())>initialListHeight);
                    await dialog.evaluate(element=>{element.style.width="800px";element.style.removeProperty('height');});
                }
                const scrollable=await editor.locator('[data-job-actions]').evaluate(el=>{
                    for(const section of el.querySelectorAll('details'))section.open=true;
                    el.scrollTop=el.scrollHeight;
                    return el.scrollTop>0&&getComputedStyle(el).overflowY==='auto';
                });
                assert(scrollable);
                const frame=await dialog.boundingBox(),footer=await editor.locator('[type=submit]').boundingBox();
                assert(frame&&footer&&footer.y+footer.height<=frame.y+frame.height);
                const headings=await editor.locator('[data-job-actions] h4').allTextContents();
                assert.match(headings[0],locale==='ar'?/الصلاحيات المختارة/:/Selected permissions/);
                assert.match(headings[1],locale==='ar'?/صلاحيات التحصيل/:/Collection permissions/);
                await search.fill(locale==='ar'?'الخزينة المحاسبة إيداع':'treasury accounting deposit');
                const treasury=editor.locator('[data-job-actions] h5').filter({hasText:locale==='ar'?'الخزينة والمحاسبة':'Treasury and accounting'});
                assert.equal(await treasury.count(),1);
                const deposit=editor.locator('[name=action][value=ledger_deposit]');
                assert.equal(await deposit.count(),1);
                assert.equal(await deposit.locator('..').innerText(),locale==='ar'?'تسجيل إيداع':'Record deposit');
                const customer=editor.locator('[name=action][value=customer_view]');
                await search.fill('customer view');
                await customer.click();
                await search.fill('ledger collect');
                assert.equal(await customer.count(),0);
                await editor.locator('[name=action][value=ledger_collect]').click();
                await search.fill('');
                assert.equal(await customer.isChecked(),true);
                await search.fill('ledger assigned followup');
                const request=page.waitForRequest(r=>r.url().endsWith('/job-permission-templates/plan'));
                await editor.getByRole('button',{name:locale==='ar'?'مراجعة أثر التغييرات':'Review impact'}).click();
                assert.deepEqual((await request).postDataJSON().actions.sort(),['customer_view','ledger_assigned_followup','ledger_collect']);
                await dialog.locator('[data-job-template-cancel]').click();
                assert.equal(await editor.locator('[name=action][value=ledger_assigned_followup]').isChecked(),true);
                await search.fill('customer view');
                assert.equal(await customer.isChecked(),true);
                const readTemplate=async()=>(await f.req('GET','/api/job-permission-templates')).templates.find((row:any)=>row.id==='collector').actions;
                assert.deepEqual(await readTemplate(),['ledger_assigned_followup']);
                await search.fill('ledger assigned followup');
                await editor.locator('[name=action][value=ledger_assigned_followup]').click();
                for(const maximize of width>=720?[false,true]:[false]){
                    if(maximize)await dialog.locator('[data-window-max]').click();
                    const before=await geometry();
                    const submit=editor.locator('[type=submit]');
                    await submit.click();
                    const impact=dialog.locator('[data-job-template-review]');
                    await impact.locator('[data-job-template-only]').waitFor();
                    assert.deepEqual(await geometry(),before);
                    assert.match(await impact.innerText(),locale==='ar'?/الصلاحيات المحذوفة/:/Removed permissions/);
                    const contained=await impact.evaluate(el=>{
                        const content=el.querySelector('.job-template-impact')!,footer=el.querySelector('.job-template-footer')!;
                        const frame=el.closest('dialog')!.getBoundingClientRect();
                        return getComputedStyle(content).overflowY==='auto'&&footer.getBoundingClientRect().bottom<=frame.bottom;
                    });
                    assert(contained);
                    assert.deepEqual(await readTemplate(),['ledger_assigned_followup']);
                    await impact.locator('[data-job-template-cancel]').click();
                    assert.deepEqual(await geometry(),before);
                    assert.equal(await editor.locator('[name=action][value=ledger_assigned_followup]').isChecked(),false);
                    if(maximize)await dialog.locator('[data-window-max]').click();
                }
                if(width>=720&&locale==='en')await dialog.locator('[data-window-max]').click();
                await editor.locator('[type=submit]').click();
                const applied=page.waitForResponse(r=>r.url().endsWith('/job-permission-templates/apply'));
                await dialog.locator('[data-job-template-save]').click();
                assert.equal((await applied).status(),200);
                await dialog.waitFor({state:'detached'});
                assert.deepEqual(await readTemplate(),['customer_view','ledger_collect']);
                await applyTemplate(template,(await planTemplate(template)).planHash);
                await page.locator('#permission-user').selectOption(mohsin.user.id);
                await page.locator('[data-job-enroll]').check();
                const target='[value="ledger_collect"]',available=page.locator('[data-permission-choice=available]'+target),
                    granted=page.locator('[data-permission-choice=granted]'+target);
                await page.locator('[data-permission-search=available]').fill('ledger collect');
                await page.locator('[data-permission-search=granted]').fill('ledger collect');
                assert.equal(await available.count(),1);
                await available.check();
                await page.locator('[data-permission-move=add]').click();
                assert.equal(await available.count(),0);
                assert.equal(await granted.count(),1);
                assert.equal(await page.locator('[data-permission-company-picker]').count(),0);
                const review=page.locator('#permission-confirmation');
                await page.locator('#permission-plan [type=submit]').click();
                await review.locator('[data-account-permission-review]').waitFor();
                assert.equal(await review.locator('[data-permission-review-change]').count(),2);
                assert.match(await review.innerText(),new RegExp(f.co1.slice(0,8)));
                assert.match(await review.innerText(),new RegExp(f.co2.slice(0,8)));
                await review.screenshot({path:directory+'/account-review-'+locale+'-'+width+'.png'});
                await review.locator('[data-permission-cancel]').click();
                assert.equal(await granted.count(),1);
                await granted.check();
                await page.locator('[data-permission-move=remove]').click();
                assert.equal(await available.count(),1);
                assert.equal(await granted.count(),0);
                await page.close();
                }
            }finally{await browser.close();await app.close();}
        }
        assert.equal((await summary(mohsin.user.id)).employee.companyId,f.co1);
        const receipt={action:'ledger_collect',scope:{type:'company',id:f.co1},delegable:false};
        const authorizations=await grant(mohsin.user.id,[f.co1,f.co2,co3],{adds:[receipt,{...receipt,scope:{...receipt.scope,id:co3}}]});
        assert.equal(authorizations.plan.job.added.length,3);
        assert.equal(authorizations.plan.added.length,2);
        await authorizations.apply();
        const unchanged=await grant(mohsin.user.id,[f.co1,f.co2],{enroll:false});
        assert.deepEqual(unchanged.plan.review.changes,[]);
        assert.deepEqual(unchanged.plan.review.companies.map((row:any)=>[row.followup,row.receipt]),[[true,true],[true,false]]);
        await (await grant(other.user.id,[f.co1])).apply();
        const report=await summary(mohsin.user.id);
        assert.equal(report.employee.companyId,f.co1);
        assert.equal((await f.admin.query('select id from ab.hr_assignments where employee_id=$1',[mohsin.person.id])).rowCount,0);
        assert.equal(report.directGrants.filter((g:any)=>g.action==='customer_view').length,1);
        assert.equal(report.directGrants.filter((g:any)=>g.action==='ledger_collect').length,2);

        const bill=async(companyId:string,fullName:string,phone:string)=>{
            const customerId=(await f.req('POST','/api/customers',{profile:{companyId,fullName,type:'owner',status:'Active',
                phones:[{id:'test-phone',number:phone,status:'valid'}]}})).id;
            const invoice=await f.bill('300',f.items.loan,{companyId,customerId,issuedOn:date,dueOn:date});
            const account={companyId,customerId,currency:'AED'};
            const candidates=await f.req('GET','/api/collections/account?'+new URLSearchParams(account));
            assert(candidates.employees.some((row:any)=>row.id===mohsin.person.id));
            return {task:(await f.req('POST','/api/collections/account/assign',{...account,employeeId:mohsin.person.id})).id,invoiceId:invoice.id,...account};
        };
        const a=await bill(f.co1,'Customer for A','+971500000151'),b=await bill(f.co2,'Customer for B','+971500000152');
        await f.login(mohsin.user.username,mohsin.user.password);
        assert.equal((await f.req('GET','/api/collections/tasks/'+a.task)).canRecordReceipt,true);
        assert.equal((await f.req('GET','/api/collections/tasks/'+b.task)).canRecordReceipt,false);
        const recordReceipt=({task,invoiceId,...account}:typeof a,status:number)=>f.req('POST','/api/ledger/collections/invoices',
            {...account,taskId:task,receivedOn:date,actualCashReceived:true,invoices:[{invoiceId,amount:'100'}]},status);
        await recordReceipt(b,403);
        await recordReceipt(a,200);
        assert.equal((await f.req('GET','/api/collections/tasks/'+a.task)).account.outstanding,'200.000');

        await f.req('POST','/api/collections/tasks/'+b.task+'/attempts',{chainVersion:2,phoneId:'test-phone',outcome:'answered',note:'Reached customer'});
        await f.req('GET','/api/ledger/receivables?companies='+f.co2,undefined,403);
        await f.req('POST','/api/job-permission-templates/plan',template,403);
        await f.login();
        const exception={companyId:f.co1,action:'ledger_assigned_followup',excluded:true};
        const revoke=await grant(mohsin.user.id,[f.co1],{exceptions:[exception],enroll:false,revokeIds:[
            report.directGrants.find((g:any)=>g.action==='ledger_collect').id
        ]});
        assert.equal(revoke.plan.job.revoked.length,1);
        assert.deepEqual(revoke.plan.review.companies.map((row:any)=>[row.followup,row.receipt]),[[false,false]]);
        await revoke.apply();
        assert.deepEqual((await summary(mohsin.user.id)).directGrants.filter((g:any)=>g.action==='ledger_collect').map((g:any)=>g.scope.id),[co3]);
        assert.equal((await summary(other.user.id)).jobPermissions.managedIds.length,1);
        await f.login(mohsin.user.username,mohsin.user.password);
        await f.req('GET','/api/collections/tasks/'+a.task,undefined,403);
        assert.equal((await f.req('GET','/api/collections/tasks/'+b.task)).account.outstanding,'300.000');
        await f.login();
        await (await grant(mohsin.user.id,[f.co1],{exceptions:[{...exception,excluded:false}],enroll:false})).apply();
        const revise={...template,actions:[...template.actions,'customer_view']},impact=await planTemplate(revise);
        assert.equal(impact.employees.length,2);
        assert.deepEqual(impact.employees.find((row:any)=>row.userId===mohsin.user.id).add.map((row:any)=>row.companyId).sort(),[f.co2,co3].sort());
        await applyTemplate(revise,impact.planHash);
        assert((await summary(mohsin.user.id)).directGrants.some((g:any)=>g.action==='customer_view'&&g.scope.id===f.co1&&
            !(report.jobPermissions.managedIds as string[]).includes(g.id)));
    }finally{await f.close();}
});

test('account-scope receipt authorization applies once, preserves older grants, and enforces company membership at receipt time',async()=>{
    const f=await businessCentersFixture();
    try{
        for(const file of ['032_collection_account_followups','033_assigned_collection_followup_permission'])
            await f.admin.query(await readFile('supabase/proposed/'+file+'.sql','utf8'));
        const user=await f.employee(),url='/api/users/'+user.id,date=today();
        await f.req('PATCH',url,{revision:1,companyIds:[f.co1,f.co2]});
        const person=await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:user.id,
            nameAr:'محسن تجريبي',nameEn:'Mohsin Synthetic',jobTitle:'Collector',hiredOn:'2026-01-01'});
        const outside=(await f.req('POST','/api/companies',{englishName:'Outside account',arabicName:'خارج النطاق',
            tradeLicenseNumber:'99111',status:'Active'})).id;
        await f.req('POST',url+'/grants',{action:'customer_view',scope:{type:'company',id:outside},delegable:false});
        const summary=()=>f.req('GET',url+'/permission-summary');
        const template={id:'collector',jobTitle:'Collector',actions:['ledger_assigned_followup','vehicle_view']};
        const templatePlan=await f.req('POST','/api/job-permission-templates/plan',template);
        await f.req('POST','/api/job-permission-templates/apply',{...template,planHash:templatePlan.planHash});
        const apply=async(operations:{action:string;operation:string}[],enroll=false)=>{
            const info=await summary();
            const body={revision:info.user.revision,grantVersion:info.grantVersion,adds:[],revokeIds:[],accountScope:{enroll,operations}};
            const plan=await f.req('POST',url+'/permission-plan',body);
            await f.req('POST',url+'/permission-apply',{...body,planHash:plan.planHash,confirm:true});
            return plan;
        };
        await f.req('POST',url+'/grants',{action:'ledger_collect',scope:{type:'company',id:f.co1},delegable:false});
        const oldReceipt=(await summary()).directGrants.find((row:any)=>row.action==='ledger_collect');
        assert.equal(oldReceipt.scope.id,f.co1);
        assert.equal((await summary()).directGrants.filter((row:any)=>row.action==='ledger_collect').length,1);
        const plan=await apply([{action:'ledger_collect',operation:'grant'},{action:'vehicle_view',operation:'exclude'}],true);
        assert.deepEqual(plan.added.filter((row:any)=>row.action==='ledger_collect').map((row:any)=>row.scope.id),[f.co2]);
        assert.deepEqual(plan.review.companies.map((row:any)=>[row.id,row.followup,row.receipt]).sort(),[[f.co1,true,true],[f.co2,true,true]].sort());
        assert.equal((await summary()).directGrants.find((row:any)=>row.action==='customer_view').scope.id,outside);
        const account=async(companyId:string,customerId:string)=>{
            const invoice=await f.bill('300',f.items.loan,{companyId,customerId,issuedOn:date,dueOn:date});
            const task=await f.req('POST','/api/collections/account/assign',{companyId,customerId,currency:'AED',employeeId:person.id});
            return {companyId,customerId,taskId:task.id,currency:'AED',receivedOn:date,actualCashReceived:true,invoices:[{invoiceId:invoice.id,amount:'100'}]};
        };
        const a=await account(f.co1,f.client!),b=await account(f.co2,f.client2!);
        await f.login(user.username,user.password);
        const receipt=(body:any,status=200)=>f.req('POST','/api/ledger/collections/invoices',body,status);
        await receipt(a);await receipt(b);
        await receipt({...b,companyId:outside},403);
        await f.login();
        const changeScope=async(companyIds:string[])=>f.req('PATCH',url,{revision:(await summary()).user.revision,companyIds});
        const customerId=(await f.req('POST','/api/customers',{profile:{companyId:outside,fullName:'New scope customer',
            type:'owner',status:'Active',phones:[{id:'phone',number:'+971500000153',status:'valid'}]}})).id;
        await changeScope([f.co1,f.co2,outside]);
        const expanded=await summary();
        const keys=(action:string)=>expanded.directGrants.filter((row:any)=>row.action===action).map((row:any)=>row.scope.id);
        assert.deepEqual(new Set(keys('ledger_collect')),new Set([f.co1,f.co2,outside]));
        assert.deepEqual(new Set(keys('ledger_assigned_followup')),new Set([f.co1,f.co2,outside]));
        assert.deepEqual(keys('vehicle_view'),[]);
        assert.deepEqual(keys('customer_view'),[outside]);
        const accounts:Record<string,string>={};
        for(const [field,kind] of [['custodyAccountId','asset'],['chequeTransitAccountId','asset'],['customerCreditAccountId','liability']]){
            const account=await f.req('POST','/api/ledger/accounts',{code:'test-'+field,nameAr:'حساب تجريبي '+field,
                nameEn:'Synthetic '+field,kind,companyIds:[outside],currency:'AED'});
            accounts[field]=account.charts[0].id;
        }
        await f.req('POST','/api/ledger/configuration',{companyId:outside,currency:'AED',
            ...accounts,workdays:[1,2,3,4,5],holidays:[],depositDays:1});
        const third=await account(outside,customerId);
        await f.login(user.username,user.password);
        await receipt(third);
        await f.login();
        await changeScope([f.co1]);
        assert.equal((await summary()).directGrants.find((row:any)=>row.action==='ledger_collect').id,oldReceipt.id);
        assert.equal((await summary()).directGrants.find((row:any)=>row.action==='customer_view').scope.id,outside);
        await f.login(user.username,user.password);
        await receipt(b,403);
        await receipt(third,403);
        await f.login();
        await changeScope([f.co1,outside]);
        await f.login(user.username,user.password);
        await receipt({...third,invoices:third.invoices.map(row=>({...row,amount:'50'}))});
    }finally{await f.close();}
});
