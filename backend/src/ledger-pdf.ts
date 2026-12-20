import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PDFDocument, rgb } from "pdf-lib";
import { requireOk } from "./core.js";
import { invoices, need, L } from "./ledger-domain.js";
import { customerCan } from "./customers.js";
import { receiptReference } from "./receivables.js";
const kit = createRequire(import.meta.url)("@pdf-lib/fontkit");
export const formRevision = "ab-ledger-bilingual-v1";
type Row = [string, string, string];
export type LedgerForm = {
  kind: "invoice" | "receipt";
  number: string;
  companyAr: string;
  companyEn: string;
  customer: string;
  customerNumber: string;
  date: string;
  amount: string;
  entries: Row[];
};
const date = (v: Date | string) =>
  (typeof v === "string" ? v : v.toISOString())
    .slice(0, 10)
    .split("-")
    .reverse()
    .join("/");
export async function ledgerForm(
  c: any,
  cipher: any,
  m: any,
  kind: LedgerForm["kind"],
  id: string,
  mode: "print" | "export" | "send",
  target?: { company: string; customer: string },
): Promise<LedgerForm> {
  const bill = kind === "invoice";
  const r = (
    await c.query(
      bill
        ? "select * from ab.vehicle_invoices where id=$1"
        : "select * from ab.finance_receipts where id=$1",
      [id],
    )
  ).rows[0];
  requireOk(r?.customer_id && !r.contracting_company_id, 404, "notFound");
  need(m, "view", r.company_id);
  need(m, mode === "send" ? "export" : mode, r.company_id);
  requireOk(
    customerCan(m, "view", r.company_id) &&
      (!target ||
        (r.customer_id === target.customer && r.company_id === target.company)),
    403,
    "denied",
  );
  const co = m.state.companies.find((x: any) => x.id === r.company_id);
  const cu = (
    await c.query(
      "select file_number,payload_cipher from ab.customers where id=$1 and company_id=$2",
      [r.customer_id, r.company_id],
    )
  ).rows[0];
  requireOk(co && cu, 404, "notFound");
  const p = cipher.open(cu.payload_cipher),
    money = (v: string) => v + " " + r.currency;
  const form: LedgerForm = {
    kind,
    number: String(
      bill ? r.invoice_number : r.receipt_number || r.reference || "",
    ),
    companyAr: co.arabicName || "",
    companyEn: co.englishName || "",
    customer: p.fullName || p.nameAr || p.nameEn || "",
    customerNumber: String(cu.file_number),
    date: date(
      bill
        ? new Date(r.created_at.getTime() + 14400000)
        : r.received_on || r.created_at,
    ),
    amount: money(r.amount),
    entries: [],
  };
  const add = (en: string, ar: string, v: any) => {
    if (v != null && v !== "") form.entries.push([en, ar, String(v)]);
  };
  requireOk(form.number, 422, "invalidReference");
  if (bill) {
    const i = (
      await invoices(c, { companyId: r.company_id, invoiceIds: [id] })
    )[0];
    const details = cipher.open(r.payload_cipher);
    if (i) form.date = date(i.issued_on);
    add(
      "Item",
      "البند",
      i ? [i.name_en, i.name_ar].filter(Boolean).join(" / ") : r.kind,
    );
    add("Due date", "تاريخ الاستحقاق", date(r.due_on));
    add("External reference", "المرجع الخارجي", details.externalReference);
    add("Description", "الوصف", details.description);
    if (i) {
      add("Paid", "المدفوع", money(i.paid));
      add("Credits", "الخصومات", money(i.credited));
      add("Outstanding", "المستحق", money(i.outstanding));
    } else {
      const balance = (
        await c.query(
          "select (amount-ab.financial_allocation_total(id)-coalesce((select sum(a.amount) from ab.vehicle_invoice_adjustments a where a.invoice_id=i.id and a.kind<>'writeoff'),0))::text balance from ab.vehicle_invoices i where id=$1",
          [id],
        )
      ).rows[0];
      add("Outstanding", "المستحق", money(balance.balance));
    }
  } else {
    requireOk(
      r.payment_state === "Cleared" && r.kind !== "credit",
      409,
      "notCleared",
    );
    add("Status", "الحالة", "Cleared / معتمد");
    add("Reference", "مرجع السند", receiptReference(cipher, r));
    const user = m.state.users.find((x: any) => x.id === r.created_by);
    add("Issued by", "أصدر السند", user?.nameAr || user?.nameEn);
    const rows = await c.query(
      `select i.invoice_number,a.amount,v.file_number,v.payload_cipher from ab.vehicle_allocations a join ab.vehicle_invoices i on i.id=a.invoice_id
 left join ab.vehicles v on v.id=i.vehicle_id and v.company_id=i.company_id and v.customer_id=i.customer_id
 where a.receipt_id=$1 and i.customer_id=$2 and i.company_id=$3 and not exists(select 1 from ab.finance_allocation_reversals x where x.allocation_id=a.id) order by i.invoice_number,a.id`,
      [id, r.customer_id, r.company_id],
    );
    for (const v of rows.rows) {
      add(
        "Invoice / Allocation",
        "الفاتورة والمخصص",
        [
          v.invoice_number,
          v.payload_cipher
            ? cipher.open(v.payload_cipher).plate || v.file_number
            : "",
          money(v.amount),
        ]
          .filter(Boolean)
          .join("   /   "),
      );
    }
  }
  return form;
}
export async function renderLedgerPdf(forms: LedgerForm[], sample = false) {
  requireOk(forms.length > 0, 422, "missingDocument");
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.registerFontkit(kit);
  const font = await pdf.embedFont(
    await readFile(new URL("../../backend/fonts/Cairo.ttf", import.meta.url)),
    { subset: true },
  );
  const wine = rgb(0.36, 0.055, 0.031),
    ink = rgb(0.18, 0.12, 0.11),
    gold = rgb(0.76, 0.52, 0.27),
    muted = rgb(0.43, 0.35, 0.32),
    sand = rgb(0.975, 0.956, 0.938),
    white = rgb(1, 1, 1);
  pdf.setTitle(
    "AB Group | " + forms.map((f) => f.kind + " " + f.number).join(", "),
  );
  pdf.setCreator(formRevision);
  for (const f of forms) {
    let page: any,
      y = 0;
    const invoice = f.kind === "invoice";
    function rect(x: number, y: number, w: number, h: number, color: any) {
      page.drawRectangle({ x, y, width: w, height: h, color });
    }
    function text(
      t: string,
      x: number,
      y: number,
      size: number,
      color = ink,
      align = "left",
    ) {
      const runs =
        t.match(
          /[\u0600-\u06ff]+(?:[ ]+[\u0600-\u06ff]+)*|[^\u0600-\u06ff]+/gu,
        ) || [];
      if (/^[\u0600-\u06ff]/u.test(t)) runs.reverse();
      const width = runs.reduce(
        (n, v) => n + font.widthOfTextAtSize(v, size),
        0,
      );
      let pen =
        x - (align === "right" ? width : align === "center" ? width / 2 : 0);
      for (const v of runs) {
        page.drawText(v, { x: pen, y, font, size, color });
        pen += font.widthOfTextAtSize(v, size);
      }
    }
    function wrap(value: string, w: number, size: number) {
      const lines: string[] = [];
      let line = "";
      for (const part of value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .split(/(\s+)/)) {
        if (font.widthOfTextAtSize(line + part, size) > w && line) {
          lines.push(line);
          line = "";
        }
        for (const ch of part) {
          if (font.widthOfTextAtSize(line + ch, size) > w) {
            lines.push(line);
            line = "";
          }
          line += ch;
        }
      }
      if (line) lines.push(line);
      return lines;
    }
    function start() {
      page = pdf.addPage([595, 842]);
      rect(0, 742, 595, 100, wine);
      rect(0, 738, 595, 4, gold);
      text("AB GROUP", 38, 785, 24, white);
      text(invoice ? "فاتورة" : "سند قبض", 555, 794, 22, white, "right");
      text(
        invoice ? "INVOICE" : "PAYMENT RECEIPT",
        555,
        765,
        13,
        white,
        "right",
      );
      text(
        sample ? "SAMPLE  /  نموذج للمراجعة" : "AB GROUP",
        40,
        31,
        10,
        muted,
      );
      text(String(pdf.getPageCount()), 555, 31, 10, muted, "right");
      rect(40, 57, 515, 1, gold);
      y = 708;
      for (const name of [f.companyAr, f.companyEn].filter(Boolean))
        for (const l of wrap(name, 510, 13)) {
          text(l, 297, y, 13, wine, "center");
          y -= 21;
        }
      y -= 6;
      rect(40, y - 37, 515, 43, sand);
      text("No.   " + f.number, 53, y - 21, 13, wine);
      text(f.date, 542, y - 21, 13, wine, "right");
      y -= 68;
    }
    start();
    for (const [en, ar, value] of [
      ["Customer", "العميل", f.customer],
      ["Customer file", "ملف العميل", f.customerNumber],
      ...f.entries,
    ]) {
      const lines = wrap(value, 262, 11);
      let first = true;
      for (const line of lines) {
        if (y < 92) {
          start();
          first = true;
        }
        if (first) {
          text(en, 42, y, 10, muted);
          text(ar, 553, y, 10, muted, "right");
          first = false;
        }
        text(line, 297, y, 11, ink, "center");
        y -= 19;
      }
      rect(40, y + 3, 515, 0.65, sand);
      y -= 21;
    }
    if (y < 130) start();
    rect(40, y - 29, 515, 52, wine);
    text(invoice ? "Invoice amount" : "Amount received", 54, y - 8, 11, white);
    text(f.amount, 297, y - 9, 15, white, "center");
    text(
      invoice ? "قيمة الفاتورة" : "المبلغ المستلم",
      540,
      y - 8,
      11,
      white,
      "right",
    );
  }
  return {
    mime: "application/pdf" as const,
    base64: Buffer.from(await pdf.save()).toString("base64"),
  };
}

