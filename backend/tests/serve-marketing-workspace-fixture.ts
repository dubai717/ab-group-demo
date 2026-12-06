// Synthetic PostgreSQL, auth and document storage only.
import {businessCentersFixture} from './business-centers-fixture.js';
import {build} from '../src/app.js';
import {today} from '../src/vehicle-domain.js';
import {writeFile} from 'node:fs/promises';
const f=await businessCentersFixture();
try{
    const marketer=await f.employee('marketing_manager'), outsider=await f.employee();
    for(const action of ['vehicle_view','customer_view'])await f.req('POST','/api/users/'+marketer.id+'/grants',{
        action,scope:{type:'company',id:f.co1},delegable:false
    });
    await f.req('POST','/api/marketing/enable',{enabled:true});
    const createVehicle=async(vehicleType:string,plate:string,service:string)=>{
        const request=await f.request({vehicleType,financeType:'cash',expectedFunding:'0'});
        const vehicle=await f.register(request.id,{vehicleType,plate});
        await f.req('POST','/api/marketing/work-vehicles/'+vehicle.id,{service,participation:'seeking',availability:'now'});
        return vehicle.id;
    };
    const bus=await createVehicle('Bus','SYN-BUS-200','passenger'),truck=await createVehicle('Truck','SYN-TRUCK-600','furniture');
    await f.login(marketer.username,marketer.password);
    await f.req('POST','/api/marketing/work-vehicles/'+bus,{service:'passenger',participation:'seeking',availability:'now',
        lastContact:today()+'T07:00:00+04:00',nextAt:today()+'T08:00:00+04:00'});
    await f.login();
    const prospect=(companyId:string,nameAr:string,nameEn:string)=>f.req('POST','/api/marketing/prospects',{companyId,nameAr,nameEn});
    const main=await prospect(f.co1,'جهة النقل التجريبية','Synthetic Transport Prospect');
    const other=await prospect(f.co2,'جهة خارج النطاق','Out-of-scope Prospect');
    const opportunity=(prospectId:string,title:string,service:string,assignedUserId=marketer.id)=>f.req('POST','/api/marketing/opportunities',{
        prospectId,title,service,assignedUserId,stage:'proposal',estimatedValue:'300',currency:'AED',
        nextAt:today()+'T07:30:00+04:00'
    });
    const passenger=await opportunity(main.id,'Synthetic Passenger Opportunity','passenger');
    const furniture=await opportunity(main.id,'Synthetic Furniture Opportunity','furniture');
    const outside=await opportunity(other.id,'Synthetic Hidden Opportunity','passenger',f.org.user);
    const unassigned=await opportunity(main.id,'Synthetic Owner Opportunity','passenger',f.org.user);
    const party=await f.req('POST','/api/contracting-companies',{companyId:f.co1,nameAr:'شركة اختبار متعاقدة',
        nameEn:'Synthetic Contracting Company',licenseNumber:'SYN-MARKETING-200',licenseAuthority:'Synthetic'});
    await f.req('POST','/api/marketing/prospects/'+main.id+'/link',{contractingCompanyId:party.id,revision:1});
    const proof=await f.proof(),contract=await f.req('POST','/api/marketing/contracts',{
        prospectId:main.id,title:'Synthetic Active Furniture Contract',kind:'customer',startsOn:today(),endsOn:today(),
        period:'day',paymentSchedule:[{dueOn:today(),amount:'300'}],value:'300',currency:'AED',
        documentVersionId:proof,prices:[]
    });
    await f.req('POST','/api/marketing/contracts/'+contract.id+'/state',{state:'Active',reason:'Synthetic availability test',revision:1});
    await f.app.close();
    const port=3514,app=await build({pool:f.runtime,key:f.secret.key,origin:'http://127.0.0.1:'+port,secureCookies:false,
        auth:f.auth,objects:f.objects,scan:async()=> 'clean'});
    await app.listen({host:'127.0.0.1',port});
    await writeFile('work/marketing-workspace-fixture.json',JSON.stringify({
        username:f.username,password:f.password,marketer,outsider,passenger:passenger.id,furniture:furniture.id,
        outside:outside.id,unassigned:unassigned.id,bus,truck,contract:contract.id,party:party.id,day:today()
    }),{mode:0o600});
    console.log('SYNTHETIC_MARKETING_READY');
    process.on('SIGTERM',async()=>{await app.close();await f.close();process.exit(0);});
}catch(error){await f.close();throw error;}
