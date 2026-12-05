const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fixture=require('../../work/scoped-permission-browser.json');
const origin='http://127.0.0.1:3503';

(async()=>{
    const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
    try{
        {
            const locale=process.env.AB_LOCALE||'en',width=Number(process.env.AB_WIDTH||1440);
            const owner=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
            const employee=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
            const login=async(page,{username,password})=>{
                const response=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username,password}});
                assert.equal(response.status(),200);
                await page.goto(origin);
                await page.locator('.stats-grid').waitFor();
                await page.evaluate(lang=>setLocale(lang),locale);
            };
            const sidebar=async(page,section)=>{
                if(width<500)await page.locator('[data-ws-menu]').click();
                const button=page.locator('[data-page="'+section+'"]');
                if(!await button.isVisible())await page.locator('[data-sidebar-group="systemSettings"]').click();
                await button.click();
            };
            await login(owner,fixture);
            await sidebar(owner,'users');
            await owner.locator('[data-ws=page][data-value=roles]').click();
            await owner.locator('#permission-user').selectOption(fixture.permissionCase.employee.id);
            const plan=owner.locator('#permission-plan');
            await plan.locator('[name=scope]').selectOption('company:'+fixture.companyId);
            assert.match(await plan.locator('[data-permission-scope-summary]').innerText(),/200000/);
            for(const action of ['ledger_view','ledger_report']){
                await owner.locator('[data-permission-search=available]').fill(action.replaceAll('_',' '));
                await owner.locator('[data-permission-choice=available][value="'+action+'"]').check();
                await owner.locator('[data-permission-move=add]').click();
            }
            assert.match(await owner.locator('[data-permission-draft-status]').innerText(),/2/);
            await plan.locator('[type=submit]').click();
            const summary=owner.locator('#permission-confirmation');
            await summary.locator('[data-permission-confirm]').waitFor();
            assert.ok(await plan.isHidden());
            assert.match(await summary.innerText(),/محسن تجريبي|Mohsin Synthetic/);
            await owner.route('**/permission-apply',route=>route.fulfill({status:403,json:{error:'ownerOnly'}}),{times:1});
            await summary.locator('[data-permission-confirm]').click();
            await summary.locator('[data-permission-error]').getByText(/رفض الخادم|server denied/).waitFor();
            await summary.locator('[data-permission-confirm]').click();
            await owner.locator('[data-permission-result]').getByText(locale==='ar'?'تم حفظ تغييرات الصلاحيات.':'Permission changes saved.').waitFor();

            await login(employee,fixture.permissionCase.employee);
            await sidebar(employee,'financialManagement');
            const nav=employee.locator('.ld-navigation');
            await nav.locator('[data-id=custody]').click();
            await employee.locator('[data-ld=handover-details][data-id="'+fixture.permissionCase.handoverId+'"]').waitFor();
            assert.equal(await employee.locator('[data-ld-form=handover],[data-ld=receive]').count(),0);
            await nav.locator('[data-id=invoices]').click();
            await employee.locator('[data-ld=invoice-details]').first().waitFor();
            assert.equal(await employee.locator('[data-ld-form=invoice],[data-ld=invoice-correct]').count(),0);
            await nav.locator('[data-id=reports]').click();
            await nav.locator("[data-id=reports][aria-current=true]").waitFor();
            assert.equal(await nav.locator('[data-id=closing],[data-id=cards]').count(),0);
            assert.equal(await employee.locator('[data-ld-form=report] [name=kind] option[value=collections]').count(),1);
            assert.equal(await employee.locator('[data-ld-form=report] [name=kind] option[value=cards]').count(),0);
            assert.equal(await employee.locator('#ld-company option[value="'+fixture.otherCompanyId+'"]').count(),0);
            const report=(kind,company)=>'/api/ledger/reports?'+new URLSearchParams({companies:company,kind,from:'2026-01-01',to:'2026-12-31'});
            assert.equal((await employee.request.get(origin+report('collections',fixture.companyId))).status(),200);
            assert.equal((await employee.request.get(origin+report('cards',fixture.companyId))).status(),403);
            assert.equal((await employee.request.get(origin+report('collections',fixture.otherCompanyId))).status(),403);
            assert.equal((await employee.request.get(origin+'/api/ledger/closing-review?companyId='+fixture.companyId+'&month=2026-01-01')).status(),403);
            assert.equal((await employee.request.get(origin+'/api/users/'+fixture.permissionCase.employee.id+'/permission-summary')).status(),403);
            assert.equal(await employee.locator('[data-ws=page][data-value=roles]').count(),0);
            const denied=await employee.evaluate(async id=>{
                try{await ABCentral.api('ledger/custody/handovers/'+id+'/receive','POST',{actual:'100',reason:'Synthetic'},crypto.randomUUID());}
                catch(error){return error.status;}
            },fixture.permissionCase.handoverId);
            assert.equal(denied,403);

            await owner.locator('[data-permission-search=granted]').fill('ledger report');
            await owner.locator('[data-permission-choice=granted]:not(:disabled)').check();
            await owner.locator('[data-permission-move=remove]').click();
            await plan.locator('[type=submit]').click();
            await summary.locator('[data-permission-confirm]').click();
            await owner.locator('[data-permission-result]').getByText(locale==='ar'?'تم حفظ تغييرات الصلاحيات.':'Permission changes saved.').waitFor();
            assert.equal((await employee.request.get(origin+report('collections',fixture.companyId))).status(),403);
            // Clear the remaining read grant before using the same synthetic account at another viewport.
            await owner.locator('[data-permission-search=granted]').fill('ledger view');
            await owner.locator('[data-permission-choice=granted]:not(:disabled)').check();
            await owner.locator('[data-permission-move=remove]').click();
            await plan.locator('[type=submit]').click();
            await summary.locator('[data-permission-confirm]').click();
            await owner.locator('[data-permission-result]').getByText(locale==='ar'?'تم حفظ تغييرات الصلاحيات.':'Permission changes saved.').waitFor();
            await employee.close();
            await owner.close();
            console.log('PASS scoped owner grant/revoke, finance view and server denials',locale,width);
        }
    }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
