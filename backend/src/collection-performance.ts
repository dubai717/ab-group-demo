import {accountTasks,canAssignCollections,collectionAccountsReady,dueCollectionAccounts} from './collection-accounts.js';
import {assignedCollectorCompanies} from './collector-access.js';
import {L} from './ledger-domain.js';
import {settings} from './personnel-domain.js';
import {today} from './vehicle-domain.js';

const graceMs=15*60_000;
const workdayEnd='17:00:00';
type PerformanceFilter={includePerformance?:'true';view?:'own'|'others'|'all';companyId?:string;employeeId?:string;departmentId?:string;from?:string;to?:string};
type Employee={id:string;user_id:string|null;department_id:string|null;payload_cipher:string};
type Attempt={id:string;task_id:string;company_id:string;customer_id:string;created_by:string;created_at:Date;next_at:Date|null;payload_cipher:string};
type Task={id:string;employee_id:string;completed_at:Date|null;state:string};
type AccountTask={id:string;company_id:string;source_id:string;original_employee_id:string;created_at:Date;completed_at:Date|null;
    details:{accountKey:string;firstDueOn?:string}};
type AssignmentChange={task_id:string;created_at:Date;payload_cipher:string};

function byTask<Row extends {task_id:string}>(rows:Row[]){
    const groups=new Map<string,Row[]>();
    for(const row of rows){
        const group=groups.get(row.task_id);
        if(group)group.push(row);
        else groups.set(row.task_id,[row]);
    }
    return groups;
}

function performanceRow(){
    return {customers:new Set<string>(),received:new Set<string>(),attempts:0,answered:0,scheduled:0,onTime:0,missed:0,collected:[] as {currency:string;amount:string}[]};
}

