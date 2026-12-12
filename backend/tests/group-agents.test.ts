import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {businessCentersFixture} from './business-centers-fixture.js';

test('owner directives keep verified record context, survive provider failure, and deduplicate replies',async()=>{
 const f=await businessCentersFixture();
 const key=process.env.OPENAI_API_KEY,model=process.env.AB_AGENTS_OPENAI_MODEL,realFetch=globalThis.fetch;
 try{
  delete process.env.OPENAI_API_KEY;
  const record=await f.request();
  const ref={type:'vehicle-request',id:record.id};
  const base='/api/group-agents';
  const context=await f.req('GET',base+'/context?'+new URLSearchParams(ref));
  assert.equal(context.company.id,f.co1);
  assert.equal(context.number,String(record.requestNumber));
  const input={operationId:randomUUID(),text:'راجع الطلب التجريبي',reference:ref};
  const saved=await f.req('POST',base,input);
  assert.equal(saved.status,'provider-unconfigured');
  assert.deepEqual(await f.req('POST',base,input),saved);
  const manual=await f.req('POST',base,{operationId:randomUUID(),text:'تابع المهمة'});
  assert.equal(manual.status,'waiting');
  process.env.OPENAI_API_KEY='synthetic-test-key';
  process.env.AB_AGENTS_OPENAI_MODEL='synthetic-test-model';
  globalThis.fetch=async(input,options)=>{
   if(String(input)!=='https://api.openai.com/v1/chat/completions')return realFetch(input,options);
   return new Response('{}',{status:503});
  };
  const failed=await f.req('POST',base+'/'+saved.id+'/reply',{operationId:randomUUID()});
  assert.equal(failed.status,'provider-unavailable');
  let tasks=[{role:'auditor',description:'راجع إثباتات الحركات',dueOn:null as string|null,companyId:undefined as string|undefined}];
  globalThis.fetch=async(input,options)=>{
   if(String(input)!=='https://api.openai.com/v1/chat/completions')return realFetch(input,options);
   return Response.json({choices:[{message:{content:JSON.stringify({understanding:'مراجعة السجل',question:null,tasks})}}]});
  };
  const reply={operationId:randomUUID(),companyId:f.co2,text:'الشركة الثانية'};
  const resumed=await f.req('POST',base+'/'+manual.id+'/reply',reply);
  assert.equal(resumed.tasks[0].companyId,f.co2);
  assert.deepEqual(await f.req('POST',base+'/'+manual.id+'/reply',reply),resumed);
  const vehicle=await f.register(record.id);
  await f.fund(record.id);
  await f.contract(vehicle.id,{serviceMonthly:'0'});
  const invoice=(await f.read(vehicle.id)).invoices.find((row:any)=>row.kind==='finance');
  const invoiceDirective=await f.req('POST',base,{operationId:randomUUID(),text:'راجع الفاتورة',
   reference:{type:'invoice',id:invoice.id}});
  assert.equal(invoiceDirective.reference.company.id,f.co1);
  assert.equal(invoiceDirective.reference.number,String(invoice.invoiceNumber));
  assert.match(invoiceDirective.reference.url,/agent-record=invoice/);
  const taskUrl=base+'/'+invoiceDirective.id+'/tasks/'+invoiceDirective.tasks[0].id;
  await f.req('POST',taskUrl,{action:'approve-payment'},422);
  const result=await f.req('POST',taskUrl,{});
  assert.equal(result.status,'completed');
  assert.deepEqual(await f.req('POST',taskUrl,{}),result);
  await f.req('POST','/api/marketing/enable',{enabled:true});
  const prospect=await f.req('POST','/api/marketing/prospects',{companyId:f.co1,nameAr:'شركة اختبار',nameEn:'Synthetic agency prospect'});
  const other=await f.req('POST','/api/marketing/prospects',{companyId:f.co2,nameAr:'شركة أخرى',nameEn:'Other synthetic agency prospect'});
  tasks=[{role:'marketer',description:'سجل فرصة',dueOn:null,companyId:f.co1},
   {role:'auditor',description:'راجع إثباتات الشركة الثانية',dueOn:null,companyId:f.co2}];
  const multi=await f.req('POST',base,{operationId:randomUUID(),text:'تابع الشركتين',companyIds:[f.co1,f.co2]});
  assert.deepEqual(multi.tasks.map((row:any)=>row.companyId),[f.co1,f.co2]);
  const marketUrl=base+'/'+multi.id+'/tasks/'+multi.tasks[0].id;
  await f.req('POST',marketUrl,{prospectId:other.id,title:'Outside scope'},404);
  const marketed=await f.req('POST',marketUrl,{prospectId:prospect.id,title:'Synthetic opportunity',source:'Synthetic source'});
  assert.equal(marketed.tasks[0].status,'completed');
  const opportunity=(await f.admin.query('select company_id from ab.marketing_opportunities where id=$1',[marketed.tasks[0].result.recordId])).rows[0];
  assert.equal(opportunity.company_id,f.co1);
  tasks=tasks.slice(0,1);
  const newLead=await f.req('POST',base,{operationId:randomUUID(),text:'جهة جديدة',companyId:f.co1});
  const newLeadTask=base+'/'+newLead.id+'/tasks/'+newLead.tasks[0].id;
  const newOpportunity=await f.req('POST',newLeadTask,{title:'Synthetic new lead',
   prospect:{nameAr:'جهة جديدة تجريبية',nameEn:'New fictional lead'},source:'Owner supplied synthetic data'});
  assert.equal(newOpportunity.status,'completed');
  const employeeRecord=await f.req('POST','/api/personnel/employees',{companyId:f.co1,userId:f.org.user,nameAr:'محصل تجريبي',nameEn:'Synthetic collector',jobTitle:'Collections',hiredOn:'2025-01-01'});
  tasks=[{role:'collector',description:'تابع تحصيل الفاتورة',dueOn:null,companyId:f.co1}];
  const collection=await f.req('POST',base,{operationId:randomUUID(),text:'أنشئ متابعة',reference:{type:'invoice',id:invoice.id}});
  const collectionUrl=base+'/'+collection.id+'/tasks/'+collection.tasks[0].id;
  await f.req('POST',collectionUrl,{employeeId:randomUUID()},403);
  const handled=await f.req('POST',collectionUrl,{employeeId:employeeRecord.id});
  const created=(await f.admin.query('select employee_id,source_type,source_id from ab.tasks where id=$1',[handled.tasks[0].result.recordId])).rows[0];
  assert.deepEqual(created,{employee_id:employeeRecord.id,source_type:'collection_invoice',source_id:invoice.id});
  const third=await f.req('POST','/api/companies',{arabicName:'شركة اختبار ثالثة',englishName:'Third synthetic company',tradeLicenseNumber:randomUUID(),status:'Active'});
  const reportInput={operationId:randomUUID(),mode:'report',companyIds:[f.co1,f.co2,third.id],text:'تقرير فقط'};
  const report=await f.req('POST',base,reportInput);
  assert.equal(report.status,'completed');
  assert.deepEqual(report.tasks,[]);
  assert.deepEqual(report.report.companies.map((co:any)=>co.id),[f.co1,f.co2,third.id]);
  assert(report.report.companies[0].receivables.some((row:any)=>Number(row.outstanding)>0));
  assert(report.report.companies[0].openTasks>=1);
  assert.equal(report.report.companies[1].openTasks,0);
  assert.deepEqual(await f.req('POST',base,reportInput),report);
  const conversion=await f.req('POST',base+'/'+multi.id+'/reply',{operationId:randomUUID(),mode:'report'});
  assert.equal(conversion.mode,'report');
  await f.req('POST',marketUrl,{prospectId:prospect.id,title:'Must not execute'},409);
  const previewTexts={
   marketer:'مسودة عرض لتوفير ثلاث مركبات',
   auditor:'قارن مرجع الإيداع ومبلغ 1000 درهم وتاريخ القيد بكشف البنك',
   collector:'ابدأ بفاتورة 800 درهم المتأخرة 15 يومًا، ثم 300 درهم المتأخرة 3 أيام'
  };
  const previewAssignments={
   marketer:'اكتب مسودة عرض لتوفير ثلاث مركبات لعميل تجريبي',
   auditor:'اشرح التحقق من ظهور إيداع تجريبي بقيمة 1000 درهم مرتين بالمرجع نفسه',
   collector:'رتّب أولوية فاتورة 800 درهم متأخرة 15 يومًا وفاتورة 300 درهم متأخرة 3 أيام'
  };
  tasks=(Object.keys(previewAssignments) as (keyof typeof previewAssignments)[]).map(role=>({
   role,description:previewAssignments[role],dueOn:null,companyId:f.co1
  }));
  const draft=await f.req('POST',base,{operationId:randomUUID(),text:'بيانات اصطناعية: ثلاث مركبات، إيداع 1000 مكرر، فاتورتان 800 و300',companyId:f.co1});
  const called:string[]=[];
  globalThis.fetch=async(input,options)=>{
   if(String(input)!=='https://api.openai.com/v1/chat/completions')return realFetch(input,options);
   const payload=JSON.parse(String(options?.body));
   const role=(Object.keys(previewTexts) as (keyof typeof previewTexts)[]).find(r=>payload.messages[0].content.startsWith('You are the '+r+' specialist'));
   assert(role);
   assert.deepEqual(JSON.parse(payload.messages[1].content),{description:previewAssignments[role]});
   called.push(role);
   return Response.json({choices:[{message:{content:JSON.stringify({text:previewTexts[role]})}}]});
  };
  const counts=()=>f.admin.query('select (select count(*) from ab.tasks) tasks,(select count(*) from ab.marketing_opportunities) opportunities,(select count(*) from ab.finance_entries) postings').then(r=>r.rows);
  const before=await counts(),previewUrl=base+'/'+draft.id+'/preview',previewInput={operationId:randomUUID()};
  const preview=await f.req('POST',previewUrl,previewInput);
  assert.deepEqual(called.sort(),Object.keys(previewTexts).sort());
  assert.deepEqual(preview.preview.results.map((r:any)=>[r.agent,r.status,r.text]),[
   ['مسوق','completed',previewTexts.marketer],['مدقق','completed',previewTexts.auditor],['محصل','completed',previewTexts.collector]
  ]);
  assert.deepEqual(preview.tasks,draft.tasks);
  assert(preview.tasks.every((task:any)=>task.status==='proposed'));
  assert.deepEqual(await counts(),before);
  assert.deepEqual(await f.req('POST',previewUrl,previewInput),preview);
  assert.equal(called.length,3);
  const activity=(await f.admin.query("select action,fields from ab.audit_events where entity_id=$1 and action like 'group_agent_preview_%'",[draft.id])).rows;
  assert.equal(activity.filter(row=>row.action==='group_agent_preview_requested').length,1);
  assert.equal(activity.filter(row=>row.action==='group_agent_preview_completed').length,3);
  assert(activity.every(row=>row.fields.includes('preview:'+preview.preview.id)));
  assert.deepEqual(activity.filter(row=>row.action==='group_agent_preview_completed').map(row=>row.fields.find((field:string)=>field.startsWith('agent:'))).sort(),['agent:محصل','agent:مدقق','agent:مسوق'].sort());
  await f.req('POST',base+'/'+report.id+'/preview',{operationId:randomUUID()},409);
  const summary=await f.req('GET',base);
  assert.equal(summary.directives.length,8);
  const employee=await f.employee();
  await f.login(employee.username,employee.password);
  await f.req('GET',base+'/'+saved.id,undefined,403);
  await f.req('POST',previewUrl,{operationId:randomUUID()},403);
  await f.req('GET',base+'/context?'+new URLSearchParams(ref),undefined,403);
 }finally{
  globalThis.fetch=realFetch;
  if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;
  if(model===undefined)delete process.env.AB_AGENTS_OPENAI_MODEL;else process.env.AB_AGENTS_OPENAI_MODEL=model;
  await f.close();
 }
});
