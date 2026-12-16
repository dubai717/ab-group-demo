import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {security,transaction} from '../src/core.js';
import {enqueueScheduledResearch,runResearchJob} from '../src/group-agent-research-jobs.js';
import {randomUUID} from 'node:crypto';
import {businessCentersFixture} from './business-centers-fixture.js';

test('marketer research stores scoped evidence and review without launching an opportunity',async()=>{
 const f=await businessCentersFixture();
 const fetchOriginal=globalThis.fetch;
 const env={OPENAI_API_KEY:'synthetic',AB_AGENTS_OPENAI_MODEL:'synthetic',AB_AGENTS_PRICED_MODEL:'synthetic',
  AB_AGENTS_INPUT_USD_PER_MILLION:'1',AB_AGENTS_OUTPUT_USD_PER_MILLION:'2',AB_AGENTS_RESEARCH_SOURCE_HOSTS:'example.test',
  AB_AGENTS_RESEARCH_DISCOVERY_FEED:'https://example.test/feed'};
 const original=Object.fromEntries(Object.keys(env).map(name=>[name,process.env[name]]));
 try{
  Object.assign(process.env,env);
  await f.admin.query(await readFile('supabase/proposed/034_group_agent_research_jobs.sql','utf8'));
  const path='/api/group-agents';
  const policy=(role:string,action:string,monthlyBudgetMicros:number)=>f.req('POST',path+'/policies/'+role,{
   enabled:true,companyIds:[f.co1],actions:[action],monthlyBudgetMicros
  });
  await policy('manager','research_review',950000);
  await policy('marketer','research_draft',950000);
  const cipher=security(f.secret.key);
  const job=(id:string)=>runResearchJob(f.runtime,cipher,f.org.tenant,id);
  let calls=0,sourceReads=0,priorComparisons=0;
  globalThis.fetch=async(input,options)=>{
   if(String(input)==='https://example.test/feed'){
    assert.equal(options?.redirect,'error');
    return Response.json({items:[
     {url:'https://example.test/new-study',title:'New public study',summary:'Synthetic public signal'},
     {url:'https://unapproved.test/private',title:'Blocked origin',summary:'Must be excluded'}
    ]});
   }
   if(String(input)==='https://example.test/study'){
    sourceReads++;
    assert.equal(options?.redirect,'error');
    assert(!new Headers(options?.headers).has('authorization'));
    return new Response('Synthetic public excerpt',{headers:{'content-type':'text/plain'}});
   }
   if(String(input)!=='https://api.openai.com/v1/chat/completions')return fetchOriginal(input,options);
   calls++;
   // Any lock surviving the HTTP boundary would block this tenant transaction.
   await transaction(f.runtime,f.org.tenant,f.org.user,async c=>{await c.query('select 1');});
   const body=JSON.parse(String(options?.body));
   if(body.messages[0].content.startsWith('You are AB Group manager'))
    return Response.json({choices:[{message:{content:JSON.stringify({summary:'Review estimates',opinions:['Study assumptions']})}}],usage:{prompt_tokens:40,completion_tokens:20}});
   const source=JSON.parse(body.messages[1].content);
   assert.equal(source.sources[0].title,'Synthetic market study');
   assert.equal(source.sources[0].externalExcerpt,'Synthetic public excerpt');
   assert(!('companyId' in source));
   priorComparisons=source.priorResults.length;
   return Response.json({choices:[{message:{content:JSON.stringify({
    summary:'Synthetic demand signal',
    findings:[{finding:'Potential demand',sourceIndexes:[0]}],
    opportunities:[{name:'Synthetic opportunity',description:'Test only',fit:'In scope',currency:'AED',
     capital:'1000',revenue:'2000',profit:'500',cost:'1500',risks:'Demand risk',duration:'30 days',
     feasibility:55,priority:'medium',confidence:'low',sourceIndexes:[0],assumptions:'Synthetic estimates',
     recommendation:'Study further'}]
   })}}]});
  };
  const syntheticFetch=globalThis.fetch;
  const input={operationId:randomUUID(),mode:'research',companyId:f.co1,text:'دراسة فرص اصطناعية',
   sources:[{title:'Synthetic market study',url:'https://example.test/study',observedOn:'2026-01-01',evidence:'Synthetic evidence',refreshFromUrl:true}]};
  const count=async()=>(await f.admin.query('select count(*)::int n from ab.marketing_opportunities')).rows[0].n;
  const initial=await count();
  await f.req('POST',path,{...input,companyIds:[f.co1,f.co2]},422);
  const queued=await f.req('POST',path,input);
  assert.equal(queued.status,'queued');
  assert.equal(calls,0);
  assert.equal((await f.runtime.query('select directive_id from ab.group_agent_research_scopes()')).rows
   .some(row=>row.directive_id===queued.id),true);
  await job(queued.id);
  assert.equal((await f.req('GET',path+'/'+queued.id)).status,'queued');
  await job(queued.id);
  const directive=await f.req('GET',path+'/'+queued.id);
  assert.equal(directive.status,'review');
  assert.equal(directive.research.opportunities[0].profit,'500');
  assert.deepEqual(directive.researchSources,input.sources);
  assert.deepEqual(await f.req('POST',path,input),directive);
  await job(directive.id);
  assert.equal(calls,2);
  assert.equal(sourceReads,1);
  assert.equal(directive.research.sourceSnapshots[0].refreshStatus,'refreshed');
  assert.equal(directive.research.sourceSnapshots[1].discoveredFrom,'https://example.test/feed');
  assert.equal(directive.research.sourceSnapshots.length,2);
  const usage=await f.req('GET',path+'/policies');
  assert.equal(usage.find((row:any)=>row.role==='marketer').usage.calls,1);
  assert.equal(usage.find((row:any)=>row.role==='manager').usage.estimatedMicros,80);
  await policy('marketer','research_draft',0);
  const blocked=await f.req('POST',path,{...input,operationId:randomUUID()});
  await job(blocked.id);
  assert.equal((await f.req('GET',path+'/'+blocked.id)).providerFailure,'agentBudgetExceeded');
  assert.equal(calls,2);
  await policy('marketer','research_draft',950000);
  const revoked=await f.req('POST',path,{...input,operationId:randomUUID()});
  await f.req('POST',path+'/policies/marketer',{enabled:false,companyIds:[f.co1],actions:['research_draft'],monthlyBudgetMicros:950000});
  await job(revoked.id);
  assert.equal((await f.req('GET',path+'/'+revoked.id)).providerFailure,'agentDelegationRequired');
  assert.equal(calls,2);
  await policy('marketer','research_draft',950000);
  const schedule={enabled:true,companyId:f.co1,frequency:'weekly',firstOn:'2026-01-01',text:input.text,sources:input.sources};
  const schedulePath=path+'/research-schedules';
  await f.req('POST',schedulePath,schedule);
  const [due]=(await f.runtime.query('select * from ab.group_agent_research_schedules()')).rows;
  assert.equal(due.tenant_id,f.org.tenant);
  await Promise.all([enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,due.schedule_key),
   enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,due.schedule_key)]);
  const scheduled=(await f.req('GET',path)).directives.filter((row:any)=>row.scheduledFor===schedule.firstOn);
  assert.equal(scheduled.length,1);
  assert.equal(scheduled[0].status,'queued');
  await f.req('POST',path+'/'+scheduled[0].id+'/research/cancel',{confirm:true});
  await job(scheduled[0].id);
  assert.equal((await f.req('GET',path+'/'+scheduled[0].id)).status,'cancelled');
  assert.equal(calls,2);
  const recovery=await f.req('POST',path,{...input,operationId:randomUUID()});
  await job(recovery.id);
  const storageKey='group-agent-directive:'+recovery.id;
  const stored=(await f.admin.query('select value from ab.settings where tenant_id=$1 and key=$2',[f.org.tenant,storageKey])).rows[0].value;
  const interrupted=cipher.open(stored.encrypted);
  const elapsedLease=Date.now()-1000;
  interrupted.status='running';
  interrupted.lease={id:randomUUID(),expiresAt:elapsedLease};
  await f.admin.query('update ab.settings set value=$3 where tenant_id=$1 and key=$2',[f.org.tenant,storageKey,
   {...stored,researchQueue:'running',researchLeaseUntil:elapsedLease,encrypted:cipher.seal(interrupted)}]);
  await job(recovery.id);
  assert.equal((await f.req('GET',path+'/'+recovery.id)).status,'review');
  assert.equal(calls,4,'recovery resumes from the completed marketer stage');
  const reviewPath=path+'/'+directive.id+'/research/review';
  const outcomePath=path+'/'+directive.id+'/research/outcome';
  const outcome={operationId:randomUUID(),opportunityIndex:0,measuredOn:'2026-01-02',
   actualRevenue:'1900',actualProfit:'400',actualCost:'1500',lessons:'Demand below assumption'};
  await f.req('POST',outcomePath,outcome,409);
  const review={operationId:randomUUID(),opportunityIndex:0,
   decision:'approved',decisionReason:'Synthetic decision'};
  const employee=await f.employee();
  await f.login(employee.username,employee.password);
  await f.req('POST',reviewPath,review,403);
  await f.login();
  const reviewed=await f.req('POST',reviewPath,review);
  assert.equal(reviewed.research.reviews[0].length,1);
  assert.deepEqual(await f.req('POST',reviewPath,review),reviewed);
  const measured=await f.req('POST',outcomePath,outcome);
  assert.equal(measured.research.outcomes[0][0].actualProfit,'400');
  assert.deepEqual(measured.research.outcomes[0][0].comparison,{revenue:'-100.000',profit:'-100.000',cost:'0.000'});
  assert.equal(await count(),initial);
  const learned=await f.req('POST',path,{...input,operationId:randomUUID()});
  await job(learned.id);
  assert.equal(priorComparisons,1);
  const collector=await f.employee();
  const collectorEmployee=await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:collector.id,
   nameAr:'محصل اختبار',nameEn:'Synthetic collector',jobTitle:'Collections',hiredOn:'2025-01-01'});
  for(const action of ['customer_view','customer_followup','ledger_view'])
   await f.req('POST','/api/users/'+collector.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
  const customer=(await f.admin.query('select payload_cipher from ab.customers where id=$1',[f.client])).rows[0];
  await f.admin.query('update ab.customers set payload_cipher=$2 where id=$1',[f.client,
   cipher.seal({...cipher.open(customer.payload_cipher),phones:[{id:'test-phone',number:'+971500000001',status:'valid'}]})]);
  const invoice=await f.bill('900');
  const customerContext=await f.req('GET',path+'/context?type=customer&id='+f.client);
  assert.equal(customerContext.company.id,f.co1);
  const proof=await f.proof(),otherProof=await f.proof(f.co2);
  await f.admin.query("update ab.document_versions set scan_status='clean' where id=any($1::uuid[])",[[proof,otherProof]]);

  await policy('manager','plan_directive',950000);
  await policy('collector','collection_followup',0);
  await policy('auditor','audit_review',0);
  const executiveInput={operationId:randomUUID(),mode:'executive',text:'راجع هذه الفاتورة',reference:{type:'invoice',id:invoice.id}};
  await f.req('POST',path,{...executiveInput,attachments:[otherProof]},422);
  const queuedExecutive=await f.req('POST',path,{...executiveInput,attachments:[proof]});
  assert.deepEqual(queuedExecutive.attachments,[{id:proof}]);
  assert.equal(queuedExecutive.status,'queued');
  globalThis.fetch=async(request,options)=>{
   if(String(request)!=='https://api.openai.com/v1/chat/completions')return fetchOriginal(request,options);
   return Response.json({choices:[{message:{content:JSON.stringify({understanding:'متابعة وتدقيق',question:null,
    tasks:[{role:'collector',description:'تابع الفاتورة',companyId:f.co1,dueOn:null},
     {role:'auditor',description:'راجع المستندات',companyId:f.co1,dueOn:null}]})}}]});
  };
  const collectionPlanner=globalThis.fetch;
  await job(queuedExecutive.id);
  const executivePath=path+'/'+queuedExecutive.id,planned=await f.req('GET',executivePath);
  assert.equal(planned.status,'review');
  assert.equal(planned.tasks.length,2);
  const followupCount=async()=>(await f.admin.query("select count(*)::int n from ab.tasks where source_type='collection_invoice' and source_id=$1",[invoice.id])).rows[0].n;
  assert.equal(await followupCount(),0);
  for(const [role,action] of [['collector','collection_followup'],['auditor','audit_review']])
   await f.req('POST',path+'/policies/'+role,{enabled:true,companyIds:[f.co1],actions:[action,'preview_assignment'],monthlyBudgetMicros:950000});
  const previewCalls:string[]=[];
  globalThis.fetch=async(request,options)=>{
   if(String(request)!=='https://api.openai.com/v1/chat/completions')return fetchOriginal(request,options);
   const payload=JSON.parse(String(options?.body));
   const content=payload.messages[0].content;
   previewCalls.push(content.includes('collector specialist')?'collector':'auditor');
   return Response.json({choices:[{message:{content:JSON.stringify({text:'Synthetic preview'})}}]});
  };
  const previewRequest={operationId:randomUUID()};
  assert.equal((await f.req('POST',executivePath+'/preview',previewRequest)).status,'queued');
  assert.deepEqual(previewCalls,[]);
  await job(queuedExecutive.id);
  await job(queuedExecutive.id);
  const previewed=await f.req('GET',executivePath);
  assert.deepEqual(previewed.preview.results.map((row:any)=>row.status),['completed','completed']);
  assert.deepEqual(previewCalls,['collector','auditor']);
  assert.deepEqual(await f.req('POST',executivePath+'/preview',previewRequest),previewed);
  assert.equal(await followupCount(),0);
  const followupUrl=executivePath+'/tasks/'+planned.tasks[0].id;
  await f.login(collector.username,collector.password);
  await f.req('POST',followupUrl,{employeeId:collectorEmployee.id},403);
  await f.login();
  await f.req('POST',followupUrl,{employeeId:collectorEmployee.id});
  await job(queuedExecutive.id);
  const delegated=await f.req('GET',executivePath);
  const humanTaskId=delegated.tasks[0].result.followupTaskId;
  assert.equal((await f.req('POST',followupUrl,{employeeId:collectorEmployee.id})).tasks[0].result.followupTaskId,humanTaskId);
  assert.equal(await followupCount(),1);
  await f.login(collector.username,collector.password);
  const attempt=await f.req('POST','/api/collections/tasks/'+humanTaskId+'/attempts',{
   outcome:'off',phoneId:'test-phone',note:'Synthetic contact attempt'
  });
  assert.equal(attempt.taskClosed,false);
  await f.login();
  const openExecution=await f.req('GET',executivePath);
  assert.equal(openExecution.execution[0].lastOutcome,'off');
  await f.req('POST','/api/ledger/collections/invoices',{companyId:f.co1,customerId:f.client,currency:'AED',
   receivedOn:f.date,actualCashReceived:true,invoices:[{invoiceId:invoice.id,amount:'900'}]});
  const revision=(await f.req('GET','/api/collections/tasks/'+humanTaskId)).task.revision;
  await f.login(collector.username,collector.password);
  await f.req('POST','/api/personnel/tasks/'+humanTaskId+'/action',{action:'submit',note:'Synthetic completed follow-up',revision});
  await f.login();
  await f.req('POST','/api/personnel/tasks/'+humanTaskId+'/action',{action:'complete',note:'Verified synthetic settlement',revision:revision+1});
  await f.req('POST',executivePath+'/tasks/'+planned.tasks[1].id,{});
  await job(queuedExecutive.id);
  const tracked=await f.req('GET',executivePath);
  assert.equal(tracked.status,'completed');
  assert.equal(tracked.execution[0].state,'Completed');
  assert.equal(tracked.tasks[1].result.collectionEvidence[0].allocated,'900.000');
  assert.equal(tracked.tasks[1].result.collectionEvidence[0].attempts,1);
  const automaticInvoice=await f.bill('950');
  const automaticInput={operationId:randomUUID(),mode:'executive',text:'تابع هذه الفاتورة ثم دققها',
   autoEmployeeId:collectorEmployee.id,reference:{type:'invoice',id:automaticInvoice.id}};
  await policy('manager','plan_directive',0);
  const budgetAttempt=await f.req('POST',path,{operationId:randomUUID(),mode:'plan',companyId:f.co1,text:'توجيه قديم'});
  await job(budgetAttempt.id);
  assert.equal((await f.req('GET',path+'/'+budgetAttempt.id)).providerFailure,'agentBudgetExceeded');
  await f.req('POST',path+'/policies/manager',{enabled:false,companyIds:[f.co1],actions:['plan_directive'],monthlyBudgetMicros:950000});
  await f.req('POST',path,{operationId:randomUUID(),companyId:f.co1,text:'توجيه قديم بلا تفويض'},403);
  await policy('manager','plan_directive',950000);
  globalThis.fetch=collectionPlanner;
  const automatic=await f.req('POST',path,automaticInput);
  await job(automatic.id);
  await job(automatic.id);
  const assigned=await f.req('GET',path+'/'+automatic.id);
  assert.equal(assigned.status,'waiting-employee');
  const automaticTask=assigned.execution[0].id;
  await job(automatic.id);
  assert.equal((await f.req('GET',path+'/'+automatic.id)).tasks[1].status,'proposed');
  await f.req('POST','/api/ledger/collections/invoices',{companyId:f.co1,customerId:f.client,currency:'AED',
   receivedOn:f.date,actualCashReceived:true,invoices:[{invoiceId:automaticInvoice.id,amount:'950'}]});
  const automaticRevision=(await f.req('GET','/api/collections/tasks/'+automaticTask)).task.revision;
  await f.login(collector.username,collector.password);
  await f.req('POST','/api/personnel/tasks/'+automaticTask+'/action',{action:'submit',note:'Synthetic outcome',revision:automaticRevision});
  await f.login();
  await f.req('POST','/api/personnel/tasks/'+automaticTask+'/action',{action:'complete',note:'Verified synthetic settlement',revision:automaticRevision+1});
  await job(automatic.id);
  await job(automatic.id);
  const finalAutomatic=await f.req('GET',path+'/'+automatic.id);
  assert.equal(finalAutomatic.status,'completed');
  assert.equal(finalAutomatic.tasks[1].result.collectionEvidence[0].allocated,'950.000');
  assert.equal(tracked.execution[0].id,humanTaskId);
  assert.equal(tracked.tasks[1].status,'completed');
  const manual=await f.req('POST','/api/personnel/tasks',{companyId:f.co1,employeeId:collectorEmployee.id,
   title:'Synthetic delayed task',expectedResult:'Observe deadline correction',dueOn:'2026-01-01'});
  await policy('manager','manage_manual_task',0);
  const queuedCorrection=await f.req('POST',path,{operationId:randomUUID(),mode:'executive',companyId:f.co1,
   text:'حدّث موعد المهمة اليدوية',manualTask:{taskId:manual.id,revision:1,dueOn:'2099-01-01'}});
  assert.equal(queuedCorrection.status,'queued');
  const before=(await f.admin.query('select revision,due_on::text from ab.tasks where id=$1',[manual.id])).rows[0];
  assert.deepEqual(before,{revision:1,due_on:'2026-01-01'});
  await Promise.all([job(queuedCorrection.id),job(queuedCorrection.id)]);
  const corrected=await f.req('GET',path+'/'+queuedCorrection.id);
  assert.equal(corrected.status,'completed');
  assert.equal(corrected.manualTaskResult.revision,2);
  assert.equal(corrected.manualTaskResult.dueOn,'2099-01-01');
  const audits=(await f.admin.query("select actor_type,actor_id from ab.audit_events where entity_id=$1 and action='group_agent_manual_task_changed'",[queuedCorrection.id])).rows;
  assert.deepEqual(audits,[{actor_type:'service',actor_id:'d01a0000-0000-4000-8000-000000000001'}]);
  await f.req('POST',path,{operationId:randomUUID(),mode:'executive',companyId:f.co1,
   text:'تعديل مهمة تحصيل خارج الإجراء',manualTask:{taskId:humanTaskId,revision:1,dueOn:'2099-01-01'}},404);
  const strategyInput={operationId:randomUUID(),mode:'strategy',companyIds:[f.co1,f.co2],text:'دراسة استراتيجية اصطناعية'};
  await f.req('POST',path,strategyInput,403);
  for(const [role,action] of [['manager','research_review'],['marketer','research_draft']])
   await f.req('POST',path+'/policies/'+role,{enabled:true,companyIds:[f.co1,f.co2],actions:[action],monthlyBudgetMicros:950000});
  const strategy=await f.req('POST',path,strategyInput);
  const strategyCalls:string[]=[];
  globalThis.fetch=async(request,options)=>{
   if(String(request)!=='https://api.openai.com/v1/chat/completions')return syntheticFetch(request,options);
   const messages=JSON.parse(String(options?.body)).messages;
   const evidence=JSON.parse(messages[1].content);
   assert.equal(evidence.companyScope.length,2);
   const manager=messages[0].content.startsWith('You are AB Group manager');
   strategyCalls.push(manager?'manager':'marketer');
   const result=manager?{summary:'Synthetic group review',opinions:[]}:{summary:'Synthetic group analysis',findings:[],opportunities:[]};
   return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
  };
  await job(strategy.id);
  await job(strategy.id);
  assert.deepEqual(strategyCalls,['marketer','manager']);
  assert.equal((await f.req('GET',path+'/'+strategy.id)).research.managerReview.summary,'Synthetic group review');
  await policy('manager','create_manual_task',0);
  const creation=await f.req('POST',path,{operationId:randomUUID(),mode:'executive',companyId:f.co1,
   text:'إنشاء مهمة ضمن تفويض المدير',manualCreation:{employeeId:collectorEmployee.id,dueOn:'2099-01-01',
    title:'Synthetic delegated task',expectedResult:'Verified completion'}});
  await Promise.all([job(creation.id),job(creation.id)]);
  const created=await f.req('GET',path+'/'+creation.id);
  assert.equal(created.manualTaskResult.created,true);
  assert.equal(created.execution[0].state,'Open');
  assert.equal(created.status,'waiting-employee');
  assert.equal((await f.admin.query("select count(*)::int n from ab.finance_notifications where entity_id=$1 and user_id=$2",
   [created.manualTaskResult.taskId,collector.id])).rows[0].n,1);

  await policy('manager','plan_directive',950000);
  await policy('marketer','marketing_opportunity',0);
  await f.req('POST','/api/marketing/enable',{enabled:true});
  const prospect=await f.req('POST','/api/marketing/prospects',{companyId:f.co1,nameAr:'جهة اختبار',nameEn:'Synthetic prospect'});
  const market=await f.req('POST',path,{operationId:randomUUID(),mode:'executive',companyId:f.co1,text:'أضف فرصة اختبار'});
  globalThis.fetch=async(request,options)=>{
   if(String(request)!=='https://api.openai.com/v1/chat/completions')return syntheticFetch(request,options);
   return Response.json({choices:[{message:{content:JSON.stringify({understanding:'فرصة',question:null,tasks:[
    {role:'marketer',description:'سجل فرصة على الجهة الحالية',companyId:f.co1,dueOn:null}
   ]})}}]});
  };
  await job(market.id);
  const marketPath=path+'/'+market.id,marketingPlan=await f.req('GET',marketPath);
  await f.req('POST',marketPath+'/tasks/'+marketingPlan.tasks[0].id,{prospectId:prospect.id,title:'Synthetic delegated opportunity'});
  await Promise.all([job(market.id),job(market.id)]);
  const marketResult=await f.req('GET',marketPath);
  assert.equal(marketResult.tasks[0].result.serviceIdentity,'d01a0000-0000-4000-8000-000000000004');
  assert.equal(await count(),initial+1);

  for(const [role,action] of [['manager','research_review'],['marketer','research_draft']])
   await f.req('POST',path+'/policies/'+role,{enabled:true,companyIds:[f.co1,f.co2],actions:[action],monthlyBudgetMicros:950000});
  const multiSchedule={enabled:true,companyIds:[f.co2,f.co1],frequency:'monthly',firstOn:'2026-01-01',
   text:'دراسة المجموعة المجدولة',sources:[]};
  await f.req('POST',path+'/research-schedules',multiSchedule);
  const dueMulti=(await f.runtime.query("select * from ab.group_agent_research_schedules() where schedule_key like '%:monthly:%'")).rows[0];
  await Promise.all([enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,dueMulti.schedule_key),
   enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,dueMulti.schedule_key)]);
  const strategic=(await f.req('GET',path)).directives.filter((row:any)=>row.strategy&&row.scheduledFor===multiSchedule.firstOn);
  assert.equal(strategic.length,1);
  assert.deepEqual(strategic[0].companyIds,[f.co1,f.co2].sort());
  assert.equal(strategic[0].status,'queued');
  for(const [role,actions] of [['manager',['plan_directive','research_review']],['collector',['collection_report']],['auditor',['audit_review']]] as const)
   await f.req('POST',path+'/policies/'+role,{enabled:true,companyIds:[f.co1,f.co2],actions,monthlyBudgetMicros:950000});
  for(const [kind,frequency] of [['collection','daily'],['oversight','weekly'],['research','monthly']] as const){
   const scheduleId=randomUUID();
   const schedule={scheduleId,enabled:true,kind,frequency,companyId:f.co1,firstOn:'2026-01-02',at:'08:30',text:'تقرير اصطناعي',sources:[]};
   const savedSchedule=await f.req('POST',path+'/research-schedules',schedule);
   assert.equal(savedSchedule.nextAt,'2026-01-02T04:30:00.000Z');
   const key='group-agent-research-schedule:'+scheduleId;
   await Promise.all([enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,key),enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,key)]);
   const schedules=await f.req('GET',path+'/research-schedules');
   const latest=schedules.find((row:any)=>row.scheduleId===scheduleId);
   assert(latest.nextAt>savedSchedule.nextAt);
   assert(latest.nextAt.endsWith('04:30:00.000Z'));
   if(kind==='research'){
    globalThis.fetch=async(request,options)=>{
     if(String(request)!=='https://api.openai.com/v1/chat/completions')return syntheticFetch(request,options);
     const body=JSON.parse(String(options?.body));
     const output=body.messages[0].content.startsWith('You are AB Group manager')?{summary:'Review report',opinions:[]}:
      {summary:'Monthly development',findings:[],opportunities:[]};
     return Response.json({choices:[{message:{content:JSON.stringify(output)}}]});
    };
   }
   await job(latest.lastRun.id);
   if(kind==='research')await job(latest.lastRun.id);
   const report=await f.req('GET',path+'/'+latest.lastRun.id);
   assert.equal(report.status,kind==='research'?'review':'completed');
   if(kind==='collection')assert(Array.isArray(report.tasks[0].result.balances));
   const rescheduled=await f.req('POST',path+'/research-schedules',{...schedule,firstOn:'2026-01-03',at:'11:00',enabled:false});
   assert.equal(rescheduled.nextAt,'2026-01-03T07:00:00.000Z');
   await enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,key);
   assert.equal((await f.req('GET',path+'/research-schedules')).filter((row:any)=>row.scheduleId===scheduleId).length,1);
  }
 }finally{
  globalThis.fetch=fetchOriginal;
  for(const [name,value] of Object.entries(original)){
   if(value===undefined)delete process.env[name];else process.env[name]=value;
  }
  await f.close();
 }
});
