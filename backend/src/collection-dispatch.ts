import {accountTasks,collectionAccountsReady,dueCollectionAccounts,ensureAccountTask} from './collection-accounts.js';
import {assignedCollectorCompanies} from './collector-access.js';
import {today} from './vehicle-domain.js';
import {L} from './ledger-domain.js';

export async function dispatchCollection(c:any,m:any,s:any,cipher:any){
    if(m.actor.roleId==='owner'||!await collectionAccountsReady(c))return {taskId:null};
    const companies=await assignedCollectorCompanies(c,m,m.actor.companyIds||[]);
    if(!companies.length)return {taskId:null};
    // The API transaction holds the tenant lock before this query. Manual
    // assignment and scheduled reconciliation use the same transaction lock.
    const date=today(),now=Date.now();
    const open=(await accountTasks(c,cipher,companies)).filter((task:any)=>!['Completed','Closed'].includes(task.state));
    const keys=(await c.query(`select distinct i.company_id "companyId",i.customer_id "customerId",i.currency
        from ab.vehicle_invoices i join ab.customers cu on cu.id=i.customer_id
        where i.company_id=any($1::uuid[]) and i.due_on<=$2 and cu.status='Active' and i.amount>ab.financial_allocation_total(i.id)`,[companies,date])).rows;
    if(!keys.length)return {taskId:null};
    const accounts=await dueCollectionAccounts(c,m,cipher,companies,date,undefined,keys);
    const byKey=new Map(accounts.map(account=>[account.key,account]));
    const owned=open.filter((task:any)=>task.user_id===m.actor.id&&byKey.has(task.details.accountKey));
    const appointment=owned.filter((task:any)=>task.details.dueAt&&Date.parse(task.details.dueAt)<=now)
        .sort((a:any,b:any)=>Date.parse(a.details.dueAt)-Date.parse(b.details.dueAt))[0];
    const current=appointment||owned.find((task:any)=>!task.details.dueAt&&!task.details.dispatchIdle);
    if(current)return {taskId:current.id};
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
    if(existing)return {taskId:existing.id};
    // Keep already assigned accounts and older invoice-task chains with their collector.
    const reserved=new Set(open.map((task:any)=>task.details.accountKey));
    const candidate=accounts.filter(account=>!reserved.has(account.key)&&!account.invoices.some((invoice:any)=>legacyIds.has(invoice.id)))
        .sort((a,b)=>a.dueOn.localeCompare(b.dueOn)||a.key.localeCompare(b.key))[0];
    if(!candidate)return {taskId:null};
    const employee=(await c.query('select id from ab.hr_employees where user_id=$1',[m.actor.id])).rows[0];
    return {taskId:(await ensureAccountTask(c,m,s,cipher,candidate,employee.id)).id};
}

export async function collectorPerformance(c:any,m:any,cipher:any,filter:{companyId?:string;from?:string;to?:string}){
    if(!await collectionAccountsReady(c))return null;
    const companies=await assignedCollectorCompanies(c,m,m.actor.companyIds||[]);
    if(!companies.length)return null;
    const scope=companies.filter(id=>!filter.companyId||filter.companyId===id),date=today();
    const from=filter.from||date.slice(0,8)+'01',to=filter.to||date;
    const {rows}=await c.query(`select customer_id,created_at,payload_cipher from ab.collection_attempts
      where created_by=$1 and company_id=any($2::uuid[])
        and created_at>=($3::date::timestamp at time zone 'Asia/Dubai')
        and created_at<(($4::date+1)::timestamp at time zone 'Asia/Dubai')`,[m.actor.id,scope,from,to]);
    const calls=rows.filter((row:any)=>cipher.open(row.payload_cipher).actionKind!=='payment');
    const scheduled=calls.filter((row:any)=>cipher.open(row.payload_cipher).scheduledAt);
    const onTime=scheduled.filter((row:any)=>new Date(row.created_at).getTime()<=Date.parse(cipher.open(row.payload_cipher).scheduledAt)+15*60_000).length;
    const confirmed=(await c.query(`select r.currency,sum(r.amount)::text amount
      from ab.finance_receipts r join lateral(
        select f.created_at from ab.finance_kpi_facts f where f.company_id=r.company_id and f.employee_id=$1
         and f.kind='collection_confirmed' and f.source_key in ('receipt:'||r.id::text,'receipt-cleared:'||r.id::text)
        order by f.created_at limit 1
      ) f on true where r.company_id=any($2::uuid[]) and r.payment_state='Cleared' and r.kind<>'credit'
      and f.created_at>=($3::date::timestamp at time zone 'Asia/Dubai')
      and f.created_at<(($4::date+1)::timestamp at time zone 'Asia/Dubai')
      group by r.currency order by r.currency`,[m.actor.id,scope,from,to])).rows;
    return {from,to,customers:new Set(calls.map((row:any)=>row.customer_id)).size,scheduled:scheduled.length,onTime,
        collected:confirmed.map((row:any)=>({currency:row.currency,amount:L.money(L.units(row.amount))}))};
}
