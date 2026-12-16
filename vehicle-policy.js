/* Exact vehicle calculations shared by server and UI; no persistence or integrations. */
(function(root){'use strict';const rights=['view','create','edit','funding_approve','disburse','receive_funds','settle_custody','invoices','collect','approve','reschedule','reschedule_extend','sale','sale_approve','print','export','insurance','gps','location','keys','circular_issue','circular_complete','circular_exception','recovery','recovery_approve','recovery_assign','recovery_close','settlement','writeoff_approve','configure','documents','notify','audit','import'].map(x=>'vehicle_'+x);
function units(v){if(!/^\d{1,15}(\.\d{1,3})?$/.test(String(v)))throw Error('invalidAmount');const [a,b='']=String(v).split('.');return BigInt(a)*1000n+BigInt(b.padEnd(3,'0'));}
const money=n=>{const sign=n<0n?'-':'';n=n<0n?-n:n;return sign+String(n/1000n)+'.'+String(n%1000n).padStart(3,'0');};
function firstDue(registration,grace=45){if(!/^\d{4}-\d{2}-\d{2}$/.test(registration)||!Number.isInteger(grace)||grace<0||grace>3650)throw Error('invalidDate');const d=new Date(registration+'T00:00:00Z');if(d.toISOString().slice(0,10)!==registration)throw Error('invalidDate');d.setUTCDate(d.getUTCDate()+grace);return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)).toISOString().slice(0,10);}
const month=(start,delta)=>{if(!/^\d{4}-\d{2}-01$/.test(start)||new Date(start).toISOString().slice(0,10)!==start)throw Error('invalidStart');const d=new Date(start+'T00:00:00Z');return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+delta,1)).toISOString().slice(0,10);};
// Clamp only the target month; March restores a January 29/30/31 anchor.
function installmentDate(start,delta){
 const d=new Date(start+'T00:00:00Z');
 if(!Number.isInteger(delta)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==start)throw Error('invalidStart');
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+delta+1,0));
 last.setUTCDate(Math.min(d.getUTCDate(),last.getUTCDate()));
 return last.toISOString().slice(0,10);
}
function schedule(principal,total,months,start){const p=units(principal),n=units(total);if(p<=0n||n<p||!Number.isInteger(months)||months<1||months>600||n<BigInt(months))throw Error('invalidSchedule');const equal=n/BigInt(months),remainder=n%BigInt(months);return Array.from({length:months},(_,i)=>({installment:i+1,amount:money(equal+(i===0?remainder:0n)),dueOn:installmentDate(start,i)}));}
function serviceMonths(start,year){if(!Number.isInteger(year)||year<2000||year>2200)throw Error('invalidDate');const from=Number(start.slice(0,4))===year?Number(start.slice(5,7)):Number(start.slice(0,4))<year?1:13;return Array.from({length:Math.max(0,13-from)},(_,i)=>year+'-'+String(from+i).padStart(2,'0')+'-01');}
function margin(charge,cost){return money(units(charge)-units(cost));}
const api={rights,units,money,firstDue,month,installmentDate,schedule,serviceMonths,margin};if(typeof module!=='undefined')module.exports=api;root.VehiclePolicy=api;})(globalThis);
