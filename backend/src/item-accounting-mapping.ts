import { ApiError } from './core.js';

export const itemAccountFields = ['receivableId', 'revenueId', 'expenseId', 'payableId', 'taxAccountId', 'taxRate'] as const;
const prefix = 'ledger-item-mapping:';
export const itemMappingKey = (itemId: string, companyId: string) => prefix + itemId + ':' + companyId;

export function itemAccountMapping(data: any) {
    return Object.fromEntries(itemAccountFields.map(key => [key, data[key] ?? (key === 'taxRate' ? '0' : null)]));
}

export function requiredItemAccounts(data: any) {
    const accounts: [string, string[]][] = [];
    if (data.invoice || data.receipt) accounts.push(['receivableId', ['asset']]);
    if (data.invoice) accounts.push(['revenueId', ['income', 'liability']]);
    if (data.payment) accounts.push(['expenseId', ['expense', 'liability', 'asset']], ['payableId', ['liability']]);
    if (Number(data.taxRate || 0)) accounts.push(['taxAccountId', ['liability']]);
    return accounts;
}

export async function itemAccountCharts(c: any, companyId: string) {
    return (await c.query(`select ch.definition_id, ch.kind, ch.currency
        from ab.finance_chart ch join ab.finance_accounts a on a.id=ch.definition_id
        where ch.company_id=$1 and ch.active and a.active`, [companyId])).rows;
}

export function validItemAccounts(data: any, charts: any[], currency?: string) {
    // All required accounts must coexist in one currency; each transaction also resolves its own currency.
    const currencies = currency ? [currency] : [...new Set(charts.map(chart => chart.currency))];
    return currencies.some(code => requiredItemAccounts(data).every(([field, kinds]) => charts.some(chart =>
        chart.currency === code && chart.definition_id === data[field] && kinds.includes(chart.kind))));
}

export function companyItemData(definition: any, approved?: any) {
    return approved ? { ...definition, ...approved, mappingPending:false } : definition.mappingPending ? null : definition;
}

export async function approvedItemMapping(c: any, cipher: any, itemId: string, companyId: string) {
    const row = (await c.query('select value from ab.settings where key=$1', [itemMappingKey(itemId, companyId)])).rows[0];
    return row ? cipher.open(row.value.cipher) : undefined;
}

export async function itemAccountDefinitions(c:any){
    const rows=(await c.query('select id,code,name_ar,name_en from ab.finance_accounts')).rows;
    return new Map<string,{nameAr:string;nameEn:string;code:string}>(rows.map((row:any)=>[
        row.id,{code:row.code,nameAr:row.name_ar,nameEn:row.name_en}
    ]));
}

export function missingItemAccounts(data:any,charts:any[],definitions:Awaited<ReturnType<typeof itemAccountDefinitions>>,currency?:string){
    const required=requiredItemAccounts(data);
    const currencies=currency?[currency]:[...new Set(charts.map(chart=>chart.currency))];
    const missingFor=(code:string)=>required.filter(([field,kinds])=>!charts.some(chart=>
        chart.currency===code&&chart.definition_id===data[field]&&kinds.includes(chart.kind)));
    const missing=currencies.length?currencies.map(missingFor).reduce((best,next)=>next.length<best.length?next:best):required;
    return missing.map(([field])=>({field,...definitions.get(data[field])}));
}

export async function checkItemAccounts(c: any, data: any, companyId: string, currency?: string) {
    const charts=await itemAccountCharts(c,companyId);
    if(!data.mappingPending&&validItemAccounts(data,charts,currency))return;
    throw Object.assign(new ApiError(409,'itemAccountingMappingPending'),{
        companyId,missingAccounts:missingItemAccounts(data,charts,await itemAccountDefinitions(c),currency)
    });
}

// Install only canonical group account definitions used by active shared items.
// Bank accounts, company overrides, balances and posting configuration stay local.
export async function setupSharedItemAccounts(c:any,cipher:any,tenantId:string,companyId:string,actorId:string){
    if(!(await c.query("select to_regclass('ab.finance_items') ok")).rows[0].ok)return [];
    const items=(await c.query("select payload_cipher from ab.finance_items where active and category<>'monthly_followup'")).rows;
    const required=new Set<string>();
    for(const row of items){
        const data=cipher.open(row.payload_cipher);
        if(data.mappingPending)continue;
        for(const [field] of requiredItemAccounts(data))if(data[field])required.add(data[field]);
    }
    if(!required.size)return [];
    return prepareGroupChart(c,tenantId,companyId,actorId,[...required]);
}

export async function lockAccountNature(c:any,tenantId:string,exclusive=false){
    const query=exclusive?'select pg_advisory_xact_lock(hashtextextended($1,0))':
        'select pg_advisory_xact_lock_shared(hashtextextended($1,0))';
    await c.query(query,[tenantId+':ledger-account-nature']);
}

export async function prepareGroupChart(c:any,tenantId:string,companyId:string,actorId:string,definitionIds:string[]|null=null){
    if(!(await c.query("select to_regclass('ab.finance_accounts') ok")).rows[0].ok)return [];
    await lockAccountNature(c,tenantId);
    return (await c.query(`insert into ab.finance_chart
        (id,tenant_id,company_id,code,name_ar,name_en,kind,currency,created_by,definition_id)
        select gen_random_uuid(),$1,$2,account.code||':'||source.currency,account.name_ar,account.name_en,
               account.kind,source.currency,$3,account.id
        from ab.finance_accounts account
        join lateral (select distinct currency from ab.finance_chart chart
            where chart.tenant_id=$1 and chart.definition_id=account.id and chart.active
              and chart.kind=account.kind and chart.bank_account_id is null) source on true
        where account.tenant_id=$1 and account.active and account.code !~ '^((INV|IF)-[a-f0-9]{32}|(22|23)[0-9]{2,})$' and ($4::uuid[] is null or account.id=any($4::uuid[]))
          and not exists(select 1 from ab.settings policy where policy.tenant_id=$1
              and policy.key='ledger-account-local:'||account.id::text)
          and not exists(select 1 from ab.finance_chart bank where bank.tenant_id=$1
              and bank.definition_id=account.id and bank.bank_account_id is not null)
          and not exists(select 1 from ab.finance_chart local where local.tenant_id=$1
              and local.company_id=$2 and local.definition_id=account.id and local.currency=source.currency)
        on conflict(tenant_id,company_id,code) do nothing returning id,definition_id,currency`,
        [tenantId,companyId,actorId,definitionIds])).rows;
}

// The catalogue company list controls management, not which legal books can
// use the shared definition. Resolve the same definition for display and posting.
export function postingItem(category:string,definition:any,override?:any){
    const data=companyItemData(definition,override);
    if(!data||category!=='work_amount')return data;
    // Use only the liability already designated by the work item. Never
    // select an account by code/name, or replace conflicting mappings.
    const accounts=new Set([data.revenueId,data.payableId,data.expenseId].filter(Boolean));
    if(accounts.size!==1||Number(data.taxRate||0)!==0||!data.invoice||!data.receipt)return data;
    const [liability]=accounts;
    return {...data,refundable:true,payment:true,revenueId:liability,expenseId:liability,payableId:liability};
}

export function postingReady(category:string,data:any,charts:any[]){
    if(!data||data.mappingPending)return false;
    if(category!=='work_amount')return validItemAccounts(data,charts);
    return !!(data.refundable&&data.invoice&&data.receipt&&data.payment&&data.payableId&&
        data.revenueId===data.payableId&&data.expenseId===data.payableId&&!Number(data.taxRate||0)&&
        validItemAccounts(data,charts,'AED'));
}
