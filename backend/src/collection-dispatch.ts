import {accountTasks,collectionAccountsReady,dueCollectionAccounts,ensureAccountTask} from './collection-accounts.js';
import {assignedCollectorCompanies} from './collector-access.js';
import {today} from './vehicle-domain.js';

export async function collectionDispatchQueue(c:any,m:any,cipher:any,companyId?:string){
    const empty={accounts:[],pending:[],owned:[],assigned:[],existing:null};
    if(m.actor.roleId==='owner'||!await collectionAccountsReady(c))return empty;
    const companies=await assignedCollectorCompanies(c,m,m.state.companies.map((company:any)=>company.id).filter((id:string)=>!companyId||id===companyId));
    if(!companies.length)return empty;
    const date=today(),now=Date.now();
    const open=(await accountTasks(c,cipher,companies)).filter((task:any)=>!['Completed','Closed'].includes(task.state));
    const keys=(await c.query(`select distinct i.company_id "companyId",i.customer_id "customerId",i.currency
        from ab.vehicle_invoices i join ab.customers cu on cu.id=i.customer_id
        where i.company_id=any($1::uuid[]) and i.due_on<=$2 and cu.status='Active' and i.amount>ab.financial_allocation_total(i.id)`,[companies,date])).rows;
    if(!keys.length)return empty;
    const dueCompanies=[...new Set<string>(keys.map((row:{companyId:string})=>row.companyId))];
    const accounts=await dueCollectionAccounts(c,m,cipher,dueCompanies,date,undefined,keys);
    const byKey=new Map(accounts.map(account=>[account.key,account]));
    const assigned=open.filter((task:any)=>byKey.has(task.details.accountKey));
    const owned=assigned.filter((task:any)=>task.user_id===m.actor.id);
    const appointment=owned.filter((task:any)=>task.details.dueAt&&Date.parse(task.details.dueAt)<=now)
        .sort((a:any,b:any)=>Date.parse(a.details.dueAt)-Date.parse(b.details.dueAt))[0];
    const current=appointment||owned.find((task:any)=>!task.details.dueAt&&!task.details.dispatchIdle);
    const legacy=(await c.query(`select t.id,t.source_id,t.due_on,t.payload_cipher,e.user_id
        from ab.tasks t join ab.hr_employees e on e.id=t.employee_id
        where t.company_id=any($1::uuid[]) and t.source_type='collection_invoice'
          and t.state not in ('Completed','Closed')`,[companies])).rows;
    const legacyIds=new Set(legacy.map((row:any)=>row.source_id));
    const dueInvoiceIds=new Set(accounts.flatMap(account=>account.invoices.map((invoice:any)=>invoice.id)));
    const existing=legacy.find((row:any)=>{
        if(row.user_id!==m.actor.id||!dueInvoiceIds.has(row.source_id))return false;
        const detail=cipher.open(row.payload_cipher);
        return detail.dueAt?Date.parse(detail.dueAt)<=now:row.due_on.toISOString().slice(0,10)<=date;
    });
    // Keep already assigned accounts and older invoice-task chains with their collector.
    const reserved=new Set(open.map((task:any)=>task.details.accountKey));
    const pending=accounts.filter(account=>!reserved.has(account.key)&&!account.invoices.some((invoice:any)=>legacyIds.has(invoice.id)))
        .sort((a,b)=>a.dueOn.localeCompare(b.dueOn)||a.key.localeCompare(b.key));
    return {accounts,pending,owned,assigned,existing:current?.id||existing?.id||null};
}

export async function dispatchCollection(c:any,m:any,s:any,cipher:any,key?:string,companyId?:string){
    // Claims, manual assignment and reconciliation share the tenant transaction lock.
    const queue=await collectionDispatchQueue(c,m,cipher,companyId);
    const existing=key?queue.owned.find((task:any)=>task.details.accountKey===key)?.id:queue.existing;
    if(existing)return {taskId:existing};
    const candidate=key?queue.pending.find(account=>account.key===key):queue.pending[0];
    if(!candidate){
        const other=key?queue.assigned.find((task:any)=>task.details.accountKey===key):null;
        if(other){
            const employee=cipher.open(other.employee_payload_cipher);
            return {taskId:null,assignedTo:{nameAr:employee.nameAr,nameEn:employee.nameEn}};
        }
        return {taskId:null};
    }
    const employee=(await c.query('select id from ab.hr_employees where user_id=$1',[m.actor.id])).rows[0];
    return {taskId:(await ensureAccountTask(c,m,s,cipher,candidate,employee.id)).id};
}
