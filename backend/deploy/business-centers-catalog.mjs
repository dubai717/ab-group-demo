// Trusted controller catalog: candidate SQL is compared as data, never executed/imported.
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const cataloguePath='supabase/proposed/030_accounting_item_catalogue.sql';
const catalogueName=cataloguePath.split('/').at(-1);
const catalogueHash='715f92c5a1a2977a4722ab6bcaf728bdadd2f91715139ccbec0d407a1f47efac';
const nextApproved=[
 ['028_investor_monthly_settlements.sql','2f997597dfd13540c68f714f191c349e611d7043648871caa4eeefc58938f94c'],
 ['029_operating_billing.sql','480957d07c28c728a6112d1aab969c5885ab634de0c7ef4da99b0a57825324e4'],
];
export function catalogueMigration(root='.'){
 const body=readFileSync(root+'/'+cataloguePath,'utf8');
 need(createHash('sha256').update(body).digest('hex')===catalogueHash,'CATALOGUE_SQL_HASH');
 const envelope=/^-- [^\n]+\nBEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'CATALOGUE_TRANSACTION_ENVELOPE');
 return {name:catalogueName,path:cataloguePath,sha256:catalogueHash,tables:[],sql:envelope[1]};
}
// Review-only until the trusted deployment controller explicitly approves this migration.
export function scopedLedgerPermissionsMigration(root='.'){
 const path='supabase/proposed/031_ledger_scoped_read_permissions.sql';
 const sha256='42a02e1290a1cd469d3cb9935f487c3a78a930d63fcc1dfc810394d473ac2acf';
 const body=readFileSync(root+'/'+path,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'SCOPED_LEDGER_PERMISSIONS_SQL_HASH');
 return {name:path.split('/').at(-1),path,sha256,tables:[],sql:body};
}
const followupsPath='supabase/proposed/032_collection_account_followups.sql';
const followupsName=followupsPath.split('/').at(-1);
export function collectionAccountFollowupsMigration(root='.'){
 const sha256='f7657413b1b8f92916d6c4df767079f31468aceeb1718e056c3806f4627eaf36';
 const body=readFileSync(root+'/'+followupsPath,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'COLLECTION_ACCOUNT_FOLLOWUPS_SQL_HASH');
 const envelope=/^BEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'COLLECTION_ACCOUNT_FOLLOWUPS_TRANSACTION_ENVELOPE');
 return {name:followupsName,path:followupsPath,sha256,tables:[],sql:envelope[1]};
}
const collectorPermissionPath='supabase/proposed/033_assigned_collection_followup_permission.sql';
const collectorPermissionName=collectorPermissionPath.split('/').at(-1);
export function assignedCollectorPermissionMigration(root='.'){
 const sha256='13597e5c00c1068eae251f3739584f4729d7d1447fb5b37547d012c0d3c77e6e';
 const body=readFileSync(root+'/'+collectorPermissionPath,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'ASSIGNED_COLLECTOR_PERMISSION_SQL_HASH');
 const envelope=/^-- [^\n]+\nBEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'ASSIGNED_COLLECTOR_PERMISSION_TRANSACTION_ENVELOPE');
 return {name:collectorPermissionName,path:collectorPermissionPath,sha256,tables:[],sql:envelope[1]};
}
export function groupAgentResearchJobsMigration(root='.'){
 const path='supabase/proposed/034_group_agent_research_jobs.sql';
 const sha256='3f017bbe29c2c51efe41c064151700b30074a770a6949afca9d50ff52fdef7f7';
 const body=readFileSync(root+'/'+path,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'GROUP_AGENT_RESEARCH_JOBS_SQL_HASH');
 const envelope=/^BEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'GROUP_AGENT_RESEARCH_JOBS_TRANSACTION_ENVELOPE');
 return {name:path.split('/').at(-1),path,sha256,tables:[],sql:envelope[1]};
}
const companyPermissionsPath='supabase/proposed/043_group_company_permissions.sql';
export const companyPermissionsName=companyPermissionsPath.split('/').at(-1);
export function companyPermissionsMigration(root='.'){
 const sha256='2ff86abcd67934719fa72034dbf9430152a1215a56e6c339940de1f5e4258d62';
 const body=readFileSync(root+'/'+companyPermissionsPath,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'COMPANY_PERMISSIONS_SQL_HASH');
 const envelope=/^-- [^\n]+\nBEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'COMPANY_PERMISSIONS_TRANSACTION_ENVELOPE');
 return {name:companyPermissionsName,path:companyPermissionsPath,sha256,tables:[],sql:envelope[1]};
}
export function businessCatalog(root='.'){
 const plan=JSON.parse(readFileSync('backend/deploy/business-centers-release-plan.json','utf8'));
 need(plan.format==='AB-REVIEWED-BUSINESS-SQL-1'&&[14,15,16].includes(plan.migrations?.length),'BUSINESS_CATALOG_FORMAT');
 return plan.migrations.map((m,i)=>{
  need(m.name===m.path.split('/').at(-1)&&m.path==='supabase/additive/'+m.name&&/^0\d\d_[a-z_]+\.sql$/.test(m.name)&&Number(m.name.slice(0,3))===14+i&&/^[a-f0-9]{64}$/.test(m.sha256),'BUSINESS_CATALOG_SEQUENCE');
  if(i>=14){const [name,hash]=nextApproved[i-14];need(m.name===name&&m.sha256===hash,'BUSINESS_LATER_APPROVAL_HASH');}
  const sql=readFileSync(root+'/'+m.path,'utf8');need(createHash('sha256').update(sql).digest('hex')===m.sha256,'BUSINESS_SQL_HASH');
  return {...m,sql};
 });
}
export function validateBusinessLedger(rows,base,plan=businessCatalog()){
 need(rows.length>=base.length&&rows.length<=base.length+plan.length,'BUSINESS_LEDGER_COUNT');
 need(base.length===13&&base.every(m=>rows.some(r=>r.name===m.name&&r.sha256===m.sha256)),'BUSINESS_BASE_LEDGER');
 const applied=rows.filter(r=>!base.some(m=>m.name===r.name));
 const special=applied.find(r=>r.name===catalogueName);
 const ordered=plan.filter(m=>m.name!==catalogueName),catalogue=plan.find(m=>m.name===catalogueName);
 const ordinary=applied.filter(r=>r.name!==catalogueName);
 need(new Set(rows.map(r=>r.name)).size===rows.length,'BUSINESS_DUPLICATE_LEDGER_ROW');
 need(ordinary.length<=ordered.length&&ordered.slice(0,ordinary.length).every(m=>ordinary.some(r=>r.name===m.name&&r.sha256===m.sha256)),'BUSINESS_LEDGER_PREFIX');
 if(special||catalogue)need(ordinary.length>=14,'CATALOGUE_REQUIRES_027');
 if(special)need(catalogue&&special.sha256===catalogue.sha256,'CATALOGUE_LEDGER_HASH');
 return [...(catalogue&&!special?[catalogue]:[]),...ordered.slice(ordinary.length)];
}
export function verifyBusinessCandidate(){
 const plan=businessCatalog();businessCatalog('candidate');
 const extra=readdirSync('candidate/supabase/additive').filter(x=>x.endsWith('.sql')||x.endsWith('.json')).sort();
 need(JSON.stringify(extra)===JSON.stringify(plan.map(m=>m.name).sort()),'UNREVIEWED_BUSINESS_ADDITION');if(existsSync('candidate/'+cataloguePath)){
  const trusted=catalogueMigration();catalogueMigration('candidate');plan.push(trusted);
 }
 return plan;
}

