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

  // bus #175: in Korean the overview card lost its 기초 / 심화 blocks because data.js looked credit lines up by the
  // English label, which the engine translates in ko. Same data must give the same blocks and wheel colours.
  const REPRO = "done=BE202,CSE405,BS203,BS103a,BS118,HSS118,BS120,HSS120,BS102a,GC102,BS115,BS114,BE101a&sem=2&cohort=2025&intake=fall";
  async function heroAndWheel(page, lang) {
    await page.goto(`./?lang=${lang}&${REPRO}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__e2e && window.__e2e.renders > 0, null, { timeout: 25_000 });
    await page.waitForTimeout(300);
    return page.evaluate(() => ({
      stats: [...document.querySelectorAll("#hero .hero-stats > *")].map((e) => e.textContent.replace(/\s+/g, " ").trim()),
      hues: [...document.querySelectorAll(".w-legend li")].map((li) => li.style.getPropertyValue("--h")),
    }));
  }
  for (const vp of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
    test(`Korean overview card keeps every stat block (${vp.width}px)`, async ({ page }) => {
      await page.setViewportSize(vp);
      const en = await heroAndWheel(page, "en");
      const ko = await heroAndWheel(page, "ko");
      expect(en.stats.length).toBe(4);
      expect(ko.stats.length, `ko blocks: ${JSON.stringify(ko.stats)}`).toBe(en.stats.length);
      for (const [i, label] of ["합계", "기초", "심화", "필수 과목"].entries()) expect(ko.stats[i]).toContain(label);
      expect(ko.stats.map((s) => s.replace(/\D+/g, " ").trim())).toEqual(en.stats.map((s) => s.replace(/\D+/g, " ").trim()));
      expect(ko.hues).toEqual(en.hues); // wheel colours come from credit ids, not translated labels
    });
  }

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
