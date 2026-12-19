import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {businessCentersFixture} from './business-centers-fixture.js';
import {security} from '../src/core.js';
import {today} from '../src/vehicle-domain.js';

test('collection dispatch serializes claims, prioritizes the same collector appointment and scopes performance',async()=>{
    const f=await businessCentersFixture();
    try{
        for(const file of ['032_collection_account_followups','033_assigned_collection_followup_permission'])
            await f.admin.query(await readFile('supabase/proposed/'+file+'.sql','utf8'));
        const staff=(label:string)=>collector(f,label);
        const a=await staff('Fast collector'),b=await staff('Second collector'),idle=await staff('Idle collector');
        const day=today(),customers:string[]=[];
        for(let i=0;i<5;i++){
            const customerId=(await f.req('POST','/api/customers',{profile:{companyId:f.co1,fullName:'Dispatch synthetic '+i,type:'owner',status:'Active',
                phones:[{id:'test-phone',number:'+97150000021'+i,status:'valid'}]}})).id;
            customers.push(customerId);
            await f.bill('300',f.items.loan,{customerId,issuedOn:'2026-01-01',dueOn:'2026-01-0'+(i+1)});
        }
        const futureBill=await f.bill('600',f.items.loan,{customerId:customers[0],issuedOn:day,dueOn:'2099-02-01'});
        await f.req('POST','/api/collections/tasks',{invoiceId:futureBill.id,employeeId:a.employee.id},409);
        const companyInvoice=await f.bill('300',f.items.loan,{companyId:f.co2,customerId:f.client2,issuedOn:day,dueOn:day});
        const dispatch=(staff:typeof a,customerId?:string)=>staff.request('POST','/api/collections/dispatch',
            customerId?{account:{companyId:f.co1,customerId,currency:'AED'}}:{});
        const workList=(staff:typeof a)=>staff.request('GET','/api/my-work?bucket=collections');
        for(const staff of [a,b]){
            const before=await workList(staff);
            assert(before.rows.some((row:any)=>row.customerId===customers[0]&&row.claimable&&row.outstanding==='300.000'));
            assert(!before.rows.some((row:any)=>row.sourceId===futureBill.id));
            assert(before.rows.some((row:any)=>row.customerId===customers[1]&&row.claimable));
            assert(!before.rows.some((row:any)=>row.companyId===f.co2));
            assert.equal(before.performance.collectionTasks,0);
        }
        const unstarted=await f.req('GET','/api/my-work?view=all&includePerformance=true');
        const backlog=unstarted.collectionTeamPerformance.companies.find((row:any)=>row.companyId===f.co1);
        assert.equal(backlog.unstarted,5);
        assert.equal(backlog.lateUnstarted,5);
        const claims=await Promise.all([dispatch(a,customers[0]),dispatch(b,customers[0])]);
        assert.equal(claims.filter(result=>result.taskId).length,1);
        const winner=claims[0].taskId?a:b, other=winner===a?b:a;
        const won=claims.find(result=>result.taskId), lost=claims.find(result=>!result.taskId);
        const winnerName=winner===a?'Fast collector':'Second collector';
        assert.equal(lost.assignedTo.nameEn,winnerName);
        const remaining=await workList(other);
        assert(remaining.rows.some((row:any)=>row.customerId===customers[0]&&row.shared&&row.assignee.nameEn===winnerName));
        assert(remaining.rows.some((row:any)=>row.customerId===customers[1]&&row.claimable));
        assert.equal(remaining.performance.collectionTasks,0);
        assert.equal((await workList(winner)).performance.collectionTasks,1);
        // Stabilize the identities for the existing performance assertions.
        if(winner===b)
            await f.req('POST','/api/collections/account/assign',{companyId:f.co1,customerId:customers[0],currency:'AED',employeeId:a.employee.id});
        const first=await dispatch(a,customers[0]),second=await dispatch(b,customers[1]);
        assert.equal(first.taskId,won.taskId);
        assert(first.taskId&&second.taskId&&first.taskId!==second.taskId);
        const details=(staff:typeof a,id:string)=>staff.request('GET','/api/collections/tasks/'+id);
        const firstDetails=await details(a,first.taskId),secondDetails=await details(b,second.taskId);
        assert.deepEqual(new Set([firstDetails.customer.id,secondDetails.customer.id]),new Set(customers.slice(0,2)));
        assert.equal((await dispatch(b)).taskId,second.taskId);
        const contact=(staff:typeof a,id:string,fields:any={})=>staff.request('POST','/api/collections/tasks/'+id+'/attempts',
            {chainVersion:2,phoneId:'test-phone',outcome:'answered',note:'Synthetic call',...fields});
        const follow=await contact(a,first.taskId,{nextAt:new Date(Date.now()+3600_000).toISOString(),followupType:'payment'});
        assert.equal(follow.nextTaskId,null);
        if(process.env.AB_ERP_BROWSER==='1'){
            const {build}=await import('../src/app.js');
            const {createRequire}=await import('node:module');
            const origin='http://127.0.0.1:3517';
            const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
            await app.listen({host:'127.0.0.1',port:3517});
            try{await createRequire(import.meta.url)('./erp-collections.browser.cjs')(a.user,origin);}
            finally{await app.close();}
        }
        assert((await workList(b)).rows.some((row:any)=>row.id===first.taskId&&row.shared&&row.lastOutcome==='answered'));
        const third=await dispatch(a,customers[2]);
        assert.equal((await details(a,third.taskId)).customer.id,customers[2]);
        const receipt=(await details(a,third.taskId)).receiptInvoices[0];
        await a.request('POST','/api/ledger/collections/invoices',{taskId:third.taskId,companyId:f.co1,
            customerId:customers[2],currency:'AED',receivedOn:day,actualCashReceived:true,invoices:[{invoiceId:receipt.id,amount:'100'}]});
        const scheduled=await workList(a);
        assert(scheduled.rows.some((row:any)=>row.id===first.taskId&&row.collectionStage==='active'));
        assert.equal(scheduled.counts.collections,new Set(scheduled.rows.map((row:any)=>row.id)).size);
        assert(!(await a.request('GET','/api/my-work?bucket=all')).rows.some((row:any)=>row.sourceType==='collection_account'));
        const cipher=security(f.secret.key);
        // Age fixtures in this isolated database without waiting for the clock.
        const ageAppointment=async(taskId:string,attemptId:string,elapsed:number)=>{
            const dueAt=new Date(Date.now()-elapsed).toISOString();
            const payload=(await f.admin.query('select payload_cipher from ab.tasks where id=$1',[taskId])).rows[0];
            await f.admin.query('update ab.tasks set payload_cipher=$2 where id=$1',
                [taskId,cipher.seal({...cipher.open(payload.payload_cipher),dueAt})]);
            await f.admin.query('alter table ab.collection_attempts disable trigger immutable_history');
            try{await f.admin.query('update ab.collection_attempts set next_at=$2 where id=$1',[attemptId,dueAt]);}
            finally{await f.admin.query('alter table ab.collection_attempts enable trigger immutable_history');}
        };
        await ageAppointment(first.taskId,follow.id,60_000);
        assert((await workList(a)).rows.some((row:any)=>row.id===first.taskId&&row.own&&row.lastOutcome==='answered'));
        assert.equal((await contact(a,third.taskId)).nextTaskId,first.taskId);
        assert.equal((await dispatch(b)).taskId,second.taskId);
        assert.equal((await contact(a,first.taskId)).nextTaskId,null);
        const fourth=await dispatch(a,customers[3]);
        assert.equal((await details(a,fourth.taskId)).customer.id,customers[3]);
        const missed=await contact(b,second.taskId,{nextAt:new Date(Date.now()+3600_000).toISOString(),followupType:'call'});
        await ageAppointment(second.taskId,missed.id,20*60_000);
        const yesterday=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(Date.now()-86400_000);
        const period='&from='+yesterday+'&to='+day;
        const work=await a.request('GET','/api/my-work?bucket=collections'+period);
        assert.equal(work.collectorPerformance.customers,2);
        assert.equal(work.collectorPerformance.scheduled,1);
        assert.equal(work.collectorPerformance.onTime,1);
        assert.equal(work.collectorPerformance.missed,0);
        assert.equal(work.collectionTeamPerformance,null);
        const ownMissed=await b.request('GET','/api/my-work?bucket=collections'+period);
        assert.equal(ownMissed.collectorPerformance.scheduled,1);
        assert.equal(ownMissed.collectorPerformance.onTime,0);
        assert.equal(ownMissed.collectorPerformance.missed,1);
        assert.deepEqual(work.collectorPerformance.collected,[{currency:'AED',amount:'100.000'}]);
        assert.equal((await f.admin.query("select count(*)::int n from ab.collection_attempts where task_id=$1",[first.taskId])).rows[0].n,2);
        assert.equal((await f.admin.query("select count(*)::int n from ab.tasks where company_id=$1 and source_type='collection_account'",[f.co2])).rows[0].n,0);
        const manager=await f.req('GET','/api/my-work?bucket=collections'+period);
        const byEmployee=new Map<string,any>(manager.collectionTeamPerformance.rows.map((row:any)=>[row.employeeId,row]));
        assert.equal(byEmployee.get(a.employee.id).customers,2);
        assert.equal(byEmployee.get(a.employee.id).onTime,1);
        assert.deepEqual(byEmployee.get(a.employee.id).collected,[{currency:'AED',amount:'100.000'}]);
        assert.equal(byEmployee.get(b.employee.id).missed,1);
        assert.equal(byEmployee.get(b.employee.id).customers,1);
        assert.equal(byEmployee.get(idle.employee.id).customers,0);
        const personalGauges=await a.request('GET','/api/my-work?includePerformance=true'+period);
        assert.deepEqual(personalGauges.dashboardPerformance.map((row:any)=>row.id),[a.employee.id]);
        assert.equal(personalGauges.dashboardPerformance[0].collection.attempts,3);
        const ownerGauges=await f.req('GET','/api/my-work?includePerformance=true&view=all'+period);
        assert.equal(ownerGauges.dashboardPerformance.find((row:any)=>row.id===a.employee.id).collection.attempts,3);
        assert(ownerGauges.dashboardPerformance.some((row:any)=>row.id===b.employee.id));
        const otherCompany=await f.req('GET','/api/my-work?bucket=collections&companyId='+f.co2+period);
        assert.deepEqual(otherCompany.collectionTeamPerformance.rows,[]);
        assert(manager.rows.some((row:any)=>row.companyId===f.co2&&row.state==='AwaitingAssignment'));
        await f.req('POST','/api/collections/account/assign',{companyId:f.co1,customerId:customers[3],currency:'AED',employeeId:b.employee.id});
        assert.equal((await details(b,fourth.taskId)).task.id,fourth.taskId);
        await f.req('POST','/api/collections/account/assign',{companyId:f.co1,customerId:secondDetails.customer.id,currency:'AED',employeeId:a.employee.id});
        const afterTransfer=await f.req('GET','/api/my-work?bucket=collections'+period);
        assert.equal(afterTransfer.collectionTeamPerformance.rows.find((row:any)=>row.employeeId===b.employee.id).missed,1);
        assert.equal(afterTransfer.collectionTeamPerformance.rows.find((row:any)=>row.employeeId===a.employee.id).missed,0);
        assert.equal((await f.admin.query("select count(*)::int n from ab.collection_attempts where task_id=$1",[first.taskId])).rows[0].n,2);
        await f.bill('300',f.items.loan,{customerId:customers[0],issuedOn:'2026-02-01',dueOn:'2026-02-01'});
        const carried=(await workList(a)).rows.find((row:any)=>row.customerId===customers[0]);
        assert.equal(carried.id,first.taskId);
        assert.equal(carried.outstanding,'600.000');
        const invoices=(await details(a,first.taskId)).receiptInvoices;
        assert.equal(invoices.length,2);
        const taskCash={taskId:first.taskId,companyId:f.co1,
            customerId:customers[0],currency:'AED',receivedOn:day,actualCashReceived:true,
            invoices:invoices.map((invoice:any)=>({invoiceId:invoice.id,amount:invoice.outstanding}))};
        const approvalKey='financial-package-v1:approval:'+f.co1;
        const policyKey='financial-package-v1:priority:'+f.co1+':current';
        await f.admin.query('insert into ab.settings values($1,$2,$3),($1,$4,$5)',[f.org.tenant,approvalKey,
          {cipher:cipher.seal({companyId:f.co1,features:['priority'],reviewedDigest:'fixture',reason:'QA',approvedBy:f.org.user,approvedOn:day})},
          policyKey,{cipher:cipher.seal({enabled:true,itemIds:[f.items.loan],revision:1})}]);
        await a.request('POST','/api/ledger/collections/invoices',taskCash,409);
        assert.equal((await details(a,first.taskId)).receiptInvoices.length,2);
        await f.admin.query('update ab.settings set value=$1 where key=$2',[{cipher:cipher.seal({enabled:false,itemIds:[f.items.loan],revision:2})},policyKey]);
        await a.request('POST','/api/ledger/collections/invoices',taskCash);
        for(const staff of [a,b])assert(!(await workList(staff)).rows.some((row:any)=>row.customerId===customers[0]));
        const settled=await details(a,first.taskId);
        assert.equal(settled.task.state,'Closed');
        assert.equal(settled.attempts.length,2);
        const linked=await dispatch(a,customers[4]);
        const taskPath='/api/collections/tasks/'+linked.taskId;
        const appointment=await contact(a,linked.taskId,{nextAt:new Date(Date.now()+3600_000).toISOString(),followupType:'call'});
        await ageAppointment(linked.taskId,appointment.id,60_000);
        const expectedDue=(await details(a,linked.taskId)).task.dueAt;
        const extra=await b.request('POST',taskPath+'/attempts',{chainVersion:2,collaborative:true,
            phoneId:'test-phone',outcome:'answered',note:'Reached by another collector'});
        const afterCall=await details(a,linked.taskId);
        assert.equal(afterCall.task.dueAt,expectedDue);
        assert.equal(afterCall.attempts.length,2);
        assert.equal(afterCall.attempts.at(-1).author.nameEn,'Second collector');
        const ownDashboard=await a.request('GET','/api/my-work?includePerformance=true'+period);
        assert.equal(ownDashboard.dashboardPerformance[0].collection.attempts,4);
        assert.equal(ownDashboard.dashboardPerformance[0].collection.onTime,2);
        const linkedInvoice=(await details(a,linked.taskId)).receiptInvoices[0];
        const payment={companyId:f.co1,customerId:customers[4],currency:'AED',receivedOn:day,
            actualCashReceived:true,method:'cash',amount:'75',allocations:[{invoiceId:linkedInvoice.id,amount:'75'}]};
        const paymentPath='/api/ledger/collections/register',receiptKey=crypto.randomUUID();
        await f.req('POST',paymentPath,{...payment,attemptId:follow.id},422);
        const posted=await f.req('POST',paymentPath,payment,200,receiptKey);
        assert.deepEqual(await f.req('POST',paymentPath,payment,200,receiptKey),posted);
        const row=(await f.admin.query('select payload_cipher from ab.finance_receipts where id=$1',[posted.receipts[0].id])).rows[0];
        const attributed=cipher.open(row.payload_cipher).collectionAttribution;
        assert.equal(attributed.attemptId,extra.id);
        assert.equal(attributed.basis,'latest_answered_call');
        const receiptDetails=await f.req('GET','/api/ledger/receivables/source/RV/'+posted.receipts[0].id);
        assert.equal(receiptDetails.record.attribution.basis,'latest_answered_call');
        assert(receiptDetails.record.attribution.attemptAt);
        await a.request('POST',taskPath+'/request-transfer',{employeeId:b.employee.id});
        const incoming=(await b.request('GET',taskPath+'?collaborate=true')).transferId;
        assert(incoming);
        assert.equal((await details(a,linked.taskId)).task.dueAt,expectedDue);
        await idle.request('POST',taskPath+'/accept-transfer',{transferId:incoming},403);
        const acceptanceKey=crypto.randomUUID();
        const accepted=await b.request('POST',taskPath+'/accept-transfer',{transferId:incoming},200,acceptanceKey);
        assert.equal(accepted.taskId,linked.taskId);
        assert.deepEqual(await b.request('POST',taskPath+'/accept-transfer',{transferId:incoming},200,acceptanceKey),accepted);
        assert.equal((await details(b,linked.taskId)).task.dueAt,expectedDue);
        await a.request('GET',taskPath,undefined,403);
        const companyOnly=await f.req('POST',paymentPath,{...payment,companyId:f.co2,customerId:f.client2,amount:'50',
            allocations:[{invoiceId:companyInvoice.id,amount:'50'}]});
        const companyReceipt=await f.req('GET','/api/ledger/receivables/source/RV/'+companyOnly.receipts[0].id);
        assert.equal(companyReceipt.record.attribution.basis,'company_only');
        assert.equal(companyReceipt.record.attribution.nameEn,undefined);
        const team=await f.req('GET','/api/my-work?view=all&includePerformance=true'+period);
        const credited=team.dashboardPerformance.find((row:any)=>row.id===b.employee.id).collection;
        assert.deepEqual(credited.collected,[{currency:'AED',amount:'75.000'}]);
        assert.equal(credited.received,2);
        assert.equal(credited.attempts,2);
        assert.equal(credited.answered,2);
        assert.equal(credited.onTime,0);
        const companyTotals=team.collectionTeamPerformance.companies.find((r:any)=>r.companyId===f.co2);
        assert.equal(companyTotals.unstarted,1);
        assert.deepEqual(companyTotals.collected,[{currency:'AED',amount:'50.000'}]);
        assert.deepEqual(team.collectionTeamPerformance.companies.find((r:any)=>r.companyId===f.co1).collected,
            [{currency:'AED',amount:'775.000'}]);

    }finally{await f.close();}
});

