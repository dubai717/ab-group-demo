import {z} from 'zod';
import {requireOk} from './core.js';

export const executiveRoles=['manager','auditor','collector','marketer'] as const;
export type ExecutiveRole=typeof executiveRoles[number];

export const actionByRole={
 manager:['research_review','plan_directive','manage_manual_task','create_manual_task'],
 auditor:['audit_review','preview_assignment'],
 collector:['collection_followup','preview_assignment','collection_report'],
 marketer:['research_draft','marketing_opportunity','preview_assignment']
} as const;
const actions=['research_draft','research_review','plan_directive','manage_manual_task','create_manual_task','audit_review','collection_followup','collection_report','marketing_opportunity','preview_assignment'] as const;
export type ExecutiveAction=typeof actions[number];

export const executivePolicy=z.object({
 enabled:z.boolean(),
 companyIds:z.array(z.uuid()).max(100),
 actions:z.array(z.enum(actions)).max(4),
 monthlyBudgetMicros:z.number().int().min(0).max(1_000_000_000)
}).strict();

export const executiveIdentity:Record<ExecutiveRole,string>={
 manager:'d01a0000-0000-4000-8000-000000000001',
 auditor:'d01a0000-0000-4000-8000-000000000002',
 collector:'d01a0000-0000-4000-8000-000000000003',
 marketer:'d01a0000-0000-4000-8000-000000000004'
};

export async function readExecutivePolicy(c:any,tenantId:string,role:ExecutiveRole){
 const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',
  [tenantId,'group-agent-policy:'+role])).rows[0];
 return row?executivePolicy.parse(row.value):{enabled:false,companyIds:[],actions:[],monthlyBudgetMicros:0};
}

export async function requireExecutiveDelegation(c:any,tenantId:string,companies:string[],role:ExecutiveRole,action:ExecutiveAction){
 const policy=await readExecutivePolicy(c,tenantId,role);
 requireOk(policy.enabled&&companies.every(company=>policy.companyIds.includes(company))&&policy.actions.includes(action),403,'agentDelegationRequired');
 return policy;
}

export async function requireResearchDelegation(c:any,tenantId:string,companyId:string,role:'marketer'|'manager'){
 return requireExecutiveDelegation(c,tenantId,[companyId],role,role==='marketer'?'research_draft':'research_review');
}

export const manualTaskCommand=z.object({
 taskId:z.uuid(),revision:z.number().int().positive(),
 employeeId:z.uuid().optional(),dueOn:z.iso.date().optional()
}).strict().refine(command=>command.employeeId||command.dueOn);

export const managerTaskCreation=z.object({
 employeeId:z.uuid(),dueOn:z.iso.date(),title:z.string().trim().min(1).max(200),
 expectedResult:z.string().trim().min(1).max(2000)
}).strict();
