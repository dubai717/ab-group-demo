import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { communicationFixture } from "./communication-fixture.js";
import { ApiError } from "../src/core.js";

const path = "/api/communication/setup";
test("Owner can prepare the existing center without transport, recipients or Meta authority", async () => {
  const f = await communicationFixture(true, false);
  try {
    const read = () => f.req("GET", path);
    const first = await read();
    assert.equal(first.transport, "offline");
    assert.deepEqual(first.languages, ["ar", "en", "ur", "ml"]);
    assert.equal(Object.values(first.templates).flat().length, 24);
    await f.req("GET", "/api/communication", undefined, 404);
    await f.req("GET", path + "?asUserId=" + f.worker.id, undefined, 403);
    const number = {
      section: "number",
      phone: "+12025550123",
      owned: true,
      waba: "1234567",
      numberId: "7654321",
    };
    const write = async (change: any, status = 200) =>
      f.req("POST", path, { change, version: (await read()).revision }, status);
    await write({ ...number, live: true }, 422);
    await write({ ...number, phone: "+12345" }, 422);
    const body = { version: first.revision, change: number },
      key = randomUUID();
    await f.req("POST", path, body, 200, key);
    await f.req("POST", path, body, 200, key);
    await f.req("POST", path, body, 409);
    assert.equal((await read()).number.phone, number.phone);
    const template = {
      section: "template",
      action: "approve",
      locale: "ur",
      event: "invoice",
      text: first.templates.invoice[2],
    };
    await write({ ...template, optIn: true }, 422);
    await write({ ...template, text: "missing" }, 422);
    await write(template);
    assert.equal((await read()).reviews["invoice:ur"].approved, true);
    await write({ ...template, text: "updated {{1}}", action: "save" });
    assert.equal((await read()).reviews["invoice:ur"].approved, false);
    await write({
      section: "budget",
      config: { limit: 30, rate: 0.15, freeLimit: 25 },
    });
    const stored = (await f.admin.query("select config from ab.wa_settings"))
      .rows[0].config;
    assert.equal(stored.limit, 30);
    assert(!JSON.stringify(stored).includes(number.phone));
    assert(!JSON.stringify(stored).includes("updated"));
    assert.equal((await f.admin.query("select 1 from ab.wa_jobs")).rowCount, 0);
    assert.equal(
      (
        await f.admin.query(
          "select 1 from ab.audit_events where action='whatsapp_setup_updated'",
        )
      ).rowCount,
      4,
    );
    const verify = f.auth.verify;
    try {
      f.auth.verify = async () => {
        throw new ApiError(502, "providerUnavailable");
      };
      await f.req("GET", path, undefined, 503);
    } finally {
      f.auth.verify = verify;
    }
    assert.equal((await read()).number.phone, number.phone);
    await f.login(f.worker.username, f.worker.password);
    await f.req("GET", path, undefined, 403);
    await f.req("POST", path, body, 403);
    assert.deepEqual(f.cloudRequests, []);
  } finally {
    await f.close();
  }
});
test("Existing cost settings preserve private setup and reports omit its ciphertext", async () => {
  const f = await communicationFixture();
  try {
    const { revision, transport } = await f.req("GET", path);
    assert.equal(transport, "sandbox");
    await f.req("POST", path, {
      version: revision,
      change: {
        section: "number",
        phone: "+12025550123",
        owned: true,
        waba: "",
        numberId: "",
      },
    });
    const config = { limit: 42, rate: 0.5, freeLimit: null };
    await f.req("POST", "/api/communication/settings", config);
    assert.deepEqual(
      (await f.req("GET", "/api/communication/report")).config,
      config,
    );
    assert.equal((await f.req("GET", path)).number.phone, "+12025550123");
  } finally {
    await f.close();
  }
});