async function collector(f:Awaited<ReturnType<typeof businessCentersFixture>>,label:string){
    const user=await f.employee();
    const employee=await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:user.id,
        nameAr:label,nameEn:label,jobTitle:'Collector',hiredOn:'2026-01-01'});
    for(const action of ['ledger_assigned_followup','ledger_collect'])
        await f.req('POST','/api/users/'+user.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
    const login=await f.app.inject({method:'POST',url:'/api/login',payload:{username:user.username,password:user.password},
        headers:{origin:'http://127.0.0.1:3100','x-ab-request':'1'}});
    assert.equal(login.statusCode,200);
    const headers={origin:'http://127.0.0.1:3100','x-ab-request':'1',cookie:String(login.headers['set-cookie']).split(';')[0]};
    const boot=await f.app.inject({method:'GET',url:'/api/bootstrap',headers});
    return {employee,user,request:async(method:any,url:string,payload?:any,status=200,key=crypto.randomUUID())=>{
        const response=await f.app.inject({method,url,payload,headers:{...headers,'x-csrf-token':boot.json().csrfToken,
            'idempotency-key':key}});
        assert.equal(response.statusCode,status,response.body);
        return response.json();
    }};
};

test('collector reconciles four due invoices to three mutually exclusive accounts in authorized scope',async()=>{
 const f=await businessCentersFixture();
 try{
  for(const file of ['032_collection_account_followups','033_assigned_collection_followup_permission'])
   await f.admin.query(await readFile('supabase/proposed/'+file+'.sql','utf8'));
  const actor=await collector(f,'Reconciliation fixture');
  const customers:string[]=[];
  for(let i=0;i<3;i++){
   const profile={companyId:f.co1,fullName:'Isolated '+i,type:'owner',status:'Active',
    phones:[{id:'test-phone',number:'+97150000021'+i,status:'valid'}]};
   customers.push((await f.req('POST','/api/customers',{profile})).id);
  }
  const bill=(customerId:string,amount:string,dueOn=today())=>f.bill(amount,f.items.loan,{customerId,issuedOn:today(),dueOn});
  await bill(customers[0],'300');
  await bill(customers[1],'300');
  await bill(customers[1],'600');
  await bill(customers[2],'300');
  await bill(customers[2],'1000','2099-02-01');
  await f.bill('500',f.items.loan,{companyId:f.co2,customerId:f.client2,issuedOn:today(),dueOn:today()});
  const start=(customerId:string)=>actor.request('POST','/api/collections/dispatch',{account:{companyId:f.co1,customerId,currency:'AED'}});
  const first=await start(customers[0]);
  await actor.request('POST','/api/collections/tasks/'+first.taskId+'/attempts',{chainVersion:2,phoneId:'test-phone',outcome:'off'});
  await start(customers[2]);
  const list=()=>actor.request('GET','/api/my-work?bucket=collections');
  const before=await list();
  assert.equal(before.counts.collections,3);
  assert.equal(before.rows.filter((r:any)=>r.collectionStage==='due').length,0);
  const cipher=security(f.secret.key);
  const task=(await f.admin.query('select payload_cipher from ab.tasks where id=$1',[first.taskId])).rows[0];
  await f.admin.query('update ab.tasks set payload_cipher=$2 where id=$1',
   [first.taskId,cipher.seal({...cipher.open(task.payload_cipher),dueAt:new Date(Date.now()-60000).toISOString()})]);
  const view=await list();
  assert.equal(view.counts.collections,view.rows.length);
  assert.equal(view.rows.length,3);
  assert.equal(view.summary.total,0);
  assert.equal(view.rows.reduce((total:number,r:any)=>total+Number(r.outstanding),0),1500);
  const account=(i:number)=>view.rows.find((r:any)=>r.customerId===customers[i]);
  assert.deepEqual(customers.map((_,i)=>[account(i).collectionStage,account(i).outstanding]),
   [['due','300.000'],['ready','900.000'],['active','300.000']]);
  assert.equal(account(0).lastOutcome,'off');
  assert.equal(account(1).claimable,true);
  assert(view.rows.every((r:any)=>r.companyId===f.co1&&r.currency==='AED'));
 }finally{await f.close()}
});
