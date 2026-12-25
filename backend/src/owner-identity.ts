import {createHash} from 'node:crypto';

// Application identity only. No Auth subject, email, password or login alias.
export const ownerTenant='0e2799e4-f391-4cc9-8f5c-66e5b20b60af';
const binding='53153358a4e81b896d7394b29d1dcdcf23b6b9c6314ada4e274d8519d5a738e0';
export function isOwnerIdentity(tenant:string,id:string){
  return tenant===ownerTenant&&typeof id==='string'&&
    createHash('sha256').update(tenant+':'+id).digest('hex')===binding;
}
export const activeOwnerWhere=`tenant_id=$1 and role_id='owner' and status='Active'
  and encode(sha256(convert_to(tenant_id::text||':'||id::text,'UTF8')),'hex')=$2`;
export const ownerParams=()=>[ownerTenant,binding];
