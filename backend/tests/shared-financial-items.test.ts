import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { ledgerFixture } from './ledger-fixture.js';

test('shared mapping applies automatically in three companies, preserves overrides, and blocks missing accounts', async () => {
    const f = await ledgerFixture();
    try {
        const payload = {
            nameAr: 'رسم اختبار مشترك', nameEn: 'Synthetic shared fee', category: 'general',
            companyIds: [f.co1], invoice: true, receipt: true, payment: true, methods: ['manual', 'automatic'],
            recurrence: 'monthly', recurringAmount: '90',
            receivableId: f.accounts.ar.id, revenueId: f.accounts.income.id,
            expenseId: f.accounts.expense.id, payableId: f.accounts.payable.id
        };
        const shared = await f.req('POST', '/api/ledger/items', payload);
        const co3 = (await f.req('POST', '/api/companies', {
            arabicName: 'شركة اختبار جديدة', englishName: 'New synthetic company',
            tradeLicenseNumber: 'SHARED-ITEMS-NEW', status: 'Active'
        })).id;
        const book = (companyId: string) => f.req('GET', '/api/ledger/workbench?companyId=' + companyId);
        const find = async (companyId: string) => (await book(companyId)).finance_items.find((row: any) => row.id === shared.id);
        for(const co of [f.co1,f.co2,co3]){
            const row=await find(co);
            assert.equal(row.mappingReady,true);
            assert.equal(row.mappingSource,'group');
            assert.equal(row.details.receivableId,payload.receivableId);
            assert.equal(row.name_ar,payload.nameAr);
            assert.equal(row.name_en,payload.nameEn);
            assert.equal(row.details.recurrence,'monthly');
        }
        const count = async (companyId: string) => (await f.admin.query(`select
            (select count(*)::int from ab.finance_invoice_links where company_id=$1 and item_id=$2) invoices,
            (select count(*)::int from ab.finance_vouchers where company_id=$1 and item_id=$2) vouchers,
            (select count(*)::int from ab.finance_journals where company_id=$1) journals`,
        [companyId, shared.id])).rows[0];
        const before = await count(f.co2);
        const beforeNew = await count(co3);
        assert.deepEqual(beforeNew,{invoices:0,vouchers:0,journals:0});
        const client3=(await f.req('POST','/api/customers',{profile:{companyId:co3,
            fullName:'Synthetic third company customer',status:'Active'}})).id;
        const invoice = (companyId: string, itemId=shared.id, status = 200) => f.req('POST', '/api/ledger/invoices', {
            companyId, customerId: companyId === f.co1 ? f.client : companyId===f.co2?f.client2:client3, itemId,
            amount: '300', currency: 'AED', issuedOn: f.date, dueOn: f.date, sourceKey: randomUUID()
        }, status);
        const altIncome = await f.req('POST', '/api/ledger/accounts', {
            code: 'shared-alt-income', nameAr: 'إيراد بديل', nameEn: 'Synthetic alternate income',
            kind: 'income', companyIds: [f.co2], currency: 'AED', eliminate: false
        });
        const approve = (companyId: string, revenueId: string, status = 200) => f.req('POST',
            '/api/ledger/items/' + shared.id + '/accounting-mapping', {
                companyId, currency: 'AED', confirm: true, receivableId: payload.receivableId,
                revenueId, expenseId: payload.expenseId, payableId: payload.payableId
            }, status);
        await approve(co3, altIncome.id, 409);
        await approve(f.co2, altIncome.id);
        assert.equal((await find(f.co2)).mappingSource,'company');
        assert.equal((await f.req('POST','/api/ledger/recurring/run',{companyId:f.co2})).issued,0);
        assert.deepEqual(await count(f.co2),before);
        const first = await invoice(f.co1);
        const collected=await f.collection('100',{targetInvoiceId:first.id,items:[{itemId:shared.id,amount:'100'}]});
        assert.equal(collected.receipts[0].state,'Cleared');
        const firstBalance=(await f.req('GET','/api/ledger/invoices?companyId='+f.co1+'&customerId='+f.client))
            .rows.find((row:any)=>row.id===first.id);
        assert.equal(firstBalance.outstanding,'200.000');
        assert.deepEqual(await count(f.co2),before);
        assert.deepEqual(await count(co3),beforeNew);
        const second = await invoice(f.co2);
        const third = await invoice(co3);
        assert(third.id);
        const unavailable=await f.req('POST','/api/ledger/accounts',{code:'group-missing-income',nameAr:'إيراد غير مجهز',
            nameEn:'Synthetic unconfigured income',scope:'company',kind:'income',companyIds:[f.co1],currency:'AED'});
        const pending=await f.req('POST','/api/ledger/items',{...payload,nameEn:'Synthetic pending account',revenueId:unavailable.id});
        const missing=(await invoice(co3,pending.id,409)).missingAccounts;
        assert(missing.some((account:any)=>account.nameEn==='Synthetic unconfigured income'));
        assert((await book(co3)).finance_items.find((row:any)=>row.id===pending.id).missingAccounts.some((a:any)=>a.nameAr==='إيراد غير مجهز'));
        const beforeSetup=await count(co3);
        const setup=(companyId:string,status=200)=>f.req('POST','/api/ledger/accounts/setup-shared',{companyId},status);
        // A deliberately company-only account stays unavailable even after setup.
        assert.equal((await setup(co3)).installed,0);
        await invoice(co3,pending.id,409);
        const common=await f.req('POST','/api/ledger/accounts',{code:'group-income-new',nameAr:'إيراد مشترك',
            nameEn:'Synthetic common income',kind:'income',companyIds:[f.co1],currency:'AED'});
        const ready=await f.req('POST','/api/ledger/items',{...payload,nameEn:'Synthetic auto-linked account',revenueId:common.id});
        for(const co of [f.co1,f.co2,co3]){
            const data=await book(co);
            assert.equal(data.finance_items.find((row:any)=>row.id===ready.id).mappingReady,true);
            assert.equal(data.finance_chart.filter((ch:any)=>ch.definition_id===common.id).length,1);
        }
        assert.deepEqual(await count(co3),beforeSetup);
        assert.equal((await setup(co3)).installed,0);
        assert((await invoice(co3,ready.id)).id);
        const entries = (await f.admin.query(`select j.source_key,e.company_id,c.definition_id
            from ab.finance_journals j join ab.finance_entries e on e.journal_id=j.id
            join ab.finance_chart c on c.id=e.chart_id where j.source_key=any($1::text[])`,
        [['invoice:' + first.id, 'invoice:' + second.id]])).rows;
        assert(entries.some(row => row.source_key === 'invoice:' + first.id && row.company_id === f.co1 && row.definition_id === payload.revenueId));
        assert(entries.some(row => row.source_key === 'invoice:' + second.id && row.company_id === f.co2 && row.definition_id === altIncome.id));
        assert.equal(entries.length, 4);
        assert.equal((await count(co3)).invoices,1);
        assert.equal((await f.admin.query('select count(*)::int n from ab.finance_items where name_en=$1', [payload.nameEn])).rows[0].n, 1);
        await approve(f.co2, payload.revenueId, 409);

        const duplicate = await f.req('POST', '/api/ledger/items', {
            ...payload, companyIds: [f.co2], recurrence: 'none', recurringAmount: '0', payment: false
        });
        const review=(await book(f.co2)).itemDefinitionReview.find((row:any)=>row.nameEn===payload.nameEn);
        assert.equal(review.codes.length, 2);
        assert(review.differences.includes('recurrence'));
        assert(review.differences.includes('payment'));
        assert(review.differences.includes('revenueId'));
        const newCompanyReview=(await book(co3)).itemDefinitionReview.find((row:any)=>row.nameEn===payload.nameEn);
        assert(newCompanyReview.differences.includes('revenueId'));
        assert.deepEqual(newCompanyReview.codes,review.codes);
        assert.equal((await find(co3)).mappingReady,true);
        assert.notEqual(duplicate.id, shared.id);
        assert.equal((await f.admin.query('select item_id from ab.finance_invoice_links where invoice_id=$1',[first.id])).rows[0].item_id, shared.id);

        const staff=await f.employee();
        await f.req('POST','/api/users/'+staff.id+'/grants',{
            action:'ledger_view',scope:{type:'company',id:f.co1},delegable:false
        });
        await f.login(staff.username,staff.password);
        assert((await find(f.co1))?.mappingReady);
        await f.req('GET','/api/ledger/workbench?companyId='+f.co2,undefined,403);
        await approve(f.co1,payload.revenueId,403);
        await setup(f.co1,403);
        await invoice(f.co2,shared.id,403);
    } finally {
        await f.close();
    }
});
