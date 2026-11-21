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
  function ctx() {
    const st = lsGet(STORE, {}) || {};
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

  // app.js saves to localStorage on every render (doneInput is debounced 250 ms) — re-read a bit later
  let tmr;
  const soon = () => { clearTimeout(tmr); tmr = setTimeout(notify, 400); };
  ["change", "input"].forEach((ev) => document.addEventListener(ev, (e) => { if (e.target.closest && e.target.closest(".side")) soon(); }));
  window.addEventListener("storage", (e) => { if (e.key === STORE || e.key === UPLOADS) { if (e.key === UPLOADS && baseData) rebuild(); soon(); } });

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
  let active = "plan";
  function setupTabs() {
    const main = document.querySelector(".main");
    if (!main || document.querySelector(".tabs")) return;
    const plan = document.createElement("div");
    plan.className = "tab-panel"; plan.setAttribute("data-panel", "plan");
    while (main.firstChild) plan.appendChild(main.firstChild);
    const bar = document.createElement("nav");
    bar.className = "tabs"; bar.setAttribute("role", "tablist");
    main.appendChild(bar); main.appendChild(plan);
    panels.plan = { el: plan, title: "Next term", render: null };
    addTab("plan", "Next term");
  }
  function addTab(name, title, render) {
    const main = document.querySelector(".main");
    const bar = main.querySelector(".tabs");
    if (!panels[name]) {
      const el = document.createElement("div");
      el.className = "tab-panel"; el.setAttribute("data-panel", name); el.hidden = true;
      main.appendChild(el);
      panels[name] = { el, title, render };
    } else panels[name].render = render || panels[name].render;
    const b = document.createElement("button");
    b.type = "button"; b.className = "tab"; b.textContent = title; b.setAttribute("data-tab-btn", name); b.setAttribute("role", "tab");
    b.addEventListener("click", () => show(name));
    const ORDER = ["plan", "roadmap", "rooms", "data"], rank = (n) => { const i = ORDER.indexOf(n); return i < 0 ? 50 : i; };
    const after = [...bar.children].find((x) => rank(x.getAttribute("data-tab-btn")) > rank(name));
    bar.insertBefore(b, after || null);
    return panels[name].el;
  }
  let dirty = {};
  function show(name) {
    if (!panels[name]) name = "plan";
    active = name;
    Object.entries(panels).forEach(([n, p]) => { p.el.hidden = n !== name; });
    document.querySelectorAll(".tabs .tab").forEach((b) => b.setAttribute("aria-selected", String(b.getAttribute("data-tab-btn") === name)));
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
  };

  setupTabs();
  injectCss();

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
      <p class="small muted">${Object.keys(c.cat.courses).length} courses in the catalog · ${c.data.curriculumOnly.length} curriculum-only · ${Object.keys(c.data.tracks).length} tracks</p>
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
  ready.then(() => show(panels[location.hash.slice(1)] ? location.hash.slice(1) : lsGet(TABKEY, "plan"))).catch(() => { /* app.js shows the load error */ });

  function injectCss() {
    const css = `
.tabs { display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 1px solid var(--line); }
.tabs .tab { border: 1px solid transparent; border-bottom: none; background: none; color: var(--muted); padding: 7px 14px; border-radius: 8px 8px 0 0; margin-bottom: -1px; font-weight: 600; }
.tabs .tab:hover { color: var(--fg); }
.tabs .tab[aria-selected="true"] { background: var(--card); color: var(--fg); border-color: var(--line); }
.tab-panel { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.tab-panel[hidden] { display: none; }
.btn { padding: 6px 14px; border-radius: 6px; border: 1px solid var(--accent); background: var(--accent); color: #fff; }
.btn:hover { filter: brightness(1.08); }
.upload { display: grid; grid-template-columns: minmax(180px, 2fr) minmax(90px, 1fr) minmax(110px, 1fr) auto; gap: 10px; align-items: end; }
.upload label { margin: 0; }
@media (max-width: 640px) { .upload { grid-template-columns: 1fr 1fr; } .upload label:first-child { grid-column: 1 / -1; } }
.controls { display: flex; gap: 12px; flex-wrap: wrap; align-items: end; margin-bottom: 12px; }
.controls label { margin: 0; min-width: 140px; }
/* roadmap */
.rm-cols { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(210px, 1fr); gap: 10px; overflow-x: auto; padding-bottom: 6px; }
.rm-col { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; background: var(--bg); min-width: 0; }
.rm-col h3 { margin: 0 0 2px; color: var(--fg); font-size: 13px; text-transform: none; letter-spacing: 0; }
.rm-col .rm-meta { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
.rm-col.over .rm-cr { color: var(--warn); font-weight: 600; }
.rm-item { padding: 4px 0; border-top: 1px solid var(--line); font-size: 12px; }
.rm-item .rm-top { display: flex; justify-content: space-between; gap: 6px; align-items: baseline; }
.rm-item .bk { font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: .03em; }
.rm-cum { margin-top: 6px; font-size: 11px; color: var(--muted); }
.rm-cum .bar-track { height: 4px; }
/* rooms */
.rooms { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 10px; }
.room { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; background: var(--bg); min-width: 0; }
.room h3 { margin: 0 0 6px; color: var(--fg); font-size: 13px; text-transform: none; letter-spacing: 0; display: flex; justify-content: space-between; }
.room-week { display: grid; grid-template-columns: repeat(var(--days, 5), 1fr); gap: 4px; }
.room-week > div > b { display: block; font-size: 11px; color: var(--muted); text-align: center; margin-bottom: 2px; }
.room-slot { font-size: 11px; border-radius: 4px; padding: 2px 4px; margin-bottom: 3px; line-height: 1.25; border: 1px solid color-mix(in srgb, var(--fg) 12%, transparent); overflow-wrap: anywhere; }
.room-slot.clash { border: 2px solid var(--bad); }
.room-slot.dim { opacity: .65; border-style: dashed; }
.meter { display: inline-block; width: 46px; height: 6px; background: var(--track); border-radius: 3px; vertical-align: middle; overflow: hidden; margin-right: 4px; }
.meter i { display: block; height: 100%; background: var(--ok); }
.meter.mid i { background: var(--warn); } .meter.low i { background: var(--bad); }
`;
    const s = document.createElement("style"); s.textContent = css; document.head.appendChild(s);
  }
})();
