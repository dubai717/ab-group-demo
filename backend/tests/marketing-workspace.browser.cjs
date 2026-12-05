const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const fixture=require('../../work/marketing-workspace-fixture.json');
const origin='http://127.0.0.1:3514';
const width=Number(process.env.AB_WIDTH||1440),locale=process.env.AB_LOCALE||'en';

(async()=>{
    const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
    try{
        const login=async creds=>{
            const page=await browser.newPage({viewport:{width,height:1000},isMobile:width<500,hasTouch:width<500,acceptDownloads:true});
            const response=await page.request.post(origin+'/api/login',{headers:{origin,'x-ab-request':'1'},data:{username:creds.username,password:creds.password}});
            assert.equal(response.status(),200);
            await page.goto(origin);
            await page.locator('.stats-grid').waitFor();
            await page.evaluate(lang=>setLocale(lang),locale);
            return page;
        };
        const navigate=async(page,name)=>{
            if(width<500&&await page.locator('[data-ws-menu]').getAttribute('aria-expanded')!=='true')await page.locator('[data-ws-menu]').click();
            const button=page.locator('[data-page="'+name+'"]');
            if(!await button.isVisible())await page.locator('[data-sidebar-group=businessDevelopment]').click();
            await button.click();
        };
        const tab=(page,key)=>page.locator('.marketing-tabs [data-id="'+key+'"]');
        const owner=await login(fixture);
        await navigate(owner,'marketing');
        await tab(owner,'vehicles').click();
        const root=owner.locator('#marketing-center');
        const search=root.locator('#marketing-search');
        await root.getByRole('cell',{name:'SYN-BUS-200',exact:true}).waitFor();
        await root.getByRole('cell',{name:'SYN-TRUCK-600',exact:true}).waitFor();
        assert.equal(await root.locator('tbody [data-marketing=customer]').count(),2);
        assert.equal(new Set(await root.locator('tbody [data-marketing=customer]').allTextContents()).size,1);
        await search.fill('SYN-BUS');
        await root.getByRole('cell',{name:'SYN-TRUCK-600',exact:true}).waitFor({state:'detached'});
        const download=owner.waitForEvent('download');
        await root.locator('[data-marketing=export]').click();
        const contents=await fs.readFile(await (await download).path(),'utf8');
        assert.match(contents,/SYN-BUS-200/);
        assert.doesNotMatch(contents,/SYN-TRUCK-600/);
        await root.locator('[data-marketing=clear-filters]').click();
        await root.getByRole('cell',{name:'SYN-TRUCK-600',exact:true}).waitFor();
        await root.locator('[data-marketing=filters]').click();
        await root.locator('[data-marketing-filter=serviceLabel]').selectOption(locale==='ar'?'نقل الركاب':'Passenger transport');
        await root.getByRole('cell',{name:'SYN-TRUCK-600',exact:true}).waitFor({state:'detached'});
        await root.locator('[data-marketing=clear-filters]').click();
        assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
        if(process.env.AB_MARKETING_SHOTS){
            const dir=process.env.AB_MARKETING_SHOTS;await fs.mkdir(dir,{recursive:true});
            await owner.screenshot({path:dir+'/marketing-'+locale+'-'+width+'.png',fullPage:true});
        }
        const guide=owner.waitForEvent('popup');
        await root.locator('a[href^="/marketing-guide.html"]').click();
        const manual=await guide;
        await manual.locator('#'+locale+' h1').waitFor();
        await manual.close();

        await navigate(owner,'contractingCompanies');
        const contractLink=owner.locator('[data-contracting=active-contract][data-id="'+fixture.party+':'+fixture.contract+'"]');
        await contractLink.waitFor();
        await contractLink.click();
        await owner.locator('.contract-profile-dialog h2').getByText('Synthetic Active Furniture Contract').waitFor();
        await owner.locator('.contract-profile-dialog [data-close]').first().click();

        const marketer=await login(fixture.marketer);
        await navigate(marketer,'marketing');
        await tab(marketer,'followups').click();
        const followups=marketer.locator('#marketing-center');
        assert.equal(await followups.locator('[data-marketing=export]').count(),0);
        await followups.locator('[data-marketing=vehicle-config][data-id="'+fixture.bus+'"]').waitFor();
        await marketer.route('**/api/marketing/agent',route=>route.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
        await followups.locator('[data-marketing=agent]').click();
        await followups.getByText(locale==='ar'?'تعذّر تحميل الاقتراحات. يمكنك متابعة العمل من السجل.':'Recommendations are unavailable. You can continue using the follow-up register.',{exact:true}).waitFor();
        assert.ok(await followups.locator('[data-marketing=followup]').count());
        await followups.locator('[data-marketing=agent]').click();
        await followups.locator('[data-marketing=draft-message]').first().waitFor({state:'attached'});
        const api=async(path,page=marketer)=>(await page.request.get(origin+'/api/marketing/'+path)).json();
        const recommendations=await api('agent');
        assert.equal(recommendations.externalProvider,false);
        assert.deepEqual(new Set(recommendations.rows.map(r=>r.id)),new Set([fixture.passenger,fixture.furniture]));
        assert.deepEqual(recommendations.rows.find(r=>r.id===fixture.passenger).matches.map(r=>r.id),[fixture.bus]);
        assert.deepEqual(recommendations.rows.find(r=>r.id===fixture.furniture).matches.map(r=>r.id),[fixture.truck]);
        assert.ok(recommendations.rows.every(r=>Number.isFinite(r.days)&&r.stage==='proposal'&&r.score>0));
        assert.equal((await marketer.request.get(origin+'/api/marketing/opportunities/'+fixture.outside+'/matches')).status(),404);
        const card=followups.locator('details').filter({has:marketer.locator('[data-marketing=draft-message][data-id="'+fixture.passenger+'"]')});
        await card.locator('summary').click();
        await card.locator('[data-marketing=draft-message]').click();
        const draft=marketer.locator('dialog[open] textarea');
        await draft.first().waitFor();
        assert.equal(await draft.count(),2);
        await marketer.locator('dialog[open] [data-close]').click();

        await owner.evaluate(async({contract,truck,day})=>{
            await ABCentral.api('marketing/contracts/'+contract+'/allocations','POST',{
                vehicleId:truck,startsAt:day+'T00:30:00+04:00',endsAt:day+'T23:30:00+04:00',reason:'Synthetic test'
            },crypto.randomUUID());
        },fixture);
        const fleet=await api('work-vehicles');
        assert.equal(fleet.rows.find(row=>row.id===fixture.truck).availability,'contracted');
        assert.deepEqual((await api('opportunities/'+fixture.furniture+'/matches')).matches,[]);
        assert.equal((await api('agent')).rows.some(r=>r.id===fixture.furniture),true);
        const followup=followups.locator('[data-marketing=followup][data-id="'+fixture.passenger+'"]');
        await followup.click();
        const editor=marketer.locator('dialog[open] form').filter({has:marketer.locator('[name=result]')});
        await editor.locator('[name=result]').fill('Synthetic response received');
        await editor.locator('[name=reason]').fill('Confirm requested schedule');
        await editor.locator('[name=nextAt]').fill(fixture.day+'T21:00');
        await editor.locator('[type=submit]').click();
        await followups.getByRole('cell',{name:'Synthetic response received',exact:true}).waitFor();
        const saved=(await api('followups')).rows.find(r=>r.id===fixture.passenger);
        assert.equal(saved.result,'Synthetic response received');
        assert.ok(saved.lastContact);
        await tab(marketer,'opportunities').click();
        await marketer.locator('[data-marketing=matches][data-id="'+fixture.furniture+'"]').click();
        await marketer.locator('dialog[open]').getByText(locale==='ar'?/لا توجد مركبة مطابقة/:/No vehicle matches/).waitFor();
        const outside=await login(fixture.outsider);
        assert.equal((await outside.request.get(origin+'/api/marketing/agent')).status(),403);
        console.log('PASS marketing tabs, guide, scoped agent, filtered export, and contract availability',locale,width);
    }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
