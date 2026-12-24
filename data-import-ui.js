(function(root){'use strict';
 const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>CenterForms.esc(v),encoded=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error(t('تعذر قراءة الملف','Cannot read file')));r.readAsDataURL(file);});
 const isOwner=()=>ABCentral?.actor?.roleId==='owner'&&!ABCentral.viewAs;
 const sourceApi=(kind,path='',method='GET',body)=>CenterForms.api('legacy-source-intake/'+kind+path,method,body,method==='GET'?undefined:crypto.randomUUID());
 async function uploadLargeSource(kind,files,progress=()=>{}){
  if(!isOwner())throw Error('ownerOnly');
  const principal=ABCentral.actor.id,authority=ABCentral.authorityVersion;
  const check=()=>{if(!isOwner()||ABCentral.actor.id!==principal||ABCentral.authorityVersion!==authority)throw Error('staleSession');};
  const cap=await sourceApi(kind);check();
  if(!cap.available)throw Error('legacyIntakeUnavailable');
  const session=await sourceApi(kind,'/begin','POST',{files:files.map(f=>({name:f.name,size:f.size}))});check();
  const chunkBytes=4*1024*1024,total=files.reduce((n,f)=>n+f.size,0);let done=0;
  for(let f=0;f<files.length;f++){
   const file=files[f],old=new Map(session.files[f].parts.map(p=>[p.index,p]));
   for(let offset=0,index=0;offset<file.size;offset+=chunkBytes,index++){
    check();const part=file.slice(offset,offset+chunkBytes),buffer=await part.arrayBuffer();
    const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))].map(x=>x.toString(16).padStart(2,'0')).join('');
    const previous=old.get(index);
    if(previous){if(previous.digest!==digest||previous.bytes!==part.size)throw Error('intakeChunkConflict');}
    else await sourceApi(kind,'/'+session.id+'/chunk','POST',{file:f,index,digest,base64:await encoded(part)});
    check();done+=part.size;progress(done,total);
   }
  }
  const result=await sourceApi(kind,'/'+session.id+'/seal','POST',{});check();return result;
 }
 async function packCustomers(files){
  const byName=new Map(files.map(f=>[f.name,f]));
  if(byName.size!==files.length||!byName.has('manifest.sha256')||!byName.has('manifest.json'))throw Error('invalidBundle');
  const hash=async file=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
  const manifest=byName.get('manifest.json');
  if(manifest.size>64*1024**2||byName.get('manifest.sha256').size>80||await hash(manifest)!==(await byName.get('manifest.sha256').text()).trim())throw Error('manifestMismatch');
  const m=JSON.parse(await manifest.text()),groups=new Map(),used=new Set(),parts=[];
  if(m.version!==1||!m.records.length||m.summary.customers!==m.records.length||m.summary.attachments!==m.attachments.length)throw Error('invalidBundle');
  for(const a of m.attachments){
   if(!groups.has(a.fileNumber))groups.set(a.fileNumber,[]);
   groups.get(a.fileNumber).push(a);
  }
  const seen=new Set();
  for(const r of m.records){
   if(seen.has(r.fileNumber)||r.raw['Costomer ID']!==r.fileNumber)throw Error('duplicateOrMismatchedNumber');
   seen.add(r.fileNumber);
   const attachments=groups.get(r.fileNumber)||[];
   groups.delete(r.fileNumber);
   const meta=new TextEncoder().encode(JSON.stringify({source:m.source.sha256,fileNumber:r.fileNumber,raw:r.raw,attachments:attachments.map(({chunks,...a})=>a)}));
   const len=new DataView(new ArrayBuffer(4));len.setUint32(0,meta.length);parts.push(len.buffer,meta);
   for(const a of attachments){
    let total=0;
    for(const c of a.chunks){
     const part=byName.get(c.path);
     if(!part||used.has(c.path)||part.size!==c.bytes||part.size>4194304||await hash(part)!==c.sha256)throw Error('attachmentMismatch');
     used.add(c.path);parts.push(part);total+=part.size;
    }
    if(total!==a.bytes)throw Error('attachmentMismatch');
   }
  }
  if(groups.size||used.size+2!==files.length)throw Error('attachmentMismatch');
  return new File(parts,['customers-',m.source.sha256,'.abpack'].join(''));
 }
 // A preview traverses the sealed source without advancing its import position.
 // Only the final response can authorize the second pass.
 function wholeReview(parent,note,send,renderRows,done,customers=false){
  const actor=ABCentral.actor.id,version=ABCentral.authorityVersion;
  const active=()=>parent.isConnected&&isOwner()&&actor===ABCentral.actor.id&&version===ABCentral.authorityVersion;
  const review=document.createElement('button'),save=document.createElement('button');
  review.type=save.type='button';save.className='primary-btn';
  review.textContent=t('معاينة جميع البيانات','Preview all records');
  save.textContent=t('اعتماد الاستيراد الكامل','Approve full import');
  parent.append(review);
  const report=r=>t('السجلات ','Records ')+r.expected+(customers?' · '+t('المرفقات ','Attachments ')+r.attachments+' · '+t('بلا محتوى ','Empty ')+r.empty:'');
  const progress=(label,r)=>{note.textContent=label+' '+r.progress+'% · '+report(r);};
  async function request(body){
   for(let retry=0;active();retry++){
    try{return await send(body);}
    catch(e){
     if(e.status!==429||retry>=2)throw e;
     await new Promise(resolve=>setTimeout(resolve,61000));
    }
   }
   throw Error('staleSession');
  }
  let running=false;
  async function work(task){
   if(!active()||running)return;
   running=true;save.disabled=review.disabled=true;
   try{await task();}
   catch(e){
    if(!active())return;
    save.remove();review.hidden=false;
    note.textContent=t('توقفت العملية. حُفظ موضع التقدم. ','Stopped. Progress retained. ')+e.message;
   }finally{running=false;review.disabled=save.disabled=false;}
  }
  review.onclick=()=>work(async()=>{
   let cursor,r;const conflicts=[];let count=0;
   note.textContent=t('فحص الملف 0%','Checking 0%');
   do{
    r=await request({cursor});if(!active())return;
    renderRows(r.rows,count===0);count+=r.rows.length;
    conflicts.push(...r.conflicts);cursor=r.cursor;
    progress(t('فحص الملف','Checking'),r);
   }while(!r.last);
   if(conflicts.length){note.textContent+=t(' · أرقام مكررة ',' · Duplicate numbers ')+conflicts.join(', ');return;}
   if(!r.token||count+r.previous!==r.expected)throw Error('reviewLatestBatch');
   const plan=r;
   review.hidden=true;parent.append(save);
   save.onclick=()=>work(async()=>{
    let result;
    note.textContent=t('حفظ الملف 0%','Saving 0%');
    do{
     result=await request({confirmed:true,token:plan.token});
     if(!active())return;
     progress(t('حفظ الملف','Saving'),result);
     note.textContent+=' · '+result.total+'/'+plan.expected;
    }while(!result.last);
    if(result.total!==plan.expected||result.attachments!==plan.attachments||result.empty!==plan.empty)throw Error('reconciliationFailed');
    save.remove();
    const msg=t('تم الحفظ والمطابقة 100%','Saved and reconciled 100%')+' · '+report(result)+' · '+result.total+'/'+plan.expected;
    note.textContent=msg;await done(msg);
   });
  });
 }
 function preparedPanel(dialog,status,run,setStatus,after){
  const panel=document.createElement('section');
  panel.innerHTML='<h3>'+t('حزمة عملاء Access المجهّزة','Prepared Access customer bundle')+'</h3>';
  const help=document.createElement('p');
  help.textContent=t('لملفات MDB وACCDB القديمة، اختر مجلد التصدير المتحقق منه كاملًا مع المرفقات. لاستئناف الرفع أعد اختيار المجلد نفسه. لا يلزم تحديد شركة.','For legacy MDB and ACCDB, select the complete verified export folder including attachments. Re-select that folder to resume. No company is required.');
  if(status?.state!=='sealed')panel.append(help);
  dialog.querySelector('h2').after(panel);
  if(!status||status.state!=='sealed'){
   const pick=document.createElement('input');pick.type='file';pick.setAttribute('webkitdirectory','');
   pick.onchange=()=>run(async()=>{
    const file=await packCustomers([...pick.files]);
    setStatus(await uploadLargeSource('customers',[file],(n,size)=>dialog.querySelector('[data-import-status]').textContent=Math.floor(n*100/size)+'%'));
   });
   panel.append(pick);return;
  }
  if(!status.files[0].name.endsWith('.abpack'))return;
  const note=dialog.querySelector('[data-import-status]');
  const request=body=>sourceApi('customers','/'+status.id+'/records','POST',{manifestDigest:status.manifestDigest,...body});
  const table=document.createElement('table'),wrap=document.createElement('div');
  wrap.style.cssText='overflow:auto;max-height:45vh';wrap.append(table);
  wholeReview(panel,note,request,(rows,first)=>{
    if(first)table.replaceChildren();
    for(const values of [...(first?[[t('الملف','File'),t('الاسم','Name'),t('الحالة','Status'),t('الهاتف','Phone'),t('الإقامة','Residence'),t('المرفقات','Attachments'),t('للمراجعة','Review')]]:[]),
      ...rows.map(r=>[r.number,r.name,r.status,r.phone,r.residence,r.attachments,[...r.issues.map(i=>i.code),r.missing?'⚠ '+r.missing:''].join(' ')])]){
      const row=table.insertRow();for(const v of values)row.insertCell().textContent=v??'—';
    }
  },msg=>run(async()=>{setStatus(null,msg);await after?.();}),true);
  panel.append(wrap);
 }
 function bindHistory(host,kind,companyId,staged,onSource){
  if(!host||!isOwner())return;
  const vehicles=kind==='vehicles';
  const panel=document.createElement('details'),title=document.createElement('summary');
  title.textContent=vehicles?t('حزمة المركبات التاريخية JSONL','Historical vehicle JSONL bundle'):t('المستندات التاريخية دون حركة مالية','Historical documents without posting');
  const help=document.createElement('p');
  help.textContent=t('سجل واحد في كل سطر JSONL. استخدم معرّف الشركة المحددة في حقل companyId. ','One record per JSONL line. Use the selected company ID for companyId. ')+(companyId||t('اختر الشركة أولًا','Select a company first'));
  panel.append(title,help);host.prepend(panel);
  const note=document.createElement('p');note.setAttribute('role','status');
  const output=document.createElement('div'),history=document.createElement('div');output.style.overflowX=history.style.overflowX='auto';
  const input=document.createElement('input');input.type='file';input.accept='.jsonl';
  input.setAttribute('aria-label',vehicles?t('ملف المركبات','Vehicle file'):t('الأرشيف المالي','Financial history'));
  const controls=document.createElement('div');panel.append(note,input,controls,output,history);
  const actor=ABCentral.actor.id;
  const active=()=>panel.isConnected&&isOwner()&&actor===ABCentral.actor.id;
  function button(parent,label,task){
   const b=document.createElement('button');b.type='button';b.textContent=label;parent.append(b);
   b.onclick=async()=>{if(!active())return;b.disabled=true;try{await task();}catch(e){note.textContent=t('تعذرت العملية ','Operation failed ')+e.message;}finally{b.disabled=false;}};
  }
  function table(rows,first=true,container=output){
   const table=first?document.createElement('table'):container.querySelector('table');
   if(first)container.replaceChildren(table);
   container.style.maxHeight='45vh';
   if(vehicles){
    for(const values of [[t('المركبة','Vehicle'),t('العميل','Customer'),t('اللوحة','Plate'),t('التسجيل','Registration'),t('الحالة','Status')],...rows.map(v=>[v.fileNumber,v.customerFileNumber,v.plate,v.registeredOn,v.status])].slice(first?0:1)){
     const tr=table.insertRow();for(const value of values)tr.insertCell().textContent=value??'—';
    }
    return;
   }
   for(const values of [[t('المرجع','Reference'),t('التاريخ','Date'),t('العميل','Customer'),t('المركبة','Vehicle'),t('المبلغ','Amount'),t('العملة','Currency'),t('الروابط','Links')],
    ...rows.map(v=>[v.sourceKey,v.date,v.customerNumber,v.vehicleNumber,v.amount,v.currency,v.links?.map(l=>l.reference).join(', ')])].slice(first?0:1)){
    const tr=table.insertRow();for(const value of values)tr.insertCell().textContent=value??'—';
   }
  }
  async function saved(offset=0){
   const r=await sourceApi(kind,'/history?'+new URLSearchParams({companyId,offset}));if(!active())return;
   table(r.rows,true,history);
   if(offset)button(history,t('السابق','Previous'),()=>saved(offset-50));
   if(r.rows.length===50)button(history,t('التالي','Next'),()=>saved(offset+50));
  }
  function draw(){
   controls.replaceChildren();output.replaceChildren();history.replaceChildren();input.hidden=staged?.state==='sealed';
   if(!vehicles)button(controls,t('عرض الأرشيف','Show history'),()=>saved());
   if(!staged||!staged.files[0].name.endsWith('.jsonl')||staged.state!=='sealed')return;
   panel.open=true;
   const request=body=>sourceApi(kind,'/'+staged.id+'/history','POST',{companyId,manifestDigest:staged.manifestDigest,...body});
   wholeReview(controls,note,request,table,async msg=>{
    staged=null;input.value='';onSource?.(null,msg);draw();
   });
  }
  input.onchange=async()=>{
   if(!input.files.length)return;
   input.disabled=true;
   try{
    const file=input.files[0];if(!file.name.endsWith('.jsonl'))throw Error('invalidFile');
    staged=await uploadLargeSource(kind,[file],(n,total)=>note.textContent=Math.floor(n*100/total)+'%');
    if(active()){onSource?.(staged);draw();}
   }catch(e){note.textContent=t('تعذر الرفع ','Upload failed ')+e.message;}finally{input.disabled=false;}
  };
  draw();input.hidden=staged?.state==='sealed';
 }
 async function bindLifecycle(host,kind){
  if(!host||!isOwner())return;
  const box=document.createElement('div');
  box.setAttribute('role','status');
  host.prepend(box);
  const actor=ABCentral.actor.id;
  const current=()=>box.isConnected&&isOwner()&&ABCentral.actor.id===actor;
  function show(state){
   if(!current())return;
   box.textContent=state.closed?t('أُغلقت التهيئة النهائية لهذا السجل','Initial import closed for this register'):
     t('الدفعات المحفوظة لجميع الشركات ','Saved batches across all companies ')+state.batches+' ';
   if(state.closed){
    host.querySelectorAll('input[accept=".jsonl"]').forEach(n=>{n.disabled=true;});
    host.querySelectorAll('form,section:has([webkitdirectory]),[data-ld=import-commit],[data-import-run]').forEach(n=>{
     if(host.tagName==='DIALOG'||n.matches('[data-ld-form=import-preview],[data-ld=import-commit]'))n.hidden=true;
    });
    return;
   }
   if(!state.batches)return;
   const close=document.createElement('button');close.type='button';
   close.textContent=t('إغلاق التهيئة نهائيًا','Finalize initial import');
   close.onclick=async()=>{
    if(!current()||!confirm(t('هل طابقت جميع دفعات هذا السجل لجميع الشركات وعالجت الاستثناءات؟ سيُمنع أي استيراد جديد لهذا السجل.','Reconciled all batches and exceptions in this register for all companies? This permanently blocks further imports in this register.')))return;
    close.disabled=true;
    try{show(await sourceApi(kind,'/lifecycle','POST',{kind,token:state.token,allCompaniesReconciled:true}));}
    catch{if(current())box.textContent=t('تعذر الإغلاق. راجع آخر دفعة والملفات المعلقة.','Could not finalize. Review the latest batch and pending files.');}
   };
   box.append(close);
  }
  try{show(await sourceApi(kind,'/lifecycle'));}
  catch{if(current())box.textContent=t('تعذر التحقق من حالة التهيئة','Import status unavailable');}
 }
 async function open(kind,companies,after){
  if(!isOwner())throw Error('ownerOnly');
  const actor=ABCentral.actor.id,dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog';dialog.setAttribute('aria-label',t('استيراد البيانات','Import data'));let job=null,busy=false,company=companies[0]?.id||'',source='xlsx',error='',message='',sourceStatus=null;document.body.append(dialog);
  const api=(path,method='GET',body)=>CenterForms.api('data-imports/'+kind+path,method,body,method==='GET'?undefined:crypto.randomUUID());
  async function run(fn){if(busy)return;busy=true;error='';let timer=setTimeout(()=>{if(dialog.isConnected){const n=dialog.querySelector('[data-import-status]');if(n)n.textContent=t('جارٍ تنفيذ العملية…','Processing…');}},180);dialog.querySelectorAll('button,input,select').forEach(n=>n.disabled=true);try{await fn();if(ABCentral.actor.id!==actor)throw Error('staleSession');}catch(err){const messages={legacyIntakeUnavailable:['الرفع الكبير غير مفعّل حتى اعتماد التخزين الخاص. لم تُستورد بيانات.','Large upload is unavailable until private storage is approved. No records were imported.'],intakeChunkConflict:['الملف مختلف عن الأجزاء المحفوظة. استخدم الملف نفسه أو ألغِ الرفع السابق.','File differs from saved chunks. Use the same file or cancel the previous upload.'],unsupportedAttachment:['مرفق غير مدعوم أو OLE مغلف؛ صدّر الصور أو PDF إلى ZIP بمجلد لكل رقم ملف.','Unsupported or wrapped OLE attachment; export JPG/PNG/PDF into a ZIP folder for each file number.'],unsupportedOrInvalidAccess:['ملف Access غير مدعوم أو تالف؛ لا يمكن استيراده بأمان.','Unsupported or invalid Access file; it cannot be imported safely.'],duplicateMappedField:['لا تربط عمودين بالحقل نفسه.','Do not map two columns to the same field.'],importTargetChanged:['تغير سجل بعد المعاينة. أعد الفحص قبل الحفظ.','A target changed after preview. Recheck before saving.'],attachmentPathRequired:['رتب ZIP بمجلد لكل رقم ملف، وداخله الصور أو PDF.','ZIP must contain one folder per file number with images or PDF inside.']};error=messages[err.message]?t(...messages[err.message]):t('لم تكتمل العملية: ','Operation did not complete: ')+err.message;}finally{clearTimeout(timer);busy=false;if(dialog.isConnected)draw();}}
  async function download(path){const f=await api(path),blob=new Blob([Uint8Array.from(atob(f.base64),x=>x.charCodeAt(0))],{type:f.mime}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function draw(){dialog.innerHTML=`<h2>${t('استيراد البيانات','Import data')} — ${kind==='customers'?t('العملاء','Customers'):t('المركبات','Vehicles')}</h2><p>${t('لن تُحفظ السجلات قبل معاينة المطابقة والتأكيد. لا تُستورد أرصدة أو فواتير أو تمويلات مالية.','Records are saved only after mapping preview and confirmation. No balances, invoices or financial funding are imported.')}</p><p role="alert">${e(error)}</p><p role="status" data-import-status>${e(message)}</p>${!job?`<form data-import-upload><div class="contract-picker-filters"><label>${t('الشركة','Company')}<select class="input" name="companyId" required>${companies.map(c=>`<option value="${c.id}" ${c.id===company?'selected':''}>${e(c.arabicName||c.englishName||c.name)}</option>`).join('')}</select></label><label>${t('مصدر البيانات','Source')}<select class="input" name="source"><option value="xlsx" ${source==='xlsx'?'selected':''}>Excel XLSX</option><option value="access" ${source==='access'?'selected':''}>Microsoft Access MDB / ACCDB</option></select></label><label>${t('ملف البيانات','Data file')}<input class="input" name="file" type="file" accept="${source==='xlsx'?'.xlsx':'.mdb,.accdb'}" required></label><label>${t('مرفقات ZIP اختيارية: مجلد برقم الملف لكل سجل','Optional ZIP: one folder per record file number')}<input class="input" name="zip" type="file" accept=".zip"></label></div><p>${t('صور JPG/PNG وPDF فقط. مرفقات OLE غير القابلة للاستخراج تُرفض بوضوح. الملفات المعزولة لا تُعرض قبل فحصها.','JPG/PNG and PDF only. OLE content that cannot be safely extracted is rejected. Quarantined files remain unavailable until scanned.')}</p><div class="record-action-row"><button type="button" data-import-template>${t('تنزيل نموذج الاستيراد','Download import template')}</button><button type="submit" class="primary-btn">${t('رفع وفحص ومعاينة','Upload, validate and preview')}</button></div></form>`:`<p>${e(job.status)} · ${job.cursor} / ${job.counts?.total??0}</p><div class="contract-picker-filters"><label>${t('الجدول المصدر','Source table')}<select class="input" data-import-table ${job.status!=='Preview'?'disabled':''}>${job.tables.map(x=>`<option ${x.name===job.table?'selected':''}>${e(x.name)}</option>`).join('')}</select></label><label>${t('السجلات المكررة','Duplicates')}<select class="input" data-import-duplicates ${job.status!=='Preview'?'disabled':''}>${[['stop',t('إيقاف الاستيراد','Stop import')],['skip',t('تجاهل المكرر','Skip duplicates')],['update',t('تحديث الحقول المحددة فقط','Update selected fields only')]].map(([v,label])=>`<option value="${v}" ${v===job.duplicates?'selected':''}>${e(label)}</option>`).join('')}</select></label></div>${job.status==='Preview'?`<details class="record-section" open><summary>${t('مطابقة الأعمدة','Column mapping')}</summary><div class="contract-picker-filters">${job.tables.find(x=>x.name===job.table).columns.filter(x=>!['complex','ole','binary'].includes(x.type)).map(c=>`<label>${e(c.name)} (${e(c.type)})<select class="input" data-import-map="${e(c.name)}"><option value="">${t('عدم استيراد','Do not import')}</option>${job.fields.map(f=>`<option value="${f.key}" ${job.mapping[c.name]===f.key?'selected':''}>${e(getLocale()==='ar'?f.ar:f.en)} · ${e(f.key)}${f.required?' *':''}</option>`).join('')}</select></label>`).join('')}</div></details>${job.duplicates==='update'?`<fieldset><legend>${t('الحقول المسموح تحديثها بعد مراجعة الفروقات','Fields to update after reviewing differences')}</legend>${(kind==='customers'?['fullName','nationality','sponsor','notes']:['make','model','color','capacityTonnes','seats','notes']).map(k=>`<label><input type="checkbox" data-import-update="${k}" ${job.updateFields.includes(k)?'checked':''}>${e(job.fields.find(f=>f.key===k)?.[getLocale()==='ar'?'ar':'en']||k)}</label>`).join('')}</fieldset>`:''}<button type="button" data-import-preview>${t('إعادة التحقق من المطابقة والفروقات','Recheck mapping and differences')}</button>`:''}<div class="stats-grid">${Object.entries(job.counts||{}).map(([k,v])=>`<div class="stat-card"><span>${e(({total:t('السجلات','Records'),new:t('الجديدة','New'),duplicates:t('المكررة','Duplicates'),incomplete:t('غير المكتملة أو المتعارضة','Incomplete or conflicting'),linkedAttachments:t('المرفقات المرتبطة','Linked attachments'),unmatchedAttachments:t('مرفقات غير مرتبطة','Unmatched attachments')})[k]||k)}</span><strong>${e(v)}</strong></div>`).join('')}</div>${job.relations?.length?`<details><summary>${t('العلاقات المكتشفة','Detected relationships')}</summary><pre>${e(JSON.stringify(job.relations,null,2))}</pre></details>`:''}${CenterForms.table('import-preview:'+job.id,job.plan.map(p=>({...p,values:JSON.stringify(p.source),differences:JSON.stringify(p.diff||[]),files:(p.attachments||[]).map(f=>f.name).join(', ')})),[['row',t('صف المصدر','Source row')],['state',t('النتيجة','Result')],['values',t('البيانات','Values')],['differences',t('فروقات التحديث','Update differences')],['files',t('المرفقات','Attachments')],['code',t('سبب الرفض','Rejection reason')]],'',()=>'',{})}<div class="record-action-row">${job.status!=='Completed'?`<button type="button" class="primary-btn" data-import-confirm ${job.counts?.incomplete||job.counts?.unmatchedAttachments||job.duplicates==='stop'&&job.counts?.duplicates?'disabled':''}>${t('تأكيد الاستيراد إلى الشركة المحددة','Confirm import into selected company')}</button>`:''}<button type="button" data-import-report>${t('تنزيل تقرير النتائج والأخطاء','Download results and errors')}</button></div>`}<div class="record-action-row"><button type="button" data-close>${t('إغلاق','Close')}</button></div>`;
   if(!job&&kind==='vehicles')bindHistory(dialog,kind,dialog.querySelector('[name=companyId]').value,sourceStatus,(value,msg)=>{sourceStatus=value;if(msg)run(async()=>{message=msg;await after?.();});});
   if(!job&&kind==='customers')preparedPanel(dialog,sourceStatus,run,(value,msg='')=>{sourceStatus=value;message=msg;},after);
   if(!job||job.status==='Completed')bindLifecycle(dialog,kind);
   dialog.querySelector('[data-close]').onclick=()=>{if(!busy)dialog.remove();};
   if(sourceStatus){const button=document.createElement('button');button.type='button';button.textContent=t('إلغاء ملف المصدر المحفوظ','Cancel staged source');
    button.onclick=()=>{if(confirm(t('إلغاء ملف المصدر المحفوظ؟','Cancel staged source?')))run(async()=>{await sourceApi(kind,'/'+sourceStatus.id+'/cancel','POST',{});sourceStatus=null;message='';});};
    dialog.querySelector('[data-close]').parentNode.prepend(button);
   }dialog.querySelector('[name=companyId]')?.addEventListener('change',ev=>{company=ev.target.value;if(kind==='vehicles')draw();});dialog.querySelector('[name=source]')?.addEventListener('change',ev=>{source=ev.target.value;draw();});dialog.querySelector('[data-import-template]')?.addEventListener('click',()=>run(()=>download('/template?'+new URLSearchParams({companyId:company,source}))));dialog.querySelector('[data-import-upload]')?.addEventListener('submit',ev=>{ev.preventDefault();const form=new FormData(ev.target),file=form.get('file'),zip=form.get('zip');run(async()=>{if(!file.size)throw Error('invalidFile');const format=file.name.toLowerCase().split('.').pop();if(source==='xlsx'?format!=='xlsx':!['mdb','accdb'].includes(format))throw Error('invalidFileType');if(file.size>8e6||zip?.size>8e6||file.size+(zip?.size||0)>10e6){
    sourceStatus=await uploadLargeSource(kind,[file,...(zip?.size?[zip]:[])],(done,total)=>{const n=dialog.querySelector('[data-import-status]');if(n)n.textContent=t('الرفع: ','Upload: ')+Math.floor(done/total*100)+'%';});
    message=t('اكتمل رفع المصدر. المعاينة والاستيراد لم ينفذا بعد.','Source uploaded. Preview and import have not run.');return;
   }
   job=await api('/upload','POST',{companyId:company,format,base64:await encoded(file),...(zip?.size?{attachmentZip:await encoded(zip)}:{})});});});
   dialog.querySelector('[data-import-table]')?.addEventListener('change',ev=>{job.table=ev.target.value;job.mapping={};job.token=null;draw();});dialog.querySelector('[data-import-duplicates]')?.addEventListener('change',ev=>{readMapping();job.duplicates=ev.target.value;job.token=null;draw();});dialog.querySelectorAll('[data-import-map],[data-import-update]').forEach(n=>n.onchange=()=>job.token=null);dialog.querySelector('[data-import-preview]')?.addEventListener('click',()=>run(async()=>{readMapping();job=await api('/'+job.id+'/preview','POST',{table:job.table,mapping:job.mapping,duplicates:job.duplicates,updateFields:job.updateFields});}));dialog.querySelector('[data-import-confirm]')?.addEventListener('click',()=>{if(!job.token){error=t('أعد فحص المطابقة قبل التأكيد','Recheck mapping before confirming');draw();return;}run(async()=>{do{job=await api('/'+job.id+'/run','POST',{confirmed:true,token:job.token});dialog.querySelector('[data-import-status]').textContent=Math.floor(100*job.cursor/job.plan.length)+'%';}while(job.status!=='Completed');message=t('تم تأكيد حفظ السجلات من الخادم 100%','Server confirmed that records were saved 100%')+' · '+job.cursor+'/'+job.plan.length;await after?.();});});dialog.querySelector('[data-import-report]')?.addEventListener('click',()=>run(()=>download('/'+job.id+'/report')));
  }
  function readMapping(){if(!job)return;job.mapping=Object.fromEntries([...dialog.querySelectorAll('[data-import-map]')].map(n=>[n.dataset.importMap,n.value]));job.updateFields=[...dialog.querySelectorAll('[data-import-update]:checked')].map(n=>n.dataset.importUpdate);}
  draw();FloatingRecords.open(dialog);
  sourceApi(kind).then(r=>{if(dialog.isConnected&&!busy&&r.upload){sourceStatus=r.upload;message=r.upload.state==='sealed'?t('الملف المرفوع جاهز للمعاينة','Uploaded file ready for preview'):t('يوجد ملف مصدر محفوظ أو رفع غير مكتمل. اختر نفس الملف للاستكمال.','A source file is staged or incomplete. Select the same file to resume.');draw();}}).catch(()=>{});
  dialog.addEventListener('cancel',ev=>{if(busy)ev.preventDefault();});
 }
 root.DataImportUI={open,bindHistory,bindLifecycle,uploadLargeSource,sourceStatus:kind=>sourceApi(kind),cancelSource:(kind,id)=>sourceApi(kind,'/'+id+'/cancel','POST',{})};
})(globalThis);
