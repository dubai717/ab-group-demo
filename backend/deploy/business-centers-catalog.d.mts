export type BusinessMigration={name:string;path:string;sha256:string;tables:string[];sql:string};
export function businessCatalog(root?:string):BusinessMigration[];
export function validateBusinessLedger(rows:any[],base:any[],plan?:BusinessMigration[]):BusinessMigration[];
export function verifyBusinessCandidate():BusinessMigration[];
export function catalogueMigration(root?:string):BusinessMigration;
export function scopedLedgerPermissionsMigration(root?:string):BusinessMigration;
export function requiresSchemaOwner(plan:BusinessMigration[]):boolean;

export function collectionAccountFollowupsMigration(root?:string):BusinessMigration;

export function assignedCollectorPermissionMigration(root?:string):BusinessMigration;

export function groupInvestorMigration(root?:string):BusinessMigration;

export function investorDraftMigration(root?:string):BusinessMigration;

export function manualInvestorMigration(root?:string):BusinessMigration;
export function investorAmendmentMigration(root?:string):BusinessMigration;

export function vehiclePinMigration(root?:string):BusinessMigration;
export function cashReceiptMigration(root?:string):BusinessMigration;
export function cashRefundMigration(root?:string):BusinessMigration;
export const companyPermissionsName:string;
export function companyPermissionsMigration(root?:string):BusinessMigration;
export const fundsName:string;
export function fundsMigration(root?:string):BusinessMigration;
export function principalSettlementMigration(root?:string):BusinessMigration;

export function communicationPlan(root?:string):BusinessMigration[];
export function isCommunication(name:string):boolean;
