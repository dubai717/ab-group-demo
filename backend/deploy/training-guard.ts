import type {PoolClient} from 'pg';
import {retain,trainingTenant} from '../src/training-cycle.js';

// Only constants and known SQLSTATEs can reach the Actions log.
const states=new Set(['23502','23503','23505','23514','42501','42P01','42703','42704','42883','22P02','25006','57014','3D000','28P01','08006','ECONNREFUSED']);
const labels=new Set(['localRestoreOnly','unclassifiedTrainingRows','trainingParity','trainingIdentityMismatch','missingIsolation']);
export function diagnostic(error:unknown){
  const code=(error as {code?:string})?.code;
  return code&&(states.has(code)||labels.has(code))?code:'CHECK_FAILED';
}

export async function insertRetained(c:PoolClient,table:string,columns:string,body:string){
  if(!retain.includes(table))throw Error();
  try{
    if(table==='finance_items'){
      // The original immutable company scopes must pass the real catalogue trigger.
      // The owner is the one already copied from the approved five-user snapshot.
      const owner=await c.query(`select id from ab.users where tenant_id=$1 and role_id='owner'
        and status='Active' and username='trial_4db27b82b8bf'`,[trainingTenant]);
      if(owner.rowCount!==1){
        console.error('TRAINING_STOP stage=catalogue reason=active_owner_missing_or_ambiguous');
        throw Error();
      }
      await c.query("select set_config('ab.tenant',$1,true),set_config('ab.actor',$2,true)",[trainingTenant,owner.rows[0].id]);
      if(!(await c.query('select ab.tenant()=$1 as ok',[trainingTenant])).rows[0].ok)throw Error();
    }
    await c.query(`insert into ab."${table}" (${columns}) select ${columns} from json_populate_recordset(null::ab."${table}",$1::json)`,[body]);
    if(table==='finance_items')
      await c.query("select set_config('ab.actor','',true),set_config('ab.tenant','',true)");
    // On error the enclosing transaction must roll back before releasing this client.
  }catch(error){
    console.error('TRAINING_STOP stage=insert table='+table+' reason='+diagnostic(error));
    throw error;
  }
}
