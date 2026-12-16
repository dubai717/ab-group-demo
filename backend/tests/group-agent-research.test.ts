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
  AB_AGENTS_INPUT_USD_PER_MILLION:'1',AB_AGENTS_OUTPUT_USD_PER_MILLION:'2',AB_AGENTS_RESEARCH_SOURCE_HOSTS:'example.test'};
 const original=Object.fromEntries(Object.keys(env).map(name=>[name,process.env[name]]));
 try{
  Object.assign(process.env,env);
  await f.admin.query(await readFile('supabase/proposed/034_group_agent_research_jobs.sql','utf8'));
  const path='/api/group-agents';
  const policy=(role:string,action:string,monthlyBudgetMicros:number)=>f.req('POST',path+'/policies/'+role,{
   enabled:true,companyIds:[f.co1],actions:[action],monthlyBudgetMicros
  });
  await policy('manager','research_review',250000);
  await policy('marketer','research_draft',250000);
  const cipher=security(f.secret.key);
  const job=(id:string)=>runResearchJob(f.runtime,cipher,f.org.tenant,id);
  let calls=0,sourceReads=0,priorComparisons=0;
  globalThis.fetch=async(input,options)=>{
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
  const usage=await f.req('GET',path+'/policies');
  assert.equal(usage.find((row:any)=>row.role==='marketer').usage.calls,1);
  assert.equal(usage.find((row:any)=>row.role==='manager').usage.estimatedMicros,80);
  await policy('marketer','research_draft',0);
  const blocked=await f.req('POST',path,{...input,operationId:randomUUID()});
  await job(blocked.id);
  assert.equal((await f.req('GET',path+'/'+blocked.id)).providerFailure,'agentBudgetExceeded');
  assert.equal(calls,2);
  await policy('marketer','research_draft',250000);
  const revoked=await f.req('POST',path,{...input,operationId:randomUUID()});
  await f.req('POST',path+'/policies/marketer',{enabled:false,companyIds:[f.co1],actions:['research_draft'],monthlyBudgetMicros:250000});
  await job(revoked.id);
  assert.equal((await f.req('GET',path+'/'+revoked.id)).providerFailure,'agentDelegationRequired');
  assert.equal(calls,2);
  await policy('marketer','research_draft',250000);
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

  await policy('manager','plan_directive',250000);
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
  await job(queuedExecutive.id);
  const executivePath=path+'/'+queuedExecutive.id,planned=await f.req('GET',executivePath);
  assert.equal(planned.status,'review');
  assert.equal(planned.tasks.length,2);
  const followupCount=async()=>(await f.admin.query("select count(*)::int n from ab.tasks where source_type='collection_invoice' and source_id=$1",[invoice.id])).rows[0].n;
  assert.equal(await followupCount(),0);
  const followupUrl=executivePath+'/tasks/'+planned.tasks[0].id;
  await f.login(collector.username,collector.password);
  await f.req('POST',followupUrl,{employeeId:collectorEmployee.id},403);
  await f.login();
  const delegated=await f.req('POST',followupUrl,{employeeId:collectorEmployee.id});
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
  const tracked=await f.req('GET',executivePath);
  assert.equal(tracked.status,'completed');
  assert.equal(tracked.execution[0].state,'Completed');
  assert.equal(tracked.tasks[1].result.collectionEvidence[0].allocated,'900.000');
  assert.equal(tracked.tasks[1].result.collectionEvidence[0].attempts,1);
  assert.equal(tracked.execution[0].id,humanTaskId);
  assert.equal(tracked.tasks[1].status,'completed');
 }finally{
  globalThis.fetch=fetchOriginal;
  for(const [name,value] of Object.entries(original)){
   if(value===undefined)delete process.env[name];else process.env[name]=value;
  }
  await f.close();
 }
});
