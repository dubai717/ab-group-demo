import {Pool} from 'pg';
import {assertVerifiedDatabaseTls,databaseOptions} from '../src/database.js';
import {trainingTenant} from '../src/training-cycle.js';
import {testUsersEnvironment} from '../src/test-users.js';

const runtime='ab_runtime.kjqtupegxnnvghxfonui';
export function validateTrainingRoute(e:NodeJS.ProcessEnv){
  // The existing pinned project continues to provide Auth and private objects.
  // There is no fallback to the legacy operational database.
  if(!testUsersEnvironment(e)||e.SUPABASE_URL?.replace(/\/$/,'')!=='https://gwcujfbckejzacdoobua.supabase.co'||
      (e.SUPABASE_BUCKET&&e.SUPABASE_BUCKET!=='ab-private-test'))throw Error('AUTH_STORAGE_TARGET');
  let db:URL;
  try{db=new URL(e.DATABASE_URL||'');}catch{throw Error('DATABASE_URL_INVALID');}
  if(!['postgres:','postgresql:'].includes(db.protocol)||db.username!==runtime||!db.password||
    !/^aws-[0-9]+-ap-south-1\.pooler\.supabase\.com$/.test(db.hostname)||
    (db.port||'5432')!=='5432'||db.pathname!=='/postgres'||db.hash||
    (db.search&&db.search!=='?sslmode=verify-full'))throw Error('DATABASE_TARGET_MISMATCH');
}

// Same background service context already authorized by hr_actor_allowed for
// non-interactive work. Never use an employee identity or change role/grants.
const serviceActor='00000000-0000-4000-8000-000000000001';
export async function verifyTrainingRoute(pool:Pool){
  const c=await pool.connect();
  try{
    assertVerifiedDatabaseTls(c);
    await c.query('begin read only');
    await c.query("select set_config('ab.tenant',$1,true)",[trainingTenant]);
    // Tenant alone must not reveal this marker. Refuse leaked actor context or a weakened policy.
    const isolation=await c.query(`select 1 where nullif(current_setting('ab.actor',true),'') is null
      and current_setting('transaction_read_only')='on'
      and row_security_active('ab.settings'::regclass)
      and not exists(select 1 from ab.settings where tenant_id=$1 and key='training-cycle-v1')`,[trainingTenant]);
    if(isolation.rowCount!==1)throw Error('TRAINING_ISOLATION_FAILED');
    await c.query("select set_config('ab.actor',$1,true)",[serviceActor]);
    const result=await c.query(`select 1 from ab.settings where tenant_id=$1 and key='training-cycle-v1'
      and value->>'cycle' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      and value->>'protectedHash' ~ '^[a-f0-9]{64}$'
      and ab.hr_actor_allowed() and current_user='ab_runtime' and session_user='ab_runtime'`,[trainingTenant]);
    if(result.rowCount!==1)throw Error('TRAINING_CYCLE_NOT_VERIFIED');
  }finally{try{await c.query('rollback');}finally{c.release(true);}}
}

// Shared by the protected pre-deploy check and the server before it starts
// listening. No background jobs, HTTP routes or application writes here.
export async function openRuntimePool(env:NodeJS.ProcessEnv){
  const local=env.APP_ENV==='local';
  if(!local)validateTrainingRoute(env);
  const pool = new Pool({
    ...databaseOptions(env.DATABASE_URL!, local),
    max: 10,
  });
  // Suppress raw pool connection objects in unattended staging logs.
  pool.on("error", () => {
    console.log("STOP: database connection lost; details withheld");
    process.exitCode = 1;
  });
  try{
    const role = (
      await pool.query(
        "select current_user name,rolsuper,rolbypassrls,rolcreaterole,exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='ab' and c.relowner=r.oid) owns_tables from pg_roles r where rolname=current_user",
      )
    ).rows[0];
    if (
      role.name !== "ab_runtime" ||
      role.rolsuper ||
      role.rolbypassrls ||
      role.rolcreaterole ||
      role.owns_tables
    )
      throw Error("Web process cannot use owner/superuser/bypass-RLS credentials");
    if(!local)await verifyTrainingRoute(pool);
    return pool;
  }catch(error){await pool.end();throw error;}
}
