import {rehearseCompanyPermissions} from "../deploy/company-permissions-restore-check.js";
import {rehearseFunds} from "../deploy/funds-restore-check.js";
import {preserveSnapshot as aclSnapshot,assertPreserved as verifyAcl} from '../deploy/preserved-staging-release.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {archive,restoreArchive} from '../src/backup.js';
import {transaction} from '../src/core.js';
import {businessCentersFixture} from './business-centers-fixture.js';
import {applyBusinessCenters} from '../deploy/business-centers-release.js';
import {principalSettlementMigration,cashRefundMigration,cashReceiptMigration,vehiclePinMigration,investorAmendmentMigration,manualInvestorMigration,investorDraftMigration,groupInvestorMigration,assignedCollectorPermissionMigration,businessCatalog,catalogueMigration,collectionAccountFollowupsMigration,scopedLedgerPermissionsMigration,validateBusinessLedger,type BusinessMigration} from '../deploy/business-centers-catalog.mjs';
import {approvedCatalog} from '../deploy/safe-staging-additives.js';
import {schemaReadiness} from '../deploy/schema-readiness.js';
import {companyPermissionsMigration,fundsMigration,communicationPlan,requiresSchemaOwner} from '../deploy/business-centers-catalog.mjs';
import {manifest} from '../deploy/backup-restore-drill.js';
import {localTestContainer,localTestPort} from './setup.js';

