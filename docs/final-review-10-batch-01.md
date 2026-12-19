# تقرير الدفعة الأولى للمراجعة النهائية

[مسودة المراجعة #216](https://github.com/dubai717/ab-group-demo/pull/216) · [سجل الملاحظات](final-review-10.md) · [أمر المالك](https://github.com/dubai717/ab-group-demo/pull/216#issuecomment-7868253176)

أُجري العمل على الفرع المستقل `review/final-review-10` انطلاقاً من `8932104`. جميع شواهد التنفيذ محلية ببيانات اصطناعية. لم تُمنح صلاحيات فعلية ولم تتغير بيانات المالك، ولم يحدث دمج أو نشر.

## نتائج التحقق

نجح 140 اختبارًا في حزمة الخادم على PostgreSQL 17، تشمل عزل الشركات والقيود والتكرار واستعادة النسخ الاحتياطية. نجح 149 اختبارًا في حزمة JavaScript، وفحص TypeScript وفحص الفروق. نُفذ اختبار إنشاء الحساب المنفرد واختبارات الواجهة البرمجية المستهدفة مجدداً بعد آخر إصلاح. هذه أعداد حزم منفصلة دون جمع الإعادات.

## حدود التفويض المالي

| الوظيفة | الأذونات التي روجعت |
| --- | --- |
| إنشاء حساب فقط | `bank_create` لنطاق الشركة. لا يتطلب `bank_view` أو `bank_edit` أو `bank_close` |
| الحركات والإيرادات والمصروفات | `finance_view` مع فصل `finance_create` و`finance_approve` و`finance_cheques` |
| الفواتير وسندات القبض والصرف والإيداعات | `ledger_view` لسجل المستندات. تبقى صلاحيات الإنشاء والإيداع والتحقق منفصلة |
| تقارير التحصيل والعهد | `ledger_collection_report_view` و`ledger_custody_view`. تبقى إجراءات التسليم والاستلام منفصلة |
| الأرصدة والتقارير | تُشترط `finance_sensitive` مع نطاق العرض المناسب للأرصدة في المسارات المعدلة. لا يلزم منح `ledger_report` لمجرد مراجعة التحصيل |

تعتمد حماية العمليات الحساسة على تصنيف المصدر. لا يجوز اعتبار الوصف الحر مصنفاً آلياً. لم يُعتمد تفويض شامل لأي موظف، ولم تُغيّر استثناءات المالك.

## AB-011 · FR10-001 · جزئي

تجاهل مرشح المنح الوحدة الأساسية والإضافية للموظف واعتمد عضوية حسابه فقط. كما أغفلت بيانات التهيئة نطاق المجموعة.

ربطت مرشح المالك بوحدات ملف الموظف عند توفرها دون تغيير عضوية حسابه. ميّزت النطاق ومنعت منحاً جديدة لوحدة غير نشطة. يمكن للمالك أرشفة الوحدة غير النشطة المطابقة لاسم وحدة نشطة بعد فحص الموظفين والمهام والمنح والإعدادات.

نجح اختبار وحدتين بالاسم نفسه واختبار الإخفاء، واختيار الموظف من وحدتيه الأساسية والإضافية في Chromium. لا يُثبت الاختبار ارتباط أي موظف فعلي. الأرشفة منطقية فقط.

**التغييرات**  [42d258f](https://github.com/dubai717/ab-group-demo/commit/42d258fa7e9c0b9c25d790ac5f3d5524c417d076) · [349de72](https://github.com/dubai717/ab-group-demo/commit/349de72626f5a71112b9f2be6af457fec0df6acf)

**الملفات بالإضافة إلى السجل**  `backend/src/app.ts`، `backend/src/data.ts`، `backend/src/personnel-directory.ts`، `backend/src/view-as.ts`، `backend/tests/final-directory.test.ts`، `backend/tests/final-units.browser.cjs`، `personnel-ui.js`، `user-management.js`

## AB-012 · FR10-002 · منفذ

كان العرض يقرأ الشركة المرجعية حتى عند اختيار المجموعة، وكان المحرر يعطّل النوع والنطاق بلا تفسير ويتجاهل تغيير الشركة.

أخفيت الشركة المرجعية في نطاق المجموعة ووحّدت عرض الاسم والرمز ووضحت الحقول الثابتة. بقي المسؤول والوصف قابلين للتعديل.

نجح الحفظ وإعادة القراءة ورفض تضييق النطاق. تحقّق المتصفح من الاسم الإنجليزي وإخفاء الشركة. لم تُنقل وحدة إلى نطاق آخر.

**التغييرات**  [99aa026](https://github.com/dubai717/ab-group-demo/commit/99aa0262f014918ae6fd0b65de5ad57272cca9e1)

**الملفات بالإضافة إلى السجل**  `app.js`، `backend/src/personnel-directory.ts`، `backend/tests/final-directory.test.ts`، `personnel-ui.js`

## AB-016 · FR10-003 · جزئي

كانت صلاحية bank_create مستقلة، لكن القائمة تفقد حالة الشركة عند غياب قراءة الشركات، ويتبع الحفظ طلب قراءة محظور. كما ظهرت أرصدة لبعض من يجمعون عرض البنك والعرض التشغيلي.

أرسلت حالة الشركات المسموح بالإضافة فيها، ومنعت قراءة الحساب بعد إنشائه دون تفويض. قيدت الرصيد الابتدائي بالصفر دون التفويض الحساس. حجبت الأرصدة والكشوف والعمليات المصنفة حساسة في المسارات المفحوصة. منعت الموظف من اعتماد حركته وسند صرفه وقيده اليدوي وكشفه في المسارات المعدلة.

نجح اختبار متصفح بموظف اصطناعي بصلاحية الإضافة وحدها، وظهر طلب إنشاء واحد دون قراءة أو رصيد. نجحت اختبارات الرفض عبر الشركات، والإخفاء ثم التفويض الحساس، والشيكات والعهد والقيود والتكرار. بقيت مراجعة التصنيف الشامل في جميع التقارير والمصادر القديمة.

**التغييرات**  [a363bb2](https://github.com/dubai717/ab-group-demo/commit/a363bb21b3a2e792c423cd71ec8957c29b1c5504) · [794e746](https://github.com/dubai717/ab-group-demo/commit/794e7460300fe42f62cdd794459b744141c32a0f) · [b8ad965](https://github.com/dubai717/ab-group-demo/commit/b8ad965181c306fc2a1147473361f68564fee8d2) · [1df20b1](https://github.com/dubai717/ab-group-demo/commit/1df20b1a2c41cc17e36e5d161230ad077aa20e68)

**الملفات بالإضافة إلى السجل**  `backend/src/app.ts`، `backend/src/finance.ts`، `backend/src/financial-package.ts`، `backend/src/ledger.ts`، `backend/src/registers.ts`، `backend/tests/final-bank.browser.ts`، `backend/tests/final-finance.test.ts`، `backend/tests/finance.integration.test.ts`، `bank-accounts.js`، `central-client.js`، `finance-workbench.js`

## AB-013 · FR10-004 · منفذ مع تحقق جزئي

كانت إعادة رسم الملف تُنشئ النموذج في أسفل المحتوى دون نقل التركيز.

نقلت التركيز والتمرير إلى محررات الموظف والعميل والمركبة والشركة. يعيد حفظ الموظف تحميل ملف العرض ويعيد التركيز إليه.

نجح اختبار الموظف على عروض 390 و768 و1366 بكسل. لم يجر اختبار بصري مستقل لكل ملف آخر على كل جهاز.

**التغييرات**  [b764cd5](https://github.com/dubai717/ab-group-demo/commit/b764cd5c069cb9c33568c2f5294623f62e413cac)

**الملفات بالإضافة إلى السجل**  `company-documents.js`، `customers.js`، `personnel-ui.js`، `vehicles.js`، `workspace-ui.js`

## AB-014 · FR10-005 · منفذ

كررت المعاينة الإجراء مرة لكل شركة.

جمعت أسطر الأثر بحسب الموظف والإجراء والإضافة أو السحب، مع عدد التغييرات ونطاق الشركات وتفاصيل قابلة للتوسيع.

نجحت اختبارات القوالب الحقيقية في القاعدة المحلية. اختبر المتصفح استجابة معاينة اصطناعية لشركتين مع توسيع وإلغاء دون تطبيق.

**التغييرات**  [d2bc2ec](https://github.com/dubai717/ab-group-demo/commit/d2bc2ece16fed9baecb8106b2a9303e035c22fb0) · [779b470](https://github.com/dubai717/ab-group-demo/commit/779b4701316541df9b00396ff1dce4806848c41a)

**الملفات بالإضافة إلى السجل**  `backend/tests/final-units.browser.cjs`، `user-management.js`

## AB-015 · FR10-006 · منفذ مع تحقق جزئي

كان فشل التحقق يقود إلى إعادة تحميل تفقد المدخلات. لم تتسلسل كل طلبات المال المتزامنة بالمفتاح نفسه.

أضفت تنبيهاً قبل الانتهاء بدقيقتين إن أمكن، واستئناف الحساب نفسه بكلمة المرور، وفصلت تعطل المزود عن فقدان الجلسة. تسلسلت طلبات الكتابة المالية التي تحمل مفتاح تكرار واحداً.

أزال الاختبار ملف تعريف الارتباط ثم تحقّق من رفض الحفظ وعودة الجلسة وبقاء المدخل دون إعادة إرسال. يعتمد الاستئناف على بقاء الصفحة والهوية والصلاحيات. لا يغطي انقطاع المتصفح بالكامل أو حفظاً موزعاً على عدة طلبات مستقلة.

**التغييرات**  [80aeec3](https://github.com/dubai717/ab-group-demo/commit/80aeec329bd0da572d97b033eb8717bb3a633681)

**الملفات بالإضافة إلى السجل**  `backend/src/app.ts`، `backend/tests/final-review.browser.cjs`، `central-client.js`

## AB-003 · FR10-007 · جزئي

لا يملك حساب تشغيل قاعدة البيانات حذف سجلات الموظفين، ويُنشئ كل ملف أثراً تدقيقياً.

أضفت للمالك أرشفة المكرر بتأكيد الرقم والإصدار. يُرفض الملف المرتبط بحساب أو مسؤولية أو علاقة مانعة. تتحقق الخدمة من المفاتيح الخارجية وتُبقي التدقيق والتاريخ.

نجح رفض غير المالك والرقم الخطأ والإصدار القديم والحساب المرتبط. لا حذف نهائي ولا تغيير لملف فعلي.

**التغييرات**  [741f9fe](https://github.com/dubai717/ab-group-demo/commit/741f9fee2b367e7ec5c5ef8d0165da965e48959b)

**الملفات بالإضافة إلى السجل**  `backend/src/personnel-directory.ts`، `backend/src/personnel-domain.ts`، `backend/tests/final-staff.test.ts`، `personnel-ui.js`

## AB-004 · FR10-008 · جزئي

لم يوجد سبب أرشفة خاص بالاختبار.

أضفت سبباً مستقلاً للملف التجريبي مع الحماية نفسها دون تشغيل إجراء إنهاء الخدمة أو إنشاء تسوية.

نجح التحقق من عدم إنشاء إنهاء خدمة. يظل السجل غير نشط وقابلاً للتتبع. لم يُفحص أو يتغير سجل حقيقي.

**التغييرات**  [330f73a](https://github.com/dubai717/ab-group-demo/commit/330f73a832a2b8e70ae52178a9768189eb46003e)

**الملفات بالإضافة إلى السجل**  `backend/src/personnel-directory.ts`، `backend/tests/final-staff.test.ts`، `personnel-ui.js`

## AB-008 · FR10-009 · جزئي

كانت الأدلة الثابتة متاحة بمسارات عامة ولا تراعي صلاحيات مستخدم النظام المركزي.

يعرض الدليل الأقسام المدرجة للمستخدم ويشرح الأدوات المدعومة المتاحة على الشاشة بعد مقارنة الهوية والمنح. أزلت مسارات الملفات الثابتة من الخادم المركزي.

نجح اختبار عدم عرض شرح البنك أو بيانات الموظف في دليل شؤون الموظفين. عند اختلاف المنح يتوقف الدليل ويطلب تحديث الصفحة. تغطية الشرح ليست شاملة لجميع وظائف النظام.

**التغييرات**  [4c0d704](https://github.com/dubai717/ab-group-demo/commit/4c0d7049cd149d2de01a861dfc3bfc8d93f6bdd4)

**الملفات بالإضافة إلى السجل**  `app.js`، `backend/src/app.ts`، `backend/tests/final-review.browser.cjs`، `workspace-ui.js`

## AB-009 · FR10-010 · منفذ للأدوات المدعومة

لم يوضّح الدليل موضع الأداة الفعلي.

أضفت رسوماً وزر انتقال يركز على الأداة ويبرزها دون تنفيذها.

نجح اختبار العربية والإنجليزية على شاشة هاتف اصطناعية. توضح اللقطتان أدناه النتيجة.

**التغييرات**  [2adcfef](https://github.com/dubai717/ab-group-demo/commit/2adcfeff574a200b1afde762c66d24e29bc3ca00) · [2a363ea](https://github.com/dubai717/ab-group-demo/commit/2a363eaf6cb2382c9f79b3293896903f6751e751)

**الملفات بالإضافة إلى السجل**  `backend/tests/final-review.browser.cjs`، `docs/final-review-10/guide-10-ar.png`، `docs/final-review-10/guide-10-en.png`، `styles.css`، `workspace-ui.js`

![الدليل العربي](final-review-10/guide-10-ar.png) ![الدليل الإنجليزي](final-review-10/guide-10-en.png)

## AB-017 · FR10-011 · منفذ مع تحقق جزئي

كان طلب الاسترداد يتحقق من المستند والأساس القانوني، دون اشتراط دين متأخر أو متابعة مسجلة. اشترط الإسناد اعتماداً مسبقاً.

أضفت فحص المتأخرات والمتابعة ومهلة الوعد أو التمديد عند الطلب والاعتماد والإسناد، وتسجيل معرّفات الشواهد وعرض مراجعة التواصل والوعود والجدولة.

نجح رفض الطلب بلا متابعة والإسناد قبل الاعتماد، ثم مسار الاعتماد والإسناد وحفظ الدين. يقبل النظام ملاحظة متابعة مرحلية أو محاولة تحصيل مسجلة. لا يوجد عدد محاولات مفروض. تبقى كفاية الإثبات والقرار القانوني لدى المراجع. يلزم اختبار إضافي للوعود المستقبلية مع وحدة التحصيل المفعلة.

**التغييرات**  [7e35d1a](https://github.com/dubai717/ab-group-demo/commit/7e35d1a550d2b12cbeb28a237278d960b78a0a86) · [0259a0e](https://github.com/dubai717/ab-group-demo/commit/0259a0e109f99a8a9f2f0d835a8c0688079681d9)

**الملفات بالإضافة إلى السجل**  `backend/src/vehicles.ts`، `backend/tests/vehicles.integration.test.ts`، `vehicles.js`

## تداخل العمل

تطابق أساس المسودة مع آخر رأس لفرع التجربة عند الفحص. تبيّن اشتراك الملفات التالية مع طلبات أخرى مفتوحة. الاشتراك في ملف لا يثبت وجود تعارض أسطر. لم تُنقل تغييرات هذه الطلبات إلى الفرع. يجب إعادة الفحص عند تغيّر الأساس وقبل أي دمج معتمد.

| طلب المراجعة | الملفات المشتركة |
| --- | --- |
| [#209](https://github.com/dubai717/ab-group-demo/pull/209) | `app.js`، `backend/src/app.ts`، `backend/src/data.ts`، `customers.js`، `styles.css` |
| [#166](https://github.com/dubai717/ab-group-demo/pull/166) | `backend/src/vehicles.ts`، `vehicles.js` |
| [#154](https://github.com/dubai717/ab-group-demo/pull/154) | `customers.js`، `styles.css` |
| [#139](https://github.com/dubai717/ab-group-demo/pull/139) | `styles.css` |
| [#135](https://github.com/dubai717/ab-group-demo/pull/135) | `user-management.js` |
| [#128](https://github.com/dubai717/ab-group-demo/pull/128) | `app.js`، `backend/src/app.ts`، `styles.css`، `vehicles.js` |
| [#116](https://github.com/dubai717/ab-group-demo/pull/116) | `app.js`، `backend/src/app.ts`، `backend/src/data.ts`، `backend/src/finance.ts`، `backend/src/ledger.ts`، `backend/src/personnel-domain.ts`، `backend/src/vehicles.ts`، `backend/src/view-as.ts`، `central-client.js`، `customers.js`، `personnel-ui.js`، `styles.css`، `user-management.js`، `vehicles.js`، `workspace-ui.js` |
| [#115](https://github.com/dubai717/ab-group-demo/pull/115) | `app.js`، `backend/src/app.ts`، `backend/src/finance.ts`، `backend/src/financial-package.ts`، `backend/src/ledger.ts`، `backend/src/personnel-domain.ts`، `backend/src/vehicles.ts`، `central-client.js`، `finance-workbench.js`، `personnel-ui.js`، `styles.css`، `vehicles.js`، `workspace-ui.js` |
| [#114](https://github.com/dubai717/ab-group-demo/pull/114) | `backend/src/ledger.ts` |
| [#89](https://github.com/dubai717/ab-group-demo/pull/89) | `backend/src/app.ts` |
| [#61](https://github.com/dubai717/ab-group-demo/pull/61) | `backend/src/app.ts`، `backend/src/personnel-domain.ts`، `backend/src/vehicles.ts`، `customers.js`، `personnel-ui.js`، `styles.css`، `user-management.js`، `vehicles.js`، `workspace-ui.js` |
| [#73](https://github.com/dubai717/ab-group-demo/pull/73) | `app.js`، `backend/src/app.ts`، `backend/src/data.ts`، `backend/src/ledger.ts`، `backend/src/vehicles.ts`، `styles.css`، `user-management.js` |
| [#9](https://github.com/dubai717/ab-group-demo/pull/9) | `bank-accounts.js` |
| [#8](https://github.com/dubai717/ab-group-demo/pull/8) | `app.js`، `bank-accounts.js`، `styles.css` |
| [#7](https://github.com/dubai717/ab-group-demo/pull/7) | `app.js`، `company-documents.js`، `styles.css` |
| [#6](https://github.com/dubai717/ab-group-demo/pull/6) | `app.js`، `company-documents.js`، `styles.css` |
