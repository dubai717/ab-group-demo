const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack));
    const actor = { id:'u-owner', roleId:'owner', username:'owner', fullName:'Owner', status:'Active', companyIds:[], departmentIds:[] };
    const bootstrap = {
      actor, users:[actor], roles:[{id:'owner', name:'Owner', permissions:['*']}],
      companies:[], departments:[], grants:[], audit:[], areas:[], summary:{},
      bankAccounts:[], bankReference:[], bankAccountPurposes:[], bankAccountAudit:[]
    };
    await page.route("http://ab.test/**", route => {
      const file = new URL(route.request().url()).pathname.slice(1) || "index.html";
      return route.fulfill({path:require("node:path").resolve(__dirname,"..",file)});
    });
    await page.route('**/runtime-config.js', route => route.fulfill({contentType:'application/javascript', body:'window.AB_CONFIG={central:true}'}));
    await page.route('**/api/**', route => route.fulfill({json:route.request().url().endsWith('/bootstrap') ? bootstrap : {rows:[]}}));
    await page.goto('http://ab.test/');
    const users = page.locator('[data-page="users"]');
    await users.waitFor({state:'attached'});
    if (!await users.isVisible()) await page.click('[data-sidebar-group="systemSettings"]');
    await users.click();
    const toolbar = page.locator('.workspace-toolbar');
    async function check(active) {
      const screens = {users:'#um-filters', 'user-new':'#um-profile', roles:'#permission-admin'};
      await page.locator(screens[active]).waitFor();
      assert.equal(await page.locator(Object.values(screens).join(',')).count(), 1);
      assert.equal(await page.locator('[data-register-view="users"] table').count(), Number(active==='users'));
      assert.deepEqual(await toolbar.locator('[aria-current="page"]').evaluateAll(nodes=>nodes.map(n=>n.dataset.value)), [active]);
      if (active==='roles') {
        for (const selector of ['[data-job-templates]', '[data-security-roles]']) assert(await page.locator(selector).isVisible());
      }
    }
    await check('users');
    for (const screen of ['user-new','roles','user-new']) {
      await toolbar.locator('[data-value="'+screen+'"]').click();
      await check(screen);
    }
    await page.click('[data-um="close"]');
    await check('users');
    await page.fill('#um-search', 'owner');
    await page.click('#um-filters button');
    for (const screen of ['user-new','users','roles','users']) {
      await toolbar.locator('[data-value="'+screen+'"]').click();
      await check(screen);
    }
    assert.equal(await page.inputValue('#um-search'), 'owner');
    assert.deepEqual(errors, []);
    console.log('PASS users → add → roles → add → close → users');
  } finally {
    await browser.close();
  }
})();
