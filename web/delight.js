/* DGIST Course Planner — delight layer (agent-b):
   ⌘K / Ctrl+K command palette, course detail drawer (click any course code), theme toggle,
   confetti, count-up numbers. Load after onboarding.js, before app.js. */
(function () {
  "use strict";
  const P = window.Planner, S = window.PlannerShared;
  if (!S) return;
  const esc = S.esc;
  const $ = (id) => document.getElementById(id);
  const CODE_RE = /^[A-Z]{2,5}\d{3}[a-z]?$|^UGRP[12]$/;
  const toast = (t, k) => window.PlannerToast && window.PlannerToast(t, k);

  /* ================= theme toggle ================= */
  const THEME = "dgistPlanner.theme";
  const THEMES = [["system", "🖥️", "System theme"], ["light", "☀️", "Light theme"], ["dark", "🌙", "Dark theme"]];
  let theme = "system";
  try { theme = localStorage.getItem(THEME) || "system"; } catch (e) { /* ignore */ }
  function applyTheme() {
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    const b = $("themeBtn"); if (b) { const t = THEMES.find((x) => x[0] === theme); b.innerHTML = `<span>${t[1]}</span><b>${t[2]}</b>`; b.title = t[2] + " (click to switch)"; }
    document.querySelectorAll("[data-theme-set]").forEach((x) => x.classList.toggle("on", x.dataset.themeSet === theme));
  }
  function setTheme(t) {
    theme = THEMES.some((x) => x[0] === t) ? t : "system";
    try { localStorage.setItem(THEME, theme); } catch (e) { /* ignore */ }
    applyTheme();
  }
  window.PlannerTheme = { set: setTheme, get: () => theme };
  function cycleTheme() {
    theme = THEMES[(THEMES.findIndex((x) => x[0] === theme) + 1) % THEMES.length][0];
    try { localStorage.setItem(THEME, theme); } catch (e) { /* ignore */ }
    applyTheme(); toast(THEMES.find((x) => x[0] === theme)[2], "muted");
  }
  applyTheme();

  /* ================= header buttons ================= */
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || "");
  function headerButtons() {
    const top = document.querySelector(".top-inner");
    const searchSlot = $("navSearch") || top, toolSlot = $("navTools") || top;
    if (!searchSlot || $("searchBtn")) return;
    const s = document.createElement("button");
    s.id = "searchBtn"; s.type = "button"; s.className = "search-btn";
    s.innerHTML = `<span class="sb-ic">🔍</span><span class="sb-text">Search courses</span><kbd>${isMac ? "⌘" : "Ctrl"} K</kbd>`;
    s.addEventListener("click", () => openPalette());
    const t = document.createElement("button");
    t.id = "themeBtn"; t.type = "button"; t.className = "theme-btn";
    t.addEventListener("click", cycleTheme);
    if (searchSlot === top) { const guide = $("guideBtn"); top.insertBefore(s, guide || null); } else searchSlot.appendChild(s);
    toolSlot.appendChild(t);
    applyTheme();
  }
  headerButtons();

  /* ================= helpers ================= */
  const course = (c, code) => c.cat.courses[code] || c.cat.courses[(c.cat.equivOf(code) || []).find((e) => c.cat.courses[e])] || null;
  function toggleDone(code, on) {
    const ta = $("doneInput"); if (!ta) return;
    const c = S.ctx();
    let text = ta.value;
    if (on) text = text.trim() ? text.replace(/[\s,]*$/, "") + ", " + code : code;
    else {
      const eq = new Set(c.cat.equivOf(code).concat(code).map((x) => x.toLowerCase()));
      text = text.split(/[\s,;]+/).filter(Boolean).filter((t) => !eq.has(t.toLowerCase())).join(", ");
    }
    ta.value = text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    toast(on ? `✓ ${code} marked as passed` : `${code} unmarked`, on ? "" : "muted");
  }
  window.PlannerToggleDone = toggleDone;

  const BUCKET_LABEL = { track: "TRACK", track2: "2nd track", bsci: "Basic science", beng: "Basic engineering", beng_el: "Basic engineering elective",
    hss: "Humanities", eng: "English", conv: "Convergence / non-track", ugrp: "UGRP", urp: "URP", intern: "Internship" };
  /* ================= course drawer ================= */
  let drawerCode = null;
  function openCourse(code) {
    drawerCode = code;
    let el = $("drawer");
    if (!el) {
      el = document.createElement("div");
      el.id = "drawer"; el.className = "drawer"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
      document.body.appendChild(el);
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-dclose]")) return closeCourse();
        const go = e.target.closest("[data-course]"); if (go) { e.preventDefault(); return openCourse(go.dataset.course); }
        const tg = e.target.closest("[data-toggle-done]"); if (tg) { toggleDone(tg.dataset.toggleDone, tg.dataset.on === "1"); setTimeout(() => drawerCode && drawCourse(), 450); }
        const ad = e.target.closest("button[data-add]"); if (ad) setTimeout(() => drawerCode && drawCourse(), 120);
      });
    }
    document.body.classList.add("drawer-open");
    drawCourse();
    requestAnimationFrame(() => el.classList.add("show"));
  }
  function closeCourse() {
    const el = $("drawer"); if (!el) return;
    el.classList.remove("show"); document.body.classList.remove("drawer-open"); drawerCode = null;
    setTimeout(() => { if (!drawerCode) el.innerHTML = ""; }, 260);
  }
  window.PlannerCourse = { open: openCourse, close: closeCourse };

  function drawCourse() {
    const c = S.ctx(), code = drawerCode, x = course(c, code), el = $("drawer");
    if (!el.querySelector(".drawer-panel")) el.innerHTML = `<div class="drawer-back" data-dclose></div><aside class="drawer-panel"></aside>`;
    const panel = el.querySelector(".drawer-panel");
    const keep = panel.dataset.code === code ? panel.scrollTop : 0;
    panel.dataset.code = code;
    if (!x) { panel.innerHTML = `<button class="wiz-x" data-dclose>✕</button><h2>${esc(code)}</h2><p class="muted">Not in the catalog.</p>`; return; }
    const has = P.makeHas(c.cat, c.done);
    const passed = has(x.code);
    const pred = P.predictOffering(c.cat, x.code, c.term);
    const reg = P.regularity(c.cat, x.code);
    const tr = c.data.tracks;
    const shortOf = (n) => (tr[n] && tr[n].short) || n;
    const L = (window.PlannerLook || (() => ({ hue: 230, icon: "📘" })))((x.tracks && x.tracks[0] && shortOf(x.tracks[0].name)) || "");

    // prerequisites: AND of OR-groups
    const prereq = (x.prereq || []).map((g) => `<div class="pq-group ${g.some(has) ? "ok" : "no"}"><span class="pq-mark">${g.some(has) ? "✓" : "✗"}</span>
      ${g.map((p) => { const pc = course(c, p); return `<a href="#" class="pq-code ${has(p) ? "ok" : ""}" data-course="${esc(p)}" title="${esc(pc ? pc.title : "")}">${esc(p)}</a>`; }).join(`<span class="pq-or">or</span>`)}</div>`).join("");
    // what it unlocks
    const unlocks = Object.values(c.cat.courses).filter((o) => !o.pseudo && (o.prereq || []).some((g) => g.some((p) => c.cat.equivOf(p).includes(x.code) || p === x.code)))
      .sort((a, b) => a.code.localeCompare(b.code)).slice(0, 18);
    // forecast strip
    const last = c.cat.semesters[c.cat.semesters.length - 1];
    const ahead = [...c.cat.semesters.slice(-2), ...P.nextTerms(last.year, last.season, 4, true)];
    const strip = ahead.map((t) => { const p = P.predictOffering(c.cat, x.code, t); return `<div class="fc ${t.id === c.term.id ? "now" : ""}"><span class="fc-t">${esc(t.label.replace(" ", " "))}</span><span class="fc-dot st-${esc(p.status)}"></span><span class="fc-s">${esc(p.status)}</span></div>`; }).join("");
    const secs = (pred.sections || []).map((s) => `<div class="sec-row"><b>§${esc(s.sec)}</b><span>${s.slots.map((sl) => `${esc(sl.day)} ${esc(sl.start)}–${esc(sl.end)} <span class="room-tag">${esc(sl.room)}</span>`).join("<br>") || "time TBA"}</span><span class="muted">${esc(s.instructor || "")}</span></div>`).join("");
    const inPlan = !!document.querySelector(`#picks [data-remove="${CSS.escape(x.code)}"]`);

    panel.style.setProperty("--h", L.hue);
    panel.innerHTML = `<div class="dr-wrap">
        <button class="wiz-x" data-dclose aria-label="Close">✕</button>
        <div class="dr-head">
          <div class="dr-code">${esc(x.code)} ${passed ? `<span class="badge ok">✓ passed</span>` : ""}</div>
          <h2 class="dr-title">${esc(x.title || "")}</h2>
          <div class="dr-tags">
            <span class="tag">${x.credits} credits</span>
            ${(() => { const b = P.bucketOf ? P.bucketOf(x, c.profile) : null; const nm = BUCKET_LABEL[b]; return nm ? `<span class="tag tag-counts">Counts toward: ${esc(nm === "TRACK" ? (shortOf(c.profile.track) + " major") : nm)}</span>` : (x.category ? `<span class="tag">${esc(x.category)}</span>` : ""); })()}
            ${x.area ? `<span class="tag">${esc(x.area)}</span>` : ""}
            ${x.guide ? `<span class="tag">Guide: year ${esc(x.guide.replace("-", ", sem "))}</span>` : ""}
            ${(x.tracks || []).map((t) => `<span class="tag tag-track">${t.primary ? "★ " : ""}${esc(shortOf(t.name))}</span>`).join("")}
          </div>
        </div>
        <div class="dr-actions">
          ${passed ? `<button type="button" class="btn btn-ghost" data-toggle-done="${esc(x.code)}" data-on="0">Unmark passed</button>`
                   : `<button type="button" class="btn" data-toggle-done="${esc(x.code)}" data-on="1">✓ I passed this</button>`}
          ${!passed && !inPlan && !x.pseudo ? `<button type="button" class="btn btn-soft" data-add="${esc(x.code)}">➕ Add to ${esc(c.term.label)}</button>` : ""}
          ${inPlan ? `<span class="badge ok">In your ${esc(c.term.label)} plan</span>` : ""}
        </div>

        <section class="dr-sec"><h3>${esc(c.term.label)}</h3>
          <div class="dr-pred">${S.statusBadge(pred)} <span class="muted">${esc(pred.history || "")}</span></div>
          ${secs ? `<div class="sec-list">${secs}</div>` : `<p class="muted small">No time/room data for this term.</p>`}
        </section>
        <section class="dr-sec"><h3>Forecast</h3><div class="fc-strip">${strip}</div></section>
        <section class="dr-sec"><h3>Prerequisites</h3>${prereq || `<p class="muted">None, you can take it any time.</p>`}
          ${x.prereqRaw ? `<p class="small muted raw">${esc(x.prereqRaw)}</p>` : ""}</section>
        ${reg && reg.terms ? `<section class="dr-sec"><h3>Usually</h3><div class="dr-usual">
          <div><span class="muted small">Room</span><b>${esc(reg.room || "—")}</b><small>${reg.roomTerms}/${reg.terms} terms</small></div>
          <div><span class="muted small">Starts</span><b>${esc(reg.time || "—")}</b><small>${reg.timeTerms}/${reg.terms} terms</small></div></div></section>` : ""}
        ${unlocks.length ? `<section class="dr-sec"><h3>Unlocks</h3><div class="chips">${unlocks.map((u) => `<a href="#" class="chip chip-link" data-course="${esc(u.code)}" title="${esc(u.title)}">${esc(u.code)}</a>`).join("")}</div></section>` : ""}
      </div>`;
    panel.scrollTop = keep;
  }

  // click any course code in the app → drawer
  document.addEventListener("click", (e) => {
    if (e.target.closest("#drawer, #palette, #wiz, button, select, input, textarea, label.check input")) return;
    const dc = e.target.closest("[data-course]");
    if (dc) { e.preventDefault(); return openCourse(dc.dataset.course); }
    const cand = e.target.closest("#picks td:first-child strong, .chip, .mini > strong, .rm-item .rm-top strong, .room-slot strong, #rgBody td:first-child strong, .check .code");
    if (!cand) return;
    const code = cand.textContent.trim().split(/\s/)[0];
    if (CODE_RE.test(code)) { e.preventDefault(); openCourse(code); }
  });
  // .check .code is inside a <label>: stop the label from toggling the checkbox when the code is clicked
  document.addEventListener("click", (e) => { if (e.target.closest(".check .code")) e.preventDefault(); }, true);

  /* ================= command palette ================= */
  let pal = { q: "", sel: 0, items: [] };
  const GO = [["overview", "🏠", "Overview"], ["courses", "📚", "My courses"], ["plan", "🗓️", "Next term plan"], ["roadmap", "🗺️", "Roadmap to graduation"], ["rooms", "🏫", "Rooms forecast"], ["data", "📂", "Data & upload"]];
  function openPalette() {
    let el = $("palette");
    if (!el) {
      el = document.createElement("div");
      el.id = "palette"; el.className = "palette"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
      el.innerHTML = `<div class="pal-back" data-pclose></div><div class="pal-box">
        <div class="pal-in"><span>🔍</span><input id="palQ" type="text" autocomplete="off" spellcheck="false" placeholder="Search a course (CSE201, linear…) or type a command"><kbd>Esc</kbd></div>
        <div id="palList" class="pal-list" role="listbox"></div>
        <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div></div>`;
      document.body.appendChild(el);
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-pclose]")) return closePalette();
        const it = e.target.closest("[data-pi]"); if (it) { pal.sel = +it.dataset.pi; runItem(); }
      });
      el.querySelector("#palQ").addEventListener("input", (e) => { pal.q = e.target.value; pal.sel = 0; drawPalette(); });
      el.querySelector("#palQ").addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); pal.sel = Math.min(pal.items.length - 1, pal.sel + 1); drawPalette(true); }
        if (e.key === "ArrowUp") { e.preventDefault(); pal.sel = Math.max(0, pal.sel - 1); drawPalette(true); }
        if (e.key === "Enter") { e.preventDefault(); runItem(); }
      });
    }
    el.classList.add("show");
    pal.q = ""; pal.sel = 0;
    const q = el.querySelector("#palQ"); q.value = ""; drawPalette();
    setTimeout(() => q.focus(), 20);
  }
  function closePalette() { const el = $("palette"); if (el) el.classList.remove("show"); }
  function drawPalette(keepScroll) {
    const c = S.ctx(), q = pal.q.trim().toLowerCase(), has = P.makeHas(c.cat, c.done);
    const items = [];
    const cmds = [
      ...GO.map(([id, ic, label]) => ({ kind: "go", id, ic, label: `Go to ${label}` })),
      { kind: "cmd", id: "wizard", ic: "✨", label: "Open setup guide" },
      { kind: "cmd", id: "theme", ic: "🌓", label: "Switch theme" },
      { kind: "cmd", id: "std", ic: "📋", label: "Fill standard plan up to my semester" },
    ];
    const courses = Object.values(c.cat.courses).filter((x) => !x.pseudo && !(c.cat.canonicalOf && c.cat.canonicalOf(x.code) !== x.code));
    if (!q) {
      items.push(...cmds.slice(0, 6));
      const plan = [...document.querySelectorAll("#picks [data-remove]")].map((b) => b.dataset.remove);
      plan.slice(0, 6).forEach((code) => { const x = c.cat.courses[code]; if (x) items.push({ kind: "course", x, sub: "in your plan" }); });
    } else {
      const score = (x) => {
        const code = x.code.toLowerCase(), t = (x.title || "").toLowerCase();
        if (code === q) return 100; if (code.startsWith(q)) return 80; if (code.includes(q)) return 60;
        if (t.startsWith(q)) return 50; if (t.split(/\W+/).some((w) => w.startsWith(q))) return 40; if (t.includes(q)) return 30; return 0;
      };
      courses.map((x) => ({ x, s: score(x) })).filter((r) => r.s).sort((a, b) => b.s - a.s || a.x.code.localeCompare(b.x.code)).slice(0, 12)
        .forEach((r) => items.push({ kind: "course", x: r.x }));
      cmds.filter((m) => m.label.toLowerCase().includes(q)).forEach((m) => items.push(m));
    }
    pal.items = items;
    const list = $("palList");
    list.innerHTML = items.length ? items.map((it, i) => {
      if (it.kind === "course") {
        const p = P.predictOffering(c.cat, it.x.code, c.term);
        return `<div class="pal-item ${i === pal.sel ? "sel" : ""}" data-pi="${i}" role="option"><span class="pal-code">${esc(it.x.code)}</span>
          <span class="pal-title">${esc(it.x.title)}<small>${it.x.credits} cr · ${esc(it.x.area || it.x.category || "")}${it.sub ? " · " + esc(it.sub) : ""}</small></span>
          ${has(it.x.code) ? `<span class="badge ok">passed</span>` : S.statusBadge(p)}</div>`;
      }
      return `<div class="pal-item ${i === pal.sel ? "sel" : ""}" data-pi="${i}" role="option"><span class="pal-ic">${it.ic}</span><span class="pal-title">${esc(it.label)}</span><span class="pal-kind">${it.kind === "go" ? "Jump" : "Action"}</span></div>`;
    }).join("") : `<div class="pal-empty">Nothing found for “${esc(pal.q)}”</div>`;
    const sel = list.querySelector(".sel"); if (sel && keepScroll) sel.scrollIntoView({ block: "nearest" });
  }
  function runItem() {
    const it = pal.items[pal.sel]; if (!it) return;
    closePalette();
    if (it.kind === "course") openCourse(it.x.code);
    else if (it.kind === "go") S.show(it.id);
    else if (it.id === "wizard") window.PlannerWizard && window.PlannerWizard.open();
    else if (it.id === "theme") cycleTheme();
    else if (it.id === "std") { const b = $("stdFill"); if (b) b.click(); }
  }
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("palette") && $("palette").classList.contains("show") ? closePalette() : openPalette(); return; }
    if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || "")) { e.preventDefault(); openPalette(); return; }
    if (e.key === "Escape") { if ($("palette") && $("palette").classList.contains("show")) closePalette(); else if (drawerCode) closeCourse(); }
  });

  /* ================= settings page ================= */
  const STORE = "dgistPlanner.v1", HIST = "dgistPlanner.history.v1";
  const KEYS = [STORE, HIST, "dgistPlanner.uploads.v1", "dgistPlanner.onboarded.v1", "dgistPlanner.tab", THEME];
  document.addEventListener("click", (e) => {
    const ts = e.target.closest("[data-theme-set]"); if (ts) { setTheme(ts.dataset.themeSet); toast(THEMES.find((x) => x[0] === theme)[2], "muted"); }
    const ic = e.target.closest("[data-intake]");
    if (ic && $("intake")) { $("intake").value = ic.dataset.intake; $("intake").dispatchEvent(new Event("change", { bubbles: true })); toast(ic.dataset.intake === "fall" ? "🌏 International: fall intake" : "🇰🇷 Korean: spring intake"); }
    if (e.target.closest("#setGuide")) window.PlannerWizard && window.PlannerWizard.open();
    if (e.target.closest("#setExport")) {
      const dump = {}; KEYS.forEach((k) => { try { const v = localStorage.getItem(k); if (v != null) dump[k] = v; } catch (err) { /* ignore */ } });
      const blob = new Blob([JSON.stringify({ app: "dgist-planner", version: 1, saved: new Date().toISOString(), data: dump }, null, 2)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "dgist-planner-backup.json";
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      toast("💾 Backup saved");
    }
    const rs = e.target.closest("#setReset");
    if (rs) {
      if (!rs.dataset.armed) { rs.dataset.armed = "1"; rs.querySelector("b").textContent = "Click again to reset"; setTimeout(() => { delete rs.dataset.armed; rs.querySelector("b").textContent = "Reset everything"; }, 3000); return; }
      KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch (err) { /* ignore */ } });
      location.href = location.pathname;
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target.id !== "setImport" || !e.target.files[0]) return;
    e.target.files[0].text().then((txt) => {
      const j = JSON.parse(txt);
      if (!j || j.app !== "dgist-planner" || !j.data) throw new Error("not a planner backup");
      Object.entries(j.data).forEach(([k, v]) => { if (KEYS.includes(k)) localStorage.setItem(k, v); });
      toast("📥 Backup restored, reloading…"); setTimeout(() => location.reload(), 600);
    }).catch((err) => toast("Could not restore: " + err.message, "muted"));
  });
  // portal-import.js fires this right before it reloads the page: keep the per-semester history
  document.addEventListener("planner:portal-import", (e) => {
    try { const res = e.detail && e.detail.result; const cur = res && res.current && res.current.courses && res.current.courses.length ? [{ year: res.current.year, season: res.current.season, current: true, courses: res.current.courses.map((c) => ({ ...c, grade: "" })) }] : [];
    if (res && res.terms) localStorage.setItem(HIST, JSON.stringify({ at: Date.now(), terms: [...res.terms, ...cur], failed: res.failed || [], inProgress: res.inProgress || [] })); } catch (err) { /* ignore */ }
    try { localStorage.setItem("dgistPlanner.onboarded.v1", "1"); } catch (err) { /* ignore */ }
  });
  function syncSettings(d) {
    const fall = d && d.profile && d.profile.intake === "fall";
    document.querySelectorAll("[data-intake]").forEach((x) => x.classList.toggle("on", (x.dataset.intake === "fall") === !!fall));
    applyTheme();
  }

  /* ================= portal import: send people to the hosted planner when this origin has no backend ================= */
  // portal-import.js needs /api/portal on the same origin. A plain static server (python -m http.server) has none:
  // then the import buttons open the hosted planner and carry the current profile + courses over in the URL.
  let backend = null; // null = unknown, true/false after the probe
  const pub = window.PLANNER_PUBLIC_URL || "";
  const onHosted = () => pub && location.href.startsWith(pub.replace(/\/web\/?$/, ""));
  if (window.PLANNER_API_BASE) backend = true;
  else fetch("/api/portal/key", { cache: "no-store" }).then((r) => { backend = r.ok; markImport(); }).catch(() => { backend = false; markImport(); });
  function hostedLink() {
    const c = S.ctx(), p = c.profile;
    const q = new URLSearchParams({ sem: p.semestersDone, cohort: p.cohort, intake: p.intake || "spring", track: p.track, max: p.maxCredits });
    if (p.track2 && p.track2Mode && p.track2Mode !== "none") { q.set("track2", p.track2); q.set("mode", p.track2Mode); }
    if (c.done.size) q.set("done", [...c.done].join(","));
    return pub + "?" + q.toString() + "#courses";
  }
  function markImport() {
    if (backend !== false || !pub || onHosted()) return;
    document.querySelectorAll("[data-portal-import]").forEach((b) => { b.classList.add("import-ext"); b.title = "Opens the online planner, where portal import works"; });
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-portal-import]");
    if (!b || backend !== false || !pub || onHosted()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    window.open(hostedLink(), "_blank", "noopener");
    toast("🔐 Opening the online planner. Your profile and courses come along.");
  }, true);
  document.addEventListener("planner:render", () => markImport());
  // a live portal session (sessionStorage token from portal-import.js) → the import buttons become "Refresh"
  document.addEventListener("planner:render", () => {
    const PI = window.PortalImport; if (!PI || !PI.canRefresh) return;
    const tag = PI.pending && PI.pending() ? "Enter the DGIST code" : PI.canRefresh() ? "Refresh from portal" : null;
    document.querySelectorAll(".import-hero [data-portal-import], .topbar [data-portal-import]").forEach((b) => {
      if (!b.dataset.label) b.dataset.label = b.textContent;
      b.textContent = tag ? (b.closest(".topbar") ? "🔄 " + tag : tag) : b.dataset.label;
    });
  });

  /* ================= confetti ================= */
  function confetti(n) {
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cv = document.createElement("canvas");
    cv.className = "confetti"; document.body.appendChild(cv);
    const dpr = window.devicePixelRatio || 1, W = innerWidth, H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext("2d"); g.scale(dpr, dpr);
    const colors = ["#3b5bfd", "#7c4dff", "#22c55e", "#f59e0b", "#f43f5e", "#06b6d4", "#facc15"];
    const parts = Array.from({ length: n || 160 }, () => ({
      x: W / 2 + (Math.random() - .5) * W * .3, y: H * .35, vx: (Math.random() - .5) * 14, vy: -Math.random() * 14 - 4,
      r: Math.random() * 6 + 4, c: colors[(Math.random() * colors.length) | 0], a: Math.random() * Math.PI, va: (Math.random() - .5) * .3, shape: Math.random() < .5,
    }));
    const t0 = performance.now();
    (function frame(t) {
      g.clearRect(0, 0, W, H);
      parts.forEach((p) => {
        p.vy += .35; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.a += p.va;
        g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.c;
        if (p.shape) g.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); else { g.beginPath(); g.arc(0, 0, p.r / 2.4, 0, 7); g.fill(); }
        g.restore();
      });
      if (t - t0 < 3200) requestAnimationFrame(frame); else cv.remove();
    })(t0);
  }
  window.PlannerConfetti = confetti;
  // confetti when the wizard finishes or the student becomes graduation-ready
  let wasGrad = null;

  /* ================= count-up numbers ================= */
  const lastNum = new Map();
  function countUp(el, key) {
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && /\d/.test(n.nodeValue));
    if (!node) return;
    const to = parseInt(node.nodeValue, 10); if (isNaN(to)) return;
    const from = lastNum.has(key) ? lastNum.get(key) : 0;
    lastNum.set(key, to);
    if (from === to || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    const t0 = performance.now(), dur = 700;
    (function step(t) {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      node.nodeValue = String(Math.round(from + (to - from) * e));
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  }

  // compact plan cards hide the reasons column: keep it as a hover tooltip on the card
  function cardTips() {
    document.querySelectorAll("#picks tr").forEach((tr) => {
      const why = tr.children[4], sec = tr.children[3];
      const inst = sec && sec.querySelector(".small") ? "Instructor: " + sec.querySelector(".small").textContent : "";
      if (why) tr.title = [why.textContent.trim(), inst].filter(Boolean).join(" · ");
    });
  }
  document.addEventListener("planner:render", (e) => {
    headerButtons();
    cardTips();
    syncSettings(e.detail);

    const ev = e.detail && e.detail.evaluation;
    if (ev) { if (wasGrad === false && ev.graduated) toast("🎓 You have everything you need to graduate"); wasGrad = ev.graduated; }
    if (drawerCode) setTimeout(() => drawerCode && drawCourse(), 60);
  });
})();
