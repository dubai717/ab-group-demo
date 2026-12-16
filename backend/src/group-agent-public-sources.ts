import {z} from 'zod';
import {researchSources} from './group-agent-research.js';

type Source=z.infer<typeof researchSources>[number];
export const maxSourceBytes=4096;

function approvedUrl(value:string|undefined,allowed:Set<string>){
 if(!value)return null;
 const url=new URL(value);
 // Only operator-pinned HTTPS origins. Provider credentials never enter this request.
 return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&allowed.has(url.hostname)?url:null;
}

export async function refreshResearchSources(sources:Source[]){
 const hosts=new Set((process.env.AB_AGENTS_RESEARCH_SOURCE_HOSTS||'').split(',')
  .map(host=>host.trim().toLowerCase()).filter(host=>/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(host)));
 return Promise.all(sources.map(async source=>{
  if(!source.refreshFromUrl)return source;
  const url=approvedUrl(source.url,hosts);
  if(!url)return {...source,refreshStatus:'sourceNotApproved'};
  try{
   const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(4500),
    headers:{accept:'text/plain, application/json'}});
   const type=response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
   if(!response.ok||!response.body||!['text/plain','application/json'].includes(type||'')){
    await response.body?.cancel();
    return {...source,refreshStatus:'sourceUnavailable'};
   }
   const reader=response.body.getReader();
   const chunks=[];
   let remaining=maxSourceBytes;
   while(remaining>0){
    const {value,done}=await reader.read();
    if(done)break;
    const part=value.subarray(0,remaining);
    chunks.push(part);
    remaining-=part.byteLength;
   }
   if(remaining===0)await reader.cancel();
   const excerpt=Buffer.concat(chunks).toString('utf8').trim();
   if(!excerpt)return {...source,refreshStatus:'sourceUnavailable'};
   return {...source,externalExcerpt:excerpt,checkedAt:new Date().toISOString(),refreshStatus:'refreshed'};
  }catch{return {...source,refreshStatus:'sourceUnavailable'};}
 }));
}
