import {z} from 'zod';
import {requireOk} from './core.js';
import {LegacySourceIntake} from './legacy-source-intake.js';
import {recordBatch} from './import-lifecycle.js';

const vehicleLine=z.object({
 kind:z.literal('vehicles'),companyId:z.uuid(),fileNumber:z.string().regex(/^[1-9]\d{0,17}$/),
 customerFileNumber:z.string().regex(/^[1-9]\d{0,17}$/),
 currency:z.string().regex(/^[A-Z]{3}$/),financeType:z.enum(['group','investor','cash','bank']),
 vehicleType:z.string().min(1),status:z.enum(['Active','Pending','Terminated'])
}).catchall(z.string().max(10000));

export function registerPreparedVehicles(app:any,route:any,store:LegacySourceIntake|undefined,adapter:any,cipher:any,authorize:any){
 app.post('/api/legacy-source-intake/vehicles/:id/history',route(async(c:any,m:any,s:any,r:any)=>{
  const d=z.object({companyId:z.uuid(),manifestDigest:z.string().length(64),confirmed:z.literal(true).optional(),token:z.string().optional()}).strict().parse(r.body);
  const co=d.companyId,id=z.uuid().parse(r.params.id);
  authorize(m,co);
  requireOk(store,503,'legacyIntakeUnavailable');
  const p={tenant:s.tenant_id,actor:s.user_id,kind:'vehicles' as const};
  const source=await store.inTransaction(c).reader(p,id,d.manifestDigest);
  requireOk(source.name.endsWith('.jsonl'),422,'preparedSourceRequired');
  const state=(await c.query('select company_id,next_byte,imported_rows from ab.initial_sources where id=$1 and current_source for update',[id])).rows[0];
  requireOk(state&&(!state.company_id||state.company_id===co),409,'companyMismatch');
  const start=Number(state.next_byte),seen=new Set<string>(),batch=[];
  const buf=await source.read(start,Math.min(source.size-start,1024*1024));
  let pos=0;
  while(pos<buf.length&&batch.length<25){
   let end=buf.indexOf(10,pos);
   if(end<0){if(start+buf.length<source.size)break;end=buf.length;}
   requireOk(end>pos&&end-pos<=128*1024,422,'invalidVehicleRow');
   let raw;try{raw=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(buf.subarray(pos,end)));}catch{requireOk(false,422,'invalidVehicleRow');}
   const row=vehicleLine.parse(raw);pos=Math.min(end+1,buf.length);
   requireOk(row.companyId===co,422,'companyMismatch');
   const prepared=await adapter.prepare(c,m,co,row);
   const keys=['n:'+row.fileNumber];
   if(row.vin)keys.push('v:'+row.vin.replace(/[^a-z0-9]/gi,'').toUpperCase());
   if(row.plate)keys.push('p:'+(row.plateCode||'')+':'+row.plate.normalize('NFKC').trim().toLowerCase());
   for(const key of keys){requireOk(!seen.has(key),409,'duplicate');seen.add(key);}
   requireOk(!(await adapter.find(c,m,co,row,prepared)),409,'duplicate');
   batch.push({row,prepared});
  }
  requireOk(batch.length>0,422,'emptyBatch');
  const last=start+pos===source.size,token=cipher.digest(JSON.stringify([p,id,d.manifestDigest,start,co,batch]));
  if(!d.confirmed)return {token,last,previous:state.imported_rows,rows:batch.map(x=>x.row)};
  requireOk(d.token===token,409,'reviewLatestBatch');
  for(const {row,prepared} of batch){
   const result=await adapter.save(c,m,s,co,row,prepared,null,[]);
   if(row.status!=='Active')await c.query('update ab.vehicles set status=$1 where id=$2 and company_id=$3',[row.status,result.id,co]);
  }
  await c.query('update ab.initial_sources set company_id=$2,next_byte=$3,imported_rows=imported_rows+$4,current_source=$5 where id=$1',[id,co,start+pos,batch.length,!last]);
  await recordBatch(c,s,p.kind,id);
  return {saved:batch.length,total:state.imported_rows+batch.length,last};
 }));
}
