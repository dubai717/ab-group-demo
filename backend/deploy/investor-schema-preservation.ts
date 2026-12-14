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
