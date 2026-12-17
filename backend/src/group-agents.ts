import {customerCan} from './customers.js';
import {managerTaskCreation,manualTaskCommand,actionByRole,requireExecutiveDelegation,executiveIdentity,executivePolicy,executiveRoles,readExecutivePolicy} from './group-agent-executive-policy.js';
import {researchOutcome,researchReview,researchSchedule,researchSources,scheduleCommandPlan} from './group-agent-research.js';
import {marketingAllowed} from './marketing.js';
import {eligibleCollector,canTrackCollections} from './collection-accounts.js';
import {receivables,receivableTotals} from './receivables.js';
import {today} from './vehicle-domain.js';
import {makePlan,message,ProviderFailure,previewAgentTask,roles} from './group-agent-provider.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {audit} from './data.js';
import {schedulePrefix,scheduleIdentity,scheduleState,recipientAllowed,reportRecipients,reportSnapshot,reportRecipientAllowed} from './group-agent-report-delivery.js';
import {vehicleRight} from './vehicle-domain.js';
import {L,ledgerRights} from './ledger-domain.js';
import {createCollectionFollowupTask} from './collection-followup.js';
import {financeRight} from './finance.js';
import {contractingRight} from './contracting-access.js';

const prefix='group-agent-directive:';
const reference=z.object({type:z.enum(['vehicle-request','invoice','customer','vehicle']),id:z.uuid()}).strict();
const companiesInput=z.array(z.uuid()).min(1).max(20).optional();
const identities={manager:'مدير',marketer:'مسوق',auditor:'مدقق',collector:'محصل'};

function allowed(m:any,s:any){
 requireOk(m.actor.status==='Active'&&m.actor.roleId==='owner'&&!s.viewAs,403,'denied');
}
function company(m:any,id:string){
 const row=m.state.companies.find((item:any)=>item.id===id);
 requireOk(row,404,'notFound');
 return {id:row.id,name:row.arabicName||row.englishName};
}
async function resolve(c:any,m:any,input:z.infer<typeof reference>){
 if(input.type==='customer'||input.type==='vehicle'){
  const table=input.type==='customer'?'customers':'vehicles';
  const row=(await c.query(`select company_id,file_number::text as number from ab.${table} where id=$1`,[input.id])).rows[0];
  requireOk(row,404,'notFound');
  const scope=company(m,row.company_id);
  requireOk(input.type==='customer'?customerCan(m,'view',scope.id):vehicleRight(m,'view',scope.id),404,'notFound');
  return {...input,number:row.number,company:scope,url:'/?agent-record='+input.type+'&id='+input.id};
 }
 const invoice=input.type==='invoice';
 const row=(await c.query(invoice
  ?"select company_id,invoice_number::text as number,to_jsonb(i)->>'contracting_company_id' as contracting_company_id from ab.vehicle_invoices i where id=$1"
  :'select company_id,request_number::text as number from ab.vehicle_requests where id=$1',[input.id])).rows[0];
 requireOk(row,404,'notFound');
 const scope=company(m,row.company_id);
 requireOk(invoice?ledgerRights(m,scope.id)('view')&&(!row.contracting_company_id||contractingRight(m,'view',scope.id))
  :vehicleRight(m,'view',scope.id),404,'notFound');
 return {...input,number:row.number,company:scope,url:'/?agent-record='+input.type+'&id='+input.id};
}


