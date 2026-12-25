import {recordBatch} from './import-lifecycle.js';
import {requireImportOwner} from './legacy-source-intake.js';
import {investorNumbers,investorLabels,accountCode,investorCode} from './investor-numbers.js';
import {trainingItems,referenceFor,itemNumber,referenceCode,importItem,restrictDocuments} from './training-items.js';
import {investorManager} from './investors.js';
import {investorProfileData} from './investor-registry.js';
import {registerWorkAmount,workAvailable,workTaxPolicy} from './work-amount.js';
import {hiddenFinancialSources,statementDepositGuard,customerFinanceScope} from './finance.js';
import {bankDifferences,canAttachSlip,depositOverview,slipStatus,syncDeposits} from './deposit-control.js';
import {allowIncomingReturn,checkRefund,recordDelivery,refundMapping,refundable,refundRows,refundVoucher} from './customer-refunds.js';
import {eligible as siteEligible,assignSite,siteContext,siteCashSummary,siteBalances,selectCash} from './collection-sites.js';
import {batchForm,ledgerForm,renderLedgerPdf} from "./ledger-pdf.js";
import {closeDirectPayment} from './investor-settlement.js';
import {investorCashView,postInvestorCash} from './investor-cash-receipts.js';
import {assignInvestorFund,fundingBalances,fundAssignments} from './funding-balances.js';
import {centralCashDeposit,centralCashFund,designateCentralCashFund,postCentralCashDeposit} from './central-cash-fund.js';
import {checkFundLimits,fundLimits,applyGroupCashFunds,groupCashFundView,lockCashFunds,retryTrackedCompanyCashFund} from './group-cash-funds.js';
import {collectionTaskGrant} from './collector-access.js';
import {canTrackCollections,collectionAccountsReady,closeCollectionTask,dueCollectionAccounts} from './collection-accounts.js';
import {collectionAccount,collectionAccounts,collectionSettingFields,collectionSettings,collectionSettingsReview,groupCollectionKey} from './ledger-collection-settings.js';
import { postingItem,postingReady,approvedItemMapping, checkItemAccounts, companyItemData, itemAccountCharts, itemAccountDefinitions, missingItemAccounts, lockAccountNature, prepareGroupChart, setupSharedItemAccounts, itemAccountFields, itemAccountMapping, itemMappingKey, validItemAccounts } from './item-accounting-mapping.js';
import {registerAccountingImports, historicalReference, importedReference, originalReference, accountingImportLock} from './accounting-imports.js';
import {costCentreSnapshot} from './cost-centres.js';
import {reviewDepositReceipt} from './deposit-review.js';
import {registerReceivables,receivables} from './receivables.js';
import {registerManualVoucher,recordFinancialDocument,registerFinancialPackage,priorityPolicy,orderDues,financialApproval,saveMonthlyFollowup,hasItemRules} from './financial-package.js';
import{assertServiceRequestVoucher,serviceRequest}from'./customer-service-requests.js';
import {contractingParty,contractingRight,exactFinancialParty} from './contracting-access.js';
import { assertInvestorPayoutEligible,notifyInvestorCheque } from './investors.js';
import {registerArgs,filterRegister,registerResponse} from './register-query.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createRequire } from 'node:module';
import { financialReminders, recurringFinancial } from './financial-jobs.js';
import { customerSpreadsheet } from './customer-spreadsheet.js';
const Csv = createRequire(import.meta.url)('../../customer-policy.js');
const normalize = (x: string) => x.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
import { ApiError, requireOk, sha } from './core.js';
import { operationalRefsSql, financeRight, bankForDisplay, independentReview } from './finance.js';
import {canReadLedgerDeposit} from './ledger-deposit-access.js';
import { customerCan } from './customers.js';
import { number, today, vehicleData, vehicleRight } from './vehicle-domain.js';
import {workTaxLines,createFinancialVoucher} from './ledger-domain.js';
import { L, P, ledgerRights, need, ready, company, open, event, notify, fact, config, chart, resolve, item, line, journal, post, reverse, evidence, balance, invoices, customer, invoice, linkInvoice, custody, move, moveAmount, bankPosting, allocateReceipt, postReceipt } from './ledger-domain.js';
const accountNature = z.enum(['asset', 'liability', 'equity', 'income', 'expense']);
// A capital receipt can take cash above the internal target. No refill is due then.
function refillDue(ceiling:string|null,posted:bigint){
    if(ceiling==null)return null;
    const gap=L.units(ceiling)-posted;
    return L.money(gap>0n?gap:0n);
}
const id = z.uuid(), day = z.iso.date(), money = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/), positive = money.refine(x => L.units(x) > 0n), currency = z.string().regex(/^[A-Z]{3}$/), text = z.string().trim().min(1).max(2000), opt = id.nullish();
const invoiceFields = z.object({ companyId: id, customerId: id.optional(), contractingCompanyId:id.optional(), vehicleId: opt, itemId: id, amount: positive, currency, issuedOn: day, dueOn: day, sourceKey: z.string().trim().min(1).max(160), description: z.string().max(2000).default('') });
const invoiceSchema=invoiceFields.strict().refine(exactFinancialParty,'financialPartyRequired');
const manualInvoiceSchema=invoiceFields.omit({sourceKey:true,contractingCompanyId:true}).extend({
    customerId:id, draftId:id, externalReference:z.string().trim().max(160).default('')
}).strict();
const catalogueScopeReady=async(c:any)=>Boolean((await c.query(
    "select 1 from pg_attribute where attrelid='ab.finance_items'::regclass and attname='catalogue_company_ids' and not attisdropped"
)).rowCount);
const canChangeItem=(m:any,co:string)=>financeRight(m,'ledger_item_manage',co)||financeRight(m,'ledger_item_edit',co);
async function definitionReview(c:any,cipher:any,m:any,items:any[],definitions:Map<string,any>){
    const names=new Map<string,any[]>();
    for(const item of items){
        if(item.category==='monthly_followup')continue;
        const key=normalize(item.name_ar)+'\u0000'+normalize(item.name_en);
        const matches=names.get(key)||[];
        matches.push(item);
        names.set(key,matches);
    }
    const duplicateGroups=[...names.values()].filter(matches=>matches.length>1);
    if(!duplicateGroups.length)return [];
    const scope:string[]=m.state.companies.filter((co:any)=>financeRight(m,'ledger_view',co.id)).map((co:any)=>co.id);
    const duplicates=new Set(duplicateGroups.flatMap(matches=>matches.map(row=>row.id)));
    const policies=new Map<string,any[]>();
    const mappings=new Map<string,any>();
    const rows=(await c.query(`select key,value from ab.settings
        where (key ~ '^financial-package-v1:(monthly-followup|fees|relations):' and split_part(key,':',3)=any($1::text[]))
           or (split_part(key,':',1)='ledger-item-mapping'
               and split_part(key,':',2)=any($2::text[]) and split_part(key,':',3)=any($1::text[]))`,
        [scope,[...duplicates]])).rows;
    const canInspect=(itemId:string,companyId:string)=>{
        const permission=definitions.get(itemId)?.permission;
        return !permission||financeRight(m,permission,companyId);
    };
    for(const row of rows){
        const [,kindOrItem,companyId]=row.key.split(':');
        if(row.key.startsWith('ledger-item-mapping:')){
            if(canInspect(kindOrItem,companyId))mappings.set(row.key,cipher.open(row.value.cipher));
            continue;
        }
        const policy=cipher.open(row.value.cipher);
        if(!duplicates.has(policy.itemId)||!canInspect(policy.itemId,companyId))continue;
        const list=policies.get(policy.itemId)||[];
        list.push({kind:kindOrItem,companyId,condition:policy.condition,
            effectiveOn:policy.effectiveOn,threshold:policy.threshold,amount:policy.amount,enabled:policy.enabled});
        policies.set(policy.itemId,list);
    }
    return duplicateGroups.map(matches=>{
        const fields=['active','category','priority','invoice','receipt','payment','permission','methods','recurrence','recurrenceStart',
            'recurringAmount','annualMonth','dueDateBasis',...itemAccountFields,'companyRules'];
        const accountsByItem=new Map(matches.map(row=>{
            const definition=definitions.get(row.id);
            const mappingsByCompany=scope.filter(co=>canInspect(row.id,co)).map(co=>
                itemAccountMapping(companyItemData(definition,mappings.get(itemMappingKey(row.id,co)))||{}));
            return [row.id,mappingsByCompany] as const;
        }));
        const value=(row:any,key:string)=>{
            // Review values across authorized companies, without exposing the underlying account identifiers.
            if(itemAccountFields.some(field=>field===key))return accountsByItem.get(row.id)?.map(mapping=>mapping[key]);
            return key==='companyRules'?(policies.get(row.id)||[]).map(rule=>JSON.stringify(rule)).sort():
                row[key]??(key==='methods'?[...(row.details.methods||[])].sort():row.details[key]??null);
        };
        return {nameAr:matches[0].name_ar,nameEn:matches[0].name_en,codes:matches.map(row=>row.number??row.code),
            differences:fields.filter(key=>new Set(matches.map(row=>JSON.stringify(value(row,key)))).size>1)};
    });
}
async function visibleCustomerRows(c:any,m:any,rows:any[]){
    const ids=[...new Set(rows.map(r=>r.customer_id).filter(Boolean))];
    if(!ids.length)return rows;
    const companies=m.state.companies.filter((x:any)=>customerCan(m,'view',x.id)).map((x:any)=>x.id);
    const clients=new Set((await c.query('select id from ab.customers where id=any($1::uuid[]) and company_id=any($2::uuid[])',
        [ids,companies])).rows.map((r:any)=>r.id));
    return rows.filter(r=>!r.customer_id||clients.has(r.customer_id));
}
async function invoiceRegister(c:any,m:any,cipher:any,q:any){
    const rows=(await invoices(c,q,cipher)).filter((row:any)=>!row.contracting_company_id||contractingRight(m,'view',q.companyId));
    const clients=new Map((await c.query('select id,company_id,file_number,payload_cipher from ab.customers where id=any($1::uuid[])',
        [[...new Set(rows.map((row:any)=>row.customer_id).filter(Boolean))]])).rows
        .filter((row:any)=>customerCan(m,'view',row.company_id)).map((row:any)=>[row.id,{number:String(row.file_number),name:cipher.open(row.payload_cipher).fullName}]));
    const vehicles=new Map((await c.query('select id,company_id,file_number,payload_cipher from ab.vehicles where id=any($1::uuid[])',
        [[...new Set(rows.map((row:any)=>row.vehicle_id).filter(Boolean))]])).rows
        .filter((row:any)=>vehicleRight(m,'view',row.company_id)).map((row:any)=>[row.id,[row.file_number,cipher.open(row.payload_cipher).plate].filter(Boolean).join(' / ')]));
    return rows.filter((row:any)=>!row.customer_id||clients.has(row.customer_id)).map((row:any)=>{
        const client=clients.get(row.customer_id) as {number:string;name:string}|undefined;
        return {...row,customerNumber:client?.number||'',customerName:client?.name||'',vehicleLabel:vehicles.get(row.vehicle_id)||''};
    });
}
async function custodyRouteRows(c:any,companyId:string,senderId?:string){
    return (await c.query(`select id,sender_id,receiver_id,effective_on::text,until_on::text
        from ab.finance_custody_routes where company_id=$1 and ($2::uuid is null or sender_id=$2)
        order by effective_on desc,created_at desc,until_on nulls last,id`,[companyId,senderId||null])).rows;
}
function activeCustodyRoute(rows:any[],date:string){
    return rows.find(row=>row.effective_on<=date&&(!row.until_on||row.until_on>=date));
}
function custodyReceiver(m:any,companyId:string,userId:string){
    return m.state.users.find((user:any)=>user.id===userId&&financeRight({...m,actor:user},'ledger_receive',companyId));
}
const uaeHandoverTime=new Intl.DateTimeFormat('sv-SE',{
    timeZone:'Asia/Dubai',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
});
function handoverTimes(row:{created_at:Date;received_at:Date|null}){
    return {
        requestCreatedTime:uaeHandoverTime.format(row.created_at)+' +04:00',
        receiptConfirmedTime:row.received_at?uaeHandoverTime.format(row.received_at)+' +04:00':'—'
    };
}
const custodySources=new Set(['finance_custody_transfers','custody']);
async function custodyRegister(c:any,m:any,s:any,co:string){
    const auditAccess=financeRight(m,'ledger_audit',co);
    const requests=(await c.query(`select id,sender_id,receiver_id,kind,currency,amount::text,actual::text,status,created_at,received_at
        from ab.finance_custody_transfers where company_id=$1 and ($2 or $3::uuid in (sender_id,receiver_id))
        order by created_at desc,id limit 20001`,[co,auditAccess,s.user_id])).rows;
    requireOk(requests.length<=20000,422,'registerTooLarge');
    const participants=new Set([s.user_id,...requests.flatMap((row:any)=>[row.sender_id,row.receiver_id])]);
    const users=m.state.users.filter((u:any)=>participants.has(u.id))
        .map((u:any)=>({id:u.id,name:u.nameEn||u.fullName||u.username}));
    const names=new Map(users.map((u:any)=>[u.id,u.name]));
    const custody=(await c.query(`select m.holder_id,m.currency,r.kind,sum(m.amount)::text amount
        from ab.finance_custody_moves m join ab.finance_receipts r on r.id=m.receipt_id
        where m.company_id=$1 and ($2 or m.holder_id=$3) group by m.holder_id,m.currency,r.kind having sum(m.amount)<>0`,
        [co,auditAccess,s.user_id])).rows;
    return {users,custody,custodyRecipients:[],custodyRouting:{senderId:s.user_id,routes:[]},
        finance_custody_transfers:requests.map((r:any)=>({...r,...handoverTimes(r),requestNumber:r.id,
            receiver:names.get(r.receiver_id)||r.receiver_id}))};
}
const restrictedRegisters:Record<string,string>={
    finance_funds:'funds', finance_vouchers:'vouchers', finance_periods:'closing',
    finance_journals:'journals', finance_cards:'cards', finance_card_charges:'cards',
    finance_statements:'reconciliation', finance_intercompany:'intercompany'
};
function canReadRegister(m:any,companyId:string,source:string){
    if(source==='finance_statements'&&!financeRight(m,'finance_sensitive',companyId))return false;
    const tab=restrictedRegisters[source];
    return !tab || L.tabRights[tab].some((right:string)=>financeRight(m,'ledger_'+right,companyId));
}
import {vehicleFundingCustody} from './vehicle-funding-custody.js';
// Presentation only. Use the same sequence in account lists and reports,
// independent of the viewer's company filter. Keep posting keys untouched.
export async function ledgerWorkbench(c:any,m:any,s:any,cipher:any,companyId:string){
        const co = id.parse(companyId);
        const has=ledgerRights(m,co);
        requireOk(L.canEnter(has));
        if(!has('view')){
            return {companyId:co,rights:L.rights.filter(r=>has(r.slice(7))),finance_items:[],finance_chart:[],package:{},
                ...(has('custody_view')?await custodyRegister(c,m,s,co):{})};
        }
        const customerCompanies=m.state.companies.filter((x:any)=>customerCan(m,'view',x.id)).map((x:any)=>x.id);
        const tables = ['finance_accounts', 'finance_items', 'finance_chart', 'finance_funds', 'finance_vouchers', 'finance_deposits', 'finance_custody_transfers', 'finance_journals', 'finance_periods', 'finance_cards', 'finance_card_charges', 'finance_statements', 'finance_intercompany', 'finance_kpi_facts'];
        const out: any = { companyId: co, workAllowed:contractingRight(m,'view',co)&&customerCompanies.length>0&&await workAvailable(c), sensitiveReports:financeRight(m,'finance_sensitive',co), rights: L.rights.filter((r: string) => financeRight(m, r, co)), config: await config(c, cipher, co), banks: m.bank.list().filter((b: any) => b.companyId === co).map((b:any)=>bankForDisplay(m,b)), users: m.state.users.filter((u: any) => u.status === 'Active').map((u: any) => ({ id: u.id, name: u.nameEn || u.fullName || u.username })), scope: 'posted ledger only; no inferred opening balances; currencies kept separate' };
        if(m.actor.roleId==='owner'&&out.workAllowed)out.workTax=await workTaxPolicy(c,cipher);
        if(financeRight(m,'ledger_configure',co))
            out.collectionSettings=await collectionSettingsReview(c,cipher,co,m.actor.roleId==='owner'?m.state.companies:[]);
        const itemCharts=await itemAccountCharts(c,co),accountDefinitions=await itemAccountDefinitions(c);
        const mappings=new Map((await c.query("select key,value from ab.settings where key like 'ledger-item-mapping:%:'||$1",[co])).rows
            .map((row:any)=>[row.key,cipher.open(row.value.cipher)]));
        const hidden=await hiddenFinancialSources(c,m,[co],cipher);
        for (const tab of tables) {
            if(!canReadRegister(m,co,tab)){out[tab]=[];continue;}
            const filter=tab==='finance_accounts'? ` where exists(select 1 from ab.finance_chart local
                    where local.definition_id=finance_accounts.id and local.company_id=$1)
                or (not exists(select 1 from ab.settings policy where policy.key='ledger-account-local:'||finance_accounts.id::text)
                    and not exists(select 1 from ab.finance_chart bank where bank.definition_id=finance_accounts.id
                        and bank.bank_account_id is not null))`
                :tab==='finance_items'?'':' where company_id=$1';
            let rows = (await c.query('select * from ab.' + tab + filter + ' order by created_at desc limit 20001', filter ? [co] : [])).rows;
            requireOk(rows.length<=20000,422,'registerTooLarge');
            if(hidden.size)rows=rows.filter((r:any)=>!hidden.has(r.id)&&!hidden.has(r.source_key?.split(':')[1]));
            if(tab==='finance_vouchers')rows=await visibleCustomerRows(c,m,rows);
            if (tab === 'finance_items') {
                const definitions=new Map<string,any>();
                out[tab]=rows.flatMap((row:any)=>{
                    const {payload_cipher,catalogue_company_ids,...record}=row;
                    const {mappingPending,trainingNumber,...definition}=cipher.open(payload_cipher);
                    const ref=referenceFor(row.code,{trainingNumber});
                    if((row.category==='monthly_followup'&&!definition.companyIds?.includes(co))||
                        (definition.permission&&!financeRight(m,definition.permission,co)))return [];
                    definitions.set(row.id,{...definition,mappingPending});
                    const override=mappings.get(itemMappingKey(row.id,co));
                    const local=postingItem(row.category,{...definition,mappingPending},override);
                    const canEdit=row.category!=='monthly_followup'&&!override&&definition.companyIds?.includes(co)&&
                        definition.companyIds.every((id:string)=>financeRight(m,'ledger_view',id)&&canChangeItem(m,id));
                    const details={...definition,...(local&&row.category==='work_amount'?{refundable:local.refundable,payment:local.payment}:{}),...itemAccountMapping(local||{}),companyIds:canEdit?definition.companyIds:[co]};
                    const allowed=restrictDocuments(details,ref);
                    const mappingReady=postingReady(row.category,local,itemCharts)&&!!(allowed.invoice||allowed.receipt||allowed.payment);
                    const flags=ref||allowed;
                    const display={number:itemNumber(row.code,{trainingNumber}),original:ref?.original,
                        invoice:flags.invoice?'✓':'×',receipt:flags.receipt?'✓':'×',payment:flags.payment?'✓':'×'};
                    return [{...record,...display,details:allowed,canEdit,mappingReady,mappingSource:override?'company':'group',
                        missingAccounts:mappingReady?[]:missingItemAccounts(local||definition,itemCharts,accountDefinitions)}];
                });
                out[tab].sort((a:any,b:any)=>(a.number??Infinity)-(b.number??Infinity));
                out.itemDefinitionReview=await definitionReview(c,cipher,m,out[tab],definitions);
                continue;
            }
            if (tab === 'finance_kpi_facts' && !financeRight(m, 'ledger_audit', co))
                rows = rows.filter((r: any) => r.employee_id === s.user_id);
            out[tab] = rows.map((r: any) => {
                const details=r.payload_cipher?cipher.open(r.payload_cipher):undefined;
                return {...r,...(tab==='finance_custody_transfers'?handoverTimes(r):{}),...(details?{details}:{}),payload_cipher:undefined};
            });
        }
        // Resolve display names on read. Never rewrite journal snapshots or the account key.
        const investorCodes=new Map<string,any[]>();
        const indexed=new Map<string,string>();
        if([...out.finance_accounts,...out.finance_chart].some(a=>/^(22|23)\d{2,}(?:[:-][A-Z]{3})?$/.test(a.code))){
            for(const [ref,n] of Object.entries(await investorNumbers(c,cipher,s.tenant_id))){
                indexed.set(investorCode(n,true),ref);
                indexed.set(investorCode(n,false),ref);
            }
        }
        for(const a of [...out.finance_accounts,...out.finance_chart]){
            const match=/^(INV|IF)-([a-f0-9]{32})(?:[:-][A-Z]{3})?$/.exec(a.code);
            const ref=match?.[2]||indexed.get(a.code.split(/[:-]/)[0]);
            if(!ref)continue;
            const group=investorCodes.get(ref)||[];
            group.push(a);
            investorCodes.set(ref,group);
        }
        if(investorCodes.size&&investorManager(m,co)&&(await c.query("select to_regclass('ab.investor_profiles') ok")).rows[0].ok){
            const profiles=(await c.query(`select p.* from ab.investor_profiles p where p.id=any($1::uuid[])
                and ($2 or exists(select 1 from ab.investor_agreements a left join ab.investor_funding_requests f on f.agreement_id=a.id
                    where a.investor_id=p.id and (a.company_id=$3 or f.company_id=$3)))`,[[...investorCodes.keys()],m.actor.roleId==='owner',co])).rows;
            for(const profile of profiles){
                const person=await investorProfileData(c,cipher,profile);
                const number=profile.file_number||person.investorNumber;
                for(const a of investorCodes.get(profile.id.replaceAll('-',''))||[]){
                    const capital=a.code.startsWith('INV-')||a.code.startsWith('22');
                    a.investorId=profile.id;
                    a.originalAr=a.name_ar;a.originalEn=a.name_en;
                    a.name_ar=(capital?'رأس مال المستثمر':'التزام تمويل المركبات')+' — '+(person.nameAr||person.nameEn)+(number?' ('+number+')':'');
                    a.name_en=(capital?'Investor capital':'Vehicle financing payable')+' — '+(person.nameEn||person.nameAr)+(number?' ('+number+')':'');
                }
            }
        }
        await investorLabels(c,cipher,s.tenant_id,[...out.finance_accounts,...out.finance_chart]);
        if(['deposit','deposit_verify','audit'].some(right=>financeRight(m,'ledger_'+right,co)))
            out.depositControl=await depositOverview(c,cipher,m,co);
        out.custodyRecipients=m.state.users.filter((u:any)=>custodyReceiver(m,co,u.id))
            .map((u:any)=>({id:u.id,nameAr:u.nameAr||u.nameEn||u.username,nameEn:u.nameEn||u.nameAr||u.username}));
        const routes=await custodyRouteRows(c,co,financeRight(m,'ledger_configure',co)?undefined:s.user_id);
        const route=activeCustodyRoute(routes.filter((row:any)=>row.sender_id===s.user_id),today());
        const context=await siteContext(c,cipher,m,s,true);
        const sites=context.options(co);
        const balances=await siteBalances(c,cipher,co,s.user_id);
        const handoverSites=context.options(co,balances.map((r:any)=>r.siteId));
        out.custodyRouting={siteFunds:await siteCashSummary(c,cipher,m,s,co),sites,handoverSites,setup:context.setup,balances,senderId:s.user_id,receiverId:route&&custodyReceiver(m,co,route.receiver_id)?route.receiver_id:null,
            reason:route?'custodyReceiverIneligible':'custodyRouteRequired',
            routes:routes.map((row:any)=>({...row,status:row.effective_on>today()?'Scheduled':
                row.until_on&&row.until_on<today()?'Expired':activeCustodyRoute(routes.filter((other:any)=>other.sender_id===row.sender_id),today())?.id!==row.id?'Superseded':
                    custodyReceiver(m,co,row.receiver_id)?'Active':'Ineligible'}))};
        if(L.canOpen('vouchers',has)){
            out.refunds=await refundRows(c,cipher,m,co);
            const delivered=new Set((await c.query("select entity_id from ab.finance_events where company_id=$1 and action='refund_cheque_delivered'",[co])).rows.map((r:any)=>r.entity_id));
            for(const v of out.finance_vouchers)if(v.details?.receiptBatchId)v.delivered=delivered.has(v.id);
        }
        out.receipts = (await c.query('select id,payload_cipher,receipt_number,customer_id,vehicle_id,item_id,kind,amount::text,currency,holder_id,payment_state,received_on,batch_id from ab.finance_receipts where company_id=$1 and item_id is not null and (customer_id is null or customer_id in (select id from ab.customers where company_id=any($2::uuid[]))) order by created_at desc limit 20001', [co,customerCompanies])).rows.map(({payload_cipher,...row}:any)=>({...row,oldNumber:payload_cipher?cipher.open(payload_cipher).oldNumber??'':''}));
        if(!financeRight(m,'ledger_audit',co))out.finance_custody_transfers=out.finance_custody_transfers.filter((r:any)=>r.sender_id===s.user_id||r.receiver_id===s.user_id);
        for(const row of out.finance_custody_transfers){
            row.requestNumber=row.id;
            row.receiver=out.users.find((u:any)=>u.id===row.receiver_id)?.name||row.receiver_id;
        }
        const differences=new Set((await bankDifferences(c,cipher,co)).filter((d:any)=>d.mismatch).map((d:any)=>d.id));
        out.finance_deposits=out.finance_deposits.filter((r:any)=>canReadLedgerDeposit(m,r)).map((r:any)=>({
            ...r,reference:r.details?.reference,slipStatus:slipStatus(r.details?.receiptReview),
            bankStatus:differences.has(r.id)?'difference':r.details?.statementLineId?'statementMatched':r.status==='Confirmed'?'bankConfirmed':r.status==='Review'?'awaitingBank':r.status
        }));
        if(m.actor.roleId==='owner'&&L.canOpen('custody',has))out.vehicleFundingCustody=await vehicleFundingCustody(c,m,cipher,co);
        out.custody = (await c.query('select m.holder_id,m.currency,r.kind,sum(m.amount)::text amount from ab.finance_custody_moves m join ab.finance_receipts r on r.id=m.receipt_id where m.company_id=$1 group by m.holder_id,m.currency,r.kind having sum(m.amount)<>0', [co])).rows.filter((r: any) => r.holder_id === s.user_id || financeRight(m, 'ledger_audit', co));
        for (const f of out.finance_funds) {
            f.balance = L.money(await balance(c, f.chart_id));
            f.refill = refillDue(f.ceiling,L.units(f.balance));
            f.needsRefill = f.threshold!=null && L.units(f.balance) < L.units(f.threshold);
        }
        requireOk(out.receipts.length<=20000,422,'registerTooLarge');out.complete=true;return out;
}
export function registerLedger(app: any, call: any, cipher: any, options:any={}) {
    const route = (fn: any) => call(async (c: any, m: any, s: any, req: any) => {
        await ready(c);
        if (req.method !== 'GET') {
            requireOk(!!req.headers['idempotency-key'], 422, 'idempotencyRequired');
            // Keep nature changes isolated while ledger writers resolve accounts and save their references.
            await lockAccountNature(c,s.tenant_id,req.url==='/api/ledger/accounts/prepare-group'||req.method==='PATCH' &&
                /^\/api\/ledger\/accounts\/[^/?]+(?:\?|$)/.test(req.url) && req.body?.kind!==undefined);
        }
        try {
            if(req.method!=='GET'&&/^\/api\/ledger\/(collections|custody|deposits|work-amount)(\/|$)/.test(req.url))await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':canonical-cash-custody']);
            return await fn(c, m, s, req);
        }
        catch (e: any) {
            if (['invalidAmount', 'unbalanced', 'invalidCalendar', 'invalidDate'].includes(e.message))
                throw new ApiError(422, e.message);
            throw e;
        }
    });
    registerReceivables(app,route,cipher);
    registerWorkAmount(app,route,cipher,collect);
    app.get('/api/ledger/forms/:kind/:id',route(async(c:any,m:any,s:any,req:any)=>{
        const kind=z.enum(['invoice','receipt','batch']).parse(req.params.kind);
        const {mode}=z.strictObject({mode:z.enum(['print','export'])}).parse(req.query);
        const form=kind==='batch'?await batchForm(c,cipher,m,id.parse(req.params.id),mode):
            await ledgerForm(c,cipher,m,kind,id.parse(req.params.id),mode);
        return {number:form.number,...await renderLedgerPdf([form])};
    }));
    app.post('/api/ledger/deposit-receipt-review',route(async(c:any,m:any,s:any,req:any)=>{const d=z.object({companyId:id,bankAccountId:id,documentVersionId:id,amount:positive,effectiveOn:day,reference:text}).strict().parse(req.body);need(m,'deposit',d.companyId);
        const bank=m.state.bankAccounts.find((b:any)=>b.companyId===d.companyId&&b.id===d.bankAccountId);
        requireOk(bank,403,'denied');
        const scoped=await narrowDepositAccess(c,m,d.companyId,bank.currency,bank.id,d.documentVersionId,s.user_id,true);
        return reviewDepositReceipt(c,scoped||m,cipher,options.objects,d);}));
    app.get('/api/ledger/capabilities', call(async (c: any, m: any) => ({ available: !!(await c.query("select to_regclass('ab.finance_journals') ok")).rows[0].ok, companies: m.state.companies.filter((co: any) => L.canEnter(ledgerRights(m,co.id))).map((co:any)=>({...co,reportAccess:L.canOpen('reports',ledgerRights(m,co.id))})), rights: L.rights, ocr: true, ocrMode:'local-image-or-PDF-text-review-only',bankFeed: false, whatsapp: false, cloudMigrationsAppliedByThisFeature: false })));
    app.get('/api/ledger/register-view',route(async(c:any,m:any,s:any,req:any)=>{const q=z.object({companyId:id,source:z.enum(['finance_accounts','finance_items','finance_chart','finance_funds','finance_vouchers','finance_deposits','finance_custody_transfers','finance_journals','finance_periods','finance_cards','finance_card_charges','finance_statements','finance_intercompany','finance_kpi_facts','receipts','custody','invoices']),columns:z.string().max(2000),page:z.coerce.number().int().min(0).max(10000).default(0),...registerArgs,format:z.enum(['json','csv','excel','print']).default('json')}).strict().parse(req.query);const has=ledgerRights(m,q.companyId),custodySource=custodySources.has(q.source);
    requireOk(custodySource?L.canOpen('custody',has):has('view')&&canReadRegister(m,q.companyId,q.source));
    if(q.format!=='json'){requireOk(has('report')||(custodySource&&has('custody_view')));need(m,q.format==='print'?'print':'export',q.companyId);}const book=await ledgerWorkbench(c,m,s,cipher,q.companyId),rows=q.source==='invoices'?await invoiceRegister(c,m,cipher,{companyId:q.companyId}):book[q.source],fields=q.columns.split(',');requireOk(fields.length<=30&&fields.every(k=>/^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/.test(k)&&!/(cipher|password|token)/i.test(k)&&(!rows.length||rows.some((r:any)=>Object.hasOwn(r,k)))),422,'invalidRegisterColumn');const headers=q.source==='finance_items'&&['number,name_ar,invoice,receipt,payment','number,name_en,invoice,receipt,payment'].includes(q.columns)
        ?fields[1]==='name_ar'?['رقم البند','اسم البند','الفاتورة','سند القبض','سند الصرف']:['ID','Being','Invoice','RV','PV']:fields;
    return registerResponse(rows,q,fields,q.source,headers);}));
    app.get('/api/ledger/workbench',route(async(c:any,m:any,s:any,req:any)=>ledgerWorkbench(c,m,s,cipher,req.query.companyId)));
    app.get('/api/ledger/receipt-batches/:id', route(async (c: any, m: any, s: any, req: any) => { const r = (await c.query('select * from ab.finance_receipt_batches where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(r, 404, 'notFound'); need(m, 'view', r.company_id);
        requireOk((await visibleCustomerRows(c,m,[r])).length===1&&(!r.contracting_company_id||contractingRight(m,'view',r.company_id)),403,'denied');
        return { id: r.id, chequeId: r.cheque_id, operationId: r.operation_id }; }));
    app.get('/api/ledger/card-charges/:id', route(async (c: any, m: any, s: any, req: any) => { const r = (await c.query('select * from ab.finance_card_charges where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(r, 404, 'notFound'); need(m, 'cards', r.company_id); const rows = (await c.query('select * from ab.finance_card_splits where charge_id=$1', [r.id])).rows.filter((x: any) => financeRight(m, 'ledger_view', x.company_id)); return { id: r.id, splits: rows }; }));
    app.get('/api/ledger/preferences', route(async (c: any, m: any, s: any) => { const r = (await c.query('select value from ab.settings where key=$1', ['ledger-prefs:' + s.user_id])).rows[0]; return r ? cipher.open(r.value.cipher) : {}; }));
    app.post('/api/ledger/preferences', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ companyId: id, tab: z.enum(['dashboard', 'invoices', 'collect', 'custody', 'deposits', 'vouchers', 'funds', 'cards', 'journals', 'reports', 'setup', 'import', 'closing', 'work', 'intercompany', 'reconciliation','priorities','compliance','entitlements','documents','receivables','cost-centres','taxes']), columns: z.array(z.string().max(60)).max(30).default([]) }).strict().parse(req.body); const has=ledgerRights(m,d.companyId);requireOk(has('view')||(['reports','custody'].includes(d.tab)&&L.canOpen(d.tab,has))); await c.query('insert into ab.settings values($1,$2,$3)on conflict(tenant_id,key)do update set value=excluded.value', [s.tenant_id, 'ledger-prefs:' + s.user_id, { cipher: cipher.seal(d) }]); return { saved: true }; }));
    async function prepareAllGroupCharts(c:any,m:any,s:any){
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        if((await c.query("select to_regclass('ab.investor_profiles') ok")).rows[0].ok)await investorNumbers(c,cipher,s.tenant_id,true);
        let installed=0;
        for(const co of m.state.companies){
            const accounts=await prepareGroupChart(c,s.tenant_id,co.id,s.user_id);
            if(accounts.length)await event(c,cipher,s,co.id,co.id,'group_accounts_configured',null,{accounts});
            installed+=accounts.length;
        }
        return installed;
    }
    app.post('/api/ledger/accounts/prepare-group',route(async(c:any,m:any,s:any)=>{
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        const vat=(await c.query("select * from ab.finance_accounts where code='2110' and lower(trim(name_en))='output vat payable' and kind='income' for update")).rows[0];
        if(vat)await updateAccount(c,m,s,vat.id,{nameAr:vat.name_ar,nameEn:vat.name_en,active:vat.active,kind:'liability'});
        return {installed:await prepareAllGroupCharts(c,m,s)};
    }));
    app.post('/api/ledger/accounts/setup-shared',route(async(c:any,m:any,s:any,req:any)=>{
        const {companyId}=z.object({companyId:id}).strict().parse(req.body);
        need(m,'view',companyId);
        need(m,'account_manage',companyId);
        company(m,companyId);
        const accounts=await setupSharedItemAccounts(c,cipher,s.tenant_id,companyId,s.user_id);
        if(accounts.length)await event(c,cipher,s,companyId,companyId,'shared_item_accounts_configured',null,{accounts});
        return {installed:accounts.length};
    }));
    app.post('/api/ledger/accounts', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ code: z.string().trim().min(1).max(30), nameAr: text, nameEn: text, kind: accountNature, parentId: opt, eliminate: z.boolean().default(false), cashFlow: z.enum(['operating', 'investing', 'financing']).nullish(), companyIds: z.array(id).min(1).max(100), currency, bankAccountId: opt,scope:z.enum(['group','company']).optional() }).strict().parse(req.body);

        if(d.scope==='group'){
            requireOk(m.actor.roleId==='owner',403,'ownerOnly');
            requireOk(!d.bankAccountId,422,'invalidReference');
        }
        for (const co of d.companyIds) {
            need(m, 'account_manage', co);
            company(m, co);
        }
        if (d.parentId)
            requireOk((await c.query('select 1 from ab.finance_accounts where id=$1', [d.parentId])).rowCount, 422, 'invalidReference');
        d.code=await accountCode(c,s.tenant_id,d.kind,d.code);
        const key = randomUUID();
        await c.query('insert into ab.finance_accounts(id,tenant_id,code,name_ar,name_en,kind,parent_id,eliminate,cash_flow,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [key, s.tenant_id, d.code, d.nameAr, d.nameEn, d.kind, d.parentId, d.eliminate, d.cashFlow, s.user_id]);
        if(d.scope==='company')await c.query('insert into ab.settings values($1,$2,$3)',
            [s.tenant_id,'ledger-account-local:'+key,{scope:'company'}]);
        const charts = [];
        for (const co of [...new Set(d.companyIds)]) {
            let bankId = null;
            if (d.bankAccountId) {
                requireOk(d.companyIds.length === 1 && d.kind === 'asset', 422, 'invalidReference');
                const b = m.bank.list().find((b: any) => b.id === d.bankAccountId && b.companyId === co && b.currency === d.currency);
                requireOk(b, 422, 'invalidReference');
                bankId = b.id;
            }
            const old = bankId ? (await c.query('select * from ab.finance_chart where bank_account_id=$1', [bankId])).rows[0] : null;
            if (old) {
                requireOk(!old.definition_id, 409, 'duplicate');
                await c.query('update ab.finance_chart set definition_id=$2 where id=$1', [old.id, key]);
                charts.push({ companyId: co, id: old.id });
            }
            else {
                const chartId = randomUUID();
                await c.query('insert into ab.finance_chart(id,tenant_id,company_id,code,name_ar,name_en,kind,bank_account_id,currency,created_by,definition_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [chartId, s.tenant_id, co, d.code + ':' + d.currency, d.nameAr, d.nameEn, bankId ? 'bank' : d.kind, bankId, d.currency, s.user_id, key]);
                charts.push({ companyId: co, id: chartId });
            }
            await event(c, cipher, s, co, key, 'account_created', null, d);
        }
        if(d.scope==='group')for(const co of m.state.companies){
            const [local]=await prepareGroupChart(c,s.tenant_id,co.id,s.user_id,[key]);
            if(local){
                charts.push({companyId:co.id,id:local.id});
                await event(c,cipher,s,co.id,key,'group_account_linked',null,{chartId:local.id});
            }
        }
        return { id: key, charts };
    }));
    app.patch('/api/ledger/accounts/:id', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({nameAr:text,nameEn:text,active:z.boolean(),kind:accountNature.optional()}).strict().parse(req.body);
        return updateAccount(c,m,s,id.parse(req.params.id),d);
    }));
    async function updateAccount(c:any,m:any,s:any,key:string,d:any){
        const r = (await c.query('select * from ab.finance_accounts where id=$1 for update',[key])).rows[0];
        requireOk(r,404,'notFound');
        const charts = (await c.query('select id,company_id,bank_account_id,kind from ab.finance_chart where definition_id=$1 order by id for update',[r.id])).rows;
        const companies = new Set<string>(charts.map((row:any)=>row.company_id));
        for(const co of companies)need(m,'account_manage',co);
        requireOk(companies.size>0);
        const kind = d.kind ?? r.kind;
        const reclassified = kind!==r.kind;
        if(reclassified){
            const chartIds = charts.map((row:any)=>row.id);
            const used = (await c.query(`select exists(
                select 1 from ab.finance_entries where chart_id=any($1::uuid[])
                union all select 1 from ab.finance_funds where chart_id=any($1::uuid[])
                union all select 1 from ab.finance_operations where counterpart_id=any($1::uuid[])
                    or intercompany_from_id=any($1::uuid[]) or intercompany_to_id=any($1::uuid[])
            ) used`,[chartIds])).rows[0].used;
            requireOk(!used&&!charts.some((row:any)=>row.bank_account_id||row.kind==='bank'),409,'usedAccountNatureImmutable');
            const settings = (await c.query(`select value->>'cipher' cipher from ab.settings
                where key=$1 or key='ledger:work-tax-v1' or key like 'ledger-item-mapping:%'
                   or key ~ '^ledger:[0-9a-f-]{36}$'
                   or key like 'financial-package-v1:monthly-followup:%'
                union all select payload_cipher from ab.finance_items`,[groupCollectionKey])).rows;
            const references = new Set([r.id,...chartIds]);
            const fields = ['definitionId',...itemAccountFields,...Object.entries(collectionAccounts).flatMap(([field,[definition]])=>
                [field,definition]),'incomeAccountId'];
            requireOk(!settings.some(({cipher:payload}:any)=>{
                const value = cipher.open(payload);
                return fields.some(field=>references.has(value[field]));
            }),409,'usedAccountNatureImmutable');
        }
        await c.query('update ab.finance_accounts set name_ar=$2,name_en=$3,active=$4,kind=$5 where id=$1',
            [r.id,d.nameAr,d.nameEn,d.active,kind]);
        if(reclassified)await c.query('update ab.finance_chart set kind=$2 where definition_id=$1',[r.id,kind]);
        for(const co of companies)
            await event(c,cipher,s,co,r.id,'account_updated',
                {nameAr:r.name_ar,nameEn:r.name_en,active:r.active,kind:r.kind},{...d,kind});
        return { id: r.id };
    }
    const itemSchema = z.object({ refundable:z.boolean().optional(), code: z.string().trim().min(1).max(40).optional(), nameAr: text, nameEn: text, category: z.string().min(1).max(100), priority: z.number().int().min(0).max(10000).default(100), active: z.boolean().default(true), companyIds: z.array(id).min(1).max(100), invoice: z.boolean(), receipt: z.boolean(), payment: z.boolean(), methods: z.array(z.enum(['manual', 'automatic', 'bulk'])).min(1), receivableId: opt, revenueId: opt, expenseId: opt, payableId: opt, permission: z.enum(L.rights).optional(), recurrence: z.enum(['none', 'monthly', 'annual', 'contract']).default('none'), annualMonth: z.number().int().min(0).max(12).default(0), recurrenceStart: day.optional(), recurringAmount: money.default('0'), templateItemId:id.optional(),recurrenceBinding:z.enum(['explicit','legacy']).optional(), dueDateBasis:z.enum(['relationship_start','vehicle_registration','specific']).optional(), taxAccountId: opt, taxRate: z.string().regex(/^\d{1,2}(\.\d{1,3})?$/).default('0') }).strict();
    const itemRequest=itemSchema.extend({monthlyFollowup:z.object({
        companyId:id,incomeAccountId:id,effectiveOn:day,amount:positive,
        condition:z.enum(['double_fee','any_unpaid','double_monthly_due','above_limit']),
        threshold:positive.optional(),configured:z.boolean(),enabled:z.boolean(),revision:z.number().int().nonnegative()
    }).strict().optional()});
    async function saveItemFollowup(c:any,m:any,s:any,itemId:string,companyIds:string[],rule:any){
        if(!rule)return;
        requireOk(companyIds.includes(rule.companyId),403,'denied');
        await saveMonthlyFollowup(c,cipher,m,s,{...rule,itemId,confirm:true});
    }
    async function salesTaxAccount(c:any,d:any){
        if(d.taxAccountId&&Number(d.taxRate))requireOk(!(await c.query("select 1 from ab.finance_accounts where id=$1 and code='2106'",[d.taxAccountId])).rowCount,422,'accountMappingRequired');
    }
    const mappingSchema=z.object({companyId:id,shared:z.literal(true).optional(),currency,receivableId:opt,revenueId:opt,expenseId:opt,payableId:opt,taxAccountId:opt,
        taxRate:z.string().regex(/^\d{1,2}(\.\d{1,3})?$/).default('0'),confirm:z.literal(true)}).strict();
    app.post('/api/ledger/items/:id/accounting-mapping',route(async(c:any,m:any,s:any,req:any)=>{
        const d=mappingSchema.parse(req.body), key=id.parse(req.params.id);
        need(m,'view',d.companyId);
        need(m,'configure',d.companyId);
        company(m,d.companyId);
        const row=(await c.query('select * from ab.finance_items where id=$1 for update',[key])).rows[0];
        requireOk(row?.active&&row.category!=='monthly_followup',422,'invalidItem');
        const definition=cipher.open(row.payload_cipher);
        if(definition.permission)requireOk(financeRight(m,definition.permission,d.companyId),403,'denied');
        await salesTaxAccount(c,d);
        const before=await approvedItemMapping(c,cipher,key,d.companyId), mapping=itemAccountMapping(d);
        const existing=companyItemData(definition,before);
        if(existing&&itemAccountFields.some(field=>itemAccountMapping(existing)[field]!==mapping[field])){
            const used=(await c.query(`select 1 from ab.finance_invoice_links where company_id=$1 and item_id=$2
                union all select 1 from ab.finance_receipts where company_id=$1 and item_id=$2
                union all select 1 from ab.finance_vouchers where company_id=$1 and item_id=$2
                union all select 1 from ab.finance_card_splits where company_id=$1 and item_id=$2 limit 1`,[d.companyId,key])).rowCount;
            requireOk(!used,409,'usedItemMappingImmutable');
        }
        if(row.code.startsWith('FI-')&&definition.invoice&&['loan','finance','work_amount','investor'].includes(row.category)){
            const account=(await c.query('select kind from ab.finance_accounts where id=$1',[mapping.revenueId])).rows[0];
            requireOk(account?.kind==='liability',422,'principalMappingReviewRequired');
        }
        if(d.shared){
            requireOk(m.actor.roleId==='owner',403,'ownerOnly');
            // The common mapping is the definition itself. Preserve all explicit
            // exceptions and refuse changes to any historically used account.
            requireOk(!before,409,'itemAccountingMappingPending');
            if(itemAccountFields.some(field=>itemAccountMapping(definition)[field]!==mapping[field])){
                const used=await c.query(`select 1 from ab.finance_invoice_links where item_id=$1
                    union all select 1 from ab.finance_receipts where item_id=$1
                    union all select 1 from ab.finance_vouchers where item_id=$1
                    union all select 1 from ab.finance_card_splits where item_id=$1 limit 1`,[key]);
                requireOk(!used.rowCount,409,'usedItemMappingImmutable');
            }
            const next={...definition,...Object.fromEntries(Object.entries(mapping).map(([k,v])=>[k,v??undefined])),mappingPending:false};
            const effective=postingItem(row.category,next);
            refundMapping(effective);
            const ids=itemAccountFields.filter(k=>k!=='taxRate').map(k=>next[k]).filter(Boolean);
            await lockAccountNature(c,s.tenant_id);
            const blocked=await c.query(`select 1 from ab.finance_chart where definition_id=any($1::uuid[]) and bank_account_id is not null
                union all select 1 from ab.settings where key=any($2::text[]) limit 1`,[ids,ids.map(id=>'ledger-account-local:'+id)]);
            requireOk(!blocked.rowCount,422,'accountMappingRequired');
            await provisionSharedMapping(c,m,s,next);
            for(const co of m.state.companies){
                if(co.status!=='Active'||await approvedItemMapping(c,cipher,key,co.id))continue;
                const charts=await itemAccountCharts(c,co.id);
                requireOk(postingReady(row.category,effective,charts)&&validItemAccounts(effective,charts,d.currency),422,'accountMappingRequired');
            }
            await c.query('update ab.finance_items set payload_cipher=$2 where id=$1',[key,cipher.seal(next)]);
            await event(c,cipher,s,d.companyId,key,'group_item_mapping_approved',itemAccountMapping(definition),mapping);
            return {id:key,shared:true};
        }
        refundMapping({...definition,...mapping});
        if(definition.refundable)requireOk((await resolve(c,d.companyId,d.currency,mapping.payableId)).kind==='liability',422,'refundLiabilityRequired');
        await checkItemAccounts(c,{...definition,...mapping,mappingPending:false},d.companyId,d.currency);
        await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
            [s.tenant_id,itemMappingKey(key,d.companyId),{cipher:cipher.seal(mapping)}]);
        await event(c,cipher,s,d.companyId,key,'item_mapping_approved',existing?itemAccountMapping(existing):null,mapping);
        return {id:key,companyId:d.companyId};
    }));
    async function provisionSharedMapping(c:any,m:any,s:any,d:any){
        if(m.actor.roleId!=='owner')return;
        const definitions=[...new Set<string>(itemAccountFields.filter(k=>k!=='taxRate').map(k=>d[k]).filter(Boolean))];
        if(!definitions.length)return;
        for(const co of m.state.companies){
            const accounts=await prepareGroupChart(c,s.tenant_id,co.id,s.user_id,definitions);
            if(accounts.length)await event(c,cipher,s,co.id,co.id,'group_accounts_configured',null,{accounts});
        }
    }
    async function validateItem(c: any, m: any, d: any, creating=false) {
        requireOk(d.category!=='monthly_followup'&&!d.code?.startsWith('MF-'),422,'followupItemManagedByRule');
        if(d.templateItemId){for(const co of d.companyIds){const source=await item(c,cipher,m,d.templateItemId,co);requireOk(source.category===d.category,422,'templateClassificationMismatch');for(const k of ['receivableId','revenueId','expenseId','payableId','taxAccountId','taxRate'])d[k]=source.data[k]||(k==='taxRate'?'0':undefined);}delete d.templateItemId;}
        const hasMapping=itemAccountFields.some(k=>k==='taxRate'?L.units(d.taxRate)>0n:!!d[k]);
        if(d.code?.startsWith('FI-')&&d.invoice&&['loan','finance','work_amount','investor'].includes(d.category)){if(['loan','finance','investor'].includes(d.category))requireOk(d.recurrence==='contract',422,'principalScheduleRequired');if(hasMapping){const mapping=(await c.query('select kind from ab.finance_accounts where id=$1',[d.revenueId])).rows[0];requireOk(mapping?.kind==='liability',422,'principalMappingReviewRequired');}}

        for (const co of d.companyIds){
            need(m,'view',co);
            requireOk(creating?financeRight(m,'ledger_item_manage',co)||financeRight(m,'ledger_item_create',co):canChangeItem(m,co));
        }
        for(const key of itemAccountFields){
            if(key==='taxRate'||!d[key])continue;
            requireOk((await c.query('select 1 from ab.finance_accounts where id=$1 and active',[d[key]])).rowCount,422,'accountMappingRequired');
            if(m.actor.roleId!=='owner')for(const co of d.companyIds)
                requireOk((await c.query('select 1 from ab.finance_chart where definition_id=$1 and company_id=$2 and active',[d[key],co])).rowCount,422,'accountMappingRequired');
        }
        if(d.refundable){
            requireOk(d.invoice&&d.receipt&&d.payment&&L.units(d.taxRate)===0n,422,'refundLiabilityRequired');
            if(hasMapping){
                refundMapping(d);
                requireOk((await c.query("select 1 from ab.finance_accounts where id=$1 and kind='liability'",[d.payableId])).rowCount,422,'refundLiabilityRequired');
            }
        }
        if(!hasMapping)return true;
        requireOk(!d.invoice || d.receivableId && d.revenueId, 422, 'accountMappingRequired');
        requireOk(!d.payment || d.expenseId && d.payableId, 422, 'accountMappingRequired');
        await salesTaxAccount(c,d);
        requireOk(L.units(d.taxRate) === 0n || !!d.taxAccountId, 422, 'taxAccountRequired');
        return false;
    }
    // Explicit one-time owner action. All changes share the ledger transaction.
    app.post('/api/ledger/items/training-catalogue',route(async(c:any,m:any,s:any,req:any)=>{
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        z.object({confirm:z.literal(true)}).strict().parse(req.body);
        const companies=m.state.companies.map((co:any)=>co.id);
        requireOk(companies.length>0,409,'invalidReference');
        for(const co of companies){need(m,'view',co);need(m,'item_manage',co);}
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':training-items']);
        const existing=(await c.query('select * from ab.finance_items where tenant_id=$1 order by code for update',[s.tenant_id])).rows;
        const scope=await catalogueScopeReady(c);
        let created=0,linked=0;
        const original=new Map([[1,'Installment'],[2,'Number Charge'],[10,'Work Amount'],[17,'Vehicle registration fee']]);
        for(const ref of trainingItems){
            const code=referenceCode(ref.number);
            const row=existing.find((x:any)=>x.code===code);
            const prior=row&&cipher.open(row.payload_cipher);
            if(row&&referenceFor(code,prior))continue;
            // Do not infer identity from similar names. Refuse ambiguous legacy imports.
            if(original.has(ref.number)){
                requireOk(row&&row.name_en===original.get(ref.number)&&row.category===(ref.number===10?'work_amount':ref.number===17?'registration':'general'),409,'catalogueIdentityConflict');
            }else requireOk(!row,409,'catalogueIdentityConflict');
            requireOk(!existing.some((x:any)=>x.id!==row?.id&&!referenceFor(x.code,cipher.open(x.payload_cipher))&&
                (x.code===String(ref.number)||x.name_ar===ref.ar||[ref.en,ref.original].includes(x.name_en))),409,'catalogueIdentityConflict');
            const key=row?.id||randomUUID();
            const data={...(prior||{code,category:'general',priority:100,active:true,companyIds:companies,
                invoice:ref.invoice,receipt:ref.receipt,payment:ref.payment,methods:['manual'],mappingPending:true,
                recurrence:'none',recurrenceBinding:'explicit',annualMonth:0,recurringAmount:'0',taxRate:'0'}),
                nameAr:ref.ar,nameEn:ref.en,trainingNumber:ref.number};
            if(row){
                await c.query('update ab.finance_items set name_ar=$2,name_en=$3,payload_cipher=$4 where id=$1',
                    [key,ref.ar,ref.en,cipher.seal(data)]);
                linked++;
            }else{
                await c.query('insert into ab.finance_items(id,tenant_id,code,name_ar,name_en,category,priority,active,payload_cipher,created_by'+
                    (scope?',catalogue_company_ids':'')+')values($1,$2,$3,$4,$5,$6,100,true,$7,$8'+(scope?',$9':'')+')',
                    [key,s.tenant_id,code,ref.ar,ref.en,data.category,cipher.seal(data),s.user_id,...(scope?[companies]:[])]);
                created++;
            }
            for(const co of companies)await event(c,cipher,s,co,key,'training_item_linked',null,{number:ref.number,created:!row});
        }
        const vat=(await c.query("select * from ab.finance_accounts where code='2110' and lower(trim(name_en))='output vat payable' and kind='income' for update")).rows[0];
        if(vat)await updateAccount(c,m,s,vat.id,{nameAr:vat.name_ar,nameEn:vat.name_en,active:vat.active,kind:'liability'});
        return {created,linked};
    }));
    app.post('/api/ledger/items', route(async (c: any, m: any, s: any, req: any) => {
        const {monthlyFollowup,...d}=itemRequest.parse(req.body);
        requireOk(!d.code||!/^AB-REF-/i.test(d.code),422,'itemCodeImmutable');
        if(d.code&&/^\d+$/.test(d.code))requireOk(!(await c.query("select 1 from ab.finance_items where code like 'AB-REF-%' limit 1")).rowCount,422,'itemCodeImmutable');
        if(!d.code){await c.query("insert into ab.vehicle_numbers(tenant_id,kind,next_number)select $1,'financial_item',greatest(66,coalesce(max(substring(code from 4)::bigint),0)+1) from ab.finance_items where code ~ '^FI-[0-9]{1,18}$' on conflict(tenant_id,kind)do update set next_number=greatest(ab.vehicle_numbers.next_number,excluded.next_number)",[s.tenant_id]);d.code='FI-'+String(await number(c,s.tenant_id,'financial_item')).padStart(6,'0');}d.recurrenceBinding='explicit';
        const mappingPending=await validateItem(c, m, d, true);
        if(!mappingPending)await provisionSharedMapping(c,m,s,d);
        const key = randomUUID();
        const scoped=await catalogueScopeReady(c);
        await c.query('insert into ab.finance_items(id,tenant_id,code,name_ar,name_en,category,priority,active,payload_cipher,created_by'+
            (scoped?',catalogue_company_ids':'')+')values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10'+(scoped?',$11':'')+')',
            [key,s.tenant_id,d.code,d.nameAr,d.nameEn,d.category,d.priority,d.active,cipher.seal({...d,mappingPending}),s.user_id,...(scoped?[d.companyIds]:[])]);
        for (const co of d.companyIds)
            await event(c, cipher, s, co, key, 'item_created', null, d);
        await saveItemFollowup(c,m,s,key,d.companyIds,monthlyFollowup);
        return { id: key };
    }));
    app.patch('/api/ledger/items/:id', route(async (c: any, m: any, s: any, req: any) => {
        const old = (await c.query('select * from ab.finance_items where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(old, 404, 'notFound');
        const before = cipher.open(old.payload_cipher), {monthlyFollowup,...d}=itemRequest.parse(req.body);
        requireOk(!d.code||d.code===old.code,409,'itemCodeImmutable');d.code=old.code;d.recurrenceBinding=before.recurrenceBinding||'legacy';requireOk(d.priority===old.priority,409,'priorityManagedSeparately');
        requireOk(before.companyIds?.length>0,403,'denied');
        for(const co of before.companyIds){need(m,'view',co);requireOk(canChangeItem(m,co));}
        const ref=referenceFor(old.code,before);
        if(ref){
            requireOk((!d.invoice||ref.invoice)&&(!d.receipt||ref.receipt)&&(!d.payment||ref.payment),422,'documentItemNotAllowed');
            Object.assign(d,{trainingNumber:ref.number});
        }
        d.refundable??=before.refundable;
        const mappingPending=await validateItem(c, m, d);
        if(!mappingPending)await provisionSharedMapping(c,m,s,d);
        if((d.refundable??d.category==='work_amount')!==(before.refundable??old.category==='work_amount')){
            requireOk(!(await c.query('select 1 from ab.finance_invoice_links where item_id=$1 union all select 1 from ab.finance_receipts where item_id=$1 limit 1',[old.id])).rowCount,409,'usedItemMappingImmutable');
            for(const co of d.companyIds){
                const approved=await approvedItemMapping(c,cipher,old.id,co);
                if(approved&&d.refundable){
                    refundMapping({...d,...approved});
                    requireOk((await c.query("select 1 from ab.finance_accounts where id=$1 and kind='liability'",[approved.payableId])).rowCount,422,'refundLiabilityRequired');
                }
            }
        }
        if ((await c.query('select 1 from ab.finance_invoice_links where item_id=$1 union all select 1 from ab.finance_receipts where item_id=$1 union all select 1 from ab.finance_vouchers where item_id=$1 limit 1', [old.id])).rowCount)
            for (const k of ['receivableId', 'revenueId', 'expenseId', 'payableId', 'category', 'taxAccountId', 'taxRate'])
                requireOk((d as any)[k] === before[k], 409, 'usedItemMappingImmutable');
        const scopeReady=await catalogueScopeReady(c);
        const writeScope=scopeReady&&(old.catalogue_company_ids||m.actor.roleId==='owner');
        await c.query('update ab.finance_items set code=$2,name_ar=$3,name_en=$4,category=$5,priority=$6,active=$7,payload_cipher=$8'+
            (writeScope?',catalogue_company_ids=$9':'')+' where id=$1',
            [old.id,d.code,d.nameAr,d.nameEn,d.category,d.priority,d.active,cipher.seal({...d,mappingPending}),...(writeScope?[d.companyIds]:[])]);
        for (const co of d.companyIds)
            await event(c, cipher, s, co, old.id, 'item_updated', before, d);
        await saveItemFollowup(c,m,s,old.id,d.companyIds,monthlyFollowup);
        return { id: old.id };
    }));
    app.post('/api/ledger/items/:id/remove',route(async(c:any,m:any,s:any,req:any)=>{
        const companyId=id.parse(req.body.companyId);
        need(m,'view',companyId);
        requireOk(canChangeItem(m,companyId));
        const key=id.parse(req.params.id);
        const row=(await c.query('select * from ab.finance_items where id=$1 for update',[key])).rows[0];
        requireOk(row,404,'notFound');
        const data=cipher.open(row.payload_cipher);
        requireOk(data.companyIds?.includes(companyId),404,'notFound');
        requireOk(row.category!=='monthly_followup',422,'followupItemManagedByRule');
        for(const co of data.companyIds){need(m,'view',co);requireOk(canChangeItem(m,co));}
        const used=(await c.query(`select exists(
            select 1 from ab.finance_invoice_links where item_id=$1
            union all select 1 from ab.finance_receipts where item_id=$1
            union all select 1 from ab.finance_vouchers where item_id=$1
            union all select 1 from ab.finance_card_splits where item_id=$1
        ) used`,[key])).rows[0].used||await hasItemRules(c,cipher,data.companyIds,key);
        const externalMappings=(await c.query("select 1 from ab.settings where key like $1 limit 1",['ledger-item-mapping:'+key+':%'])).rowCount;
        if(externalMappings)requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        const disabled=Boolean(used||externalMappings||row.catalogue_company_ids===null);
        if(disabled)await c.query('update ab.finance_items set active=false where id=$1',[key]);
        else {
            requireOk(await catalogueScopeReady(c)&&(await c.query("select has_table_privilege(current_user,'ab.finance_items','DELETE') allowed")).rows[0].allowed,409,'itemRemovalSchemaPending');
            await c.query('delete from ab.finance_items where id=$1',[key]);
        }
        for(const co of data.companyIds)await event(c,cipher,s,co,key,disabled?'item_disabled':'item_removed',data,null);
        return {id:key,disabled};
    }));
    const collectionCalendarSchema={currency,workdays:z.array(z.number().int().min(0).max(6)).min(1).max(7).default([1,2,3,4,5]),
        holidays:z.array(day).max(400).default([]),depositDays:z.number().int().min(1).max(2).default(1)};
    const groupCollectionSchema=z.object({...collectionCalendarSchema,custodyDefinitionId:id,chequeTransitDefinitionId:id,customerCreditDefinitionId:id}).strict();
    app.get('/api/ledger/configuration/group-preview',route(async(c:any,m:any,_s:any,req:any)=>{
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        const q=z.object({companyId:id,draft:z.string().max(10000)}).strict().parse(req.query);
        let parsed:unknown;
        try{parsed=JSON.parse(q.draft);}catch{throw new ApiError(422,'invalid');}
        return collectionSettingsReview(c,cipher,q.companyId,m.state.companies,groupCollectionSchema.parse(parsed));
    }));
    app.post('/api/ledger/configuration/group',route(async(c:any,m:any,s:any,req:any)=>{
        const {applyToAll,...d}=groupCollectionSchema.extend({applyToAll:z.literal(true).optional()}).parse(req.body);
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        for(const [key,kind] of Object.values(collectionAccounts))
            requireOk((await c.query(`select 1 from ab.finance_accounts a join ab.finance_chart ch on ch.definition_id=a.id
                where a.id=$1 and a.kind=$2 and a.active and ch.active and ch.currency=$3
                and ch.bank_account_id is null and not exists(select 1 from ab.settings p where p.key='ledger-account-local:'||a.id::text)`,
                [d[key],kind,d.currency])).rowCount,422,'accountMappingRequired');
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':'+groupCollectionKey]);
        const prior=(await c.query('select value from ab.settings where key=$1',[groupCollectionKey])).rows[0];
        await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
            [s.tenant_id,groupCollectionKey,{cipher:cipher.seal(d)}]);
        await prepareAllGroupCharts(c,m,s);
        for(const co of m.state.companies){
            if(applyToAll){
                const key='ledger:'+co.id;
                await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':'+key]);
                const {local}=await collectionSettings(c,cipher,co.id);
                if(collectionSettingFields.some(field=>Object.hasOwn(local,field))){
                    const retained=Object.fromEntries(Object.entries(local).filter(([k])=>!collectionSettingFields.includes(k)));
                    await c.query('update ab.settings set value=$1 where key=$2',[{cipher:cipher.seal(retained)},key]);
                    await event(c,cipher,s,co.id,co.id,'company_collection_inheritance_enabled',local,retained);
                }
            }
            await event(c,cipher,s,co.id,co.id,'group_collection_defaults_saved',prior?cipher.open(prior.value.cipher):null,d);
            await retryTrackedCompanyCashFund(c,cipher,s,co.id);
        }
        return {saved:true};
    }));
    app.post('/api/ledger/configuration/inherit',route(async(c:any,m:any,s:any,req:any)=>{
        const {companyId}=z.object({companyId:id}).strict().parse(req.body);
        need(m,'configure',companyId);
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':ledger:'+companyId]);
        const {local,group}=await collectionSettings(c,cipher,companyId);
        requireOk(group,409,'groupCollectionDefaultsMissing');
        const retained=Object.fromEntries(Object.entries(local).filter(([key])=>!collectionSettingFields.includes(key)));
        await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
            [s.tenant_id,'ledger:'+companyId,{cipher:cipher.seal(retained)}]);
        await event(c,cipher,s,companyId,companyId,'company_collection_inheritance_enabled',local,retained);
        return {saved:true};
    }));
    app.post('/api/ledger/configuration/bank',route(async(c:any,m:any,s:any,req:any)=>{
        const {companyId,depositBankAccountId}=z.object({companyId:id,depositBankAccountId:id.nullable()}).strict().parse(req.body);
        need(m,'configure',companyId);
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':ledger:'+companyId]);
        const {local,group}=await collectionSettings(c,cipher,companyId);
        const selectedCurrency=local.currency||group?.currency||'AED';
        if(depositBankAccountId)requireOk(m.bank.list().some((bank:any)=>bank.id===depositBankAccountId&&
            bank.companyId===companyId&&bank.currency===selectedCurrency&&bank.status==='Active'),422,'inactiveBank');
        const next={...local,depositBankAccountId};
        await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
            [s.tenant_id,'ledger:'+companyId,{cipher:cipher.seal(next)}]);
        await event(c,cipher,s,companyId,companyId,'ledger_deposit_bank_configured',local,next);
        return {saved:true};
    }));
    app.post('/api/ledger/configuration', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ companyId: id, currency, custodyAccountId: id, chequeTransitAccountId: id, customerCreditAccountId: id, depositBankAccountId:id.nullish(), workdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([1, 2, 3, 4, 5]), holidays: z.array(day).max(400).default([]), depositDays: z.number().int().min(1).max(30).default(1), automaticFinanceJobs: z.boolean().default(false) }).strict().parse(req.body);
        need(m, 'configure', d.companyId);
        for (const key of ['custodyAccountId', 'chequeTransitAccountId', 'customerCreditAccountId'])
            await chart(c, d.companyId, d.currency, (d as any)[key], key === 'customerCreditAccountId' ? 'liability' : 'asset');
        if (d.automaticFinanceJobs)
            need(m, 'invoice_create', d.companyId);
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':ledger:'+d.companyId]);
        const before = (await collectionSettings(c,cipher,d.companyId)).local;
        requireOk(d.depositDays<=2||d.depositDays===before.depositDays,422,'invalidDate');
        if(m.actor.roleId!=='owner'){
            for(const key of ['workdays','holidays','depositDays'] as const)
                requireOk(JSON.stringify(d[key])===JSON.stringify(before[key]??(key==='depositDays'?1:key==='holidays'?[]:[1,2,3,4,5])),403,'ownerOnly');
        }
        if(d.depositBankAccountId===undefined)d.depositBankAccountId=before.depositBankAccountId;
        if(d.depositBankAccountId)requireOk(m.bank.list().some((bank:any)=>bank.id===d.depositBankAccountId&&
            bank.companyId===d.companyId&&bank.currency===d.currency&&bank.status==='Active'),422,'inactiveBank');
        await c.query('insert into ab.settings values($1,$2,$3)on conflict(tenant_id,key)do update set value=excluded.value', [s.tenant_id, 'ledger:' + d.companyId, { cipher: cipher.seal(d) }]);
        await c.query('insert into ab.vehicle_billing_jobs(tenant_id,company_id,enabled,financial_enabled,financial_actor_id)values($1,$2,false,$3,$4)on conflict(tenant_id,company_id)do update set financial_enabled=excluded.financial_enabled,financial_actor_id=excluded.financial_actor_id', [s.tenant_id, d.companyId, d.automaticFinanceJobs, s.user_id]);
        await event(c, cipher, s, d.companyId, d.companyId, 'ledger_configured', before, d);
        await retryTrackedCompanyCashFund(c,cipher,s,d.companyId);
        return { saved: true };
    }));
    app.get('/api/ledger/invoices/manual-vehicles',route(async(c:any,m:any,_s:any,req:any)=>{
        const {companyId,customerId}=z.object({companyId:id,customerId:id}).strict().parse(req.query);
        need(m,'invoice_create',companyId);
        await customer(c,m,customerId,companyId);
        if(!vehicleRight(m,'view',companyId))return {rows:[]};
        const rows=(await c.query('select * from ab.vehicles where company_id=$1 and customer_id=$2 order by file_number',
            [companyId,customerId])).rows;
        return {rows:rows.map((row:any)=>{
            const {plate,plateCode,fileNumber}=vehicleData(row,cipher);
            return {id:row.id,plate,plateCode,fileNumber};
        })};
    }));
    app.post('/api/ledger/invoices/manual',route(async(c:any,m:any,s:any,req:any)=>{
        const checked=manualInvoiceSchema.safeParse(req.body);
        if(!checked.success)throw Object.assign(new ApiError(422,'invalid'),{
            fieldErrors:Object.fromEntries(checked.error.issues.filter(issue=>issue.path.length).map(issue=>[issue.path[0],'invalid']))
        });
        const d=checked.data;
        need(m,'invoice_create',d.companyId);
        try{await customer(c,m,d.customerId,d.companyId);}
        catch(error){if(error instanceof ApiError)Object.assign(error,{fieldErrors:{customerId:error.message}});throw error;}
        if(d.vehicleId){
            if(!vehicleRight(m,'view',d.companyId))throw Object.assign(new ApiError(403,'denied'),{fieldErrors:{vehicleId:'denied'}});
            const match=await c.query('select id from ab.vehicles where id=$1 and company_id=$2 and customer_id=$3 for share',
                [d.vehicleId,d.companyId,d.customerId]);
            if(!match.rowCount)throw Object.assign(new ApiError(422,'invalidReference'),{fieldErrors:{vehicleId:'invalidReference'}});
        }
        const sourceKey='manual-invoice:'+d.draftId;
        const fingerprint=cipher.digest(JSON.stringify(d));
        // The tenant transaction lock covers this lookup and the ensuing invoice and journal writes.
        const existing=(await c.query(`select i.id,i.invoice_number,i.created_by,i.payload_cipher
            from ab.finance_invoice_links l join ab.vehicle_invoices i on i.id=l.invoice_id
            where l.company_id=$1 and l.source_key=$2`,[d.companyId,sourceKey])).rows[0];
        if(existing){
            requireOk(existing.created_by===s.user_id&&cipher.open(existing.payload_cipher).manualFingerprint===fingerprint,409,'idempotencyConflict');
            return {id:existing.id,invoiceNumber:String(existing.invoice_number)};
        }
        try{
            return await invoice(c,cipher,m,s,{...d,sourceKey,manualFingerprint:fingerprint});
        }catch(error){
            if(error instanceof ApiError&&error.message==='itemAccountingMappingPending')
                Object.assign(error,{fieldErrors:{itemId:error.message}});
            if(error instanceof ApiError&&error.message==='periodClosed')
                Object.assign(error,{fieldErrors:{issuedOn:error.message}});
            throw error;
        }
    }));
    app.get('/api/ledger/invoices/:id/details',route(async(c:any,m:any,_s:any,req:any)=>{
        const {companyId}=z.object({companyId:id}).strict().parse(req.query);
        need(m,'view',companyId);
        const invoiceId=id.parse(req.params.id);
        const [row]=await visibleCustomerRows(c,m,await invoices(c,{companyId,invoiceIds:[invoiceId]}));
        requireOk(row&&(!row.contracting_company_id||contractingRight(m,'view',companyId)),404,'notFound');
        const stored=(await c.query('select payload_cipher from ab.vehicle_invoices where id=$1 and company_id=$2',[invoiceId,companyId])).rows[0];
        const details=cipher.open(stored.payload_cipher);
        return {...row,canPrint:financeRight(m,'ledger_print',companyId),canDownload:financeRight(m,'ledger_export',companyId),description:details.description||'',externalReference:details.externalReference||''};
    }));
    app.post('/api/ledger/invoices', route(async (c: any, m: any, s: any, req: any) => { const d = invoiceSchema.parse(req.body); need(m, 'invoice_create', d.companyId); return invoice(c, cipher, m, s, d); }));
    app.post('/api/ledger/invoices/adopt', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ invoiceId: id, itemId: id, issuedOn: day, confirmHistoricalClassification: z.literal(true) }).strict().parse(req.body), i = (await c.query('select * from ab.vehicle_invoices where id=$1', [d.invoiceId])).rows[0]; requireOk(i, 404, 'notFound'); need(m, 'invoice_create', i.company_id); need(m, 'journal_approve', i.company_id); requireOk(!(await c.query('select 1 from ab.vehicle_allocations where invoice_id=$1', [i.id])).rowCount && !(await c.query('select 1 from ab.vehicle_invoice_adjustments where invoice_id=$1', [i.id])).rowCount, 409, 'historicalAccountingReviewRequired'); const it = await item(c, cipher, m, d.itemId, i.company_id); requireOk(it.data.invoice,422,'documentItemNotAllowed'); await linkInvoice(c, cipher, m, s, i.id, it, d.issuedOn, 'vehicle:' + i.id); return { id: i.id }; }));
    app.get('/api/ledger/invoices', route(async (c: any, m: any, s: any, req: any) => {
        const q = z.object({ companyId: id, customerId: id.optional(), contractingCompanyId:id.optional(), vehicleId: id.optional(), currency: currency.optional() }).strict().parse(req.query);
        need(m, 'view', q.companyId);
        if (q.customerId)
            await customer(c, m, q.customerId, q.companyId, q.vehicleId);
        if(q.contractingCompanyId)await contractingParty(c,m,q.contractingCompanyId,q.companyId,false);
        const rows=await invoiceRegister(c,m,cipher,q);
        requireOk(rows.length<=20000,422,'registerTooLarge');return {rows,truncated:false,complete:true};
    }));
    const correctInvoice=async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ amount: positive, reason: text, effectiveOn: day }).strict().parse(req.body), i = (await c.query('select i.*,l.item_id from ab.vehicle_invoices i join ab.finance_invoice_links l on l.invoice_id=i.id where i.id=$1', [id.parse(req.params.id)])).rows[0];
        requireOk(i, 404, 'notFound');
        need(m, 'invoice_correct', i.company_id);
        const b = (await invoices(c, { companyId: i.company_id })).find((x: any) => x.id === i.id);
        requireOk(L.units(d.amount) <= L.units(b.outstanding), 422, 'amountMismatch');
        await open(c, i.company_id, d.effectiveOn);
        const it = await item(c, cipher, m, i.item_id, i.company_id, true), ar = await resolve(c, i.company_id, i.currency, it.data.receivableId), income = await resolve(c, i.company_id, i.currency, it.data.revenueId), key = randomUUID();
        await c.query("insert into ab.vehicle_invoice_adjustments(id,tenant_id,company_id,invoice_id,kind,amount,payload_cipher,created_by)values($1,$2,$3,$4,'waiver',$5,$6,$7)", [key, s.tenant_id, i.company_id, i.id, d.amount, cipher.seal(d), s.user_id]);
        const original=(await c.query("select payload_cipher from ab.finance_journals where company_id=$1 and source_key=$2 and status='Posted'",[i.company_id,'invoice:'+i.id])).rows[0];
        // A waiver of financed principal needs a documented loss decision, not an income debit.
        requireOk(!original||!L.units(cipher.open(original.payload_cipher).principal||'0'),409,'historicalAccountingReviewRequired');
        const rate = L.units(it.data.taxRate || '0'), originalTax = rate ? (L.units(i.amount) * rate + (100000n + rate) / 2n) / (100000n + rate) : 0n;
        const previous = (await c.query("select a.amount,j.payload_cipher from ab.vehicle_invoice_adjustments a left join ab.finance_journals j on j.source_key='credit:'||a.id::text and j.company_id=a.company_id and j.status='Posted'where a.invoice_id=$1 and a.id<>$2 and a.kind<>'writeoff'", [i.id, key])).rows;
        requireOk(previous.every((r: any) => !!r.payload_cipher), 409, 'priorAdjustmentAccountingReviewRequired');
        const creditedGross = previous.reduce((n: bigint, r: any) => n + L.units(r.amount), 0n), creditedTax = previous.reduce((n: bigint, r: any) => n + L.units(cipher.open(r.payload_cipher).taxAmount || '0'), 0n), tax = L.taxPortion(L.units(i.amount), originalTax, creditedGross, creditedTax, L.units(d.amount)), lines = [line(ar, -L.units(d.amount)), ...(L.units(d.amount) > tax ? [line(income, L.units(d.amount) - tax)] : [])];
        if (tax)
            lines.push(line(await resolve(c, i.company_id, i.currency, it.data.taxAccountId), tax));
        await journal(c, cipher, s, i.company_id, d.effectiveOn, i.currency, 'credit:' + key, lines, { invoiceId: i.id, taxAmount: L.money(tax), ...d });
        if(!req.packageDocument)await recordFinancialDocument(c,cipher,s,i.company_id,key,'Discount',{originInvoiceId:i.id,reason:d.reason});
        return { id: key };
    };
    app.post('/api/ledger/invoices/:id/correct',route(correctInvoice));
    registerFinancialPackage(app,route,cipher,correctInvoice);
    const collection = z.object({siteId:id.optional(), allocations:z.array(z.object({invoiceId:id,amount:positive}).strict()).min(1).max(100).optional(),targetInvoiceId:id.optional(),companyId: id, customerId: id.optional(), contractingCompanyId:id.optional(), vehicleId: opt, currency, receivedOn: day, method: z.enum(['cash', 'cheque', 'transfer']), mode: z.enum(['manual', 'automatic']), amount: positive, items: z.array(z.object({ itemId: id, amount: positive }).strict()).max(100).default([]), overridePriority: z.boolean().default(false), reason: z.string().max(2000).default(''), operationId: opt, cheque: z.object({ number: text, bankAccountId: id, beneficiary: text, issuedOn: day, dueOn: day }).strict().optional() }).strict().refine(exactFinancialParty,'financialPartyRequired');
    async function collect(c: any, m: any, s: any, d: any, legacyPolicy=false, invoiceRows:any[]=[],deferUntilDeposit=false,groupReceipts=false,verifiedCollectionTask=false,ranked=false) {
        need(m, 'collect', d.companyId);
        // Only the server-built allocation plans can attest that priority was applied.
        let activePriority=null;
        if(!d.contractingCompanyId){
            await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':priority:'+d.companyId]);
            if(await financialApproval(c,cipher,m,d.companyId,'priority'))activePriority=await priorityPolicy(c,cipher,d.companyId,m);
            requireOk(!activePriority?.enabled||ranked,409,'allocationPolicyReview');
        }
        const siteSnapshot=d.method==='cash'?(await siteContext(c,cipher,m,s)).forCollection(d.companyId,d.siteId):undefined;
        if(d.method==='cash'&&!deferUntilDeposit)
            requireOk(!await financialApproval(c,cipher,m,d.companyId,'deposit-allocation'),409,'verifiedDepositAllocationRequired');
        company(m,d.companyId);
        if(d.contractingCompanyId)await contractingParty(c,m,d.contractingCompanyId,d.companyId);
        else if(deferUntilDeposit)await requireDepositCustomer(c,d);
        else if(verifiedCollectionTask)requireOk((await c.query("select 1 from ab.customers where id=$1 and status='Active'",[d.customerId])).rowCount);
        else await customer(c,m,d.customerId,d.companyId,d.vehicleId||undefined);
        await open(c,d.companyId,d.receivedOn);
        let selected = d.items;
        let due = (await invoices(c, d)).filter((i: any) => (invoiceRows.length||i.vehicle_id === (d.vehicleId || null))&&
            (i.kind!=='service'||i.dueOn<=today()&&i.dueOn<=d.receivedOn));
        if(invoiceRows.length){requireOk(new Set(invoiceRows.map(a=>a.invoiceId)).size===invoiceRows.length,422,'duplicate');selected=invoiceRows.map(a=>{const b=due.find((i:any)=>i.id===a.invoiceId);requireOk(b&&L.units(a.amount)>0n&&L.units(a.amount)<=L.units(b.outstanding)&&L.units(b.written_off)===0n,409,'allocationChanged');return{itemId:b.item_id,amount:a.amount,invoiceId:b.id,vehicleId:b.vehicle_id};});}
        const customPolicy=!legacyPolicy&&!d.vehicleId?activePriority:null;
        if(customPolicy)due=orderDues(due,customPolicy);
        if(!invoiceRows.length&&customPolicy&&!customPolicy.enabled)requireOk(d.mode==='manual'&&(d.allocations?.length||d.targetInvoiceId),422,'explicitAllocationRequired');
        if(d.allocations){requireOk(!legacyPolicy&&!d.contractingCompanyId&&d.mode==='manual'&&await financialApproval(c,cipher,m,d.companyId,'priority'),403,'financialActivationRequired');requireOk(new Set(d.allocations.map((a:any)=>a.invoiceId)).size===d.allocations.length,422,'duplicate');const by:any={};for(const a of d.allocations){const b=due.find((r:any)=>r.id===a.invoiceId);requireOk(b&&!b.contract_id&&L.units(a.amount)<=L.units(b.outstanding),422,'contractScheduleAllocationProtected');by[b.item_id]=(by[b.item_id]||0n)+L.units(a.amount);}selected=Object.entries(by).map(([itemId,amount])=>({itemId,amount:L.money(amount as bigint)}));}

        if(d.contractingCompanyId&&!d.targetInvoiceId){const rows=(await c.query('select payload_cipher from ab.vehicle_invoices where contracting_company_id=$1 and company_id=$2',[d.contractingCompanyId,d.companyId])).rows;requireOk(!rows.some((v:any)=>cipher.open(v.payload_cipher).contractVehicleId),422,'vehicleInvoiceSelectionRequired');}
        if(d.targetInvoiceId){const chosen=due.find((i:any)=>i.id===d.targetInvoiceId),match=/^customer-request:([a-f0-9-]{36}):invoice$/.exec(chosen?.financial_source||'');let serviceTarget=false;if(d.customerId&&match){const request=await serviceRequest(c,cipher,match[1]);serviceTarget=request.company_id===d.companyId&&request.customer_id===d.customerId&&request.definition.currency===d.currency;}requireOk((d.contractingCompanyId||serviceTarget||(!legacyPolicy&&!chosen?.contract_id))&&d.mode==='manual'&&chosen&&L.units(d.amount)<=L.units(chosen.outstanding)&&d.items.length===1&&d.items[0].itemId===chosen.item_id,422,'invalidTargetInvoice');}
        requireOk(!due.some((i: any) => (!invoiceRows.length||invoiceRows.some((a:any)=>a.invoiceId===i.id))&&L.units(i.written_off) > 0n && L.units(i.outstanding) > 0n), 409, 'writeoffRecoveryAccountingReviewRequired');
        if (d.mode === 'automatic') {
            const auto = L.distribute(d.amount, due.filter((r: any) => r.vehicle_id === (d.vehicleId || null)).map((r: any) => ({ id: r.id, itemId: r.item_id, priority: r.priority, dueOn: r.dueOn, outstanding: r.outstanding }))), by: any = {};
            for (const a of auto.allocations)
                by[a.itemId] = (by[a.itemId] || 0n) + L.units(a.amount);
            if (L.units(auto.excess) > 0n) {
                requireOk(d.items.length === 1, 422, 'excessItemRequired');
                by[d.items[0].itemId] = (by[d.items[0].itemId] || 0n) + L.units(auto.excess);
            }
            selected = Object.entries(by).map(([itemId, amount]) => ({ itemId, amount: L.money(amount as bigint) }));
        }
        requireOk(selected.length > 0 && (invoiceRows.length||new Set(selected.map((x: any) => x.itemId)).size === selected.length) && selected.reduce((n: bigint, x: any) => n + L.units(x.amount), L.units(d.advance?.amount||'0')) === L.units(d.amount), 422, 'amountMismatch');
        if (d.mode === 'manual'&&!d.allocations&&!customPolicy&&!invoiceRows.length) {
            const chosen = new Map<string, bigint>(selected.map((x: any) => [x.itemId, L.units(x.amount)]));
            const ordered = [...new Set<string>(due.filter((x: any) => L.units(x.outstanding) > 0n).map((x: any) => x.item_id))];
            let skipped = false, violation = false;
            for (const k of ordered) {
                const wanted = chosen.get(k) || 0n, owed = due.filter((x: any) => x.item_id === k).reduce((n: bigint, x: any) => n + L.units(x.outstanding), 0n);
                if (skipped && wanted > 0n)
                    violation = true;
                if (wanted < owed)
                    skipped = true;
            }
            if (violation) {
                requireOk(d.overridePriority && d.reason.trim(), 403, 'priorityOverrideRequired');
                need(m, 'collection_override', d.companyId);
            }
        }
        if(groupReceipts){
            const groups=new Map<string,any>();
            for(const entry of selected){
                const key=entry.itemId+':'+(entry.vehicleId||'');
                const group=groups.get(key)||{itemId:entry.itemId,vehicleId:entry.vehicleId,amount:'0.000',invoiceAllocations:[]};
                group.amount=L.money(L.units(group.amount)+L.units(entry.amount));
                group.invoiceAllocations.push({invoiceId:entry.invoiceId,amount:entry.amount});
                groups.set(key,group);
            }
            if(d.advance){
                const target=groups.get(d.advance.itemId+':'+(d.advance.vehicleId||''));
                requireOk(target,409,'allocationChanged');
                target.advance=d.advance.amount;
                target.amount=L.money(L.units(target.amount)+L.units(target.advance));
            }
            selected=[...groups.values()];
        }
        const batchId = randomUUID();
        let chequeId = null, transfer: any = null;
        if (d.method === 'cheque') {
            requireOk(d.cheque && !d.operationId, 422, 'invalidReference');
            const b = m.bank.list().find((b: any) => b.id === d.cheque.bankAccountId && b.companyId === d.companyId && b.currency === d.currency && b.status === 'Active');
            requireOk(b && d.cheque.dueOn >= d.cheque.issuedOn, 422, 'invalidReference');
            chequeId = randomUUID();
            await c.query("insert into ab.finance_cheques(id,tenant_id,company_id,bank_account_id,direction,number,beneficiary,amount,currency,issued_on,due_on,status,integration_refs,created_by)values($1,$2,$3,$4,'incoming',$5,$6,$7,$8,$9,$10,'Received',$11,$12)", [chequeId, s.tenant_id, d.companyId, b.id, d.cheque.number, d.cheque.beneficiary, d.amount, d.currency, d.cheque.issuedOn, d.cheque.dueOn, { ...(d.customerId?{clientReference:d.customerId}:{contractingReference:d.contractingCompanyId}), vehicleReference: d.vehicleId || '', receiptBatch: batchId }, s.user_id]);
        }
        else
            requireOk(!d.cheque, 422, 'invalidReference');
        if (d.method === 'transfer') {
            transfer = (await c.query('select * from ab.finance_operations where id=$1', [d.operationId])).rows[0];
            requireOk(transfer && transfer.status === 'Approved' && transfer.kind === 'receipt' && !transfer.cheque_id && transfer.company_id === d.companyId && transfer.currency === d.currency && L.units(transfer.amount) === L.units(d.amount) && (d.contractingCompanyId?transfer.integration_refs.contractingReference===d.contractingCompanyId&&!transfer.integration_refs.clientReference:transfer.integration_refs.clientReference===d.customerId&&!transfer.integration_refs.contractingReference) && (transfer.integration_refs.vehicleReference || null) === (d.vehicleId || null), 422, 'invalidReference');
            requireOk(!(await c.query('select 1 from ab.vehicle_allocations where operation_id=$1', [transfer.id])).rowCount, 409, 'duplicate');
        }
        else
            requireOk(!d.operationId, 422, 'invalidReference');
        const corporateColumn=d.contractingCompanyId?',contracting_company_id':'';
        await c.query('insert into ab.finance_receipt_batches(id,tenant_id,company_id,customer_id,vehicle_id,method,currency,amount,received_on,cheque_id,operation_id,payload_cipher,created_by'+corporateColumn+')values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13'+(d.contractingCompanyId?',$14':'')+')', [batchId, s.tenant_id, d.companyId, d.customerId, d.vehicleId || null, d.method, d.currency, d.amount, d.receivedOn, chequeId, transfer?.id || null, cipher.seal(d), s.user_id,...(d.contractingCompanyId?[d.contractingCompanyId]:[])]);
        const collectionAttribution=await receiptAttribution(c,d);
        const result = [];
        for (const selectedItem of selected) {
            let it;
            try{
                it=await item(c,cipher,m,selectedItem.itemId,d.companyId);
                requireOk(it.data.receipt,403,'denied');
                await checkItemAccounts(c,it.data,d.companyId,d.currency);
            }catch(error){
                if(error instanceof ApiError)Object.assign(error,{itemId:selectedItem.itemId});throw error;
            }
            const key = randomUUID(), n = await number(c, s.tenant_id, 'receipt'), state = d.method === 'cheque'||deferUntilDeposit ? 'Pending' : 'Cleared';
            await c.query('insert into ab.finance_receipts(id,tenant_id,company_id,holder_id,amount,currency,kind,cheque_id,reference,created_by,item_id,batch_id,customer_id,vehicle_id,receipt_number,received_on,payment_state,payload_cipher'+corporateColumn+')values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18'+(d.contractingCompanyId?',$19':'')+')', [key, s.tenant_id, d.companyId, s.user_id, selectedItem.amount, d.currency, d.method, chequeId, 'RC-' + n, s.user_id, it.id, batchId, d.customerId, (selectedItem.invoiceId||selectedItem.invoiceAllocations?selectedItem.vehicleId:d.vehicleId)||null, n, d.receivedOn, state, cipher.seal({work:d.work, refundable:!!d.customerId&&await refundable(c,it,d.companyId,d.currency),advance:selectedItem.advance,...siteSnapshot,override: d.overridePriority, reason: d.reason,originalReference:d.originalReference,oldNumber:d.oldNumber,collectionAttribution,...(deferUntilDeposit?{deferUntilDeposit:true,invoiceAllocations:[{invoiceId:selectedItem.invoiceId,amount:selectedItem.amount}]}:{}),...(selectedItem.invoiceAllocations?{invoiceAllocations:selectedItem.invoiceAllocations}:{}),...((selectedItem.invoiceId||d.targetInvoiceId)?{targetInvoiceId:selectedItem.invoiceId||d.targetInvoiceId}:{}),...(d.allocations?{invoiceAllocations:d.allocations.filter((a:any)=>due.find((b:any)=>b.id===a.invoiceId)?.item_id===it.id)}:{}) }),...(d.contractingCompanyId?[d.contractingCompanyId]:[])]);
            const r = (await c.query('select * from ab.finance_receipts where id=$1', [key])).rows[0];
            if (d.method === 'cheque')
                await move(c, s, d.companyId, key, s.user_id, d.currency, L.units(r.amount), 'physical-cheque:' + key, d.receivedOn);
            if (d.method === 'cash') {
                if(!deferUntilDeposit)await postReceipt(c, cipher, m, s, r, 'cash', d.receivedOn);
                await move(c, s, d.companyId, key, s.user_id, d.currency, L.units(r.amount), 'collect:' + key, d.receivedOn);
            }
            if (d.method === 'transfer') { // The approved bank operation already owns its ONE journal. Allocate without reposting.
                const allocated = await allocateReceipt(c, s, r, cipher);
                if(d.work){
                    const lines=await workTaxLines(c,cipher,r,it);
                    if(lines.length)await journal(c,cipher,s,d.companyId,d.receivedOn,d.currency,'work-tax:'+r.id,lines,{receiptId:r.id,...d.work});
                }
                const itar = await resolve(c, d.companyId, d.currency, it.data.receivableId);
                requireOk(transfer.counterpart_id === itar.id, 422, 'transferCounterpartMismatch');
                if (allocated) {
                    const cfg = await config(c, cipher, d.companyId);
                    await journal(c, cipher, s, d.companyId, d.receivedOn, d.currency, 'transfer-credit:' + r.id, [line(itar, allocated), line(await chart(c, d.companyId, d.currency, collectionAccount(cfg,d.companyId,'customerCreditAccountId'), 'liability'), -allocated)], { receiptId: r.id, excess: L.money(allocated), bankReposted: false });
                }
            }
            result.push({ id: key, number: String(n), itemId: it.id, invoiceId:selectedItem.invoiceId||null, amount: selectedItem.amount, state });
            await fact(c, cipher, s, d.companyId, s.user_id, (state === 'Cleared' ? 'collection_confirmed' : 'collection_pending'), 'receipt:' + key, r.amount, { method: d.method, receiptId: key, receivedOn: d.receivedOn, confirmed: state === 'Cleared' });
        }
        await event(c, cipher, s, d.companyId, batchId, 'collection_created', null, { ...d, receipts: result });
        if(collectionAttribution&&result.every(receipt=>receipt.state==='Cleared'))
            await closeLinkedFollowup(c,m,{...d,taskId:collectionAttribution.taskId});
        return { id: batchId, chequeId, receipts: result };
    }
    async function requireDepositCustomer(c:any,d:any){
        const party=(await c.query(`select 1 from ab.customers p
            join ab.vehicle_invoices i on i.tenant_id=p.tenant_id and i.customer_id=p.id
            where p.id=$1 and i.company_id=$2 and p.status='Active' and i.currency=$3 limit 1`,
            [d.customerId,d.companyId,d.currency])).rows[0];
        requireOk(party,404,'notFound');
    }
    const depositCollection=z.object({siteId:id.optional(),companyId:id,customerId:id,currency:z.literal('AED'),receivedOn:day,
        amount:positive,mode:z.enum(['manual','automatic']),itemId:id.optional(),invoiceId:id.optional()}).strict();
    async function depositAllocationPlan(c:any,m:any,d:z.infer<typeof depositCollection>){
        need(m,'collect',d.companyId);
        requireOk(await financialApproval(c,cipher,m,d.companyId,'deposit-allocation'),403,'financialActivationRequired');
        await requireDepositCustomer(c,d);
        requireOk(d.receivedOn<=today(),422,'invalidDate');
        const due=(await invoices(c,d)).filter((bill:any)=>bill.dueOn<=d.receivedOn&&
            L.units(bill.outstanding)>0n&&L.units(bill.written_off)===0n&&!bill.contracting_company_id);
        const priorities=await priorityPolicy(c,cipher,d.companyId,m);
        const enabled=priorities?.enabled&&await financialApproval(c,cipher,m,d.companyId,'priority');
        requireOk(!enabled||d.mode==='automatic',409,'allocationPolicyReview');
        let ranked;
        if(d.mode==='automatic'){
            requireOk(!d.itemId&&!d.invoiceId,422,'invalidSelection');
            requireOk(enabled,409,'explicitAllocationRequired');
            ranked=orderDues(due.filter((bill:any)=>priorities.itemIds.includes(bill.item_id)),priorities);
        }else{
            requireOk(d.itemId||d.invoiceId,422,'explicitAllocationRequired');
            ranked=due.filter((bill:any)=>(!d.itemId||bill.item_id===d.itemId)&&(!d.invoiceId||bill.id===d.invoiceId))
                .sort((a:any,b:any)=>a.dueOn.localeCompare(b.dueOn)||Number(a.invoiceNumber)-Number(b.invoiceNumber));
        }
        const receipts=[];
        let left=L.units(d.amount);
        for(const bill of ranked){
            if(!left)break;
            const definition=await item(c,cipher,m,bill.item_id,d.companyId);
            if(!definition.data.receipt){
                requireOk(d.mode==='automatic',422,'invalidItem');
                continue;
            }
            const outstanding=L.units(bill.outstanding),amount=outstanding<left?outstanding:left;
            receipts.push({invoiceId:bill.id,invoiceNumber:bill.invoiceNumber,itemId:bill.item_id,amount:L.money(amount)});
            left-=amount;
        }
        requireOk(receipts.length<=100,422,'registerTooLarge');
        const plan={receipts,unallocated:L.money(left)};
        return {...plan,digest:sha(JSON.stringify({request:d,plan,revision:priorities?.revision}))};
    }
    app.get('/api/ledger/collections/deposit-preview',route(async(c:any,m:any,_s:any,req:any)=>
        depositAllocationPlan(c,m,depositCollection.parse(req.query))));
    app.post('/api/ledger/collections/deposit-pending',route(async(c:any,m:any,s:any,req:any)=>{
        const {digest,actualCashReceived,...request}=depositCollection.extend({
            digest:z.string().regex(/^[a-f0-9]{64}$/),actualCashReceived:z.literal(true),
        }).strict().parse(req.body);
        const d=depositCollection.parse(request);
        need(m,'collect',d.companyId);
        requireOk(await financialApproval(c,cipher,m,d.companyId,'deposit-allocation'),403,'financialActivationRequired');
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':customer-collection:'+d.customerId]);
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':priority:'+d.companyId]);
        const plan=await depositAllocationPlan(c,m,d);
        requireOk(plan.digest===digest&&plan.receipts.length>0&&L.units(plan.unallocated)===0n,409,'allocationChanged');
        return collect(c,m,s,{...d,method:'cash',items:[],reason:'Cash held for verified deposit',mode:'manual'},false,plan.receipts,true,false,false,d.mode==='automatic');
    }));
    async function receiptAttribution(c:any,d:{companyId:string;customerId?:string;currency:string;receivedOn:string}){
        if(!d.customerId||!await collectionAccountsReady(c))return null;
        const tasks=(await c.query(`select t.id,t.payload_cipher,e.user_id from ab.tasks t join ab.hr_employees e on e.id=t.employee_id
            where t.company_id=$1 and t.source_id=$2 and t.source_type='collection_account'
              and t.state not in ('Closed','Completed')
              and t.created_at < (($3::date+1)::timestamp at time zone 'Asia/Dubai')
            order by t.task_number desc`,[d.companyId,d.customerId,d.receivedOn])).rows;
        const task=tasks.find((row:any)=>cipher.open(row.payload_cipher).currency===d.currency);
        if(!task)return null;
        const attempts=(await c.query(`select id,created_by,created_at,payload_cipher from ab.collection_attempts
            where task_id=$1 and company_id=$2 and outcome='answered'
              and created_at < (($3::date+1)::timestamp at time zone 'Asia/Dubai')
            order by created_at desc,id desc`,[task.id,d.companyId,d.receivedOn])).rows;
        const call=attempts.find((row:any)=>{
            const detail=cipher.open(row.payload_cipher);
            return detail.actionKind==='contact'&&!detail.appointmentMissed;
        });
        return {taskId:task.id,attemptId:call?.id||null,attemptAt:call?.created_at||null,userId:call?.created_by||(d.receivedOn===today()?task.user_id:null),
            basis:call?'latest_answered_call':d.receivedOn===today()&&task.user_id?'responsible_collector':'company_only'};
    }
    async function closeLinkedFollowup(c:any,m:any,d:{taskId?:string;companyId:string;customerId:string;currency:string}){
        if(!d.taskId)return;
        const accounts=await dueCollectionAccounts(c,m,cipher,[d.companyId],today(),d.customerId,[d]);
        if(!accounts.some(account=>account.currency===d.currency))await closeCollectionTask(c,d.taskId);
    }
    async function closeFollowupsForReceipts(c:any,m:any,receipts:any[]){
        const linked=new Map<string,{taskId:string;companyId:string;customerId:string;currency:string}>();
        for(const receipt of receipts){
            const link=cipher.open(receipt.payload_cipher).collectionAttribution;
            if(link?.taskId)linked.set(link.taskId,{taskId:link.taskId,companyId:receipt.company_id,
                customerId:receipt.customer_id,currency:receipt.currency});
        }
        for(const target of linked.values())await closeLinkedFollowup(c,m,target);
    }
    app.post('/api/ledger/collections/invoices',route(async(c:any,m:any,s:any,req:any)=>{
        const d=z.object({taskId:id.optional(),companyId:id,customerId:id,currency,receivedOn:day,actualCashReceived:z.literal(true),siteId:id.optional(),invoices:z.array(z.object({invoiceId:id,amount:positive}).strict()).min(1).max(100)}).strict().parse(req.body);
        need(m,'collect',d.companyId);requireOk(d.receivedOn<=today(),422,'invalidDate');
        if(d.taskId){
            const {task,assigned}=await collectionTaskGrant(c,m,d.taskId);
            requireOk((assigned||canTrackCollections(m,d.companyId))&&task.source_type==='collection_account'&&
                task.company_id===d.companyId&&task.source_id===d.customerId&&cipher.open(task.payload_cipher).currency===d.currency&&
                !['Closed','Completed'].includes(task.state));
            const rows=await invoices(c,{companyId:d.companyId,customerId:d.customerId,currency:d.currency,invoiceIds:d.invoices.map(row=>row.invoiceId)});
            requireOk(rows.length===d.invoices.length&&rows.every((row:any)=>row.dueOn<=today()),422,'invalidCollectionTaskInvoices');
        }else{
            requireOk(d.currency==='AED',422,'invalidCurrency');
            await customer(c,m,d.customerId,d.companyId);
        }
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':customer-collection:'+d.customerId]);
        // Invoices are immutable: serialize allocation without requesting UPDATE privileges.
        for(const invoiceId of d.invoices.map(x=>x.invoiceId).sort())await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':invoice-allocation:'+invoiceId]);
        const amount=L.money(d.invoices.reduce((n,x)=>n+L.units(x.amount),0n));
        return collect(c,m,s,{siteId:d.siteId,companyId:d.companyId,customerId:d.customerId,currency:d.currency,receivedOn:d.receivedOn,method:'cash',mode:'manual',amount,items:[],reason:'Explicit invoice collection; actual cash confirmed'},false,d.invoices,false,false,!!d.taskId);
    }));
    const collectionRegister = z.enum(['collect','deposits']);
    const registerCompanies = (m:any) => m.state.companies.filter((co:any)=>financeRight(m,'ledger_view',co.id));
    app.get('/api/ledger/collection-register/preferences',route(async(c:any,m:any,s:any,req:any)=>{
        const {screen}=z.object({screen:collectionRegister}).strict().parse(req.query);
        const companies=registerCompanies(m);
        const value=(await c.query('select value from ab.settings where key=$1',[screen+'-companies:'+s.user_id])).rows[0]?.value;
        return {companyIds:(value?.companyIds||[]).filter((key:string)=>companies.some((co:any)=>co.id===key)),
            companies:companies.map((co:any)=>({id:co.id,nameAr:co.arabicName,nameEn:co.englishName}))};
    }));
    app.post('/api/ledger/collection-register/preferences',route(async(c:any,m:any,s:any,req:any)=>{
        const {screen,companyIds}=z.object({screen:collectionRegister,companyIds:z.array(id).max(100)}).strict().parse(req.body);
        const companies=registerCompanies(m);
        requireOk(companies.length&&companyIds.every(key=>companies.some((co:any)=>co.id===key)),403,'denied');
        await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
            [s.tenant_id,screen+'-companies:'+s.user_id,{companyIds:[...new Set(companyIds)]}]);
        return {saved:true};
    }));
    app.get('/api/ledger/collection-register',route(async(c:any,m:any,s:any,req:any)=>{
        const {screen,companies}=z.object({screen:collectionRegister,companies:z.string().max(4000).optional()}).strict().parse(req.query);
        const allowed=registerCompanies(m), scope=companies?companies.split(',').map(key=>id.parse(key)):allowed.map((co:any)=>co.id);
        requireOk(scope.length&&scope.every((key:string)=>allowed.some((co:any)=>co.id===key)),403,'denied');
        if(screen==='deposits'){
            const unrestricted=scope.filter((key:string)=>financeRight(m,'ledger_audit',key)||financeRight(m,'ledger_deposit_verify',key));
            const rows=(await c.query(`select id,company_id,payload_cipher,amount::text,currency,status,created_at
                from ab.finance_deposits where company_id=any($1::uuid[])
                and (holder_id=$2 or company_id=any($3::uuid[])) order by created_at desc limit 20001`,
                [scope,m.actor.id,unrestricted])).rows;
            requireOk(rows.length<=20000,422,'registerTooLarge');
            return {rows:rows.map(({payload_cipher,...row}:any)=>({...row,reference:cipher.open(payload_cipher).reference||'',slipStatus:slipStatus(cipher.open(payload_cipher).receiptReview)}))};
        }
        const data=await receivables(c,m,cipher,{companies:scope.join(','),level:'invoice'});
        const receipts=(await c.query(`select id,company_id,customer_id,vehicle_id,batch_id,(select name_ar from ab.finance_items where id=item_id) "nameAr",(select name_en from ab.finance_items where id=item_id) "nameEn",payload_cipher,receipt_number::text number,amount::text,currency,kind,payment_state state
            from ab.finance_receipts where company_id=any($1::uuid[]) and customer_id in
                (select id from ab.customers where company_id=any($2::uuid[]))
            order by received_on desc,receipt_number desc limit 20001`,[scope,m.state.companies.filter((co:any)=>customerCan(m,'view',co.id)).map((co:any)=>co.id)])).rows;
        requireOk(receipts.length<=20000,422,'registerTooLarge');
        const parties=new Map(data.rows.map((row:any)=>[row.customerId,row]));
        const clients=(await c.query('select id,file_number,payload_cipher from ab.customers where id=any($1::uuid[])',
            [receipts.map((row:any)=>row.customer_id).filter((customerId:string)=>!parties.has(customerId))])).rows;
        for(const row of clients)parties.set(row.id,{customerNumber:String(row.file_number),customerName:cipher.open(row.payload_cipher).fullName});
        const linked=(await c.query(`select a.receipt_id,a.invoice_id from ab.vehicle_allocations a
            where a.receipt_id=any($1::uuid[]) and not exists(select 1 from ab.finance_allocation_reversals r where r.allocation_id=a.id)`,
            [receipts.map((row:any)=>row.id)])).rows;
        const invoiceById=new Map<string,any>(data.rows.map((row:any)=>[row.id,row]));
        const receiptInvoices=new Map<string,string[]>();
        for(const row of linked){
            const list=receiptInvoices.get(row.receipt_id)||[];
            list.push(row.invoice_id);receiptInvoices.set(row.receipt_id,list);
        }
        const vehicleById=new Map<string,any>(data.rows.filter((row:any)=>row.vehicleId).map((row:any)=>[row.vehicleId,row]));
        const missingVehicles=[...new Set(receipts.map((row:any)=>row.vehicle_id).filter((key:any)=>key&&!vehicleById.has(key)))];
        if(missingVehicles.length){
            const vehicles=(await c.query('select id,company_id,file_number,payload_cipher from ab.vehicles where id=any($1::uuid[]) and company_id=any($2::uuid[])',
                [missingVehicles,scope])).rows;
            for(const row of vehicles)if(vehicleRight(m,'view',row.company_id))vehicleById.set(row.id,{
                vehicleNumber:String(row.file_number),plate:cipher.open(row.payload_cipher).plate||''
            });
        }
        const registerReceipts=receipts.map(({payload_cipher,customer_id,vehicle_id,...row}:any)=>{
            const details=payload_cipher?cipher.open(payload_cipher):{};
            const invoiceIds=receiptInvoices.get(row.id)||(row.state==='Pending'?(details.invoiceAllocations||[]).map((x:any)=>x.invoiceId):[]);
            const vehicles=[...new Set<string|null>([...(vehicle_id?[vehicle_id]:[]),...invoiceIds.map((key:string)=>invoiceById.get(key)?.vehicleId||null)])];
            const plates=vehicles.filter(Boolean).map(key=>{const vehicle=vehicleById.get(key!);return vehicle?[vehicle.vehicleNumber,vehicle.plate].filter(Boolean).join(' / '):'';}).filter(Boolean);
            const party=parties.get(customer_id) as any;
            return {...row,canPrint:financeRight(m,'ledger_print',row.company_id),canDownload:financeRight(m,'ledger_export',row.company_id),customerNumber:party?.customerNumber||'',customerName:party?.customerName||'',plates,
                hasVehicle:vehicles.some(Boolean),multipleVehicles:vehicles.filter(Boolean).length>1};
        });
        const deferredCompanies=[];
        for(const key of data.collectCompanies)if(await financialApproval(c,cipher,m,key,'deposit-allocation'))deferredCompanies.push(key);
        const locations=await siteContext(c,cipher,m,s);
        const collectionSites=Object.fromEntries(data.collectCompanies.map((id:string)=>[id,locations.options(id)]));
        const refundItems:Record<string,any[]>={};
        const priorities:Record<string,any>={};
        for(const co of data.collectCompanies){
            const policy=await financialApproval(c,cipher,m,co,'priority')?await priorityPolicy(c,cipher,co,m):null;
            if(financeRight(m,'ledger_invoice_create',co)){
                const rows=(await c.query('select id,name_ar,name_en,payload_cipher,category from ab.finance_items where active')).rows;
                refundItems[co]=[];
                for(const row of rows){
                    const definition=cipher.open(row.payload_cipher);
                    if(!(definition.refundable??row.category==='work_amount')||definition.permission&&!financeRight(m,definition.permission,co))continue;
                    const local=companyItemData(definition,await approvedItemMapping(c,cipher,row.id,co));
                    if(local&&local.payment&&local.receipt&&local.invoice&&local.revenueId===local.payableId&&local.expenseId===local.payableId&&validItemAccounts(local,await itemAccountCharts(c,co)))
                        refundItems[co].push({id:row.id,nameAr:row.name_ar,nameEn:row.name_en});
                }
            }
            if(policy?.enabled)priorities[co]={itemIds:policy.itemIds,revision:policy.revision};
        }
        return {refundItems,priorities,collectionSites,rows:data.rows,asOf:data.asOf,collectCompanies:data.collectCompanies,deferredCompanies,banks:data.banks,receipts:registerReceipts};
    }));
    const exactCollection=z.object({
        refundInvoice:z.object({itemId:id,amount:positive,vehicleId:id.nullable()}).strict().optional(),
        vehicleAmounts:z.array(z.object({vehicleId:id.nullable(),amount:positive}).strict()).min(1).max(100).optional(),
        priorityRevision:z.number().int().optional(),
        advance:z.object({itemId:id,vehicleId:id.nullable(),amount:positive}).strict().optional(),
        siteId:id.optional(),companyId:id,customerId:id,vehicleId:opt,currency,receivedOn:day,
        method:z.enum(['cash','cheque','transfer']),actualCashReceived:z.literal(true).optional(),amount:positive,overridePriority:z.boolean().default(false),
        reason:z.string().max(2000).default(''),operationId:id.optional(),
        cheque:z.object({number:text,bankAccountId:id,beneficiary:text,issuedOn:day,dueOn:day}).strict().optional(),
        allocations:z.array(z.object({invoiceId:id,amount:positive}).strict()).min(1).max(100).optional(),
        groups:z.array(z.object({itemId:id,vehicleId:id.nullable(),amount:positive}).strict()).min(1).max(100).optional()
    }).strict().refine(d=>[d.groups,d.allocations,d.vehicleAmounts].filter(Boolean).length===1);
    app.post('/api/ledger/collections/register',route(async(c:any,m:any,s:any,req:any)=>{
        const {allocations:explicit,groups,vehicleAmounts,...d}=exactCollection.parse(req.body);
        need(m,'collect',d.companyId);
        need(m,'view',d.companyId);
        await customer(c,m,d.customerId,d.companyId,d.vehicleId||undefined);
        requireOk(d.receivedOn<=today(),422,'invalidDate');
        const deferred=d.method==='cash'&&await financialApproval(c,cipher,m,d.companyId,'deposit-allocation');
        if(deferred)requireOk(d.currency==='AED'&&d.actualCashReceived,422,'actualCashRequired');
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':customer-collection:'+d.customerId]);
        const due=(await invoices(c,d)).filter((row:any)=>row.customer_id===d.customerId&&L.units(row.outstanding)>0n);
        // Serialize the revision check and posting with the owner's policy write.
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':priority:'+d.companyId]);
        const policy=await financialApproval(c,cipher,m,d.companyId,'priority')?await priorityPolicy(c,cipher,d.companyId,m):null;
        requireOk(!policy?.enabled||!!vehicleAmounts,409,'allocationPolicyReview');
        requireOk(!vehicleAmounts||policy?.enabled&&policy.revision===d.priorityRevision,409,'allocationChanged');
        const ordered=orderDues(due,policy?.enabled?policy:{enabled:true,itemIds:[]});
        const eligible=(row:any)=>(!deferred||row.dueOn<=d.receivedOn)&&!row.contract_id&&L.units(row.written_off)===0n;
        const allocations=explicit||[];
        if(vehicleAmounts){
            requireOk(new Set(vehicleAmounts.map(x=>x.vehicleId)).size===vehicleAmounts.length,422,'duplicate');
            for(const scope of vehicleAmounts){
                let remaining=L.units(scope.amount);
                for(const row of ordered){
                    if(!remaining)break;
                    if((row.vehicle_id||null)!==scope.vehicleId||!eligible(row)||row.dueOn>d.receivedOn||!policy.itemIds.includes(row.item_id))continue;
                    const balance=L.units(row.outstanding),take=balance<remaining?balance:remaining;
                    allocations.push({invoiceId:row.id,amount:L.money(take)});
                    remaining-=take;
                }
                requireOk(!remaining,409,'allocationChanged');
            }
        }
        if(groups){
            requireOk(new Set(groups.map(group=>group.itemId+':'+group.vehicleId)).size===groups.length,422,'invalidReference');
            for(const group of groups){
                let remaining=L.units(group.amount);
                for(const row of ordered){
                    if(!remaining)break;
                    if(row.item_id!==group.itemId||(row.vehicle_id||null)!==group.vehicleId||!eligible(row))continue;
                    const balance=L.units(row.outstanding),take=balance<remaining?balance:remaining;
                    allocations.push({invoiceId:row.id,amount:L.money(take)});
                    remaining-=take;
                }
                requireOk(remaining===0n,409,'allocationChanged');
            }
        }
        if(d.advance){
            const extra=d.advance;
            requireOk(groups?.some(x=>x.itemId===extra.itemId&&x.vehicleId===extra.vehicleId),422,'invalidReference');
            const scoped=due.filter((r:any)=>r.item_id===extra.itemId&&(r.vehicle_id||null)===extra.vehicleId);
            requireOk(scoped.length&&scoped.every((r:any)=>allocations.some(a=>a.invoiceId===r.id&&L.units(a.amount)===L.units(r.outstanding))),409,'allocationChanged');
        }
        if(d.refundInvoice){
            need(m,'invoice_create',d.companyId);
            requireOk(!policy?.enabled,409,'allocationPolicyReview');
            const extra=d.refundInvoice;
            const it=await item(c,cipher,m,extra.itemId,d.companyId);
            requireOk(await refundable(c,it,d.companyId,d.currency),422,'refundLiabilityRequired');
            const bill=await invoice(c,cipher,m,s,{...extra,companyId:d.companyId,customerId:d.customerId,
                currency:d.currency,issuedOn:d.receivedOn,dueOn:d.receivedOn,sourceKey:'refund-invoice:'+req.headers['idempotency-key']});
            const [created]=await invoices(c,{companyId:d.companyId,invoiceIds:[bill.id]});
            due.push(created);
            allocations.push({invoiceId:bill.id,amount:extra.amount});
        }
        const chosen=new Map(allocations.map(row=>[row.invoiceId,L.units(row.amount)]));
        requireOk(chosen.size===allocations.length&&allocations.reduce((sum,row)=>sum+L.units(row.amount),L.units(d.advance?.amount||'0'))===L.units(d.amount),422,'amountMismatch');
        for(const allocation of allocations){
            const row=due.find((bill:any)=>bill.id===allocation.invoiceId);
            requireOk(row&&(!deferred||row.dueOn<=d.receivedOn)&&!row.contract_id&&L.units(row.written_off)===0n&&L.units(allocation.amount)<=L.units(row.outstanding),409,'allocationChanged');
        }
        try{return await collect(c,m,s,{...d,mode:'manual',items:[]},false,allocations,deferred,true,false,!!vehicleAmounts);}
        catch(error){
            if(error instanceof ApiError&&error.message==='itemAccountingMappingPending')
                Object.assign(error,{fieldErrors:{currency:d.currency,itemId:(error as any).itemId||due.find((row:any)=>chosen.has(row.id))?.item_id}});
            throw error;
        }
    }));
    app.post('/api/ledger/collections', route(async (c: any, m: any, s: any, req: any) => collect(c, m, s, collection.parse(req.body))));
    app.post('/api/ledger/cheques/:id/resolve', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ outcome: z.enum(['Collected', 'Returned']), effectiveOn: day, bankConfirmation: text, reason: text }).strict().parse(req.body), ch = (await c.query('select * from ab.finance_cheques where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(ch && ch.direction === 'incoming', 422, 'invalidReference');
        need(m, 'cheques', ch.company_id);
        need(m, 'settle', ch.company_id);
        const batch = (await c.query('select * from ab.finance_receipt_batches where cheque_id=$1', [ch.id])).rows[0];
        requireOk(batch, 422, 'legacyChequeUseExistingWorkflow');
        const rows = (await c.query('select * from ab.finance_receipts where batch_id=$1', [batch.id])).rows;
        requireOk(ch.status !== 'Returned' && ch.status !== 'Cancelled' && (d.outcome === 'Returned' || ch.status !== 'Collected'), 409, 'invalidTransition');
        if(d.outcome==='Returned'){
            await allowIncomingReturn(c,batch.id);
            const used=await c.query(`select 1 from ab.finance_receipts r join ab.finance_receipts y
              on y.company_id=r.company_id and y.customer_id=r.customer_id and y.reference like 'WA-'||r.id::text||':%'
              where r.batch_id=$1 and y.kind='credit' and y.payment_state='Cleared'`,[batch.id]);
            requireOk(!used.rowCount,409,'workReversalRequired');
        }
        if (d.outcome === 'Collected') {
            for (const r of rows) {
                await fact(c, cipher, s, ch.company_id, r.created_by, 'collection_confirmed', 'receipt-cleared:' + r.id, r.amount, { method: 'cheque', confirmedOn: d.effectiveOn });
                await c.query("update ab.finance_receipts set payment_state='Cleared'where id=$1", [r.id]);
                await postReceipt(c, cipher, m, s, { ...r, payment_state: 'Cleared' }, 'cheque', d.effectiveOn);
            }
            const cfg = await config(c, cipher, ch.company_id), operationId = await bankPosting(c, cipher, m, s, { companyId: ch.company_id, bankAccountId: ch.bank_account_id, kind: 'receipt', amount: ch.amount, currency: ch.currency, effectiveOn: d.effectiveOn, counterpartId: collectionAccount(cfg,ch.company_id,'chequeTransitAccountId'), chequeId: ch.id, reference: 'clear:' + ch.id, reason: d.reason, integrationRefs: { ...(batch.contracting_company_id?{contractingReference:batch.contracting_company_id}:{clientReference:batch.customer_id}), vehicleReference: batch.vehicle_id || '', receiptBatch: batch.id } });
            await c.query('update ab.finance_receipts set deposit_operation_id=$1 where batch_id=$2', [operationId, batch.id]);
            await closeFollowupsForReceipts(c,m,rows);
        }
        else {
            for (const r of rows) {
                if (r.payment_state === 'Cleared') {
                    await fact(c, cipher, s, ch.company_id, r.created_by, 'collection_reversed', 'receipt-returned:' + r.id, L.money(-L.units(r.amount)), { method: 'cheque', returnedOn: d.effectiveOn });
                    const applications = (await c.query("select cr.* from ab.finance_credit_applications x join ab.finance_receipts cr on cr.id=x.application_receipt_id where x.source_receipt_id=$1 and cr.payment_state='Cleared'", [r.id])).rows;
                    for (const app of applications) {
                        const j = (await c.query('select id from ab.finance_journals where source_key=$1', ['credit-application:' + app.id])).rows[0];
                        await reverse(c, cipher, s, j.id, d.effectiveOn, d.reason);
                        for (const a of (await c.query('select id from ab.vehicle_allocations where receipt_id=$1', [app.id])).rows)
                            await c.query('insert into ab.finance_allocation_reversals(id,tenant_id,company_id,allocation_id,reason,created_by)values($1,$2,$3,$4,$5,$6)', [randomUUID(), s.tenant_id, ch.company_id, a.id, d.reason, s.user_id]);
                        await c.query("update ab.finance_receipts set payment_state='Returned'where id=$1", [app.id]);
                    }
                    const j = (await c.query('select id from ab.finance_journals where source_key=$1', ['receipt:' + r.id])).rows[0];
                    await reverse(c, cipher, s, j.id, d.effectiveOn, d.reason);
                    const allocations = (await c.query('select id from ab.vehicle_allocations where receipt_id=$1', [r.id])).rows;
                    for (const a of allocations)
                        await c.query('insert into ab.finance_allocation_reversals(id,tenant_id,company_id,allocation_id,reason,created_by)values($1,$2,$3,$4,$5,$6)', [randomUUID(), s.tenant_id, ch.company_id, a.id, d.reason, s.user_id]);
                }
                await c.query("update ab.finance_receipts set payment_state='Returned'where id=$1", [r.id]);
            }
            if (ch.status === 'Collected') {
                const cfg = await config(c, cipher, ch.company_id);
                await bankPosting(c, cipher, m, s, { companyId: ch.company_id, bankAccountId: ch.bank_account_id, kind: 'payment', amount: ch.amount, currency: ch.currency, effectiveOn: d.effectiveOn, counterpartId: collectionAccount(cfg,ch.company_id,'chequeTransitAccountId'), reference: 'return:' + ch.id, reason: d.reason, integrationRefs: { receiptBatch: batch.id, sourceChequeId: ch.id } });
            }
            await notify(c, s, ch.company_id, ch.id, 'ledger:cheque_returned', 'return:' + ch.id);
        }
        for (const receipt of rows) {
            const held = (await c.query('select holder_id,sum(amount)::text amount from ab.finance_custody_moves where receipt_id=$1 group by holder_id having sum(amount)>0', [receipt.id])).rows;
            for (const h of held)
                await move(c, s, ch.company_id, receipt.id, h.holder_id, ch.currency, -L.units(h.amount), 'cheque-exit:' + ch.id + ':' + receipt.id + ':' + h.holder_id, d.effectiveOn);
        }
        await c.query('update ab.finance_cheques set status=$2,revision=revision+1 where id=$1', [ch.id, d.outcome]);
        await event(c, cipher, s, ch.company_id, ch.id, 'cheque_' + d.outcome, { status: ch.status }, d);
        return { id: ch.id, state: d.outcome };
    }));
    app.get('/api/ledger/custody/deposit-handover',route(async(c:any,m:any,s:any)=>{
        const outgoing=(await c.query(`select distinct on (company_id) company_id,receiver_id from ab.finance_custody_routes
            where tenant_id=$1 and sender_id=$2 and effective_on<=$3 and (until_on is null or until_on>=$3)
            order by company_id,effective_on desc,created_at desc`,[s.tenant_id,s.user_id,today()])).rows;
        const incoming=(await c.query(`select id,company_id,currency,amount::text from ab.finance_custody_transfers
            where tenant_id=$1 and receiver_id=$2 and kind='cash' and status='Pending'
            order by created_at,id limit 101`,[s.tenant_id,s.user_id])).rows;
        requireOk(incoming.length<=100,422,'registerTooLarge');
        const ready=[];
        const locations=await siteContext(c,cipher,m,s);
        for(const company of m.state.companies){
            if(!financeRight(m,'ledger_hand_over',company.id))continue;
            const held=await siteBalances(c,cipher,company.id,s.user_id);
            if(!held.length)continue;
            const sites=locations.options(company.id,held.map((r:any)=>r.siteId));
            const legacy=outgoing.find((r:any)=>r.company_id===company.id);
            if(!sites.length&&!legacy)continue;
            const row={company_id:company.id};
            if(!sites.length&&!await financialApproval(c,cipher,m,row.company_id,'deposit-allocation'))continue;
            for(const site of [...sites,null]){
                const receiver=site?site.receiverId:legacy?.receiver_id;
                if(!receiver||receiver===s.user_id||!custodyReceiver(m,company.id,receiver))continue;
                const receipts=held.filter((r:any)=>r.currency==='AED'&&r.siteId===(site?.id||null));
                if(receipts.length)ready.push({...row,receiver_id:receiver,siteId:site?.id,siteName:site?.name,
                    amount:L.money(receipts.reduce((sum:bigint,r:any)=>sum+L.units(r.amount),0n))});
            }
        }
        return {outgoing:ready,incoming:incoming.filter((row:any)=>financeRight(m,'ledger_receive',row.company_id))};
    }));
    app.post('/api/ledger/custody/sites',route(async(c:any,m:any,s:any,req:any)=>assignSite(c,cipher,m,s,req.body)));
    app.get('/api/ledger/custody/sites',route(async(c:any,m:any,s:any,req:any)=>{
        const {companyId}=z.object({companyId:id}).parse(req.query);
        need(m,'collect',companyId);
        return (await siteContext(c,cipher,m,s)).options(companyId);
    }));
    app.post('/api/ledger/custody/routes', route(async (c: any, m: any, s: any, req: any) => {
        const d=z.object({companyId:id,senderId:id,receiverId:id,effectiveOn:day,untilOn:day.nullish(),
            substituteId:id.optional(),substituteUntil:day.optional()}).strict().parse(req.body);
        need(m,'configure',d.companyId);
        requireOk(d.senderId!==d.receiverId&&m.state.users.some((u:any)=>u.id===d.senderId&&u.status==='Active'),422,'invalidReference');
        requireOk(custodyReceiver(m,d.companyId,d.receiverId),403,'custodyReceiverIneligible');
        requireOk(!d.untilOn||d.untilOn>=d.effectiveOn,422,'invalidDate');
        requireOk(Boolean(d.substituteId)===Boolean(d.substituteUntil)&&
            (!d.substituteId||(d.substituteId!==d.senderId&&d.substituteId!==d.receiverId&&d.substituteUntil!>=d.effectiveOn&&
            (!d.untilOn||d.substituteUntil!<d.untilOn))),422,'invalidDate');
        if(d.substituteId)requireOk(custodyReceiver(m,d.companyId,d.substituteId),403,'custodyReceiverIneligible');
        const key=randomUUID();
        async function insert(routeId:string,receiverId:string,untilOn?:string|null){
            await c.query('insert into ab.finance_custody_routes(id,tenant_id,company_id,sender_id,receiver_id,effective_on,until_on,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)',
                [routeId,s.tenant_id,d.companyId,d.senderId,receiverId,d.effectiveOn,untilOn||null,s.user_id]);
        }
        await insert(key,d.receiverId,d.untilOn);
        if(d.substituteId)await insert(randomUUID(),d.substituteId,d.substituteUntil);
        await event(c,cipher,s,d.companyId,key,'custody_route_created',null,d);
        return {id:key};
    }));
    async function handoverLinks(c:any,ids:string[]){
        const rows=(await c.query(`select h.id request_id,h.company_id,h.sender_id,h.receiver_id,h.currency,h.kind,
            mv.effective_on,r.receipt_number,r.payment_state,r.payload_cipher,(-mv.amount)::text amount,
            array(select distinct v.invoice_number from ab.vehicle_allocations a
                join ab.vehicle_invoices v on v.id=a.invoice_id where a.receipt_id=r.id) invoices
            from ab.finance_custody_transfers h
            join ab.finance_custody_moves mv on mv.company_id=h.company_id and mv.holder_id=h.sender_id
                and starts_with(mv.source_key,'handover:'||h.id::text||':out:')
            join ab.finance_receipts r on r.id=mv.receipt_id
            where h.id=any($1::uuid[])
            order by mv.effective_on,h.id,r.receipt_number`,[ids])).rows;
        const pending=new Map<any,string[]>();
        for(const row of rows){
            if(row.invoices.length||row.payment_state!=='Pending'||!row.payload_cipher)continue;
            const details=cipher.open(row.payload_cipher);
            pending.set(row,(details.invoiceAllocations||[]).map((entry:any)=>entry.invoiceId));
        }
        const invoiceIds=[...new Set([...pending.values()].flat())];
        const invoiceRows=invoiceIds.length?(await c.query(
            'select id,company_id,invoice_number from ab.vehicle_invoices where id=any($1::uuid[])',[invoiceIds])).rows:[];
        const invoiceNumbers=new Map(invoiceRows.map((row:any)=>[row.company_id+':'+row.id,row.invoice_number]));
        return rows.map((row:any)=>{
            const {payload_cipher,payment_state,...result}=row;
            const planned=pending.get(row);
            if(planned)result.invoices=[...new Set(planned.map(id=>invoiceNumbers.get(row.company_id+':'+id)).filter(Boolean))];
            return result;
        });
    }
    const handoverResult=(row:any)=>({id:row.id,number:row.id,status:row.status,receiverId:row.receiver_id,
        senderId:row.sender_id,amount:row.amount,currency:row.currency,kind:row.kind,actual:row.actual,...handoverTimes(row)});
    app.get('/api/ledger/custody/handovers/:id',route(async(c:any,m:any,s:any,req:any)=>{
        const h=(await c.query('select * from ab.finance_custody_transfers where id=$1',[id.parse(req.params.id)])).rows[0];
        requireOk(h,404,'invalidReference');
        const has=ledgerRights(m,h.company_id);
        requireOk(L.canOpen('custody',has));
        requireOk(h.sender_id===s.user_id||h.receiver_id===s.user_id||financeRight(m,'ledger_audit',h.company_id),403,'denied');
        requireOk(!(await hiddenFinancialSources(c,m,[h.company_id],cipher)).has(h.id),403,'denied');
        const links=await handoverLinks(c,[h.id]);
        return {...handoverResult(h),links:has('view')?links:links.map((row:any)=>({...row,invoices:[]}))};
    }));
    app.post('/api/ledger/custody/handovers',route(async(c:any,m:any,s:any,req:any)=>{
        const d=z.object({companyId:id,receiverId:id.optional(),siteId:id.optional(),currency,amount:positive,requestId:id.optional(),
            receipts:z.array(z.object({receiptId:id,amount:positive}).strict()).min(1).max(100).optional(),
            kind:z.enum(['cash','cheque']).default('cash')}).strict().parse(req.body);
        need(m,'hand_over',d.companyId);
        if(d.requestId){
            const existing=(await c.query('select * from ab.finance_custody_transfers where id=$1',[d.requestId])).rows[0];
            if(existing){
                requireOk(existing.company_id===d.companyId&&existing.sender_id===s.user_id&&existing.currency===d.currency&&
                    existing.kind===d.kind&&(!d.siteId||cipher.open(existing.payload_cipher).siteId===d.siteId)&&L.units(existing.amount)===L.units(d.amount)&&
                    (!d.receiverId||d.receiverId===existing.receiver_id)&&!d.receipts,409,'duplicate');
                return handoverResult(existing);
            }
        }
        requireOk(d.receiverId!==s.user_id,422,'invalidReference');
        const cash=d.kind==='cash'?(await siteBalances(c,cipher,d.companyId,s.user_id)).filter((r:any)=>r.currency===d.currency):[];
        const heldIds=[...new Set<string>(cash.map((r:any)=>r.siteId))];
        if(!d.siteId&&heldIds.length===1&&heldIds[0])d.siteId=heldIds[0];
        const site=d.siteId&&(await siteContext(c,cipher,m,s)).options(d.companyId,heldIds).find(a=>a.id===d.siteId);
        requireOk(!d.siteId||(d.kind==='cash'&&site&&site.receiverId),403,'siteReceiverDenied');
        const route=site?{receiver_id:site.receiverId}:activeCustodyRoute(await custodyRouteRows(c,d.companyId,s.user_id),today());
        requireOk(route&&(!d.receiverId||d.receiverId===route.receiver_id),403,'custodyRouteRequired');
        const receiverId=route.receiver_id;
        requireOk(receiverId!==s.user_id,422,'invalidReference');
        requireOk(custodyReceiver(m,d.companyId,receiverId),403,'custodyReceiverIneligible');
        const pending=(await c.query("select id from ab.finance_custody_transfers where company_id=$1 and sender_id=$2 and currency=$3 and status='Pending'",[d.companyId,s.user_id,d.currency])).rows[0];
        if(pending)throw Object.assign(new ApiError(409,'handoverPending'),{fieldErrors:{requestId:pending.id}});
        requireOk(!(await c.query("select 1 from ab.finance_deposits where company_id=$1 and holder_id=$2 and currency=$3 and status='Review'",[d.companyId,s.user_id,d.currency])).rowCount,409,'depositPending');
        const held=d.kind==='cash'?cash.filter((r:any)=>r.siteId===(d.siteId||null)):
            await custody(c,d.companyId,s.user_id,d.currency,undefined,d.kind);
        const available=held.reduce((n:bigint,r:any)=>n+L.units(r.amount),0n);
        requireOk(available>=L.units(d.amount),409,'insufficientCustody');
        requireOk(d.kind!=='cheque'||available===L.units(d.amount),422,'wholeChequeCustodyRequired');
        if(d.receipts){
            requireOk(new Set(d.receipts.map(x=>x.receiptId)).size===d.receipts.length&&
                d.receipts.reduce((n,x)=>n+L.units(x.amount),0n)===L.units(d.amount)&&
                d.receipts.every(x=>held.some((r:any)=>r.id===x.receiptId&&L.units(r.amount)>=L.units(x.amount))),422,'invalidReference');
        }
        const key=d.requestId||randomUUID(),payload={...d,receiverId,
            receipts:d.receipts||(d.kind==='cash'?selectCash(held,d.amount):undefined)};
        const saved=(await c.query(`insert into ab.finance_custody_transfers
            (id,tenant_id,company_id,sender_id,receiver_id,currency,amount,payload_cipher,created_by,kind)
            values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
            [key,s.tenant_id,d.companyId,s.user_id,receiverId,d.currency,d.amount,cipher.seal(payload),s.user_id,d.kind])).rows[0];
        await event(c,cipher,s,d.companyId,key,'custody_handover_requested',null,payload);
        return handoverResult(saved);
    }));
    app.post('/api/ledger/custody/handovers/:id/receive', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ actual: money, reason: text }).strict().parse(req.body), h = (await c.query('select * from ab.finance_custody_transfers where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(h, 404, 'notFound');
        need(m, 'receive', h.company_id);
        requireOk(h.receiver_id === s.user_id, 403, 'receiverOnly');
        requireOk(h.status === 'Pending' && L.units(d.actual) <= L.units(h.amount), 409, 'invalidTransition');
        requireOk(h.kind !== 'cheque' || L.units(d.actual) === L.units(h.amount), 422, 'wholeChequeCustodyRequired');
        const frozen=cipher.open(h.payload_cipher);
        if(frozen.siteId&&L.units(d.actual))requireOk(siteEligible(m,h.company_id,h.receiver_id),403,'siteReceiverDenied');
        const selection=frozen.receipts;
        if (L.units(d.actual)&&selection){let remaining=L.units(d.actual);const held=await custody(c,h.company_id,h.sender_id,h.currency,undefined,h.kind);for(const a of selection){if(!remaining)break;const take=L.units(a.amount)<remaining?L.units(a.amount):remaining;requireOk(held.some((r:any)=>r.id===a.receiptId&&L.units(r.amount)>=take),409,'insufficientCustody');await move(c,s,h.company_id,a.receiptId,h.sender_id,h.currency,-take,'handover:'+h.id+':out:'+a.receiptId);await move(c,s,h.company_id,a.receiptId,s.user_id,h.currency,take,'handover:'+h.id+':in:'+a.receiptId);remaining-=take;}requireOk(remaining===0n,409,'insufficientCustody');}
        else if(L.units(d.actual))await moveAmount(c, s, h.company_id, h.sender_id, h.currency, L.units(d.actual), 'handover:' + h.id, s.user_id, today(), h.kind);
        await c.query("update ab.finance_custody_transfers set status='Accepted',actual=$2,received_at=now()where id=$1", [h.id, d.actual]);
        const difference = L.units(h.amount) - L.units(d.actual);
        if (difference) {
            await fact(c, cipher, s, h.company_id, h.sender_id, 'short_collection_reported', 'short:' + h.id, L.money(difference), { verifiedLiability: false, reason: d.reason });
            await notify(c, s, h.company_id, h.id, 'ledger:short_collection', 'short:' + h.id);
        }
        await fact(c, cipher, s, h.company_id, h.sender_id, 'handover_confirmed', 'handover:' + h.id, d.actual, { requested: h.amount, createdAt: h.created_at, confirmedAt: new Date().toISOString() });
        await event(c, cipher, s, h.company_id, h.id, 'custody_received', { requested: h.amount }, d);
        if(h.kind==='cash')await syncDeposits(c,cipher,m,s,h.company_id);
        return { id: h.id, transferred: d.actual, remaining: L.money(difference), salaryDeduction: false };
    }));
    async function narrowDepositAccess(c:any,m:any,co:string,currency:string,bankId:string,documentId:string,holder:string,preview=false){
        if(m.bank.list().some((bank:any)=>bank.id===bankId)&&
            (m.company.canFiles(co)||m.bank.can('view_documents',co)))return null;
        if(holder===m.actor.id&&financeRight(m,'ledger_deposit',co)&&await canAttachSlip(c,cipher,m,bankId)){
            const own=await c.query(`select 1 from ab.documents doc join ab.document_versions v on doc.id=v.document_id
               where v.id=$1 and v.created_by=$2 and doc.created_by=$2 and doc.bank_account_id=$3 and doc.title='Deposit slip'`,[documentId,holder,bankId]);
            const bank=m.state.bankAccounts.find((b:any)=>b.id===bankId&&b.companyId===co&&b.currency===currency);
            if(own.rowCount&&bank)return {...m,bank:{...m.bank,list:()=>[bank],
                can:(action:string,companyId:string)=>action==='view_documents'&&companyId===co}};
        }
        requireOk(!preview,403,'denied');
        requireOk(await financialApproval(c,cipher,m,co,'deposit-allocation'),403,'denied');
        const bank=m.state.bankAccounts.find((row:any)=>row.id===bankId&&row.companyId===co&&
            row.currency===currency&&row.status==='Active');
        requireOk(bank,422,'inactiveBank');
        const held=await custody(c,co,holder,currency);
        requireOk(held.length>0,409,'insufficientCustody');
        const receipts=(await c.query(`select payload_cipher from ab.finance_receipts
            where id=any($1::uuid[]) and company_id=$2 and kind='cash' and payment_state='Pending'`,
            [held.map((entry:any)=>entry.id),co])).rows;
        requireOk(receipts.length===held.length&&receipts.every((row:any)=>cipher.open(row.payload_cipher).deferUntilDeposit),
            403,'denied');
        const evidence=(await c.query(`select 1 from ab.documents doc join ab.document_versions version
            on version.document_id=doc.id and version.tenant_id=doc.tenant_id
            where doc.bank_account_id=$1 and version.id=$2`,[bankId,documentId])).rows[0];
        requireOk(evidence,422,'receiptAccountMismatch');
        return {...m,bank:{...m.bank,list:()=>[bank],
            can:(action:string,companyId:string)=>action==='view_documents'&&companyId===co}};
    }
    app.get('/api/ledger/deposits/held-summary',route(async(c:any,m:any,s:any)=>{
        const groups=(await c.query(`select company_id,currency,sum(held.amount)::text amount from (
            select company_id,currency,receipt_id,sum(amount) amount from ab.finance_custody_moves
            where tenant_id=$1 and holder_id=$2 group by company_id,currency,receipt_id having sum(amount)>0
          ) held join ab.finance_receipts r using(company_id,currency) where r.id=held.receipt_id and r.kind='cash'
          group by company_id,currency order by company_id,currency`,
          [s.tenant_id,s.user_id])).rows;
        const rows=[];
        for(const row of groups){
            if(!financeRight(m,'ledger_deposit',row.company_id))continue;
            const held=await siteBalances(c,cipher,row.company_id,s.user_id);
            row.amount=L.money(held.filter((r:any)=>r.currency===row.currency&&r.depositable).reduce((n:bigint,r:any)=>n+L.units(r.amount),0n));
            const reserved=(await c.query("select coalesce(sum(amount),0)::text amount from ab.finance_deposits where company_id=$1 and holder_id=$2 and currency=$3 and status='Review'",[row.company_id,s.user_id,row.currency])).rows[0].amount;
            row.amount=L.money(L.units(row.amount)-L.units(reserved));
            if(L.units(row.amount)<=0n)continue;
            const banks=m.state.bankAccounts.filter((bank:any)=>bank.companyId===row.company_id&&
                bank.status==='Active'&&bank.currency===row.currency);
            const mapped=(await config(c,cipher,row.company_id)).depositBankAccountId;
            const accounts=banks.filter((bank:any)=>!mapped||bank.id===mapped)
                .map((bank:any)=>({id:bank.id,name:bank.accountName,lastFour:String(bank.iban||'').slice(-4)}));
            const company=m.state.companies.find((entry:any)=>entry.id===row.company_id);
            rows.push({companyId:row.company_id,nameAr:company?.arabicName,nameEn:company?.englishName,
                currency:row.currency,amount:row.amount,accounts,
                bankAccountId:accounts.length===1?accounts[0].id:null});
        }
        const pending=(await c.query(`select id,company_id,currency,amount::text,payload_cipher from ab.finance_deposits
            where tenant_id=$1 and holder_id=$2 and status='Review' order by created_at,id limit 101`,[s.tenant_id,s.user_id])).rows;
        requireOk(pending.length<=100,422,'registerTooLarge');
        return {rows,pending:m.actor.roleId==='owner'?pending.filter((r:any)=>!cipher.open(r.payload_cipher).siteDeposit)
            .map(({payload_cipher,...rest}:any)=>rest):[]};
    }));
    async function reservedDepositReceipts(c:any,co:string,holder:string,cur:string,asOf:string,except?:string,includeFloating=true){
        const waiting=(await c.query(`select payload_cipher,amount,effective_on::text as day from ab.finance_deposits
            where company_id=$1 and holder_id=$2 and currency=$3 and status='Review'
              and ($4::uuid is null or id<>$4) order by effective_on,created_at,id`,[co,holder,cur,except||null])).rows;
        const fixed=[],floating=[];
        for(const row of waiting){
            const lines=cipher.open(row.payload_cipher).receiptAllocations;
            if(!lines?.length)floating.push(row);
            else for(const line of lines)fixed.push({receipt_id:line.id,day:row.day,amount:line.amount});
        }
        // Treat each pinned reservation as a debit on its own day. A receipt can
        // supply only the minimum balance remaining from that day onward.
        const limits=await c.query(`with events as (
            select receipt_id,effective_on as day,amount from ab.finance_custody_moves
              where company_id=$1 and holder_id=$2 and currency=$3
            union all select receipt_id,day,-amount from jsonb_to_recordset($4::jsonb)
              as pending(receipt_id uuid,day date,amount numeric)
        ), balances as (
            select receipt_id,day,sum(sum(amount)) over(partition by receipt_id order by day) balance
            from events group by receipt_id,day
        ) select receipt_id,greatest(day,r.received_on)::text as available_on,
            min(balance) over(partition by receipt_id order by day rows between current row and unbounded following)::text amount
            from balances join ab.finance_receipts r on r.id=receipt_id and r.company_id=$1
            order by receipt_id,day desc`,[co,holder,cur,JSON.stringify(fixed)]);
        const timeline=new Map<string,{day:string,amount:bigint}[]>();
        for(const row of limits.rows){
            const list=timeline.get(row.receipt_id)||[];
            list.push({day:row.available_on,amount:L.units(row.amount)});
            timeline.set(row.receipt_id,list);
        }
        const held=(await siteBalances(c,cipher,co,holder)).filter((r:any)=>r.currency===cur);
        const used=new Map<string,bigint>();
        function free(r:any,date:string){
            if(!r.depositable)return 0n;
            const limit=timeline.get(r.id)?.find(point=>point.day<=date)?.amount||0n;
            const remaining=limit-(used.get(r.id)||0n);
            return remaining>0n?remaining:0n;
        }
        // Unpinned legacy FIFO must fit in date order after explicit imports.
        if(includeFloating)for(const row of floating){
            let left=L.units(row.amount);
            for(const r of held){
                const available=free(r,row.day),take=available<left?available:left;
                used.set(r.id,(used.get(r.id)||0n)+take);
                left-=take;
                if(!left)break;
            }
            requireOk(!left,409,'insufficientReceiptCustody');
        }
        return new Map<string,bigint>(held.map((r:any)=>[r.id,L.units(r.amount)-free(r,asOf)]));
    }
    async function depositReceiptAllocations(c:any,s:any,d:{companyId:string;currency:string;amount:string;effectiveOn:string},receiptIds:string[]){
        if(!receiptIds.length)return undefined;
        const available=await custody(c,d.companyId,s.user_id,d.currency);
        const reserved=await reservedDepositReceipts(c,d.companyId,s.user_id,d.currency,d.effectiveOn,undefined,false);
        const receipts=(await c.query(`select id from ab.finance_receipts where company_id=$1 and currency=$2 and kind='cash'
            and received_on<=$3 and id=any($4::uuid[])`,[d.companyId,d.currency,d.effectiveOn,receiptIds])).rows;
        requireOk(receipts.length===receiptIds.length,422,'unmatchedReceipt');
        let remaining=L.units(d.amount);
        const allocations=[];
        for(const id of receiptIds){
            const balance=available.find((r:any)=>r.id===id);
            const unreserved=L.units(balance?.amount||'0')-(reserved.get(id)||0n);
            requireOk(unreserved>0n,409,'insufficientReceiptCustody');
            const part=unreserved<remaining?unreserved:remaining;
            requireOk(part>0n,422,'unusedReceiptReference');
            allocations.push({id,amount:L.money(part)});
            remaining-=part;
        }
        requireOk(remaining===0n,409,'insufficientReceiptCustody');
        return allocations;
    }
    async function moveAllocatedDeposit(c:any,s:any,deposit:any,d:any,allocations:{id:string;amount:string}[]){
        const details=cipher.open(deposit.payload_cipher);
        let remaining=L.units(d.confirmedAmount);
        requireOk(details.fifoAllocation||remaining===L.units(deposit.amount),422,'depositReceiptTotalMismatch');
        const held=await siteBalances(c,cipher,deposit.company_id,deposit.holder_id);
        const reserved=await reservedDepositReceipts(c,deposit.company_id,deposit.holder_id,deposit.currency,deposit.effective_on.toISOString().slice(0,10),deposit.id);
        const moved=[];
        for(const entry of allocations){
            if(!remaining)break;
            const amount=L.units(entry.amount)<remaining?L.units(entry.amount):remaining;
            const balance=held.find((r:any)=>r.id===entry.id&&r.currency===deposit.currency&&r.depositable);
            requireOk(balance&&L.units(balance.amount)-(reserved.get(entry.id)||0n)>=amount,409,'insufficientReceiptCustody');
            remaining-=amount;
            await move(c,s,deposit.company_id,entry.id,deposit.holder_id,deposit.currency,-amount,'deposit:'+deposit.id+':out:'+entry.id,d.effectiveOn);
            moved.push({id:entry.id,amount});
        }
        requireOk(!remaining,409,'insufficientReceiptCustody');
        return moved;
    }
    const depositSchema=z.object({companyId:id,bankAccountId:id,currency,amount:positive,effectiveOn:day,documentVersionId:id,reference:text}).strict();
    async function createDeposit(c:any,m:any,s:any,d:z.infer<typeof depositSchema>,receiptIds:string[]=[]){
        need(m,'deposit',d.companyId);
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[d.companyId+':deposit:'+s.user_id+':'+d.currency]);
        const scoped=await narrowDepositAccess(c,m,d.companyId,d.currency,d.bankAccountId,d.documentVersionId,s.user_id);
        m=scoped||m;
        // Serialize reference and content checks across holders, accounts and companies.
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':deposit-evidence']);
        requireOk(d.effectiveOn<=today(),422,'invalidDate');
        const prior=(await c.query("select payload_cipher from ab.finance_deposits where company_id=$1 and status<>'Rejected'",[d.companyId])).rows;
        const ref=d.reference.normalize('NFKC').trim().toLowerCase();
        requireOk(!prior.some((x:any)=>cipher.open(x.payload_cipher).reference?.normalize('NFKC').trim().toLowerCase()===ref),409,'duplicate');
        requireOk(!(await c.query("select 1 from ab.finance_custody_transfers where company_id=$1 and sender_id=$2 and currency=$3 and status='Pending'",[d.companyId,s.user_id,d.currency])).rowCount,409,'handoverPending');
        const reserved=L.units((await c.query("select coalesce(sum(amount),0)::text amount from ab.finance_deposits where company_id=$1 and holder_id=$2 and currency=$3 and status='Review'",[d.companyId,s.user_id,d.currency])).rows[0].amount); const b = m.bank.list().find((b: any) => b.id === d.bankAccountId && b.companyId === d.companyId && b.status === 'Active' && b.currency === d.currency); requireOk(b, 422, 'inactiveBank');
        const mapped=(await config(c,cipher,d.companyId)).depositBankAccountId;
        requireOk(!mapped||mapped===b.id,422,'receiptAccountMismatch');
        const doc=await evidence(c,m,d.companyId,d.documentVersionId,false);
        const version=(await c.query(`select v.sha256,v.mime,x.bank_account_id from ab.document_versions v
            join ab.documents x on x.id=v.document_id where v.id=$1`,[d.documentVersionId])).rows[0];
        requireOk(!version.bank_account_id||version.bank_account_id===d.bankAccountId,422,'receiptAccountMismatch');
        requireOk(['application/pdf','image/jpeg','image/png'].includes(version.mime),422,'invalidReference');
        const reused=await c.query(`select 1 from ab.finance_deposits p join ab.document_versions v on v.id=p.document_version_id
            where p.tenant_id=$1 and (v.id=$2 or v.sha256=$3) limit 1`,[s.tenant_id,d.documentVersionId,version.sha256]);
        requireOk(!reused.rowCount,409,'duplicateDepositEvidence');
        const held=(await siteBalances(c,cipher,d.companyId,s.user_id)).filter((r:any)=>r.currency===d.currency&&r.depositable);
        const available=held.reduce((n:bigint,r:any)=>n+L.units(r.amount),0n);
        requireOk(available-reserved>=L.units(d.amount),409,'insufficientCustody');
        // Pin mixed/site FIFO. Pure legacy FIFO must still yield to later explicit import reservations.
        const locked=await reservedDepositReceipts(c,d.companyId,s.user_id,d.currency,d.effectiveOn,undefined,!receiptIds.length);
        const free=held.map((r:any)=>({...r,amount:L.money(L.units(r.amount)-(locked.get(r.id)||0n))}))
            .filter((r:any)=>L.units(r.amount)>0n);
        requireOk(free.reduce((n:bigint,r:any)=>n+L.units(r.amount),0n)>=L.units(d.amount),409,'insufficientReceiptCustody');
        const receiptAllocations=await depositReceiptAllocations(c,s,d,receiptIds)??
            (held.some((r:any)=>r.siteId)?selectCash(free,d.amount).map(({receiptId,amount})=>({id:receiptId,amount})):undefined);
        const siteDeposit=!!receiptAllocations?.some(line=>held.some((r:any)=>r.id===line.id&&r.siteId));
        const receiptReview=doc.scan_status==='clean'&&(version.bank_account_id||m.company.canFiles(d.companyId))?await reviewDepositReceipt(c,m,cipher,options.objects,d):null;
        const extracted=receiptReview?.facts?.reference?.normalize('NFKC').trim().toLowerCase();
        requireOk(!prior.some((row:any)=>{
            const x=cipher.open(row.payload_cipher);
            return [x.reference,x.receiptReview?.facts?.reference].some(v=>v&&[ref,extracted].includes(v.normalize('NFKC').trim().toLowerCase()));
        }),409,'duplicate');
        const key = randomUUID(); await c.query('insert into ab.finance_deposits(id,tenant_id,company_id,holder_id,bank_account_id,currency,amount,effective_on,document_version_id,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [key, s.tenant_id, d.companyId, s.user_id, d.bankAccountId, d.currency, d.amount, d.effectiveOn, d.documentVersionId, cipher.seal({...d,siteDeposit,fifoAllocation:!receiptIds.length,receiptReviewPolicy:1,receiptReview,receiptAllocations}), s.user_id]); await event(c, cipher, s, d.companyId, key, 'deposit_review_requested', null, d);await recordFinancialDocument(c,cipher,s,d.companyId,key,'Deposit');
        if(receiptIds.length)await reservedDepositReceipts(c,d.companyId,s.user_id,d.currency,d.effectiveOn);
        await syncDeposits(c,cipher,m,s,d.companyId);
        return { id: key, status: 'Review', slipStatus:slipStatus(receiptReview),bankVerified:false,ocr:receiptReview?.extraction==='localImageOcr', custodyClosed: '0.000' };
    }
    app.post('/api/ledger/deposits',route((c:any,m:any,s:any,req:any)=>createDeposit(c,m,s,depositSchema.parse(req.body))));
    app.get('/api/ledger/deposits/:id', route(async(c:any,m:any,_s:any,req:any)=>{
        const row=(await c.query(`select id,company_id,holder_id,bank_account_id,currency,amount::text,
            effective_on::text date,status,confirmed::text,payload_cipher
            from ab.finance_deposits where id=$1`,[id.parse(req.params.id)])).rows[0];
        requireOk(row&&canReadLedgerDeposit(m,row),403,'denied');
        return {id:row.id,companyId:row.company_id,bankAccountId:row.bank_account_id,currency:row.currency,
            amount:row.amount,date:row.date,status:row.status,confirmed:row.confirmed,
            reference:cipher.open(row.payload_cipher).reference,slipStatus:slipStatus(cipher.open(row.payload_cipher).receiptReview),
            bankVerified:row.status==='Confirmed',
            canVerify:row.status==='Review'&&(row.holder_id!==m.actor.id||(m.actor.roleId==='owner'&&!cipher.open(row.payload_cipher).siteDeposit))&&financeRight(m,'ledger_deposit_verify',row.company_id)};
    }));
    app.post('/api/ledger/deposits/:id/confirm', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ confirmedAmount: positive, bankConfirmation: text, effectiveOn: day, accountAndDateVerified: z.literal(true),receiptMismatchReason:z.string().trim().max(2000).default('') }).strict().parse(req.body);
        return confirmDeposit(c,m,s,id.parse(req.params.id),d);
    }));
    async function confirmDeposit(c:any,m:any,s:any,depositId:string,d:any,lineId?:string){
        const r=(await c.query('select * from ab.finance_deposits where id=$1 for update',[depositId])).rows[0];
        requireOk(r, 404, 'notFound');
        need(m, 'deposit_verify', r.company_id);requireOk((m.actor.roleId==='owner'&&!cipher.open(r.payload_cipher).siteDeposit)||
            (r.holder_id!==s.user_id&&r.created_by!==s.user_id),403,'independentVerifierRequired');requireOk(d.effectiveOn>=r.effective_on.toISOString().slice(0,10)&&d.effectiveOn<=today(),422,'invalidDate');
        requireOk(r.status === 'Review' && L.units(d.confirmedAmount) <= L.units(r.amount), 409, 'invalidTransition');
        const scoped=await narrowDepositAccess(c,m,r.company_id,r.currency,r.bank_account_id,r.document_version_id,r.holder_id);
        if(scoped)requireOk(r.holder_id===s.user_id&&financeRight(m,'ledger_deposit',r.company_id),403,'denied');
        m=scoped||m;
        await evidence(c,m,r.company_id,r.document_version_id);
        let receiptReview:any=null;const details=cipher.open(r.payload_cipher);if(details.receiptReviewPolicy===1){receiptReview=await reviewDepositReceipt(c,m,cipher,options.objects,{companyId:r.company_id,bankAccountId:r.bank_account_id,documentVersionId:r.document_version_id,amount:d.confirmedAmount,effectiveOn:d.effectiveOn,reference:details.reference});if(receiptReview.differences.length){requireOk(d.receiptMismatchReason&&(m.actor.roleId==='owner'||financeRight(m,'finance_approve',r.company_id)),422,'receiptMismatchReviewRequired');}if(receiptReview.facts?.reference){const prior=(await c.query("select payload_cipher from ab.finance_deposits where company_id=$1 and bank_account_id=$2 and id<>$3 and status<>'Rejected'",[r.company_id,r.bank_account_id,r.id])).rows;const ref=receiptReview.facts.reference.normalize('NFKC').trim().toLowerCase();requireOk(!prior.some((p:any)=>{const x=cipher.open(p.payload_cipher);return[x.reference,x.receiptReview?.facts?.reference].filter(Boolean).some((v:string)=>v.normalize('NFKC').trim().toLowerCase()===ref);}),409,'duplicate');}}
        if(lineId)requireOk(slipStatus(receiptReview)==='slipMatched',409,'receiptMismatchReviewRequired');
        else if((await bankDifferences(c,cipher,r.company_id)).some((x:any)=>x.id===r.id&&x.mismatch))
            requireOk(d.receiptMismatchReason&&(m.actor.roleId==='owner'||financeRight(m,'finance_approve',r.company_id)),422,'receiptMismatchReviewRequired');
        const pending = (await c.query("select 1 from ab.finance_custody_transfers where company_id=$1 and sender_id=$2 and currency=$3 and status='Pending'", [r.company_id, r.holder_id, r.currency])).rowCount;
        requireOk(!pending, 409, 'handoverPending');
        const exact=details.receiptAllocations as {id:string;amount:string}[]|undefined;
        const moved=exact?.length
            ?await moveAllocatedDeposit(c,s,r,d,exact)
            :await moveAmount(c, s, r.company_id, r.holder_id, r.currency, L.units(d.confirmedAmount), 'deposit:' + r.id, undefined, d.effectiveOn,'cash',
                await reservedDepositReceipts(c,r.company_id,r.holder_id,r.currency,r.effective_on.toISOString().slice(0,10),r.id));
        // Old pending deposits may not contain a site flag or pinned lines.
        if(r.holder_id===s.user_id||r.created_by===s.user_id){
            const sources=await c.query('select payload_cipher from ab.finance_receipts where company_id=$1 and id=any($2::uuid[])',
                [r.company_id,moved.map(entry=>entry.id)]);
            requireOk(!sources.rows.some((row:any)=>row.payload_cipher&&cipher.open(row.payload_cipher).siteId),403,'independentVerifierRequired');
        }
        const deferred=(await c.query(`select * from ab.finance_receipts
            where company_id=$1 and id=any($2::uuid[]) and kind='cash' and payment_state='Pending' order by id for update`,
            [r.company_id,moved.map(entry=>entry.id)])).rows;
        if(deferred.length){
            const depositAccount=(await config(c,cipher,r.company_id)).depositBankAccountId;
            requireOk(!depositAccount||depositAccount===r.bank_account_id,422,'receiptAccountMismatch');
        }
        const selectedInvoices=[...new Set<string>(deferred.flatMap((receipt:any)=>
            (cipher.open(receipt.payload_cipher).invoiceAllocations||[]).map((entry:any)=>entry.invoiceId)))].sort();
        for(const invoiceId of selectedInvoices)
            await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':invoice-allocation:'+invoiceId]);
        for(const receipt of deferred){
            const allocation=cipher.open(receipt.payload_cipher);
            requireOk(allocation.deferUntilDeposit===true&&
                moved.some(entry=>entry.id===receipt.id&&entry.amount===L.units(receipt.amount)),409,'wholePendingReceiptDepositRequired');
            requireOk(!receiptReview?.differences?.length,422,'receiptMismatchReviewRequired');
            await c.query("update ab.finance_receipts set payment_state='Cleared' where id=$1",[receipt.id]);
            await postReceipt(c,cipher,m,s,{...receipt,payment_state:'Cleared'},'cash',d.effectiveOn);
            await fact(c,cipher,s,r.company_id,receipt.holder_id,'collection_confirmed','receipt-cleared:'+receipt.id,
                receipt.amount,{method:'cash',confirmedOn:d.effectiveOn,depositId:r.id});
        }
        await closeFollowupsForReceipts(c,m,deferred);
        const cfg = await config(c, cipher, r.company_id), operation = await bankPosting(c, cipher, m, s, { companyId: r.company_id, bankAccountId: r.bank_account_id, kind: 'receipt', amount: d.confirmedAmount, currency: r.currency, effectiveOn: d.effectiveOn, counterpartId: collectionAccount(cfg,r.company_id,'custodyAccountId'), reference: 'deposit:' + r.id, reason: d.bankConfirmation, integrationRefs: { depositId: r.id } });
        await c.query("update ab.finance_deposits set status='Confirmed',confirmed=$2,operation_id=$3,verified_by=$4 where id=$1", [r.id, d.confirmedAmount, operation, s.user_id]);
        await fact(c, cipher, s, r.company_id, r.holder_id, 'deposit_confirmed', 'deposit:' + r.id, d.confirmedAmount, { requested: r.amount, confirmedAt: new Date().toISOString(), manualBankVerification: !lineId, finalStatementReconciliation: !!lineId });
        if (L.units(d.confirmedAmount) < L.units(r.amount))
            await notify(c, s, r.company_id, r.id, 'ledger:partial_deposit', 'partial:' + r.id);
        await c.query('update ab.finance_deposits set payload_cipher=$2 where id=$1',[r.id,cipher.seal({...details,receiptReview,statementLineId:lineId})]);
        await event(c, cipher, s, r.company_id, r.id, 'deposit_confirmed', { status: r.status }, {...d,receiptReview,statementLineId:lineId});
        if(!lineId)await syncDeposits(c,cipher,m,s,r.company_id);
        return { id: r.id, operationId: operation, remaining: L.money(L.units(r.amount) - L.units(d.confirmedAmount)), finalBankReconciled: !!lineId };
    }
    const voucherSchema = z.object({ companyId: id, itemId: id, customerId: opt, amount: positive, currency, issuedOn: day, beneficiary: text, reason: text, sourceKey: z.string().min(1).max(160).default(()=>'manual-pv:'+randomUUID()) }).strict();
    const voucher=(c:any,m:any,s:any,d:any,details:any={})=>createFinancialVoucher(c,cipher,m,s,d,details);
    app.post('/api/ledger/vouchers/refund',route((c:any,m:any,s:any,req:any)=>refundVoucher(c,cipher,m,s,
        z.object({companyId:id,receiptId:id,issuedOn:day,amount:positive}).strict().parse(req.body))));
    app.post('/api/ledger/vouchers/:id/delivery',route((c:any,m:any,s:any,req:any)=>recordDelivery(c,cipher,m,s,
        id.parse(req.params.id),z.object({reference:text}).strict().parse(req.body).reference)));
    app.post('/api/ledger/vouchers',route(async(c:any,m:any,s:any,req:any)=>{const d=voucherSchema.parse(req.body),result=await voucher(c,m,s,d);if(d.sourceKey.startsWith('manual-pv:'))await registerManualVoucher(c,cipher,s,d.companyId,result.id);return result;}));
    const chequeFields=z.object({bankAccountId:id,chequeNumber:z.string().trim().min(1).max(120),
        issuedOn:day,dueOn:day,documentVersionId:id}).strict();
    const manualFields=voucherSchema.omit({sourceKey:true}).strict();
    const owner=(m:any)=>requireOk(m.actor.roleId==='owner',403,'ownerOnly');
    async function lockVoucher(c:any,m:any,key:string){
        const row=(await c.query('select * from ab.finance_vouchers where id=$1 for update',[key])).rows[0];
        requireOk(row,404,'notFound');
        need(m,'view',row.company_id);
        requireOk((await visibleCustomerRows(c,m,[row])).length,403,'denied');
        return row;
    }
    // Rejection is an administrative decision. Keep the original Pending liability
    // reserved and the paper cheque tracked until a documented resubmission.
    async function rejections(c:any,ids:string[]){
        const rows=(await c.query(`select entity_id,payload_cipher from ab.finance_events
          where entity_id=any($1::uuid[]) and action='voucher_returned'`,[ids])).rows;
        return new Map<string,string>(rows.map((row:any)=>{
            const data=cipher.open(row.payload_cipher).after;
            return [row.entity_id+':'+data.revision,data.reason];
        }));
    }
    const versionOf=(r:any)=>r.id+':'+r.revision;
    async function writeCheque(c:any,m:any,s:any,r:any,d:z.infer<typeof chequeFields>,old?:any,stop=false){
        need(m,'voucher_create',r.company_id);need(m,'cheques',r.company_id);
        await checkRefund(c,cipher,m,r,'prepare');
        await assertServiceRequestVoucher(c,cipher,m,s,{...r,bank_account_id:d.bankAccountId});
        requireOk(r.status==='Pending'&&!r.operation_id,409,'invalidTransition');
        requireOk(d.dueOn>=d.issuedOn&&d.issuedOn>=r.issued_on.toISOString().slice(0,10),422,'invalidDate');
        const bank=m.bank.list().find((b:any)=>b.id===d.bankAccountId&&b.companyId===r.company_id&&b.currency===r.currency&&b.status==='Active');
        requireOk(bank,422,'inactiveBank');
        await evidence(c,m,r.company_id,d.documentVersionId,false);
        const doc=(await c.query('select d.bank_account_id from ab.documents d join ab.document_versions v on v.document_id=d.id where v.id=$1',[d.documentVersionId])).rows[0];
        requireOk(!doc.bank_account_id||doc.bank_account_id===bank.id,422,'receiptAccountMismatch');
        const details=cipher.open(r.payload_cipher);
        const same=old&&old.bank_account_id===bank.id&&old.number===d.chequeNumber;
        if(old){
            requireOk(old.status==='Issued'&&old.direction==='outgoing'&&old.company_id===r.company_id,409,'invalidTransition');
            if(!same){
                requireOk(stop,409,'bankStopRequired');
                await c.query("update ab.finance_cheques set status='Cancelled',revision=revision+1 where id=$1",[old.id]);
            }
        }
        const key=same?old.id:randomUUID();
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[bank.id+':outgoing:'+d.chequeNumber.toUpperCase()]);
        requireOk(!(await c.query(`select 1 from ab.finance_cheques where bank_account_id=$1 and direction='outgoing'
            and upper(trim(number))=upper($2) and id<>$3`,[bank.id,d.chequeNumber,key])).rowCount,409,'duplicateCheque');
        if(same)await c.query(`update ab.finance_cheques set beneficiary=$2,amount=$3,issued_on=$4,due_on=$5,
            document_version_id=$6,integration_refs=$7,revision=revision+1 where id=$1`,
            [key,details.beneficiary,r.amount,d.issuedOn,d.dueOn,d.documentVersionId,{...old.integration_refs,voucherId:r.id}]);
        else await c.query(`insert into ab.finance_cheques(id,tenant_id,company_id,bank_account_id,direction,number,beneficiary,amount,currency,issued_on,due_on,status,integration_refs,document_version_id,created_by)
            values($1,$2,$3,$4,'outgoing',$5,$6,$7,$8,$9,$10,'Issued',$11,$12,$13)`,
            [key,s.tenant_id,r.company_id,bank.id,d.chequeNumber,details.beneficiary,r.amount,r.currency,d.issuedOn,d.dueOn,{voucherId:r.id},d.documentVersionId,s.user_id]);
        await c.query('update ab.finance_vouchers set bank_account_id=$2,cheque_id=$3,revision=revision+1 where id=$1',[r.id,bank.id,key]);
        await event(c,cipher,s,r.company_id,r.id,'voucher_cheque_prepared',old||null,{...d,chequeId:key,bankStopConfirmed:stop});
        return {id:r.id,number:String(r.number),chequeId:key,revision:r.revision+1};
    }
    // Compatibility for pending historic and imported vouchers.
    app.post('/api/ledger/vouchers/:id/prepare',route(async(c:any,m:any,s:any,req:any)=>{
        const r=await lockVoucher(c,m,id.parse(req.params.id));
        requireOk(!r.cheque_id,409,'invalidTransition');
        return writeCheque(c,m,s,r,chequeFields.parse(req.body));
    }));
    app.post('/api/ledger/vouchers/save',route(async(c:any,m:any,s:any,req:any)=>{
        const d=z.object({cheque:chequeFields,manual:manualFields.optional(),
            refund:z.object({companyId:id,receiptId:id,issuedOn:day,amount:positive}).strict().optional(),
            existing:z.object({id,revision:z.number().int().positive(),bankStopConfirmed:z.boolean().default(false)}).strict().optional()}).strict().parse(req.body);
        let old,previous,r;
        if(d.existing){
            requireOk(!d.refund,422,'invalidReference');
            previous=r=await lockVoucher(c,m,d.existing.id);
            requireOk(r.status==='Pending'&&r.revision===d.existing.revision,409,'revisionConflict');
            const rejected=(await rejections(c,[r.id])).has(versionOf(r));
            if(r.cheque_id&&!rejected)owner(m);
            if(r.cheque_id){
                old=(await c.query('select * from ab.finance_cheques where id=$1 for update',[r.cheque_id])).rows[0];
                requireOk(old?.integration_refs?.voucherId===r.id,409,'linkedVoucherProtected');
            }
            if(d.manual){
                requireOk(r.source_key.startsWith('manual-pv:')&&r.company_id===d.manual.companyId&&r.currency===d.manual.currency&&
                    (d.manual.customerId||null)===r.customer_id,409,'linkedVoucherProtected');
                const data=cipher.open(r.payload_cipher);
                requireOk((!r.customer_id||d.manual.beneficiary===data.beneficiary)&&!data.alreadyAccrued&&!data.receiptBatchId&&!data.customerRequestId&&!r.operation_id,409,'linkedVoucherProtected');
                if(data.itemId!==d.manual.itemId||L.units(r.amount)!==L.units(d.manual.amount)||data.issuedOn!==d.manual.issuedOn||
                    data.beneficiary!==d.manual.beneficiary||data.reason!==d.manual.reason){
                    await open(c,r.company_id,r.issued_on.toISOString().slice(0,10));
                    requireOk(!(await c.query("select 1 from ab.finance_journals where company_id=$1 and source_key=$2",[r.company_id,'voucher:'+r.id])).rowCount,409,'postedDocumentCorrectionRequired');
                    // 012 makes voucher identity immutable. Supersede atomically without touching its original amount.
                    await c.query("update ab.finance_vouchers set status='Cancelled',cheque_id=null,revision=revision+1 where id=$1",[r.id]);
                    r=null;
                }
            }
        }else requireOk(!!d.manual!==!!d.refund,422,'invalidReference');
        if(!r){
            const created=d.manual?await voucher(c,m,s,voucherSchema.parse(d.manual),previous?{replaces:previous.id}:{}):
                await refundVoucher(c,cipher,m,s,d.refund!);
            if(d.manual){
                await open(c,d.manual.companyId,d.manual.issuedOn);
                await registerManualVoucher(c,cipher,s,d.manual.companyId,created.id);
            }
            r=await lockVoucher(c,m,created.id);
        }
        const result=await writeCheque(c,m,s,r,d.cheque,old,d.existing?.bankStopConfirmed);
        if(previous)await event(c,cipher,s,r.company_id,previous.id,previous.id===r.id?'voucher_resubmitted':'voucher_superseded',
            {id:previous.id,revision:previous.revision,details:cipher.open(previous.payload_cipher),chequeId:previous.cheque_id},
            {...result,details:cipher.open(r.payload_cipher)});
        return result;
    }));
    app.post('/api/ledger/vouchers/:id/reject',route(async(c:any,m:any,s:any,req:any)=>{
        owner(m);
        const d=z.object({revision:z.number().int().positive(),reason:z.string().trim().max(2000).default('')}).strict().parse(req.body);
        const r=await lockVoucher(c,m,id.parse(req.params.id));
        need(m,'voucher_approve',r.company_id);
        requireOk(r.status==='Pending'&&r.revision===d.revision&&!(await rejections(c,[r.id])).has(versionOf(r)),409,'revisionConflict');
        await c.query('update ab.finance_vouchers set revision=revision+1 where id=$1',[r.id]);
        await event(c,cipher,s,r.company_id,r.id,'voucher_returned',{revision:r.revision},{revision:r.revision+1,reason:d.reason});
        return {id:r.id,status:'Rejected',revision:r.revision+1};
    }));
    const voucherColumns=['number','oldNumber','company','type','beneficiary','amount','currency','bank','chequeNumber','dueOn','status'];
    app.get('/api/ledger/vouchers/register',route(async(c:any,m:any,s:any,req:any)=>{
        const q=z.object({companyId:z.string().optional(),columns:z.string().optional(),source:z.literal('vouchers').optional(),
            page:z.coerce.number().int().nonnegative().default(0),...registerArgs,format:z.enum(['json','csv','excel','print']).default('json')}).strict().parse(req.query);
        const companies=m.state.companies.filter((co:any)=>financeRight(m,'ledger_view',co.id)&&canReadRegister(m,co.id,'finance_vouchers'))
            .map((co:any)=>({id:co.id,name:co.englishName||co.arabicName,nameAr:co.arabicName,nameEn:co.englishName,
                export:financeRight(m,'ledger_report',co.id)&&financeRight(m,'ledger_export',co.id),
                print:financeRight(m,'ledger_report',co.id)&&financeRight(m,'ledger_print',co.id)}));
        const scope=q.companyId?q.companyId.split(',').map(x=>id.parse(x)):companies.map((x:any)=>x.id);
        requireOk(scope.length&&scope.every((key:string)=>companies.some((co:any)=>co.id===key)),403,'denied');
        if(q.format!=='json')for(const key of scope){need(m,'report',key);need(m,q.format==='print'?'print':'export',key);}
        const raw=(await c.query(`select v.*,ch.number cheque_number,ch.due_on::text due,ch.issued_on::text written,
            ch.document_version_id,ch.status cheque_status,
            exists(select 1 from ab.finance_events e where e.entity_id=v.id and e.action='refund_cheque_delivered') delivered
            from ab.finance_vouchers v left join ab.finance_cheques ch on ch.id=v.cheque_id and ch.company_id=v.company_id
            where v.company_id=any($1::uuid[]) order by v.created_at desc,v.number desc limit 20001`,[scope])).rows;
        requireOk(raw.length<=20000,422,'registerTooLarge');
        const visible=await visibleCustomerRows(c,m,raw),rejected=await rejections(c,visible.map(r=>r.id));
        const banks=m.bank.list();
        const rows=visible.map(r=>{
            const data=cipher.open(r.payload_cipher),company=companies.find((x:any)=>x.id===r.company_id);
            const bank=banks.find((x:any)=>x.id===r.bank_account_id&&x.companyId===r.company_id);
            const status=r.status==='Cancelled'||r.status==='Pending'&&rejected.has(versionOf(r))?'Rejected':r.status==='Pending'?'Pending':'Approved';
            const editable=r.status==='Pending'&&financeRight(m,'ledger_voucher_create',r.company_id)&&financeRight(m,'ledger_cheques',r.company_id)&&
                (!r.cheque_id||status==='Rejected'||m.actor.roleId==='owner');
            return {id:r.id,revision:r.revision,number:String(r.number),oldNumber:data.oldNumber??'',companyId:r.company_id,company:company.name,
                type:data.receiptBatchId?'Refund':r.source_key.startsWith('manual-pv:')?'Manual':'Linked',
                beneficiary:data.beneficiary,amount:r.amount,currency:r.currency,bank:bank?.accountName||bank?.name||bank?.bankId||'',
                chequeNumber:r.cheque_number,dueOn:r.due,status,reason:rejected.get(versionOf(r)),editable,
                rejectable:r.status==='Pending'&&status==='Pending'&&m.actor.roleId==='owner',
                excluded:status!=='Pending'?'invalidTransition':!r.cheque_id?'voucherNotReady':r.cheque_status!=='Issued'?'invalidTransition':null,
                ...(editable?{itemId:r.item_id,customerId:r.customer_id,issuedOn:r.issued_on.toISOString().slice(0,10),
                    written:r.written,bankAccountId:bank?.id,documentVersionId:r.document_version_id,memo:data.reason}:{}),
                cancelRefund:!!data.receiptBatchId&&(r.status==='Pending'&&financeRight(m,'ledger_voucher_create',r.company_id)||
                    r.status==='Approved'&&financeRight(m,'ledger_voucher_cancel',r.company_id)),
                delivery:r.status==='Approved'&&!!data.receiptBatchId&&!r.delivered&&financeRight(m,'ledger_cheques',r.company_id),
                settle:r.status==='Approved'&&(!data.receiptBatchId||r.delivered)&&financeRight(m,'ledger_settle',r.company_id)};
        });
        if(!q.source)return {rows,companies};
        const fields=(q.columns||'').split(',');
        requireOk(fields.every(k=>voucherColumns.includes(k)),422,'invalidRegisterColumn');
        return registerResponse(rows,q,fields,'vouchers');
    }));
    async function approvalRow(c:any,m:any,r:any){
        need(m,'voucher_approve',r.company_id);
        requireOk(r.status==='Pending'&&r.cheque_id&&!(await rejections(c,[r.id])).has(versionOf(r)),409,'voucherNotReady');
        await checkRefund(c,cipher,m,r,'approve');
        await assertInvestorPayoutEligible(c,cipher,r.id);
        const ch=(await c.query('select * from ab.finance_cheques where id=$1 for update',[r.cheque_id])).rows[0];
        const bank=m.bank.list().find((b:any)=>b.id===r.bank_account_id&&b.status==='Active'&&b.companyId===r.company_id&&b.currency===r.currency);
        requireOk(bank,422,'inactiveBank');
        const details=cipher.open(r.payload_cipher);
        requireOk(ch&&ch.company_id===r.company_id&&ch.direction==='outgoing'&&ch.status==='Issued'&&ch.bank_account_id===bank.id&&
            ch.integration_refs.voucherId===r.id&&ch.amount===r.amount&&ch.currency===r.currency&&ch.beneficiary===details.beneficiary,409,'voucherNotReady');
        await evidence(c,m,r.company_id,ch.document_version_id);
        return {id:r.id,revision:r.revision,companyId:r.company_id,amount:r.amount,currency:r.currency,number:String(r.number),
            beneficiary:details.beneficiary,bankAccountId:bank.id,bank:bank.accountName||bank.name||bank.bankId,
            chequeId:ch.id,chequeNumber:ch.number,chequeRevision:ch.revision,dueOn:ch.due_on.toISOString().slice(0,10),documentVersionId:ch.document_version_id};
    }
    app.post('/api/ledger/vouchers/approval-preview',route(async(c:any,m:any,s:any,req:any)=>{
        owner(m);
        const d=z.object({ids:z.array(id).min(1).max(100),signedEvidence:z.literal(true).optional(),explain:z.boolean().default(false)}).strict().parse(req.body);
        const totals:Record<string,string>={},snapshot=[],excluded=[];
        requireOk(new Set(d.ids.map(x=>x.toLowerCase())).size===d.ids.length,409,'duplicateVoucher');
        for(const key of [...d.ids].sort()){
            const r=await lockVoucher(c,m,key);
            if(d.ids.length>1)need(m,'voucher_batch',r.company_id);
            try{
                const row=await approvalRow(c,m,r);
                await assertServiceRequestVoucher(c,cipher,m,s,r);
                const k=[row.companyId,row.bankAccountId,row.currency].join(':');
                totals[k]=L.money(L.units(totals[k]||'0')+L.units(row.amount));
                snapshot.push(row);
            }catch(error){
                if(!d.explain||!(error instanceof ApiError)||error.status===403)throw error;
                excluded.push({id:r.id,number:String(r.number),code:error.code});
            }
        }
        const key=randomUUID(),digest=sha(JSON.stringify(snapshot));
        if(snapshot.length)await c.query("insert into ab.finance_approval_batches(id,tenant_id,actor_id,digest,payload_cipher,expires_at,created_by)values($1,$2,$3,$4,$5,now()+interval '10 minutes',$3)",
            [key,s.tenant_id,s.user_id,digest,cipher.seal({rows:snapshot,signed:d.signedEvidence===true})]);
        return {id:key,count:snapshot.length,totals,vouchers:snapshot,digest,excluded};
    }));
    app.post('/api/ledger/vouchers/approval-confirm', route(async (c: any, m: any, s: any, req: any) => {
        owner(m);
        const d = z.object({ batchId: id, digest: z.string().length(64), confirm: z.literal(true), signedEvidence:z.literal(true).optional() }).strict().parse(req.body), b = (await c.query('select * from ab.finance_approval_batches where id=$1 for update', [d.batchId])).rows[0];
        requireOk(b && b.actor_id === s.user_id && !b.used_at && b.expires_at > new Date() && b.digest === d.digest, 409, 'approvalExpired');
        const plan=cipher.open(b.payload_cipher),snapshot=plan.rows;
        requireOk(snapshot?.length&&sha(JSON.stringify(snapshot))===b.digest,409,'approvalExpired');
        requireOk(plan.signed===true||d.signedEvidence===true,422,'signedRequired');
        for (const expected of snapshot) {
            const r=await lockVoucher(c,m,expected.id);
            if(snapshot.length>1)need(m,'voucher_batch',r.company_id);
            requireOk(r.status==='Pending'&&r.revision===expected.revision,409,'revisionConflict');
            const actual=await approvalRow(c,m,r);
            requireOk(sha(JSON.stringify(actual))===sha(JSON.stringify(expected)),409,'revisionConflict');
            await assertServiceRequestVoucher(c,cipher,m,s,r);
            const it = await item(c, cipher, m, r.item_id, r.company_id, true), details = cipher.open(r.payload_cipher), payable = details.payableOverrideId ? await chart(c, r.company_id, r.currency, details.payableOverrideId) : await resolve(c, r.company_id, r.currency, it.data.payableId);
            if (!details.alreadyAccrued) {
                const expense = details.expenseOverrideId ? await chart(c, r.company_id, r.currency, details.expenseOverrideId) : await resolve(c, r.company_id, r.currency, it.data.expenseId);
                await journal(c, cipher, s, r.company_id, r.issued_on.toISOString().slice(0, 10), r.currency, 'voucher:' + r.id, [line(expense, L.units(r.amount)), line(payable, -L.units(r.amount))], { voucherId: r.id, beneficiary: details.beneficiary });
            }
            await c.query("update ab.finance_vouchers set status='Approved',approved_by=$2,approved_at=now(),revision=revision+1 where id=$1", [r.id, s.user_id]);
            await event(c, cipher, s, r.company_id, r.id, 'voucher_approved', { status: r.status }, { status: 'Approved', bankCleared: false, signedEvidenceAttestation: true });
            await notifyInvestorCheque(c,s,r.id);
        }
        await c.query('update ab.finance_approval_batches set used_at=now()where id=$1', [b.id]);
        return { approved: snapshot.length, bankCleared: false };
    }));
    app.post('/api/ledger/vouchers/:id/settle', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ effectiveOn: day, bankConfirmation: text }).strict().parse(req.body), r = (await c.query('select * from ab.finance_vouchers where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(r, 404, 'notFound');
        need(m, 'settle', r.company_id);
        await checkRefund(c,cipher,m,r,'settle');
        await assertServiceRequestVoucher(c,cipher,m,s,r,true);
        requireOk(r.status === 'Approved' && r.cheque_id && !r.operation_id, 409, 'invalidTransition');
        await assertInvestorPayoutEligible(c,cipher,r.id);
            await assertServiceRequestVoucher(c,cipher,m,s,r);
        requireOk(d.effectiveOn >= r.issued_on.toISOString().slice(0, 10), 422, 'invalidDate');
        const ch = (await c.query('select * from ab.finance_cheques where id=$1', [r.cheque_id])).rows[0];
        requireOk(!['Returned', 'Cancelled', 'Collected'].includes(ch.status), 409, 'invalidTransition');
        const it = await item(c, cipher, m, r.item_id, r.company_id, true), details = cipher.open(r.payload_cipher), payable = details.payableOverrideId ? await chart(c, r.company_id, r.currency, details.payableOverrideId) : await resolve(c, r.company_id, r.currency, it.data.payableId), operation = await bankPosting(c, cipher, m, s, { companyId: r.company_id, bankAccountId: r.bank_account_id, kind: 'payment', amount: r.amount, currency: r.currency, effectiveOn: d.effectiveOn, counterpartId: payable.id, chequeId: r.cheque_id, reference: 'voucher:' + r.id, reason: d.bankConfirmation, integrationRefs: { voucherId: r.id } });
        await closeDirectPayment(c,cipher,m,s,r,details,d.effectiveOn);
        if (details.cardId && details.issuerCompanyId !== r.company_id) {
            need(m, 'settle', details.issuerCompanyId);
            await journal(c, cipher, s, details.issuerCompanyId, d.effectiveOn, r.currency, 'card-payment:' + r.id, [line(await chart(c, details.issuerCompanyId, r.currency, details.issuerLiabilityId), L.units(r.amount)), line(await chart(c, details.issuerCompanyId, r.currency, details.issuerDueFromAccountId), -L.units(r.amount))], { voucherId: r.id, intercompany: true });
        }
        await c.query("update ab.finance_cheques set status='Collected',revision=revision+1 where id=$1", [ch.id]);
        await c.query("update ab.finance_vouchers set status='Paid',operation_id=$2,revision=revision+1 where id=$1", [r.id, operation]);
        await event(c, cipher, s, r.company_id, r.id, 'voucher_bank_settled', { status: r.status }, { ...d, operationId: operation });
        return { id: r.id, operationId: operation };
    }));
    app.post('/api/ledger/vouchers/:id/cancel', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ reason: text, effectiveOn: day, bankStopConfirmed: z.boolean().default(false) }).strict().parse(req.body), r = (await c.query('select * from ab.finance_vouchers where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(r, 404, 'notFound');
        need(m, r.status === 'Pending' ? 'voucher_create' : 'voucher_cancel', r.company_id);
        requireOk((await visibleCustomerRows(c,m,[r])).length,403,'denied');
        requireOk(['Pending', 'Approved'].includes(r.status), 409, 'paidVoucherNeedsSeparateReversal');
        if (r.cheque_id) {
            const ch = (await c.query('select * from ab.finance_cheques where id=$1', [r.cheque_id])).rows[0];
            requireOk(!['Collected', 'Clearing', 'Deposited'].includes(ch.status) && d.bankStopConfirmed, 409, 'bankStopRequired');
            await c.query("update ab.finance_cheques set status='Cancelled',revision=revision+1 where id=$1", [ch.id]);
        }
        const j = (await c.query('select id from ab.finance_journals where source_key=$1', ['voucher:' + r.id])).rows[0];
        if (j)
            await reverse(c, cipher, s, j.id, d.effectiveOn, d.reason);
        await c.query("update ab.finance_vouchers set status='Cancelled',revision=revision+1 where id=$1", [r.id]);
        await event(c, cipher, s, r.company_id, r.id, 'voucher_cancelled', { status: r.status }, d);
        return { id: r.id };
    }));
    app.post('/api/ledger/work-amount', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ collection: collection, workItemId: id, workAmount: positive, dueOn: day, payoutReason: text, commission: z.object({ itemId: id, amount: positive }).strict().optional() }).strict().parse(req.body);
        requireOk(!d.collection.contractingCompanyId,422,'individualCustomerRequired');
        requireOk(d.collection.method === 'cheque' && d.collection.mode === 'manual', 422, 'workAmountRequiresCheque');
        need(m, 'invoice_create', d.collection.companyId);
        const work = await item(c, cipher, m, d.workItemId, d.collection.companyId), revenue = await resolve(c, d.collection.companyId, d.collection.currency, work.data.revenueId), expense = await resolve(c, d.collection.companyId, d.collection.currency, work.data.expenseId), payable = await resolve(c, d.collection.companyId, d.collection.currency, work.data.payableId);
        requireOk(work.category === 'work_amount' && revenue.kind === 'liability' && expense.id === payable.id && payable.id === revenue.id, 422, 'workAmountLiabilityMappingRequired');
        const selected = d.collection.items.filter((x: any) => x.itemId === d.workItemId);
        requireOk(selected.length === 1 && L.units(selected[0].amount) === L.units(d.workAmount), 422, 'amountMismatch');
        const source = 'work:' + req.headers['idempotency-key'], bill = await invoice(c, cipher, m, s, { companyId: d.collection.companyId, customerId: d.collection.customerId, vehicleId: d.collection.vehicleId, itemId: d.workItemId, amount: d.workAmount, currency: d.collection.currency, issuedOn: d.collection.receivedOn, dueOn: d.dueOn, sourceKey: source });
        if (d.commission) {
            requireOk(d.collection.items.some((x: any) => x.itemId === d.commission!.itemId && L.units(x.amount) === L.units(d.commission!.amount)), 422, 'amountMismatch');
            await invoice(c, cipher, m, s, { companyId: d.collection.companyId, customerId: d.collection.customerId, vehicleId: d.collection.vehicleId, itemId: d.commission!.itemId, amount: d.commission!.amount, currency: d.collection.currency, issuedOn: d.collection.receivedOn, dueOn: d.dueOn, sourceKey: source + ':commission' });
        }
        const receipts = await collect(c, m, s, d.collection,true), v = await voucher(c, m, s, { companyId: d.collection.companyId, itemId: d.workItemId, customerId: d.collection.customerId, amount: d.workAmount, currency: d.collection.currency, issuedOn: d.collection.receivedOn, sourceKey: source, reason: d.payoutReason, beneficiary: 'Customer ' + d.collection.customerId }, { alreadyAccrued: true, workInvoiceId: bill.id, receiptBatchId: receipts.id });
        await c.query('insert into ab.finance_work_amounts(id,tenant_id,company_id,customer_id,batch_id,invoice_id,voucher_id,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), s.tenant_id, d.collection.companyId, d.collection.customerId, receipts.id, bill.id, v.id, s.user_id]);
        return { invoiceId: bill.id, collection: receipts, voucher: v, bankCleared: false };
    }));
    app.get('/api/ledger/investors/:id/cash-receipts',route(async(c:any,m:any,s:any,req:any)=>
        investorCashView(c,cipher,m,id.parse(req.params.id))));
    for(const refund of [false,true]){
        const endpoint='/api/ledger/investors/:id/'+(refund?'cash-refunds':'cash-receipts');
        app.post(endpoint,route(async(c:any,m:any,s:any,req:any)=>{
            const d=z.object({amount:positive,date:day,actionId:id,confirm:z.literal(true),
                note:z.string().trim().max(refund?0:2000).default('')}).strict().parse(req.body);
            return postInvestorCash(c,cipher,m,s,id.parse(req.params.id),d,refund);
        }));
    }
    app.get('/api/ledger/funding-balances',route(async(c:any,m:any)=>fundingBalances(c,cipher,m)));
    app.post('/api/ledger/funds/investor',route(async(c:any,m:any,s:any,req:any)=>{
        const d=z.object({fundId:id,investorId:id.nullable()}).strict().parse(req.body);
        return assignInvestorFund(c,cipher,m,s,d.fundId,d.investorId);
    }));
    app.get('/api/ledger/funds/group-defaults',route(async(c:any,m:any)=>{
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        return {...await groupCashFundView(c,cipher,m),centralFundId:(await centralCashFund(c))?.id??null};
    }));
    app.post('/api/ledger/funds/group-defaults',route(async(c:any,m:any,s:any,req:any)=>{
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        return applyGroupCashFunds(c,cipher,m,s,req.body);
    }));
    app.post('/api/ledger/funds/central',route(async(c:any,m:any,s:any,req:any)=>{
        requireOk(m.actor.roleId==='owner',403,'ownerOnly');
        const d=z.object({companyId:id,fundId:id}).strict().parse(req.body);
        await c.query('select id from ab.finance_funds where id=$1 for update',[d.fundId]);
        requireOk(!(await fundAssignments(c)).has(d.fundId),409,'centralFundDedicated');
        await designateCentralCashFund(c,s,d.companyId,d.fundId);
        await event(c,cipher,s,d.companyId,d.fundId,'central_cash_fund_designated',null,d);
        return {saved:true};
    }));
    app.post('/api/ledger/funds/central/deposit',route(async(c:any,m:any,s:any,req:any)=>{
        const d=z.object({fundId:id,sourceId:id,amount:positive,effectiveOn:day,reason:text,documentVersionId:id}).strict().parse(req.body);
        return {id:await centralCashDeposit(c,cipher,m,s,d)};
    }));
    app.post('/api/ledger/funds', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ companyId: id, name: text, kind: z.enum(['cash', 'petty']), holderId: id, chartId: id, currency, ...fundLimits, openingBalance: money.default('0'), openingEquityId: opt, effectiveOn: day }).strict().parse(req.body);
        need(m, 'fund_manage', d.companyId);
        if(d.kind==='cash')await lockCashFunds(c,d.companyId,d.currency);
        requireOk(m.state.users.some((u: any) => u.id === d.holderId && u.status === 'Active'), 422, 'invalidReference');
        const account = await chart(c, d.companyId, d.currency, d.chartId, 'asset');
        await checkFundLimits(c,d);
        requireOk(d.ceiling===null || L.units(d.openingBalance) <= L.units(d.ceiling), 422, 'amountMismatch');
        const key = randomUUID();
        await c.query('insert into ab.finance_funds(id,tenant_id,company_id,name,kind,holder_id,chart_id,currency,ceiling,threshold,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [key, s.tenant_id, d.companyId, d.name, d.kind, d.holderId, d.chartId, d.currency, d.ceiling, d.threshold, s.user_id]);
        if (L.units(d.openingBalance)) {
            const equity = await chart(c, d.companyId, d.currency, d.openingEquityId!, 'equity');
            await journal(c, cipher, s, d.companyId, d.effectiveOn, d.currency, 'fund-opening:' + key, [line(account, L.units(d.openingBalance)), line(equity, -L.units(d.openingBalance))], { fundId: key, explicitOpening: true });
        }
        await event(c, cipher, s, d.companyId, key, 'fund_created', null, d);
        return { id: key };
    }));
    app.post('/api/ledger/funds/:id/spend', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ itemId: id, amount: positive, reason: text, effectiveOn: day, documentVersionId: opt }).strict().parse(req.body), f = (await c.query('select * from ab.finance_funds where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(f && f.active, 404, 'notFound');
        need(m, 'petty_spend', f.company_id);
        requireOk(f.holder_id === s.user_id || financeRight(m, 'ledger_fund_manage', f.company_id));
        const it = await item(c, cipher, m, d.itemId, f.company_id), cash = await chart(c, f.company_id, f.currency, f.chart_id, 'asset'), expense = await resolve(c, f.company_id, f.currency, it.data.expenseId);
        requireOk(it.data.payment && expense.kind === 'expense' && await balance(c, f.chart_id) >= L.units(d.amount), 422, 'insufficientFund');
        if (d.documentVersionId)
            await evidence(c, m, f.company_id, d.documentVersionId, false);
        const key = await journal(c, cipher, s, f.company_id, d.effectiveOn, f.currency, 'petty:' + req.headers['idempotency-key'], [line(expense, L.units(d.amount)), line(cash, -L.units(d.amount))], { fundId: f.id, ...d });
        await recordFinancialDocument(c,cipher,s,f.company_id,key,'PV',{sourceKind:'cash_journal',fundId:f.id});
        const remaining = await balance(c, f.chart_id);
        if (f.threshold!=null && remaining < L.units(f.threshold))
            await notify(c, s, f.company_id, f.id, 'ledger:refill', 'refill:' + key);
        return { id: key, balance: L.money(remaining), refill: refillDue(f.ceiling,remaining) };
    }));
    app.post('/api/ledger/funds/:id/refill', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ sourceFundId: id, amount: positive, effectiveOn: day, reason: text }).strict().parse(req.body), f = (await c.query('select * from ab.finance_funds where id=$1', [id.parse(req.params.id)])).rows[0], source = (await c.query('select * from ab.finance_funds where id=$1', [d.sourceFundId])).rows[0]; requireOk(f && source && source.id !== f.id && source.company_id === f.company_id && source.currency === f.currency, 422, 'invalidReference'); need(m, 'fund_manage', f.company_id); await c.query('select id from ab.finance_funds where id=any($1::uuid[]) order by id for update',[[f.id,source.id]]); const remaining = await balance(c, f.chart_id), available = await balance(c, source.chart_id); requireOk(f.ceiling!=null,422,'fundTargetRequired'); requireOk(L.units(d.amount) === L.units(f.ceiling) - remaining && available >= L.units(d.amount), 422, 'amountMismatch'); return { id: await journal(c, cipher, s, f.company_id, d.effectiveOn, f.currency, 'refill:' + req.headers['idempotency-key'], [line(await chart(c, f.company_id, f.currency, f.chart_id), L.units(d.amount)), line(await chart(c, f.company_id, f.currency, source.chart_id), -L.units(d.amount))], { ...d, fundId: f.id, expense: false }) }; }));
    app.post('/api/ledger/journals', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ companyId: id, currency, effectiveOn: day, reason: text, costCentreId: id.optional(), lines: z.array(z.object({ chartId: id, debit: money, credit: money }).strict()).min(2).max(100) }).strict().parse(req.body); need(m, 'journal_create', d.companyId); return { id: await journal(c, cipher, s, d.companyId, d.effectiveOn, d.currency, 'manual:' + req.headers['idempotency-key'], d.lines.map(l => ({ ...l, companyId: d.companyId, currency: d.currency })), { reason: d.reason, manual: true, ...(d.costCentreId ? {costCentre:await costCentreSnapshot(c,cipher,d.companyId,d.costCentreId)} : {}) }, false) }; }));
    app.post('/api/ledger/journals/:id/post', route(async (c: any, m: any, s: any, req: any) => { const r = (await c.query('select * from ab.finance_journals where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(r, 404, 'notFound'); need(m, 'journal_approve', r.company_id);independentReview(m,s,r);
        if(r.source_key?.startsWith('central-cash-deposit:')){
            const deposit=cipher.open(r.payload_cipher).centralCashDeposit;
            requireOk(deposit&&r.status==='Draft',409,'invalidTransition');
            await postCentralCashDeposit(c,m,r,deposit);
        }
        if(!await options.postCashDraft?.(c,m,s,r,req.body))await post(c, s, r.id); await event(c, cipher, s, r.company_id, r.id, 'manual_journal_approved', { status: r.status }, { status: 'Posted' }); return { id: r.id }; }));
    app.post('/api/ledger/journals/:id/reverse', route(async (c: any, m: any, s: any, req: any) => {await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['cash-funding:'+id.parse(req.params.id)]);const d = z.object({ effectiveOn: day, reason: text }).strict().parse(req.body), r = (await c.query('select * from ab.finance_journals where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(r, 404, 'notFound'); need(m, 'journal_approve', r.company_id);requireOk(!(await c.query('select 1 from ab.vehicle_events where source_key=$1',['cash-funding-journal:'+r.id])).rowCount,409,'linkedFundingCorrectionRequired'); requireOk(cipher.open(r.payload_cipher).manual === true, 409, 'correctOriginalDocument'); return { id: await reverse(c, cipher, s, r.id, d.effectiveOn, d.reason) }; }));
    app.post('/api/ledger/cards', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ companyId: id, holderId: id, bankName: text, lastFour: z.string().regex(/^\d{4}$/), name: text, currency, dueDay: z.number().int().min(1).max(28), liabilityId: id }).strict().parse(req.body); need(m, 'cards', d.companyId); requireOk(m.state.users.some((u: any) => u.id === d.holderId && u.status === 'Active'), 422, 'invalidReference'); await chart(c, d.companyId, d.currency, d.liabilityId, 'liability'); const key = randomUUID(); await c.query('insert into ab.finance_cards(id,tenant_id,company_id,holder_id,bank_name,last_four,name,currency,due_day,liability_id,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [key, s.tenant_id, d.companyId, d.holderId, d.bankName, d.lastFour, d.name, d.currency, d.dueDay, d.liabilityId, s.user_id]); await event(c, cipher, s, d.companyId, key, 'card_created', null, d); return { id: key }; }));
    app.post('/api/ledger/cards/:id/charges', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ amount: positive, paidOn: day, reference: text, beneficiary: text, documentVersionId: opt, notes: z.string().max(2000).default(''), splits: z.array(z.object({ companyId: id, itemId: id, customerId: opt, vehicleId: opt, amount: positive, invoiceId: opt, dueToAccountId: opt, issuerDueFromAccountId: opt }).strict()).min(1).max(100) }).strict().parse(req.body), card = (await c.query('select * from ab.finance_cards where id=$1', [id.parse(req.params.id)])).rows[0];
        requireOk(card && card.active, 404, 'notFound');
        need(m, 'cards', card.company_id);
        requireOk(d.splits.reduce((n: bigint, r) => n + L.units(r.amount), 0n) === L.units(d.amount), 422, 'amountMismatch');
        if (d.documentVersionId)
            await evidence(c, m, card.company_id, d.documentVersionId, false);
        const key = randomUUID();
        await c.query('insert into ab.finance_card_charges(id,tenant_id,company_id,card_id,amount,currency,paid_on,reference,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [key, s.tenant_id, card.company_id, card.id, d.amount, card.currency, d.paidOn, d.reference, cipher.seal(d), s.user_id]);
        const result = [];
        for (const split of d.splits) {
            need(m, 'cards', split.companyId);
            company(m, split.companyId);
            if (split.customerId)
                await customer(c, m, split.customerId, split.companyId, split.vehicleId || undefined);
            else
                requireOk(!split.vehicleId && !split.invoiceId, 422, 'invalidReference');
            const it = await item(c, cipher, m, split.itemId, split.companyId), expense = await resolve(c, split.companyId, card.currency, it.data.expenseId);
            requireOk(it.data.payment,422,'documentItemNotAllowed');
            requireOk(expense.kind === 'expense', 422, 'accountMappingRequired');
            if (split.invoiceId) {
                const inv = (await invoices(c, { companyId: split.companyId, customerId: split.customerId, vehicleId: split.vehicleId, currency: card.currency })).find((x: any) => x.id === split.invoiceId && x.item_id === split.itemId);
                requireOk(inv && inv.customer_id === split.customerId && inv.vehicle_id === (split.vehicleId || null) && L.units(inv.amount) === L.units(split.amount), 422, 'invalidReference');
                requireOk(!(await c.query('select 1 from ab.finance_card_splits where invoice_id=$1', [split.invoiceId])).rowCount, 409, 'duplicate');
            }
            const sid = randomUUID();
            await c.query('insert into ab.finance_card_splits(id,tenant_id,company_id,charge_id,item_id,customer_id,vehicle_id,amount,invoice_id,completed_by,completed_at,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [sid, s.tenant_id, split.companyId, key, it.id, split.customerId || null, split.vehicleId || null, split.amount, split.invoiceId || null, split.invoiceId ? s.user_id : null, split.invoiceId ? new Date() : null, s.user_id]);
            if (split.companyId === card.company_id)
                await journal(c, cipher, s, card.company_id, d.paidOn, card.currency, 'card:' + sid, [line(expense, L.units(split.amount)), line(await chart(c, card.company_id, card.currency, card.liability_id, 'liability'), -L.units(split.amount))], { chargeId: key, splitId: sid });
            else {
                const dueTo = await chart(c, split.companyId, card.currency, split.dueToAccountId!, 'liability'), dueFrom = await chart(c, card.company_id, card.currency, split.issuerDueFromAccountId!, 'asset');
                for (const a of [dueTo, dueFrom])
                    requireOk(a.definition_id && (await c.query('select eliminate from ab.finance_accounts where id=$1', [a.definition_id])).rows[0]?.eliminate, 422, 'intercompanyMappingRequired');
                await journal(c, cipher, s, split.companyId, d.paidOn, card.currency, 'card-beneficiary:' + sid, [line(expense, L.units(split.amount)), line(dueTo, -L.units(split.amount))], { chargeId: key, splitId: sid, intercompany: true, otherCompanyId: card.company_id });
                await journal(c, cipher, s, card.company_id, d.paidOn, card.currency, 'card-issuer:' + sid, [line(dueFrom, L.units(split.amount)), line(await chart(c, card.company_id, card.currency, card.liability_id, 'liability'), -L.units(split.amount))], { chargeId: key, splitId: sid, intercompany: true, otherCompanyId: split.companyId });
            }
            if (split.customerId && !split.invoiceId)
                await notify(c, s, split.companyId, sid, 'ledger:missing_invoice', 'missing-invoice:' + sid);
            result.push({ id: sid, missingInvoice: !!split.customerId && !split.invoiceId });
        }
        await event(c, cipher, s, card.company_id, key, 'card_charge_recorded', null, d);
        return { id: key, splits: result };
    }));
    app.post('/api/ledger/card-splits/:id/invoice', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ invoiceId: id }).strict().parse(req.body), r = (await c.query('select s.*,ch.currency from ab.finance_card_splits s join ab.finance_card_charges ch on ch.id=s.charge_id where s.id=$1 for update of s', [id.parse(req.params.id)])).rows[0]; requireOk(r && r.customer_id && !r.invoice_id, 409, 'invalidTransition'); need(m, 'cards', r.company_id); const i = (await invoices(c, { companyId: r.company_id, customerId: r.customer_id, vehicleId: r.vehicle_id, currency: r.currency })).find((x: any) => x.id === d.invoiceId && x.item_id === r.item_id); requireOk(i && i.customer_id === r.customer_id && i.vehicle_id === r.vehicle_id && L.units(i.amount) === L.units(r.amount), 422, 'amountMismatch'); requireOk(!(await c.query('select 1 from ab.finance_card_splits where invoice_id=$1', [i.id])).rowCount, 409, 'duplicate'); await c.query('update ab.finance_card_splits set invoice_id=$2,completed_by=$3,completed_at=now()where id=$1', [r.id, i.id, s.user_id]); await fact(c, cipher, s, r.company_id, s.user_id, 'missing_invoice_completed', 'card-invoice:' + r.id, r.amount, { createdAt: r.created_at, completedAt: new Date().toISOString(), invoiceId: i.id }); await event(c, cipher, s, r.company_id, r.id, 'card_invoice_completed', null, d); return { id: r.id }; }));
    app.post('/api/ledger/cards/:id/statements', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ periodFrom: day, periodTo: day, openingBalance: money, closingBalance: money, documentVersionId: id, lines: z.array(z.object({ date: day, amount: z.string().refine(x => {
                    try {
                        return L.units(x) !== 0n;
                    }
                    catch {
                        return false;
                    }
                }), reference: z.string().max(200) }).strict()).min(1).max(1000) }).strict().parse(req.body), card = (await c.query('select * from ab.finance_cards where id=$1', [id.parse(req.params.id)])).rows[0];
        requireOk(card, 404, 'notFound');
        need(m, 'statement_upload', card.company_id);
        requireOk(d.periodTo >= d.periodFrom && d.lines.every(l => l.date >= d.periodFrom && l.date <= d.periodTo) && L.units(d.openingBalance) + d.lines.reduce((n: bigint, l) => n + L.units(l.amount), 0n) === L.units(d.closingBalance), 422, 'statementBalanceMismatch');
        await evidence(c, m, card.company_id, d.documentVersionId, false);
        const key = randomUUID(), source = sha(JSON.stringify(d));
        await c.query('insert into ab.finance_statements(id,tenant_id,company_id,card_id,period_from,period_to,opening_balance,closing_balance,source_hash,document_version_id,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [key, s.tenant_id, card.company_id, card.id, d.periodFrom, d.periodTo, d.openingBalance, d.closingBalance, source, d.documentVersionId, s.user_id]);
        let n = 0;
        for (const l of d.lines)
            await c.query('insert into ab.finance_statement_lines(id,tenant_id,statement_id,line_no,effective_on,amount,reference)values($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), s.tenant_id, key, ++n, l.date, l.amount, l.reference]);
        await event(c, cipher, s, card.company_id, key, 'card_statement_uploaded', null, { ...d, lines: d.lines.length });
        return { id: key, ocr: false, status: 'Review' };
    }));
    app.post('/api/ledger/card-statements/:id/match', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ pairs: z.array(z.object({ lineId: id, chargeId: opt, voucherId: opt }).strict().refine(x => !!x.chargeId !== !!x.voucherId)).min(1).max(1000) }).strict().parse(req.body), st = (await c.query('select * from ab.finance_statements where id=$1', [id.parse(req.params.id)])).rows[0];
        requireOk(st?.card_id && st.status === 'Review', 409, 'invalidTransition');
        need(m, 'reconcile', st.company_id);
        for (const pair of d.pairs) {
            const l = (await c.query('select * from ab.finance_statement_lines where id=$1 and statement_id=$2', [pair.lineId, st.id])).rows[0];
            requireOk(l, 422, 'invalidReference');
            let amount: bigint, date: string;
            if (pair.chargeId) {
                const ch = (await c.query('select * from ab.finance_card_charges where id=$1 and card_id=$2', [pair.chargeId, st.card_id])).rows[0];
                requireOk(ch, 422, 'invalidReference');
                amount = L.units(ch.amount);
                date = ch.paid_on.toISOString().slice(0, 10);
            }
            else {
                const v = (await c.query("select v.*,o.effective_on from ab.finance_vouchers v join ab.finance_card_settlements x on x.voucher_id=v.id join ab.finance_operations o on o.id=v.operation_id where v.id=$1 and x.card_id=$2 and v.status='Paid'", [pair.voucherId, st.card_id])).rows[0];
                requireOk(v, 422, 'invalidReference');
                need(m, 'reconcile', v.company_id);
                amount = -L.units(v.amount);
                date = v.effective_on.toISOString().slice(0, 10);
            }
            requireOk((amount > 0n) === (L.units(l.amount) > 0n) && date === l.effective_on.toISOString().slice(0, 10), 422, 'amountMismatch');
            await c.query('insert into ab.finance_card_matches(id,tenant_id,statement_id,line_id,charge_id,voucher_id,created_by)values($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), s.tenant_id, st.id, l.id, pair.chargeId || null, pair.voucherId || null, s.user_id]);
            const matched = L.units((await c.query('select coalesce(sum(coalesce(ch.amount,-v.amount)),0)::text amount from ab.finance_card_matches x left join ab.finance_card_charges ch on ch.id=x.charge_id left join ab.finance_vouchers v on v.id=x.voucher_id where x.line_id=$1', [l.id])).rows[0].amount);
            requireOk((matched < 0n ? -matched : matched) <= (L.units(l.amount) < 0n ? -L.units(l.amount) : L.units(l.amount)), 422, 'amountMismatch');
        }
        await event(c, cipher, s, st.company_id, st.id, 'card_statement_matched', null, d);
        return { matched: d.pairs.length };
    }));
    app.post('/api/ledger/card-statements/:id/approve', route(async (c: any, m: any, s: any, req: any) => { const st = (await c.query('select * from ab.finance_statements where id=$1 for update', [id.parse(req.params.id)])).rows[0]; requireOk(st?.card_id && st.status === 'Review', 409, 'invalidTransition'); need(m, 'reconcile', st.company_id); requireOk(!(await c.query('select 1 from ab.finance_statement_lines l where statement_id=$1 and not exists(select 1 from ab.finance_card_matches x where x.line_id=l.id)', [st.id])).rowCount, 409, 'unresolvedDifference'); requireOk(!(await c.query("select 1 from ab.finance_vouchers v join ab.finance_card_settlements x on x.voucher_id=v.id join ab.finance_operations o on o.id=v.operation_id where x.card_id=$1 and v.status='Paid'and o.effective_on between $2 and $3 and not exists(select 1 from ab.finance_card_matches mt where mt.voucher_id=v.id and mt.statement_id=$4)", [st.card_id, st.period_from, st.period_to, st.id])).rowCount, 409, 'unresolvedDifference'); requireOk(!(await c.query('select 1 from ab.finance_card_splits sp join ab.finance_card_charges ch on ch.id=sp.charge_id where ch.card_id=$1 and ch.paid_on between $2 and $3 and sp.customer_id is not null and sp.invoice_id is null', [st.card_id, st.period_from, st.period_to])).rowCount, 409, 'missingInvoices'); await c.query("update ab.finance_statements set status='Approved',approved_by=$2 where id=$1", [st.id, s.user_id]); await event(c, cipher, s, st.company_id, st.id, 'card_reconciliation_approved', null, { approved: true }); return { id: st.id }; }));
    app.post('/api/ledger/card-statements/:id/vouchers', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ itemId: id }).strict().parse(req.body), st = (await c.query('select * from ab.finance_statements where id=$1', [id.parse(req.params.id)])).rows[0];
        requireOk(st?.card_id && st.status === 'Approved' && st.period_from.toISOString().slice(8, 10) === '01', 409, 'invalidTransition');
        const card = (await c.query('select * from ab.finance_cards where id=$1', [st.card_id])).rows[0];
        need(m, 'card_settle', st.company_id);
        const splitRows = (await c.query('select sp.*,ch.paid_on,ch.payload_cipher charge_payload from ab.finance_card_splits sp join ab.finance_card_charges ch on ch.id=sp.charge_id where ch.card_id=$1 and ch.paid_on between $2 and $3', [card.id, st.period_from, st.period_to])).rows, grouped = new Map<string, any[]>();
        for (const row of splitRows) {
            need(m, 'card_settle', row.company_id);
            grouped.set(row.company_id, [...(grouped.get(row.company_id) || []), row]);
        }
        const result = [];
        for (const [co, rows] of grouped) {
            const amount = L.money(rows.reduce((n: bigint, r: any) => n + L.units(r.amount), 0n));
            const details: any = { alreadyAccrued: true, cardId: card.id, statementId: st.id, issuerCompanyId: card.company_id, payableOverrideId: card.liability_id };
            if (co !== card.company_id) {
                const source = cipher.open(rows[0].charge_payload), first = source.splits.find((x: any) => x.companyId === co);
                requireOk(rows.every(r => { const x = cipher.open(r.charge_payload).splits.find((x: any) => x.companyId === co); return x.dueToAccountId === first.dueToAccountId && x.issuerDueFromAccountId === first.issuerDueFromAccountId; }), 422, 'inconsistentIntercompanyMapping');
                details.payableOverrideId = first.dueToAccountId;
                details.issuerDueFromAccountId = first.issuerDueFromAccountId;
                details.issuerLiabilityId = card.liability_id;
            }
            const v = await voucher(c, m, s, { companyId: co, itemId: d.itemId, amount, currency: card.currency, issuedOn: today(), beneficiary: card.bank_name, reason: 'Card monthly settlement', sourceKey: 'card:' + card.id + ':' + st.period_from.toISOString().slice(0, 7) + ':' + co }, details);
            await c.query('insert into ab.finance_card_settlements(id,tenant_id,company_id,card_id,month,voucher_id,amount,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), s.tenant_id, co, card.id, st.period_from, v.id, amount, s.user_id]);
            result.push(v);
        }
        return { vouchers: result };
    }));
    app.post('/api/ledger/intercompany', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ companyId: id, toCompanyId: id, toBankAccountId: id, itemId: id, amount: positive, currency, effectiveOn: day, sourceDueFromId: id, destinationDueToId: id, reason: text }).strict().parse(req.body);
        for (const co of [d.companyId, d.toCompanyId])
            need(m, 'intercompany', co);
        requireOk(d.companyId !== d.toCompanyId, 422, 'invalidReference');
        const b = m.bank.list().find((b: any) => b.id === d.toBankAccountId && b.companyId === d.toCompanyId && b.status === 'Active' && b.currency === d.currency);
        requireOk(b, 422, 'inactiveBank');
        const a = await chart(c, d.companyId, d.currency, d.sourceDueFromId, 'asset'), liability = await chart(c, d.toCompanyId, d.currency, d.destinationDueToId, 'liability');
        for (const account of [a, liability])
            requireOk(account.definition_id && (await c.query('select eliminate from ab.finance_accounts where id=$1', [account.definition_id])).rows[0]?.eliminate, 422, 'intercompanyMappingRequired');
        const v = await voucher(c, m, s, { companyId: d.companyId, itemId: d.itemId, amount: d.amount, currency: d.currency, issuedOn: d.effectiveOn, beneficiary: b.accountName, reason: d.reason, sourceKey: 'intercompany:' + req.headers['idempotency-key'] }, { expenseOverrideId: a.id, intercompany: true });
        const key = randomUUID();
        await c.query('insert into ab.finance_intercompany(id,tenant_id,company_id,to_company_id,to_bank_account_id,voucher_id,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)', [key, s.tenant_id, d.companyId, d.toCompanyId, b.id, v.id, cipher.seal(d), s.user_id]);
        return { id: key, voucher: v };
    }));
    app.post('/api/ledger/intercompany/:id/deposit', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ effectiveOn: day, bankConfirmation: text, documentVersionId: id }).strict().parse(req.body), r = (await c.query('select x.*,v.status voucher_status,v.amount,v.currency,v.cheque_id from ab.finance_intercompany x join ab.finance_vouchers v on v.id=x.voucher_id where x.id=$1 for update of x', [id.parse(req.params.id)])).rows[0];
        requireOk(r && r.state === 'Pending' && r.voucher_status === 'Paid', 409, 'sourceChequeNotCleared');
        for (const co of [r.company_id, r.to_company_id])
            need(m, 'intercompany', co);
        await evidence(c, m, r.to_company_id, d.documentVersionId);
        const details = cipher.open(r.payload_cipher), op = await bankPosting(c, cipher, m, s, { companyId: r.to_company_id, bankAccountId: r.to_bank_account_id, kind: 'receipt', amount: r.amount, currency: r.currency, effectiveOn: d.effectiveOn, counterpartId: details.destinationDueToId, reference: 'intercompany:' + r.id, reason: d.bankConfirmation, integrationRefs: { intercompanyId: r.id, sourceChequeId: r.cheque_id } });
        await c.query("update ab.finance_intercompany set state='Deposited',receipt_operation_id=$2 where id=$1", [r.id, op]);
        await event(c, cipher, s, r.to_company_id, r.id, 'intercompany_deposited', null, { operationId: op, ...d });
        return { id: r.id, operationId: op };
    }));
    registerAccountingImports(app,route,cipher,async(c,m,s,co,type,values,apply)=>{
        const parsed=z.object({amount:positive,currency}).parse(values);
        const {amount,currency:cur}=parsed;
        if(type==='deposit'){
            const d=depositSchema.parse({companyId:co,amount,currency:cur,bankAccountId:values.bankAccountId,
                documentVersionId:values.documentVersionId,effectiveOn:values.effectiveOn,reference:values.sourceKey});
            const refs=values.receiptReferences.split(';').map(ref=>ref.trim()).filter(Boolean);
            requireOk(refs.length<=100&&new Set(refs.map(originalReference)).size===refs.length,422,'invalidReceiptReferences');
            const receiptIds:string[]=[];
            for(const ref of refs){
                const imported=await importedReference(c,co,'receipt',ref);
                if(imported){receiptIds.push(...imported.ids);continue;}
                const rows=(await c.query(`select id from ab.finance_receipts where company_id=$1 and currency=$2 and kind='cash'
                    and (id::text=$3 or receipt_number::text=$3 or reference=$3) limit 2`,[co,cur,ref])).rows;
                requireOk(rows.length===1,422,'unmatchedReceipt');
                receiptIds.push(rows[0].id);
            }
            requireOk(receiptIds.length<=100&&new Set(receiptIds).size===receiptIds.length,422,'invalidReceiptReferences');
            if(apply){const r=await createDeposit(c,m,s,d,receiptIds);return {ids:[r.id],status:r.status};}
            requireOk(d.effectiveOn<=today(),422,'invalidDate');
            requireOk(m.bank.list().some((bank:any)=>bank.id===d.bankAccountId&&bank.companyId===co&&bank.currency===cur&&bank.status==='Active'),422,'inactiveBank');
            await evidence(c,m,co,d.documentVersionId,false);
            await depositReceiptAllocations(c,s,d,receiptIds);
            const previous=(await c.query("select payload_cipher from ab.finance_deposits where company_id=$1 and status<>'Rejected'",[co])).rows;
            requireOk(!previous.some((entry:any)=>originalReference(cipher.open(entry.payload_cipher).reference||'')===originalReference(d.reference)),409,'duplicate');
            return;
        }
        let customerId:string|undefined;
        if(type==='receipt'||values.customerNumber){
            const customerNumber=z.string().regex(/^\d{1,15}$/).parse(values.customerNumber);
            const client=(await c.query("select id,company_id from ab.customers where file_number=$1 and status='Active'",[customerNumber])).rows[0];
            requireOk(client&&customerCan(m,'view',client.company_id),422,'unmatchedCustomer');
            customerId=client.id;
        }
        let itemId:string|undefined,vehicleId:string|null=null,targetInvoiceId:string|undefined;
        if(type==='receipt'&&values.invoiceReference){
            const matches=(await c.query(`select i.id from ab.vehicle_invoices i join ab.finance_invoice_links l
                on l.invoice_id=i.id and l.company_id=i.company_id
                where i.company_id=$1 and i.customer_id=$2 and i.currency=$3
                and (i.id::text=$4 or i.invoice_number::text=$4 or l.source_key=$4) limit 2`,[co,customerId,cur,values.invoiceReference])).rows;
            requireOk(matches.length===1,422,'unmatchedInvoice');
            const invoiceId=matches[0].id;
            const bill=(await invoices(c,{companyId:co,customerId,invoiceIds:[invoiceId]}))[0];
            requireOk(bill&&L.units(amount)<=L.units(bill.outstanding),422,'invalidTargetInvoice');
            itemId=bill.item_id;targetInvoiceId=invoiceId;vehicleId=bill.vehicle_id||null;
        }
        if(values.itemCode){
            const candidate=await importItem(c,cipher,values.itemCode);
            requireOk(candidate&&(!itemId||candidate.id===itemId),422,'unmatchedItem');
            itemId=candidate.id;
        }
        requireOk(itemId,422,'unmatchedItem');
        const definition=await item(c,cipher,m,itemId,co);
        if(type==='voucher'){
            requireOk(definition.data.payment,422,'documentItemNotAllowed');
            const d=voucherSchema.parse({companyId:co,itemId,customerId,amount,currency:cur,issuedOn:values.issuedOn,
                beneficiary:values.beneficiary,reason:values.reason,sourceKey:'import-voucher:'+sha(originalReference(values.sourceKey))});
            await open(c,co,d.issuedOn);
            if(customerId)await customer(c,m,customerId,co);
            if(apply){const r=await voucher(c,m,s,d,{originalReference:values.sourceKey,oldNumber:values.oldNumber||undefined});return {ids:[r.id],status:r.status};}
            return;
        }
        requireOk(definition.data.receipt,422,'documentItemNotAllowed');
        const d=collection.parse({companyId:co,customerId,vehicleId,currency:cur,receivedOn:values.receivedOn,
            method:'cash',mode:'manual',amount,items:[{itemId,amount}],targetInvoiceId});
        requireOk(d.receivedOn<=today(),422,'invalidDate');
        await open(c,co,d.receivedOn);
        const deferred=await financialApproval(c,cipher,m,co,'deposit-allocation');
        if(!deferred)await customer(c,m,customerId!,co,vehicleId||undefined);
        if(await financialApproval(c,cipher,m,co,'priority'))
            requireOk(!(await priorityPolicy(c,cipher,co,m))?.enabled,409,'allocationPolicyReview');
        if(!apply)return;
        let result;
        if(deferred){
            const plan=await depositAllocationPlan(c,m,{companyId:co,customerId:customerId!,receivedOn:d.receivedOn,
                currency:z.literal('AED').parse(cur),amount,mode:'manual',...(targetInvoiceId?{invoiceId:targetInvoiceId}:{itemId})});
            requireOk(plan.receipts.length>0&&L.units(plan.unallocated)===0n,422,'invalidTargetInvoice');
            result=await collect(c,m,s,{...d,originalReference:values.sourceKey,oldNumber:values.oldNumber||undefined},false,plan.receipts,true);
        }else result=await collect(c,m,s,{...d,originalReference:values.sourceKey,oldNumber:values.oldNumber||undefined});
        return {ids:result.receipts.map((receipt:any)=>receipt.id),status:deferred?'Pending':'Cleared'};
    });
    app.post('/api/ledger/invoice-imports', route(async (c: any, m: any, s: any, req: any) => {
        requireImportOwner(m);
        const d = z.object({ companyId: id, name: z.string().min(1).max(200), format: z.enum(['csv', 'xlsx']), base64: z.string().min(4).max(7000000), mapping: z.object({ oldNumber:z.string().max(100).optional(),sourceKey: text, customerNumber: text, vehicleNumber: z.string().max(100).default(''), plate: z.string().max(100).default(''), itemCode: text, amount: text, currency: text, dueOn: text }).strict() }).strict().parse(req.body);
        need(m, 'invoice_import', d.companyId);
        const bytes = Buffer.from(d.base64, 'base64');
        requireOk(bytes.length <= 5e6 && bytes.toString('base64') === d.base64, 422, 'invalidFile');
        const records = d.format === 'csv' ? Csv.csv(bytes.toString('utf8'), d.mapping.sourceKey) : await customerSpreadsheet(bytes, d.mapping.sourceKey);
        requireOk(records.length > 0 && records.length <= 1000, 422, 'importLimit');
        await accountingImportLock(c,s);
        const hash=sha(bytes);
        const previous=(await c.query('select id,status,payload_cipher from ab.finance_invoice_imports where company_id=$1 and source_hash=$2',[d.companyId,hash])).rows[0];
        if(previous?.status==='Preview'){
            const saved=cipher.open(previous.payload_cipher);
            requireOk(JSON.stringify(saved.mapping)===JSON.stringify(d.mapping),409,'importMappingConflict');
            return {id:previous.id,rows:saved.rows,originalStoredEncrypted:true};
        }
        const rows = [], seen = new Set();
        for (let n = 0; n < records.length; n++) {
            const r = records[n], value: any = Object.fromEntries(Object.entries(d.mapping).map(([k, v]) => [k, v ? r[v] : '']));
            let error = '';
            try {
                const it = await importItem(c,cipher,value.itemCode), cu = (await c.query('select * from ab.customers where file_number=$1 and status=\'Active\'', [String(value.customerNumber).match(/^\d{1,15}$/) ? value.customerNumber : '0'])).rows[0];
                requireOk(it && cu && customerCan(m, 'view', cu.company_id), 422, 'unmatchedCustomerOrItem');
                let vid = null;
                if (value.vehicleNumber) {
                    const v = (await c.query('select * from ab.vehicles where file_number=$1 and company_id=$2 and customer_id=$3', [/^\d{1,15}$/.test(value.vehicleNumber) ? value.vehicleNumber : '0', d.companyId, cu.id])).rows[0];
                    requireOk(v, 422, 'unmatchedVehicle');
                    if (value.plate)
                        requireOk(normalize(cipher.open(v.payload_cipher).plate || '') === normalize(value.plate), 422, 'unmatchedPlate');
                    vid = v.id;
                }
                else
                    requireOk(!value.plate, 422, 'vehicleNumberRequiredForPlate');
                Object.assign(value, { companyId: d.companyId, customerId: cu.id, vehicleId: vid, itemId: it.id, issuedOn: today() });
                const parsed = invoiceSchema.parse({ companyId: d.companyId, customerId: cu.id, vehicleId: vid, itemId: it.id, issuedOn: today(), dueOn: value.dueOn, currency: value.currency, amount: value.amount, sourceKey: value.sourceKey });
                const itemRow = await item(c, cipher, m, it.id, d.companyId);
                requireOk(itemRow.data.invoice && itemRow.data.methods.includes('bulk'), 403, 'denied');
                if (seen.has(value.sourceKey) || await historicalReference(c,d.companyId,'invoice',value.sourceKey) || (await c.query('select 1 from ab.finance_invoice_links where company_id=$1 and source_key=$2', [d.companyId, value.sourceKey])).rowCount)
                    error = 'duplicate';
                seen.add(value.sourceKey);
                const oldNumber=String(value.oldNumber||r.oldNumber||'');
                rows.push({ line: n + 1, data: oldNumber?{...parsed,oldNumber}:parsed, error });
            }
            catch (e: any) {
                rows.push({ line: n + 1, error: e instanceof ApiError ? e.code || 'unmatched' : 'invalidRow', original: value });
            }
        }
        if(previous?.status==='Completed')return {id:previous.id,rows,completed:true,result:cipher.open(previous.payload_cipher).result};
        const key=randomUUID(), payload=cipher.seal({name:d.name,format:d.format,originalBase64:d.base64,mapping:d.mapping,rows});
        await c.query('insert into ab.finance_invoice_imports(id,tenant_id,company_id,source_hash,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6)', [key, s.tenant_id, d.companyId, hash, payload, s.user_id]);
        await event(c, cipher, s, d.companyId, key, 'invoice_import_preview', null, { sourceHash: hash, rows: rows.length });
        return { id: key, rows, originalStoredEncrypted: true };
    }));
    app.post('/api/ledger/invoice-imports/:id/commit', route(async (c: any, m: any, s: any, req: any) => {
        requireImportOwner(m);
        await accountingImportLock(c,s);
        const r = (await c.query('select * from ab.finance_invoice_imports where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(r?.status === 'Preview', 409, 'invalidTransition');
        need(m, 'invoice_import', r.company_id);
        need(m, 'invoice_create', r.company_id);
        const d = cipher.open(r.payload_cipher);
        requireOk(!d.type,404,'notFound');
        const result = { created: [] as any[], duplicate: 0, rejected: 0, rows:[] as any[] };
        for (const row of d.rows) {
            if (row.error) {
                if (row.error === 'duplicate')
                    result.duplicate++;
                else
                    result.rejected++;
                continue;
            }
            if (await historicalReference(c,r.company_id,'invoice',row.data.sourceKey)||(await c.query('select 1 from ab.finance_invoice_links where company_id=$1 and source_key=$2', [r.company_id, row.data.sourceKey])).rowCount) {
                result.duplicate++;
                result.rows.push({line:row.line,reference:row.data.sourceKey,error:'duplicate'});
                continue;
            }
            await c.query('savepoint invoice_import_row');
            try{result.created.push(await invoice(c,cipher,m,s,{...row.data,mode:'bulk'}));}
            catch(error){
                await c.query('rollback to savepoint invoice_import_row');
                if(!(error instanceof ApiError)||error.status>=500)throw error;
                if(error.code==='duplicate')result.duplicate++;else result.rejected++;
                result.rows.push({line:row.line,reference:row.data.sourceKey,error:error.code});
            }
            await c.query('release savepoint invoice_import_row');
        }
        if(result.created.length)await recordBatch(c,s,'invoice',r.id);
        await c.query("update ab.finance_invoice_imports set status='Completed',payload_cipher=$2 where id=$1", [r.id,cipher.seal({...d,result})]);
        await event(c, cipher, s, r.company_id, r.id, 'invoice_import_committed', null, result);
        return result;
    }));
    app.get('/api/ledger/invoice-imports/:id/source', route(async (c: any, m: any, s: any, req: any) => { requireImportOwner(m); const r = (await c.query('select * from ab.finance_invoice_imports where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(r, 404, 'notFound'); need(m, 'invoice_import', r.company_id); const d = cipher.open(r.payload_cipher); await event(c, cipher, s, r.company_id, r.id, 'invoice_import_source_read', null, { sourceHash: r.source_hash }); return { name: d.name, base64: d.originalBase64 }; }));
    app.get('/api/ledger/statements/:id', route(async (c: any, m: any, s: any, req: any) => { const st = (await c.query('select * from ab.finance_statements where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(st, 404, 'notFound'); need(m, 'reconcile', st.company_id); requireOk(financeRight(m,'finance_sensitive',st.company_id)); const lines = (await c.query('select * from ab.finance_statement_lines where statement_id=$1 order by line_no', [st.id])).rows; const charges = st.card_id ? (await c.query('select ch.* from ab.finance_card_charges ch where ch.card_id=$1 and ch.paid_on between $2 and $3', [st.card_id, st.period_from, st.period_to])).rows : []; const matches = st.card_id ? (await c.query('select line_id,charge_id,voucher_id from ab.finance_card_matches where statement_id=$1', [st.id])).rows : []; const entries = st.bank_account_id ? (await c.query("select e.*,coalesce(o.effective_on,j.effective_on)effective_on from ab.finance_entries e left join ab.finance_operations o on o.id=e.operation_id left join ab.finance_journals j on j.id=e.journal_id where e.bank_account_id=$1 and(o.status='Approved'or j.status='Posted')and coalesce(o.effective_on,j.effective_on)between $2 and $3", [st.bank_account_id, st.period_from, st.period_to])).rows : []; const paymentVouchers = st.card_id ? (await c.query("select v.id,v.company_id,v.amount,o.effective_on from ab.finance_vouchers v join ab.finance_card_settlements x on x.voucher_id=v.id join ab.finance_operations o on o.id=v.operation_id where x.card_id=$1 and v.status='Paid'and o.effective_on between $2 and $3", [st.card_id, st.period_from, st.period_to])).rows.filter((x: any) => financeRight(m, 'ledger_view', x.company_id)) : []; const hidden=await hiddenFinancialSources(c,m,[st.company_id],cipher);requireOk(![...entries,...charges,...paymentVouchers].some((r:any)=>[r.id,r.operation_id,r.journal_id].some(id=>hidden.has(id))),403,'denied');return { statement: st, lines, entries, paymentVouchers, charges: charges.map((x: any) => ({ ...x, payload_cipher: undefined })), matches, ocr: false, manualReviewAvailable: true }; }));
    async function closeReview(c: any, co: string, month: string) {
        const end = new Date(month + 'T00:00:00Z');
        end.setUTCMonth(end.getUTCMonth() + 1);
        const until = end.toISOString().slice(0, 10), problems: any = {};
        const count = async (name: string, sql: string, params: any[]) => {
            const n = Number((await c.query(sql, params)).rows[0].n);
            if (n)
                problems[name] = n;
        };
        await count('unpostedJournals', "select count(*)n from ab.finance_journals where company_id=$1 and effective_on<$2 and status='Draft'", [co, until]);
        await count('pendingVouchers', "select count(*)n from ab.finance_vouchers where company_id=$1 and issued_on<$2 and status in('Pending','Approved')", [co, until]);
        await count('pendingDeposits', "select count(*)n from ab.finance_deposits where company_id=$1 and effective_on<$2 and status='Review'", [co, until]);
        await count('openCustody', 'select count(*)n from(select holder_id,currency from ab.finance_custody_moves where company_id=$1 and effective_on<$2 group by holder_id,currency having sum(amount)<>0)x', [co, until]);
        await count('openCheques', "select count(*)n from ab.finance_cheques where company_id=$1 and issued_on<$2 and status not in('Collected','Returned','Cancelled')", [co, until]);
        await count('bankReconciliationRequired', "select count(*)n from ab.bank_accounts b where b.company_id=$1 and b.status='Active' and not exists(select 1 from ab.finance_statements s where s.bank_account_id=b.id and s.status='Approved'and s.period_from<=$2 and s.period_to>=($3::date-1))", [co, month, until]);
        await count('pendingBankOperations', "select count(*)n from ab.finance_operations where company_id=$1 and effective_on<$2 and status='Draft'", [co, until]);
        await count('missingCustomerInvoices', 'select count(*)n from ab.finance_card_splits s join ab.finance_card_charges ch on ch.id=s.charge_id where s.company_id=$1 and ch.paid_on<$2 and s.customer_id is not null and s.invoice_id is null', [co, until]);
        await count('unsettledIntercompany', "select count(*)n from ab.finance_intercompany x join ab.finance_vouchers v on v.id=x.voucher_id where(x.company_id=$1 or x.to_company_id=$1)and v.issued_on<$2 and x.state<>'Deposited'", [co, until]);
        await count('unreconciledCards', "select count(*)n from ab.finance_cards ca where ca.company_id=$1 and ca.active and exists(select 1 from ab.finance_card_charges ch where ch.card_id=ca.id and ch.paid_on>=$2 and ch.paid_on<$3)and not exists(select 1 from ab.finance_statements st where st.card_id=ca.id and st.status='Approved'and st.period_from<=$2 and st.period_to>=($3::date-1))", [co, month, until]);
        await count('unpostedInvoiceAdjustments', "select count(*)n from ab.vehicle_invoice_adjustments a join ab.finance_invoice_links l on l.invoice_id=a.invoice_id where a.company_id=$1 and a.created_at::date<$2 and not exists(select 1 from ab.finance_journals j where j.company_id=a.company_id and j.status='Posted'and j.source_key='credit:'||a.id::text)", [co, until]);
        await count('unclassifiedInvoices', "select count(*)n from ab.vehicle_invoices i where i.company_id=$1 and i.created_at::date<$2 and not exists(select 1 from ab.finance_invoice_links l where l.invoice_id=i.id)", [co, until]);
        return { companyId: co, month, problems, canClose: Object.keys(problems).length === 0 };
    }
    app.get('/api/ledger/closing-review', route(async (c: any, m: any, s: any, req: any) => { const q = z.object({ companyId: id, month: day.refine(x => x.endsWith('-01')) }).strict().parse(req.query); need(m, 'close', q.companyId); return closeReview(c, q.companyId, q.month); }));
    app.post('/api/ledger/close', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ companyId: id, month: day.refine(x => x.endsWith('-01')), confirm: z.literal(true) }).strict().parse(req.body); need(m, 'close', d.companyId); requireOk(d.month < today().slice(0, 7) + '-01', 422, 'periodNotEnded'); const report = await closeReview(c, d.companyId, d.month); requireOk(report.canClose, 409, 'closingChecklistIncomplete'); const key = randomUUID(); await c.query('insert into ab.finance_periods(id,tenant_id,company_id,month,closed_by,report_cipher,created_by)values($1,$2,$3,$4,$5,$6,$5)', [key, s.tenant_id, d.companyId, d.month, s.user_id, cipher.seal(report)]); await event(c, cipher, s, d.companyId, key, 'financial_period_closed', null, report); return { id: key, ...report }; }));
    app.post('/api/ledger/group-close', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ companyIds: z.array(id).min(1), month: day.refine(x => x.endsWith('-01')), confirm: z.literal(true) }).strict().parse(req.body);
        const cos = [...new Set(d.companyIds)];
        const activeCompanyIds=m.state.companies.filter((co:any)=>co.status==='Active').map((co:any)=>co.id);requireOk(cos.length===activeCompanyIds.length&&activeCompanyIds.every((co:string)=>cos.includes(co)),422,'allActiveCompaniesRequired');
        for (const co of cos) {
            need(m, 'group_close', co);
            requireOk((await c.query('select 1 from ab.finance_periods where company_id=$1 and month=$2', [co, d.month])).rowCount, 409, 'companyNotClosed');
            requireOk((await closeReview(c, co, d.month)).canClose, 409, 'closingChecklistIncomplete');
        }
        const key = randomUUID();
        await c.query('insert into ab.finance_group_closings(id,tenant_id,month,companies,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6)', [key, s.tenant_id, d.month, cos, cipher.seal({ companyIds: cos, month: d.month }), s.user_id]);
        return { id: key };
    }));
    app.post('/api/ledger/recurring/run', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ companyId: id }).strict().parse(req.body); need(m, 'invoice_create', d.companyId); return recurringFinancial(c, cipher, m, s, d.companyId); }));
    app.post('/api/ledger/reminders/run', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ companyId: id }).strict().parse(req.body);
        need(m, 'configure', d.companyId);
        return financialReminders(c, cipher, s, d.companyId);
    }));
    app.get('/api/ledger/events', route(async (c: any, m: any, s: any, req: any) => { const co = id.parse(req.query.companyId); need(m, 'audit', co); return { rows: (await c.query("select * from ab.finance_events where company_id=$1 and entity_type='ledger' order by created_at desc limit 200", [co])).rows.map((r: any) => ({ ...r, payload: cipher.open(r.payload_cipher), payload_cipher: undefined })) }; }));
    app.get('/api/ledger/reports', route(async (c: any, m: any, s: any, req: any) => {
        const q = z.object({ companies: z.string().min(1), from: day, to: day, kind: z.enum(['trial', 'balance', 'profit', 'cashflow', 'ledger', 'journal', 'receivables', 'custody', 'handover-trace', 'vouchers', 'cards', 'kpi', 'vat', 'collections', 'deposits', 'cheques', 'funds', 'intercompany', 'installments', 'adjustments', 'profitability','cost-centres']), currency: currency.optional(), employeeId: id.optional(), itemId: id.optional(), emirate: z.string().max(100).optional(), areaId: z.string().max(100).optional(), page: z.coerce.number().int().min(0).default(0), format: z.enum(['json', 'csv', 'excel', 'print']).default('json'), consolidated: z.enum(['true', 'false']).default('false'), groupBy: z.enum(['day', 'month', 'year', 'employee', 'item']).default('day'),...registerArgs }).strict().parse(req.query);
        const cos = [...new Set(q.companies.split(',').map((x: string) => id.parse(x)))];
        requireOk(q.to >= q.from, 422, 'invalidDate');
        for (const co of cos) {
            requireOk(L.canReport(q.kind,ledgerRights(m,co)));
            if(L.sensitiveReports.includes(q.kind))requireOk(financeRight(m,'finance_sensitive',co));
            if (q.format !== 'json' && q.format !== 'print')need(m, 'export', co);
        }
        const selected = cos.filter((co: any) => { const row = m.state.companies.find((x: any) => x.id === co); return row && (!q.emirate || [row.emirate, row.emirateId].includes(q.emirate)) && (!q.areaId || row.areaId === q.areaId); });
        let eliminationStatus = 'not_requested';
        let rows: any[] = [], scope = 'posted entries only; no inferred historical balances';
        if (['trial', 'balance', 'profit', 'cashflow', 'ledger', 'journal', 'vat', 'profitability','cost-centres'].includes(q.kind)) {
            const source = (await c.query(`select e.id,e.company_id,e.chart_id,a.code,a.name_ar,a.name_en,a.kind,ca.eliminate,ca.cash_flow,e.debit::text,e.credit::text,e.currency,coalesce(o.effective_on,j.effective_on)date,e.operation_id,e.journal_id,coalesce(o.created_by,j.created_by)actor_id,j.payload_cipher journal_payload,j.source_key journal_source from ab.finance_entries e join ab.finance_chart a on a.id=e.chart_id left join ab.finance_accounts ca on ca.id=a.definition_id left join ab.finance_operations o on o.id=e.operation_id left join ab.finance_journals j on j.id=e.journal_id where e.company_id=any($1::uuid[])and(o.status='Approved'or j.status='Posted')and coalesce(o.effective_on,j.effective_on)<=$2 and($3::text is null or e.currency=$3)and($4::uuid is null or coalesce(o.created_by,j.created_by)=$4)order by coalesce(o.effective_on,j.effective_on),e.id${q.kind==='cost-centres'?' limit 10001':''}`, [selected, q.to, q.currency || null, q.employeeId || null])).rows;
            await investorLabels(c,cipher,s.tenant_id,source);
            if(q.kind==='cost-centres')requireOk(source.length<=10000,422,'registerTooLarge');
            const voucherItems = new Map((await c.query('select id,item_id from ab.finance_vouchers where company_id=any($1::uuid[])', [selected])).rows.map((r: any) => [r.id, r.item_id]));
            const splitItems = new Map((await c.query('select id,item_id from ab.finance_card_splits where company_id=any($1::uuid[])', [selected])).rows.map((r: any) => [r.id, r.item_id]));
            for (const r of source) {
                const meta = r.journal_payload ? cipher.open(r.journal_payload) : {};
                r.cost_centre_id=meta.costCentre?.format==='AB-COST-CENTRE-1'&&meta.costCentre.companyId===r.company_id?meta.costCentre.id:null;
                r.cost_centre_name_ar=r.cost_centre_id?meta.costCentre.nameAr:null;r.cost_centre_name_en=r.cost_centre_id?meta.costCentre.nameEn:null;
                r.item_id = meta.itemId || voucherItems.get(meta.voucherId) || splitItems.get(meta.splitId) || null;
                delete r.journal_payload;
            }
            if (q.itemId)
                for (let i = source.length - 1; i >= 0; i--)
                    if (source[i].item_id !== q.itemId)
                        source.splice(i, 1);
            if(q.kind==='cost-centres'){
                const groups=new Map<string,any>();
                for(const r of source.filter((r:any)=>['income','expense'].includes(r.kind)&&r.date.toISOString().slice(0,10)>=q.from)){
                    const key=r.company_id+':'+r.currency+':'+(r.cost_centre_id||'unassigned');
                    if(!groups.has(key))groups.set(key,{company_id:r.company_id,currency:r.currency,cost_centre_id:r.cost_centre_id||'unassigned',name_ar:r.cost_centre_name_ar||'غير مخصص',name_en:r.cost_centre_name_en||'Unassigned',income:0n,expense:0n});
                    const g=groups.get(key);if(r.kind==='income')g.income+=L.units(r.credit)-L.units(r.debit);else g.expense+=L.units(r.debit)-L.units(r.credit);
                }
                rows=[...groups.values()].map(r=>({...r,income:L.money(r.income),expense:L.money(r.expense),net:L.money(BigInt(r.income)-BigInt(r.expense))}));
                scope='posted income/expense entries by explicit cost centre; unassigned includes historical and automatic sources; no inferred attribution';
            }
            else if (q.kind === 'vat') {
                const taxIds = (await c.query('select payload_cipher from ab.finance_items')).rows.map((r: any) => cipher.open(r.payload_cipher).taxAccountId).filter(Boolean);
                const chartIds = (await c.query("select ch.id from ab.finance_chart ch join ab.finance_accounts a on a.id=ch.definition_id where ch.definition_id=any($1::uuid[]) and a.code<>'2106'", [taxIds])).rows.map((r: any) => r.id);
                rows = source.filter((r: any) => chartIds.includes(r.chart_id) && r.date.toISOString().slice(0, 10) >= q.from).map((r: any) => ({ ...r, tax: L.money(L.units(r.credit) - L.units(r.debit)), date: r.date.toISOString().slice(0, 10) }));
                scope = 'posted configured tax-account entries; management report, not a certified VAT return';
            }
            else if (q.kind === 'profitability') {
                const groups = new Map<string, any>();
                for (const r of source.filter((r: any) => ['income', 'expense'].includes(r.kind) && r.date.toISOString().slice(0, 10) >= q.from)) {
                    const k = r.company_id + ':' + r.currency + ':' + (r.item_id || 'unclassified');
                    if (!groups.has(k))
                        groups.set(k, { company_id: r.company_id, currency: r.currency, item_id: r.item_id || 'unclassified', income: 0n, expense: 0n });
                    const g = groups.get(k);
                    if (r.kind === 'income')
                        g.income += L.units(r.credit) - L.units(r.debit);
                    else
                        g.expense += L.units(r.debit) - L.units(r.credit);
                }
                rows = [...groups.values()].map(r => ({ ...r, income: L.money(r.income), expense: L.money(r.expense), net: L.money(BigInt(r.income) - BigInt(r.expense)) }));
                scope = 'item profitability from posted income/expense entries; unclassified sources remain explicit';
            }
            else if (['ledger', 'journal', 'cashflow'].includes(q.kind)) {
                rows = source.filter((r: any) => r.date.toISOString().slice(0, 10) >= q.from && (q.kind !== 'cashflow' || r.kind === 'bank' || r.cash_flow)).map((r: any) => ({ ...r, date: r.date.toISOString().slice(0, 10), net: L.money(L.units(r.debit) - L.units(r.credit)) }));
            }
            else {
                const grouped = new Map<string, any>();
                for (const r of source) {
                    if (q.kind === 'profit' && (r.date.toISOString().slice(0, 10) < q.from || !['income', 'expense'].includes(r.kind)))
                        continue;
                    if (q.kind === 'balance' && ['income', 'expense'].includes(r.kind))
                        continue;
                    const k = r.company_id + ':' + r.chart_id + ':' + r.currency;
                    if (!grouped.has(k))
                        grouped.set(k, { company_id: r.company_id, chart_id: r.chart_id, code: r.code, name_ar: r.name_ar, name_en: r.name_en, kind: r.kind, currency: r.currency, debit: 0n, credit: 0n, eliminate: r.eliminate === true });
                    const x = grouped.get(k);
                    x.debit += L.units(r.debit);
                    x.credit += L.units(r.credit);
                }
                rows = [...grouped.values()].map(r => ({ ...r, debit: L.money(BigInt(r.debit)), credit: L.money(BigInt(r.credit)), net: L.money(BigInt(r.debit) - BigInt(r.credit)) }));
                if (q.kind === 'balance') {
                    for (const co of selected) {
                        const curs = [...new Set(source.filter((r: any) => r.company_id === co).map((r: any) => r.currency))];
                        for (const cur of curs) {
                            const earnings: bigint = source.filter((r: any) => r.company_id === co && r.currency === cur && ['income', 'expense'].includes(r.kind)).reduce((n: bigint, r: any) => n + L.units(r.credit) - L.units(r.debit), 0n);
                            if (earnings)
                                rows.push({ company_id: co, code: 'CURRENT_EARNINGS', kind: 'equity', currency: cur, debit: earnings < 0n ? L.money(-earnings) : '0.000', credit: earnings > 0n ? L.money(earnings) : '0.000', net: L.money(-earnings), derivedFromPostedIncomeAndExpense: true });
                        }
                    }
                }
            }
        }
        else if (q.kind === 'receivables') {
            for (const co of selected)
                rows.push(...(await invoices(c, { companyId: co, currency: q.currency })).filter((r: any) => (!q.itemId || r.item_id === q.itemId) && r.dueOn <= q.to).map((r: any) => ({ ...r, overdue: r.dueOn < today() ? r.outstanding : '0.000', ageDays: Math.max(0, Math.floor((Date.now() - new Date(r.dueOn).getTime()) / 86400000)) })));
            scope = 'classified invoice balances; pending cheques are not payments';
        }
        else if (q.kind === 'collections') {
            const rs = (await c.query("select r.*,j.effective_on cleared_on,jr.effective_on returned_on from ab.finance_receipts r left join ab.finance_journals j on j.source_key='receipt:'||r.id::text and j.company_id=r.company_id and j.status='Posted'left join ab.finance_journals jr on jr.reversal_of=j.id and jr.status='Posted'where r.company_id=any($1::uuid[])and r.item_id is not null and r.kind<>'credit'and($2::uuid is null or r.created_by=$2)and($3::uuid is null or r.item_id=$3)", [selected, q.employeeId || null, q.itemId || null])).rows;
            const groups = new Map<string, any>();
            for (const r of rs) {
                if (r.kind === 'cheque' && !r.cleared_on)
                    continue;
                const moves = [{ date: (r.kind === 'cheque' ? r.cleared_on : r.received_on).toISOString().slice(0, 10), delta: L.units(r.amount) }];
                if (r.returned_on)
                    moves.push({ date: r.returned_on.toISOString().slice(0, 10), delta: -L.units(r.amount) });
                for (const x of moves) {
                    if (x.date < q.from || x.date > q.to || q.currency && q.currency !== r.currency)
                        continue;
                    const period = q.groupBy === 'month' ? x.date.slice(0, 7) : q.groupBy === 'year' ? x.date.slice(0, 4) : q.groupBy === 'employee' ? r.created_by : q.groupBy === 'item' ? r.item_id : x.date, k = r.company_id + ':' + r.currency + ':' + period;
                    if (!groups.has(k))
                        groups.set(k, { company_id: r.company_id, currency: r.currency, period, amount: 0n });
                    groups.get(k).amount += x.delta;
                }
            }
            rows = [...groups.values()].map(r => ({ ...r, net: L.money(r.amount), amount: L.money(r.amount) }));
            scope = 'actual receipt confirmations minus dated cheque reversals; credit applications are not new money';
        }
        else if (q.kind === 'funds') {
            const fs = (await c.query('select id,company_id,name,kind,holder_id,chart_id,currency,ceiling,threshold from ab.finance_funds where company_id=any($1::uuid[])', [selected])).rows;
            for (const f of fs) {
                const b = L.units((await c.query("select coalesce(sum(e.debit-e.credit),0)::text amount from ab.finance_entries e left join ab.finance_operations o on o.id=e.operation_id left join ab.finance_journals j on j.id=e.journal_id where e.chart_id=$1 and(o.status='Approved'or j.status='Posted')and coalesce(o.effective_on,j.effective_on)<=$2", [f.chart_id, q.to])).rows[0].amount);
                rows.push({ ...f, balance: L.money(b), refill: refillDue(f.ceiling,b) });
            }
        }
        else if (['deposits', 'cheques', 'intercompany', 'installments', 'adjustments'].includes(q.kind)) {
            const defs: any = { deposits: ['finance_deposits', 'effective_on'], cheques: ['finance_cheques', 'due_on'], intercompany: ['finance_intercompany', 'created_at'], installments: ['vehicle_invoices', 'due_on'], adjustments: ['vehicle_invoice_adjustments', 'created_at'] };
            const [table, date] = defs[q.kind];
            const sensitive=selected.filter((co:string)=>financeRight(m,'finance_sensitive',co));
            const cheque=q.kind==='cheques';
            const chequeScope=cheque?await customerFinanceScope(c,m,'finance_cheques'):'';
            if(chequeScope){
                const blocked=await c.query('select 1 from ab.finance_cheques where company_id=any($1::uuid[]) and due_on between $2 and $3 and not (true '+chequeScope+') limit 1',[selected,q.from,q.to]);
                requireOk(!blocked.rowCount,403,'denied');
            }
            const filter=cheque?' and (company_id=any($4::uuid[]) or '+operationalRefsSql+')':
                q.kind==='installments'?" and kind='finance'":'';
            rows = (await c.query('select * from ab.'+table+' where company_id=any($1::uuid[]) and '+date+
                '::date between $2 and $3'+filter+' order by '+date+',id',
                [selected,q.from,q.to,...(cheque?[sensitive]:[])])).rows.map((r:any)=>({
                    ...r,payload_cipher:undefined,...(cheque&&!sensitive.includes(r.company_id)?
                      {beneficiary:undefined,integration_refs:undefined}:{} )
                }));
        }
        else if(q.kind==='handover-trace'){
            const audited=selected.filter((co:any)=>financeRight(m,'ledger_audit',co));
            const transfers=(await c.query(`select id,company_id,sender_id,receiver_id,currency,kind,amount,actual,
                    created_at,received_at from ab.finance_custody_transfers
                where company_id=any($1::uuid[]) and status in ('Pending','Accepted')
                and (coalesce(received_at,created_at) at time zone 'Asia/Dubai')::date between $2 and $3
                and (company_id=any($4::uuid[]) or $5::uuid in (sender_id,receiver_id))
                and ($6::text is null or currency=$6) and ($7::uuid is null or $7 in (sender_id,receiver_id))
                order by coalesce(received_at,created_at) desc,id`,
                [selected,q.from,q.to,audited,s.user_id,q.currency||null,q.employeeId||null])).rows;
            const linksByRequest=new Map<string,any[]>();
            for(const link of await handoverLinks(c,transfers.filter((row:any)=>row.received_at).map((row:any)=>row.id))){
                const links=linksByRequest.get(link.request_id)||[];
                links.push(link);
                linksByRequest.set(link.request_id,links);
            }
            rows=transfers.flatMap((row:any)=>{
                const {id,company_id,sender_id,receiver_id,currency,kind}=row;
                const request={request_id:id,...handoverTimes(row),company_id,sender_id,receiver_id,currency,kind};
                const links=linksByRequest.get(id);
                return links?links.map(link=>({...request,effective_on:link.effective_on.toISOString().slice(0,10),
                    receipt_number:link.receipt_number,amount:link.amount,invoices:link.invoices.join(', ')})):
                    [{...request,effective_on:'—',receipt_number:'—',amount:row.received_at?row.actual:row.amount,invoices:'—'}];
            });
            scope='pending custody requests and confirmed movements linked to receipts and invoices';
        }
        else if (q.kind === 'custody') {
            if(!selected.every((co:any)=>financeRight(m,'ledger_audit',co))){requireOk(!q.employeeId||q.employeeId===s.user_id,403,'denied');q.employeeId=s.user_id;}
            rows = (await c.query('select m.company_id,m.holder_id,m.currency,r.kind,sum(m.amount)::text amount from ab.finance_custody_moves m join ab.finance_receipts r on r.id=m.receipt_id where m.company_id=any($1::uuid[])and m.effective_on<=$2 and($3::uuid is null or m.holder_id=$3)group by m.company_id,m.holder_id,m.currency,r.kind having sum(m.amount)<>0', [selected, q.to, q.employeeId || null])).rows;
        }
        else {
            const tables: any = { vouchers: 'finance_vouchers', cards: 'finance_card_charges', kpi: 'finance_kpi_facts' };
            rows = (await c.query('select * from ab.' + tables[q.kind] + ' where company_id=any($1::uuid[])and created_at::date between $2 and $3 order by created_at,id', [selected, q.from, q.to])).rows.map((r: any) => ({ ...r, payload_cipher: undefined }));
        }
        if(['ledger','journal','cashflow','vat','kpi','deposits','handover-trace','cards'].includes(q.kind)){
            const hidden=await hiddenFinancialSources(c,m,selected,cipher);
            requireOk(!rows.some(r=>[r.id,r.journal_id,r.operation_id,r.request_id,r.source_key?.split(':')[1],
                r.journal_source?.split(':')[1]].some(id=>hidden.has(id))),403,'denied');
        }
        // Never present partial financial totals as a complete report.
        if(q.kind==='adjustments'&&rows.length){
            const ids=[...new Set(rows.map(r=>r.invoice_id))];
            const sources=(await c.query('select company_id,customer_id,to_jsonb(i)->>\'contracting_company_id\' as contracting_company_id from ab.vehicle_invoices i where id=any($1::uuid[]) and company_id=any($2::uuid[])',[ids,selected])).rows;
            requireOk((await visibleCustomerRows(c,m,sources)).length===ids.length&&sources.every((r:any)=>!r.contracting_company_id||contractingRight(m,'view',r.company_id)),403,'denied');
        }
        if(['vouchers','receivables','installments'].includes(q.kind)){
            requireOk((await visibleCustomerRows(c,m,rows)).length===rows.length,403,'denied');
            requireOk(rows.every(r=>!r.contracting_company_id||contractingRight(m,'view',r.company_id)),403,'denied');
        }
        if (q.consolidated === 'true' && ['trial', 'balance', 'profit'].includes(q.kind)) {
            const active = m.state.companies.filter((x: any) => x.status === 'Active').map((x: any) => x.id);
            requireOk(active.every((x: string) => selected.includes(x)), 403, 'allActiveCompaniesRequired');
            const sums: Record<string, bigint> = {};
            for (const r of rows.filter((r: any) => r.eliminate))
                sums[r.currency] = (sums[r.currency] || 0n) + L.units(r.net);
            if (Object.values(sums).some(x => x !== 0n))
                eliminationStatus = 'blocked_unbalanced_reciprocal_accounts';
            else {
                rows = rows.filter((r: any) => !r.eliminate);
                eliminationStatus = 'matched_reciprocal_balances_eliminated';
            }
            scope += '; consolidation removes only configured balanced reciprocal accounts, no FX conversion';
        }
        if(q.full==='true'||q.search||q.grid!=='{}')rows=filterRegister(rows,q).rows;
        const total = rows.length, totals: any = {};
        for (const r of rows)
            if (r.currency && r.net) {
                const k = r.currency;
                totals[k] = L.money(L.units(totals[k] || '0') + L.units(r.net));
            }
        if(q.full!=='true')rows = rows.slice(q.page * 200, (q.page + 1) * 200);
        const coverage = (await c.query('select count(*)n from ab.vehicle_invoices i where company_id=any($1::uuid[])and not exists(select 1 from ab.finance_invoice_links l where l.invoice_id=i.id)', [selected])).rows[0].n;
        const unpostedAdjustments = Number((await c.query("select count(*)n from ab.vehicle_invoice_adjustments a join ab.finance_invoice_links l on l.invoice_id=a.invoice_id where a.company_id=any($1::uuid[])and not exists(select 1 from ab.finance_journals j where j.company_id=a.company_id and j.status='Posted'and j.source_key='credit:'||a.id::text)", [selected])).rows[0].n);
        const profitByCurrency: Record<string, string> = {};
        if (q.kind === 'profit')
            for (const [cur, net] of Object.entries(totals))
                profitByCurrency[cur] = L.money(-L.units(net));
        const result = { profitByCurrency, unpostedInvoiceAdjustments: unpostedAdjustments, rows, total, page: q.page, pageSize: 200, totals, scope, unclassifiedInvoices: Number(coverage), groupEliminations: eliminationStatus, groupClosingRequired: true, vatReturnCertified: false };
        if (q.format === 'json' || q.format === 'print')
            return result;
        const columns = [...new Set(rows.flatMap(r => Object.keys(r)))];
        const timestampHeaders:Record<string,string>={
            requestCreatedTime:'تاريخ ووقت إنشاء الطلب / Request created (UAE)',
            receiptConfirmedTime:'تاريخ ووقت تأكيد الاستلام / Receipt confirmed (UAE)'
        };
        const values = [q.kind==='handover-trace'?columns.map(key=>timestampHeaders[key]||key):columns, ...rows.map(r => columns.map(k => r[k] instanceof Date ? r[k].toISOString() : typeof r[k] === 'object' ? JSON.stringify(r[k]) : r[k] ?? ''))];
        if (q.format === 'csv')
            return { ...result, filename: q.kind + '.csv', mime: 'text/csv;charset=utf-8', data: '\uFEFF' + values.map(r => r.map(L.csvCell).join(',')).join('\r\n') };
        const esc = (x: any) => String(x).replace(/[&<>"']/g, (v: string) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' } as any)[v]);
        return { ...result, filename: q.kind + '.xml', mime: 'application/vnd.ms-excel', data: '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Report"><Table>' + values.map(r => '<Row>' + r.map(v => '<Cell><Data ss:Type="String">' + esc(v) + '</Data></Cell>').join('') + '</Row>').join('') + '</Table></Worksheet></Workbook>' };
    }));
    app.post('/api/ledger/bank-statements', route(async (c: any, m: any, s: any, req: any) => {
        const d = z.object({ companyId: id, bankAccountId: id, periodFrom: day, periodTo: day, openingBalance: z.string(), closingBalance: z.string(), documentVersionId: id, csv: z.string().min(1).max(2000000) }).strict().parse(req.body);
        need(m, 'statement_upload', d.companyId);
        const b = m.bank.list().find((b: any) => b.id === d.bankAccountId && b.companyId === d.companyId);
        requireOk(b, 422, 'invalidReference');
        await evidence(c, m, d.companyId, d.documentVersionId, false);
        const lines = P.parseCsv(d.csv);
        requireOk(d.periodTo >= d.periodFrom && lines.every((l: any) => l.date >= d.periodFrom && l.date <= d.periodTo) && L.units(d.openingBalance) + lines.reduce((n: bigint, l: any) => n + L.units(l.amount), 0n) === L.units(d.closingBalance), 422, 'statementBalanceMismatch');
        const key = randomUUID();
        await c.query('insert into ab.finance_statements(id,tenant_id,company_id,bank_account_id,period_from,period_to,opening_balance,closing_balance,source_hash,document_version_id,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [key, s.tenant_id, d.companyId, b.id, d.periodFrom, d.periodTo, d.openingBalance, d.closingBalance, sha(d.csv), d.documentVersionId, s.user_id]);
        for (const l of lines)
            await c.query('insert into ab.finance_statement_lines(id,tenant_id,statement_id,line_no,effective_on,amount,reference)values($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), s.tenant_id, key, l.line_no, l.date, l.amount, l.reference]);
        await syncDeposits(c,cipher,m,s,d.companyId);
        await event(c, cipher, s, d.companyId, key, 'bank_statement_created', null, { ...d, csv: undefined, lines: lines.length });
        return { id: key, status: 'Review', ocr: false };
    }));
    app.post('/api/ledger/bank-statement-lines/:id/match', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ entryId: id }).strict().parse(req.body), r = (await c.query('select l.*,st.company_id,st.bank_account_id,st.status,st.period_from,st.period_to from ab.finance_statement_lines l join ab.finance_statements st on st.id=l.statement_id where l.id=$1 for update of st,l', [id.parse(req.params.id)])).rows[0]; requireOk(r?.bank_account_id && r.status === 'Review', 409, 'invalidTransition'); need(m, 'reconcile', r.company_id); const e = (await c.query("select e.*,coalesce(o.effective_on,j.effective_on)date from ab.finance_entries e left join ab.finance_operations o on o.id=e.operation_id left join ab.finance_journals j on j.id=e.journal_id where e.id=$1 and(o.status='Approved'or j.status='Posted')", [d.entryId])).rows[0]; requireOk(e && e.company_id === r.company_id && e.bank_account_id === r.bank_account_id && L.units(e.debit) - L.units(e.credit) === L.units(r.amount) && e.date.toISOString().slice(0, 10) === r.effective_on.toISOString().slice(0, 10) && e.date >= r.period_from && e.date <= r.period_to, 422, 'amountMismatch'); await c.query('update ab.finance_statement_lines set entry_id=$2 where id=$1', [r.id, e.id]); await event(c, cipher, s, r.company_id, r.id, 'bank_statement_line_matched', { entryId: r.entry_id }, d); return { id: r.id }; }));
    // A CSV upload cannot post money. Only the existing, independent approval
    // of a balanced statement may settle unique, fully evidenced deposit lines.
    async function settleStatementDeposits(c:any,m:any,s:any,st:any,bank:any){
        const lines=(await c.query('select *,effective_on::text as day from ab.finance_statement_lines where statement_id=$1 order by line_no for update',[st.id])).rows;
        const open=lines.filter((l:any)=>!l.entry_id);
        const independent=await statementDepositGuard(c,s,st,true);
        if(!open.length)return [];
        requireOk(st.created_by!==s.user_id&&financeRight(m,'ledger_deposit_verify',st.company_id)&&
            financeRight(m,'finance_sensitive',st.company_id),409,'unresolvedDifference');
        const reference=(v:string)=>String(v||'').normalize('NFKC').trim().toUpperCase();
        const candidates=(await c.query(`select d.*,d.effective_on::text as day from ab.finance_deposits d
            join ab.document_versions slip on slip.id=d.document_version_id
            join ab.document_versions statement on statement.id=$3
            join ab.documents doc on doc.id=statement.document_id
            where d.company_id=$1 and d.bank_account_id=$2 and d.status='Review'
            and slip.scan_status='clean' and statement.sha256<>slip.sha256
            and (doc.bank_account_id is null or doc.bank_account_id=d.bank_account_id)
            order by d.id for update of d`,[st.company_id,bank.id,st.document_version_id])).rows;
        const settled=[];
        for(const l of open){
            const ref=reference(l.reference);
            const matched=candidates.filter((r:any)=>reference(cipher.open(r.payload_cipher).reference)===ref);
            requireOk(ref&&lines.filter((x:any)=>reference(x.reference)===ref).length===1&&matched.length===1,
                409,'unresolvedDifference');
            const r=matched[0];
            requireOk(independent?.(r)&&
                r.currency===bank.currency&&r.day===l.day&&L.units(l.amount)===L.units(r.amount)&&
                cipher.open(r.payload_cipher).receiptReviewPolicy===1,409,'unresolvedDifference');
            const other=await c.query(`select 1 from ab.finance_statement_lines l join ab.finance_statements st on st.id=l.statement_id
                where st.company_id=$1 and st.bank_account_id=$2 and upper(trim(l.reference))=$3 and l.id<>$4
                and st.status in ('Review','Approved') limit 1`,[st.company_id,bank.id,ref,l.id]);
            requireOk(!other.rowCount,409,'unresolvedDifference');
            const result=await confirmDeposit(c,m,s,r.id,{confirmedAmount:r.amount,effectiveOn:l.day,
                accountAndDateVerified:true,bankConfirmation:'statement:'+st.id+':'+l.id},l.id);
            const entry=(await c.query('select id from ab.finance_entries where operation_id=$1 and bank_account_id=$2 and company_id=$3 and debit-credit=$4',
                [result.operationId,bank.id,st.company_id,l.amount])).rows;
            requireOk(entry.length===1,409,'unresolvedDifference');
            await c.query('update ab.finance_statement_lines set entry_id=$2 where id=$1',[l.id,entry[0].id]);
            await event(c,cipher,s,st.company_id,l.id,'bank_statement_line_matched',null,{entryId:entry[0].id,depositId:r.id});
            settled.push(r.id);
        }
        return settled;
    }
    app.post('/api/ledger/bank-statements/:id/approve', route(async (c: any, m: any, s: any, req: any) => {
        const st = (await c.query('select * from ab.finance_statements where id=$1 for update', [id.parse(req.params.id)])).rows[0];
        requireOk(st?.bank_account_id && st.status === 'Review', 409, 'invalidTransition');
        need(m, 'reconcile', st.company_id);
        independentReview(m,s,st);
        await evidence(c, m, st.company_id, st.document_version_id);
        const b = m.bank.list().find((x: any) => x.id === st.bank_account_id);
        requireOk(b, 403, 'denied');
        const settled=await settleStatementDeposits(c,m,s,st,b);
        requireOk(!(await c.query('select 1 from ab.finance_statement_lines where statement_id=$1 and entry_id is null', [st.id])).rowCount, 409, 'unresolvedDifference');
        const entries = (await c.query("select e.*,coalesce(o.effective_on,j.effective_on)date from ab.finance_entries e left join ab.finance_operations o on o.id=e.operation_id left join ab.finance_journals j on j.id=e.journal_id where e.bank_account_id=$1 and(o.status='Approved'or j.status='Posted')and coalesce(o.effective_on,j.effective_on)<=$2", [b.id, st.period_to])).rows;
        const opening = L.units(b.openingBalance) + entries.filter((e: any) => e.date < st.period_from).reduce((n: bigint, e: any) => n + L.units(e.debit) - L.units(e.credit), 0n), closing = L.units(b.openingBalance) + entries.reduce((n: bigint, e: any) => n + L.units(e.debit) - L.units(e.credit), 0n);
        requireOk(opening === L.units(st.opening_balance) && closing === L.units(st.closing_balance), 409, 'unresolvedDifference');
        for (const e of entries.filter((e: any) => e.date >= st.period_from))
            requireOk((await c.query('select 1 from ab.finance_statement_lines where statement_id=$1 and entry_id=$2', [st.id, e.id])).rowCount, 409, 'unresolvedDifference');
        await c.query("update ab.finance_statements set status='Approved',approved_by=$2 where id=$1", [st.id, s.user_id]);
        await syncDeposits(c,cipher,m,s,st.company_id);
        await event(c, cipher, s, st.company_id, st.id, 'bank_reconciliation_approved', null, { status: 'Approved',settled });
        return { id: st.id,settled };
    }));
    app.get('/api/ledger/customer-credit', route(async (c: any, m: any, s: any, req: any) => { const q = z.object({ companyId: id, customerId: id, currency }).strict().parse(req.query); need(m, 'view', q.companyId); await customer(c, m, q.customerId, q.companyId); const receipts = (await c.query("select r.id,r.amount::text,(coalesce((select sum(a.amount)from ab.vehicle_allocations a where a.receipt_id=r.id and not exists(select 1 from ab.finance_allocation_reversals x where x.allocation_id=a.id)),0)+coalesce((select sum(x.amount)from ab.finance_credit_applications x join ab.finance_receipts y on y.id=x.application_receipt_id where x.source_receipt_id=r.id and y.payment_state='Cleared'),0))::text allocated from ab.finance_receipts r where company_id=$1 and customer_id=$2 and currency=$3 and payment_state='Cleared'and kind<>'credit'", [q.companyId, q.customerId, q.currency])).rows; return { currency: q.currency, amount: L.money(receipts.reduce((n: bigint, r: any) => n + L.units(r.amount) - L.units(r.allocated), 0n)), receipts }; }));
    app.post('/api/ledger/notification-rules', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ companyId: id, userId: id, action: z.enum(['ledger:short_collection', 'ledger:partial_deposit', 'ledger:deposit_due', 'ledger:deposit_overdue', 'ledger:cheque_returned', 'ledger:missing_invoice', 'ledger:refill', 'ledger:card_AwaitingStatement', 'ledger:card_UrgentApproval']) }).strict().parse(req.body); need(m, 'configure', d.companyId); const u = m.state.users.find((x: any) => x.id === d.userId); requireOk(u?.status === 'Active' && financeRight({ ...m, actor: u }, 'ledger_view', d.companyId), 422, 'invalidReference'); const key = randomUUID(); await c.query('insert into ab.finance_notification_rules(id,tenant_id,company_id,user_id,action,created_by)values($1,$2,$3,$4,$5,$6)', [key, s.tenant_id, d.companyId, d.userId, d.action, s.user_id]); await event(c, cipher, s, d.companyId, key, 'ledger_notification_rule', null, d); return { id: key }; }));
    app.post('/api/ledger/credits/apply', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ companyId: id, customerId: id, vehicleId: opt, sourceReceiptId: id, itemId: id, currency, amount: positive, effectiveOn: day, reason: text }).strict().parse(req.body); need(m, 'collect', d.companyId); await customer(c, m, d.customerId, d.companyId, d.vehicleId || undefined); const r = (await c.query('select * from ab.finance_receipts where id=$1 for update', [d.sourceReceiptId])).rows[0]; requireOk(r && r.payment_state === 'Cleared' && r.kind !== 'credit' && r.company_id === d.companyId && r.customer_id === d.customerId && r.currency === d.currency, 422, 'invalidReference'); const allocated = L.units((await c.query('select coalesce(sum(a.amount),0)::text amount from ab.vehicle_allocations a where receipt_id=$1 and not exists(select 1 from ab.finance_allocation_reversals x where x.allocation_id=a.id)', [r.id])).rows[0].amount), applied = L.units((await c.query("select coalesce(sum(x.amount),0)::text amount from ab.finance_credit_applications x join ab.finance_receipts a on a.id=x.application_receipt_id where source_receipt_id=$1 and a.payment_state='Cleared'", [r.id])).rows[0].amount); requireOk(L.units(r.amount) - allocated - applied >= L.units(d.amount), 422, 'insufficientCustomerCredit'); const it = await item(c, cipher, m, d.itemId, d.companyId); requireOk(it.data.receipt, 403, 'denied'); const cfg = await config(c, cipher, d.companyId), credit = await chart(c, d.companyId, d.currency, collectionAccount(cfg,d.companyId,'customerCreditAccountId'), 'liability'), ar = await resolve(c, d.companyId, d.currency, it.data.receivableId), key = randomUUID(), n = await number(c, s.tenant_id, 'receipt'); const due = await invoices(c, d); requireOk(!due.some((i: any) => i.item_id === it.id && L.units(i.written_off) > 0n), 409, 'writeoffRecoveryAccountingReviewRequired'); await c.query("insert into ab.finance_receipts(id,tenant_id,company_id,holder_id,amount,currency,kind,reference,created_by,item_id,customer_id,vehicle_id,receipt_number,received_on,payment_state,payload_cipher)values($1,$2,$3,$4,$5,$6,'credit',$7,$4,$8,$9,$10,$11,$12,'Cleared',$13)", [key, s.tenant_id, d.companyId, s.user_id, d.amount, d.currency, 'CR-' + n, it.id, d.customerId, d.vehicleId || null, n, d.effectiveOn, cipher.seal(d)]); const receipt = (await c.query('select * from ab.finance_receipts where id=$1', [key])).rows[0]; requireOk(await allocateReceipt(c, s, receipt, cipher) === 0n, 422, 'amountExceedsDues'); await c.query('insert into ab.finance_credit_applications(id,tenant_id,company_id,source_receipt_id,application_receipt_id,amount,created_by)values($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), s.tenant_id, d.companyId, r.id, key, d.amount, s.user_id]); await journal(c, cipher, s, d.companyId, d.effectiveOn, d.currency, 'credit-application:' + key, [line(credit, L.units(d.amount)), line(ar, -L.units(d.amount))], { ...d, applicationReceiptId: key, newMoneyReceived: false }); return { id: key, newMoneyReceived: false }; }));
    app.post('/api/ledger/funds/:id/count', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ actual: money, effectiveOn: day, reason: text }).strict().parse(req.body), f = (await c.query('select * from ab.finance_funds where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(f, 404, 'notFound'); need(m, 'petty_spend', f.company_id); requireOk(f.holder_id === s.user_id || financeRight(m, 'ledger_fund_manage', f.company_id)); const book = await balance(c, f.chart_id), countId = await fact(c, cipher, s, f.company_id, f.holder_id, 'fund_count_reported', 'fund-count:' + req.headers['idempotency-key'], L.money(L.units(d.actual) - book), { ...d, fundId: f.id, bookBalance: L.money(book), verified: false, salaryDeduction: false }); await event(c, cipher, s, f.company_id, f.id, 'fund_count_reported', null, { ...d, countId, bookBalance: L.money(book) }); return { id: countId, bookBalance: L.money(book), actual: d.actual, salaryDeduction: false }; }));
    app.post('/api/ledger/funds/:id/counts/:countId/settle', route(async (c: any, m: any, s: any, req: any) => { const d = z.object({ counterpartId: id, effectiveOn: day, reason: text, confirm: z.literal(true) }).strict().parse(req.body), f = (await c.query('select * from ab.finance_funds where id=$1', [id.parse(req.params.id)])).rows[0]; requireOk(f, 404, 'notFound'); need(m, 'fund_manage', f.company_id); need(m, 'settle', f.company_id); const count = (await c.query("select * from ab.finance_kpi_facts where id=$1 and kind='fund_count_reported'", [id.parse(req.params.countId)])).rows[0]; requireOk(count?.company_id === f.company_id, 422, 'invalidReference'); const data = cipher.open(count.payload_cipher); requireOk(data.fundId === f.id && d.effectiveOn >= data.effectiveOn, 422, 'invalidReference'); const current = await balance(c, f.chart_id), delta = L.units(data.actual) - L.units(data.bookBalance); requireOk(current === L.units(data.bookBalance) && delta !== 0n, 409, 'recountRequired'); const cash = await chart(c, f.company_id, f.currency, f.chart_id, 'asset'), counter = await chart(c, f.company_id, f.currency, d.counterpartId); requireOk((delta < 0n ? ['expense', 'asset'] : ['income', 'liability']).includes(counter.kind), 422, 'accountMappingRequired'); const key = await journal(c, cipher, s, f.company_id, d.effectiveOn, f.currency, 'fund-count:' + count.id, [line(cash, delta), line(counter, -delta)], { fundId: f.id, countId: count.id, reason: d.reason, verified: true, salaryDeduction: false }); await fact(c, cipher, s, f.company_id, f.holder_id, 'fund_count_verified', 'fund-count-verified:' + count.id, L.money(delta), { ...d, countId: count.id, verified: true, salaryDeduction: false }); return { id: key, balance: data.actual, salaryDeduction: false }; }));
}
