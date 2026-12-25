// Runs only from the reviewed protected main controller, never candidate code.
import {Pool} from 'pg';
import {readFile} from 'node:fs/promises';
import {requireController} from './v2/context.mjs';
import {runtimeConfiguration} from '../actions/runtime-setup.js';
import {databaseOptions,assertVerifiedDatabaseTls} from '../src/database.js';
import {archive,restoreArchive} from '../src/backup.js';
import {sha,security} from '../src/core.js';
import {docker} from './backup-restore-drill.js';
import {sourceTableFingerprints} from './source-fingerprint.js';
import {privateBackupStore,newBackupPaths} from './private-backup-store.js';

const training='kjqtupegxnnvghxfonui',tenant='0e2799e4-f391-4cc9-8f5c-66e5b20b60af';
const chain='7f206ecc082cdafe2551ebea1e666136adb33a50d423d4a4da2466af3e7986e2';
const name='044_initial_import.sql',pin='581a31c941857b1c89215374614cb6a4d347fa8957efc49283ea79ae1cd7c602';
const container='ab-backup-drill-postgres';
let stage='CONFIG';
function need(x:unknown):asserts x{if(!x)throw Error('Guard failed');}
export function trainingConfig(e:NodeJS.ProcessEnv){
 requireController(e);
 need(e.AB_CATALOGUE_OWNER_APPROVAL==='success'&&!e.MIGRATION_DATABASE_URL&&!e.DATABASE_URL&&
  e.SUPABASE_URL?.replace(/\/$/,'')==='https://gwcujfbckejzacdoobua.supabase.co'&&
  e.SUPABASE_SECRET_KEY&&e.BACKUP_ENCRYPTION_KEY&&Buffer.from(e.BACKUP_ENCRYPTION_KEY,'base64').length===32&&
  e.DATA_ENCRYPTION_KEY&&e.BACKUP_ENCRYPTION_KEY!==e.DATA_ENCRYPTION_KEY);
 const cfg=runtimeConfiguration({SUPABASE_URL:'https://'+training+'.supabase.co',DATABASE_URL:e.TRAINING_DATABASE_URL,MIGRATION_DATABASE_URL:e.TRAINING_MIGRATION_DATABASE_URL});
 for(const url of [cfg.administratorUri,cfg.runtimeUri]){
  const u=new URL(url);
  need(/^aws-[0-9]+-ap-south-1\.pooler\.supabase\.com$/.test(u.hostname)&&u.password&&
   (u.port||'5432')==='5432'&&u.pathname==='/postgres'&&!u.hash&&(!u.search||u.search==='?sslmode=verify-full'));
 }
 return cfg;
}
export function sqlBody(body:string){
 need(sha(body)===pin);
 const envelope=/^-- [^\n]+\nBEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope);return envelope[1];
}
async function baseline(c:any){
 const rows=(await c.query('select name,sha256,applied_at from public.ab_schema_migrations order by name collate "C"')).rows;
 const before=rows.filter((x:any)=>x.name!==name);
 need(before.length===45&&sha(before.map((x:any)=>x.name+':'+x.sha256).join('\n'))===chain);
 const done=rows.find((x:any)=>x.name===name);need(!done||done.sha256===pin);
 const r=(await c.query(`select
    (select count(*)=5 from ab.users where tenant_id=$1) and
    (select count(*)=5 from ab.hr_employees where tenant_id=$1) and
    (select count(*)=3 from ab.companies where tenant_id=$1) and
    (select count(*)=63 from ab.finance_items where tenant_id=$1) and
    exists(select 1 from ab.settings where tenant_id=$1 and key='training-cycle-v1' and value->>'cycle' is not null) ok`,[tenant])).rows[0];
 need(r.ok);
 const n=(await c.query("select count(*)::int n from pg_class where relnamespace='ab'::regnamespace and relkind='r' and relname in ('initial_documents','initial_sources') and relrowsecurity")).rows[0].n;
 need(n===(done?2:0));
 return {done:!!done,rows};
}
export async function witness(c:any){
 const tables=(await c.query("select 'ab' s,tablename t from pg_tables where schemaname='ab' and tablename not in ('initial_documents','initial_sources') order by tablename collate \"C\"")).rows;
 need(tables.length===174);
 const hashes=(await sourceTableFingerprints(c,tables)).sort((a,b)=>a.t<b.t?-1:a.t>b.t?1:0);
 const policies=(await c.query("select * from pg_policies where schemaname='ab' and tablename not in ('initial_documents','initial_sources') order by tablename collate \"C\",policyname collate \"C\"")).rows;
 return {hashes,policies};
}
export async function apply(c:any,sql:string,expected:any){
 await c.query('begin');
 try{
  await c.query("set local lock_timeout='10s'");
  await c.query("set local timezone='UTC'");
  await c.query('select pg_advisory_xact_lock(hashtext($1))',[tenant]);
  await c.query('lock table public.ab_schema_migrations in share row exclusive mode');
  need(!(await baseline(c)).done);
  const old=await witness(c);
  need(JSON.stringify(old.hashes)===JSON.stringify(expected.hashes));
  const original=(await c.query('select id,to_jsonb(x) doc from ab.customers x order by id')).rows;
  await c.query(sqlBody(sql));
  await c.query('insert into public.ab_schema_migrations(name,sha256) values($1,$2)',[name,pin]);
  need((await baseline(c)).done);
  const after=await witness(c);
  const unchanged=(w:any)=>JSON.stringify([w.hashes.filter((x:any)=>x.t!=='customers'),w.policies]);
  need(unchanged(old)===unchanged(after));
  need(JSON.stringify(original)===JSON.stringify((await c.query("select id,to_jsonb(x)-'initial_source_id' doc from ab.customers x order by id")).rows));
  need((await c.query("select not exists(select from ab.customers where initial_source_id is not null) and not exists(select from ab.initial_documents) and not exists(select from ab.initial_sources) ok")).rows[0].ok);
  await c.query('commit');
 }catch(e){await c.query('rollback');throw e;}
}
// S01-021. Only the original sealed training cohort, never subsequent imports.
// Only Visa Branch can establish both links. Bank, work location, activity
// dates and expired documents are not evidence for any other classification.
const customerScope='4048044b906b8d30c1732caf6538bd03914d281ddd33a56414607b3a2bcd0723';
const cohortSql=`select encode(sha256(convert_to(string_agg(concat_ws('|',id,initial_source_id,file_number,
 coalesce(status,'-'),coalesce(type,'-'),coalesce(company_id::text,'-'),revision,md5(payload_cipher::text)),E'\\n'
 order by file_number),'utf8')),'hex') scope from ab.customers`;
