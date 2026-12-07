import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {businessCentersFixture} from './business-centers-fixture.js';
import {today} from '../src/vehicle-domain.js';

test('collector preset saves two company grants atomically and opens only assigned collection tasks',async()=>{
    const f=await businessCentersFixture();
    try{
        for(const name of ['032_collection_account_followups','033_assigned_collection_followup_permission']){
            const sql=await readFile('supabase/proposed/'+name+'.sql','utf8');
            await f.admin.query(sql);
            await f.admin.query(sql);
        }
        const date=today(),worker=await f.employee(),other=await f.employee(),noProfile=await f.employee(),disabled=await f.employee();
        const employee=async(userId:string)=>f.req('POST','/api/personnel/employees',{companyId:f.co1,userId,
            nameAr:'محصل تجريبي',nameEn:'Synthetic collector',jobTitle:'Collector',hiredOn:'2026-01-01'});
        const person=await employee(worker.id),colleague=await employee(other.id);
        await employee(disabled.id);
        await f.admin.query("update ab.users set status='Disabled' where id=$1",[disabled.id]);
        const addAssignment=(companyId:string)=>f.req('POST','/api/personnel/employees/'+person.id+'/assignments',
            {companyId,effectiveOn:date,jobTitle:'Collector'});
        await addAssignment(f.co2);
        for(const [id,emirate] of [[f.co1,'Dubai'],[f.co2,'Sharjah']]){
            const company=await f.req('GET','/api/companies/'+id);
            await f.req('PATCH','/api/companies/'+id,{revision:company.revision,englishName:'Synthetic Twin',
                arabicName:'شركة تجريبية',tradeLicenseNumber:'200000',emirate});
        }
        const co3=(await f.req('POST','/api/companies',{arabicName:'خارج نطاق العمل',englishName:'Outside work scope',tradeLicenseNumber:'300000',status:'Active'})).id;
        const grant=async(userId:string,companyIds:string[],includeReceipt=false)=>{
            const url='/api/users/'+userId;
            const summary=await f.req('GET',url+'/permission-summary');
            const request={revision:summary.user.revision,grantVersion:summary.grantVersion,
                collector:{companyIds,includeReceipt},adds:[],revokeIds:[]};
            const plan=await f.req('POST',url+'/permission-plan',request);
            return {summary,plan,save:(status=200,key?:string)=>f.req('POST',url+'/permission-apply',{...request,
                confirm:true,planHash:plan.planHash},status,key)};
        };
        const mixed=await grant(worker.id,[f.co1,co3]);
        assert.equal(mixed.plan.collector[1].reason,'collectorOutsideWorkScope');
        await mixed.save(422);
        assert.equal((await f.req('GET','/api/users/'+worker.id+'/permission-summary')).directGrants.length,mixed.summary.directGrants.length);
        assert.equal((await grant(noProfile.id,[f.co1])).plan.collector[0].reason,'collectorEmployeeInactive');
        assert.equal((await grant(disabled.id,[f.co1])).plan.collector[0].reason,'collectorAccountInactive');
        if(process.env.AB_COLLECTOR_SCREENSHOTS){
            const {build}=await import('../src/app.js');
            const {chromium}=await import('playwright');
            const origin='http://127.0.0.1:3527';
            const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
            await app.listen({host:'127.0.0.1',port:3527});
            const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
            try{
                for(const [locale,width] of [['ar',1440],['en',390]] as const){
                    const page=await browser.newPage({viewport:{width,height:940},isMobile:width<500,hasTouch:width<500});
                    const login=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username:f.username,password:f.password}});
                    assert.equal(login.status(),200);
                    await page.goto(origin);
                    await page.locator('.stats-grid').waitFor();
                    await page.evaluate(lang=>(globalThis as any).setLocale(lang),locale);
                    if(width<500)await page.locator('[data-ws-menu]').click();
                    if(!await page.locator('[data-page=users]').isVisible())await page.locator('[data-sidebar-group=systemSettings]').click();
                    await page.locator('[data-page=users]').click();
                    await page.locator('[data-ws=page][data-value=roles]').click();
                    await page.locator('#permission-user').selectOption(worker.id);
                    const options=page.locator('[data-collector-options]');
                    await options.locator('summary').click();
                    for(const id of [f.co1,f.co2]){
                        const company=options.locator('[name=collectorCompany][value="'+id+'"]');
                        await company.check();
                        assert.match(await company.locator('..').innerText(),new RegExp('200000.*'+id));
                    }
                    assert.equal(await options.locator('[name=collectorReceipt]').isChecked(),false);
                    await options.screenshot({path:process.env.AB_COLLECTOR_SCREENSHOTS+'/collector-selection-'+locale+'.png'});
                    await page.locator('#permission-plan [type=submit]').click();
                    const review=page.locator('#permission-confirmation');
                    await review.locator('[data-permission-confirm]').waitFor();
                    assert.equal(await review.locator('[data-collector-review] li').count(),2);
                    assert.equal(await review.locator('[data-permission-confirm]').isEnabled(),true);
                    await review.screenshot({path:process.env.AB_COLLECTOR_SCREENSHOTS+'/collector-review-'+locale+'.png'});
                    await page.close();
                }
            }finally{await browser.close();await app.close();}
        }
        const valid=await grant(worker.id,[f.co1,f.co2]);
        assert.deepEqual(valid.summary.companies.filter((co:any)=>[f.co1,f.co2].includes(co.id)).map((co:any)=>[co.name,co.licenseNumber]),[
            ['Synthetic Twin','200000'],['Synthetic Twin','200000']]);
        assert.deepEqual(valid.plan.added.map((g:any)=>g.action),['ledger_assigned_followup','ledger_assigned_followup']);
        assert(valid.plan.collector.every((row:any)=>row.reason===null));
        const key=crypto.randomUUID();
        assert.equal((await valid.save(200,key)).added,2);
        assert.equal((await valid.save(200,key)).added,2);
        assert.equal((await grant(worker.id,[f.co1,f.co2])).plan.added.length,0);
        assert.equal((await f.admin.query("select 1 from ab.audit_events where entity_id=$1 and action='granted' and 'ledger_assigned_followup'=any(fields)",[worker.id])).rowCount,2);
        await (await grant(other.id,[f.co1])).save();
        const bill=async(companyId:string,fullName:string,phone:string)=>{
            const customerId=(await f.req('POST','/api/customers',{profile:{companyId,fullName,type:'owner',status:'Active',
                phones:[{id:'test-phone',number:phone,status:'valid'}]}})).id;
            const invoice=await f.bill('300',f.items.loan,{companyId,customerId,issuedOn:date,dueOn:date});
            return {companyId,customerId,currency:'AED',invoiceId:invoice.id};
        };
        const a=await bill(f.co1,'Collector test A','+971500000101'),b=await bill(f.co2,'Collector test B','+971500000102');
        const foreign=await bill(f.co1,'Colleague test','+971500000103');
        const assign=async({invoiceId,...account}:typeof a,employeeId:string)=>{
            const assignment=await f.req('GET','/api/collections/account?'+new URLSearchParams(account));
            assert(assignment.employees.some((row:any)=>row.id===employeeId));
            return (await f.req('POST','/api/collections/account/assign',{...account,employeeId})).id;
        };
        const taskA=await assign(a,person.id),taskB=await assign(b,person.id),taskOther=await assign(foreign,colleague.id);
        await f.login(worker.username,worker.password);
        await f.req('GET','/api/ledger/receivables?companies='+f.co1,undefined,403);
        await f.req('GET','/api/customers/'+a.customerId,undefined,403);
        const work=(await f.req('GET','/api/my-work?bucket=collections')).rows.filter((row:any)=>row.sourceType==='collection_account');
        assert.deepEqual(work.filter((row:any)=>row.own).map((row:any)=>row.id).sort(),[taskA,taskB].sort());
        const shared=work.find((row:any)=>row.id===taskOther);
        assert(shared?.shared&&!shared.claimable&&shared.assignee.nameEn);
        const contact={chainVersion:2,phoneId:'test-phone',outcome:'answered',note:'Synthetic contact'};
        await f.req('GET','/api/collections/tasks/'+taskOther,undefined,403);
        await f.req('POST','/api/collections/tasks/'+taskOther+'/attempts',contact,403);
        for(const task of [taskA,taskB]){
            const details=await f.req('GET','/api/collections/tasks/'+task);
            assert.equal(details.account.outstanding,'300.000');
            assert.equal(details.canRecordReceipt,false);
            await f.req('POST','/api/collections/tasks/'+task+'/attempts',contact);
        }
        const receipt=(taskId:string,{invoiceId,...account}:typeof a,status:number)=>f.req('POST','/api/ledger/collections/invoices',{
            ...account,taskId,receivedOn:date,actualCashReceived:true,invoices:[{invoiceId,amount:'100'}]},status);
        await receipt(taskA,a,403);
        await f.login();
        const receiptGrant=await grant(worker.id,[f.co1],true);
        assert.deepEqual(receiptGrant.plan.added.map((g:any)=>g.action),['ledger_collect']);
        await receiptGrant.save();
        await f.login(worker.username,worker.password);
        await receipt(taskA,foreign,403);
        await receipt(taskA,{...a,invoiceId:foreign.invoiceId},422);
        await receipt(taskB,b,403);
        await receipt(taskA,a,200);
        assert.equal((await f.req('GET','/api/collections/tasks/'+taskA)).account.outstanding,'200.000');
        await f.login();
        const state=(await grant(worker.id,[f.co1,f.co2])).summary;
        const revoke={revision:state.user.revision,grantVersion:state.grantVersion,adds:[],
            revokeIds:[state.directGrants.find((g:any)=>g.action==='ledger_assigned_followup'&&g.scope.id===f.co2).id]};
        const url='/api/users/'+worker.id;
        const plan=await f.req('POST',url+'/permission-plan',revoke);
        await f.req('POST',url+'/permission-apply',{...revoke,confirm:true,planHash:plan.planHash});
        await f.login(worker.username,worker.password);
        await f.req('GET','/api/collections/tasks/'+taskB,undefined,403);
        await f.req('POST','/api/collections/tasks/'+taskB+'/attempts',contact,403);
    }finally{await f.close();}
});
