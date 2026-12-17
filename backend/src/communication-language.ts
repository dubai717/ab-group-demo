import { z } from "zod";
export const languages = ["ar", "en", "ur", "ml"] as const;
export const localeSchema = z.enum(languages);
export function preference(profile: any) {
  const choice = localeSchema.safeParse(profile.communicationLanguage);
  return {
    locale: choice.success ? choice.data : ("en" as const),
    missingLanguage: !choice.success,
  };
}
export const serviceTemplates = {
  invoice: [
    "صدرت فاتورة لملفكم رقم {{1}}. التفاصيل في بوابة العميل.",
    "An invoice was issued for file {{1}}. See your customer portal.",
    "فائل {{1}} کے لیے انوائس جاری ہو گئی ہے۔ تفصیلات کسٹمر پورٹل پر دیکھیں۔",
    "ഫയൽ {{1}} സംബന്ധിച്ച ഇൻവോയ്സ് നൽകിയിട്ടുണ്ട്. വിശദാംശങ്ങൾ ഉപഭോക്തൃ പോർട്ടലിൽ കാണാം.",
  ],
  registration: [
    "اقترب موعد تجديد تسجيل المركبة للملف {{1}}.",
    "Vehicle registration renewal is approaching for file {{1}}.",
    "فائل {{1}} کی گاڑی کی رجسٹریشن کی تجدید کا وقت قریب ہے۔",
    "ഫയൽ {{1}} ലെ വാഹന രജിസ്ട്രേഷൻ പുതുക്കാനുള്ള തീയതി അടുത്തിരിക്കുന്നു.",
  ],
  insurance: [
    "اقترب انتهاء وثيقة التأمين للملف {{1}}.",
    "The insurance policy for file {{1}} expires soon.",
    "فائل {{1}} کی انشورنس پالیسی جلد ختم ہو رہی ہے۔",
    "ഫയൽ {{1}} ലെ ഇൻഷുറൻസ് പോളിസി ഉടൻ കാലഹരണപ്പെടും.",
  ],
  missing_documents: [
    "توجد مستندات مطلوبة للملف {{1}}. يرجى مراجعة البوابة الآمنة.",
    "Documents are required for file {{1}}. Please check the secure portal.",
    "فائل {{1}} کے لیے دستاویزات درکار ہیں۔ براہ کرم محفوظ پورٹل دیکھیں۔",
    "ഫയൽ {{1}} ന് രേഖകൾ ആവശ്യമാണ്. സുരക്ഷിത പോർട്ടൽ പരിശോധിക്കുക.",
  ],
  order_status: [
    "تغيرت حالة الطلب للملف {{1}}. راجع البوابة للتفاصيل.",
    "The request status for file {{1}} changed. Check the portal for details.",
    "فائل {{1}} کی درخواست کی حیثیت بدل گئی ہے۔ تفصیلات پورٹل پر دیکھیں۔",
    "ഫയൽ {{1}} ലെ അപേക്ഷയുടെ നില മാറി. വിശദാംശങ്ങൾക്ക് പോർട്ടൽ പരിശോധിക്കുക.",
  ],
  appointment: [
    "تذكير بموعد الخدمة المحجوز للملف {{1}}.",
    "Reminder of the service appointment booked for file {{1}}.",
    "فائل {{1}} کے لیے طے شدہ سروس کی ملاقات کی یاد دہانی۔",
    "ഫയൽ {{1}} നായി ബുക്ക് ചെയ്ത സേവനത്തിന്റെ അപ്പോയിന്റ്മെന്റ് ഓർമ്മപ്പെടുത്തുന്നു.",
  ],
};

// Translate complete known patterns only. Variable text is copied verbatim, never generated.
const phrases = [
  ...Object.values(serviceTemplates),
  ["مرحباً", "Hello", "سلام", "നമസ്കാരം"],
  ["شكراً", "Thank you", "شکریہ", "നന്ദി"],
  ["مرحباً {{1}}", "Hello {{1}}", "سلام {{1}}", "നമസ്കാരം {{1}}"],
  [
    "رقم الفاتورة {{1}}",
    "Invoice number {{1}}",
    "انوائس نمبر {{1}}",
    "ഇൻവോയ്സ് നമ്പർ {{1}}",
  ],
  ["المبلغ {{1}}", "Amount {{1}}", "رقم {{1}}", "തുക {{1}}"],
  ["الموعد {{1}}", "Appointment {{1}}", "ملاقات {{1}}", "അപ്പോയിന്റ്മെന്റ് {{1}}"],
  [
    "تم استلام المستندات",
    "Documents received",
    "دستاویزات موصول ہو گئیں",
    "രേഖകൾ ലഭിച്ചു",
  ],
  ["أحتاج إلى مساعدة", "I need help", "مجھے مدد چاہیے", "എനിക്ക് സഹായം വേണം"],
  [
    "هل يمكن تغيير الموعد؟",
    "Can I reschedule?",
    "کیا میں وقت بدل سکتا ہوں؟",
    "സമയം മാറ്റാമോ?",
  ],
];
export function translate(text: string, target: (typeof languages)[number]) {
  const result = [];
  for (const line of text.split("\n")) {
    let translated: string | undefined;
    for (const set of phrases) {
      for (const pattern of set) {
        const [prefix, suffix] = pattern.split("{{1}}");
        if (
          suffix === undefined
            ? line === prefix
            : line.startsWith(prefix) &&
              line.endsWith(suffix) &&
              line.length > prefix.length + suffix.length
        ) {
          translated = set[languages.indexOf(target)].replace("{{1}}", () =>
            line.slice(prefix.length, line.length - (suffix?.length || 0)),
          );
          break;
        }
      }
      if (translated) break;
    }
    if (!translated) return null;
    result.push(translated);
  }
  return result.join("\n");
}

// The browser only receives translatable spans for its already installed local model.
// Copy names and numeric references verbatim across both scripts and all locales.
export function translationParts(text: string, fullName: string) {
  const names = [fullName, ...fullName.split(/\s+/)]
    .filter(Boolean)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const facts = new RegExp(
    [
      ...names,
      /(?<![\p{L}\p{N}])(?:\p{L}{1,32}[-_/#]){0,4}\p{L}*\p{N}[\p{L}\p{N}]*(?:[-_/.,:–][\p{L}\p{N}]+)*/u
        .source,
      /\b(?:AED|USD|EUR|INR|PKR)\b|د\.إ|[$€₹]/u.source,
    ].join("|"),
    "giu",
  );
  return text
    .split(new RegExp("(" + facts.source + ")", facts.flags))
    .map((value, i) => ({ value, locked: i % 2 === 1 }));
}
export function checkedTranslation(
  original: string,
  target: (typeof languages)[number],
  result: string,
  fullName: string,
) {
  const known = translate(original, target);
  if (known) return known === result;
  const facts = (text: string) =>
    translationParts(text, fullName)
      .filter((p) => p.locked)
      .map((p) => p.value);
  return JSON.stringify(facts(original)) === JSON.stringify(facts(result));
}
