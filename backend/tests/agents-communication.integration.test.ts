import { worker } from "../src/whatsapp-worker.js";
import { reportCopy } from "../src/whatsapp-reports.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { communicationFixture } from "./communication-fixture.js";
import {
  runResearchJob,
  enqueueScheduledResearch,
} from "../src/group-agent-research-jobs.js";
import { languages, serviceTemplates } from "../src/communication-language.js";
import {
  groupAgentResearchJobsMigration,
  whatsappMigration,
  whatsappQueueMigration,
} from "../deploy/business-centers-catalog.mjs";

test("joint 034 → 035 → 036: executive tasks and WhatsApp in the same tenant", async (t) => {
  const migrations = [
    groupAgentResearchJobsMigration(),
    whatsappMigration(),
    whatsappQueueMigration(),
  ];
  assert.deepEqual(
    migrations.map((m) => m.name.slice(0, 3)),
    ["034", "035", "036"],
  );
  assert.equal(new Set(migrations.map((m) => m.sha256)).size, 3);
  const f = await communicationFixture(true);
  const agents = "/api/group-agents",
    schedules = agents + "/research-schedules",
    root = "/api/communication",
    chat = root + "/" + f.threads[0];
  const config = {
    OPENAI_API_KEY: "synthetic",
    AB_AGENTS_OPENAI_MODEL: "synthetic",
    AB_AGENTS_PRICED_MODEL: "synthetic",
    AB_AGENTS_INPUT_USD_PER_MILLION: "1",
    AB_AGENTS_OUTPUT_USD_PER_MILLION: "2",
  };
  const before = { ...process.env },
    fetchOriginal = globalThis.fetch;
  const roles = {
    manager: ["plan_directive"],
    auditor: ["audit_review"],
    marketer: ["marketing_opportunity"],
    collector: ["collection_followup", "collection_report"],
  };
  const policy = (role: keyof typeof roles, enabled = true) =>
    f.req("POST", agents + "/policies/" + role, {
      companyIds: [f.co1],
      enabled,
      actions: roles[role],
      monthlyBudgetMicros: 950000,
    });
  const job = (id: string) =>
    runResearchJob(f.runtime, f.cipher, f.org.tenant, id);
  let calls = 0;
  try {
    Object.assign(process.env, config);
    globalThis.fetch = async (url) => {
      assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
      calls++;
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                understanding: "Synthetic joint test",
                question: null,
                tasks: ["auditor", "marketer", "collector"].map((role) => ({
                  role,
                  companyId: f.co1,
                  dueOn: null,
                  description: "Review synthetic request",
                })),
              }),
            },
          },
        ],
        usage: { prompt_tokens: 40, completion_tokens: 20 },
      });
    };
    for (const role of Object.keys(roles))
      await policy(role as keyof typeof roles);
    const op = {
      operationId: randomUUID(),
      mode: "executive",
      companyId: f.co1,
      text: "مراجعة حالة خدمة اختبارية",
    };
    const { id } = await f.req("POST", agents, op);
    await job(id);
    assert.equal((await f.req("POST", agents, op)).id, id);
    const read = () => f.req("GET", agents + "/" + id);
    const initial = await read();
    assert.equal(initial.status, "review");
    assert.equal(initial.tasks.length, 3);
    await t.test(
      "real directive, 4 delegated roles, no cross-company write or duplicate summary",
      async () => {
        for (const role of Object.keys(roles)) {
          const input = { directiveId: id, role };
          await f.req(
            "POST",
            root + "/" + f.threads[1] + "/agent-preview",
            input,
            403,
          );
          for (let i = 0; i < 2; i++) {
            const result = await f.req("POST", chat + "/agent-preview", input);
            assert.equal(result.send, false);
            assert.equal(result.personalData, false);
          }
        }
        const reviewed = await read();
        assert.equal(reviewed.messages.length, initial.messages.length + 4);
        assert.deepEqual(reviewed.tasks, initial.tasks);
        assert.equal(calls, 1);
        assert.equal(f.cloudRequests.length, 0);
        await policy("collector", false);
        await f.req(
          "POST",
          chat + "/agent-preview",
          { role: "collector", directiveId: id },
          403,
        );
        await policy("collector");
        await f.login(f.worker.username, f.worker.password);
        await f.req(
          "POST",
          chat + "/agent-preview",
          { role: "manager", directiveId: id },
          403,
        );
        await f.req("GET", schedules, undefined, 403);
        const notices = (await f.req("GET", "/api/notifications")).rows.filter(
          (row: any) => row.entityId === f.threads[0],
        );
        assert.equal(notices.length, 1);
        const last = (await f.req("GET", chat)).messages.at(-1).id;
        for (let n = 0; n < 2; n++)
          await f.req("POST", chat + "/read", { last });
        assert.equal(
          (
            await f.admin.query(
              "select count(*)::int n from ab.notification_receipts r join ab.finance_notifications n on n.id=r.notification_id where n.entity_id=$1 and r.user_id=$2",
              [f.threads[0], f.worker.id],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(f.cloudRequests.length, 0);
        await f.login();
      },
    );
    await t.test(
      "four template languages, replay and independent spending cap",
      async () => {
        const get = () => f.req("GET", chat);
        const bill = (await f.req("GET", root + "/report")).unsettled[0];
        await f.req("POST", root + "/reconcile", { id: bill.id, aed: 1 });
        await f.req("POST", root + "/settings", {
          rate: 1,
          limit: 5,
          freeLimit: null,
        });
        const agentUse = await f.req("GET", agents + "/policies");
        for (const [i, locale] of languages.entries()) {
          const event = "appointment";
          const input = {
            event,
            locale,
            expectedLast: (await get()).messages.at(-1).id,
          };
          await f.req("POST", chat + "/automation", input, 403);
          await f.admin.query(
            "insert into ab.settings(tenant_id,key,value) values($1,$2,$3)",
            [
              f.org.tenant,
              "wa-sandbox-approval:" +
                f.threads[0] +
                ":" +
                event +
                ":" +
                locale,
              { owner: true, optIn: true, template: true, policy: true },
            ],
          );
          const key = randomUUID();
          for (let n = 0; n < 2; n++)
            await f.req("POST", chat + "/automation", input, 200, key);
          const text = (await get()).messages.at(-1).text;
          assert.equal(
            text.replace(/\d+/, "{{1}}"),
            serviceTemplates.appointment[i],
          );
        }
        await f.req(
          "POST",
          chat + "/automation",
          {
            event: "appointment",
            locale: "ar",
            expectedLast: (await get()).messages.at(-1).id,
          },
          409,
        );
        assert.equal(f.cloudRequests.length, 4);
        assert.deepEqual(await f.req("GET", agents + "/policies"), agentUse);
      },
    );
    await t.test(
      "custom schedule update, pause, resume, concurrent enqueue, revocation, expiry",
      async () => {
        const manager = await f.employee("general_manager");
        const operator = await f.employee("finance_manager");
        const since = "2024-01-01T00:00:00Z";
        const put = (k: string, v: any) =>
          f.admin.query(
            "insert into ab.settings(tenant_id,key,value) values($1,$2,$3)",
            [f.org.tenant, k, v],
          );
        const consent = "/api/communication/report-consent";
        const staff = [
          { id: f.org.user, locale: "ar", phone: "+447700900121" },
          { ...manager, locale: "ur", phone: "+447700900122" },
          { ...operator, locale: "ml", phone: "+447700900123" },
        ] as const;
        for (const u of staff) {
          const old = (
            await f.admin.query(
              "select private_cipher from ab.users where id=$1",
              [u.id],
            )
          ).rows[0].private_cipher;
          await f.admin.query(
            "update ab.users set private_cipher=$2 where id=$1",
            [
              u.id,
              f.cipher.seal({
                ...(old ? f.cipher.open(old) : {}),
                phone: u.phone,
              }),
            ],
          );
          await put("wa-report-verified:" + u.id, {
            at: since,
            verified: true,
            digest: f.cipher.digest("wa-staff:" + u.id + ":" + u.phone),
          });
          await put("wa-report-template:" + u.locale, {
            at: since,
            owner: true,
            policy: true,
            template: "ab_staff_report_v1",
            numberId: "100",
            content: reportCopy[u.locale],
          });
          if ("username" in u) await f.login(u.username, u.password);
          await f.req("POST", consent, { enabled: true, locale: u.locale });
        }
        await f.login();
        const queue = worker(f.runtime, f.cipher, {
          ...f.webhook!,
          verifyToken: f.webhook!.verifyToken!,
          graph: f.webhook!.emulator,
          reportNotices: true,
        });
        await f.req("POST", root + "/settings", {
          limit: 8,
          rate: 1,
          freeLimit: null,
        });
        for (const grantee of [manager, operator])
          for (const permission of [
            "ledger_view",
            "ledger_report",
            "contracting_view",
          ])
            await f.req("POST", "/api/users/" + grantee.id + "/grants", {
              action: permission,
              scope: { type: "company", id: f.co1 },
              delegable: false,
            });
        const scheduleId = randomUUID(),
          key = "group-agent-research-schedule:" + scheduleId;
        const config = {
          enabled: true,
          kind: "collection",
          scheduleId,
          frequency: "custom",
          intervalDays: 3,
          companyId: f.co1,
          firstOn: "2025-01-01",
          at: "10:00",
          text: "تقرير تجريبي",
          sources: [],
          recipientIds: [f.org.user, manager.id, manager.id, operator.id],
          responsibleUserId: manager.id,
          channels: ["internal", "whatsapp"],
        };
        const save = (patch: any) =>
          f.req("POST", schedules, { ...config, ...patch });
        const enqueue = () =>
          enqueueScheduledResearch(f.runtime, f.cipher, f.org.tenant, key);
        const readSchedule = async () =>
          (await f.req("GET", schedules)).find(
            (s: any) => s.scheduleId === scheduleId,
          );
        await f.req(
          "POST",
          schedules,
          { ...config, recipientIds: [f.worker.id] },
          403,
        );
        await save({});
        await save({ enabled: false, at: "11:00" });
        await enqueue();
        assert(!(await readSchedule()).lastRun);
        await save({ at: "11:00" });
        await Promise.all([enqueue(), enqueue()]);
        const row = await readSchedule();
        assert.equal(row.at, "11:00");
        assert.equal(row.lastRun.status, "queued");
        await job(row.lastRun.id);
        assert.equal((await readSchedule()).lastRun.status, "completed");
        assert.equal(
          (await readSchedule()).lastRun.delivery.state,
          "distributed",
        );
        await Promise.all([job(row.lastRun.id), job(row.lastRun.id)]);
        const notices = (
          await f.admin.query(
            "select user_id from ab.finance_notifications where tenant_id=$1 and entity_id=$2 and action='agent-report:available'",
            [f.org.tenant, row.lastRun.id],
          )
        ).rows;
        assert.equal(notices.length, 3);
        await Promise.all([queue.sweep(), queue.sweep()]);
        const processed = await readSchedule();
        assert.equal(
          processed.lastRun.delivery.recipients.filter(
            (r: any) => r.whatsapp === "queued",
          ).length,
          3,
        );
        assert.equal(f.cloudRequests.length, 4);
        await f.login(operator.username, operator.password);
        assert.equal(
          (await f.req("GET", agents + "/received-reports/" + row.lastRun.id))
            .responsible,
          false,
        );
        await f.req("POST", consent, { enabled: false, locale: "ml" });
        await f.login(f.worker.username, f.worker.password);
        await f.req(
          "GET",
          agents + "/received-reports/" + row.lastRun.id,
          undefined,
          404,
        );
        await f.login();
        for (let i = 0; i < 3; i++) assert.equal(await queue.tick(), true);
        assert.equal(await queue.tick(), false);
        assert.equal(f.cloudRequests.length, 6);
        assert.equal(
          (
            await f.admin.query(
              "select count(*)::int n from ab.wa_jobs where state='dead'",
            )
          ).rows[0].n,
          1,
        );
        await job(row.lastRun.id);
        await queue.sweep();
        assert.equal(await queue.tick(), false);
        assert.equal(
          (
            await f.admin.query(
              "select user_id from ab.finance_notifications where entity_id=$1",
              [row.lastRun.id],
            )
          ).rowCount,
          3,
        );
        await f.login(manager.username, manager.password);
        const received = await f.req(
          "GET",
          agents + "/received-reports/" + row.lastRun.id,
        );
        assert.equal(received.responsible, true);
        assert.equal(
          (await f.req("GET", "/api/notifications")).rows.filter(
            (n: any) => n.entityId === row.lastRun.id,
          ).length,
          1,
        );
        await f.login();
        assert.equal(f.cloudRequests.length, 6);
        assert.equal(
          (await f.req("GET", agents)).directives.filter(
            (d: any) => d.scheduleKind === "collection",
          ).length,
          1,
        );
        await save({ firstOn: "2025-01-02" });
        await policy("collector", false);
        await enqueue();
        assert.equal(
          (await readSchedule()).lastRun.status,
          "delegation-revoked",
        );
        await policy("collector");
        await save({ firstOn: "2025-01-03", endOn: "2025-01-04" });
        await enqueue();
        assert.equal((await readSchedule()).state, "expired");
        assert.equal((await readSchedule()).enabled, false);
        assert.equal(f.cloudRequests.length, 6);
      },
    );
  } finally {
    globalThis.fetch = fetchOriginal;
    for (const k of Object.keys(config)) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
    await f.close();
  }
});
