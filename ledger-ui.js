/* Central financial UI. Drafts are memory-only; saving is acknowledged only by server commit. */
(function (root) {
    'use strict';
    let preferencesLoaded = false, importPanelKind=null, importSourceStatus=null;
    let cap = null, book = null, co = '', tab = 'dashboard', actor = '', epoch = 0, busy = false, notice = '', customers = [], vehicles = [], docs = [], bills = [], report = null, preview = null, selected = '', drafts = {}, context = null, importJob = null, importType = 'invoice';
    const invoiceDrafts = new Map();
    const manual = () => { if (!invoiceDrafts.has(co)) invoiceDrafts.set(co, {}); return invoiceDrafts.get(co); };
    const collectionScreens=new Map();
    const t = (a, b) => getLocale() === 'ar' ? a : b, e = x => WorkspaceUI.esc(x ?? ''), now = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), L = LedgerPolicy;
    const labels = { receivables:['مستحقات العملاء','Customer receivables'], dashboard: ['الرقابة المالية', 'Financial control'], invoices: ['الفواتير', 'Invoices'], collect: ['تنظيم التحصيل', 'Organize collection'], custody: ['العهد والتسليم', 'Custody & handover'], deposits: ['الإيداعات', 'Deposits'], vouchers: ['سندات الصرف المعلقة', 'Pending payment vouchers'], funds: ['الصناديق والنثريات', 'Funds & petty cash'], cards: ['بطاقات الائتمان', 'Credit cards'], journals: ['القيود', 'Journals'], reports: ['القوائم والتقارير', 'Statements & reports'], work: ['مستحقات العمل — Work Amount', 'Work Amount'], intercompany: ['التحويلات بين الشركات', 'Intercompany transfers'], reconciliation: ['المطابقة البنكية والبطاقات', 'Bank/card reconciliation'], setup: ['دليل الحسابات والبنود', 'Accounts & financial items'], import: ['استيراد المستندات المحاسبية', 'Accounting document import'], closing: ['الإغلاق المالي', 'Financial closing'] };
    Object.assign(labels,FinancialPackageUI.names);
    const navigationGroups = [
        { titles: ['الفوترة', 'Billing'], tabs: ['invoices', 'collect', 'work', 'vouchers', 'custody', 'deposits', 'intercompany'] },
        { titles: ['الرقابة', 'Control'], tabs: ['dashboard', 'funds', 'cards', 'reconciliation', 'closing'] },
        { titles: ['التقارير', 'Reports'], tabs: ['reports', 'receivables', 'cost-centres', 'documents'] },
        { titles: ['الإعدادات المحاسبية', 'Accounting settings'], tabs: ['setup', 'journals', 'taxes', 'priorities'] },
    ];

    const words = {oldNumber:['الرقم القديم','Old number'],line:['السطر','Row'], reference:['المرجع الأصلي','Original reference'], reason:['السبب','Reason'],cost_centre_id:['مرجع مركز التكلفة','Cost centre reference'],cost_centre_name_ar:['مركز التكلفة بالعربية','Arabic cost centre'],cost_centre_name_en:['مركز التكلفة بالإنجليزية','English cost centre'],income:['الإيرادات','Income'],expense:['المصروفات','Expenses'],net:['الصافي','Net'],company_id:['الشركة','Company'], id: ['المرجع', 'Reference'], invoiceNumber: ['رقم الفاتورة', 'Invoice number'], receipt_number: ['رقم السند', 'Receipt number'], number: ['الرقم', 'Number'], amount: ['المبلغ', 'Amount'], paid: ['المحصل', 'Paid'], outstanding: ['المستحق', 'Outstanding'], status: ['الحالة', 'Status'], currency: ['العملة', 'Currency'], kind: ['النوع', 'Type'], name: ['الاسم', 'Name'], name_ar: ['الاسم العربي', 'Arabic name'], name_en: ['الاسم الإنجليزي', 'English name'], code: ['الرمز', 'Code'], balance: ['الرصيد', 'Balance'], refill: ['التغذية المطلوبة', 'Refill required'], actual: ['المستلم فعلياً', 'Actually received'], debit: ['مدين', 'Debit'], credit: ['دائن', 'Credit'], net: ['الصافي', 'Net'], company_id: ['الشركة', 'Company'], holder_id: ['الموظف', 'Employee'], dueOn: ['الاستحقاق', 'Due date'], last_four: ['آخر أربعة أرقام', 'Last four'], payment_state: ['حالة التحصيل', 'Collection state'], Active: ['نشط', 'Active'], Pending: ['معلق', 'Pending'], Approved: ['معتمد', 'Approved'], Paid: ['مسدد', 'Paid'], Review: ['للمراجعة', 'Review'], Cleared: ['محصل فعلياً', 'Cleared'], Returned: ['مرتجع', 'Returned'], Partial: ['مسدد جزئياً', 'Partial'], Unpaid: ['غير مسدد', 'Unpaid'], Posted: ['مرحل', 'Posted'], Draft: ['مسودة', 'Draft'], Cancelled: ['ملغى', 'Cancelled'], Corrected: ['مصحح', 'Corrected'] };
    Object.assign(words,{'handover-trace':['تتبّع تسليم العهدة','Custody handover trace'],
        requestCreatedTime:['تاريخ ووقت إنشاء الطلب','Request creation date and time'],
        receiptConfirmedTime:['تاريخ ووقت تأكيد الاستلام','Receipt confirmation date and time'],
        request_id:['رقم الطلب','Request number'],sender_id:['المسلّم','Sender'],receiver_id:['المستلم','Receiver'],
        Accepted:['تم الاستلام','Received'],customerNumber:['رقم ملف العميل','Customer file number'],customerName:['العميل','Customer'],
        vehicleLabel:['رقم المركبة / اللوحة','Vehicle number / plate'],requestNumber:['رقم الطلب','Request number'],
        sender:['المسلّم','Sender'],receiver:['المستلم','Receiver'],company:['الشركة','Company'],
        effective_on:['تاريخ السريان','Effective date'],until_on:['حتى','Until'],
        Scheduled:['مجدول','Scheduled'],Expired:['منتهي','Expired'],Superseded:['مستبدل','Superseded'],
        Ineligible:['المستلم غير مخوّل','Receiver ineligible'],AwaitingReceipt:['بانتظار الاستلام','Awaiting receipt']});
    Object.assign(words,{
        confirmed:['المبلغ المؤكد','Confirmed amount'],Confirmed:['مؤكد','Confirmed'],slipStatus:['مطابقة الإيصال','Slip check'],
        bankStatus:['التحقق البنكي','Bank verification'],slipMatched:['تطابقت بيانات الإيصال','Slip matched'],
        awaitingBank:['بانتظار البنك','Awaiting bank'],statementMatched:['طابق كشف البنك','Statement matched'],
        bankConfirmed:['تأكيد بنكي يدوي','Bank verified manually'],checkSlip:['تحتاج مراجعة','Check slip'],difference:['يوجد اختلاف','Mismatch'],
        chooseSlip:['أرفق إيصالاً واحداً أو اختره من الأرشيف','Attach one slip or select an archived slip']
    });
    Object.assign(words,{active:['نشط','Active'],finance:['قسط تمويل','Finance instalment'],true:['نعم','Yes'],false:['لا','No']});
    const label = k => labels[k] ? t(...labels[k]) : words[k] ? t(...words[k]) : k;
    Object.assign(words, { cash: ['نقد', 'Cash'], cheque: ['شيك', 'Cheque'], transfer: ['تحويل بنكي', 'Bank transfer'], manual: ['يدوي', 'Manual'], automatic: ['تلقائي بالأولوية', 'Automatic by priority'], monthly: ['شهري', 'Monthly'], annual: ['سنوي', 'Annual'], none: ['بدون تكرار', 'No recurrence'], trial: ['ميزان المراجعة', 'Trial balance'], balance: ['الميزانية العمومية', 'Balance sheet'], profit: ['الربح والخسارة', 'Profit and loss'], cashflow: ['حركات نقدية مصنفة', 'Classified cash movements'], ledger: ['الأستاذ العام', 'General ledger'], journal: ['اليومية', 'Journal'], receivables: ['المستحقات وأعمار الديون', 'Receivables and ageing'], custody: ['العهد', 'Custody'], vouchers: ['سندات الصرف', 'Payment vouchers'], cards: ['البطاقات', 'Cards'], kpi: ['وقائع الأداء', 'Performance facts'], vat: ['تقرير ضريبة إداري', 'Tax management report'], asset: ['أصل', 'Asset'], liability: ['التزام', 'Liability'], equity: ['حقوق الملكية', 'Equity'], income: ['إيراد', 'Income'], expense: ['مصروف', 'Expense'] });
    Object.assign(words, { collections: ['التحصيل الفعلي', 'Actual collections'], deposits: ['الإيداعات', 'Deposits'], cheques: ['الشيكات', 'Cheques'], funds: ['الصناديق', 'Funds'], intercompany: ['الحسابات المتقابلة', 'Intercompany'], installments: ['التمويلات والأقساط', 'Financing & installments'], adjustments: ['الخصومات والشطب', 'Credits & write-offs'], 'cost-centres':['مراكز التكلفة','Cost centres'],profitability: ['ربحية البنود', 'Item profitability'] });
    const errors = {
        fundLimitsSchemaPending:['يلزم تحديث مخطط الصناديق لحفظ حدود فارغة. لم تُحفظ التغييرات.','A fund schema update is needed for blank limits. No changes were saved.'],
        fundTargetRequired:['لا يوجد رصيد مستهدف لهذا الصندوق.','This fund has no refill target.'],
        centralFundDedicated:['ألغِ تخصيص الصندوق للمستثمر قبل تعيينه للمجموعة.','Remove the investor assignment before designating a group fund.'],
        cashDraftProofChanged:['تغيّر إثبات الصرف أثناء المراجعة. حدّث السجل وراجع الإثبات مجدداً.','Disbursement evidence changed during review. Refresh and review the proof again.'],cashHandoverConfirmationRequired:['أكد مراجعة الإثبات وخروج النقد فعلياً.','Confirm that evidence was reviewed and cash was handed over.'],documentQuarantined:['انتظر اكتمال فحص إثبات الصرف قبل الترحيل.','Wait for evidence scanning to finish before posting.'],usedAccountNatureImmutable:['طبيعة الحساب ثابتة لأنه مرتبط بإعداد محاسبي أو بحركة مالية. تقدر تعدّل الاسم أو حالة التفعيل.','The account nature is locked because the account is linked to accounting settings or a transaction. You can still edit its name or active status.'],itemAccountingMappingPending:['بانتظار إعداد الربط المحاسبي','Awaiting accounting mapping'],invalidCostCentre:['اختر مركز تكلفة نشطاً تابعاً للشركة.','Choose an active cost centre for this company.'],amountMismatch:['مجموع المبالغ المختارة لا يطابق الإجمالي؛ راجع مبلغ كل سند والمبلغ المطلوب.','Selected receipt amounts do not match the total. Check each amount and the requested total.'],receiptMismatchReviewRequired:['توجد فروق في قراءة الإيصال؛ صحح بيانات الإيداع أو اطلب معالجة رقابية موثقة وفق كشف البنك.','Receipt facts differ. Correct the deposit or request a documented authorized resolution against the bank record.'],duplicateDepositEvidence:['صورة الإيصال مرتبطة بإيداع آخر؛ لم تُنشأ حركة أو عهدة جديدة.','This receipt image belongs to another deposit; no new movement or custody was created.'], ledgerSchemaPending: ['الترحيل المالي 012 لم يُعتمد أو يُطبّق بعد. تبقى الوحدات السابقة متاحة.', 'Financial migration 012 has not been approved/applied. Previous modules remain available.'], accountMappingRequired: ['أكمل ربط الحسابات المحاسبية لهذا البند والشركة والعملة.', 'Complete account mappings for this item, company and currency.'], priorityOverrideRequired: ['يوجد بند أعلى أولوية؛ استخدم التوزيع التلقائي أو تفويض تجاوز الأولوية مع السبب.', 'A higher priority item is due. Use automatic allocation or delegated override with a reason.'], documentQuarantined: ['المستند محجور حتى فحصه فعلياً.', 'Evidence is quarantined until actually scanned.'], periodClosed: ['الفترة المالية مغلقة؛ استخدم فترة مفتوحة.', 'Financial period is closed; use an open period.'], closingChecklistIncomplete: ['توجد التزامات أو مطابقات معلقة؛ راجع قائمة الإغلاق.', 'Outstanding obligations or reconciliations prevent closing.'], denied: ['الإجراء خارج نطاق التفويض.', 'Action is outside delegated scope.'], duplicate: ['المستند أو المرجع موجود؛ لم ينشأ تكرار.', 'Document/reference already exists; no duplicate created.'], insufficientCustody: ['الرصيد المتاح في العهدة غير كافٍ.', 'Available custody is insufficient.'], unresolvedDifference: ['توجد فروقات تحتاج مراجعة فعلية.', 'Unresolved differences require actual review.'] };
    Object.assign(errors,{
        invalid:['راجع قيمة الحقل المحدد.','Check the highlighted field.'],
        invalidItem:['اختر بندًا ماليًا نشطًا.','Select an active financial item.'],
        loginRequired:['انتهت الجلسة. سجّل الدخول للمتابعة.','Your session ended. Sign in to continue.'],
        idempotencyConflict:['سبق استخدام مرجع هذه المحاولة لبيانات مختلفة. افتح سجل الفواتير للتحقق.','This attempt reference already belongs to different data. Check the invoice register.']
    });
    Object.assign(errors,{
        workReceiptRequired:['استخدم سند القبض من شاشة مستحقات العمل','Use the receipt form under Work Amount'],
        workLinkExisting:['توجد فاتورة مطابقة. افتح ربط فاتورة قائمة واخترها.','A matching invoice exists. Open Link existing invoice to select it.'],
        workTaxUnavailable:['الاستبقاء غير معتمد لهذه الشركة. راجع مسؤول الحسابات.','Retention is not approved for this company. Contact accounting.'],
        workMappingUnavailable:['تعذر تحديد بند واحد معتمد لمستحقات العمل لدى هذه الشركة. راجع مسؤول الحسابات.','No unique approved work item for this company. Contact accounting.'],
        contractingCompanyExists:['الشركة مسجلة بالفعل. ابحث بالاسم أو رقم الرخصة.','Company already registered. Search by name or licence.'],
        workReversalRequired:['اعكس التسويات المرتبطة أولاً','Reverse linked settlements first'],
        workAmountLiabilityMappingRequired:['يلزم بند أمانات عمل مرتبط بحساب التزام للعميل','Map a work item to a customer liability'],
        refundLiabilityRequired:['اربط البند بحساب أمانات واحد للعميل دون ضريبة تلقائية.','Use a single customer liability account without automatic tax.'],
        refundUnavailable:['تحقق من تحصيل السند ورصيده وعدم صرفه سابقاً.','Check receipt clearance, balance and prior payouts.'],
        refundDeliveryRequired:['وثّق تسليم الشيك للعميل قبل تأكيد الصرف.','Record delivery before bank settlement.'],
        refundReversalRequired:['يوجد صرف مرتبط. يلزم إلغاؤه أو مراجعة عكس السداد قبل الارتجاع.','Cancel the linked voucher or review reversal of the paid amount first.'],
        allocationPolicyReview:['التخصيص الصريح مع الأولويات يتطلب مراجعة المالك.','An explicit allocation under active priorities requires owner review.'],
        siteConflict:['راجع تعارض وحدة العمل أو تاريخ التكليف. لتعديل موقع اختره وحدد تاريخاً بعد آخر تكليف.','Check the work unit and dates. Select the existing site and use a later date.'],
        siteReceiverDenied:['يلزم مستلم مخوّل بالاستلام والإيداع لكل شركة محددة.','The receiver must be allowed to receive and deposit for all selected companies.'],
        collectionSiteRequired:['اختر موقع القبض الفعلي المخوّل بخدمة الشركة.','Select a collection site serving the company.'],
        independentVerifierRequired:['يجب أن يؤكد الإيداع مراجع آخر.','Another reviewer must confirm the deposit.'],
        custodyRouteRequired:['لا يوجد مسار تسليم سارٍ لهذا المسلّم في الشركة المختارة.','No active handover route for this sender in the selected company.'],
        custodyReceiverIneligible:['المستلم غير نشط أو لا يملك صلاحية الاستلام لهذه الشركة.','The receiver is inactive or lacks receipt permission for this company.'],
        invalidAmount:['أدخل مبلغاً أكبر من صفر، بثلاث منازل عشرية على الأكثر.','Enter an amount greater than zero with up to three decimal places.'],
        insufficientCustody:['مبلغ التسليم يتجاوز العهدة المتاحة.','The handover amount exceeds available custody.'],
        depositPending:['يوجد إيداع بانتظار التحقق لهذه العملة.','A deposit is awaiting verification for this currency.'],
        wholeChequeCustodyRequired:['يجب تسليم عهدة الشيكات كاملة.','Cheque custody must be handed over in full.'],
        handoverPending:['يوجد طلب تسليم بانتظار الاستلام.','A handover is already awaiting receipt.']});
    errors.chooseSlip=words.chooseSlip;
    Object.assign(errors,{
        selectVouchers:['حدد سنداً واحداً على الأقل','Select at least one voucher'],
        signedRequired:['أكد مطابقة الشيكات الورقية الموقعة','Confirm the signed paper cheques match'],
        duplicateCheque:['رقم الشيك مستخدم في هذا الحساب','Cheque number already used for this account'],
        duplicateVoucher:['السند مكرر في الاختيار','Duplicate voucher selection'],
        voucherNotReady:['بيانات الشيك غير مكتملة أو غير صالحة','Missing or ineligible cheque'],
        bankStopRequired:['أكد إيقاف الشيك السابق قبل استبداله','Confirm the old cheque was stopped before replacement'],
        linkedVoucherProtected:['بيانات السند مرتبطة بالمصدر','Voucher details are bound to the source']
    });
    const message = x => errors[x] ? t(...errors[x]) : t('تعذر الحفظ. راجع البيانات والصلاحيات؛ بقيت المدخلات في النموذج.', 'Save failed. Check fields and permissions; input remains in this form.') + ' (' + x + ')';
    const api = async (path, method = 'GET', data, key, options) => {
        const n = epoch, who = ABCentral.actor?.id, r = await ABCentral.api('ledger/' + path, method, data, key, options);
        if (n !== epoch || who !== ABCentral.actor?.id)
            throw Error('staleSession');
        return r;
    };
    const allowed = x => book?.rights.includes('ledger_' + x), opts = (rows, value) => '<option value="">—</option>' + rows.map(r => `<option value="${e(r.id)}" ${String(r.id) === String(value) ? 'selected' : ''}>${e(r.name || r.name_en || r.englishName || r.accountName || r.title || r.fullName || r.fileNumber || r.id)}</option>`).join('');
    const choice = values => values.map(v => ({ id: v, name: v === 'balance' ? t('الميزانية العمومية', 'Balance sheet') : label(v) }));
    function f(name, ar, en, type = 'text', value = '', options = null, required = true) { return { name, title: t(ar, en), type, value, options, required }; }
    function workTaxSetup(){
        if(!book.workTax||ABCentral.actor.roleId!=='owner')return '';
        const policy=book.workTax;
        const accounts=book.finance_accounts.filter(a=>a.active&&a.kind==='liability'&&a.code!=='2110').map(a=>({id:a.id,name:a.code+' · '+t(a.name_ar,a.name_en)}));
        return form('work-tax',t('بدون استبقاء أو ضريبة شاملة 5%','No retention or 5% inclusive tax'),[
            f('definitionId','حساب التزام الضريبة','Tax liability account','select',policy.definitionId||'',accounts)
        ],t('اعتماد الاستبقاء','Approve retention'),'configure',
        '<fieldset class="full"><legend>'+t('الشركات المعتمدة للاستبقاء فقط','Only companies approved for retention')+'</legend>'+
        cap.companies.map(x=>`<label><input type="checkbox" name="companyIds" value="${e(x.id)}" ${policy.companyIds.includes(x.id)?'checked':''}> ${e(workCompany(x.id))}</label>`).join('')+'</fieldset>');
    }
    function field(x, key) {
        if(key==='deposit'&&x.name==='slip')return '<label>'+e(x.title)+
            '<span class="deposit-picker">'+t('اختيار إيصال','Choose slip')+
            '<input type="file" name="slip" accept=".pdf,.png,.jpg,.jpeg"></span></label>';
        const v = (key==='invoice'?manual().values:drafts[key])?.[x.name] ?? x.value, required = x.required ? 'required' : ''; return `<label>${e(x.title)}${x.required ? ' *' : ''}${x.options ? `<select class="input" name="${x.name}" ${required}>${opts(x.options, v)}</select>` : x.type === 'checkbox' ? `<input type="checkbox" name="${x.name}" ${v ? 'checked' : ''} />` : x.type === 'textarea' ? `<textarea class="input" name="${x.name}" ${required}>${e(v)}</textarea>` : `<input class="input" name="${x.name}" type="${x.type}" value="${x.type === 'file' ? '' : e(v)}" ${required} ${x.type === 'file' ? 'accept=".csv,.xlsx,.pdf,.png,.jpg,.jpeg,.webp"' : ''} />`}</label>`; }
    function form(key, title, fields, button = t('حفظ البيانات', 'Save data'), right = null, extra = '') {
        if (right && !allowed(right))
            return '';
        const opened = key==='invoice'&&!manual().saved;
        return `<details class="ld-form-section" ${opened ? 'open' : ''}><summary>${e(title)}</summary><form class="form-grid ld-form" data-ld-form="${key}">${fields.map(x => field(x, key)).join('')}${extra}<div class="full">${key==='route'||key==='handover'?'<p data-custody-form-error role="alert"></p>':key==='invoice'?'<p id="ld-invoice-error" data-invoice-error role="alert" hidden></p>':''}<button class="primary-btn" type="submit">${e(button)}</button></div></form></details>`;
    }
    const actionRights = {
        delivery:['cheques'],refund:['voucher_create'],
        'run-recurring':['invoice_create'], reminders:['configure'], 'cheque-resolve':['cheques','settle'],
        'fund-count':['petty_spend'], 'fund-count-settle':['fund_manage','settle'], 'fund-spend':['petty_spend'],
        'fund-refill':['fund_manage'], 'central-fund-deposit':['fund_manage','journal_create'], 'card-charge':['cards'], 'card-statement':['cards'], 'card-details':['cards'],
        'statement-open':['reconcile'], 'journal-post':['journal_approve'], 'journal-reverse':['journal_approve'],
        'deposit-review':['deposit'], 'export-csv':['export'], 'export-excel':['export']
    };
    const btn = (action, text, id = '') => actionRights[action]?.some(right=>!allowed(right))?'':`<button class="ghost-btn" type="button" data-ld="${action}" data-id="${e(id)}">${e(text)}</button>`;
    const registerScope=()=>`ledger:${tab}:${co}${tab==='reports'?':'+JSON.stringify([drafts.report?.kind||'trial',drafts.report?.from||'',drafts.report?.to||'',drafts.report?.companies||'',drafts.report?.currency||'',drafts.report?.groupBy||'day']):''}`;
    function table(rows,columns,actions){const source=Object.keys(book||{}).find(k=>book[k]===rows&&Array.isArray(book[k]))||(rows===bills?'invoices':null),key=rows===report?.rows?'report':undefined;return FinancialTables.table(registerScope(),[...columns.map(label),...(actions?[t('الإجراء','Action')]:[])],rows.map(r=>[...columns.map(k=>e(typeof r[k]==='boolean'?(k==='active'?r[k]?t('نشط','Active'):t('غير نشط','Inactive'):label(String(r[k]))):k==='refill'&&r[k]===null?'—':k==='holder_id'?book.users.find(u=>u.id===r[k])?.name||r[k]:['status','kind','payment_state','slipStatus','bankStatus'].includes(k)?label(tab==='custody'&&k==='status'&&r[k]==='Pending'?'AwaitingReceipt':r[k]):k==='vehicleLabel'&&!r.vehicle_id?t('بدون مركبة','No vehicle'):r[k])),...(actions?[actions(r)]:[])]),{key,ignoreSearch:!source&&key!=='report',columns:[...columns,...(actions?[null]:[])],rawRows:rows,source,endpoint:'ledger/register-view',companyId:co,canExport:(allowed('report')||(['custody','finance_custody_transfers'].includes(source)&&allowed('custody_view')))&&allowed('export'),canPrint:allowed('report')&&allowed('print'),display:(k,v)=>k==='holder_id'?book.users.find(u=>u.id===v)?.name||v:['status','kind','payment_state','slipStatus','bankStatus'].includes(k)?label(v):v});}
    const amounts = () => [f('amount', 'المبلغ', 'Amount', 'text', ''), f('currency', 'العملة', 'Currency', 'text', 'AED'), f('effectiveOn', 'تاريخ العملية', 'Effective date', 'date', now())];
    const itemFields = (kind='invoice') => [f('itemId', 'البند المالي', 'Financial item', 'select', '', book.finance_items.filter(r=>r.active&&r.mappingReady&&r.details[kind]).map(item=>({
        ...item,name:(item.number?item.number+' — ':'')+(getLocale()==='ar'?item.name_ar:item.name_en)+(item.mappingReady?'':' — '+t('بانتظار إعداد الربط المحاسبي','Awaiting accounting mapping'))
    })))];
    const dateFields = () => [f('issuedOn', 'تاريخ الإصدار', 'Issue date', 'date', now()), f('dueOn', 'تاريخ الاستحقاق', 'Due date', 'date', now())];
    const refFields = () => [f('customerId', 'العميل', 'Customer', 'select', context?.customerId || '', customers), f('vehicleId', 'المركبة (اختياري)', 'Vehicle (optional)', 'select', context?.vehicleId || '', vehicles, false)];
    const proofField = () => f('documentVersionId', 'المستند — محجور حتى الفحص', 'Evidence — quarantined until scanned', 'select', '', docs);
    const accountOptions = () => book.finance_chart.map(r => ({ ...r, name: r.code + ' — ' + r.name_en + ' ' + r.currency }));
    const defs = () => book.finance_accounts.map(r => ({ ...r, name: r.code + ' — ' + r.name_en }));
    const users = () => book.users;
    async function references() {
        const n = epoch, who = ABCentral.actor?.id;
        const results = await Promise.allSettled([ABCentral.api('customers?limit=100'), ABCentral.api('vehicles?companies=' + co + '&limit=100'), ABCentral.api('documents?companyId=' + co)]);
        if (n !== epoch || who !== ABCentral.actor?.id)
            return;
        customers = results[0].status === 'fulfilled' ? results[0].value.rows || [] : [];
        vehicles = results[1].status === 'fulfilled' ? (results[1].value.rows || []).map(r => ({ ...r, name: '#' + r.fileNumber + ' ' + (r.plate || '') })) : [];
        docs = results[2].status === 'fulfilled' ? results[2].value.map(r => ({ id: r.versionId, name: r.title + ' v' + r.version + ' — ' + r.scanStatus })) : [];
    }
    async function load(preserveTab=false) {
        if (busy)
            return;
        busy = true;
        const host=document.querySelector('.ld-section');if(host){host.inert=true;host.setAttribute('aria-busy','true');}
        book=null;
        const n = epoch;
        try {
            cap = await api('capabilities');
            if (cap.available && !preferencesLoaded) {
                const p = await api('preferences');
                preferencesLoaded = true;
                if (!context && preserveTab!==true && cap.companies.some(c => c.id === p.companyId)) {
                    co = p.companyId;
                    if (labels[p.tab])
                        tab = p.tab==='import'?'invoices':['compliance','entitlements'].includes(p.tab)?'setup':p.tab;
                }
            }
            if (!co || !cap.companies.some(c => c.id === co))
                co = cap.companies[0]?.id || '';
            if (cap.available && co) {
                const nextBook=await api('workbench?companyId='+co);
                const fullView=nextBook.rights.includes('ledger_view');
                if(fullView)nextBook.package=await api('package/state?companyId='+co);
                if(tab==='work'&&!nextBook.workAllowed)tab='invoices';
                if(!canOpen(tab,right=>nextBook.rights.includes('ledger_'+right))){
                    tab=navigationGroups.flatMap(group=>group.tabs).find(key=>canOpen(key,right=>nextBook.rights.includes('ledger_'+right)));
                    report=null;
                }
                if(tab==='vouchers'||tab==='work'&&canOpen('vouchers',right=>nextBook.rights.includes('ledger_'+right)))nextBook.pv=await api('vouchers/register');
                if(tab==='funds'&&ABCentral.actor.roleId==='owner')nextBook.groupCashFunds=await api('funds/group-defaults');
                if(fullView)await references();
                if(tab==='work'){
                    const parties=await ABCentral.api('contracting-companies');
                    const data=workCustomer?await api('work-amount?'+new URLSearchParams({companyId:co,customerId:workCustomer})):null;
                    if(n!==epoch)return;
                    workParties=parties.rows.filter(x=>x.companyId===co);
                    workData=data;
                    if(!data?.vehicles.some(v=>v.id===workVehicle&&v.companyId===co))workVehicle='';
                }
                if (fullView&&(context || tab === 'invoices'))
                    bills = (await api('invoices?' + new URLSearchParams({ companyId: co, ...(context?.customerId ? { customerId: context.customerId } : {}), ...(context?.vehicleId ? { vehicleId: context.vehicleId } : {}) }))).rows;
                if (tab === 'collect')
                    bills = context ? bills.filter(r => r.customer_id === context.customerId && r.vehicle_id === (context.vehicleId || null) && (!context.targetInvoiceId || r.id===context.targetInvoiceId)) : [];
                book=nextBook;
                if(['collect','deposits'].includes(tab)&&registerState(tab).data)void loadCollectionRegister(tab,registerState(tab));
            }
        }
        catch (err) {
            if (n === epoch)
                notice = collectionError(err);
        }
        finally {
            if (n === epoch) {
                busy = false;
                if (app.state.currentPage === 'financialManagement')
                    render();
            }
        }
    }
    function reset() { importPanelKind=null;importSourceStatus=null;workVehicle='';workCustomer='';workData=null;workParties=[]; pvCompanies=null; handoverAttempts.clear(); collectionScreens.clear(); invoiceDrafts.clear(); ReceivablesUI.reset();FinancialPackageUI.reset();epoch++; preferencesLoaded = false; cap = book = null; co = ''; actor = ''; busy = false; customers = []; vehicles = []; docs = []; bills = []; report = preview = importJob = context = null; importType='invoice'; drafts = {}; notice = ''; tab = 'dashboard'; }
    const packageContext=()=>({workTaxSetup,co,book,api,refresh,customers,vehicles,docs,scope:registerScope(),company:cap?.companies?.find(r=>r.id===co)});
    function depositValues(heads,rows){
        return rows.map(row=>'<dl class="deposit-values">'+row.map((value,i)=>
            '<div><dt>'+e(heads[i])+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>').join('');
    }
    function depositSummary(){
        const data=book.depositControl;
        if(!data)return '';
        const pending=book.finance_deposits.filter(r=>r.status==='Review'&&(r.slipStatus!=='slipMatched'||r.bankStatus==='difference'));
        return '<section class="record-section" data-deposit-summary><h3>'+t('عهدتي النقدية','My cash custody')+'</h3>'+
            (data.totals.length?depositValues([t('العملة','Currency'),t('المستلم','Received'),t('المودع المؤكد','Confirmed deposits'),
                t('بانتظار البنك','Awaiting bank'),t('المتبقي في العهدة','Still in custody'),t('المتأخر','Overdue'),t('المتاح للإيداع','Available to deposit')],
                data.totals.map(r=>[e(r.currency),...[r.received,r.deposited,r.reserved,r.remaining,r.overdue,r.available].map(x=>e(WorkspaceUI.formatNumber(x)))])):
                '<p>'+t('لا توجد عهدة نقدية.','No cash in custody.')+'</p>')+
            (data.late.length?'<h4>'+t('مبالغ تجاوزت المهلة','Overdue amounts')+'</h4>'+depositValues([t('السند','Receipt'),t('آخر يوم للإيداع','Due by'),t('المتبقي','Remaining')],
                data.late.map(r=>[e(r.number),e(r.dueOn),e(r.amount+' '+r.currency)])):'')+
            (pending.length?'<h4>'+t('إيصالات تتطلب مراجعة','Slips requiring review')+'</h4>'+depositValues([label('reference'),label('slipStatus'),label('bankStatus')],
                pending.map(r=>[e(r.reference),e(label(r.slipStatus)),e(label(r.bankStatus))])):'')+'</section>';
    }
    const slipUploads=new WeakMap();
    async function attachSlip(file,bankAccountId,date){
        if(!file?.size||file.size>10*1024*1024||!['application/pdf','image/png','image/jpeg'].includes(file.type))throw Error('invalidFile');
        if(!bankAccountId||!date)throw Error('invalidReference');
        const saved=slipUploads.get(file);
        if(saved&&saved.bank===bankAccountId&&saved.date===date)return saved.id;
        let binary='';
        for(const b of new Uint8Array(await file.arrayBuffer()))binary+=String.fromCharCode(b);
        const result=await ABCentral.api('documents','POST',{bankAccountId,date,depositSlip:true,category:'other',
            title:'Deposit slip',name:file.name,mime:file.type,base64:btoa(binary)},crypto.randomUUID());
        slipUploads.set(file,{bank:bankAccountId,date,id:result.versionId});
        return result.versionId;
    }
    function depositForm(){
        const mapped=book.config.depositBankAccountId;
        const banks=(book.depositControl?.accounts||book.banks).filter(b=>b.status==='Active'&&(!mapped||b.id===mapped));
        const bank=banks.length===1?banks[0]:null;
        const available=book.depositControl?.totals.filter(r=>L.units(r.available)>0n)||[];
        const currency=bank?.currency||(available.length===1?available[0].currency:book.config.currency);
        return form('deposit',t('تسجيل إيداع جزئي أو كامل','Record a partial or full deposit'),[
            f('bankAccountId','حساب الإيداع','Deposit account','select',bank?.id||'',banks),
            f('amount','المبلغ','Amount','text',available.find(r=>r.currency===currency)?.available||''),
            f('effectiveOn','تاريخ الإيداع','Deposit date','date',now()),
            f('slip','إيصال الإيداع (صورة أو PDF)','Deposit slip (image or PDF)','file','',null,false),
            ...(docs.length?[f('documentVersionId','أو اختر إيصالاً محفوظاً','Or choose an archived slip','select','',docs,false)]:[]),
            f('reference','مرجع الإيداع','Deposit reference')
        ],t('تسجيل الإيداع','Record deposit'),'deposit',
           '<div class="full">'+btn('deposit-review',t('مطابقة الإيصال','Check slip'))+
           '<p data-deposit-review role="status"></p><small>'+t('تبقى العهدة مفتوحة حتى التحقق البنكي.','Custody stays open until bank verification.')+'</small></div>');
    }
    async function depositData(form){
        const d=serialize(form),bank=(book.depositControl?.accounts||book.banks).find(b=>b.id===d.bankAccountId);
        if(!bank)throw Error('inactiveBank');
        const file=form.elements.slip.files[0];
        if(!!file===!!d.documentVersionId)throw Error('chooseSlip');
        const companyId=co;
        const documentVersionId=file?await attachSlip(file,bank.id,d.effectiveOn):d.documentVersionId;
        if(co!==companyId||!form.isConnected)throw Error('staleSession');
        return {companyId,bankAccountId:bank.id,currency:bank.currency,documentVersionId,amount:d.amount,effectiveOn:d.effectiveOn,reference:d.reference};
    }
    let workVehicle='',workCustomer='',workData=null,workParties=[];
    const waMoney=x=>WorkspaceUI.formatNumber(x)+' AED';
    const waName=x=>({admin:t('رسوم إدارية','Administrative fees'),insurance:t('تأمين','Insurance'),gps:t('تتبع المركبة','Vehicle tracking'),fine:t('مخالفة','Fine'),circular:t('تعميم','Circular')})[x.nameAr]||t(x.nameAr,x.nameEn)||x.nameAr||x.nameEn;
    function workDues(){
        if(!canOpen('work'))return '';
        const rows=(book.refunds||[]).filter(x=>x.work&&x.state==='Cleared'&&x.status!=='Paid'&&L.units(x.amount)>0n);
        return rows.length?'<h3>'+t('مستحقات العمل غير المصروفة','Unpaid work proceeds')+'</h3>'+
            rows.map(x=>btn('work-customer',x.customer+' · RV '+x.number+' · '+waMoney(x.amount),x.customerId)).join(''):'';
    }
    const workUploads=new WeakMap();
    async function uploadWorkProof(file,companyId,date){
        if(file.size>10485760||!['application/pdf','image/jpeg','image/png'].includes(file.type))throw Error('invalidFile');
        const old=workUploads.get(file);
        if(old?.companyId===companyId&&old.date===date)return old.versionId;
        let binary='';
        for(const byte of new Uint8Array(await file.arrayBuffer()))binary+=String.fromCharCode(byte);
        const {versionId}=await ABCentral.api('documents','POST',{companyId,date,category:'other',title:file.name.slice(0,200),
            name:file.name,mime:file.type,base64:btoa(binary)},crypto.randomUUID());
        workUploads.set(file,{companyId,date,versionId});
        return versionId;
    }
    const workClient=()=>({id:workCustomer,name:workData.customerNumber+' — '+workData.customerName});
    const workCompany=id=>{
        const row=cap.companies.find(c=>c.id===id);
        return row?[t(row.arabicName,row.englishName)||row.englishName||row.arabicName,row.tradeLicenseNumber].filter(Boolean).join(' · '):'';
    };
    const vehicleName=row=>'#'+row.fileNumber+' · '+(row.plate||t('بلا لوحة','No plate'));
    function payerOptions(q=''){
        return workParties.filter(x=>x.status==='Active'&&[x.nameAr,x.nameEn,x.licenseNumber].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
            .map(x=>({id:x.id,name:waName(x)+' · '+x.licenseNumber}));
    }
    function workBody(){
        const rows=customers.filter(x=>x.status==='Active').map(customerOption);
        if(workData&&!rows.some(r=>r.id===workCustomer))rows.push(workClient());
        const cars=(workData?.vehicles||[]).map(v=>({id:v.id,name:vehicleName(v)+' — '+workCompany(v.companyId)}));
        const carLabel=id=>id?cars.find(v=>v.id===id)?.name||t('مركبة غير متاحة','Unavailable vehicle'):t('دون مركبة','No vehicle');
        const start=`<section id="wa"><h3>${label('work')}</h3><div class="wa-grid">
            <label>${t('اسم العميل أو رقمه أو المركبة أو اللوحة','Customer, file, vehicle or plate')}<input type="search" class="input" id="wa-search"></label>
            <label>${t('العميل','Customer')}<select class="input" id="wa-client">${opts(rows,workCustomer)}</select></label>
            ${workData?cars.length?`<label>${t('رقم المركبة واللوحة','Vehicle number and plate')}<select class="input" id="wa-vehicle">${opts(cars,workVehicle)}</select></label>`:t('لا توجد مركبات متاحة لهذا العميل','No accessible vehicles for this customer'):''}
            ${workVehicle?'<strong>'+t('الشركة المالكة','Owning company')+' · '+e(workCompany(co))+'</strong>':''}</div><p role="alert"></p>`;
        if(!workData)return start+'</section>';
        if(!workVehicle&&cars.length&&!workData.cases.length)return start+'</section>';
        const {cases,receipts,bills,settlements,transfers}=workData;
        const amount=t('المبلغ بالدرهم','Amount (AED)'),ref=t('المرجع','Reference'),date=t('التاريخ','Date');
        const input=(name,title,type='text',value='',extra='required')=>`<label>${title}<input class="input" name="${name}" type="${type}" value="${e(value)}" ${extra}></label>`;
        const money=(name='amount',max)=>input(name,amount,'number','','min="0.01" step="0.01" '+(max?'max="'+e(max)+'"':'required'));
        const select=(name,title,list,extra='required')=>`<label>${title}<select class="input" name="${name}" ${extra}>${opts(list)}</select></label>`;
        const form=(action,title,fields,confirm,id='')=>`<details><summary>${title}</summary><form class="wa-grid" data-wa="${action}" data-id="${e(id)}">${fields}
            ${confirm?'<label class="full"><input type="checkbox" required name="confirm"> '+confirm+'</label>':''}
            ${action!=='settlement'||allowed('settle')&&allowed('collect')&&targets.length?'<button type="submit" class="primary-btn">'+(action==='settlement'?t('تسوية فقط','Settle only'):title)+'</button>':''}<p role="alert"></p></form></details>`;
        const linkable=bills.filter(b=>b.vehicleId===workVehicle&&b.status==='Unpaid'&&b.itemId===workData.workItemId&&!cases.some(w=>w.invoiceId===b.id));
        const more=(title,html)=>'<details class="full"><summary>'+title+'</summary><div class="wa-grid">'+html+'</div></details>';
        const add=workData.canCreatePayer?'<button type="button" class="ghost-btn" data-add-payer>'+t('إضافة شركة دافعة','Add payer')+'</button>':'';
        const banks=book.banks.filter(b=>b.status==='Active');
        const payment=vehicleId=>select('method',t('وسيلة التحصيل','Payment method'),choice(['cash','transfer','cheque']))+
            input('receivedOn',t('تاريخ القبض','Receipt date'),'date',now())+
            input('received',t('المحصّل فعليًا','Received'),'number','','min="0.01" step="0.01" required')+
            '<div data-method-slot></div>'+
            '<template data-transfer>'+select('operationId',t('تحويل بنكي معتمد','Approved bank receipt'),transfers.filter(r=>(r.vehicle_id||null)===(vehicleId||null)).map(r=>({id:r.id,name:[banks.find(b=>b.id===r.bank_account_id)?.accountName,r.reference,r.effective_on,waMoney(r.amount)].join(' · ')})))+'</template>'+
            '<template data-cheque>'+input('reference',t('رقم الشيك','Cheque number'))+select('bankAccountId',t('حساب البنك','Bank account'),banks)+
            input('written',t('تاريخ الشيك','Cheque date'),'date',now())+input('dueOn',t('الاستحقاق','Due date'),'date',now())+'</template>';
        const invoice=!workVehicle||!allowed('invoice_create')?'':!workData.workItemId?'<p role="status">'+message('workMappingUnavailable')+'</p>':
            form('invoice',t('فاتورة مستحقات العمل','Work Amount invoice'),
            input('payerSearch',t('بحث بالاسم أو رقم الرخصة','Find by name or licence'),'search','','')+
            select('payerId',t('الشركة الدافعة','Payer'),payerOptions())+add+
            (linkable.length?more(t('ربط فاتورة قائمة','Link existing invoice'),select('invoiceId',t('الفاتورة','Invoice'),linkable.map(b=>({id:b.id,name:'#'+b.number+' · '+waMoney(b.amount)})),'')):'')+
            money()+input('issuedOn',date,'date',now())+
            `<label>${t('المعاملة الضريبية','Tax treatment')}<select class="input" name="tax" required>
                <option value="none">${t('بدون ضريبة مستبقاة','No tax retained')}</option>
                <option value="inclusive" ${workData.taxReady?'':'disabled'}>${t('شاملة الضريبة 5%','Inclusive of 5% VAT')}</option>
            </select>${workData.taxReady?'':'<small>'+e(message('workTaxUnavailable'))+'</small>'}</label>`+
            '<output></output>'+(workData.canUpload?input('proof',t('رفع مستند','Upload document'),'file','','accept="application/pdf,image/jpeg,image/png"'):'')+
            more(t('ملاحظات ومستندات سابقة','Notes and existing documents'),input('notes',t('ملاحظات','Notes'),'text','','maxlength="2000"')+
            (docs.length?select('attachments',t('المستندات','Documents'),docs,'multiple'):''))+
            (allowed('collect')?'<label class="full"><input type="checkbox" name="collectNow"> '+t('استلمت المبلغ أو الشيك وأريد إصدار سند قبض الآن. يبقى الشيك معلقًا حتى التحصيل.','I received funds or a cheque. Issue a receipt now. Cheques remain pending until cleared.')+'</label><template data-payment>'+payment(workVehicle)+'</template><div data-collect></div>':''),'');
        const bill=id=>bills.find(x=>x.id===id);
        const link=id=>btn(bill(id)?.readOnly?'work-native':'invoice-details','#'+(bill(id)?.number||'—')+' · '+(bill(id)?waName(bill(id)):''),id);
        const dues=bills.filter(b=>!b.work&&L.units(b.outstanding)>0n)
            .sort((a,b)=>Number(b.vehicleId===workVehicle)-Number(a.vehicleId===workVehicle)||a.priority-b.priority||a.dueOn.localeCompare(b.dueOn)||Number(a.number)-Number(b.number));
        const reason=b=>b.eligible?label(b.status):({
            currency:t('عملة مختلفة','Currency mismatch'),history:t('تحتاج مراجعة المصدر والقيود','Source and posting review required'),
            invoiceNotDue:t('لم يحل موعد الخدمة','Service not due')})[b.reason]||t('لا يوجد ربط معتمد متاح للتسوية','No eligible approved mapping');
        const dueList=registerTable([t('الفاتورة','Invoice'),t('المركبة','Vehicle'),t('الاستحقاق','Due'),t('المتبقي','Outstanding'),t('الحالة','Status')],
            dues.map(b=>[link(b.id),e(carLabel(b.vehicleId)),e(b.dueOn),e(WorkspaceUI.formatNumber(b.outstanding)+' '+(b.currency||'AED')),e(reason(b))]));
        const targets=dues.filter(b=>b.eligible);
        const receiptForm=w=>form('receipt',t('سند قبض مستحقات العمل','Work Amount receipt'),payment(w.vehicleId),
            t('أؤكد الاستلام الفعلي. الشيك معلّق حتى التحصيل.','I confirm receipt. Cheques remain pending until cleared.'),w.invoiceId);
        const rv=r=>btn('work-rv','RV '+r.number,r.id);
        const pv=r=>r.voucherId?btn('work-pv','PV '+r.voucherNumber+' · '+label(r.voucherState),r.voucherId):'';
        const settlement=(s,r)=>`<details><summary>${e(s.documentNumber)} · ${t('تسوية من مستحقات العمل','Work Amount Settlement')} · ${e(waMoney(s.amount))} ${s.voided?t('معكوسة','Reversed'):''}</summary>
            <p>${e(cap.companies.find(x=>x.id===co)?.englishName)} · ${e(workData.customerName)} · ${e(s.effectiveOn)} · ${e(s.reference)} ${link(s.workInvoiceId)} ${rv(r)} ${s.voucherId?pv(r):''}</p>
            ${s.lines.map(x=>'<p>'+link(x.targetInvoiceId)+' · '+e(waMoney(x.amount))+'</p>').join('')}
            ${!s.voided&&['settle','journal_approve','invoice_correct'].every(allowed)?form('reverse',t('عكس التسوية','Reverse settlement'),
                input('effectiveOn',date,'date',now())+input('reason',t('سبب العكس','Reversal reason')),t('تأكيد العكس','Confirm reversal'),s.settlementId):''}</details>`;
        function settlementFields(r){
            let left=L.units(r.available);
            const rows=dues.map(b=>{
                let action=e(reason(b));
                if(b.eligible&&allowed('collect')&&allowed('settle')){
                    const max=L.units(b.outstanding);
                    const take=(b.dueOn<=workData.today?left<max?left:max:0n)/10n*10n;
                    left-=take;
                    action=input(b.id,'','number',take?Number(L.money(take)):'','min="0" step=".01" max="'+e(b.outstanding)+'" aria-label="'+e('#'+b.number)+'"');
                }
                return [link(b.id),e(carLabel(b.vehicleId)),e(b.dueOn),e(waMoney(b.outstanding)),action];
            });
            return '<div class="full wa-lines">'+(rows.length?registerTable([t('الفاتورة والبند','Invoice and item'),t('المركبة','Vehicle'),t('الاستحقاق','Due'),t('المتبقي','Due amount'),t('المقترح للتسوية','Proposed allocation')],rows):t('لا توجد مستحقات قائمة','No outstanding dues'))+'</div>'+
                input('effectiveOn',date,'date',now())+'<output class="full"></output>'+
                (allowed('voucher_create')?'<button class="primary-btn full" type="submit" value="complete">'+t('اعتماد التسوية وإعداد سند الصرف','Confirm settlement and prepare payout voucher')+'</button>':'');
        }
        function voucherActions(id){
            const row=book.pv?.rows.find(x=>x.id===id&&x.companyId===co);
            if(!row)return '';
            return (row.editable?btn('pv-edit',t('استكمال سند الصرف وإعداد الشيك','Complete voucher and prepare cheque'),id):'')+
                (ABCentral.actor.roleId==='owner'&&!row.excluded&&row.status==='Pending'?btn('pv-approve',t('اعتماد','Approve'),id):'')+
                (row.delivery?btn('delivery',t('توثيق التسليم','Record delivery'),id):'')+
                (row.settle?btn('settle',t('تأكيد الصرف','Confirm payout'),id):'');
        }
        function receiptRow(r){
            const usable=L.units(r.available)>0n;
            return '<article><p>'+rv(r)+' · '+e([r.reference,r.date,label(r.method),label(r.state),waMoney(r.amount)].join(' · '))+' '+pv(r)+
                (r.chequeId&&r.state==='Pending'&&book.receipts.some(b=>b.id===r.id)?btn('cheque-resolve',t('معالجة الشيك','Resolve cheque'),r.id):'')+'</p>'+
                '<p>'+t('المتاح للتسوية أو الصرف','Available for settlement or payout')+' · '+e(waMoney(r.available))+'</p>'+
                settlements.filter(s=>s.sourceReceiptId===r.id).map(s=>settlement(s,r)).join('')+
                voucherActions(r.voucherId)+
                (usable&&(allowed('voucher_create')||targets.length&&allowed('collect')&&allowed('settle'))?
                    form('settlement',t('التسويات الداخلية وملخص الصرف','Internal settlements and payout')+' · RV '+e(r.number),
                    settlementFields(r),'',r.id):'')+'</article>';
        }
        const total=k=>waMoney(L.money(receipts.filter(r=>r.state==='Cleared').reduce((n,r)=>n+L.units(r[k]),0n)));
        const overview='<div class="wa-stats">'+t('المحصّل','Collected')+' '+total('amount')+' · '+t('التسويات','Settled')+' '+total('settled')+' · '+t('متاح','Available')+' '+total('available')+' · '+t('غير المصروف','Unpaid')+' '+total('unpaid')+'</div>';
        return start+overview+invoice+more(t('مستحقات المجموعة','Group dues')+' · '+e(workCompany(co))+' ('+dues.length+')','<div class="full">'+dueList+'</div>')+pvReview()+cases.filter(w=>!workVehicle||!w.vehicleId||w.vehicleId===workVehicle).reverse().map(w=>{
            const party=workParties.find(x=>x.id===w.payerId),list=receipts.filter(r=>r.invoiceId===w.invoiceId);
            const sum=k=>waMoney(L.money(list.filter(r=>r.state==='Cleared').reduce((n,r)=>n+L.units(r[k]),0n)));
            return `<section><h3>${e(carLabel(w.vehicleId))} · ${e(party?waName(party):'')} ${link(w.invoiceId)}</h3>
                <p>${e(w.issuedOn)} · ${t('الإجمالي','Gross')} ${e(waMoney(w.amount))} · ${t('ضريبة مدرجة','Included tax')} ${Number(w.taxRate)}% · ${e(waMoney(w.taxAmount))} · ${t('صافي العمل','Net work')} ${e(waMoney(w.net))}</p>
                <p>${e(w.notes)} ${w.attachments.map((id,i)=>'<a target="_blank" rel="noopener" href="/api/documents/'+encodeURIComponent(id)+'/file">'+e(docs.find(x=>x.id===id)?.name||'#'+(i+1))+'</a>').join(' · ')}</p>
                <p>${t('المحصّل','Collected')} ${sum('amount')} · ${t('المستبقى','Retained')} ${sum('tax')} · ${t('التسويات','Settled')} ${sum('settled')} · ${t('المصروف سابقًا','Previously paid')} ${sum('paid')} · <strong>${t('غير المصروف للعميل','Unpaid to customer')} ${sum('unpaid')}</strong></p>
                ${allowed('collect')&&Number(bill(w.invoiceId)?.outstanding)>0?receiptForm(w):''}${list.map(receiptRow).join('')}</section>`;
        }).join('')+'</section>';
    }
    function addWorkPayer(fields,companyId){
        const required=[['nameAr','الاسم العربي','Arabic name'],['nameEn','الاسم الإنجليزي','English name'],
            ['licenseNumber','رقم الرخصة','Licence number'],['licenseAuthority','جهة الإصدار','Issuing authority']];
        const dialog=collectionDialog(t('إضافة شركة دافعة','Add payer')+' · '+workCompany(companyId),
            '<form class="wa-grid" data-payer>'+required.map(([key,ar,en])=>'<label>'+t(ar,en)+'<input class="input" required maxlength="200" name="'+key+'"></label>').join('')+
            '<button class="primary-btn" type="submit">'+t('حفظ واختيار','Save and select')+'</button><p role="alert"></p></form>');
        const form=dialog.querySelector('[data-payer]'),key=crypto.randomUUID();
        form.onsubmit=async event=>{
            event.preventDefault();
            if(form.inert||companyId!==co)return;
            form.inert=true;
            try{
                const payload={companyId,...Object.fromEntries(new FormData(form))};
                const {id}=await ABCentral.api('contracting-companies','POST',payload,key);
                if(companyId!==co||!dialog.isConnected)return;
                workParties.push({...payload,id,status:'Active'});
                fields.payerSearch.value='';
                fields.payerId.innerHTML=opts(payerOptions(),id);
                dialog.close();
            }catch(err){form.querySelector('[role=alert]').textContent=message(err.message);}
            finally{form.inert=false;}
        };
    }
    function bindWork(){
        const host=document.querySelector('#wa');
        if(!host)return;
        const client=host.querySelector('#wa-client'),search=host.querySelector('#wa-search');
        const scope={companyId:co,customerId:workCustomer},n=epoch;
        const picker=host.querySelector('#wa-vehicle');
        if(picker)picker.onchange=async()=>{
            const row=workData.vehicles.find(v=>v.id===picker.value);
            workVehicle=row?.id||'';
            if(row&&row.companyId!==co){
                epoch++;co=row.companyId;context=null;drafts={};report=preview=null;bills=[];notice='';
                await load(true);
            }else render();
        };
        let matches=[];
        client.onchange=async()=>{
            const v=matches.find(x=>x.vehicleId===client.value);
            workVehicle=v?.vehicleId||'';workCustomer=v?.id||client.value;
            if(v&&v.companyId!==co){epoch++;co=v.companyId;context=null;drafts={};report=preview=null;bills=[];}notice='';await load(true);};
        let seq=0;
        search.oninput=async()=>{
            const token=++seq;
            try{
                const q=search.value.trim();
                const [result,found]=await Promise.all([ABCentral.api('customers?'+new URLSearchParams({limit:100,q})),q?api('work-amount/vehicles?'+new URLSearchParams({q})):{rows:[]}]);
                if(token!==seq||!host.isConnected)return;
                const rows=result.rows.filter(x=>x.status==='Active').map(customerOption);
                if(workData&&!rows.some(x=>x.id===workCustomer))rows.push(workClient());
                matches=found.rows;
                for(const x of matches)rows.push({id:x.vehicleId,name:customerOption(x).name+' · '+x.vehicleNumber+' · '+x.plate});
                client.innerHTML=opts(rows,workCustomer);
            }catch(err){host.querySelector('[role=alert]').textContent=message(err.message);}
        };
        if(!workData)return;
        const {receipts,bills:workBills,transfers}=workData;
        for(const form of host.querySelectorAll('form[data-wa]')){
            const fields=form.elements,action=form.dataset.wa,id=form.dataset.id;
            const source=receipts.find(x=>x.id===id),output=form.querySelector('output');
            const lines=()=>workBills.filter(b=>Number(fields[b.id]?.value)>0).map(b=>({invoiceId:b.id,amount:fields[b.id].value}));
            if(action==='invoice'){
                fields.payerSearch.oninput=()=>{fields.payerId.innerHTML=opts(payerOptions(fields.payerSearch.value),fields.payerId.value);};
                const add=form.querySelector('[data-add-payer]');
                if(add)add.onclick=()=>addWorkPayer(fields,scope.companyId);
                if(fields.invoiceId)fields.invoiceId.onchange=()=>{
                    const b=workBills.find(x=>x.id===fields.invoiceId.value);
                    for(const key of ['issuedOn','amount']){
                        fields[key].disabled=!!b;
                        fields[key].value=b?(key==='amount'?Number(b.amount):b[key]):key==='issuedOn'?now():'';
                    }
                    form.oninput();
                };
                form.oninput=()=>{
                    if(!/^\d{1,14}(\.\d{1,2})?$/.test(fields.amount.value)){output.textContent='';return;}
                    const cents=L.units(fields.amount.value)/10n;
                    const tax=fields.tax.value==='inclusive'?(cents+10n)/21n:0n;
                    const show=x=>L.money(x*10n).slice(0,-1);
                    output.textContent=t('الضريبة','Tax')+' '+show(tax)+' · '+t('الصافي','Net')+' '+show(cents-tax);
                };
            }
            if(action==='settlement'){
                form.oninput=()=>{
                    const sum=lines().reduce((v,x)=>v+L.units(x.amount),0n),left=L.units(source.available)-sum;
                    const show=x=>waMoney(L.money(x));
                    output.textContent=t('المحصّل','Collected')+' '+waMoney(source.amount)+' · '+t('الضريبة','Tax')+' '+waMoney(source.tax)+' · '+t('الصافي','Net')+' '+show(L.units(source.amount)-L.units(source.tax))+
                        ' · '+t('إجمالي التسويات','Total settlements')+' '+show(sum+L.units(source.settled))+' · '+t('المتبقي للصرف','Remaining payout')+' '+show(left);
                    for(const b of form.querySelectorAll('[type=submit]'))b.disabled=left<0n||(!sum&&b.value!=='complete');
                };
                form.oninput();
            }
            function bindPayment(){
                const slot=form.querySelector('[data-method-slot]');
                fields.received.oninput=()=>{fields.received.dataset.edited='1';};
                fields.method.value='cash';
                fields.method.onchange=()=>{
                    fields.siteId?.closest('label').remove();
                    const method=fields.method.value,bank=method==='transfer';
                    slot.replaceChildren();
                    if(method==='cash')bindCashSite(form,co);
                    else slot.append(form.querySelector('[data-'+method+']').content.cloneNode(true));
                    fields.received.readOnly=fields.receivedOn.readOnly=bank;
                    fields.received.value=bank?'':action==='invoice'?fields.amount.value:Number(workBills.find(b=>b.id===id).outstanding);
                    fields.receivedOn.value=bank?'':now();
                    if(bank)fields.operationId.onchange=()=>{
                        const row=transfers.find(x=>x.id===fields.operationId.value);
                        fields.received.value=row?Number(row.amount):'';
                        fields.receivedOn.value=row?.effective_on||'';
                    };
                };
                fields.method.onchange();
            }
            if(action==='receipt')bindPayment();
            if(action==='invoice')fields.amount.addEventListener('input',()=>{
                if(fields.method?.value==='cash'&&!fields.received.dataset.edited)fields.received.value=fields.amount.value;
            });
            if(fields.collectNow)fields.collectNow.onchange=()=>{
                form.querySelector('[type=submit]').textContent=fields.collectNow.checked?t('حفظ الفاتورة وإصدار سند قبض','Save invoice and issue receipt'):t('حفظ الفاتورة','Save invoice');
                const panel=form.querySelector('[data-collect]');
                panel.replaceChildren();
                if(fields.collectNow.checked){panel.append(form.querySelector('[data-payment]').content.cloneNode(true));bindPayment();}
            };
            const requestId=crypto.randomUUID();
            let lastBody,token;
            form.onsubmit=async ev=>{
                ev.preventDefault();
                if(n!==epoch||busy||form.inert||!host.isConnected||fields.confirm&&!fields.confirm.checked||ev.submitter?.disabled)return;
                if(action==='settlement'&&ev.submitter?.value==='complete'&&!lines().length&&workBills.some(b=>!b.work&&L.units(b.outstanding)>0n)&&
                    !confirm(t('توجد مستحقات قائمة. هل راجعتها وتريد إعداد سند لكامل الرصيد دون تسوية؟','Open dues remain. Prepare a voucher for the full balance without settling any dues?')))return;
                form.inert=true;
                const fd=new FormData(form),v=Object.fromEntries(fd);
                const data={...scope,confirm:true};
                try{
                    if(action==='invoice'){
                        const attachments=fd.getAll('attachments').filter(Boolean);
                        const vehicleId=workVehicle;
                        if(v.proof?.size)attachments.push(await uploadWorkProof(v.proof,scope.companyId,fields.issuedOn.value));
                        if(n!==epoch||!host.isConnected||workVehicle!==vehicleId||scope.customerId!==workCustomer)return;
                        Object.assign(data,{payerId:v.payerId,vehicleId,amount:fields.amount.value,
                        issuedOn:fields.issuedOn.value,invoiceId:v.invoiceId||undefined,attachments,notes:v.notes,
                        requestId,retainTax:v.tax==='inclusive'});
                    }
                    const payment={confirmed:true,receivedOn:v.receivedOn,amount:v.received,reference:v.reference,method:v.method,
                        operationId:v.operationId||undefined,siteId:v.method==='cash'&&v.siteId||undefined,
                        cheque:v.method==='cheque'?{bankAccountId:v.bankAccountId,issuedOn:v.written,dueOn:v.dueOn}:undefined};
                    if(action==='receipt'){delete data.confirm;Object.assign(data,{invoiceId:id,...payment});}
                    if(action==='settlement')Object.assign(data,{invoiceId:source.invoiceId,receiptId:id,reference:v.reference,
                        effectiveOn:v.effectiveOn,lines:lines(),expectedBalance:source.available});
                    if(action==='reverse')Object.assign(data,{settlementId:id,effectiveOn:v.effectiveOn,reason:v.reason});
                    const complete=ev.submitter?.value==='complete';
                    if(complete)data.reviewed=true;
                    const route=v.collectNow?'issue-and-collect':complete?'complete':action;
                    const payload=v.collectNow?{bill:data,payment}:data;
                    const body=JSON.stringify([route,payload]);
                    if(body!==lastBody){token=crypto.randomUUID();lastBody=body;}
                    await api('work-amount/'+route,'POST',payload,token);
                    notice=t('تم حفظ العملية وتحديث الرصيد','Transaction saved and balance updated');
                    await load(true);
                }catch(err){form.querySelector('[role=alert]').textContent=message(err.message);}
                finally{form.inert=false;}
            };
        }
    }
    function body() {
        if(tab==='work')return workBody();
        const packageBody=FinancialPackageUI.body(tab,packageContext());if(packageBody!==null)return packageBody;
        const items = book.finance_items, accounts = accountOptions();
        if (tab === 'dashboard')
            return depositSummary()+`<p>${t('الأرصدة من قيود فعلية؛ العملات والشركات منفصلة. الشيك المعلق لا يسدد فاتورة. قراءة الإيصالات محلية وللمراجعة فقط؛ الربط المصرفي وWhatsApp غير مفعّلين.', 'Balances come from actual entries; companies/currencies stay separate. Pending cheques do not pay invoices. Receipt extraction is local and review-only; bank feeds and WhatsApp are inactive.')}</p><div class="ve-summary">${[['collect', t('سندات القبض', 'Receipts'), book.receipts.length], ['custody', t('العهد المفتوحة', 'Open custody'), book.custody.length], ['vouchers', t('صرف معلق', 'Pending vouchers'), book.finance_vouchers.filter(v => v.status === 'Pending').length], ['deposits', t('إيداعات للمراجعة', 'Deposits in review'), book.finance_deposits.filter(v => v.status === 'Review').length], ['cards', t('البطاقات', 'Cards'), book.finance_cards.length]].map(([v, title, n]) => '<article>' + btn('tab', title + ' — ' + n, v) + '</article>').join('')}</div>${btn('run-recurring', t('إصدار البنود الدورية المعرفة', 'Issue configured recurring items'))}${btn('reminders', t('فحص مواعيد الإيداع والبطاقات', 'Check deposit/card deadlines'))}<p>${t('التنبيهات المجدولة تحتاج تفعيل عامل التشغيل؛ هذا الزر ينفذ الفحص الفعلي الآن.', 'Scheduled reminders require an enabled worker; this button performs an actual check now.')}</p>`;
        if (tab === 'invoices')
            return invoiceSuccess() + form('invoice', t('إنشاء فاتورة', 'Create invoice'), [...manualInvoiceFields(), ...itemFields(), f('amount', 'المبلغ', 'Amount'), f('currency', 'العملة', 'Currency', 'text', 'AED'), ...dateFields(), f('externalReference', 'مرجع المستند الخارجي (اختياري)', 'External document reference (optional)', 'text', '', null, false), f('description', 'الوصف', 'Description', 'textarea', '', null, false)], undefined, 'invoice_create') + table(bills, ['invoiceNumber','oldNumber', 'customerNumber', 'customerName', 'vehicleLabel', 'name_en', 'dueOn', 'amount', 'paid', 'outstanding', 'status'], r => (r.id===manual().saved?.id?'<span data-new-invoice></span>':'') +
                btn('invoice-details',t('فتح الفاتورة','Open invoice'),r.id) + (allowed('invoice_correct')?btn('invoice-correct', t('تصحيح دون حذف', 'Correct without deleting'), r.id):'')) + form('adopt', t('تصنيف فاتورة مركبة قائمة في الدفتر (غير مسددة وغير معدلة)', 'Classify existing vehicle invoice (unpaid/unadjusted)'), [f('invoiceId', 'مرجع الفاتورة القائمة', 'Existing invoice reference'), ...itemFields(), f('issuedOn', 'تاريخ التصنيف المحاسبي', 'Accounting classification date', 'date', now()), f('confirmHistoricalClassification', 'تأكيد مراجعة التصنيف', 'Confirm classification review', 'checkbox', false)], undefined, 'journal_approve');
        if(tab==='receivables')return workDues()+ReceivablesUI.body();
        if(tab==='collect'){
            return collectionRegister('collect')+btn('collection-work',t('متابعات التحصيل','Collection follow-ups'))+
                (allowed('collect')?btn('credit-apply',t('تطبيق رصيد دائن سابق','Apply existing credit')):'') + table(book.receipts, ['receipt_number','oldNumber', 'kind', 'amount', 'currency', 'payment_state'], r => r.payment_state === 'Pending' && r.kind==='cheque' ? btn('cheque-resolve', t('تأكيد التحصيل / الارتجاع', 'Confirm clearing / return'), r.id) : '');
        }
        if(tab==='custody')return custodyPanel();
        if (tab === 'deposits')
            return depositSummary()+depositForm()+collectionRegister('deposits')+table(registerState('deposits').companyIds?.length&&!registerState('deposits').companyIds.includes(co)?[]:book.finance_deposits, ['reference','amount','confirmed','currency','slipStatus','bankStatus'], r => r.status === 'Review' && (r.holder_id!==ABCentral.actor.id||(ABCentral.actor.roleId==='owner'&&!r.details?.siteDeposit)) && allowed('deposit_verify') ? btn('deposit-confirm', t('مراجعة يدوية وتأكيد مبلغ', 'Manual review / confirm amount'), r.id) : '');
        if (tab === 'vouchers')
            return voucherPage();
        if (tab === 'funds')
            return (ABCentral.actor?.roleId==='owner'?btn('funding-balances',t('أرصدة التمويل','Funding balances')):'')+
                siteCashTable(book.custodyRouting?.siteFunds)+groupCashFundSetup()+form('fund', t('إنشاء صندوق دون افتتاحي مفترض', 'Create fund with explicit opening balance'), [f('name', 'اسم الصندوق', 'Fund name'), f('kind', 'النوع', 'Type', 'select', 'petty', choice(['cash', 'petty'])), f('holderId', 'المسؤول', 'Responsible employee', 'select', '', users()), f('chartId', 'حساب الصندوق', 'Fund ledger account', 'select', '', accounts), f('currency', 'العملة', 'Currency', 'text', 'AED'), ...fundLimitFields({}), f('openingBalance', 'افتتاحي فعلي', 'Actual opening balance', 'text', '0'), f('openingEquityId', 'حساب مقابل الافتتاحي', 'Opening equity account', 'select', '', accounts, false), f('effectiveOn', 'التاريخ', 'Date', 'date', now())], undefined, 'fund_manage') + table(book.finance_funds, ['name', 'kind', 'balance', 'refill', 'currency'], r => centralCashFundActions(r) + btn('fund-spend', t('صرف', 'Spend'), r.id) + (r.ceiling==null?'':btn('fund-refill', t('تغذية', 'Refill'), r.id)) + btn('fund-count', t('جرد فعلي', 'Physical count'), r.id) + btn('fund-count-settle', t('تسوية جرد معتمدة', 'Approve count adjustment'), r.id));
        if (tab === 'cards')
            return form('card', t('بطاقة — آخر أربعة أرقام فقط', 'Card — last four digits only'), [f('holderId', 'المسؤول', 'Responsible employee', 'select', '', users()), f('bankName', 'البنك', 'Bank'), f('lastFour', 'آخر أربعة أرقام', 'Last four'), f('name', 'اسم البطاقة', 'Card name'), f('currency', 'العملة', 'Currency', 'text', 'AED'), f('dueDay', 'يوم الاستحقاق الفعلي', 'Actual due day', 'number', '15'), f('liabilityId', 'حساب التزام البطاقة', 'Card liability account', 'select', '', accounts)], undefined, 'cards') + table(book.finance_cards, ['name', 'last_four', 'currency'], r => btn('card-charge', t('تسجيل مصروف وتوزيعه', 'Record and allocate charge'), r.id) + btn('card-statement', t('كشف شهري', 'Monthly statement'), r.id)) + table(book.finance_card_charges, ['reference', 'amount', 'currency'], r => btn('card-details', t('التوزيع والفواتير', 'Splits and invoices'), r.id));
        if (tab === 'intercompany')
            return form('intercompany', t('تحويل بشيك وحسابات متقابلة', 'Cheque transfer with reciprocal current accounts'), [f('toCompanyId', 'الشركة المستفيدة', 'Beneficiary company', 'select', '', cap.companies.filter(c => c.id !== co)), f('toBankAccountId', 'مرجع حساب الشركة المستفيدة', 'Beneficiary bank account reference'), ...itemFields('payment'), ...amounts(), f('sourceDueFromId', 'حساب مستحق من الشركة المستفيدة', 'Source due-from account', 'select', '', accounts), f('destinationDueToId', 'مرجع حساب مستحق للشركة المصدر', 'Destination due-to account reference'), f('reason', 'السبب', 'Reason')], undefined, 'intercompany') + table(book.finance_intercompany, ['id', 'state', 'voucher_id'], r => r.state !== 'Deposited' ? btn('intercompany-deposit', t('تأكيد إيداع المستفيد بعد صرف البنك', 'Confirm beneficiary deposit after bank clearing'), r.id) : '');
        if (tab === 'reconciliation')
            return form('bank-statement', t('كشف بنكي — المرفق الأصلي مع مراجعة يدوية', 'Bank statement — original evidence and manual review'), [f('bankAccountId', 'الحساب', 'Account', 'select', '', book.banks), f('periodFrom', 'من', 'From', 'date', now().slice(0, 7) + '-01'), f('periodTo', 'إلى', 'To', 'date', now()), f('openingBalance', 'الافتتاحي', 'Opening', 'text', '0'), f('closingBalance', 'الختامي', 'Closing'), proofField(), f('csv', 'الحركات CSV: date,amount,reference', 'Rows CSV: date,amount,reference', 'textarea')], undefined, 'statement_upload') + table(book.finance_statements, ['id', 'period_from', 'period_to', 'status'], r => btn('statement-open', t('عرض ومطابقة', 'Open and reconcile'), r.id));
        if (tab === 'journals')
            return form('journal', t('قيد يدوي متوازن — يحتاج اعتماداً', 'Balanced manual journal — approval required'), [f('currency', 'العملة', 'Currency', 'text', 'AED'), f('effectiveOn', 'التاريخ', 'Date', 'date', now()), f('reason', 'السبب', 'Reason'),f('costCentreId','مركز التكلفة (اختياري)','Cost centre (optional)','select','',(book.package.costCentres||[]).filter(r=>r.active).map(r=>({id:r.id,name:getLocale()==='ar'?r.nameAr:r.nameEn})),false)], undefined, 'journal_create', journalRows()) + table(book.finance_journals, ['number', 'effective_on', 'status', 'currency'], r => r.status === 'Draft' ? btn('journal-post', r.details?.vehicleCashFunding?t('مراجعة صرف تمويل المركبة','Review vehicle funding disbursement'):t('اعتماد وترحيل', 'Approve and post'), r.id) : btn('journal-reverse', t('قيد عكسي', 'Reverse journal'), r.id));
        if (tab === 'reports'&&canOpen('reports'))
            return form('report', t('تقارير من القيود والمستندات الفعلية', 'Reports from actual entries and documents'), [f('groupBy', 'تجميع التحصيل', 'Collections grouping', 'select', 'day', choice(['day', 'month', 'year', 'employee', 'item'])), f('kind', 'التقرير', 'Report', 'select', allowed('report')&&book?.sensitiveReports?'trial':'collections', choice(['trial', 'balance', 'profit', 'cashflow', 'ledger', 'journal', 'receivables', 'custody', 'handover-trace', 'vouchers', 'cards', 'kpi', 'vat', 'collections', 'deposits', 'cheques', 'funds', 'intercompany', 'installments', 'adjustments', 'profitability','cost-centres'].filter(kind=>L.canReport(kind,allowed)&&(book.sensitiveReports||!L.sensitiveReports.includes(kind))))), f('from', 'من', 'From', 'date', now().slice(0, 4) + '-01-01'), f('to', 'إلى', 'To', 'date', now()), f('currency', 'العملة (اختياري)', 'Currency (optional)', 'text', '', null, false)], t('عرض التقرير', 'Show report'), null, `<details class="full"><summary>${t('الشركات المصرح بها', 'Authorized companies')}</summary>${cap.companies.filter(c=>c.reportAccess).map(c => `<label><input type="checkbox" name="reportCompany" value="${c.id}" ${c.id === co ? 'checked' : ''}/>${e(c.englishName || c.arabicName)}</label>`).join('')}</details>`) + (report ? `<p>${e(report.scope)} — ${t('فواتير غير مصنفة', 'Unclassified invoices')}: ${report.unclassifiedInvoices}</p>${btn('export-csv', 'CSV')}${btn('export-excel', 'Excel')}${btn('print', t('طباعة / PDF', 'Print / PDF'))}${table(report.rows, report.rows[0] ? Object.keys(report.rows[0]).filter(k => !['payload_cipher'].includes(k)).slice(0, 12) : [])}` : '');
        if (tab === 'setup'){
            const groups=new Map();
            for(const row of book.finance_accounts.filter(x=>x.investorId)){
                if(!groups.has(row.investorId))groups.set(row.investorId,[]);
                groups.get(row.investorId).push(row);
            }
            const investors=[...groups.values()].map(rows=>'<details class="wa-investor"><summary>'+e(t(rows[0].name_ar,rows[0].name_en).split(' — ').slice(1).join(' — '))+'</summary>'+
                rows.map(row=>'<p>'+e(t(row.name_ar,row.name_en))+' · <bdi>'+e(row.code)+'</bdi></p>').join('')+'</details>').join('');
            return FinancialPackageUI.itemPanel(packageContext()) +
                '<h3>'+e(t('دليل الحسابات','Chart of accounts'))+'</h3>' +
                investors+table(book.finance_accounts, ['code', 'name_ar', 'name_en', 'kind', 'active'], r => allowed('account_manage') && !ABCentral.viewAs ? btn('account-open', t('فتح الحساب', 'Open account'), r.id) : '') + setup();
        }
        if (tab === 'import') return accountingImportPanel();
        if (tab === 'closing')
            return form('closing-review', t('قائمة الإغلاق قبل الاعتماد', 'Closing checklist before approval'), [f('month', 'أول يوم من الشهر', 'First day of month', 'date', now().slice(0, 7) + '-01')], t('فحص النواقص', 'Review blockers'), 'close') + (report?.problems ? `<p>${Object.entries(report.problems).map(([k, n]) => e(k) + ': ' + e(n)).join(' | ') || t('اجتازت قائمة الفحص', 'Checklist passed')}</p>${report.canClose ? btn('close-confirm', t('اعتماد إغلاق الشهر', 'Approve monthly close')) : ''}` : '') + table(book.finance_periods, ['month', 'created_at']);
        return '';
    }
    function journalRows() { return '<div class="full ld-lines">' + [0, 1, 2, 3].map(i => `<div class="ld-row">${field(f('chart' + i, 'الحساب', 'Account', 'select', '', accountOptions(), i < 2), 'journal')}${field(f('debit' + i, 'مدين', 'Debit', 'text', '0', null, i < 2), 'journal')}${field(f('credit' + i, 'دائن', 'Credit', 'text', '0', null, i < 2), 'journal')}</div>`).join('') + '</div>'; }
    const importTypes={invoice:['فاتورة','Invoice'],receipt:['سند قبض','Receipt voucher'],
        voucher:['سند صرف','Payment voucher'],deposit:['سند إيداع بنكي','Bank deposit voucher']};
    const importRights={invoice:'invoice_create',receipt:'collect',voucher:'voucher_create',deposit:'deposit'};
    const importFields=['sourceKey','oldNumber','customerNumber','vehicleNumber','plate','itemCode','amount','currency','dueOn'];
    const importErrors={
        duplicate:['مرجع مكرر','Duplicate reference'],invalidRow:['حقل مفقود أو تنسيق غير صالح','Missing field or invalid format'],
        unmatchedCustomer:['العميل غير موجود في النطاق','Customer not found in scope'],
        unmatchedCustomerOrItem:['تعذرت مطابقة العميل أو البند','Customer or item could not be matched'],
        unmatchedInvoice:['مرجع الفاتورة غير مطابق للعميل والشركة والعملة','Invoice reference does not match the customer, company and currency'],
        invalidTargetInvoice:['المبلغ يتجاوز المستحق أو لا يمكن تخصيصه للفاتورة','Amount exceeds the balance or cannot be allocated to the invoice'],
        unmatchedItem:['رمز البند غير مطابق','Item code does not match'],unmatchedPlate:['اللوحة غير مطابقة','Plate does not match'],
        unmatchedVehicle:['المركبة غير مطابقة','Vehicle does not match'],vehicleNumberRequiredForPlate:['يلزم رقم ملف المركبة مع اللوحة','Vehicle file number is required with a plate'],
        documentItemNotAllowed:['البند لا يسمح بهذا النوع من المستند','Item does not allow this document type'],
        unmatchedReceipt:['مرجع سند القبض غير مطابق','Receipt reference does not match'],
        invalidReceiptReferences:['مراجع سندات القبض مكررة أو تتجاوز الحد','Duplicate or too many receipt references'],
        unusedReceiptReference:['المبلغ لا يستخدم جميع السندات المذكورة','Amount does not use all referenced receipts'],
        insufficientReceiptCustody:['العهدة المتاحة للسندات لا تكفي','Referenced receipts have insufficient available custody'],
        insufficientCustody:['العهدة النقدية غير كافية','Insufficient cash custody'],
        inactiveBank:['الحساب البنكي غير نشط أو خارج الشركة أو العملة','Bank account is inactive or outside the company or currency'],
        invalidDate:['التاريخ غير مقبول','Date is not allowed'],periodClosed:['الفترة المالية مغلقة','Financial period is closed'],
        denied:['السجل خارج نطاق الصلاحية','Record is outside the permitted scope'],
    };
    function importRowReason(error){
        if(importErrors[error])return t(...importErrors[error]);
        if(error.startsWith('invalidField:')){
            const field=error.split(':')[1];
            const names={sourceKey:['المرجع الأصلي','Original reference'],customerNumber:['رقم ملف العميل','Customer file number'],
                bankAccountId:['الحساب البنكي','Bank account'],documentVersionId:['إثبات الإيداع','Deposit evidence'],
                receivedOn:['تاريخ القبض','Receipt date'],effectiveOn:['تاريخ الإيداع','Deposit date'],
                issuedOn:['تاريخ الإصدار','Issue date'],beneficiary:['المستفيد','Beneficiary']};
            return t('قيمة غير صالحة في حقل ','Invalid value in ')+(names[field]?t(...names[field]):label(field));
        }
        return message(error);
    }
    function accountingImportPanel(sectionOnly=false){
        if(ABCentral.actor?.roleId!=='owner'||ABCentral.viewAs||!allowed('invoice_import'))return '<p>'+e(message('denied'))+'</p>';
        const choose=`<fieldset id="ld-import-type" class="ld-import-types">
            <legend>${t('نوع المستند','Document type')}</legend>
            ${Object.entries(importTypes).map(([id,names])=>`<label><input type="radio" name="accountingImportType" value="${id}"
                ${id===importType?'checked':''}> ${e(t(...names))}</label>`).join('')}
            </fieldset><div class="fw-actions">${btn('import-template',t('قالب Excel','Excel template'),'xlsx')}
                ${btn('import-template',t('قالب CSV','CSV template'),'csv')}</div>`;
        const fields=[f('file','ملف Access أو CSV أو Excel','Access, CSV or Excel file','file')];
        if(importType==='invoice')fields.push(...importFields.map(k=>f(k,label(k),k,'text',k,null,!['oldNumber','vehicleNumber','plate'].includes(k))));
        const controls=sectionOnly?'<div class="fw-actions">'+btn('import-template',t('قالب Excel','Excel template'),'xlsx')+btn('import-template',t('قالب CSV','CSV template'),'csv')+(importSourceStatus?btn('import-cancel-source',t('إلغاء ملف المصدر المحفوظ','Cancel staged source')):'')+'</div>':choose;
        const upload=form('import-preview',t('رفع الملف ومعاينته','Upload and preview'),fields,t('معاينة','Preview'),'invoice_import');
        if(!importJob)return controls+upload;
        const changed=new Map((importJob.result?.rows||[]).map(row=>[row.line,row]));
        const rows=importJob.rows.map(r=>({...r,...changed.get(r.line)}));
        const groups=[
            {title:t('السجلات الصحيحة','Valid records'),match:r=>!r.error},
            {title:t('السجلات المكررة','Duplicates'),match:r=>r.error==='duplicate'},
            {title:t('الأخطاء','Errors'),match:r=>r.error&&r.error!=='duplicate'},
        ];
        const preview=groups.map(group=>{
            const entries=rows.filter(group.match);
            return '<section class="ld-import-preview"><h3>'+e(group.title)+' ('+entries.length+')</h3>'+
                table(entries.map(r=>({line:r.line,reference:r.reference??r.data?.sourceKey??r.original?.sourceKey,
                    oldNumber:r.oldNumber??r.data?.oldNumber??r.original?.oldNumber,
                    amount:r.amount??r.data?.amount??r.original?.amount,
                    reason:r.error?importRowReason(r.error):t('صالح','Valid')})),
                    ['line','reference',...(importType==='deposit'?[]:['oldNumber']),'amount','reason'])+'</section>';
        }).join('');
        return controls+upload+preview+(importJob.completed
            ?'<p>'+e(t('الدفعة معتمدة 100%','Batch completed 100%'))+'</p>'
            :rows.some(r=>!r.error)&&allowed(importRights[importType])?btn('import-commit',t('اعتماد الاستيراد الكامل للسجلات الصحيحة','Approve full import of valid records')):'');
    }
    const collectionFieldLabels={currency:['العملة','Currency'],custodyAccountId:['حساب عهدة النقد','Cash custody account'],
        chequeTransitAccountId:['الشيكات قيد التحصيل','Cheques in transit'],customerCreditAccountId:['أمانات العملاء','Customer credit account'],
        depositDays:['مهلة الإيداع','Deposit deadline'],workdays:['أيام العمل','Workdays'],holidays:['العطلات','Holidays']};
    const differencesText=rows=>(rows||[]).map(row=>(getLocale()==='ar'?row.nameAr||row.nameEn:row.nameEn||row.nameAr)
        +' — '+row.fields.map(key=>t(...collectionFieldLabels[key])).join(' · ')).join('\n');
    const collectionError=err=>{
        const name=cap?.companies?.find(company=>company.id===err.companyId);
        return [message(err.message),name&&t(name.arabicName||name.englishName,name.englishName||name.arabicName),
            FinancialPackageUI.missingAccountNames(err.missingAccounts)].filter(Boolean).join(' — ');
    };
    function centralCashFundActions(fund) {
        if (fund.id === book.groupCashFunds?.centralFundId)
            return '<strong>'+t('صندوق المجموعة','Group fund')+'</strong> '+btn('central-fund-deposit',t('إيداع في صندوق المجموعة','Deposit into group fund'),fund.id);
        if (fund.kind === 'cash' && ABCentral.actor.roleId === 'owner')
            return btn('central-fund-select',t('تعيين صندوق المجموعة','Set as group fund'),fund.id);
        return '';
    }
    async function showFundingBalances(){
        const dialog=document.createElement('dialog');
        dialog.dataset.centerOwned='1';
        dialog.className='record-form-dialog';
        dialog.style.width='min(96vw, 1360px)';
        dialog.style.maxWidth='96vw';
        const name=row=>t(row?.nameAr||row?.nameEn,row?.nameEn||row?.nameAr)||'—';
        const company=id=>{
            const c=cap.companies.find(x=>x.id===id);
            return t(c?.arabicName||c?.englishName,c?.englishName||c?.arabicName)||'—';
        };
        const table=(heads,rows)=>'<div class="table-wrap"><table><thead><tr>'+heads.map(h=>'<th>'+e(h)+'</th>').join('')+
            '</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
        const value=x=>'<bdi>'+e(x??'—')+'</bdi>';
        const title=t('أرصدة التمويل','Funding balances');
        const renderBalances=data=>{
            const {profiles,funds,investors}=data;
            const groups=[...new Set([...funds,...investors].map(x=>x.currency))].sort();
            const cashRow=f=>{
                const type=f.central?t('صندوق المجموعة','Group fund'):f.investorId?t('صندوق مستثمر','Investor fund'):t('صندوق تمويل الشركة','Company cash fund');
                const choices=profiles.filter(p=>p.active||p.id===f.investorId).map(p=>
                    '<option value="'+e(p.id)+'" '+(p.id===f.investorId?'selected':'')+'>'+e(name(p))+'</option>').join('');
                const assign=f.central?'—':'<select class="input" aria-label="'+e(t('تخصيص صندوق ','Assign fund ')+f.name)+'"><option value="">'+
                    t('غير مخصص','Unassigned')+'</option>'+choices+'</select><button class="ghost-btn" data-assign-fund="'+e(f.id)+'">'+t('حفظ','Save')+'</button>';
                return [e(type),e(f.name),e(company(f.companyId)),value(f.currency),value(f.posted),assign];
            };
            const investorRow=p=>{
                const kinds={refund:t('رد من العهدة','Custody return'),payment:t('صرف','Disbursement'),deposit:t('إيداع','Deposit'),release:t('إعادة تمويل الأصل','Principal released')};
                const rows=p.activity.map(x=>[x.date,kinds[x.kind],company(x.companyId),x.request,x.groupFund?t('صندوق التمويل النقدي — المجموعة','Cash financing fund — Group'):x.fundName,x.customerFile,x.vehicleType,x.vehicleFile,x.plate,x.agreement,x.version,x.amount,x.reference,x.journal,x.centralJournal].map(value));
                const details=rows.length?'<details><summary>'+t('الحركات','Movements')+' ('+rows.length+')</summary>'+
                    table([t('التاريخ','Date'),t('الحركة','Movement'),t('الشركة','Company'),t('الطلب','Request'),t('الصندوق','Fund'),t('ملف العميل','Customer file'),t('نوع المركبة','Vehicle type'),t('رقم المركبة','Vehicle file'),t('اللوحة','Plate'),t('الاتفاقية','Agreement'),t('الإصدار','Version'),
                    t('المبلغ','Amount'),t('المرجع','Reference'),t('قيد المستفيدة','Beneficiary journal'),t('قيد صندوق المجموعة','Group fund journal')],rows)+'</details>':'—';
                return [t('مستثمر','Investor'),e(name(p)),...[p.deposited,p.spent,p.recovered,p.recycled,p.reserved,p.available,p.unpaid].map(value),details];
            };
            dialog.innerHTML='<div class="section-head"><h2>'+title+'</h2><button class="secondary-btn" data-close-balances>'+t('إغلاق','Close')+'</button></div>'+
                '<p>'+t('النقد ورأس المال منظوران منفصلان. المبلغ غير المصروف لا يُخصم من المتاح إلا عند حجزه فعليًا.','Cash and investor capital are separate views. Unpaid requests reduce availability only when reserved.')+'</p>'+
                '<p role="status"></p>'+groups.map(currency=>{
                    const cash=funds.filter(x=>x.currency===currency),people=investors.filter(x=>x.currency===currency);
                    return '<section class="content-panel"><h3>'+e(currency||t('دون اتفاقية','No agreement'))+'</h3>'+
                        (cash.length?table([t('نوع الصندوق','Fund type'),t('الاسم','Name'),t('الشركة المالكة','Owner company'),
                        t('العملة','Currency'),t('النقد المرحّل','Posted cash'),t('تخصيص لمستثمر (اختياري)','Investor assignment (optional)')],cash.flatMap(f=>f.custody===undefined?[cashRow(f)]:[cashRow(f),[t('عهدة المالك','Owner custody'),t('صندوق المستثمرين المركزي','Central investor fund'),'—',value(f.currency),value(f.custody),'—']])):'')+
                        (people.length?table([t('النوع','Type'),t('الاسم','Name'),t('المودع','Deposited'),t('المصروف','Spent'),
                        t('الأصل المسترد','Principal recovered'),t('المعاد للتمويل','Released for reuse'),t('المحجوز','Reserved'),t('المتاح للتمويل','Available'),
                        t('طلبات لم تُصرف','Unpaid requests'),t('التفاصيل','Details')],people.map(investorRow)):'')+'</section>';
                }).join('');
            dialog.querySelector('[data-close-balances]').onclick=()=>dialog.close();
            for(const save of dialog.querySelectorAll('[data-assign-fund]'))save.onclick=async()=>{
                const investorId=save.previousElementSibling.value||null;
                dialog.inert=true;
                try{
                    await api('funds/investor','POST',{fundId:save.dataset.assignFund,investorId},crypto.randomUUID());
                    renderBalances(await api('funding-balances'));
                    dialog.querySelector('[role=status]').textContent=t('حُفظ تخصيص الصندوق.','Assignment saved.');
                }catch(err){dialog.querySelector('[role=status]').textContent=message(err.message);}
                finally{dialog.inert=false;}
            };
        };
        renderBalances(await api('funding-balances'));
        dialog.onclose=()=>dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
    }
    function fundLimitFields(defaults){
        return [
            f('ceiling','سقف التغذية (اختياري)','Refill target (optional)','text',defaults.ceiling??'',null,false),
            f('threshold','حد التنبيه (اختياري)','Alert threshold (optional)','text',defaults.threshold??'',null,false)
        ];
    }
    function groupCashFundSetup(){
        const setup=book.groupCashFunds;
        if(!setup)return '';
        const defaults=setup.defaults||{},current=drafts['group-cash-funds']||{};
        const selectedIds=new Set(current.companyIds||defaults.companyIds||setup.companies.map(company=>company.id));
        const title=t('تهيئة الصناديق النقدية للمجموعة','Set up cash funds for the group');
        const states={
            cashAccount:t('حساب الصندوق غير مهيّأ لهذه الشركة والعملة','Missing cash account for this company and currency'),
            cashAccountInUse:t('حساب الصندوق مستخدم في صندوق آخر أو غير مفعّل','Cash account is in use or linked to an inactive fund'),
            custodyAccount:t('حساب العهدة ناقص أو يطابق حساب الصندوق','Custody account is missing or matches the cash account'),
            holder:t('المسؤول يحتاج حساباً نشطاً ونطاق الشركة','Holder needs an active account covering the company')
        };
        const readiness=new Map(setup.readiness.map(row=>[row.companyId,row]));
        const choices=setup.companies.map(company=>{
            const row=readiness.get(company.id);
            const name=[t(company.nameAr||company.nameEn,company.nameEn||company.nameAr),company.license,company.id.slice(0,8)].filter(Boolean).join(' — ');
            const status=row?.missing.length?row.missing.map(key=>states[key]).filter(Boolean).join(' · '):
                row?.fundId?t('الصندوق جاهز','Cash fund ready'):'';
            return '<label><input type="checkbox" name="companyIds" value="'+e(company.id)+'" '+(selectedIds.has(company.id)?'checked':'')+'>'+e(name)+(status?' · '+e(status):'')+'</label>';
        }).join('');
        const accounts=setup.accounts.map(account=>({...account,name:[account.code,t(account.name_ar,account.name_en),account.currencies.join(', ')].filter(Boolean).join(' — ')}));
        const holders=setup.holders.map(holder=>({...holder,name:t(holder.nameAr,holder.nameEn)}));
        const scope='<fieldset class="full"><legend>'+t('الشركات الحالية','Current companies')+'</legend>'+choices+'</fieldset>';
        return form('group-cash-funds',title,[
            f('name','اسم الصندوق','Fund name','text',defaults.name||''),
            f('holderId','المسؤول الافتراضي','Default holder','select',defaults.holderId||ABCentral.actor.id,holders),
            f('definitionId','حساب النقدية المشترك','Shared cash account','select',defaults.definitionId||'',accounts),
            f('currency','العملة','Currency','text',defaults.currency||'AED'),
            ...fundLimitFields(defaults),
            f('autoApply','التهيئة تلقائياً عند تفعيل شركة','Set up funds automatically on company activation','checkbox',defaults.autoApply??true,null,false)
        ],t('حفظ وتطبيق إعداد المجموعة','Save and apply group setup'),null,scope+
           '<p class="full">'+t('اترك السقف فارغاً لعدم احتساب التغذية، وحد التنبيه فارغاً لإيقاف التنبيه. تُستخدم الصناديق النقدية الحالية عند توفرها. إنشاء صندوق جديد لا يضيف رصيداً افتتاحياً.','Leave the target blank to skip refill calculations and the threshold blank to disable alerts. Existing cash funds are reused. Creating a cash fund adds no opening balance.')+'</p>');
    }
    function groupSetup(accounts){
        const settings=book.collectionSettings,group=settings?.group||{},owner=ABCentral.actor.roleId==='owner';
        const action=(key,ar,en)=>form(key,t(ar,en),[],t(ar,en),'configure');
        const status=settings?.group?'<p>'+e(settings.localOverride?t('استثناء محلي محفوظ لهذه الشركة','Saved local exception for this company'):
            t('الشركة ترث إعدادات المجموعة','This company inherits the group defaults'))+'</p>':'';
        const differences=settings?.differences?.length?'<details><summary>'+t('اختلافات الشركات المحفوظة','Saved company differences')+
            '</summary><p>'+e(differencesText(settings.differences)).replaceAll('\n','<br>')+'</p></details>':'';
        const missing=book.config.missingCollectionAccounts?.length?'<p role="status">'+e(t('حسابات ناقصة للشركة','Missing company accounts')+
            ' — '+FinancialPackageUI.missingAccountNames(book.config.missingCollectionAccounts))+'</p>':'';
        const inherit=settings?.group&&settings.localOverride?action('config-inherit','استخدام إعدادات المجموعة مع إبقاء بنك الإيداع','Inherit group defaults and keep deposit bank'):'';
        if(!owner)return status+missing+inherit;
        return status+missing+differences+inherit+action('account-group-prepare','تجهيز حسابات المجموعة وتصحيح طبيعة 2110 غير المستخدم','Prepare group accounts and correct unused VAT account 2110')+
            form('config-group',t('الافتراضيات المحاسبية للمجموعة','Group collection defaults'),[
                f('currency','العملة','Currency','text',group.currency||'AED'),
                f('custodyDefinitionId','حساب عهدة النقد','Cash custody account','select',group.custodyDefinitionId||'',accounts),
                f('chequeTransitDefinitionId','حساب الشيكات قيد التحصيل','Cheque transit account','select',group.chequeTransitDefinitionId||'',accounts),
                f('customerCreditDefinitionId','أمانات العملاء','Customer credit account','select',group.customerCreditDefinitionId||'',accounts),
                f('depositDays','مهلة الإيداع بأيام العمل','Deposit working days','select',group.depositDays||1,[{id:1,name:t('يوم بنكي واحد','One banking day')},{id:2,name:t('يومان بنكيان','Two banking days')}]),
                f('workdays','أيام العمل (0 الأحد إلى 6 السبت)','Workdays (0 Sunday to 6 Saturday)','text',(group.workdays||[1,2,3,4,5]).join(',')),
                f('holidays','العطلات: تاريخ واحد في كل سطر','Holidays: one date per line','textarea',(group.holidays||[]).join('\n'),null,false)
            ],t('مراجعة وحفظ للمجموعة','Review and save for group'),'configure');
    }
    function setup() { const a = defs(), charts = accountOptions(); return groupSetup(a)+form('config-bank',t('بنك الإيداع لهذه الشركة','Deposit bank for this company'),[
        f('depositBankAccountId','حساب الإيداع المعتمد (اختياري)','Approved deposit account (optional)','select',book.config.depositBankAccountId||'',book.banks,false)
    ],t('حفظ بنك الشركة','Save company bank'),'configure')+form('account', t('حساب عام للمجموعة أو حساب خاص للشركة', 'Group account or company-specific account'), [...(ABCentral.actor.roleId==='owner'?[f('scope','نطاق الحساب','Account scope','select','group',[{id:'group',name:t('المجموعة','Group')},{id:'company',name:t('الشركة فقط','Company only')}])]:[]),f('code', 'الرمز', 'Code'), f('nameAr', 'الاسم العربي', 'Arabic name'), f('nameEn', 'الاسم الإنجليزي', 'English name'), f('kind', 'الطبيعة', 'Nature', 'select', 'asset', choice(['asset', 'liability', 'equity', 'income', 'expense'])), f('parentId', 'حساب رئيسي (اختياري)', 'Parent (optional)', 'select', '', a, false), f('currency', 'العملة', 'Currency', 'text', 'AED'), f('bankAccountId', 'ربط حساب بنكي (اختياري)', 'Map existing bank (optional)', 'select', '', book.banks, false), f('eliminate', 'حساب متبادل بين الشركات', 'Intercompany elimination account', 'checkbox', false)], undefined, 'account_manage') + form('config', t('استثناء العهدة والتقويم للشركة', 'Company custody and calendar exception'), [f('currency', 'العملة', 'Currency', 'text', 'AED'), f('custodyAccountId', 'حساب عهدة النقد', 'Cash custody account', 'select', book.config.custodyAccountId || '', charts), f('chequeTransitAccountId', 'حساب الشيكات قيد التحصيل', 'Cheque transit account', 'select', book.config.chequeTransitAccountId || '', charts), f('customerCreditAccountId', 'أمانات وأرصدة العملاء الدائنة', 'Customer credit/liability', 'select', book.config.customerCreditAccountId || '', charts), f('automaticFinanceJobs', 'تمكين الجدولة للشركة بعد تفعيل عامل الخادم', 'Enable company scheduling after server worker activation', 'checkbox', book.config.automaticFinanceJobs || false), f('depositDays', 'مهلة الإيداع بأيام العمل', 'Deposit working days', 'number', book.config.depositDays || 1), f('workdays','أيام العمل (0 الأحد إلى 6 السبت)','Workdays (0 Sunday to 6 Saturday)','text',(book.config.workdays||[1,2,3,4,5]).join(',')), f('holidays', 'العطلات: تاريخ واحد في كل سطر', 'Holidays: one date per line', 'textarea', (book.config.holidays || []).join('\n'), null, false)], undefined, 'configure'); }
    const canOpen = (key, has = allowed) => (key!=='import'||ABCentral.actor?.roleId==='owner'&&!ABCentral.viewAs)&&(key!=='work'||book?.workAllowed!==false)&&L.canOpen(key,has);
    function renderNavigation() {
        return `<nav class="ld-navigation" dir="${getLocale() === 'ar' ? 'rtl' : 'ltr'}" aria-label="${t('أقسام الإدارة المالية', 'Financial management sections')}">
            ${navigationGroups.map(({ titles, tabs }) => ({titles,tabs:tabs.filter(key=>canOpen(key))}))
                .filter(({tabs})=>tabs.length).map(({titles,tabs})=>`<section class="ld-navigation-group" aria-label="${e(t(...titles))}">
                <h3>${e(t(...titles))}</h3>
                ${tabs.map(key => `<button class="ghost-btn" type="button" data-ld="tab" data-id="${key}"${key === tab ? ' aria-current="true"' : ''}>${e(label(key))}</button>`).join('')}
            </section>`).join('')}
        </nav>`;
    }
    function renderPage() {
        FinancialTables.begin(registerScope());
        const who = ABCentral?.actor?.id;
        if (actor !== who) {
            reset();
            actor = who;
        }
        if (!ABCentral?.enabled)
            return `<section class="content-panel"><p>${t('الإدارة المالية تتطلب اتصال Backend الآمن؛ لا حفظ محلياً.', 'Financial management requires the secure backend; no local persistence.')}</p></section>`;
        if (!cap && !busy)
            queueMicrotask(load);
        if (!cap || busy)
            return '<section class="content-panel" role="status">' + t('جارٍ التحقق…', 'Checking…') + '</section>';
        if (!cap.available)
            return `<section class="content-panel"><h2>${t('الإدارة المالية', 'Financial management')}</h2><p>${message('ledgerSchemaPending')}</p></section>`;
        if (!book)
            return `<section class="content-panel"><p role="alert">${e(notice || t('لا توجد شركة مفوضة', 'No authorized company'))}</p></section>`;
        const sectionType=({invoices:'invoice',collect:'receipt',vouchers:'voucher',deposits:'deposit'})[tab];
        const ownerImport=sectionType&&ABCentral.actor?.roleId==='owner'&&!ABCentral.viewAs&&allowed('invoice_import');
        const registerContent=(ownerImport?'<div class="fw-actions">'+btn('section-import',importPanelKind===sectionType?t('إغلاق الاستيراد','Close import'):t('استيراد البيانات','Import data'),sectionType)+'</div>':'')+(ownerImport&&importPanelKind===sectionType?accountingImportPanel(true):'')+body();return `<section class="content-panel ld-section"><h2>${t('الإدارة المالية والتحصيل والخزينة', 'Finance, collections and treasury')}</h2><div class="fw-actions" ${tab==='work'?'hidden':''}><label>${t('الشركة القانونية', 'Legal company')}<select class="input" id="ld-company">${opts(cap.companies.map(company=>({...company,name:[t(company.arabicName||company.englishName,company.englishName||company.arabicName),company.tradeLicenseNumber].filter(Boolean).join(' — ')})), co)}</select></label>${btn('reload', t('تحديث', 'Refresh'))}</div>${renderNavigation()}<p id="ld-notice" role="status" aria-live="polite">${e(notice)}</p>${registerContent.includes('data-ft-table')?FinancialTables.search(registerScope()):''}<div id="ld-body">${registerContent}</div><div id="ld-dialog"></div></section>`;
    }
    function dialog(title, key, fields, extra = '') { document.querySelector('#ld-dialog').innerHTML = '<h3>' + e(title) + '</h3>' + form(key, title, fields, undefined, null, extra).replace('<details class="ld-form-section"', '<details open class="ld-form-section"'); bindForms(); document.querySelector('#ld-dialog').scrollIntoView({ block: 'nearest' }); }
    const serialize = form => {
        const d = Object.fromEntries(new FormData(form));
        form.querySelectorAll('input[type="checkbox"]').forEach(x => {
            if (!['selectedItem', 'voucherId', 'reportCompany'].includes(x.name))
                d[x.name] = x.checked;
        });
        for (const k of Object.keys(d))
            if (k.endsWith('Id') && !d[k])
                delete d[k];
        return d;
    };
    async function refresh() { book = null; await load(); }
    function show(err) { notice = collectionError(err); document.getElementById('ld-notice').textContent = notice; }
    async function submit(form) {
        const key = form.dataset.ldForm, d = serialize(form), fd = new FormData(form);
        drafts[key] = { ...d };
        let endpoint = '', payload = d, refreshAfter = true, httpMethod = 'POST';
        const date = d.effectiveOn || now();
        if (key === 'intercompany') {
            endpoint = 'intercompany';
            payload = { ...d, companyId: co };
        }
        if (key === 'intercompany-deposit') {
            endpoint = 'intercompany/' + selected + '/deposit';
        }
        if (key === 'bank-statement') {
            endpoint = 'bank-statements';
            payload = { ...d, companyId: co };
        }
        if (key === 'statement-match') {
            const st = report.statement;
            if (st.card_id) {
                endpoint = 'card-statements/' + st.id + '/match';
                payload = { pairs: [{ lineId: d.lineId, ...(d.entryId.startsWith('voucher:') ? { voucherId: d.entryId.slice(8) } : { chargeId: d.entryId }) }] };
            }
            else {
                endpoint = 'bank-statement-lines/' + d.lineId + '/match';
                payload = { entryId: d.entryId };
            }
        }
        if (key === 'credit-apply') {
            endpoint = 'credits/apply';
            payload = { ...d, companyId: co };
        }
        if (key === 'item-edit') {
            endpoint = 'items/' + selected;
            httpMethod = 'PATCH';
            payload = { ...book.finance_items.find(i => i.id === selected).details, ...d, priority: Number(d.priority) };
        }
        if (key === 'adopt') {
            endpoint = 'invoices/adopt';
        }
        if(key==='site'){
            endpoint='custody/sites';
            payload={...d,companyIds:fd.getAll('companyIds'),unitIds:fd.getAll('unitIds')};
            if(payload.companyIds.length===book.custodyRouting.setup.companies.length)payload.includeFuture=true;
            if(!payload.substituteUntil)delete payload.substituteUntil;
        }
        if (key === 'route') {
            endpoint = 'custody/routes';
            payload = { ...d, companyId: co };
            if (!payload.untilOn)delete payload.untilOn;
            if(!payload.substituteUntil)delete payload.substituteUntil;
        }
        if (key === 'receive') {
            endpoint = 'custody/handovers/' + selected + '/receive';
        }
        if (key === 'deposit') {
            endpoint = 'deposits';
            payload = await depositData(form);
        }
        if (key === 'deposit-confirm') {
            endpoint = 'deposits/' + selected + '/confirm';
        }
        if (key === 'document') {
            const file = fd.get('file');
            if (!file || !file.size || file.size > 10 * 1024 * 1024)
                throw Error('invalidFile');
            const bytes = new Uint8Array(await file.arrayBuffer());
            let binary = '';
            for (const b of bytes)
                binary += String.fromCharCode(b);
            await ABCentral.api('documents', 'POST', { companyId: co, category: 'other', title: d.title, date: d.date, name: file.name, mime: file.type, base64: btoa(binary) });
            notice = t('رُفع إلى الأرشيف الخاص؛ حالة الفحص محفوظة فعلياً.', 'Uploaded to private archive; actual scan state is retained.');
            drafts[key] = {};
            await refresh();
            return;
        }
        if(['voucher','refund','pv-edit'].includes(key)){
            endpoint='vouchers/save';
            const {bankAccountId,chequeNumber,written,dueOn,documentVersionId,bankStopConfirmed,...manual}=d;
            payload={cheque:{bankAccountId,chequeNumber,issuedOn:written,dueOn,documentVersionId}};
            if(key==='voucher')payload.manual={...manual,companyId:co};
            else if(key==='refund'){
                const row=book.refunds.find(r=>r.id===selected);
                payload.refund={companyId:co,receiptId:row.id,amount:row.amount,issuedOn:d.issuedOn};
            }else{
                const row=book.pv.rows.find(r=>r.id===selected);
                payload.existing={id:row.id,revision:row.revision,bankStopConfirmed};
                if(row.type==='Manual')payload.manual={...manual,companyId:row.companyId,currency:row.currency,customerId:row.customerId||undefined};
            }
            preview=null;
        }
        if(key==='pv-reject'){
            endpoint='vouchers/'+selected+'/reject';
            payload={reason:d.reason,revision:book.pv.rows.find(r=>r.id===selected).revision};
            preview=null;
        }
        if(key==='delivery')endpoint='vouchers/'+selected+'/delivery';
        if(key==='approval')return pvPreview(fd.getAll('voucherId'));
        if (key === 'settle') {
            endpoint = 'vouchers/' + selected + '/settle';
        }
        if (key === 'cancel-voucher') {
            preview=null;endpoint = 'vouchers/' + selected + '/cancel';
        }
        if (key === 'fund') {
            endpoint = 'funds';
            payload = { ...d, companyId: co };
        }
        if (key === 'fund-count') {
            endpoint = 'funds/' + selected + '/count';
        }
        if (key === 'fund-count-settle') {
            endpoint = 'funds/' + selected + '/counts/' + d.countId + '/settle';
            delete payload.countId;
        }
        if (key === 'fund-spend') {
            endpoint = 'funds/' + selected + '/spend';
        }
        if (key === 'central-deposit-post') {
            endpoint = 'journals/' + selected + '/post';
            payload = {};
        }
        if (key === 'central-fund-deposit') {
            endpoint = 'funds/central/deposit';
            payload = {...d,fundId:selected};
        }
        if (key === 'fund-refill') {
            endpoint = 'funds/' + selected + '/refill';
        }
        if (key === 'card') {
            endpoint = 'cards';
            payload = { ...d, companyId: co, dueDay: Number(d.dueDay) };
        }
        if (key === 'card-charge') {
            endpoint = 'cards/' + selected + '/charges';
            const splits = [];
            for (let i = 0; form.elements['splitCompany' + i]; i++) {
                if (!fd.get('splitCompany' + i))
                    continue;
                const row = { companyId: fd.get('splitCompany' + i), itemId: fd.get('splitItem' + i), amount: fd.get('splitAmount' + i) };
                for (const [prop, name] of [['customerId', 'splitCustomer'], ['vehicleId', 'splitVehicle'], ['invoiceId', 'splitInvoice'], ['dueToAccountId', 'splitDueTo'], ['issuerDueFromAccountId', 'splitDueFrom']])
                    if (fd.get(name + i))
                        row[prop] = fd.get(name + i);
                splits.push(row);
            }
            payload = { amount: d.amount, paidOn: d.paidOn, reference: d.reference, beneficiary: d.beneficiary, splits };
            if (d.documentVersionId)
                payload.documentVersionId = d.documentVersionId;
        }
        if (key === 'card-statement') {
            endpoint = 'cards/' + selected + '/statements';
            payload = { periodFrom: d.periodFrom, periodTo: d.periodTo, openingBalance: d.openingBalance, closingBalance: d.closingBalance, documentVersionId: d.documentVersionId, lines: FinancePolicy.parseCsv(d.csv).map(r => ({ date: r.date, amount: r.amount, reference: r.reference })) };
        }
        if (key === 'card-vouchers') {
            endpoint = 'card-statements/' + report.statement.id + '/vouchers';
        }
        if (key === 'card-link') {
            endpoint = 'card-splits/' + selected + '/invoice';
        }
        if (key === 'cheque-resolve') {
            const r = book.receipts.find(r => r.id === selected), batch = await api('receipt-batches/' + r.batch_id);
            endpoint = 'cheques/' + batch.chequeId + '/resolve';
        }
        if (key === 'invoice-correct') {
            endpoint = 'invoices/' + selected + '/correct';
        }
        if (key === 'journal') {
            endpoint = 'journals';
            const lines = [];
            for (let i = 0; form.elements['chart' + i]; i++)
                if (fd.get('chart' + i))
                    lines.push({ chartId: fd.get('chart' + i), debit: fd.get('debit' + i), credit: fd.get('credit' + i) });
            payload = { companyId: co, currency: d.currency, effectiveOn: d.effectiveOn, reason: d.reason, ...(d.costCentreId?{costCentreId:d.costCentreId}:{}), lines };
        }
        if (key === 'cash-funding-post') {
            if(!d.confirmCashHandover)throw Error('cashHandoverConfirmationRequired');
            endpoint = 'journals/' + selected + '/post';
            payload = {confirmCashHandover:d.confirmCashHandover,documentVersionId:d.documentVersionId};
        }
        if (key === 'journal-reverse') {
            endpoint = 'journals/' + selected + '/reverse';
        }
        if (key === 'account') {
            endpoint = 'accounts';
            payload = { ...d, scope:d.bankAccountId?'company':d.scope||'company', companyIds: [co], eliminate: d.eliminate };
        }
        if (key === 'item') {
            endpoint = 'items';
            payload = { ...d, companyIds: [co], priority: Number(d.priority), annualMonth: Number(d.annualMonth), active: true, methods: ['manual', 'automatic', 'bulk'] };
        }
        if(key==='work-tax'){
            endpoint='work-amount/tax-policy';
            if(!confirm(t('اعتماد النطاق المحدد للفواتير الجديدة فقط؟','Approve this scope for new invoices only?')))return;
            payload={definitionId:d.definitionId,companyIds:fd.getAll('companyIds'),revision:book.workTax.revision,confirm:true};
        }
        if(key==='group-cash-funds'){
            endpoint='funds/group-defaults';
            payload={...d,currency:String(d.currency).trim().toUpperCase(),companyIds:fd.getAll('companyIds')};
            drafts[key]=payload;
        }
        if (key === 'config'||key==='config-group') {
            const choices={...d,depositDays:Number(d.depositDays),workdays:d.workdays.split(/[,،\s]+/).filter(Boolean).map(Number),
                holidays:d.holidays.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)};
            if(key==='config-group'){
                endpoint='configuration/group';
                payload={...choices,applyToAll:true};
                const draft=await api('configuration/group-preview?'+new URLSearchParams({companyId:co,draft:JSON.stringify(choices)}));
                if(!confirm([t('تطبيق العهدة والتقويم على جميع الشركات الحالية والجديدة مع إبقاء بنك كل شركة؟','Apply custody and calendar settings to all current and future companies and keep each company’s bank?'),
                    differencesText(draft.differences)].filter(Boolean).join('\n\n')))return;
            }else{
                endpoint='configuration';
                payload={...choices,companyId:co};
            }
        }
        if(key==='config-bank'){endpoint='configuration/bank';payload={companyId:co,depositBankAccountId:d.depositBankAccountId||null};}
        if(key==='config-inherit'){
            if(!confirm(t('استبدال استثناء العهدة والتقويم بافتراضيات المجموعة لهذه الشركة؟','Replace this company’s custody and calendar exception with group defaults?')))return;
            endpoint='configuration/inherit';payload={companyId:co};
        }
        if(key==='account-group-prepare'){endpoint='accounts/prepare-group';payload={};}
        if (key === 'report') {
            drafts.report = { ...d, companies: fd.getAll('reportCompany').join(',') || co };
            await loadReport('json', 0);
            return;
        }
        if (key === 'closing-review') {
            report = await api('closing-review?' + new URLSearchParams({ companyId: co, month: d.month }));
            render();
            return;
        }
        if (key === 'import-preview') {
            const company=co,type=importType;
            const file = fd.get('file');
            if (!file || !file.size)throw Error('invalidFile');
            if(ABCentral.actor?.roleId!=='owner'||ABCentral.viewAs)throw Error('ownerOnly');
            if(file.size>5e6||/\.(mdb|accdb)$/i.test(file.name)){
                importSourceStatus=await DataImportUI.uploadLargeSource(type,[file],(done,total)=>{form.querySelector('[role=status]')?.replaceChildren(t('الرفع: ','Upload: ')+Math.floor(done/total*100)+'%');});
                if(company!==co||type!==importType)return;
                notice=t('اكتمل رفع المصدر فقط. لم تتم معاينة السجلات أو ترحيلها.','Source upload complete only. Records have not been previewed or posted.');
                render();return;
            }
            const bytes = new Uint8Array(await file.arrayBuffer());
            let raw = '';
            for (const b of bytes)
                raw += String.fromCharCode(b);
            if(company!==co||type!==importType)return;
            const path=type==='invoice'?'invoice-imports':'accounting-imports';
            const extra=type==='invoice'?{mapping:Object.fromEntries(importFields.filter(k=>k!=='oldNumber'||d[k]&&d[k]!=='oldNumber').map(k=>[k,d[k]||'']))}:{type};
            const result=await api(path,'POST',{companyId:co,name:file.name,
                format:file.name.toLowerCase().endsWith('.xlsx')?'xlsx':'csv',base64:btoa(raw),...extra},form._key??=crypto.randomUUID());
            if(type!==importType)return;
            importJob=result;
            render();
            return;
        }
        if (!endpoint)
            throw Error('unsupportedAction');
        const result = await api(endpoint, httpMethod, payload, form._key ??= crypto.randomUUID());
        notice = key==='route'?t('تم حفظ مسار التسليم','Custody route saved'):
            t('تم الحفظ في قاعدة البيانات المركزية.', 'Saved in the central database.');
        if(key==='deposit')notice=label(result.slipStatus)+' · '+label('awaitingBank');
        if (result.receipts)
            notice += ' ' + t('عدد السندات: ', 'Receipts: ') + result.receipts.length;
        drafts[key] = {};
        if (refreshAfter)
            await refresh();
    }
    function siteField(sites=[]){
        return sites.length?[f('siteId','موقع القبض الفعلي للنقد','Actual cash collection site','select',
            sites.find(x=>x.home)?.id||'',sites,false)]:[];
    }
    function bindCashSite(dialog,fixedCompanyId){
        const company=dialog.querySelector('[name=companyId]');
        const anchor=(company||dialog.querySelector('[name=receivedOn]')).closest('label');
        const form=anchor.closest('form');
        let version=0;
        const loadSites=async()=>{
            const id=fixedCompanyId||company.value,token=++version;
            form.querySelector('[name=siteId]')?.closest('label')?.remove();
            if(!id)return;
            const actor=ABCentral.actor.id;
            try{
                const sites=await ABCentral.api('ledger/custody/sites?companyId='+encodeURIComponent(id));
                if(token===version&&dialog.isConnected&&actor===ABCentral.actor?.id&&(!dialog.dataset.wa||form.elements.method?.value==='cash'&&anchor.isConnected&&!form.elements.siteId))
                    anchor.insertAdjacentHTML('afterend',siteField(sites).map(x=>field(x,'pending')).join(''));
            }catch(err){
                const error=form.querySelector('[role=alert],[data-result]');
                if(error&&token===version)error.textContent=message(err.message);
            }
        };
        if(company)company.addEventListener('change',loadSites);
        if(fixedCompanyId||company?.value)void loadSites();
    }
    function siteCashTable(funds=[]){
        return funds.map(fund=>{
            const money=x=>e(WorkspaceUI.formatNumber(x)+' '+fund.currency);
            return '<h3>'+t('صندوق موقع التحصيل','Collection site till')+' · '+e(fund.name)+'</h3>'+
                WorkspaceUI.responsiveTable([t('الشركة المالكة','Owning company'),t('في الصندوق','In till'),t('لدى المحصلين','With collectors')],
                    fund.companies.map(row=>[e(t(row.nameAr,row.nameEn)),money(row.balance),money(row.withCollectors)]))+
                '<p><strong>'+t('إجمالي الصندوق للشركات المصرح بها','Till total for authorized companies')+' · '+money(fund.total)+'</strong></p>';
        }).join('');
    }
    function siteSetup(setup){
        if(!setup)return '';
        const latest=[...new Map(setup.assignments.map(a=>[a.siteId,a])).values()];
        const boxes=(key,title,rows)=>'<fieldset class="full"><legend>'+title+'</legend>'+rows.map(r=>
            '<label><input type="checkbox" name="'+key+'" value="'+e(r.id)+'"> '+e(r.name)+'</label>').join('')+'</fieldset>';
        const person=id=>setup.people.find(x=>x.id===id)?.name||id;
        const names=a=>a.companyIds.map(id=>setup.companies.find(x=>x.id===id)?.name||id).join(' · ');
        return '<p>'+t('يشمل اختيار جميع الشركات الشركات الجديدة عند توفر صلاحيات المستلم.','Selecting all companies includes new companies where the receiver is authorized.')+'</p>'+form('site',t('مواقع التحصيل ومسؤولو الإيداع','Collection sites and deposit officers'),[
            ...(latest.length?[f('previousId','تحديث موقع قائم أو اتركه فارغاً لموقع جديد','Existing site or blank for new site','select','',latest,false)]:[]),
            f('name','اسم موقع التحصيل','Collection site name'),
            f('effectiveOn','سريان التكليف','Effective date','date',setup.date),
            f('receiverId','مسؤول الاستلام والإيداع','Receiver and depositor','select','',setup.people),
            f('substituteId','البديل المؤقت','Temporary substitute','select','',setup.people,false),
            f('substituteUntil','آخر يوم للإنابة','Last day of substitution','date','',null,false)
        ],t('حفظ التكليف','Save assignment'),null,
            boxes('companyIds',t('الشركات المخدومة','Companies served'),setup.companies)+
            boxes('unitIds',t('وحدات العمل التي تستخدم الموقع افتراضياً','Work units defaulting to this site'),setup.units)+
            '<p class="full">'+t('اختر الشركات لتصفية المسؤولين حسب صلاحيات الاستلام والإيداع. يبدأ البديل يوم السريان. يحل التكليف الجديد محل السابق من تاريخه.','Choose companies to filter eligible receivers. Substitution starts on the effective date. A new assignment replaces the prior one from that date.')+'</p>'+
            '<p class="full" role="alert" data-custody-form-error></p>')+
            (latest.length?WorkspaceUI.responsiveTable([t('الموقع','Site'),t('الشركات','Companies'),t('السريان','Effective'),t('المسؤول','Receiver'),t('البديل حتى','Substitute until')],
                setup.assignments.map(a=>[e(a.name),e(names(a)),e(a.effectiveOn),e(person(a.receiverId)),a.substituteId?e(person(a.substituteId)+' · '+a.substituteUntil):'—'])):'');
    }
    function bindSite(form){
        const setup=book.custodyRouting.setup,controls=form.elements;
        const filter=()=>{
            const companies=new FormData(form).getAll('companyIds');
            const people=setup.people.filter(x=>companies.every(id=>x.companies.includes(id)));
            controls.receiverId.innerHTML=opts(people,controls.receiverId.value);
            controls.substituteId.innerHTML=opts(people.filter(x=>x.id!==controls.receiverId.value),controls.substituteId.value);
            controls.substituteUntil.required=!!controls.substituteId.value;
        };
        form.onchange=ev=>{
            if(ev.target.name==='previousId'){
                const a=setup.assignments.find(x=>x.id===ev.target.value);
                controls.namedItem('name').readOnly=!!a;
                controls.namedItem('name').value=a?.name||'';
                for(const box of form.querySelectorAll('[type=checkbox]'))box.checked=!!a?.[box.name].includes(box.value);
                controls.effectiveOn.value=setup.date;
                controls.substituteUntil.value='';
                filter();
                controls.receiverId.value=a?.receiverId||'';
                controls.substituteId.value='';
            }
            filter();
        };
        filter();
    }
    function custodyPanel(){
        const routing=book.custodyRouting;
        const person=id=>book.users.find(user=>user.id===id)?.name||id;
        const company=cap.companies.find(company=>company.id===co);
        const companyName=[t(company?.arabicName,company?.englishName),company?.tradeLicenseNumber].filter(Boolean).join(' — ');
        const recipients=book.custodyRecipients.map(r=>({...r,name:t(r.nameAr,r.nameEn)}));
        const routeForm=form('route',t('إعداد مسار تسليم العهدة','Configure custody route'),[
            f('senderId','المسلّم','Sender','select','',users()),
            f('receiverId','المستلم','Receiver','select','',recipients),
            f('effectiveOn','تاريخ السريان','Effective date','date',now()),
            f('untilOn','نهاية المسار (اختياري)','Route end (optional)','date','',null,false),
            f('substituteId','مستلم بديل مؤقت','Temporary substitute','select','',recipients,false),
            f('substituteUntil','نهاية البديل','Substitute end','date','',null,false)
        ],undefined,'configure');
        const routeRows=routing.routes.map(row=>({...row,company:companyName,sender:person(row.sender_id),receiver:person(row.receiver_id)}));
        const receiver=recipients.find(row=>row.id===routing.receiverId);
        const identity='<p>'+e(t('المسلّم','Sender')+': '+person(routing.senderId))+'</p><p role="status">'+
            e(receiver?t('المستلم','Receiver')+': '+receiver.name:message(routing.reason))+'</p>';
        const sites=routing.handoverSites||[];
        const request=receiver||sites.length?form('handover',t('طلب تسليم من عهدتي','Request handover from my custody'),[
            ...(sites.length?[f('siteId','موقع القبض أو اتركه فارغاً للعهدة القديمة','Cash site or blank for legacy custody','select',
                sites.find(x=>routing.balances.some(r=>r.siteId===x.id&&!r.depositable)&&x.receiverId!==routing.senderId)?.id||sites.find(x=>x.home)?.id||sites[0].id,sites,false)]:[]),
            f('kind','وسيلة التسليم','Handover method','select','cash',choice(['cash','cheque'])),
            f('amount','مبلغ التسليم','Handover amount'), f('currency','العملة','Currency','text','AED')
        ],t('إرسال طلب التسليم','Send handover request'),'hand_over',
        '<p class="full" data-handover-balance role="status"></p><div class="full" data-handover-blocker></div>'):'';
        const held=book.vehicleFundingCustody||[];
        const headers=[t('المستلم','Recipient'),t('الشركة','Company'),t('رقم الطلب','Request number'),t('مرجع الصرف','Disbursement reference'),t('المتبقي','Outstanding')];
        const financing=held.length?'<section class="vehicle-funding-custody"><h3>'+t('عهد تمويل المركبات غير المسوّاة','Outstanding vehicle funding custody')+'</h3>'+
            '<p>'+t('تُسوّى من ملف المركبة. لا تدخل ضمن مبالغ تحصيل العملاء.','Settle from the vehicle record. These balances are separate from customer collections.')+'</p>'+
            WorkspaceUI.responsiveTable(headers,held.map(x=>[e(t(x.receiverAr,x.receiverEn)||'—'),e(t(company?.arabicName,company?.englishName)||companyName),e(x.requestNumber),
              '<bdi>'+e(x.reference)+'</bdi>','<bdi>'+e(WorkspaceUI.formatNumber(x.amount)+' '+x.currency)+'</bdi>']))+'</section>':'';
        return financing+siteCashTable(routing.siteFunds)+siteSetup(routing.setup)+table(book.custody,['holder_id','kind','amount','currency'])+routeForm+
            (allowed('configure')?table(routeRows,['company','sender','receiver','effective_on','until_on','status']):'')+
            (allowed('hand_over')?(sites.length?'':identity)+request:'')+
            (allowed('deposit')?btn('tab',t('انتقل إلى الإيداعات','Go to deposits'),'deposits'):'')+
            table(book.finance_custody_transfers,['requestNumber','requestCreatedTime','receiptConfirmedTime','receiver','amount','actual','currency','status'],
                row=>btn('handover-details',t('عرض الطلب','View request'),row.id)+
                    (row.status==='Pending'&&row.receiver_id===routing.senderId&&allowed('receive')?
                        btn('receive',t('تأكيد الاستلام بعد التسليم الفعلي','Confirm receipt after physical handover'),row.id):''));
    }
    const handoverAttempts=new Map();
    function bindHandover(form){
        const companyId=co,sender=book.custodyRouting.senderId,key=actor+':'+co;
        const button=form.querySelector('[type=submit]'),status=form.querySelector('[data-custody-form-error]');
        const blocker=form.querySelector('[data-handover-blocker]');
        const controls=[form.elements.amount,form.elements.currency,form.elements.kind,form.elements.siteId].filter(Boolean);
        let operation=handoverAttempts.get(key),saving=false;
        const showBlocker=id=>{
            blocker.replaceChildren();
            if(!id)return;
            blocker.append(document.createTextNode(message('handoverPending')+' '+id+' '));
            const view=document.createElement('button');
            view.type='button';view.className='secondary-btn';view.textContent=t('عرض الطلب','View request');
            view.onclick=()=>openHandover(id).catch(show);
            blocker.append(view);
        };
        const update=()=>{
            const currency=form.elements.currency.value.trim().toUpperCase(),kind=form.elements.kind.value;
            const site=kind==='cash'&&book.custodyRouting.handoverSites?.find(x=>x.id===form.elements.siteId?.value);
            const receiver=site?site.receiverId:book.custodyRouting.receiverId;
            const labelNode=form.elements.siteId?.closest('label');
            if(labelNode)labelNode.hidden=kind!=='cash';
            const own=receiver===sender;

            const total=kind==='cash'&&book.custodyRouting.handoverSites?.length?
                book.custodyRouting.balances.filter(r=>r.currency===currency&&r.siteId===(site?.id||null)).reduce((n,r)=>n+L.units(r.amount),0n):
                book.custody.filter(r=>r.holder_id===sender&&r.currency===currency&&r.kind===kind).reduce((sum,r)=>sum+L.units(r.amount),0n);
            const noLegacyCash=kind==='cash'&&book.custodyRouting.handoverSites?.length&&!site&&!total;
            button.disabled=!operation&&(!receiver||own||!!noLegacyCash);
            const open=book.finance_custody_transfers.filter(r=>r.sender_id===sender&&r.currency===currency&&r.status==='Pending');
            const pending=open.filter(r=>r.kind===kind&&(!book.custodyRouting.handoverSites?.length||(r.details?.siteId||null)===(site?.id||null))).reduce((sum,r)=>sum+L.units(r.amount),0n);
            form.querySelector('[data-handover-balance]').textContent=(own?t('أودع تحصيلاتك مباشرة من الإيداعات','Deposit your own collections directly'):
                receiver?t('المستلم','Receiver')+' '+(book.users.find(u=>u.id===receiver)?.name||receiver):message(site?'siteReceiverDenied':'custodyRouteRequired'))+' · '+[
                [t('إجمالي العهدة','Total custody'),total],[t('قيد التسليم','Pending handover'),pending],
                [t('المتاح','Available'),total>pending?total-pending:0n]
            ].map(([label,amount])=>label+' '+WorkspaceUI.formatNumber(L.money(amount))+' '+currency).join(' · ');
            showBlocker(operation?null:open[0]?.id);
            return open[0]||own||!receiver||noLegacyCash;
        };
        const uncertain=()=>{status.textContent=t('لم يتأكد إرسال الطلب. أعد المحاولة للتحقق من الطلب نفسه.','Request unconfirmed. Retry to verify the same request.');};
        if(operation){
            for(const control of controls){control.value=operation[control.name];control.disabled=true;}
            uncertain();
        }
        update();
        form.oninput=()=>{status.textContent='';update();};
        form.onchange=update;
        form.onsubmit=async event=>{
            event.preventDefault();
            if(saving)return;
            if(update()&&!operation)return;
            if(!operation){
                const {amount,currency,kind}=serialize(form);
                if(!/^\d{1,15}(\.\d{1,3})?$/.test(amount)||L.units(amount)<=0n){status.textContent=message('invalidAmount');return;}
                const siteId=kind==='cash'&&form.elements.siteId?.value;
                operation={companyId,...(siteId?{siteId,receiverId:book.custodyRouting.handoverSites.find(x=>x.id===siteId).receiverId}:{}),currency:currency.trim().toUpperCase(),kind,amount:L.money(L.units(amount)),requestId:crypto.randomUUID()};
            }
            const attempt=operation,wasUncertain=handoverAttempts.has(key);
            handoverAttempts.set(key,attempt);
            saving=true;button.disabled=true;button.textContent=t('جارٍ الحفظ…','Saving…');
            controls.forEach(control=>control.disabled=true);
            try{
                let saved;
                try{
                    saved=await api('custody/handovers','POST',attempt,attempt.requestId,{timeoutMs:15000,control:false});
                }catch(error){
                    if(error.status&&error.status<500&&!(wasUncertain&&[401,403,429].includes(error.status)))throw error;
                    saved=await api('custody/handovers/'+attempt.requestId,'GET',undefined,undefined,{timeoutMs:5000,control:false}).catch(()=>null);
                    if(!saved){uncertain();return;}
                }
                handoverAttempts.delete(key);operation=null;
                if(!form.isConnected||co!==companyId)return;
                const row={...saved,requestNumber:saved.id,sender_id:saved.senderId,receiver_id:saved.receiverId};
                book.finance_custody_transfers=[row,...book.finance_custody_transfers.filter(item=>item.id!==row.id)];
                notice=[t('تم حفظ طلب التسليم','Handover request saved'),saved.number,WorkspaceUI.formatNumber(saved.amount)+' '+saved.currency,
                    label(saved.status==='Pending'?'AwaitingReceipt':saved.status)].join(' · ');
                render();
                await refresh();
            }catch(error){
                handoverAttempts.delete(key);operation=null;
                status.textContent=collectionError(error);
                showBlocker(error.fields?.requestId);
            }finally{
                saving=false;
                if(form.isConnected){
                    controls.forEach(control=>control.disabled=handoverAttempts.has(key));
                    button.disabled=false;button.textContent=t('إرسال طلب التسليم','Send handover request');
                }
            }
        };
    }
    async function openHandover(id){
        const row=await api('custody/handovers/'+id);
        collectionDialog(t('طلب التسليم','Handover request')+' '+row.number,
            '<p>'+e([WorkspaceUI.formatNumber(row.amount)+' '+row.currency,label(row.status==='Pending'?'AwaitingReceipt':row.status)].join(' · '))+'</p>'+
            (row.links.length?registerTable([t('سند القبض','Receipt'),t('المبلغ المسلّم','Handed over'),t('الفواتير','Invoices')],
                row.links.map(link=>[e(link.receipt_number),e(WorkspaceUI.formatNumber(link.amount)),e(link.invoices.join('، '))])):''));
    }
    function registerState(screen){
        if(!collectionScreens.has(screen))collectionScreens.set(screen,{query:'',paid:false});
        return collectionScreens.get(screen);
    }
    async function loadCollectionRegister(screen,state){
        const request=state.request=(state.request||0)+1;
        const requestEpoch=state.requestEpoch=epoch;
        try{
            if(!state.preferences){
                state.preferences=await api('collection-register/preferences?screen='+screen);
                state.companyIds=[...state.preferences.companyIds];
            }
            const query=new URLSearchParams({screen,...(state.companyIds.length?{companies:state.companyIds.join(',')}:{})});
            const data=await api('collection-register?'+query);
            if(request!==state.request)return;
            state.data=data;
            state.error='';
        }catch(error){
            if(request===state.request&&error.message!=='staleSession')state.error=message(error.message);
        }
        if(request===state.request&&requestEpoch===epoch&&tab===screen&&app.state.currentPage==='financialManagement')drawCollectionRegister(screen);
    }
    const registerButton=(action,title,id='')=>`<button class="${action==='pay'?'primary-btn':'ghost-btn'}" type="button" data-cr="${action}" data-id="${e(id)}">${e(title)}</button>`;
    const registerTable=(heads,rows)=>`<div class="table-wrap"><table class="data-table"><thead><tr>${heads.map(h=>'<th scope="col">'+e(h)+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="'+heads.length+'">'+t('لا توجد نتائج','No results')+'</td></tr>'}</tbody></table></div>`;
    const balanceFields=['amount','paid','discounts','outstanding'];
    const balanceHeads=()=>[t('إجمالي الفواتير','Invoiced'),t('المحصّل على الفواتير','Collected against invoices'),t('الخصومات','Discounts'),t('المتبقي','Outstanding')];
    const sumRows=rows=>balanceFields.map(field=>L.money(rows.reduce((sum,row)=>sum+L.units(row[field]),0n)));
    const amountCells=rows=>sumRows(rows).map(x=>e(WorkspaceUI.formatNumber(x)));
    const nameOf=(state,id)=>{const row=state.preferences?.companies.find(company=>company.id===id);return row?t(row.nameAr||row.nameEn,row.nameEn||row.nameAr):'';};
    const accountKey=row=>[row.customerId,row.companyId,row.currency].join(':');
    const paymentTitle=()=>t('تحصيل','Collect');
    const plateOf=row=>row.vehicleId?row.plate||'#'+(row.vehicleNumber||'—'):t('بدون مركبة','No vehicle');
    const dueState=(row,date)=>L.units(row.outstanding)===0n?'settled':row.dueOn<date?'late':row.dueOn===date?'today':'future';
    const dueBadge=state=>`<span class="cr-due cr-due-${state}">${e(t(...{
        settled:['مسددة','Settled'],late:['متأخرة','Overdue'],today:['تستحق اليوم','Due today'],future:['لم يحن موعدها','Not yet due']
    }[state]))}</span>`;
    const crItem=row=>t(row.itemNameAr,row.itemNameEn);
    function collectionAccountsFor(state){
        const groups=new Map(),query=state.query.trim().normalize('NFKC').toLowerCase()
            .replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776));
        for(const row of state.data.rows){
            if(row.cancelled)continue;
            const key=accountKey(row);
            if(!groups.has(key))groups.set(key,[]);
            groups.get(key).push(row);
        }
        return [...groups].filter(([,rows])=>(state.paid||rows.some(row=>L.units(row.outstanding)>0n))&&(!query||
            rows.some(row=>[row.customerName,row.customerNumber,row.plate,row.invoiceNumber].some(v=>String(v||'').normalize('NFKC').toLowerCase().includes(query)))));
    }
    function collectionRegister(screen){
        const state=registerState(screen);
        const viewEpoch=epoch;
        // Switching companies invalidates in-flight reads. A request from that
        // previous view must not keep the current register in its loading state.
        if(!state.data&&state.requestEpoch!==viewEpoch)queueMicrotask(()=>{
            if(epoch===viewEpoch&&tab===screen&&app.state.currentPage==='financialManagement'&&state.requestEpoch!==viewEpoch)
                void loadCollectionRegister(screen,state);
        });
        return `<section data-collection-register="${screen}">${collectionRegisterContent(screen,state)}</section>`;
    }
    function collectionRegisterContent(screen,state){
        if(state.error)return '<p role="alert">'+e(state.error)+'</p>'+registerButton('retry',t('إعادة المحاولة','Retry'));
        if(!state.data)return '<p role="status">'+t('جارٍ التحميل…','Loading…')+'</p>';
        const companies=state.preferences.companies;
        const controls=`<fieldset><legend>${t('الشركات المصرّح بها','Authorized companies')}</legend>
            <label><input type="checkbox" data-cr-all ${!state.companyIds.length?'checked':''}> ${t('كل الشركات المصرّح بها','All authorized companies')}</label>
            ${companies.map(company=>`<label><input type="checkbox" data-cr-company value="${e(company.id)}" ${state.companyIds.includes(company.id)?'checked':''}> ${e(nameOf(state,company.id))}</label>`).join('')}
            ${registerButton('save-filter',t('حفظ كفلتر افتراضي','Save as default filter'))}
            ${registerButton('restore-filter',t('استعادة الفلتر المحفوظ','Restore saved filter'))}<span role="status" data-cr-status></span></fieldset>`;
        if(screen==='deposits')return controls+'<label>'+t('بحث بالمرجع أو الشركة','Search reference or company')+'<input type="search" class="input" data-cr-search value="'+e(state.query)+'"></label><div data-cr-deposits>'+registerTable([t('الشركة','Company'),t('المرجع','Reference'),t('المبلغ','Amount'),t('العملة','Currency'),t('الحالة','Status')],
            state.data.rows.filter(row=>[row.reference,nameOf(state,row.company_id)].some(x=>String(x).toLowerCase().includes(state.query.trim().toLowerCase()))).map(row=>[nameOf(state,row.company_id),row.reference,row.amount,row.currency,label(row.status)].map(e)))+'</div>';
        const groups=collectionAccountsFor(state), totals=new Map();
        for(const [,rows] of groups){const currency=rows[0].currency;totals.set(currency,[...(totals.get(currency)||[]),...rows]);}
        const accountRows=groups.map(([key,rows])=>{
            const row=rows[0],open=rows.filter(invoice=>L.units(invoice.outstanding)>0n);
            return [e(row.customerNumber),registerButton('account',row.customerName,key),e(nameOf(state,row.companyId)),e(row.currency),...amountCells(rows),
                (open.length?[...new Set(open.map(invoice=>dueState(invoice,state.data.asOf)))]:['settled']).map(dueBadge).join(' '),
                state.data.collectCompanies.includes(row.companyId)&&open.some(invoice=>invoice.collectible)?registerButton('pay',paymentTitle(),key):''];
        });
        return controls+`<div class="fw-actions">
            <label>${t('بحث باسم العميل أو رقم الملف أو اللوحة أو الفاتورة','Search customer, file, plate or invoice')} <input class="input" type="search" data-cr-search value="${e(state.query)}"></label>
            <label><input type="checkbox" data-cr-paid ${state.paid?'checked':''}> ${t('عرض المسددة','Show settled')}</label></div><div data-cr-accounts>`+
            registerTable([t('رقم الملف','File number'),t('العميل','Customer'),t('الشركة','Company'),t('العملة','Currency'),...balanceHeads(),t('الاستحقاق','Due'),t('الإجراء','Action')],
                [...accountRows,...[...totals].map(([currency,rows])=>['',e(t('الإجمالي','Total')),'',e(currency),...amountCells(rows),'',''])])+
            '</div>'+(state.receiptResult?.length?'<div class="ld-invoice-success" role="status">'+e(t('تم حفظ سند القبض','Receipt saved'))+
                (state.receiptResult.length>1?registerButton('batch',batchNumber(state.receiptResult),state.batchId):state.receiptResult.map(row=>'<p>'+e('#'+row.number+' · '+WorkspaceUI.formatNumber(row.amount)+' '+row.currency+' · '+label(row.state))+' '+
                    registerButton('receipt',t('فتح السند','Open receipt'),row.id)+'</p>').join(''))+'</div>':'')+'<div data-cr-receipts>'+receiptRegister(state)+'</div>';
    }
    // The first numbered line identifies the batch within the company's receipt series.
    function batchNumber(rows){
        return 'RV-'+rows.map(r=>String(r.number)).sort((a,b)=>a.length-b.length||a.localeCompare(b))[0];
    }
    function receiptRegister(state){
        const query=state.query.trim().toLowerCase();
        const batches=new Map();
        for(const r of state.data.receipts){
            const group=batches.get(r.batch_id||r.id)||[];group.push(r);batches.set(r.batch_id||r.id,group);
        }
        const rows=[...batches.values()].map(group=>group.length===1?group[0]:({...group[0],combined:true,
            number:batchNumber(group),lineNumbers:group.map(x=>x.number).join(' / '),amount:L.money(group.reduce((n,x)=>n+L.units(x.amount),0n)),
            plates:[...new Set(group.flatMap(x=>x.plates))],hasVehicle:group.some(x=>x.hasVehicle),
            multipleVehicles:new Set(group.flatMap(x=>x.plates)).size>1,state:group.every(x=>x.state===group[0].state)?group[0].state:'Pending'})).filter(row=>!query||[row.number,row.lineNumbers,row.customerNumber,row.customerName,...(row.plates||[])]
            .some(value=>String(value||'').toLowerCase().includes(query)));
        return '<h3>'+t('سجل سندات القبض','Receipt register')+'</h3>'+
            registerTable([t('رقم السند','Receipt number'),label('customerNumber'),label('customerName'),label('vehicleLabel'),
                t('الشركة','Company'),t('المبلغ','Amount'),t('العملة','Currency'),t('الحالة','Status'),t('الإجراء','Action')],
                rows.map(r=>[[r.number,r.customerNumber,r.customerName,r.multipleVehicles?t('عدة مركبات','Multiple vehicles'):
                    r.hasVehicle?(r.plates||[]).join(' · '):t('بدون مركبة','No vehicle'),nameOf(state,r.company_id),r.amount,r.currency,label(r.state)].map(e),
                    [registerButton(r.combined?'batch':'receipt',t('فتح السند','Open receipt'),r.combined?r.batch_id:r.id)]].flat()));
    }
    function drawCollectionRegister(screen){
        const host=document.querySelector('[data-collection-register="'+screen+'"]');
        if(!host)return;
        if(screen==='deposits'){render();return;}
        host.innerHTML=collectionRegisterContent(screen,registerState(screen));
        bindCollectionRegister();
    }
    function collectionDialog(title,html){
        const dialog=document.createElement('dialog');
        dialog.className='ld-collection-dialog';
        dialog.innerHTML='<form method="dialog"><button type="submit" aria-label="'+t('إغلاق','Close')+'">×</button></form><h3>'+e(title)+'</h3>'+html;
        document.querySelector('.ld-section').append(dialog);
        dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        dialog.showModal();
        return dialog;
    }
    function addDocumentActions(dialog,kind,id,rights){
        const bar=document.createElement('div');
        bar.className='form-actions';
        const status=document.createElement('span');
        status.setAttribute('role','status');
        for(const mode of ['print','export']){
            if(!(mode==='print'?rights.canPrint:rights.canDownload))continue;
            const b=document.createElement('button');
            b.type='button';b.className='secondary-btn';b.dataset.ledgerPdf=mode;
            b.textContent=mode==='print'?t('طباعة','Print'):t('تنزيل PDF','Download PDF');
            b.onclick=async()=>{
                b.disabled=true;status.textContent='';
                const tab=mode==='print'?window.open('about:blank','_blank'):null;
                try{
                    if(mode==='print'&&!tab)throw Error('popupBlocked');
                    if(tab)tab.opener=null;
                    const file=await api('forms/'+kind+'/'+id+'?mode='+mode);
                    if(!dialog.isConnected){tab?.close();return;}
                    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:'application/pdf'}));
                    setTimeout(()=>URL.revokeObjectURL(url),120000);
                    if(tab){
                        tab.onload=()=>{try{tab.focus();tab.print();}catch{/* Native PDF viewer retains its own print command. */}};
                        tab.location.replace(url);
                    }else{
                        const a=document.createElement('a');a.href=url;a.download=kind+'-'+file.number+'.pdf';a.click();
                    }
                }catch{tab?.close();status.textContent=t('تعذّر فتح المستند. تحقق من الصلاحيات والسماح بالنوافذ.','Could not open document. Check permissions and pop-ups.');}
                finally{b.disabled=false;}
            };
            bar.append(b);
        }
        bar.append(status);dialog.append(bar);
    }
    async function openReceiptRegister(id){
        const {record,links}=await api('receivables/source/RV/'+id);
        const attribution=record.attribution;
        const basis={latest_answered_call:t('أحدث مكالمة مجاب عنها','Latest answered call'),
            responsible_collector:t('المحصّل المسؤول عن المتابعة','Collector responsible for follow-up'),
            company_only:t('تحصيل الشركة','Company collection')};
        const credited=attribution&&((getLocale()==='ar'?attribution.nameAr:attribution.nameEn)||attribution.nameAr||attribution.nameEn);
        const dialog=collectionDialog(t('سند قبض','Receipt')+' '+record.number,
            registerTable([t('المبلغ','Amount'),t('الحالة','Status'),t('العميل','Customer')],[[e(WorkspaceUI.formatNumber(record.amount)+' '+record.currency),e(label(record.status)),e(record.customerName)]])+
            (record.createdByName?`<p>${t('أصدر السند','Receipt issued by')} · ${e(record.createdByName)}</p>`:'')+
            (attribution?`<p>${t('سبب احتساب التحصيل','Collection attribution')} · ${e(basis[attribution.basis]||basis.company_only)}
             ${credited?' · '+e(credited):''}${attribution.attemptAt?' · '+e(WorkspaceUI.dateTime(attribution.attemptAt)):''}</p>`:'')+
            registerTable([t('رقم الفاتورة','Invoice number'),label('vehicleLabel'),t('المخصّص','Allocated')],
                links.map(row=>[row.number,row.plate||row.vehicleNumber||t('بدون مركبة','No vehicle'),
                    WorkspaceUI.formatNumber(row.applied)+(row.pending?' · '+t('قيد التحقق','Pending'):'')].map(e))));
        if(record.status==='Cleared'&&record.type==='RV')addDocumentActions(dialog,'receipt',id,record);
    }
    function openCollectionAccount(state,key,rows,vehicle){
        const first=rows[0],groups=new Map();
        for(const row of rows){const id=row.vehicleId||'none';if(!groups.has(id))groups.set(id,[]);groups.get(id).push(row);}
        const eligible=state.data.collectCompanies.includes(first.companyId);
        const shown=vehicle?groups.get(vehicle):rows;
        const canPay=eligible&&shown?.some(row=>row.collectible);
        const dialog=collectionDialog(first.customerNumber+' — '+first.customerName+' · '+nameOf(state,first.companyId)+' · '+first.currency,
            registerTable(balanceHeads(),[amountCells(shown)])+
            (canPay?registerButton('pay',paymentTitle()):'')+
            registerButton('statement',t('كشف الحساب','Statement'))+
            (vehicle?registerTable([t('الفاتورة','Invoice'),t('البند','Item'),...balanceHeads(),t('الاستحقاق','Due'),t('الإجراء','Action')],
                shown.map(row=>[e(row.invoiceNumber),e(crItem(row)),...amountCells([row]),dueBadge(dueState(row,state.data.asOf)),eligible&&row.collectible?registerButton('invoice-pay',paymentTitle(),row.id):''])):
                registerTable([t('المركبة','Vehicle'),...balanceHeads()],[...groups].map(([id,items])=>[registerButton('vehicle',plateOf(items[0]),id),...amountCells(items)]))));
        dialog.querySelectorAll('[data-cr]').forEach(button=>button.onclick=async()=>{
            const id=button.dataset.id;
            if(button.dataset.cr==='vehicle')openCollectionAccount(state,key,rows,id);
            if(button.dataset.cr==='pay'||button.dataset.cr==='invoice-pay')openRegisterPayment(state,shown.filter(row=>!id||row.id===id),id);
            if(button.dataset.cr==='statement'){
                try{
                    const query=new URLSearchParams({companies:first.companyId,customerId:first.customerId,...(vehicle&&vehicle!=='none'?{vehicleId:vehicle}:{})});
                    const result=await api('customer-statement?'+query);
                    const lines=result.rows.filter(row=>row.currency===first.currency&&(!(vehicle==='none')||!row.vehicleId));
                    collectionDialog(t('كشف الحساب','Statement'),registerTable([t('التاريخ','Date'),t('المستند','Document'),t('مدين','Debit'),t('دائن','Credit'),t('الرصيد','Balance')],
                        lines.map(row=>[row.date,row.number||row.type,row.debit,row.credit,row.balance].map(e))));
                }catch(error){collectionDialog(t('كشف الحساب','Statement'),'<p role="alert">'+e(message(error.message))+'</p>');}
            }
        });
    }
    let pvCompanies=null;
    const pvName=x=>t(x?.nameAr||x?.name,x?.nameEn||x?.name);
    const pvStatus=x=>({Pending:t('معلق','Pending'),Approved:t('معتمد','Approved'),Rejected:t('مرفوض','Rejected')})[x];
    const pvType=x=>({Manual:t('يدوي','Manual'),Refund:t('مسترد','Refund'),Linked:t('مرتبط','Linked')})[x];
    const pvBank=r=>[r.bank,r.bankAccountId?.slice(-6)].filter(Boolean).join(' · ');
    function payoutBanks(row){
        const visible=book.banks.filter(b=>!row.companyId||b.companyId===row.companyId);
        const active=visible.filter(b=>b.status==='Active');
        const eligible=active.filter(b=>!row.currency||b.currency===row.currency);
        const reason=!visible.length?(ABCentral.actor.roleId==='owner'?
            t('لا يوجد حساب بنكي مسجل لهذه الشركة. راجع الحسابات البنكية للشركة.','No bank account is registered for this company. Check company bank accounts.'):
            t('لا توجد حسابات ظاهرة ضمن صلاحياتك لهذه الشركة. راجع مسؤول الحسابات.','No company bank accounts are visible to you. Check with the accounts administrator.')):
            !active.length?t('لا يوجد حساب نشط لهذه الشركة.','This company has no active account.'):
            !eligible.length?t('لا يوجد حساب نشط بعملة السند ','No active account in the voucher currency ')+row.currency:'';
        return {eligible,reason};
    }
    function chequeFields(row={}){
        const proof=proofField();
        if(row.documentVersionId&&!docs.some(d=>d.id===row.documentVersionId))
            proof.options=[...docs,{id:row.documentVersionId,name:t('المستند الحالي','Current evidence')}];
        return [f('bankAccountId','الحساب البنكي','Bank account','select','',payoutBanks(row).eligible.map(b=>({...b,name:[b.accountName,b.accountNumber?.slice(-4)||b.id.slice(-6),b.currency].join(' · ')}))),
            f('chequeNumber','رقم الشيك','Cheque number'),f('written','تاريخ تحرير الشيك','Cheque date','date',now()),
            f('dueOn','تاريخ الاستحقاق','Due date','date',now()),proof,
            ...(row.chequeNumber?[f('bankStopConfirmed','أؤكد إيقاف الشيك السابق عند استبداله','I confirm the previous cheque was stopped if replaced','checkbox',false,null,false)]:[])];
    }
    function pvManualFields(edit=false){
        return [...itemFields('payment'),...(!edit?[f('customerId','العميل إن انطبق','Customer if applicable','select','',customers,false)]:[]),
            f('amount','المبلغ','Amount'),...(!edit?[f('currency','العملة','Currency','text','AED')]:[]),
            f('issuedOn','تاريخ السند','Voucher date','date',now()),f('beneficiary','المستفيد','Beneficiary'),f('reason','سبب الصرف','Payment reason')];
    }
    function pvReview(){
        if(!preview)return '';
        const name=id=>pvName(book.pv.companies.find(c=>c.id===id));
        const rows=preview.vouchers;
        const totals=Object.entries(preview.totals).map(([key,total])=>{
            const [company,bank,cur]=key.split(':');
            return [e(name(company)),e(pvBank(rows.find(r=>r.bankAccountId===bank))),e(total+' '+cur)];
        });
        return '<section class="ld-confirm" id="pv-review"><h3>'+t('مراجعة الشيكات','Review cheques')+'</h3>'+
            preview.excluded.map(r=>'<p role="alert">#'+e(r.number)+' · '+e(message(r.code))+'</p>').join('')+
            (rows.length?registerTable([t('الشركة','Company'),t('الحساب','Account'),t('السند','Voucher'),t('المستفيد','Beneficiary'),t('الشيك','Cheque'),t('الاستحقاق','Due'),t('المبلغ','Amount')],
                rows.map(r=>[e(name(r.companyId)),e(pvBank(r)),e(r.number),e(r.beneficiary),e(r.chequeNumber),e(r.dueOn),e(r.amount+' '+r.currency)]))+
                registerTable([t('الشركة','Company'),t('الحساب البنكي','Bank account'),t('الإجمالي','Total')],totals)+
                '<label><input type="checkbox" name="signedEvidence"> '+t('أؤكد مطابقة الشيكات الورقية الموقعة للسندات المعروضة','I confirm the signed paper cheques match the vouchers shown')+'</label>'+
                btn('approval-confirm',t('تأكيد الاعتماد النهائي','Confirm final approval')):'')+'</section>';
    }
    async function pvPreview(ids){
        if(!ids.length)throw Error('selectVouchers');
        preview=await api('vouchers/approval-preview','POST',{ids,explain:true},crypto.randomUUID());
        render();document.querySelector('#pv-review')?.scrollIntoView({block:'center'});
    }
    function voucherPage(){
        if(!book.pv)return '';
        const {companies,rows}=book.pv,owner=ABCentral.actor.roleId==='owner';
        const active=companies.filter(x=>!pvCompanies||pvCompanies.has(x.id));
        const keys=active.map(x=>x.id);
        const filtered=rows.filter(x=>keys.includes(x.companyId));
        const filters='<fieldset class="fw-actions"><legend>'+t('شركات السجل','Register companies')+'</legend>'+
            '<label><input type="checkbox" data-pv-company="all" '+(active.length===companies.length?'checked':'')+'> '+t('الكل','All')+'</label>'+
            companies.map(x=>'<label><input type="checkbox" data-pv-company="'+e(x.id)+'" '+(keys.includes(x.id)?'checked':'')+'> '+e(pvName(x))+'</label>').join('')+'</fieldset>';
        const actions=r=>(owner&&!r.excluded?btn('pv-approve',t('اعتماد','Approve'),r.id):'')+
            (r.editable?btn('pv-edit',r.chequeNumber?t('تعديل','Edit'):t('استكمال السند','Complete voucher'),r.id):'')+
            (r.rejectable?btn('pv-reject',t('رفض','Reject'),r.id):'')+
            (r.cancelRefund?btn('cancel-voucher',t('إلغاء موثّق','Documented cancellation'),r.id):'')+
            (r.reason?'<p>'+e(r.reason)+'</p>':'')+
            (r.status==='Pending'&&r.excluded?'<small>'+e(message(r.excluded))+'</small>':'');
        const grid=FinancialTables.table(registerScope(),['✓',t('رقم السند','Voucher'),label('oldNumber'),t('الشركة','Company'),t('النوع','Type'),t('المستفيد','Beneficiary'),
            t('المبلغ','Amount'),t('الحساب','Account'),t('رقم الشيك','Cheque'),t('الاستحقاق','Due date'),t('الحالة','Status'),t('الإجراءات','Actions')],
            filtered.map(r=>[owner&&!r.excluded?'<input type="checkbox" name="voucherId" aria-label="'+e(r.number)+'" value="'+e(r.id)+'">':'',
                '<span data-ld-voucher-number>'+e(r.number)+'</span>',e(r.oldNumber||'—'),e(pvName(companies.find(x=>x.id===r.companyId))),e(pvType(r.type)),e(r.beneficiary),
                e(WorkspaceUI.formatNumber(r.amount)+' '+r.currency),e(r.bank||'—'),e(r.chequeNumber||'—'),e(r.dueOn||'—'),e(pvStatus(r.status)),actions(r)]),
            {key:'vouchers',columns:[null,'number','oldNumber','company','type','beneficiary','amount','bank','chequeNumber','dueOn','status',null],
             rawRows:filtered,source:'vouchers',endpoint:'ledger/vouchers/register',companyId:keys.join(','),
             canExport:active.length&&active.every(x=>x.export),canPrint:active.length&&active.every(x=>x.print),
             display:(k,v)=>k==='status'?pvStatus(v):k==='type'?pvType(v):v});
        const follow=filtered.filter(r=>r.delivery||r.settle);
        return (allowed('cheques')?form('voucher',t('سند صرف يدوي وشيك','Manual voucher and cheque'),[...pvManualFields(),...chequeFields()],t('حفظ السند والشيك','Save voucher and cheque'),'voucher_create'):'')+
            refundPanel()+filters+'<form data-ld-form="approval">'+grid+
            (owner?'<button type="submit" class="primary-btn">'+t('معاينة المحدد','Preview selected')+'</button>':'')+'</form>'+pvReview()+
            (follow.length?'<h3>'+t('إدارة الشيكات والمطابقة البنكية','Cheque management and bank reconciliation')+'</h3>'+
              registerTable([t('الشركة','Company'),t('السند','Voucher'),t('رقم الشيك','Cheque'),t('المستفيد','Beneficiary'),t('المبلغ','Amount'),t('الإجراء','Action')],
                follow.map(r=>[e(pvName(companies.find(x=>x.id===r.companyId))),e(r.number),e(r.chequeNumber),e(r.beneficiary),e(r.amount+" "+r.currency),r.delivery?btn('delivery',t('توثيق التسليم','Record delivery'),r.id):btn('settle',t('تأكيد صرف البنك','Confirm bank clearing'),r.id)])):'');
    }
    function refundPanel(){
        const rows=(book.refunds||[]).filter(r=>!r.voucherId||r.available);
        if(!rows.length)return '';
        return '<h3>'+t('أموال مستردة للعميل','Refunds to customers')+'</h3>'+
            registerTable([t('العميل','Customer'),t('البند','Item'),t('سند القبض','Receipt'),t('المحصّل','Collected'),
                t('سند الصرف','Payment voucher'),t('الحالة','Status'),t('الإجراء','Action')],
                rows.map(r=>[e(r.customer),e(t(r.nameAr,r.nameEn)),e(r.number),e(WorkspaceUI.formatNumber(r.amount)+' '+r.currency),
                    e(r.voucherNumber||'—'),r.available?t('مستحق للإرجاع','Due for refund'):e(label(r.status||r.state)),
                    r.available&&allowed('voucher_create')&&allowed('cheques')?btn('refund',t('تنظيم سند صرف','Create voucher'),r.id):'']));
    }
    function refundFields(state,first,rows,policy){
        const choices=state.data.refundItems?.[first.companyId]||[];
        if(!choices.length||policy)return '';
        const vehicles=[...new Map(rows.filter(r=>r.vehicleId).map(r=>[r.vehicleId,{id:r.vehicleId,name:plateOf(r)}])).values()];
        return '<details class="full" data-refund-fields><summary>'+t('إضافة فاتورة مبلغ مسترد للعميل','Add refundable invoice')+'</summary>'+
            field(f('refundItemId','البند المسترد','Refundable item','select','',choices.map(x=>({...x,name:t(x.nameAr,x.nameEn)})),false),'cr')+
            (vehicles.length?field(f('refundVehicleId','المركبة أو اتركها فارغة لمبلغ مستقل','Vehicle or blank for no vehicle','select','',vehicles,false),'cr'):'')+
            field(f('refundAmount','صافي المبلغ المسترد','Net refundable amount','text','',null,false),'cr')+
            '<small>'+t('أدخل الصافي بعد تخصيص المستحقات وأي استقطاع معتمد له مستند مستقل. لا يُحسب استقطاع تلقائياً.','Enter the net amount after dues and any separately documented approved deduction. No automatic deduction applies.')+'</small></details>';
    }
    function batchReceipt(state,batchId){
        const rows=state.data.receipts.filter(r=>r.batch_id===batchId);
        if(!rows.length)return;
        const total=rows.reduce((sum,r)=>sum+L.units(r.amount),0n);
        const d=collectionDialog(t('سند قبض مجمّع','Combined receipt')+' · '+rows[0].customerName,
            '<p>'+e(nameOf(state,rows[0].company_id)+' · '+batchNumber(rows))+'</p>'+
            registerTable([t('السطر','Line'),t('البند','Item'),t('المركبة','Vehicle'),t('المبلغ','Amount'),t('الحالة','Status')],
                rows.map(r=>[registerButton('line','#'+r.number,r.id),e(t(r.nameAr,r.nameEn)),e(r.plates.join(' · ')||t('بدون مركبة','No vehicle')),
                    e(WorkspaceUI.formatNumber(r.amount)),e(label(r.state))]))+
            '<strong>'+t('إجمالي القبض','Total received')+' '+e(WorkspaceUI.formatNumber(L.money(total))+' '+rows[0].currency)+'</strong>');
        if(rows.every(r=>r.state==='Cleared'))addDocumentActions(d,'batch',batchId,rows[0]);
        for(const b of d.querySelectorAll('[data-cr=line]'))b.onclick=()=>openReceiptRegister(b.dataset.id);
    }
    function openRegisterPayment(state,matching,invoiceId,snapshot=state.data){
        const policy=snapshot.priorities?.[matching[0]?.companyId];
        if(policy&&invoiceId){collectionDialog(paymentTitle(),'<p>'+e(message('allocationPolicyReview'))+'</p>');return;}
        const rows=matching.filter(row=>row.collectible&&(!policy||policy.itemIds.includes(row.itemId)&&row.dueOn<=snapshot.asOf)),first=rows[0];
        if(policy)rows.sort((a,b)=>policy.itemIds.indexOf(a.itemId)-policy.itemIds.indexOf(b.itemId)||a.dueOn.localeCompare(b.dueOn)||Number(a.invoiceNumber)-Number(b.invoiceNumber));
        if(!first&&policy){collectionDialog(paymentTitle(),'<p>'+t('لا توجد مستحقات مشمولة بالأولويات.','No eligible dues in the active policy.')+'</p>');return;}
        if(!first)return;
        const key=rows.map(row=>row.id).join(':');
        const saved=state.pendingPayment;
        if(saved&&saved.key!==key){collectionDialog(paymentTitle(),'<p>'+t('أعد فتح المستحقات نفسها لتأكيد العملية السابقة.','Reopen the same dues to confirm the previous payment.')+'</p>');return;}
        const groups=new Map();
        rows.forEach((row,index)=>{
            const key=(policy?'':row.itemId)+':'+(row.vehicleId||'');
            const list=groups.get(key)||[];list.push(index);groups.set(key,list);
        });
        const grouped=[...groups.values()].map(indices=>({
            row:rows[indices[0]],indices,total:indices.reduce((sum,i)=>sum+L.units(rows[i].outstanding),0n)
        }));
        const dialog=collectionDialog(paymentTitle()+' · '+first.customerName+' · '+nameOf(state,first.companyId)+' · '+first.currency,
            `<form class="form-grid ld-form" data-cr-payment>
             <label>${t('المبلغ المقبوض','Amount received')}<input class="input" name="amount" inputmode="decimal" required></label>
             ${siteField(snapshot.collectionSites?.[first.companyId]).map(x=>field(x,'cr')).join('')}
             ${field(f('receivedOn','تاريخ القبض','Receipt date','date',now()),'cr')}
             ${field(f('method','وسيلة الدفع','Payment method','select','cash',choice(['cash','cheque','transfer'])),'cr')}
             ${snapshot.deferredCompanies?.includes(first.companyId)?'<p class="full">'+t('النقد يُسجّل في العهدة ويُخصم من الفاتورة بعد تأكيد الإيداع.','Cash is held in custody and applied only after deposit confirmation.')+'</p>':''}
             <div data-cr-transfer hidden>${field(f('operationId','مرجع التحويل المعتمد','Approved transfer reference'),'cr')}</div>
             <fieldset data-cr-cheque hidden><legend>${t('بيانات الشيك','Cheque details')}</legend>
                ${[f('bankAccountId','حساب الإيداع','Deposit account','select','',snapshot.banks.filter(bank=>bank.companyId===first.companyId)),
                    f('chequeNumber','رقم الشيك','Cheque number'),f('beneficiary','مقدم الشيك','Cheque payer'),...dateFields()].map(x=>field(x,'cr')).join('')}</fieldset>
             <p class="full">${policy?t('حدد مبلغ كل مركبة. يوزع النظام المبلغ على البنود حسب الأولوية.','Enter each vehicle amount. Items follow approved priorities.'):t('حدد نصيب كل مركبة وبند. يُربط المبلغ بأقدم الفواتير أولاً.','Allocate by vehicle and item. Oldest dues are paid first.')}</p>
             <div class="full">${grouped.map(({row,indices,total},index)=>{
                 const title=[plateOf(row),policy?[...new Set(indices.map(i=>crItem(rows[i])))].join(" / "):crItem(row),WorkspaceUI.formatNumber(L.money(total))+' '+row.currency].join(' · ');
                 return '<div><details><summary>'+e(title)+'</summary>'+
                    registerTable([t('الفاتورة','Invoice'),t('الرصيد قبل القبض','Balance before receipt')],
                        indices.map(i=>[e(rows[i].invoiceNumber),e(rows[i].outstanding)]))+'</details>'+
                    `<label ${grouped.length===1?'hidden':''}>${e(t('مبلغ التخصيص','Allocation amount')+' · '+title)}
                    <input class="input" inputmode="decimal" name="allocation-${index}"></label></div>`;
             }).join('')}</div>
             ${refundFields({data:snapshot},first,rows,policy)}
             ${!policy&&!invoiceId?`<label class="full"><input name="credit" type="checkbox"> ${t('حفظ الزيادة في بند مسدد بالكامل كرصيد دائن للعميل','Keep an excess on a fully paid item as customer credit')}</label>`:''}
             <p class="full" data-cr-amounts role="status"></p><p class="full" data-cr-payment-error role="alert"></p>
             <button class="primary-btn full" type="submit">${t('حفظ سند القبض','Save receipt')}</button></form>`);
        const form=dialog.querySelector('[data-cr-payment]'), submit=form.querySelector('[type=submit]'), errorNode=form.querySelector('[data-cr-payment-error]');
        const controls=[...form.elements].filter(control=>control!==submit), inputs=grouped.map((_,index)=>form.elements['allocation-'+index]);
        let pending=saved,token=saved?.token||crypto.randomUUID(),busy=false;
        if(saved)for(const control of controls){const value=saved.values[control.name];if(control.type==='checkbox')control.checked=!!value;else if(value!==undefined)control.value=value;}
        const units=value=>/^\d{1,15}(\.\d{1,3})?$/.test(value)?L.units(value):0n;
        const update=()=>{
            for(const [part,method] of [['transfer','transfer'],['cheque','cheque']]){
                const area=form.querySelector('[data-cr-'+part+']');area.hidden=form.elements.method.value!==method;
                area.querySelectorAll('input,select').forEach(control=>control.disabled=area.hidden||busy||!!pending);
            }
            const total=units(form.elements.amount.value);
            const refund=units(form.elements.refundAmount?.value||'0');
            if(grouped.length===1){
                const remainder=total>refund?total-refund:0n;
                inputs[0].value=L.money(remainder);
            }
            let allocated=refund,invalid=!!form.elements.refundItemId?.value!==(refund>0n)||!!form.elements.refundAmount?.value&&!refund,extras=0;
            grouped.forEach((group,i)=>{
                const value=units(inputs[i].value);
                invalid||=!!inputs[i].value&&value===0n&&!/^0+(\.0{1,3})?$/.test(inputs[i].value);
                if(value>group.total)invalid||=!form.elements.credit?.checked||++extras>1;
                allocated+=value;
            });
            form.querySelector('[data-cr-amounts]').textContent=
                t('المقبوض','Received')+' '+WorkspaceUI.formatNumber(L.money(total))+' · '+t('الموزّع','Allocated')+' '+WorkspaceUI.formatNumber(L.money(allocated))+' · '+t('غير الموزّع','Unallocated')+' '+WorkspaceUI.formatNumber(L.money(total-allocated))+' '+first.currency;
            return !invalid&&total>0n&&allocated===total;
        };
        form.oninput=update;
        if(saved){controls.forEach(control=>control.disabled=true);errorNode.textContent=t('لم يتأكد الحفظ؛ أعد المحاولة لنفس السند.','Save unconfirmed; retry the same receipt.');}
        update();
        form.onsubmit=async event=>{
            event.preventDefault();
            if(busy)return;
            if(!pending&&!update()){errorNode.textContent=t('وزّع المبلغ المقبوض بالكامل دون تجاوز رصيد أي فاتورة.','Allocate the full amount without exceeding any invoice balance.');return;}
            const values=serialize(form),d=values;
            if(!pending&&d.method==='cash'&&snapshot.deferredCompanies?.includes(first.companyId)&&
                !confirm(t('هل استلمت المبلغ النقدي فعليًا؟','Did you actually receive the cash?')))return;
            const vehicle=rows.every(row=>row.vehicleId===first.vehicleId)?first.vehicleId:null;
            const payload=pending?.payload||{companyId:first.companyId,customerId:first.customerId,vehicleId:vehicle,currency:first.currency,
                amount:d.amount,receivedOn:d.receivedOn,method:d.method,...(d.method==='cash'&&d.siteId?{siteId:d.siteId}:{}),
                ...(d.refundItemId?{refundInvoice:{itemId:d.refundItemId,vehicleId:d.refundVehicleId||null,amount:d.refundAmount}}:{}),
                ...(policy?{priorityRevision:policy.revision,vehicleAmounts:grouped.flatMap(({row},i)=>units(inputs[i].value)>0n?
                    [{vehicleId:row.vehicleId||null,amount:L.money(units(inputs[i].value))}]:[])}:{}),
                ...(policy?{}:invoiceId?{allocations:[{invoiceId,amount:L.money(units(inputs[0].value))}]}:{
                    groups:grouped.flatMap(({row,total},i)=>units(inputs[i].value)>0n?
                        [{itemId:row.itemId,vehicleId:row.vehicleId||null,amount:L.money(units(inputs[i].value)>total?total:units(inputs[i].value))}]:[])}),
                ...(d.method==='transfer'?{operationId:d.operationId}:d.method==='cheque'?{cheque:{bankAccountId:d.bankAccountId,number:d.chequeNumber,beneficiary:d.beneficiary,issuedOn:d.issuedOn,dueOn:d.dueOn}}:{actualCashReceived:true})};
            if(!pending&&d.credit)grouped.forEach(({row,total},i)=>{
                const extra=units(inputs[i].value)-total;
                if(extra>0n)payload.advance={itemId:row.itemId,vehicleId:row.vehicleId||null,amount:L.money(extra)};
            });
            busy=true;controls.forEach(control=>control.disabled=true);submit.disabled=true;submit.textContent=t('جارٍ الحفظ…','Saving…');
            try{
                const result=await api('collections/register','POST',payload,token,{timeoutMs:25000,control:false});
                state.pendingPayment=null;
                state.data??=snapshot;
                document.querySelectorAll('.ld-collection-dialog[open]').forEach(node=>node.close());
                const record=receipt=>({...receipt,batch_id:result.id,customerName:first.customerName,customerNumber:first.customerNumber,plates:[],company_id:first.companyId,currency:first.currency,kind:payload.method});
                const receiptIds=new Set(result.receipts.map(row=>row.id));
                state.data.receipts=[...result.receipts.map(record),...state.data.receipts.filter(row=>!receiptIds.has(row.id))];
                state.receiptResult=result.receipts.map(record);state.batchId=result.id;
                drawCollectionRegister('collect');
                await loadCollectionRegister('collect',state);
                if(result.receipts.length>1&&tab==='collect'&&state.data)batchReceipt(state,result.id);
            }catch(error){
                if(!error.status||error.status>=500||pending&&[401,403,429].includes(error.status)){
                    pending=state.pendingPayment={key,token,payload,values:pending?.values||values};
                    errorNode.textContent=t('لم يتأكد الحفظ؛ أعد المحاولة لنفس السند.','Save unconfirmed; retry the same receipt.');
                }else{
                    pending=state.pendingPayment=null;
                    const item=rows.find(row=>row.itemId===error.fields?.itemId)||first;
                    errorNode.textContent=[collectionError(error),...(error.missingAccounts?.length?[crItem(item),nameOf(state,first.companyId),first.currency]:[])].join(' — ');
                }
            }finally{
                busy=false;submit.disabled=false;submit.textContent=t('حفظ سند القبض','Save receipt');
                controls.forEach(control=>control.disabled=!!pending);update();
            }
        };
    }
    function bindCollectionRegister(){
        const host=document.querySelector('[data-collection-register]');
        if(!host)return;
        const screen=host.dataset.collectionRegister,state=registerState(screen);
        const change=async ids=>{state.companyIds=ids;await loadCollectionRegister(screen,state);};
        const scope=host.querySelectorAll('[data-cr-company]');
        scope.forEach(input=>input.onchange=()=>change([...scope].filter(node=>node.checked).map(node=>node.value)));
        const all=host.querySelector('[data-cr-all]');if(all)all.onchange=()=>change([]);
        const search=host.querySelector('[data-cr-search]');
        if(search)search.oninput=()=>{
            state.query=search.value;
            const template=document.createElement('template');template.innerHTML=collectionRegisterContent(screen,state);
            for(const key of screen==='deposits'?['deposits']:['accounts','receipts']){
                const selector='[data-cr-'+key+']';
                host.querySelector(selector).innerHTML=template.content.querySelector(selector).innerHTML;
            }
            bindCollectionRegister();
        };
        const paid=host.querySelector('[data-cr-paid]');if(paid)paid.onchange=()=>{state.paid=paid.checked;drawCollectionRegister(screen);};
        host.querySelectorAll('[data-cr]').forEach(button=>button.onclick=async()=>{
            const id=button.dataset.id,status=host.querySelector('[data-cr-status]');
            try{
                if(button.dataset.cr==='retry')await loadCollectionRegister(screen,state);
                if(button.dataset.cr==='save-filter'){
                    await api('collection-register/preferences','POST',{screen,companyIds:state.companyIds},crypto.randomUUID());
                    state.preferences.companyIds=[...state.companyIds];
                    status.textContent=t('تم حفظ الفلتر','Filter saved');
                }
                if(button.dataset.cr==='restore-filter')await change([...state.preferences.companyIds]);
                if(button.dataset.cr==='receipt')await openReceiptRegister(id);
                if(button.dataset.cr==='batch')batchReceipt(state,id);
                if(['account','pay'].includes(button.dataset.cr)){
                    const rows=state.data.rows.filter(row=>accountKey(row)===id&&!row.cancelled);
                    if(button.dataset.cr==='account')openCollectionAccount(state,id,rows);
                    else openRegisterPayment(state,rows);
                }
            }catch(error){if(status)status.textContent=message(error.message);}
        });
    }
    const customerOption = row => ({id:row.id, name:[row.fileNumber,row.fullName].filter(Boolean).join(' — ')});
    function manualInvoiceFields() {
        const state = manual();
        const current = customers.filter(row=>row.status==='Active').map(customerOption);
        if(state.customer && !current.some(row=>row.id===state.customer.id))current.unshift(state.customer);
        return [
            f('customerSearch','بحث برقم الملف أو اسم العميل','Search by file number or customer name','search','',null,false),
            f('customerId','العميل','Customer','select','',current),
            f('vehicleId','المركبة (اختياري)','Vehicle (optional)','select','',[],false)
        ];
    }
    function invoiceSuccess() {
        const saved = manual().saved;
        if(!saved)return '';
        return '<div class="ld-invoice-success"><p role="status">'+e(t('تم حفظ الفاتورة رقم ','Invoice saved, number ')+saved.invoiceNumber)+'</p>'+
            btn('invoice-details',t('فتح الفاتورة','Open invoice'),saved.id)+'</div>';
    }
    function invoiceProblem(form,err,payload) {
        const node=form.querySelector('[data-invoice-error]');
        const item=book?.finance_items.find(row=>row.id===payload.itemId);
        const company=cap?.companies?.find(row=>row.id===payload.companyId);
        const mapping=err.message==='itemAccountingMappingPending';
        const fields=Object.keys(err.fields||{});
        for(const control of form.elements){
            if(!fields.includes(control.name))continue;
            control.setAttribute('aria-invalid','true');
            control.setAttribute('aria-describedby',node.id);
        }
        const fieldNames=fields.map(field=>form.elements[field]?.closest('label')?.firstChild?.textContent?.trim()).filter(Boolean);
        const connection=err.uncertain;
        const reason=connection?t('لم يتأكد حفظ الفاتورة. أعد المحاولة للتحقق من نفس الطلب.','Invoice save is unconfirmed. Retry to check the same request.'):
            err.message==='invalidReference'&&fields.includes('vehicleId')?t('المركبة غير مرتبطة بهذا العميل في الشركة المختارة.','The vehicle is not linked to this customer in the selected company.'):message(err.message);
        node.textContent=[reason,...(mapping?[
            item&&t(item.name_ar,item.name_en),
            company&&t(company.arabicName||company.englishName,company.englishName||company.arabicName),
            FinancialPackageUI.missingAccountNames(err.missingAccounts)
        ]:fieldNames)].filter(Boolean).join(' — ');
        node.hidden=false;
    }
    function bindManualInvoice(form) {
        const companyId=co,state=manual(),{customerSearch,customerId,vehicleId}=form.elements;
        const submitButton=form.querySelector('[type="submit"]');
        const inputs=[...form.elements].filter(control=>control!==submitButton);
        const status=document.createElement('span');
        status.setAttribute('role','status');
        vehicleId.after(status);
        if(state.saving||state.uncertain)for(const input of inputs)input.disabled=true;
        if(state.saving){
            submitButton.disabled=true;
            submitButton.textContent=t('جارٍ الحفظ…','Saving…');
        }
        let vehicleRequest=0,searchRequest=0,searchTimer;
        async function updateVehicles(selected='') {
            const request=++vehicleRequest, client=customerId.value;
            vehicleId.innerHTML=opts([], '');
            vehicleId.disabled=true;
            status.textContent='';
            if(!client)return;
            status.textContent=t('جارٍ تحميل المركبات…','Loading vehicles…');
            try{
                const result=await api('invoices/manual-vehicles?'+new URLSearchParams({companyId,customerId:client}),'GET',undefined,undefined,{control:false});
                if(!form.isConnected||request!==vehicleRequest)return;
                vehicleId.innerHTML=opts(result.rows.map(row=>({id:row.id,name:[row.plateCode,row.plate].filter(Boolean).join(' ')||'#'+row.fileNumber})), selected);
                vehicleId.disabled=state.saving||state.uncertain||!result.rows.length;
                status.textContent=result.rows.length?'':t('لا توجد مركبات مرتبطة بهذا العميل','No vehicles linked to this customer');
            }catch(err){
                if(form.isConnected&&request===vehicleRequest)status.textContent=message(err.message);
            }
        }
        customerSearch.maxLength=240;
        form.elements.externalReference.maxLength=160;
        customerSearch.oninput=()=>{
            const request=++searchRequest;
            clearTimeout(searchTimer);
            searchTimer=setTimeout(async()=>{
                try{
                    const {rows}=await ABCentral.api('customers?'+new URLSearchParams({limit:100,statuses:'Active',q:customerSearch.value.trim()}),'GET',undefined,undefined,{control:false});
                    if(!form.isConnected||request!==searchRequest)return;
                    const client=customerId.value,options=rows.map(customerOption);
                    if(client&&!options.some(row=>row.id===client))options.unshift({id:client,name:customerId.selectedOptions[0].textContent});
                    customerId.innerHTML=opts(options,client);
                }catch(err){if(form.isConnected&&request===searchRequest)invoiceProblem(form,err,{});}
            },220);
        };
        customerId.onchange=()=>{
            state.customer=customerId.value?{id:customerId.value,name:customerId.selectedOptions[0].textContent}:null;
            void updateVehicles();
            state.values=serialize(form);
        };
        form.oninput=ev=>{
            if(ev.target===customerSearch||ev.target===customerId||state.saving||state.uncertain)return;
            ev.target.removeAttribute('aria-invalid');
            ev.target.removeAttribute('aria-describedby');
            state.values=serialize(form);
        };
        if(state.uncertain)invoiceProblem(form,{uncertain:true},state.payload);
        void updateVehicles(state.values?.vehicleId);
        form.onsubmit=async ev=>{
            ev.preventDefault();
            if(state.saving)return;
            const {customerSearch:query,...values}=serialize(form);
            const payload=state.uncertain?state.payload:{...values,companyId,draftId:state.draftId??=crypto.randomUUID()};
            state.values=state.uncertain?state.values:values;
            state.payload=payload;
            state.saving=true;
            submitButton.disabled=true;
            submitButton.textContent=t('جارٍ الحفظ…','Saving…');
            form.querySelector('[data-invoice-error]').hidden=true;
            const wasUncertain=state.uncertain;
            for(const input of inputs){input.disabled=true;input.removeAttribute('aria-invalid');}
            try{
                const saved=await api('invoices/manual','POST',payload,payload.draftId,{timeoutMs:20000,control:false});
                state.saved=saved;
                state.uncertain=false;
                state.values=state.payload=state.draftId=state.customer=undefined;
                if(co!==companyId||tab!=='invoices'||!form.isConnected)return;
                const localItem=book.finance_items.find(row=>row.id===payload.itemId);
                const localRow={...saved,name_en:localItem?.name_en,dueOn:payload.dueOn,amount:payload.amount,paid:'0.000',outstanding:payload.amount,status:'Unpaid'};
                bills=[localRow,...bills.filter(row=>row.id!==saved.id)];
                try{
                    const result=await api('invoices?'+new URLSearchParams({companyId}), 'GET', undefined, undefined, {timeoutMs:6000,control:false});
                    if(co!==companyId||tab!=='invoices')return;
                    bills=[...result.rows.filter(row=>row.id===saved.id),...result.rows.filter(row=>row.id!==saved.id)];
                }catch(err){if(err.message==='staleSession')return;}
                state.saving=false;
                if(co===companyId&&tab==='invoices'&&app.state.currentPage==='financialManagement')render();
            }catch(err){
                if(err.message==='staleSession'){state.uncertain=true;return;}
                state.uncertain=!err.status||err.status>=500||(wasUncertain&&[401,403,429].includes(err.status));
                err.uncertain=state.uncertain;
                if(form.isConnected)invoiceProblem(form,err,payload);
            }finally{
                state.saving=false;
                if(form.isConnected){
                    inputs.forEach(input=>{input.disabled=state.uncertain||(input===vehicleId&&!vehicleId.options[1]);});
                    submitButton.disabled=false;
                    submitButton.textContent=t('حفظ البيانات','Save data');
                }
            }
        };
    }
    function bindForms() {
        document.querySelectorAll('[data-ld-form]').forEach(form => {
            if(form.dataset.ldForm==='handover'){bindHandover(form);return;}
            if(form.dataset.ldForm==='invoice'){bindManualInvoice(form);return;}
            if(form.dataset.ldForm==='site')bindSite(form);
            if(form.dataset.ldForm==='route'){
                const filter=()=>{
                    const sender=form.elements.senderId.value,receiver=form.elements.receiverId,substitute=form.elements.substituteId;
                    const rows=book.custodyRecipients.filter(user=>user.id!==sender).map(user=>({...user,name:t(user.nameAr,user.nameEn)}));
                    receiver.innerHTML=opts(rows,receiver.value);
                    substitute.innerHTML=opts(rows.filter(user=>user.id!==receiver.value),substitute.value);
                };
                form.elements.senderId.onchange=filter;
                form.elements.receiverId.onchange=filter;
                filter();
            }
            form.oninput = () => { drafts[form.dataset.ldForm] = serialize(form); };
            form.onsubmit = async (ev) => {
                ev.preventDefault();
                if (form._saving)
                    return;
                form._saving = true;
                const button = form.querySelector('[type="submit"]') || form.querySelector('button.primary-btn');
                if (button)
                    button.disabled = true;
                try {
                    await submit(form);
                }
                catch (err) {
                    if (err.message !== 'staleSession'){
                        const local=form.querySelector('[data-custody-form-error]');
                        if(local)local.textContent=collectionError(err);
                        else show(err);
                    }
                }
                finally {
                    form._saving = false;
                    if (button?.isConnected)
                        button.disabled = false;
                }
            };
        });
    }
    async function loadReport(format = 'json', page = 0) {
        const d = drafts.report || {}, q = { companies: d.companies || co, from: d.from || now().slice(0, 4) + '-01-01', to: d.to || now(), kind: d.kind || (allowed('report')&&book?.sensitiveReports?'trial':'collections'), format, page: '0',...FinancialTables.state(registerScope(),'report') };
        if (d.groupBy)
            q.groupBy = d.groupBy;
        if (d.currency)
            q.currency = d.currency;
        const result = await api('reports?' + new URLSearchParams(q));
        if (format === 'csv' || format === 'excel') {
            download(result);
            return;
        }
        report = result;
        render();
    }
    function download(r) { const u = URL.createObjectURL(new Blob([r.data], { type: r.mime })), a = document.createElement('a'); a.href = u; a.download = r.filename; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
    function bindRegisterActions(host=document){host.querySelectorAll('[data-ld]').forEach(button => button.onclick = async () => {
            const action = button.dataset.ld, key = button.dataset.id;
            try {
                if(action==='work-customer')return await LedgerUI.openWork(co,key);
                if(action==='work-native')return await ReceivablesUI.openNative('Invoice',key);
                if(action==='work-rv')return await openReceiptRegister(key);
                if(action==='work-pv'){
                    const r=(await api('vouchers/register')).rows.find(x=>x.companyId===co&&x.id===key);
                    if(!r)throw Error('notFound');
                    collectionDialog(t('سند صرف','Payment voucher')+' '+r.number,'<p>'+e([r.beneficiary,waMoney(r.amount),r.bank,r.chequeNumber,r.dueOn,pvStatus(r.status)].filter(Boolean).join(' · '))+'</p>');
                    return;
                }
                if(action==='funding-balances')return await showFundingBalances();
                if(action==='collection-work')return MyWorkUI.openCollections();
                if(action==='invoice-details'){
                    const row=await api('invoices/'+key+'/details?'+new URLSearchParams({companyId:co}));
                    showAgentInvoice(row,key,button);
                    return;
                }
                if(action==='section-import'){
                    if(ABCentral.actor?.roleId!=='owner'||ABCentral.viewAs||!allowed('invoice_import'))throw Error('ownerOnly');
                    if(importPanelKind===key){importPanelKind=null;render();return;}
                    importPanelKind=importType=key;importJob=null;importSourceStatus=null;delete drafts['import-preview'];
                    const status=await DataImportUI.sourceStatus(key);if(importPanelKind===key)importSourceStatus=status.upload;
                    render();return;
                }
                if(action==='import-cancel-source'){
                    if(importSourceStatus&&confirm(t('إلغاء ملف المصدر المحفوظ؟','Cancel staged source?'))){
                       await DataImportUI.cancelSource(importType,importSourceStatus.id);importSourceStatus=null;notice='';render();
                    }return;
                }
                if (action === 'tab') {
                    importPanelKind=null;importJob=null;importSourceStatus=null;
                    if(!canOpen(key))return;
                    if(key==='setup')FinancialPackageUI.clearItemSelection();
                    tab = key;
                    if(!ABCentral.viewAs)await api('preferences', 'POST', { companyId: co, tab: key }, crypto.randomUUID());
                    report = null;
                    preview = null;
                    if (['invoices', 'collect', 'work', 'funds','vouchers'].includes(tab))
                        await load();
                    else
                        render();
                    return;
                }
                if(action==='deposit-review'){
                    const data=await depositData(document.querySelector('[data-ld-form=deposit]'));
                    const {currency,...payload}=data;
                    const review=await api('deposit-receipt-review','POST',payload,crypto.randomUUID());
                    const result=review.differences.length?'difference':!review.facts||review.facts.ambiguous||review.missing.some(k=>k!=='bank')?'checkSlip':'slipMatched';
                    document.querySelector('[data-deposit-review]').textContent=label(result)+' · '+label('awaitingBank');
                    return;
                }
                if (action === 'reload') {
                    await refresh();
                    return;
                }
                if (action === 'run-recurring') {
                    const r = await api('recurring/run', 'POST', { companyId: co }, crypto.randomUUID());
                    notice = t('فواتير جديدة: ', 'New invoices: ') + r.issued + t(' — بحاجة مراجعة: ', ' — review required: ') + r.skipped;
                    await refresh();
                    return;
                }
                if (action === 'reminders') {
                    const r = await api('reminders/run', 'POST', { companyId: co }, crypto.randomUUID());
                    notice = t('اكتمل فحص المواعيد. تنبيهات: ', 'Deadline check complete. Reminders: ') + r.emitted;
                    render();
                    return;
                }
                if(action==='pv-approve')return await pvPreview([key]);
                if (action === 'approval-confirm') {
                    if(!document.querySelector('#pv-review [name=signedEvidence]')?.checked)throw Error('signedRequired');
                    button.disabled=true;
                    try{await api('vouchers/approval-confirm', 'POST', { batchId: preview.id, digest: preview.digest, confirm: true, signedEvidence:true }, crypto.randomUUID());}finally{button.disabled=false;}
                    preview = null;
                    notice = t('تم الاعتماد؛ صرف الشيك منفصل.', 'Approved; bank clearing remains separate.');
                    await refresh();
                    return;
                }
                if(action==='import-template'){
                    const r=await api('accounting-imports/template?'+new URLSearchParams({companyId:co,type:importType,format:key}));
                    download({...r,data:Uint8Array.from(atob(r.base64),byte=>byte.charCodeAt(0))});
                    return;
                }
                if (action === 'import-commit') {
                    const job=importJob,type=importType;
                    if(!job||job.completed||button.disabled)return;
                    button.disabled=true;
                    try{
                        const path=type==='invoice'?'invoice-imports':'accounting-imports';
                        const r=await api(path+'/'+job.id+'/commit','POST',type==='invoice'?{}:{companyId:co},job.commitKey??=crypto.randomUUID());
                        if(importJob!==job)return;
                        notice=t('تم إنشاء ','Created ')+r.created.length+t(' — مكرر ',' — duplicate ')+r.duplicate+t(' — مرفوض ',' — rejected ')+r.rejected;
                        importJob={...job,completed:true,result:r};
                        await refresh();
                    }finally{if(button.isConnected)button.disabled=false;}
                    return;
                }
                if (action === 'journal-post') {
                    const row=book.finance_journals.find(j=>j.id===key),funding=row?.details?.vehicleCashFunding;
                    if(funding){
                        selected=key;
                        const formTitle=t('اعتماد وترحيل صرف التمويل','Approve and post funding disbursement');
                        const recipient=book.users.find(u=>u.id===funding.draft.receiverId)?.name;
                        const accountName=id=>{
                            const account=book.finance_chart.find(a=>a.id===id);
                            return account?[account.code,t(account.name_ar,account.name_en)].filter(Boolean).join(' — '):'—';
                        };
                        const review='<p>'+e(row.details.reason)+' · '+e(WorkspaceUI.formatNumber(funding.amount))+' '+e(row.currency)+'</p>'+
                         '<p>'+e(funding.draft.date)+' · '+e(recipient||'')+' · '+e(funding.draft.evidence)+'</p>'+
                         '<p>'+t('مدين','Debit')+' · '+e(accountName(funding.debitChartId))+'</p>'+
                         '<p>'+t('دائن','Credit')+' · '+e(accountName(funding.creditChartId))+'</p>'+
                         '<input type="hidden" name="documentVersionId" value="'+e(funding.draft.documentVersionId)+'"><p><a href="/api/documents/'+encodeURIComponent(funding.draft.documentVersionId)+'/file">'+t('إثبات الصرف','Disbursement evidence')+'</a></p>';
                        dialog(formTitle,'cash-funding-post',[f('confirmCashHandover','أؤكد مراجعة الإثبات وخروج النقد فعلياً','I confirm that I reviewed the proof and the cash was handed over','checkbox',false)],review);
                        return;
                    }
                    const deposit=row?.details?.centralCashDeposit;
                    if(deposit){
                        selected=key;
                        const title=t('مراجعة إيداع صندوق المجموعة','Review group cash deposit');
                        dialog(title,'central-deposit-post',[], '<p>'+e(row.details.reason)+' · '+e(WorkspaceUI.formatNumber(deposit.amount))+' '+e(row.currency)+'</p>'+
                            '<p><a href="/api/documents/'+encodeURIComponent(deposit.documentVersionId)+'/file">'+t('إثبات الإيداع','Deposit evidence')+'</a></p>');
                        return;
                    }
                    await api('journals/' + key + '/post', 'POST', {}, crypto.randomUUID());
                    await refresh();
                    return;
                }
                if (action === 'close-confirm') {
                    await api('close', 'POST', { companyId: co, month: report.month, confirm: true }, crypto.randomUUID());
                    report = null;
                    await refresh();
                    return;
                }
                if (action === 'export-csv' || action === 'export-excel') {
                    await loadReport(action === 'export-csv' ? 'csv' : 'excel', report?.page || 0);
                    return;
                }
                if (action === 'report-next' || action === 'report-prev') {
                    const next = (report?.page || 0) + (action === 'report-next' ? 1 : -1);
                    if (next >= 0 && next * 200 < report.total)
                        await loadReport('json', next);
                    return;
                }
                if (action === 'print') {
                    document.body.classList.add('ld-print');
                    window.print();
                    document.body.classList.remove('ld-print');
                    return;
                }
                if(['pv-edit','pv-reject','delivery','settle','cancel-voucher'].includes(action)&&book.pv){
                    const row=book.pv.rows.find(x=>x.id===key);
                    if(row&&row.companyId!==co){
                        co=row.companyId;epoch++;busy=false;drafts={};preview=null;await load(true);
                        if(!book?.pv?.rows.some(x=>x.id===key&&x.revision===row.revision))throw Error('revisionConflict');
                    }
                }
                selected = key;
                if(action==='pv-reject'){
                    drafts[action]={};
                    dialog(t('إعادة السند للتعديل','Return for correction'),action,[f('reason','سبب الرفض (اختياري)','Rejection reason (optional)','textarea','',null,false)]);
                }
                if(action==='pv-edit'){
                    const r=book.pv.rows.find(x=>x.id===key);
                    drafts[action]={...r,reason:r.memo,written:r.written||now(),dueOn:r.dueOn||now()};
                    const {reason,eligible}=payoutBanks(r);
                    dialog(r.chequeNumber?t('تعديل السند والشيك','Edit voucher and cheque'):t('استكمال السند وإعداد الشيك','Complete voucher and prepare cheque'),action,[...(r.type==='Manual'?pvManualFields(true):[]),...chequeFields(r)],
                        '<p class="full">'+e(workCompany(r.companyId))+' · '+t('طريقة الصرف · شيك','Payment method · Cheque')+' · '+e('#'+r.number+' · '+r.beneficiary+' · '+r.amount+' '+r.currency)+'</p>'+
                        (reason?'<p class="full" role="alert">'+e(reason)+'</p>':'<p class="full">'+t('طابق رقم الشيك وتواريخه وأرفق المستند. الحفظ يجهّز الشيك فقط، ثم يلزم الاعتماد والتسليم وتأكيد الصرف.','Match the cheque number and dates and attach evidence. Saving prepares the cheque. Approval, delivery and bank settlement follow separately.')+'</p>')+
                        (r.type==='Manual'?'<p class="full">'+t('تغيير بيانات السند ينشئ رقماً بديلاً مرتبطاً بالأصل. تعديل الشيك وحده يُبقي رقم السند.','Changing voucher details creates a new linked voucher number. Cheque-only edits keep the voucher number.')+'</p>':''));
                    const editor=document.querySelector('[data-ld-form="pv-edit"]');
                    if(editor){
                        editor.querySelector('[type=submit]').disabled=!!reason;
                        if(!r.bankAccountId&&eligible.length===1)editor.elements.bankAccountId.value=eligible[0].id;
                    }
                }
                if (action === 'intercompany-deposit')
                    dialog(t('تأكيد إيداع الشركة المستفيدة', 'Confirm beneficiary deposit'), action, [f('effectiveOn', 'تاريخ البنك', 'Bank date', 'date', now()), f('bankConfirmation', 'مرجع البنك', 'Bank confirmation'), proofField()]);
                if (action === 'statement-open') {
                    report = await api('statements/' + key);
                    const st = report.statement;
                    document.querySelector('#ld-dialog').innerHTML = '<h3>' + t('مراجعة الكشف', 'Statement review') + '</h3>' + table(report.lines, ['id', 'effective_on', 'amount', 'reference', 'entry_id']) + form('statement-match', t('مطابقة السطر بالمستند الفعلي', 'Match statement line to actual document'), [f('lineId', 'السطر', 'Statement line', 'select', '', report.lines.map(r => ({ ...r, name: r.line_no + ' — ' + r.amount + ' — ' + r.reference }))), f('entryId', 'الحركة الفعلية', 'Actual ledger/charge', 'select', '', (st.card_id ? [...report.charges, ...(report.paymentVouchers || []).map(v => ({ ...v, id: 'voucher:' + v.id, amount: '-' + v.amount, reference: t('سداد بطاقة', 'Card payment') }))] : report.entries).map(r => ({ ...r, name: (r.reference || r.id) + ' — ' + (r.amount || r.debit + '/' + r.credit) })))]) + btn('statement-approve', st.card_id?t('اعتماد بعد زوال الفروقات','Approve after differences resolved'):t('اعتماد الكشف وتسوية الإيداعات المتطابقة','Approve statement and settle matched deposits'), st.id) + (st.card_id ? form('card-vouchers', t('إنشاء سند صرف مجمع لكل شركة', 'Create consolidated voucher per company'), itemFields()) : '');
                    bind();
                    return;
                }
                if (action === 'statement-approve') {
                    await api((report.statement.card_id ? 'card-statements/' : 'bank-statements/') + key + '/approve', 'POST', {}, crypto.randomUUID());
                    await refresh();
                    return;
                }
                if (action === 'credit-apply')
                    dialog(t('تطبيق أمانة سابقة دون قبض جديد', 'Apply existing customer credit without new money'), action, [...refFields(), f('sourceReceiptId', 'سند القبض الأصلي ذو الفائض', 'Original receipt containing excess credit'), ...itemFields('receipt'), ...amounts(), f('reason', 'السبب', 'Reason')]);
                if (action === 'account-open') {
                    const account = book.finance_accounts.find(row => row.id === key);
                    if (!account || !allowed('account_manage') || ABCentral.viewAs) return;
                    CenterForms.form(t('تفاصيل الحساب', 'Account details') + ' · ' + account.code, [
                        {name:'nameAr',ar:'الاسم العربي',en:'Arabic name',value:account.originalAr||account.name_ar},
                        {name:'nameEn',ar:'الاسم الإنجليزي',en:'English name',value:account.originalEn||account.name_en},
                        {name:'kind',ar:'الطبيعة',en:'Nature',value:account.kind,
                            options:choice(['asset','liability','equity','income','expense'])},
                        {name:'active',ar:'نشط',en:'Active',type:'checkbox',value:account.active}
                    ], async (values, requestKey) => {
                        try {
                            const {kind,...details} = values;
                            await api('accounts/' + account.id,'PATCH',
                                kind===account.kind?details:{...details,kind},requestKey);
                        } catch (err) {
                            if (err.message === 'usedAccountNatureImmutable') throw Error(message(err.message));
                            throw err;
                        }
                        notice = t('تم حفظ الحساب.', 'Account saved.');
                        await refresh();
                    });
                    return;
                }
                if (action === 'item-edit') {
                    const a = book.finance_items.find(r => r.id === key);
                    dialog(t('تعديل بند مع حماية التصنيف المستخدم', 'Edit item with protected used mappings'), action, [f('code', 'الرمز', 'Code', 'text', a.code), f('nameAr', 'الاسم العربي', 'Arabic name', 'text', a.name_ar), f('nameEn', 'الاسم الإنجليزي', 'English name', 'text', a.name_en), f('priority', 'الأولوية', 'Priority', 'number', a.priority), f('active', 'نشط', 'Active', 'checkbox', a.active), f('recurringAmount', 'المبلغ الدوري المستقبلي', 'Future recurring amount', 'text', a.details.recurringAmount), f('taxRate', 'نسبة الضريبة', 'Tax rate', 'text', a.details.taxRate), f('taxAccountId', 'حساب الضريبة', 'Tax account', 'select', a.details.taxAccountId || '', defs(), false)]);
                }
                if (action === 'invoice-correct')
                    dialog(t('تصحيح الفاتورة دون حذف', 'Correct invoice without deletion'), action, [f('amount', 'مبلغ التصحيح', 'Correction amount'), f('effectiveOn', 'تاريخ القيد', 'Accounting date', 'date', now()), f('reason', 'السبب', 'Reason')]);
                if(action==='handover-details')await openHandover(key);
                if (action === 'receive')
                    dialog(t('المبلغ المستلم فعلياً فقط', 'Actual amount received only'), action, [f('actual', 'المستلم فعلياً', 'Actually received'), f('reason', 'تفاصيل الاستلام والفرق', 'Receipt/difference details')]);
                if (action === 'deposit-confirm')
                    dialog(t('تحقق يدوي من الإيصال والحساب والتاريخ', 'Manual evidence/account/date verification'), action, [f('confirmedAmount', 'المبلغ المؤكد فقط', 'Confirmed amount only'), f('effectiveOn', 'تاريخ البنك', 'Bank date', 'date', now()), f('bankConfirmation', 'مرجع التحقق البنكي', 'Bank verification reference'), f('accountAndDateVerified', 'تحققت من الحساب والتاريخ', 'Account and date verified', 'checkbox', false),f('receiptMismatchReason','سبب موثق لمعالجة اختلاف قراءة الإيصال — للمخول رقابياً فقط','Documented receipt-reading discrepancy reason — authorized control only','textarea','',null,false)]);
                if(action==='delivery')dialog(t('توثيق تسليم الشيك للعميل','Record delivery to customer'),action,
                    [f('reference','مرجع إقرار استلام العميل','Customer acknowledgment reference')]);
                if(action==='refund'){
                    drafts[action]={};
                    const r=book.refunds.find(r=>r.id===key);
                    dialog(t('سند صرف للعميل','Customer payment voucher'),action,[f('issuedOn','تاريخ السند','Voucher date','date',now()),...chequeFields()],
                        '<p class="full">'+e(r.customer+' · '+r.amount+' '+r.currency+' · RV '+r.number)+'</p>');
                }
                if (action === 'settle')
                    dialog(t('تأكيد الصرف المصرفي الفعلي', 'Confirm actual bank clearing'), action, [f('effectiveOn', 'تاريخ البنك', 'Bank date', 'date', now()), f('bankConfirmation', 'مرجع البنك', 'Bank confirmation')]);
                if (action === 'cancel-voucher')
                    dialog(t('إلغاء موثق', 'Documented cancellation'), action, [f('effectiveOn', 'تاريخ التصحيح', 'Correction date', 'date', now()), f('reason', 'السبب', 'Reason'), f('bankStopConfirmed', 'تأكدت من إيقاف الشيك إن وجد', 'Verified cheque stop if applicable', 'checkbox', false)]);
                if (action === 'fund-count')
                    dialog(t('جرد دون إدانة أو خصم آلي', 'Count without automatic liability/payroll deduction'), action, [f('actual', 'المبلغ الموجود فعلياً', 'Actual cash counted'), f('effectiveOn', 'تاريخ الجرد', 'Count date', 'date', now()), f('reason', 'تفاصيل الجرد', 'Count notes')]);
                if (action === 'fund-count-settle')
                    dialog(t('اعتماد الفرق بعد التحقق', 'Approve difference after verification'), action, [f('countId', 'الجرد المسجل', 'Recorded count', 'select', '', book.finance_kpi_facts.filter(r => r.kind === 'fund_count_reported' && r.details.fundId === key).map(r => ({ ...r, name: r.id + ' — ' + r.details.actual }))), f('counterpartId', 'حساب الفرق المعتمد', 'Approved difference account', 'select', '', accountOptions()), f('effectiveOn', 'تاريخ القيد', 'Posting date', 'date', now()), f('reason', 'أساس التحقق والاعتماد', 'Verification and approval basis'), f('confirm', 'تأكيد بعد التحقق', 'Confirm verified', 'checkbox', false)]);
                if (action === 'fund-spend')
                    dialog(t('صرف ضمن التفويض', 'Delegated fund expenditure'), action, [...itemFields('payment'), f('amount', 'المبلغ', 'Amount'), f('reason', 'السبب', 'Reason'), f('effectiveOn', 'التاريخ', 'Date', 'date', now())]);
                if (action === 'central-fund-select') {
                    if (!confirm(t('تعيين هذا الصندوق لاستلام رأس مال المستثمرين نقدًا وتمويل طلبات شركات المجموعة؟','Use this fund for investor cash receipts and group company financing requests?'))) return;
                    await api('funds/central','POST',{companyId:co,fundId:key},crypto.randomUUID());
                    await refresh();
                    return;
                }
                if (action === 'central-fund-deposit') {
                    const fund=book.finance_funds.find(row=>row.id===key);
                    const sources=accountOptions().filter(account=>account.id!==fund.chart_id&&account.currency===fund.currency&&['asset','liability','equity'].includes(account.kind));
                    dialog(t('إيداع في صندوق المجموعة','Deposit into group fund'),action,[
                        f('sourceId','الحساب المحاسبي لمصدر النقد','Cash source ledger account','select','',sources),
                        f('amount','المبلغ المودع فعليًا','Actual deposit amount'),
                        f('effectiveOn','تاريخ الإيداع الفعلي','Actual deposit date','date',now()),
                        f('reason','سبب الإيداع','Deposit reason'),proofField()
                    ]);
                }
                if (action === 'fund-refill')
                    dialog(t('تغذية إلى السقف دون تكرار مصروف', 'Refill to ceiling without duplicate expense'), action, [f('sourceFundId', 'الصندوق المصدر', 'Source fund', 'select', '', book.finance_funds.filter(x => x.id !== key)), f('amount', 'مبلغ الإعادة إلى السقف', 'Amount restoring ceiling'), f('effectiveOn', 'التاريخ', 'Date', 'date', now()), f('reason', 'السبب', 'Reason')]);
                if (action === 'journal-reverse')
                    dialog(t('قيد عكسي يحفظ الأصل', 'Reversal preserving original'), action, [f('effectiveOn', 'تاريخ العكس', 'Reversal date', 'date', now()), f('reason', 'السبب', 'Reason')]);
                if (action === 'cheque-resolve')
                    dialog(t('نتيجة البنك الفعلية', 'Actual bank result'), action, [f('outcome', 'النتيجة', 'Outcome', 'select', 'Collected', choice(['Collected', 'Returned'])), f('effectiveOn', 'التاريخ', 'Date', 'date', now()), f('bankConfirmation', 'مرجع البنك', 'Bank confirmation'), f('reason', 'السبب', 'Reason')]);
                if (action === 'card-charge')
                    dialog(t('مصروف بطاقة وتوزيع متوازن', 'Card charge with balanced allocation'), action, [f('amount', 'إجمالي العملية', 'Transaction total'), f('paidOn', 'تاريخ الدفع', 'Payment date', 'date', now()), f('reference', 'المرجع الفريد', 'Unique reference'), f('beneficiary', 'الجهة المستفيدة', 'Merchant')], '<div class="full">' + [0, 1, 2].map(i => '<fieldset class="ld-row"><legend>' + t('توزيع ', 'Split ') + (i + 1) + '</legend>' + [f('splitCompany' + i, 'الشركة', 'Company', 'select', i === 0 ? co : '', cap.companies, i === 0), f('splitItem' + i, 'البند', 'Item', 'select', '', book.finance_items.filter(r=>r.active&&r.mappingReady&&r.details.payment).map(r=>({...r,name:(r.number?r.number+' — ':'')+t(r.name_ar,r.name_en)})), i === 0), f('splitAmount' + i, 'المبلغ', 'Amount', 'text', '', null, i === 0), f('splitCustomer' + i, 'العميل (إن انطبق)', 'Customer (if applicable)', 'select', '', customers, false), f('splitVehicle' + i, 'المركبة', 'Vehicle', 'select', '', vehicles, false), f('splitInvoice' + i, 'مرجع فاتورة قائمة', 'Existing invoice reference', 'text', '', null, false), f('splitDueTo' + i, 'حساب مستحق للجهة المالكة للبطاقة', 'Due-to issuer account', 'text', '', null, false), f('splitDueFrom' + i, 'حساب مستحق من الشركة المستفيدة', 'Issuer due-from account', 'text', '', null, false)].map(x => field(x, action)).join('') + '</fieldset>').join('') + '</div>');
                if (action === 'card-statement')
                    dialog(t('كشف بطاقة — قراءة يدوية آمنة عند غياب OCR', 'Card statement — safe manual review without OCR'), action, [f('periodFrom', 'من', 'From', 'date', now().slice(0, 7) + '-01'), f('periodTo', 'إلى', 'To', 'date', now()), f('openingBalance', 'الافتتاحي', 'Opening', 'text', '0'), f('closingBalance', 'الختامي', 'Closing'), proofField(), f('csv', 'الحركات CSV: date,amount,reference', 'Rows CSV: date,amount,reference', 'textarea')]);
                if (action === 'card-details') {
                    const details = await api('card-charges/' + key);
                    document.querySelector('#ld-dialog').innerHTML = table(details.splits, ['id', 'amount', 'invoice_id'], r => r.customer_id && !r.invoice_id ? btn('card-link', t('ربط الفاتورة المطلوبة', 'Link required invoice'), r.id) : '');
                    bind();
                }
                if (action === 'card-link')
                    dialog(t('إكمال الفاتورة الناقصة', 'Complete missing invoice'), action, [f('invoiceId', 'مرجع الفاتورة الصحيحة', 'Correct invoice reference')]);
            }
            catch (err) {
                if (err.message !== 'staleSession')
                    show(err);
            } finally {FinancialTables.bind(document.querySelector('.ld-section'),bindRegisterActions);}
        });FinancialPackageUI.bind(packageContext());}
 function bind() {
        if(importPanelKind&&document.querySelector('[data-ld-form=import-preview]'))
        {
            DataImportUI.bindHistory(document.querySelector('#ld-body'),importPanelKind,co,importSourceStatus,value=>{importSourceStatus=value;});
            DataImportUI.bindLifecycle(document.querySelector('#ld-body'),importPanelKind);
        }
        if (app.state.currentPage !== 'financialManagement')
            return;
        document.querySelectorAll('[data-pv-company]').forEach(box=>box.onchange=()=>{
            const all=book.pv.companies.map(x=>x.id);
            if(box.dataset.pvCompany==='all')pvCompanies=box.checked?null:new Set();
            else{
                pvCompanies??=new Set(all);
                if(box.checked)pvCompanies.add(box.dataset.pvCompany);else pvCompanies.delete(box.dataset.pvCompany);
            }
            preview=null;render();
        });
        document.getElementById('ld-import-type')?.addEventListener('change',ev=>{
            if(!importTypes[ev.target.value])return;
            importType=ev.target.value;importJob=null;notice='';delete drafts['import-preview'];render();
        });
        document.getElementById('ld-company')?.addEventListener('change', async (ev) => {
            if(manual().values&&!manual().uncertain&&!manual().saving)delete manual().values.vehicleId;
            workVehicle='';workCustomer='';workData=null;epoch++; busy = false; co = ev.target.value; importJob=null;importPanelKind=null;importSourceStatus=null; context = null; report = null; preview = null; drafts = {}; bills = []; await refresh(); });
        FinancialTables.bind(document.querySelector(".ld-section"),bindRegisterActions);
        bindForms();
        if(tab==='work')bindWork();
        bindCollectionRegister();
        bindRegisterActions();
        FinancialPackageUI.bind(packageContext());
        WorkspaceUI.enhance();
        if(tab==='receivables')ReceivablesUI.bind();
    }
    async function openCollection(data) {
        context = { ...data };
        co = data.companyId;
        tab = 'collect';
        app.state.currentPage = 'financialManagement';
        if (actor !== ABCentral.actor?.id) {
            actor = ABCentral.actor?.id;
            cap = book = null;
        }
        await load(true);
        if(tab!=='collect'||co!==data.companyId||!allowed('collect'))return;
        const state=registerState('collect');
        const snapshot=await api('collection-register?screen=collect&companies='+encodeURIComponent(co));
        if(tab!=='collect'||co!==data.companyId)return;
        const matching=snapshot.rows.filter(row=>row.customerId===data.customerId&&row.companyId===co&&
            (!data.currency||row.currency===data.currency)&&(!data.vehicleId||row.vehicleId===data.vehicleId)&&
            (!data.targetInvoiceId||row.id===data.targetInvoiceId)&&row.collectible);
        if(!matching.length){collectionDialog(paymentTitle(),'<p>'+t('لا توجد مستحقات متاحة للتحصيل.','No collectible dues.')+'</p>');return;}
        if(new Set(matching.map(r=>r.currency)).size!==1){state.query=matching[0].customerNumber;drawCollectionRegister('collect');return;}
        openRegisterPayment(state,matching,data.targetInvoiceId,snapshot);
    }
    function collectionMenu(){
        if(!ABCentral?.enabled||!ABCentral.actor||ABCentral.viewAs)return '';
        if(ABCentral.actor.roleId!=='owner'&&!(ABCentral.grants||[]).some(grant=>
            grant.userId===ABCentral.actor.id&&grant.entry?.action==='ledger_collect'))return '';
        return `<button class="ghost-btn" type="button" data-pending-cash-menu>${t('قبض نقد للإيداع','Collect cash for deposit')}</button>`;
    }
    function openPendingCash(){
        const actor=ABCentral.actor.id;
        if(ABCentral.actor.roleId==='owner'||(ABCentral.grants||[]).some(g=>g.userId===actor&&g.entry?.action==='ledger_view')){
            app.state.currentPage='financialManagement';tab='collect';context=null;void load(true);return;
        }
        const editor=CenterForms.form(t('قبض نقد للإيداع','Collect cash for deposit'),[
            {name:'companyId',ar:'معرّف شركة الدين',en:'Debt company ID'},
            {name:'customerId',ar:'معرّف العميل',en:'Customer ID'},
            {name:'invoiceId',ar:'معرّف الفاتورة',en:'Invoice ID',required:false},
            {name:'itemId',ar:'معرّف البند',en:'Item ID',required:false},

            {name:'amount',ar:'المبلغ بالدرهم',en:'Amount AED'},
        ],async(d,key)=>{
            if(actor!==ABCentral.actor?.id)throw Error('staleSession');
            const input={...d,mode:d.invoiceId||d.itemId?'manual':'automatic',currency:'AED',receivedOn:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())};
            for(const k of ['invoiceId','itemId','siteId'])if(!input[k])delete input[k];
            const plan=await ABCentral.api('ledger/collections/deposit-preview?'+new URLSearchParams(input));
            if(L.units(plan.unallocated)>0n)throw Error(t('لم يمكن تخصيص كامل المبلغ','The full amount could not be allocated'));
            if(!confirm(t('هل استلمت النقد؟ راجع اختيارك قبل تسجيله في العهدة.','Did you receive the cash? Review the allocation before recording custody.')+
                '\n'+plan.receipts.map(row=>'#'+row.invoiceNumber+' · '+WorkspaceUI.formatNumber(row.amount)+' AED').join('\n')))throw Error(t('لم يُسجل القبض','Cash was not recorded'));
            await ABCentral.api('ledger/collections/deposit-pending','POST',{...input,digest:plan.digest,actualCashReceived:true},key);
        });
        bindCashSite(editor);
        const more=document.createElement('button');
        more.className='secondary-btn';more.type='button';
        more.textContent=t('تسليم أو استلام العهدة','Hand over or receive custody');
        more.onclick=async()=>{editor.remove();await openHeldDeposits();};
        editor.append(more);
    }
    function depositMenu(){
        if(!ABCentral?.enabled||!ABCentral.actor||ABCentral.viewAs)return '';
        if(ABCentral.actor.roleId!=='owner'&&!(ABCentral.grants||[]).some(grant=>
            grant.userId===ABCentral.actor.id&&grant.entry?.action==='ledger_deposit'))return '';
        return `<button class="ghost-btn" type="button" data-held-deposit-menu>${t('العهدة للإيداع','Cash held for deposit')}</button>`;
    }
    async function openHeldDeposits(){
        const actor=ABCentral.actor.id,authority=ABCentral.authorityVersion;
        const guard=()=>{if(actor!==ABCentral.actor?.id||authority!==ABCentral.authorityVersion)throw Error('staleSession');};
        const [data,handovers]=await Promise.all([ABCentral.api('ledger/deposits/held-summary'),ABCentral.api('ledger/custody/deposit-handover')]);guard();
        const dialog=document.createElement('dialog');dialog.className='record-form-dialog';dialog.dataset.centerOwned='1';
        const names=new Map((app.state.companies||[]).map(company=>[company.id,
            (getLocale()==='ar'?company.arabicName:company.englishName)||company.englishName]));
        dialog.innerHTML=`<h2>${t('عهدتي للإيداع','My cash held for deposit')}</h2>
            ${data.rows.map((row,index)=>`<section class="record-section"><h3>${e((getLocale()==='ar'?row.nameAr:row.nameEn)||names.get(row.companyId)||row.companyId)}</h3>
              <p>${e(WorkspaceUI.formatNumber(row.amount))} ${e(row.currency)}</p><ul>${row.accounts.map(account=>`<li>${e(account.name)} · ${e(account.lastFour)}</li>`).join('')}</ul>
              ${row.accounts.length?`<button class="secondary-btn" data-hold="${index}">${t('إيداع','Enter deposit')}</button>`:''}</section>`).join('')}
            ${data.pending.map((row,index)=>`<p>${e(names.get(row.company_id)||row.company_id)} · ${e(WorkspaceUI.formatNumber(row.amount))} ${e(row.currency)}
                <button class="secondary-btn" data-pending-hold="${index}">${t('تحقق وأغلق الإيداع','Verify and close deposit')}</button></p>`).join('')}
            ${handovers.outgoing.map((row,index)=>`<p>${e(row.siteName||'')} ${e(names.get(row.company_id)||row.company_id)} · ${e(WorkspaceUI.formatNumber(row.amount))} AED
                <button class="secondary-btn" data-handover="${index}">${t('طلب تسليم العهدة','Request handover')}</button></p>`).join('')}
            ${handovers.incoming.map((row,index)=>`<p>${e(names.get(row.company_id)||row.company_id)} · ${e(WorkspaceUI.formatNumber(row.amount))} ${e(row.currency)}
                <button class="secondary-btn" data-receive-hold="${index}">${t('تأكيد الاستلام','Confirm receipt')}</button></p>`).join('')}
            <button type="button" class="secondary-btn" data-close>${t('إغلاق','Close')}</button>`;
        dialog.querySelector('[data-close]').onclick=()=>dialog.remove();
        for(const control of dialog.querySelectorAll('[data-handover]'))control.onclick=()=>{
            const row=handovers.outgoing[Number(control.dataset.handover)];
            CenterForms.form(t('تسليم العهدة','Hand over custody'),[{name:'amount',ar:'المبلغ',en:'Amount',value:row.amount}],
                async(d,key)=>{guard();await ABCentral.api('ledger/custody/handovers','POST',{
                    companyId:row.company_id,siteId:row.siteId,receiverId:row.receiver_id,currency:'AED',amount:d.amount,
                },key);guard();dialog.remove();await openHeldDeposits();});
        };
        for(const control of dialog.querySelectorAll('[data-receive-hold]'))control.onclick=()=>{
            const row=handovers.incoming[Number(control.dataset.receiveHold)];
            CenterForms.form(t('استلام العهدة','Receive custody'),[
                {name:'actual',ar:'المستلم فعلياً',en:'Actually received',value:row.amount},
                {name:'reason',ar:'بيان الاستلام',en:'Receipt note'},
            ],async(d,key)=>{guard();await ABCentral.api('ledger/custody/handovers/'+row.id+'/receive','POST',d,key);
                guard();dialog.remove();await openHeldDeposits();});
        };
        for(const control of dialog.querySelectorAll('[data-hold]'))control.onclick=()=>{
            const row=data.rows[Number(control.dataset.hold)];
            CenterForms.form(t('إيداع نقد','Cash deposit'),[
                {name:'bankAccountId',ar:'حساب الإيداع',en:'Deposit account',value:row.bankAccountId||'',options:row.accounts},
                {name:'amount',ar:'المبلغ',en:'Amount',value:row.amount},
                {name:'effectiveOn',ar:'تاريخ الإيداع',en:'Deposit date',type:'date',value:now()},
                {name:'slip',ar:'إيصال الإيداع (صورة أو PDF)',en:'Deposit slip (image or PDF)',type:'file'},
                {name:'reference',ar:'مرجع الإيداع',en:'Deposit reference'},
            ],async({slip,...d},key)=>{guard();
                const documentVersionId=await attachSlip(slip,d.bankAccountId,d.effectiveOn);
                guard();await ABCentral.api('ledger/deposits','POST',{...d,documentVersionId,companyId:row.companyId,currency:row.currency},key);
                guard();dialog.remove();await openHeldDeposits();});
        };
        for(const control of dialog.querySelectorAll('[data-pending-hold]'))control.onclick=()=>{
            const row=data.pending[Number(control.dataset.pendingHold)];
            CenterForms.form(t('التحقق من الإيداع','Verify deposit'),[
                {name:'confirmedAmount',ar:'المبلغ المؤكد',en:'Confirmed amount',value:row.amount},
                {name:'effectiveOn',ar:'تاريخ الإيداع',en:'Deposit date',type:'date',value:now()},
                {name:'bankConfirmation',ar:'بيان إثبات البنك',en:'Bank proof details'},
                {name:'accountAndDateVerified',ar:'تحققت من الحساب والتاريخ',en:'I verified the account and date',type:'checkbox'},
            ],async(d,key)=>{guard();await ABCentral.api('ledger/deposits/'+row.id+'/confirm','POST',d,key);
                guard();dialog.remove();await openHeldDeposits();});
        };
        document.body.append(dialog);FloatingRecords.open(dialog);
    }
    function showAgentInvoice(row,id,button){
                    const texts=[['رقم الفاتورة','Invoice number',row.invoiceNumber],['البند','Item',t(row.name_ar,row.name_en)],
                        ['المبلغ','Amount',WorkspaceUI.formatNumber(row.amount)+' '+row.currency],['المستحق','Outstanding',row.outstanding],
                        ['تاريخ الاستحقاق','Due date',row.dueOn],['مرجع المستند الخارجي','External document reference',row.externalReference],
                        ['الوصف','Description',row.description]];
                    const modal=document.createElement('dialog');
                    modal.className='ld-invoice-details';
                    modal.innerHTML='<form method="dialog"><button type="submit" aria-label="'+t('إغلاق','Close')+'">×</button></form>'+
                        '<dl>'+texts.filter(([, ,value])=>value).map(([ar,en,value])=>'<dt>'+e(t(ar,en))+'</dt><dd>'+e(value)+'</dd>').join('')+'</dl>'+GroupAgentsUI.button('invoice',id);
                    if(!row.contracting_company_id)addDocumentActions(modal,'invoice',id,row);
                    document.body.append(modal);
                    modal.addEventListener('close',()=>{modal.remove();button?.focus();},{once:true});
                    modal.showModal();
    }
    async function openCashFund(companyId,receiverId,currency){
        if(ABCentral.actor?.roleId!=='owner')return;
        if(actor!==ABCentral.actor.id){reset();actor=ABCentral.actor.id;}
        context=null;
        co=companyId;
        tab='funds';
        app.state.currentPage='financialManagement';
        await load(true);
        const setup=document.querySelector('[data-ld-form="fund"]');
        if(!setup||co!==companyId)return;
        setup.closest('details').open=true;
        setup.elements.kind.value='cash';
        setup.elements.currency.value=currency;
        if(receiverId)setup.elements.holderId.value=receiverId;
        setup.elements.namedItem('name').focus();
    }
    root.LedgerUI = {openWork:async(companyId,customerId)=>{
        if(actor!==ABCentral.actor?.id){reset();actor=ABCentral.actor.id;}
        context=null;co=companyId;workVehicle='';workCustomer=customerId;tab='work';app.state.currentPage='financialManagement';await load(true);
    },bindCashSite,openCashFund,openAgentInvoice:async(context)=>{
        let row;
        try{row=await api('invoices/'+context.id+'/details?'+new URLSearchParams({companyId:context.company.id}));}
        catch(error){if(error.message!=='notFound'||!context.invoice)throw error;row=context.invoice;}
        showAgentInvoice(row,context.id);
    },openDeposit:async companyId=>{
        if(!ABCentral.actor?.canEnterLedger&&ABCentral.actor?.roleId!=='owner')return openHeldDeposits();
        if(actor!==ABCentral.actor?.id){reset();actor=ABCentral.actor.id;}
        context=null;co=companyId;tab='deposits';app.state.currentPage='financialManagement';await load(true);
    },depositMenu,openHeldDeposits,collectionMenu,openPendingCash,openReceivables:async(customerId,sourceScroll=0)=>{if(actor!==ABCentral.actor?.id){reset();actor=ABCentral.actor?.id;}context=null;ReceivablesUI.prepare(customerId,sourceScroll);tab='receivables';app.state.currentPage='financialManagement';await load(true);},openVouchers:async(companyId)=>{if(actor!==ABCentral.actor?.id){reset();actor=ABCentral.actor?.id;}context={companyId};co=companyId;tab='vouchers';app.state.currentPage='financialManagement';await load();context=null;}, openNotification: async (companyId) => { if(actor!==ABCentral.actor?.id){reset();actor=ABCentral.actor?.id;}context={companyId};co = companyId; tab = 'dashboard'; app.state.currentPage = 'financialManagement'; await load();context=null; }, render: renderPage, bind, reset, openCollection, canEnter: () => ABCentral?.enabled && (ABCentral.actor?.roleId==='owner'||ABCentral.actor?.canEnterLedger===true) };
})(globalThis);