function label(x:unknown){return typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';}
const statuses=new Map(Object.entries({ok:'Active',active:'Active','نشط':'Active',pending:'Suspended',suspended:'Suspended','معلق':'Suspended',
 prospect:'Prospect','محتمل':'Prospect',terminated:'Ended',ended:'Ended','منتهي':'Ended'}));
const types=new Map(Object.entries({owner:'owner',ownar:'owner','مالك':'owner',driver:'driver','سائق':'driver',
 'owner and driver':'owner_driver','ownar and driver':'owner_driver','owner & driver':'owner_driver','owner_driver':'owner_driver','مالك وسائق':'owner_driver'}));
function absent(x:unknown){return x==null||typeof x==='string'&&['','none','nil'].includes(label(x));}
function dateValue(x:any){
 const s=x?.$accessDate??x;
 if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?)?$/.test(s))return '';
 const d=s.slice(0,10),parsed=new Date(d+'T00:00:00Z');
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===d?d:'';
}
export function projectCustomer(row:any,original:any,companies:any[]){
 const profile=structuredClone(original),raw=profile.legacy.raw,fields:string[]=[],review:string[]=[];
 need(raw['Costomer ID']===Number(row.file_number)&&row.company_id===null&&row.revision===1);
 const status=statuses.get(label(raw['Costomer Stute']))??null;
 const originalType=types.get(label(raw['Kind of Costomer']))??null;
 need((!row.status||row.status===status)&&(!row.type||row.type===originalType));
 const visa=raw['Visa Branch'],category=raw['Kind of Visa'];
 const noResidence=[visa,category,raw['Visa Issued Date'],raw['Visa Ex Date']].every(absent);
 const type=noResidence?'owner':originalType;
 if(!status)review.push(absent(raw['Costomer Stute'])?'missingStatus':label(raw['Costomer Stute'])==='panding'?'statusPanding':'unknownStatus');
 else if(!row.status)fields.push('status');
 if(!type)review.push(absent(raw['Kind of Costomer'])?'missingType':'unknownType');
 else if(type!==row.type)fields.push('type');
 if(noResidence)fields.push('noResidence');
 const matched=companies.filter(co=>[co.data.arabicName,co.data.englishName].some(v=>label(v)&&label(v)===label(visa)));
 const company=!absent(visa)&&matched.length===1?matched[0].id:null;
 need(!profile.residencyCompanyId&&!profile.sponsorCompanyId&&profile.identityDocuments.length===0);
 if(company){profile.residencyCompanyId=company;fields.push('companyId','residencyCompanyId');}
 else if(!noResidence)review.push(absent(visa)?'missingVisaBranch':'unmatchedVisaBranch');
 const issuedOn=dateValue(raw['Visa Issued Date']),expiresOn=dateValue(raw['Visa Ex Date']);
 const invalid=(!issuedOn&&!absent(raw['Visa Issued Date']))||(!expiresOn&&!absent(raw['Visa Ex Date']))||
   (issuedOn&&expiresOn&&issuedOn>expiresOn);
 const kind=typeof category==='string'&&!absent(category)&&category.length<=100?category:'';
 if(!kind&&!absent(category))review.push('visaCategory');
 if(invalid)review.push('visaDates');
 if(kind||!invalid&&(issuedOn||expiresOn)){
  profile.identityDocuments.push({kind:'residence',number:'',category:kind,issuedOn:invalid?'':issuedOn,
    expiresOn:invalid?'':expiresOn,residenceCompanyId:company});
  fields.push('identityDocuments');
 }
 return {status,type,company,profile,fields,review};
}
async function reconcile(c:any,key:string,expected:string,reference?:string){
 const cipher=security(key);
 await c.query('begin isolation level repeatable read');
 try{
  await c.query("set local lock_timeout='5s'");
  await c.query('lock table ab.customers,ab.initial_sources,ab.companies in share row exclusive mode');
  need((await c.query(cohortSql)).rows[0].scope===expected);
  const [source,...others]=(await c.query(`select s.* from ab.initial_sources s join ab.users u on u.tenant_id=s.tenant_id and u.id=s.actor_id
   where s.tenant_id=$1 and s.kind='customers' and not s.current_source and s.imported_rows=783 and u.role_id='owner' and u.status='Active'`,[tenant])).rows;
  need(source&&!others.length);
  const manifest=cipher.open(source.state_cipher);
  need(manifest.actor===source.actor_id&&manifest.tenant===tenant&&manifest.id===source.id&&manifest.kind==='customers'&&
   manifest.state==='sealed'&&manifest.files.length===1&&manifest.files[0].size===Number(source.next_byte));
  const companies=(await c.query('select id,data from ab.companies where tenant_id=$1 order by id',[tenant])).rows;
  const read=async()=> (await c.query('select * from ab.customers where tenant_id=$1 and initial_source_id=$2 order by file_number',[tenant,source.id])).rows;
  const before=await read();
  need(before.length===783&&new Set(before.map((r:any)=>r.file_number)).size===783);
  let attachments=0,empty=0;
  const hashes=new Set<string>(),updates:any[]=[],projection:any[]=[],events:any[]=[];
  for(const row of before){
   const original=cipher.open(row.payload_cipher);
   hashes.add(original.legacy.source);
   const seen=new Set();
   for(const a of original.legacy.attachments){
    const tag=a.field+':'+a.ordinal;
    need(!seen.has(tag)&&a.fileNumber===Number(row.file_number)&&Number.isSafeInteger(a.offset)&&a.offset>=0&&
     Number.isSafeInteger(a.bytes)&&a.bytes>=0&&a.offset+a.bytes<=manifest.files[0].size&&
     (!a.bytes||/^[0-9a-f]{64}$/.test(a.sha256)));
    seen.add(tag);attachments++;if(!a.bytes)empty++;
   }
   const {profile,status,type,company,fields,review}=projectCustomer(row,original,companies);
   projection.push({id:row.id,status,type,company,profile,fields,review});
   if(fields.some(k=>k!=='noResidence'))updates.push({id:row.id,status,type,company,payload_cipher:JSON.stringify(profile)===JSON.stringify(original)?row.payload_cipher:cipher.seal(profile)});
   events.push({id:row.id,fields:[...fields,...review.map(k=>'review:'+k)]});
  }
  need(hashes.size===1&&attachments===3515&&empty===2);
  const proof=sha(JSON.stringify([companies,projection]));
  if(reference)need(reference===proof);
  const result=await c.query(`update ab.customers c set company_id=x.company,status=x.status,type=x.type,payload_cipher=x.payload_cipher,revision=c.revision+1,updated_at=now()
    from jsonb_to_recordset($1::jsonb) as x(id uuid,company uuid,status text,type text,payload_cipher text)
    where c.id=x.id and c.tenant_id=$2 and c.initial_source_id=$3 and c.revision=1`,[JSON.stringify(updates),tenant,source.id]);
  need(result.rowCount===updates.length);
  const log=await c.query(`insert into ab.audit_events(id,tenant_id,actor_id,action,entity_type,entity_id,fields,request_id)
   select gen_random_uuid(),$1,$2,'initial_customer_reconciliation','customer',id,fields,$3
   from jsonb_to_recordset($4::jsonb) as x(id text,fields text[])`,[tenant,source.actor_id,source.id,JSON.stringify(events)]);
  need(log.rowCount===783);
  const after=await read();need(after.length===before.length);
  function fixed({company_id,status,type,payload_cipher,revision,updated_at,...rest}:any){return JSON.stringify(rest);}
  for(const [i,row] of after.entries()){
   const p=projection[i];
   need(fixed(row)===fixed(before[i])&&row.company_id===p.company&&row.status===p.status&&row.type===p.type&&row.revision===(p.fields.some((k:string)=>k!=='noResidence')?2:1)&&
     JSON.stringify(cipher.open(row.payload_cipher))===JSON.stringify(p.profile));
  }
  await c.query('commit');
  return {proof,updated:updates.length,attachments,empty};
 }catch(e){await c.query('rollback');throw e;}
}

