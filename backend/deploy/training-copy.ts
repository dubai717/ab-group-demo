// No web import. Only accept a restored, disposable local PostgreSQL database.
// A clean copy is a candidate for review, never an in-place reset.
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {security,requireOk} from '../src/core.js';
import {inventory,retain,scope,trainingTenant} from '../src/training-cycle.js';
import {docker} from './backup-restore-drill.js';

export async function cleanCandidate(source:Pool,container:string,key:string){
  const s=await source.connect(),cycle=randomUUID();
  const database='ab_backup_'+cycle.replaceAll('-','');
  let target:Pool|undefined;
  try{
    const cp=(s as any).connectionParameters;
    requireOk(cp.host==='127.0.0.1'&&cp.user==='postgres'&&
      ((cp.database==='ab_drill'&&cp.port===5547&&container==='ab-backup-drill-postgres')||
      (/^ab_backup_[a-f0-9]{32}$/.test(cp.database)&&/^ab-[a-z0-9-]+$/.test(container))),403,'localRestoreOnly');
    const exec=(cmd:string[],input?:Buffer)=>docker(['exec','-i',container,...cmd],{},input);
    await s.query('begin isolation level repeatable read read only');
    const cipher=security(key);
    const before=await inventory(s,cipher);
    requireOk(!before.blockers.length,409,'unclassifiedTrainingRows');
    const ddl=await exec(['pg_dump','-U','postgres','--schema=ab','--schema-only','--no-owner','-Fc',cp.database]);
    await exec(['createdb','-U','postgres','-T','template0',database]);
    await exec(['pg_restore','-U','postgres','--exit-on-error','--single-transaction','--no-owner','-d',database],ddl);
    target=new Pool({host:'127.0.0.1',port:cp.port,database,user:'postgres',password:cp.password,max:1});
    const d=await target.connect();
    try{
      await d.query('begin');
      await d.query("set local timezone='UTC'");
      await d.query('create table public.ab_schema_migrations(name text primary key,sha256 text not null,applied_at timestamptz not null default now())');
      const migrations=(await s.query('select json_agg(m)::text body from public.ab_schema_migrations m')).rows[0].body;
      await d.query('insert into public.ab_schema_migrations select * from json_populate_recordset(null::public.ab_schema_migrations,$1::json)',[migrations]);
      for(const table of retain){
        if(!before.rows.some(r=>r.table===table&&r.keep))continue;
        const {where,args,keep,from}=scope(table);
        // Transport JSON as text, including timestamps, encrypted values and exact decimals.
        const columns=(await s.query("select string_agg(quote_ident(attname),',' order by attnum) names from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped and attgenerated='' and attidentity=''",['ab.'+table])).rows[0].names;
        const body=(await s.query(`select json_agg(a)::text body from ${from} where ${where} and (${keep})`,args)).rows[0].body;
        await d.query(`insert into ab."${table}" (${columns}) select ${columns} from json_populate_recordset(null::ab."${table}",$1::json)`,[body]);
      }
      const after=await inventory(d,cipher);
      requireOk(!after.blockers.length&&after.protectedHash===before.protectedHash&&after.rows.every(r=>r.exclude===0),409,'trainingParity');
      const checked=await d.query("select count(*)::int n from ab.users u where tenant_id=$1 and ((status='Active')=exists(select 1 from ab.principal(u.auth_id) p where p.id=u.id and p.tenant_id=u.tenant_id))",[trainingTenant]);
      requireOk(checked.rows[0].n===5,409,'trainingIdentityMismatch');
      const report=before.rows.map(r=>({...r,after:after.rows.find(a=>a.table===r.table)?.before??0}));
      await d.query("insert into ab.settings(tenant_id,key,value) values($1,'training-cycle-v1',$2)",[trainingTenant,{cycle,report,protectedHash:after.protectedHash}]);
      await d.query('set local role ab_runtime');
      requireOk((await d.query('select count(*)::int n from ab.companies')).rows[0].n===0,409,'missingIsolation');
      await d.query('commit');
      return {cycle,database,report,fingerprint:before.fingerprint,protectedHash:after.protectedHash};
    }catch(error){await d.query('rollback');throw error;}finally{d.release();}
  }finally{await s.query('rollback');s.release();await target?.end();}
}
