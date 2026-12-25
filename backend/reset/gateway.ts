import {isOwnerIdentity} from '../src/owner-identity.js';
// Render only queues reviewed Actions jobs. No administrative SQL connection in this module.
import {Pool} from 'pg';import {randomUUID} from 'node:crypto';import {security,transaction,requireOk,ApiError} from '../src/core.js';import {ResetWorker} from '../src/reset-control.js';import {ControlStore,markerPath} from './remote-control.js';import {publicPlan,projectHash} from './plan.js';
export function actionsGateway(pool:Pool,key:string,token:string,store:ControlStore,request:typeof fetch=fetch):ResetWorker{
 const cipher=security(key);const dispatch=async(mode:'preview'|'execute',id:string)=>{requireOk(/^[a-f0-9-]{36}$/.test(id),422,'invalidId');const r=await request('https://api.github.com/repos/dubai717/ab-group-demo/actions/workflows/reset-test-database.yml/dispatches',{method:'POST',headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json','content-type':'application/json'},body:JSON.stringify({ref:'staging/ab-group-test',inputs:{mode,request_id:id}}),redirect:'error',signal:AbortSignal.timeout(15000)});if([400,401,403,404,422].includes(r.status))throw new ApiError(503,'resetDispatchRejected');requireOk(r.status===204,503,'resetDispatchFailed');await r.body?.cancel();};
 return {async preview(who){
  let pending:any;const saved=await transaction(pool,who.tenant,who.owner,async c=>{const actor=(await c.query('select id,role_id,status from ab.users where id=$1',[who.owner])).rows[0];requireOk(actor?.status==='Active'&&actor.role_id==='owner'&&isOwnerIdentity(who.tenant,actor.id),403,'denied');const row=(await c.query("select value from ab.settings where key='reset-latest-plan'")).rows[0];if(row)return cipher.open(row.value.sealed);});
  if(saved&&saved.projectHash===projectHash&&Date.parse(saved.expiresAt)>Date.now())return publicPlan(saved);
  await transaction(pool,who.tenant,who.owner,async c=>{const old=(await c.query("select value from ab.settings where key='reset-preview-pending' for update")).rows[0]?.value;if(old&&old.status!=='FailedNoChanges'&&Date.parse(old.at)>Date.now()-600000){pending=old;return;}pending={id:randomUUID(),at:new Date().toISOString()};await c.query("insert into ab.settings values($1,'reset-preview-pending',$2) on conflict(tenant_id,key)do update set value=excluded.value",[who.tenant,pending]);await c.query('insert into ab.settings values($1,$2,$3)',[who.tenant,'reset-preview:'+pending.id,{sealed:cipher.seal({owner:who.owner,tenant:who.tenant,id:pending.id,expires:Date.now()+300000})}]);pending.dispatch=true;});
  if(pending.dispatch)await dispatch('preview',pending.id);
  return {ownerId:who.owner,fingerprint:'0'.repeat(64),createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),target:'original-staging',counts:{},retained:['owner'],backupVerified:false,restoreVerified:false,canExecute:false,blockers:['preview-building-retry-after-job-completes']};
 },async submit(r){await dispatch('execute',r.id);}};
}
export function installMaintenance(app:any,store:ControlStore){
 let last:any;const active=async()=>{try{const m=await store.get(markerPath);if(!m)return false;requireOk(m.format==='AB-RESET-CONTROL-1'&&m.project===projectHash,503,'invalidResetMarker');last=m;return m.active===true;}catch{throw new ApiError(503,'resetControlUnavailable');}};
 app.addHook('preHandler',async(req:any)=>{if(req.url.startsWith('/api/')&&!['/api/health','/api/release','/api/reset-capability','/api/reset-test-database/status'].includes(req.url)){requireOk(!(await active()),503,'maintenance');}});
 return active;
}
