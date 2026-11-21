// UI language switch (web/i18n.js, bus #171): EN <-> 한국어 from the topbar and from Settings.
const { test, expect, gotoApp } = require("./fixtures");

test.use({ skipWizard: true });

const nav = (page, tab) => page.locator(`[data-tab-btn="${tab}"]`).first();

test.describe("language switch", () => {
  test("defaults to English for an English browser", async ({ page }) => {
    await gotoApp(page);
    await expect(nav(page, "overview")).toContainText("Overview");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("topbar 한국어 switches the UI to Korean and back to EN", async ({ page }) => {
    await gotoApp(page);
    await page.locator('#langTop [data-lang-set="ko"]').click();
    await page.waitForFunction(() => window.I18N && window.I18N.lang === "ko" && window.__e2e.renders > 0, null, { timeout: 25_000 });
    await expect(nav(page, "overview")).toContainText("개요");
    await expect(nav(page, "courses")).toContainText("내 과목");
    await expect(nav(page, "plan")).toContainText("다음 학기");
    await expect(page.locator("html")).toHaveAttribute("lang", "ko");
    // the engine runs in Korean too, and course titles use titleKo
    expect(await page.evaluate(() => window.Planner.getLang && window.Planner.getLang())).toBe("ko");

    // the choice is remembered across reloads
    await gotoApp(page);
    await expect(nav(page, "overview")).toContainText("개요");

    await page.locator('#langTop [data-lang-set="en"]').click();
    await page.waitForFunction(() => window.I18N && window.I18N.lang === "en" && window.__e2e.renders > 0, null, { timeout: 25_000 });
    await expect(nav(page, "overview")).toContainText("Overview");
  });

  test("Settings has the switch too", async ({ page }) => {
    await gotoApp(page, "#settings");
    await nav(page, "settings").click();
    const sw = page.locator('#langSet [data-lang-set="ko"]');
    await expect(sw).toBeVisible();
    await sw.click();
    await page.waitForFunction(() => window.I18N && window.I18N.lang === "ko" && window.__e2e.renders > 0, null, { timeout: 25_000 });
    await expect(nav(page, "settings")).toContainText("설정");
  });

  test("?lang=ko works without storing anything and the wizard is Korean", async ({ browser }) => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.route(/^https:\/\//, (r) => r.fulfill({ status: 200, body: "" }));
    await p.goto("./?lang=ko");
    await expect(p.locator("#wiz .wiz-title")).toHaveText("무엇을 전공하나요?");
    expect(await p.evaluate(() => localStorage.getItem("dgistPlanner.lang"))).toBeNull();
    await ctx.close();
  });
});
