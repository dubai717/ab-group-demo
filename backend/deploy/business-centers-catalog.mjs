// Trusted controller catalog: candidate SQL is compared as data, never executed/imported.
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const cataloguePath='supabase/proposed/030_accounting_item_catalogue.sql';
const catalogueName=cataloguePath.split('/').at(-1);
const catalogueHash='715f92c5a1a2977a4722ab6bcaf728bdadd2f91715139ccbec0d407a1f47efac';
const permissionsPath='supabase/proposed/031_ledger_scoped_read_permissions.sql';
const permissionsName=permissionsPath.split('/').at(-1);
const permissionsHash='42a02e1290a1cd469d3cb9935f487c3a78a930d63fcc1dfc810394d473ac2acf';
const groupInvestorPath='docs/proposals/group-investor-agreements.review-only.sql';
const groupInvestorName='034_group_investor_agreements.sql';
export function groupInvestorMigration(root='.'){
 const sha256='80f975c4d53fe4c75b24a94fe6a99e773c9bfc34b46d40bacbaafd49ee6f3b57';
 const sql=readFileSync(root+'/'+groupInvestorPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'GROUP_INVESTOR_SQL_HASH');
 return {name:groupInvestorName,path:groupInvestorPath,sha256,tables:[],sql};
}
const investorDraftPath='docs/proposals/investor-agreement-draft-before-scan.review-only.sql';
const investorDraftName='035_investor_agreement_draft_before_scan.sql';
export function investorDraftMigration(root='.'){
 const sha256='7c9db0f428702538e057d1fb0d067c5ce601e970e495cffeb2eb80fd0fb1fd86';
 const sql=readFileSync(root+'/'+investorDraftPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'INVESTOR_DRAFT_SQL_HASH');
 return {name:investorDraftName,path:investorDraftPath,sha256,tables:[],sql};
}
const manualInvestorPath='docs/proposals/staging-investor-manual-approval.review-only.sql';
const manualInvestorName='036_staging_investor_manual_approval.sql';
export function manualInvestorMigration(root='.'){
 const sha256='0b558765347fea9bcfb933dc42001319a8f93ec4f83579ce9c2a1961077bed3a';
 const sql=readFileSync(root+'/'+manualInvestorPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'MANUAL_INVESTOR_SQL_HASH');
 return {name:manualInvestorName,path:manualInvestorPath,sha256,tables:[],sql};
}
const investorAmendmentPath='docs/proposals/investor-draft-attachment.review-only.sql';
const investorAmendmentName='037_investor_draft_attachment.sql';
export function investorAmendmentMigration(root='.'){
 const sha256='209886db266edd9be235cf1bed359604b105b061b33453791d97406d6ef8e7cf';
 const sql=readFileSync(root+'/'+investorAmendmentPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'INVESTOR_AMENDMENT_SQL_HASH');
 return {name:investorAmendmentName,path:investorAmendmentPath,sha256,tables:[],sql};
}
const vehiclePinPath='docs/proposals/vehicle-investor-version-pin.review-only.sql';
const vehiclePinName='038_vehicle_investor_version_pin.sql';
export function vehiclePinMigration(root='.'){
 const sha256='780f05eb7d173949638cb508c0e4b0e3e263128e44427c53700d698a7c64053d';
 const sql=readFileSync(root+'/'+vehiclePinPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'VEHICLE_INVESTOR_PIN_SQL_HASH');
 return {name:vehiclePinName,path:vehiclePinPath,sha256,tables:[],sql};
}
const cashPath='docs/proposals/investor-cash-receipts.review-only.sql';
const cashName='039_investor_cash_receipts.sql';
export function cashReceiptMigration(root='.'){
 const sha256='d1928755333b1493727fc7794a42071e389a1d0cea0a98141e42b1c59fab80be';
 const sql=readFileSync(root+'/'+cashPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'INVESTOR_CASH_RECEIPT_SQL_HASH');
 return {name:cashName,path:cashPath,sha256,tables:['investor_cash_receipts'],sql};
}
const refundPath='docs/proposals/investor-cash-refunds.review-only.sql';
const refundName='040_investor_cash_refunds.sql';
export function cashRefundMigration(root='.'){
 const sha256='8152c7b32927b2d10f2aeb4c0879555b4c6b727ef135dda43c281f2a8fe263a6';
 const sql=readFileSync(root+'/'+refundPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'INVESTOR_CASH_REFUND_SQL_HASH');
 return {name:refundName,path:refundPath,sha256,tables:['investor_cash_refunds'],sql};
}
const settlementPath='docs/proposals/investor-principal-settlement.review-only.sql';
const settlementName='041_investor_principal_settlement.sql';
export function principalSettlementMigration(root='.'){
 const sha256='cdf01e75bbd3833dc20a37713ac2284c859094d1328019e4ece823e04ec25d0b';
 const sql=readFileSync(root+'/'+settlementPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'PRINCIPAL_SETTLEMENT_SQL_HASH');
 return {name:settlementName,path:settlementPath,sha256,tables:['investor_custody'],sql};
}
// Deployed investor entries already use the same numeric prefixes. Match full identities.
export const fundsName='042_optional_fund_limits.sql';
const fundsPath='backend/review/optional-fund-limits.sql';
export function fundsMigration(root='.'){
 const sha256='cd0df8e3441c5961c5184067771030aacd438cc22adb754811e390c973f40488';
 const sql=readFileSync(root+'/'+fundsPath,'utf8');
 need(createHash('sha256').update(sql).digest('hex')===sha256,'FUNDS_SQL_HASH');
 return {name:fundsName,path:fundsPath,sha256,tables:['finance_funds'],sql};
}

