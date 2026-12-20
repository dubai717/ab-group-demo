import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {audit} from './data.js';

const key='personnel-job-permissions:v1';
const kinds=['collector','representative','marketing'] as const;
const templateSchema=z.object({id:z.enum(kinds),jobTitle:z.string().trim().min(1).max(160),actions:z.array(z.string().max(100)).max(100)}).strict();
type Template=z.infer<typeof templateSchema>;
type Enrollment={companyIds:string[];accountGrantIds?:string[];accountActions?:string[];accountTemplate?:boolean;accountExceptions?:string[];accountTemplateCompanyIds?:string[];templateCompanyIds:string[];templateId?:string;exceptions:Record<string,string[]>;managed:Record<string,string>};
type Store={templates:Template[];employees:Record<string,Enrollment>};
type Change={userId:string;companyId:string;action:string;grantId?:string};
const defaults:Template[]=kinds.map((id,index)=>({id,jobTitle:['Collector','Representative','Marketing'][index],actions:[]}));
const normalize=(value:string)=>value.normalize('NFKC').trim().toLowerCase();
const scopeKey=(co:string,action:string)=>co+':'+action;
const matching=(store:Store,job:string)=>store.templates.find(t=>normalize(t.jobTitle)===normalize(job));
const blank=():Enrollment=>({companyIds:[],templateCompanyIds:[],exceptions:{},managed:{}});
export const companyJobScope=z.object({companyIds:z.array(z.uuid()).min(1).max(100),enroll:z.boolean().default(false),
    exceptions:z.array(z.object({companyId:z.uuid(),action:z.string().max(100),excluded:z.boolean()}).strict()).max(300).default([])}).strict();

