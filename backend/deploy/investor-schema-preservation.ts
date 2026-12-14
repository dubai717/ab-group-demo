// Exact owner-reviewed 026 function replacement only. All other functions retain strict preservation.
import type {PoolClient} from 'pg';
import {sha} from '../src/core.js';
const oldHash='1bdc3799b3dcd3e9fc60f1fcacfadba3989042346cdf89a9fdb753bf51f3cee8';
const newHash='b0034e5826235081eb1d060b48b6340f2d546dd95e9229a3c813894ee1942f59';
export async function reviewedInvestorPreservation(c:PoolClient,before:any,pending:string[]){
 if(!pending.includes('026'))return before;
 const after=(await c.query("select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,p.prosecdef sec,p.proowner::text owner from pg_proc p where p.oid='ab.investor_identity_guard()'::regprocedure")).rows[0];
 if(!after||sha(after.def)!==newHash)throw Error('INVESTOR_REVIEWED_GUARD_MISMATCH');
 const prior=before.functions.find((f:any)=>f.id===after.id);
 if(prior){
  if(sha(prior.def)!==oldHash||JSON.stringify({...after,def:prior.def})!==JSON.stringify(prior))throw Error('INVESTOR_PRIOR_GUARD_OR_PRIVILEGES_CHANGED');
 }else if(!pending.includes('017'))throw Error('INVESTOR_PRIOR_GUARD_REQUIRED');
 return {...before,functions:before.functions.filter((f:any)=>f.id!==after.id)};
}

const groupFunctions=[
 ['investor_binding_budget','236f6ea9c223e61220e93ac17c7aeb3169b6399391bb78ec36d3f612658c6eb0','540bbf44013b890c8556ee34e3a4c8223ec0e89a551641a474c17e4c8889a66c'],
 ['investor_financial_source_valid','c3270ec218cde9ac2cbda6fc3a8601301876effc96134c089369b4dbef64e993','df33249b13a3b2b87eed369658351ae4f3fd2f7b47d731533abbb9487cc0d008'],
 ['investor_registry_link_guard','b9a351cc527da3e72a62e13ae35d3111c890f7b312fd2669b08bf8ab265f14f1','3cb26ccbe7c631a06693d94e9199b1c66734c77d855cd4b585d2080fb1010545'],
] as const;
export async function reviewedGroupInvestorPreservation(c:PoolClient,before:any){
 return reviewedFunctions(c,before,groupFunctions);
}
export async function reviewedInvestorDraftPreservation(c:PoolClient,before:any){
 return reviewedFunctions(c,before,[['investor_registry_link_guard','3cb26ccbe7c631a06693d94e9199b1c66734c77d855cd4b585d2080fb1010545','337520a4752de9126d1a5d709293b09e9798de748115d95b9e193c279275827c']]);
}
async function reviewedFunctions(c:PoolClient,before:any,reviewed:readonly (readonly [string,string,string])[]){
 const functions=[...before.functions];
 for(const [name,oldHash,newHash] of reviewed){
  const after=(await c.query("select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,p.prosecdef sec,p.proowner::text owner from pg_proc p where p.oid=to_regprocedure($1)",['ab.'+name+'()'])).rows[0];
  const index=functions.findIndex(f=>f.id===after?.id),prior=functions[index];
  if(!prior||sha(prior.def)!==oldHash||sha(after.def)!==newHash||JSON.stringify({...after,def:prior.def})!==JSON.stringify(prior))
   throw Error('GROUP_INVESTOR_FUNCTION_OR_PRIVILEGES_CHANGED');
  functions[index]=after;
 }
 return {...before,functions};
}

export async function reviewedManualInvestorPreservation(c:PoolClient,before:any){
 return reviewedFunctions(c,before,[
  ['investor_approval_requires_clean_document','01df4e18614b225deef8e317b3fbf38ee51dd5717c76ef63d8de774bdd11bddb','ea4b0e692b9760a82d507d70b6f1cb05e4c60703319a4377d51a712637d5e72b'],
  ['investor_version_binding_guard','a7b04e34edc9cacaea87af6132d3c351cb49decb2156c28445e620ee3916f423','e83d74c09f9bc7bb3807c4182fee777b9614eb2acdb877b41ff4d56a557e4bf5'],
 ]);
}

