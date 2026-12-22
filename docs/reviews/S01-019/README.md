# S01-019 | المراجعة العملية

جميع اللقطات من متصفح Chromium متصل بخادم محلي وقاعدة اختبار منفصلة. أرقام السندات في الصور تخص الاختبار وحده. لا توجد تهيئة بيانات أو تغييرات في الصلاحيات أو القيود أو طريقة التسوية.

| الاختبار | الدليل |
|---|---|
| اختيار القوالب الثمانية بالتتابع، لون القالب النشط، الحفظ وإعادة التشغيل والتعديل كنسخة | [الهاتف](reports-ar.png) · [الكمبيوتر](reports-en.png) |
| اختيار موضوع محدد، العودة والتقدم وتثبيت الإطار على البحث بعد إعادة رسم التقرير | [الموضوعات](topics-ar.png) · [Topics](topics-en.png) · [الخطوة](guide-ar.png) · [Step](guide-en.png) |
| عرض تسليم التمويل ضمن التنفيذ وتوسيع مراحل الطلب الأصلي | [الموافقات](approvals.png) |
| مصدر التمويل ورصيد الصندوق والمتاح للمستثمر والتوقع بعد التسليم | [التمويل](funding.png) |
| فصل المبلغ المعلق عن إجمالي العهدة المؤكدة | [عهدة التحصيل والتمويل](custody.png) |
| المستلم المخول من مهامي ومن لوحة التحكم، رفض المبلغ غير المطابق ثم تأكيد صحيح. أُغلقت مهمة وظهرت مهمة تسجيل واحدة | [الكمبيوتر](task-desktop.png) · [الهاتف](task.png) |
| السند المعلق نفسه قبل توفر حساب وبعد توفر حساب مؤهل وحساب لشركة أخرى. الاختبار يتوقف قبل حفظ الشيك | [سبب عدم الإتاحة](cheque.png) · [الحساب المؤهل](eligible.png) |

## حدود التحقق

- التغطية أدناه تحصي مسارات الدليل الثابتة. اختُبر الإرشاد تفاعليًا في التقارير. لا تمثل المصفوفة اجتيازًا يدويًا لكل إجراء بكل دور. يعتمد ظهور الموضوع على ظهور أداة بدايته. إذا تطلبت الخطوة فتح سجل أو اختيار عميل أو تنفيذ قرار يتولى الموظف ذلك بنفسه.
- تستخدم نافذة تأكيد التمويل مسار الاستلام الأصلي. تفتح المهام الأخرى الإجراء المعتمد بحسب نوع المهمة. لا يختصر الدليل أي اعتماد، ولا يرسل إشعارات خارجية.
- يتحقق اختبار اتفاقية المستثمر من ربط القسط المؤهل بالبند FI-000001 عند أول تسوية جزئية، وحماية حصة المستثمر وعدم تكرار القيد أو زيادة رصيد البنك بالتسوية. سند الصرف المعلق لا يثبت تسليم شيك أو صرفًا مصرفيًا.
- الأوامر التالية مخصصة للبيئة الاصطناعية مع PostgreSQL المحلي ومتصفح الاختبار. لا تستخدم بيانات اتصال التجربة. تُشغّل واجهة التقرير مع serve-business-centers-fixture والجدولة مع serve-forms-fixture.

```sh
mkdir -p work/ui19
AB_CAPTURE_19=1 AB_RECEIPT_BROWSER=1 node --import tsx --test backend/tests/group-investor-agreement.test.ts
AB_CAPTURE_19=1 node --import tsx backend/tests/work-amount.browser.ts
AB_CAPTURE_19=1 node backend/tests/report-guide.browser.cjs
node backend/tests/report-schedule.browser.cjs
```

## مصفوفة موضوعات الدليل

