import { internalReviewTick } from "../src/communication-operations.js";
import { communicationReviewMigration } from "../deploy/business-centers-catalog.mjs";
import { ledgerForm, formRevision } from "../src/ledger-pdf.js";
import { PDFDocument } from "pdf-lib";
import { issue } from "../src/vehicle-domain.js";
import { cloudApi } from "../src/whatsapp-cloud.js";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { transaction } from "../src/core.js";
import { communicationFixture } from "./communication-fixture.js";
import {
  operationCopy,
  receiptDecision,
  scheduleOperations,
  verifyOperation,
  financialDocument,
  operationsView,
} from "../src/communication-operations.js";
import { model } from "../src/data.js";
import { worker } from "../src/whatsapp-worker.js";
import { append } from "../src/communication.js";

test("financial communication settings use the ledger, shared queue and owner review", async (t) => {
  const f = await communicationFixture(true);
  try {
    const { admin, cipher, org } = f,
      path = "/api/communication/setup",
      numberId = "123456";
    await f.admin.query(communicationReviewMigration().sql);
    const get = () => f.req("GET", path);
    const put = async (change: any, status = 200) =>
      f.req("POST", path, { version: (await get()).revision, change }, status);
    const tx = <T>(fn: (c: any) => Promise<T>) =>
      transaction(f.runtime, org.tenant, org.user, fn);
    const tick = (now = new Date()) =>
      tx((c) => scheduleOperations(c, cipher, org.tenant, numberId, now));
    const { rules, items, copies } = (await get()).operations;
    assert.equal(rules.enabled, false);
    assert.deepEqual(rules.days, [30, 7, 0]);
    assert.equal(rules.interval, 7);
    assert.equal(copies.length, 28);
    assert(items.some((i: any) => i.id === f.items.loan));
    assert.deepEqual(rules.items, {});
    const save = (status = 200) =>
      put({ section: "operations", rules }, status);
    await put(
      { section: "operations", rules: { ...rules, days: [7, 7] } },
      422,
    );
    await put(
      { section: "operations", rules: { ...rules, allowDebt: true } },
      422,
    );
    await put(
      { section: "operations", rules: { ...rules, reviewed: ["fake"] } },
      422,
    );
    await put({
      section: "number",
      phone: "+12025550123",
      owned: true,
      numberId,
      waba: "567891",
    });
    await put({
      section: "budget",
      config: { limit: 10, rate: 0.2, freeLimit: 50 },
    });
    const existing = await f.collection("10");
    Object.assign(rules, {
      enabled: true,
      routeReplies: true,
      invoice_due: true,
      payment_received: true,
      weekly: true,
      passport: true,
      residence: true,
      emiratesId: true,
      ownership: true,
      reviewed: copies.map((v: any) => v.key),
    });
    rules.items[f.items.loan] = { invoice: true, receipt: true };
    rules.items[f.items.salik] = { invoice: false, receipt: false };
    await save();
    assert.equal((await get()).operations.scheduled, 0);
    const thread = (
      await admin.query("select * from ab.wa_threads where id=$1", [
        f.threads[0],
      ])
    ).rows[0];
    const p = cipher.open(
      (
        await admin.query(
          "select payload_cipher from ab.customers where id=$1",
          [f.client],
        )
      ).rows[0].payload_cipher,
    );
    const profile = async () =>
      admin.query("update ab.customers set payload_cipher=$1 where id=$2", [
        cipher.seal(p),
        f.client,
      ]);
    p.phones = [
      {
        whatsapp: true,
        status: "valid",
        number: cipher.open(thread.phone_cipher).phone,
      },
    ];
    p.communicationLanguage = "ml";
    await profile();
    await tx((c) =>
      append(c, cipher, thread, "reply", "phone", { text: "synthetic reply" }),
    );
    const proof = async (event: keyof typeof operationCopy, enabled = true) => {
      const key = "wa-approval:" + thread.id + ":" + event + ":ml";
      await admin.query(
        "insert into ab.settings(tenant_id,key,value)values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value",
        [
          org.tenant,
          key,
          {
            owner: true,
            optIn: enabled,
            template: true,
            policy: true,
            phoneDigest: thread.phone_digest,
            numberId,
            templateName: "ab_" + event,
            documents: true,
            approvedForm: formRevision,
            content: operationCopy[event][3],
          },
        ],
      );
    };
    const payload = async () => {
      const j = (
        await admin.query(
          "select * from ab.wa_jobs where state='ready' and direction='out'",
        )
      ).rows[0];
      return { id: j.job_key, data: cipher.open(j.payload_cipher) };
    };
    const b = { ...f.webhook!, numberId, graph: f.webhook!.emulator };
    const q = worker(f.runtime, cipher, b);
    const view = (now: Date) =>
      tx(async (c) => {
        const draft = cipher.open(
          (await c.query("select config from ab.wa_settings")).rows[0].config
            .setup,
        );
        return operationsView(
          c,
          cipher,
          await model(c, org.user, cipher),
          draft,
          now,
        );
      });
    await t.test(
      "confirmed receipt once, opt-in, language, mixed review and cost",
      async () => {
        assert(existing.id);
        assert.equal(receiptDecision([true, false]), "review");
        await f.bill("100");
        await f.bill("100", f.items.salik);
        await f.collection("20", {
          overridePriority: true,
          reason: "Synthetic partial mixed batch",
          items: [
            { itemId: f.items.loan, amount: "10" },
            { itemId: f.items.salik, amount: "10" },
          ],
        });
        assert.equal(
          (await get()).operations.review.filter(
            (v: any) => v.event === "mixed",
          ).length,
          1,
        );
        await f.collection("15");
        assert.equal(await tick(), 0);
        await proof("payment_received");
        await put({
          section: "budget",
          config: { limit: 0, rate: 0.2, freeLimit: null },
        });
        assert.equal(await tick(), 0);
        await put({
          section: "budget",
          config: { limit: 10, rate: 0.2, freeLimit: null },
        });
        assert.equal(
          (await Promise.all([tick(), tick()])).reduce((a, b) => a + b, 0),
          1,
        );
        const { id, data } = await payload();
        assert.equal(data.input.locale, "ml");
        assert.equal(data.input.reference, "");
        assert(!/\d/.test(data.content));
        const x = await tx((c) =>
          verifyOperation(c, cipher, org.tenant, numberId, id, data),
        );
        assert.equal(x.forms?.length, 1);
        const source = (
          await admin.query(
            "select receipt_number,amount from ab.finance_receipts where id=$1",
            [x.ids![0]],
          )
        ).rows[0];
        assert.equal(x.forms![0].number, String(source.receipt_number));
        assert.equal(x.forms![0].amount, source.amount + " AED");
        for (const mode of ["print", "export"]) {
          const file = await f.req(
            "GET",
            "/api/ledger/forms/receipt/" + x.ids![0] + "?mode=" + mode,
          );
          assert.equal(file.number, x.forms![0].number);
          assert(file.base64 === (await financialDocument(x))!.base64);
          assert(
            (await PDFDocument.load(Buffer.from(file.base64, "base64")))
              .getTitle()
              ?.includes(file.number),
          );
        }
        const doc = await financialDocument(x);
        assert.equal(
          Buffer.from(doc!.base64, "base64").subarray(0, 4).toString(),
          "%PDF",
        );
        assert(await q.tick());
        assert.deepEqual(f.cloudRequests, ["template"]);
        assert.equal(await tick(), 0);
        await tx((c) =>
          append(c, cipher, thread, "after-receipt", "customer", {
            text: "test",
          }),
        );
        assert.equal(
          (
            await admin.query(
              "select user_id from ab.finance_notifications where event_key like 'wa-collection:%' and user_id=$1",
              [f.worker.id],
            )
          ).rowCount,
          0,
        );
        assert.equal(
          (
            await admin.query(
              "select user_id from ab.finance_notifications where event_key like 'wa-collection:%' and user_id=$1",
              [org.user],
            )
          ).rowCount,
          1,
        );
        await f.req("POST", "/api/users/" + f.worker.id + "/grants", {
          action: "ledger_collect",
          scope: { type: "company", id: f.co1 },
          delegable: false,
        });
        for (const [role, action] of [
          ["manager", "plan_directive"],
          ["collector", "collection_followup"],
        ]) {
          await f.req("POST", "/api/group-agents/policies/" + role, {
            companyIds: [f.co1],
            enabled: true,
            actions: [action],
            monthlyBudgetMicros: 950000,
          });
        }
        await tx((c) =>
          append(c, cipher, thread, "supervised", "customer", { text: "test" }),
        );
        assert.equal(
          (
            await admin.query(
              "select user_id from ab.finance_notifications where event_key like 'wa-collection:%' and user_id=$1",
              [f.worker.id],
            )
          ).rowCount,
          1,
        );
        assert.equal(
          (
            await admin.query(
              "select 1 from ab.audit_events where entity_id=$1 and actor_type='service' and action='whatsapp_collection_review'",
              [thread.id],
            )
          ).rowCount,
          1,
        );
        await tx((c) =>
          append(c, cipher, thread, "answered", "phone", { text: "test" }),
        );
      },
    );
    await t.test(
      "stop on consent withdrawal, no retry or contact after pause",
      async () => {
        await f.collection("5");
        assert.equal(await tick(), 1);
        await proof("payment_received", false);
        assert(await q.tick());
        assert.equal(f.cloudRequests.length, 1);
        rules.enabled = false;
        await save();
        assert.equal(await tick(), 0);
        rules.enabled = true;
        await save();
      },
    );
    await t.test(
      "issue event after posting, shared bilingual PDF, exact original and no backfill",
      async () => {
        rules.invoice_issued = true;
        await save();
        await proof("invoice_issued");
        assert.equal(await tick(), 0);
        const bill = await f.bill("70", f.items.loan, {
          description: "Synthetic service",
        });
        const row = (
          await admin.query(
            "select invoice_number,amount from ab.vehicle_invoices where id=$1",
            [bill.id],
          )
        ).rows[0];
        await admin.query(
          "update ab.settings set value=value-'approvedForm' where key=$1",
          ["wa-approval:" + thread.id + ":invoice_issued:ml"],
        );
        assert.equal(await tick(), 0);
        await proof("invoice_issued");
        assert.equal(await tick(), 1);
        const { id, data } = await payload();
        const check = () =>
          tx((c) => verifyOperation(c, cipher, org.tenant, numberId, id, data));
        const issued = await check();
        await assert.rejects(
          tx(async (c) =>
            ledgerForm(
              c,
              cipher,
              await model(c, f.worker.id, cipher),
              "invoice",
              bill.id,
              "export",
            ),
          ),
          /denied/,
        );
        await assert.rejects(
          tx(async (c) =>
            ledgerForm(
              c,
              cipher,
              await model(c, org.user, cipher),
              "invoice",
              bill.id,
              "send",
              { company: String(f.co2), customer: String(f.client) },
            ),
          ),
          /denied/,
        );
        assert.equal(issued.event, "invoice_issued");
        assert.equal(issued.forms![0].number, String(row.invoice_number));
        assert.equal(issued.forms![0].amount, row.amount + " AED");
        for (const mode of ["print", "export"]) {
          const file = await f.req(
            "GET",
            "/api/ledger/forms/invoice/" + bill.id + "?mode=" + mode,
          );
          assert.equal(file.number, String(row.invoice_number));
          assert(file.base64 === (await financialDocument(issued))!.base64);
          const pdf = await PDFDocument.load(
            Buffer.from(file.base64, "base64"),
          );
          assert.equal(pdf.getCreator(), formRevision);
          assert(pdf.getTitle()?.includes(file.number));
        }
        assert(await q.tick());
        assert.equal(await tick(), 0);
        rules.invoice_issued = false;
        await save();
      },
    );
    await t.test(
      "Dubai first day, unpaid weekly internal only and settle before dispatch",
      async () => {
        const first = new Date("2026-01-31T20:01:00Z");
        await f.bill("50", f.items.loan, {
          dueOn: "2026-02-02",
          issuedOn: "2026-02-01",
        });
        const another = () =>
          f.bill("40", f.items.loan, {
            dueOn: "2026-02-05",
            issuedOn: "2026-02-01",
          });
        await another();
        await proof("invoice_due");
        await admin.query(
          "update ab.settings set value=value-'documents'-'approvedForm' where key=$1",
          ["wa-approval:" + thread.id + ":invoice_due:ml"],
        );
        assert.equal((await view(first)).scheduled, 1);
        assert.equal(await tick(new Date("2026-01-31T19:59:00Z")), 0);
        assert.equal(
          (await Promise.all([tick(first), tick(first)])).reduce(
            (a, b) => a + b,
          ),
          1,
        );
        const { id, data } = await payload();
        const verify = () =>
          tx((c) =>
            verifyOperation(c, cipher, org.tenant, numberId, id, data, first),
          );
        const monthly = await verify();
        assert.equal(monthly.event, "invoice_due");
        assert.equal(monthly.ids, undefined);
        assert.equal(await financialDocument(monthly), undefined);
        assert.deepEqual(data.input, {
          template: "ab_invoice_due",
          locale: "ml",
          reference: "",
        });
        await another();
        assert.deepEqual(await verify(), monthly);
        assert.equal((await view(first)).scheduled, 1);
        assert.equal(await tick(first), 0);
        const seventh = new Date("2026-02-09T04:00:00Z");
        assert(
          (await view(seventh)).review.some((r: any) => r.event === "weekly"),
        );
        const count = async () =>
          Number(
            (
              await admin.query(
                "select count(*) n from ab.finance_notifications where action='customer:review_weekly' and user_id=$1",
                [org.user],
              )
            ).rows[0].n,
          );
        const before = await count();
        const due = (await view(seventh)).review.filter(
          (v: any) => v.event === "weekly",
        ).length;
        assert(due > 0);
        await Promise.all([
          internalReviewTick(f.runtime, cipher, seventh),
          internalReviewTick(f.runtime, cipher, seventh),
        ]);
        assert.equal(await count(), before + due);
        const alerts = await f.req("GET", "/api/notifications");
        assert(
          alerts.rows.some(
            (n: any) =>
              n.action === "customer:review_weekly" &&
              n.source === "customer" &&
              n.entityId === f.client,
          ),
        );
        assert.equal(await tick(seventh), 0);
        assert.equal(await count(), before + due);
        await f.collection("400");
        await internalReviewTick(
          f.runtime,
          cipher,
          new Date("2026-02-16T04:00:00Z"),
        );
        assert.equal(await count(), before + due);
        await assert.rejects(verify, /operationStopped/);
        assert(
          !(await view(seventh)).review.some((r: any) => r.event === "weekly"),
        );
      },
    );
    await t.test("document calendars and manual pause", async () => {
      const request = await f.request({
        financeType: "cash",
        expectedFunding: "0",
      });
      const vehicle = await f.register(request.id, {
        ownershipExpiresOn: "2027-03-31",
      });
      const record = (
        await admin.query("select * from ab.vehicles where id=$1", [vehicle.id])
      ).rows[0];
      assert.equal(record.customer_id, f.client);
      await admin.query("update ab.vehicles set status='Active' where id=$1", [
        vehicle.id,
      ]);
      p.identityDocuments = [
        { kind: "passport", expiresOn: "2027-03-31" },
        { kind: "visa", expiresOn: "2027-03-08" },
        { kind: "emiratesId", expiresOn: "2027-03-01" },
      ];
      await profile();
      const day = new Date("2027-03-01T12:00Z");
      assert.equal((await view(day)).scheduled, 4);
      rules.days = [7];
      await save();
      assert.equal((await view(day)).scheduled, 1);
      await tx((c) =>
        issue(
          c,
          cipher,
          { tenant_id: org.tenant, user_id: org.user },
          record,
          "service",
          "test:legacy",
          "2099-01-01",
          "10",
        ),
      );
      const legacy = (await get()).operations.items.find(
        (v: any) => v.id === "vehicle:" + f.co1 + ":service",
      );
      assert(legacy.invoice && !legacy.receipt);
      const future = new Date("2099-01-01T02:00Z");
      assert.equal((await view(future)).scheduled, 0);
      rules.items[legacy.id] = { invoice: true, receipt: false };
      await save();
      assert.equal((await view(future)).scheduled, 1);
      rules.enabled = false;
      await save();
      assert.equal((await view(day)).scheduled, 0);
    });
    await t.test(
      "monthly grouping separates clients and companies, excludes disallowed types",
      async () => {
        rules.enabled = true;
        await save();
        const april = new Date("2026-04-01T05:00Z");
        const dates = { issuedOn: "2026-04-01", dueOn: "2026-04-27" };
        await f.bill("10", f.items.salik, dates);
        assert.equal((await view(april)).scheduled, 0);
        const third = (
          await admin.query(
            "select customer_id from ab.wa_threads where id=$1",
            [f.threads[2]],
          )
        ).rows[0].customer_id;
        for (const [companyId, customerId] of [
          [f.co1, f.client],
          [f.co1, third],
          [f.co2, f.client2],
        ]) {
          for (let n = 0; n < 2; n++)
            await f.bill("20", f.items.loan, {
              ...dates,
              companyId,
              customerId,
            });
        }
        assert.equal((await view(april)).scheduled, 3);
        rules.invoice_due = false;
        await save();
        assert.equal((await view(april)).scheduled, 0);
      },
    );
  } finally {
    await f.close();
  }
});

