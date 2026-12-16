import {assignedCollectorCompanies} from './collector-access.js';
import {customerCan} from './customers.js';
import {financeRight} from './finance.js';
import {receivables} from './receivables.js';
import {L} from './ledger-domain.js';
import {scope,hrRight,makeTask,taskEvent,taskRight} from './personnel-domain.js';
import {requireOk} from './core.js';
import {today} from './vehicle-domain.js';

export const canTrackCollections=(m:any,co:string)=>customerCan(m,'followup',co)&&financeRight(m,'ledger_view',co);
export const canAssignCollections=(m:any,co:string)=>canTrackCollections(m,co)&&(taskRight(m,'assign',co)||hrRight(m,'task_manage',co));
export const collectionKey=(companyId:string,customerId:string,currency:string)=>[companyId,customerId,currency].join(':');

export const collectionAccountsReady=async(c:any):Promise<boolean>=>
    (await c.query("select to_regprocedure('ab.collection_account_followups_ready()') is not null as ready")).rows[0].ready;

export async function dueCollectionAccounts(c:any,m:any,cipher:any,companies:string[],asOf=today(),customerId?:string,assignedAccounts:{companyId:string;customerId:string;currency:string}[]=[]){
    if(!companies.length||!await collectionAccountsReady(c))return [];
    const source=await receivables(c,m,cipher,{companies:companies.join(','),level:'invoice',asOf,customerId},assignedAccounts);
    const grouped=new Map<string,any>(),seen=new Set<string>();
    for(const row of source.rows){
        if(row.cancelled||row.dueOn>asOf||L.units(row.outstanding)<=0n)continue;
        if(seen.has(row.id))continue;
        seen.add(row.id);
        const key=collectionKey(row.companyId,row.customerId,row.currency);
        if(!grouped.has(key))grouped.set(key,{key,companyId:row.companyId,customerId:row.customerId,
            customerName:row.customerName,customerNumber:row.customerNumber,currency:row.currency,dueOn:row.dueOn,
            total:0n,vehicles:new Map(),invoices:[]});
        const account=grouped.get(key);
        account.dueOn=row.dueOn<account.dueOn?row.dueOn:account.dueOn;
        account.total+=L.units(row.outstanding);
        account.invoices.push(row);
        const vehicle=account.vehicles.get(row.vehicleId)||{id:row.vehicleId,number:row.vehicleNumber,plate:row.plate,total:0n};
        vehicle.total+=L.units(row.outstanding);
        account.vehicles.set(row.vehicleId,vehicle);
    }
    return [...grouped.values()].map(({total,vehicles,...account})=>({...account,outstanding:L.money(total),
        vehicleCount:[...vehicles.values()].filter(v=>v.id).length,
        vehicles:[...vehicles.values()].map(({total,...v})=>({...v,outstanding:L.money(total)}))}));
}

export async function accountTasks(c:any,cipher:any,companies:string[]){
    const {rows}=await c.query(`select t.*,e.user_id,e.manager_id,e.state employee_state,e.payload_cipher employee_payload_cipher,cu.file_number customer_file,cu.company_id customer_company_id,u.status user_status from ab.tasks t
        join ab.hr_employees e on e.id=t.employee_id join ab.customers cu on cu.id=t.source_id left join ab.users u on u.id=e.user_id
        where t.source_type='collection_account' and t.company_id=any($1::uuid[]) order by t.task_number desc`,[companies]);
    return rows.map((row:any)=>({...row,details:cipher.open(row.payload_cipher)}));
}

export async function eligibleCollector(c:any,m:any,user:any,companyId:string,customerCompany:string){
    if(user?.status!=='Active')return false;
    const actorModel={...m,actor:user};
    return canTrackCollections(actorModel,companyId)&&customerCan(actorModel,'view',customerCompany)||
        (await assignedCollectorCompanies(c,actorModel,[companyId])).includes(companyId);
}

