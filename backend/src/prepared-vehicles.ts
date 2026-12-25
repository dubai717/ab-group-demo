import {audit} from './data.js';
import {requireImportOwner} from './legacy-source-intake.js';
import {indexImport,retainedFile,summaries} from './retained.js';
import {sectionPage} from './section-package.js';
import {wholeImport,scanFields} from './whole-import.js';
import {z} from 'zod';
import {requireOk} from './core.js';
import {LegacySourceIntake} from './legacy-source-intake.js';
import {recordBatch} from './import-lifecycle.js';

// References come from the legacy transfer log, never a sale or funding request.
export function ownerEvents(entry:any,number:string){
 const text=(value:any)=>String(value?.$accessDate??value?.$accessBigInt??(['number','string'].includes(typeof value)?value:''));
 const events=entry.retainedOwnerEvents??[];
 requireOk(Array.isArray(events),422,'invalidHistoricalRow');
 return events.map((x:any)=>{
  requireOk(x&&typeof x==='object'&&!Array.isArray(x),422,'invalidHistoricalRow');
  const ref=text(x.vehicleFileNumber??x.vehicleNumber??x.vehicleId);
  requireOk(!ref||ref===number,422,'invalidHistoricalRow');
  return {from:text(x.fromCustomerFileNumber??x.fromOwnerFileNumber??x.previousCustomerFileNumber??x.fromCustomerId??x.fromOwner??x.from),
   to:text(x.toCustomerFileNumber??x.toOwnerFileNumber??x.newCustomerFileNumber??x.toCustomerId??x.toOwner??x.to??x.customerFileNumber),
   on:text(x.transferDate??x.effectiveOn??x.date??x.startDate??x.fromDate),end:text(x.endDate??x.toDate),
   reference:text(x.reference??x.transferNumber??x.id)};
 });
}
const vehicleLine=z.object({
 kind:z.literal('vehicles'),companyId:z.uuid(),fileNumber:z.string().regex(/^[1-9]\d{0,17}$/),
 customerFileNumber:z.string().regex(/^[1-9]\d{0,17}$/),
 currency:z.string().regex(/^[A-Z]{3}$/),financeType:z.enum(['group','investor','cash','bank']),
 vehicleType:z.string().min(1),status:z.enum(['Active','Pending','Terminated'])
}).catchall(z.string().max(10000));

