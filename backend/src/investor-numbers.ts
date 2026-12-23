import {requireOk} from './core.js';

const key='ledger-investor-sequence-v1';
const account=/^(INV|IF)-([a-f0-9]{32})(?:[:-]([A-Z]{3}))?$/;
export const reservedInvestorCode=(code:string)=>/^(22|23)\d{2,}$/.test(code)||/^(INV|IF)-\d+(?:[:-][A-Z]{3})?$/i.test(code);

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
    // Never adopt pre-existing unrelated numeric accounts as investor liabilities.
    const occupied=(await c.query(`select code from ab.finance_accounts where tenant_id=$1 and code ~ '^(22|23)[0-9]{2,}$'
      union select code from ab.finance_chart where tenant_id=$1 and code ~ '^(22|23)[0-9]{2,}$'`,[tenant])).rows;
    for(const {code} of occupied)used.add(Number(code.slice(2)));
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


export function investorCode(n:number,capital:boolean){
    requireOk(Number.isSafeInteger(n)&&n>0,409,'investorCapitalAccountMismatch');
    return (capital?'22':'23')+String(n).padStart(2,'0');
}

export async function investorKey(c:any,cipher:any,tenant:string,id:string,capital:boolean){
    const ref=id.replaceAll('-','');
    const numbers=await investorNumbers(c,cipher,tenant,true);
    const code=investorCode(numbers[ref],capital);
    const old=(capital?'INV-':'IF-')+ref;
    const found=(await c.query('select code from ab.finance_accounts where tenant_id=$1 and code in ($2,$3)',[tenant,code,old])).rows;
    requireOk(found.length<=1,409,'investorCapitalAccountMismatch');
    return found[0]?.code||code;
}

// Keep existing numeric definitions intact. Allocate legacy non-numeric input
// in a separate range under its account class, serialized across both writers.
export async function accountCode(c:any,tenant:string,kind:string,raw:string){
    const code=raw.trim().replace(/[٠-٩]/g,x=>String(x.charCodeAt(0)-1632));
    requireOk(!reservedInvestorCode(code),422,'invalidReference');
    await c.query('select pg_advisory_xact_lock(hashtext($1))',['account-number:'+tenant]);
    const occupied=new Set((await c.query('select code from ab.finance_chart where tenant_id=$1',[tenant])).rows.map((r:any)=>r.code.split(/[:-]/)[0]));
    if((await c.query("select to_regclass('ab.finance_accounts') present")).rows[0].present)
        for(const row of (await c.query('select code from ab.finance_accounts where tenant_id=$1',[tenant])).rows)occupied.add(row.code);
    if(/^\d+$/.test(code)){
        requireOk(!occupied.has(code),409,'duplicate');
        return code;
    }
    const group:Record<string,string>={asset:'12',bank:'12',liability:'24',equity:'32',income:'42',expense:'52'};
    requireOk(group[kind],422,'invalidReference');
    for(let n=1;n<=occupied.size+1;n++){
        const next=group[kind]+String(n).padStart(2,'0');
        if(!occupied.has(next))return next;
    }
    throw Error('accountCodeUnavailable');
}

export async function investorLabels(c:any,cipher:any,tenant:string,rows:any[]){
    const numbers=rows.some(row=>account.test(row.code))?await investorNumbers(c,cipher,tenant):{};
    const legacy=new Map<string,string>();
    const base=(code:string)=>code.replace(/[:-][A-Z]{3}$/,'');
    if(rows.some(row=>!account.test(row.code)&&!/^\d+$/.test(base(row.code)))){
        const book=(await c.query("select to_regclass('ab.finance_accounts') present")).rows[0].present;
        const all=(await c.query(`select code,kind,created_at,id from ab.finance_chart where tenant_id=$1
           ${book?'union all select code,kind,created_at,id from ab.finance_accounts where tenant_id=$1':''}
           order by created_at,id`,[tenant])).rows;
        const taken=new Set(all.map((a:any)=>base(a.code)));
        const group:Record<string,string>={asset:'13',bank:'13',liability:'25',equity:'33',income:'43',expense:'53'};
        for(const a of all){
            const ref=base(a.code);
            if(account.test(a.code)||/^\d+$/.test(ref)||legacy.has(ref))continue;
            requireOk(group[a.kind],409,'invalidReference');
            let n=1;
            while(taken.has(group[a.kind]+String(n).padStart(2,'0')))n++;
            const number=group[a.kind]+String(n).padStart(2,'0');
            taken.add(number);legacy.set(ref,number);
        }
    }
    for(const row of rows){
        const match=account.exec(row.code);
        if(match)row.code=investorCode(numbers[match[2]],match[1]==='INV');
        else if(/^\d+[:-][A-Z]{3}$/.test(row.code))row.code=row.code.split(/[:-]/)[0];
        else if(legacy.has(base(row.code)))row.code=legacy.get(base(row.code));
    }
}
