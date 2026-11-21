// "Import from DGIST portal" dialog (web/portal-import.js) with a stubbed backend, and the Settings tab selects.
// The suite never contacts the real portal: /api/portal/* is answered by page.route (see fixtures.js),
// and the login form is filled with obviously fake values.
const { test, expect, gotoApp, interact, animMark, tagNode, expectSameNode } = require("./fixtures");

test.use({ skipWizard: true });

const FAKE_USER = "e2e.fake.user", FAKE_PASS = "not-a-real-password-e2e";
// field names changed over time (user/pass -> username/password): accept both
const USER_INPUT = ".pi-card input[name=\"user\"], .pi-card input[name=\"username\"]";
const PASS_INPUT = ".pi-card input[name=\"pass\"], .pi-card input[name=\"password\"]";

async function openPortal(page) {
  await gotoApp(page, "#settings");
  await page.locator('[data-panel="settings"] [data-portal-import]').click();
  await expect(page.locator(".pi-back .pi-card")).toBeVisible();
  await expect(page.locator(".pi-card form")).toBeVisible();
  await animMark(page, 300);
}

test.describe("portal import dialog (stubbed backend)", () => {
  test("login form: segment buttons and typing keep the same dialog and focus", async ({ page }) => {
    await openPortal(page);
    for (const sel of ['[data-v="sms"]', '[data-v="email"]', '[data-m="auto"]', '[data-m="manual"]', '[data-m="auto"]']) {
      await interact(page, ".pi-card", `segment ${sel}`, () => page.locator(".pi-card " + sel).click());
      await expect(page.locator(".pi-card " + sel)).toHaveClass(/\bon\b/);
    }
    await expect(page.locator(".pi-card [data-gmail]")).toBeVisible();
    const user = page.locator(USER_INPUT);
    await interact(page, ".pi-card", "typing the login id", async () => { await user.click(); await user.pressSequentially("abc", { delay: 10 }); });
    await expect(user).toBeFocused();
    await expect(user).toHaveValue("abc");
  });

  test("full flow with fake credentials: password is never sent in plain text", async ({ page, portalLog }) => {
    await openPortal(page);
    await page.locator(USER_INPUT).fill(FAKE_USER);
    await page.locator(PASS_INPUT).fill(FAKE_PASS);
    await page.locator('.pi-card button[type="submit"]').click();
    await expect(page.locator(".pi-card .pi-code")).toBeVisible();
    const start = portalLog.find((r) => r.path === "start");
    expect(start, "start request was sent to the stub").toBeTruthy();
    expect(start.body).not.toContain(FAKE_PASS);
    expect(start.body).not.toContain(FAKE_USER);
    expect(JSON.parse(start.body)).toMatchObject({ kid: "e2e-kid", enc: { k: expect.any(String), iv: expect.any(String), ct: expect.any(String) } });

    await page.locator(".pi-card .pi-code").fill("123456");
    await page.locator('.pi-card button[type="submit"]').click();
    await expect(page.locator(".pi-card h2")).toContainText("Found 3 passed courses");
    const box = page.locator(".pi-card [data-merge]");
    await interact(page, ".pi-card", "tick 'keep courses I already entered'", () => box.check());
    await expect(box).toBeChecked();
    await page.locator(".pi-card [data-x]").click();
    await expect(page.locator(".pi-back")).toHaveCount(0);
  });

  for (const how of ["Escape", "backdrop", "Cancel"]) {
    test(`closes once with ${how}`, async ({ page }) => {
      await openPortal(page);
      if (how === "Escape") await page.keyboard.press("Escape");
      if (how === "backdrop") await page.locator(".pi-back").click({ position: { x: 5, y: 5 } });
      if (how === "Cancel") await page.locator(".pi-card [data-x]").click();
      await expect(page.locator(".pi-back")).toHaveCount(0);
      await page.waitForTimeout(400);
      await expect(page.locator(".pi-back"), "portal dialog re-opened").toHaveCount(0);
    });
  }
});

test.describe("settings tab", () => {
  async function pickOther(page, id) {
    const el = page.locator("#" + id);
    const opts = await el.locator("option").evaluateAll((os) => os.map((o) => o.value));
    const cur = await el.inputValue();
    return opts.find((v) => v && v !== cur) ?? opts.find((v) => v !== cur);
  }

  for (const id of ["track", "track2Mode", "track2", "cohort", "target"]) {
    test(`<select id="${id}"> keeps its node, value and focus after a change`, async ({ page }) => {
      await gotoApp(page, "#settings");
      if (id === "track2") { await page.locator("#track2Mode").selectOption("major"); await page.waitForTimeout(400); }
      const el = page.locator("#" + id);
      await expect(el).toBeVisible();
      const value = await pickOther(page, id);
      expect(value, `#${id} has another option to pick`).toBeTruthy();
      const mark = await tagNode(page, "#" + id);
      await el.focus();
      await el.selectOption(value);
      await page.waitForTimeout(500); // app.js renders on change
      await expectSameNode(page, mark, `change #${id}`);
      await expect(el).toHaveValue(value);
      await expect(el, `#${id} must keep focus after the app re-renders`).toBeFocused();
    });
  }

  for (const id of ["semestersDone", "maxCredits"]) {
    test(`<input id="${id}"> keeps focus while typing`, async ({ page }) => {
      await gotoApp(page, "#settings");
      const el = page.locator("#" + id);
      const mark = await tagNode(page, "#" + id);
      await el.focus();
      await el.press("ArrowUp");
      await page.waitForTimeout(400);
      await expectSameNode(page, mark, `change #${id}`);
      await expect(el).toBeFocused();
    });
  }
});