test("one scanned document header with a neutral confirmation, no separate message", async () => {
  const calls: string[] = [];
  let blocked = false;
  const api = cloudApi({
    token: "synthetic",
    numberId: "123456",
    version: "v22.0",
    scan: async (bytes, mime) => {
      calls.push("scan");
      assert.equal(mime, "application/pdf");
      assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
      return blocked ? "rejected" : "clean";
    },
    request: async (url, init) => {
      if (String(url).endsWith("/media")) {
        calls.push("media");
        return Response.json({ id: "12345" });
      }
      assert(String(url).endsWith("/messages"));
      calls.push("message");
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.template, {
        name: "ab_payment_received",
        language: { code: "ur" },
        components: [
          {
            type: "header",
            parameters: [
              {
                type: "document",
                document: { id: "12345", filename: "receipt.pdf" },
              },
            ],
          },
        ],
      });
      return Response.json({ messages: [{ id: "synthetic" }] });
    },
  });
  const document = await financialDocument({
    company: "test",
    customer: "test",
    key: "test",
    ref: "",
    event: "payment_received",
    forms: [
      {
        kind: "receipt",
        number: "001",
        companyAr: "شركة",
        companyEn: "Company",
        customer: "Test",
        customerNumber: "100",
        amount: "100 AED",
        date: "01/02/2026",
        entries: [],
      },
    ],
  });
  const send = () =>
    api.send(
      "12025550123",
      {
        template: "ab_payment_received",
        locale: "ur",
        reference: "",
        document,
      },
      randomUUID(),
      async () => {
        calls.push("recheck");
      },
    );
  assert.equal(await send(), "synthetic");
  assert.deepEqual(calls, ["scan", "media", "recheck", "message"]);
  blocked = true;
  await assert.rejects(send);
  assert.deepEqual(calls.slice(4), ["scan"]);
});

