// First-visit setup wizard (web/onboarding.js): every step, every chip/card/button.
const { test, expect, gotoApp, interact, animMark } = require("./fixtures");

const CARD = ".wiz-card";

async function openFresh(page) {
  await gotoApp(page);
  await expect(page.locator("#wiz " + CARD)).toBeVisible();
  await animMark(page, 500); // let the one legitimate open animation finish
}
const step = (page) => page.locator("#wiz .wiz-steps li.now");

test.describe("setup wizard", () => {
  test("opens by itself on first visit with a fresh profile", async ({ page }) => {
    await openFresh(page);
    await expect(page.locator("#wiz")).toHaveAttribute("role", "dialog");
    await expect(step(page)).toContainText("Track");
  });

  test("step 1: clicking each track card does not re-open the modal", async ({ page }) => {
    await openFresh(page);
    const n = await page.locator("#wiz [data-track]").count();
    expect(n).toBeGreaterThan(3);
    for (let i = 0; i < n; i++) {
      const card = page.locator("#wiz [data-track]").nth(i);
      const name = await card.getAttribute("data-track");
      await interact(page, CARD, `track card "${name}"`, () => card.click());
      await expect(page.locator(`#wiz [data-track="${name}"]`)).toHaveClass(/\bon\b/);
    }
  });

  test("step 1: '2nd major or minor' panel stays open and modal does not re-open", async ({ page }) => {
    await openFresh(page);
    const more = page.locator("#wiz details.wiz-more");
    await interact(page, CARD, "open the 2nd major/minor panel", () => more.locator("summary").click());
    await expect(more).toHaveAttribute("open", "");

    for (const mode of ["major", "minor", "none", "major"]) {
      await interact(page, CARD, `pick mode "${mode}"`, () => page.locator(`#wiz [data-mode="${mode}"]`).click());
      await expect(page.locator("#wiz details.wiz-more"), `panel must stay open after picking "${mode}"`).toHaveAttribute("open", "");
      await expect(page.locator(`#wiz [data-mode="${mode}"]`)).toHaveClass(/\bon\b/);
    }
    const t2 = page.locator("#wiz [data-track2]");
    expect(await t2.count()).toBeGreaterThan(2);
    for (let i = 0; i < Math.min(3, await t2.count()); i++) {
      const chip = page.locator("#wiz [data-track2]").nth(i);
      const name = await chip.getAttribute("data-track2");
      await interact(page, CARD, `pick 2nd track "${name}"`, () => chip.click());
      await expect(page.locator(`#wiz [data-track2="${name}"]`)).toHaveClass(/\bon\b/);
      await expect(page.locator("#wiz details.wiz-more")).toHaveAttribute("open", "");
    }
    // changing the main track must not collapse the panel either
    await interact(page, CARD, "change main track with panel open", () => page.locator("#wiz [data-track]").nth(1).click());
    await expect(page.locator("#wiz details.wiz-more")).toHaveAttribute("open", "");
  });

  test("walks every step: chips, slider, course options, back/forward, finish", async ({ page }) => {
    await openFresh(page);
    await page.locator("#wiz [data-track]").first().click();
    await interact(page, CARD, "Continue to step 2", () => page.locator("#wiz [data-next]").click());
    await expect(step(page)).toContainText("Where you are");

    for (const intake of ["fall", "spring"]) {
      await interact(page, CARD, `intake "${intake}"`, () => page.locator(`#wiz [data-wintake="${intake}"]`).click());
      await expect(page.locator(`#wiz [data-wintake="${intake}"]`)).toHaveClass(/\bon\b/);
    }
    for (const y of ["2023", "2024", "2025", "2026", "2025"]) {
      await interact(page, CARD, `cohort ${y}`, () => page.locator(`#wiz [data-cohort="${y}"]`).click());
      await expect(page.locator(`#wiz [data-cohort="${y}"]`)).toHaveClass(/\bon\b/);
    }
    for (const s of ["0", "3", "7", "2"]) {
      await interact(page, CARD, `semesters done ${s}`, () => page.locator(`#wiz [data-sem="${s}"]`).click());
      await expect(page.locator(`#wiz [data-sem="${s}"]`)).toHaveClass(/\bon\b/);
    }
    const range = page.locator("#wizCr");
    await interact(page, CARD, "credits slider", async () => { await range.focus(); await range.press("ArrowRight"); await range.press("ArrowRight"); });
    await expect(range).toBeFocused();
    await expect(page.locator("#wizCrVal")).toHaveText(await range.inputValue());

    await interact(page, CARD, "Back to step 1", () => page.locator("#wiz [data-back]").click());
    await expect(step(page)).toContainText("Track");
    await page.locator("#wiz [data-next]").click();
    await page.locator("#wiz [data-next]").click();
    await expect(step(page)).toContainText("Courses");

    for (const m of ["paste", "keep", "standard", "paste"]) {
      const opt = page.locator(`#wiz [data-cmode="${m}"]`);
      if (!(await opt.count())) continue;
      await interact(page, CARD, `courses option "${m}"`, () => opt.click());
      await expect(page.locator(`#wiz [data-cmode="${m}"]`)).toHaveClass(/\bon\b/);
    }
    const paste = page.locator("#wizPaste");
    await interact(page, CARD, "typing in the paste box", async () => { await paste.click(); await paste.pressSequentially("BS101 BS102 ", { delay: 10 }); });
    await expect(paste).toBeFocused();
    await expect(paste).toHaveValue("BS101 BS102 ");
    await expect(page.locator("#wizPasteInfo")).toContainText("2 course codes");

    await interact(page, CARD, "Continue to the summary", async () => { await page.locator("#wiz [data-next]").click(); await page.waitForTimeout(600); });
    await expect(page.locator("#wiz .wiz-done")).toBeVisible();
    await page.locator('#wiz [data-finish="roadmap"]').click();
    await expect(page.locator("#wiz")).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(page.locator("#wiz"), "wizard must not come back after finishing").toHaveCount(0);
  });

  for (const how of ["Escape", "backdrop", "close button", "Skip for now"]) {
    test(`closes exactly once with ${how} and does not re-open`, async ({ page }) => {
      await openFresh(page);
      if (how === "Escape") await page.keyboard.press("Escape");
      if (how === "backdrop") await page.locator("#wiz .wiz-backdrop").click({ position: { x: 10, y: 10 } });
      if (how === "close button") await page.locator("#wiz .wiz-x").click();
      if (how === "Skip for now") await page.getByRole("button", { name: "Skip for now" }).click();
      await expect(page.locator("#wiz")).toHaveCount(0);
      await page.waitForTimeout(700);
      await expect(page.locator("#wiz"), "wizard re-opened after close").toHaveCount(0);
      await gotoApp(page);
      await page.waitForTimeout(600);
      await expect(page.locator("#wiz"), "wizard must stay closed after reload once seen").toHaveCount(0);
    });
  }

  test("'Import from the DGIST portal' option hands over to the portal dialog", async ({ page, portalLog }) => {
    await openFresh(page);
    await page.locator("#wiz [data-track]").first().click();
    await page.locator("#wiz [data-next]").click();
    await page.locator("#wiz [data-next]").click();
    await page.locator("#wiz [data-portal-import]").click();
    await expect(page.locator("#wiz")).toHaveCount(0);
    await expect(page.locator(".pi-card")).toBeVisible();
    await expect(page.locator(".pi-back")).toHaveCount(1);
    expect(portalLog.some((r) => r.path === "key")).toBe(true);
  });
});