export function registerPreparedVehicles(app:any,route:any,store:LegacySourceIntake|undefined,adapter:any,cipher:any,authorize:any){
 // Incomplete registrations have no legal operational foreign key.
 // Keep their file index within the sealed owner-only source (RLS).
 async function historical(c:any,m:any,s:any){
  requireImportOwner(m);
  const sources=await c.query("select id,state_cipher from ab.initial_sources where tenant_id=$1 and actor_id=$2 and kind='vehicles' and imported_rows>0",[s.tenant_id,s.user_id]);
  return sources.rows.flatMap((x:any)=>{
   const state=cipher.open(x.state_cipher);
   requireOk(state.tenant===s.tenant_id&&state.actor===s.user_id&&state.kind==='vehicles'&&state.id===x.id&&state.state==='sealed',409,'invalidSource');
   return Object.values(state.historyFiles||{});
  });
 }
 app.get('/api/vehicle-history-files',route(async(c:any,m:any,s:any)=>{
  const rows=await historical(c,m,s);
  for(const x of rows)if(x.row.companyId)adapter.need(m,'view',x.row.companyId);
  return {rows:rows.map((x:any)=>({...x.row,branch:x.branch,ownershipHistory:x.ownershipHistory,raw:x.raw,files:summaries(x.documents)}))};
 }));
 app.get('/api/vehicle-history-files/:number/files/:file',route(async(c:any,m:any,s:any,r:any)=>{
  const number=vehicleLine.shape.fileNumber.parse(r.params.number);
  const x=(await historical(c,m,s)).find((x:any)=>x.row.fileNumber===number);
  requireOk(x,404,'notFound');
  if(x.row.companyId)adapter.need(m,'view',x.row.companyId);
  const result=await retainedFile(store,s.tenant_id,'vehicles',x.documents,r.params.file,adapter.scanner);
  await audit(c,s.tenant_id,s.user_id,'vehicle_file_read','vehicle_history',number,['file']);
  return result;
 }));
 app.post('/api/legacy-source-intake/vehicles/:id/history',route(async(c:any,m:any,s:any,r:any)=>{
  const d=z.object({companyId:z.uuid(),manifestDigest:z.string().length(64),...scanFields}).strict().parse(r.body);
  const co=d.companyId,id=z.uuid().parse(r.params.id);
  authorize(m,co);
  requireOk(store,503,'legacyIntakeUnavailable');
  const p={tenant:s.tenant_id,actor:s.user_id,kind:'vehicles' as const};
  const source=await store.inTransaction(c).reader(p,id,d.manifestDigest);
  const state=(await c.query('select state_cipher,company_id,next_byte,imported_rows from ab.initial_sources where id=$1 and current_source for update',[id])).rows[0];
  requireOk(state&&(!state.company_id||state.company_id===co),409,'companyMismatch');
  const scan=await wholeImport(c,cipher,id,d,state,source.size);
  const start=scan.start,seen=new Set<string>(),batch:any[]=[];
  const reserved=new Set((await historical(c,m,s)).map((x:any)=>x.row.fileNumber));
  const page=await sectionPage(source,start,p.kind,25,m.state.companies,co);
  const pos=page.end-start;
  for(const {record,archive,companyName} of page.rows){
   requireOk(!reserved.has(record.fileNumber),409,'duplicate');
   const access=archive&&record.accessReview==='v1';
   if(access){
    const number=vehicleLine.shape.fileNumber.parse(record.fileNumber);
    const missing=['companyId','customerFileNumber','vehicleType','financeType','status'].filter(key=>!record[key]);
    if(record.identityConflict)missing.push('identity');
    if(missing.length){
     if(record.companyId)authorize(m,z.uuid().parse(record.companyId));
     requireOk(!(await c.query('select id from ab.vehicles where file_number=$1',[number])).rowCount,409,'duplicate');
     requireOk(!seen.has('n:'+number),409,'duplicate');seen.add('n:'+number);
     batch.push({row:{...record,missing},archive,companyName,ownershipHistory:ownerEvents(archive.original,number)});
     continue;
    }
   }
   const row=vehicleLine.parse(record);
   if(!page.packed)requireOk(row.companyId===d.companyId,422,'companyMismatch');
   const co=row.companyId;
   authorize(m,co);
   const prepared=await adapter.prepare(c,m,co,row,!!access);
   const keys=['n:'+row.fileNumber];
   const past=access&&row.status==='Terminated';
   if(!past&&row.vin)keys.push('v:'+row.vin.replace(/[^a-z0-9]/gi,'').toUpperCase());
   if(!past&&row.plate)keys.push('p:'+(row.plateCode||'')+':'+row.plate.normalize('NFKC').trim().toLowerCase());
   for(const key of keys){requireOk(!seen.has(key),409,'duplicate');seen.add(key);}
   requireOk(!(await adapter.find(c,m,co,row,prepared,access?id:undefined)),409,'duplicate');
   if(archive)prepared.legacyData={...prepared.legacyData,sourceArchive:id,sourceOffset:String(archive.offset),sourceEnd:String(archive.end),attachmentCount:String(archive.files.length)};
   batch.push({row,prepared,archive,companyName,ownershipHistory:archive?ownerEvents(archive.original,row.fileNumber):[]});
  }
  requireOk(batch.length>0,422,'emptyBatch');
  const last=start+pos===source.size,token=cipher.digest(JSON.stringify([p,id,d.manifestDigest,start,co,batch]));
  const result=await scan.page(start+pos,token,batch.map(x=>x.archive?{...x.row,companyName:x.companyName,ownershipHistory:x.ownershipHistory,attachments:x.archive.files.length}:x.row),[...seen],[],page.attachments,page.empty);
  if(!d.confirmed)return result;
  const envelope=cipher.open((await c.query('select state_cipher from ab.initial_sources where id=$1',[id])).rows[0].state_cipher);
  let highest=0n;
  for(const {row,prepared,archive,ownershipHistory} of batch){
   if(!prepared){
    envelope.historyFiles??={};
    envelope.historyFiles[row.fileNumber]={row,branch:archive.original.legacyCompanyName,ownershipHistory,
     raw:archive.original.raw,documents:await indexImport(envelope,archive.files,source,adapter.scanner)};
    if(BigInt(row.fileNumber)>highest)highest=BigInt(row.fileNumber);
    continue;
   }
   const co=row.companyId;
   if(archive)prepared.retainedImport={ownershipHistory,original:archive.original,documents:await indexImport(envelope,archive.files,source,adapter.scanner)};
   const result=await adapter.save(c,m,s,co,row,prepared,null,[]);
   if(row.status!=='Active')await c.query('update ab.vehicles set status=$1 where id=$2 and company_id=$3',[row.status,result.id,co]);
  }
  if(highest){
   await c.query('update ab.initial_sources set state_cipher=$2 where id=$1',[id,cipher.seal(envelope)]);
   await c.query('insert into ab.vehicle_numbers values($1,$2,$3::bigint+1) on conflict(tenant_id,kind) do update set next_number=greatest(ab.vehicle_numbers.next_number,excluded.next_number)',[s.tenant_id,'vehicle',String(highest)]);
  }
  await c.query('update ab.initial_sources set company_id=$2,next_byte=$3,imported_rows=imported_rows+$4,current_source=$5 where id=$1',[id,page.packed?null:co,start+pos,batch.length,!last]);
  await recordBatch(c,s,p.kind,id);
  return result;
 }));
}
