import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ledgerFixture} from './ledger-fixture.js';

test('one journal and receipt for a two-invoice group, followed by receiver-confirmed custody',async()=>{
    const f=await ledgerFixture();
    try{
        const a=await f.bill('300'),b=await f.bill('600');
        const body={companyId:f.co1,customerId:f.client,currency:'AED',receivedOn:f.date,method:'cash',amount:'200',
            allocations:[{invoiceId:a.id,amount:'150'},{invoiceId:b.id,amount:'50'}],overridePriority:true,reason:'Synthetic instructed split'};
        const key=randomUUID(),endpoint='/api/ledger/collections/register';
        const saved=await f.req('POST',endpoint,body,200,key);
        assert.deepEqual(await f.req('POST',endpoint,body,200,key),saved);
        assert.equal(saved.receipts.length,1);
        const receipt=saved.receipts[0];
        const register=await f.req('GET','/api/ledger/collection-register?screen=collect');
        assert.equal(register.receipts.find((row:any)=>row.id===receipt.id).hasVehicle,false);
        const details=await f.req('GET','/api/ledger/receivables/source/RV/'+receipt.id);
        assert.deepEqual(Object.fromEntries(details.links.map((row:any)=>[row.id,row.applied])),{[a.id]:'150.000',[b.id]:'50.000'});
        const bills=(await f.req('GET','/api/ledger/invoices?companyId='+f.co1)).rows;
        assert.deepEqual(bills.map((row:any)=>row.outstanding),['150.000','550.000']);
        assert(bills.every((row:any)=>row.customerNumber&&row.customerName&&!row.vehicleLabel));
        assert.equal((await f.admin.query('select count(*)::int n from ab.finance_journals where source_key=$1',['receipt:'+receipt.id])).rows[0].n,1);
        const staff=await f.employee(),route='/api/ledger/custody/routes',handover='/api/ledger/custody/handovers';
        const routeBody={companyId:f.co1,senderId:f.org.user,receiverId:staff.id,effectiveOn:'2026-01-01'};
        await f.req('POST',handover,{companyId:f.co1,currency:'AED',amount:'100'},403);
        await f.req('POST',route,routeBody,403);
        for(const action of ['ledger_view','ledger_receive'])
            await f.req('POST','/api/users/'+staff.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
        await f.req('POST',route,{...routeBody,companyId:f.co2},403);
        const configured=await f.req('POST',route,routeBody);
        const read=()=>f.req('GET','/api/ledger/workbench?companyId='+f.co1);
        assert.equal((await read()).custodyRouting.routes[0].id,configured.id);
        assert.equal((await read()).custodyRouting.receiverId,staff.id);
        const amount=async(user:string)=>(await read()).custody.find((row:any)=>row.holder_id===user)?.amount;
        const transferBody={companyId:f.co1,currency:'AED',amount:'100',receipts:[{receiptId:receipt.id,amount:'100'}]};
        const retry=randomUUID(),transfer=await f.req('POST',handover,transferBody,200,retry);
        assert.deepEqual(await f.req('POST',handover,transferBody,200,retry),transfer);
        assert.equal(transfer.status,'Pending');
        const blocked=await f.req('POST',handover,{companyId:f.co1,currency:'AED',amount:'100.000',requestId:randomUUID()},409);
        assert.equal(blocked.error,'handoverPending');
        assert.equal(blocked.fieldErrors.requestId,transfer.id);
        assert.equal(await amount(f.org.user),'200.000');
        await f.req('POST',handover+'/'+transfer.id+'/receive',{actual:'100',reason:'Synthetic'},403);
        await f.login(staff.username,staff.password);
        await f.req('POST',handover+'/'+transfer.id+'/receive',{actual:'100',reason:'Synthetic received'});
        assert.equal(await amount(staff.id),'100.000');
        await f.login();
        assert.equal(await amount(f.org.user),'100.000');
    }finally{await f.close();}
});
