import {jobPermissionStore} from './job-permissions.js';
import {requireOk} from './core.js';
import {financeRight} from './finance.js';
import {scope,task} from './personnel-domain.js';
import {today} from './vehicle-domain.js';

export const assignedFollowup='ledger_assigned_followup';
export const receiptPermission='ledger_collect';

export async function collectorEligibility(c:any,user:any,companyIds:string[]){
    const employee=(await c.query("select * from ab.hr_employees where user_id=$1 and state in ('Active','Notice') and hired_on<=$2",[user.id,today()])).rows[0];
    const companies=employee?await scope(c,employee):[];
    return companyIds.map(companyId=>({companyId,reason:user.status!=='Active'?'collectorAccountInactive':
        !employee?'collectorEmployeeInactive':!companies.includes(companyId)?'collectorOutsideWorkScope':null}));
}

export async function assignedCollectorCompanies(c:any,m:any,companies:string[],plannedDelegation?:string[]){
    const allowed=companies.filter(co=>financeRight(m,assignedFollowup,co)&&m.state.companies.some((company:any)=>company.id===co&&company.status==='Active'));
    if(!allowed.length)return [];
    const delegated=plannedDelegation??((await jobPermissionStore(c)).employees[m.actor.id]?.companyIds||[]);
    return (await collectorEligibility(c,m.actor,allowed)).filter(row=>!row.reason||
        row.reason==='collectorOutsideWorkScope'&&(delegated.includes(row.companyId)||m.actor.companyIds?.includes(row.companyId))).map(row=>row.companyId);
}

export async function collectionTaskGrant(c:any,m:any,id:string){
    const t=await task(c,m,id);
    requireOk(['collection_account','collection_invoice'].includes(t.source_type),403,'denied');
    const assigned=t.user_id===m.actor.id&&(await assignedCollectorCompanies(c,m,[t.company_id])).includes(t.company_id);
    return {task:t,assigned};
}

// Team access is an explicit collection action, scoped to a currently authorized company.
export async function collectionTeamTask(c:any,m:any,id:string){
    const row=(await c.query(`select t.*,e.user_id from ab.tasks t join ab.hr_employees e on e.id=t.employee_id
      where t.id=$1 and t.source_type='collection_account'`,[id])).rows[0];
    requireOk(row&&(await assignedCollectorCompanies(c,m,[row.company_id])).includes(row.company_id),403,'denied');
    return row;
}