export async function jobPermissionStore(c:any):Promise<Store>{
    return (await c.query('select value from ab.settings where key=$1',[key])).rows[0]?.value||
        {templates:defaults,employees:{}};
}
async function saveStore(c:any,s:any,store:Store){
    await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',[s.tenant_id,key,store]);
}
export async function employeeJob(c:any,userId:string){
    const ready=(await c.query("select to_regclass('ab.hr_employees') is not null ok")).rows[0].ok;
    if(!ready)return null;
    const row=(await c.query('select id,company_id,job_title,state from ab.hr_employees where user_id=$1',[userId])).rows[0];
    return row?{id:row.id,companyId:row.company_id,jobTitle:row.job_title,state:row.state}:null;
}
export async function jobPermissionCatalog(c:any,m:any):Promise<string[]>{
    const registered=new Set((await c.query('select id from ab.permissions')).rows.map((r:any)=>r.id));
    return m.policy.actions.filter((action:string)=>registered.has(action)&&(m.policy.companyActions.includes(action)||/^(customer_|vehicle_|ledger_|marketing_|contracting_|finance_|bank_|hr_|task_)/.test(action)));
}
export function enrollmentSummary(store:Store,userId:string,job:string){
    const entry=store.employees[userId]||blank();
    return {companyIds:entry.companyIds,templateCompanyIds:entry.templateCompanyIds,exceptions:entry.exceptions,managedIds:Object.values(entry.managed),accountGrantIds:entry.accountGrantIds||[],accountActions:entry.accountActions||[],template:matching(store,job)||null};
}
function reconcile(m:any,userId:string,entry:Enrollment,template?:Template,removing=new Set<string>(),adding=new Set<string>()){
    const current=m.grants.filter((g:any)=>g.user_id===userId&&g.scope_type==='company'&&!removing.has(g.id));
    const desired=new Set(entry.templateCompanyIds.flatMap(co=>(template?.actions||[]).filter(a=>!entry.exceptions[co]?.includes(a)).map(a=>scopeKey(co,a))));
    const revoke:Change[]=[],add:Change[]=[];
    for(const [k,grantId] of Object.entries(entry.managed)){
        const row=current.find((g:any)=>g.id===grantId);
        if(!row){delete entry.managed[k];continue;}
        if(!desired.has(k))revoke.push({userId,companyId:row.company_id,action:row.permission_id,grantId});
    }
    for(const k of desired){
        const [companyId,action]=k.split(':');
        if(!adding.has(k)&&!current.some((g:any)=>g.company_id===companyId&&g.permission_id===action))
            add.push({userId,companyId,action});
    }
    return {add,revoke};
}
async function applyJobChanges(c:any,s:any,entry:Enrollment,delta:{add:Change[];revoke:Change[]}){
    for(const row of delta.revoke){
        await c.query('update ab.permission_grants set revoked_at=now() where id=$1 and revoked_at is null',[row.grantId]);
        delete entry.managed[scopeKey(row.companyId,row.action)];
        await audit(c,s.tenant_id,s.user_id,'job_permission_revoked','user',row.userId,[row.companyId,row.action]);
    }
    for(const row of delta.add){
        const id=randomUUID();
        await c.query("insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,company_id,delegable) values($1,$2,$3,$4,$5,'company',$6,false)",
            [id,s.tenant_id,row.userId,s.user_id,row.action,row.companyId]);
        entry.managed[scopeKey(row.companyId,row.action)]=id;
        await audit(c,s.tenant_id,s.user_id,'job_permission_granted','user',row.userId,[row.companyId,row.action]);
    }
}
export async function employeeJobPlan(c:any,m:any,userId:string,store:Store,request:z.infer<typeof companyJobScope>,revoked:any[],added:any[]){
    const job=await employeeJob(c,userId);
    requireOk(job,422,'collectorEmployeeInactive');
    const template=matching(store,job.jobTitle),entry=structuredClone(store.employees[userId]||blank());
    const companies=[...new Set(request.companyIds)];
    requireOk(companies.every(id=>m.state.companies.some((co:any)=>co.id===id&&co.status==='Active')),422,'invalidCompany');
    requireOk(m.state.users.some((user:any)=>user.id===userId&&user.status==='Active')&&!['Ended','Inactive'].includes(job.state),422,'collectorEmployeeInactive');
    entry.companyIds=[...new Set([...entry.companyIds,...companies])];
    if(request.enroll){
        requireOk(template,422,'invalidJobTemplate');
        entry.templateId=template.id;
        entry.templateCompanyIds=[...new Set([...entry.templateCompanyIds,...companies])];
    }
    for(const change of request.exceptions){
        requireOk(companies.includes(change.companyId)&&entry.templateCompanyIds.includes(change.companyId)&&template?.actions.includes(change.action),422,'invalidJobException');
        const exceptions=new Set(entry.exceptions[change.companyId]||[]);
        if(change.excluded)exceptions.add(change.action);else exceptions.delete(change.action);
        entry.exceptions[change.companyId]=[...exceptions].sort();
    }
    const delta=reconcile(m,userId,entry,entry.templateId===template?.id?template:undefined,new Set(revoked.map(row=>row.id)),
        new Set(added.filter(row=>row.entry.scope.type==='company').map(row=>scopeKey(row.entry.scope.id,row.entry.action))));
    return {entry,delta,job,companies};
}
export async function saveEmployeeJobPlan(c:any,s:any,store:Store,userId:string,plan:Awaited<ReturnType<typeof employeeJobPlan>>){
    await applyJobChanges(c,s,plan.entry,plan.delta);
    store.employees[userId]=plan.entry;
    await saveStore(c,s,store);
    await audit(c,s.tenant_id,s.user_id,'job_permission_scope_reviewed','user',userId,
        [JSON.stringify(plan.companies),JSON.stringify(plan.entry.exceptions)]);
}
export async function syncAccountJobGrants(c:any,s:any,userId:string,companyIds:string[],addedCompanyIds:string[]){
    const store=await jobPermissionStore(c),entry=store.employees[userId];
    if(!entry)return;
    const removedTemplateCompanies=(entry.accountTemplateCompanyIds||[]).filter(id=>!companyIds.includes(id));
    const templateIds=Object.entries(entry.managed).filter(([key])=>removedTemplateCompanies.includes(key.split(':')[0])).map(([,id])=>id);
    const candidates=[...(entry.accountGrantIds||[]),...templateIds];
    const extend=addedCompanyIds.length&&(entry.accountActions?.length||entry.accountTemplate);
    if(!candidates.length&&!removedTemplateCompanies.length&&!extend)return;
    const {rows}=await c.query(`update ab.permission_grants set revoked_at=now()
      where user_id=$1 and id=any($2::uuid[]) and not(company_id=any($3::uuid[])) and revoked_at is null
      returning id,company_id,permission_id`,[userId,candidates,companyIds]);
    if(!rows.length&&!removedTemplateCompanies.length&&!extend)return;
    const revoked=new Set(rows.map((row:any)=>row.id));
    entry.accountGrantIds=(entry.accountGrantIds||[]).filter(id=>!revoked.has(id));
    entry.accountTemplateCompanyIds=(entry.accountTemplateCompanyIds||[]).filter(id=>companyIds.includes(id));
    entry.templateCompanyIds=entry.templateCompanyIds.filter(id=>!removedTemplateCompanies.includes(id));
    for(const [key,id] of Object.entries(entry.managed))if(revoked.has(id))delete entry.managed[key];
    for(const id of removedTemplateCompanies)delete entry.exceptions[id];
    if(extend){
        const current=(await c.query(`select * from ab.permission_grants
          where user_id=$1 and scope_type='company' and revoked_at is null`,[userId])).rows;
        entry.companyIds=[...new Set([...entry.companyIds,...addedCompanyIds])];
        for(const companyId of addedCompanyIds){
            for(const action of entry.accountActions||[]){
                if(current.some((grant:any)=>grant.company_id===companyId&&grant.permission_id===action))continue;
                const id=randomUUID();
                await c.query(`insert into ab.permission_grants
                  (id,tenant_id,user_id,issuer_id,permission_id,scope_type,company_id,delegable)
                  values($1,$2,$3,$4,$5,'company',$6,false)`,[id,s.tenant_id,userId,s.user_id,action,companyId]);
                entry.accountGrantIds.push(id);
                current.push({id,user_id:userId,scope_type:'company',company_id:companyId,permission_id:action});
                await audit(c,s.tenant_id,s.user_id,'account_scope_grant_added','user',userId,[companyId,action]);
            }
        }
        const job=entry.accountTemplate&&await employeeJob(c,userId);
        const template=job&&!['Ended','Inactive'].includes(job.state)?matching(store,job.jobTitle):undefined;
        if(template&&template.id===entry.templateId){
            const newTemplateCompanies=addedCompanyIds.filter(id=>!entry.templateCompanyIds.includes(id));
            entry.accountTemplateCompanyIds.push(...newTemplateCompanies);
            entry.templateCompanyIds.push(...newTemplateCompanies);
            for(const id of newTemplateCompanies)entry.exceptions[id]=[...(entry.accountExceptions||[])];
            const delta=reconcile({grants:current},userId,entry,template);
            await applyJobChanges(c,s,entry,delta);
        }
    }
    await saveStore(c,s,store);
    for(const row of rows)await audit(c,s.tenant_id,s.user_id,'account_scope_grant_revoked','user',userId,[row.company_id,row.permission_id]);
}
export async function clearJobPermissionEnrollment(c:any,s:any,userId:string){
    const store=await jobPermissionStore(c),entry=store.employees[userId];
    if(!entry?.templateId)return;
    const {rows}=await c.query('select id,company_id,permission_id from ab.permission_grants where user_id=$1 and revoked_at is null and id=any($2::uuid[])',[userId,Object.values(entry.managed)]);
    await applyJobChanges(c,s,entry,{add:[],revoke:rows.map((row:any)=>({userId,companyId:row.company_id,action:row.permission_id,grantId:row.id}))});
    entry.templateCompanyIds=[];
    entry.accountTemplateCompanyIds=[];
    delete entry.accountTemplate;
    delete entry.accountExceptions;
    entry.exceptions={};
    delete entry.templateId;
    await saveStore(c,s,store);
    await c.query('update ab.users set revision=revision+1,updated_at=now() where id=$1',[userId]);
    await audit(c,s.tenant_id,s.user_id,'job_permission_enrollment_cleared','user',userId,[]);
}
export function registerJobPermissions(app:any,call:any,cipher:any){
    const owner=(m:any)=>requireOk(m.actor.roleId==='owner'&&m.actor.status==='Active',403,'ownerOnly');
    app.get('/api/job-permission-templates',call(async(c:any,m:any)=>{
        owner(m);
        return {templates:(await jobPermissionStore(c)).templates,actions:await jobPermissionCatalog(c,m)};
    }));
    const plan=async(c:any,m:any,request:Template)=>{
        owner(m);
        const actions=[...new Set(request.actions)].sort(),catalog=await jobPermissionCatalog(c,m);
        requireOk(actions.every(action=>catalog.includes(action)),422,'invalidJobPermission');
        const store=await jobPermissionStore(c),prior=store.templates.find(t=>t.id===request.id)!;
        requireOk(!store.templates.some(t=>t.id!==request.id&&normalize(t.jobTitle)===normalize(request.jobTitle)),422,'duplicateJobTemplate');
        const next={...request,actions},changes=[];
        for(const [userId,enrollment] of Object.entries(store.employees)){
            const user=m.state.users.find((u:any)=>u.id===userId);
            if(!user||user.roleId==='owner')continue;
            const job=await employeeJob(c,userId);
            if(!job||enrollment.templateId!==request.id||matching(store,job.jobTitle)?.id!==request.id)continue;
            const entry=structuredClone(enrollment);
            const delta=reconcile(m,userId,entry,normalize(job.jobTitle)===normalize(next.jobTitle)?next:undefined);
            const jobMatches=normalize(job.jobTitle)===normalize(next.jobTitle);
            if(!jobMatches){entry.templateCompanyIds=[];entry.accountTemplateCompanyIds=[];entry.exceptions={};delete entry.accountTemplate;delete entry.accountExceptions;delete entry.templateId;}
            if(!jobMatches||delta.add.length||delta.revoke.length)changes.push({userId,name:user.fullName||user.username,entry,delta});
        }
        return {store,next,changes,hash:cipher.digest(JSON.stringify({prior,next,changes}))};
    };
    app.post('/api/job-permission-templates/plan',call(async(c:any,m:any,_s:any,req:any)=>{
        const p=await plan(c,m,templateSchema.parse(req.body));
        return {planHash:p.hash,employees:p.changes.map(({userId,name,delta})=>({userId,name,...delta}))};
    }));
    app.post('/api/job-permission-templates/apply',call(async(c:any,m:any,s:any,req:any)=>{
        const {planHash,...request}=templateSchema.extend({planHash:z.string().length(64)}).strict().parse(req.body);
        const p=await plan(c,m,request);
        requireOk(planHash===p.hash,409,'permissionsChanged');
        for(const row of p.changes){
            await applyJobChanges(c,s,row.entry,row.delta);
            p.store.employees[row.userId]=row.entry;
            await c.query('update ab.users set revision=revision+1,updated_at=now() where id=$1',[row.userId]);
        }
        p.store.templates=p.store.templates.map(t=>t.id===p.next.id?p.next:t);
        await saveStore(c,s,p.store);
        await audit(c,s.tenant_id,s.user_id,'job_permission_template_updated','user',s.user_id,[JSON.stringify(p.next),...p.changes.map(row=>row.userId)]);
        return {saved:true};
    }));
}
