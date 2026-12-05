// Local fake Auth/store/scanner, synthetic PostgreSQL ONLY. Never a cloud provisioning tool.
import { ledgerFixture } from './ledger-fixture.js';
import { vehicleFixture } from './vehicle-fixture.js';
import { build } from '../src/app.js';
import { writeFile } from 'node:fs/promises';
import { scopedLedgerPermissionsMigration } from '../deploy/business-centers-catalog.mjs';
const schema = process.env.AB_TEST_LEDGER_SCHEMA === 'yes', f = schema ? await ledgerFixture() : await vehicleFixture(false);
let collectionCase,groupedCase,permissionCase;
if(process.env.AB_PERMISSION_BROWSER==='1'&&schema){
    const migration=scopedLedgerPermissionsMigration();
    await f.admin.query(migration.sql);
    await f.admin.query(migration.sql);
    const finance=f as Awaited<ReturnType<typeof ledgerFixture>>;
    const company=await f.req('GET','/api/companies/'+f.co1);
    await f.req('PATCH','/api/companies/'+f.co1,{revision:company.revision,tradeLicenseNumber:'200000'});
    const employee=await f.employee();
    await f.req('PATCH','/api/users/'+employee.id,{revision:1,nameAr:'محسن تجريبي',nameEn:'Mohsin Synthetic',companyIds:[f.co1,f.co2]});
    const invoice=await finance.bill('300');
    await finance.collection('100');
    const employeeUrl='/api/users/'+employee.id;
    await f.req('POST',employeeUrl+'/grants',{action:'ledger_receive',scope:{type:'company',id:f.co1},delegable:false});
    await f.req('POST','/api/ledger/custody/routes',{companyId:f.co1,senderId:f.org.user,receiverId:employee.id,effectiveOn:'2026-01-01'});
    const handover=await f.req('POST','/api/ledger/custody/handovers',{companyId:f.co1,currency:'AED',amount:'100'});
    const permissions=await f.req('GET',employeeUrl+'/permission-summary');
    await f.req('POST',employeeUrl+'/revoke',{grantId:permissions.directGrants.find((grant:any)=>grant.action==='ledger_receive').id});
    permissionCase={employee,invoiceId:invoice.id,handoverId:handover.id};
}
if(process.env.AB_COLLECTION_REGISTER_BROWSER==='1'&&schema){
    const finance=f as Awaited<ReturnType<typeof ledgerFixture>>;
    const item=await f.req('POST','/api/ledger/items',{nameAr:'رسوم الأرقام',nameEn:'Number Charge',category:'general',
        companyIds:[f.co1,f.co2],invoice:true,receipt:true,payment:false,methods:['manual'],
        receivableId:finance.accounts.ar.id,revenueId:finance.accounts.income.id});
    const invoice=await finance.bill('300',item.id,{companyId:f.co2,customerId:f.client2});
    await finance.bill('300',item.id);
    await f.admin.query('update ab.finance_chart set active=false where id=$1',[finance.accounts.custody.charts[f.co1]]);
    const employee=await f.employee();
    for(const companyId of [f.co1,f.co2])for(const action of ['ledger_view','ledger_collect','customer_view'])
        await f.req('POST','/api/users/'+employee.id+'/grants',{action,scope:{type:'company',id:companyId},delegable:false});
    collectionCase={employee,invoiceId:invoice.id};
}
if(process.env.AB_GROUPED_CUSTODY_BROWSER==='1'&&schema){
    const finance=f as Awaited<ReturnType<typeof ledgerFixture>>;
    const first=await finance.bill('300'),second=await finance.bill('600');
    const employee=await f.employee();
    for(const action of ['ledger_view','ledger_receive'])
        await f.req('POST','/api/users/'+employee.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
    groupedCase={invoiceId:first.id,secondInvoiceId:second.id,employee};
}
await f.app.close();
const port=permissionCase?3503:groupedCase?3502:collectionCase?3501:3500;
const app = await build({ pool: f.runtime, key: f.secret.key, origin: 'http://127.0.0.1:'+port, secureCookies: false, auth: f.auth, objects: f.objects, scan: async () => 'clean' });
await app.listen({ host: '127.0.0.1', port });
await writeFile(permissionCase?'work/scoped-permission-browser.json':groupedCase?'work/grouped-custody-browser.json':collectionCase?'work/collection-register-browser-fixture.json':'work/ledger-browser-fixture.json', JSON.stringify({ username: f.username, password: f.password, collectionCase, groupedCase, permissionCase, schema, companyId: f.co1,otherCompanyId:f.co2, customerId: f.client, itemId: schema ? (f as any).items.loan : null }), { mode: 0o600 });
console.log('Local synthetic ledger fixture ready; no cloud access.');
process.on('SIGTERM', async () => { await app.close(); await f.runtime.end(); await f.admin.end(); process.exit(0); });
