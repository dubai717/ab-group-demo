import {z} from 'zod';
import {requireOk} from './core.js';
import {customerCan} from './customers.js';
import {vehicleRight,today} from './vehicle-domain.js';

const id=z.uuid();
export const service=z.enum(['passenger','furniture','freight','other']);
const participation=z.enum(['seeking','own_contract','inactive']);
const availability=z.enum(['now','from','contracted']);
const moment=z.iso.datetime({offset:true});
const vehicleWorkProfile=z.object({service,participation,availability,availableFrom:z.iso.date().optional(),
    lastContact:moment.optional(),nextAt:moment.optional(),followupResult:z.string().trim().max(2000).optional()}).strict().refine(x=>x.availability!=='from'||!!x.availableFrom);
export const opportunityWindow=z.object({
    service:service.optional(), serviceFrom:z.iso.date().optional(),serviceTo:z.iso.date().optional()
});
export function matchOpportunity(vehicles:any[],companyId:string,request:any,day:string){
    if(!request.service)return [];
    const requestedStart=request.serviceFrom||day,end=request.serviceTo||requestedStart;
    if(end<day)return [];
    const start=requestedStart<day?day:requestedStart;
    return vehicles.filter(v=>v.companyId===companyId&&v.participation==='seeking'&&v.service===request.service&&
        (v.recordedAvailability==='now'||v.recordedAvailability==='from'&&v.availableFrom<=start)&&
        !v.bookings.some((b:any)=>b.start<=end&&b.end>=start));
}
export function rankMarketingOpportunity(row:any,day:string){
    const days=row.nextDay?Math.round((Date.parse(row.nextDay)-Date.parse(day))/86400000):null;
    const deadline=days===null?0:days<0?100:days===0?75:Math.max(0,30-days);
    const stage=({negotiation:30,proposal:25,qualified:15,contacted:10,new:5} as Record<string,number>)[row.stage]||0;
    const since=row.lastContactDay?Math.max(0,Math.floor((Date.parse(day)-Date.parse(row.lastContactDay))/86400000)):null;
    return {score:deadline+stage+(since===null?10:Math.min(since,20))+(row.matches.length?10:0),days,since};
}

