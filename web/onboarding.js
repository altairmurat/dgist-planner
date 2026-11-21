/* DGIST Course Planner — friendly layer (agent-b):
   - first-visit setup wizard (track cards → year & semester chips → courses → done);
   - "fill my standard plan" from the Track Guide (data.guideSem) for the required courses;
   - tab icons, status legend, toasts for add/remove.
   Talks to app.js only through its form controls (sets value + dispatches change/input). Load after data.js, before app.js. */
(function () {
  "use strict";
  const P = window.Planner, S = window.PlannerShared;
  if (!S) return;
  const esc = S.esc;
  const $ = (id) => document.getElementById(id);
  const SEEN = "dgistPlanner.onboarded.v1";
  const seen = () => { try { return localStorage.getItem(SEEN) === "1"; } catch (e) { return true; } };
  const markSeen = () => { try { localStorage.setItem(SEEN, "1"); } catch (e) { /* ignore */ } };

  const TRACK_LOOK = {
    CSE: { icon: "💻", hue: 225, blurb: "Algorithms, systems, AI" },
    EE: { icon: "⚡", hue: 45, blurb: "Circuits, signals, devices" },
    PHY: { icon: "🔭", hue: 260, blurb: "From quantum to cosmos" },
    CHEM: { icon: "🧪", hue: 160, blurb: "Molecules and reactions" },
    LS: { icon: "🧬", hue: 130, blurb: "Cells, genes, life" },
    BR: { icon: "🧠", hue: 320, blurb: "Neurons and behaviour" },
    MECH: { icon: "⚙️", hue: 15, blurb: "Robots, machines, design" },
    MSE: { icon: "💎", hue: 190, blurb: "Materials from atoms up" },
    CE: { icon: "🏭", hue: 95, blurb: "Processes and energy" },
  };
  const look = (short) => TRACK_LOOK[short] || { icon: "🎓", hue: 230, blurb: "" };
  window.PlannerLook = look;

  /* ---------- talk to app.js through its controls ---------- */
  function setField(id, value, ev) {
    const el = $(id); if (!el) return;
    el.value = String(value);
    el.dispatchEvent(new Event(ev || "change", { bubbles: true }));
  }
  function applyProfile(p) {
    // set all fields first, then fire one change: app.js re-reads the whole form
    ["track", "track2", "track2Mode", "cohort", "semestersDone", "maxCredits", "intake"].forEach((k) => { const el = $(k); if (el && p[k] != null) el.value = String(p[k]); });
    $("track").dispatchEvent(new Event("change", { bubbles: true }));
  }
  function setDone(codes) { setField("doneInput", codes.join(", "), "input"); }

  /* required courses a typical student of this track has passed after n semesters (Track Guide) */
  function standardPlan(c, profile, n) {
    const idx = (g) => { if (P.guideIndex && g) { const v = P.guideIndex(g); if (v) return v; } const m = /^(\d)-(\d)$/.exec(g || ""); return m ? (m[1] - 1) * 2 + +m[2] : 99; };
    const ev = P.evaluate(c.data, c.cat, profile, new Set(), {});
    const out = new Set();
    ev.needs.forEach((need) => {
      const opts = (need.any || need.all || []).filter((code) => idx(c.data.guideSem[code]) <= n);
      if (!opts.length) return;
      if (need.all) opts.forEach((x) => out.add(x));
      else out.add(opts.sort((a, b) => idx(c.data.guideSem[a]) - idx(c.data.guideSem[b]))[0]);
    });
    return [...out];
  }
  window.PlannerStandardPlan = standardPlan;

  /* ---------- wizard ---------- */
  let W = null; // wizard state
  function openWizard() {
    const c = S.ctx();
    W = { step: 0, p: { ...c.profile }, coursesMode: "standard", paste: "" };
    if (!document.getElementById("wiz")) {
      const el = document.createElement("div");
      el.id = "wiz"; el.className = "wiz"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
      document.body.appendChild(el);
      el.addEventListener("click", onWizClick);
      el.addEventListener("input", onWizInput);
    }
    document.body.classList.add("wiz-open");
    drawWizard();
  }
  function closeWizard() {
    // keep whatever was picked, even if the wizard is left early (✕, backdrop, Esc, portal import)
    if (W && W.step < 3) {
      const p = { ...W.p, track2Mode: W.p.track2 ? W.p.track2Mode : "none" };
      const cur = S.ctx().profile;
      if (["track", "track2", "track2Mode", "cohort", "semestersDone", "maxCredits", "intake"].some((k) => String(p[k]) !== String(cur[k]))) applyProfile(p);
    }
    W = null;
    const el = $("wiz"); if (el) el.remove();
    document.body.classList.remove("wiz-open");
    markSeen();
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("wiz")) closeWizard(); });

  const STEPS = ["Track", "Where you are", "Courses", "Ready"];
  function drawWizard() {
    const c = S.ctx(), p = W.p, tracks = Object.entries(c.data.tracks);
    const dots = STEPS.map((s, i) => `<li class="${i < W.step ? "done" : i === W.step ? "now" : ""}"><span>${i < W.step ? "✓" : i + 1}</span>${esc(s)}</li>`).join("");
    let body = "", next = "Continue →", canNext = true;

    if (W.step === 0) {
      body = `<h2 class="wiz-title">What do you study?</h2>
        <p class="wiz-sub">Pick your main track. You can change it any time.</p>
        <div class="track-cards">${tracks.map(([name, t]) => {
          const L = look(t.short);
          return `<button type="button" class="track-card ${p.track === name ? "on" : ""}" data-track="${esc(name)}" style="--h:${L.hue}">
            <span class="tc-icon">${L.icon}</span><span class="tc-name">${esc(name)}</span><span class="tc-blurb">${esc(L.blurb)}</span><span class="tc-tick">✓</span></button>`;
        }).join("")}</div>
        <details class="wiz-more" ${W.moreOpen || p.track2 || (p.track2Mode && p.track2Mode !== "none") ? "open" : ""}><summary>Doing a 2nd major or a minor?</summary>
          <div class="chip-row">${["none", "major", "minor"].map((m) => `<button type="button" class="chip-btn ${(p.track2Mode || "none") === m ? "on" : ""}" data-mode="${m}">${m === "none" ? "No" : m === "major" ? "2nd major" : "Minor"}</button>`).join("")}</div>
          ${p.track2Mode && p.track2Mode !== "none" ? `<div class="chip-row wrap">${tracks.filter(([n]) => n !== p.track).map(([n, t]) => `<button type="button" class="chip-btn ${p.track2 === n ? "on" : ""}" data-track2="${esc(n)}">${look(t.short).icon} ${esc(t.short)}</button>`).join("")}</div>` : ""}
        </details>`;
      canNext = !!p.track && (p.track2Mode === "none" || !p.track2Mode || !!p.track2);
    } else if (W.step === 1) {
      const prof = { ...p, intake: p.intake === "fall" ? "fall" : "spring" };
      const semLabel = (n) => {
        if (n === 0) return "Just starting";
        try { if (P.semesterTerm) return "through " + P.semesterTerm(prof, n).label; } catch (e) { /* older engine */ }
        return `${Math.ceil(n / 2)}${["st", "nd", "rd", "th"][Math.min(3, Math.ceil(n / 2) - 1)]} year`;
      };
      body = `<h2 class="wiz-title">Where are you now?</h2>
        <p class="wiz-sub">This sets your graduation rules and which courses fit your year.</p>
        <div class="wiz-block"><div class="wiz-label">I am a…</div>
          <div class="seg-cards">
            <button type="button" class="seg-card ${prof.intake === "spring" ? "on" : ""}" data-wintake="spring"><span>🇰🇷</span><b>Korean student</b><small>My 1st semester was in spring</small></button>
            <button type="button" class="seg-card ${prof.intake === "fall" ? "on" : ""}" data-wintake="fall"><span>🌏</span><b>International student</b><small>My 1st semester was in fall</small></button>
          </div></div>
        <div class="wiz-block"><div class="wiz-label">I entered DGIST in</div>
          <div class="chip-row">${[2023, 2024, 2025, 2026].map((y) => `<button type="button" class="chip-btn big ${+p.cohort === y ? "on" : ""}" data-cohort="${y}">${prof.intake === "fall" ? "Fall " : "Spring "}${y}</button>`).join("")}</div></div>
        <div class="wiz-block"><div class="wiz-label">Semesters I've finished</div>
          <div class="sem-grid">${[0, 1, 2, 3, 4, 5, 6, 7].map((n) => `<button type="button" class="sem-btn ${+p.semestersDone === n ? "on" : ""}" data-sem="${n}"><b>${n}</b><small>${semLabel(n)}</small></button>`).join("")}</div></div>
        <div class="wiz-block"><div class="wiz-label">Credits I want per semester <b class="wiz-val" id="wizCrVal">${p.maxCredits}</b></div>
          <input type="range" id="wizCr" min="12" max="21" step="1" value="${p.maxCredits}" class="range">
          <div class="range-ticks"><span>12 · light</span><span>18 · normal</span><span>21 · heavy</span></div></div>`;
    } else if (W.step === 2) {
      if (+p.semestersDone === 0 && W.coursesMode === "standard") W.coursesMode = "keep";
      const std = standardPlan(c, p, +p.semestersDone);
      const opt = (k, icon, title, text, extra) => `<button type="button" class="opt-card ${W.coursesMode === k ? "on" : ""}" data-cmode="${k}">
          <span class="opt-icon">${icon}</span><span><b>${title}</b><small>${text}</small></span></button>${W.coursesMode === k && extra ? extra : ""}`;
      body = `<h2 class="wiz-title">Which courses have you passed?</h2>
        <p class="wiz-sub">Choose the easiest way. You can fix individual courses later in <b>My courses</b>.</p>
        <div class="opt-list">
          <button type="button" class="opt-card opt-portal" data-portal-import><span class="opt-icon">🔐</span><span><b>Import from the DGIST portal</b><small>Log in once: courses, semester and intake are filled in for you. Password is encrypted, never stored.</small></span><span class="opt-go">→</span></button>
          ${+p.semestersDone > 0 ? opt("standard", "✨", "Use the standard plan", `Ticks the ${std.length} required courses the Track Guide puts in your first ${p.semestersDone} semester${+p.semestersDone === 1 ? "" : "s"}.`,
            `<div class="opt-extra chips">${std.map((x) => `<span class="chip">${esc(x)}</span>`).join("") || `<span class="muted">Nothing to add yet.</span>`}</div>`) : ""}
          ${opt("paste", "📋", "Paste from the portal", "Copy your course list and paste it. Course codes are found automatically.",
            `<div class="opt-extra"><textarea id="wizPaste" rows="5" placeholder="BS101 Calculus A+ 3, BE101a …">${esc(W.paste)}</textarea><div id="wizPasteInfo" class="small muted"></div></div>`)}
          ${opt("keep", "✋", +p.semestersDone > 0 ? "Keep what I already entered" : "I'm just starting, nothing yet", `${c.done.size} course${c.done.size === 1 ? "" : "s"} entered right now.`)}
        </div>`;
    } else {
      const ev = P.evaluate(c.data, c.cat, c.profile, c.done, {});
      const left = Math.max(0, 130 - ev.totals.total);
      const t = c.data.tracks[c.profile.track] || {};
      body = `<div class="wiz-done">
        <div class="wiz-burst">${look(t.short).icon}</div>
        <h2 class="wiz-title">You're all set!</h2>
        <p class="wiz-sub">${esc(c.profile.track)} · ${c.done.size} courses passed · <b>${left}</b> credits to go.</p>
        <div class="wiz-next">
          <button type="button" class="next-card" data-finish="plan"><span>🗓️</span><b>Plan next semester</b><small>Courses that fit, with times and rooms</small></button>
          <button type="button" class="next-card" data-finish="roadmap"><span>🗺️</span><b>See road to graduation</b><small>Semester by semester</small></button>
          <button type="button" class="next-card" data-finish="overview"><span>📊</span><b>Check my progress</b><small>What's still missing</small></button>
        </div></div>`;
      next = "";
    }

    const root = $("wiz");
    let card = root.querySelector(".wiz-card");
    if (!card) {
      root.innerHTML = `<div class="wiz-backdrop" data-close></div>
        <div class="wiz-card"><button type="button" class="wiz-x" data-close aria-label="Close">✕</button><div class="wiz-inner"></div></div>`;
      card = root.querySelector(".wiz-card");
      root.addEventListener("toggle", (e) => { if (e.target.classList && e.target.classList.contains("wiz-more")) W.moreOpen = e.target.open; }, true);
    }
    const stepChanged = W.drawnStep !== W.step;
    const scroll = card.scrollTop;
    card.querySelector(".wiz-inner").innerHTML = `
        <ol class="wiz-steps">${dots}</ol>
        <div class="wiz-body${stepChanged ? "" : " still"}">${body}</div>
        ${next ? `<div class="wiz-foot">
          ${W.step > 0 ? `<button type="button" class="btn btn-ghost btn-lg" data-back>← Back</button>` : `<button type="button" class="link-btn" data-close>Skip for now</button>`}
          <button type="button" class="btn btn-lg" data-next ${canNext ? "" : "disabled"}>${next}</button></div>` : ""}`;
    card.scrollTop = stepChanged ? 0 : scroll;
    W.drawnStep = W.step;
    if (W.step === 2 && W.coursesMode === "paste") updatePasteInfo();
  }
  function updatePasteInfo() {
    const info = $("wizPasteInfo"); if (!info) return;
    const n = new Set((W.paste.match(/[A-Za-z]{2,5}\s?\d{3}[A-Za-z]?/g) || []).map((x) => x.replace(/\s/, "").toUpperCase())).size;
    info.textContent = n ? `${n} course code${n === 1 ? "" : "s"} found` : "";
  }
  function onWizInput(e) {
    if (e.target.id === "wizCr") { W.p.maxCredits = +e.target.value; $("wizCrVal").textContent = e.target.value; }
    if (e.target.id === "wizPaste") { W.paste = e.target.value; updatePasteInfo(); }
  }
  function onWizClick(e) {
    if (e.target.closest("[data-portal-import]")) { closeWizard(); return; } // portal-import.js opens its own dialog
    const b = e.target.closest("[data-close],[data-next],[data-back],[data-track],[data-track2],[data-mode],[data-cohort],[data-sem],[data-cmode],[data-finish],[data-wintake]");
    if (!b) return;
    const p = W.p, d = b.dataset;
    if ("close" in d) return closeWizard();
    if (d.track) { p.track = d.track; if (p.track2 === p.track) p.track2 = ""; }
    if (d.mode) { p.track2Mode = d.mode; if (d.mode === "none") p.track2 = ""; W.moreOpen = true; }
    if (d.track2) { p.track2 = d.track2; W.moreOpen = true; }
    if (d.cohort) p.cohort = +d.cohort;
    if (d.wintake) p.intake = d.wintake;
    if ("sem" in d) p.semestersDone = +d.sem;
    if (d.cmode) W.coursesMode = d.cmode;
    if ("back" in d) W.step = Math.max(0, W.step - 1);
    if ("next" in d) {
      if (W.step === 1 || W.step === 0) applyProfile({ ...p, track2Mode: p.track2 ? p.track2Mode : "none" });
      if (W.step === 2) {
        const c = S.ctx();
        if (W.coursesMode === "standard") setDone([...new Set([...c.done, ...standardPlan(c, p, +p.semestersDone)])]);
        if (W.coursesMode === "paste" && W.paste.trim()) setField("doneInput", W.paste, "input");
        W.step = 3;
        // app.js debounces the paste box (250 ms) — wait for its render before showing the summary
        setTimeout(() => { if (W && $("wiz")) drawWizard(); }, 450);
        return;
      }
      W.step++;
    }
    if (d.finish) { closeWizard(); S.show(d.finish); toast("Your plan is ready 🎉"); return; }
    drawWizard();
  }

  /* ---------- toasts ---------- */
  function toast(text, kind) {
    let host = $("toasts");
    if (!host) { host = document.createElement("div"); host.id = "toasts"; host.className = "toasts"; host.setAttribute("aria-live", "polite"); document.body.appendChild(host); }
    const t = document.createElement("div");
    t.className = "toast " + (kind || "");
    t.textContent = text;
    host.appendChild(t);
    setTimeout(() => t.classList.add("out"), 2600);
    setTimeout(() => t.remove(), 3000);
  }
  window.PlannerToast = toast;
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button[data-add],button[data-remove]");
    if (!b) return;
    if (b.dataset.add) toast(`➕ ${b.dataset.add} added to your plan`);
    if (b.dataset.remove) toast(`➖ ${b.dataset.remove} removed`, "muted");
  }, true);
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t && t.dataset && t.dataset.tick) toast(t.checked ? `✓ ${t.dataset.tick} marked as passed` : `${t.dataset.tick} unmarked`, t.checked ? "" : "muted");
  }, true);

  /* ---------- decorate static UI ---------- */
  const TAB_ICONS = { overview: "🏠", courses: "📚", plan: "🗓️", roadmap: "🗺️", map: "🧭", assistant: "💬", rooms: "🏫", data: "📂", settings: "⚙️" };
  function decorate() {
    document.querySelectorAll("[data-tab-btn]").forEach((b) => {
      const ic = TAB_ICONS[b.dataset.tabBtn];
      if (ic && !b.querySelector(".tab-ic")) b.insertAdjacentHTML("afterbegin", `<span class="tab-ic" aria-hidden="true">${ic}</span>`);
    });
    const top = $("navTools") || document.querySelector(".top-inner");
    if (top && !$("guideBtn")) {
      const b = document.createElement("button");
      b.id = "guideBtn"; b.type = "button"; b.className = "guide-btn"; b.innerHTML = `<span>✨</span> Setup guide`;
      b.addEventListener("click", openWizard);
      top.appendChild(b);
    }
    // quick "fill standard plan" helper in My courses
    const done = $("doneInput");
    if (done && !$("stdFill")) {
      const row = document.createElement("div");
      row.className = "helper-row";
      row.innerHTML = `<button type="button" id="stdFill" class="btn btn-soft">✨ Fill standard plan up to my semester</button>
        <button type="button" id="clearDone" class="link-btn">Clear all</button>`;
      done.insertAdjacentElement("afterend", row);
      $("stdFill").addEventListener("click", () => {
        const c = S.ctx(); const add = standardPlan(c, c.profile, c.profile.semestersDone).filter((x) => !c.done.has(x));
        setDone([...c.done, ...add]);
        toast(add.length ? `✨ Added ${add.length} course${add.length === 1 ? "" : "s"} from the standard plan` : "Nothing new to add for your semester", add.length ? "" : "muted");
      });
      $("clearDone").addEventListener("click", (e) => {
        const btn = e.currentTarget;
        if (btn.dataset.armed) { setDone([]); toast("Cleared", "muted"); btn.textContent = "Clear all"; delete btn.dataset.armed; return; }
        btn.dataset.armed = "1"; btn.textContent = "Click again to clear";
        setTimeout(() => { btn.textContent = "Clear all"; delete btn.dataset.armed; }, 2500);
      });
    }
    // legend for availability pills under the plan table
    const tw = document.querySelector('[data-panel="plan"] .table-wrap');
    if (tw && !$("stLegend")) {
      tw.insertAdjacentHTML("afterend", `<div id="stLegend" class="st-legend">
        <span><span class="st st-confirmed">confirmed</span> in the loaded timetable</span>
        <span><span class="st st-likely">likely</span> ran every past ${"same-season"} term</span>
        <span><span class="st st-possible">possible</span> ran sometimes / guide puts it here</span>
        <span><span class="st st-unlikely">unlikely</span> probably not this term</span></div>`);
    }
  }
  decorate();

  /* first visit → wizard (after app.js has filled its selects) */
  let opened = false;
  document.addEventListener("planner:render", () => {
    decorate();
    if (!opened && !seen() && !/[?&](done|sem|cohort)=/.test(location.search)) { opened = true; setTimeout(openWizard, 250); }
  });
  window.PlannerWizard = { open: openWizard };
})();