export async function ensureAccountTask(c:any,m:any,s:any,cipher:any,account:any,employeeId:string){
    const employee=(await c.query('select * from ab.hr_employees where id=$1',[employeeId])).rows[0];
    requireOk(employee&&!['Ended','Inactive'].includes(employee.state),422,'invalidAssignment');
    const assignee=m.state.users.find((user:any)=>user.id===employee.user_id);
    requireOk(await eligibleCollector(c,m,assignee,account.companyId,(await c.query('select company_id from ab.customers where id=$1',[account.customerId])).rows[0]?.company_id),422,'invalidAssignment');
    const delegated=(await assignedCollectorCompanies(c,{...m,actor:assignee},[account.companyId])).includes(account.companyId);
    requireOk(delegated||(await scope(c,employee)).includes(account.companyId),422,'invalidAssignment');
    await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':collection-account:'+account.key]);
    const prior=(await accountTasks(c,cipher,[account.companyId])).filter((row:any)=>row.details.accountKey===account.key);
    const open=prior.find((row:any)=>!['Completed','Closed'].includes(row.state));
    if(open){
        if(open.employee_id!==employeeId){
            await c.query('update ab.tasks set employee_id=$2,revision=revision+1,payload_cipher=$3 where id=$1',
                [open.id,employeeId,cipher.seal({...open.details,transferRequest:null,dispatchIdle:false})]);
            await taskEvent(c,cipher,s,open.id,'collection_reassigned',{from:open.employee_id,to:employeeId});
        }
        return {id:open.id,created:false};
    }
    return makeTask(c,cipher,s,{companyId:account.companyId,employeeId,sourceType:'collection_account',
        sourceId:account.customerId,sourceKey:'collection:account:'+account.key+':'+(prior[0]?.id||'first'),dueOn:account.dueOn,
        title:'متابعة تحصيل / Collection follow-up',expectedResult:'Follow up until the due balance is settled',
        details:{accountKey:account.key,currency:account.currency,firstDueOn:account.dueOn}},delegated?employee:undefined);
}

export async function closeCollectionTask(c:any,id:string){
    await c.query("update ab.tasks set state='Closed',completed_at=now(),revision=revision+1 where id=$1 and state not in ('Closed','Completed')",[id]);
}

export async function syncCollectionAccounts(c:any,m:any,s:any,cipher:any,companyId:string,asOf=today()){
    if(!canAssignCollections(m,companyId)||!await collectionAccountsReady(c))return;
    const accounts=await dueCollectionAccounts(c,m,cipher,[companyId],asOf),byKey=new Map(accounts.map(a=>[a.key,a]));
    const tasks=await accountTasks(c,cipher,[companyId]);
    for(const row of tasks.filter((r:any)=>!['Completed','Closed'].includes(r.state))){
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':collection-account:'+row.details.accountKey]);
        if(!byKey.has(row.details.accountKey)&&customerCan(m,"view",row.customer_company_id))await closeCollectionTask(c,row.id);
    }
    const legacy=(await c.query(`select source_id,employee_id from ab.tasks where company_id=$1 and source_type='collection_invoice'
        and state not in ('Completed','Closed')`,[companyId])).rows;
    const assignees=new Map(legacy.map((r:any)=>[r.source_id,r.employee_id]));
    for(const account of accounts){
        if(tasks.some((r:any)=>r.details.accountKey===account.key&&!['Completed','Closed'].includes(r.state)))continue;
        const eligible=[...new Set(account.invoices.map((r:any)=>assignees.get(r.id)).filter(Boolean))];
        const key=eligible.length===1?eligible[0]:null;
        if(!key)continue;
        const employee=(await c.query("select user_id,state from ab.hr_employees where id=$1",[key])).rows[0];
        const actor=m.state.users.find((u:any)=>u.id===employee?.user_id);
        const customer=(await c.query('select company_id from ab.customers where id=$1',[account.customerId])).rows[0];
        if(employee&&employee.state!=='Inactive'&&employee.state!=='Ended'&&await eligibleCollector(c,m,actor,companyId,customer?.company_id)){
            const record=(await c.query('select * from ab.hr_employees where id=$1',[key])).rows[0];
            if((await scope(c,record,asOf)).includes(companyId)||(await assignedCollectorCompanies(c,{...m,actor},[companyId])).includes(companyId))await ensureAccountTask(c,m,s,cipher,account,key as string);
        }
    }
}
