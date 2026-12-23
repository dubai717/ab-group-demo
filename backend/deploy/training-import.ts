import {diagnostic,insertRetained} from './training-guard.js';
let stage='controller';
// Installed by main in the pinned backup controller. Never accepts a source URL.
import {readFile} from 'node:fs/promises';
import {Pool,PoolClient} from 'pg';
import {requireController} from './v2/context.mjs';
import {security} from '../src/core.js';
import {databaseOptions,assertVerifiedDatabaseTls} from '../src/database.js';
import {runtimeConfiguration,scramVerifier} from '../actions/runtime-setup.js';
import {docker} from './backup-restore-drill.js';
import {inventory,scope,retain,trainingTenant} from '../src/training-cycle.js';

const ref='kjqtupegxnnvghxfonui';
const head='d67256430a797783123c96cc24e081fcacdaad8b';
function check(v:unknown):asserts v{if(!v)throw Error('Training verification refused');}
function config(){
  const e=process.env;
  requireController(e);
  check(e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.AB_CATALOGUE_OWNER_APPROVAL==='success'&&
    e.AB_STAGING_SOURCE_SHA===head&&!e.DATABASE_URL&&!e.MIGRATION_DATABASE_URL&&!e.SUPABASE_SECRET_KEY);
  const cfg=runtimeConfiguration({SUPABASE_URL:'https://'+ref+'.supabase.co',
    DATABASE_URL:e.TRAINING_DATABASE_URL,MIGRATION_DATABASE_URL:e.TRAINING_MIGRATION_DATABASE_URL});
  for(const uri of [cfg.administratorUri,cfg.runtimeUri]){
    const u=new URL(uri);
    check(u.protocol==='postgresql:'||u.protocol==='postgres:');
    check(/^aws-[0-9]+-ap-south-1\.pooler\.supabase\.com$/.test(u.hostname)&&u.password&&
      !u.hash&&(!u.search||u.search==='?sslmode=verify-full'));
  }
  return cfg;
}
async function protections(c:PoolClient){
  const tables=await c.query(`select relname,relrowsecurity,relforcerowsecurity,
    array(select p from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
      where has_table_privilege('ab_runtime',oid,p)) rights
    from pg_class where relnamespace='ab'::regnamespace and relkind in ('r','v','p') order by relname`);
  const policies=await c.query("select tablename,policyname,roles,cmd,qual,with_check from pg_policies where schemaname='ab' order by tablename,policyname");
  check(tables.rows.length>=170&&policies.rows.length>0);
  return JSON.stringify([tables.rows,policies.rows]);
}
async function populate(s:PoolClient,d:PoolClient,ddl:string,key:string,protectedHash:string,cycle:string,password:string){
  const cipher=security(key);
  const source=await inventory(s,cipher);
  check(!source.blockers.length&&source.protectedHash===protectedHash&&source.rows.every(r=>r.exclude===0||(r.table==='settings'&&r.exclude===1)));
  check((await s.query("select 1 from ab.settings where tenant_id=$1 and key='training-cycle-v1' and value->>'cycle'=$2 and value->>'protectedHash'=$3",[trainingTenant,cycle,protectedHash])).rowCount===1);
  const before=await protections(s);
  await d.query('begin');
  try{
    const ok=await d.query(`select current_user='postgres' and session_user='postgres' and
      to_regnamespace('ab') is null and to_regclass('public.ab_schema_migrations') is null and
      not exists(select from pg_roles where rolname in ('ab_runtime','ab_scanner')) and
      not exists(select from pg_tables where schemaname='public') fresh`);
    check(ok.rows[0].fresh);
    await d.query('create role ab_scanner nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls');
    const verifier=scramVerifier(password);
    check(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*:[A-Za-z0-9+/]+=*$/.test(verifier));
    await d.query("create role ab_runtime login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password '"+verifier+"'");
    await d.query(ddl);
    await d.query("set local timezone='UTC'");
    await d.query('create table public.ab_schema_migrations(name text primary key,sha256 text not null,applied_at timestamptz not null default now())');
    await d.query('revoke all on public.ab_schema_migrations from public,anon,authenticated,service_role');
    await d.query('alter table public.ab_schema_migrations enable row level security');
    const ledger=(await s.query('select json_agg(m)::text body from public.ab_schema_migrations m')).rows[0].body;
    check(JSON.parse(ledger).some((m:any)=>m.name==='043_group_company_permissions.sql'));
    await d.query('insert into public.ab_schema_migrations select * from json_populate_recordset(null::public.ab_schema_migrations,$1::json)',[ledger]);
    for(const table of retain){
      if(!source.rows.some(r=>r.table===table&&r.before))continue;
      const {where,args,from}=scope(table);
      const cols=(await s.query("select string_agg(quote_ident(attname),',' order by attnum) names from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped and attgenerated='' and attidentity=''",['ab.'+table])).rows[0].names;
      const rows=(await s.query(`select json_agg(a)::text body from ${from} where ${where}`,args)).rows[0].body;
      await insertRetained(d,table,cols,rows);
    }
    const after=await inventory(d,cipher);
    check(!after.blockers.length&&after.fingerprint===source.fingerprint&&after.protectedHash===protectedHash);
    check(await protections(d)===before);
    check((await d.query(`select not has_schema_privilege('anon','ab','usage') and not has_schema_privilege('authenticated','ab','usage')
      and not exists(select from pg_auth_members where member='ab_runtime'::regrole) secure`)).rows[0].secure);
    await d.query('commit');
  }catch(err){await d.query('rollback');throw err;}
}
async function run(){
  const cfg=config();
  stage='proof';
  const proof=JSON.parse(await readFile('work/backups/restore-proof.json','utf8'));
  const receipt=JSON.parse(await readFile('work/backups/training-candidate.json','utf8'));
  const age=Date.now()-Date.parse(proof.createdAt);
  check(proof.sourceCommit===head&&proof.restoreVerified===true&&proof.sourceReadOnly===true&&
    proof.encryptedObjectsVerified===true&&proof.archiveRetention==='existing private bucket; create-only'&&
    age>=0&&age<900000&&proof.archiveSha256===receipt.archive&&/^[a-f0-9]{64}$/.test(receipt.archive)&&
    /^ab_backup_[a-f0-9]{32}$/.test(receipt.database)&&receipt.database==='ab_backup_'+receipt.cycle.replaceAll('-',''));
  const local=new Pool({host:'127.0.0.1',port:5547,user:'postgres',database:receipt.database,max:1,ssl:false,options:'-c default_transaction_read_only=on'});
  const admin=new Pool({...databaseOptions(cfg.administratorUri),max:1,statement_timeout:60000});
  const web=new Pool({...databaseOptions(cfg.runtimeUri),max:1});
  try{
    stage='schema';
    const dump=await docker(['exec','-i','ab-backup-drill-postgres','pg_dump','-U','postgres','--schema=ab','--schema-only','--no-owner',receipt.database]);
    const ddl=dump.toString('utf8').replace(/^\\(?:un)?restrict [a-zA-Z0-9]+$/gm,'').replace(/^SET (?:row_security|statement_timeout|lock_timeout|transaction_timeout|idle_in_transaction_session_timeout) = [^;]+;$/gm,'');
    check(!/^\\/m.test(ddl)&&ddl.includes('CREATE SCHEMA ab;'));
    const s=await local.connect();
    try{
      await s.query('begin isolation level repeatable read read only');
      stage='target';
      const d=await admin.connect();
      try{
        assertVerifiedDatabaseTls(d);
        stage='populate';
        await populate(s,d,ddl,process.env.DATA_ENCRYPTION_KEY!,receipt.protectedHash,receipt.cycle,cfg.password);
      }finally{d.release();}
    }finally{s.release();}
    console.log('TRAINING_IMPORT_COMMITTED: verified protected content and access policies. No routing change.');
    stage='runtime';
    const runtime=await web.connect();
    try{
      assertVerifiedDatabaseTls(runtime);
      await runtime.query('begin read only');
      check((await runtime.query("select current_user='ab_runtime' and not exists(select from ab.companies) isolated")).rows[0].isolated);
      const users=(await admin.query('select id,username,status,auth_id from ab.users where tenant_id=$1',[trainingTenant])).rows;
      check(users.length===5);
      for(const u of users){
        const r=await runtime.query('select ab.login_identity($1) is not null enabled,exists(select from ab.principal($2) where id=$3 and tenant_id=$4) linked',[u.username,u.auth_id,u.id,trainingTenant]);
        check(r.rows[0].enabled===(u.status==='Active')&&r.rows[0].linked===r.rows[0].enabled);
      }
      await runtime.query('rollback');
      console.log('TRAINING_DB_CHECK: runtime isolation and 5 identity bindings verified. Browser login still required.');
    }finally{runtime.release();}
  }finally{await Promise.all([local.end(),admin.end(),web.end()]);}
}
run().catch((error:unknown)=>{console.error('TRAINING_STOP stage='+stage+' reason='+diagnostic(error));console.error('STOP: training import or verification incomplete. Keep current routing.');process.exitCode=1;});
