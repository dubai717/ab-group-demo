export type BusinessMigration={name:string;path:string;sha256:string;tables:string[];sql:string};
export function businessCatalog(root?:string):BusinessMigration[];
export function validateBusinessLedger(rows:any[],base:any[],plan?:BusinessMigration[]):BusinessMigration[];
export function verifyBusinessCandidate():BusinessMigration[];
export function whatsappQueueMigration(root?:string):BusinessMigration;
export function whatsappMigration(root?:string):BusinessMigration;
export function catalogueMigration(root?:string):BusinessMigration;
export function scopedLedgerPermissionsMigration(root?:string):BusinessMigration;

export function collectionAccountFollowupsMigration(root?:string):BusinessMigration;

export function assignedCollectorPermissionMigration(root?:string):BusinessMigration;
export function groupAgentResearchJobsMigration(root?:string):BusinessMigration;

export function communicationReviewMigration(root?:string):BusinessMigration;

export const companyPermissionsName:string;
export function companyPermissionsMigration(root?:string):BusinessMigration;

export const initialImportName:string;
export function initialImportMigration(root?:string):BusinessMigration;
