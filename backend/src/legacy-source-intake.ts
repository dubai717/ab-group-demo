import type {TrainingLegacyStorage} from './training-legacy-storage.js';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,lstat,realpath,statfs,open} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {z} from 'zod';
import {requireOk,security,sha} from './core.js';
import {previewLegacyCsv} from './legacy-csv-preview.js';

export const intakeKinds=z.enum(['customers','vehicles','invoice','receipt','voucher','deposit']);
export type IntakeKind=z.infer<typeof intakeKinds>;
export const sourceChunkBytes=4*1024*1024;
export const sourceMaxBytes=2*1024**3;
const cipherType=security;
type Cipher=ReturnType<typeof cipherType>;
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const fileSchema=z.object({name:z.string().min(1).max(240),size:z.number().int().positive().max(sourceMaxBytes)}).strict();
const beginSchema=z.object({files:z.array(fileSchema).min(1).max(2)}).strict();
const chunkSchema=z.object({file:z.number().int().min(0).max(1),index:z.number().int().min(0).max(511),
    digest:hash,base64:z.string().min(4).max(Math.ceil(sourceChunkBytes/3)*4)}).strict();
type Chunk={bytes:number;digest:string};
type SavedFile={objectId?:string;name:string;size:number;parts:Record<string,Chunk>};
type State={version:1;tenant:string;actor:string;kind:IntakeKind;id:string;state:'uploading'|'sealed';
    files:SavedFile[];manifestDigest?:string};
type Principal={tenant:string;actor:string;kind:IntakeKind};

