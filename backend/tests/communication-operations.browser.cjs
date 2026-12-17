const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const f = require("../../work/communication.json");
  const browser = await chromium.launch({
    executablePath: process.env.AB_BROWSER_EXECUTABLE || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    const p = await browser.newPage({
        viewport: { width: 1440, height: 1110 },
      }),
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
    const sub = (k) => p.click("[data-op=" + k + "]");
    const shot = async (name) => {
      if (process.env.AB_OPERATION_SHOTS)
        await p.screenshot({
          path: process.env.AB_OPERATION_SHOTS + "/" + name + ".png",
        });
    };
    await tab("operations");
    assert.equal(await p.isChecked("[name=enabled]"), false);
    assert.equal(await p.inputValue("[name=days]"), "30, 7, 0");
    assert.equal(await p.inputValue("[name=interval]"), "7");
    await shot("schedule-ar");
    await sub("types");
    const residence = p.locator(".wa-type").filter({ hasText: "رسوم الإقامة" });
    assert.equal(await residence.locator("input").count(), 2);
    assert.equal(await p.locator(".wa-type :checked").count(), 0);
    await p.locator("[name^=invoice-]").first().check();
    await p.locator("[name^=receipt-]").nth(1).check();
    await shot("types-ar");
    await sub("texts");
    await p.locator(".wa-operations summary").first().click();
    assert.equal(await p.locator("[name=reviewed]").count(), 28);
    await p.locator("[name=reviewed]").first().check();
    await sub("schedule");
    await p.check("[name=enabled]");
    await p.check("[name=weekly]");
    await p.check("[name=invoice_issued]");
    await p.fill("[name=days]", "7,7");
    await p.click("#wa-owner-form [value=save]");
    await p.getByText(/دون تكرار/).waitFor();
    await p.fill("[name=days]", "٣٠، ١٠، ٠");
    await save();
    await p.reload();
    await open();
    await tab("operations");
    assert(await p.isChecked("[name=enabled]"));
    assert.equal(await p.inputValue("[name=days]"), "30, 10, 0");
    assert.equal(await p.locator(".wa-type :checked").count(), 2);
    assert.equal(await p.locator("[name=reviewed]:checked").count(), 1);
    await p.uncheck("[name=enabled]");
    await save();
    for (const l of ["ar", "en"]) {
      await p.evaluate((l) => setLocale(l), l);
      await tab("operations");
      for (const width of [1440, 768, 390]) {
        await p.setViewportSize({ width, height: 900 });
        for (const key of ["schedule", "types", "texts", "review"]) {
          await sub(key);
          assert(
            await p
              .locator("#wa-center")
              .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
            l + width + key,
          );
          if (width === 390 && l === "en" && key === "texts") {
            await p.locator(".wa-operations summary").first().click();
            if (process.env.AB_OPERATION_SHOTS)
              await p
                .locator("#wa-admin")
                .screenshot({
                  path: process.env.AB_OPERATION_SHOTS + "/phone-en.png",
                });
          }
        }
      }
    }
    assert.deepEqual([...new Set(calls)], ["/api/communication/setup"]);
    assert.deepEqual(errors, []);
    console.log(
      "PASS owner automatic messages, types, reviews, persistence, AR/EN, 1440/768/390",
    );
  } finally {
    await browser.close();
  }
})();
