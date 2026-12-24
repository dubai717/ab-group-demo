/* Reusable navigation and field layout; preserves existing screens, IDs and event handlers. */
(function(root){'use strict';let menuExpanded=false;
 const t=(ar,en)=>getLocale()==='ar'?ar:en;
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function eventName(kind){const names={custody_partially_settled:['تسوية جزئية للعهدة','Partial custody settlement'],custody_settled:['تسوية العهدة','Custody settled'],request_created:['إنشاء طلب','Request created'],funding_decision:['قرار التمويل','Funding decision'],funds_disbursed:['صرف التمويل','Funding disbursed'],funds_received:['تأكيد استلام التمويل','Funding receipt confirmed'],registered:['تسجيل المركبة','Vehicle registered'],updated:['تحديث بيانات','Details updated'],created:['إنشاء الملف','Record created'],status:['تغيير الحالة','Status changed'],status_changed:['تغيير الحالة','Status changed'],call:['اتصال بالعميل','Customer call'],note:['ملاحظة محفوظة','Saved note'],key_event:['حركة مفتاح','Key movement']};return names[kind]?t(...names[kind]):t('إجراء محفوظ','Recorded activity');}
 function date(value){const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));if(!match)return String(value??'');const d=new Date(value+'T00:00:00Z');return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value?match[3]+'/'+match[2]+'/'+match[1]:String(value);}
 function dateTime(value){if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(String(value)))return date(value);const d=new Date(value);if(Number.isNaN(d.getTime()))return String(value);const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dubai',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(p=>[p.type,p.value]));return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;}
 // Keep native ISO controls as the single submitted value, including min/max and picker.
 const mountedDates=new WeakMap();
 function mountDate(input){
  if(mountedDates.has(input)){mountedDates.get(input)();return;}
  if(input.hidden||input.closest('template,[data-date-control]'))return;
  const wrap=document.createElement('span'),field=document.createElement('input');
  wrap.dataset.dateControl='';wrap.dir='ltr';
  field.type='text';field.className='input';const timed=input.type==='datetime-local';
  field.placeholder=timed?'DD/MM/YYYY HH:mm':'DD/MM/YYYY';field.maxLength=timed?16:10;
  const show=value=>timed&&value?date(value.slice(0,10))+' '+value.slice(11,16):date(value);
  field.inputMode='numeric';field.autocomplete='off';
  field.setAttribute('aria-label',(input.getAttribute('aria-label')||input.labels?.[0]?.textContent.trim()||input.name||'Date')+' '+field.placeholder);
  const emptyLabel=[...input.parentElement.children].find(n=>n._emptyFieldControl===input);
  input.before(wrap);wrap.append(input,field);
  if(emptyLabel){wrap.classList.add('record-field-empty-host');wrap.append(emptyLabel);}
  input.tabIndex=-1;
  const update=()=>{
   field.disabled=input.disabled;field.readOnly=input.readOnly;field.required=input.required;
   if(document.activeElement!==field||input.value)field.value=show(input.value);
  };
  mountedDates.set(input,update);
  const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
  let typing=false;
  if(setter&&!Object.hasOwn(input,'value'))Object.defineProperty(input,'value',{...setter,set(value){
   setter.set.call(this,value);if(!typing){field.setCustomValidity('');field.value=show(this.value);}
  }});
  input.addEventListener('input',()=>{if(!typing){field.setCustomValidity('');field.value=show(input.value);}});
  input.addEventListener('change',update);
  input.addEventListener('invalid',()=>field.focus());
  input.addEventListener('focus',()=>{if(!input.matches(':active'))field.focus();});
  input.form?.addEventListener('reset',()=>queueMicrotask(()=>{field.setCustomValidity('');update();}));
  field.addEventListener('input',ev=>{
   ev.stopPropagation();
   const raw=western(field.value).trim();
   const digits=raw.replace(/\D/g,'');
   if(digits.length===(timed?12:8)&&/^[0-9/.: -]+$/.test(raw))
    field.value=digits.slice(0,2)+'/'+digits.slice(2,4)+'/'+digits.slice(4,8)+(timed?' '+digits.slice(8,10)+':'+digits.slice(10):'');
   const candidate=field.value.slice(0,10).split('/').reverse().join('-');
   const valid=!!raw&&/^\d{4}-\d{2}-\d{2}$/.test(candidate)&&date(candidate)===field.value.slice(0,10)&&
    (!timed||/^ ([01]\d|2[0-3]):[0-5]\d$/.test(field.value.slice(10)));
   field.setCustomValidity(raw&&!valid?t('أدخل تاريخًا صحيحًا بصيغة DD/MM/YYYY','Enter a valid DD/MM/YYYY date'):'');
   typing=true;input.value=valid?candidate+(timed?'T'+field.value.slice(11):''):'';
   if(valid||!raw)input.dispatchEvent(new Event('input',{bubbles:true}));
   typing=false;
  });
  field.addEventListener('change',ev=>{
   ev.stopPropagation();
   if(field.validity.customError){field.reportValidity();return;}
   input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  new MutationObserver(update).observe(input,{attributes:true,attributeFilter:['disabled','readonly','required','value']});
  update();
 }
 function applyDates(host){
  if(host.nodeType!==1||host.closest('script,style,textarea,code,pre,[contenteditable=true]'))return;
  if(host.matches('input[type=date],input[type=datetime-local]'))mountDate(host);
  host.querySelectorAll('input[type=date],input[type=datetime-local]').forEach(mountDate);
  const walker=document.createTreeWalker(host,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
   const node=walker.currentNode;
   if(node.parentElement.closest('script,style,textarea,pre,code,[contenteditable=true],svg'))continue;
   const label=/^(العلاقات الحكومية|العلاقات العامة|government(al)? relations|public relations)$/i.test(node.data.trim())?t('العلاقات العامة','Public Relations'):node.data;
   const shown=label.replace(/(?<![\w-])\d{4}-\d{2}-\d{2}(?:T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))?(?![\w-])/g,dateTime);
   if(shown!==node.data){if(node.parentElement.tagName==='OPTION'&&!node.parentElement.hasAttribute('value'))node.parentElement.value=node.parentElement.textContent;node.data=shown;}
  }
 }
 function displayDates(){document.querySelectorAll('.main,dialog').forEach(applyDates);}
 if(typeof MutationObserver!=='undefined'&&typeof document!=='undefined'){
  const setup=()=>{applyDates(document.body);new MutationObserver(records=>{
   for(const r of records)for(const n of r.addedNodes)if(n.isConnected)applyDates(n.nodeType===1?n:n.parentElement);
  }).observe(document.body,{subtree:true,childList:true});};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup);else queueMicrotask(setup);
 }
 const group=p=>p==='roles'?'users':p==='departments'?'companies':p;
 const pending=(ar,en)=>({label:t(ar,en),pending:true});
 function toolbar(page){const p=group(page),commands={companies:[{label:t('قائمة الشركات','Companies'),page:'companies'},{label:t('إضافة شركة','Add company'),action:'company-new'},{label:t('الإدارات','Departments'),page:'departments'},pending('المستندات: من ملف الشركة','Documents: company profile'),pending('التقارير المتقدمة','Advanced reports')],users:[{label:t('قائمة المستخدمين والموظفين','Users & employees'),page:'users'},{label:t('إضافة مستخدم','Add user'),action:'user-new'},{label:t('الأدوار والصلاحيات','Roles & permissions'),page:'roles'},pending('الملفات: من ملف المستخدم','Files: user profile'),pending('التقارير المتقدمة','Advanced reports')],bankAccounts:[{label:t('الإدارة المالية والخزينة','Finance & treasury'),page:'financialManagement'},{label:t('الحسابات البنكية','Bank accounts'),tab:'accounts'},{label:t('إضافة حساب','Add account'),action:'bank-new'},...['movements','cheques','custody','reconciliation','expenses','reports','chart','notifications'].map(tab=>({label:FinanceWorkbench.label(tab),tab}))],customers:[{label:t('سجل العملاء','Customer register'),customer:'list'},{label:t('إضافة عميل','Add customer'),customer:'new'},{label:t('المسودات','Drafts'),customer:'drafts'},{label:t('استيراد البيانات','Import data'),customer:'import'}],vehicles:['list','requests','pending','circulars','reports','configuration','import'].map(vehicle=>({label:({list:t('سجل المركبات','Vehicle register'),requests:t('الطلبات والتمويل','Requests & funding'),pending:t('الإجراءات المعلقة','Pending'),circulars:t('التعاميم','Circulars'),reports:t('التقارير','Reports'),configuration:t('الإعدادات','Configuration'),import:t('استيراد البيانات','Import data')})[vehicle],vehicle}))}[p];if(!commands)return '';const allowed=getSidebarItems(getCurrentUser());
 const active=p==='users'?(page==='users'&&UserManagement.isAdding()?'user-new':page):null;
 return `<nav class="workspace-toolbar" aria-label="${t('أوامر القسم','Section commands')}">${commands.filter(c=>c.customer==='import'||c.vehicle==='import'?ABCentral?.actor?.roleId==='owner'&&!ABCentral.viewAs:c.action==='company-new'?CompanyDocuments.canAction('create'):c.action==='user-new'?UserManagement.canCreate():!c.page||allowed.some(a=>a.id===c.page)).map(c=>c.pending?`<span class="workspace-pending">${esc(c.label)} <small>${t('قيد التطوير','In development')}</small></span>`:`<button type="button" class="ghost-btn"${active&&(c.page||c.action)===active?' aria-current="page"':''}${c.action==='user-new'?' data-um="new"':''} data-ws="${c.page?'page':c.vehicle?'vehicle':c.customer?'customer':c.action?'action':'finance'}" data-value="${esc(c.page||c.vehicle||c.customer||c.action||c.tab)}">${esc(c.label)}</button>`).join('')}</nav>`;}
 function placeholder(page){return `<section class="content-panel"><h2>${page==='customers'?t('العملاء','Customers'):t('المركبات','Vehicles')}</h2><p role="status">${t('الوحدة قيد التوثيق. نقاط الربط فقط جاهزة؛ لا توجد معاملات أو إجراءات تجارية مفترضة.','This module is being specified. Integration references only; no unapproved business workflows are simulated.')}</p></section>`;}
 function enhance(){displayDates();document.querySelectorAll('#cu-filters,#ve-filters,#um-filters,[data-register-search],[data-ft-search]').forEach(form=>{form.classList.add('register-search');form.classList.remove('form-grid','ws-grid');});document.querySelectorAll('.form-grid').forEach(grid=>{if(grid.closest('.record-grouped-form'))return;
 // Move existing controls intact; IDs, values, form ownership and attached listeners survive.
 if(!grid.dataset.wsGrouped&&Array.from(grid.children).filter(c=>c.tagName==='LABEL').length>=9){
  grid.dataset.wsGrouped='yes';const groups=new Map(),names={basic:['البيانات الأساسية','Basic information'],contact:['التواصل والموقع','Contact & location'],financial:['البيانات المالية والارتباطات','Financial details & links'],documents:['المستندات والمرفقات','Documents & attachments'],notes:['الملاحظات والوصف','Notes & description']};
  for(const child of Array.from(grid.children)){const hint=Object.hasOwn(names,child.dataset.wsGroup)?child.dataset.wsGroup:null;if(child.tagName!=='LABEL'&&!hint)continue;const control=child.querySelector('input,select,textarea');if(!control&&!hint)continue;const n=control?.name||control?.id||'';const key=hint||(control.type==='file'||/document|attachment|photo|passport|identityFront|identityBack/i.test(n)?'documents':/notes|description|reason/i.test(n)?'notes':/phone|email|address|emirate|areaId|region/i.test(n)?'contact':/bank|iban|account|currency|balance|amount|counterpart|companyId|cheque|purpose|intercompany|salik|traffic/i.test(n)?'financial':'basic');
   if(!groups.has(key)){const fieldset=document.createElement('fieldset'),legend=document.createElement('legend'),inner=document.createElement('div');fieldset.className='ws-fieldgroup';legend.textContent=t(...names[key]);inner.className='form-grid';inner.dataset.wsGrouped='yes';fieldset.append(legend,inner);groups.set(key,{fieldset,inner});}
   groups.get(key).inner.append(child);
  }
  const first=grid.firstChild;for(const value of groups.values())grid.insertBefore(value.fieldset,first);queueMicrotask(()=>{document.querySelectorAll('.ws-fieldgroup > .form-grid:not(.ws-grid)').forEach(n=>n.classList.add('ws-grid'));});
 }
 grid.classList.add('ws-grid');for(const child of [...grid.children,...grid.querySelectorAll(':scope > .ws-fieldgroup > .form-grid > label')]){if(child.classList.contains('ws-section-title'))continue;const input=child.matches('input,select,textarea')?child:child.querySelector('input,select,textarea');if(!input)continue;const name=input.name||input.id||'',type=input.type;
 if(input.tagName==='INPUT'&&/^(notes|description)$/.test(name)){const area=document.createElement('textarea');for(const a of input.attributes)if(a.name!=='type')area.setAttribute(a.name,a.value);area.value=input.value;area.rows=4;input.replaceWith(area);}
 child.classList.remove('ws-short','ws-medium','ws-wide','ws-full');let width=child.dataset.wsGroup?'full':child.querySelector('textarea')?'full':/notes|description|attachment|document|file|base64|photo/i.test(name)||type==='file'?'full':/email|iban|address|englishName|arabicName|fullName|nameAr|nameEn|accountName|beneficiary/i.test(name)?'wide':/date|Date|At$|On$|phone|Phone|code|Code|status|currency|amount|balance|Balance|number|Number/i.test(name)||['date','tel','number'].includes(type)?'short':'medium';child.classList.add('ws-'+width);if(child.dataset.wsGroup)child.classList.remove('ws-required');else if(input.required)child.classList.add('ws-required');
 const current=child.querySelector('input,select,textarea');if(current&&/phone|iban|accountNumber|email/i.test(name))current.dir='ltr';
 }});document.querySelectorAll('.bk-page .company-desc').forEach(n=>{if(n.textContent.includes('memory')&&window.ABCentral?.enabled)n.textContent=t('حفظ مركزي حسب الصلاحيات. الملفات تخضع للحجر والفحص.','Central storage under access controls. Documents remain subject to quarantine and scanning.');});}
 async function leave(){return (!globalThis.PermissionUI?.leave||PermissionUI.leave())&&(!globalThis.VehicleUI?.leave||VehicleUI.leave())&&(!globalThis.CustomerUI?.leave||await CustomerUI.leave())&&(!globalThis.CompanyDocuments?.leave||CompanyDocuments.leave())&&(!globalThis.BankAccounts?.leave||BankAccounts.leave())&&RecordProfile.confirmLeave(document.getElementById('company-form'));}
 function closeMenu(){menuExpanded=false;document.querySelector('.sidebar')?.classList.remove('ws-menu-open');document.querySelector('[data-ws-menu]')?.setAttribute('aria-expanded','false');}
 function bind(){document.querySelector('.sidebar')?.classList.toggle('ws-menu-open',menuExpanded);document.querySelector('[data-ws-menu]')?.setAttribute('aria-expanded',String(menuExpanded));const companyDraft=document.getElementById('company-form');if(companyDraft&&!companyDraft.dataset.original){companyDraft.dataset.trackChanges='true';RecordProfile.capture(companyDraft);}document.querySelectorAll('[data-ws]').forEach(b=>b.onclick=async()=>{const v=b.dataset.value;if(v==='user-new'&&app.state.currentPage==='users'&&UserManagement.isAdding())return;
 if(!await leave())return;
 if(['users','user-new','roles'].includes(v)){
   if(!UserManagement.selectScreen(v))return;
   app.state.currentPage=v==='roles'?'roles':'users';
   AuthFlows.leave();
   render();
   return;
 }
 if(b.dataset.ws==='vehicle'){VehicleUI.select(v).catch(()=>{});return;}if(b.dataset.ws==='customer'){CustomerUI.select(v).catch(()=>{});return;}if(b.dataset.ws==='page'){if(v==='companies'){CompanyDocuments.centralSelect(null);app.state.companyFormOpen=false;}app.state.currentPage=v;AuthFlows.leave();render();return;}if(b.dataset.ws==='finance'){if(v==='accounts')BankAccounts.enterRegister();FinanceWorkbench.select(v);return;}if(v==='company-new'){CompanyDocuments.centralSelect(null);app.state.companyFormOpen=true;app.state.currentPage='companies';render();return;}const selector=v==='bank-new'?'[data-bk="new"]':'[data-action="open-company-form"]';if(v==='bank-new'){FinanceWorkbench.select('accounts',false);render();}document.querySelector(selector)?.click();});document.querySelector('[data-ws-menu]')?.addEventListener('click',e=>{const sidebar=document.querySelector('.sidebar');menuExpanded=!menuExpanded;sidebar.classList.toggle('ws-menu-open',menuExpanded);e.currentTarget.setAttribute('aria-expanded',String(menuExpanded));});enhance();globalThis.AttachmentViewer?.bindInputs();globalThis.FormValidation?.bind(document);}
 // Shared profile contract: view first, explicit edit, save/cancel, guarded dismissal.
 root.RecordProfile={snapshot(form){return JSON.stringify([...form.elements].filter(n=>n.name).map(n=>[n.name,n.type==='file'?[...n.files].map(f=>[f.name,f.size,f.lastModified]):n.type==='checkbox'?n.checked:n.value]));},capture(form){for(const part of form.closest('.record-drawer')?.querySelectorAll('form')||[form])part.dataset.original=this.snapshot(part);},dirty(form){return !!form&&(form.dataset.profileEditing==='true'||form.dataset.trackChanges==='true')&&[...(form.closest('.record-drawer')?.querySelectorAll('form')||[form])].some(part=>part.dataset.original!==this.snapshot(part));},confirmLeave(form){return !this.dirty(form)||confirm(t('توجد تعديلات غير محفوظة. هل تريد تجاهلها؟','There are unsaved changes. Discard them?'));}};
 addEventListener('beforeunload',event=>{if(['company-form','bk-account-form'].some(id=>RecordProfile.dirty(document.getElementById(id)))){event.preventDefault();event.returnValue='';}});
 // Operate on decimal strings so large ledger values never pass through Number.
 const western=value=>String(value??'').replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)%16));
 const grouped=integer=>integer.replace(/\B(?=(\d{3})+(?!\d))/g,',');
 function formatCount(value){
  const raw=western(value);
  const match=/^([+-]?\d+)(?:\.(\d+))?$/.exec(raw);
  if(!match)return raw;
  const fraction=match[2]?.replace(/0+$/,'');
  return grouped(match[1])+(fraction?'.'+fraction:'');
 }
 function formatNumber(value){
  const raw=western(value).replace(/٫/g,'.').replace(/٬/g,',');
  const parts=/^([+-]?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/.exec(raw);
  if(!parts)return raw;
  const [,sign,integer,fraction='']=parts;
  const minor=BigInt(integer.replaceAll(',','')+(fraction+'00').slice(0,2))+(fraction[2]>='5'?1n:0n);
  return (minor?sign:'')+grouped(String(minor/100n))+'.'+String(minor%100n).padStart(2,'0');
 }
 // Only financial measures and quantities. Identifiers, dates and free text stay untouched.
 const measures=/^(?:amount|value|paid|outstanding|discounts|settlements|writeOffs|writtenOff|credited|margin|customerCharge|bankConfirmed|paidCost|recognizedCost|recognizedRevenue|principalRecovered|liability|liabilities|disbursed|repaid|receivable|payable|collectedTotal|shortfall|netPay|grossPay|bankMonthlyFee|expectedFunding|credit|debit|net|total|balance|refill|ceiling|threshold|confirmed|cost|income|revenue|profit|loss|tax|vat|price|fees?|count|quantity|salary|rent|commission|principal|interest|capital|deposit|discount|remaining|received|spent|available|returned|reserved|custody|pledged|limit|used|cash|funding|financed|recovered|installmentTotal|downPayment|expectedMonthly|approximateValue|expectedFunding|firstInstallment|lastInstallment|independentFees|capacityTonnes|bankPrincipal|bankMonthly|registrationShareAmount|capitalReceived|actualSpent|totalObligation|opening|closing|collected|refund|arrears|arrearsTotal|overdue|deductions|allowances|gross|subtotal|totalDue|due|bookOutstanding|balanceAfter|balanceBefore|totalPaid|totalOutstanding)$/i;
 function isMeasure(key){
  return /^(?:amount|invoice-take|take)-[a-f0-9-]+$/i.test(key)||measures.test(key)||/(?:Amount|Balance|Fee|Fees|Cost|Price|Total|Salary|Capital|Limit|Principal|Count|Funding|Tax|Revenue|Spread|Difference|Installment|Outstanding|Deposit|Paid)$/.test(key)||/_(?:amount|balance|fee|fees|cost|price|total|salary|capital|limit|principal|count|tax|paid|outstanding)$/i.test(key);
 }
 const quantityLabel=/(?:^|[\s(/])(?:amounts?|balance|paid|outstanding|debit|credit|cash|income|revenue|profit|cost|price|fees?|total|value|tax|vat|salary|quantity|count|available|reserved|financed|capital|principal|collected|refunded|limit|ceiling|arrears|allowances|deductions|المبلغ|مبلغ|المبالغ|رصيد|الرصيد|إجمالي|الإجمالي|مجموع|المجموع|المستحق|المتبقي|المتاح|المصروف|المحجوز|المدفوع|المحصل|القيمة|قيمة|القسط|الراتب|راتب|الأصل|التكلفة|تكلفة|الربح|الإيراد|الإيرادات|الضريبة|ضريبة|الرسوم|رسوم|الدفعة|مدين|دائن|السقف|الكمية|عدد|العدد|النقد|العمولة|العهدة|التزام|الأقساط|التمويل المطلوب|فرق|رأس المال)(?=$|[\s):/])/i;
 function displayMeasure(value,key,label=''){
  if(value==null)return '';
  const text=western(value);
  if(/(?:Number|Code|Date|Year|Phone|Reference|Notes|Name)$|(?:^|_)(?:id|number|plate|vin|year|phone|code|reference|notes|name|date)$/i.test(key))return text;
  if(/^(?:رقم|رمز|تاريخ|معرّف|مرجع|اسم)\s|\b(?:id|number|code|reference|date|year|phone|iban|name)\b/i.test(label))return text;
  if(/(?:count|quantity|months|days|capacityTonnes|percent|percentage|rate)$/i.test(key)||/^(?:employees|vehicles|customers|invoices|investors|installment|tasks|contracts|banks)$/i.test(key)||/^(?:عدد|العدد|الكمية)\s|\b(count|quantity|percent|percentage)\b|[%٪]/i.test(label))return formatCount(text);
  if(!isMeasure(key)&&!quantityLabel.test(label))return text;
  if(/^(?:[+-]?[0-9.,]+) [A-Z]{3}$/.test(text))return formatNumber(text.slice(0,-4))+text.slice(-4);
  return formatNumber(text);
 }
 // Overlay only while idle. Native input.value, validation, copying and FormData retain full precision.
 function displayControl(input){
  if(input.tagName!=='INPUT'||!['text','number'].includes(input.type)||!isMeasure(input.name))return;
  let layer=input.parentElement;
  if(!layer.classList.contains('numeric-display')){
   if(input===document.activeElement||!input.closest('label')||input.hidden||input.closest('[data-numeric-raw]'))return;
   layer=document.createElement('span');
   layer.className='numeric-display';
   const output=document.createElement('span');
   output.setAttribute('aria-hidden','true');
   input.before(layer);
   layer.append(input,output);
   const refresh=()=>{
    const shown=displayMeasure(input.value,input.name);
    const changed=shown!==input.value;
    layer.classList.toggle('numeric-formatted',changed);
    if(output.textContent!==shown)output.textContent=shown;
   };
   input.addEventListener('input',refresh);
   input.addEventListener('change',refresh);
   input.addEventListener('blur',refresh);
   layer.refreshNumber=refresh;
   input.form?.addEventListener('reset',()=>queueMicrotask(refresh));
  }
  layer.refreshNumber?.();
 }
 // Cells contain pre-escaped HTML so callers can supply buttons and bidirectional text.
 function responsiveTable(labels,rows,className=''){
  const headings=labels.map(label=>'<th scope="col">'+esc(label)+'</th>').join('');
  const body=rows.map(cells=>'<tr>'+cells.map((cell,i)=>'<td data-label="'+esc(labels[i])+'"><div>'+cell+'</div></td>').join('')+'</tr>').join('');
  return '<div class="responsive-records '+esc(className)+'"><table data-no-row-open><thead><tr>'+headings+'</tr></thead><tbody>'+body+'</tbody></table></div>';
 }
 function revealEditor(selector){
  requestAnimationFrame(()=>{
   const target=document.querySelector(selector);
   if(!target||!target.getClientRects().length)return;
   target.tabIndex=-1;
   target.focus({preventScroll:true});
   target.style.scrollMarginBlockStart='6rem';
   target.scrollIntoView({block:'start',behavior:'instant'});
  });
 }
 root.WorkspaceUI={revealEditor,responsiveTable,formatCount,formatNumber,displayMeasure,displayControl,eventName,date,dateTime,displayDates,closeMenu,toolbar,group,placeholder,bind,enhance,esc,leave};
})(globalThis);
/* Delayed, non-blocking network feedback. Existing server guards and readback stay authoritative. */
(function(root){'use strict';let pending=0,node=null,showTimer=null,lastControl=null,lastAt=0,message='',idleTimer=null;const leases=new Map(),t=(a,b)=>getLocale()==='ar'?a:b;
 function text(path,method){return /view-as\/start/.test(path)?t('جارٍ فتح معاينة الموظف…','Opening employee preview…'):/view-as\/stop/.test(path)?t('جارٍ العودة إلى لوحة المالك…','Returning to owner dashboard…'):/decision|approve/.test(path)?t('جارٍ تنفيذ الموافقة…','Processing approval…'):/grants|permissions|revoke/.test(path)?t('جارٍ حفظ الصلاحيات…','Saving permissions…'):/preview|export/.test(path)?t('جارٍ تجهيز المعاينة…','Preparing preview…'):['GET','HEAD'].includes(method)?t('جارٍ تحميل البيانات…','Loading data…'):t('جارٍ الحفظ…','Saving…');}
 function remember(event){const target=event.target,button=event.type==='submit'?target.querySelector('button[type=submit],button:not([type])'):target.closest?.('button');if(button&&leases.get(button)?.pending>0){event.preventDefault();event.stopImmediatePropagation();return;}lastControl=button;lastAt=Date.now();}
 addEventListener('click',remember,true);addEventListener('submit',remember,true);
 function show(){if(!pending)return;if(!node){node=document.createElement('div');node.id='operation-progress';node.className='operation-progress';node.setAttribute('role','status');node.setAttribute('aria-live','polite');node.innerHTML='<span class="operation-spinner" aria-hidden="true"></span><span data-operation-message></span>';document.body.append(node);}node.querySelector('[data-operation-message]').textContent=message;}
 function release(button,lease){if(lease.pending)return;leases.delete(button);button.removeAttribute('aria-busy');if(lease.owns&&!button.form?.dataset.centralBusy&&!button.form?._saving)button.disabled=false;}
 function begin(path,method,options={}){pending++;clearTimeout(idleTimer);const button=options.control!==false&&lastControl&&(Date.now()-lastAt<500||leases.has(lastControl))?lastControl:null;let lease=button?leases.get(button):null;
 if(button){if(!lease){lease={pending:0,owns:!button.disabled,message:text(path,method),timer:null};leases.set(button,lease);}clearTimeout(lease.timer);lease.pending++;button.disabled=true;button.setAttribute('aria-busy','true');}message=lease?.message||text(path,method);if(!showTimer&&!node)showTimer=setTimeout(()=>{showTimer=null;show();},180);if(node)show();let done=false;
 return ()=>{if(done)return;done=true;pending--;if(button){lease.pending--;lease.timer=setTimeout(()=>release(button,lease),160);}if(!pending){clearTimeout(showTimer);showTimer=null;idleTimer=setTimeout(()=>{if(!pending){node?.remove();node=null;}},120);}};
 }
 root.OperationUI={begin,active:()=>pending};
})(globalThis);
/* Shared phone input. Country is explicit; unchanged legacy values are never guessed. */
(function(root){'use strict';const lib=root.libphonenumber||(typeof require==='function'?require('libphonenumber-js/max'):null),t=(a,b)=>getLocale()==='ar'?a:b,flag=c=>String.fromCodePoint(...[...c].map(x=>127397+x.charCodeAt(0)));const countries=lib?.getCountries()||[];
 function normalize(value,country=''){let v=String(value||'').trim().replace(/[٠-٩]/g,x=>String(x.charCodeAt(0)-1632)).replace(/[۰-۹]/g,x=>String(x.charCodeAt(0)-1776));if(!v)return '';if(!/^[+\d ().-]+$/.test(v))throw Error(t('رقم هاتف غير صالح','Invalid phone number'));v=v.replace(/[ ().-]/g,'').replace(/^00/,'+');if(!v.startsWith('+')&&!countries.includes(country))throw Error(t('اختر دولة الرقم المحلي أو أدخله مع + ورمز الدولة','Choose the national number’s country or enter + and its calling code'));const p=lib?.parsePhoneNumberFromString(v,country||undefined);if(!p?.isValid())throw Error(t('تحقق من رمز الدولة وصيغة الرقم وطوله','Check the country code, number format and length'));return p.number;}
 function bind(host=document){for(const input of host.querySelectorAll('input')){if(input.dataset.phoneBound||input.type==='hidden'||input.type==='file'||!(input.type==='tel'||/(?:phone|mobile|whatsapp|telephone)(?:number)?$/i.test(input.name||input.id||'')))continue;input.dataset.phoneBound='1';input.dir='ltr';input.dataset.phoneInitial=input.value;const field=document.createElement('span');field.className='phone-input-field';const country=document.createElement('select');country.className='phone-country-select';country.setAttribute('aria-label',t('دولة رقم الهاتف','Phone country'));country.innerHTML='<option value="">🌐 +</option>'+countries.map(c=>'<option value="'+c+'">'+flag(c)+' +'+lib.getCountryCallingCode(c)+' · '+new Intl.DisplayNames([getLocale()==='ar'?'ar':'en'],{type:'region'}).of(c)+'</option>').join('');const compact=input.value.replace(/\s/g,''),codes=countries.filter(c=>compact.startsWith('+'+lib.getCountryCallingCode(c))),code=codes.sort((a,b)=>lib.getCountryCallingCode(b).length-lib.getCountryCallingCode(a).length)[0];country.value=code&&countries.filter(c=>lib.getCountryCallingCode(c)===lib.getCountryCallingCode(code)).length===1?code:'';country.disabled=input.disabled||input.readOnly;input.before(field);field.append(country,input);if(!input.placeholder)input.placeholder='0501234567';const error=document.createElement('small');error.className='field-error';error.setAttribute('role','alert');field.after(error);const check=()=>{if(input.disabled||input.readOnly||input.value===input.dataset.phoneInitial&&!input.dataset.phoneCountryChanged){input.setCustomValidity('');error.textContent='';return true;}try{input.value=normalize(input.value,country.value);input.setCustomValidity('');error.textContent='';input.removeAttribute('aria-invalid');return true;}catch(e){input.setCustomValidity(e.message);input.setAttribute('aria-invalid','true');error.textContent=e.message;return false;}};input._phoneCheck=check;input.addEventListener('blur',check);input.addEventListener('input',()=>{input.setCustomValidity('');error.textContent='';});country.addEventListener('change',()=>{input.dataset.phoneCountryChanged='1';check();input.dispatchEvent(new Event('input',{bubbles:true}));});}}
 if(typeof document==='undefined'){root.PhoneFields={normalize};return;}
 document.addEventListener('submit',event=>{for(const input of event.target.querySelectorAll('[data-phone-bound]'))if(!input._phoneCheck()){event.preventDefault();event.stopImmediatePropagation();input.reportValidity();return;}},true);
 let pending=false;new MutationObserver(()=>{if(!pending){pending=true;queueMicrotask(()=>{pending=false;bind();});}}).observe(document.documentElement,{childList:true,subtree:true});root.PhoneFields={bind,normalize,links(value,whatsapp=false){try{const number=normalize(value);return '<a dir="ltr" href="tel:'+number+'">'+number+'</a>'+(whatsapp?' <a target="_blank" rel="noopener noreferrer" href="https://wa.me/'+number.slice(1)+'">WhatsApp</a>':'');}catch{return String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}}};bind();
 function nationalities(host=document){for(const input of host.querySelectorAll('input[name=nationality]:not([type=hidden])')){const select=document.createElement('select');for(const attribute of input.attributes)if(!['type','value','placeholder'].includes(attribute.name))select.setAttribute(attribute.name,attribute.value);select.className='input';select.dataset.referenceSearch='1';const current=input.value,names=new Intl.DisplayNames([getLocale()==='ar'?'ar':'en'],{type:'region'});select.add(new Option('—',''));for(const code of countries)select.add(new Option(names.of(code)+' · '+code,code));if(current&&!countries.includes(current))select.add(new Option(current+' · '+t('قيمة محفوظة','Retained value'),current));select.value=current;input.replaceWith(select);}}
 root.CountryFields={bind:nationalities,countries,name:value=>countries.includes(value)?new Intl.DisplayNames([getLocale()==='ar'?'ar':'en'],{type:'region'}).of(value):value};new MutationObserver(()=>nationalities()).observe(document.documentElement,{childList:true,subtree:true});nationalities();
})(globalThis);
/* Search and bulk selection retain the original controls and FormData/security boundary. */
(function(root){'use strict';
 const t=(ar,en)=>getLocale()==='ar'?ar:en,normalize=v=>String(v||'').normalize('NFKC').toLocaleLowerCase().replace(/[\u064b-\u065f\u0670\u0640]/g,'');
 function bind(host=document){
 for(const target of host.querySelectorAll('select[multiple],select[data-reference-search],[data-hr-checklist]')){
  const checklist=target.matches('[data-hr-checklist]');let controls=target._recordChoiceControls;
  if(!controls?.isConnected){controls=document.createElement('div');controls.dataset.choiceControls='1';controls.className='reference-choice-controls';const search=document.createElement('input');search.type='search';search.className='input';const title=target.labels?.[0]?.textContent?.trim()||target.querySelector('legend')?.textContent?.trim()||t('الخيارات','Options');search.placeholder=t('بحث — ','Search — ')+title;search.setAttribute('aria-label',search.placeholder);controls.append(search);const count=document.createElement('small');count.dataset.choiceCount='1';count.setAttribute('role','status');count.setAttribute('aria-live','polite');controls.append(count);
   if(checklist)target.insertBefore(controls,target.querySelector('.form-grid'));else{const label=target.closest('label');if(label){const box=document.createElement('div');box.className='reference-select-field';label.before(box);box.append(controls,label);}else target.before(controls);}target._recordChoiceControls=controls;
   if(target.multiple){const list=document.createElement('div');list.className='reference-checkbox-list';list.setAttribute('role','group');list.setAttribute('aria-label',target.labels?.[0]?.textContent?.trim()||t('الاختيارات','Choices'));(target.closest('label')||target).after(list);target._choiceList=list;target.classList.add('reference-choice-source');target.tabIndex=-1;target.setAttribute('aria-hidden','true');target.addEventListener('invalid',()=>list.querySelector('input:not(:disabled)')?.focus());for(const on of [true,false]){const b=document.createElement('button');b.type='button';b.className='ghost-btn';b.dataset.choiceBulk=on?'all':'none';b.textContent=on?t('تحديد الكل','Select all'):t('إلغاء الكل','Clear all');b.onclick=()=>{if(target.disabled)return;for(const option of target.options)if(!option.disabled&&!option.hidden)option.selected=on;target.dispatchEvent(new Event('change',{bubbles:true}));target.dispatchEvent(new Event('input',{bubbles:true}));update();};controls.append(b);}}
   search.oninput=()=>update();target.addEventListener('change',()=>update());
  }
  const update=()=>{if(!target.isConnected)return;const search=controls.querySelector('input'),query=normalize(search.value);let count=0,total=0;
   if(checklist){for(const label of target.querySelectorAll('.form-grid > label')){label.hidden=!!query&&!normalize(label.textContent).includes(query);const input=label.querySelector('input[type=checkbox]');if(input){total++;if(input.checked)count++;}}}
   else{if(target.multiple){const list=target._choiceList,options=[...target.options].filter(o=>o.value);if(options.length!==list.children.length||options.some((o,i)=>list.children[i]?._sourceOption!==o)){list.replaceChildren();for(const option of options){const label=document.createElement('label'),check=document.createElement('input'),text=document.createElement('span');check.type='checkbox';check.oninput=()=>{if(target.disabled||option.disabled)return;option.selected=check.checked;target.dispatchEvent(new Event('input',{bubbles:true}));target.dispatchEvent(new Event('change',{bubbles:true}));};label._sourceOption=option;label.append(check,text);list.append(label);}}for(const label of list.children){const option=label._sourceOption,input=label.querySelector('input');input.checked=option.selected;input.disabled=target.disabled||option.disabled;const text=label.querySelector('span');if(text.textContent!==option.textContent)text.textContent=option.textContent;label.hidden=!!query&&!normalize(option.textContent).includes(query);}}for(const option of target.options){option.hidden=!!query&&!normalize(option.textContent).includes(query);if(option.value){total++;if(option.selected)count++;}}search.disabled=target.disabled;controls.querySelectorAll('button').forEach(b=>{b.disabled=target.disabled;});}
   const label=(checklist||target.multiple)?count+' / '+total+' '+t('محدد','selected'):total+' '+t('خيار','options'),node=controls.querySelector('[data-choice-count]');if(node.textContent!==label)node.textContent=label;
  };target._refreshChoices=update;update();
 }
 root.RecordLayout?.decorate(host);
 }
 root.RecordChoices={bind};if(typeof document==='undefined')return;let pending=false;const schedule=()=>{if(pending)return;pending=true;queueMicrotask(()=>{pending=false;bind();});};document.addEventListener('input',schedule);document.addEventListener('change',schedule);new MutationObserver(schedule).observe(document.documentElement,{childList:true,subtree:true});bind();
})(globalThis);

