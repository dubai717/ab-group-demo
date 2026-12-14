export async function fundingPayments(c:any,cipher:any,investor:string){
 const rows=(await c.query(`select f.id funding_id,r.id request_id,r.payload_cipher request_data,client.file_number customer_file,
  car.id vehicle_id,car.file_number vehicle_file,car.payload_cipher vehicle_data,r.company_id,r.request_number,v.currency,v.amount::text,v.payload_cipher,
  s.number agreement_number,av.version,central.number central_number,op.reference
  from ab.investor_funding_requests f join ab.investor_agreements a on a.id=f.agreement_id
  join ab.vehicle_requests r on r.id=f.request_id join ab.vehicle_funds v on v.request_id=r.id
  join ab.customers client on client.id=r.customer_id
  left join ab.vehicles car on car.request_id=r.id
  left join ab.investor_funding_versions fv on fv.funding_id=f.id
  left join ab.investor_agreement_versions av on av.id=fv.version_id
  left join ab.investor_agreement_series s on s.id=av.series_id
  left join ab.finance_operations op on op.id=v.payment_operation_id
  left join ab.finance_journals central on central.source_key='vehicle-cash-draft:'||r.id::text||':central' and central.status='Posted'
  where a.investor_id=$1 order by v.created_at desc`,[investor])).rows;
 const payments=rows.map((row:any)=>({row,d:cipher.open(row.payload_cipher)}));
 const ids=payments.map(({d}:any)=>d.cashJournalId).filter(Boolean);
 const journals=new Map((await c.query('select id,number from ab.finance_journals where id=any($1::uuid[]) and status=$2',[ids,'Posted'])).rows.map((j:any)=>[j.id,j.number]));
 const result=[];
 for(const {row,d} of payments){
  const journal=journals.get(d.cashJournalId);
  result.push({kind:'payment',companyId:row.company_id,currency:row.currency,amount:row.amount,date:d.date,request:row.request_number,
   agreement:row.agreement_number,version:row.version,reference:d.paymentReference||row.reference||(journal?'JRN-'+journal:null),
   investorId:investor,fundId:d.cashFundId,fundName:d.fundingSource?.fundName,
   fundCompanyId:d.fundingSource?.fundCompanyId,groupFund:d.fundingSource?.groupFund,
   fundingId:row.funding_id,requestId:row.request_id,customerFile:row.customer_file,vehicleType:cipher.open(row.request_data).vehicleType,
   vehicleId:row.vehicle_id,vehicleFile:row.vehicle_file,plate:row.vehicle_data?cipher.open(row.vehicle_data).plate:null,
   journal,centralJournal:row.central_number});
 }
 return result;
}