// One presentation of existing receipt lines, without issuing a second receipt or journal.
export async function batchForm(c:any,cipher:any,m:any,id:string,mode:'print'|'export'){
 const batch=(await c.query('select * from ab.finance_receipt_batches where id=$1',[id])).rows[0];
 requireOk(batch?.customer_id,404,'notFound');
 need(m,'view',batch.company_id);
 need(m,mode,batch.company_id);
 const rows=(await c.query(`select r.*,i.name_ar,i.name_en from ab.finance_receipts r
  left join ab.finance_items i on i.id=r.item_id where r.batch_id=$1 order by r.receipt_number`,[id])).rows;
 requireOk(rows.length>1&&rows.every((r:any)=>r.company_id===batch.company_id&&r.customer_id===batch.customer_id&&
  r.currency===batch.currency&&r.cheque_id===batch.cheque_id&&r.payment_state==='Cleared'&&r.kind!=='credit'),409,'notCleared');
 requireOk(rows.reduce((n:bigint,r:any)=>n+L.units(r.amount),0n)===L.units(batch.amount),409,'amountMismatch');
 const combined=await ledgerForm(c,cipher,m,'receipt',rows[0].id,mode);
 const entries:Row[]=[];
 for(const r of rows){
  const line=r.id===rows[0].id?combined:await ledgerForm(c,cipher,m,'receipt',r.id,mode);
  entries.push(['Receipt line','سطر القبض',[line.number,r.name_ar,r.name_en,line.amount].filter(Boolean).join(' / ')]);
  entries.push(...line.entries.filter(([label])=>label!=='Status'&&label!=='Issued by'));
 }
 return {...combined,number:'RV-'+combined.number,amount:batch.amount+' '+batch.currency,
  entries:[...combined.entries.filter(([label])=>label==='Status'||label==='Issued by'),...entries]};
}
