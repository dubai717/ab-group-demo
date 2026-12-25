import {referenceFor,restrictDocuments,itemNumber} from './training-items.js';
import {collectionAccount,effectiveCollectionSettings} from './ledger-collection-settings.js';
import { postingItem,postingReady,approvedItemMapping, checkItemAccounts, companyItemData, itemAccountCharts, itemMappingKey, validItemAccounts } from './item-accounting-mapping.js';
import {reversalCostCentre} from './cost-centres.js';
import {contractingParty,exactFinancialParty} from './contracting-access.js';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { ApiError, requireOk } from './core.js';
import { audit } from './data.js';
import { financeRight } from './finance.js';
import { customerCan } from './customers.js';
import {feeLabel} from './display-values.js';
import { number, today } from './vehicle-domain.js';
export const L: {
    units: (v: any) => bigint;
    money: (v: bigint) => string;
    rights: string[];
    tabRights: Record<string,string[]>;
    canEnter: (has:(right:string)=>boolean)=>boolean;
    canOpen: (tab:string,has:(right:string)=>boolean)=>boolean;
    canReport: (kind:string,has:(right:string)=>boolean)=>boolean;
    balanced: (v: any) => boolean;
    distribute: (v: any, i: any) => any;
    sensitiveReports: string[];
    nextWorkingDay: (...v: any[]) => string;
    cardPhase: (...v: any[]) => string;
    taxPortion: (g: bigint, t: bigint, cg: bigint, ct: bigint, a: bigint) => bigint;
    csvCell: (v: any) => string;
} = createRequire(import.meta.url)('../../ledger-policy.js');
export const P = createRequire(import.meta.url)('../../finance-policy.js');
export const ledgerRights = (m:any,company:string) => (right:string) => financeRight(m,'ledger_'+right,company);
export const need = (m: any, r: string, co: string) => requireOk(financeRight(m, 'ledger_' + r, co));
export function company(m: any, co: string) { requireOk(m.state.companies.some((x: any) => x.id === co && x.status === 'Active'), 422, 'inactiveCompany'); }
export async function ready(c: any) {
    if (!(await c.query("select to_regclass('ab.finance_journals') ok")).rows[0].ok)
        throw new ApiError(503, 'ledgerSchemaPending');
}
export async function open(c: any, co: string, date: string) { requireOk(!(await c.query("select 1 from ab.finance_periods where company_id=$1 and month=date_trunc('month',$2::date)::date", [co, date])).rowCount, 409, 'periodClosed'); }
export async function event(c: any, cipher: any, s: any, co: string, entity: string, action: string, before: any, after: any) {
    await c.query('insert into ab.finance_events(id,tenant_id,company_id,actor_id,entity_type,entity_id,action,payload_cipher,actor_type)values($1,$2,$3,$4,$5,$6,$7,$8,$9)', [randomUUID(), s.tenant_id, co, s.user_id, 'ledger', entity, action, cipher.seal({ before, after }), s.actor_type || 'user']);
    if (s.actor_type === 'service')
        await c.query("insert into ab.audit_events(id,tenant_id,actor_id,actor_type,action,entity_type,entity_id,fields,request_id)values(gen_random_uuid(),$1,$2,'service',$3,'ledger',$4,$5,gen_random_uuid())", [s.tenant_id, s.user_id, action, entity, Object.keys(after || {})]);
    else
        await audit(c, s.tenant_id, s.user_id, action, 'ledger', entity, Object.keys(after || {}));
}
export async function notify(c: any, s: any, co: string, entity: string, action: string, key: string) { await c.query(`insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)select gen_random_uuid(),u.tenant_id,$1,u.id,$2,$3,$4 from ab.users u where u.tenant_id=$5 and u.status='Active' and (u.role_id='owner' or exists(select 1 from ab.finance_notification_rules r where r.user_id=u.id and r.company_id=$1 and r.action=$2))on conflict(tenant_id,user_id,event_key)do nothing`, [co, action, 'ledger:' + co + ':' + key, entity, s.tenant_id]); }
export async function fact(c: any, cipher: any, s: any, co: string, employee: string, kind: string, key: string, amount: string | null, payload: any) { const result = await c.query('insert into ab.finance_kpi_facts(id,tenant_id,company_id,employee_id,kind,source_key,amount,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9)on conflict(tenant_id,source_key)do nothing returning id', [randomUUID(), s.tenant_id, co, employee, kind, key, amount, cipher.seal({ actorType: s.actor_type || 'user', ...payload }), s.user_id]); return result.rows[0]?.id; }
export const config=effectiveCollectionSettings;
export async function chart(c: any, co: string, currency: string, id: string, kind?: string) { const r = (await c.query('select c.*,a.active definition_active from ab.finance_chart c left join ab.finance_accounts a on a.id=c.definition_id where c.id=$1', [id])).rows[0]; requireOk(r && r.active && r.definition_active !== false && r.company_id === co && r.currency === currency && (!kind || r.kind === kind), 422, 'accountMappingRequired'); return r; }
export async function resolve(c: any, co: string, currency: string, definition: string) { const r = (await c.query('select id from ab.finance_chart where company_id=$1 and currency=$2 and definition_id=$3', [co, currency, definition])).rows[0]; requireOk(r, 422, 'accountMappingRequired'); return chart(c, co, currency, r.id); }
export async function item(c: any, cipher: any, m: any, id: string, co: string, allowInactive = false) {
    const r = (await c.query('select * from ab.finance_items where id=$1 for share', [id])).rows[0];
    requireOk(r && (allowInactive || r.active), 422, 'invalidItem');
    const definition = cipher.open(r.payload_cipher);
    const data = postingItem(r.category,definition, await approvedItemMapping(c, cipher, r.id, co));
    if (r.category === 'monthly_followup')
        requireOk(definition.companyIds?.includes(co), 403, 'denied');
    if (definition.permission)
        requireOk(financeRight(m, definition.permission, co));
    if(!data)await checkItemAccounts(c,definition,co);
    if(r.category==='work_amount')requireOk(postingReady(r.category,data,await itemAccountCharts(c,co)),409,'workMappingUnavailable');
    const ref=referenceFor(r.code,definition);
    if(ref&&!allowInactive)requireOk(ref.invoice||ref.receipt||ref.payment,422,'documentItemNotAllowed');
    return { ...r, data:allowInactive?data:restrictDocuments(data,ref) };
}
export async function financialItemChoices(c:any,cipher:any,m:any,co:string){
    const charts=await itemAccountCharts(c,co);
    const mappings=new Map((await c.query("select key,value from ab.settings where key like 'ledger-item-mapping:%:'||$1",[co])).rows
        .map((row:any)=>[row.key,cipher.open(row.value.cipher)]));
    return (await c.query('select * from ab.finance_items where active order by name_ar,name_en')).rows.flatMap((row:any)=>{
        const definition=cipher.open(row.payload_cipher);
        if((row.category==='monthly_followup'&&!definition.companyIds?.includes(co))||
            (definition.permission&&!financeRight(m,definition.permission,co)))return [];
        const local=postingItem(row.category,definition,mappings.get(itemMappingKey(row.id,co)));
        const ref=referenceFor(row.code,definition);
        const flags=restrictDocuments(local||definition,ref);
        if(ref&&(!postingReady(row.category,local,charts)||!(flags.invoice||flags.receipt||flags.payment)))return [];
        const n=itemNumber(row.code,definition),prefix=n?n+' — ':'';
        return [{id:row.id,nameAr:prefix+row.name_ar,nameEn:prefix+row.name_en,invoice:!!flags.invoice,receipt:!!flags.receipt,
            payment:!!flags.payment,mappingReady:postingReady(row.category,local,charts)}];
    });
}
export const line = (a: any, delta: bigint) => ({ companyId: a.company_id, chartId: a.id, bankAccountId: a.bank_account_id || null, currency: a.currency, debit: L.money(delta > 0n ? delta : 0n), credit: L.money(delta < 0n ? -delta : 0n) });
export async function journal(c: any, cipher: any, s: any, co: string, date: string, currency: string, key: string, lines: any[], payload: any, posted = true, reversalOf?: string) {
    await open(c, co, date);
    L.balanced(lines);
    requireOk(lines.every(l => l.companyId === co && l.currency === currency), 422, 'unbalanced');
    const old = (await c.query('select id from ab.finance_journals where company_id=$1 and source_key=$2', [co, key])).rows[0];
    requireOk(!old, 409, 'duplicate');
    const id = randomUUID();
    await c.query("insert into ab.finance_journals(id,tenant_id,company_id,number,source_key,effective_on,currency,status,reversal_of,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,'Draft',$8,$9,$10)", [id, s.tenant_id, co, await number(c, s.tenant_id, 'journal'), key, date, currency, reversalOf || null, cipher.seal({ actorType: s.actor_type || 'user', ...payload }), s.user_id]);
    for (const l of lines) {
        const a = await chart(c, co, currency, l.chartId);
        await c.query('insert into ab.finance_entries(id,tenant_id,journal_id,company_id,chart_id,bank_account_id,debit,credit,currency)values($1,$2,$3,$4,$5,$6,$7,$8,$9)', [randomUUID(), s.tenant_id, id, co, a.id, a.bank_account_id, l.debit, l.credit, currency]);
    }
    if (posted)
        await post(c, s, id);
    await event(c, cipher, s, co, id, posted ? 'journal_posted' : 'journal_draft', null, { date, key, lines, ...payload });
    return id;
}
export async function post(c: any, s: any, id: string) { const r = (await c.query('select *,effective_on::text effective_date from ab.finance_journals where id=$1 for update', [id])).rows[0]; requireOk(r && r.status === 'Draft', 409, 'invalidTransition'); await open(c, r.company_id, r.effective_date); await c.query("update ab.finance_journals set status='Posted',approved_by=$2,posted_at=now()where id=$1", [id, s.user_id]); }
export async function reverse(c: any, cipher: any, s: any, key: string, date: string, reason: string) { const j = (await c.query('select * from ab.finance_journals where id=$1', [key])).rows[0]; requireOk(j && j.status === 'Posted', 422, 'invalidReference'); requireOk(!/^(investor-cash-(receipt|refund)|principal-settlement|principal-direct):/.test(j.source_key),409,'linkedFundingCorrectionRequired'); requireOk(!(await c.query('select 1 from ab.finance_journals where reversal_of=$1', [key])).rowCount, 409, 'duplicate'); const rows = (await c.query('select * from ab.finance_entries where journal_id=$1', [key])).rows; return journal(c, cipher, s, j.company_id, date, j.currency, 'reverse:' + key, rows.map((r: any) => ({ companyId: r.company_id, chartId: r.chart_id, currency: r.currency, debit: r.credit, credit: r.debit })), { reason, originalId: key, ...reversalCostCentre(cipher.open(j.payload_cipher),j.company_id) }, true, key); }
export async function evidence(c: any, m: any, co: string, id: string, clean = true) {
    requireOk(m.company.canFiles(co) || m.bank.can('view_documents', co));
    const r = (await c.query('select v.scan_status,d.company_id,b.company_id bank_company from ab.document_versions v join ab.documents d on d.id=v.document_id left join ab.bank_accounts b on b.id=d.bank_account_id where v.id=$1', [id])).rows[0];
    requireOk(r && (r.company_id === co || r.bank_company === co), 422, 'invalidReference');
    if (clean)
        requireOk(r.scan_status === 'clean', 423, 'documentQuarantined');
    return r;
}
export async function balance(c: any, account: string) { return L.units((await c.query("select coalesce(sum(e.debit-e.credit),0)::text amount from ab.finance_entries e left join ab.finance_operations o on o.id=e.operation_id left join ab.finance_journals j on j.id=e.journal_id where e.chart_id=$1 and(o.status='Approved'or j.status='Posted')", [account])).rows[0].amount); }
export async function invoices(c: any, q: any, registerCipher?:any) { const rows = (await c.query(`select i.*,l.item_id,l.issued_on,l.source_key financial_source,it.name_ar,it.name_en,it.priority,ab.financial_allocation_total(i.id)::text paid,coalesce((select sum(a.amount)from ab.vehicle_invoice_adjustments a where a.invoice_id=i.id and a.kind<>'writeoff'),0)::text credited,coalesce((select sum(a.amount)from ab.vehicle_invoice_adjustments a where a.invoice_id=i.id and a.kind='writeoff'),0)::text written_off from ab.vehicle_invoices i join ab.finance_invoice_links l on l.invoice_id=i.id join ab.finance_items it on it.id=l.item_id where i.company_id=$1 and($2::uuid is null or i.customer_id=$2)and($3::uuid is null or i.vehicle_id=$3)and($4::text is null or i.currency=$4)and($5::text is null or to_jsonb(i)->>'contracting_company_id'=$5) and($6::uuid[] is null or i.id=any($6::uuid[])) order by it.priority,i.due_on,i.invoice_number`, [q.companyId, q.customerId || null, q.vehicleId || null, q.currency || null,q.contractingCompanyId||null,q.invoiceIds||null])).rows; return rows.map((r: any) => { const legal = L.units(r.amount) - L.units(r.paid) - L.units(r.credited), book = legal - L.units(r.written_off); const labels=feeLabel(r.kind,r.source_key); return { ...r, ...(labels?{name_ar:labels[0],name_en:labels[1]}:{}), amount: L.money(L.units(r.amount)), paid: L.money(L.units(r.paid)), outstanding: L.money(legal), bookOutstanding: L.money(book > 0n ? book : 0n), status: legal === 0n ? (L.units(r.credited) === L.units(r.amount) ? 'Corrected' : 'Paid') : L.units(r.paid) > 0n ? 'Partial' : 'Unpaid', dueOn: r.due_on.toISOString().slice(0, 10), invoiceNumber: String(r.invoice_number), ...(registerCipher?{oldNumber:r.kind==='financial'&&r.payload_cipher?registerCipher.open(r.payload_cipher).oldNumber??'':''}:{}), payload_cipher: undefined }; }); }
export async function customer(c: any, m: any, id: string, co: string, vehicle?: string) {
    const r = (await c.query('select * from ab.customers where id=$1', [id])).rows[0];
    requireOk(r && r.status === 'Active' && customerCan(m, 'view', r.company_id), 403, 'denied');
    if (vehicle) {
        const v = (await c.query('select customer_id from ab.vehicles where id=$1 and company_id=$2', [vehicle, co])).rows[0];
        requireOk(v?.customer_id === id, 422, 'invalidReference');
    }
    return r;
}
export async function invoice(c: any, cipher: any, m: any, s: any, d: any) {
 company(m,d.companyId);requireOk(exactFinancialParty(d),422,'financialPartyRequired');
 if(d.contractingCompanyId)await contractingParty(c,m,d.contractingCompanyId,d.companyId);else await customer(c,m,d.customerId,d.companyId,d.vehicleId);
 const it=await item(c,cipher,m,d.itemId,d.companyId);if(it.data.recurrenceBinding==='explicit'&&it.data.recurrence==='contract')requireOk(d.contractId&&d.contractVehicleId&&d.contractingCompanyId,403,'contractScheduleAuthoritative');requireOk(it.data.invoice&&it.data.methods.includes(d.mode||'manual'),403,'denied');await open(c,d.companyId,d.issuedOn);
 requireOk(!(await c.query('select id from ab.finance_invoice_links where company_id=$1 and source_key=$2',[d.companyId,d.sourceKey])).rowCount,409,'duplicate');
 const id=randomUUID(),invoiceNumber=await number(c,s.tenant_id,'invoice'),columns=d.contractingCompanyId?',contracting_company_id':'',placeholder=d.contractingCompanyId?',$13':'';
 await c.query("insert into ab.vehicle_invoices(id,tenant_id,company_id,customer_id,vehicle_id,invoice_number,kind,source_key,due_on,amount,currency,payload_cipher,created_by"+columns+")values($1,$2,$3,$4,$5,$6,'financial',$7,$8,$9,$10,$11,$12"+placeholder+")",[id,s.tenant_id,d.companyId,d.customerId||null,d.vehicleId||null,invoiceNumber,'financial:'+d.sourceKey,d.dueOn,d.amount,d.currency,cipher.seal({itemId:d.itemId,description:d.description||'',issuedOn:d.issuedOn,source:d.mode||'manual',...(d.mode==='bulk'&&d.oldNumber?{oldNumber:d.oldNumber}:{}),...(d.manualFingerprint?{manualFingerprint:d.manualFingerprint,externalReference:d.externalReference}:{}),...(d.contractVehicleId?{contractVehicleId:d.contractVehicleId,contractId:d.contractId}: {})}),s.user_id,...(d.contractingCompanyId?[d.contractingCompanyId]:[])]);
 await linkInvoice(c,cipher,m,s,id,it,d.issuedOn,d.sourceKey);return {id,...(d.manualFingerprint?{invoiceNumber:String(invoiceNumber)}:{})};
}
export async function linkInvoice(c: any, cipher: any, m: any, s: any, id: string, it: any, date: string, key: string) {
    const i = (await c.query('select * from ab.vehicle_invoices where id=$1', [id])).rows[0];
    requireOk(i, 404, 'notFound');
    await checkItemAccounts(c,it.data,i.company_id,i.currency);
    await c.query('insert into ab.finance_invoice_links(id,tenant_id,company_id,invoice_id,item_id,issued_on,source_key,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), s.tenant_id, i.company_id, id, it.id, date, key, s.user_id]);
    const ar = await resolve(c, i.company_id, i.currency, it.data.receivableId), income = await resolve(c, i.company_id, i.currency, it.data.revenueId);
    requireOk(ar.kind === 'asset' && ['income', 'liability'].includes(income.kind), 422, 'accountMappingRequired');
    let principal=0n;
    if(i.kind==='finance'&&i.contract_id&&(await c.query("select to_regclass('ab.investor_funding_requests') ok")).rows[0].ok){
        const funding=(await c.query(`select f.amount::text,f.terms_cipher from ab.vehicles v
          join ab.investor_funding_requests f on f.request_id=v.request_id
          join ab.vehicle_funds u on u.request_id=f.request_id
          join ab.investor_agreements a on a.id=f.agreement_id and a.company_id is null
          where v.id=$1 and v.company_id=$2`,[i.vehicle_id,i.company_id])).rows[0];
        if(funding){
            requireOk(!cipher.open(i.payload_cipher).rescheduleNumber,409,'historicalAccountingReviewRequired');
            const schedule=(await c.query(`select id,amount::text from ab.vehicle_invoices
              where contract_id=$1 and vehicle_id=$2 and kind='finance' order by due_on,invoice_number`,[i.contract_id,i.vehicle_id])).rows;
            const sum=(items:any[]):bigint=>items.reduce((n:bigint,x:any)=>n+L.units(x.amount),0n);
            const prior=sum(schedule.slice(0,schedule.findIndex((x:any)=>x.id===id))),total=sum(schedule);
            const funded:bigint=L.units(funding.amount);
            requireOk(total>=funded&&total>0n,409,'historicalAccountingReviewRequired');
            const proRata=cipher.open(funding.terms_cipher).principalRecoveryMethod==='pro_rata';
            const cumulative=(n:bigint)=>proRata?n*funded/total:n<funded?n:funded;
            principal=cumulative(prior+L.units(i.amount))-cumulative(prior);
        }
    }
    const taxable:bigint=L.units(i.amount)-principal;
    const rate = L.units(it.data.taxRate || '0'), tax = rate ? (taxable * rate + (100000n + rate) / 2n) / (100000n + rate) : 0n;
    const lines=[line(ar,L.units(i.amount))];
    if(taxable>tax)lines.push(line(income,-(taxable-tax)));
    if(principal){
        const cfg=await config(c,cipher,i.company_id);
        const source=await chart(c,i.company_id,i.currency,cfg.custodyAccountId,'asset');
        requireOk(source.id!==ar.id,422,'fundingPrincipalMappingRequired');
        lines.push(line(source,-principal));
    }
    if (tax) {
        const taxAccount = await resolve(c, i.company_id, i.currency, it.data.taxAccountId);
        requireOk(!/^2106(?:[:-]|$)/.test(taxAccount.code)&&taxAccount.kind === 'liability', 422, 'accountMappingRequired');
        lines.push(line(taxAccount, -tax));
    }
    await journal(c, cipher, s, i.company_id, date, i.currency, 'invoice:' + id, lines, { invoiceId: id, itemId: it.id, principal:L.money(principal), taxRate: it.data.taxRate || '0', taxAmount: L.money(tax) });
    return id;
}
export async function custody(c: any, co: string, holder: string, currency: string, receipt?: string, kind = 'cash') { return (await c.query('select r.id,r.reference,r.item_id,r.kind,sum(m.amount)::text amount,min(m.created_at) since from ab.finance_custody_moves m join ab.finance_receipts r on r.id=m.receipt_id where m.company_id=$1 and m.holder_id=$2 and m.currency=$3 and r.kind=$5 and($4::uuid is null or r.id=$4)group by r.id having sum(m.amount)>0 order by min(m.created_at),r.id', [co, holder, currency, receipt || null, kind])).rows; }
export async function move(c: any, s: any, co: string, receipt: string, holder: string, currency: string, amount: bigint, key: string, date = today()) { await c.query('insert into ab.finance_custody_moves(id,tenant_id,company_id,receipt_id,holder_id,currency,amount,source_key,created_by,effective_on)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [randomUUID(), s.tenant_id, co, receipt, holder, currency, L.money(amount), key, s.user_id, date]); }
export async function moveAmount(c: any, s: any, co: string, holder: string, currency: string, amount: bigint, key: string, to?: string, date = today(), kind = 'cash', reserved?:Map<string,bigint>) {
    let remaining = amount;
    const moved:{id:string;amount:bigint}[]=[];
    for (const r of await custody(c, co, holder, currency, undefined, kind)) {
        if (!remaining)
            break;
        const available=L.units(r.amount)-(reserved?.get(r.id)||0n);
        if(available<=0n)continue;
        const taken = available < remaining ? available : remaining;
        await move(c, s, co, r.id, holder, currency, -taken, key + ':out:' + r.id, date);
        if (to)
            await move(c, s, co, r.id, to, currency, taken, key + ':in:' + r.id, date);
        moved.push({id:r.id,amount:taken});
        remaining -= taken;
    }
    requireOk(remaining === 0n, 409, 'insufficientCustody');
    return moved;
}
export async function bankPosting(c: any, cipher: any, m: any, s: any, d: any) {
    const b = m.bank.list().find((b: any) => b.id === d.bankAccountId);
    requireOk(b && b.companyId === d.companyId && b.status === 'Active' && b.currency === d.currency, 422, 'inactiveBank');
    requireOk(d.effectiveOn >= b.openedAt, 422, 'invalidDate');
    await open(c, d.companyId, d.effectiveOn);
    const counter = await chart(c, d.companyId, d.currency, d.counterpartId);
    requireOk(counter.kind !== 'bank', 422, 'accountMappingRequired');
    const id = randomUUID(), op = { id, company_id: d.companyId, bank_account_id: b.id, kind: d.kind, amount: d.amount, currency: d.currency, counterpart_id: counter.id, direction: 'credit' };
    await c.query("insert into ab.finance_operations(id,tenant_id,company_id,kind,bank_account_id,amount,currency,effective_on,direction,reason,reference,counterpart_id,cheque_id,integration_refs,created_by,payment_method)values($1,$2,$3,$4,$5,$6,$7,$8,'credit',$9,$10,$11,$12,$13,$14,$15)", [id, s.tenant_id, d.companyId, d.kind, b.id, d.amount, d.currency, d.effectiveOn, d.reason, d.reference, counter.id, d.chequeId || null, d.integrationRefs || {}, s.user_id, d.chequeId ? 'cheque' : 'electronic']);
    const rows = P.journal(op, m.state.bankAccounts, (await c.query('select * from ab.finance_chart')).rows);
    for (const l of rows)
        await c.query('insert into ab.finance_entries(id,tenant_id,operation_id,company_id,chart_id,bank_account_id,debit,credit,currency)values($1,$2,$3,$4,$5,$6,$7,$8,$9)', [randomUUID(), s.tenant_id, id, l.company_id, l.chart_id, l.bank_account_id, l.debit, l.credit, l.currency]);
    await c.query("update ab.finance_operations set status='Approved',approved_by=$2,approved_at=now()where id=$1", [id, s.user_id]);
    await event(c, cipher, s, d.companyId, id, 'bank_posted', null, { ...d, lines: rows });
    return id;
}
export async function allocateReceipt(c: any, s: any, r: any, cipher: any) {
    let left = L.units(r.amount);
    const selection=r.payload_cipher?cipher.open(r.payload_cipher):{},target=selection.targetInvoiceId;
    const bills = await invoices(c, { companyId: r.company_id, customerId: r.customer_id, contractingCompanyId:r.contracting_company_id, vehicleId: r.vehicle_id, currency: r.currency });
    for (const b of bills.filter((b: any) => (!target||b.id===target) && b.item_id === r.item_id && (b.contracting_company_id||null)===(r.contracting_company_id||null) && b.customer_id===r.customer_id && b.vehicle_id === r.vehicle_id && L.units(b.outstanding) > 0n)) {
        if(b.kind==='service'&&(b.dueOn>today()||r.received_on&&b.dueOn>new Date(r.received_on).toISOString().slice(0,10))){
            requireOk(target!==b.id&&!selection.invoiceAllocations?.some((a:any)=>a.invoiceId===b.id),409,'invoiceNotDue');
            continue;
        }
        if(selection.invoiceAllocations&&!selection.invoiceAllocations.some((a:any)=>a.invoiceId===b.id))continue;
        const explicit=selection.invoiceAllocations?.find((a:any)=>a.invoiceId===b.id);if(explicit)requireOk(L.units(explicit.amount)<=L.units(b.outstanding)&&L.units(explicit.amount)<=left,409,'allocationChanged');
        const take = explicit?L.units(explicit.amount):L.units(b.outstanding) < left ? L.units(b.outstanding) : left;
        if (!take)
            break;
        if(!selection.work){
            const registered=await c.query("select 1 from ab.finance_events where entity_id=$1 and company_id=$2 and action='work_registered'",[b.id,r.company_id]);
            requireOk(!registered.rowCount,409,'workReceiptRequired');
        }
        await c.query('insert into ab.vehicle_allocations(id,tenant_id,company_id,invoice_id,receipt_id,amount,created_by)values($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), s.tenant_id, r.company_id, b.id, r.id, L.money(take), s.user_id]);
        left -= take;
    }
    if(selection.work)requireOk(selection.work.invoiceId===target&&left===0n,409,'allocationChanged');
    if(selection.invoiceAllocations)requireOk(left===L.units(selection.advance||'0'),409,'allocationChanged');
    return left;
}
export async function workTaxLines(c:any,cipher:any,r:any,it:any){
    const w=cipher.open(r.payload_cipher).work;
    if(!w||!L.units(w.tax))return [];
    const tax=await chart(c,r.company_id,r.currency,w.taxChartId,'liability');
    const payable=await resolve(c,r.company_id,r.currency,it.data.payableId);
    requireOk(payable.kind==='liability'&&tax.id!==payable.id,422,'accountMappingRequired');
    return [line(payable,L.units(w.tax)),line(tax,-L.units(w.tax))];
}
export async function postReceipt(c: any, cipher: any, m: any, s: any, r: any, method: string, date: string) {
    const it = await item(c, cipher, m, r.item_id, r.company_id, true);
    await checkItemAccounts(c,it.data,r.company_id,r.currency);
    const cfg = await config(c, cipher, r.company_id);
    const postingAccount=async(field:'custodyAccountId'|'chequeTransitAccountId'|'customerCreditAccountId',kind:string)=>{
        const ref=collectionAccount(cfg,r.company_id,field);
        try{return await chart(c,r.company_id,r.currency,ref,kind);}
        catch(error){
            if(!(error instanceof ApiError)||error.message!=='accountMappingRequired')throw error;
            const names=ref?(await c.query('select name_ar "nameAr",name_en "nameEn" from ab.finance_chart where id=$1 and company_id=$2',
                [ref,r.company_id])).rows[0]:null;
            throw Object.assign(new ApiError(409,'itemAccountingMappingPending'),{companyId:r.company_id,itemId:r.item_id,missingAccounts:[{field,...names}]});
        }
    };
    const debit=await postingAccount(method==='cash'?'custodyAccountId':'chequeTransitAccountId','asset');
    const ar=await resolve(c,r.company_id,r.currency,it.data.receivableId);
    const extra = await allocateReceipt(c, s, r, cipher), settled = L.units(r.amount) - extra, lines = [line(debit, L.units(r.amount))];
    if (settled)
        lines.push(line(ar, -settled));
    if (extra)
        lines.push(line(await postingAccount('customerCreditAccountId','liability'), -extra));
    lines.push(...await workTaxLines(c,cipher,r,it));
    await journal(c, cipher, s, r.company_id, date, r.currency, 'receipt:' + r.id, lines, { receiptId: r.id, excess: L.money(extra), method });
    return extra;
}

export async function createFinancialVoucher(c: any, cipher:any, m: any, s: any, d: any, details: any = {}) {
        need(m, 'voucher_create', d.companyId);
        company(m, d.companyId);
        const it = await item(c, cipher, m, d.itemId, d.companyId);
        requireOk(it.data.payment, 403, 'denied');
        if(it.data.refundable??it.category==='work_amount')
            requireOk(details.alreadyAccrued&&details.receiptBatchId&&(details.refundReceiptId||details.workInvoiceId),409,'refundUnavailable');
        requireOk(!d.sourceKey?.startsWith('refund:')||details.refundReceiptId,422,'invalidReference');
        await checkItemAccounts(c,it.data,d.companyId,d.currency);
        if (d.customerId)
            await customer(c, m, d.customerId, d.companyId);
        const key = randomUUID(), n = await number(c, s.tenant_id, 'voucher');
        await c.query('insert into ab.finance_vouchers(id,tenant_id,company_id,item_id,customer_id,number,source_key,amount,currency,issued_on,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [key, s.tenant_id, d.companyId, it.id, d.customerId || null, n, d.sourceKey, d.amount, d.currency, d.issuedOn, cipher.seal({ ...d, ...details }), s.user_id]);
        await event(c, cipher, s, d.companyId, key, 'voucher_created', null, { ...d, ...details });
        return { id: key, number: String(n), status: 'Pending' };
    }
