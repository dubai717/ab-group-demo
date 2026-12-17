import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { communicationFixture } from "./communication-fixture.js";
import { automationPlan, canChat } from "../src/communication.js";

test("manager must hold both grants and active company membership", () => {
  const m = {
    actor: {
      id: "u",
      roleId: "regional_manager",
      companyIds: ["a"],
      status: "Active",
    },
    grants: ["view", "followup"].map((x) => ({
      user_id: "u",
      permission_id: "customer_" + x,
      scope_type: "group",
    })),
  };
  assert(canChat(m, { company_id: "a" }));
  assert(!canChat(m, { company_id: "b" }));
  m.grants.pop();
  assert(!canChat(m, { company_id: "a" }));
});
test("automation fail closed", () => {
  const all = { owner: true, optIn: true, template: true, policy: true };
  assert(!automationPlan("collection", all).eligible);
  assert(!automationPlan("invoice", { ...all, optIn: false }).eligible);
  assert(!automationPlan("invoice", all).enabled);
});
test("communication sandbox", async (t) => {
  const f = await communicationFixture();
  try {
    const [one, two, three] = f.threads,
      base = "/api/communication",
      path = base + "/" + one;
    const list = () => f.req("GET", base),
      detail = () => f.req("GET", path);
    await t.test(
      "owner, task linkage, monthly cost and thresholds",
      async () => {
        assert.equal((await list()).rows.length, 3);
        assert.equal(
          (await f.runtime.query("select id from ab.wa_messages")).rowCount,
          0,
        );
        const stored = (
          await f.admin.query(
            "select payload_cipher from ab.wa_messages where thread_id=$1",
            [one],
          )
        ).rows[0];
        assert(!stored.payload_cipher.includes("Test appointment"));
        const eid = (
          await f.req("POST", "/api/personnel/employees", {
            companyId: f.co1,
            nameAr: "موظف تجريبي",
            nameEn: "Synthetic employee",
            jobTitle: "Operations",
            hiredOn: "2024-01-01",
          })
        ).id;
        const task = await f.req("POST", "/api/personnel/tasks", {
          companyId: f.co1,
          employeeId: eid,
          title: "Synthetic manual task",
          expectedResult: "Reviewed evidence",
          dueOn: "2026-01-01",
        });
        const number = (
          await f.admin.query("select task_number from ab.tasks where id=$1", [
            task.id,
          ])
        ).rows[0].task_number;
        for (let i = 0; i < 2; i++)
          await f.req("POST", path + "/link", { number });
        assert.equal((await detail()).links.length, 1);
        await f.req("POST", base + "/settings", {
          rate: 4,
          limit: 5,
          freeLimit: null,
        });
        const report = await f.req("GET", base + "/report");
        assert.equal(report.estimate, 4);
        assert.equal(report.warning, true);
        assert.equal(report.counts.actual, null);
      },
    );
    await t.test(
      "signed Meta inbound, replay, phone echo, status ordering and ambiguity",
      async () => {
        const secret = f.webhook!.secret;
        const deliver = async (
          body: any,
          invalid = false,
          field = "messages",
        ) => {
          const raw = Buffer.from(
            JSON.stringify({
              object: "whatsapp_business_account",
              entry: [
                {
                  changes: [
                    {
                      field,
                      value: { metadata: { phone_number_id: "100" }, ...body },
                    },
                  ],
                },
              ],
            }),
          );
          const signature =
            "sha256=" +
            createHmac("sha256", invalid ? "wrong" : secret)
              .update(raw)
              .digest("hex");
          const result = await f.app.inject({
            method: "POST",
            url: "/sandbox/whatsapp",
            payload: raw,
            headers: {
              "content-type": "application/json",
              "x-hub-signature-256": signature,
            },
          });
          if (result.statusCode !== 200)
            throw Error(result.statusCode + " " + result.body);
        };
        const msg = {
          id: "wamid.1",
          type: "text",
          from: "000000000",
          text: { body: "synthetic" },
        };
        await assert.rejects(deliver({ messages: [msg] }, true), /403/);
        await deliver({ messages: [msg, msg] });
        await deliver({ messages: [msg] });
        assert.equal((await detail()).messages.length, 2);
        await deliver(
          { message_echoes: [{ ...msg, id: "wamid.2", to: msg.from }] },
          false,
          "smb_message_echoes",
        );
        await deliver({
          statuses: ["read", "sent"].map((status) => ({
            id: "wamid.2",
            status,
          })),
        });
        const last = (await detail()).messages.at(-1);
        assert.equal(last.status, "read");
        assert.equal(last.origin, "phone");
        await deliver({ messages: [{ ...msg, id: "new", from: "000999888" }] });
        assert.equal((await list()).pending.length, 1);
      },
    );
    await t.test(
      "employee scope, sender attribution, independent reads, retry and media validation",
      async () => {
        await f.login(f.worker.username, f.worker.password);
        assert.deepEqual(
          (await list()).rows.map((x: any) => x.id).sort(),
          [one, three].sort(),
        );
        await f.req("POST", base + "/" + three + "/claim", {});
        assert.equal(
          (await f.req("GET", base + "/" + three)).assigned,
          f.worker.id,
        );
        for (const key of [two]) {
          await f.req("GET", base + "/" + key, undefined, 403);
          await f.req(
            "POST",
            base + "/" + key + "/message",
            { origin: "erp", text: "test" },
            403,
          );
        }
        await f.req("GET", base + "/report", undefined, 403);
        await f.req(
          "POST",
          path + "/message",
          { origin: "phone", text: "test" },
          403,
        );
        await f.req(
          "POST",
          path + "/message",
          {
            origin: "erp",
            expectedLast: (await detail()).messages.at(-1).id,
            text: "",
            file: { mime: "image/png", base64: "YQ==" },
          },
          422,
        );
        const key = randomUUID();
        const expectedLast = (await detail()).messages.at(-1).id;
        for (let i = 0; i < 2; i++)
          await f.req(
            "POST",
            path + "/message",
            {
              origin: "erp",
              expectedLast,
              text: "test",
              file: { mime: "image/png", base64: "iVBORw0KGgo=" },
            },
            200,
            key,
          );
        const d = await detail();
        assert.equal(d.messages.length, 4);
        assert.equal(d.messages.at(-1).sender, f.worker.id);
        await f.req("POST", path + "/read", { last: d.messages.at(-1).id });
        assert.equal((await list()).rows[0].unread, 0);
        await f.login();
        assert.equal(
          (await list()).rows.find((r: any) => r.id === one).unread,
          2,
        );
      },
    );
  } finally {
    await f.close();
  }
});
