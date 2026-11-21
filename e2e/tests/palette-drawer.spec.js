// Ctrl+K command palette and the course detail drawer (web/delight.js).
const { test, expect, gotoApp, interact, animMark } = require("./fixtures");

test.use({ skipWizard: true });

async function openPalette(page) {
  await page.keyboard.press("Control+k");
  await expect(page.locator("#palette.show .pal-box")).toBeVisible();
  await expect(page.locator("#palQ")).toBeFocused();
  await animMark(page, 400);
}

/** Find a catalog course that has prerequisites, so the drawer has a link to follow. */
async function courseWithPrereq(page) {
  return page.evaluate(() => {
    const d = window.PlannerShared.ctx();
    const all = Object.values(d.cat.courses);
    const x = all.find((c) => c.prereq && c.prereq.length && c.prereq[0].length && d.cat.courses[c.prereq[0][0]]);
    return x ? x.code : all[0].code;
  });
}

test.describe("command palette", () => {
  test("typing and arrow keys keep the same palette and focus", async ({ page }) => {
    await gotoApp(page);
    await openPalette(page);
    const q = page.locator("#palQ");
    await interact(page, ".pal-box", "typing a query", () => q.pressSequentially("calc", { delay: 20 }));
    await expect(q).toBeFocused();
    await expect(q).toHaveValue("calc");
    expect(await page.locator("#palList [data-pi]").count()).toBeGreaterThan(0);
    await interact(page, ".pal-box", "ArrowDown / ArrowUp", async () => { await q.press("ArrowDown"); await q.press("ArrowDown"); await q.press("ArrowUp"); });
    await expect(q).toBeFocused();
  });

  for (const how of ["Escape", "Ctrl+K", "backdrop"]) {
    test(`closes once with ${how}`, async ({ page }) => {
      await gotoApp(page);
      await openPalette(page);
      if (how === "Escape") await page.keyboard.press("Escape");
      if (how === "Ctrl+K") await page.keyboard.press("Control+k");
      if (how === "backdrop") await page.locator("#palette .pal-back").click({ position: { x: 5, y: 5 } });
      await expect(page.locator("#palette.show")).toHaveCount(0);
      await page.waitForTimeout(400);
      await expect(page.locator("#palette.show"), "palette re-opened").toHaveCount(0);
    });
  }
});

test.describe("course drawer", () => {
  async function openDrawer(page) {
    const code = await courseWithPrereq(page);
    await openPalette(page);
    await page.locator("#palQ").fill(code);
    await page.locator("#palList [data-pi]", { hasText: code }).first().click();
    await expect(page.locator("#drawer.show .drawer-panel")).toBeVisible();
    await expect(page.locator("#palette.show")).toHaveCount(0);
    await animMark(page, 450);
    return code;
  }

  test("opens from the palette (click a course result)", async ({ page }) => {
    await gotoApp(page);
    const code = await openDrawer(page);
    await expect(page.locator("#drawer .drawer-panel")).toContainText(code);
  });

  test("following a prerequisite link keeps the same drawer panel", async ({ page }) => {
    await gotoApp(page);
    await openDrawer(page);
    const link = page.locator("#drawer .drawer-panel [data-course]").first();
    const target = await link.getAttribute("data-course");
    await interact(page, ".drawer-panel", `click prereq link ${target}`, () => link.click());
    await expect(page.locator("#drawer .drawer-panel")).toContainText(target);
    await expect(page.locator("#drawer.show")).toHaveCount(1);
  });

  test("'I passed this' / 'Unmark' keeps the same drawer panel", async ({ page }) => {
    await gotoApp(page);
    await openDrawer(page);
    await interact(page, ".drawer-panel", "mark passed", async () => {
      await page.locator('#drawer [data-toggle-done][data-on="1"]').click(); await page.waitForTimeout(600);
    });
    await expect(page.locator('#drawer [data-toggle-done][data-on="0"]')).toBeVisible();
    await interact(page, ".drawer-panel", "unmark passed", async () => {
      await page.locator('#drawer [data-toggle-done][data-on="0"]').click(); await page.waitForTimeout(600);
    });
    await expect(page.locator('#drawer [data-toggle-done][data-on="1"]')).toBeVisible();
  });

  for (const how of ["Escape", "backdrop", "close button"]) {
    test(`closes once with ${how}`, async ({ page }) => {
      await gotoApp(page);
      await openDrawer(page);
      if (how === "Escape") await page.keyboard.press("Escape");
      if (how === "backdrop") await page.locator("#drawer .drawer-back").click({ position: { x: 10, y: 10 } });
      if (how === "close button") await page.locator("#drawer [data-dclose].wiz-x, #drawer button[data-dclose]").first().click();
      await expect(page.locator("#drawer.show")).toHaveCount(0);
      await page.waitForTimeout(500);
      await expect(page.locator("#drawer.show"), "drawer re-opened").toHaveCount(0);
    });
  }
});