export function requireImportOwner(m:any){
    requireOk(m?.actor?.roleId==='owner'&&m.actor.status==='Active',403,'ownerOnly');
}
export function sourcePartCount(size:number){return Math.ceil(size/sourceChunkBytes);}
export function expectedPartBytes(size:number,index:number){
    requireOk(Number.isInteger(index)&&index>=0&&index<sourcePartCount(size),422,'invalidChunkIndex');
    return Math.min(sourceChunkBytes,size-index*sourceChunkBytes);
}
function manifestData(s:State){
    return {version:s.version,id:s.id,kind:s.kind,files:s.files.map(f=>({name:f.name,size:f.size,parts:Array.from({length:sourcePartCount(f.size)},(_,i)=>f.parts[String(i)]??null)}))};
}
function summary(s:State){
    return {id:s.id,state:s.state,kind:s.kind,files:s.files.map(f=>({name:f.name,size:f.size,
        uploaded:Object.values(f.parts).reduce((n,p)=>n+p.bytes,0),parts:Object.entries(f.parts).map(([i,p])=>({index:Number(i),...p})).sort((a,b)=>a.index-b.index)})),
        manifestDigest:s.manifestDigest??null};
}
async function absent(path:string){
    try {await lstat(path);return false;}catch(e:any){if(e.code==='ENOENT')return true;throw e;}
}
async function privateDirectory(path:string){
    try{await mkdir(path,{mode:0o700});}catch(e:any){if(e.code!=='EEXIST')throw e;}
    const st=await lstat(path);requireOk(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o077)===0,503,'intakeStorageNotPrivate');
}
async function atomic(path:string,data:string){
    const tmp=path+'.'+randomUUID()+'.partial';
    try {
        const fd=await open(tmp,'wx',0o600);
        try {await fd.writeFile(data);await fd.sync();}finally{await fd.close();}
        await rename(tmp,path);
    }finally{await rm(tmp,{force:true});}
}
// The application serializes requests in its tenant database transaction.
// Each namespace is physically isolated from ordinary document storage.
// An upload is not a committed import and never creates customer/ledger rows.
export class LegacySourceIntake {
    private constructor(private root:string,private cipher:Cipher,private limit:number,
        private remote?:TrainingLegacyStorage,private budget=0,private db?:any){}
    static training(remote:TrainingLegacyStorage,key:string,budget:number){
        requireOk(Number.isSafeInteger(budget)&&budget>=sourceChunkBytes,503,'intakeStorageCapacity');
        return new LegacySourceIntake('',security(key),Math.min(budget,sourceMaxBytes),remote,budget);
    }
    inTransaction(db:any){
        return this.remote?new LegacySourceIntake('',this.cipher,this.limit,this.remote,this.budget,db):this;
    }
    private ref(s:State,file:number,index:number,expected:Chunk){
        return {tenant:s.tenant,kind:s.kind,session:s.id,attachment:s.files[file].objectId!,index,...expected};
    }
    static async open(root:string,scope:string,key:string,limit=sourceMaxBytes){
        requireOk(Number.isSafeInteger(limit)&&limit>=sourceChunkBytes&&limit<=sourceMaxBytes,503,'invalidIntakeLimit');
        const actual=await realpath(root);requireOk(actual===resolve(root),503,'intakeStorageNotPrivate');
        const st=await lstat(actual);requireOk(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o077)===0,503,'intakeStorageNotPrivate');
        const marker=join(actual,'scope');requireOk((await lstat(marker)).isFile()&&(await readFile(marker,'utf8')).trim()===scope,503,'intakeStorageScopeMismatch');
        return new LegacySourceIntake(actual,security(key),limit);
    }
    private path(p:Principal){
        z.uuid().parse(p.tenant);z.uuid().parse(p.actor);intakeKinds.parse(p.kind);
        return join(this.root,p.tenant,p.kind);
    }
    private async dir(p:Principal){await privateDirectory(join(this.root,p.tenant));const dir=this.path(p);await privateDirectory(dir);return dir;}
    private async load(p:Principal){
        if(this.remote){
            const r=(await this.db.query('select id,state_cipher from ab.initial_sources where tenant_id=$1 and kind=$2 and current_source',[p.tenant,p.kind])).rows[0];
            if(!r)return null;
            const state=this.cipher.open(r.state_cipher) as State;
            requireOk(state.version===1&&state.id===r.id&&state.tenant===p.tenant&&state.kind===p.kind&&state.actor===p.actor,403,'intakeOwnerMismatch');
            return state;
        }
        const path=join(this.path(p),'state.enc');
        if(await absent(path))return null;
        const state=this.cipher.open(await readFile(path,'utf8')) as State;
        requireOk(state.version===1&&state.tenant===p.tenant&&state.actor===p.actor&&state.kind===p.kind,403,'intakeOwnerMismatch');
        return state;
    }
    private async save(p:Principal,s:State){
        if(this.remote){
            const r=await this.db.query('update ab.initial_sources set state_cipher=$1 where tenant_id=$2 and id=$3 and current_source',[this.cipher.seal(s),p.tenant,s.id]);
            requireOk(r.rowCount===1,409,'intakeOwnerMismatch');return;
        }
        await atomic(join(this.path(p),'state.enc'),this.cipher.seal(s));}
    async status(p:Principal){const state=await this.load(p);return state?summary(state):null;}
    async begin(p:Principal,raw:unknown){
        const {files}=beginSchema.parse(raw);
        const total=files.reduce((n,x)=>n+x.size,0);
        requireOk(total<=this.limit,422,'intakeSizeLimit');
        requireOk(new Set(files.map(f=>f.name)).size===files.length&&files.every(f=>!/[/\\\x00-\x1f]/.test(f.name)),422,'invalidFileName');
        const first=files[0].name.toLowerCase();
        requireOk((/\.(mdb|accdb|xlsx|csv)$/.test(first)||(p.kind!=='customers'&&first.endsWith('.jsonl'))||(first.endsWith('.abpack')&&files.length===1))
          &&(files.length===1||(['customers','vehicles'].includes(p.kind)&&/\.zip$/i.test(files[1].name))),422,'invalidFileType');
        if(!this.remote)await this.dir(p);
        const old=await this.load(p);
        if(old){
            requireOk(JSON.stringify(old.files.map(({name,size})=>({name,size})))===JSON.stringify(files),409,'intakeAlreadyExists');
            return summary(old);
        }
        if(this.remote){
            await this.db.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[p.tenant+':import-storage']);
            const reserved=Number((await this.db.query('select coalesce(sum(reserved),0) n from ab.initial_sources where tenant_id=$1',[p.tenant])).rows[0].n);
            const bytes=total+files.reduce((a,f)=>a+28*sourcePartCount(f.size),0);
            requireOk(reserved+bytes<=this.budget,503,'intakeStorageCapacity');
            const state:State={version:1,...p,id:randomUUID(),state:'uploading',files:files.map(f=>({...f,objectId:randomUUID(),parts:{}}))};
            await this.db.query('insert into ab.initial_sources(tenant_id,actor_id,id,kind,state_cipher,reserved) values($1,$2,$3,$4,$5,$6)',[p.tenant,p.actor,state.id,p.kind,this.cipher.seal(state),bytes]);
            return summary(state);
        }
        const fs=await statfs(this.root,{bigint:true});
        // Encrypted base64+JSON expands each chunk; reserve capacity and an additional margin.
        requireOk(fs.bavail*fs.bsize>BigInt(Math.ceil(total*1.9)+64*1024**2),503,'intakeStorageCapacity');
        const next:State={version:1,...p,id:randomUUID(),state:'uploading',files:files.map(f=>({...f,parts:{}}))};
        await this.save(p,next);return summary(next);
    }
    private async exact(p:Principal,id:string){z.uuid().parse(id);const state=await this.load(p);requireOk(state?.id===id,404,'notFound');return state;}
    private chunkPath(p:Principal,s:State,file:number,index:number){return join(this.path(p),s.id+'-'+file+'-'+index+'.enc');}
    private async decode(p:Principal,s:State,file:number,index:number,expected:Chunk){
        if(this.remote)return this.remote.getVerified(this.ref(s,file,index,expected));
        const path=this.chunkPath(p,s,file,index);
        const v=this.cipher.open(await readFile(path,'utf8'));
        requireOk(v.tenant===p.tenant&&v.actor===p.actor&&v.kind===p.kind&&v.id===s.id&&v.file===file&&v.index===index&&v.digest===expected.digest,409,'intakeChunkIntegrity');
        const data=Buffer.from(v.base64,'base64');
        requireOk(data.length===expected.bytes&&sha(data)===expected.digest,409,'intakeChunkIntegrity');
        return data;
    }
    async chunk(p:Principal,id:string,raw:unknown){
        const d=chunkSchema.parse(raw),s=await this.exact(p,id),f=s.files[d.file];
        requireOk(f,422,'invalidFileIndex');const size=expectedPartBytes(f.size,d.index),data=Buffer.from(d.base64,'base64');
        requireOk(data.length===size&&data.toString('base64')===d.base64&&sha(data)===d.digest,422,'intakeChunkIntegrity');
        const previous=f.parts[String(d.index)];
        if(previous){
            requireOk(previous.digest===d.digest&&previous.bytes===size,409,'intakeChunkConflict');
            await this.decode(p,s,d.file,d.index,previous);
            return summary(s);
        }
        requireOk(s.state==='uploading',409,'intakeSealed');
        const path=this.chunkPath(p,s,d.file,d.index);
        // A process failure between persistence of a chunk and its metadata cannot cause a conflicting replacement.
        const expected={bytes:size,digest:d.digest};
        if(this.remote)await this.remote.putVerified(this.ref(s,d.file,d.index,expected),data);
        else if(!await absent(path)){await this.decode(p,s,d.file,d.index,expected);}
        else {const fs=await statfs(this.root,{bigint:true});requireOk(fs.bavail*fs.bsize>BigInt(Math.ceil(size*1.9)+64*1024**2),503,'intakeStorageCapacity');await atomic(path,this.cipher.seal({...p,id:s.id,file:d.file,index:d.index,digest:d.digest,base64:d.base64}));}
        f.parts[String(d.index)]=expected;await this.save(p,s);return summary(s);
    }
    async seal(p:Principal,id:string){
        const s=await this.exact(p,id);
        for(const f of s.files)requireOk(Object.keys(f.parts).length===sourcePartCount(f.size),409,'intakeIncomplete');
        const data=manifestData(s),digest=sha(JSON.stringify(data));
        if(s.state==='sealed'){requireOk(s.manifestDigest===digest,409,'intakeManifestMismatch');return summary(s);}
        s.state='sealed';s.manifestDigest=digest;await this.save(p,s);return summary(s);
    }
    // Consumers must verify each encrypted chunk before parsing it. Provides a
    // bounded async iterator; no unbounded buffer or publicly accessible link.
    async *readVerifiedFile(p:Principal,id:string,file:number,manifestDigest:string){
        const s=await this.exact(p,id);requireOk(s.state==='sealed'&&s.manifestDigest===manifestDigest&&sha(JSON.stringify(manifestData(s)))===manifestDigest,409,'intakeManifestMismatch');
        const f=s.files[file];requireOk(f,422,'invalidFileIndex');
        for(let i=0;i<sourcePartCount(f.size);i++)yield await this.decode(p,s,file,i,f.parts[String(i)]);
    }
    async readRetained(loc:any,size:number){
        requireOk(this.remote&&size>0,409,'intakeIncomplete');
        const out=Buffer.alloc(size);
        let n=0;
        for(const {index,digest,bytes} of loc.parts){
            const part=await this.remote.getVerified({tenant:loc.tenant,kind:loc.kind,session:loc.session,attachment:loc.attachment,index,digest,bytes});
            const from=loc.offset+n-index*sourceChunkBytes;
            requireOk(from>=0&&from<part.length,409,'intakeIncomplete');
            n+=part.copy(out,n,from);
        }
        requireOk(n===size,409,'intakeIncomplete');
        return out;
    }
    async reader(p:Principal,id:string,digest:string){
        const s=await this.exact(p,id);
        requireOk(this.remote&&s.state==='sealed'&&s.manifestDigest===digest&&sha(JSON.stringify(manifestData(s)))===digest,409,'intakeManifestMismatch');
        const f=s.files[0];
        let index=-1,part=Buffer.alloc(0) as Buffer;
        return {name:f.name,size:f.size,read:async(offset:number,n:number)=>{
            requireOk(Number.isSafeInteger(offset)&&offset>=0&&n>=0&&n<=sourceChunkBytes&&offset+n<=f.size,409,'intakeIncomplete');
            const out=Buffer.alloc(n);
            for(let k=0;k<n;){
                const at=Math.floor((offset+k)/sourceChunkBytes);
                if(index!==at){part=await this.decode(p,s,0,at,f.parts[String(at)]);index=at;}
                const start=(offset+k)%sourceChunkBytes;
                k+=part.copy(out,k,start,Math.min(part.length,start+n-k));
            }
            return out;
        }};
    }
    async fileDigest(p:Principal,id:string,file:number,digest:string){
        const h=createHash('sha256');for await(const part of this.readVerifiedFile(p,id,file,digest))h.update(part);return h.digest('hex');
    }
    async previewCsv(p:Principal,id:string,raw:unknown){
        const d=z.object({manifestDigest:hash,referenceColumn:z.string().min(1).max(256),separator:z.enum([',',';']).default(',')}).strict().parse(raw);
        const s=await this.exact(p,id);
        requireOk(s.files[0].name.toLowerCase().endsWith('.csv'),422,'unsupportedPreviewFormat');
        // Preview is data-only and does not imply a completed attachment review,
        // reference mapping, financial reconciliation or an approved import.
        return {...await previewLegacyCsv(this.readVerifiedFile(p,id,0,d.manifestDigest),d.referenceColumn,d.separator),
            manifestDigest:d.manifestDigest,attachmentArchivePending:s.files.length>1};
    }
    async cancel(p:Principal,id:string){
        const s=await this.exact(p,id);
        if(this.remote){
            // Retire only the upload slot. Retained objects still count towards the budget.
            await this.db.query('update ab.initial_sources set current_source=false where id=$1 and tenant_id=$2 and current_source and next_byte=0 returning id',[s.id,p.tenant]);
            requireOk(!(await this.status(p)),409,'importRunning');
            return {cancelled:true};
        }
        // Explicit cancellation only; completed data import is outside this source intake.
        for(let f=0;f<s.files.length;f++)for(let i=0;i<sourcePartCount(s.files[f].size);i++)await rm(this.chunkPath(p,s,f,i),{force:true});
        await rm(join(this.path(p),'state.enc'),{force:true});
        return {cancelled:true};
    }
}
export function registerLegacySourceIntake(app:any,route:any,store?:LegacySourceIntake){
    const base='/api/legacy-source-intake/:kind';
    function principal(m:any,s:any,req:any){requireImportOwner(m);return {tenant:s.tenant_id,actor:s.user_id,kind:intakeKinds.parse(req.params.kind)};}
    function available(c:any){requireOk(store,503,'legacyIntakeUnavailable');return store.inTransaction(c);}
    app.get(base,route(async(_c:any,m:any,s:any,req:any)=>{const p=principal(m,s,req);return {available:!!store,upload:store?await store.inTransaction(_c).status(p):null};}));
    app.post(base+'/begin',route(async(_c:any,m:any,s:any,req:any)=>{const p=principal(m,s,req);return available(_c).begin(p,req.body);}));
    app.post(base+'/:id/chunk',route(async(_c:any,m:any,s:any,req:any)=>{const p=principal(m,s,req);return available(_c).chunk(p,req.params.id,req.body);}));
    app.post(base+'/:id/seal',route(async(_c:any,m:any,s:any,req:any)=>{const p=principal(m,s,req);return available(_c).seal(p,req.params.id);}));
    app.post(base+'/:id/preview-csv',route(async(_c:any,m:any,s:any,req:any)=>{const p=principal(m,s,req);return available(_c).previewCsv(p,req.params.id,req.body);}));
    app.post(base+'/:id/cancel',route(async(_c:any,m:any,s:any,req:any)=>{const p=principal(m,s,req);return available(_c).cancel(p,req.params.id);}));
}
