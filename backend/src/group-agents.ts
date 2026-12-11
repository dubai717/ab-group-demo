import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {audit} from './data.js';
import {vehicleRight} from './vehicle-domain.js';
import {ledgerRights} from './ledger-domain.js';
import {createCollectionFollowupTask} from './collection-followup.js';
import {financeRight} from './finance.js';
import {contractingRight} from './contracting-access.js';

const prefix='group-agent-directive:';
const roles=['marketer','auditor','collector'] as const;
const reference=z.object({type:z.enum(['vehicle-request','invoice']),id:z.uuid()}).strict();
const companiesInput=z.array(z.uuid()).min(1).max(20).optional();
const message=z.string().trim().min(1).max(4000);
const plan=z.object({
 understanding:message,
 question:message.nullable(),
 tasks:z.array(z.object({role:z.enum(roles),description:message,dueOn:z.iso.date().nullable(),companyId:z.uuid().nullable().optional()})).max(8)
});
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

async function makePlan(messages:any[],type:string|null,companies:{id:string;name:string}[]){
 const key=process.env.OPENAI_API_KEY,model=process.env.AB_AGENTS_OPENAI_MODEL;
 if(!key||!model)return null;
 const response=await fetch('https://api.openai.com/v1/chat/completions',{
  method:'POST',signal:AbortSignal.timeout(12000),
  headers:{authorization:'Bearer '+key,'content-type':'application/json'},
  body:JSON.stringify({model,response_format:{type:'json_object'},messages:[
   {role:'system',content:'You are مدير. Reply in the language of the owner. Return JSON with understanding, question (string or null), tasks (array of role, description, dueOn date or null, companyId). Pick a companyId from the supplied scope for every task. Roles are marketer, auditor, collector. Ask for clarification when scope or a requested action cannot be determined. Never claim actions were executed. Do not plan payments, approvals, posting, external messages or signing. Transaction type: '+(type||'none')+'. Company scope: '+JSON.stringify(companies)},
   ...messages.map(item=>({role:item.author==='owner'?'user':'assistant',content:item.text}))
  ]})
 });
 if(!response.ok)throw Error('providerUnavailable');
 const result=await response.json() as any;
 return plan.parse(JSON.parse(result.choices[0].message.content));
}

export function registerGroupAgents(app:any,call:any,cipher:any,createOpportunity:any){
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
   on conflict(tenant_id,key) do update set value=excluded.value`,[s.tenant_id,prefix+d.id,{encrypted:cipher.seal(d),ownerId:s.user_id,updatedAt:d.updatedAt}]);
 }
 async function note(c:any,s:any,d:any,event:string,role:keyof typeof identities,taskId?:string,companyId=d.companyId){
  await audit(c,s.tenant_id,s.user_id,event,'group_agent_directive',d.id,[
   'service:group-agents/'+role,'agent:'+identities[role],'owner:'+s.user_id,
   ...(companyId?['company:'+companyId]:[]),...(taskId?['task:'+taskId]:[])
  ]);
 }
 async function progress(c:any,m:any,s:any,d:any){
  if(!d.companyIds.length){
   d.status='waiting';d.messages.push({author:'manager',text:'حدد الشركة المعنية لإكمال التوجيه.'});return;
  }
  let proposed;
  try{proposed=await makePlan(d.messages,d.reference?.type||null,d.companyIds.map((id:string)=>company(m,id)));}
  catch{d.status='provider-unavailable';return;}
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
 app.get('/api/group-agents/context',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);return resolve(c,m,reference.parse(req.query));
 }));
 app.get('/api/group-agents/:id',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);return record(c,m,s,z.uuid().parse(req.params.id));
 }));
 app.post('/api/group-agents',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const input=z.object({operationId:z.uuid(),text:message,companyIds:companiesInput,companyId:z.uuid().optional(),reference:reference.optional()}).strict().parse(req.body);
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
  const now=new Date().toISOString();
  const d={id:input.operationId,fingerprint:cipher.digest(JSON.stringify(input)),companyId,companyIds,ownerId:s.user_id,
   reference:linked,createdAt:now,updatedAt:now,status:'received',messages:[{author:'owner',text:input.text}],tasks:[],understanding:null,result:null,replies:{}};
  await note(c,s,d,'group_agent_directive_created','manager');
  await progress(c,m,s,d);
  await save(c,s,d);return d;
 }));
 app.post('/api/group-agents/:id/tasks/:taskId',call(async(c:any,m:any,s:any,req:any)=>{
  allowed(m,s);
  const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
  const task=d.tasks.find((item:any)=>item.id===z.uuid().parse(req.params.taskId));
  requireOk(task&&d.companyIds.includes(task.companyId),404,'notFound');
  if(task.status==='completed')return d;
  requireOk(task.status==='proposed',409,'taskNotReady');
  const meta={directiveId:d.id,taskId:task.id,service:'group-agents/'+task.role};
  let result;
  if(task.role==='collector'){
   const input=z.object({employeeId:z.uuid()}).strict().parse(req.body);
   requireOk(d.reference?.type==='invoice',422,'invoiceReferenceRequired');
   const scoped=await resolve(c,m,d.reference);
   requireOk(scoped.company.id===task.companyId,404,'notFound');
   const followup=await createCollectionFollowupTask(c,m,s,cipher,{
    invoiceId:scoped.id,employeeId:input.employeeId,dueOn:task.dueOn||undefined
   },meta);
   result={text:'تم تسجيل متابعة التحصيل.',recordId:followup.id};
  }else if(task.role==='marketer'){
   const input=z.object({prospectId:z.uuid(),title:message,source:message.optional()}).strict().parse(req.body);
   const opportunity=await createOpportunity(c,m,s,{
    prospectId:input.prospectId,title:input.title,assignedUserId:s.user_id,estimatedValue:'0',
    currency:'AED',...(task.dueOn?{nextAt:task.dueOn+'T09:00:00+04:00'}:{}),notes:input.source||''
   },{...meta,companyId:task.companyId});
   result={text:'تم تسجيل الفرصة للمراجعة.',recordId:opportunity.id};
  }else{
   z.object({}).strict().parse(req.body);
   requireOk(task.role==='auditor'&&financeRight(m,'finance_view',task.companyId),403,'denied');
   const rows=(await c.query(`select id,kind,reference from ab.finance_operations
    where tenant_id=$1 and company_id=$2 and status='Approved' and document_version_id is null
    order by effective_on desc,id limit 50`,[s.tenant_id,task.companyId])).rows;
   result={text:rows.length?'حركات مالية معتمدة دون مستند مرفق. راجع الإثباتات قبل اتخاذ إجراء.':'لم تظهر حركات معتمدة بلا مستند مرفق.',
    material:rows.length>0,findings:rows};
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
  const input=z.object({operationId:z.uuid(),text:message.optional(),companyIds:companiesInput,companyId:z.uuid().optional()}).strict().parse(req.body);
  const d=await record(c,m,s,z.uuid().parse(req.params.id),true);
  const fingerprint=cipher.digest(JSON.stringify(input));
  if(d.replies[input.operationId]){
   requireOk(d.replies[input.operationId]===fingerprint,409,'idempotencyConflict');return d;
  }
  requireOk(d.messages.length<40,409,'directiveMessageLimit');
  requireOk(input.text||input.companyId||input.companyIds||d.status.startsWith('provider-'),422,'replyRequired');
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
