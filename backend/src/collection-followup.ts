import {collectionDispatchQueue,dispatchCollection} from './collection-dispatch.js';
import {assignedCollectorCompanies,collectionTaskGrant,collectionTeamTask} from './collector-access.js';
import {canAssignCollections,canTrackCollections,eligibleCollector,collectionKey,dueCollectionAccounts,ensureAccountTask,syncCollectionAccounts} from './collection-accounts.js';
import {recordChain,contactResults} from './collection-chain.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireOk } from './core.js';
import {feeLabel} from './display-values.js';
import { audit } from './data.js';
import { customerCan } from './customers.js';
import { financeRight } from './finance.js';
import { invoices } from './ledger-domain.js';
import { makeTask, task, taskEvent, taskRight, notice, scope } from './personnel-domain.js';
import { V, today, vehicleInvoices } from './vehicle-domain.js';

const uuid = z.uuid(), text = z.string().trim().min(1).max(2000);
const builtins = [
    { id: 'off', nameAr: 'مغلق', nameEn: 'Switched off', minutes: 60 },
    { id: 'no_answer', nameAr: 'لا يرد', nameEn: 'No answer', minutes: 30 },
    { id: 'promise', nameAr: 'وعد بالدفع', nameEn: 'Promise to pay', minutes: null },
    { id: 'contacted', nameAr:'تم التواصل', nameEn:'Contacted', minutes:null },
    { id: 'extension', nameAr:'طلب مهلة', nameEn:'Requested more time', minutes:null },
    { id: 'partial', nameAr:'أفاد بسداد جزئي', nameEn:'Reported partial payment', minutes:60 },
    { id: 'escalate', nameAr:'يحتاج تصعيداً', nameEn:'Needs escalation', minutes:30 },
    { id: 'paid', nameAr: 'أفاد بالسداد', nameEn: 'Reported paid', minutes: null },
];
async function configuration(c: any, company: string) {
    const r = (await c.query('select value from ab.settings where key=$1', ['collection-followup:' + company])).rows[0];
    if (r) return {...r.value,outcomes:[...r.value.outcomes,...builtins.filter(o=>!r.value.outcomes.some((v:any)=>v.id===o.id))]};
    const legacy = (await c.query('select value from ab.settings where key=$1', ['customer:' + company])).rows[0]?.value;
    return { outcomes: builtins.map(o => ({ ...o, minutes: o.id === 'off' ? legacy?.offMinutes || 60 : o.id === 'no_answer' ? legacy?.noAnswerMinutes || 30 : null })) };
}
function allowed(m: any, company: string) {
    requireOk(customerCan(m, 'followup', company) && financeRight(m, 'ledger_view', company), 403, 'denied');
}
async function bill(c: any, m: any, id: string, assignedCompany?:string) {
    const r = (await c.query('select * from ab.vehicle_invoices where id=$1', [id])).rows[0];
    requireOk(r, 404, 'notFound'); if(assignedCompany)requireOk(assignedCompany===r.company_id);else allowed(m,r.company_id);
    const result = r.vehicle_id ? (await vehicleInvoices(c, r.vehicle_id)).find((i: any) => i.id === r.id) : (await invoices(c, {companyId:r.company_id,invoiceIds:[r.id]})).find((i:any)=>i.id===r.id);
    requireOk(result,404,'notFound'); return {...result,legalOutstanding:result.legalOutstanding ?? V.money(V.units(result.amount)-V.units(result.paid)-V.units(result.credited || '0')),invoiceNumber:result.invoiceNumber || String(result.invoice_number),dueOn:result.dueOn || result.due_on.toISOString().slice(0,10)};
}
async function collectionNotice(c:any,s:any,companyId:string,userId:string,taskId:string,kind:string,key:string){
    await c.query(`insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)
      values($1,$2,$3,$4,$5,$6,$7) on conflict(tenant_id,user_id,event_key) do nothing`,
      [randomUUID(),s.tenant_id,companyId,userId,'collection:'+kind,'collection:'+key,taskId]);
}

