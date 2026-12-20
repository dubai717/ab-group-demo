import {security} from '../src/core.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ledgerFixture } from './ledger-fixture.js';

test('group chart and collection defaults prepare existing and new companies without moving their balances', async () => {
    const f = await ledgerFixture();
    try {
        const account = (code: string, scope?: 'group' | 'company') => f.req('POST', '/api/ledger/accounts', {
            code, scope, nameAr: code, nameEn: code, kind: 'income', companyIds: [f.co1], currency: 'AED'
        });
        const shared = await account('test-group-income', 'group');
        const legacy = await account('test-legacy-income');
        const local = await account('test-local-income', 'company');
        const bank = await f.bank();
        await f.req('POST', '/api/ledger/configuration', {
            companyId: f.co1, currency: 'AED', custodyAccountId: f.accounts.custody.charts[f.co1],
            chequeTransitAccountId: f.accounts.cheques.charts[f.co1], customerCreditAccountId: f.accounts.credit.charts[f.co1],
            depositBankAccountId: bank.id, depositDays: 1
        });
        // Seed a pre-existing local exception without allowing new four-day deadlines.
        const cipher=security(f.secret.key), key='ledger:'+f.co1;
        const stored=cipher.open((await f.admin.query('select value from ab.settings where key=$1',[key])).rows[0].value.cipher);
        await f.req('POST','/api/ledger/configuration',{...stored,depositDays:4},422);
        await f.admin.query('update ab.settings set value=$1 where key=$2',[{cipher:cipher.seal({...stored,depositDays:4})},key]);
        const item = await f.req('POST', '/api/ledger/items', {
            nameAr: 'رسم تجريبي', nameEn: 'Synthetic group collection', category: 'general',
            companyIds: [f.co1], invoice: true, receipt: true, payment: false, methods: ['manual'],
            receivableId: f.accounts.ar.id, revenueId: shared.id
        });
        const defaults = {
            currency: 'AED', custodyDefinitionId: f.accounts.custody.id, chequeTransitDefinitionId: f.accounts.cheques.id,
            customerCreditDefinitionId: f.accounts.credit.id, depositDays: 2, workdays: [1, 2, 3, 4], holidays: ['2026-01-06']
        };
        const charts = async (definition: string) => (await f.admin.query(
            'select id,company_id,code from ab.finance_chart where definition_id=$1 order by company_id', [definition])).rows;
        const initial = await charts(legacy.id);
        const preview = await f.req('GET', '/api/ledger/configuration/group-preview?companyId=' + f.co1
            + '&draft=' + encodeURIComponent(JSON.stringify(defaults)));
        assert.equal(preview.differences.length, 2);
        assert(preview.differences.every((row: any) => row.fields.includes('depositDays') && !row.fields.includes('depositBankAccountId')));
        await f.req('POST', '/api/ledger/configuration/group', defaults);
        const co3 = (await f.req('POST', '/api/companies', {
            arabicName: 'شركة اختبار جديدة', englishName: 'New synthetic group company', tradeLicenseNumber: 'GROUP-SETUP-NEW', status: 'Active'
        })).id;
        for (const definition of [legacy.id, shared.id]) {
            const rows = await charts(definition);
            assert.deepEqual(new Set(rows.map(row => row.company_id)), new Set([f.co1, f.co2, co3]));
            assert.equal(rows.length, 3);
            assert.equal(new Set(rows.map(row => row.code)).size, 1);
        }
        assert.deepEqual((await charts(legacy.id)).find(row => row.company_id === f.co1), initial[0]);
        assert.deepEqual((await charts(local.id)).map(row => row.company_id), [f.co1]);
        assert.equal((await f.req('POST', '/api/ledger/accounts/prepare-group', {})).installed, 0);

        const book = (companyId: string) => f.req('GET', '/api/ledger/workbench?companyId=' + companyId);
        const inherited = await book(co3);
        assert.equal(inherited.config.depositDays, defaults.depositDays);
        assert.deepEqual(inherited.config.workdays, defaults.workdays);
        assert.deepEqual(inherited.config.holidays, defaults.holidays);
        assert.equal(inherited.config.depositBankAccountId, undefined);
        await f.req('POST', '/api/ledger/configuration/bank', {companyId: co3, depositBankAccountId: bank.id}, 422);
        await f.req('POST', '/api/ledger/configuration/bank', {companyId: co3, depositBankAccountId: null});
        assert.equal((await book(co3)).collectionSettings.localOverride, false);
        assert.equal((await book(f.co2)).config.depositDays, 1);
        assert.equal((await book(f.co1)).config.depositDays, 4);
        await f.req('POST', '/api/ledger/configuration/inherit', {companyId: f.co1});
        const inheritedWithBank = (await book(f.co1)).config;
        assert.equal(inheritedWithBank.depositDays, defaults.depositDays);
        assert.equal(inheritedWithBank.depositBankAccountId, bank.id);

        for (const co of [f.co1, f.co2, co3]) {
            const current = await book(co);
            assert(current.finance_items.find((row: any) => row.id === item.id)?.mappingReady);
        }
        const journals = async () => (await f.admin.query('select distinct company_id from ab.finance_journals where company_id=any($1::uuid[])',
            [[f.co1, f.co2, co3]])).rows.map(row => row.company_id);
        assert.deepEqual(await journals(), []);
        const invoice = await f.bill('300', item.id);
        await f.collection('100', {targetInvoiceId: invoice.id, items: [{itemId: item.id, amount: '100'}]});
        const rows = (await f.req('GET', '/api/ledger/invoices?companyId=' + f.co1)).rows;
        assert.equal(rows.find((row: any) => row.id === invoice.id)?.outstanding, '200.000');
        assert.deepEqual(await journals(), [f.co1]);

        const employee = await f.employee();
        await f.req('POST', '/api/users/' + employee.id + '/grants', {
            action: 'ledger_view', scope: {type: 'company', id: f.co1}, delegable: false
        });
        await f.login(employee.username, employee.password);
        await f.req('POST', '/api/ledger/accounts/prepare-group', {}, 403);
        await f.req('POST', '/api/ledger/configuration/group', defaults, 403);
        await f.req('GET', '/api/ledger/workbench?companyId=' + co3, undefined, 403);
    } finally {
        await f.close();
    }
});

