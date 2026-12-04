import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { ledgerFixture } from './ledger-fixture.js';

test('collection register keeps per-employee company scope, checks exact amounts and replays one receipt',async()=>{
    const f=await ledgerFixture();
    try{
        const co3=(await f.req('POST','/api/companies',{englishName:'Synthetic Company C',
            arabicName:'شركة ج',tradeLicenseNumber:'COLLECTION-REGISTER-C',status:'Active'})).id;
        const item=await f.req('POST','/api/ledger/items',{nameAr:'رسوم الأرقام',nameEn:'Number Charge',category:'general',
            companyIds:[f.co1,f.co2],invoice:true,receipt:true,payment:false,methods:['manual'],
            receivableId:f.accounts.ar.id,revenueId:f.accounts.income.id});
        const invoice=await f.bill('300',item.id,{companyId:f.co2,customerId:f.client2});
        await f.bill('300',item.id);
        const employee=await f.employee();
        for(const companyId of [f.co1,f.co2]){
            for(const action of ['ledger_view','customer_view',...(companyId===f.co2?['ledger_collect']:[])])
                await f.req('POST','/api/users/'+employee.id+'/grants',{action,scope:{type:'company',id:companyId},delegable:false});
        }
        await f.login(employee.username,employee.password);
        const pref=(screen:string)=>'/api/ledger/collection-register/preferences?screen='+screen;
        const companies=await f.req('GET',pref('collect'));
        assert.deepEqual(new Set(companies.companies.map((x:any)=>x.id)),new Set([f.co1,f.co2]));
        for(const screen of ['collect','deposits']){
            await f.req('POST','/api/ledger/collection-register/preferences',{screen,companyIds:[f.co1]});
            await f.req('POST','/api/ledger/collection-register/preferences',{screen,companyIds:[co3]},403);
            assert.deepEqual((await f.req('GET',pref(screen))).companyIds,[f.co1]);
        }
        const register='/api/ledger/collection-register?screen=collect';
        const all=await f.req('GET',register);
        assert.deepEqual(new Set(all.rows.map((x:any)=>x.companyId)),new Set([f.co1,f.co2]));
        assert.deepEqual(all.collectCompanies,[f.co2]);
        const invoiceRow=all.rows.find((row:any)=>row.id===invoice.id);
        assert.equal(invoiceRow.vehicleId,null);
        assert.equal(invoiceRow.outstanding,'300.000');
        assert.equal((await f.req('GET',register+'&companies='+f.co1)).rows.some((row:any)=>row.id===invoice.id),false);
        await f.req('GET',register+'&companies='+co3,undefined,403);
        assert.deepEqual((await f.req('GET','/api/ledger/collection-register?screen=deposits')).rows,[]);

        const endpoint='/api/ledger/collections/register';
        const body={companyId:f.co2,customerId:f.client2,currency:'AED',receivedOn:f.date,method:'cash',amount:'100',
            allocations:[{invoiceId:invoice.id,amount:'100'}]};
        await f.req('POST',endpoint,{...body,companyId:f.co1,customerId:f.client},403);
        await f.req('POST',endpoint,{...body,allocations:[{invoiceId:invoice.id,amount:'101'}]},422);
        await f.req('POST',endpoint,{...body,amount:'301',allocations:[{invoiceId:invoice.id,amount:'301'}]},409);
        const key=randomUUID();
        const [saved,retry]=await Promise.all([f.req('POST',endpoint,body,200,key),f.req('POST',endpoint,body,200,key)]);
        assert.deepEqual(retry,saved);
        assert.equal(saved.receipts[0].state,'Cleared');
        const updated=await f.req('GET',register);
        assert.equal(updated.rows.find((row:any)=>row.id===invoice.id).outstanding,'200.000');
        assert.equal(updated.receipts.filter((row:any)=>row.id===saved.receipts[0].id).length,1);
        const written=await f.admin.query('select count(*)::int n from ab.finance_journals where source_key=$1',['receipt:'+saved.receipts[0].id]);
        assert.equal(written.rows[0].n,1);

        await f.login();
        const two=await f.bill('200',item.id,{companyId:f.co2,customerId:f.client2});
        const cash=f.accounts.custody.charts[f.co2];
        await f.admin.query('update ab.finance_chart set active=false where id=$1',[cash]);
        const split={...body,amount:'250',allocations:[{invoiceId:invoice.id,amount:'200'},{invoiceId:two.id,amount:'50'}]};
        const unavailable=await f.req('POST',endpoint,split,409);
        assert.equal(unavailable.error,'itemAccountingMappingPending');
        assert.equal(unavailable.missingAccounts[0].nameEn,'Synthetic custody');
        await f.admin.query('update ab.finance_chart set active=true where id=$1',[cash]);
        const posted=await f.req('POST',endpoint,split);
        assert.equal(posted.receipts.length,1);
        const rows=(await f.req('GET',register+'&companies='+f.co2)).rows;
        assert.equal(rows.find((row:any)=>row.id===invoice.id).outstanding,'0.000');
        assert.equal(rows.find((row:any)=>row.id===two.id).outstanding,'150.000');

        const bank=await f.bank(f.co2);
        const deposit=await f.req('POST','/api/ledger/deposits',{companyId:f.co2,bankAccountId:bank.id,currency:'AED',
            amount:'50',effectiveOn:f.date,documentVersionId:await f.proof(f.co2),reference:'SYNTHETIC-SCOPED-DEPOSIT'});
        await f.req('POST','/api/users/'+employee.id+'/grants',{action:'ledger_audit',scope:{type:'company',id:f.co2},delegable:false});
        await f.login(employee.username,employee.password);
        assert.deepEqual((await f.req('GET',pref('collect'))).companyIds,[f.co1]);
        const deposits='/api/ledger/collection-register?screen=deposits';
        assert.deepEqual((await f.req('GET',deposits+'&companies='+f.co1)).rows,[]);
        assert.equal((await f.req('GET',deposits+'&companies='+f.co2)).rows.find((row:any)=>row.id===deposit.id).reference,'SYNTHETIC-SCOPED-DEPOSIT');
        await f.req('GET',deposits+'&companies='+co3,undefined,403);
    }finally{await f.close();}
});

test('licence cells and filtered vehicle register use the same company licence IDs',async()=>{
    const f=await ledgerFixture();
    try{
        const registered=await f.register((await f.request({financeType:'cash'})).id);
        const summary=await f.req('GET','/api/vehicles/register-summary');
        const cap=await f.req('GET','/api/vehicles/capabilities');
        const first=cap.companies.find((row:any)=>row.id===f.co1);
        const second=cap.companies.find((row:any)=>row.id===f.co2);
        assert.notEqual(first.licenseId,second.licenseId);
        const cell=summary.licences.find((row:any)=>row.id===first.licenseId);
        const bucket=Object.keys(cell.cells).find(key=>cell.cells[key].cash===1);
        assert(bucket);
        const open=(licenseId:string)=>f.req('GET','/api/registers/vehicles?query='+encodeURIComponent(JSON.stringify({
            summaryView:'1',summaryLicense:licenseId,summaryStatus:bucket,summaryFinance:'cash'
        })));
        const firstRows=await open(first.licenseId),secondRows=await open(second.licenseId);
        assert.equal(firstRows.total,1);
        assert.equal(firstRows.rows[0].id,registered.id);
        assert.equal(secondRows.total,0);
    }finally{await f.close();}
});
