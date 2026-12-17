import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { worker } from "../src/whatsapp-worker.js";
import { cloudApi } from "../src/whatsapp-cloud.js";
import { reportCopy } from "../src/whatsapp-reports.js";
import { communicationFixture } from "./communication-fixture.js";

test("report notices use only the authorized staff contact, existing queue and shared cap", async (t) => {
  const f = await communicationFixture();
  try {
    const tenant = f.org.tenant,
      owner = f.org.user,
      manager = await f.employee("general_manager");
    const messages: any[] = [];
    const graph = cloudApi({
      version: "v23.0",
      numberId: "100",
      token: randomUUID(),
      scan: async () => "rejected",
      request: async (url, init) => {
        assert(String(url).endsWith("/100/messages"));
        messages.push(JSON.parse(String(init?.body)));
        return Response.json({ messages: [{ id: "wamid." + randomUUID() }] });
      },
    });
    const binding = {
      tenant,
      actor: owner,
      secret: randomUUID(),
      verifyToken: randomUUID(),
      numberId: "100",
      graph,
    };
    const queue = worker(f.runtime, f.cipher, {
      ...binding,
      reportNotices: true,
    });
    const consent = "/api/communication/report-consent";
    const settings = (key: string, value: any) =>
      f.admin.query(
        "insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value",
        [tenant, key, value],
      );
    const start = "2024-01-01T00:00:00Z";
    const budget = (limit: number) =>
      f.req("POST", "/api/communication/settings", {
        limit,
        rate: 1,
        freeLimit: null,
      });
    const count = async () =>
      Number(
        (await f.admin.query("select count(*) from ab.wa_jobs")).rows[0].count,
      );
    const phone = async (user: string, value: string) => {
      const row = (
        await f.admin.query("select private_cipher from ab.users where id=$1", [
          user,
        ])
      ).rows[0];
      await f.admin.query("update ab.users set private_cipher=$2 where id=$1", [
        user,
        f.cipher.seal({
          ...(row.private_cipher ? f.cipher.open(row.private_cipher) : {}),
          phone: value,
        }),
      ]);
    };
    for (const [id, value, locale] of [
      [owner, "+447700900111", "ur"],
      [manager.id, "+447700900112", "ml"],
    ] as const) {
      await phone(id, value);
      await settings("wa-report-verified:" + id, {
        verified: true,
        at: start,
        digest: f.cipher.digest("wa-staff:" + id + ":" + value),
      });
      await settings("wa-report-template:" + locale, {
        owner: true,
        policy: true,
        numberId: "100",
        at: start,
        template: "ab_staff_report_v1",
        content: reportCopy[locale],
      });
    }
    for (const [role, action] of [
      ["manager", "research_review"],
      ["marketer", "research_draft"],
    ])
      await settings("group-agent-policy:" + role, {
        enabled: true,
        actions: [action],
        companyIds: [f.co1],
        monthlyBudgetMicros: 0,
      });
    const seed = async (users: string[], company = f.co1) => {
      const id = randomUUID(),
        scheduleId = randomUUID(),
        at = new Date().toISOString();
      const config = {
        scheduleId,
        companyId: company,
        ownerId: owner,
        kind: "research",
        recipientIds: users,
        channels: ["internal", "whatsapp"],
      };
      await settings("group-agent-research-schedule:" + scheduleId, {
        state: "active",
        enabled: true,
        encrypted: f.cipher.seal(config),
      });
      const d = {
        id,
        scheduleId,
        companyIds: [company],
        ownerId: owner,
        scheduleKind: "research",
        result: "CONFIDENTIAL AED 300",
        reportDelivery: {
          state: "distributed",
          distributedAt: at,
          channels: config.channels,
          recipients: users.map((userId) => ({
            userId,
            authorized: true,
            whatsapp: "awaiting-approved-channel",
          })),
        },
      };
      await settings("group-agent-directive:" + id, {
        ownerId: owner,
        waReportDue: at,
        encrypted: f.cipher.seal(d),
      });
      return id;
    };
    await budget(10);
    await t.test(
      "default off, no consent, outside scope, no contact substitution",
      async () => {
        await seed([owner]);
        await worker(f.runtime, f.cipher, binding).sweep();
        assert.equal(await count(), 0);
        await queue.sweep();
        assert.equal(await count(), 0);
        await f.req(
          "POST",
          consent,
          { enabled: true, locale: "ur", userId: manager.id },
          422,
        );
        await f.req("POST", consent, { enabled: true, locale: "ur" });
        await f.login(manager.username, manager.password);
        await f.req("POST", consent, { enabled: true, locale: "ml" });
        await f.login();
        await seed([manager.id], f.co2);
        await queue.sweep();
        assert.equal(await count(), 0);
      },
    );
    await t.test(
      "concurrent workers queue one per recipient, URL button contains only report ID",
      async () => {
        const id = await seed([owner, manager.id]);
        await Promise.all([queue.sweep(), queue.sweep()]);
        assert.equal(await count(), 2);
        await queue.tick();
        await queue.tick();
        assert.equal(await queue.tick(), false);
        assert.equal(messages.length, 2);
        assert.deepEqual(messages.map((x) => x.template.language.code).sort(), [
          "ml",
          "ur",
        ]);
        for (const msg of messages) {
          assert.equal(msg.template.components[0].parameters[0].text, id);
          assert.equal(msg.template.components[0].type, "button");
          assert(!JSON.stringify(msg).includes("CONFIDENTIAL"));
        }
        assert.equal((await f.req("GET", "/api/communication")).rows.length, 3);
        assert.equal(
          (await f.req("GET", "/api/communication/report")).counts.templates,
          2,
        );
      },
    );
    await t.test(
      "budget, opt-out, role revocation and contact changes fail closed",
      async () => {
        await budget(3);
        await seed([owner]);
        await queue.sweep();
        assert.equal(await count(), 2);
        await budget(10);
        await seed([owner, manager.id]);
        await queue.sweep();
        assert.equal(await count(), 4);
        await f.req("POST", consent, { enabled: false, locale: "ur" });
        await f.admin.query(
          "update ab.user_companies set active=false where user_id=$1",
          [manager.id],
        );
        await queue.tick();
        await queue.tick();
        await f.req("POST", consent, { enabled: true, locale: "ur" });
        await seed([owner]);
        await queue.sweep();
        await phone(owner, "+447700900113");
        assert.equal((await f.req("GET", consent)).enabled, false);
        await queue.tick();
        assert.equal(messages.length, 2);
        assert.equal(
          (await f.req("GET", "/api/communication/report")).counts.paid,
          3,
        );
        assert.equal(
          (
            await f.admin.query(
              "select * from ab.wa_jobs where state='dead' and payload_cipher is null",
            )
          ).rowCount,
          3,
        );
      },
    );
  } finally {
    await f.close();
  }
});
