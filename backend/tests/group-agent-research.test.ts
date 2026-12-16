import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {businessCentersFixture} from './business-centers-fixture.js';

test('marketer research stores scoped evidence and review without launching an opportunity',async()=>{
 const f=await businessCentersFixture();
 const fetchOriginal=globalThis.fetch;
 const originalKey=process.env.OPENAI_API_KEY,originalModel=process.env.AB_AGENTS_OPENAI_MODEL;
 try{
  process.env.OPENAI_API_KEY='synthetic';
  process.env.AB_AGENTS_OPENAI_MODEL='synthetic';
  let calls=0;
  globalThis.fetch=async(input,options)=>{
   if(String(input)!=='https://api.openai.com/v1/chat/completions')return fetchOriginal(input,options);
   calls++;
   const body=JSON.parse(String(options?.body));
   if(body.messages[0].content.startsWith('You are AB Group manager'))
    return Response.json({choices:[{message:{content:JSON.stringify({summary:'Review estimates',opinions:['Study assumptions']})}}]});
   const source=JSON.parse(body.messages[1].content);
   assert.equal(source.sources[0].title,'Synthetic market study');
   assert(!('companyId' in source));
   return Response.json({choices:[{message:{content:JSON.stringify({
    summary:'Synthetic demand signal',
    findings:[{finding:'Potential demand',sourceIndexes:[0]}],
    opportunities:[{name:'Synthetic opportunity',description:'Test only',fit:'In scope',currency:'AED',
     capital:'1000',revenue:'2000',profit:'500',cost:'1500',risks:'Demand risk',duration:'30 days',
     feasibility:55,priority:'medium',confidence:'low',sourceIndexes:[0],assumptions:'Synthetic estimates',
     recommendation:'Study further'}]
   })}}]});
  };
  const path='/api/group-agents';
  const input={operationId:randomUUID(),mode:'research',companyId:f.co1,text:'دراسة فرص اصطناعية',
   sources:[{title:'Synthetic market study',url:'https://example.test/study',observedOn:'2026-01-01',evidence:'Synthetic evidence'}]};
  const count=async()=>(await f.admin.query('select count(*)::int n from ab.marketing_opportunities')).rows[0].n;
  const initial=await count();
  await f.req('POST',path,{...input,companyIds:[f.co1,f.co2]},422);
  const directive=await f.req('POST',path,input);
  assert.equal(directive.status,'review');
  assert.equal(directive.research.opportunities[0].profit,'500');
  assert.deepEqual(directive.researchSources,input.sources);
  assert.deepEqual(await f.req('POST',path,input),directive);
  assert.equal(calls,2);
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
  assert.equal(await count(),initial);
 }finally{
  globalThis.fetch=fetchOriginal;
  for(const [name,value] of [['OPENAI_API_KEY',originalKey],['AB_AGENTS_OPENAI_MODEL',originalModel]] as const){
   if(value===undefined)delete process.env[name];else process.env[name]=value;
  }
  await f.close();
 }
});