| الموضوع | Topic | الخطوات | أداة البداية | نقطة التحقق الأخيرة |
|---|---|---|---|---|
| التقارير الجاهزة والتصدير | Ready reports and export | 3 | `[data-report=template]` | راجع عدد النتائج ثم اختر Excel أو Word أو الطباعة للحفظ بصيغة PDF. |
| تخصيص تقرير وحفظه | Customize and save a report | 4 | `[data-report=build]` | احفظ باسم يوضح الغرض. تحفظ التعديلات نسخة مستقلة. |
| جدولة تقرير محفوظ | Schedule a saved report | 2 | `[data-report=schedule]` | راجع الشركة والدورية والتوقيت الإماراتي والمستلمين المخولين قبل أي حفظ. |
| مستحقات العمل والقبض | Work invoice and collection | 6 | `[data-ld=tab][data-id=work]` | اتركه فارغًا لإصدار الفاتورة وحدها. لا تؤكد القبض قبل الاستلام. |
| التسوية من سند محصّل | Settle a cleared receipt | 3 | `#wa details:has(> [data-wa=settlement]) > summary` | إعداد السند يحجز المتبقي ولا ينفذ الصرف. راجع قبل الاعتماد. |
| استكمال شيك العميل | Prepare the customer cheque | 3 | `[data-ld=pv-edit]` | أدخل الرقم الفعلي والتاريخ والاستحقاق والمستند. يُعتمد الشيك ويُسلّم ويُصرف بمراحل منفصلة. |
| مراجعة طلب واتخاذ القرار | Review and decide | 3 | `[data-lane=decision]` | اختر القرار المناسب. حدّد سبب الرفض أو الإعادة عند طلبه. الموافقة لا تصرف التمويل. |
| متابعة تنفيذ الطلب | Follow execution | 2 | `[data-lane=execution]` | وسّع المراحل للمقارنة بسجل القرار، ثم افتح الإجراء المطلوب. |
| تأكيد استلام التمويل | Confirm funding receipt | 3 | `[data-work-receipt],[data-board-receipt]` | التأكيد يغلق المهمة ويثبت العهدة. لا تؤكد بالنيابة عن غيرك. |
| مراجعة عهد الموظفين | Review employee custody | 2 | `.custody-group summary` | راجع مرجع التسليم والتسويات والرصيد، ثم افتح الطلب عند الحاجة. |
| تسليم تمويل المستثمر | Hand over investor funding | 3 | `[data-ve-disbursement-route],#ve-investor-deposited-cash [name=receiverId]` | طابق الإثبات والمستلم قبل الصرف الفعلي. تنشأ مهمة الاستلام تلقائيًا. |
| المؤشرات | Indicators | 2 | `[data-dashboard=refresh]` | حدّث النطاق ثم افتح المؤشر لمراجعة السجلات التي تكوّنه. |
| إضافة عميل | New customer | 3 | `[data-ws=customer][data-value=new],[data-cu=new]` | ابحث عن الهوية أولًا. أكمل الحقول الإلزامية وراجع بيانات التواصل قبل الحفظ. |
| بحث وتعديل عميل | Find and edit a customer | 3 | `#cu-filters [name=q]` | ابحث بالاسم أو الملف، وافتح السجل الصحيح قبل تعديل بياناته. |
| استيراد العملاء | Import customers | 2 | `[data-ws=customer][data-value=import]` | طابق أعمدة الملف وراجع التكرار والأخطاء في المعاينة قبل الاستيراد. |
| مستندات العميل | Customer documents | 2 | `[data-cu=tab][data-id=documents]` | اختر صاحب الملف ونوع المستند. تحقق من النسخة قبل الرفع. |
| طلبات المركبات | Vehicle requests | 2 | `[data-ws=vehicle][data-value=requests]` | افتح رقم الطلب الصحيح وطابق العميل ونوع التمويل قبل المتابعة. |
| تسجيل المركبة | Vehicle registration | 2 | `[data-ve=assign-registration-task],[data-ve=assign-next-stage]` | راجع مسؤول التسجيل والملكية والتأمين. لا تفعّل التسجيل قبل اكتمال المستندات. |
| التعاميم | Circulars | 2 | `[data-ve=tab][data-id=circulars],[data-circular]` | افتح التعميم المنطبق وسجّل النتيجة والإثبات للمركبة الصحيحة. |
| التجديد | Renewal | 2 | `[data-communication=expiry]` | طابق تاريخ الانتهاء ثم تابع التجديد حتى رفع المستند الجديد. |
| الفوترة | Billing | 3 | `[data-ld=tab][data-id=invoices]` | راجع الشركة والعميل والبند والاستحقاق. لا تُصدر فاتورة ثانية للمصدر نفسه. |
| التحصيل | Collection | 2 | `[data-ld=tab][data-id=collect]` | اختر المديونية والمبلغ الفعلي ووسيلة التحصيل قبل إعداد السند. |
| التسليم | Handover | 3 | `[data-ld=tab][data-id=custody]` | طابق السندات والعهدة والمستلم. يظل التسليم معلقًا حتى استلامه. |
| الصناديق | Cash funds | 2 | `[data-ld=tab][data-id=funds]` | حدد موقع التحصيل والشركة قبل مراجعة رصيد الصندوق. |
| الإيداع | Deposit | 3 | `[data-ld=tab][data-id=deposits]` | طابق مرجع البنك والسندات وإيصال الإيداع قبل التحقق. |
| التحويلات | Transfers | 3 | `[data-ld=tab][data-id=intercompany]` | تحقق من الجهة الدافعة والمستلمة والمبلغ قبل تسجيل التحويل. |
| الرقابة المالية | Financial oversight | 2 | `[data-ld=tab][data-id=dashboard]` | اختر الشركة وراجع الاستثناءات حسب الفترة والعملة. |
| ربط البنود | Item mapping | 2 | `[data-ld=tab][data-id=setup]` | افتح البند لمراجعة الربط. إعداد الاستبقاء داخل بند مستحقات العمل. |
| متابعة المهام | Task follow-up | 2 | `[data-work-filter=companyId]` | حدد النطاق وراجع المسؤول والاستحقاق ثم افتح الإجراء الأصلي. |
| إسناد مهمة | Assign a task | 3 | `[data-hr=new-task]` | حدد الشركة والمكلّف وعنوان المهمة والنتيجة المطلوبة وتاريخ الاستحقاق. |
| المراسلات | Messages | 2 | `[data-communication=compose]` | اختر القناة والمستلم المعتمدين. راجع النص دون إرسال أثناء التدريب. |
| الإشعارات | Notifications | 2 | `[data-communication=notice],[data-notice-vehicle],[data-notice-personnel]` | افتح الإشعار وطابق المرجع قبل متابعة المعاملة الأصلية. |
| العقود الخارجية | External contracts | 2 | `[data-contracting=profile],[data-contracting=new]` | راجع الرخصة والشركة ثم أدخل مدة العقد والخدمات. |
| فرص التسويق | Opportunities | 2 | `[data-marketing=new]` | حدد العميل ومسؤول الفرصة ثم حدّث مرحلة المتابعة بعد التواصل. |
| صلاحيات المستخدم | User permissions | 2 | `[data-account-permissions],[data-ws=action][data-value=user-new]` | حدّد الحساب والنطاق وقالب الوظيفة. لا تمنح صلاحية أثناء التدريب. |
| الشركات والرخص | Companies and licences | 2 | `[data-ws=action][data-value=company-new],[data-action=open-company-form]` | طابق الرخصة والاسم القانوني والفرع وتحقق من عدم التكرار. |
| الحساب البنكي | Bank account | 3 | `[data-ws=action][data-value=bank-new],[data-bk=new]` | راجع ملكية الشركة والعملة ورقم الحساب قبل الحفظ. |
| اتفاقيات المستثمر | Investor agreements | 2 | `[data-investor-registry=open],[data-investor=open]` | طابق هوية المستثمر ورقم الاتفاقية والنسخة الموقعة. |
| تسوية المستثمر | Investor settlement | 2 | `[data-investor=funding]` | راجع التحصيل البنكي وحصة المستثمر قبل إعداد التسوية. |
| ملف الموظف | Employee profile | 2 | `[data-hr=open],[data-hr=new]` | طابق الرقم والشركة ونطاق الوحدة الأساسية والإضافية قبل الحفظ. |
| الأرشفة | Archive | 2 | `[data-archive-search]` | ابحث بالاسم وتحقق من المالك والنسخة قبل المعاينة أو الأرشفة. |
| توجيه الوكلاء | Agent directives | 2 | `[data-agent-record],[data-received-agent-reports]` | تحقق من التفويض والميزانية ونطاق التقرير قبل أي تشغيل. |
| توثيق إنجاز مهمة | Record task completion | 3 | `[data-hr=task-complete],[data-hr=task-submit]` | بعد الحفظ راجع حالة المهمة وسجلها. الإرسال للمراجعة يختلف عن الإغلاق. |
| مسار التحويل بين شركتين | Intercompany transfer details | 3 | `[data-ld-form=intercompany] [name=toCompanyId]` | راجع قيمة الشيك والحسابات المتقابلة قبل التقديم. لا تكرر التحويل. |
