import {z} from 'zod';
import {message} from './group-agent-provider.js';

export const researchSources=z.array(z.object({
 title:z.string().trim().min(1).max(200),
 url:z.url({protocol:/^https?$/}).optional(),
 observedOn:z.iso.date(),
 evidence:message,
 refreshFromUrl:z.boolean().optional()
}).strict()).max(6);

const money=z.string().regex(/^\d{1,12}(\.\d{1,3})?$/).nullable();
const signedMoney=z.string().regex(/^-?\d{1,12}(\.\d{1,3})?$/).nullable();
export const researchResult=z.object({
 summary:message,
 findings:z.array(z.object({finding:message,sourceIndexes:z.array(z.number().int().nonnegative()).max(6)}).strict()).max(12),
 opportunities:z.array(z.object({
  name:z.string().trim().min(1).max(200),description:message,fit:message,
  currency:z.string().regex(/^[A-Z]{3}$/).nullable(),
  capital:money,revenue:money,profit:signedMoney,cost:money,
  risks:message,duration:message,feasibility:z.number().int().min(0).max(100),
  priority:z.enum(['low','medium','high']),confidence:z.enum(['low','medium','high']),
  sourceIndexes:z.array(z.number().int().nonnegative()).max(6),
  assumptions:message,recommendation:message
 }).strict()).max(8)
}).strict();

export const managerResearchReview=z.object({
 summary:message,opinions:z.array(message).max(8)
}).strict();

export const researchReview=z.object({
 operationId:z.uuid(),opportunityIndex:z.number().int().nonnegative(),
 decision:z.enum(['study','approved','rejected']),
 decisionReason:message
}).strict();

export const researchOutcome=z.object({
 operationId:z.uuid(),opportunityIndex:z.number().int().nonnegative(),
 measuredOn:z.iso.date(),actualRevenue:money,actualProfit:signedMoney,actualCost:money,lessons:message
}).strict();

export const researchScheduleFields=z.object({
 scheduleId:z.uuid().optional(),kind:z.enum(['research','collection','oversight']).default('research'),
 enabled:z.boolean(),state:z.enum(['active','paused','cancelled']).optional(),
 recipientIds:z.array(z.uuid()).min(1).max(50).optional(),responsibleUserId:z.uuid().nullable().optional(),
 channels:z.array(z.enum(['internal','whatsapp'])).min(1).max(2).optional(),companyId:z.uuid().optional(),companyIds:z.array(z.uuid()).min(1).max(20).optional(),frequency:z.enum(['daily','weekly','monthly','custom']),
 firstOn:z.iso.date(),at:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default('00:00'),
 intervalDays:z.number().int().min(1).max(365).optional(),endOn:z.iso.date().optional(),text:message,sources:researchSources
}).strict();
export const researchSchedule=researchScheduleFields.refine(value=>(Boolean(value.companyId)!==Boolean(value.companyIds))&&
 (value.frequency!=='custom'||!!value.intervalDays)&&(!value.endOn||value.endOn>=value.firstOn));

// A model can propose changes, never commit them. The same full schedule validator runs on confirmation.
export const scheduleCommandPlan=z.object({
 understanding:message,question:message.nullable(),
 action:z.enum(['create','update','pause','cancel','clarify']),
 targetId:z.uuid().nullable(),
 changes:researchScheduleFields.omit({scheduleId:true,enabled:true,state:true,sources:true}).partial()
}).strict();
