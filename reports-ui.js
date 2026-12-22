(function(root){'use strict';
 const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>CenterForms.esc(v),b=(a,label,id='')=>`<button type="button" class="secondary-btn" data-report="${e(a)}" data-id="${e(id)}">${e(label)}</button>`;
 let previewVersion=0;
 let actor='',epoch=0,catalog=null,saved=[],result=null,definition=null,reportId='',runId='',query='',error='',loading=false;
 function sync(){if(actor!==ABCentral.actor?.id){actor=ABCentral.actor?.id;epoch++;catalog=result=definition=null;saved=[];reportId=runId=query=error='';loading=false;}}
 async function load(){sync();if(loading)return;loading=true;const n=epoch;try{const c=await CenterForms.api('central-reports/catalog'),r=await CenterForms.api('central-reports');if(n!==epoch)return;catalog=c;words=c.words||{};english=c.english||{};saved=r.rows;error="";}catch(err){if(n===epoch)error=err.message;}finally{if(n===epoch){loading=false;if(app.state.currentPage==='reports')render();}}}
 const gridKey=()=> 'report-result:'+actor+':'+(runId||reportId||[definition?.source,definition?.balance,result?.columns?.join(',')].join(':'));
 function visual(){if(!result||result.presentation==='table'||!result.presentation)return '';const value=result.columns.includes('value')?'value':result.columns.includes('count')?'count':result.columns.find(c=>['amount','paid','outstanding'].includes(c));if(!value)return '';const rows=RegisterView.select(gridKey(),result.rows,result.columns,{query,types:{value:'number',count:'number',amount:'number',paid:'number',outstanding:'number'}}).rows;if(result.presentation==='kpi'&&rows.length===1)return `<div class="stats-grid"><div class="stat-card"><strong>${e(label(value))}</strong><span>${e(WorkspaceUI.displayMeasure(rows[0][value],value))}</span></div></div>`;const groups=rows.slice(0,50),max=Math.max(1,...groups.map(r=>Math.abs(Number(r[value]))));return `<figure aria-label="${e(t('رسم النتائج المفلترة','Filtered results chart'))}">${groups.map(r=>{const caption=result.columns.filter(c=>c!==value&&c!=='count').map(c=>translated(c,r[c])).join(' · ');const width=Math.min(100,Math.max(0,Math.abs(Number(r[value]))/max*100));return `<div><span>${e(caption)} — ${e(WorkspaceUI.displayMeasure(r[value],value))}</span><div style="height:10px;width:${Number.isFinite(width)?width:0}%;background:var(--primary-color,currentColor);opacity:.65"></div></div>`;}).join('')}<figcaption>${t('تمثيل بصري لأوّل 50 نتيجة مفلترة؛ القيم الدقيقة في الجدول.','Visual preview of the first 50 filtered results; exact values remain in the table.')}</figcaption></figure>`;}
 const userName=u=> (getLocale()==='ar'?u.nameAr:u.nameEn)||u.fullName||u.username;
 const recipientName=id=>userName(app.state.users.find(u=>u.id===id)||{})||t('غير متاح','Unavailable');
 function recipientFields(selected=[]){
  return app.state.users.filter(u=>u.status==='Active').map(u=>({
   name:'recipient-'+u.id,type:'checkbox',value:selected.includes(u.id),
   ar:userName(u),en:userName(u),group:'recipients',
   groupTitle:['المستلمون المخوّلون · اختر واحداً أو أكثر بعد مشاركة التقرير','Authorized recipients · share the report first, then select one or more']
  }));
 }
 function chosen(values){
  const ids=Object.keys(values).filter(k=>k.startsWith('recipient-')&&values[k]).map(k=>k.slice(10));
  if(!ids.length)throw Error(t('اختر مستلماً واحداً على الأقل','Select at least one recipient'));
  return ids;
 }
 const dubaiTime=value=>new Date(value+'+04:00').toISOString();
 let words={},english={};
 const title=k=>english[k]||k.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' ').replace(/^./,v=>v.toUpperCase());
 const label=k=>t(words[k]||title(k),title(k)),option=id=>({id,name:label(id)});
 function translated(k,v,row){
  if(k==='companyName'&&v){
   const candidates=app.state.companies.filter(c=>row?.companyId?c.id===row.companyId:[c.arabicName,c.englishName].includes(v));
   if(candidates.length===1)return t(candidates[0].arabicName,candidates[0].englishName)||v;
  }
  if(k==='nationality'&&/^[a-z]{2}$/i.test(v)){
   const region=new Intl.DisplayNames([getLocale()],{type:'region',fallback:'none'});
   return region.of(v.toUpperCase())||v;
  }
  if(k==='emirate'||k==='relationship')return root.CompanyDocuments?.category(k,v)||v;
  if(['status','type','kind','stage','mode','frequency','state','calculationState'].includes(k)&&Object.hasOwn(words,v))return label(v);
  return v;
 }
 const column=k=>[k,label(k),...(['companyName','nationality','status','emirate','relationship','type','kind','stage','mode','calculationState'].includes(k)?
  [r=>e(translated(k,r[k],r)),v=>translated(k,v)]:[])];
 const templates=[
  ['customers','number name nationality companyName status'],
  ['vehicles','number plate type companyName customerName status'],
  ['collections','number receivedOn companyName kind currency amount'],
  ['invoices','number customerName companyName vehicleNumber dueOn currency outstanding','outstanding','المستحقات','Outstanding balances'],
  ['invoices','number customerName companyName dueOn currency outstanding','overdue','المتأخرات','Overdue balances'],
  ['employees','number name companyName jobTitle hiredOn status'],
  ['tasks','number title companyName dueOn status'],
  ['documents','title companyName documentDate version status']
 ];
 function templateName([key,,balance,ar,en]){return balance?t(ar,en):label(key);}
 function library(){
  const active=result&&!runId&&!reportId?templates.findIndex(([source,columns,balance])=>definition?.source===source&&definition?.balance===balance&&definition?.columns.join(' ')===columns):-1;
  const heading=reportId?saved.find(x=>x.id===reportId)?.title:active>=0?templateName(templates[active]):result?label(result.source||''):t('التقارير المحفوظة','Saved reports');
  return '<h3>'+t('تقارير جاهزة','Ready reports')+'</h3><div class="register-search-row report-templates">'+templates.map(([key,,balance,ar,en],i)=>
   catalog?.sources.some(s=>s.id===key)?b('template',templateName(templates[i]),String(i)).replace('<button','<button aria-pressed="'+(i===active)+'"'):'').join('')+'</div><h3 data-report-heading>'+e(heading||t('نتيجة التقرير','Report result'))+'</h3>';
 }
 async function preview(next){
  const token=++previewVersion,n=epoch,data=await CenterForms.api('central-reports/preview','POST',next,crypto.randomUUID());
  if(n!==epoch||token!==previewVersion||actor!==ABCentral.actor?.id)return;
  definition=next;result=data;reportId=runId=query=error='';render();
 }
 function build(base={}){
  const first=CenterForms.form(t('إعداد تقرير مخصص','Custom report'),[
   {name:'source',ar:'المصدر',en:'Source',value:base.source,options:catalog.sources.map(s=>option(s.id))},
   {name:'aggregate',ar:'التجميع',en:'Aggregation',value:base.aggregate||'none',options:['none','count','sum','average','ratio'].map(option)}
  ],async d=>{
   const columns=catalog.sources.find(s=>s.id===d.source).columns;
   const same=base.source===d.source,numeric=columns.filter(k=>['amount','paid','outstanding'].includes(k));
   const plain=d.aggregate==='none',ratio=d.aggregate==='ratio',dated=columns.some(k=>['receivedOn','documentDate','dueOn','createdAt','hiredOn'].includes(k));
   const choices=columns.filter(k=>k!=='id'&&!k.endsWith('Id')||same&&[...base.columns,...base.groupBy||[]].includes(k));
   const second=CenterForms.form(t('تفاصيل التقرير','Report details'),[
    ...(!plain&&d.aggregate!=='count'?[{name:'measure',ar:ratio?'البسط':'القيمة',en:ratio?'Numerator':'Measure',value:base.measure||numeric[0],options:numeric.map(option)}]:[]),
    ...(ratio?[{name:'denominator',ar:'المقام',en:'Denominator',value:base.denominator||numeric[1],options:numeric.map(option)}]:[]),
    ...choices.map(k=>({name:'field_'+k,ar:(plain?'عرض ':'تجميع حسب ')+words[k],en:(plain?'Display ':'Group by ')+title(k),type:'checkbox',
     value:plain?(!same||base.aggregate!=='none'||base.columns.includes(k)):!!(same&&base.groupBy?.includes(k))})),
    ...(d.source==='invoices'?[{name:'balance',ar:'نطاق الفواتير',en:'Invoice scope',value:base.balance||'all',options:[{id:'all',name:t('الجميع','All')},{id:'outstanding',name:t('المستحقات','Outstanding')},{id:'overdue',name:t('المتأخرات','Overdue')}]}]:[]),
    ...(!plain||numeric.length?[{name:'presentation',ar:'طريقة العرض',en:'Presentation',value:base.presentation||'table',options:['table','bar','kpi'].map(option)}]:[]),
    {name:'companyId',ar:'الشركة (اختياري، اتركه فارغًا لكل الشركات المتاحة)',en:'Company (optional, leave blank for all permitted companies)',required:false,value:same?base.companyId:'',options:app.state.companies.map(c=>({id:c.id,name:t(c.arabicName,c.englishName)||c.englishName||c.arabicName}))},
    ...(same&&(base.views?.length||base.search||base.grid&&base.grid!=='{}')?[{name:'savedFilters',ar:'الاحتفاظ بمرشحات البحث المحفوظة',en:'Keep saved search filters',type:'checkbox',value:true}]:[]),
    ...(dated?[{name:'from',ar:'من تاريخ',en:'From',type:'date',value:base.from,required:false},{name:'to',ar:'إلى تاريخ',en:'To',type:'date',value:base.to,required:false}]:[])
   ],async v=>{
    const picked=choices.filter(k=>v['field_'+k]);
    if(plain&&!picked.length)throw Error(t('اختر حقلًا واحدًا على الأقل','Select at least one field'));
    if(!plain&&picked.length>5)throw Error(t('اختر خمسة حقول للتجميع كحد أقصى','Choose up to five grouping fields'));
    const next={...d,columns:plain?picked:choices,groupBy:plain?[]:picked,presentation:v.presentation||'table'};
    for(const k of ['measure','denominator','from','to','balance'])if(v[k]&&v[k]!=='all')next[k]=v[k];
    if(v.companyId)next.companyId=v.companyId;
    if(same&&v.savedFilters){
     for(const k of ['search','grid'])if(base[k])next[k]=base[k];
     if(base.views?.length){
      if(base.aggregate!==next.aggregate||base.columns.some(k=>!next.columns.includes(k)))throw Error(t('ألغِ الاحتفاظ بالمرشحات عند تغيير التجميع أو حذف أعمدة.','Clear Keep saved search filters before changing aggregation or removing columns.'));
      next.views=base.views;
     }
    }
    await preview(next);
   });
   second.querySelector('[type=submit]').textContent=t('تشغيل التقرير','Run report');
  });
  first.querySelector('[type=submit]').textContent=t('التالي','Next');
  const source=first.querySelector('[name=source]'),aggregate=first.querySelector('[name=aggregate]');
  source.onchange=()=>{
   const money=['invoices','collections'].includes(source.value);
   for(const o of aggregate.options)if(['sum','average','ratio'].includes(o.value))o.hidden=o.disabled=!money||o.value==='ratio'&&source.value==='collections';
   if(aggregate.selectedOptions[0]?.disabled)aggregate.value='none';
  };
  source.onchange();
 }
 function renderUI(){sync();if(!catalog&&!loading&&!error)void load();return `<section class="content-panel" id="central-report-center"><h2>${t('التقارير المركزية','Central reports')}</h2><p role="alert">${e(error)}</p>${catalog?library():''}<div class="register-search-row">${catalog?b('build',t('تقرير مخصص','Custom report'))+(result?b('library',t('الجاهزة والمحفوظة','Ready and saved')):''):''}${b('refresh',t('تحديث','Refresh'))}${root.GroupAgentsUI?.openReport&&!ABCentral.viewAs&&(ABCentral.actor.roleId==='owner'||ABCentral.actor.permissions?.includes('view_reports'))?'<button type="button" class="secondary-btn" data-received-agent-reports>'+t('تقارير الوكلاء المستلمة','Received agent reports')+'</button>':''}${b('schedules',t('التقارير الدورية','Scheduled reports'))}${result&&!runId?b('edit',t('تعديل التعريف','Edit definition'))+b('save',t('حفظ نسخة من التعريف','Save definition as'))+b('excel','Excel')+b('word','Word')+b('print','PDF / '+t('طباعة','Print'))+(reportId?b('share',t('مشاركة','Share'))+b('schedule',t('جدولة','Schedule')):''):''}${runId&&result?.status==='available'?b('excel','Excel')+b('word','Word')+b('print','PDF / '+t('طباعة','Print')):''}<label>${t('البحث المركزي','Central search')}<input class="input" id="report-search" type="search" value="${e(query)}"></label></div>${visual()}${result?CenterForms.table(gridKey(),result.rows,result.columns.map(column),query,null,{amount:'number',paid:'number',outstanding:'number',value:'number',count:'number'}):CenterForms.table('saved-reports:'+actor,saved,[['title',t('العنوان','Title')],['createdAt',t('التاريخ','Date')]],query,r=>b('open',t('تشغيل','Run'),r.id)+b('edit',t('تعديل كنسخة جديدة','Edit as new version'),r.id))}</section>`;}
 async function action(a,key){previewVersion++;if(a==='refresh'){await load();return;}
 if(a==='library'){result=definition=null;reportId=runId=query=error='';await load();return;}
 if(a==='template'){
  const [source,fields,balance]=templates[Number(key)];
  return preview({source,columns:fields.split(' '),aggregate:'none',presentation:'table',...(balance?{balance}:{})});
 }
 if(a==='build'||a==='edit'){
  if(!catalog)return;
  return build(a==='build'?{}:key?saved.find(r=>r.id===key).definition:definition);
 }
 if(a==='schedules'){const rows=(await CenterForms.api('central-reports/schedules')).rows,dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog';dialog.innerHTML=`<h2>${t('جدولة التقارير','Report schedules')}</h2>${CenterForms.table('report-schedules:'+actor,rows,[['title',t('التقرير','Report')],['recipientIds',t('المستلمون','Recipients'),r=>e(r.recipientIds.map(recipientName).join(', '))],['frequency',t('التكرار','Frequency'),r=>e(translated('frequency',r.frequency)),v=>translated('frequency',v)],['next_at',t('التنفيذ التالي بتوقيت الإمارات','Next run (UAE)')],['state',t('الحالة','State'),r=>e(translated('state',r.state)),v=>translated('state',v)]],'',r=>r.state==='Completed'?'—':b('recipients',t('تعديل المستلمين','Edit recipients'),r.id)+b('pause',r.state==='Active'?t('إيقاف مؤقت','Pause'):t('استئناف','Resume'),r.id))}<button type="button" data-close>${t('إغلاق','Close')}</button><p role="alert"></p>`;document.body.append(dialog);FloatingRecords.open(dialog);dialog.querySelector('[data-close]').onclick=()=>dialog.remove();RegisterView.bind(dialog,()=>{});dialog.querySelectorAll('[data-report=recipients]').forEach(node=>node.onclick=()=>{
  const row=rows.find(r=>r.id===node.dataset.id);
  CenterForms.form(t('تعديل المستلمين','Edit recipients')+' · '+row.title,recipientFields(row.recipientIds),async(values,k)=>{
   await CenterForms.api('central-reports/schedules/'+row.id,'POST',{recipientIds:chosen(values)},k);
   dialog.remove();await action('schedules');
  });
 });
 dialog.querySelectorAll('[data-report=pause]').forEach(node=>node.onclick=async()=>{try{const r=rows.find(r=>r.id===node.dataset.id);if(r.state==='Active'){await CenterForms.api('central-reports/schedules/'+r.id,'POST',{state:'Paused'},crypto.randomUUID());dialog.remove();await action('schedules');}else CenterForms.form(t('استئناف بموعد صريح','Resume at an explicit time'),[{name:'nextAt',ar:'الموعد التالي بتوقيت الإمارات',en:'Next run (UAE)',type:'datetime-local'}],async(values,k)=>{await CenterForms.api('central-reports/schedules/'+r.id,'POST',{state:'Active',nextAt:dubaiTime(values.nextAt)},k);dialog.remove();await action('schedules');});}catch(err){dialog.querySelector('[role=alert]').textContent=err.message;}});return;}
 if(a==='open'){const row=saved.find(r=>r.id===key);definition=row.definition;runId='';reportId=key;result=await CenterForms.api('central-reports/'+key);query='';render();return;}
 if(!result||!definition&&!runId)return;
 const withFilters=()=>{
  const grid=RegisterView.get(gridKey());
  const changed=grid.sort||Object.keys(grid.conditions||{}).length||Object.keys(grid.values||{}).length;
  if(!changed&&!query)return definition;
  return {...definition,views:[...(definition.views||[]),{search:query,grid:JSON.stringify(grid)}]};
 };
 if(a==='save'){CenterForms.form(t('حفظ تقرير','Save report'),[{name:'title',ar:'العنوان',en:'Title'}],async(d,k)=>{const r=await CenterForms.api('central-reports','POST',{title:d.title,definition:withFilters()},k);reportId=r.id;await load();});return;}
 if(a==='share'){CenterForms.form(t('المشاركة لا تمنح صلاحيات بيانات جديدة','Sharing grants no new source access'),[{name:'active',ar:'المشاركة فعالة',en:'Share active',type:'checkbox',value:true},{name:'userId',ar:'المستخدم',en:'User',options:app.state.users.filter(u=>u.status==='Active').map(u=>({id:u.id,name:u.fullName||u.nameEn||u.username}))}],async(d,k)=>{await CenterForms.api('central-reports/'+reportId+'/shares','POST',d,k);});return;}
 if(a==='schedule'){const schedule=CenterForms.form(t('جدولة إشعار داخلي بتوقيت الإمارات','Schedule an internal notification in UAE time'),[{name:'companyId',ar:'الشركة',en:'Company',options:app.state.companies.map(c=>({id:c.id,name:t(c.arabicName,c.englishName)||c.englishName||c.arabicName}))},{name:'frequency',ar:'التكرار',en:'Frequency',options:['once','daily','weekly','monthly'].map(option)},{name:'nextAt',ar:'موعد التشغيل بتوقيت الإمارات',en:'Run time (UAE)',type:'datetime-local'},{name:'alertEnabled',ar:'إشعار عند تحقق حد رقمي فقط',en:'Notify only when a numeric threshold is met',type:'checkbox',value:false},{name:'operator',ar:'المقارنة',en:'Comparison',required:false,value:'gte',options:['gte','gt','lte','lt','eq'].map(option)},{name:'threshold',ar:'الحد الرقمي',en:'Numeric threshold',type:'number',required:false},{name:'alertCurrency',ar:'عملة الحد المالي (إن انطبق)',en:'Threshold currency (when monetary)',required:false},...recipientFields()],async(d,k)=>{await CenterForms.api('central-reports/'+reportId+'/schedules','POST',{companyId:d.companyId,frequency:d.frequency,nextAt:dubaiTime(d.nextAt),recipientIds:chosen(d),...(d.alertEnabled?{alert:{operator:d.operator,threshold:d.threshold,...(d.alertCurrency?{currency:d.alertCurrency}:{})}}:{})},k);});
 const alert=schedule.querySelector('[name=alertEnabled]');
 alert.onchange=()=>{
  for(const k of ['operator','threshold','alertCurrency']){
   const field=schedule.querySelector('[name='+k+']');
   field.closest('label').hidden=!alert.checked;
   field.disabled=!alert.checked;
   field.required=alert.checked&&k!=='alertCurrency';
  }
 };
 alert.onchange();return;}
 if(['excel','word','print'].includes(a)){if(runId&&result.status!=='available')throw Error(t('التقرير غير متاح','Report unavailable'));
 const r=runId?await CenterForms.api('central-reports/runs/'+runId+'/export','POST',{format:a,locale:getLocale(),grid:JSON.stringify(RegisterView.get(gridKey())),search:query},crypto.randomUUID()):await CenterForms.api('central-reports/export','POST',{definition,format:a,locale:getLocale(),resultGrid:JSON.stringify(RegisterView.get(gridKey())),resultSearch:query},crypto.randomUUID());
 if(a==='print'){await RegisterExport.run({columns:r.columns||result.columns,rows:r.matrix||r.rows.map(row=>result.columns.map(c=>row[c]??''))},'print');return;}
 const blob=new Blob([r.data],{type:r.mime}),url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=r.filename;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),0);
 }

 }
 function bind(){const host=document.getElementById('central-report-center');if(!host)return;RegisterView.bind(host,render);host.querySelector('#report-search')?.addEventListener('input',ev=>{query=ev.target.value;const pos=ev.target.selectionStart;render();const n=document.getElementById('report-search');n?.focus();n?.setSelectionRange(pos,pos);});for(const node of host.querySelectorAll('[data-report]'))node.onclick=async()=>{node.disabled=true;try{await action(node.dataset.report,node.dataset.id);}catch(err){error=err.message;render();}finally{node.disabled=false;}};}
 root.ReportUI={render:renderUI,bind,openRun:async id=>{sync();if(!catalog)await load();result=await CenterForms.api('central-reports/runs/'+id);runId=id;reportId=result.reportId||'';definition=null;query='';app.state.currentPage='reports';render();},open:async id=>{await load();await action('open',id);}};
})(globalThis);
