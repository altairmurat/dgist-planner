/* DGIST Course Planner — "Data" tab + shared core for the extra tabs (agent-b).
   Load BEFORE app.js. Does not touch app.js internals:
   - reads the profile / completed courses from the localStorage key app.js saves on every render;
   - wraps fetch("../data/data.json") so uploaded tables (kept in localStorage) reach app.js too;
   - builds the tab bar (Plan / Roadmap / Rooms / Data) around the existing .main cards. */
(function () {
  "use strict";
  const P = window.Planner;
  const STORE = "dgistPlanner.v1";          // written by app.js
  const UPLOADS = "dgistPlanner.uploads.v1"; // uploaded tables (rows already parsed)
  const TABKEY = "dgistPlanner.tab";
  const SHEETJS = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };

  /* ---------- uploaded tables merged into data.json ---------- */
  const uploads = () => lsGet(UPLOADS, []);
  function merge(base) {
    const ups = uploads();
    if (!ups.length) return base;
    const ids = new Set(ups.map((u) => u.id));
    const semesters = base.semesters.filter((s) => !ids.has(semIdOf(s))).concat(ups.map((u) => ({ ...u, uploaded: true })));
    return { ...base, semesters };
  }
  const semIdOf = (s) => s.id || P.semId(parseInt(s.label, 10), s.season);

  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input && input.url;
    if (url && /data\/data\.json(\?|$)/.test(url) && uploads().length) {
      return realFetch(input, init).then((r) => r.ok ? r.json().then((d) => new Response(JSON.stringify(merge(d)), { status: 200, headers: { "Content-Type": "application/json" } })) : r);
    }
    return realFetch(input, init);
  };

  /* ---------- shared state ---------- */
  let baseData = null, data = null, cat = null, codeIndex = {};
  const listeners = [];
  function rebuild() {
    data = merge(baseData);
    cat = P.buildCatalog(data, data.semesters);
    codeIndex = {};
    const add = (c) => { if (!codeIndex[c.toLowerCase()]) codeIndex[c.toLowerCase()] = c; };
    Object.keys(cat.courses).forEach(add);
    data.equiv.flat().forEach(add);
    data.semesters.forEach((s) => s.rows.forEach((r) => add(r.code)));
  }
  const ready = realFetch("../data/data.json").then((r) => { if (!r.ok) throw new Error(`data.json: HTTP ${r.status}`); return r.json(); })
    .then((d) => { baseData = d; rebuild(); return { data, cat }; });

  /* same parsing rules as app.js so both screens agree */
  let live = null; // latest {profile, done, termId} from app.js "planner:render"
  function ctx() {
    const st = lsGet(STORE, {}) || {};
    if (live) {
      const last = cat.semesters[cat.semesters.length - 1];
      const terms = [...cat.semesters, ...P.nextTerms(last.year, last.season, 6, true)];
      const term = terms.find((t) => t.id === live.termId) || terms[cat.semesters.length];
      return { data, cat, profile: live.profile, done: live.done, extra: live.extra || {}, term, terms };
    }
    const profile = { cohort: 2025, semestersDone: 2, track: "Computer Science and Engineering", track2: "", track2Mode: "none", maxCredits: 18, ...(st.profile || {}) };
    const done = new Set();
    for (const m of String(st.doneText || "").matchAll(/[A-Za-z]{2,5}\s?\d{3}[A-Za-z]?/g)) {
      const code = codeIndex[m[0].replace(/\s/, "").toLowerCase()];
      if (code) done.add(code);
    }
    const last = cat.semesters[cat.semesters.length - 1];
    const terms = [...cat.semesters, ...P.nextTerms(last.year, last.season, 6, true)];
    const term = terms.find((t) => t.id === st.target) || terms[cat.semesters.length];
    return { data, cat, profile, done, extra: {}, term, terms };
  }
  const notify = () => { if (!cat) return; const c = ctx(); listeners.forEach((fn) => { try { fn(c); } catch (e) { console.error(e); } }); };

  // app.js fires this at the end of every render (profile, completed courses, target term)
  let tmr;
  document.addEventListener("planner:render", (e) => {
    const d = e.detail || {};
    try { renderHero(d); } catch (err) { console.error(err); }
    try { renderMe(d); } catch (err) { console.error(err); }
    live = { profile: d.profile, done: new Set(d.done || []), extra: d.extra, termId: d.term && d.term.id };
    clearTimeout(tmr); tmr = setTimeout(notify, 30); // coalesce bursts; app.js render stays snappy
  });
  const soon = () => { clearTimeout(tmr); tmr = setTimeout(notify, 400); };
  window.addEventListener("storage", (e) => { if (e.key === STORE || e.key === UPLOADS) { if (e.key === UPLOADS && baseData) rebuild(); soon(); } });

  /* ---------- overview hero: donut + key numbers ---------- */
  function ring(have, need, size) {
    const r = 42, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, need ? have / need : 0));
    return `<svg class="ring" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">
      <circle cx="50" cy="50" r="${r}" class="ring-bg"/>
      <circle cx="50" cy="50" r="${r}" class="ring-fg ${f >= 1 ? "ring-done" : ""}" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 50 50)"/>
    </svg>`;
  }
  function renderHero(d) {
    const host = document.getElementById("hero");
    const ev = d.evaluation;
    if (!host || !ev) return;
    const by = (label) => ev.credits.find((x) => x.label === label) || null;
    const total = by("Graduation total") || { have: ev.totals.total, need: 130 };
    const basic = by("Basic total"), adv = by("Advanced total");
    const track = ev.credits.find((x) => x.group === "Track");
    const met = ev.needs.filter((n) => n.met).length;
    const left = Math.max(0, total.need - total.have);
    const perTerm = (d.profile && d.profile.maxCredits) || 18;
    const termsLeft = Math.ceil(left / perTerm);
    const plan = d.plan;
    const tr = d.data.tracks[d.profile.track] || {};
    const L = (window.PlannerLook || (() => ({ icon: "🎓", hue: 230 })))(tr.short);
    const nDone = d.done ? (d.done.size != null ? d.done.size : d.done.length) : 0;
    const tile = (x, label, cls) => x ? `<div class="tile ${cls || ""}">
        <div class="tile-top"><span class="tile-label">${esc(label)}</span><span class="tile-pct">${Math.min(100, Math.round(x.have / x.need * 100))}%</span></div>
        <div class="tile-num">${x.have}<span>/ ${x.need}</span></div>
        <div class="bar-track"><div class="bar-fill ${x.have >= x.need ? "done" : ""}" style="width:${Math.min(100, x.have / x.need * 100)}%"></div></div>
      </div>` : "";
    host.innerHTML = `
      <section class="hero-main card" style="--h:${L.hue}">
        <span class="hero-emoji" aria-hidden="true">${L.icon}</span>
        <div class="hero-ring">${ring(total.have, total.need, 168)}
          <div class="hero-ring-text"><b>${total.have}</b><span>of ${total.need} credits</span></div></div>
        <div class="hero-copy">
          <p class="eyebrow">${esc(d.profile ? (d.data.tracks[d.profile.track] || {}).short || d.profile.track : "")} · enrolled ${d.profile ? d.profile.cohort : ""} · ${d.profile ? d.profile.semestersDone : 0} semesters done</p>
          <h1 class="hero-title">${ev.graduated ? "You're ready to graduate 🎓" : nDone === 0 ? "Let's build your plan 👋" : `<span class="grad-text">${left}</span> credits to go`}</h1>
          <p class="lead">${ev.graduated ? "All credit and course requirements are met." : nDone === 0 ? "Start by telling us which courses you've already passed. It takes a minute." : `About ${termsLeft} more term${termsLeft === 1 ? "" : "s"} at ${perTerm} credits per term. ${met} of ${ev.needs.length} required courses done.`}</p>
          <div class="hero-actions">
            ${nDone === 0 ? `<button type="button" class="btn btn-lg" onclick="window.PlannerWizard && window.PlannerWizard.open()">✨ Start setup</button><a href="#courses" class="btn btn-ghost btn-lg" data-goto="courses">📚 Add courses</a>` : ""}
            ${plan && nDone ? `<a href="#plan" class="btn btn-lg" data-goto="plan">🗓️ ${esc(d.term.label)} plan · ${plan.picks.length} courses</a>` : ""}
            ${nDone ? `<a href="#roadmap" class="btn btn-ghost btn-lg" data-goto="roadmap">🗺️ Full roadmap</a>` : ""}
          </div>
        </div>
      </section>
      <div class="tiles">
        ${tile(basic, "Basic")}
        ${tile(adv, "Advanced")}
        ${tile(track, "Track")}
        <div class="tile"><div class="tile-top"><span class="tile-label">Required courses</span><span class="tile-pct">${Math.round(met / Math.max(1, ev.needs.length) * 100)}%</span></div>
          <div class="tile-num">${met}<span>/ ${ev.needs.length}</span></div>
          <div class="bar-track"><div class="bar-fill ${met >= ev.needs.length ? "done" : ""}" style="width:${met / Math.max(1, ev.needs.length) * 100}%"></div></div></div>
      </div>
      <div class="steps">
        <a class="step done" href="#overview" onclick="window.PlannerWizard && window.PlannerWizard.open(); return false;"><span class="step-n">✓</span><span><b>${L.icon} ${esc(tr.short || "Track")}</b><small>Track chosen · change</small></span></a>
        <a class="step ${nDone ? "done" : "todo"}" href="#courses" data-goto="courses"><span class="step-n">${nDone ? "✓" : "2"}</span><span><b>${nDone ? `${nDone} courses passed` : "Add your courses"}</b><small>${nDone ? "Edit the list" : "Tick or paste them"}</small></span></a>
        <a class="step ${nDone ? "todo" : ""}" href="#plan" data-goto="plan"><span class="step-n">3</span><span><b>Plan ${esc(d.term ? d.term.label : "next term")}</b><small>${plan ? `${plan.picks.length} courses · ${plan.credits} cr suggested` : "Recommended courses"}</small></span></a>
        <a class="step" href="#roadmap" data-goto="roadmap"><span class="step-n">4</span><span><b>Road to graduation</b><small>Every semester until you're done</small></span></a>
      </div>`;
  }

  /* ---------- profile summary strip + nav card ---------- */
  function renderMe(d) {
    const p = d.profile, tr = d.data.tracks[p.track] || {};
    const L = (window.PlannerLook || (() => ({ icon: "🎓", hue: 230 })))(tr.short);
    const fall = p.intake === "fall";
    const nDone = d.done ? d.done.size : 0;
    const t2 = p.track2 && p.track2Mode !== "none" ? (d.data.tracks[p.track2] || {}).short : "";
    const nowTerm = P.semesterTerm && p.semestersDone > 0 ? P.semesterTerm(p, p.semestersDone) : null;
    const sum = document.getElementById("profileSummary");
    if (sum) sum.innerHTML = `
      <button type="button" class="ps-chip ps-track" data-goto="settings" style="--h:${L.hue}"><span>${L.icon}</span>${esc(tr.short || p.track)}${t2 ? ` <small>+ ${esc(t2)} ${p.track2Mode === "minor" ? "minor" : "2nd major"}</small>` : ""}</button>
      <button type="button" class="ps-chip" data-goto="settings"><span>${fall ? "🌏" : "🇰🇷"}</span>${fall ? "International · fall intake" : "Korean · spring intake"}</button>
      <button type="button" class="ps-chip" data-goto="settings"><span>🎓</span>Class of ${p.cohort}${fall ? " (fall)" : ""}</button>
      <button type="button" class="ps-chip" data-goto="settings"><span>📍</span>${p.semestersDone} semester${p.semestersDone === 1 ? "" : "s"} done${nowTerm ? ` <small>through ${esc(nowTerm.label)}</small>` : ""}</button>
      <button type="button" class="ps-chip" data-goto="courses"><span>📚</span>${nDone} course${nDone === 1 ? "" : "s"} passed</button>
      <button type="button" class="ps-chip ps-next" data-goto="plan"><span>🗓️</span>Planning ${esc(d.term ? d.term.label : "")} <b>→</b></button>`;
    const me = document.getElementById("navMe");
    if (me) me.innerHTML = `<span class="me-av" style="--h:${L.hue}">${L.icon}</span><span class="me-text"><b>${esc(tr.short || "Student")} · ${fall ? "Intl" : "Korean"}</b><small>${p.cohort} · sem ${p.semestersDone + 1} next · ${d.evaluation ? d.evaluation.totals.total : 0}/130 cr</small></span><span class="me-gear">⚙️</span>`;
  }

  /* ---------- helpers shared with roadmap.js / timetable.js ---------- */
  function statusBadge(pred) {
    const pct = pred.prob != null ? ` ${Math.round(pred.prob * 100)}%` : "";
    const tip = [pred.history, pred.basis ? `basis: ${pred.basis}` : ""].filter(Boolean).join(" · ");
    return `<span class="st st-${esc(pred.status)}" title="${esc(tip)}">${esc(pred.status)}${pct}</span>`;
  }
  function termOptions(c, selectedId) {
    return c.terms.map((t) => `<option value="${esc(t.id)}" ${t.id === selectedId ? "selected" : ""}>${esc(t.label)}${c.cat.semesters.some((s) => s.id === t.id) ? " (table loaded)" : ""}</option>`).join("");
  }

  /* ---------- tabs ---------- */
  const panels = {};
  let active = "overview";
  const ORDER = ["overview", "courses", "plan", "roadmap", "map", "rooms", "data", "settings"];
  const BOTTOM = new Set(["data", "settings"]); // shown under "More" at the bottom of the left nav
  const DEFAULT_TAB = "overview";
  function setupTabs() {
    const main = document.querySelector(".main");
    if (!main || document.querySelector(".tabs")) return;
    // left nav (index.html has #navTabs / #navBottomTabs); fall back to a bar above the content
    let bar = document.getElementById("navTabs");
    if (!bar) { bar = document.createElement("nav"); main.prepend(bar); }
    bar.classList.add("tabs"); bar.setAttribute("role", "tablist");
    const low = document.getElementById("navBottomTabs");
    if (low) { low.classList.add("tabs", "tabs-low"); low.setAttribute("role", "tablist"); }
    // panels already in index.html (overview / courses / plan)
    main.querySelectorAll(":scope > [data-panel]").forEach((el) => {
      const name = el.getAttribute("data-panel");
      panels[name] = { el, title: el.getAttribute("data-title") || name, render: null };
      addTab(name, panels[name].title);
    });
    // brand / "go to" links switch tabs
    document.addEventListener("click", (e) => {
      const a = e.target.closest && e.target.closest("[data-goto]");
      if (a) { e.preventDefault(); show(a.getAttribute("data-goto")); window.scrollTo({ top: 0, behavior: "smooth" }); }
    });
  }
  function addTab(name, title, render) {
    const main = document.querySelector(".main");
    const bar = (BOTTOM.has(name) && document.getElementById("navBottomTabs")) || document.querySelector(".tabs");
    if (!panels[name]) {
      const el = document.createElement("div");
      el.className = "tab-panel"; el.setAttribute("data-panel", name); el.hidden = true;
      main.appendChild(el);
      panels[name] = { el, title, render };
    } else panels[name].render = render || panels[name].render;
    const b = document.createElement("button");
    b.type = "button"; b.className = "tab"; b.textContent = title; b.setAttribute("data-tab-btn", name); b.setAttribute("role", "tab");
    b.addEventListener("click", () => show(name));
    const rank = (n) => { const i = ORDER.indexOf(n); return i < 0 ? 50 : i; };
    const after = [...bar.children].find((x) => rank(x.getAttribute("data-tab-btn")) > rank(name));
    bar.insertBefore(b, after || null);
    return panels[name].el;
  }
  let dirty = {};
  function show(name) {
    if (!panels[name]) name = DEFAULT_TAB;
    active = name;
    Object.entries(panels).forEach(([n, p]) => { p.el.hidden = n !== name; });
    document.querySelectorAll("[data-tab-btn]").forEach((b) => b.setAttribute("aria-selected", String(b.getAttribute("data-tab-btn") === name)));
    const pt = document.getElementById("pageTitle"), ps = document.getElementById("pageSub");
    if (pt) pt.textContent = panels[name].title;
    if (ps) ps.textContent = panels[name].el.getAttribute("data-sub") || "";
    document.body.setAttribute("data-tab", name);
    window.scrollTo(0, 0);
    lsSet(TABKEY, name);
    if (panels[name].render && cat && dirty[name] !== false) { dirty[name] = false; panels[name].render(ctx()); }
  }
  // re-render only the visible tab; others re-render when opened
  listeners.push((c) => {
    Object.keys(panels).forEach((n) => { dirty[n] = true; });
    const p = panels[active];
    if (p && p.render) { dirty[active] = false; p.render(c); }
  });

  /* public API for roadmap.js / timetable.js */
  window.PlannerShared = {
    ready, ctx, esc, statusBadge, termOptions,
    tab(name, title, render) { const el = addTab(name, title, render); return el; },
    refresh: notify,
    show,
  };

  setupTabs();

  /* ---------- Data tab ---------- */
  const el = addTab("data", "Data", renderData);
  function renderData(c) {
    const ups = new Set(uploads().map((u) => u.id));
    const rows = c.cat.semesters.map((s) => {
      const n = s.rows.length, open = s.rows.filter((r) => r.dept !== "Department of Semiconductor Engineering").length;
      const codes = new Set(s.rows.map((r) => r.code)).size;
      return `<tr><td><strong>${esc(s.label)}</strong></td><td class="num">${n}</td><td class="num">${open}</td><td class="num">${codes}</td>
        <td>${ups.has(s.id) ? `<span class="badge">uploaded in browser</span> <button class="small-btn" data-drop="${esc(s.id)}">remove</button>` : `<span class="muted small">data.json</span>`}</td></tr>`;
    }).join("");
    const last = c.cat.semesters[c.cat.semesters.length - 1];
    const nxt = P.nextTerms(last.year, last.season, 1, false)[0];
    el.innerHTML = `<section class="card">
      <h2>Loaded Offered Courses tables</h2>
      <p class="small muted">The latest table is the source of truth for codes, titles, credits and prerequisites. Older tables are only used to predict whether, when and where a course runs.</p>
      <div class="table-wrap"><table class="picks"><thead><tr><th>Term</th><th>Rows</th><th>Open to undergrads</th><th>Courses</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="stats">
        <div class="stat"><b>${c.cat.semesters.length}</b><span>tables loaded</span></div>
        <div class="stat"><b>${Object.keys(c.cat.courses).length}</b><span>courses in catalog</span></div>
        <div class="stat"><b>${c.data.curriculumOnly.length}</b><span>curriculum-only</span></div>
        <div class="stat"><b>${Object.keys(c.data.tracks).length}</b><span>tracks</span></div>
      </div>
    </section>
    <section class="card">
      <h2>Add a table (.xls / .xlsx)</h2>
      <p class="small muted">Export <em>Offered Courses</em> from the portal. The file is parsed in your browser and kept in this browser only; replacing an already loaded term overrides it.</p>
      <div class="upload">
        <label>File <input id="upFile" type="file" accept=".xls,.xlsx,.csv"></label>
        <label>Year <input id="upYear" type="number" min="2015" max="2040" value="${nxt.year}"></label>
        <label>Season <select id="upSeason">${["spring", "summer", "fall", "winter"].map((s) => `<option value="${s}" ${s === nxt.season ? "selected" : ""}>${P.SEASON_LABEL[s]}</option>`).join("")}</select></label>
        <button id="upGo" class="btn" type="button">Load table</button>
      </div>
      <div id="upMsg" class="small"></div>
    </section>`;
    el.querySelector("#upFile").addEventListener("change", (e) => {
      const f = e.target.files[0]; if (!f) return;
      const m = f.name.match(/(20\d\d)\D{0,3}(spring|summer|fall|autumn|winter)/i);
      if (m) { el.querySelector("#upYear").value = m[1]; el.querySelector("#upSeason").value = m[2].toLowerCase() === "autumn" ? "fall" : m[2].toLowerCase(); }
    });
    el.querySelector("#upGo").addEventListener("click", upload);
    el.querySelectorAll("[data-drop]").forEach((b) => b.addEventListener("click", () => {
      lsSet(UPLOADS, uploads().filter((u) => u.id !== b.getAttribute("data-drop")));
      location.reload();
    }));
  }

  let sheetjs;
  const loadSheetJS = () => sheetjs || (sheetjs = new Promise((res, rej) => {
    if (window.XLSX) return res(window.XLSX);
    const s = document.createElement("script");
    s.src = SHEETJS; s.onload = () => res(window.XLSX); s.onerror = () => { sheetjs = null; rej(new Error("could not load SheetJS from cdnjs (offline?)")); };
    document.head.appendChild(s);
  }));

  async function upload() {
    const msg = el.querySelector("#upMsg");
    const f = el.querySelector("#upFile").files[0];
    const year = parseInt(el.querySelector("#upYear").value, 10), season = el.querySelector("#upSeason").value;
    msg.className = "small";
    if (!f) { msg.innerHTML = `<span class="bad">Choose a file first.</span>`; return; }
    if (!(year >= 2000 && year <= 2100)) { msg.innerHTML = `<span class="bad">Enter a valid year.</span>`; return; }
    msg.textContent = "Reading…";
    try {
      const XLSX = await loadSheetJS();
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      let rows = null, lastErr;
      for (const name of wb.SheetNames) {   // first sheet that has a "Course Number" header
        try { rows = P.parseSheetRows(XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "" })); break; } catch (e) { lastErr = e; }
      }
      if (!rows) throw lastErr || new Error("empty workbook");
      if (!rows.length) throw new Error("no course rows found");
      const id = P.semId(year, season), label = P.semLabel(year, season);
      const list = uploads().filter((u) => u.id !== id).concat([{ id, label, season, year, rows }]);
      const saved = lsSet(UPLOADS, list);
      if (!saved) {
        // storage full or blocked: still usable for this session in the extra tabs
        baseData = { ...baseData, semesters: baseData.semesters.filter((s) => semIdOf(s) !== id).concat([{ id, label, season, year, rows, uploaded: true }]) };
        rebuild(); notify();
        msg.innerHTML = `Loaded ${rows.length} rows for ${esc(label)} (this tab only: browser storage unavailable, the Next term tab still uses data.json).`;
        return;
      }
      msg.textContent = `Loaded ${rows.length} rows for ${label}. Reloading…`;
      setTimeout(() => location.reload(), 300); // app.js re-fetches data.json, which now includes the table
    } catch (e) {
      msg.innerHTML = `<span class="bad">${esc(e.message || e)}</span>`;
    }
  }

  // #roadmap / #rooms / #data deep-links a tab, otherwise the last one used
  ready.then(() => show(panels[location.hash.slice(1)] ? location.hash.slice(1) : lsGet(TABKEY, DEFAULT_TAB))).catch(() => { /* app.js shows the load error */ });

})();
