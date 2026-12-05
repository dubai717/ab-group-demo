import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {businessCentersFixture} from './business-centers-fixture.js';
import {today} from '../src/vehicle-domain.js';

test('due accounts reconcile once per customer, company and currency through assignment and settlement',async()=>{
    const f=await businessCentersFixture();
    try{
        const migration=await readFile('supabase/proposed/032_collection_account_followups.sql','utf8');
        await f.admin.query(migration);
        await f.admin.query(migration);
        const date=today();
        const customer=async(fullName:string)=>(await f.req('POST','/api/customers',{profile:{companyId:f.co1,
            fullName,type:'owner',status:'Active',phones:[{id:'synthetic-phone',number:fullName==='Test 3'?'+971500000019':'+971500000020',status:'valid'}]}})).id;
        const test3=await customer('Test 3'),ali=await customer('ali ali');
        await f.bill('300',f.items.loan,{customerId:test3,issuedOn:date,dueOn:date});
        await f.bill('300',f.items.loan,{customerId:test3,issuedOn:'2026-01-01',dueOn:'2026-01-02'});
        await f.bill('300',f.items.loan,{customerId:ali,issuedOn:date,dueOn:date});
        await f.bill('900',f.items.loan,{customerId:ali,issuedOn:date,dueOn:'2099-01-01'});
        const read=async()=>(await f.req('GET','/api/my-work?bucket=collections')).rows.filter((r:any)=>r.sourceType==='collection_account');
        let rows=await read();
        assert.deepEqual(rows.map((r:any)=>[r.customerName,r.outstanding,r.state]).sort(),[
            ['Test 3','600.000','AwaitingAssignment'],['ali ali','300.000','AwaitingAssignment']
        ]);
        assert.deepEqual(rows.find((r:any)=>r.customerId===test3).vehicles.map((v:any)=>[v.id,v.outstanding]),[[null,'600.000']]);
        const user=await f.employee();
        const employee=await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:user.id,
            nameAr:'محصل تجريبي',nameEn:'Synthetic collector',jobTitle:'Collector',hiredOn:'2026-01-01'});
        for(const action of ['customer_view','customer_followup','ledger_view'])
            await f.req('POST','/api/users/'+user.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
        const assignment={companyId:f.co1,customerId:test3,currency:'AED',employeeId:employee.id};
        const group=await f.req('POST','/api/collections/account/assign',assignment);
        assert.equal((await f.req('POST','/api/collections/account/assign',assignment)).id,group.id);
        const sync=()=>f.req('POST','/api/collections/accounts/sync',{companyId:f.co1});
        await sync();await sync();
        assert.equal((await f.admin.query("select count(*)::int n from ab.tasks where source_type='collection_account'")).rows[0].n,1);
        await f.login(user.username,user.password);
        rows=await read();
        assert.deepEqual(rows.map((r:any)=>[r.id,r.outstanding]),[[group.id,'600.000']]);
        await f.req('GET','/api/collections/account?'+new URLSearchParams({companyId:f.co1,customerId:ali,currency:'AED'}),undefined,403);
        await f.req('GET','/api/collections/account?'+new URLSearchParams({companyId:f.co2,customerId:ali,currency:'AED'}),undefined,403);
        const details=await f.req('GET','/api/collections/tasks/'+group.id);
        await f.req('POST','/api/collections/tasks/'+group.id+'/attempts',{
            chainVersion:2,phoneId:details.customer.phones[0].id,outcome:'answered',note:'Client contacted'
        });
        assert.equal((await f.req('GET','/api/collections/tasks/'+group.id)).account.outstanding,'600.000');
        await f.login();
        assert.deepEqual((await read()).map((r:any)=>r.customerName),['ali ali']);
        assert.equal((await f.req('GET','/api/my-work?bucket=collections&view=all')).rows.filter((r:any)=>r.sourceType==='collection_account').length,2);
        await f.collection('100',{customerId:test3,receivedOn:date});
        assert.equal((await f.req('GET','/api/collections/tasks/'+group.id)).account.outstanding,'500.000');
        await f.collection('500',{customerId:test3,receivedOn:date});
        assert.equal((await f.req('GET','/api/collections/tasks/'+group.id)).task.state,'Closed');
        await sync();await sync();
        assert.equal((await f.admin.query('select state from ab.tasks where id=$1',[group.id])).rows[0].state,'Closed');
        assert.deepEqual((await read()).map((r:any)=>r.outstanding),['300.000']);
    }finally{await f.close();}
});
