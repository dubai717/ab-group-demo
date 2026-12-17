const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const f = require("../../work/communication.json");
  const browser = await chromium.launch({
    executablePath: process.env.AB_BROWSER_EXECUTABLE || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 960 } }),
      errors = [],
      calls = [];
    p.setDefaultTimeout(7000);
    p.on("pageerror", (err) => {
      errors.push(err.message);
      console.log(err.message);
    });
    p.on("request", (r) => {
      if (/\/api\/communication(\/|$)/.test(r.url()))
        calls.push(new URL(r.url()).pathname);
    });
    const login = async () => {
      await p.fill("#username", f.username);
      await p.fill("#password", f.password);
      await p.click("#login-form [type=submit]");
      await p.waitForSelector(".sidebar-nav [data-page=communication]");
    };
    const open = async () => {
      await p.click(".sidebar-nav [data-page=communication]");
      await p.waitForSelector("#wa-owner-form");
    };
    await p.goto("http://127.0.0.1:3100");
    await login();
    await open();
    assert.equal(await p.evaluate(() => !!CommunicationUI.enabled()), false);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(700);
    if (process.env.AB_SETUP_SCREENSHOT)
      await p.screenshot({ path: process.env.AB_SETUP_SCREENSHOT });
    const tab = (section) =>
      p.click("#wa-admin [data-section=" + section + "]");
    const save = async (value = "save") => {
      await Promise.all([
        p.waitForResponse(
          (r) =>
            r.url().endsWith("/communication/setup") &&
            r.request().method() === "GET",
        ),
        p.click("#wa-owner-form button[value=" + value + "]"),
      ]);
      await p
        .locator("#wa-owner-form [role=status]")
        .filter({ hasText: "تم الحفظ" })
        .waitFor();
    };
    await p.fill("[name=phone]", "+12025550123");
    await p.check("[name=owned]");
    await p.fill("[name=waba]", "1234567");
    await p.fill("[name=numberId]", "7654321");
    await save();
    await tab("template");
    for (const locale of ["ar", "en", "ur", "ml"]) {
      await p.selectOption("#wa-owner-form [name=locale]", locale);
      assert.equal(
        await p.getAttribute("#wa-owner-form textarea", "lang"),
        locale,
      );
      assert.match(await p.inputValue("#wa-owner-form textarea"), /\{\{1\}\}/);
    }
    await p.fill("#wa-owner-form textarea", "ഫയൽ {{1}}");
    await save();
    await save("approve");
    await save("revoke");
    await tab("budget");
    await p.fill("[name=limit]", "55");
    await p.fill("[name=rate]", "0.13");
    await save();
    for (let i = 0; i < 2; i++) {
      await p.reload();
      await open();
      assert.equal(await p.inputValue("[name=phone]"), "+12025550123");
    }
    await tab("budget");
    assert.equal(await p.inputValue("[name=limit]"), "55");
    for (const locale of ["en", "ar"]) {
      await p.evaluate((l) => setLocale(l), locale);
      await p.waitForSelector("#wa-owner-form");
      for (const width of [1440, 768, 390]) {
        await p.setViewportSize({ width, height: 900 });
        for (const section of ["template", "budget", "number"]) {
          await tab(section);
          assert(
            await p
              .locator("#wa-center")
              .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
            locale + width + section,
          );
        }
      }
    }
    await p.setViewportSize({ width: 1440, height: 960 });
    await p.context().clearCookies();
    assert.equal(
      await p.evaluate(() =>
        ABCentral.api("communication/setup").catch((e) => e.status),
      ),
      401,
    );
    await p.click("#central-session-ended button");
    await login();
    await open();
    assert.equal(await p.inputValue("[name=phone]"), "+12025550123");
    assert.deepEqual([...new Set(calls)], ["/api/communication/setup"]);
    assert.deepEqual(errors, []);
    console.log(
      "PASS owner setup, widths, languages, approvals, session recovery",
    );
  } finally {
    await browser.close();
  }
})();
