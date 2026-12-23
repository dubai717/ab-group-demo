import type {Pool} from 'pg';
import {assertVerifiedDatabaseTls} from '../src/database.js';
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

export async function verifyTrainingRoute(pool:Pool){
  const c=await pool.connect();
  try{
    assertVerifiedDatabaseTls(c);
    await c.query('begin read only');
    await c.query("select set_config('ab.tenant',$1,true)",[trainingTenant]);
    const result=await c.query(`select 1 from ab.settings where tenant_id=$1 and key='training-cycle-v1'
      and value->>'cycle' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      and value->>'protectedHash' ~ '^[a-f0-9]{64}$'
      and current_user='ab_runtime' and session_user='ab_runtime'`,[trainingTenant]);
    if(result.rowCount!==1)throw Error('TRAINING_CYCLE_NOT_VERIFIED');
  }finally{try{await c.query('rollback');}finally{c.release();}}
}
