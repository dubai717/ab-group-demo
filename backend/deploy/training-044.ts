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
   if(ledger.done){await c.query('rollback');}
   else{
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
     stage='ISOLATED_044';
     await apply(t,sql,before);
    }finally{t.release();}
    const proof=Buffer.from('AB-BACKUP-META-1\n'+security(key).seal({training,archivePath:paths.archive,archiveSha256:sha(bytes),sourceCommit:e.AB_STAGING_SOURCE_SHA,createdAt:new Date().toISOString(),migration:pin}));
    await store.upload(paths.metadata,proof);await store.downloadVerified(paths.metadata,proof);await store.verifyNotPublic(paths.metadata);
    console.log('PASS TRAINING_044_RESTORE '+paths.archive);
    stage='APPLY_TRAINING_044';
    await apply(c,sql,before);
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
