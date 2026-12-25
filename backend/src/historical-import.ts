import {indexImport,summaries,retainedFile} from './retained.js';
import {audit} from './data.js';
import {sectionPage} from './section-package.js';
import {wholeImport,scanFields} from './whole-import.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk,security,sha} from './core.js';
import {need} from './ledger-domain.js';
import {recordBatch} from './import-lifecycle.js';
import {LegacySourceIntake,requireImportOwner} from './legacy-source-intake.js';
import {originalReference,referenceKey} from './accounting-imports.js';

const kinds=z.enum(['invoice','receipt','voucher','deposit']);
const key=z.string().min(1).max(256).refine(s=>!!s.trim());
const file=z.string().regex(/^[1-9]\d{0,17}$/);
const line=z.object({companyId:z.uuid(),kind:kinds,sourceKey:key,oldNumber:key.optional(),date:z.iso.date(),
 amount:z.string().regex(/^\d{1,16}(\.\d{1,2})?$/),currency:z.string().regex(/^[A-Z]{3}$/),
 customerNumber:file.optional(),vehicleNumber:file.optional(),
 links:z.array(z.object({kind:kinds,reference:key}).strict()).max(100).optional(),
 raw:z.record(z.string(),z.unknown()).optional()}).strict();
const input=z.object({companyId:z.uuid(),manifestDigest:z.string().length(64),...scanFields}).strict();
type Cipher=ReturnType<typeof security>;
const digest=(value:string)=>sha(originalReference(value));
export async function historicalBatch(c:any,m:any,s:any,store:LegacySourceIntake,cipher:Cipher,kindValue:string,id:string,body:unknown,scanner?:any){
 requireImportOwner(m);
 const d=input.parse(body),kind=kinds.parse(kindValue),co=d.companyId;
 function authorize(co:string){
 need(m,'invoice_import',co);
 need(m,({invoice:'invoice_create',receipt:'collect',voucher:'voucher_create',deposit:'deposit'})[kind],co);
 requireOk(m.state.companies.some((x:any)=>x.id===co&&x.status==='Active'),403,'denied');
 }
 authorize(co);
 const p={tenant:s.tenant_id,actor:s.user_id,kind};
 const source=await store.inTransaction(c).reader(p,z.uuid().parse(id),d.manifestDigest);
 const state=(await c.query('select state_cipher,company_id,next_byte,imported_rows from ab.initial_sources where id=$1 and current_source for update',[id])).rows[0];
 requireOk(state&&(!state.company_id||state.company_id===co),409,'companyMismatch');
 const scan=await wholeImport(c,cipher,id,d,state,source.size);
 const start=scan.start,seen=new Set(),docs=[];
 const page=await sectionPage(source,start,kind,50,m.state.companies,co);
 const pos=page.end-start;
 for(const {record,archive,companyName} of page.rows){
  const v=line.parse(record);
  requireOk((page.packed||v.companyId===d.companyId)&&v.kind===kind,422,'companyMismatch');
  const co=v.companyId;
  authorize(co);
  const ref=digest(v.sourceKey);
  const native=kind==='invoice'?await c.query('select 1 from ab.finance_invoice_links where company_id=$1 and lower(trim(source_key))=$2',[co,originalReference(v.sourceKey)]):
   await c.query('select 1 from ab.settings where key=$1',[referenceKey(co,kind,v.sourceKey)]);
  requireOk(!native.rowCount&&!seen.has(co+ref)&&!(await c.query('select 1 from ab.initial_documents where company_id=$1 and kind=$2 and reference_digest=$3',[co,kind,ref])).rowCount,409,'duplicate');
  seen.add(co+ref);
  let customer=null,vehicle=null;
  if(v.customerNumber){
   customer=(await c.query('select id from ab.customers where file_number=$1 and (company_id=$2 or company_id is null)',[v.customerNumber,co])).rows[0]?.id;
   requireOk(customer,422,'customerCompanyMismatch');
  }else requireOk(!v.vehicleNumber&&kind!=='invoice',422,'customerFileRequired');
  if(v.vehicleNumber){
   vehicle=(await c.query('select id from ab.vehicles where file_number=$1 and company_id=$2 and customer_id=$3',[v.vehicleNumber,co,customer])).rows[0]?.id;
   requireOk(vehicle,422,'vehicleRelationshipConflict');
  }
  const related:string[]=[];
  for(const link of v.links||[]){
   const r=(await c.query('select id,customer_id,vehicle_id,payload_cipher from ab.initial_documents where company_id=$1 and kind=$2 and reference_digest=$3',[co,link.kind,digest(link.reference)])).rows[0];
   requireOk(r&&!related.includes(r.id)&&(!customer||customer===r.customer_id)&&(!vehicle||vehicle===r.vehicle_id)&&cipher.open(r.payload_cipher).currency===v.currency,422,'referenceMismatch');
   related.push(r.id);
  }
  docs.push({v,ref,customer,vehicle,related,archive,companyName});
 }
 requireOk(docs.length,422,'emptyBatch');
 const last=start+pos===source.size;
 const token=cipher.digest(JSON.stringify([p,id,co,d.manifestDigest,start,docs]));
 const result=await scan.page(start+pos,token,docs.map(({v,archive,companyName})=>archive?{...v,companyName,attachments:archive.files.length}:v),[...seen] as string[],[],page.attachments,page.empty);
 if(!d.confirmed)return result;
 for(const doc of docs)await c.query(`insert into ab.initial_documents(id,tenant_id,company_id,source_id,kind,reference_digest,customer_id,vehicle_id,payload_cipher,actor_id)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[randomUUID(),p.tenant,doc.v.companyId,id,kind,doc.ref,doc.customer,doc.vehicle,cipher.seal({...doc.v,related:doc.related,archive:doc.archive,documents:doc.archive?await indexImport(cipher.open(state.state_cipher),doc.archive.files,source,scanner):undefined}),p.actor]);
 await c.query('update ab.initial_sources set company_id=$2,next_byte=$3,imported_rows=imported_rows+$4,current_source=$5 where id=$1',[id,page.packed?null:co,start+pos,docs.length,!last]);
 await recordBatch(c,s,kind,id);
 return result;
}
export function registerHistory(app:any,route:any,store:LegacySourceIntake|undefined,cipher:Cipher,scanner?:any){
 const base='/api/legacy-source-intake/:kind';
 app.post(base+'/:id/history',route(async(c:any,m:any,s:any,r:any)=>{
  requireOk(store,503,'legacyIntakeUnavailable');
  return historicalBatch(c,m,s,store,cipher,r.params.kind,r.params.id,r.body,scanner);
 }));
 app.get(base+'/history',route(async(c:any,m:any,s:any,r:any)=>{
  requireImportOwner(m);
  const kind=kinds.parse(r.params.kind),co=z.uuid().parse(r.query.companyId);
  need(m,'invoice_import',co);
  const offset=z.coerce.number().int().min(0).max(1e7).parse(r.query.offset??0);
  const rows=(await c.query('select id,payload_cipher from ab.initial_documents where tenant_id=$1 and company_id=$2 and kind=$3 order by id limit 50 offset $4',[s.tenant_id,co,kind,offset])).rows;
  return {rows:rows.map((x:any)=>{
   const {archive,documents,...v}=cipher.open(x.payload_cipher);
   return {...v,id:x.id,attachments:archive?.files.length||0,documents:summaries(documents)};
  })};
 }));
 app.get(base+'/history/:id/files/:fileId',route(async(c:any,m:any,s:any,r:any)=>{
  requireImportOwner(m);
  const kind=kinds.parse(r.params.kind),co=z.uuid().parse(r.query.companyId);
  need(m,'invoice_import',co);
  const row=(await c.query('select id,payload_cipher from ab.initial_documents where tenant_id=$1 and company_id=$2 and kind=$3 and id=$4',[s.tenant_id,co,kind,z.uuid().parse(r.params.id)])).rows[0];
  requireOk(row,404,'notFound');
  const result=await retainedFile(store,s.tenant_id,kind,cipher.open(row.payload_cipher).documents,r.params.fileId,scanner);
  await audit(c,s.tenant_id,s.user_id,'file_read','initial_document',row.id,['file']);return result;
 }));
}