const communicationPins = [
  [
    "034_group_agent_research_jobs.sql",
    "3f017bbe29c2c51efe41c064151700b30074a770a6949afca9d50ff52fdef7f7"
  ],
  [
    "035_whatsapp.sql",
    "fd8b58ff220e4ba81b7359cfed22aad259f83a3ad4149c30bb0e8bc71ef0e894"
  ],
  [
    "036_whatsapp_queue.sql",
    "599aab1e422f01c8aa153b3f3a2760c385abcc58e1a67acfc5c5050cedc74350"
  ],
  [
    "037_communication_review_scopes.sql",
    "3bf7af911f7fd09f143d2349385b32a7004bed18964d3ceca6279f59cda915ef"
  ]
];
export const isCommunication = name => communicationPins.some(([id]) => id===name);
export function communicationPlan(root='.'){
 return communicationPins.map(([name,sha256])=>{
  const path='supabase/proposed/'+name;
  const body=readFileSync(root+'/'+path,'utf8');
  need(createHash('sha256').update(body).digest('hex')===sha256,'COMMUNICATION_SQL_HASH');
  const sql=/^BEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body)?.[1];
  need(sql,'COMMUNICATION_TRANSACTION_ENVELOPE');
  const tables=Array.from(sql.matchAll(/CREATE TABLE ab\.(wa_[a-z_]+)\(/g),m=>m[1]);
  return {name,path,sha256,sql,tables};
 });
}
export const requiresSchemaOwner=plan=>plan.some(m=>m.name===companyPermissionsName||m.name===fundsName||isCommunication(m.name))||plan.some(m=>[catalogueName,permissionsName,followupsName,collectorPermissionName,groupInvestorName,investorDraftName,manualInvestorName,investorAmendmentName,vehiclePinName,cashName,refundName,settlementName].includes(m.name));
export function scopedLedgerPermissionsMigration(root='.'){
 const body=readFileSync(root+'/'+permissionsPath,'utf8');
 need(createHash('sha256').update(body).digest('hex')===permissionsHash,'SCOPED_LEDGER_PERMISSIONS_SQL_HASH');
 const envelope=/^-- [^\n]+\nBEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope,'SCOPED_LEDGER_PERMISSIONS_TRANSACTION_ENVELOPE');
 return {name:permissionsName,path:permissionsPath,sha256:permissionsHash,tables:[],sql:envelope[1]};
}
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
 if(plan.some(m=>m.name===companyPermissionsName)){
  const trusted=companyPermissionsMigration(), prior=plan.slice(0,-1);
  need(JSON.stringify(plan.at(-1))===JSON.stringify(trusted)&&
       !prior.some(m=>m.name===companyPermissionsName)&&prior.at(-1)?.name===fundsName,'COMPANY_PERMISSIONS_PIN_ORDER');
  const current=rows.filter(m=>m.name===companyPermissionsName);
  need(validateBusinessLedger(rows.filter(m=>m.name!==companyPermissionsName),base,prior).length===0,'COMPANY_PERMISSIONS_REQUIRES_042');
  need(current.length===0||current.length===1&&current[0].sha256===trusted.sha256,'COMPANY_PERMISSIONS_LEDGER_HASH');
  return current.length?[]:[trusted];
 }
 if(plan.some(m=>m.name===fundsName)){
  const trusted=fundsMigration(), prior=plan.slice(0,-1);
  need(JSON.stringify(plan.at(-1))===JSON.stringify(trusted)&&
       !prior.some(m=>m.name===fundsName)&&prior.some(m=>isCommunication(m.name)),'FUNDS_PIN_ORDER');
  const current=rows.filter(m=>m.name===fundsName);
  need(validateBusinessLedger(rows.filter(m=>m.name!==fundsName),base,prior).length===0,'FUNDS_REQUIRES_COMPLETE_COMMUNICATION');
  need(current.length===0||current.length===1&&current[0].sha256===trusted.sha256,'FUNDS_LEDGER_HASH');
  return current.length?[]:[trusted];
 }
 if(plan.some(m=>isCommunication(m.name))){
  const expected=communicationPlan(), prior=plan.filter(m=>!isCommunication(m.name));
  need(JSON.stringify(plan)===JSON.stringify([...prior,...expected]),'COMMUNICATION_PIN_ORDER');
  const current=rows.filter(m=>isCommunication(m.name));
  const old=rows.filter(m=>!isCommunication(m.name));
  need(prior.some(m=>m.name===settlementName)&&old.some(m=>m.name===settlementName)&&
       validateBusinessLedger(old,base,prior).length===0,'COMMUNICATION_REQUIRES_COMPLETE_041');
  // Accept only the original atomic bundle or the full pinned extension.
  need([0,3,4].includes(current.length)&&expected.slice(0,current.length).every(m=>
       current.some(r=>r.name===m.name&&r.sha256===m.sha256)),'COMMUNICATION_LEDGER');
  return expected.slice(current.length);
 }
 need(rows.length>=base.length&&rows.length<=base.length+plan.length,'BUSINESS_LEDGER_COUNT');
 need(base.length===13&&base.every(m=>rows.some(r=>r.name===m.name&&r.sha256===m.sha256)),'BUSINESS_BASE_LEDGER');
 const applied=rows.filter(r=>!base.some(m=>m.name===r.name));
 const special=applied.find(r=>r.name===catalogueName);
 const ordered=plan.filter(m=>![catalogueName,permissionsName,followupsName,collectorPermissionName,groupInvestorName,investorDraftName,manualInvestorName,investorAmendmentName,vehiclePinName,cashName,refundName,settlementName].includes(m.name)),catalogue=plan.find(m=>m.name===catalogueName);
 const permissions=plan.find(m=>m.name===permissionsName),permissionsApplied=applied.find(r=>r.name===permissionsName);
 const ordinary=applied.filter(r=>![catalogueName,permissionsName,followupsName,collectorPermissionName,groupInvestorName,investorDraftName,manualInvestorName,investorAmendmentName,vehiclePinName,cashName,refundName,settlementName].includes(r.name));
 need(new Set(rows.map(r=>r.name)).size===rows.length,'BUSINESS_DUPLICATE_LEDGER_ROW');
 need(ordinary.length<=ordered.length&&ordered.slice(0,ordinary.length).every(m=>ordinary.some(r=>r.name===m.name&&r.sha256===m.sha256)),'BUSINESS_LEDGER_PREFIX');
 if(special||catalogue)need(ordinary.length>=14,'CATALOGUE_REQUIRES_027');
 if(special)need(catalogue&&special.sha256===catalogue.sha256,'CATALOGUE_LEDGER_HASH');
 if(permissions)need(catalogue,'SCOPED_LEDGER_PERMISSIONS_REQUIRES_030');
 if(permissionsApplied)need(special&&permissions&&permissions.sha256===permissionsApplied.sha256,'SCOPED_LEDGER_PERMISSIONS_LEDGER_HASH');
 const followups=plan.find(m=>m.name===followupsName),followupsApplied=applied.find(r=>r.name===followupsName);
 if(followups)need(permissions,'COLLECTION_ACCOUNT_FOLLOWUPS_REQUIRES_031');
 if(followups)need(permissionsApplied,'COLLECTION_ACCOUNT_FOLLOWUPS_REQUIRES_APPLIED_031');
 if(followupsApplied)need(permissionsApplied&&followups&&followups.sha256===followupsApplied.sha256,'COLLECTION_ACCOUNT_FOLLOWUPS_LEDGER_HASH');
 const collector=plan.find(m=>m.name===collectorPermissionName),collectorApplied=applied.find(r=>r.name===collectorPermissionName);
 if(collector)need(followups&&followupsApplied,'ASSIGNED_COLLECTOR_PERMISSION_REQUIRES_APPLIED_032');
 if(collectorApplied)need(collector&&collector.sha256===collectorApplied.sha256,'ASSIGNED_COLLECTOR_PERMISSION_LEDGER_HASH');
 const group=plan.find(m=>m.name===groupInvestorName),groupApplied=applied.find(r=>r.name===groupInvestorName);
 if(group)need(collectorApplied,'GROUP_INVESTOR_REQUIRES_APPLIED_033');
 if(groupApplied)need(group&&group.sha256===groupApplied.sha256,'GROUP_INVESTOR_LEDGER_HASH');
 const draft=plan.find(m=>m.name===investorDraftName),draftApplied=applied.find(r=>r.name===investorDraftName);
 if(draft)need(groupApplied,'INVESTOR_DRAFT_REQUIRES_APPLIED_034');
 if(draftApplied)need(draft&&draft.sha256===draftApplied.sha256,'INVESTOR_DRAFT_LEDGER_HASH');
 const manual=plan.find(m=>m.name===manualInvestorName),manualApplied=applied.find(r=>r.name===manualInvestorName);
 if(manual)need(draftApplied,'MANUAL_INVESTOR_REQUIRES_APPLIED_035');
 if(manualApplied)need(manual&&manual.sha256===manualApplied.sha256,'MANUAL_INVESTOR_LEDGER_HASH');
 const amendment=plan.find(m=>m.name===investorAmendmentName),amendmentApplied=applied.find(r=>r.name===investorAmendmentName);
 if(amendment)need(manualApplied,'INVESTOR_AMENDMENT_REQUIRES_APPLIED_036');
 if(amendmentApplied)need(amendment&&amendment.sha256===amendmentApplied.sha256,'INVESTOR_AMENDMENT_LEDGER_HASH');
 const pin=plan.find(m=>m.name===vehiclePinName),pinApplied=applied.find(r=>r.name===vehiclePinName);
 if(pin)need(amendmentApplied,'VEHICLE_INVESTOR_PIN_REQUIRES_APPLIED_037');
 if(pinApplied)need(pin&&pin.sha256===pinApplied.sha256,'VEHICLE_INVESTOR_PIN_LEDGER_HASH');
 const cash=plan.find(m=>m.name===cashName),cashApplied=applied.find(r=>r.name===cashName);
 if(cash)need(pinApplied,'INVESTOR_CASH_REQUIRES_APPLIED_038');
 if(cashApplied)need(cash&&cash.sha256===cashApplied.sha256,'INVESTOR_CASH_LEDGER_HASH');
 const refund=plan.find(m=>m.name===refundName),refundApplied=applied.find(r=>r.name===refundName);
 if(refund)need(cashApplied,'INVESTOR_REFUND_REQUIRES_APPLIED_039');
 if(refundApplied)need(refund&&refund.sha256===refundApplied.sha256,'INVESTOR_REFUND_LEDGER_HASH');
 const settlement=plan.find(m=>m.name===settlementName),settled=applied.find(r=>r.name===settlementName);
 if(settlement)need(refundApplied,'PRINCIPAL_SETTLEMENT_REQUIRES_APPLIED_040');
 if(settled)need(settlement&&settlement.sha256===settled.sha256,'PRINCIPAL_SETTLEMENT_LEDGER_HASH');
 return [...(settlement&&!settled?[settlement]:[]),...(refund&&!refundApplied?[refund]:[]),...(cash&&!cashApplied?[cash]:[]),...(pin&&!pinApplied?[pin]:[]),...(amendment&&!amendmentApplied?[amendment]:[]),...(manual&&!manualApplied?[manual]:[]),...(draft&&!draftApplied?[draft]:[]),...(group&&!groupApplied?[group]:[]),...(catalogue&&!special?[catalogue]:[]),...(permissions&&!permissionsApplied?[permissions]:[]),...(followups&&!followupsApplied?[followups]:[]),...(collector&&!collectorApplied?[collector]:[]),...ordered.slice(ordinary.length)];
}
export function verifyBusinessCandidate(){
 const plan=businessCatalog();businessCatalog('candidate');
 const extra=readdirSync('candidate/supabase/additive').filter(x=>x.endsWith('.sql')||x.endsWith('.json')).sort();
 need(JSON.stringify(extra)===JSON.stringify(plan.map(m=>m.name).sort()),'UNREVIEWED_BUSINESS_ADDITION');if(existsSync('candidate/'+cataloguePath)){
  const trusted=catalogueMigration();catalogueMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+permissionsPath)){
  need(plan.some(m=>m.name===catalogueName),'SCOPED_LEDGER_PERMISSIONS_REQUIRES_030');
  const trusted=scopedLedgerPermissionsMigration();scopedLedgerPermissionsMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+followupsPath)){
  need(plan.some(m=>m.name===permissionsName),'COLLECTION_ACCOUNT_FOLLOWUPS_REQUIRES_031');
  const trusted=collectionAccountFollowupsMigration();collectionAccountFollowupsMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+collectorPermissionPath)){
  need(plan.some(m=>m.name===followupsName),'ASSIGNED_COLLECTOR_PERMISSION_REQUIRES_032');
  const trusted=assignedCollectorPermissionMigration();assignedCollectorPermissionMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+groupInvestorPath)){
  need(plan.some(m=>m.name===collectorPermissionName),'GROUP_INVESTOR_REQUIRES_033');
  const trusted=groupInvestorMigration();groupInvestorMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+investorDraftPath)){
  need(plan.some(m=>m.name===groupInvestorName),'INVESTOR_DRAFT_REQUIRES_034');
  const trusted=investorDraftMigration();investorDraftMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+manualInvestorPath)){
  need(plan.some(m=>m.name===investorDraftName),'MANUAL_INVESTOR_REQUIRES_035');
  const trusted=manualInvestorMigration();manualInvestorMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+investorAmendmentPath)){
  need(plan.some(m=>m.name===manualInvestorName),'INVESTOR_AMENDMENT_REQUIRES_036');
  const trusted=investorAmendmentMigration();investorAmendmentMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+vehiclePinPath)){
  need(plan.some(m=>m.name===investorAmendmentName),'VEHICLE_INVESTOR_PIN_REQUIRES_037');
  const trusted=vehiclePinMigration();vehiclePinMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+cashPath)){
  need(plan.some(m=>m.name===vehiclePinName),'INVESTOR_CASH_REQUIRES_038');
  const trusted=cashReceiptMigration();cashReceiptMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+refundPath)){
  need(plan.some(m=>m.name===cashName),'INVESTOR_REFUND_REQUIRES_039');
  const trusted=cashRefundMigration();cashRefundMigration('candidate');plan.push(trusted);
 }
 if(existsSync('candidate/'+settlementPath)){
  need(plan.some(m=>m.name===refundName),'PRINCIPAL_SETTLEMENT_REQUIRES_040');
  const trusted=principalSettlementMigration();principalSettlementMigration('candidate');plan.push(trusted);
 }
 if(communicationPins.some(([name])=>existsSync('candidate/supabase/proposed/'+name))){
  need(plan.some(m=>m.name===settlementName),'COMMUNICATION_REQUIRES_041');
  communicationPlan('candidate');
  plan.push(...communicationPlan());
 }
 if(existsSync('candidate/'+fundsPath)){
  need(plan.some(m=>isCommunication(m.name)),'FUNDS_REQUIRES_COMMUNICATION');
  fundsMigration('candidate');
  plan.push(fundsMigration());
 }
 if(existsSync('candidate/'+companyPermissionsPath)){
  need(plan.at(-1)?.name===fundsName,'COMPANY_PERMISSIONS_REQUIRES_042');
  companyPermissionsMigration('candidate');
  plan.push(companyPermissionsMigration());
 }
 return plan;
}
