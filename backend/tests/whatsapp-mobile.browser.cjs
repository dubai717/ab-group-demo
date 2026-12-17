// Local test server and an emulated phone. No subscription is made to a vendor.
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const f = require("../../work/communication.json");
  const browser = await chromium.launch({
    executablePath: process.env.AB_BROWSER_EXECUTABLE || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    const ctx = await browser.newContext({
      ...devices["Pixel 7"],
      permissions: ["notifications"],
    });
    const p = await ctx.newPage(),
      errors = [];
    p.setDefaultTimeout(12000);
    p.on("pageerror", (err) => errors.push(err.message));
    await p.goto("http://127.0.0.1:3100");
    await p.fill("#username", f.username);
    await p.fill("#password", f.password);
    await p.tap("#login-form [type=submit]");
    await p.locator("[data-page=communication]").waitFor({ state: "attached" });
    const nav = p.locator("[data-page=communication]");
    if (!(await nav.isVisible())) await p.locator("[data-ws-menu]").tap();
    await nav.tap();
    await p.fill("#wa-search", "000000000");
    await p.locator(".wa-row").first().tap();
    await p.selectOption("#wa-compose select", "phone");
    await p.fill("#wa-compose textarea", "Mobile echo test");
    await p.tap("#wa-compose button");
    await p.getByText("Mobile echo test", { exact: true }).first().waitFor();
    assert(
      await p
        .locator("#wa-center")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await p.evaluate(async () => {
      await navigator.serviceWorker.register("/communication-worker.js");
      await navigator.serviceWorker.ready;
    });
    const worker = ctx.serviceWorkers()[0];
    assert(worker);
    await p.close();
    const payload = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
    // Synthetic event after the app tab closes. Intercept the OS call in this isolated worker.
    const log = await worker.evaluate(async (payload) => {
      const sent = [];
      self.registration.showNotification = async (title, options) => {
        sent.push({ title, options });
      };
      self.dispatchEvent(
        new PushEvent("push", { data: JSON.stringify(payload) }),
      );
      return sent;
    }, payload);
    assert.equal(log.length, 1);
    assert.equal(log[0].options.data.thread, payload.thread);
    assert.equal(log[0].options.tag, "wa-" + payload.id);
    assert.deepEqual(errors, []);
    console.log(
      "PASS touch, phone echo and offline service worker event with tab closed",
    );
  } finally {
    await browser.close();
  }
})();