export async function reviewedInvestorAmendmentPreservation(c:PoolClient,before:any){
 const after=(await c.query("select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,p.prosecdef sec,p.proowner::text owner from pg_proc p where p.oid='ab.investor_version_binding_guard()'::regprocedure")).rows[0];
 const prior=before.functions.find((f:any)=>f.id===after?.id);
 const order='ORDER BY v.effective_on DESC LIMIT 1';
 if(!prior?.def.includes(order)||JSON.stringify({...prior,def:prior.def.replace(order,'ORDER BY v.effective_on DESC, v.version DESC LIMIT 1')})!==JSON.stringify(after))
  throw Error('INVESTOR_AMENDMENT_BINDING_GUARD_CHANGED');
 return {...before,functions:before.functions.map((f:any)=>f.id===after.id?after:f)};
}

export async function reviewedVehicleInvestorPinPreservation(c:PoolClient,before:any){
 const after=(await c.query("select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,p.prosecdef sec,p.proowner::text owner from pg_proc p where p.oid='ab.investor_version_binding_guard()'::regprocedure")).rows[0];
 const prior=before.functions.find((f:any)=>f.id===after?.id);
 const declaration='DECLARE expected uuid;root uuid;BEGIN';
 const selector='ORDER BY v.effective_on DESC, v.version DESC LIMIT 1;';
 const replacement=selector+`
 SELECT r.investor_agreement_version_id INTO pinned FROM ab.investor_funding_requests f
 JOIN ab.vehicle_requests r ON r.id=f.request_id AND r.tenant_id=f.tenant_id
 WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id;
 IF pinned IS NOT NULL THEN expected:=pinned; END IF;`;
 if(!prior?.def.includes(declaration)||!prior.def.includes(selector)||JSON.stringify({...prior,
  def:prior.def.replace(declaration,'DECLARE expected uuid;root uuid;pinned uuid;BEGIN').replace(selector,replacement)})!==JSON.stringify(after))
  throw Error('VEHICLE_INVESTOR_PIN_BINDING_GUARD_CHANGED');
 return {...before,functions:before.functions.map((f:any)=>f.id===after.id?after:f)};
}

export async function reviewedCashBudgetPreservation(c:PoolClient,before:any){
 const after=(await c.query("select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,p.prosecdef sec,p.proowner::text owner from pg_proc p where p.oid='ab.investor_binding_budget()'::regprocedure")).rows[0];
 const prior=before.functions.find((f:any)=>f.id===after?.id);
 const anchor="AND o.kind='receipt';";
 const addition=anchor+`
 SELECT received+coalesce(sum(amount),0) INTO received FROM ab.investor_cash_receipts WHERE agreement_id=root AND tenant_id=NEW.tenant_id;`;
 if(!prior?.def.includes(anchor)||JSON.stringify({...prior,def:prior.def.replace(anchor,addition)})!==JSON.stringify(after))
  throw Error('INVESTOR_CASH_BUDGET_GUARD_CHANGED');
 return {...before,functions:before.functions.map((f:any)=>f.id===after.id?after:f)};
}

export async function reviewedRefundBudgetPreservation(c:PoolClient,before:any){
 const after=(await c.query("select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,p.prosecdef sec,p.proowner::text owner from pg_proc p where p.oid='ab.investor_binding_budget()'::regprocedure")).rows[0];
 const prior=before.functions.find((f:any)=>f.id===after?.id);
 const anchor="AND v.status<>'Cancelled';";
 const addition=anchor+`
 SELECT withdrawn+coalesce(sum(amount),0) INTO withdrawn FROM ab.investor_cash_refunds WHERE tenant_id=NEW.tenant_id AND agreement_id=root;`;
 if(!prior?.def.includes(anchor)||JSON.stringify({...prior,def:prior.def.replace(anchor,addition)})!==JSON.stringify(after))
  throw Error('INVESTOR_REFUND_BUDGET_GUARD_CHANGED');
 return {...before,functions:before.functions.map((f:any)=>f.id===after.id?after:f)};
}