export function registerGroupAgents(app:any,call:any,cipher:any,marketing:ReturnType<typeof import("./marketing.js").registerMarketing>){
 async function record(c:any,m:any,s:any,id:string,lock=false){
  const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2'+(lock?' for update':''),
   [s.tenant_id,prefix+id])).rows[0];
  requireOk(row,404,'notFound');
  const d=cipher.open(row.value.encrypted);
  requireOk(d.ownerId===s.user_id,404,'notFound');
  for(const id of d.companyIds)company(m,id);
  if(d.reference)await resolve(c,m,d.reference);
  return d;
 }
 async function save(c:any,s:any,d:any){
  await c.query(`insert into ab.settings(tenant_id,key,value) values($1,$2,$3)
   on conflict(tenant_id,key) do update set value=excluded.value`,[s.tenant_id,prefix+d.id,{encrypted:cipher.seal(d),ownerId:s.user_id,updatedAt:d.updatedAt,...((['research','executive'].includes(d.mode)||d.previewJob)?{researchQueue:d.status}:{})}]);
 }
 async function note(c:any,s:any,d:any,event:string,role:keyof typeof identities,taskId?:string,companyId=d.companyId,previewId?:string){
  await audit(c,s.tenant_id,s.user_id,event,'group_agent_directive',d.id,[
   'service:group-agents/'+role,'agent:'+identities[role],'owner:'+s.user_id,
   ...(companyId?['company:'+companyId]:[]),...(taskId?['task:'+taskId]:[]),...(previewId?['preview:'+previewId]:[])
  ]);
 }
 async function readReport(c:any,m:any,s:any,d:any){
  const asOf=today();
  const ids=d.companyIds as string[];
  const scope=ids.map(id=>company(m,id));
  requireOk(ids.every(id=>financeRight(m,'ledger_view',id)),403,'denied');
  const {rows}=await receivables(c,m,cipher,{companies:ids.join(','),level:'invoice',asOf});
  const tasks=(await c.query(`select company_id,count(*)::int as open,
   count(*) filter(where due_on<$3::date)::int as overdue
   from ab.tasks where tenant_id=$1 and company_id=any($2::uuid[])
   and state not in ('Completed','Closed') group by company_id`,[s.tenant_id,ids,asOf])).rows;
  return {asOf,companies:scope.map(co=>{
   const invoices=rows.filter((row:any)=>row.companyId===co.id);
   const work=tasks.find((row:any)=>row.company_id===co.id);
   return {...co,openTasks:work?.open??0,overdueTasks:work?.overdue??0,
    receivables:[...new Set(invoices.map((row:any)=>row.currency))].sort().map(currency=>{
     const totals=receivableTotals(invoices.filter((row:any)=>row.currency===currency),asOf);
     return {currency,outstanding:totals.outstanding,overdue:totals.overdue};
    })};
  })};
 }
 async function research(c:any,m:any,s:any,d:any){
  requireOk(d.companyIds.length>0&&d.companyIds.every((id:string)=>marketingAllowed(m,id)),403,'denied');
  if(d.research?.managerReview||d.status==='running'||d.status==='queued')return;
  requireOk((await c.query("select to_regprocedure('ab.group_agent_research_scopes()') available")).rows[0].available,503,'agentQueueSchemaPending');
  await requireExecutiveDelegation(c,s.tenant_id,d.companyIds,'marketer','research_draft');
  await requireExecutiveDelegation(c,s.tenant_id,d.companyIds,'manager','research_review');
  if(!d.research){
   const table=(await c.query("select to_regclass('ab.marketing_opportunities') as available")).rows[0].available;
   d.researchPipeline=table?(await c.query(`select company_id as "companyId",stage,count(*)::int as count
    from ab.marketing_opportunities where tenant_id=$1 and company_id=any($2::uuid[])
    group by company_id,stage order by company_id,stage`,[s.tenant_id,d.companyIds])).rows:null;
   d.companyScope=d.companyIds.map((id:string)=>company(m,id));
  }
  delete d.providerFailure;
  d.status='queued';
  await note(c,s,d,'group_agent_research_queued','manager');
 }
 async function progress(c:any,m:any,s:any,d:any){
  if(!d.companyIds.length){
   d.status='waiting';d.messages.push({author:'manager',text:'حدد الشركة المعنية لإكمال التوجيه.'});return;
  }
  if(d.mode==='research'){await research(c,m,s,d);return;}
  if(d.mode==='plan'&&(await c.query("select to_regprocedure('ab.group_agent_research_scopes()') available")).rows[0].available)d.mode='executive';
  if(d.mode==='executive'){
   requireOk((await c.query("select to_regprocedure('ab.group_agent_research_scopes()') available")).rows[0].available,503,'agentQueueSchemaPending');
   await requireExecutiveDelegation(c,s.tenant_id,d.companyIds,'manager',d.manualCreation?'create_manual_task':d.manualTask?'manage_manual_task':'plan_directive');
   d.companyScope=d.companyIds.map((id:string)=>company(m,id));
   d.status='queued';
   delete d.providerFailure;
   await note(c,s,d,'group_agent_executive_queued','manager');
   return;
  }
  if(d.mode==='report'){
   d.report=await readReport(c,m,s,d);
   d.understanding='تقرير للمالك عن المهام ومستحقات العملاء والمتأخرات ضمن الشركات المحددة.';
   d.result='تم تجهيز التقرير من السجلات الحالية.';
   d.status='completed';
   return;
  }
  let proposed;
  delete d.providerFailure;
  const contextSize={messageCount:d.messages.length,companyCount:d.companyIds.length};
  try{
   const result=await makePlan(d.messages,d.reference?.type||null,d.companyIds.map((id:string)=>company(m,id)));
   proposed=result?.plan;
   if(result)console.info(JSON.stringify({event:'group_agent_provider_success',directiveId:d.id,...contextSize,...result.diagnostic}));
  }
  catch(error){
   if(!(error instanceof ProviderFailure))throw error;
   console.warn(JSON.stringify({event:'group_agent_provider_failure',directiveId:d.id,...contextSize,...error.diagnostic}));
   d.providerFailure=error.diagnostic.kind;
   d.status='provider-unavailable';return;
  }
  if(!proposed){d.status='provider-unconfigured';return;}
  d.understanding=proposed.understanding;
  d.messages.push({author:'manager',text:proposed.question||proposed.understanding});
  if(proposed.question){d.status='waiting';return;}
  if(proposed.tasks.some(task=>task.companyId?!d.companyIds.includes(task.companyId):d.companyIds.length!==1)){
   d.status='waiting';
   d.messages.push({author:'manager',text:'حدّد الشركة المعنية بكل تكليف.'});
   return;
  }
  d.status='review';
  delete d.preview;
  d.tasks=d.tasks.filter((item:any)=>item.status==='completed');
  for(const task of proposed.tasks){
   if(d.tasks.some((item:any)=>item.companyId===(task.companyId||d.companyIds[0])&&item.role===task.role&&item.description===task.description&&item.dueOn===task.dueOn))continue;
   const item={...task,id:randomUUID(),agent:identities[task.role],companyId:task.companyId||d.companyIds[0],status:'proposed'};
   d.tasks.push(item);
   await note(c,s,d,'group_agent_task_proposed',task.role,item.id,item.companyId);
  }
  d.result='التكليفات المقترحة بانتظار مراجعتك.';
 }
 app.get('/api/group-agents',call(async(c:any,m:any,s:any)=>{
  allowed(m,s);
  const rows=(await c.query("select key from ab.settings where tenant_id=$1 and key like $2 and value->>'ownerId'=$3 order by value->>'updatedAt' desc,key limit 200",
   [s.tenant_id,prefix+'%',s.user_id])).rows;
  const directives=[];
  for(const row of rows){
   try{directives.push(await record(c,m,s,row.key.slice(prefix.length)));}catch(error){if((error as any).status!==404)throw error;}
  }
  return {directives:directives.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),companies:m.state.companies.map((co:any)=>company(m,co.id)),agents:identities,
   configured:Boolean(process.env.OPENAI_API_KEY&&process.env.AB_AGENTS_OPENAI_MODEL)};
 }));
 app.get('/api/group-agents/policies',call(async(c:any,m:any,s:any)=>{
  allowed(m,s);
  const month=new Date().toISOString().slice(0,7);
  return Promise.all(executiveRoles.map(async role=>({
   role,id:executiveIdentity[role],type:'ai-agent',name:identities[role],
   policy:await readExecutivePolicy(c,s.tenant_id,role),
   usage:(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',
    [s.tenant_id,'group-agent-usage:'+role+':'+month])).rows[0]?.value||{reservedMicros:0,calls:0},
   month
  })));
 }));
 app.post('/api/group-agents/policies/:role',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const role=z.enum(executiveRoles).parse(req.params.role);
  const policy=executivePolicy.parse(req.body);
  for(const id of policy.companyIds)company(m,id);
  requireOk(policy.actions.every(action=>(actionByRole[role] as readonly string[]).includes(action)),422,'invalidAgentAction');
  await c.query('insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
   [s.tenant_id,'group-agent-policy:'+role,policy]);
  await audit(c,s.tenant_id,s.user_id,'group_agent_policy_updated','group_agent',executiveIdentity[role],['enabled','companyIds','actions','monthlyBudgetMicros']);
  return policy;
 }));
 async function schedules(c:any,s:any){
  const rows=(await c.query(`select schedules.key,schedules.value,run.value as run from ab.settings schedules
   left join ab.settings run on run.tenant_id=schedules.tenant_id
    and run.key='group-agent-directive:'||(schedules.value->'lastRun'->>'id') and run.value->>'ownerId'=$2
   where schedules.tenant_id=$1 and schedules.key like 'group-agent-research-schedule:%' order by schedules.key`,
   [s.tenant_id,s.user_id])).rows;
  return rows.map((row:any)=>{
   const config=cipher.open(row.value.encrypted);
   if(config.ownerId!==s.user_id)return null;
   const run=row.run?cipher.open(row.run.encrypted):null,state=scheduleState(row.value,config);
   return {...row,config,view:{...config,scheduleId:scheduleIdentity(s.tenant_id,row.key,config),revision:row.value.revision||0,
    enabled:state==='active',state,recipientIds:config.recipientIds||[s.user_id],responsibleUserId:config.responsibleUserId||null,
    channels:config.channels||['internal'],nextOn:row.value.nextOn,nextAt:row.value.nextAt,
    lastRun:row.value.lastRun?{...row.value.lastRun,...(run?{status:run.status,result:run.result,failure:run.providerFailure,delivery:run.reportDelivery}: {})}:null}};
  }).filter(Boolean);
 }
 async function saveSchedule(c:any,m:any,s:any,request:any,expectedRevision?:number){
  const config=researchSchedule.parse(request);
  const ids=[...new Set(config.companyIds||[config.companyId!])].sort();
  const companyScope=ids.map(id=>company(m,id));
  const state=config.state|| (config.enabled?'active':'paused');
  requireOk(config.enabled===(state==='active'),422,'invalidScheduleState');
  if(config.kind==='research')requireOk(ids.every(id=>marketingAllowed(m,id)),403,'denied');
  const existing=config.scheduleId?(await schedules(c,s)).find((r:any)=>r.view.scheduleId===config.scheduleId):null;
  const key=existing?.key||schedulePrefix+(config.scheduleId||((config.kind==='research'?'':config.kind+':')+config.frequency+':'+ids.join(',')));
  const prior=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2 for update',[s.tenant_id,key])).rows[0]?.value;
  const previous=prior?cipher.open(prior.encrypted):null;
  requireOk(!previous||previous.ownerId===s.user_id,404,'notFound');
  if(expectedRevision!==undefined)requireOk(prior&&(prior.revision||0)===expectedRevision,409,'scheduleChanged');
  requireOk(!previous||scheduleState(prior,previous)!=='cancelled'||state==='cancelled',409,'scheduleCancelled');
  const recipientIds=[...new Set(config.recipientIds||previous?.recipientIds||[s.user_id])];
  const responsibleUserId=config.responsibleUserId===undefined?previous?.responsibleUserId||null:config.responsibleUserId;
  const channels=[...new Set(config.channels||previous?.channels||['internal'])];
  // Pausing/cancelling must still work after a recipient loses permission.
  if(state==='active'||!previous||JSON.stringify(recipientIds)!==JSON.stringify(previous.recipientIds||[s.user_id])||responsibleUserId!==(previous.responsibleUserId||null))
   for(const userId of reportRecipients({recipientIds,responsibleUserId},s.user_id))
    requireOk(await recipientAllowed(c,cipher,m,userId,config.kind,ids),403,'reportRecipientDenied');
  if(config.enabled){
   await requireExecutiveDelegation(c,s.tenant_id,ids,'manager',config.kind==='research'?'research_review':'plan_directive');
   if(config.kind==='research')await requireExecutiveDelegation(c,s.tenant_id,ids,'marketer','research_draft');
   else if(config.kind==='collection')await requireExecutiveDelegation(c,s.tenant_id,ids,'collector','collection_report');
   else await requireExecutiveDelegation(c,s.tenant_id,ids,'auditor','audit_review');
  }
  const firstAt=new Date(config.firstOn+'T'+config.at+':00+04:00').toISOString();
  const sameTime=previous?.firstOn===config.firstOn&&(previous?.at||'00:00')===config.at&&previous.frequency===config.frequency&&previous.intervalDays===config.intervalDays;
  const nextOn=sameTime?prior.nextOn:config.firstOn;
  const nextAt=sameTime?(prior.nextAt||new Date(nextOn+'T'+config.at+':00+04:00').toISOString()):firstAt;
  const effective=state==='active'&&config.endOn&&(nextOn>config.endOn||today()>config.endOn)?'expired':state;
  const normalized={...config,recipientIds,responsibleUserId,channels,companyScope,ownerId:s.user_id};
  const stored={...prior,revision:(prior?.revision||0)+1,state:effective,enabled:effective==='active',nextOn,nextAt,encrypted:cipher.seal(normalized)};
  await c.query('insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
   [s.tenant_id,key,stored]);
  await audit(c,s.tenant_id,s.user_id,'group_agent_research_schedule_updated','company',ids.length===1?ids[0]:null,[config.frequency,'recipients','responsible','channels','state',...ids.map(id=>'company:'+id)]);
  return {...normalized,scheduleId:scheduleIdentity(s.tenant_id,key,normalized),revision:stored.revision,enabled:stored.enabled,state:effective,nextOn,nextAt};
 }
 app.get('/api/group-agents/research-schedules',call(async(c:any,m:any,s:any)=>{
  allowed(m,s);return (await schedules(c,s)).map((r:any)=>r.view);
 }));
 app.get('/api/group-agents/report-recipients',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const q=z.object({kind:z.enum(['research','collection','oversight']),companies:z.string()}).parse(req.query);
  const ids=z.array(z.uuid()).min(1).max(20).parse(q.companies.split(','));
  ids.forEach(id=>company(m,id));
  const out=[];
  for(const u of m.state.users.filter((u:any)=>u.status==='Active'))
   if(await recipientAllowed(c,cipher,m,u.id,q.kind,ids))out.push({id:u.id,name:u.fullName||u.nameAr||u.nameEn||u.username,role:u.roleId});
  return out;
 }));
 app.post('/api/group-agents/research-schedules',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);return saveSchedule(c,m,s,req.body);
 }));
 app.get('/api/group-agents/received-reports',call(async(c:any,m:any,s:any)=>{
  requireOk(!s.viewAs&&m.actor.status==='Active',403,'denied');
  const rows=(await c.query("select key from ab.settings where tenant_id=$1 and key like 'group-agent-directive:%' and value ? 'researchQueue' order by value->>'updatedAt' desc limit 500",[s.tenant_id])).rows;
  const reports=[];
  for(const r of rows){const snapshot=await reportSnapshot(c,m,s,cipher,r.key.slice(prefix.length));if(snapshot)reports.push(snapshot);}
  return {reports};
 }));
 app.get('/api/group-agents/received-reports/:id',call(async(c:any,m:any,s:any,req:any)=>{
  requireOk(!s.viewAs,403,'denied');
  const snapshot=await reportSnapshot(c,m,s,cipher,z.uuid().parse(req.params.id));
  requireOk(snapshot,404,'notFound');return snapshot;
 }));
 app.post('/api/group-agents/received-reports/:id/followup',call(async(c:any,m:any,s:any,req:any)=>{
  requireOk(!s.viewAs,403,'denied');
  const id=z.uuid().parse(req.params.id),input=z.object({operationId:z.uuid(),state:z.enum(['in-progress','completed']),note:message}).strict().parse(req.body);
  const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2 for update',[s.tenant_id,prefix+id])).rows[0];
  const snapshot=await reportSnapshot(c,m,s,cipher,id);
  requireOk(row&&snapshot?.responsible,403,'denied');
  const d=cipher.open(row.value.encrypted),delivery=d.reportDelivery,prior=delivery.followup;
  if(prior?.operationId===input.operationId){requireOk(prior.state===input.state&&prior.note===input.note,409,'idempotencyConflict');return prior;}
  requireOk(prior?.state!=='completed',409,'reportFollowupCompleted');
  delivery.followup={...input,by:m.actor.id,at:new Date().toISOString()};
  await c.query('update ab.settings set value=$3 where tenant_id=$1 and key=$2',[s.tenant_id,prefix+id,{...row.value,encrypted:cipher.seal(d)}]);
  await audit(c,s.tenant_id,s.user_id,'group_agent_report_followup','group_agent_directive',id,['state','note']);
  return delivery.followup;
 }));
 app.post('/api/group-agents/:id/schedule-confirm',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);z.object({confirm:z.literal(true)}).strict().parse(req.body);
  const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
  requireOk(d.scheduleCommand&&d.scheduleProposal,409,'scheduleProposalRequired');
  if(d.scheduleSaved)return d;
  requireOk(d.status==='review',409,'scheduleProposalRequired');
  const p=scheduleCommandPlan.parse(d.scheduleProposal);
  requireOk(!p.question&&p.action!=='clarify',422,'scheduleClarificationRequired');
  const target=p.targetId?(await schedules(c,s)).find((r:any)=>r.view.scheduleId===p.targetId):null;
  const old=d.scheduleContext.schedules.find((r:any)=>r.scheduleId===p.targetId);
  requireOk(p.action==='create'?p.targetId===null:target&&old,422,'scheduleTargetRequired');
  let cfg:any;
  if(p.action==='create')cfg={...p.changes,scheduleId:d.id,enabled:true,sources:[]};
  else {
   const {ownerId,companyScope,...original}=target.config;
   cfg={...original,...(p.action==='update'?p.changes:{}),scheduleId:p.targetId,
    enabled:p.action==='pause'||p.action==='cancel'?false:target.view.enabled,
    state:p.action==='cancel'?'cancelled':p.action==='pause'?'paused':target.view.enabled?'active':'paused'};
   if(p.action==='update'&&p.changes.companyIds)delete cfg.companyId;
   if(p.action==='update'&&p.changes.companyId)delete cfg.companyIds;
  }
  const parsed=researchSchedule.parse(cfg),ids=parsed.companyIds||[parsed.companyId!];
  requireOk(ids.every(id=>d.companyIds.includes(id))&&(!target||target.view.companyScope.every((co:any)=>d.companyIds.includes(co.id))),403,'denied');
  await requireExecutiveDelegation(c,s.tenant_id,d.companyIds,'manager','plan_directive');
  d.scheduleSaved=await saveSchedule(c,m,s,cfg,old?.revision);
  d.status='completed';d.result='حُفظ الجدول وفق اعتماد المالك.';d.updatedAt=new Date().toISOString();
  await save(c,s,d);return d;
 }));
 app.get('/api/group-agents/context',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const context=await resolve(c,m,reference.parse(req.query));
  if(context.type!=='invoice')return context;
  const row=(await c.query(`select amount::text,currency,due_on::text as "dueOn" from ab.vehicle_invoices
   where tenant_id=$1 and company_id=$2 and id=$3`,[s.tenant_id,context.company.id,context.id])).rows[0];
  requireOk(row,404,'notFound');
  return {...context,invoice:{...row,invoiceNumber:context.number}};

 }));
 app.get('/api/group-agents/:id',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const d=await record(c,m,s,z.uuid().parse(req.params.id));
  if(d.mode!=='executive'||d.manualTask)return d;
  const ids=d.tasks.filter((task:any)=>task.role==='collector'&&task.result?.followupTaskId).map((task:any)=>task.result.followupTaskId);
  if(d.manualTaskResult?.created)ids.push(d.manualTaskResult.taskId);
  if(!ids.length)return d;
  const execution=(await c.query(`select t.id,t.task_number::text as number,t.state,t.due_on::text as "dueOn",
   t.completed_at as "completedAt",a.outcome as "lastOutcome",a.created_at as "lastAttemptAt"
   from ab.tasks t left join lateral (select outcome,created_at from ab.collection_attempts
    where tenant_id=t.tenant_id and company_id=t.company_id and task_id=t.id order by created_at desc,id desc limit 1) a on true
   where t.tenant_id=$1 and t.company_id=any($2::uuid[]) and t.id=any($3::uuid[])
   and t.source_type in ('collection_invoice','manual') order by t.task_number`,
   [s.tenant_id,d.companyIds,ids])).rows;
  return {...d,execution,status:d.status==='completed'&&execution.some((task:any)=>!['Completed','Closed'].includes(task.state))?'waiting-employee':d.status};
 }));
 app.post('/api/group-agents',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const input=z.object({operationId:z.uuid(),text:message,companyIds:companiesInput,companyId:z.uuid().optional(),mode:z.enum(['report','plan','research','strategy','executive','schedule']).optional(),sources:researchSources.optional(),attachments:z.array(z.uuid()).max(8).optional(),manualTask:manualTaskCommand.optional(),manualCreation:managerTaskCreation.optional(),autoEmployeeId:z.uuid().optional(),reference:reference.optional()}).strict().parse(req.body);
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':'+input.operationId]);
  const prior=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',[s.tenant_id,prefix+input.operationId])).rows[0];
  if(prior){
   const d=await record(c,m,s,input.operationId);
   requireOk(d.fingerprint===cipher.digest(JSON.stringify(input)),409,'idempotencyConflict');
   return d;
  }
  const linked=input.reference?await resolve(c,m,input.reference):null;
  const companyIds=linked?[linked.company.id]:[...new Set(input.companyIds||(input.companyId?[input.companyId]:[]))];
  for(const id of companyIds)company(m,id);
  const companyId=companyIds.length===1?companyIds[0]:null;
  requireOk(input.mode==='research'?companyIds.length===1&&!linked:input.mode==='strategy'?companyIds.length>=2&&!linked:!input.sources,422,'researchScopeRequired');
  if(input.autoEmployeeId){
   requireOk(input.mode==='executive'&&linked?.type==='invoice'&&!input.manualCreation&&!input.manualTask,422,'invoiceReferenceRequired');
   await requireExecutiveDelegation(c,s.tenant_id,companyIds,'collector','collection_followup');
   await requireExecutiveDelegation(c,s.tenant_id,companyIds,'auditor','audit_review');
   const staff=(await c.query('select user_id from ab.hr_employees where tenant_id=$1 and company_id=$2 and id=$3',
    [s.tenant_id,companyId,input.autoEmployeeId])).rows[0];
   const assignee=m.state.users.find((user:any)=>user.id===staff?.user_id);
   requireOk(await eligibleCollector(c,m,assignee,companyId,companyId),403,'assignmentDenied');
  }
  requireOk(!input.manualTask||!input.manualCreation,422,'manualTaskScopeRequired');
  if(input.manualCreation)requireOk(input.mode==='executive'&&companyIds.length===1&&!linked,422,'manualTaskScopeRequired');
  if(input.manualTask){
   requireOk(input.mode==='executive'&&companyIds.length===1&&!linked,422,'manualTaskScopeRequired');
   requireOk((await c.query("select 1 from ab.tasks where tenant_id=$1 and company_id=$2 and id=$3 and source_type='manual'",
    [s.tenant_id,companyId,input.manualTask.taskId])).rowCount,404,'notFound');
  }
  const attachmentIds=[...new Set(input.attachments||[])];
  requireOk(!attachmentIds.length||companyIds.length===1,422,'attachmentCompanyRequired');
  const attachments=attachmentIds.length?(await c.query(`select v.id from ab.document_versions v
   join ab.documents d on d.id=v.document_id and d.tenant_id=v.tenant_id
   where v.tenant_id=$1 and d.company_id=$2 and v.id=any($3::uuid[]) and v.scan_status='clean'
   and not exists(select 1 from ab.audit_events a where a.tenant_id=d.tenant_id and a.entity_type='document'
    and a.entity_id=d.id::text and a.action='attachment_withdrawn')
   order by v.id`,[s.tenant_id,companyId,attachmentIds])).rows:[];
  requireOk(attachments.length===attachmentIds.length,422,'invalidAttachmentScope');
  const now=new Date().toISOString();
  const d={id:input.operationId,fingerprint:cipher.digest(JSON.stringify(input)),companyId,companyIds,mode:input.mode==='strategy'?'research':input.mode||'plan',ownerId:s.user_id,
   reference:linked,attachments,...(input.autoEmployeeId?{autoEmployeeId:input.autoEmployeeId}:{}),...(input.manualTask?{manualTask:input.manualTask}:{}),...(input.manualCreation?{manualCreation:input.manualCreation}:{}),...((input.mode==='research'||input.mode==='strategy')?{researchSources:input.sources||[],strategy:input.mode==='strategy'}:{}),createdAt:now,updatedAt:now,status:'received',messages:[{author:'owner',text:input.text}],tasks:[],understanding:null,result:null,replies:{}};
  if(input.mode==='schedule'){
   requireOk(companyIds.length>0&&!linked&&!input.manualTask&&!input.manualCreation&&!input.autoEmployeeId&&!attachmentIds.length,422,'researchScopeRequired');
   const scope=(await schedules(c,s)).filter((r:any)=>r.view.companyScope.every((co:any)=>companyIds.includes(co.id))).slice(0,100).map((r:any)=>({
    scheduleId:r.view.scheduleId,revision:r.view.revision,text:r.view.text,kind:r.view.kind,companyIds:r.view.companyScope.map((co:any)=>co.id),
    frequency:r.view.frequency,firstOn:r.view.firstOn,at:r.view.at,state:r.view.state,recipientIds:r.view.recipientIds,responsibleUserId:r.view.responsibleUserId,channels:r.view.channels}));
   Object.assign(d,{mode:'executive',scheduleCommand:true,scheduleContext:{schedules:scope,companies:companyIds.map(id=>company(m,id)),
    users:m.state.users.filter((u:any)=>u.status==='Active'&&(u.roleId==='owner'||u.companyIds?.some((id:string)=>companyIds.includes(id))))
     .map((u:any)=>({id:u.id,name:u.fullName||u.nameAr||u.nameEn||u.username,role:u.roleId})),today:today()}});
  }
  await note(c,s,d,'group_agent_directive_created','manager');
  await progress(c,m,s,d);
  await save(c,s,d);return d;
 }));
 app.post('/api/group-agents/:id/research/cancel',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  z.object({confirm:z.literal(true)}).strict().parse(req.body);
  const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
  requireOk(['research','executive'].includes(d.mode)||d.previewJob,404,'notFound');
  if(d.status==='cancelled')return d;
  requireOk(['queued','running','provider-unavailable'].includes(d.status),409,'agentJobNotCancellable');
  d.status='cancelled';
  delete d.lease;
  delete d.previewJob;
  delete d.serviceJob;
  d.updatedAt=new Date().toISOString();
  await note(c,s,d,'group_agent_research_cancelled','manager');
  await save(c,s,d);return d;
 }));
 for(const kind of ['review','outcome'] as const){
  app.post('/api/group-agents/:id/research/'+kind,call(async(c:any,m:any,s:any,req:any)=>{
   allowed(m,s);
   const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
   const input=(kind==='review'?researchReview:researchOutcome).parse(req.body);
   const {operationId,opportunityIndex,...entry}=input;
   requireOk(d.mode==='research'&&d.research?.managerReview&&d.research.opportunities[opportunityIndex]&&d.companyIds.every((id:string)=>marketingAllowed(m,id)),404,'notFound');
   const fingerprint=cipher.digest(JSON.stringify({kind,input}));
   const previous=d.research.operations[operationId];
   if(previous){requireOk(previous===fingerprint,409,'idempotencyConflict');return d;}
   requireOk(Object.keys(d.research.operations).length<200,409,'directiveMessageLimit');
   if(kind==='outcome')requireOk(d.research.reviews[opportunityIndex]?.at(-1)?.decision==='approved',409,'researchApprovalRequired');
   const history=kind==='review'?d.research.reviews:d.research.outcomes;
   const opportunity=d.research.opportunities[opportunityIndex];
   const comparison='actualRevenue' in entry?Object.fromEntries(([
    ['revenue',entry.actualRevenue],['profit',entry.actualProfit],['cost',entry.actualCost]
   ] as const).map(([field,actual])=>{
    const expected=opportunity[field];
    return [field,actual==null||expected==null||!opportunity.currency?null:L.money(L.units(actual)-L.units(expected))];
   })):undefined;
   (history[opportunityIndex]??=[]).push({...entry,...(comparison?{comparison}:{}),recordedAt:new Date().toISOString()});
   d.research.operations[operationId]=fingerprint;
   d.updatedAt=new Date().toISOString();
   await note(c,s,d,'group_agent_research_'+kind,'manager');
   await save(c,s,d);
   return d;
  }));
 }
 // This route can persist only directive previews and their audit events.
 app.post('/api/group-agents/:id/preview',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const {operationId}=z.object({operationId:z.uuid()}).strict().parse(req.body);
  const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
  requireOk(d.mode!=='report'&&!d.scheduleCommand&&!d.reportDelivery,409,'reportReadOnly');
  if(d.preview?.id===operationId||d.previewJob?.id===operationId)return d;
  requireOk(!d.previewJob&&!d.autoFollowup&&!['queued','running','cancelled'].includes(d.status),409,'agentJobInProgress');
  const tasks=z.array(z.object({id:z.uuid(),role:z.enum(roles),companyId:z.uuid(),description:message})).min(1).max(8)
   .parse(d.tasks.filter((task:any)=>task.status==='proposed'));
  const permissions={
   marketer:(id:string)=>marketingAllowed(m,id),
   auditor:(id:string)=>financeRight(m,'finance_view',id),
   collector:(id:string)=>canTrackCollections(m,id)
  };
  for(const task of tasks){
   requireOk(d.companyIds.includes(task.companyId)&&permissions[task.role](task.companyId),403,'denied');
   company(m,task.companyId);
  }
  const previewId=operationId;
  await note(c,s,d,'group_agent_preview_requested','manager',undefined,d.companyId,previewId);
  if((await c.query("select to_regprocedure('ab.group_agent_research_scopes()') available")).rows[0].available){
   for(const task of tasks)await requireExecutiveDelegation(c,s.tenant_id,[task.companyId],task.role,'preview_assignment');
   d.previewJob={id:previewId,tasks,results:[],priorState:d.status};
   d.status='queued';
   d.updatedAt=new Date().toISOString();
   await save(c,s,d);return d;
  }
  requireOk(d.mode!=='executive',503,'agentQueueSchemaPending');
  const previews=await Promise.all(tasks.map(async task=>{
   const identity={taskId:task.id,role:task.role,agent:identities[task.role],companyId:task.companyId};
   try{
    const response=await previewAgentTask(task.role,task.description);
    return response?{...identity,text:response.plan.text,status:'completed',diagnostic:response.diagnostic}
     :{...identity,status:'provider-unconfigured'};
   }catch(error){
    if(!(error instanceof ProviderFailure))throw error;
    return {...identity,status:'provider-unavailable',diagnostic:error.diagnostic};
   }
  }));
  for(const result of previews){
   await note(c,s,d,result.status==='completed'?'group_agent_preview_completed':'group_agent_preview_failed',
    result.role,result.taskId,result.companyId,previewId);
  }
  d.preview={id:previewId,results:previews};
  d.updatedAt=new Date().toISOString();
  await save(c,s,d);
  return d;
 }));
 app.post('/api/group-agents/:id/tasks/:taskId',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
  requireOk(d.mode!=='report'&&!d.scheduleCommand&&!d.reportDelivery,409,'reportReadOnly');
  const task=d.tasks.find((item:any)=>item.id===z.uuid().parse(req.params.taskId));
  requireOk(task&&d.companyIds.includes(task.companyId),404,'notFound');
  if(task.status==='completed'||d.serviceJob?.id===task.id)return d;
  requireOk(!d.serviceJob&&!d.autoFollowup,409,'agentJobInProgress');
  requireOk(task.status==='proposed'&&!d.previewJob,409,'taskNotReady');
  if(d.mode==='plan'&&(await c.query("select to_regprocedure('ab.group_agent_research_scopes()') available")).rows[0].available)d.mode='executive';
  if(d.mode==='executive'){
   await requireExecutiveDelegation(c,s.tenant_id,[task.companyId],'manager','plan_directive');
   const actions={collector:'collection_followup',auditor:'audit_review',marketer:'marketing_opportunity'} as const;
   const role=z.enum(roles).parse(task.role);
   await requireExecutiveDelegation(c,s.tenant_id,[task.companyId],role,actions[role]);
   let command;
   if(role==='collector'){
    const {employeeId}=z.object({employeeId:z.uuid()}).strict().parse(req.body);
    requireOk(d.reference?.type==='invoice'&&d.reference.company.id===task.companyId,422,'invoiceReferenceRequired');
    const staff=(await c.query('select user_id from ab.hr_employees where tenant_id=$1 and company_id=$2 and id=$3',
     [s.tenant_id,task.companyId,employeeId])).rows[0];
    const assignee=m.state.users.find((user:any)=>user.id===staff?.user_id);
    requireOk(await eligibleCollector(c,m,assignee,task.companyId,task.companyId),403,'assignmentDenied');
    command={recordId:d.reference.id,employeeId,dueOn:task.dueOn||today(),
     payload:{title:'متابعة تحصيل / Collection follow-up',expectedResult:'Actual settlement or authorized closure',
      invoiceId:d.reference.id,groupAgent:{directiveId:d.id,taskId:task.id,service:'group-agents/collector'}}};
   }else if(role==='marketer'){
    const input=z.object({prospectId:z.uuid(),title:message,source:message.optional(),draft:message.optional()}).strict().parse(req.body);
    command={recordId:input.prospectId,payload:{prospectId:input.prospectId,title:input.title,stage:'new',estimatedValue:'0',
     currency:'AED',assignedUserId:s.user_id,notes:[input.source,input.draft].filter(Boolean).join('\n').slice(0,2000)}};
   }else{
    z.object({}).strict().parse(req.body);
    command={recordId:d.reference?.type==='invoice'&&d.reference.company.id===task.companyId?d.reference.id:null};
   }
   d.serviceJob={...command,id:task.id,role,action:actions[role],companyId:task.companyId};
   d.status='queued';
   d.updatedAt=new Date().toISOString();
   await note(c,s,d,'group_agent_service_queued',role,task.id,task.companyId);
   await save(c,s,d);
   return d;
  }
  const meta={directiveId:d.id,taskId:task.id,service:'group-agents/'+task.role};
  let result;
  if(task.role==='collector'){
   const input=z.object({employeeId:z.uuid().optional()}).strict().parse(req.body);
   requireOk(d.reference&&['vehicle-request','invoice'].includes(d.reference.type),422,'transactionReferenceRequired');
   if(d.reference.type==='vehicle-request'){
    requireOk(!input.employeeId,422,'invoiceReferenceRequired');
    const scoped=await resolve(c,m,d.reference);
    const stage=(await c.query(`select r.funding_state,
     exists(select 1 from ab.vehicles v where v.tenant_id=r.tenant_id and v.request_id=r.id) as registered,
     exists(select 1 from ab.vehicle_funds f where f.tenant_id=r.tenant_id and f.request_id=r.id) as delivered
     from ab.vehicle_requests r where r.tenant_id=$1 and r.id=$2 and r.company_id=$3`,[s.tenant_id,scoped.id,task.companyId])).rows[0];
    requireOk(stage,404,'notFound');
    result={text:stage.registered?'المركبة مرتبطة بسجل التسجيل.':stage.delivered?'تم الصرف. راجع متابعة الاستلام والتسجيل.':'راجع حالة الطلب قبل متابعة الصرف والتسجيل.',
     recordId:scoped.id,recordUrl:scoped.url};
   }else{
    requireOk(input.employeeId,422,'collectorRequired');
    const scoped=await resolve(c,m,d.reference);
    requireOk(scoped.company.id===task.companyId,404,'notFound');
    const followup=await createCollectionFollowupTask(c,m,s,cipher,{
     invoiceId:scoped.id,employeeId:input.employeeId,dueOn:task.dueOn||undefined
    },meta);
    const metrics=(await c.query(`with cohort as (
     select completed_at,extract(epoch from completed_at-created_at)/3600 as hours,
      date_trunc('month',timezone('Asia/Dubai',completed_at))::date as month
     from ab.tasks where tenant_id=$1 and company_id=$2 and source_type='collection_invoice'
      and state='Completed' and completed_at is not null
    ), periods as (
     select (date_trunc('month',timezone('Asia/Dubai',now()))::date-interval '1 month')::date as latest,
      (date_trunc('month',timezone('Asia/Dubai',now()))::date-interval '2 months')::date as prior
    )
    select cohort.month::text,count(*)::int as samples,round(avg(hours),2)::text as average_hours
    from cohort,periods where cohort.month in (periods.latest,periods.prior)
    group by cohort.month order by cohort.month`,[s.tenant_id,task.companyId])).rows;
    const comparison=metrics.length===2&&metrics.every((row:any)=>row.samples>=5)?metrics:null;
    result={text:'تم تسجيل متابعة التحصيل.',recordId:followup.id,followupTaskId:followup.id,comparison,
     recommendation:comparison?'قارن متوسط الساعات حتى إكمال المتابعة بين الشهرين المغلقين.':'العينة الحالية غير كافية لمقارنة مدة إكمال المتابعة بين شهرين مغلقين.'};
   }
  }else if(task.role==='marketer'){
   const input=z.object({prospectId:z.uuid().optional(),title:message,source:message.optional(),draft:message.optional(),
    prospect:z.object({nameAr:message,nameEn:message,contactName:z.string().max(200).optional(),
     email:z.email().optional(),phone:z.string().max(40).optional()}).strict().optional()}).strict().refine(d=>!!d.prospectId!==!!d.prospect).parse(req.body);
   const agent={...meta,companyId:task.companyId};
   const prospect=input.prospect?await marketing.createProspect(c,m,s,{
    ...input.prospect,companyId:task.companyId,notes:input.source||''
   },agent):null;
   const opportunity=await marketing.createOpportunity(c,m,s,{
    prospectId:input.prospectId||prospect?.id,title:input.title,assignedUserId:s.user_id,estimatedValue:'0',
    currency:'AED',...(task.dueOn?{nextAt:task.dueOn+'T09:00:00+04:00'}:{}),
    notes:[input.source,input.draft].filter(Boolean).join('\n').slice(0,2000)
   },agent);
   result={text:'تم تسجيل الفرصة للمراجعة.',recordId:opportunity.id};
  }else{
   z.object({}).strict().parse(req.body);
   requireOk(task.role==='auditor'&&financeRight(m,'finance_view',task.companyId),403,'denied');
   const rows=(await c.query(`with scoped as (
    select o.id,o.kind,o.reference,o.effective_on,o.document_version_id,o.amount,o.currency,o.bank_account_id,
     count(*) over (partition by o.kind,o.bank_account_id,o.currency,o.effective_on,o.amount,o.reference) as matching,
     (select coalesce(sum(e.debit-e.credit),0) from ab.finance_entries e
      where e.tenant_id=o.tenant_id and e.operation_id=o.id) as difference
    from ab.finance_operations o where o.tenant_id=$1 and o.company_id=$2 and o.status='Approved'
   )
   select id,kind,reference,document_version_id is null as missing_evidence,matching>1 as possible_duplicate,
    difference<>0 as ledger_difference
   from scoped where document_version_id is null or matching>1 or difference<>0
   order by effective_on desc,id limit 50`,[s.tenant_id,task.companyId])).rows;
   const findings=rows.map((row:any)=>({id:row.id,kind:row.kind,reference:row.reference,reasons:[
    ...(row.missing_evidence?['المستند غير مرفق']:[]),...(row.possible_duplicate?['مرجع وتاريخ ومبلغ متطابقة']:[]),
    ...(row.ledger_difference?['فرق بين المدين والدائن']:[])
   ],recommendation:'راجع الحركة ومصدرها قبل اعتماد أي تصحيح.'}));
   const followed=d.mode==='executive'?d.tasks.filter((item:any)=>item.companyId===task.companyId&&item.result?.followupTaskId)
    .map((item:any)=>item.result.followupTaskId):[];
   const collectionEvidence=followed.length?(await c.query(`select t.id,t.state,
    count(a.id)::int as attempts,max(a.created_at) as "lastAttemptAt",
    ab.financial_allocation_total(t.source_id)::text as allocated
    from ab.tasks t left join ab.collection_attempts a on a.task_id=t.id and a.tenant_id=t.tenant_id and a.company_id=t.company_id
    where t.tenant_id=$1 and t.company_id=$2 and t.source_type='collection_invoice' and t.id=any($3::uuid[])
    group by t.id order by t.id`,[s.tenant_id,task.companyId,followed])).rows:[];
   result={text:findings.length?'ملاحظات على الحركات المالية المعتمدة.':'لم تظهر فروقات أو تكرارات محتملة أو مستندات ناقصة في هذا الفحص.',
    material:findings.length>0,findings,...(followed.length?{collectionEvidence}:{})};
  }
  task.status='completed';
  task.result=result;
  d.updatedAt=new Date().toISOString();
  const completed=d.tasks.filter((item:any)=>item.status==='completed').length;
  d.status=completed===d.tasks.length?'completed':'review';
  d.result='تم إنجاز '+completed+' من '+d.tasks.length+' تكليفات.';
  await note(c,s,d,'group_agent_task_completed',task.role,task.id,task.companyId);
  await save(c,s,d);return d;
 }));
 app.post('/api/group-agents/:id/reply',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const input=z.object({operationId:z.uuid(),text:message.optional(),companyIds:companiesInput,companyId:z.uuid().optional(),mode:z.literal('report').optional()}).strict().parse(req.body);
  const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
  const fingerprint=cipher.digest(JSON.stringify(input));
  if(d.replies[input.operationId]){
   requireOk(d.replies[input.operationId]===fingerprint,409,'idempotencyConflict');return d;
  }
  requireOk(!d.previewJob&&!d.autoFollowup&&!['queued','running','cancelled'].includes(d.status),409,'agentJobInProgress');
  requireOk(d.messages.length<40,409,'directiveMessageLimit');
  requireOk(!d.reportDelivery&&(!d.scheduleCommand||(!input.mode&&['waiting','provider-unavailable','provider-unconfigured'].includes(d.status))),409,'reportReadOnly');
  requireOk(d.mode!=='research'||!input.mode,409,'reportReadOnly');
  if(input.mode==='report'){d.mode='report';d.tasks=d.tasks.filter((task:any)=>task.status==='completed');delete d.providerFailure;}
  requireOk(input.mode||input.text||input.companyId||input.companyIds||d.status.startsWith('provider-'),422,'replyRequired');
  const requested=input.companyIds||(input.companyId?[input.companyId]:[]);
  if(requested.length){
   for(const id of requested)company(m,id);
   requireOk(!d.companyIds.length||requested.every(id=>d.companyIds.includes(id)),409,'directiveCompanyFixed');
   if(!d.companyIds.length)d.companyIds=[...new Set(requested)];
   d.companyId=d.companyIds.length===1?d.companyIds[0]:null;
  }
  if(input.text)d.messages.push({author:'owner',text:input.text});
  d.replies[input.operationId]=fingerprint;
  d.updatedAt=new Date().toISOString();
  await note(c,s,d,'group_agent_directive_replied','manager');
  await progress(c,m,s,d);
  await save(c,s,d);return d;
 }));
}