/* Shared display fields. Preserve existing controls, links, documents and stored values. */
(function(root){'use strict';
 const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const t=(ar,en)=>getLocale()==='ar'?ar:en,missing=v=>v==null||typeof v==='string'&&['','—','-'].includes(v.trim()),text=v=>missing(v)?t('غير مسجل','Not recorded'):String(v);
 function field(label,value,{wide=false}={}){return '<div class="record-field'+(wide?' record-field-wide':'')+'"><dt class="record-field-label">'+e(label)+'</dt><dd class="record-field-value" dir="auto">'+e(text(value))+'</dd></div>';}
 function values(rows){return '<dl class="record-fields record-data-values">'+rows.map(([label,value,options])=>field(label,value,options)).join('')+'</dl>';}
 function empty(node){if(node.children.length)return;const absent=missing(node.textContent)||node.dataset.recordEmpty==='1';if(absent){const label=t('غير مسجل','Not recorded');if(node.textContent!==label)node.textContent=label;node.dataset.recordEmpty='1';}}
 function emptyControl(control,readOnly){if(control.type==='password')return;const absent=readOnly&&!control.value,state=control._recordEmptyControl;const parent=control.parentElement;let overlay=[...parent.children].find(n=>n._emptyFieldControl===control);if(!absent){if(state){if(state.placeholder!==undefined)control.placeholder=state.placeholder;if(state.option?.isConnected)state.option.textContent=state.optionText;delete control._recordEmptyControl;}control.classList.remove('record-field-empty-date');overlay?.remove();return;}if(!state)control._recordEmptyControl={placeholder:'placeholder'in control?control.placeholder:undefined};const saved=control._recordEmptyControl,label=t('غير مسجل','Not recorded');if('placeholder'in control)control.placeholder=label;if(control.tagName==='SELECT'){const option=[...control.options].find(o=>o.value==='');if(option){if(!saved.option){saved.option=option;saved.optionText=option.textContent;}if(option.textContent!==label)option.textContent=label;}}if(['date','datetime-local','time'].includes(control.type)){control.classList.add('record-field-empty-date');parent.classList.add('record-field-empty-host');if(!overlay){overlay=document.createElement('span');overlay.className='record-field-empty-value';overlay._emptyFieldControl=control;control.after(overlay);}if(overlay.textContent!==label)overlay.textContent=label;}}
 async function copy(value,button){try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(value);else{const input=document.createElement('textarea');input.value=value;input.readOnly=true;input.style.cssText='position:fixed;inset-inline-start:-10000px';document.body.append(input);input.select();const ok=document.execCommand('copy');input.remove();button.focus({preventScroll:true});if(!ok)throw Error('copy');}button.textContent=t('تم النسخ','Copied');}catch{button.textContent=t('تعذر النسخ','Copy unavailable');}setTimeout(()=>{if(button.isConnected)button.textContent=button.dataset.copyLabel||t('نسخ','Copy');},1500);}
 function decorate(host=document){
  for(const dl of host.querySelectorAll('dl')){if(dl.closest('[data-field-layout="ignore"]'))continue;
   // Normalize bare dt/dd siblings by moving the original nodes, preserving links and handlers.
   for(const dt of [...dl.children].filter(n=>n.tagName==='DT')){const dd=dt.nextElementSibling;if(dd?.tagName!=='DD')continue;const wrap=document.createElement('div');wrap.className='record-field';dt.before(wrap);wrap.append(dt,dd);}
   dl.classList.add('record-fields');for(const dd of dl.querySelectorAll(':scope > div > dd')){const wrap=dd.parentElement,label=wrap.querySelector(':scope > dt');if(!label)continue;wrap.classList.add('record-field');label.classList.add('record-field-label');dd.classList.add('record-field-value');if(!dd.hasAttribute('dir'))dd.dir='auto';empty(dd);
    if(!dd.children.length){
     const shown=root.WorkspaceUI.displayMeasure(dd.textContent,'',label.textContent);
     if(dd.textContent!==shown)dd.textContent=shown;
    }}
  }
  for(const body of host.querySelectorAll('.record-data-body')){if(body.classList.contains('record-field-with-docs'))continue;const fields=[...body.children].filter(n=>n.tagName==='DL'),docs=[...body.children].filter(n=>n.matches('.record-related-documents,.staff-document-cards')&&n.children.length);if(!fields.length||!docs.length)continue;const data=document.createElement('div'),files=document.createElement('div');data.className='record-field-data-column';files.className='record-field-document-column';const originals=[...body.childNodes];body.append(data,files);for(const node of originals)(fields.includes(node)?data:files).append(node);body.classList.add('record-field-with-docs');}
  for(const control of host.querySelectorAll('form input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=submit]):not([type=button]),form select,form textarea')){if(control.matches('[data-date-control]>input[type=text]'))continue;if(control.closest('[data-field-layout="ignore"],.register-search,[data-register-search],[data-ft-search]'))continue;control.classList.add('record-field-control');const labels=[...(control.labels||[])];for(const label of labels)label.classList.add('record-field-label');
   root.WorkspaceUI.displayControl(control);const readOnly=control.matches(':disabled')||control.readOnly;emptyControl(control,readOnly);if(control.classList.contains('phone-country-select'))continue;const parent=control.closest('.phone-input-field')?.parentElement||control.parentElement;let button=[...parent.children].find(n=>n.dataset.fieldCopyFor===control.name&&n._fieldControl===control);if(!readOnly||control.type==='password'||control.closest('fieldset[disabled]')){button?.remove();continue;}if(!control.value){button?.remove();continue;}if(button)continue;button=document.createElement('button');button.type='button';button.className='record-field-copy ghost-btn';button.dataset.fieldCopyFor=control.name;button._fieldControl=control;button.textContent=t('نسخ','Copy');button.setAttribute('aria-label',t('نسخ قيمة الحقل','Copy field value')+' — '+(labels[0]?.textContent.trim().split('\n')[0]||control.name));button.onclick=ev=>{ev.preventDefault();ev.stopPropagation();void copy(control.tagName==='SELECT'?[...control.selectedOptions].map(o=>o.textContent).join('، '):control.value,button);};if(control.closest('.phone-input-field'))parent.append(button);else control.after(button);parent.classList.add('record-field-copy-host');
  }

  // A disabled fieldset must stay disabled. Its copy action belongs outside it.
  for(const group of host.querySelectorAll('form fieldset[disabled]')){if(group.parentElement.closest('fieldset[disabled]'))continue;const parent=group.parentElement;let button=[...parent.children].find(n=>n._fieldCopyGroup===group);if(button)continue;button=document.createElement('button');button.type='button';button.className='record-field-copy ghost-btn';button.dataset.fieldCopyGroup='1';button._fieldCopyGroup=group;button.dataset.copyLabel=t('نسخ الحقول المعروضة','Copy displayed fields');button.textContent=button.dataset.copyLabel;button.onclick=ev=>{ev.preventDefault();ev.stopPropagation();const lines=[...group.querySelectorAll('input:not([type=hidden]):not([type=password]):not([type=file]):not([type=checkbox]):not([type=radio]),select,textarea')].filter(n=>!n.classList.contains('phone-country-select')).map(n=>(n.labels?.[0]?.childNodes[0]?.textContent?.trim()||n.name)+': '+(n.tagName==='SELECT'?[...n.selectedOptions].map(o=>o.textContent).join('، '):text(n.value)));void copy(lines.join('\n'),button);};group.after(button);}
  for(const button of host.querySelectorAll('[data-field-copy-group]'))if(!button._fieldCopyGroup?.isConnected||!button._fieldCopyGroup.disabled)button.remove();
 }
 root.RecordFields={field,values,decorate,text,withUnit(value,unit){return missing(value)?null:root.WorkspaceUI.formatNumber(value)+(unit?' '+unit:'');}};if(typeof document==='undefined')return;let pending=false;const schedule=()=>{if(pending)return;pending=true;queueMicrotask(()=>{pending=false;decorate();});};document.addEventListener('input',schedule);document.addEventListener('change',schedule);new MutationObserver(schedule).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','readonly','lang','dir']});decorate();
})(globalThis);

