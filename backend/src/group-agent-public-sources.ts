import {z} from 'zod';
import {researchSources} from './group-agent-research.js';

type Source=z.infer<typeof researchSources>[number];
export const maxSourceBytes=4096;
export const maxDiscoveredSources=3;
const publicFeed=z.object({items:z.array(z.object({
 url:z.string().max(2048),
 title:z.string().trim().min(1).max(200),
 summary:z.string().max(1500).optional(),
 content_text:z.string().max(1500).optional()
})).max(100)});

function allowedHosts(){
 return new Set((process.env.AB_AGENTS_RESEARCH_SOURCE_HOSTS||'').split(',')
  .map(host=>host.trim().toLowerCase()).filter(host=>/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(host)));
}
function approvedUrl(value:string|undefined,allowed:Set<string>){
 if(!value||value.length>2048)return null;
 try{
  const url=new URL(value);
  return url.href.length<=2048&&url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&allowed.has(url.hostname)?url:null;
 }catch{return null;}
}
export function discoveryEnabled(){
 return !!approvedUrl(process.env.AB_AGENTS_RESEARCH_DISCOVERY_FEED,allowedHosts());
}

async function readExcerpt(url:URL,limit:number,accept:string){
 try{
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(4500),headers:{accept}});
  const type=response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if(!response.ok||!response.body||!accept.split(', ').includes(type||'')){
   await response.body?.cancel();
   return null;
  }
  const reader=response.body.getReader(),chunks=[];
  let remaining=limit;
  while(remaining>0){
   const {value,done}=await reader.read();
   if(done)break;
   const part=value.subarray(0,remaining);
   chunks.push(part);
   remaining-=part.byteLength;
  }
  if(remaining===0)await reader.cancel();
  return Buffer.concat(chunks).toString('utf8').trim()||null;
 }catch{return null;}
}

export async function refreshResearchSources(sources:Source[]){
 const hosts=allowedHosts();
 const refreshed=await Promise.all(sources.map(async source=>{
  if(!source.refreshFromUrl)return source;
  const url=approvedUrl(source.url,hosts);
  if(!url)return {...source,refreshStatus:'sourceNotApproved'};
  const excerpt=await readExcerpt(url,maxSourceBytes,'text/plain, application/json');
  if(!excerpt)return {...source,refreshStatus:'sourceUnavailable'};
  return {...source,externalExcerpt:excerpt,checkedAt:new Date().toISOString(),refreshStatus:'refreshed'};
 }));
 const feed=approvedUrl(process.env.AB_AGENTS_RESEARCH_DISCOVERY_FEED,hosts);
 if(!feed)return refreshed;
 const raw=await readExcerpt(feed,32768,'application/json, application/feed+json');
 if(!raw)return refreshed;
 let payload:unknown;
 try{payload=JSON.parse(raw);}catch{return refreshed;}
 const parsed=publicFeed.safeParse(payload);
 if(!parsed.success)return refreshed;
 const seen=new Set(sources.map(source=>source.url)),discovered=[];
 const checkedAt=new Date().toISOString();
 for(const item of parsed.data.items){
  const url=approvedUrl(item.url,hosts)?.href,evidence=(item.summary||item.content_text||'').trim();
  if(!url||seen.has(url)||!evidence)continue;
  seen.add(url);
  discovered.push({title:item.title,url,evidence,observedOn:checkedAt.slice(0,10),checkedAt,
   discoveredFrom:feed.href,refreshStatus:'discovered'});
  if(discovered.length===maxDiscoveredSources)break;
 }
 return [...refreshed,...discovered];
}
