import {randomUUID} from 'node:crypto';
import {requireOk,security,sha} from './core.js';
import {z} from 'zod';

export const scanFields={cursor:z.string().length(64).optional(),confirmed:z.literal(true).optional(),token:z.string().max(256).optional()};
type Page={start:number,end:number,signature:string,count:number};
type Plan={scope:string,base:number,next:number,offset:number,pages:Page[],keys:string[],index:number,
 rows:number,attachments:number,empty:number,blocked:boolean,cursor?:string,token?:string};
type Request={manifestDigest:string,companyId?:string,cursor?:string,confirmed?:true,token?:string};

// Both passes use the same immutable source and permissions. A preview cursor
// cannot authorize writes. Keep the compact plan inside the existing sealed
// source state, never in customer records or a separate migration table.
export async function wholeImport(c:any,cipher:ReturnType<typeof security>,id:string,d:Request,state:any,size:number){
 const envelope=cipher.open(state.state_cipher);
 const scope=cipher.digest(JSON.stringify([id,envelope.tenant,envelope.actor,envelope.kind,d.companyId,d.manifestDigest,size]));
 const offset=Number(state.next_byte),previous=Number(state.imported_rows);
 const plan:Plan=(d.cursor||d.confirmed)?envelope.review:{
  scope,base:previous,offset,next:offset,pages:[],keys:[],index:0,rows:0,attachments:0,empty:0,blocked:false
 };
 requireOk(plan?.scope===scope,409,'reviewLatestBatch');
 if(d.confirmed){
  requireOk(!d.cursor&&!!plan.token&&plan.token===d.token&&plan.next===size&&plan.pages[plan.index]?.start===offset,409,'reviewLatestBatch');
 }else{
  requireOk(!d.token&&plan.base===previous&&plan.offset===offset&&d.cursor===plan.cursor&&plan.next<size,409,'reviewLatestBatch');
 }
 const start=d.confirmed?offset:plan.next;
 async function persist(){
  const r=await c.query('update ab.initial_sources set state_cipher=$2 where id=$1 and current_source and next_byte=$3',
    [id,cipher.seal(envelope),offset]);
  requireOk(r.rowCount===1,409,'staleImport');
 }
 async function page(end:number,signature:string,rows:any[],keys:string[],conflicts:string[]=[],attachments=0,empty=0){
  requireOk(end>start&&end<=size&&rows.length>0,409,'invalidPage');
  const last=end===size;
  const totals=()=>({expected:plan.base+plan.rows,attachments:plan.attachments,empty:plan.empty});
  if(!d.confirmed){
   const seen=new Set(plan.keys);
   for(const key of keys){
    const hash=sha(key);
    requireOk(!seen.has(hash),409,'duplicate');seen.add(hash);
   }
   plan.keys=last?[]:[...seen];
   plan.blocked ||= conflicts.length>0;
   plan.next=end;plan.rows+=rows.length;plan.attachments+=attachments;plan.empty+=empty;
   plan.pages.push({start,end,signature,count:rows.length});
   plan.cursor=last?undefined:cipher.digest(randomUUID());
   if(last&&!plan.blocked)plan.token=cipher.digest(JSON.stringify([scope,plan.base,plan.pages]));
   envelope.review=plan;
   await persist();
   return {saved:undefined,total:undefined,rows,conflicts,previous,last,token:plan.token,cursor:plan.cursor,progress:Math.floor(100*end/size),...totals()};
  }
  const approved=plan.pages[plan.index];
  requireOk(!conflicts.length&&approved.signature===signature&&approved.end===end&&approved.count===rows.length&&
   last===(plan.index===plan.pages.length-1)&&(!last||previous+rows.length===plan.base+plan.rows),409,'reviewLatestBatch');
  plan.index++;
  if(last)delete envelope.review;
  await persist(); // same transaction as inserts, audit and next_byte
  return {rows:[],cursor:undefined,token:undefined,saved:rows.length,total:previous+rows.length,last,progress:Math.floor(100*end/size),...totals()};
 }
 return {start,page};
}