export function registerMarketingWorkspace(app:any,route:any,cipher:any,access:any,event:any,get:any){
    const dubaiDay=(value:string|Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(value));
    const allowed=(m:any)=>m.state.companies.filter((co:any)=>access(m,co.id)).map((co:any)=>co.id);
    async function vehicles(c:any,m:any){
        const companies=allowed(m).filter((co:string)=>vehicleRight(m,'view',co));
        const rows=(await c.query(`select v.id,v.company_id,v.file_number,v.customer_id,v.payload_cipher,
            cu.company_id customer_company,cu.file_number customer_number,cu.payload_cipher customer_payload
            from ab.vehicles v left join ab.customers cu on cu.id=v.customer_id
            where v.company_id=any($1::uuid[]) and v.status='Active' order by v.file_number limit 20001`,[companies])).rows;
        requireOk(rows.length<=20000,422,'registerTooLarge');
        const ids=rows.map((v:any)=>v.id);
        const settings=(await c.query(`select distinct on(entity_id) entity_id,payload_cipher,created_by from ab.marketing_events
            where entity_id=any($1::uuid[]) and company_id=any($2::uuid[]) and kind='vehicle_work_profile'
            order by entity_id,created_at desc,id desc`,[ids,companies])).rows;
        const configured=new Map<string,Partial<z.infer<typeof vehicleWorkProfile>>&{assignedUserId?:string}>(settings.map((r:any)=>[r.entity_id,{...cipher.open(r.payload_cipher).after,assignedUserId:r.created_by}]));
        const contracts=(await c.query(`select id,starts_on,ends_on,payload_cipher from ab.marketing_contracts
            where company_id=any($1::uuid[]) and state='Active' and ends_on >= $2`,[companies,today()])).rows;
        const bookings=new Map<string,{start:string;end:string}[]>();
        const add=(key:string,start:string,end:string)=>{const list=bookings.get(key)||[];list.push({start,end});bookings.set(key,list);};
        for(const contract of contracts){
            for(const v of cipher.open(contract.payload_cipher).fleetVehicles||[]){
                if(!v.detachedAt)add(v.vehicleId,v.startsOn||contract.starts_on.toISOString().slice(0,10),v.endsOn||contract.ends_on.toISOString().slice(0,10));
            }
        }
        const allocations=(await c.query(`select vehicle_id,starts_at,ends_at from ab.marketing_allocations
            where contract_id=any($1::uuid[]) and vehicle_id=any($2::uuid[]) and state='Active'`,[contracts.map((x:any)=>x.id),ids])).rows;
        for(const a of allocations)add(a.vehicle_id,dubaiDay(a.starts_at),dubaiDay(new Date(new Date(a.ends_at).getTime()-1)));
        return rows.map((r:any)=>{
            const v=cipher.open(r.payload_cipher),cfg=configured.get(r.id)||{};
            const canReadCustomer=r.customer_payload&&customerCan(m,'view',r.customer_company);
            const assigned=bookings.get(r.id)||[],recordedAvailability=cfg.availability||'unknown';
            return {id:r.id,companyId:r.company_id,number:String(r.file_number),plate:v.plate||'',type:v.vehicleType||'',
                customerId:canReadCustomer?r.customer_id:null,customerNumber:canReadCustomer?String(r.customer_number):'',
                customerName:canReadCustomer?cipher.open(r.customer_payload).fullName:'',
                service:cfg.service||'',participation:cfg.participation||'inactive',recordedAvailability,
                availability:assigned.some(b=>b.start<=today()&&b.end>=today())?'contracted':
                    recordedAvailability==='from'&&cfg.availableFrom&&cfg.availableFrom<=today()?'now':recordedAvailability,
                availableFrom:cfg.availableFrom||'',lastContact:cfg.lastContact||'',nextAt:cfg.nextAt||'',
                canEdit:access(m,r.company_id,true),bookings:assigned,assignedUserId:cfg.assignedUserId,followupResult:cfg.followupResult||''};
        });
    }
    app.get('/api/marketing/work-vehicles',route(async(c:any,m:any)=>{
        requireOk(allowed(m).length);
        return {rows:(await vehicles(c,m)).map(({bookings,assignedUserId,...row}:any)=>row)};
    }));
    app.post('/api/marketing/work-vehicles/:id',route(async(c:any,m:any,s:any,req:any)=>{
        const key=id.parse(req.params.id),d=vehicleWorkProfile.parse(req.body);
        const row=(await c.query("select id,company_id from ab.vehicles where id=$1 and status='Active' for update",[key])).rows[0];
        requireOk(row&&vehicleRight(m,'view',row.company_id)&&access(m,row.company_id,true));
        await event(c,s,row.company_id,key,'vehicle_work_profile',null,d);
        return {saved:true};
    }));
    async function opportunities(c:any,m:any,opportunityId?:string,knownFleet?:Awaited<ReturnType<typeof vehicles>>){
        const day=today(),scope=allowed(m);requireOk(scope.length);
        const rows=(await c.query(`select o.id,o.company_id,o.stage,o.assigned_user_id,o.revision,o.payload_cipher,p.payload_cipher prospect
            from ab.marketing_opportunities o join ab.marketing_prospects p on p.id=o.prospect_id and p.company_id=o.company_id
            where o.company_id=any($1::uuid[]) and ($2::uuid is null or o.id=$2)
            and ($2::uuid is not null or (o.assigned_user_id=$3 and o.stage not in ('contracted','lost')))
            limit 20001`,[scope,opportunityId||null,m.actor.id])).rows;
        requireOk(rows.length<=20000,422,'registerTooLarge');
        const fleet=knownFleet||await vehicles(c,m);
        return rows.map((r:any)=>{
            const p=cipher.open(r.prospect),o=cipher.open(r.payload_cipher);
            const matches=matchOpportunity(fleet,r.company_id,o,day).map(({bookings,assignedUserId,followupResult,...v})=>v);
            const row={id:r.id,companyId:r.company_id,stage:r.stage,title:o.title,partyAr:p.nameAr,partyEn:p.nameEn,
                revision:r.revision,nextAt:o.nextAt||'',nextDay:o.nextAt?dubaiDay(o.nextAt):'',lastContact:o.lastContact||'',lastContactDay:o.lastContact?dubaiDay(o.lastContact):'',
                result:o.followupResult||'',reason:o.followupReason||'',service:o.service||'',matches,
                canEdit:r.assigned_user_id===m.actor.id&&access(m,r.company_id,true)};
            return {...row,...rankMarketingOpportunity(row,day)};
        });
    }
    app.get('/api/marketing/opportunities/:id/matches',route(async(c:any,m:any,_s:any,req:any)=>{
        const rows=await opportunities(c,m,id.parse(req.params.id));requireOk(rows.length,404,'notFound');
        return {matches:rows[0].matches,service:rows[0].service};
    }));
    app.get('/api/marketing/followups',route(async(c:any,m:any)=>{
        const fleet=await vehicles(c,m),rows=await opportunities(c,m,undefined,fleet),day=today();
        const vehicleFollowups=fleet.filter((row:any)=>row.assignedUserId===m.actor.id&&row.nextAt&&dubaiDay(row.nextAt)<=day)
            .map((row:any)=>({...row,kind:'vehicle',title:[row.customerNumber,row.plate||row.number].filter(Boolean).join(' · '),
                partyAr:row.customerName||row.plate,partyEn:row.customerName||row.plate,result:row.followupResult,bookings:undefined,assignedUserId:undefined}));
        return {rows:[...rows.filter((row:any)=>row.nextDay&&row.nextDay<=day),...vehicleFollowups],
            agentMode:'local-rules',externalProvider:false};
    }));
    app.get('/api/marketing/agent',route(async(c:any,m:any)=>{
        const rows=(await opportunities(c,m)).sort((a:any,b:any)=>b.score-a.score||a.id.localeCompare(b.id));
        return {rows,mode:'local-rules',externalProvider:false};
    }));
    app.post('/api/marketing/opportunities/:id/requirements',route(async(c:any,m:any,s:any,req:any)=>{
        const row=await get(c,m,'marketing_opportunities',req.params.id,true);
        requireOk(!['contracted','lost'].includes(row.stage));
        const d=opportunityWindow.extend({revision:z.number().int().min(1),nextAt:moment.optional()}).strict()
            .refine(x=>!x.serviceTo||!!x.serviceFrom&&x.serviceTo>=x.serviceFrom).parse(req.body);
        requireOk(row.revision===d.revision,409,'revisionConflict');
        const {revision,...changes}=d,current=cipher.open(row.payload_cipher);
        await c.query('update ab.marketing_opportunities set payload_cipher=$2,revision=revision+1 where id=$1',
            [row.id,cipher.seal({...current,service:changes.service,serviceFrom:changes.serviceFrom,serviceTo:changes.serviceTo,nextAt:changes.nextAt})]);
        await event(c,s,row.company_id,row.id,'opportunity_requirements',null,changes);
        return {saved:true};
    }));
    app.post('/api/marketing/opportunities/:id/followup',route(async(c:any,m:any,s:any,req:any)=>{
        const row=await get(c,m,'marketing_opportunities',req.params.id,true);
        requireOk(row.assigned_user_id===s.user_id&&!['contracted','lost'].includes(row.stage));
        const d=z.object({revision:z.number().int().min(1),result:z.string().trim().min(1).max(2000),
            reason:z.string().trim().max(500).default(''),nextAt:moment}).strict().parse(req.body);
        requireOk(row.revision===d.revision,409,'revisionConflict');
        const current=cipher.open(row.payload_cipher);
        const next={...current,nextAt:d.nextAt,lastContact:new Date().toISOString(),followupResult:d.result,followupReason:d.reason};
        await c.query('update ab.marketing_opportunities set payload_cipher=$2,revision=revision+1 where id=$1',[row.id,cipher.seal(next)]);
        await event(c,s,row.company_id,row.id,'marketing_followup_recorded',null,{result:d.result,reason:d.reason,nextAt:d.nextAt});
        return {saved:true};
    }));
}
