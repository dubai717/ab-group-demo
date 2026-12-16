const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const f = require("../../work/communication.json"),
    browser = await chromium.launch({
      executablePath: process.env.AB_BROWSER_EXECUTABLE || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    });
  try {
    const p = await browser.newPage({ viewport: { width: 1400, height: 940 } }),
      errors = [];
    p.setDefaultTimeout(10000);
    p.on(
      "pageerror",
      (err) => (console.log(err.message), errors.push(err.message)),
    );
    p.on("response", (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url().split("/").at(-1));
    });
    await p.goto("http://127.0.0.1:3100");
    await p.fill("#username", f.username);
    await p.fill("#password", f.password);
    await p.click("#login-form [type=submit]");
    await p.click("[data-page=notifications]");
    await p.locator('tr:has([data-communication="notice"])').first().click();
    await p.locator("#wa-profile").waitFor();
    await p.waitForFunction(
      () => !document.getElementById("wa-count").textContent,
    );
    await p.selectOption("#wa-filter", "incoming");
    await p.fill("#wa-search", "000000000");
    await p.click(".wa-row");
    assert.equal(await p.inputValue("#wa-language"), "en");
    await p.selectOption("#wa-language", "ur");
    await p.fill("#wa-compose textarea", "Hello Ahmed");
    await p.click("#wa-translate");
    await p.click("#wa-preview button");
    assert.equal(await p.inputValue("#wa-compose textarea"), "سلام Ahmed");
    // A preinstalled translator must never receive locked references.
    await p.evaluate(() =>
      Object.defineProperty(window, "Translator", {
        configurable: true,
        value: {
          availability: async () => "available",
          create: async () => ({
            translate: async (text) => {
              if (/\d/.test(text)) throw Error("unmasked reference");
              return "معاينة";
            },
            destroy() {},
          }),
        },
      }),
    );
    await p.selectOption("#wa-source", "en");
    await p.selectOption("#wa-language", "ar");
    await p.fill("#wa-compose textarea", "Please review INV-727");
    await p.click("#wa-translate");
    await p.click("#wa-preview button");
    assert.equal(await p.inputValue("#wa-compose textarea"), "معاينة INV-727");
    await p.fill("#wa-compose textarea", "Synthetic <b>message</b>");
    await p.click("#wa-compose button");
    await p.getByText("Synthetic <b>message</b>").first().waitFor();
    await p.selectOption("#wa-compose select", "customer");
    await p.setInputFiles("#wa-compose input", {
      name: "test.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 synthetic"),
    });
    await p.click("#wa-compose button");
    await p.locator("[data-file]").first().waitFor();
    for (const width of [1400, 768, 390]) {
      await p.setViewportSize({ width, height: 880 });
      assert(
        await p
          .locator("#wa-center")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        "overflow " + width,
      );
    }
    await p.click("[data-action=toggle-language]");
    await p.locator("#wa-profile").waitFor();
    assert.equal(await p.locator("html").getAttribute("lang"), "en");
    await p.click("#wa-report");
    await p.fill("[name=freeLimit]", "1");
    await p.click("#wa-config button");
    await p.locator("#wa-detail [role=alert]").waitFor();
    await p.locator(".wa-row").first().click();
    await p.click("#wa-profile");
    await p.waitForFunction(
      () =>
        app.state.currentPage === "customers" &&
        document.body.innerText.includes("Fictional vehicle customer"),
    );
    assert.deepEqual(errors, []);
    console.log("PASS communication browser");
  } finally {
    await browser.close();
  }
})();
