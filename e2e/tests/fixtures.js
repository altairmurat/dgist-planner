// Shared fixtures for the modal suite.
// - every test gets a fresh browser profile (Playwright default: new context per test);
// - external hosts (fonts, CDNs, tunnels) are stubbed so runs are offline and deterministic;
// - /api/portal/* is stubbed: the suite never talks to the real portal and never uses real credentials;
// - console errors and page errors are collected and must be empty at the end of each test;
// - animationstart events inside modals are recorded so a test can assert that the open animation did not replay.
const base = require("@playwright/test");
const crypto = require("crypto");

// The modal "shell": the elements whose open animation must play once per open, never on an inner interaction.
const SHELL = [".wiz-backdrop", ".wiz-card", ".drawer-back", ".drawer-panel", ".pal-back", ".pal-box", ".pi-back", ".pi-card"];
const MODAL_ROOTS = "#wiz, #drawer, #palette, .pi-back";

const { publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = publicKey.export({ type: "spki", format: "pem" });

const PORTAL_RESULT = {
  done: ["BS101", "BS102", "BE101a"], failed: [], inProgress: [], semestersDone: 2, cohort: 2025, intake: "spring",
  terms: [{ year: 2025, season: "spring", courses: [{ code: "BS101", title: "Calculus", credits: 3, grade: "A" }] },
          { year: 2025, season: "fall", courses: [{ code: "BS102", title: "Calculus II", credits: 3, grade: "B+" }, { code: "BE101a", title: "Intro", credits: 2, grade: "A" }] }],
};

async function stubNetwork(page, portalLog) {
  // only https (fonts, CDNs, tunnels): a catch-all predicate route would make every local request wait on the test worker
  await page.route(/^https:\/\//, (route) => {
    const u = route.request().url();
    const ct = /\.css|fonts\.googleapis/.test(u) ? "text/css" : /\.js(\?|$)/.test(u) ? "text/javascript" : "text/plain";
    return route.fulfill({ status: 200, contentType: ct, body: "" });
  });
  await page.route("**/api/portal/**", async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace(/.*\/api\/portal\//, "");
    portalLog.push({ path, method: req.method(), body: req.postData() || "" });
    if (path === "key") return route.fulfill({ json: { kid: "e2e-kid", pem: PEM } });
    if (path === "saved") return route.fulfill({ json: { available: false } }); // "use saved login" is local-only: off
    if (path === "start") return route.fulfill({ json: { done: false, sid: "e2e-sid", via: "email" } });
    if (path === "code") return route.fulfill({ json: { result: PORTAL_RESULT } });
    return route.fulfill({ status: 404, json: { error: "not stubbed" } });
  });
  await page.route("**/api/assistant**", (route) => route.fulfill({ status: 503, json: { error: "offline in e2e" } }));
}

// Runs in the page before any app script.
function recorder(args) {
  const [shellSel, rootsSel] = args;
  window.__e2e = { anims: [], renders: 0 };
  document.addEventListener("planner:render", () => { window.__e2e.renders++; });
  document.addEventListener("animationstart", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const root = t.closest(rootsSel);
    if (!root) return;
    const shell = shellSel.find((s) => t.matches(s)) || null;
    window.__e2e.anims.push({ name: e.animationName, cls: String(t.className), shell, root: root.id || root.className, at: performance.now() });
  }, true);
}

const test = base.test.extend({
  // set to true in a describe block (test.use({ skipWizard: true })) to mark the wizard as already seen
  skipWizard: [false, { option: true }],
  portalLog: async ({}, use) => { await use([]); },
  errors: async ({}, use) => { await use([]); },
  page: async ({ page, skipWizard, portalLog, errors }, use) => {
    page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    await stubNetwork(page, portalLog);
    await page.addInitScript(recorder, [SHELL, MODAL_ROOTS]);
    if (skipWizard) await page.addInitScript(() => { try { localStorage.setItem("dgistPlanner.onboarded.v1", "1"); } catch (e) { /* ignore */ } });
    await use(page);
    base.expect(errors, "no console errors / page errors during the test").toEqual([]);
  },
});

/* ---------- helpers ---------- */

/** Open the app and wait until data.json is loaded and the first render happened. */
async function gotoApp(page, hash = "") {
  // app.js fires "planner:render" after each full render; the first one means data.json is loaded and parsed.
  // (Don't wait for "load"/"networkidle": with several workers the 744 KB catalog parse makes those slow and flaky.)
  await page.goto(hash ? "./" + hash : "./", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__e2e && window.__e2e.renders > 0 && window.PlannerShared, null, { timeout: 25_000 });
}

/** Mark an element with a unique tag; later `sameNode` checks the tag survived (= same DOM node, not a re-render). */
async function tagNode(page, selector) {
  const tag = "e2e-" + Math.random().toString(36).slice(2);
  const ok = await page.evaluate(([s, t]) => { const el = document.querySelector(s); if (!el) return false; el.__e2eTag = t; return true; }, [selector, tag]);
  base.expect(ok, `element ${selector} exists to be tagged`).toBe(true);
  return { selector, tag };
}
async function sameNode(page, mark) {
  return page.evaluate(([s, t]) => { const el = document.querySelector(s); return !!el && el.__e2eTag === t && el.isConnected; }, [mark.selector, mark.tag]);
}
async function expectSameNode(page, mark, what) {
  base.expect(await sameNode(page, mark), `${what}: ${mark.selector} must be the SAME node (it was re-created = modal re-render)`).toBe(true);
}

/** Wait for animations to settle, then return the index to count shell animations from. */
async function animMark(page, settleMs = 400) {
  await page.waitForTimeout(settleMs);
  return page.evaluate(() => window.__e2e.anims.length);
}
async function shellAnimsSince(page, from) {
  return page.evaluate((i) => window.__e2e.anims.slice(i).filter((a) => a.shell), from);
}
async function expectNoShellReplay(page, from, what) {
  await page.waitForTimeout(150);
  const replays = await shellAnimsSince(page, from);
  base.expect(replays.map((a) => `${a.shell} (${a.name})`), `${what}: the modal open animation must not replay`).toEqual([]);
}

/**
 * The core per-interaction check: do `action`, then assert the modal root is the same node
 * and no open animation restarted.
 */
async function interact(page, rootSelector, what, action) {
  const mark = await tagNode(page, rootSelector);
  const from = await animMark(page, 50);
  await action();
  await page.waitForTimeout(120);
  await expectSameNode(page, mark, what);
  await expectNoShellReplay(page, from, what);
}

module.exports = { test, expect: base.expect, gotoApp, tagNode, sameNode, expectSameNode, animMark, shellAnimsSince, expectNoShellReplay, interact, PORTAL_RESULT };