test('account nature can be corrected across the group before use and is protected after use', async () => {
    const f = await ledgerFixture();
    try {
        const created = await f.req('POST', '/api/ledger/accounts', {
            code:'3102', scope:'group', nameAr:'الأرباح المحتجزة', nameEn:'Retained Earnings',
            kind:'asset', companyIds:[f.co1], currency:'AED'
        });
        const path = '/api/ledger/accounts/' + created.id;
        const details = {nameAr:'الأرباح المحتجزة', nameEn:'Retained Earnings', active:true};
        const linked = async () => (await f.admin.query(
            'select id,company_id,kind from ab.finance_chart where definition_id=$1 order by company_id',
            [created.id])).rows;
        const initial = await linked();
        assert.equal(initial.length,2);
        await f.req('PATCH',path,{...details,kind:'equity'});
        assert.deepEqual(await linked(),initial.map(row=>({...row,kind:'equity'})));
        assert.equal((await f.admin.query('select code,kind from ab.finance_accounts where id=$1',
            [created.id])).rows[0].code,'3102');

        const mapping = await f.req('PATCH','/api/ledger/accounts/' + f.accounts.custody.id,
            {...details,kind:'equity'},409);
        assert.equal(mapping.error,'usedAccountNatureImmutable');

        const entry = await f.req('POST','/api/ledger/journals',{
            companyId:f.co2, currency:'AED', effectiveOn:f.date, reason:'Synthetic journal',
            lines:[
                {chartId:f.accounts.cash.charts[f.co2],debit:'10',credit:'0'},
                {chartId:initial.find(row=>row.company_id===f.co2).id,debit:'0',credit:'10'}
            ]
        });
        await f.req('POST','/api/ledger/journals/' + entry.id + '/post',{});
        const used = await f.req('PATCH',path,{...details,kind:'asset'},409);
        assert.equal(used.error,'usedAccountNatureImmutable');
        await f.req('PATCH',path,{...details,nameEn:'Retained Earnings (updated)'});
        assert.deepEqual(await linked(),initial.map(row=>({...row,kind:'equity'})));
        assert.equal((await f.admin.query('select name_en,kind from ab.finance_accounts where id=$1',
            [created.id])).rows[0].name_en,'Retained Earnings (updated)');
    } finally {
        await f.close();
    }
});
