const { chromium } = require('playwright'), assert = require('node:assert/strict'), fs = require('node:fs');
(async () => { const f = JSON.parse(fs.readFileSync('work/ledger-browser-fixture.json')), browser = await chromium.launch({ executablePath: process.env.AB_BROWSER_EXECUTABLE || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined), headless: true, args: ['--no-sandbox'] }), p = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = []; p.on('pageerror', x => errors.push(x.message));p.on('response',async r=>{if(r.url().includes('/api/ledger/')&&r.status()>=400){const body=await r.json().catch(()=>({}));console.error('LEDGER_API_FAILURE:',r.status(),body.error||'unknown');}}); try {
    await p.addInitScript(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (/ledger|finance|receipt|invoice|draft|password|token|session|customer/i.test(k))
        throw Error('Sensitive browser persistence'); return original.call(this, k, v); }; });
    await p.goto('http://127.0.0.1:3500');
    await p.fill('#username', f.username);
    await p.fill('#password', f.password);
    await p.locator('#login-form [type=submit]').click();
    await p.locator('.stats-grid').waitFor();
    if (f.schema)
        f.customerId = await p.evaluate(async (co) => (await ABCentral.api('customers', 'POST', { profile: { fullName: 'Synthetic financial browser ' + Date.now(), companyId: co, type: 'owner', status: 'Active' } }, crypto.randomUUID())).id, f.companyId);
    await p.locator('[data-page="financialManagement"]').click();
    if (!f.schema) {
        await p.getByText(/الترحيل المالي 012|Financial migration 012/).waitFor();
        assert.equal(await p.locator('[data-ld-form="invoice"]').count(), 0);
    }
    else {
        await p.locator('#ld-company').waitFor();await p.evaluate(async co=>{LedgerUI.reset();await LedgerUI.openNotification(co);},f.otherCompanyId);await p.waitForFunction(co=>document.querySelector('#ld-company')?.value===co,f.otherCompanyId);
        await p.locator('#ld-company').selectOption(f.companyId);
        await p.evaluate(async companyId=>ABCentral.api('ledger/accounts','POST',{
            code:'3102',nameAr:'الأرباح المحتجزة',nameEn:'Retained Earnings',
            kind:'asset',scope:'group',companyIds:[companyId],currency:'AED'
        },crypto.randomUUID()),f.companyId);
        await p.locator('[data-ld="reload"]').click();
        await p.locator('.ld-navigation [data-ld="tab"][data-id="setup"]').click();
        const accountRow = p.locator('tr[data-register-open]').filter({has:p.getByRole('cell',{name:'3102',exact:true})});
        await accountRow.getByRole('cell',{name:'3102',exact:true}).click();
        const accountDialog = p.getByRole('dialog').filter({hasText:/تفاصيل الحساب|Account details/});
        await accountDialog.waitFor();
        assert.equal(await accountDialog.locator('[name="kind"]').inputValue(),'asset');
        await accountDialog.locator('[name="kind"]').selectOption('equity');
        await accountDialog.locator('[type="submit"]').click();
        await accountDialog.waitFor({state:'hidden'});
        await accountRow.getByRole('cell',{name:/حقوق الملكية|Equity/}).waitFor();
        await accountRow.press('Enter');
        await accountDialog.waitFor();
        assert.equal(await accountDialog.locator('[name="kind"]').inputValue(),'equity');
        await accountDialog.locator('[data-cancel]').click();
        await p.locator('.ld-navigation [data-ld="tab"][data-id="invoices"]').click();
        const form = p.locator('[data-ld-form="invoice"]');
        await form.waitFor();
        await form.locator('[name="customerId"]').selectOption(f.customerId);
        await form.locator('[name="itemId"]').selectOption(f.itemId);
        await form.locator('[name="amount"]').fill('1000.001');
        await form.locator('[name="externalReference"]').fill('browser-' + Date.now());
        const invoiceSaved = p.waitForResponse(r => r.url().endsWith('/api/ledger/invoices/manual') && r.request().method() === 'POST');
        await form.locator('[type="submit"]').click();
        const invoiceResponse = await invoiceSaved;
        assert.equal(invoiceResponse.status(), 200);
        const invoice = await invoiceResponse.json();
        const invoiceRow = p.locator('#ld-body [data-ft-table] tbody tr').filter({
            has: p.locator('[data-ld="invoice-details"][data-id="' + invoice.id + '"]')
        });
        await invoiceRow.getByRole('cell', { name: '1000.001', exact: true }).first().waitFor();
        await p.locator('.ld-navigation [data-ld="tab"][data-id="collect"]').click();
        const filter = p.locator('[data-ld-form="collection-filter"]');
        await filter.locator('[name="customerId"]').selectOption(f.customerId);
        await filter.locator('[type="submit"]').click();await p.locator('#ld-notice').filter({hasText:/تم تحميل المستحقات|Dues loaded/}).waitFor();
        const collect = p.locator('[data-ld-form="collect"]');
        await collect.locator('[name="customerId"]').selectOption(f.customerId);
        await collect.locator('[name="amount"]').fill('600');
        await collect.locator('[name="selectedItem"]').check();
        await collect.locator('[name="take-' + f.itemId + '"]').fill('600');
        assert(await collect.evaluate(form=>form.checkValidity()),'Collection form must be valid after dues load');const saved=p.waitForResponse(r=>r.url().endsWith('/api/ledger/collections')&&r.request().method()==='POST');await collect.locator('[type="submit"]').click();const savedResponse=await saved;assert.equal(savedResponse.status(),200,(await savedResponse.json()).error||'Collection must commit successfully');
        await p.getByRole('cell', { name: '600', exact: false }).first().waitFor();
        // Keep the first collection read in flight while the company changes.
        const preferencesUrl = '**/api/ledger/collection-register/preferences?screen=collect';
        let releasePreferences, preferencesStarted;
        const preferencesGate = new Promise(resolve => { releasePreferences = resolve; });
        const firstPreferences = new Promise(resolve => { preferencesStarted = resolve; });
        await p.route(preferencesUrl, async route => {
            const response = await route.fetch();
            preferencesStarted(response.status());
            await preferencesGate;
            await route.fulfill({ response });
        }, { times: 1 });
        await p.reload();
        const initialRead = p.waitForRequest(preferencesUrl);
        await p.locator('[data-page="financialManagement"]').click();
        await initialRead;
        assert.equal(await firstPreferences, 200, 'The original collection preferences request must succeed');
        const company = p.locator('#ld-company');
        const registerResponse = p.waitForResponse(r => {
            const url = new URL(r.url());
            return url.pathname === '/api/ledger/collection-register' && url.searchParams.get('screen') === 'collect';
        });
        try {
            await company.selectOption(f.otherCompanyId);
            await p.locator('#ld-company').waitFor();
            assert.equal(await company.inputValue(), f.otherCompanyId);
        } finally {
            releasePreferences();
        }
        await company.selectOption(f.companyId);
        await p.locator('#ld-company').waitFor();
        await p.locator('.ld-navigation [data-ld="tab"][data-id="invoices"]').click();
        await invoiceRow.getByRole('cell', { name: '400.001', exact: true }).waitFor();
        await p.locator('.ld-navigation [data-ld="tab"][data-id="collect"]').click();
        const readback = await registerResponse;
        assert.equal(readback.status(), 200, 'Collection register readback must succeed');
        const { rows } = await readback.json();
        assert.equal(rows.find(row => row.id === invoice.id && row.customerId === f.customerId &&
            row.companyId === f.companyId && row.currency === 'AED')?.outstanding, '400.001');
        const accounts = p.locator('[data-collection-register="collect"] [data-cr-accounts]');
        const customerRow = accounts.getByRole('row').filter({
            has: p.locator('[data-cr="account"][data-id="' + [f.customerId, f.companyId, 'AED'].join(':') + '"]')
        });
        const totalRow = accounts.getByRole('row').filter({
            has: p.getByRole('cell', { name: /^(الإجمالي|Total)$/ })
        });
        await customerRow.getByRole('cell', { name: '400.001', exact: true }).waitFor();
        await totalRow.getByRole('cell', { name: '400.001', exact: true }).waitFor();
        await require('./receivables.browser.cjs').exercise(p,f);
        for (const tab of ['custody', 'deposits', 'vouchers', 'funds', 'cards', 'journals', 'setup', 'reports', 'closing', 'reconciliation', 'work', 'intercompany']) {
            await p.locator('.ld-navigation [data-ld="tab"][data-id="' + tab + '"]').click();
            await p.locator('.ld-section').waitFor();
        }
        for (const width of [1440, 1024, 768, 390]) {
            await p.setViewportSize({ width, height: 900 });
            for (let n = 0; n < 2; n++) {
                assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow ' + width);
                await p.locator('[data-action="toggle-language"]').click();
            }
        }
        await p.locator('.ld-navigation [data-ld="tab"][data-id="dashboard"]').click();
        await p.emulateMedia({ colorScheme: 'dark' });
        await p.screenshot({ path: 'work/ledger-phone-dark.png', fullPage: false });
        await p.emulateMedia({ colorScheme: 'light' });
        await p.setViewportSize({ width: 1440, height: 1000 });
        await p.screenshot({ path: 'work/ledger-desktop.png', fullPage: false });
    }
    assert.deepEqual(errors, []);
    console.log(f.schema ? 'PASS financial browser: central invoice, partial cash collection, save/reload exact outstanding, operational tabs, bilingual desktop/tablet/phone; no JS errors or sensitive localStorage.' : 'PASS financial schema gate: previous login/dashboard retained, explicit 012 notice, no false financial save.');
}
catch (err) {
    console.error('LEDGER_FORM_DIAGNOSTIC:',await p.evaluate(()=>({notice:document.querySelector('#ld-notice')?.textContent,invalid:[...document.querySelectorAll('[data-ld-form="collect"] input,[data-ld-form="collect"] select')].filter(n=>!n.checkValidity()).map(n=>n.name)})));
    await p.screenshot({ path: 'work/ledger-browser-failure.png', fullPage: false });
    console.error(err);
    process.exitCode = 1;
}
finally {
    await browser.close();
} })();
