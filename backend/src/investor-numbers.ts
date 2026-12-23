import {requireOk} from './core.js';

const key='ledger-investor-sequence-v1';
const account=/^(INV|IF)-([a-f0-9]{32})(?:[:-]([A-Z]{3}))?$/;
export const reservedInvestorCode=(code:string)=>/^(INV|IF)-\d+(?:[:-][A-Z]{3})?$/i.test(code);

// Serialize allocations in the profile transaction. Reserve legacy numbers before
// selective removal, retaining the high water mark even after profiles disappear.
export async function investorNumbers(c:any,cipher:any,tenant:string,persist=false){
    if(persist)await c.query('select pg_advisory_xact_lock(hashtext($1))',[key+tenant]);
    const prior=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',[tenant,key])).rows[0];
    const state=prior?cipher.open(prior.value.cipher):{last:0,numbers:{}};
    const numbers:Record<string,number>=state.numbers;
    const values=Object.values(numbers);
    requireOk(Number.isSafeInteger(state.last)&&state.last>=0&&new Set(values).size===values.length&&
        values.every(n=>Number.isSafeInteger(n)&&n>0&&n<=state.last),409,'investorCapitalAccountMismatch');
    const original=state.last;
    const used=new Set<number>();
    const codes=(await c.query(`select code from ab.finance_accounts where tenant_id=$1 and code ~* '^(INV|IF)-[0-9]+([:-][A-Z]{3})?$'`,[tenant])).rows;
    for(const {code} of codes)used.add(Number(code.split(/[:-]/)[1]));
    requireOk(!values.some(n=>used.has(n)),409,'investorCapitalAccountMismatch');
    // Before the first reservation, a ledger reader may see accounts but not
    // profiles. Use the same legacy capital-account order for every such reader.
    const profiles=(await c.query(`select ref from (
        select substring(code from 5) ref,0 priority,created_at,id from ab.finance_accounts
        where tenant_id=$1 and code ~ '^INV-[a-f0-9]{32}$'
        union all
        select replace(id::text,'-',''),1,created_at,id from ab.investor_profiles
        where tenant_id=$1
    ) refs order by priority,created_at,id`,[tenant])).rows;
    for(const {ref} of profiles){
        if(numbers[ref])continue;
        do{state.last++;}while(used.has(state.last));
        numbers[ref]=state.last;
    }
    if(persist&&state.last!==original)await c.query(`insert into ab.settings(tenant_id,key,value) values($1,$2,$3)
        on conflict(tenant_id,key) do update set value=excluded.value`,[tenant,key,{cipher:cipher.seal(state)}]);
    return numbers;
}

export async function investorLabels(c:any,cipher:any,tenant:string,rows:any[]){
    if(!rows.some(row=>account.test(row.code)))return;
    const numbers=await investorNumbers(c,cipher,tenant);
    for(const row of rows){
        const match=account.exec(row.code);
        if(!match)continue;
        const n=numbers[match[2]];
        row.code=match[1]+'-'+(n?String(n).padStart(3,'0'):'—')+(match[3]?'-'+match[3]:'');
    }
}
