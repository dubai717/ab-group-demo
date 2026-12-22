import {vehicleRight} from './vehicle-domain.js';
import {myDepositCases} from './deposit-control.js';
import {employeeQueue} from './vehicle-task-stages.js';
import {collectionDispatchQueue} from './collection-dispatch.js';
import {collectionPerformance} from './collection-performance.js';
import {assignedCollectorCompanies} from './collector-access.js';
import {accountTasks,canAssignCollections,canTrackCollections,collectionAccountsReady,dueCollectionAccounts} from './collection-accounts.js';
import {requestDraftRows}from'./request-drafts.js';
import {vehicleWorkMetadata}from'./vehicle-work-metadata.js';
import {customerCan} from './customers.js';import {financeRight} from './finance.js';
import {z} from 'zod';
import {requireOk} from './core.js';
import {hrRight,taskRight} from './personnel-domain.js';
import {today} from './vehicle-domain.js';
import {approvalRows} from './approval-center.js';
// An adapter over existing tasks/approvals, never a new task or decision workflow.
export function registerMyWork(app:any,call:any,cipher:any){app.get('/api/my-work',call(async(c:any,m:any,_s:any,req:any)=>{
 const q=z.object({includePerformance:z.enum(['true']).optional(),view:z.enum(['own','others','all']).default('own'),type:z.string().max(80).optional(),from:z.iso.date().optional(),to:z.iso.date().optional(),companyId:z.uuid().optional(),employeeId:z.uuid().optional(),departmentId:z.uuid().optional(),state:z.string().max(40).optional(),priority:z.enum(['normal','high']).optional(),dueOn:z.iso.date().optional(),bucket:z.enum(['all','decisions','today','overdue','collections','delegated','completed','completedCollections']).optional()}).strict().parse(req.query),ready=!!(await c.query("select to_regclass('ab.tasks') ok")).rows[0].ok;
 const canManage=(co:string)=>hrRight(m,'task_manage',co)||taskRight(m,'assign',co),date=today(),employees=ready?(await c.query('select id,user_id,manager_id,company_id,department_id,payload_cipher from ab.hr_employees')).rows:[],own=employees.filter((e:any)=>e.user_id===m.actor.id).map((e:any)=>e.id);
 if(q.employeeId){const e=employees.find((e:any)=>e.id===q.employeeId);requireOk(e&&(e.user_id===m.actor.id||e.manager_id===m.actor.id||canManage(e.company_id)),403,'denied');}
 if(q.view!=='own')requireOk(employees.some((e:any)=>e.manager_id===m.actor.id)||m.state.companies.some((co:any)=>canManage(co.id)),403,'denied');const managedCompanies=m.state.companies.filter((co:any)=>canManage(co.id)).map((co:any)=>co.id);const all:any[]|null=ready?(await employeeQueue(c,(await c.query('select t.*,t.due_on::text due_date,count(*) over() source_count,e.user_id,e.manager_id,e.department_id from ab.tasks t join ab.hr_employees e on e.id=t.employee_id where t.source_type<>\'collection_account\' and (t.source_type<>\'collection_invoice\' or t.state in (\'Closed\',\'Completed\') or exists(select 1 from ab.vehicle_invoices i where i.id=t.source_id and i.due_on<=(now() at time zone \'Asia/Dubai\')::date)) and (e.user_id=$1 or e.manager_id=$1 or t.company_id=any($2::uuid[]))and($3::uuid is null or t.company_id=$3)order by due_on,task_number limit 10001',[m.actor.id,managedCompanies,q.companyId||null])).rows)).filter((r:any)=>(requireOk(Number(r.source_count)<=10000,422,'registerTooLarge'),(r.user_id===m.actor.id||r.manager_id===m.actor.id||canManage(r.company_id)))&&(!q.companyId||r.company_id===q.companyId)&&(!q.departmentId||r.department_id===q.departmentId||(cipher.open(employees.find((e:any)=>e.id===r.employee_id)?.payload_cipher).additionalDepartmentIds||[]).includes(q.departmentId))&&(!q.employeeId||r.employee_id===q.employeeId)&&(!q.state||r.state===q.state)&&(!q.priority||r.priority===q.priority)&&(!q.dueOn||r.due_date===q.dueOn)&&(!q.type||r.source_type===q.type)&&(!q.from||r.due_date>=q.from)&&(!q.to||r.due_date<=q.to)).map((r:any)=>({id:r.id,companyId:r.company_id,employeeId:r.employee_id,originalEmployeeId:r.original_employee_id,departmentId:r.department_id,number:String(r.task_number),title:cipher.open(r.payload_cipher).title,dueAt:cipher.open(r.payload_cipher).dueAt||null,lastOutcome:cipher.open(r.payload_cipher).lastOutcome||null,createdAt:r.created_at,completedAt:r.completed_at,state:r.state,priority:r.priority,dueOn:r.due_date,sourceType:r.source_type,sourceId:r.source_id,revision:r.revision,own:own.includes(r.employee_id),delegated:r.original_employee_id!==r.employee_id})):null;
 requireOk(!all||all.length<=10000,422,'registerTooLarge');const scoped=(all||[]).filter((r:any)=>q.view==='others'?!r.own:q.employeeId||q.view==='all'||r.own),myAll=scoped,now=Date.now(),future=(r:any)=>r.dueAt?new Date(r.dueAt).getTime()>now:r.dueOn>date,open=scoped.filter((r:any)=>!['Completed','Closed'].includes(r.state)),myOpen=open.filter((r:any)=>!future(r)),isCollection=(r:any)=>['collection_invoice','collection_account'].includes(r.sourceType);
 const actorEmployee=employees.find((e:any)=>e.user_id===m.actor.id),actorDepartmentMatches=!q.departmentId||actorEmployee&&(actorEmployee.department_id===q.departmentId||(cipher.open(actorEmployee.payload_cipher).additionalDepartmentIds||[]).includes(q.departmentId));const approvals=(await approvalRows(c,m,{...(q.companyId?{companyId:q.companyId}:{} )},cipher)).rows;let decisions=approvals.filter((r:any)=>r.pending&&r.decision&&(!q.state||r.state===q.state)&&(!q.dueOn||q.dueOn===date)&&(!q.from||date>=q.from)&&(!q.to||date<=q.to));decisions=decisions.filter((r:any)=>!(['vehicle_funds','vehicle_delivery'].includes(r.type)&&(all||[]).some((t:any)=>t.sourceType===(r.type==='vehicle_funds'?'vehicle_receipt':'vehicle_disbursement')&&t.sourceId===r.sourceId&&!['Completed','Closed'].includes(t.state))));const doneApprovals=approvals.flatMap((r:any)=>(r.completedEvents||[]).map((e:any)=>({...r,...e}))).filter((r:any)=>r.completedBy===m.actor.id&&r.completedAt&&(!q.employeeId||q.employeeId===actorEmployee?.id)&&actorDepartmentMatches&&q.view!=='others'&&(!q.type||q.type==='approval')&&(!q.state||q.state==='Completed')&&(!q.dueOn||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(r.completedAt))===q.dueOn)&&(!q.from||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(r.completedAt))>=q.from)&&(!q.to||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(r.completedAt))<=q.to)).map((r:any)=>({...r,id:r.completedKey,kind:'approval',state:'Completed',taskCompletionOnly:true,dueOn:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(r.completedAt)),completedAt:r.completedAt,employeeId:actorEmployee?.id||null,departmentId:actorEmployee?.department_id||null,own:true}));
 const vehicleRows=[...(all||[]).filter((r:any)=>r.sourceType?.startsWith('vehicle_')),...approvals.filter((r:any)=>r.sourcePage==='vehicles'),...doneApprovals.filter((r:any)=>r.sourcePage==='vehicles')],metadata=await vehicleWorkMetadata(c,cipher,vehicleRows.map((r:any)=>r.sourceId));for(const row of vehicleRows){const details=metadata.get(row.sourceId);if(details){
  const {requestAmount,requestCurrency,...standard}=details;
  Object.assign(row,standard);
  if(vehicleRight(m,'view',row.companyId))Object.assign(row,{requestAmount,requestCurrency});
 }row.assigneeName=row.employeeId?cipher.open(employees.find((e:any)=>e.id===row.employeeId)?.payload_cipher).nameAr||'':m.actor.fullName||m.actor.username;}for(const row of decisions){const details=metadata.get(row.sourceId);if(details){
  const {requestAmount,requestCurrency,...standard}=details;
  Object.assign(row,standard);
  if(vehicleRight(m,'view',row.companyId))Object.assign(row,{requestAmount,requestCurrency});
 }}
 // Owner delivery is operational work, not another approval decision. Project it
 // from the same source record even when the owner has no employee profile.
 for(const r of approvals.filter((r:any)=>['vehicle_delivery','vehicle_stage_assignment'].includes(r.type))){
  const sourceType=r.type==='vehicle_stage_assignment'?'vehicle_registration_assignment':'vehicle_disbursement';
  if(q.view==='others'||!actorDepartmentMatches||q.employeeId&&q.employeeId!==actorEmployee?.id||q.type&&q.type!==sourceType||q.state&&q.state!==r.state||r.completedBy&&r.completedBy!==m.actor.id||q.priority&&q.priority!=='normal')continue;
  const dueOn=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(r.createdAt));
  if(q.dueOn&&q.dueOn!==dueOn||q.from&&dueOn<q.from||q.to&&dueOn>q.to||(all||[]).some((t:any)=>t.sourceType===sourceType&&t.sourceId===r.sourceId))continue;
  const row={...r,kind:'operational',sourceType,title:r.label,number:r.requestNumber||'',dueOn,priority:'normal',own:true,employeeId:actorEmployee?.id||null,departmentId:actorEmployee?.department_id||null};myAll.push(row);if(!['Completed','Closed'].includes(row.state)&&!future(row))myOpen.push(row);
 }
 if(q.view!=='others'&&actorDepartmentMatches&&(!q.employeeId||q.employeeId===actorEmployee?.id)&&(!q.type||q.type==='service_request_draft'))for(const d of(await requestDraftRows(c,m,cipher)).filter((r:any)=>r.state==='Draft'&&(!q.companyId||r.companyId===q.companyId))){if(q.priority&&q.priority!=='normal'||q.state&&q.state!=='Open'||q.dueOn&&q.dueOn!==date||q.from&&date<q.from||q.to&&date>q.to)continue;const row={id:d.id,sourceId:d.id,customerId:d.customerId,companyId:d.companyId,kind:'draft',sourceType:'service_request_draft',requestType:d.type,requestSubtype:d.type==='vehicle'?d.fields.financeType:d.type==='residence'?'residence:'+d.fields.transactionType:undefined,title:'مسودة طلب / Request draft — '+(d.fields.subject||d.fields.vehicleType||d.type),number:'—',state:'Open',priority:'normal',dueOn:date,createdAt:d.createdAt,own:true,employeeId:actorEmployee?.id||null,departmentId:actorEmployee?.department_id||null};myAll.push(row);myOpen.push(row);}
 // Service execution and correction are projections of the same immutable request, not duplicate approval tasks.
 if(q.view!=='others'&&actorDepartmentMatches&&(!q.employeeId||q.employeeId===actorEmployee?.id)&&(!q.type||q.type==='customer_service_request')){
 const events=(await c.query("select * from ab.customer_events where kind in('service_request_created','service_request_action') order by created_at,id limit 20001")).rows;requireOk(events.length<=20000,422,'registerTooLarge');const changes=events.filter((e:any)=>e.kind==='service_request_action').map((e:any)=>({...e,...cipher.open(e.payload_cipher).after}));
 for(const source of events.filter((e:any)=>e.kind==='service_request_created'&&e.actor_id===m.actor.id&&customerCan(m,'view',e.company_id)&&customerCan(m,'edit',e.company_id)&&(!q.companyId||e.company_id===q.companyId))){const d=cipher.open(source.payload_cipher).after;const history=changes.filter((e:any)=>e.requestId===source.id);if(!d.requiresApproval&&!history.some((e:any)=>e.action==='owner_review_required'))continue;const approval=history.filter((e:any)=>e.action==='request_approval').at(-1)?.decision,status=history.filter((e:any)=>e.action==='status').at(-1);if(!(approval==='Returned'&&status?.state==='Waiting'||approval==='Approved'&&['InProgress','Waiting'].includes(status?.state)))continue;if((all||[]).some((r:any)=>r.sourceType==='customer_service_request'&&r.sourceId===source.id&&!['Completed','Closed'].includes(r.state)))continue;const dueOn=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(status.created_at));if(q.state&&q.state!=='Open'||q.priority&&q.priority!=='normal'||q.dueOn&&q.dueOn!==dueOn||q.from&&dueOn<q.from||q.to&&dueOn>q.to)continue;const row={id:'service-work:'+source.id,sourceId:source.id,sourceType:'customer_service_request',requestType:d.type,requestSubtype:d.type==='residence'?'residence:'+d.transactionType:undefined,customerId:source.customer_id,companyId:source.company_id,kind:'operational',state:'Open',own:true,title:(approval==='Returned'?'استكمال النواقص / Complete corrections — ':'تنفيذ الخدمة / Execute service — ')+d.number+' '+d.subject,number:d.number,dueOn,priority:'normal',createdAt:status.created_at,employeeId:actorEmployee?.id||null,departmentId:actorEmployee?.department_id||null};myAll.push(row);myOpen.push(row);}
 }
 for(const row of myAll.filter((r:any)=>r.sourceType==='customer_service_request'&&!r.requestType)){const source=(await c.query("select customer_id,company_id,payload_cipher from ab.customer_events where id=$1 and kind='service_request_created'",[row.sourceId])).rows[0];if(source&&customerCan(m,'view',source.company_id)){const request=cipher.open(source.payload_cipher).after;row.customerId=source.customer_id;row.requestType=request.type;row.requestSubtype=request.type==='residence'?'residence:'+request.transactionType:undefined;}}
 requireOk(myAll.length<=10000,422,'registerTooLarge');decisions=decisions.filter((r:any)=>!r.operational);
 // Approval records lacking direct employee/department attribution are never assigned an invented scope.
 if(!actorDepartmentMatches||q.employeeId&&q.employeeId!==actorEmployee?.id||q.view==='others'||q.type&&q.type!=='approval')decisions=[];
 const sharedCollections:any[]=[];
 const groupedCollectionsReady=ready&&await collectionAccountsReady(c);
 if(groupedCollectionsReady&&(!q.type||['collection_account','collection_invoice'].includes(q.type))){
  const companies=m.state.companies.filter((co:any)=>canTrackCollections(m,co.id)&&(!q.companyId||q.companyId===co.id)).map((co:any)=>co.id);
  const scopedCompanies=await assignedCollectorCompanies(c,m,m.state.companies
   .map((co:any)=>co.id).filter((id:string)=>!q.companyId||q.companyId===id));
  const queue=q.view==='own'&&actorDepartmentMatches&&(!q.employeeId||q.employeeId===actorEmployee?.id)
   ?await collectionDispatchQueue(c,m,cipher,q.companyId):null;
  const queueKeys=new Set(queue?.pending.map(account=>account.key));
  const collectorKeys=new Set(queue?.accounts.map(account=>account.key));
  const tasks=await accountTasks(c,cipher,[...new Set([...companies,...scopedCompanies])]);
  const accounts=new Map((await dueCollectionAccounts(c,m,cipher,companies,date)).map(account=>[account.key,account]));
  for(const account of queue?.accounts||[])accounts.set(account.key,account);
  const active=new Map<string,any>();
  for(const task of tasks){
   if(!active.has(task.details.accountKey)&&!['Completed','Closed'].includes(task.state)&&task.employee_state!=='Inactive'&&
      task.employee_state!=='Ended'&&task.user_status==='Active')active.set(task.details.accountKey,task);
  }
  for(const task of tasks){
   const own=task.user_id===m.actor.id;
   if(!['Completed','Closed'].includes(task.state)||q.priority==='high'||q.state&&q.state!==task.state||
      !own&&(q.view==='own'||!canAssignCollections(m,task.company_id))||own&&q.view==='others'||
      q.employeeId&&q.employeeId!==task.employee_id||q.departmentId&&employees.find((e:any)=>e.id===task.employee_id)?.department_id!==q.departmentId)continue;
   const dueOn=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(task.completed_at||task.due_on));
   if(q.from&&dueOn<q.from||q.to&&dueOn>q.to||q.dueOn&&dueOn!==q.dueOn)continue;
   myAll.push({id:task.id,own,state:task.state,companyId:task.company_id,sourceType:'collection_account',
    customerNumber:String(task.customer_file),employeeId:task.employee_id,completedAt:task.completed_at,
    dueOn,lastOutcome:task.details.lastOutcome,priority:'normal'});
  }
  const related=new Set<string>();
  for(const account of accounts.values()){
   const task=active.get(account.key),manager=canAssignCollections(m,account.companyId),owned=task?.user_id===m.actor.id,claimable=!task&&queueKeys.has(account.key);
   const shared=!!task&&!owned&&collectorKeys.has(account.key);
   if(!owned&&!claimable&&!shared&&(!manager||task&&q.view==='own')||q.view==='others'&&owned||
      q.employeeId&&q.employeeId!==(claimable?actorEmployee?.id:task?.employee_id)||q.departmentId&&!claimable&&employees.find((e:any)=>e.id===task?.employee_id)?.department_id!==q.departmentId)continue;
   const dueOn=task?.details.dueAt?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(task.details.dueAt)):account.dueOn;
   if(q.from&&dueOn<q.from||q.to&&dueOn>q.to||q.dueOn&&dueOn!==q.dueOn||q.priority==='high'||q.state&&q.state!==(task?'Open':'AwaitingAssignment'))continue;
   const {invoices,...details}=account;
   for(const invoice of invoices)related.add(invoice.id);
   const employee=task?cipher.open(task.employee_payload_cipher):null;
   const row={...details,id:task?.id||account.key,sourceType:'collection_account',title:'متابعة تحصيل / Collection follow-up',
    state:task?'Open':'AwaitingAssignment',own:owned,claimable,shared,transferId:shared&&task.details.transferRequest?.to===actorEmployee?.id?task.details.transferRequest.id:null,assignee:employee&&{nameAr:employee.nameAr,nameEn:employee.nameEn},employeeId:task?.employee_id||null,
    createdAt:task?.created_at||null,dueOn,dueAt:task?.details.dueAt,dispatchIdle:task?.details.dispatchIdle,lastOutcome:task?.details.lastOutcome,lastAction:task?(task.details.lastOutcome?'collection_contact':'collection_started'):null,priority:'normal'};
   if(shared||!task){sharedCollections.push(row);continue;}
   myAll.push(row);
   if(!future(row)&&!row.dispatchIdle)myOpen.push(row);
  }
  for(const list of [myAll,myOpen]){
   for(let index=list.length-1;index>=0;index--)if(list[index].sourceType==='collection_invoice'&&related.has(list[index].sourceId))list.splice(index,1);
  }
 }
 if(q.view!=='others'&&actorDepartmentMatches&&(!q.employeeId||q.employeeId===actorEmployee?.id)&&
    (!q.type||q.type==='deposit_control')&&(!q.priority||q.priority==='high')&&(!q.state||q.state==='Open')){
  for(const item of await myDepositCases(c,cipher,m,q.companyId)){
   if(q.from&&item.dueOn<q.from||q.to&&item.dueOn>q.to||q.dueOn&&item.dueOn!==q.dueOn)continue;
   const row={...item,kind:'operational',sourceType:'deposit_control',state:'Open',title:'متابعة الإيداع',priority:'high',own:true};
   myAll.push(row);if(!future(row))myOpen.push(row);
  }
 }
 const general=myAll.filter(r=>!isCollection(r)),generalOpen=myOpen.filter(r=>!isCollection(r));
 const finished=(r:any)=>['Completed','Closed'].includes(r.state);
 const groups:any={
  all:[...decisions.map((r:any)=>({...r,kind:'approval',own:true})),...general,...doneApprovals],
  completedCollections:myAll.filter(r=>isCollection(r)&&finished(r)),decisions,
  today:generalOpen.filter(r=>r.dueOn===date),overdue:generalOpen.filter(r=>r.dueOn<date),
  collections:[...myAll.filter(r=>isCollection(r)&&!finished(r)),...sharedCollections],
  delegated:generalOpen.filter(r=>r.delegated),completed:[...general.filter(finished),...doneApprovals]
 };
 for(const row of groups.collections)row.collectionStage=row.state==='AwaitingAssignment'?'ready':
  row.dueAt&&!future(row)?'due':'active';
 groups.collections.sort((a:any,b:any)=>
  Number(!!b.dueAt&&b.own)-Number(!!a.dueAt&&a.own)||String(a.dueAt||a.dueOn).localeCompare(String(b.dueAt||b.dueOn)));
 const counts:any={decisions:decisions.length,all:groups.all.length};for(const k of ['today','overdue','collections','delegated','completed','completedCollections'])counts[k]=ready?groups[k].length:null;
 const performance=q.bucket==='collections'||q.includePerformance?await collectionPerformance(c,m,cipher,q,employees):null;
 const projectedWork=[...general.filter(r=>r.sourceType!=='deposit_control'),...doneApprovals,...decisions.map((r:any)=>({...r,state:'Open',dueOn:date,createdAt:r.createdAt,employeeId:actorEmployee?.id||null}))];const terminal=(r:any)=>['Completed','Closed'].includes(r.state),dateOf=(v:any)=>v?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(v)):null,stats=(rs:any[])=>{const due=rs.filter(r=>terminal(r)||r.dueOn<=date&&!future(r)),done=due.filter(terminal),remaining=due.filter(r=>!terminal(r));return{total:rs.length,today:rs.filter(r=>r.dueOn===date&&(terminal(r)||!future(r))).length,completed:done.length,remaining:remaining.length,overdue:remaining.filter(r=>r.dueOn<date).length,future:rs.filter(r=>!terminal(r)&&future(r)).length,completionRate:due.length?Math.round(done.length*100/due.length):0,atDayStart:rs.filter(r=>(dateOf(r.createdAt)||'9999')<date&&(!terminal(r)||(dateOf(r.completedAt)||'')>=date)).length,newToday:rs.filter(r=>dateOf(r.createdAt)===date).length,completedToday:rs.filter(r=>terminal(r)&&dateOf(r.completedAt)===date).length};};
 const taskPerformance=q.includePerformance?new Map<string,any[]>():null;
 if(taskPerformance)for(const row of myAll){
  if(!row.employeeId||isCollection(row))continue;
  const rows=taskPerformance.get(row.employeeId)||[];
  rows.push(row);
  taskPerformance.set(row.employeeId,rows);
 }
 const dashboardPerformance=taskPerformance?employees.filter((employee:any)=>{
  if(m.actor.roleId!=='owner'&&employee.user_id!==m.actor.id)return false;
  return taskPerformance.has(employee.id)||(!q.companyId||employee.company_id===q.companyId)&&(!q.departmentId||employee.department_id===q.departmentId);
 }).map((employee:any)=>{
  const profile=cipher.open(employee.payload_cipher),work=taskPerformance.get(employee.id)||[];
  const collection=m.actor.roleId==='owner'?performance?.team?.rows.find(row=>row.employeeId===employee.id):performance?.own;
  return {id:employee.id,nameAr:profile.nameAr,nameEn:profile.nameEn,tasks:stats(work),collection:collection||null};
 }):null;
 return{dashboardPerformance,dueCollectionCount:groups.collections.filter((row:any)=>row.claimable||row.own&&!future(row)&&!row.dispatchIdle).length,collectorPerformance:performance?.own||null,collectionTeamPerformance:performance?.team||null,summary:stats(projectedWork),employeePerformance:employees.filter((e:any)=>projectedWork.some((r:any)=>r.employeeId===e.id)).map((e:any)=>({id:e.id,name:cipher.open(e.payload_cipher).nameAr||cipher.open(e.payload_cipher).nameEn,...stats(projectedWork.filter((r:any)=>r.employeeId===e.id))})),canInspectOthers:employees.some((e:any)=>e.manager_id===m.actor.id)||m.state.companies.some((co:any)=>canManage(co.id)),view:q.view,asOf:new Date().toISOString(),today:date,counts,rows:q.bucket?groups[q.bucket]:[],tasksReady:ready,branchFieldAvailable:false,filters:{collectionCompanies:m.state.companies.filter((c:any)=>customerCan(m,'followup',c.id)&&financeRight(m,'ledger_view',c.id)).map((c:any)=>({id:c.id,name:c.arabicName||c.englishName,canAssign:groupedCollectionsReady&&canAssignCollections(m,c.id)})),companies:m.state.companies.map((c:any)=>({id:c.id,name:c.arabicName||c.englishName})),employees:employees.filter((e:any)=>e.user_id===m.actor.id||e.manager_id===m.actor.id||canManage(e.company_id)).map((e:any)=>({id:e.id,companyId:e.company_id,userId:e.user_id,name:cipher.open(e.payload_cipher).nameAr||cipher.open(e.payload_cipher).nameEn})),departments:m.state.departments||[]},performance:myAll?{completed:groups.completed.length,open:generalOpen.length,overdue:generalOpen.filter((r:any)=>r.dueOn<date).length,collectionTasks:myAll.filter(isCollection).length,completedCollectionTasks:myAll.filter((r:any)=>isCollection(r)&&['Completed','Closed'].includes(r.state)).length}:null};
}));}