export async function collectionPerformance(c:any,m:any,cipher:any,filter:PerformanceFilter,employees:Employee[]){
    const empty={own:null,team:null};
    if(!await collectionAccountsReady(c))return empty;
    const companyIds=m.state.companies.filter((company:any)=>!filter.companyId||company.id===filter.companyId)
        .map((company:any):string=>company.id);
    const managed=new Set<string>(companyIds.filter((id:string)=>canAssignCollections(m,id)));
    const showOwn=filter.view!=='others'&&(!filter.employeeId||
        employees.some(employee=>employee.id===filter.employeeId&&employee.user_id===m.actor.id));
    const own=new Set(showOwn?await assignedCollectorCompanies(c,m,companyIds):[]);
    const companies=[...new Set([...managed,...own])];
    if(!companies.length)return empty;

    const date=today(),from=filter.from||date.slice(0,8)+'01',to=filter.to||date,now=Date.now();
    const range=[companies,from,to];
    const byEmployee=new Map(employees.map(employee=>[employee.id,employee]));
    const byUser=new Map(employees.filter(employee=>employee.user_id).map(employee=>[employee.user_id!,employee]));
    const team=new Map<string,ReturnType<typeof performanceRow>>(),personal=performanceRow();
    function destination(userId:string,companyId:string){
        const targets=[];
        if(userId===m.actor.id&&own.has(companyId))targets.push(personal);
        const employee=byUser.get(userId);
        if(managed.has(companyId)&&employee&&(!filter.employeeId||filter.employeeId===employee.id)&&
            (!filter.departmentId||filter.departmentId===employee.department_id||
                cipher.open(employee.payload_cipher).additionalDepartmentIds?.includes(filter.departmentId))){
            if(!team.has(userId))team.set(userId,performanceRow());
            targets.push(team.get(userId)!);
        }
        return targets;
    }

    for(const user of m.state.users){
        if(!byUser.has(user.id)||user.status!=='Active'||user.roleId==='owner')continue;
        const scope=(user.companyIds||[]).filter((id:string)=>managed.has(id));
        if(!scope.length)continue;
        const eligible=await assignedCollectorCompanies(c,{...m,actor:user},scope);
        for(const id of eligible)destination(user.id,id);
    }

    const {rows:attempts}:{rows:Attempt[]}=await c.query(`select id,task_id,company_id,customer_id,created_by,created_at,next_at,payload_cipher
      from ab.collection_attempts where company_id=any($1::uuid[]) and (
        created_at>=($2::date::timestamp at time zone 'Asia/Dubai') and created_at<(($3::date+1)::timestamp at time zone 'Asia/Dubai')
        or next_at>=($2::date::timestamp at time zone 'Asia/Dubai') and next_at<(($3::date+1)::timestamp at time zone 'Asia/Dubai'))
      order by created_at,id`,range);
    const localDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'});
    const inPeriod=(at:Date)=>{
        const day=localDay.format(at);
        return day>=from&&day<=to;
    };
    const appointments:{attempt:Attempt;targetId:string;due:Date}[]=[];
    for(const attempt of attempts){
        const detail=cipher.open(attempt.payload_cipher);
        if(inPeriod(attempt.created_at)&&detail.actionKind!=='payment'&&!detail.appointmentMissed)
            for(const row of destination(attempt.created_by,attempt.company_id)){
                row.attempts++;
                if(detail.outcomeSnapshot?.id==='answered')row.answered++;
                row.customers.add(attempt.customer_id);
            }
        if(attempt.next_at&&attempt.next_at.getTime()<=now&&inPeriod(attempt.next_at))
            appointments.push({attempt,targetId:detail.nextTaskId||attempt.task_id,due:attempt.next_at});
    }

    if(appointments.length){
        const taskIds=[...new Set(appointments.map(item=>item.targetId))];
        const {rows:tasks}:{rows:Task[]}=await c.query(
            'select id,employee_id,state,completed_at from ab.tasks where id=any($1::uuid[]) and company_id=any($2::uuid[])',
            [taskIds,companies]);
        const {rows:actions}:{rows:Attempt[]}=await c.query(`select id,task_id,created_at,payload_cipher from ab.collection_attempts
            where task_id=any($1::uuid[]) and company_id=any($2::uuid[]) order by created_at,id`,[taskIds,companies]);
        const {rows:reassignments}:{rows:AssignmentChange[]}=await c.query(`select task_id,created_at,payload_cipher
            from ab.hr_task_events where task_id=any($1::uuid[]) and kind in ('collection_reassigned','reassign','delegated')
            order by created_at desc,id desc`,[taskIds]);
        const tasksById=new Map(tasks.map(task=>[task.id,task]));
        const actionsByTask=byTask(actions),changesByTask=byTask(reassignments);
        for(const {attempt,targetId,due} of appointments){
            const task=tasksById.get(targetId);
            if(!task)continue;
            const deadline=due.getTime()+graceMs;
            const recorded=actionsByTask.get(targetId)||[];
            const candidates=targetId===attempt.task_id?recorded.slice(recorded.findIndex(action=>action.id===attempt.id)+1):recorded;
            const next=candidates.find(action=>{
                const detail=cipher.open(action.payload_cipher);
                return !detail.supplemental||action.created_at.getTime()>=due.getTime();
            });
            const result=next&&cipher.open(next.payload_cipher);
            const onTime=next&&!result.appointmentMissed&&result.actionKind!=='payment'&&next.created_at.getTime()<=deadline;
            // Reassignment transfers a pending deadline; a completed/missed
            // appointment stays with the employee responsible at that point.
            const attributedAt=Math.min(due.getTime(),next?.created_at.getTime()??now);
            let employeeId=task.employee_id;
            for(const change of changesByTask.get(targetId)||[]){
                if(change.created_at.getTime()<=attributedAt)break;
                const detail=cipher.open(change.payload_cipher);
                employeeId=detail.from||detail.before?.employeeId||employeeId;
            }
            if(!next&&task.state==='Closed'&&task.completed_at&&task.completed_at.getTime()<=deadline)continue;
            const userId=byEmployee.get(employeeId)?.user_id||attempt.created_by;
            for(const row of destination(userId,attempt.company_id)){
                row.scheduled++;
                if(onTime)row.onTime++;
                else if(now>deadline||result?.appointmentMissed)row.missed++;
            }
        }
    }

    const tasks:AccountTask[]=filter.includePerformance?await accountTasks(c,cipher,companies):[];
    for(const task of tasks)if(inPeriod(task.created_at)){
        const userId=byEmployee.get(task.original_employee_id)?.user_id;
        if(userId)for(const row of destination(userId,task.company_id))row.received.add(task.company_id+':'+task.source_id);
    }
    if(tasks.length){
        const ids=new Map(tasks.map(task=>[task.id,task]));
        const {rows:transfers}=await c.query(`select task_id,payload_cipher from ab.hr_task_events
          where task_id=any($1::uuid[]) and kind='collection_reassigned' and created_at>=($2::date::timestamp at time zone 'Asia/Dubai')
            and created_at<(($3::date+1)::timestamp at time zone 'Asia/Dubai')`,[[...ids.keys()],from,to]);
        for(const event of transfers){
            const task=ids.get(event.task_id),detail=cipher.open(event.payload_cipher);
            const userId=detail.transferId&&byEmployee.get(detail.to)?.user_id;
            if(task&&userId)for(const row of destination(userId,task.company_id))row.received.add(task.company_id+':'+task.source_id);
        }
    }

    const companyRows=new Map([...managed].filter(()=>filter.includePerformance&&!filter.departmentId&&!filter.employeeId)
        .map(id=>[id,{companyId:id,unstarted:0,lateUnstarted:0,startedOnTime:0,eligible:0,collected:[] as {currency:string;amount:string}[]}]));
    if(companyRows.size){
        const dueAccounts=await dueCollectionAccounts(c,m,cipher,[...companyRows.keys()],date<to?date:to);
        const activeCustomers=new Set((await c.query("select id from ab.customers where id=any($1::uuid[]) and status='Active'",
            [[...new Set(dueAccounts.map(account=>account.customerId))]])).rows.map((row:{id:string})=>row.id));
        for(const [companyId,summary] of companyRows){
            const calendar=await settings(c,cipher,companyId);
            const deadline=(dueOn:string)=>{
                const day=new Date(dueOn+'T00:00:00Z');
                for(let i=0;i<366;i++){
                    const iso=day.toISOString().slice(0,10);
                    if(calendar.workdays?.includes(day.getUTCDay())&&!calendar.holidays?.includes(iso))
                        return Date.parse(iso+'T'+workdayEnd+'+04:00');
                    day.setUTCDate(day.getUTCDate()+1);
                }
                return Date.parse(dueOn+'T'+workdayEnd+'+04:00');
            };
            const end=Math.min(now,Date.parse(to+'T23:59:59.999+04:00'));
            const cohort=new Map<string,{dueOn:string;startedAt?:Date}>();
            for(const account of dueAccounts.filter(row=>row.companyId===companyId&&activeCustomers.has(row.customerId))){
                const task=tasks.find(row=>row.details.accountKey===account.key&&row.created_at.getTime()<=end&&
                    (!row.completed_at||row.completed_at.getTime()>end));
                const prior=cohort.get(account.customerId);
                const dueOn=task?.details.firstDueOn||account.dueOn;
                const start=task?.created_at;
                cohort.set(account.customerId,{
                    dueOn:prior&&prior.dueOn<dueOn?prior.dueOn:dueOn,
                    startedAt:prior?.startedAt&&(!start||prior.startedAt<start)?prior.startedAt:start
                });
            }
            for(const task of tasks.filter(row=>row.company_id===companyId&&row.details.firstDueOn&&inPeriod(row.created_at))){
                if(!cohort.has(task.source_id)&&task.created_at.getTime()<=end)
                    cohort.set(task.source_id,{dueOn:task.details.firstDueOn!,startedAt:task.created_at});
            }
            for(const {dueOn,startedAt} of cohort.values()){
                if(startedAt&&!inPeriod(startedAt))continue;
                const cutoff=deadline(dueOn);
                if(!startedAt){summary.unstarted++;if(end>cutoff)summary.lateUnstarted++;}
                if(startedAt||end>cutoff){
                    summary.eligible++;
                    if(startedAt&&startedAt.getTime()<=cutoff)summary.startedOnTime++;
                }
            }
        }
    }

    const {rows:receipts}=await c.query(`select r.company_id,f.employee_id,r.currency,r.amount::text,r.payload_cipher
      from ab.finance_receipts r join lateral(
        select f.employee_id,f.created_at from ab.finance_kpi_facts f where f.company_id=r.company_id
         and f.kind='collection_confirmed' and f.source_key in ('receipt:'||r.id::text,'receipt-cleared:'||r.id::text)
        order by f.created_at,f.id limit 1
      ) f on true where r.company_id=any($1::uuid[]) and r.payment_state='Cleared' and r.kind<>'credit'
      and f.created_at>=($2::date::timestamp at time zone 'Asia/Dubai')
      and f.created_at<(($3::date+1)::timestamp at time zone 'Asia/Dubai') order by r.currency`,range);
    for(const receipt of receipts){
        const payload=cipher.open(receipt.payload_cipher)||{};
        const userId=Object.hasOwn(payload,'collectionAttribution')?payload.collectionAttribution?.userId:receipt.employee_id;
        const summary=companyRows.get(receipt.company_id);
        const destinations=userId?destination(userId,receipt.company_id):[];
        for(const row of summary?[...destinations,summary]:destinations){
            const total=row.collected.find(amount=>amount.currency===receipt.currency);
            if(total)total.amount=L.money(L.units(total.amount)+L.units(receipt.amount));
            else row.collected.push({currency:receipt.currency,amount:L.money(L.units(receipt.amount))});
        }
    }
    const summarize=(row:ReturnType<typeof performanceRow>)=>({...row,customers:row.customers.size,received:row.received.size});
    return {own:own.size?{from,to,...summarize(personal)}:null,team:managed.size?{from,to,companies:[...companyRows.values()],workdayEnd,rows:[...team].map(([id,row])=>{
        const profile=cipher.open(byUser.get(id)!.payload_cipher);
        return {employeeId:byUser.get(id)!.id,nameAr:profile.nameAr,nameEn:profile.nameEn,...summarize(row)};
    })}:null};
}
