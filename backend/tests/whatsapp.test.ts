import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { communicationFixture } from "./communication-fixture.js";
import { transaction } from "../src/core.js";
import { deliverPush, subscription } from "../src/communication-push.js";
import { cloudApi } from "../src/whatsapp-cloud.js";
import webpush from "web-push";

test("Cloud API media refuses foreign origins and unsafe content before dispatch", async () => {
  let requests = 0;
  const adapter = cloudApi({
    version: "v23.0",
    numberId: "100",
    token: randomUUID(),
    scan: async () => "pending",
    request: async () => {
      requests++;
      return Response.json({
        url: "https://example.invalid/file",
        file_size: 1,
      });
    },
  });
  await assert.rejects(adapter.download("123"), /invalidMedia/);
  await assert.rejects(
    adapter.send(
      "000000000",
      { text: "test", file: { mime: "image/png", base64: "YQ==" } },
      randomUUID(),
    ),
    /unsafeMedia/,
  );
  assert.equal(requests, 1);
  assert(
    !subscription.safeParse({
      endpoint: "https://example.invalid",
      keys: { auth: "a".repeat(22), p256dh: "b".repeat(87) },
    }).success,
  );
});
test("035 and 019 share one channel history", async (t) => {
  const f = await communicationFixture(),
    root = "/api/communication",
    one = f.threads[0],
    path = root + "/" + one;
  const get = () => f.req("GET", path);
  const tx = (fn: (c: any) => Promise<any>) =>
    transaction(f.runtime, f.org.tenant, f.org.user, fn);
  const hook = async (value: any, status = 200) => {
    const raw = Buffer.from(
      JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: { metadata: { phone_number_id: "100" }, ...value },
              },
            ],
          },
        ],
      }),
    );
    const result = await f.app.inject({
      method: "POST",
      url: "/sandbox/whatsapp",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256":
          "sha256=" +
          createHmac("sha256", f.webhook!.secret).update(raw).digest("hex"),
      },
      payload: raw,
    });
    assert.equal(result.statusCode, status, result.body);
  };
  try {
    await t.test(
      "challenge, wrong number, generic history bypass and shared receipts",
      async () => {
        const query = {
          "hub.mode": "subscribe",
          "hub.challenge": "987",
          "hub.verify_token": f.webhook!.verifyToken,
        };
        const verify = () =>
          f.app.inject({ method: "GET", url: "/sandbox/whatsapp", query });
        assert.equal((await verify()).body, "987");
        query["hub.verify_token"] = randomUUID();
        assert.equal((await verify()).statusCode, 403);
        await hook({ metadata: { phone_number_id: "wrong" } }, 403);
        await f.req("GET", "/api/communications/" + one, undefined, 404);
        assert(
          !(await f.req("GET", "/api/communications")).rows.some(
            (x: any) => x.id === one,
          ),
        );
        const notices = (await f.req("GET", "/api/notifications")).rows.filter(
          (n: any) => n.entityId === one,
        );
        assert.equal(notices.length, 1);
        await f.req(
          "POST",
          "/api/notifications/" + notices[0].id + "/read",
          {},
        );
        assert.equal(
          (await f.req("GET", root)).rows.find((x: any) => x.id === one).unread,
          0,
        );
      },
    );
    await t.test(
      "unmatched documents remain private, resolve once and resist replay",
      async () => {
        const event = {
          messages: [
            {
              id: "wamid.pending",
              from: "000888777",
              type: "document",
              document: { id: "456", caption: "mock PDF" },
            },
          ],
        };
        await hook(event);
        await hook(event);
        const state = await f.req("GET", root);
        assert.equal(state.pending.length, 1);
        const input = {
          pending: state.pending[0].id,
          file: state.rows.find((x: any) => x.id === one).file,
        };
        await f.login(f.worker.username, f.worker.password);
        assert.deepEqual((await f.req("GET", root)).pending, []);
        await f.req("POST", root + "/resolve", input, 403);
        await f.login();
        const target = await f.req("POST", root + "/resolve", input);
        await f.req("POST", root + "/resolve", input, 404);
        await hook(event);
        const thread = await f.req("GET", root + "/" + target.id);
        assert.equal(thread.messages.length, 1);
        assert.equal(thread.messages[0].file.mime, "application/pdf");
        assert.equal((await f.req("GET", root)).pending.length, 0);
      },
    );
    await t.test(
      "simultaneous replies yield one winner, and same-key retries reuse it",
      async () => {
        const expectedLast = (await get()).messages.at(-1).id;
        const send = (text: string, key: string) =>
          f.req(
            "POST",
            path + "/message",
            { origin: "erp", text, expectedLast },
            200,
            key,
          );
        const results = await Promise.allSettled([
          send("first", randomUUID()),
          send("second", randomUUID()),
        ]);
        assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
        const blocked = results.find((x) => x.status === "rejected");
        assert.match(String(blocked?.reason), /conversationChanged/);
        const key = randomUUID(),
          data = {
            origin: "erp",
            text: "retry",
            expectedLast: (await get()).messages.at(-1).id,
          };
        await Promise.all(
          [1, 2].map(() => f.req("POST", path + "/message", data, 200, key)),
        );
        assert.equal(f.cloudRequests.filter((x) => x === "text").length, 2);
      },
    );
    await t.test(
      "actual reconciliation, template reserve, blocked collections and hard monthly cap",
      async () => {
        const settings = { limit: 5, freeLimit: null, rate: 2 };
        await f.req("POST", root + "/settings", settings);
        const bill = (await f.req("GET", root + "/report")).unsettled[0];
        await f.req("POST", root + "/reconcile", { id: bill.id, aed: 3 });
        assert.equal(
          Number((await f.req("GET", root + "/report")).counts.actual),
          3,
        );
        const rehearse = async (event: string, status: number) =>
          f.req(
            "POST",
            path + "/automation",
            {
              event,
              locale: "ar",
              expectedLast: (await get()).messages.at(-1).id,
            },
            status,
          );
        await rehearse("collection", 422);
        await rehearse("appointment", 403);
        for (const event of ["appointment", "invoice"])
          await f.admin.query(
            "insert into ab.settings(tenant_id,key,value) values($1,$2,$3)",
            [
              f.org.tenant,
              "wa-sandbox-approval:" + one + ":" + event + ":ar",
              { owner: true, optIn: true, template: true, policy: true },
            ],
          );
        await rehearse("appointment", 200);
        await rehearse("invoice", 409);
        assert.equal(f.cloudRequests.filter((x) => x === "template").length, 1);
        assert((await f.req("GET", root + "/report")).warning);
      },
    );
    await t.test("outside 24 hours requires an approved template", async () => {
      const other = root + "/" + f.threads[2];
      const expectedLast = (await f.req("GET", other)).messages.at(-1).id;
      const result = await f.req(
        "POST",
        other + "/message",
        { origin: "erp", text: "outside", expectedLast },
        409,
      );
      assert.equal(result.error, "templateRequired");
    });
    await t.test(
      "background queue respects shared receipts and dispatches a single opaque alert",
      async () => {
        const keys = webpush.generateVAPIDKeys();
        const sub = {
          endpoint: "https://fcm.googleapis.com/fcm/send/synthetic",
          keys: { auth: "a".repeat(22), p256dh: keys.publicKey },
        };
        await tx((c) =>
          c.query("insert into ab.wa_devices values($1,$2,$3,$4)", [
            f.org.tenant,
            f.org.user,
            f.cipher.digest(sub.endpoint),
            f.cipher.seal(sub),
          ]),
        );
        const event = {
          messages: [
            {
              id: "wamid.notify",
              from: "000000000",
              type: "text",
              text: { body: "private test" },
            },
          ],
        };
        await hook(event);
        await hook(event);
        const sends: any[] = [];
        const drain = () =>
          tx((c) =>
            deliverPush(
              c,
              f.cipher,
              { ...keys, subject: "mailto:test@example.test" },
              async (_sub, data) => {
                sends.push(JSON.parse(String(data)));
                return { statusCode: 201, headers: {}, body: "" };
              },
            ),
          );
        await drain();
        await drain();
        assert.equal(sends.length, 1);
        assert.deepEqual(Object.keys(sends[0]).sort(), ["id", "thread"]);
        assert.equal(sends[0].thread, one);
      },
    );
    await t.test(
      "a revoked assignee loses both thread and inbox metadata",
      async () => {
        await f.req("POST", path + "/assign", { user: f.org.user });
        await f.login(f.worker.username, f.worker.password);
        await f.req("GET", path, undefined, 403);
        assert(
          !(await f.req("GET", "/api/notifications")).rows.some(
            (r: any) => r.entityId === one,
          ),
        );
        await f.login();
        await f.req("POST", path + "/assign", { user: f.worker.id });
        await f.req(
          "POST",
          root + "/" + f.threads[1] + "/assign",
          { user: f.worker.id },
          403,
        );
      },
    );
    await t.test(
      "verified customer routing, conflicting contact quarantine and reassignment",
      async () => {
        const number = "12025550137";
        const addNumber = async (id: string) => {
          const current = (
            await f.admin.query(
              "select payload_cipher from ab.customers where id=$1",
              [id],
            )
          ).rows[0];
          const profile = f.cipher.open(current.payload_cipher);
          profile.phones = [
            {
              id: "demo",
              primary: true,
              number: "+" + number,
              whatsapp: true,
              status: "valid",
            },
          ];
          await f.admin.query(
            "update ab.customers set payload_cipher=$1 where id=$2",
            [f.cipher.seal(profile), id],
          );
        };
        await addNumber(f.client!);
        const msg = {
          id: "wamid.registered",
          from: number,
          type: "text",
          text: { body: "synthetic only" },
        };
        await hook({ messages: [msg] });
        const state = await f.req("GET", root);
        const registered = state.rows.find((x: any) => x.phone === number);
        assert.equal(registered.customer, f.client);
        assert.equal(
          (await f.req("POST", root + "/start", { file: registered.file })).id,
          registered.id,
        );
        await f.req("POST", root + "/" + registered.id + "/assign", {
          user: f.worker.id,
        });
        await f.login(f.worker.username, f.worker.password);
        assert.equal(
          (await f.req("GET", root)).rows.find(
            (x: any) => x.id === registered.id,
          ).unread,
          1,
        );
        await f.login();
        await addNumber(f.client2!);
        await hook({ messages: [{ ...msg, id: "wamid.shared" }] });
        assert.equal((await f.req("GET", root)).pending.length, 1);
        const history = (await f.req("GET", root + "/" + registered.id))
          .messages;
        assert.equal(history.length, 1);
        await f.req(
          "POST",
          root + "/" + registered.id + "/message",
          { origin: "erp", text: "wrong party", expectedLast: history[0].id },
          409,
        );
      },
    );
    await t.test(
      "agent delegation is company-specific, aggregate-only, no sends",
      async () => {
        const directiveId = crypto.randomUUID();
        const directive = {
          id: directiveId,
          ownerId: f.org.user,
          mode: "executive",
          companyIds: [f.co1],
          status: "review",
          messages: [],
          tasks: ["auditor", "collector", "marketer"].map((role) => ({
            role,
            companyId: f.co1,
            status: "proposed",
          })),
        };
        await f.admin.query(
          "insert into ab.settings(tenant_id,key,value) values($1,$2,$3)",
          [
            f.org.tenant,
            "group-agent-directive:" + directiveId,
            { encrypted: f.cipher.seal(directive), researchQueue: "review" },
          ],
        );
        for (const [role, action] of Object.entries({
          manager: "plan_directive",
          auditor: "audit_review",
          collector: "collection_followup",
          marketer: "marketing_opportunity",
        })) {
          await f.req("POST", path + "/agent-preview", { role }, 403);
          await f.admin.query(
            "insert into ab.settings(tenant_id,key,value) values($1,$2,$3)",
            [
              f.org.tenant,
              "group-agent-policy:" + role,
              {
                enabled: true,
                companyIds: [f.co1],
                actions: [action],
                monthlyBudgetMicros: 0,
              },
            ],
          );
          const result = await f.req("POST", path + "/agent-preview", { role });
          assert.equal(result.send, false);
          assert.equal(result.personalData, false);
          for (let i = 0; i < 2; i++)
            await f.req("POST", path + "/agent-preview", { role, directiveId });
          const rec = (
            await f.admin.query("select value from ab.settings where key=$1", [
              "group-agent-directive:" + directiveId,
            ])
          ).rows[0].value;
          assert.equal(rec.researchQueue, "review");
          assert.equal(
            f.cipher
              .open(rec.encrypted)
              .messages.filter((m: any) =>
                m.text.includes(" · " + role + " · "),
              ).length,
            1,
          );
          await f.req(
            "POST",
            root + "/" + f.threads[1] + "/agent-preview",
            { role },
            403,
          );
        }
      },
    );
  } finally {
    await f.close();
  }
});
