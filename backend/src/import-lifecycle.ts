import {z} from 'zod';
import {requireOk,sha} from './core.js';
import {audit} from './data.js';
import {intakeKinds,requireImportOwner} from './legacy-source-intake.js';

// Audit is tenant scoped, append-only and excluded from the next clean cycle.
// Never infer closure from an uploaded file or a single completed batch.
export async function importState(c:any,s:any,kind:string,lock=false){
  intakeKinds.parse(kind);
  if(lock)await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':foundation:'+kind]);
  const rows=(await c.query(`select id,action from ab.audit_events
    where tenant_id=$1 and entity_type='foundation_import' and entity_id=$2
    and action in ('foundation_import_batch','foundation_import_final') order by id`,[s.tenant_id,kind])).rows;
  return {closed:rows.some((r:any)=>r.action==='foundation_import_final'),
    batches:rows.filter((r:any)=>r.action==='foundation_import_batch').length,
    token:sha(JSON.stringify([s.tenant_id,kind,rows]))};
}
export async function ensureOpen(c:any,s:any,kind:string){
  requireOk(!(await importState(c,s,kind,true)).closed,409,'importClosed');
}
export async function recordBatch(c:any,s:any,kind:string,batch:string){
  await audit(c,s.tenant_id,s.user_id,'foundation_import_batch','foundation_import',kind,[batch]);
}
export function registerLifecycle(app:any,route:any,store:any){
  const base='/api/legacy-source-intake/:kind/lifecycle';
  app.get(base,route(async(c:any,m:any,s:any,r:any)=>{
    requireImportOwner(m);
    return importState(c,s,r.params.kind);
  }));
  app.post(base,route(async(c:any,m:any,s:any,r:any)=>{
    requireImportOwner(m);
    const kind=intakeKinds.parse(r.params.kind);
    const body=z.object({kind:z.literal(kind),token:z.string().length(64),allCompaniesReconciled:z.literal(true)}).strict().parse(r.body);
    const state=await importState(c,s,kind,true);
    if(state.closed)return state;
    requireOk(state.batches>0&&body.token===state.token,409,'reviewLatestBatch');
    const p={tenant:s.tenant_id,actor:s.user_id,kind};
    requireOk(!store||!(await store.inTransaction(c).status(p)),409,'intakePending');
    if(kind==='customers'||kind==='vehicles'){
      const table=kind==='customers'?'customer_imports':'vehicle_imports';
      requireOk(!(await c.query("select 1 from ab."+table+" where tenant_id=$1 and status='Running' limit 1",[s.tenant_id])).rowCount,409,'importRunning');
    }
    await audit(c,s.tenant_id,s.user_id,'foundation_import_final','foundation_import',kind,[state.token,'allCompaniesReconciled']);
    return importState(c,s,kind);
  }));
}