const priorSettlement='3f0b468eeb9853b333be867f7bec263b549c0d322089298292a2296bdd501439';
const reviewedSettlement='57ed9bfe45cbbf4bca4fc108eaf3087715a6094a5a5febd80844d9f928784975';

const priorBudget='601934e797aa4176002214104398842d251801d0ff96cb164b2af22fc05546fb';
const custodyBudget='e818a71d56f0a07e812409676de20759e5a447b5a3d0e454fd1af0c0bb254a61';
async function verifyBudget(c:PoolClient,applied:boolean){
 const row=(await c.query(`select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,
  p.prosecdef sec,p.proowner::text owner from pg_proc p where p.oid='ab.investor_binding_budget()'::regprocedure`)).rows[0];
 if(!row||row.sec||sha(row.def)!==(applied?custodyBudget:priorBudget))throw Error('CUSTODY_BUDGET_MISMATCH');
 return row;
}
export async function assertPrincipalSettlementGuard(c:PoolClient,applied:boolean){
 const row=(await c.query(`select p.oid::text id,pg_get_functiondef(p.oid) def,p.proacl::text acl,
  p.prosecdef sec,p.proowner::text owner,t.relrowsecurity and g.tgenabled='O' and g.tgtype=7
  and not has_function_privilege('ab_runtime',p.oid,'EXECUTE')
  and has_table_privilege('ab_runtime',t.oid,'INSERT')
  and not has_table_privilege('ab_runtime',t.oid,'UPDATE,DELETE,TRUNCATE') as ready
  from pg_proc p join pg_trigger g on g.tgfoid=p.oid join pg_class t on g.tgrelid=t.oid
  where p.oid='ab.investor_principal_release_guard()'::regprocedure
   and t.oid='ab.investor_principal_releases'::regclass and g.tgname='investor_principal_release_guard'`)).rows[0];
 if(!row?.ready||row.sec||sha(row.def)!==(applied?reviewedSettlement:priorSettlement))
  throw Error('PRINCIPAL_SETTLEMENT_GUARD_MISMATCH');
 await verifyBudget(c,applied);
 if(applied){
  const r=await c.query(`select 1 from pg_class t where t.oid=to_regclass('ab.investor_custody')
   and t.relrowsecurity and has_table_privilege('ab_runtime',t.oid,'SELECT')
   and has_table_privilege('ab_runtime',t.oid,'INSERT') and not has_table_privilege('ab_runtime',t.oid,'UPDATE,DELETE,TRUNCATE')
   and (select count(*) from pg_trigger where tgrelid=t.oid and tgenabled='O' and tgname in ('immutable_history','check_posting'))=2`);
  if(!r.rowCount)throw Error('CUSTODY_SCHEMA_NOT_READY');
 }
 const {ready,...guard}=row;
 return guard;
}

export async function reviewedSettlementPreservation(c:PoolClient,before:any){
 const after=await assertPrincipalSettlementGuard(c,true);
 const prior=before.functions.find((f:any)=>f.id===after.id);
 if(!prior||sha(prior.def)!==priorSettlement||JSON.stringify({...prior,def:after.def})!==JSON.stringify(after))
  throw Error('PRINCIPAL_SETTLEMENT_PRIVILEGES_CHANGED');
 const budget=await verifyBudget(c,true);
 const old=before.functions.find((f:any)=>f.id===budget.id);
 if(!old||sha(old.def)!==priorBudget||JSON.stringify({...old,def:budget.def})!==JSON.stringify(budget))
  throw Error('CUSTODY_BUDGET_PRIVILEGES_CHANGED');
 return {...before,functions:before.functions.map((f:any)=>f.id===after.id?after:f.id===budget.id?budget:f)};
}
