export function units(value: string): bigint;
export function money(amount: bigint): string;
export function firstDue(date: string, grace?: number): string;
export function month(start: string, delta: number): string;
export function schedule(principal: string, total: string, months: number, start: string):
    Array<{ installment: number; amount: string; dueOn: string }>;
export function serviceMonths(start: string, year: number): string[];
export function margin(charge: string, cost: string): string;
export const rights: string[];
