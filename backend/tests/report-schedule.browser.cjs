// Run against the isolated serve-forms-fixture with no live integrations.
const { chromium } = require("playwright"),
  f = JSON.parse(
    require("node:fs").readFileSync("work/forms-browser-fixture.json"),
  ),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.AB_BROWSER_EXECUTABLE || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({ timezoneId: "America/New_York" });
  page.setDefaultTimeout(12000);
  try {
    await page.goto("http://127.0.0.1:3625");
    await page.fill("#username", f.username);
    await page.fill("#password", f.password);
    await page.click("#login-form [type=submit]");
    await page.waitForSelector("[data-board-action=overall]");
    for (const lang of ["ar", "en"])
      for (const width of [1440, 390]) {
        const title = "Schedule " + lang + " " + width + " " + Date.now();
        await page.setViewportSize({ width, height: 920 });
        const owner = await page.evaluate(
          async ({ companyManager, lang, title }) => {
            setLocale(lang);
            const post = (p, d) =>
              CenterForms.api(
                "central-reports" + p,
                "POST",
                d,
                crypto.randomUUID(),
              );
            const { id } = await post("", {
              title: title,
              definition: {
                source: "invoices",
                columns: ["number"],
                aggregate: "count",
              },
            });
            await post("/" + id + "/shares", { userId: companyManager });
            app.state.currentPage = "reports";
            await ReportUI.open(id);
            return ABCentral.actor.id;
          },
          { companyManager: f.managerId, lang, title },
        );
        await page.click("[data-report=schedule]");
        const form = page.locator("dialog[open] form:visible");
        await form.locator("[name=companyId]").selectOption(f.companyId);
        await form.locator("[name=frequency]").selectOption("monthly");
        await form.locator("[name=nextAt]").fill("2032-01-31T00:15");
        for (const id of [owner, f.managerId])
          await form.locator('[name="recipient-' + id + '"]').check();
        await form.locator("[type=submit]").click();
        await form.waitFor({ state: "hidden" });
        await page.click("[data-report=schedules]");
        const row = page
          .locator("tr")
          .filter({ hasText: title })
          .filter({ has: page.locator("[data-report=recipients]") });
        await row.waitFor();
        assert.match(await row.innerText(), /31\/01\/2032 00:15/);
        await row.locator("[data-report=recipients]").click();
        await form.locator('[name="recipient-' + f.managerId + '"]').uncheck();
        await form.locator("[type=submit]").click();
        await form.waitFor({ state: "hidden" });
        await row.waitFor();
        const rows = await page.evaluate(
          async () => (await CenterForms.api("central-reports/schedules")).rows,
        );
        const result = rows.filter((r) => r.title === title);
        assert.equal(result.length, 1);
        assert.deepEqual(result[0].recipientIds, [owner]);
        assert.equal(result[0].next_at, "2032-01-30T20:15:00.000Z");
        await page.click("dialog[open] [data-close]");
        console.log("PASS", lang, width);
      }
  } finally {
    await browser.close();
  }
})();
