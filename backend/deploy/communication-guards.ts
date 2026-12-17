import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {communicationPlan} from './business-centers-catalog.mjs';

function need(ok:unknown,code:string):asserts ok {if(!ok)throw Error(code);}
const checks = {
 audit_events:'ed108a82c42cb9e53fe14ba1b65b331e3359f2b1f5b7ebd8c677b72bb20e716f',
 settings:'87a366ad132474e6a6576f5ad0f88e51b927643d1266fcf20534cd82fa29e571',
};
const oldCheck="CHECK ((channel = 'internal'::text))";
const newCheck="CHECK ((((channel = 'internal'::text) AND (sender_id IS NOT NULL)) OR (channel = 'whatsapp'::text)))";

// Only these exact PostgreSQL 17 definitions can replace the two restrictive policies.
export async function checkCommunication(c:PoolClient,applied:boolean,review:boolean){
 const routines=(await c.query(`select p.prosrc,p.prosecdef,p.provolatile,p.pronargs,p.proconfig,
   pg_get_function_result(p.oid) result,l.lanname,
   p.proowner=(select relowner from pg_class where oid=to_regclass('ab.wa_settings')) owned,
   has_function_privilege('ab_runtime',p.oid,'EXECUTE') runtime,
   not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     where a.grantee<>p.proowner and (a.grantee<>'ab_runtime'::regrole or a.is_grantable)) restricted
   from pg_proc p join pg_language l on l.oid=p.prolang
   where p.pronamespace='ab'::regnamespace and p.proname='communication_review_scopes'`)).rows;
 need(routines.length===(review?1:0),'COMMUNICATION_REVIEW_COLLISION');
 if(review){
  const r=routines[0],expected=communicationPlan()[3].sql.split('$$')[1];
  need(applied&&r.prosrc===expected&&r.lanname==='sql'&&r.prosecdef&&r.provolatile==='s'&&r.pronargs===0&&
   r.result==='TABLE(tenant_id uuid, actor_id uuid)'&&String(r.proconfig)==='search_path=pg_catalog, ab'&&
   r.owned&&r.runtime&&r.restricted,'COMMUNICATION_REVIEW_DRIFT');
 }
 const policies=(await c.query("select * from pg_policies where schemaname='ab' and tablename in ('audit_events','settings') and policyname='personnel_active_actor'")).rows;
 for(const [table,hash] of Object.entries(checks)){
  const p=policies.find(p=>p.tablename===table);
  need(p?.permissive==='RESTRICTIVE'&&p.cmd==='ALL'&&String(p.roles)==='{ab_runtime}','AGENT_POLICY_SCOPE');
  need(applied?createHash('sha256').update(p.qual+'|'+p.with_check).digest('hex')===hash:
    p.qual==='ab.hr_actor_allowed()'&&p.with_check==='ab.hr_actor_allowed()','AGENT_POLICY_DRIFT');
 }
 const constraints=(await c.query("select conname,pg_get_constraintdef(oid) def from pg_constraint where conrelid='ab.communication_messages'::regclass and contype='c' and convalidated and conname in ('communication_channel','communication_messages_channel_check')")).rows;
 need(constraints.length===1&&constraints[0].conname===(applied?'communication_channel':'communication_messages_channel_check')&&constraints[0].def===(applied?newCheck:oldCheck),'COMMUNICATION_CHANNEL_DRIFT');
 const sender=(await c.query("select attnotnull from pg_attribute where attrelid='ab.communication_messages'::regclass and attname='sender_id' and not attisdropped")).rows[0];
 need(sender?.attnotnull===!applied,'COMMUNICATION_SENDER_DRIFT');
 const names=communicationPlan().flatMap(m=>m.tables);
 const tables=(await c.query(`select t.relname,t.relrowsecurity,
    has_table_privilege('ab_runtime',t.oid,'SELECT') readable,
    (select count(*)::int from pg_policy where polrelid=t.oid and polname in ('tenant_scope','personnel_active_actor')) policies
    from pg_class t where relnamespace='ab'::regnamespace and relname=any($1::text[])`,[names])).rows;
 need(tables.length===(applied?9:0)&&tables.every(t=>t.relrowsecurity&&t.readable&&t.policies===2),'WA_RLS_OR_ACCESS');
 const funcs=(await c.query("select count(*)::int n from pg_proc where pronamespace='ab'::regnamespace and proname=any($1::text[])",[Array.from(communicationPlan()[0].sql.matchAll(/CREATE OR REPLACE FUNCTION ab\.([a-z_]+)/g),m=>m[1])])).rows[0];
 need(funcs.n===(applied?6:0),'AGENT_FUNCTION_COLLISION');
 return policies;
}

// Keep the general preservation checks intact for every other object.
export async function reconcileCommunication(c:PoolClient,original:any[],structure:any){
 const policies=await checkCommunication(c,true,true);
 for(const list of [original,structure.policies]){
  for(const p of policies){
   const old=list.find((x:any)=>x.schemaname==='ab'&&x.tablename===p.tablename&&x.policyname===p.policyname);
   need(old,'MISSING_ORIGINAL_AGENT_POLICY');
   old.qual=p.qual;
   old.with_check=p.with_check;
  }
 }
 const prior=structure.constraints.find((x:any)=>x.s==='ab'&&x.t==='communication_messages'&&x.n==='communication_messages_channel_check');
 need(prior?.d===oldCheck&&prior.y==='c'&&prior.v===true,'CHANNEL_ORIGINAL_MISSING');
 prior.n='communication_channel';
 prior.d=newCheck;
}