async function main(){
 const e=process.env,cfg=trainingConfig(e),sql=await readFile('candidate/supabase/proposed/'+name,'utf8');
 sqlBody(sql);
 const admin=new Pool({...databaseOptions(cfg.administratorUri),max:1,statement_timeout:90000});
 const local=new Pool({host:'127.0.0.1',port:5547,user:'postgres',database:'ab_drill',ssl:false,max:1});
 const web=new Pool({...databaseOptions(cfg.runtimeUri),max:1});
 for(const pool of [admin,local,web])pool.on('error',()=>{process.exitCode=1;});
 try{
  stage='TRAINING_BASELINE';
  const c=await admin.connect();
  try{
   assertVerifiedDatabaseTls(c);
   await c.query('begin isolation level repeatable read read only');
   await c.query("set local timezone='UTC'");
   const ledger=await baseline(c);
   const repair=ledger.done&&e.AB_STAGING_SOURCE_SHA==='fcd33ea37289e89c674b6388eb0788687412550a';
   if(ledger.done&&!repair){await c.query('rollback');}
   else{
    if(repair){
     stage='CUSTOMER_SCOPE';
     need((await c.query(cohortSql)).rows[0].scope===customerScope);
    }
    let rehearsal:Awaited<ReturnType<typeof reconcile>>|undefined;
    const before=await witness(c);
    const roles=(await c.query("select rolname from pg_roles where rolname not like 'pg\\_%' and rolname<>'postgres' order by rolname")).rows;
    const snapshot=(await c.query('select pg_export_snapshot() id')).rows[0].id;
    need(/^[0-9A-Fa-f-]+$/.test(snapshot));
    const u=new URL(cfg.administratorUri);
    const env={PGUSER:decodeURIComponent(u.username),PGHOST:u.hostname,PGPORT:'5432',PGDATABASE:'postgres',PGPASSWORD:decodeURIComponent(u.password),
      PGSSLMODE:'verify-full',PGSSLROOTCERT:'/tmp/ab-ca.crt',PGOPTIONS:'-c default_transaction_read_only=on'};
    stage='ENCRYPTED_BACKUP';
    const dump=await docker(['exec','-i',...Object.keys(env).flatMap(k=>['--env',k]),container,'pg_dump','--format=custom','--no-owner','--schema=ab','--snapshot='+snapshot],env);
    await c.query('rollback');
    const key=e.BACKUP_ENCRYPTION_KEY!,store=privateBackupStore(e.SUPABASE_URL!,e.SUPABASE_SECRET_KEY!),paths=newBackupPaths();
    const meta=Buffer.from(JSON.stringify({roles,ledger:ledger.rows,training}));
    const bytes=archive(dump,new Map([['metadata/restore-context.json',meta]]),key);
    await store.verifyBucket(1);await store.upload(paths.archive,bytes);
    const restored=restoreArchive(await store.downloadVerified(paths.archive,bytes),key);
    await store.verifyNotPublic(paths.archive);
    need(restored.database.equals(dump)&&restored.objects.get('metadata/restore-context.json')?.equals(meta));
    stage='ISOLATED_RESTORE';
    const t=await local.connect();
    try{
     for(const {rolname} of roles){
      need(/^[a-zA-Z0-9_-]+$/.test(rolname));
      await t.query('create role "'+rolname+'" nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls');
     }
     await docker(['exec','-i',container,'pg_restore','--host=127.0.0.1','--username=postgres','--dbname=ab_drill','--no-owner','--exit-on-error','--single-transaction'],{},restored.database);
     await t.query('create table public.ab_schema_migrations(name text primary key,sha256 text not null,applied_at timestamptz not null default now())');
     const restoredLedger=JSON.parse(restored.objects.get('metadata/restore-context.json')!.toString()).ledger;
     await t.query('insert into public.ab_schema_migrations select * from json_populate_recordset(null::public.ab_schema_migrations,$1::json)',[JSON.stringify(restoredLedger)]);
     if(repair){
      stage='ISOLATED_CUSTOMER_REHEARSAL';
      need((await baseline(t)).done);
      await t.query("set timezone='UTC'");
      const restored=await witness(t);
      need(JSON.stringify(restored.hashes)===JSON.stringify(before.hashes));
      rehearsal=await reconcile(t,e.DATA_ENCRYPTION_KEY!,customerScope);
     }else{
      stage='ISOLATED_044';
      await apply(t,sql,before);
     }
    }finally{t.release();}
    const proof=Buffer.from('AB-BACKUP-META-1\n'+security(key).seal({training,archivePath:paths.archive,archiveSha256:sha(bytes),sourceCommit:e.AB_STAGING_SOURCE_SHA,createdAt:new Date().toISOString(),migration:pin}));
    await store.upload(paths.metadata,proof);await store.downloadVerified(paths.metadata,proof);await store.verifyNotPublic(paths.metadata);
    console.log('PASS TRAINING_044_RESTORE '+paths.archive);
    if(repair){
     stage='TRAINING_CUSTOMER_CORRECTION';
     need(rehearsal);
     const receipt=await reconcile(c,e.DATA_ENCRYPTION_KEY!,customerScope,rehearsal.proof);
     console.log('PASS TRAINING_CUSTOMER_CORRECTION rows_checked=783 updated='+receipt.updated+' attachments='+receipt.attachments+' empty='+receipt.empty);
    }else{
     stage='APPLY_TRAINING_044';
     await apply(c,sql,before);
    }
   }
  }finally{c.release(true);}
  stage='RUNTIME_ISOLATION';
  const r=await web.connect();
  try{
   assertVerifiedDatabaseTls(r);
   need((await r.query(`select current_user='ab_runtime' and ab.tenant() is null and not exists(select from ab.initial_documents) and not exists(select from ab.initial_sources) ok`)).rows[0].ok);
  }finally{r.release();}
  console.log('PASS TRAINING_044_CHECKED');
 }finally{await Promise.all([admin.end(),web.end(),local.end()]);}
}
if(process.argv[1]?.endsWith('/training-044.ts'))main().catch(()=>{console.error('STOP TRAINING_044 '+stage);process.exitCode=1;});
