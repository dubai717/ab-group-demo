import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { ledgerFixture } from './ledger-fixture.js';

test('manual invoices replay the same committed invoice, with scoped vehicles and named missing accounts', async () => {
    const f=await ledgerFixture();
    try{
        const item=await f.req('POST','/api/ledger/items',{
            nameAr:'رسوم الأرقام',nameEn:'Number Charge',category:'general',companyIds:[f.co1],
            invoice:true,receipt:true,payment:false,methods:['manual'],receivableId:f.accounts.ar.id,revenueId:f.accounts.income.id
        });
        const vehicle=await f.register((await f.request({financeType:'cash'})).id,{plate:'TEST-319'});
        const vehicles=(companyId:string,customerId:string)=>f.req('GET','/api/ledger/invoices/manual-vehicles?'+new URLSearchParams({companyId,customerId}));
        assert((await vehicles(f.co1,f.client!)).rows.some((row:any)=>row.id===vehicle.id&&row.plate==='TEST-319'));
        assert.deepEqual((await vehicles(f.co1,f.client2!)).rows,[]);
        assert.deepEqual((await vehicles(f.co2,f.client!)).rows,[]);
        const body={companyId:f.co1,customerId:f.client,itemId:item.id,amount:'300',currency:'AED',
            issuedOn:f.date,dueOn:f.date,draftId:randomUUID(),externalReference:'WO-MANUAL-001'};
        const submit=(patch={},status=200)=>f.req('POST','/api/ledger/invoices/manual',{...body,...patch},status);
        assert.equal((await submit({customerId:f.client2,vehicleId:vehicle.id},422)).fieldErrors.vehicleId,'invalidReference');
        assert.equal((await submit({companyId:f.co2,vehicleId:vehicle.id},422)).fieldErrors.vehicleId,'invalidReference');
        assert.equal((await submit({amount:'0'},422)).fieldErrors.amount,'invalid');
        assert.equal((await submit({currency:'USD'},409)).missingAccounts.find((account:any)=>account.field==='revenueId').nameEn,'Synthetic income');
        const [invoice,replay]=await Promise.all([submit(),submit()]);
        assert.deepEqual(replay,invoice);
        assert.match(invoice.invoiceNumber,/^\d+$/);
        assert.equal((await submit({amount:'301'},409)).error,'idempotencyConflict');
        const details=await f.req('GET','/api/ledger/invoices/'+invoice.id+'/details?companyId='+f.co1);
        assert.equal(details.vehicle_id,null);
        assert.equal(details.externalReference,body.externalReference);
        assert.equal(details.amount,'300.000');
        assert.equal((await f.admin.query('select count(*)::int n from ab.finance_journals where source_key=$1',['invoice:'+invoice.id])).rows[0].n,1);
        assert.equal((await f.admin.query('select count(*)::int n from ab.finance_invoice_links where source_key=$1',['manual-invoice:'+body.draftId])).rows[0].n,1);
        const employee=await f.employee();
        for(const action of ['ledger_invoice_create','ledger_view','customer_view'])
            await f.req('POST','/api/users/'+employee.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
        await f.login(employee.username,employee.password);
        assert.deepEqual((await vehicles(f.co1,f.client!)).rows,[]);
        assert.equal((await submit({draftId:randomUUID(),vehicleId:vehicle.id},403)).fieldErrors.vehicleId,'denied');
        await submit({draftId:randomUUID(),companyId:f.co2},403);
    }finally{await f.close();}
});