test("weekly owner notifications survive offline with no number, grants, channel or payment service", async () => {
  const f = await communicationFixture(true, false);
  try {
    await f.admin.query(communicationReviewMigration().sql);
    const path = "/api/communication/setup",
      read = () => f.req("GET", path);
    const setup = await read();
    assert.equal(setup.transport, "offline");
    assert.equal(setup.number.numberId, "");
    const rules = setup.operations.rules;
    rules.enabled = rules.weekly = true;
    rules.items[f.items.loan] = { invoice: true, receipt: false };
    const save = async () =>
      f.req("POST", path, {
        version: (await read()).revision,
        change: { section: "operations", rules },
      });
    await save();
    await f.bill("100");
    const run = async (day: string) =>
      internalReviewTick(f.runtime, f.cipher, new Date(day + "T12:00:00Z"));
    const notices = async () =>
      (await f.req("GET", "/api/notifications")).rows.filter(
        (n: any) => n.action === "customer:review_weekly",
      );
    await run("2026-01-11");
    assert.equal((await notices()).length, 0);
    await Promise.all([run("2026-01-12"), run("2026-01-12")]);
    assert.equal((await notices()).length, 1);
    await run("2026-01-19");
    assert.equal((await notices()).length, 2);
    await f.collection("100");
    await run("2026-01-26");
    assert.equal((await notices()).length, 2);
    rules.enabled = false;
    await save();
    assert.equal(
      (await f.runtime.query("select * from ab.communication_review_scopes()"))
        .rowCount,
      0,
    );
    assert.equal(
      (await f.admin.query("select 1 from ab.wa_jobs where direction='out'"))
        .rowCount,
      0,
    );
    assert.deepEqual(f.cloudRequests, []);
  } finally {
    await f.close();
  }
});

test("monthly Graph payload is static in all four languages, no upload, parameters or attachment", async () => {
  const seen: string[] = [];
  const graph = cloudApi({
    token: "synthetic",
    numberId: "123456",
    version: "v22.0",
    scan: async () => assert.fail("unexpected media"),
    request: async (url, init) => {
      assert(String(url).endsWith("/messages"));
      const body = JSON.parse(String(init?.body));
      const code = body.template.language.code;
      assert.deepEqual(body.template, {
        name: "ab_invoice_due",
        language: { code },
      });
      seen.push(code);
      return Response.json({ messages: [{ id: "synthetic" }] });
    },
  });
  for (const locale of ["ar", "en", "ur", "ml"] as const) {
    const input = { template: "ab_invoice_due", locale, reference: "" };
    await graph.send("12025550123", input, randomUUID());
    await assert.rejects(
      graph.send(
        "12025550123",
        { ...input, reference: "INV-123" },
        randomUUID(),
      ),
    );
    await assert.rejects(
      graph.send(
        "12025550123",
        { ...input, document: { mime: "application/pdf", base64: "AA==" } },
        randomUUID(),
      ),
    );
  }
  assert.deepEqual(seen, ["ar", "en", "ur", "ml"]);
});
