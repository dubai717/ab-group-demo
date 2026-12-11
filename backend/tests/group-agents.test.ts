import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {vehicleFixture} from './vehicle-fixture.js';

test('owner directives keep verified record context, survive provider failure, and deduplicate replies',async()=>{
 const f=await vehicleFixture();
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
  globalThis.fetch=async(input,options)=>{
   if(String(input)!=='https://api.openai.com/v1/chat/completions')return realFetch(input,options);
   return Response.json({choices:[{message:{content:JSON.stringify({understanding:'مراجعة السجل',question:null,tasks:[
    {role:'auditor',description:'راجع إثباتات الحركات',dueOn:null}
   ]})}}]});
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
  const summary=await f.req('GET',base);
  assert.equal(summary.directives.length,3);
  const employee=await f.employee();
  await f.login(employee.username,employee.password);
  await f.req('GET',base+'/'+saved.id,undefined,403);
  await f.req('GET',base+'/context?'+new URLSearchParams(ref),undefined,403);
 }finally{
  globalThis.fetch=realFetch;
  if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;
  if(model===undefined)delete process.env.AB_AGENTS_OPENAI_MODEL;else process.env.AB_AGENTS_OPENAI_MODEL=model;
  await f.close();
 }
});
