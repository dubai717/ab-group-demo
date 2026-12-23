// Only a deploy ID returned by the pinned service's own hook may advance this run.
const service='srv-dbkedmou01pc73de5fh0';
const base='https://api.render.com/v1/services/'+service+'/deploys';
const valid=id=>typeof id==='string'&&/^dep-[a-z0-9]{10,50}$/.test(id);
const check=(ok,label)=>{if(!ok)throw Error(label);};
export function deploymentId(status,body,previous){
  check(status===200,'RENDER_ID_REQUIRED');
  const id=body?.deploy?.id??body?.deployId??body?.id;
  check(valid(id)&&valid(previous)&&id!==previous,'RENDER_NEW_ID_REQUIRED');
  return id;
}
export function verifier(token,request=fetch){
  check(typeof token==='string'&&token.trim().length>0,'RENDER_API_KEY_REQUIRED');
  async function get(suffix){
    const r=await request(base+suffix,{redirect:'error',headers:{authorization:'Bearer '+token,accept:'application/json','cache-control':'no-cache'},signal:AbortSignal.timeout(15000)});
    check(r.status===200,'RENDER_READ_FAILED');
    return r.json();
  }
  async function latest(){
    const rows=await get('?limit=1');
    const id=rows?.[0]?.deploy?.id;
    check(valid(id),'RENDER_BASELINE_REQUIRED');
    return id;
  }
  async function live(id,sha){
    check(valid(id)&&/^[a-f0-9]{40}$/.test(sha),'RENDER_INVALID_DEPLOY');
    const d=await get('/'+id);
    check(d?.id===id&&d.commit?.id===sha,'RENDER_WRONG_DEPLOY');
    if(['created','queued','build_in_progress','pre_deploy_in_progress','update_in_progress'].includes(d.status))return false;
    check(d.status==='live'&&Number.isFinite(Date.parse(d.finishedAt)),'RENDER_DEPLOY_NOT_LIVE');
    check(await latest()===id,'RENDER_DEPLOY_SUPERSEDED');
    return true;
  }
  return {latest,live};
}
export async function submit(hook,sha,verify,request=fetch){
  check(hook.origin==='https://api.render.com'&&hook.pathname==='/deploy/'+service&&/^[a-f0-9]{40}$/.test(sha),'RENDER_TARGET');
  const previous=await verify.latest();
  hook.searchParams.set('ref',sha);
  const r=await request(hook,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000)});
  check(r.status===200,'RENDER_ID_REQUIRED');
  return deploymentId(r.status,await r.json(),previous);
}
