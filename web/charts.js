/* DGIST Course Planner — interactive visuals (agent-b):
   - Overview: credit wheel (one slice per requirement, radial fill, hover + click-to-filter)
                and trajectory chart (credits per planned semester + cumulative climb to 130);
   - "Course map" tab: roadmap as a staircase of semester columns with prerequisite links
     (hover a course to light up its whole chain, click for details);
   - My courses: per-semester history from the portal import.
   Load after data.js / delight.js, before app.js. Pure SVG, no libraries. */
(function () {
  "use strict";
  const P = window.Planner, S = window.PlannerShared;
  if (!S) return;
  const esc = S.esc;
  const $ = (id) => document.getElementById(id);
  const NS = "http://www.w3.org/2000/svg";
  const toast = (t, k) => window.PlannerToast && window.PlannerToast(t, k);

  /* requirement / bucket colours (hue) */
  const HUE = { Math: 145, "Basic Engineering": 190, Humanities: 32, English: 48, Track: 225, Advanced: 275 };
  // decide by the credit line id, never by c.label: labels come back translated when Planner.setLang("ko")
  const hueOf = (c) => {
    if (c.id === "ugrp" || c.id === "urp") return 335;
    if (c.id === "intern") return 10;
    if (c.id === "conv") return 275;
    if (c.id === "t2") return 255;
    return HUE[c.group] != null ? HUE[c.group] : 210;
  };
  const BUCKET_HUE = { track: 225, track2: 255, bsci: 145, beng: 190, beng_el: 190, hss: 32, eng: 48, conv: 275, ugrp: 335, urp: 335, intern: 10 };
  const BUCKET_NAME = { track: "Track", track2: "2nd track", bsci: "Basic science", beng: "Basic eng.", beng_el: "Basic eng. elective", hss: "HSS", eng: "English",
    conv: "Convergence", ugrp: "UGRP", urp: "URP", intern: "Internship" };
  // which checklist groups (evaluate().needs[].group) belong to a credit slice
  const needGroupsFor = (c) => c.group === "Math" ? ["Math", "Physics", "Chemistry", "Life Science"]
    : c.group === "Track" ? ["^Track"] : [c.group];

  let last = null; // last planner:render detail

  /* ===================== credit wheel ===================== */
  const polar = (cx, cy, r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  function sector(cx, cy, r0, r1, a0, a1) {
    if (r1 - r0 < 0.5 || a1 - a0 <= 0) return "";
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = polar(cx, cy, r1, a0), [x1, y1] = polar(cx, cy, r1, a1);
    const [x2, y2] = polar(cx, cy, r0, a1), [x3, y3] = polar(cx, cy, r0, a0);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r1} ${r1} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}A${r0} ${r0} 0 ${large} 0 ${x3.toFixed(2)} ${y3.toFixed(2)}Z`;
  }
  let wheelFilter = null;
  /* "No bullshit" mode: only what is still open; slice size = credits still missing */
  let noBS = false;
  try { noBS = localStorage.getItem("dgistPlanner.nobs") === "1"; } catch (e) { /* ignore */ }
  let curProfile = null;
  // track name a credit line belongs to: "Track: <name>" → that track; "2nd major …" / "… minor" → profile.track2
  const trackOfLine = (c) => {
    if (c.group !== "Track") return null;
    if (c.id === "t1") return curProfile ? curProfile.track : null;
    const m = /^Track:\s*(.+)$/.exec(c.label); // older engine without ids
    if (m) return m[1].trim();
    return curProfile ? curProfile.track2 : null;
  };
  const openNeeds = (ev, c) => {
    if (c.synthetic) return [];
    const tn = trackOfLine(c);
    if (tn) return ev.needs.filter((n) => !n.met && n.track === tn && !n.trackBasic); // basic-science prereqs of a track aren't track credits
    const pats = needGroupsFor(c);
    const siblings = ev.credits.filter((x) => x.group === c.group && x.group !== "Totals").length;
    const elective = c.id ? c.id === "beng_el" : /elective/i.test(c.label);
    return ev.needs.filter((n) => !n.met && !n.track && pats.some((pt) => pt.startsWith("^") ? String(n.group).startsWith(pt.slice(1)) : n.group === pt))
      .filter((n) => siblings < 2 || /elective/i.test(n.why || n.label || "") === elective /* why is the untranslated id */);
  };
  const missingCourses = (ev, c) => openNeeds(ev, c).map((n) => n.label);
  function drawWheel(d) {
    const host = $("wheel"); if (!host || !d.evaluation) return;
    const ev = d.evaluation;
    curProfile = d.profile;
    const lines = ev.credits.filter((c) => c.group !== "Totals" && c.need > 0);
    // ONE calculation for both toggle states:
    //   left(c)  = max(credits short, credits of its unmet mandatory courses)  (surplus credits can't replace a required course)
    //   done(c)  = need − left  (what actually counts toward the line)
    const mandLeft = (c) => openNeeds(ev, c).reduce((s, n) => s + Math.min(...(n.any || n.all || []).map((code) => ((d.cat.courses[code] || {}).credits) || 3), 3), 0);
    const leftOf = (c) => c.synthetic ? c.need : c.left != null ? c.left : Math.max(0, c.need - c.have, mandLeft(c)); // engine's left = single source of truth
    const doneOf = (c) => Math.max(0, c.need - leftOf(c));
    const total = ev.credits.find((c) => c.id === "total" || c.label === "Graduation total") || { have: ev.totals.total, need: 130 };
    const sumLeft = lines.reduce((s, c) => s + leftOf(c), 0);
    const left = Math.max(Math.max(0, total.need - total.have), sumLeft);
    // credits still needed for 130 that no specific requirement asks for → their own slice, so the slices add up to the centre
    const free = left - sumLeft;
    const all = free > 0 ? [...lines, { group: "Free", label: "Any courses to reach 130", have: 0, need: free, synthetic: true }] : lines;
    const items = noBS ? all.filter((c) => leftOf(c) > 0) : lines;
    const weight = (c) => noBS ? leftOf(c) : c.need;
    const openReq = lines.filter((c) => leftOf(c) > 0).length;
    const toolbar = `<div class="w-toolbar"><button type="button" class="nobs-btn ${noBS ? "on" : ""}" id="nobsBtn" aria-pressed="${noBS}">
        <span class="nobs-dot"></span>Only what's left</button>
        <span class="muted small">${noBS ? `${openReq} of ${lines.length} requirements still open` : "Hide what you've already closed"}</span></div>`;
    if (noBS && !items.length) {
      host.innerHTML = toolbar + `<div class="empty-chart">🎓 Nothing left. Every requirement is closed.</div>`;
      $("nobsBtn").addEventListener("click", toggleNoBS);
      return;
    }
    const sum = items.reduce((s, c) => s + weight(c), 0) || 1;
    const seen = {}; const hueAt = items.map((c) => { const k = c.group; seen[k] = (seen[k] || 0) + 1; return hueOf(c) + (seen[k] - 1) * 28; });
    const cx = 160, cy = 160, r0 = 78, r1 = 150, gap = 0.022;
    let a = -Math.PI / 2;
    const slices = items.map((c, i) => {
      const span = (weight(c) / sum) * Math.PI * 2;
      const a0 = a + gap / 2, a1 = a + span - gap / 2; a += span;
      const f = noBS ? 1 : doneOf(c) / c.need, h = hueAt[i];
      return `<g class="w-slice ${leftOf(c) === 0 ? "met" : ""}" data-i="${i}" style="--h:${h}">
        <path class="w-bg" d="${sector(cx, cy, r0, r1, a0, a1)}"/>
        <path class="w-fill" d="${sector(cx, cy, r0, r0 + (r1 - r0) * f, a0, a1)}"/>
        ${leftOf(c) === 0 ? (() => { const [tx, ty] = polar(cx, cy, r1 - 13, (a0 + a1) / 2); return span > 0.25 ? `<text class="w-tick" x="${tx.toFixed(1)}" y="${ty.toFixed(1)}">✓</text>` : ""; })() : ""}
      </g>`;
    }).join("");
    host.classList.toggle("nobs", noBS);
    host.innerHTML = toolbar + `
      <div class="wheel-svg">
        <svg viewBox="0 0 320 320" role="img" aria-label="Credits by requirement">
          ${slices}
          <circle cx="${cx}" cy="${cy}" r="${r0 - 8}" class="w-hole"/>
        </svg>
        <div class="w-center" id="wCenter"></div>
      </div>
      <ul class="w-legend">${items.map((c, i) => `<li data-i="${i}" style="--h:${hueAt[i]}" class="${leftOf(c) === 0 ? "met" : ""} ${wheelFilter === c.label ? "on" : ""}">
          <i></i><span class="wl-name">${esc(c.label)}</span>${noBS ? `<span class="wl-num wl-left">${leftOf(c)}<small> cr left</small></span>` : `<span class="wl-num">${doneOf(c)}<small>/${c.need}</small></span>`}
          <span class="wl-bar"><b style="width:${(doneOf(c) / c.need) * 100}%"></b></span>
          ${noBS ? (() => { const m = missingCourses(ev, c); return m.length ? `<span class="wl-todo">${m.slice(0, 4).map((x) => `<em>${esc(x)}</em>`).join("")}${m.length > 4 ? `<em>+${m.length - 4} more</em>` : ""}</span>` : ""; })() : ""}</li>`).join("")}</ul>`;
    const center = (i) => {
      const el = $("wCenter"); if (!el) return;
      if (i == null) {
        el.innerHTML = noBS ? `<b>${left}</b><span>credits left</span><small>${openReq} requirement${openReq === 1 ? "" : "s"} open</small>`
          : `<b>${total.have}</b><span>of ${total.need} credits</span><small>${Math.round((total.have / total.need) * 100)}% done</small>`;
        return;
      }
      const c = items[i];
      el.innerHTML = noBS ? `<b style="color:hsl(${hueAt[i]} 70% 45%)">${leftOf(c)}</b><span>${esc(c.label)}</span><small>cr left · ${doneOf(c)}/${c.need} counted</small>`
        : `<b style="color:hsl(${hueAt[i]} 70% 45%)">${doneOf(c)}<em>/${c.need}</em></b><span>${esc(c.label)}</span><small>${leftOf(c) === 0 ? "✓ complete" : `${leftOf(c)} cr to go${c.have > doneOf(c) ? " (required course missing)" : ""}`}</small>`;
    };
    center(null);
    const hl = (i) => {
      host.querySelectorAll("[data-i]").forEach((x) => x.classList.toggle("hl", i != null && +x.dataset.i === i));
      host.classList.toggle("focus", i != null); center(i);
    };
    $("nobsBtn").addEventListener("click", toggleNoBS);
    host.querySelectorAll("[data-i]").forEach((x) => {
      x.addEventListener("mouseenter", () => hl(+x.dataset.i));
      x.addEventListener("mouseleave", () => hl(null));
      x.addEventListener("click", () => filterNeeds(items[+x.dataset.i]));
    });
  }
  function toggleNoBS() {
    noBS = !noBS;
    try { localStorage.setItem("dgistPlanner.nobs", noBS ? "1" : "0"); } catch (e) { /* ignore */ }
    if (last) drawWheel(last);
  }
  function filterNeeds(c) {
    wheelFilter = c && wheelFilter !== c.label ? c.label : null;
    applyNeedsFilter(c);
    document.querySelectorAll(".w-legend li").forEach((li) => li.classList.toggle("on", wheelFilter != null && li.querySelector(".wl-name").textContent === wheelFilter));
    if (wheelFilter) {
      const box = $("needsBox"); if (box) { box.open = true; box.scrollIntoView({ behavior: "smooth", block: "start" }); }
    }
  }
  function applyNeedsFilter(c) {
    const groups = document.querySelectorAll("#needs .need-group");
    const f = $("needsFilter");
    if (!wheelFilter || !c) {
      groups.forEach((g) => { g.hidden = false; });
      if (f) f.innerHTML = "";
      return;
    }
    const pats = needGroupsFor(c);
    let shown = 0;
    groups.forEach((g) => {
      const name = (g.querySelector("h3") || {}).textContent || "";
      const ok = pats.some((p) => p.startsWith("^") ? name.startsWith(p.slice(1)) : name === p);
      g.hidden = !ok; if (ok) shown++;
    });
    if (!shown) { groups.forEach((g) => { g.hidden = false; }); toast(`“${c.label}” is credits only, no specific required courses`, "muted"); wheelFilter = null; if (f) f.innerHTML = ""; return; }
    if (f) f.innerHTML = `<button type="button" class="filter-chip" id="needsClear">${esc(c.label)} ✕</button>`;
    const clr = $("needsClear"); if (clr) clr.addEventListener("click", (e) => { e.preventDefault(); filterNeeds(null); });
  }

  /* ===================== roadmap cache ===================== */
  let rmKey = "", rmVal = null;
  function roadmapFor(d) {
    const key = JSON.stringify([d.profile, [...(d.done || [])].sort(), d.term && d.term.id, d.cat.semesters.length, d.extra || {}]);
    if (key === rmKey) return rmVal;
    rmKey = key;
    try { rmVal = P.roadmap(d.data, d.cat, d.profile, d.done, d.extra || {}, d.term, 10); } catch (e) { console.error(e); rmVal = null; }
    return rmVal;
  }

  /* ===================== trajectory ===================== */
  function drawTrajectory(d) {
    const host = $("trajectory"); if (!host || !d.evaluation) return;
    // plan after the running semester; its in-progress credits are part of the starting point
    const pv = d.planDone && d.planDone !== d.done ? { ...d, profile: d.planProfile || d.profile, done: d.planDone } : d;
    const rm = roadmapFor(pv);
    const start = pv !== d ? P.evaluate(d.data, d.cat, pv.profile, pv.done, d.extra || {}).totals.total : d.evaluation.totals.total;
    if (!rm || !rm.terms.length) {
      host.innerHTML = `<div class="empty-chart">${d.evaluation.graduated ? "Nothing left. You can graduate." : "No plan could be built from this semester."}</div>`;
      return;
    }
    const cap = Math.max(d.profile.maxCredits || 18, ...rm.terms.map((t) => t.credits));
    let cum = start;
    const rows = rm.terms.map((t) => {
      cum += t.credits;
      const by = {};
      t.picks.forEach((p) => { const k = p.bucket || "other"; by[k] = (by[k] || 0) + (p.c.credits || 0); });
      const segs = Object.entries(by).sort((a, b) => b[1] - a[1]);
      const done = cum >= 130;
      return `<tr class="${done ? "tr-grad" : ""} ${(t.term.season === "summer" || t.term.season === "winter") ? "tr-season" : ""}">
        <th scope="row"><b>${esc(t.term.label)}</b><small>Year ${t.grade}</small></th>
        <td class="tr-load"><div class="tr-seg">${segs.map(([k, v]) => `<i style="width:${(v / cap) * 100}%;--h:${BUCKET_HUE[k] != null ? BUCKET_HUE[k] : 210}" title="${esc(BUCKET_NAME[k] || k)}: ${v} cr"></i>`).join("")}</div>
          <span class="tr-cr">${t.credits} cr</span></td>
        <td class="tr-what">${segs.map(([k, v]) => `<span style="--h:${BUCKET_HUE[k] != null ? BUCKET_HUE[k] : 210}">${esc(BUCKET_NAME[k] || k)} ${v}</span>`).join("")}</td>
        <td class="tr-cum"><b>${Math.min(cum, 999)}</b><small>/130</small><div class="tr-cumbar"><i style="width:${Math.min(100, (cum / 130) * 100)}%"></i></div></td>
      </tr>`;
    }).join("");
    host.innerHTML = `<div class="table-wrap tr-wrap"><table class="tr-table">
        <thead><tr><th>Semester</th><th>Credits</th><th>What kind</th><th>Total after</th></tr></thead>
        <tbody><tr class="tr-now"><th scope="row"><b>Now</b><small>${d.profile.semestersDone} semesters done</small></th><td></td><td></td>
          <td class="tr-cum"><b>${start}</b><small>/130</small><div class="tr-cumbar"><i style="width:${Math.min(100, (start / 130) * 100)}%"></i></div></td></tr>${rows}</tbody>
      </table></div>
      <p class="t-foot">${rm.final.graduated ? `Graduation-ready after <b>${esc(rm.terms[rm.terms.length - 1].term.label)}</b> (${rm.terms.length} semester${rm.terms.length === 1 ? "" : "s"}).` : `Not finished within ${rm.terms.length} semesters.`} <a href="#roadmap" data-goto="roadmap">See the courses →</a></p>`;
  }

  /* ===================== course map (staircase) ===================== */
  const mapEl = S.tab("map", "Course map", drawMap);
  mapEl.setAttribute("data-sub", "Your semesters as a staircase; lines show which course unlocks which");
  let mapState = { ctx: null };
  function drawMap(c) {
    const d = last && last.profile ? { ...last } : { data: c.data, cat: c.cat, profile: c.profile, done: c.done, extra: c.extra, term: c.term };
    // plan from the semester after the running one: in-progress courses count as taken
    const rm = roadmapFor({ ...d, cat: c.cat, data: c.data, profile: c.planProfile || c.profile, done: c.planDone || c.done, term: c.term });
    mapState.ctx = c;
    if (!rm || !rm.terms.length) { mapEl.innerHTML = `<section class="card"><div class="empty-chart">${rm && rm.final && rm.final.graduated ? "🎓 Nothing left to plan." : "Nothing to map yet. Add your courses first."}</div></section>`; return; }

    // nodes: planned courses + passed courses that are prerequisites of planned ones
    const planned = new Map(); // code -> {term index}
    rm.terms.forEach((t, i) => t.picks.forEach((p) => planned.set(p.code, { col: i + 1, p })));
    const nodeOf = (code) => {
      if (planned.has(code)) return code;
      const eq = c.cat.equivOf(code) || [code];
      return eq.find((x) => planned.has(x)) || null;
    };
    const has = P.makeHas(c.cat, c.planDone || c.done); // passed or in progress = already taken
    const passedNodes = new Map();
    const edges = [];
    planned.forEach((v, code) => {
      (v.p.c.prereq || []).forEach((g) => g.forEach((pc) => {
        const tgt = nodeOf(pc);
        if (tgt && planned.get(tgt).col < v.col) edges.push([tgt, code, false]);
        else if (has(pc)) {
          const key = [...c.done].find((x) => (c.cat.equivOf(x) || [x]).includes(pc) || x === pc) || pc;
          passedNodes.set(key, true); edges.push([key, code, true]);
        }
      }));
    });
    const card = (code, cls, extra) => {
      const x = c.cat.courses[code] || { code, title: "", credits: "" };
      const pk = planned.get(code);
      const h = pk ? (BUCKET_HUE[pk.p.bucket] != null ? BUCKET_HUE[pk.p.bucket] : 210) : 145;
      return `<div class="cm-node ${cls}" data-node="${esc(code)}" data-course="${esc(code)}" style="--h:${h}" tabindex="0">
        <div class="cm-top"><b>${esc(code)}</b><span>${x.credits || ""}${x.credits ? " cr" : ""}</span></div>
        <div class="cm-title">${esc(x.title || "")}</div>${extra || ""}</div>`;
    };
    const otherPassed = Math.max(0, c.done.size - passedNodes.size);
    const cols = [];
    cols.push(`<div class="cm-col cm-passed" style="--i:0"><div class="cm-head"><b>✓ Passed</b><small>${c.done.size} courses</small></div>
      ${[...passedNodes.keys()].sort().map((code) => card(code, "passed")).join("") || `<div class="cm-empty">No prerequisites from your passed courses</div>`}
      ${otherPassed ? `<div class="cm-more">+ ${otherPassed} other passed course${otherPassed === 1 ? "" : "s"}</div>` : ""}</div>`);
    let cum = last && last.evaluation ? last.evaluation.totals.total : 0;
    rm.terms.forEach((t, i) => {
      cum += t.credits;
      cols.push(`<div class="cm-col ${(t.term.season === "summer" || t.term.season === "winter") ? "cm-season" : ""}" style="--i:${i + 1}"><div class="cm-head"><b>${esc(t.term.label)}</b><small>Year ${t.grade} · ${t.credits} cr · ${cum}/130</small>
        <span class="cm-prog"><i style="width:${Math.min(100, (cum / 130) * 100)}%"></i></span></div>
        ${t.picks.map((p) => card(p.code, "", `<div class="cm-bk">${esc(BUCKET_NAME[p.bucket] || p.bucket || "")}</div>`)).join("")}</div>`);
    });
    mapEl.innerHTML = `<section class="card cm-card">
      <div class="section-head"><div><h2>Course map</h2><p class="lead">Each column is a semester, climbing toward graduation. Hover a course to light up everything it needs and everything it unlocks.</p></div>
        <div class="cm-legend"><span class="lg-pass"><i></i>from a passed course</span><span class="lg-plan"><i></i>planned → planned</span></div></div>
      <div class="cm-scroll"><div class="cm-inner" id="cmInner"><svg class="cm-svg" id="cmSvg"></svg>${cols.join("")}</div></div>
    </section>`;
    mapState.edges = edges;
    requestAnimationFrame(() => linkMap());
    const inner = $("cmInner");
    if (!inner) return;
    inner.addEventListener("mouseover", (e) => { const n = e.target.closest("[data-node]"); if (n) focusNode(n.dataset.node); });
    inner.addEventListener("mouseleave", () => focusNode(null));
    inner.addEventListener("focusin", (e) => { const n = e.target.closest("[data-node]"); if (n) focusNode(n.dataset.node); });
  }
  function linkMap() {
    const inner = $("cmInner"), svg = $("cmSvg"); if (!inner || !svg) return;
    const box = inner.getBoundingClientRect();
    const W = inner.scrollWidth, H = inner.scrollHeight;
    svg.setAttribute("width", W); svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const pos = {};
    inner.querySelectorAll("[data-node]").forEach((n) => { const r = n.getBoundingClientRect(); pos[n.dataset.node] = { l: r.left - box.left, r: r.right - box.left, y: r.top - box.top + r.height / 2 }; });
    svg.innerHTML = (mapState.edges || []).map(([a, b, fromPassed], i) => {
      const A = pos[a], B = pos[b]; if (!A || !B) return "";
      const x1 = A.r, y1 = A.y, x2 = B.l, y2 = B.y, dx = Math.max(30, (x2 - x1) * 0.5);
      return `<path class="cm-edge ${fromPassed ? "pass" : ""}" data-a="${esc(a)}" data-b="${esc(b)}" style="--d:${(i % 30) * 25}ms" d="M${x1.toFixed(1)} ${y1.toFixed(1)}C${(x1 + dx).toFixed(1)} ${y1.toFixed(1)} ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}"/>`;
    }).join("");
  }
  function focusNode(code) {
    const inner = $("cmInner"); if (!inner) return;
    if (!code) { inner.classList.remove("focus"); inner.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl")); return; }
    const E = mapState.edges || [];
    const lit = new Set([code]), up = [code], down = [code];
    while (up.length) { const n = up.pop(); E.forEach(([a, b]) => { if (b === n && !lit.has(a)) { lit.add(a); up.push(a); } }); }
    const litDown = new Set([code]);
    while (down.length) { const n = down.pop(); E.forEach(([a, b]) => { if (a === n && !litDown.has(b)) { litDown.add(b); down.push(b); } }); }
    litDown.forEach((x) => lit.add(x));
    inner.classList.add("focus");
    inner.querySelectorAll("[data-node]").forEach((n) => n.classList.toggle("hl", lit.has(n.dataset.node)));
    inner.querySelectorAll(".cm-edge").forEach((p) => p.classList.toggle("hl", lit.has(p.dataset.a) && lit.has(p.dataset.b)));
  }
  let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (!mapEl.hidden) linkMap(); }, 120); });

  /* ===================== semester history (portal import) ===================== */
  function drawHistory(d) {
    const host = $("history"); if (!host) return;
    let h = null; try { h = JSON.parse(localStorage.getItem("dgistPlanner.history.v1") || "null"); } catch (e) { /* ignore */ }
    if (!h || !h.terms || !h.terms.length) { host.innerHTML = ""; return; }
    const SO = { spring: 1, summer: 2, fall: 3, winter: 4 };
    const terms = [...h.terms].sort((a, b) => a.year - b.year || SO[a.season] - SO[b.season]);
    let cum = 0;
    host.innerHTML = `<section class="card"><div class="section-head"><div><h2>Your semesters</h2><p class="lead">Imported from the portal ${h.at ? "on " + new Date(h.at).toLocaleDateString() : ""}. Click a course for details.</p></div></div>
      <div class="hist-stairs">${terms.map((t, i) => {
        const cr = (t.courses || []).reduce((s, x) => s + (+x.credits || 0), 0); cum += cr;
        return `<div class="hist-step" style="--i:${i}"><div class="hist-head"><b>${t.year} ${esc(t.season[0].toUpperCase() + t.season.slice(1))}</b><small>${cr} cr · total ${cum}</small></div>
          ${(t.courses || []).map((x) => { const g = String(x.grade || ""); const bad = /^(F|U|W|NP)/i.test(g); const prog = !g;
            return `<div class="hist-course ${bad ? "bad" : ""} ${prog ? "prog" : ""}" data-course="${esc(x.code)}"><b>${esc(x.code)}</b><span>${esc(x.title || "")}</span><em>${esc(g || "…")}</em></div>`; }).join("")}
        </div>`; }).join("")}</div></section>`;
  }

  /* ===================== wiring ===================== */
  // subtitles for panels created by other modules
  [["roadmap", "Semester by semester until you graduate"], ["rooms", "Which rooms are busy, and how stable each course's room and time is"], ["data", "Offered Courses tables the predictions are built from"]]
    .forEach(([n, sub]) => { const el = document.querySelector(`[data-panel="${n}"]`); if (el && !el.getAttribute("data-sub")) el.setAttribute("data-sub", sub); });

  document.addEventListener("planner:render", (e) => {
    last = e.detail || null;
    if (!last) return;
    try { drawWheel(last); } catch (err) { console.error(err); }
    try { drawTrajectory(last); } catch (err) { console.error(err); }
    try { drawHistory(last); } catch (err) { console.error(err); }
    // app.js re-rendered the needs list: re-apply the wheel filter
    if (wheelFilter) { const ev = last.evaluation; const c = ev && ev.credits.find((x) => x.label === wheelFilter); applyNeedsFilter(c); }
  });
  document.addEventListener("click", (e) => { if (e.target.closest('[data-tab-btn="map"]')) setTimeout(linkMap, 60); });
})();
