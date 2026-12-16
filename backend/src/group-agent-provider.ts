import {z} from 'zod';

export const roles=['marketer','auditor','collector'] as const;
export const message=z.string().trim().min(1).max(4000);
export const agentPlan=z.object({
 understanding:message,
 question:message.nullable(),
 tasks:z.array(z.object({role:z.enum(roles),description:message,dueOn:z.iso.date().nullable(),companyId:z.uuid().nullable().optional(),draft:message.nullable().optional()})).max(8)
});

export const providerTimeoutMs=12000;
type FailureKind='timeout'|'network'|'http_rejected'|'response_json'|'completion_missing'|'completion_incomplete'|'plan_json'|'plan_schema';
type Diagnostic={kind?:FailureKind;elapsedMs:number;timeoutMs:number;httpStatus?:number;providerRequestId?:string;finishReason?:string};
export class ProviderFailure extends Error {
 constructor(readonly diagnostic:Diagnostic){
  super(diagnostic.kind);
 }
}
const completion=z.object({choices:z.array(z.object({
 finish_reason:z.string().nullish(),
 message:z.object({content:z.string().nullish(),refusal:z.string().nullish()})
})).min(1),usage:z.object({
 prompt_tokens:z.number().int().nonnegative(),
 completion_tokens:z.number().int().nonnegative()
}).nullish()});
const knownFinishReasons=['stop','length','content_filter','tool_calls','function_call'];

// Only the fixed provider host receives the credential. Diagnostics contain no prompts or response bodies.
export async function makePlan(messages:{author:string;text:string}[],type:string|null,companies:{id:string;name:string}[],timeoutMs=providerTimeoutMs){
 return requestTextJSON(agentPlan,managerPlanMessages(messages,type,companies),timeoutMs);
}

export function managerPlanMessages(messages:{author:string;text:string}[],type:string|null,companies:{id:string;name:string}[]){
 return [
   {role:'system',content:'You are مدير. Reply in the language of the owner. Return JSON with understanding, question (string or null), tasks (array of role, description, dueOn date or null, companyId). Pick a companyId from the supplied scope for every task. Roles are marketer, auditor, collector. Write each task description as a self-contained assignment with only the facts and language needed by its specialist. Keep other assignments out of that description. Ask for clarification when scope or a requested action cannot be determined. If a marketing offer or contract draft is requested and enough information is supplied, include editable draft text in the marketing task. External research is unavailable; ask the owner for a source or missing data. Never claim actions were executed. Do not plan payments, approvals, posting, external messages or signing. Transaction type: '+(type||'none')+'. Company scope: '+JSON.stringify(companies)},
   ...messages.map(item=>({role:item.author==='owner'?'user':'assistant',content:item.text}))
 ];
}

const previewRules={
 marketer:'Return only the requested offer draft using the supplied synthetic facts. Leave unspecified offer details as placeholders.',
 auditor:'Explain how to verify the suspected duplicate using only the supplied synthetic facts. Do not assert a duplicate is confirmed.',
 collector:'Rank the example invoices and explain the priorities using only the supplied synthetic facts.'
};
export async function previewAgentTask(role:typeof roles[number],description:string){
 return requestTextJSON(z.object({text:message}).strict(),previewAgentMessages(role,description),providerTimeoutMs);
}
export function previewAgentMessages(role:typeof roles[number],description:string){
 return [
  {role:'system',content:'You are the '+role+' specialist in a text-only simulation. '+previewRules[role]+
   ' Address only your own assignment. Omit other specialists’ work, combined summaries, and commentary outside the requested deliverable. Respond in the language of the assignment with JSON containing only a text field. No tools, record access, assignments, outreach, or posting. Never claim to have executed an action.'},
  {role:'user',content:JSON.stringify({description})}
 ];
}

export async function requestTextJSON<T>(schema:z.ZodType<T>,messages:{role:string;content:string}[],timeoutMs:number,maxCompletionTokens?:number){
 const key=process.env.OPENAI_API_KEY,model=process.env.AB_AGENTS_OPENAI_MODEL;
 if(!key||!model)return null;
 const started=performance.now();
 const signal=AbortSignal.timeout(timeoutMs);
 let response:Response|undefined;
 let finishReason:string|undefined;
 function timing():Diagnostic{
  const requestId=response?.headers.get('x-request-id');
  return {elapsedMs:Math.round(performance.now()-started),timeoutMs,httpStatus:response?.status,
   ...(requestId&&/^req_[a-z0-9]{8,96}$/i.test(requestId)?{providerRequestId:requestId}:{}),
   ...(finishReason?{finishReason}:{})};
 }
 const fail=(kind:FailureKind)=>new ProviderFailure({...timing(),kind});
 try{
  response=await fetch('https://api.openai.com/v1/chat/completions',{
   method:'POST',signal,
   headers:{authorization:'Bearer '+key,'content-type':'application/json'},
   body:JSON.stringify({model,response_format:{type:'json_object'},messages,...(maxCompletionTokens?{max_completion_tokens:maxCompletionTokens}:{})})
  });
 }catch{
  throw fail(signal.aborted?'timeout':'network');
 }
 if(!response.ok){
  // No need to read or expose error payloads that may echo request content.
  void response.body?.cancel().catch(()=>{});
  throw fail('http_rejected');
 }
 let payload:unknown;
 try{payload=await response.json();}
 catch{throw fail(signal.aborted?'timeout':'response_json');}
 const parsed=completion.safeParse(payload);
 if(!parsed.success)throw fail('completion_missing');
 const choice=parsed.data.choices[0];
 if(choice.finish_reason&&knownFinishReasons.includes(choice.finish_reason))finishReason=choice.finish_reason;
 if(choice.message.refusal||choice.finish_reason&&choice.finish_reason!=='stop')throw fail('completion_incomplete');
 if(!choice.message.content)throw fail('completion_missing');
 let json:unknown;
 try{json=JSON.parse(choice.message.content);}
 catch{throw fail('plan_json');}
 const result=schema.safeParse(json);
 if(!result.success)throw fail('plan_schema');
 return {plan:result.data,diagnostic:timing(),usage:parsed.data.usage};
}
