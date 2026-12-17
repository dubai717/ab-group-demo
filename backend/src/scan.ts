import { Pool } from "pg";
import { scanWithClamAv } from "./scan-clamav.js";
import { assertVerifiedDatabaseTls,databaseOptions } from "./database.js";
import { security, sha, supabase, supabaseKeys } from "./core.js";
// The private staging worker scans in its own process. Existing HTTPS integrations remain supported.
const localEngine=process.env.SCANNER_ENGINE==="clamav";
if(localEngine){
 const origin=new URL(process.env.SUPABASE_URL||"").origin;
 if(process.env.APP_ENV!=="staging"||sha(origin)!=="9ea1a5dcb06a135b7c29d99699651b34d11f795d525b7861865c0c842fff954f"||process.env.SUPABASE_BUCKET!=="ab-private-test")
  throw Error("ClamAV worker requires the pinned staging project");
 const ref=new URL(origin).hostname.split(".")[0],db=new URL(process.env.SCANNER_DATABASE_URL||"");
 const direct=db.hostname==="db."+ref+".supabase.co";
 const pooler=db.hostname.endsWith(".pooler.supabase.com")&&decodeURIComponent(db.username).endsWith("."+ref);
 if(!direct&&!pooler)throw Error("Scanner database must belong to the staging project");

}
for (const key of [
  "SCANNER_DATABASE_URL",
  ...(localEngine?[]:["SCANNER_URL","SCANNER_TOKEN"]),
  "DATA_ENCRYPTION_KEY",
  "SUPABASE_URL",
])
  if (!process.env[key]) throw Error(key + " required");
const endpoint = localEngine?null:new URL(process.env.SCANNER_URL!);
if (
  endpoint && endpoint.protocol !== "https:" &&
  !(process.env.APP_ENV === "local" && endpoint.hostname === "127.0.0.1")
)
  throw Error("Scanner requires HTTPS");
const pool = new Pool({
    ...databaseOptions(
      process.env.SCANNER_DATABASE_URL!,
      process.env.APP_ENV === "local",
    ),
  }),
  cipher = security(process.env.DATA_ENCRYPTION_KEY!);
const keys = supabaseKeys();
if (!keys.secret) throw Error("SUPABASE_SECRET_KEY required");
const { objects } = supabase(
  process.env.SUPABASE_URL!,
  keys.publishable,
  keys.secret,
  process.env.SUPABASE_BUCKET || "ab-private-test",
);
try {
  if(localEngine){
    const connection=await pool.connect();
    try{
    assertVerifiedDatabaseTls(connection);
    const {rows:[role]}=await connection.query(`select pg_has_role(current_user,'ab_scanner','MEMBER') and not rolsuper
     and not rolbypassrls and not pg_has_role(current_user,'ab_runtime','MEMBER') as scoped
     from pg_roles where rolname=current_user`);
    if(!role?.scoped)throw Error("Dedicated scanner database login required");
    }finally{connection.release();}
  }
  const detailedDocuments=(await pool.query("select to_regprocedure('ab.record_scan(uuid,text,text)') is not null as ready")).rows[0].ready;
  async function record(row:any,result:string,reason:string|null){
    if(!row.vehicle&&!row.customer&&detailedDocuments){
      await pool.query("select ab.record_scan($1,$2,$3)",[row.id,result,reason]);
      return;
    }
    await pool.query(row.vehicle?"select ab.record_vehicle_scan($1,$2)":row.customer?"select ab.record_customer_scan($1,$2)":"select ab.record_scan($1,$2)",[row.id,result]);
  }
  const jobs=(await pool.query("select * from ab.pending_documents()")).rows.map(r=>({...r,customer:false,vehicle:false}));
  if((await pool.query("select to_regprocedure('ab.pending_customer_files()') ok")).rows[0].ok)
    jobs.push(...(await pool.query("select * from ab.pending_customer_files()")).rows.map(r=>({...r,customer:true,vehicle:false})));
  if((await pool.query("select to_regprocedure('ab.pending_vehicle_files()') ok")).rows[0].ok)jobs.push(...(await pool.query("select * from ab.pending_vehicle_files()")).rows.map(r=>({...r,customer:false,vehicle:true})));
  console.log("Scanner batch size:",jobs.length);
  let failures=0;
  for (const row of jobs) {
    try{
    const encrypted = await objects.get(row.storage_key),
      bytes = Buffer.from(cipher.open(encrypted.toString()).bytes, "base64");
    if (sha(bytes) !== row.sha256) {
      await record(row,"rejected","integrity_mismatch");
      continue;
    }
    let status;
    if(localEngine){
      status=await scanWithClamAv(bytes);
    }else{
      const r = await fetch(endpoint!, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + process.env.SCANNER_TOKEN,
          "Content-Type": row.mime,
        },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) throw Error("Scanner unavailable; document remains quarantined");
      const result = (await r.json()) as any;
      if (!["clean", "rejected"].includes(result.status))
        throw Error("Scanner returned invalid result");
      status=result.status;
    }
    await record(row,status,status==="rejected"?"scanner_rejected":null);
    }catch(error){
      if(!localEngine)throw error;
      failures++;
    }
  }
  if(failures)throw Error("Staging scanner could not process "+failures+" queued attachments");
} finally {
  await pool.end();
}