// Review-only. No automatic deployment or reset eligibility.
export function whatsappMigration(root='.'){
 const path='supabase/proposed/035_whatsapp.sql';
 const sha256='fd8b58ff220e4ba81b7359cfed22aad259f83a3ad4149c30bb0e8bc71ef0e894';
 const body=readFileSync(root+'/'+path,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'WHATSAPP_SQL_HASH');
 const envelope=/^BEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'WHATSAPP_TRANSACTION_ENVELOPE');
 return {name:path.split('/').at(-1),path,sha256,tables:[],sql:envelope[1]};
}

export function whatsappQueueMigration(root='.'){
 const path='supabase/proposed/036_whatsapp_queue.sql';
 const sha256='599aab1e422f01c8aa153b3f3a2760c385abcc58e1a67acfc5c5050cedc74350';
 const body=readFileSync(root+'/'+path,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'WHATSAPP_QUEUE_SQL_HASH');
 const envelope=/^BEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'WHATSAPP_QUEUE_TRANSACTION_ENVELOPE');
 return {name:path.split('/').at(-1),path,sha256,tables:[],sql:envelope[1]};
}

export function communicationReviewMigration(root='.'){
 const path='supabase/proposed/037_communication_review_scopes.sql';
 const sha256='3bf7af911f7fd09f143d2349385b32a7004bed18964d3ceca6279f59cda915ef';
 const body=readFileSync(root+'/'+path,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'COMMUNICATION_REVIEW_SQL_HASH');
 const envelope=/^BEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'COMMUNICATION_REVIEW_TRANSACTION_ENVELOPE');
 return {name:path.split('/').at(-1),path,sha256,tables:[],sql:envelope[1]};
}

const initialImportPath='supabase/proposed/044_initial_import.sql';
export const initialImportName=initialImportPath.split('/').at(-1);
export function initialImportMigration(root='.'){
 const sha256='581a31c941857b1c89215374614cb6a4d347fa8957efc49283ea79ae1cd7c602';
 const body=readFileSync(root+'/'+initialImportPath,'utf8');
 need(createHash('sha256').update(body).digest('hex')===sha256,'INITIAL_IMPORT_SQL_HASH');
 const envelope=/^-- [^\n]+\nBEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'INITIAL_IMPORT_TRANSACTION_ENVELOPE');
 return {name:initialImportName,path:initialImportPath,sha256,tables:['initial_sources','initial_documents'],sql:envelope[1]};
}