const collectionTaskInput=z.object({invoiceId:uuid,employeeId:uuid,dueOn:z.iso.date().optional()}).strict();
export async function createCollectionFollowupTask(c:any,m:any,s:any,cipher:any,input:z.infer<typeof collectionTaskInput>,agent?:{directiveId:string;taskId:string;service:string}){
 const d={...input,dueOn:input.dueOn||today()};
        const i = await bill(c, m, d.invoiceId); requireOk(i.dueOn<=today(),409,'invoiceNotDue');
        requireOk(V.units(i.legalOutstanding) > 0n, 409, 'invoiceSettled');
        requireOk(taskRight(m, 'create', i.company_id));
        const e = (await c.query('select id,company_id,user_id,state from ab.hr_employees where id=$1', [d.employeeId])).rows[0];
        if(agent){
            const user=m.state.users.find((candidate:any)=>candidate.id===e?.user_id);
            const customer=(await c.query('select company_id from ab.customers where id=$1',[i.customer_id])).rows[0];
            requireOk(e&&!['Ended','Inactive'].includes(e.state)&&customer&&await eligibleCollector(c,m,user,i.company_id,customer.company_id),403,'assignmentDenied');
            const delegated=(await assignedCollectorCompanies(c,{...m,actor:user},[i.company_id])).includes(i.company_id);
            requireOk(delegated||(await scope(c,e)).includes(i.company_id),403,'assignmentDenied');
        }
        requireOk(e && (e.user_id === m.actor.id || taskRight(m, 'assign', i.company_id)), 403, 'assignmentDenied');
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['collection-task:'+i.id]);const prior=(await c.query("select * from ab.tasks where source_type='collection_invoice' and source_id=$1 order by created_at desc,task_number desc",[i.id])).rows,activeTask=prior.find((t:any)=>!['Completed','Closed'].includes(t.state));if(activeTask){await task(c,m,activeTask.id);return{id:activeTask.id,created:false};}const last=prior[0],lastPayload=last?cipher.open(last.payload_cipher):{};return makeTask(c, cipher, s, { companyId: i.company_id, employeeId: d.employeeId, sourceType: 'collection_invoice', sourceId: i.id, sourceKey: last?'collection:resume:'+last.id:'collection:invoice:' + i.id, dueOn: d.dueOn, title: 'متابعة تحصيل / Collection follow-up #' + i.invoiceNumber, expectedResult: 'Actual settlement or authorized closure', details: { ...(agent?{groupAgent:agent}:{}), invoiceId: i.id, customerId: i.customer_id, vehicleId: i.vehicle_id,...(last?{rootTaskId:lastPayload.rootTaskId||last.id,previousTaskId:last.id,manuallyResumed:true}:{}) } });
}
export function registerCollectionFollowup(app: any, call: any, cipher: any) {
    const route = (fn: any) => call(async (c: any, m: any, s: any, req: any) => {
        requireOk((await c.query("select to_regclass('ab.collection_attempts') ok")).rows[0].ok, 503, 'collectionFollowupMigrationPending');
        if (req.method !== 'GET') requireOk(req.headers['idempotency-key'], 422, 'idempotencyRequired');
        return fn(c, m, s, req);
    });
    app.get('/api/collections/settings/:companyId', route(async (c: any, m: any, _s: any, req: any) => {
        const company = uuid.parse(req.params.companyId); allowed(m, company); return configuration(c, company);
    }));
    app.post('/api/collections/settings/:companyId', route(async (c: any, m: any, s: any, req: any) => {
        const company = uuid.parse(req.params.companyId); requireOk(customerCan(m, 'configure', company));
        const d = z.object({ outcomes: z.array(z.object({ id: z.string().regex(/^[a-z][a-z0-9_]{0,49}$/), nameAr: text, nameEn: text, minutes: z.number().int().min(1).max(43200).nullable() }).strict()).min(4).max(50) }).strict().parse(req.body);
        requireOk(new Set(d.outcomes.map(o => o.id)).size === d.outcomes.length && builtins.filter(o=>['off','no_answer','promise','paid'].includes(o.id)).every(o => d.outcomes.some(v => v.id === o.id)), 422, 'invalidOutcomes');
        requireOk(d.outcomes.filter(o => ['off','no_answer'].includes(o.id)).every(o => o.minutes !== null), 422, 'followupRequired');
        await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key)do update set value=excluded.value', [s.tenant_id, 'collection-followup:' + company, d]);
        await audit(c, s.tenant_id, s.user_id, 'collection_followup_configured', 'company', company, ['outcomes']);
        return { saved: true };
    }));
    const accountQuery=z.object({companyId:uuid,customerId:uuid,currency:z.string().regex(/^[A-Z]{3}$/)});
    async function readAccount(c:any,m:any,q:z.infer<typeof accountQuery>){
        allowed(m,q.companyId);
        const account=(await dueCollectionAccounts(c,m,cipher,[q.companyId],today(),q.customerId)).find(row=>row.currency===q.currency);
        requireOk(account,404,'notFound');
        return account;
    }
    app.get('/api/collections/account',route(async(c:any,m:any,_s:any,req:any)=>{
        const q=accountQuery.strict().parse(req.query);
        requireOk(canAssignCollections(m,q.companyId));
        const account=await readAccount(c,m,q);
        const staff=(await c.query("select * from ab.hr_employees where state not in ('Ended','Inactive') and user_id is not null")).rows;
        const {scope}=await import('./personnel-domain.js');
        const customerCompany=(await c.query('select company_id from ab.customers where id=$1',[q.customerId])).rows[0]?.company_id;
        const employees=[];
        for(const row of staff){
            const actor=m.state.users.find((u:any)=>u.id===row.user_id);
            if(await eligibleCollector(c,m,actor,q.companyId,customerCompany)&&((await scope(c,row)).includes(q.companyId)||(await assignedCollectorCompanies(c,{...m,actor},[q.companyId])).includes(q.companyId))){
                const names=cipher.open(row.payload_cipher);
                employees.push({id:row.id,nameAr:names.nameAr,nameEn:names.nameEn});
            }
        }
        return {...account,invoices:undefined,employees};
    }));
    app.post('/api/collections/dispatch',route(async(c:any,m:any,s:any,req:any)=>{
        const {account}=z.object({account:accountQuery.strict().optional()}).strict().parse(req.body);
        return dispatchCollection(c,m,s,cipher,account&&collectionKey(account.companyId,account.customerId,account.currency),account?.companyId);
    }));
    app.post('/api/collections/account/assign',route(async(c:any,m:any,s:any,req:any)=>{
        const {employeeId,...q}=accountQuery.extend({employeeId:uuid}).strict().parse(req.body);
        requireOk(canAssignCollections(m,q.companyId));
        return ensureAccountTask(c,m,s,cipher,await readAccount(c,m,q),employeeId);
    }));
    app.post('/api/collections/accounts/sync',route(async(c:any,m:any,s:any,req:any)=>{
        const {companyId}=z.object({companyId:uuid}).strict().parse(req.body);
        requireOk(canAssignCollections(m,companyId));
        await syncCollectionAccounts(c,m,s,cipher,companyId);
        return {saved:true};
    }));
    async function groupedAccount(c:any,m:any,t:any,assigned:boolean){
        const detail=cipher.open(t.payload_cipher);
        if(!assigned)allowed(m,t.company_id);
        return (await dueCollectionAccounts(c,m,cipher,[t.company_id],today(),t.source_id,assigned?[{companyId:t.company_id,customerId:t.source_id,currency:detail.currency}]:[]))
            .find(row=>row.key===collectionKey(t.company_id,t.source_id,detail.currency));
    }
    app.post('/api/collections/tasks', route(async (c: any, m: any, s: any, req: any) =>
        createCollectionFollowupTask(c,m,s,cipher,collectionTaskInput.parse(req.body))));
    async function transferCandidates(c:any,m:any,cipher:any,t:any){
        const result=[];
        const employees=(await c.query("select id,user_id,payload_cipher from ab.hr_employees where user_id is not null and id<>$1",[t.employee_id])).rows;
        for(const employee of employees){
            const actor=m.state.users.find((user:any)=>user.id===employee.user_id);
            if(!actor||!(await assignedCollectorCompanies(c,{...m,actor},[t.company_id])).length)continue;
            const {nameAr,nameEn}=cipher.open(employee.payload_cipher);
            result.push({id:employee.id,userId:employee.user_id,nameAr,nameEn});
        }
        return result;
    }
    const openForTransfer=async(c:any,m:any,id:string)=>{
        await c.query('select id from ab.tasks where id=$1 for update',[id]);
        const t=await collectionTeamTask(c,m,id);
        requireOk(!['Completed','Closed'].includes(t.state)&&await groupedAccount(c,m,t,true),409,'taskTerminal');
        return t;
    };
    app.get('/api/collections/tasks/:id/transfer-options',route(async(c:any,m:any,_s:any,req:any)=>{
        const t=await collectionTeamTask(c,m,uuid.parse(req.params.id));
        requireOk(t.user_id===m.actor.id);
        return {employees:(await transferCandidates(c,m,cipher,t)).map(({userId,...employee})=>employee)};
    }));
    app.post('/api/collections/tasks/:id/request-transfer',route(async(c:any,m:any,s:any,req:any)=>{
        const {employeeId}=z.object({employeeId:uuid}).strict().parse(req.body);
        const t=await openForTransfer(c,m,uuid.parse(req.params.id));
        requireOk(t.user_id===m.actor.id);
        const target=(await transferCandidates(c,m,cipher,t)).find(employee=>employee.id===employeeId);
        requireOk(target,422,'invalidAssignment');
        const transferRequest={id:randomUUID(),from:t.employee_id,to:employeeId};
        await c.query('update ab.tasks set payload_cipher=$2,revision=revision+1 where id=$1',
            [t.id,cipher.seal({...cipher.open(t.payload_cipher),transferRequest})]);
        await taskEvent(c,cipher,s,t.id,'collection_transfer_requested',transferRequest);
        await collectionNotice(c,s,t.company_id,target!.userId,t.id,'transfer_requested',transferRequest.id);
        return {requested:true};
    }));
    app.post('/api/collections/tasks/:id/accept-transfer',route(async(c:any,m:any,s:any,req:any)=>{
        const {transferId}=z.object({transferId:uuid}).strict().parse(req.body);
        const t=await openForTransfer(c,m,uuid.parse(req.params.id));
        const detail=cipher.open(t.payload_cipher),pending=detail.transferRequest;
        requireOk(pending?.id===transferId&&pending.from===t.employee_id,409,'transferChanged');
        const target=(await transferCandidates(c,m,cipher,t)).find(employee=>employee.id===pending.to);
        requireOk(target?.userId===m.actor.id);
        await c.query('update ab.tasks set employee_id=$2,payload_cipher=$3,revision=revision+1 where id=$1',
            [t.id,pending.to,cipher.seal({...detail,transferRequest:null})]);
        await taskEvent(c,cipher,s,t.id,'collection_reassigned',{from:t.employee_id,to:pending.to,transferId});
        return {taskId:t.id};
    }));
    app.get('/api/collections/tasks/:id', route(async (c: any, m: any, _s: any, req: any) => {
        const taskId=uuid.parse(req.params.id);
        const collaborative=req.query?.collaborate==='true';
        const access=collaborative?{task:await collectionTeamTask(c,m,taskId),assigned:false}:await collectionTaskGrant(c,m,taskId);
        const {task:t,assigned}=access;
        const responsible=assigned||collaborative&&t.user_id===m.actor.id;
        if(t.source_type==='collection_account'){
            const account=await groupedAccount(c,m,t,responsible||collaborative),detail=cipher.open(t.payload_cipher);
            const customer=(await c.query('select id,company_id,file_number,payload_cipher from ab.customers where id=$1',[t.source_id])).rows[0];
            requireOk(customer&&(responsible||collaborative||customerCan(m,'view',customer.company_id)));
            const p=cipher.open(customer.payload_cipher),outstanding=account?.outstanding||'0.000';
            const attempts=(await c.query('select * from ab.collection_attempts where task_id=$1 order by created_at,id',[t.id])).rows;
            const canReceipt=(responsible||canTrackCollections(m,t.company_id))&&financeRight(m,'ledger_collect',t.company_id);
            const actorEmployee=collaborative?(await c.query('select id from ab.hr_employees where user_id=$1',[m.actor.id])).rows[0]:null;
            const incoming=detail.transferRequest?.to===actorEmployee?.id&&detail.transferRequest?.from===t.employee_id?detail.transferRequest.id:null;
            const attemptUsers=[...new Set(attempts.map((attempt:any)=>attempt.created_by))];
            const authors=new Map<string,{nameAr?:string;nameEn?:string}>();
            if(attemptUsers.length){
                const staff=(await c.query('select user_id,payload_cipher from ab.hr_employees where user_id=any($1::uuid[])',[attemptUsers])).rows;
                for(const employee of staff){
                    const {nameAr,nameEn}=cipher.open(employee.payload_cipher);
                    authors.set(employee.user_id,{nameAr,nameEn});
                }
            }
            return {canOpenCustomer:customerCan(m,'view',customer.company_id),collaborative:collaborative&&!responsible,
                canRequestTransfer:responsible&&!!account,transferId:incoming,
                canRecordReceipt:canReceipt&&!!account&&!['Closed','Completed'].includes(t.state),
                receiptInvoices:canReceipt?account?.invoices.map((row:any)=>({id:row.id,number:row.invoiceNumber,outstanding:row.outstanding,itemNameAr:row.itemNameAr,itemNameEn:row.itemNameEn})):[],
                invoiceBreakdown:account?.invoices.map((row:any)=>({number:row.invoiceNumber,dueOn:row.dueOn,outstanding:row.outstanding,itemNameAr:row.itemNameAr,itemNameEn:row.itemNameEn}))||[],
                canReassign:canAssignCollections(m,t.company_id)&&!!account,companyId:t.company_id,account:{outstanding,currency:detail.currency,vehicleCount:account?.vehicleCount||0,vehicles:account?.vehicles||[]},
                customer:{id:customer.id,number:String(customer.file_number),name:p.fullName,
                    phones:(p.phones||[]).filter((x:any)=>x.status==='valid').map((x:any)=>({id:x.id,number:x.number}))},
                task:{...detail,transferRequest:undefined,id:t.id,number:String(t.task_number),state:account?t.state:'Closed'},
                invoice:{outstanding,currency:detail.currency},receipts:[],
                configuration:{...await configuration(c,t.company_id),chainOutcomes:contactResults},
                attempts:attempts.map((x:any)=>({...cipher.open(x.payload_cipher),id:x.id,outcome:x.outcome,taskNumber:String(t.task_number),createdAt:x.created_at,createdBy:x.created_by,author:authors.get(x.created_by),nextAt:x.next_at}))};
        }
        requireOk(t.source_type === 'collection_invoice', 422, 'invalidTask');
        const i = await bill(c,m,t.source_id,assigned?t.company_id:undefined);
        const attempts = (await c.query('select a.*,t.task_number from ab.collection_attempts a join ab.tasks t on t.id=a.task_id where a.invoice_id=$1 and ($2::uuid is null or a.created_by=$2 or a.task_id=$3) order by a.created_at,a.id', [i.id,assigned?m.actor.id:null,t.id])).rows;
        const customer=(await c.query('select payload_cipher from ab.customers where id=$1',[i.customer_id])).rows[0],contact=cipher.open(customer.payload_cipher);
        const taskNumbers=new Map((await c.query('select id,task_number from ab.tasks where source_id=$1',[i.id])).rows.map((r:any)=>[r.id,String(r.task_number)]));return { canOpenCustomer:!assigned||customerCan(m,'view',i.company_id),customer:{id:i.customer_id,number:String((await c.query('select file_number from ab.customers where id=$1',[i.customer_id])).rows[0].file_number),name:contact.fullName,phones:(contact.phones||[]).filter((p:any)=>p.status==='valid').map((p:any)=>({id:p.id,number:p.number}))},task: { ...cipher.open(t.payload_cipher),number:String(t.task_number),id: t.id, state: t.state, revision: t.revision, employeeId: t.employee_id }, invoice: { id: i.id, labels:feeLabel(i.kind,i.source_key), number: i.invoiceNumber, customerId: i.customer_id, vehicleId: i.vehicle_id, dueOn: i.dueOn, outstanding: i.legalOutstanding, currency: i.currency }, receipts:assigned&&!financeRight(m,'ledger_collect',t.company_id)?[]:(await c.query("select distinct r.id,r.receipt_number,r.amount::text from ab.finance_receipts r join ab.vehicle_allocations a on a.receipt_id=r.id where a.invoice_id=$1 and r.company_id=$2 and r.payment_state='Cleared' and not exists(select 1 from ab.finance_allocation_reversals x where x.allocation_id=a.id)",[i.id,t.company_id])).rows,configuration: {...await configuration(c, t.company_id),chainOutcomes:contactResults}, attempts: attempts.map((r: any) => ({ id: r.id, outcome: r.outcome, nextAt: r.next_at, createdAt: r.created_at, createdBy: r.created_by,taskId:r.task_id,taskNumber:String(r.task_number),...cipher.open(r.payload_cipher),nextTaskNumber:taskNumbers.get(cipher.open(r.payload_cipher).nextTaskId)||null })) };
    }));
    app.post('/api/collections/tasks/:id/attempts', route(async (c: any, m: any, s: any, req: any) => {
        await c.query('select id from ab.tasks where id=$1 for update',[uuid.parse(req.params.id)]);
        const taskId=uuid.parse(req.params.id),collaborative=req.body?.collaborative===true;
        const {task:t,assigned}=collaborative?{task:await collectionTeamTask(c,m,taskId),assigned:false}:await collectionTaskGrant(c,m,taskId);
        if(t.source_type==='collection_account'){
            const supplemental=collaborative;
            requireOk(!['Completed','Closed'].includes(t.state),409,'taskTerminal');
            const account=await groupedAccount(c,m,t,assigned||collaborative);
            requireOk(account,409,'invoiceSettled');
            const d=z.object({chainVersion:z.literal(2),collaborative:z.literal(true).optional(),appointmentMissed:z.literal(false).optional(),phoneId:z.string().max(80),
                outcome:z.string().max(50),note:z.string().trim().max(2000).default(''),nextAt:z.iso.datetime({offset:true}).optional(),
                followupType:z.enum(['payment','call','visit']).optional()}).strict().parse(req.body);
            const customer=(await c.query('select payload_cipher from ab.customers where id=$1',[account.customerId])).rows[0];
            requireOk(cipher.open(customer.payload_cipher).phones?.some((p:any)=>p.id===d.phoneId&&p.status==='valid'),422,'invalidPhone');
            requireOk(!supplemental||!d.nextAt&&!d.followupType,422,'invalid');
            const result=await recordChain(c,m,s,cipher,t,{...account.invoices[0],customer_id:account.customerId,vehicle_id:account.invoices[0].vehicleId,
                legalOutstanding:account.outstanding},d,supplemental);
            if(supplemental&&t.user_id!==m.actor.id)await collectionNotice(c,s,t.company_id,t.user_id,t.id,'collaborative_contact',result.id);
            const queue=assigned?await collectionDispatchQueue(c,m,cipher):null;
            return {...result,nextTaskId:queue?.existing||null};
        }
        requireOk(t.source_type === 'collection_invoice' && !['Completed','Closed'].includes(t.state), 409, 'taskTerminal');
        const i = await bill(c,m,t.source_id,assigned?t.company_id:undefined), d = z.object({ chainVersion:z.literal(2).optional(),followupType:z.enum(['payment','call','visit']).optional(),receiptId:uuid.optional(),appointmentMissed:z.boolean().optional(),outcome: z.string().max(50), phoneId: z.string().max(80), note: z.string().trim().max(2000).default(''), nextAt: z.iso.datetime({offset:true}).optional() }).strict().parse(req.body);
        const customer = (await c.query('select payload_cipher from ab.customers where id=$1', [i.customer_id])).rows[0];
        requireOk(cipher.open(customer.payload_cipher).phones?.some((p: any) => p.id === d.phoneId && p.status === 'valid'), 422, 'invalidPhone');
        if(d.chainVersion===2){if(d.receiptId&&assigned)requireOk(financeRight(m,'ledger_collect',t.company_id));if(d.receiptId)requireOk((await c.query("select 1 from ab.finance_receipts r join ab.vehicle_allocations a on a.receipt_id=r.id where r.id=$1 and a.invoice_id=$2 and r.company_id=$3 and r.customer_id=$4 and r.payment_state='Cleared' and not exists(select 1 from ab.finance_allocation_reversals x where x.allocation_id=a.id) and (exists(select 1 from ab.finance_journals j where j.source_key='receipt:'||r.id::text and j.status='Posted')or exists(select 1 from ab.finance_operations o where o.id=r.deposit_operation_id and o.status='Approved'))",[d.receiptId,i.id,t.company_id,i.customer_id])).rowCount,422,'approvedReceiptRequired');requireOk(V.units(i.legalOutstanding)>0n||d.receiptId,409,'invoiceSettled');return recordChain(c,m,s,cipher,t,i,d);}requireOk(d.note.trim(),422,'callNoteRequired');const cfg = await configuration(c, t.company_id), outcome = cfg.outcomes.find((o: any) => o.id === d.outcome);
        requireOk(outcome, 422, 'invalidOutcome');
        const due = d.nextAt ? new Date(d.nextAt) : outcome.minutes ? new Date(Date.now() + outcome.minutes * 60000) : null;
        requireOk(!['promise','extension'].includes(d.outcome) || due, 422, 'followupRequired');
        requireOk(!due || due.getTime() > Date.now(), 422, 'followupMustBeFuture');
        const key = randomUUID();
        await c.query(`insert into ab.collection_attempts(id,tenant_id,company_id,customer_id,vehicle_id,invoice_id,task_id,outcome,next_at,payload_cipher,created_by)
            values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [key,s.tenant_id,t.company_id,i.customer_id,i.vehicle_id,i.id,t.id,d.outcome,due,cipher.seal({note:d.note,phoneId:d.phoneId,outcomeSnapshot:outcome,outstandingSnapshot:i.legalOutstanding,currency:i.currency}),s.user_id]);
        if (due) {
            await c.query("update ab.tasks set due_on=($2::timestamptz at time zone 'Asia/Dubai')::date,revision=revision+1 where id=$1",[t.id,due]);
            const assignee = (await c.query('select user_id from ab.hr_employees where id=$1', [t.employee_id])).rows[0];
            requireOk(assignee?.user_id, 409, 'taskAssigneeHasNoLogin');
            await c.query(`insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id,due_at)
                values($1,$2,$3,$4,'collection:followup',$5,$6,$7) on conflict(tenant_id,user_id,event_key)do nothing`, [randomUUID(),s.tenant_id,t.company_id,assignee.user_id,'collection:' + key,t.id,due]);
        }
        if(d.outcome==='escalate'){const assignee=(await c.query('select manager_id from ab.hr_employees where id=$1',[t.employee_id])).rows[0];for(const u of m.state.users.filter((u:any)=>u.status==='Active'&&(u.roleId==='owner'||u.id===assignee?.manager_id)&&financeRight({...m,actor:u},'ledger_view',t.company_id)))await notice(c,s,t.company_id,u.id,t.id,'collection_escalated','collection-escalation:'+key+':'+u.id);}
        await taskEvent(c,cipher,s,t.id,'collection_attempt',{attemptId:key,outcome:d.outcome,nextAt:due,previousDueOn:t.due_on,financialBalanceChanged:false});
        await audit(c,s.tenant_id,s.user_id,'collection_attempt','task',t.id,['outcome','nextAt']);
        return { id:key,saved:true,nextAt:due,taskClosed:false,reportedPaidVerified:d.outcome === 'paid' ? V.units(i.paid) >= V.units(i.amount) : null,invoiceSettled:V.units(i.legalOutstanding)<=0n };
    }));
    app.get('/api/collections/report',route(async(c:any,m:any,_s:any,req:any)=>{
      const q=z.object({companyId:uuid,employeeId:uuid.optional(),from:z.iso.date().optional(),to:z.iso.date().optional()}).strict().parse(req.query);allowed(m,q.companyId);
      const managesCompany=taskRight(m,'assign',q.companyId),staff=(await c.query('select id,user_id,manager_id,company_id from ab.hr_employees where company_id=$1',[q.companyId])).rows,visibleActors=[m.actor.id,...staff.filter((e:any)=>managesCompany||e.manager_id===m.actor.id).map((e:any)=>e.user_id).filter(Boolean)];const canInspect=managesCompany||visibleActors.length>1;
      let actor=m.actor.id;if(q.employeeId){const e=(await c.query('select user_id,manager_id,company_id from ab.hr_employees where id=$1',[q.employeeId])).rows[0];requireOk(e&&e.company_id===q.companyId&&(e.user_id===m.actor.id||managesCompany||e.manager_id===m.actor.id),403,'denied');actor=e.user_id;}
      const rows=(await c.query("select a.*,t.task_number,t.payload_cipher task_payload from ab.collection_attempts a join ab.tasks t on t.id=a.task_id where a.company_id=$1 and a.created_by=any($2::uuid[])and($3::date is null or (a.created_at at time zone 'Asia/Dubai')::date>=$3)and($4::date is null or (a.created_at at time zone 'Asia/Dubai')::date<=$4)order by a.created_at desc,a.id limit 5001",[q.companyId,canInspect&&!q.employeeId?visibleActors:[actor],q.from||null,q.to||null])).rows;requireOk(rows.length<=5000,422,'reportTooLarge');
      const items=rows.map((r:any)=>({id:r.id,taskId:r.task_id,taskNumber:String(r.task_number),invoiceId:r.invoice_id,employeeUserId:r.created_by,employeeName:m.state.users.find((u:any)=>u.id===r.created_by)?.fullName||m.state.users.find((u:any)=>u.id===r.created_by)?.username||'',outcome:r.outcome,createdAt:r.created_at,nextAt:r.next_at,...cipher.open(r.payload_cipher)})),totals:any={};
      for(const id of new Set(rows.map((r:any)=>r.invoice_id))){const i=await bill(c,m,id as string),v=totals[i.currency]||={collected:0n,outstanding:0n,overdue:0n};v.collected+=V.units(i.paid||'0');v.outstanding+=V.units(i.legalOutstanding);if(i.dueOn<today())v.overdue+=V.units(i.legalOutstanding);}
      const contacts=items.filter((a:any)=>a.actionKind!=='payment'),appointments=items.filter((a:any)=>a.followupType&&a.nextAt),missed=items.filter((a:any)=>a.appointmentMissed===true);
      return{rows:items,employeePerformance:[...new Set(contacts.map((a:any)=>a.employeeUserId))].map(id=>{const own=contacts.filter((a:any)=>a.employeeUserId===id);return{id,name:own[0]?.employeeName,attempts:own.length,answered:own.filter((a:any)=>a.outcome==='answered').length,off:own.filter((a:any)=>a.outcome==='off').length,busy:own.filter((a:any)=>a.outcome==='busy').length,no_answer:own.filter((a:any)=>a.outcome==='no_answer').length};}),counts:{attempts:contacts.length,off:contacts.filter((a:any)=>a.outcome==='off').length,busy:contacts.filter((a:any)=>a.outcome==='busy').length,no_answer:contacts.filter((a:any)=>a.outcome==='no_answer').length,answered:contacts.filter((a:any)=>a.outcome==='answered').length,appointments:appointments.length,dueAppointments:appointments.filter((a:any)=>new Date(a.nextAt)<=new Date()).length,missedAppointments:missed.length},balances:Object.entries(totals).map(([currency,v]:any)=>({currency,collected:V.money(v.collected),outstanding:V.money(v.outstanding),overdue:V.money(v.overdue)})),financialBasis:'Current approved balances of distinct source invoices; contact dates do not represent cash receipts'};
    }));

}