async function rehearsal(testLater:boolean,testPermissions=false){
    const f=await businessCentersFixture();
    const name='ab_restore_'+randomUUID().replaceAll('-','');
    const env={...process.env};
    for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])delete env[key];
    const docker=(args:string[],input?:Buffer)=>execFileSync('docker',['--host=unix:///var/run/docker.sock','exec',...args],
        {env,input,stdio:['pipe','pipe','pipe'],maxBuffer:64*1024*1024});
    let target:Pool|undefined,runtime:Pool|undefined,created=false;
    try{
        assert.match(f.sourceDatabase,/^ab_backup_[a-f0-9]+$/);
        for(const file of ['026_investor_registry_versions.sql','027_investor_electronic_access.sql'])
            await f.admin.query(await readFile('supabase/additive/'+file,'utf8'));
        const base=await approvedCatalog(),ordinary=businessCatalog(),catalogue=catalogueMigration();
        assert.equal(catalogue.sha256,'715f92c5a1a2977a4722ab6bcaf728bdadd2f91715139ccbec0d407a1f47efac');
        const initial=[...base,...ordinary];
        for(const entry of initial)await f.admin.query('insert into public.ab_schema_migrations(name,sha256) values($1,$2) on conflict(name) do nothing',[entry.name,entry.sha256]);
        await f.admin.query('create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz)');
        await f.admin.query('insert into auth.users(id,email,email_confirmed_at) select auth_id,auth_email,now() from ab.users');
        const viewer=await f.employee(),editor=await f.employee();
        for(const [actor,actions] of [[viewer,['ledger_view']],[editor,['ledger_view','ledger_item_manage']]] as const){
            for(const action of actions)await f.req('POST','/api/users/'+actor.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
        }
        const unused=async(companyId:string)=>f.req('POST','/api/ledger/items',{nameAr:'بند اصطناعي',nameEn:'Synthetic item',
            category:'general',companyIds:[companyId],invoice:false,receipt:true,payment:false,methods:['manual']});
        const own=await unused(f.co1),other=await unused(f.co2);
        const invoice=await f.bill('300');
        await f.collection('200');
        await f.proof();
        const tables=(await f.admin.query("select tablename from pg_tables where schemaname='ab' and tablename<>'permissions' order by tablename")).rows.map(r=>String(r.tablename));
        assert(tables.every(name=>/^[a-z0-9_]+$/.test(name)));
        const snapshot=async(pool:Pool)=>Object.fromEntries(await Promise.all(tables.map(async table=>[table,
            (await pool.query("select to_jsonb(t)-'catalogue_company_ids' row from ab."+table+" t order by (to_jsonb(t)-'catalogue_company_ids')::text")).rows])));
        const permissions=async(pool:Pool)=>(await pool.query('select id from ab.permissions order by id')).rows.map(r=>r.id);
        const schema=async(pool:Pool)=>(await pool.query(`select
            (select relrowsecurity from pg_class where oid='ab.finance_items'::regclass) as rls,
            (select json_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint where conrelid='ab.finance_items'::regclass or confrelid='ab.finance_items'::regclass) as links,
            has_table_privilege('ab_runtime','ab.finance_items','DELETE') as runtime_delete`)).rows[0];
        const before=await snapshot(f.admin),previousPermissions=await permissions(f.admin),previousSchema=await schema(f.admin);
        assert.equal(previousSchema.rls,true);
        assert.equal(previousSchema.runtime_delete,false);
        const dump=docker([localTestContainer,'pg_dump','-U','postgres','-d',f.sourceDatabase,'-Fc','--no-owner']);
        const key=randomBytes(32).toString('base64'),restored=restoreArchive(archive(dump,new Map(f.objects.rows),key),key);
        assert.deepEqual(restored.objects,new Map(f.objects.rows));
        docker([localTestContainer,'createdb','-U','postgres',name]);created=true;
        docker(['-i',localTestContainer,'pg_restore','-U','postgres','-d',name,'--no-owner','--exit-on-error'],restored.database);
        const connection={host:'127.0.0.1',port:localTestPort,database:name};
        target=new Pool({...connection,user:'postgres',password:f.secret.admin});
        runtime=new Pool({...connection,user:'ab_runtime',password:f.secret.runtime});
        assert.equal((await schemaReadiness(target,runtime,true)).pending,1);
        assert.deepEqual(await snapshot(target),before);
        assert.deepEqual(await permissions(target),previousPermissions);
        assert.deepEqual(await schema(target),previousSchema);
        const plan=[...ordinary,catalogue];
        const ledger=async()=>(await target!.query('select name,sha256 from public.ab_schema_migrations order by name')).rows;
        const context=async()=>({ledger:await ledger(),manifest:await manifest(target! as any)});
        const initialLedger=await ledger(),backup=await context();
        assert.equal(initialLedger.length,27);
        assert.deepEqual(validateBusinessLedger(initialLedger,base,plan).map(m=>m.name),[catalogue.name]);
        assert.equal((await applyBusinessCenters(target,backup,{dryRun:true,plan})).applied,1);
        assert.deepEqual(await ledger(),initialLedger);
        assert.equal((await schema(target)).runtime_delete,false);
        assert.equal((await applyBusinessCenters(target,backup,{rehearsed:true,plan})).applied,1);
        const after030=await ledger();
        assert.equal(after030.length,28);
        assert.throws(()=>validateBusinessLedger(after030.map(entry=>entry.name===catalogue.name?{...entry,sha256:'0'.repeat(64)}:entry),base,plan),/CATALOGUE_LEDGER_HASH/);
        assert.deepEqual(after030.find(r=>r.name===catalogue.name),{name:catalogue.name,sha256:catalogue.sha256});
        assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan})).applied,0);
        assert.deepEqual(await ledger(),after030);
        assert.deepEqual(await snapshot(target),before);
        assert.deepEqual((await permissions(target)).filter(id=>!previousPermissions.includes(id)),['ledger_item_create','ledger_item_edit']);
        assert.deepEqual(await schema(target),{...previousSchema,runtime_delete:true});
        assert.equal((await schemaReadiness(target,runtime,true)).pending,0);
        assert.equal((await runtime.query('select id from ab.finance_items')).rowCount,0);
        await transaction(runtime,f.org.tenant,f.org.user,async c=>{
            const balance=(await c.query('select amount::text,ab.financial_allocation_total(id)::text paid,(amount-ab.financial_allocation_total(id))::text outstanding from ab.vehicle_invoices where id=$1',[invoice.id])).rows[0];
            assert.deepEqual(balance,{amount:'300.000',paid:'200.000',outstanding:'100.000'});
        });
        const use=(actor:string,fn:Parameters<typeof transaction>[3])=>transaction(runtime!,f.org.tenant,actor,fn);
        const remove=(actor:string,id:string)=>use(actor,c=>c.query('delete from ab.finance_items where id=$1 returning id',[id]));
        const denied=(error:any)=>error.code==='42501';
        await assert.rejects(remove(f.org.user,own.id),denied); // Legacy item without a protected scope.
        await assert.rejects(use(editor.id,c=>c.query('update ab.finance_items set catalogue_company_ids=$2 where id=$1',[other.id,[f.co1]])),denied);
        for(const [id,scope] of [[own.id,[f.co1]],[other.id,[f.co2]],[f.items.loan,[f.co1,f.co2]]] as const)
            await use(f.org.user,c=>c.query('update ab.finance_items set catalogue_company_ids=$2 where id=$1',[id,scope]));
        await assert.rejects(remove(viewer.id,own.id),denied);
        await assert.rejects(remove(editor.id,other.id),denied);
        await assert.rejects(use(editor.id,c=>c.query('update ab.finance_items set catalogue_company_ids=$2 where id=$1',[other.id,[f.co1]])),denied);
        await assert.rejects(remove(f.org.user,f.items.loan),(error:any)=>error.code==='23503');
        const rollback=new Error('rollback isolated permission probe');
        await assert.rejects(use(editor.id,async c=>{
            assert.equal((await c.query('delete from ab.finance_items where id=$1 returning id',[own.id])).rowCount,1);
            throw rollback;
        }),rollback);
        await assert.rejects(use(f.org.user,async c=>{
            assert.equal((await c.query('update ab.finance_items set active=false where id=$1 returning active',[f.items.loan])).rows[0].active,false);
            assert.equal((await c.query('select id from ab.finance_invoice_links where invoice_id=$1',[invoice.id])).rowCount,1);
            throw rollback;
        }),rollback);
        if(testPermissions){
            const permissions031=scopedLedgerPermissionsMigration(),selected=[...plan,permissions031];
            const before031=await context(),beforePermissions=await permissions(target);
            assert.equal((await schemaReadiness(target,runtime,true,true)).pending,1);
            assert.throws(()=>validateBusinessLedger(initialLedger,base,[...ordinary,permissions031]),/REQUIRES_030/);
            assert.equal((await applyBusinessCenters(target,before031,{dryRun:true,plan:selected})).applied,1);
            assert.deepEqual(await permissions(target),beforePermissions);
            assert.deepEqual(await ledger(),before031.ledger);
            await assert.rejects(applyBusinessCenters(target,before031,{plan:selected}),/BUSINESS_REHEARSAL_REQUIRED/);
            assert.equal((await applyBusinessCenters(target,before031,{rehearsed:true,plan:selected})).applied,1);
            const after031=await ledger();
            assert.deepEqual(after031.find(r=>r.name===permissions031.name),{name:permissions031.name,sha256:permissions031.sha256});
            assert.throws(()=>validateBusinessLedger(after031.map(r=>r.name===permissions031.name?{...r,sha256:'0'.repeat(64)}:r),base,selected),/SCOPED_LEDGER_PERMISSIONS_LEDGER_HASH/);
            assert.deepEqual((await permissions(target)).filter(id=>!beforePermissions.includes(id)),['ledger_collection_report_view','ledger_custody_view']);
            for(const table of ['role_permissions','permission_grants']){
                const rows:{rowCount:number|null}=await target.query(`select 1 from ab.${table} where permission_id in ('ledger_collection_report_view','ledger_custody_view')`);
                assert.equal(rows.rowCount,0);
            }
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await schemaReadiness(target,runtime,true,true)).pending,0);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:selected})).applied,0);
            assert.deepEqual(await ledger(),after031);
            const followups032=collectionAccountFollowupsMigration(),followupsPlan=[...selected,followups032];
            assert.throws(()=>validateBusinessLedger(after030,base,[...plan,followups032]),/REQUIRES_031/);
            assert.equal((await schemaReadiness(target,runtime,true,true,true)).pending,1);
            const before032=await context();
            assert.equal((await applyBusinessCenters(target,before032,{dryRun:true,plan:followupsPlan})).applied,1);
            assert.deepEqual(await ledger(),after031);
            await assert.rejects(applyBusinessCenters(target,before032,{plan:followupsPlan}),/BUSINESS_REHEARSAL_REQUIRED/);
            assert.equal((await applyBusinessCenters(target,before032,{rehearsed:true,plan:followupsPlan})).applied,1);
            const after032=await ledger();
            assert.deepEqual(after032.find(r=>r.name===followups032.name),{name:followups032.name,sha256:followups032.sha256});
            assert.throws(()=>validateBusinessLedger(after032.map(r=>r.name===followups032.name?{...r,sha256:'0'.repeat(64)}:r),base,followupsPlan),/COLLECTION_ACCOUNT_FOLLOWUPS_LEDGER_HASH/);
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await schemaReadiness(target,runtime,true,true,true)).pending,0);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:followupsPlan})).applied,0);
            assert.deepEqual(await ledger(),after032);
            const collector033=assignedCollectorPermissionMigration(),collectorPlan=[...followupsPlan,collector033];
            assert.throws(()=>validateBusinessLedger(after031,base,collectorPlan),/REQUIRES_APPLIED_032/);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true)).pending,1);
            const before033=await context();
            assert.equal((await applyBusinessCenters(target,before033,{dryRun:true,plan:collectorPlan})).applied,1);
            assert.deepEqual(await ledger(),after032);
            await assert.rejects(applyBusinessCenters(target,before033,{plan:collectorPlan}),/BUSINESS_REHEARSAL_REQUIRED/);
            assert.equal((await applyBusinessCenters(target,before033,{rehearsed:true,plan:collectorPlan})).applied,1);
            const after033=await ledger();
            assert.deepEqual(after033.find(r=>r.name===collector033.name),{name:collector033.name,sha256:collector033.sha256});
            assert.deepEqual(await snapshot(target),before);
            assert((await permissions(target)).includes('ledger_assigned_followup'));
            for(const table of ['role_permissions','permission_grants'])
                assert.equal((await target.query(`select 1 from ab.${table} where permission_id='ledger_assigned_followup'`)).rowCount,0);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true)).pending,0);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:collectorPlan})).applied,0);

            const group034=groupInvestorMigration(),groupPlan=[...collectorPlan,group034];
            assert.throws(()=>validateBusinessLedger(after032,base,groupPlan),/GROUP_INVESTOR_REQUIRES_APPLIED_033/);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true)).pending,1);
            const before034=await context();
            assert.equal((await applyBusinessCenters(target,before034,{dryRun:true,plan:groupPlan})).applied,1);
            assert.deepEqual(await ledger(),after033);
            assert.equal((await applyBusinessCenters(target,before034,{rehearsed:true,plan:groupPlan})).applied,1);
            assert.deepEqual((await ledger()).find(r=>r.name===group034.name),{name:group034.name,sha256:group034.sha256});
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true)).pending,0);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:groupPlan})).applied,0);

            const draft035=investorDraftMigration(),draftPlan=[...groupPlan,draft035];
            const before035=await context();
            assert.throws(()=>validateBusinessLedger(after033,base,draftPlan),/INVESTOR_DRAFT_REQUIRES_APPLIED_034/);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true)).pending,1);
            assert.equal((await applyBusinessCenters(target,before035,{dryRun:true,plan:draftPlan})).applied,1);
            assert.deepEqual(await ledger(),before035.ledger);
            assert.equal((await applyBusinessCenters(target,before035,{rehearsed:true,plan:draftPlan})).applied,1);
            assert.deepEqual((await ledger()).find(r=>r.name===draft035.name),{name:draft035.name,sha256:draft035.sha256});
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true)).pending,0);

            const manual036=manualInvestorMigration(),manualPlan=[...draftPlan,manual036];
            const before036=await context();
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true,true)).pending,1);
            assert.equal((await applyBusinessCenters(target,before036,{dryRun:true,plan:manualPlan})).applied,1);
            assert.deepEqual(await ledger(),before036.ledger);
            assert.equal((await applyBusinessCenters(target,before036,{rehearsed:true,plan:manualPlan})).applied,1);
            assert.deepEqual((await ledger()).find(r=>r.name===manual036.name),{name:manual036.name,sha256:manual036.sha256});
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true,true)).pending,0);

            const amendment037=investorAmendmentMigration(),amendmentPlan=[...manualPlan,amendment037];
            const before037=await context();
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true,true,true)).pending,1);
            assert.equal((await applyBusinessCenters(target,before037,{dryRun:true,plan:amendmentPlan})).applied,1);
            assert.deepEqual(await ledger(),before037.ledger);
            assert.equal((await applyBusinessCenters(target,before037,{rehearsed:true,plan:amendmentPlan})).applied,1);
            assert.deepEqual((await ledger()).find(r=>r.name===amendment037.name),{name:amendment037.name,sha256:amendment037.sha256});
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true,true,true)).pending,0);


            const pin038=vehiclePinMigration(),pinPlan=[...amendmentPlan,pin038];
            const before038=await context();
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true,true,true,true)).pending,1);
            assert.equal((await applyBusinessCenters(target,before038,{dryRun:true,plan:pinPlan})).applied,1);
            assert.deepEqual(await ledger(),before038.ledger);
            assert.equal((await applyBusinessCenters(target,before038,{rehearsed:true,plan:pinPlan})).applied,1);
            assert.deepEqual((await ledger()).find(r=>r.name===pin038.name),{name:pin038.name,sha256:pin038.sha256});
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await schemaReadiness(target,runtime,true,true,true,true,true,true,true,true,true)).pending,0);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:pinPlan})).applied,0);
            const cash=cashReceiptMigration(),cashPlan=[...pinPlan,cash],before039=await context();
            const readiness=()=>schemaReadiness(target!,runtime!,true,true,true,true,true,true,true,true,true,true);
            assert.throws(()=>validateBusinessLedger(before038.ledger,base,cashPlan),/REQUIRES_APPLIED_038/);
            assert.equal((await readiness()).pending,1);
            assert.equal((await applyBusinessCenters(target,before039,{dryRun:true,plan:cashPlan})).applied,1);
            assert.deepEqual(await ledger(),before039.ledger);
            assert.equal((await target.query("select to_regclass('ab.investor_cash_receipts') as t")).rows[0].t,null);
            assert.equal((await applyBusinessCenters(target,before039,{rehearsed:true,plan:cashPlan})).applied,1);
            const final039=await ledger();
            assert.deepEqual(final039.find(r=>r.name===cash.name),{name:cash.name,sha256:cash.sha256});
            assert.throws(()=>validateBusinessLedger(final039.map(r=>r.name===cash.name?{...r,sha256:'bad'}:r),base,cashPlan),/CASH_LEDGER_HASH/);
            assert.equal((await readiness()).pending,0);
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:cashPlan})).applied,0);
            assert.deepEqual(await ledger(),final039);
            // Take a fresh encrypted backup at 039, then rehearse 040 on its isolated restore.
            const before040=await context(),refund=cashRefundMigration(),refundPlan=[...cashPlan,refund];
            const dump039=docker([localTestContainer,'pg_dump','-U','postgres','-d',name,'-Fc','--no-owner']);
            const restored039=restoreArchive(archive(dump039,new Map(f.objects.rows),key),key);
            assert.deepEqual(restored039.objects,new Map(f.objects.rows));
            await runtime.end();runtime=undefined;
            await target.end();target=undefined;
            docker([localTestContainer,'dropdb','-U','postgres',name]);created=false;
            docker([localTestContainer,'createdb','-U','postgres',name]);created=true;
            docker(['-i',localTestContainer,'pg_restore','-U','postgres','-d',name,'--no-owner','--exit-on-error'],restored039.database);
            target=new Pool({...connection,user:'postgres',password:f.secret.admin});
            runtime=new Pool({...connection,user:'ab_runtime',password:f.secret.runtime});
            const ready040=()=>schemaReadiness(target!,runtime!,true,true,true,true,true,true,true,true,true,true,true);
            assert.deepEqual(await ledger(),final039);
            assert.throws(()=>validateBusinessLedger(before039.ledger,base,refundPlan),/REQUIRES_APPLIED_039/);
            assert.equal((await ready040()).pending,1);
            assert.equal((await applyBusinessCenters(target,before040,{dryRun:true,plan:refundPlan})).applied,1);
            assert.deepEqual(await ledger(),final039);
            assert.equal((await target.query("select to_regclass('ab.investor_cash_refunds') as t")).rows[0].t,null);
            assert.equal((await applyBusinessCenters(target,before040,{rehearsed:true,plan:refundPlan})).applied,1);
            const final040=await ledger();
            assert.deepEqual(final040.find(r=>r.name===refund.name),{name:refund.name,sha256:refund.sha256});
            assert.throws(()=>validateBusinessLedger(final040.map(r=>r.name===refund.name?{...r,sha256:'bad'}:r),base,refundPlan),/REFUND_LEDGER_HASH/);
            assert.equal((await ready040()).pending,0);
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:refundPlan})).applied,0);
            assert.deepEqual(await ledger(),final040);
            const settlement=principalSettlementMigration(),settlementPlan=[...refundPlan,settlement],before041=await context();
            const dump040=docker([localTestContainer,'pg_dump','-U','postgres','-d',name,'-Fc','--no-owner']);
            const restored040=restoreArchive(archive(dump040,new Map(f.objects.rows),key),key);
            assert.deepEqual(restored040.objects,new Map(f.objects.rows));
            await runtime.end();runtime=undefined;
            await target.end();target=undefined;
            docker([localTestContainer,'dropdb','-U','postgres',name]);created=false;
            docker([localTestContainer,'createdb','-U','postgres',name]);created=true;
            docker(['-i',localTestContainer,'pg_restore','-U','postgres','-d',name,'--no-owner','--exit-on-error'],restored040.database);
            target=new Pool({...connection,user:'postgres',password:f.secret.admin});
            runtime=new Pool({...connection,user:'ab_runtime',password:f.secret.runtime});
            const ready041=()=>schemaReadiness(target!,runtime!,true,true,true,true,true,true,true,true,true,true,true,true);
            assert.deepEqual(await ledger(),final040);
            assert.throws(()=>validateBusinessLedger(final039,base,settlementPlan),/REQUIRES_APPLIED_040/);
            assert.equal((await ready041()).pending,1);
            assert.equal((await applyBusinessCenters(target,before041,{dryRun:true,plan:settlementPlan})).applied,1);
            assert.deepEqual(await ledger(),final040);
            assert.equal((await ready041()).pending,1);
            assert.equal((await applyBusinessCenters(target,before041,{rehearsed:true,plan:settlementPlan})).applied,1);
            const final041=await ledger();
            assert.deepEqual(final041.find(r=>r.name===settlement.name),{name:settlement.name,sha256:settlement.sha256});
            assert.throws(()=>validateBusinessLedger(final041.map(r=>r.name===settlement.name?{...r,sha256:'bad'}:r),base,settlementPlan),/SETTLEMENT_LEDGER_HASH/);
            assert.equal((await ready041()).pending,0);
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:settlementPlan})).applied,0);
            assert.deepEqual(await ledger(),final041);
            await target.query('alter table ab.investor_principal_releases disable trigger investor_principal_release_guard');
            await assert.rejects(ready041,/PRINCIPAL_SETTLEMENT_GUARD_MISMATCH/);
            await target.query('alter table ab.investor_principal_releases enable trigger investor_principal_release_guard');
            const bundle=communicationPlan(),combined=[...settlementPlan,...bundle];
            assert.equal(requiresSchemaOwner(bundle),true);
            assert.throws(()=>validateBusinessLedger(final040,base,combined));
            assert.throws(()=>validateBusinessLedger([...final041,bundle[0]],base,combined));
            assert.throws(()=>validateBusinessLedger(final041,base,[...settlementPlan,...bundle.slice().reverse()]));
            const readyJoint=()=>schemaReadiness(target!,runtime!,true,true,true,true,true,true,true,true,true,true,true,true,true);
            assert.equal((await readyJoint()).pending,4);
            assert.equal((await applyBusinessCenters(target,await context(),{dryRun:true,plan:combined})).applied,4);
            assert.deepEqual(await ledger(),final041);
            // Recreate the already deployed, checksum-pinned 034–036 on the isolated restore only.
            for(const m of bundle.slice(0,3)){
                await target.query(m.sql);
                await target.query('insert into public.ab_schema_migrations(name,sha256)values($1,$2)',[m.name,m.sha256]);
            }
            const grantsClient=await target.connect();
            try{
                await grantsClient.query('begin');
                const original=await aclSnapshot(grantsClient);
                await grantsClient.query('revoke select on ab.wa_messages from ab_runtime');
                await assert.rejects(verifyAcl(grantsClient,original),/EXISTING_GRANTS_CHANGED/);
            }finally{await grantsClient.query('rollback');grantsClient.release();}
            const prior=await ledger(),beforeJoint=await context();
            assert.equal((await readyJoint()).pending,1);
            assert.deepEqual(validateBusinessLedger(prior,base,combined),[bundle[3]]);
            assert.throws(()=>validateBusinessLedger([...final041,bundle[0],bundle[1],bundle[3]],base,combined));
            assert.equal((await applyBusinessCenters(target,beforeJoint,{dryRun:true,plan:combined})).applied,1);
            assert.deepEqual(await ledger(),prior);
            assert.equal((await applyBusinessCenters(target,beforeJoint,{rehearsed:true,plan:combined})).applied,1);
            const joint=await ledger();
            assert.equal(joint.length,final041.length+4);
            assert.throws(()=>validateBusinessLedger(joint.map(r=>r.name===bundle[3].name?{...r,sha256:'bad'}:r),base,combined));
            await target.query('grant execute on function ab.communication_review_scopes() to public');
            await assert.rejects(readyJoint,/COMMUNICATION_REVIEW_DRIFT/);
            await target.query('revoke execute on function ab.communication_review_scopes() from public');
            assert.equal((await readyJoint()).pending,0);
            assert.deepEqual(await snapshot(target),before);
            assert.throws(()=>validateBusinessLedger(joint.map(r=>r.name===bundle[1].name?{...r,sha256:'bad'}:r),base,combined));
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:combined})).applied,0);
            await target.query('alter table ab.wa_jobs disable row level security');
            await assert.rejects(readyJoint,/WA_RLS_OR_ACCESS/);
            await target.query('alter table ab.wa_jobs enable row level security');
            const funds=fundsMigration(),plan042=[...combined,funds];
            const ready042=()=>schemaReadiness(target!,runtime!,true,true,true,true,true,true,true,true,true,true,true,true,true,true);
            assert.ok(requiresSchemaOwner([funds]));
            assert.throws(()=>validateBusinessLedger(prior,base,plan042),/FUNDS_REQUIRES/);
            assert.throws(()=>validateBusinessLedger(joint,base,[...combined,{...funds,sql:funds.sql+' '}]),/FUNDS_PIN/);
            assert.throws(()=>validateBusinessLedger([...joint,{...funds,sha256:'bad'}],base,plan042),/FUNDS_LEDGER/);
            assert.equal((await ready042()).pending,1);
            await assert.rejects(rehearseFunds(target,beforeJoint,plan042),/FUNDS_REQUIRES/);
            await rehearseFunds(target,await context(),plan042);
            assert.deepEqual(await ledger(),joint);
            assert.equal((await ready042()).pending,1);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:plan042})).applied,1);
            assert.equal((await ready042()).pending,0);
            await assert.rejects(rehearseFunds(target,await context(),plan042),/ONLY_042_EXPECTED/);
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:plan042})).applied,0);
            await target.query('alter table ab.finance_funds alter column threshold set default 0');
            await assert.rejects(ready042,/FUNDS_COLUMN_DRIFT/);
            await target.query('alter table ab.finance_funds alter column threshold drop default');
            await target.query('alter table ab.investor_cash_refunds disable trigger check_posting');
            await assert.rejects(ready042,/INVESTOR_CASH_REFUND_SCHEMA_NOT_READY/);
            await target.query('alter table ab.investor_cash_refunds enable trigger check_posting');
            const rights=companyPermissionsMigration(),plan043=[...plan042,rights],prior043=await ledger(),ids042=await permissions(target);
            const ready043=()=>schemaReadiness(target!,runtime!,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true);
            assert.ok(requiresSchemaOwner([rights]));
            assert.throws(()=>validateBusinessLedger(joint,base,plan043),/COMPANY_PERMISSIONS_REQUIRES_042/);
            assert.throws(()=>validateBusinessLedger(prior043,base,[...combined,rights]),/COMPANY_PERMISSIONS_PIN_ORDER/);
            assert.throws(()=>validateBusinessLedger([...prior043,{...rights,sha256:'bad'}],base,plan043),/COMPANY_PERMISSIONS_LEDGER_HASH/);
            assert.equal((await ready043()).pending,1);
            await rehearseCompanyPermissions(target,await context(),plan043);
            assert.deepEqual(await permissions(target),ids042);
            assert.deepEqual(await ledger(),prior043);
            assert.equal((await ready043()).pending,1);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:plan043})).applied,1);
            assert.equal((await ready043()).pending,0);
            assert.deepEqual(await permissions(target),[...ids042,'activate_company','deactivate_company','manage_company_documents'].sort());
            assert.deepEqual(await snapshot(target),before);
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:plan043})).applied,0);
            await target.query("delete from ab.permissions where id='activate_company'");
            await assert.rejects(ready043,/COMPANY_PERMISSIONS_DRIFT/);
            return;
        }
        if(testLater){
            const approved=[
                ['AB_CATALOGUE_028_SQL','028_investor_monthly_settlements.sql','2f997597dfd13540c68f714f191c349e611d7043648871caa4eeefc58938f94c',
                    ['investor_monthly_configurations','investor_monthly_versions','investor_monthly_invoice_classifications','investor_monthly_settlements','investor_monthly_lines','investor_monthly_exclusions']],
                ['AB_CATALOGUE_029_SQL','029_operating_billing.sql','480957d07c28c728a6112d1aab969c5885ab634de0c7ef4da99b0a57825324e4',
                    ['operating_bill_lines','operating_statements','operating_charges']],
            ] as const;
            const later:BusinessMigration[]=[];
            for(const [variable,name,sha256,tables] of approved){
                const sql=await readFile(process.env[variable]!,'utf8');
                assert.equal(createHash('sha256').update(sql).digest('hex'),sha256);
                later.push({name,path:'supabase/additive/'+name,sha256,sql,tables:[...tables]});
            }
            const laterPlan=[...ordinary,...later,catalogue];
            assert.deepEqual(validateBusinessLedger(await ledger(),base,laterPlan).map(m=>m.name),later.map(m=>m.name));
            assert.throws(()=>validateBusinessLedger([...after030,later[1]],base,laterPlan),/BUSINESS_LEDGER_PREFIX/);
            for(const [index,migration] of later.entries()){
                const selected=[...ordinary,...later.slice(0,index+1),catalogue];
                const nextBackup=await context();
                assert.equal((await applyBusinessCenters(target,nextBackup,{dryRun:true,plan:selected})).applied,1);
                assert.deepEqual(await ledger(),nextBackup.ledger);
                assert.equal((await applyBusinessCenters(target,nextBackup,{rehearsed:true,plan:selected})).applied,1);
                assert.deepEqual((await ledger()).find(r=>r.name===migration.name),{name:migration.name,sha256:migration.sha256});
            }
            const final=await ledger();
            assert.equal(final.length,30);
            for(const {name,sha256}of [...later,catalogue])assert.deepEqual(final.find(r=>r.name===name),{name,sha256});
            assert.equal((await applyBusinessCenters(target,await context(),{rehearsed:true,plan:laterPlan})).applied,0);
            assert.deepEqual(await ledger(),final);
            assert.deepEqual(await snapshot(target),before);
            assert.deepEqual(await snapshot(f.admin),before);
            return;
        }
        // Rehearse removing the newly introduced capability without rewriting financial data.
        await target.query(`begin;
            revoke delete on ab.finance_items from ab_runtime;
            drop trigger catalogue_item_scope_guard on ab.finance_items;
            drop function ab.guard_catalogue_item_scope();
            drop function ab.catalogue_item_right(uuid,text[]);
            alter table ab.finance_items drop column catalogue_company_ids;
            delete from ab.permissions where id in ('ledger_item_create','ledger_item_edit');
            commit;`);
        assert.deepEqual(await schema(target),previousSchema);
        assert.deepEqual(await permissions(target),previousPermissions);
        assert.deepEqual(await snapshot(target),before);
        assert.deepEqual(await snapshot(f.admin),before);
    }finally{
        if(runtime)await runtime.end();
        if(target)await target.end();
        if(created)docker([localTestContainer,'dropdb','-U','postgres',name]);
        await f.close();
    }
}
test('030 after 027 on a restored copy preserves balances, enforces company scope and replays as a no-op',()=>rehearsal(false));
test('028 then 029 after 030 on a separate restored copy preserve balances and exact ledger fingerprints',{
    skip:!process.env.AB_CATALOGUE_028_SQL||!process.env.AB_CATALOGUE_029_SQL,
},()=>rehearsal(true));

test('031–043 plus agent and WhatsApp 034–037 on an isolated restore preserve grants, balances and exact ledger fingerprints',()=>rehearsal(false,true));