/* Layout-only primitives. Move original nodes; never recreate inputs or document storage. */
(function(root){'use strict';
 const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function section(title,body,key=''){return '<section class="record-data-section" data-record-group="'+e(key)+'"><h3>'+e(title)+'</h3><div class="record-data-body">'+body+'</div></section>';}
 function values(rows){return RecordFields.values(rows);}
 function groupForm(form,groups){if(!form||form.dataset.recordGrouped)return;form.dataset.recordGrouped='1';form.classList.add('record-grouped-form');const anchor=form.querySelector('.form-grid');if(!anchor)return;for(const [key,title,names] of groups){const nodes=[];for(const name of names){const input=form.querySelector('[name="'+name+'"]');if(!input)continue;const node=input.closest('[data-hr-checklist]')||input.closest('.reference-select-field')||input.closest('label');if(node&&!nodes.includes(node))nodes.push(node);}if(!nodes.length)continue;const box=document.createElement('fieldset'),legend=document.createElement('legend'),grid=document.createElement('div');box.className='record-data-section full';box.dataset.recordGroup=key;legend.textContent=title;grid.className='form-grid';box.append(legend,grid);anchor.before(box);for(const node of nodes)grid.append(node);}}
 function decorate(host=document){for(const node of host.querySelectorAll('#cu-editor fieldset,.cu-page fieldset,.ve-form fieldset,.record-form-dialog fieldset,#personnel-workspace fieldset,.company-form fieldset,.bk-page fieldset'))node.classList.add('record-data-section');}
 root.RecordLayout={section,values,groupForm,decorate};
})(globalThis);
/* Shared expiry and document metadata; no storage copies or inferred dates. */
(function(root){'use strict';const e=WorkspaceUI.esc,t=(a,b)=>getLocale()==='ar'?a:b;
 function expiry(value,asOf=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())){const date=String(value||'').slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)return null;const days=Math.round((Date.parse(date)-Date.parse(asOf))/86400000),level=days>90?'normal':days>60?'green':days>30?'yellow':days>0?'orange':'red';return{days,level,label:days<0?t('منتهية الصلاحية','Expired'):days===0?t('تنتهي اليوم','Expires today'):t('متبقي ','Remaining ')+days+t(' يوماً',' days')};}
 function metadata(d){const end=d.expiresOn||d.expires_on,status=expiry(end);return `<dl class="document-card-meta">${[[t('نوع المستند','Document type'),d.kindLabel||d.kind],[t('رقم المستند','Document number'),d.documentNumber||d.number],[t('جهة الإصدار','Issuer'),d.issuer],[t('الإصدار','Issued'),WorkspaceUI.date(String(d.issuedOn||d.issued_on||'').slice(0,10))],[t('الانتهاء','Expiry'),WorkspaceUI.date(String(end||'').slice(0,10))]].filter(([,v])=>v).map(([k,v])=>`<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>${status?`<span class="document-expiry expiry-${status.level}" data-expiry-days="${status.days}">${e(status.label)}</span>`:''}`;}
 root.DocumentCards={expiry,metadata,current(items,history=false){if(history)return items;const byId=new Map(items.map(r=>[r.id,r])),latest=new Map();for(const row of items){let root=row;const seen=new Set();while(root.parentId&&byId.has(root.parentId)&&!seen.has(root.id)){seen.add(root.id);root=byId.get(root.parentId);}const old=latest.get(root.id);if(!old||Number(row.version)>Number(old.version))latest.set(root.id,row);}return [...latest.values()].filter(r=>!r.withdrawn&&!r.archived);}};
 function facility(s,key='facility'){if(!s)return '';if(s.groups)return '<p role="note">'+t('توجد عملات متعددة؛ يعرض كل رصيد مستقلاً، ويحتاج توزيع الأصل إلى مراجعة الشروط المسجلة.','Multiple currencies are shown separately; principal allocation needs review of the recorded terms.')+'</p>'+s.groups.map(g=>facility({...g,companyId:s.companyId},key+':'+g.currency)).join('');const amount=value=>value==null?value:WorkspaceUI.formatNumber(value);const values=[[t('أصل التمويل','Principal'),amount(s.principal)],[t('الأقساط المستحقة حتى اليوم','Installments due to date'),amount(s.installmentsDue)],[t('المحصل المخصص للأقساط','Allocated installment collections'),amount(s.installmentsPaid)],[t('المحصل من أصل التمويل','Principal collected'),amount(s.principalPaid)],[t('المتأخرات الحالية','Current arrears'),amount(s.overdue)],[t('أصل التمويل المتبقي قانونياً','Legal principal remaining'),amount(s.principalRemaining)],[t('الأقساط القادمة المصدرة','Issued future installments'),amount(s.future)],[t('التسويات القانونية المعتمدة — ليست تحصيلاً','Approved legal adjustments — not collections'),amount(s.approvedCredits)],[t('عدد الأقساط المتأخرة','Overdue installments'),String(s.overdueCount)],[t('آخر تحصيل','Last collection'),s.lastCollectionAt?WorkspaceUI.date(s.lastCollectionAt):'—']];return `<section class="record-data-section" data-facility="${e(key)}" data-facility-as-of="${e(s.asOf||'')}"><h3>${t('ملخص التمويل والتحصيل — الرسوم منفصلة','Finance and collection summary — fees separate')}</h3><p>${e([app.state.companies?.find(c=>c.id===s.companyId)?.[getLocale()==='ar'?'arabicName':'englishName'],s.currency].filter(Boolean).join(' — '))} · ${e(({Settled:t('مسوى','Settled'),Active:t('نشط','Active'),NotActivated:t('لم يفعل','Not activated')})[s.state]||'')}</p>${RecordLayout.values(values.map(([k,v])=>[k,v===null||v===undefined?t('غير متاح من الشروط المسجلة','Unavailable from recorded terms'):v]))}${s.principalAllocationReview?`<p role="note">${t('لا يوجد توزيع موثق للأصل والعائد أو تختلف الشروط المسجلة؛ لا يفترض النظام حصة الأصل من التحصيل.','Principal/return allocation is not documented or the recorded terms differ; the principal component of collections is not inferred.')}</p>`:''}<div class="record-action-row">${['All','Due','Overdue','Partial','Paid','SettledByAdjustment','Future'].map(k=>`<button type="button" class="ghost-btn" data-facility-filter="${k}">${({All:t('الكل','All'),Due:t('مستحق','Due'),Overdue:t('متأخر','Overdue'),Partial:t('مدفوع جزئياً','Partial'),SettledByAdjustment:t('مسوّى بتعديل معتمد','Settled by approved adjustment'),Paid:t('مدفوع','Paid'),Future:t('قادم','Future')})[k]}</button>`).join('')}</div><div class="table-wrap"><table><thead><tr>${[...(s.installments.some(i=>i.vehicleFileNumber)?[t('ملف المركبة','Vehicle file')]:[]),t('القسط / الفاتورة','Installment / invoice'),t('الاستحقاق','Due'),t('القيمة','Amount'),t('المدفوع','Paid'),t('المتبقي','Remaining'),t('الحالة','State')].map(k=>'<th>'+k+'</th>').join('')}</tr></thead><tbody>${s.installments.map(i=>`<tr data-installment-state="${e(i.status)}" data-installment-due="${e(i.dueOn)}" data-installment-open="${Number(i.legalOutstanding??i.outstanding)>0?'1':'0'}">${s.installments.some(x=>x.vehicleFileNumber)?'<td>'+e(i.vehicleFileNumber||'—')+'</td>':''}<td>${e(i.invoiceNumber)}${i.installment?' / #'+e(i.installment):''}</td><td>${e(WorkspaceUI.date(i.dueOn))}</td><td>${e(WorkspaceUI.formatNumber(i.amount))}</td><td>${e(WorkspaceUI.formatNumber(i.paid))}</td><td>${e(WorkspaceUI.formatNumber(i.legalOutstanding))}</td><td>${e(({SettledByAdjustment:t('مسوّى بتعديل معتمد','Settled by approved adjustment'),Paid:t('مدفوع','Paid'),Partial:t('مدفوع جزئياً','Partial'),Overdue:t('متأخر','Overdue'),Due:t('مستحق اليوم','Due today'),Future:t('قادم','Future')})[i.status])}</td></tr>`).join('')}</tbody></table></div>${s.allocations?.length?'<h4>'+t('تفاصيل التحصيل الفعلي','Actual collection details')+'</h4>'+CenterForms.table('facility-allocations:'+key,s.allocations.map(a=>({...a,receipt:a.reference||a.receipt_id||a.operation_id,collector:a.collectorName||app.state.users?.find(u=>u.id===(a.collector_id||a.created_by))?.nameEn||a.collector_id||a.created_by})),[['collectedOn',t('تاريخ العملية الفعلي','Actual operation date')],['invoice_number',t('الفاتورة','Invoice')],['amount',t('المبلغ','Amount')],['currency',t('العملة','Currency')],['receipt',t('الإيصال / العملية','Receipt / operation')],['collector',t('مسجل عملية التحصيل','Collection recording actor')]]):''}</section>`;}
 function bind(host=document){for(const b of host.querySelectorAll('[data-facility-filter]'))b.onclick=()=>{const area=b.closest('[data-facility]'),today=area.dataset.facilityAsOf||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date());for(const row of area.querySelectorAll('[data-installment-state]'))row.hidden=b.dataset.facilityFilter==='All'?false:b.dataset.facilityFilter==='Due'?row.dataset.installmentDue>today||row.dataset.installmentOpen!=='1':b.dataset.facilityFilter==='Overdue'?row.dataset.installmentDue>=today||row.dataset.installmentOpen!=='1':row.dataset.installmentState!==b.dataset.facilityFilter;};}
 root.FacilityView={html:facility,bind};
})(globalThis);

const EmployeeGuide = (() => {
 const sections = new Set(['customers', 'vehicles']);

 function link(page, locale) {
  if(globalThis.ABCentral?.enabled)return '<button type="button" class="secondary-btn employee-guide-button" data-current-guide>'+ (locale==='ar'?'دليل هذه الشاشة':'Page guide')+'</button>';
  if (!sections.has(page)) return '';
  const language = locale === 'ar' ? 'ar' : 'en';
  const name = page+'-'+language+'.pdf';
  const label = language === 'ar' ? 'تنزيل دليل الموظف' : 'Download employee guide';
  return '<a class="secondary-btn employee-guide-button" href="/assets/employee-guides/'+name+
   '" download="'+name+'">'+label+' <span dir="ltr">(PDF)</span></a>';
 }

 let dismiss=()=>{};
 function point(entries,index,visible,sameAccess,t){
  dismiss();
  const panel=document.createElement('aside'),frame=document.createElement('div');
  panel.id='guide-step';panel.setAttribute('role','region');
  panel.setAttribute('aria-label',t('دليل الموظف','Employee guide'));
  panel.innerHTML='<strong></strong><p aria-live="polite"></p><div><button type="button" class="secondary-btn"></button><button type="button" class="primary-btn"></button><button type="button" class="ghost-btn"></button></div>';
  frame.id='guide-target';frame.setAttribute('aria-hidden','true');
  const [back,next,end]=panel.querySelectorAll('button');
  back.textContent=t('السابق','Previous');next.textContent=t('التالي','Next');end.textContent=t('إنهاء الدليل','Finish guide');
  let current,animation,queued=0,request=0,waiting=false;
  const identity=ABCentral.actor?.id;
  const locate=entry=>{
   if(!entry.selector)return entry.target;
   for(const control of document.querySelectorAll(entry.selector)){
    const fold=control.closest('details:not([open])');
    if(fold?.classList.contains('ld-form-section'))fold.open=true;
   }
   return [...document.querySelectorAll(entry.selector)].find(el=>visible(el)&&!panel.contains(el)&&!el.closest('#current-guide'));
  };
  function attach(){
   const parent=[...document.querySelectorAll('dialog[open]')].filter(d=>d.id!=='current-guide').at(-1)||document.body;
   if(panel.parentElement!==parent)parent.append(frame,panel);
  }
  function place(){
   queued=0;
   if(identity!==ABCentral.actor?.id){close();return;}
   attach();
   if(!current||!visible(current)){
    if(!entries[index].selector){close();return;}
    if(locate(entries[index])){show(index);return;}
    if(!waiting){
     waiting=true;frame.hidden=true;
     panel.querySelector('p').textContent=entries[index].text+' '+t('أكمل الخطوة السابقة. قد يتطلب الإجراء صلاحية أو حالة مختلفة.','Complete the previous step. Access or record status may restrict this action.');
    }
    return;
   }
   const r=current.getBoundingClientRect(),w=innerWidth,h=innerHeight;
   const left=Math.max(5,Math.min(w-20,r.left-5)),right=Math.min(w-5,Math.max(20,r.right+5));
   const top=Math.max(6,Math.min(h-18,r.top-5)),bottom=Math.max(18,Math.min(h-6,r.bottom+5));
   const below=top<h-bottom;
   Object.assign(frame.style,{left:left+'px',top:top+'px',width:Math.max(10,right-left)+'px',height:Math.max(10,bottom-top)+'px'});
   frame.classList.toggle('below',below);
   panel.style.top=below?'auto':'8px';panel.style.bottom=below?'8px':'auto';
   panel.style.maxHeight=Math.max(85,(below?h-bottom:top)-44)+'px';
  }
  function schedule(){if(!queued)queued=requestAnimationFrame(place);}
  const observer=new MutationObserver(schedule);
  function escape(ev){if(ev.key==='Escape')close();}
  function close(){
   request++;observer.disconnect();cancelAnimationFrame(queued);animation?.cancel();
   document.removeEventListener('keydown',escape);window.removeEventListener('scroll',schedule,true);
   window.removeEventListener('resize',schedule);panel.remove();frame.remove();
   dismiss=()=>{};
  }
  function show(n){
   index=n;animation?.cancel();current=locate(entries[n]);waiting=false;frame.hidden=false;
   attach();
   panel.querySelector('strong').textContent=t('الخطوة ','Step ')+(n+1)+' / '+entries.length;
   panel.querySelector('p').textContent=entries[n].text;
   back.disabled=!n;next.disabled=n===entries.length-1;
   if(!current||!visible(current)){place();return;}
   const name=current.labels?.[0]?.innerText||current.innerText||current.getAttribute('aria-label');
   if(entries[n].selector&&name&&name.length<70)panel.querySelector('p').textContent=name.trim()+' · '+entries[n].text;
   current.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
   current.focus({preventScroll:true});
   animation=current.animate([{outline:'3px solid #0b8774'},{outline:'3px solid transparent'}],450);
   place();
  }
  async function move(delta){
   const stamp=++request;
   try{
    const fresh=await ABCentral.api('bootstrap');
    if(stamp!==request)return;
    if(!sameAccess(fresh)){close();return;}
    let n=index+delta;
    while(entries[n]&&!entries[n].selector&&!visible(entries[n].target))n+=delta;
    if(entries[n])show(n);
   }catch{if(stamp===request)close();}
  }
  back.onclick=()=>move(-1);next.onclick=()=>move(1);end.onclick=close;dismiss=close;
  document.body.append(frame,panel);
  window.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);
  document.addEventListener('keydown',escape);
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','disabled','open','inert','aria-disabled']});
  show(index);
 }
 const steps=[
  ['[data-dashboard=refresh]','حدّث لوحة المتابعة قبل مقارنة الأرقام.','Refresh the dashboard before comparing figures.'],
  ['[data-board-action=overall]','ابدأ بالملخص ثم افتح المؤشر لمراجعة سجلاته.','Start with the overview, then open a metric to inspect its records.'],
  ['[data-dashboard=preferences]','اختر البطاقات التي تحتاجها ثم راجع ترتيبها.','Choose the cards you need and check their order.'],
  ['[data-account-permissions]','طابق حساب الموظف ونطاقه قبل مراجعة الصلاحيات.','Check the employee account and scope before reviewing access.'],
  ['[data-role-edit]','راجع القالب والوظائف المرتبطة به قبل أي تعديل.','Review the template and its assigned jobs before editing.'],
  ['[data-permission-search]','اكتب جزءًا من اسم الصلاحية للعثور عليها في القائمة.','Search for a permission by part of its name.'],
  ['[data-action=open-company-form]','تحقق من عدم تكرار الرخصة. أدخل الاسم الرسمي وبيانات الإصدار.','Check for a duplicate licence. Enter the official name and issue details.'],
  ['[data-contracting=new]','ابحث عن الشركة برقم الرخصة قبل إضافة شركة متعاقدة.','Check the licence number before adding a contracting company.'],
  ['[data-contracting=contract-new]','طابق الشركة والعقد والتواريخ قبل تسجيل الاتفاق.','Check the company, contract and dates before registering the agreement.'],
  ['[data-investor=agreement]','راجع المستثمر والاتفاق ونسب التوزيع قبل المتابعة.','Check the investor, agreement and distribution shares before continuing.'],
  ['[data-marketing=new]','سجّل بيانات الفرصة والمسؤول عن متابعتها.','Enter the opportunity details and assign responsibility for follow-up.'],
  ['[data-marketing=stage]','اختر المرحلة المطابقة لآخر تواصل موثق.','Choose the stage matching the last recorded contact.'],
  ['[data-center-action=original]','افتح الطلب الأصلي وراجع مرفقاته قبل اتخاذ القرار.','Open the original request and review its evidence before deciding.'],
  ['[data-communication=compose]','حدّد المستلمين ثم راجع نص الرسالة قبل الإرسال.','Choose recipients, then review the message before sending.'],
  ['[data-work-filter=companyId]','اختر الشركة لعرض المهام ضمن نطاقها.','Choose the company to see its tasks.'],
  ['[data-work-open]','افتح المهمة الأصلية وتحقق من المطلوب وموعد التسليم.','Open the task and check its requirements and deadline.'],
  ['[data-ld=tab][data-id=work]:not([aria-current])','افتح مستحقات العمل لاختيار العميل والمركبة.','Open Work Amount to select a customer and vehicle.'],
  ['[data-ld-form=work-tax] [name=definitionId]','اختر حساب التزام الضريبة المعتمد وحدّد فقط الشركات المصرح لها بالاستبقاء.','Select the approved tax liability and only the companies authorized for retention.'],
  ['#central-report-center tr[data-register-opener],#central-report-center tr:has([data-report=open])','اضغط صف التقرير المحفوظ لتشغيله بالبيانات الحالية.','Select the saved report row to rerun it with current data.'],
  ['#wa-client','ابحث باسم العميل أو رقمه أو رقم المركبة أو اللوحة، ثم اختره من القائمة.','Find the customer by name, number, vehicle or plate, then select the matching record.'],
  ['#wa-vehicle','طابق رقم المركبة واللوحة. تظهر الشركة المالكة تلقائيًا.','Check the vehicle number and plate. The owner company appears automatically.'],
  ['#wa details:has(> [data-wa=invoice]) > summary','افتح الفاتورة واختر الدافع، ثم أدخل الإجمالي والتاريخ.','Open the invoice, choose the payer and enter the gross amount and date.'],
  ['[data-wa=invoice] [name=tax]','اختر الضريبة المدرجة أو عدم الاستبقاء حسب المعاملة، وراجع الصافي.','Choose included VAT or no retention according to the transaction and check the net.'],
  ['[data-wa=invoice] [name=collectNow]','عند الاستلام فقط، اختر القبض وحدد الوسيلة والمبلغ الفعلي.','Only on receipt, select collection and enter the method and actual amount.'],
  ['#wa details:has(> [data-wa=receipt]) > summary','طابق سند القبض مع المبلغ المستلم فعليًا قبل التأكيد.','Match the receipt to funds actually received before confirming.'],
  ['#wa details:has(> [data-wa=settlement]) > summary','اختر سند المصدر والفواتير، وراجع أن التوزيع ضمن الرصيد المتاح.','Select the source receipt and invoices. Check the total against the available balance.'],
  ['#wa [value=complete]','راجع المتبقي للمستفيد قبل إعداد سند الصرف.','Check the remaining balance for the beneficiary before preparing the payout.'],
  ['[data-report=template]','اختر قالبًا لعرض النتائج ضمن صلاحياتك، ثم راجع الأرقام.','Choose a template to see authorized results, then verify the figures.'],
  ['[data-report=open]','أعد تشغيل التقرير المحفوظ ببيانات اليوم.','Run a saved definition again with current data.'],
  ['[data-report=edit]','عدّل الحقول وشغّل المعاينة ثم احفظ نسخة باسم جديد.','Edit the fields, preview the result, then save a new version.'],
  ['[data-report=save]','سمّ التقرير واحفظ تعريفه لإعادة تشغيله.','Name and save the definition for future runs.'],
  ['[data-report=schedule]','حدّد الشركة والتكرار والموعد والمستلمين المخوّلين.','Set the company, frequency, time and authorized recipients.'],
  ['[data-report=schedules]','راجع مواعيد التقارير الدورية والمستلمين قبل تغيير الجدول.','Check run times and recipients before changing a schedule.'],
  ['[data-center-action=preview]','افتح معاينة المستند وراجع نسخته قبل التنزيل.','Preview the document and check the version before downloading.'],
  ['[data-cu=new]','تحقق من عدم وجود العميل بالبحث أولًا ثم أدخل بياناته.','Search for existing records before entering a new customer.'],
  ['[data-ve=new]','راجع العميل واللوحة والشركة المالكة قبل تسجيل المركبة.','Check the customer, plate and owner company before registration.'],
  ['[data-hr=new]','أضف موظفاً وحدد شركة التوظيف والوحدة، ثم راجع الاسم قبل الحفظ.','Add an employee, select the employer and unit, then check the name before saving.'],
  ['[data-hr=departments]','افتح الوحدات الإدارية وراجع النطاق والحالة قبل اختيار الوحدة.','Open Administrative units and check scope and status before choosing a unit.'],
  ['[data-hr=edit],[data-ve=edit-record],[data-cu=edit],[data-cd=edit],[data-bk=edit]','اختر تعديل، وغيّر الحقول المتاحة ثم احفظ وانتظر التأكيد.','Select Edit, change available fields, save and wait for confirmation.'],
  ['[data-bk=new]','اختر إضافة حساب، وحدد الشركة والبنك وتحقق من رقم الآيبان قبل الحفظ.','Choose Add account, select the company and bank, then check the IBAN before saving.'],
  ['[data-hr=new-task]','اختر مهمة جديدة، وحدد المسؤول والموعد ثم راجع المهمة.','Choose New task, set the assignee and deadline, then review the task.'],
  ['[type=search]','اكتب جزءاً من الاسم أو الرقم في البحث، وامسح البحث للعودة إلى السجل.','Search by part of a name or number. Clear the search to return to the register.'],
  ['[data-ld-form=invoice] [type=submit]','راجع العميل والمبلغ وتاريخ الاستحقاق قبل إصدار الفاتورة.','Verify customer, amount and due date before issuing the invoice.'],
  ['[data-cr=pay],[data-cr-payment] [type=submit]','طابق الفواتير والمبلغ وطريقة الدفع قبل تسجيل القبض.','Match invoices, amount and payment method before recording collection.'],
  ["[data-ws=vehicle][data-value=requests]", "افتح الطلبات والتمويل لمتابعة الطلب ومصدر التمويل قبل التسجيل.", "Open Requests & funding to check the request and funding source before registration."],
  ["[data-report=build]", "حدد مصدر التقرير وطريقة التجميع، ثم راجع نطاق البيانات قبل التصدير.", "Choose the report source and aggregation. Check scope before exporting."],
  ["[data-received-agent-reports]", "راجع التقارير الواردة ومصادرها قبل اتخاذ أي قرار.", "Check received reports and their sources before acting."],
  ["[data-ld=pv-edit]", "عدّل البيانات المسموحة قبل الاعتماد. تغيير الحساب أو الرقم يتطلب تأكيد إيقاف الشيك السابق.", "Edit permitted details before approval. Confirm the old cheque was stopped when replacing its account or number."],
  ["[data-ld=pv-reject]", "أعد السند للتعديل. السبب اختياري ويبقى مبلغ المسترد محجوزاً.", "Return for correction with an optional reason. The refund stays reserved."],
  ["[data-ld=pv-approve]", "افتح معاينة السند وقارن المستفيد والمبلغ بالشيك الموقّع.", "Preview the voucher and compare the beneficiary and amount with the signed cheque."],
  ["[data-pv-company=all]", "اعرض كل الشركات المصرح بها أو حدد شركات السجل منفردة.", "Show all permitted companies or select individual companies in the register."],
  ["[data-ld-form=approval] [type=submit]", "حدّد السندات ثم راجع الإجماليات لكل شركة وحساب وعملة قبل التأكيد.", "Select vouchers and review totals per company, account and currency before confirming."],
  ["[data-ld=approval-confirm]", "أكد المطابقة بعد مراجعة الورق الموقّع. يبقى الصرف البنكي منفصلاً.", "Confirm after checking signed paper cheques. Bank clearing remains separate."],
  ["[data-ld-form=voucher] [type=submit]", "طابق البند والمستفيد والحساب ورقم الشيك. الحفظ يحرر الشيك مع السند.", "Check the item, beneficiary, bank and cheque number. Saving creates both records."],
  ["[data-ld-form=site] [type=submit]", "راجع الشركات المخدومة وتواريخ التكليف والإنابة قبل حفظ الموقع.", "Verify served companies, effective dates and temporary cover before saving the site."],
  ['[data-ld=refund]','راجع سند القبض ورصيد العميل المتاح قبل إعداد سند الصرف.','Check the receipt and available customer balance before preparing a payout.'],
  ['[data-ld=delivery]','سجل مرجع استلام العميل للشيك بعد التسليم.','Record the customer acknowledgment after delivering the cheque.'],
  ['#fp-priority [data-fp=down]','راجع ترتيب البنود قبل حفظ أولويات التوزيع.','Review item order before saving allocation priorities.'],
  ['[data-ld-form=deposit] [type=submit]','طابق سندات القبض مع مرجع الإيداع والمبلغ.','Match the receipts to the deposit reference and amount.'],
  ['[data-ld-form=handover] [type=submit]','راجع المستلم والسندات قبل تسليم العهدة.','Check the recipient and receipts before handing over custody.'],
  ['#hr-form [type=submit],#cu-editor [type=submit],#ve-edit [type=submit],#cd-profile-form [type=submit]','أكمل الحقول المطلوبة ثم احفظ مرة واحدة وانتظر النتيجة.','Complete required fields, save once and wait for confirmation.']
 ];
 // Procedure paths contain selectors and explanations only. Navigation and
 // every form submission remain explicit user actions.
 const procedures=[
 ['التقارير الجاهزة والتصدير','Ready reports and export',
  ['[data-report=template]','اختر تقريرًا. يظل القالب المحدد مميزًا فوق النتائج.','Choose a report. Its template remains highlighted above the results.'],
  ['#report-search','قيّد النتائج بالبحث ومرشحات الأعمدة. أزل البحث لإعادة عرض جميع الصفوف.','Narrow results with search and column filters. Clear search to restore rows.'],
  ['[data-report=excel]','راجع عدد النتائج ثم اختر Excel أو Word أو الطباعة للحفظ بصيغة PDF.','Check the result count and select Excel, Word or print to PDF.']],
 ['تخصيص تقرير وحفظه','Customize and save a report',
  ['[data-report=build]','افتح تقريرًا مخصصًا واختر مصدر البيانات المصرح به.','Start a custom report and choose an authorized source.'],
  ['dialog[open] [name=source]','حدد المصدر وتابع إلى اختيار الحقول.','Select the source and continue to field selection.'],
  ['dialog[open] [name^=field_]','اختر عمودًا واحدًا على الأقل. التجميع اختياري. شغّل المعاينة.','Select at least one column. Grouping is optional. Run the preview.'],
  ['[data-report=save]','احفظ باسم يوضح الغرض. تحفظ التعديلات نسخة مستقلة.','Use a descriptive name. Edits are saved as a separate definition.']],
 ['جدولة تقرير محفوظ','Schedule a saved report',
  ['[data-report=schedule]','افتح الجدولة من التقرير المحفوظ. لا تُفعّلها أثناء التدريب.','Open scheduling for the saved report. Do not activate during training.'],
  ['dialog[open] [name=frequency]','راجع الشركة والدورية والتوقيت الإماراتي والمستلمين المخولين قبل أي حفظ.','Check company, frequency, UAE time and permitted recipients before saving.']],
 ['مستحقات العمل والقبض','Work invoice and collection',
  ['[data-ld=tab][data-id=work]','افتح مستحقات العمل في الفوترة.','Open Work Amount under billing.'],
  ['#wa-search','ابحث برقم الملف أو اللوحة. اختر العميل المطابق.','Search by file or plate and choose the matching customer.'],
  ['#wa-vehicle','طابق اللوحة والشركة المالكة قبل فتح الفاتورة.','Check the plate and owning company before opening the invoice.'],
  ['#wa details:has(> [data-wa=invoice]) > summary','افتح الفاتورة، واختر الدافع. اربط فاتورة قائمة عند وجودها.','Open the invoice and select the payer. Link any existing invoice.'],
  ['[data-wa=invoice] [name=tax]','راجع الإجمالي والصافي. الضريبة الشاملة تخصم من داخل الإجمالي.','Check gross and net. Inclusive tax is part of the gross amount.'],
  ['[name=collectNow]','اتركه فارغًا لإصدار الفاتورة وحدها. لا تؤكد القبض قبل الاستلام.','Leave unchecked for invoice only. Confirm receipt only after handover.']],
 ['التسوية من سند محصّل','Settle a cleared receipt',
  ['#wa details:has(> [data-wa=settlement]) > summary','افتح تسوية سند القبض المحصل. الشيك المعلق غير متاح.','Open settlement on the cleared receipt. Pending cheques are unavailable.'],
  ['.wa-lines','طابق الفواتير والمركبات. صفّر ما تريد استبعاده وراجع المتبقي.','Check invoices and vehicles. Set excluded amounts to zero and review the balance.'],
  ['#wa [value=complete]','إعداد السند يحجز المتبقي ولا ينفذ الصرف. راجع قبل الاعتماد.','Preparing a voucher reserves the remainder. Review before confirming.']],
 ['استكمال شيك العميل','Prepare the customer cheque',
  ['[data-ld=pv-edit]','افتح السند المعلق نفسه لتجنب تكراره.','Open the existing pending voucher to avoid duplication.'],
  ['[data-ld-form=pv-edit] [name=bankAccountId]','يلزم حساب نشط للشركة بعملة السند. راجع سبب غياب الحساب إن ظهر.','An active account in the company and voucher currency is required. Check any warning.'],
  ['[data-ld-form=pv-edit] [name=chequeNumber]','أدخل الرقم الفعلي والتاريخ والاستحقاق والمستند. يُعتمد الشيك ويُسلّم ويُصرف بمراحل منفصلة.','Enter the actual number, dates and evidence. Approval, delivery and payment are separate.']],
 ['مراجعة طلب واتخاذ القرار','Review and decide',
  ['[data-lane=decision]','اعرض ما يحتاج قرارك فقط.','Show requests requiring your decision.'],
  ['[data-center-action=original]','افتح السجل، وطابق العميل والمبلغ والمرفقات قبل اتخاذ القرار.','Open the record and verify customer, amount and attachments before deciding.'],
  ['#ve-funding-decision [name=decision]','اختر القرار المناسب. حدّد سبب الرفض أو الإعادة عند طلبه. الموافقة لا تصرف التمويل.','Select the decision. Explain rejection or return when required. Approval does not release funds.']],
 ['متابعة تنفيذ الطلب','Follow execution',
  ['[data-lane=execution]','افتح الإجراءات التي تجاوزت مرحلة القرار.','Open actions past the decision stage.'],
  ['.approval-table summary','وسّع المراحل للمقارنة بسجل القرار، ثم افتح الإجراء المطلوب.','Expand stages to compare decisions and open the required action.']],
 ['تأكيد استلام التمويل','Confirm funding receipt',
  ['[data-work-receipt],[data-board-receipt]','اختر مهمة استلام التمويل التي تخصك.','Choose your funding receipt task.'],
  ['.funding-task [name=actual]','طابق العميل والمرجع ثم أدخل ما تسلّمته فعلاً. عند الاختلاف راجع المسؤول.','Check customer and reference, then enter the amount received. Report any mismatch.'],
  ['[data-funding-confirm]','التأكيد يغلق المهمة ويثبت العهدة. لا تؤكد بالنيابة عن غيرك.','Confirmation closes the task and acknowledges custody. Never confirm for someone else.']],
 ['مراجعة عهد الموظفين','Review employee custody',
  ['.custody-group summary','افتح مجموعة الموظف والشركة والعملة. المعلق خارج الإجمالي.','Open the employee, company and currency group. Pending amounts are excluded from totals.'],
  ['.custody-group details summary','راجع مرجع التسليم والتسويات والرصيد، ثم افتح الطلب عند الحاجة.','Check the reference, offsets and balance. Open the request for further details.']],
 ['تسليم تمويل المستثمر','Hand over investor funding',
  ['[data-ve-disbursement-route],#ve-investor-deposited-cash [name=receiverId]','اختر مسار الرصيد المودع والمستلم المخوّل.','Choose deposited capital and the authorized recipient.'],
  ['#ve-investor-deposited-cash [name=cashFundId]','قارن المتاح للمستثمر برصيد الصندوق وتحقق من رصيد كل منهما بعد الصرف.','Compare investor availability with cash in the fund and check both projections.'],
  ['#ve-investor-deposited-cash [type=submit]','طابق الإثبات والمستلم قبل الصرف الفعلي. تنشأ مهمة الاستلام تلقائيًا.','Verify evidence and recipient before actual disbursement. A receipt task follows automatically.']],
 ];
 const paths=[
 ['المؤشرات','Indicators','[data-dashboard=refresh]','[data-board-action=overall]','حدّث النطاق ثم افتح المؤشر لمراجعة السجلات التي تكوّنه.','Refresh the scope and open a metric to review its records.'],
 ['إضافة عميل','New customer','[data-ws=customer][data-value=new],[data-cu=new]','#cu-editor [type=submit]','ابحث عن الهوية أولًا. أكمل الحقول الإلزامية وراجع بيانات التواصل قبل الحفظ.','Check the identity first. Complete required fields and verify contact details before saving.'],
 ['بحث وتعديل عميل','Find and edit a customer','#cu-filters [name=q]','[data-cu=edit]','ابحث بالاسم أو الملف، وافتح السجل الصحيح قبل تعديل بياناته.','Search by name or file and open the matching record before editing.'],
 ['استيراد العملاء','Import customers','[data-ws=customer][data-value=import]','[data-import-map],[data-cu=import-run]','طابق أعمدة الملف وراجع التكرار والأخطاء في المعاينة قبل الاستيراد.','Map columns and review duplicates and errors in the preview before importing.'],
 ['مستندات العميل','Customer documents','[data-cu=tab][data-id=documents]','input[type=file]','اختر صاحب الملف ونوع المستند. تحقق من النسخة قبل الرفع.','Check file owner and document type. Verify the version before upload.'],
 ['طلبات المركبات','Vehicle requests','[data-ws=vehicle][data-value=requests]','[data-ve=request]','افتح رقم الطلب الصحيح وطابق العميل ونوع التمويل قبل المتابعة.','Open the matching request and check customer and financing type.'],
 ['تسجيل المركبة','Vehicle registration','[data-ve=assign-registration-task],[data-ve=assign-next-stage]','[data-ve=activate-registration]','راجع مسؤول التسجيل والملكية والتأمين. لا تفعّل التسجيل قبل اكتمال المستندات.','Verify assignee, ownership and insurance before activation.'],
 ['التعاميم','Circulars','[data-ve=tab][data-id=circulars],[data-circular]','[data-ve=circular-result]','افتح التعميم المنطبق وسجّل النتيجة والإثبات للمركبة الصحيحة.','Open the applicable circular and check the outcome and evidence for this vehicle.'],
 ['التجديد','Renewal','[data-communication=expiry]','[data-expiry-action=renewing]','طابق تاريخ الانتهاء ثم تابع التجديد حتى رفع المستند الجديد.','Check expiry and track renewal until the new document is uploaded.'],
 ['الفوترة','Billing','[data-ld=tab][data-id=invoices]','[data-ld-form=invoice] [type=submit]','راجع الشركة والعميل والبند والاستحقاق. لا تُصدر فاتورة ثانية للمصدر نفسه.','Check company, customer, item and due date. Avoid issuing twice for one source.'],
 ['التحصيل','Collection','[data-ld=tab][data-id=collect]','[data-cr=pay],[data-cr-payment] [type=submit]','اختر المديونية والمبلغ الفعلي ووسيلة التحصيل قبل إعداد السند.','Choose the debt, actual amount and payment method before preparing the receipt.'],
 ['التسليم','Handover','[data-ld=tab][data-id=custody]','[data-ld-form=handover] [type=submit]','طابق السندات والعهدة والمستلم. يظل التسليم معلقًا حتى استلامه.','Match receipts, custody and recipient. Handover remains pending until accepted.'],
 ['الصناديق','Cash funds','[data-ld=tab][data-id=funds]','#ld-company','حدد موقع التحصيل والشركة قبل مراجعة رصيد الصندوق.','Check the collection site and company before inspecting balances.'],
 ['الإيداع','Deposit','[data-ld=tab][data-id=deposits]','[data-ld-form=deposit] [type=submit]','طابق مرجع البنك والسندات وإيصال الإيداع قبل التحقق.','Match bank reference, receipts and deposit slip before verification.'],
 ['التحويلات','Transfers','[data-ld=tab][data-id=intercompany]','#ld-company','تحقق من الجهة الدافعة والمستلمة والمبلغ قبل تسجيل التحويل.','Verify paying and receiving entities and the amount before transfer.'],
 ['الرقابة المالية','Financial oversight','[data-ld=tab][data-id=dashboard]','#ld-company','اختر الشركة وراجع الاستثناءات حسب الفترة والعملة.','Select a company and review exceptions by period and currency.'],
 ['ربط البنود','Item mapping','[data-ld=tab][data-id=setup]','.fp-item-register tr[data-register-opener],[data-fp-open]','افتح البند لمراجعة الربط. إعداد الاستبقاء داخل بند مستحقات العمل.','Open the item to review mapping. Retention settings are inside Work Amount.'],
 ['متابعة المهام','Task follow-up','[data-work-filter=companyId]','[data-work-open]','حدد النطاق وراجع المسؤول والاستحقاق ثم افتح الإجراء الأصلي.','Select scope, review assignee and due date, then open the original action.'],
 ['إسناد مهمة','Assign a task','[data-hr=new-task]','#hr-form [type=submit]','حدد الشركة والمكلّف وعنوان المهمة والنتيجة المطلوبة وتاريخ الاستحقاق.','Select company and assignee. Enter the task title, expected result and due date.'],
 ['المراسلات','Messages','[data-communication=compose]','dialog[open] textarea','اختر القناة والمستلم المعتمدين. راجع النص دون إرسال أثناء التدريب.','Choose an approved channel and recipient. Review without sending during training.'],
 ['الإشعارات','Notifications','[data-communication=notice],[data-notice-vehicle],[data-notice-personnel]','[data-communication=read],[data-notice-ledger]','افتح الإشعار وطابق المرجع قبل متابعة المعاملة الأصلية.','Open a notification and check its reference before following the original record.'],
 ['العقود الخارجية','External contracts','[data-contracting=profile],[data-contracting=new]','[data-contracting=contract-new]','راجع الرخصة والشركة ثم أدخل مدة العقد والخدمات.','Check the licence and company, then enter the term and services.'],
 ['فرص التسويق','Opportunities','[data-marketing=new]','[data-marketing=stage]','حدد العميل ومسؤول الفرصة ثم حدّث مرحلة المتابعة بعد التواصل.','Identify customer and opportunity owner, then update the stage after contact.'],
 ['صلاحيات المستخدم','User permissions','[data-account-permissions],[data-ws=action][data-value=user-new]','[data-permission-search]','حدّد الحساب والنطاق وقالب الوظيفة. لا تمنح صلاحية أثناء التدريب.','Check account, scope and job template. Do not grant rights during training.'],
 ['الشركات والرخص','Companies and licences','[data-ws=action][data-value=company-new],[data-action=open-company-form]','#cd-profile-form [type=submit]','طابق الرخصة والاسم القانوني والفرع وتحقق من عدم التكرار.','Verify licence, legal name and branch. Check for duplicates.'],
 ['الحساب البنكي','Bank account','[data-ws=action][data-value=bank-new],[data-bk=new]','#bk-account-form [type=submit]','راجع ملكية الشركة والعملة ورقم الحساب قبل الحفظ.','Check company ownership, currency and account number before saving.'],
 ['اتفاقيات المستثمر','Investor agreements','[data-investor-registry=open],[data-investor=open]','[data-investor-registry=agreement],[data-investor=agreement]','طابق هوية المستثمر ورقم الاتفاقية والنسخة الموقعة.','Match investor identity, agreement number and signed version.'],
 ['تسوية المستثمر','Investor settlement','[data-investor=funding]','[data-investor=settle-financing]','راجع التحصيل البنكي وحصة المستثمر قبل إعداد التسوية.','Check banked collections and the investor share before settlement.'],
 ['ملف الموظف','Employee profile','[data-hr=open],[data-hr=new]','[data-hr=edit],#hr-form [type=submit]','طابق الرقم والشركة ونطاق الوحدة الأساسية والإضافية قبل الحفظ.','Check number, company and primary and additional unit scope before saving.'],
 ['الأرشفة','Archive','[data-archive-search]','[data-center-action=preview]','ابحث بالاسم وتحقق من المالك والنسخة قبل المعاينة أو الأرشفة.','Find by name and verify owner and version before preview or archiving.'],
 ['توجيه الوكلاء','Agent directives','[data-agent-record],[data-received-agent-reports]','[data-directives-content] form,[data-directive]','تحقق من التفويض والميزانية ونطاق التقرير قبل أي تشغيل.','Check delegation, budget and report scope before running an agent.']
 ];
 const extraSteps={
  'New customer':[['#cu-editor [name=fullName]','اكتب الاسم كما في الهوية. استخدم البحث أولاً لتجنب تكرار الملف.','Use the name on the ID. Search first to avoid a duplicate file.']],
  'Find and edit a customer':[['#cu-filters [type=submit]','شغّل البحث وافتح رقم الملف المطابق.','Run the search and open the matching file number.']],
  'Billing':[['[data-ld-form=invoice] [name=amount]','افتح إنشاء فاتورة. أدخل المبلغ بالعملة المحددة بعد مراجعة البند.','Open Create invoice. Check the item and enter the amount in the selected currency.']],
  'Handover':[['[data-ld-form=handover] [name=receiverId]','افتح طلب التسليم. اختر المستلم المكلّف لهذا الصندوق ولا تتجاوز عهدتك.','Open Request handover. Choose the assigned recipient and stay within your custody balance.']],
  'Deposit':[['[data-ld-form=deposit] [name=bankAccountId]','افتح تسجيل الإيداع. اختر حساب الشركة صاحبة الأموال فقط.','Open Record deposit. Use the bank of the company owning the funds.']],
  'Transfers':[['[data-ld-form=intercompany] [name=toCompanyId]','افتح نموذج التحويل. حدد الشركة المستفيدة وطابق حسابها البنكي مع المستند.','Open the transfer form. Select the beneficiary company and verify its bank reference against the document.']],
  'Assign a task':[['#hr-form [name=expectedResult]','صف نتيجة يمكن للمكلّف إثباتها عند الإنجاز.','Describe an outcome the assignee can verify on completion.']],
  'Bank account':[['#bk-account-form [name=companyId]','تحقق من اسم الشركة في مستند البنك قبل ربط الحساب.','Check the company on the bank document before linking the account.']]
 };
 for(const [ar,en,first,last,detail,translation] of paths){
  procedures.push([ar,en,[first,'افتح «'+ar+'» من الأداة المحددة. إذا كان القسم مفتوحًا انتقل للخطوة التالية.','Open '+en.toLowerCase()+'. If already open, continue to the next step.'],...(extraSteps[en]||[]),[last,detail,translation]]);
 }
 procedures.push(
  ['توثيق إنجاز مهمة','Record task completion',
   ['[data-hr=task-complete],[data-hr=task-submit]','قارن العمل المنفذ بالنتيجة المطلوبة قبل الإنهاء أو الإرسال للمراجعة.','Compare the work with the expected outcome before completion or submission.'],
   ['#hr-form [name=note]','اكتب ما تم ومرجع الإثبات وتجنب تكرار الإرسال.','Record the outcome and evidence reference. Avoid duplicate submissions.'],
   ['#hr-form [type=submit]','بعد الحفظ راجع حالة المهمة وسجلها. الإرسال للمراجعة يختلف عن الإغلاق.','After saving, check task status and history. Submission may still require review.']],
  ['مسار التحويل بين شركتين','Intercompany transfer details',
   ['[data-ld-form=intercompany] [name=toCompanyId]','اختر الشركة المستفيدة من التحويل فقط.','Select the beneficiary legal entity.'],
   ['[data-ld-form=intercompany] [name=toBankAccountId]','طابق مرجع حساب المستفيد مع مستند التحويل.','Match the receiving account reference to the transfer document.'],
   ['[data-ld-form=intercompany] [type=submit]','راجع قيمة الشيك والحسابات المتقابلة قبل التقديم. لا تكرر التحويل.','Review cheque value and reciprocal accounts before submission. Do not repeat the transfer.']]
 );

 async function open(button){
  const ar=getLocale()==='ar',t=(a,b)=>ar?a:b;
  if(button.disabled)return;
  dismiss();
  const entries=[];
  button.disabled=true;
  const modal=document.createElement('dialog');
  modal.className='record-form-dialog';
  modal.id='current-guide';
  modal.innerHTML='<h2></h2><ol></ol><button type="button" class="secondary-btn"></button>';
  modal.querySelector('button').textContent=t('إغلاق','Close');
  modal.querySelector('button').onclick=()=>modal.close();
  modal.onclose=()=>modal.remove();
  const list=modal.querySelector('ol');
  const sameAccess=fresh=>JSON.stringify(fresh.actor)===JSON.stringify(ABCentral.actor)&&JSON.stringify(fresh.grants)===JSON.stringify(ABCentral.grants);
  const visible=el=>el.isConnected&&el.getClientRects().length&&!el.matches(':disabled')&&!el.closest('[hidden],[inert],[aria-disabled=true]')&&getComputedStyle(el).visibility==='visible';
  function add(text,target){
   const item=document.createElement('li');
   item.textContent=text;
   if(target){
    const index=entries.push({target,text})-1;
    const demo=document.createElement('button');
    demo.type='button';
    demo.className='ghost-btn';
    demo.innerHTML='<svg aria-hidden="true" width="54" height="38" viewBox="0 0 54 38"><rect x="2" y="2" width="49" height="32" rx="4" fill="none" stroke="currentColor"/><path d="M3 10H50M8 16H21M8 22H17" stroke="currentColor"/><rect x="26" y="14" width="20" height="11" rx="2" fill="#087566"/><path d="M33 18L36 33L39 28L45 28Z" fill="white" stroke="#163047"/></svg>';
    const icon=demo.querySelector('svg');
    if(target.type==='search')icon.innerHTML='<circle cx="21" cy="15" r="12" stroke="currentColor" fill="none" stroke-width="3"/><path d="M30 24L42 35" stroke="currentColor" stroke-width="4"/>';
    if(target.type==='submit')icon.innerHTML='<rect x="4" y="4" width="46" height="30" rx="6" fill="#087566"/><path d="M16 19L24 26L38 12" fill="none" stroke="white" stroke-width="3"/>';
    demo.append(t('أرني مكان الأداة','Show on page'));
    demo.onclick=async()=>{
     demo.disabled=true;
     try{
      const fresh=await ABCentral.api('bootstrap');
      if(!modal.open||!button.isConnected||!sameAccess(fresh)||!visible(target))return;
      modal.close();
      point(entries,index,visible,sameAccess,t);
     }catch{return;}
     finally{modal.close();}

    };
    item.append(document.createElement('br'),demo);
   }
   list.append(item);
  }
  try{
   const fresh=await ABCentral.api('bootstrap');
   if(!button.isConnected)return;
   if(!sameAccess(fresh)){
    add(t('تغيرت الصلاحيات. راجع مدخلاتك ثم حدّث الصفحة.','Access changed. Check your input, then refresh the page.'));
   }else{
    modal.querySelector('h2').textContent=button.textContent+' · '+document.querySelector('.page-heading h1').textContent;
    const modules=document.createElement('details');
    const heading=document.createElement('summary');
    heading.textContent=t('الأقسام المتاحة في القائمة','Available sidebar sections');
    modules.append(heading);
    const moduleNames=[...document.querySelectorAll('.nav-item[data-page]:enabled > span')].map(el=>el.firstChild?.textContent.trim()).filter(Boolean);
    modules.append(document.createTextNode([...new Set(moduleNames)].join(' · ')));
    const menu=document.createElement('section');
    menu.className='guide-procedures';
    for(const [ar,en,...path] of procedures){
     const find=selector=>[...document.querySelectorAll(selector)].some(el=>visible(el)&&!el.closest('#current-guide'));
     if(!find(path[0][0]))continue;
     const topic=document.createElement('button');
     topic.type='button';topic.className='secondary-btn';topic.textContent=t(ar,en);
     topic.onclick=async()=>{
      topic.disabled=true;
      try{
       const latest=await ABCentral.api('bootstrap');
       if(!modal.open||!sameAccess(latest)||!find(path[0][0]))return;
       modal.close();
       const start=[...document.querySelectorAll(path[0][0])].find(visible);
       // Only enter navigation tabs. The employee controls every record and transaction.
       if(start?.matches('[data-ld=tab],[data-ws=vehicle][data-value=requests]')){
        if(!start.hasAttribute('aria-current'))start.click();
       }
       point((start?.matches('[data-ld=tab]')&&path.length>2?path.slice(1):path).map(([selector,arabic,english])=>({selector,text:t(arabic,english)})),0,visible,sameAccess,t);
      }finally{topic.disabled=false;}
     };
     menu.append(topic);
    }
    if(menu.children.length){
     const title=document.createElement('h3');title.textContent=t('اختر إجراءً للتدريب','Choose a procedure');
     list.before(title,menu);
    }
    list.before(modules);
    add(t('اختر القسم من القائمة الجانبية. يشرح الدليل أدوات الشاشة الحالية.','Choose a section from the sidebar. This guide covers the current screen.'));
    for(const [selector,arabic,english] of steps){
     const target=[...document.querySelectorAll(selector)].find(visible);
     if(target&&!entries.some(entry=>entry.target===target))add(t(arabic,english),target);
    }
    if(!entries.length||entries.every(entry=>entry.target.type==='search')){
     const page=document.querySelector('.page-heading h1')?.textContent||'';
     const fallback=[
      ['select','اختر النطاق المطلوب من القائمة لتحديد السجلات.','Choose the relevant scope from the list to narrow the records.'],
      ['summary','افتح القسم لعرض التفاصيل المتاحة.','Expand this section to view available details.'],
      ['form input[required]','أكمل الحقول المطلوبة وراجع القيم قبل الحفظ.','Complete required fields and verify the values before saving.'],
      ['table th button','رتب السجل أو حدّد القيم المطلوبة من رأس العمود.','Sort the register or filter values using the column header.'],
      ['button','راجع اسم الإجراء قبل استخدامه. الدليل لا ينفذ الإجراءات.','Check the action label before continuing. The guide does not perform it.']
     ];
     for(const [selector,ar,en] of fallback){
      const target=[...document.querySelectorAll('main '+selector)].find(el=>visible(el)&&!el.closest('header,.topbar')&&!entries.some(v=>v.target===el));
      if(target)add(page+' · '+t(ar,en),target);
     }
    }
   }
  }catch(err){
   if(err.status===401||!button.isConnected)return;
   add(t('تعذر التحقق من الصلاحيات. حاول مجدداً.','Could not verify access. Try again.'));
  }finally{button.disabled=false;}
  document.body.append(modal);
  modal.showModal();
 }
 return {link,open};
})();
