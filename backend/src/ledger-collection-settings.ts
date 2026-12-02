import {ApiError} from './core.js';
import {itemAccountDefinitions} from './item-accounting-mapping.js';

export const groupCollectionKey='ledger:group-defaults';
export const collectionAccounts={
    custodyAccountId:['custodyDefinitionId','asset'],
    chequeTransitAccountId:['chequeTransitDefinitionId','asset'],
    customerCreditAccountId:['customerCreditDefinitionId','liability']
} as const;
export const collectionCalendar=['depositDays','workdays','holidays'] as const;
export const collectionSettingFields=[...Object.keys(collectionAccounts),...collectionCalendar,'currency'];

export async function collectionSettings(c:any,cipher:any,companyId:string){
    const key='ledger:'+companyId;
    const rows=(await c.query('select key,value from ab.settings where key=any($1::text[])',[[key,groupCollectionKey]])).rows;
    const values=new Map<string,any>(rows.map((r:any)=>[r.key,cipher.open(r.value.cipher)]));
    return {local:values.get(key)||{},group:values.get(groupCollectionKey)||null};
}

export async function effectiveCollectionSettings(c:any,cipher:any,companyId:string){
    const {local,group}=await collectionSettings(c,cipher,companyId);
    if(!group)return local;
    const currency=local.currency||group.currency;
    const inherited:any={currency};
    for(const key of collectionCalendar)inherited[key]=group[key];
    const missing:any[]=[];
    const needed=Object.entries(collectionAccounts).filter(([field])=>!Object.hasOwn(local,field));
    if(needed.length){
        const charts=(await c.query(`select ch.id,ch.kind,ch.definition_id
            from ab.finance_chart ch join ab.finance_accounts a on a.id=ch.definition_id
            where ch.company_id=$1 and ch.currency=$2 and ch.active and a.active
            order by ch.code,ch.id`,[companyId,currency])).rows;
        const definitions=await itemAccountDefinitions(c);
        for(const [field,[key,kind]] of needed){
            const chart=charts.find((row:any)=>row.definition_id===group[key]&&row.kind===kind);
            if(chart)inherited[field]=chart.id;
            else missing.push({field,...definitions.get(group[key])});
        }
    }
    return {...inherited,...local,missingCollectionAccounts:missing};
}

export function collectionAccount(settings:any,companyId:string,field:keyof typeof collectionAccounts){
    const missing=settings.missingCollectionAccounts?.find((row:any)=>row.field===field);
    if(missing)throw Object.assign(new ApiError(409,'itemAccountingMappingPending'),{companyId,missingAccounts:[missing]});
    return settings[field];
}

export async function collectionSettingsReview(c:any,cipher:any,companyId:string,companies:any[],proposed?:any){
    const {local,group:saved}=await collectionSettings(c,cipher,companyId);
    const group=proposed||saved;
    if(!group||!companies.length)return {group,localOverride:collectionSettingFields.some(key=>Object.hasOwn(local,key)),differences:[]};
    const rows=(await c.query('select key,value from ab.settings where key=any($1::text[])',
        [companies.map(co=>'ledger:'+co.id)])).rows;
    const definitions=(await c.query('select id,definition_id from ab.finance_chart')).rows;
    const chartDefinitions=new Map(definitions.map((row:any)=>[row.id,row.definition_id]));
    const names=new Map(companies.map(co=>[co.id,{nameAr:co.arabicName,nameEn:co.englishName}]));
    const differences=rows.flatMap((row:any)=>{
        const config=cipher.open(row.value.cipher);
        const fields=collectionSettingFields.filter(field=>{
            if(!Object.hasOwn(config,field))return false;
            const account=collectionAccounts[field as keyof typeof collectionAccounts];
            if(account)return chartDefinitions.get(config[field])!==group[account[0]];
            const canonical=(value:any)=>Array.isArray(value)?[...value].sort():value;
            return JSON.stringify(canonical(config[field]))!==JSON.stringify(canonical(group[field]));
        });
        return fields.length?[{...names.get(row.key.slice('ledger:'.length)),fields}]:[];
    });
    return {group,localOverride:collectionSettingFields.some(key=>Object.hasOwn(local,key)),differences};
}
