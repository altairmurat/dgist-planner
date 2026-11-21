/* DGIST Course Planner — UI. Plain JS, no build. Uses window.Planner (../engine/engine.js). */
(function () {
  "use strict";
  const P = window.Planner;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const STORE = "dgistPlanner.v1";
  const GRID_START = 9 * 60, GRID_END = 21 * 60;

  let data, cat, terms = [];
  let state = {
    profile: { cohort: 2025, semestersDone: 2, track: "Computer Science and Engineering", track2: "", track2Mode: "none", maxCredits: 18, intake: "spring", seasonal: false, seasonalMaxCredits: 6 },
    doneText: "", target: null,
    added: [],      // codes the user forced into the plan
    removed: [],    // codes the user removed from the plan
    sections: {},   // code -> chosen section number
  };

  const load = () => { try { const s = JSON.parse(localStorage.getItem(STORE) || "null"); if (s) state = { ...state, ...s, profile: { ...state.profile, ...s.profile } }; } catch (e) { /* storage unavailable */ } };
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* ignore */ } };

  /* ---------- completed-course parsing ---------- */
  let codeIndex = {}; // lowercase code -> canonical code
  function buildCodeIndex() {
    codeIndex = {};
    const add = (c) => { codeIndex[c.toLowerCase()] = c; };
    Object.keys(cat.courses).forEach(add);
    data.equiv.flat().forEach((c) => { if (!codeIndex[c.toLowerCase()]) add(c); });
    data.semesters.forEach((s) => s.rows.forEach((r) => { if (!codeIndex[r.code.toLowerCase()]) add(r.code); }));
    // portal / pasted codes often drop the letter suffix (BS102 → BS102a): map the bare code to the current course
    const canon = (c) => (cat.canonicalOf ? cat.canonicalOf(c) : c);
    Object.keys(cat.courses).forEach((c) => {
      const base = c.replace(/[a-z]+$/, "").toLowerCase();
      if (base !== c.toLowerCase() && !codeIndex[base]) codeIndex[base] = canon(c);
    });
  }
  function parseDone(text) {
    const found = [...String(text).matchAll(/[A-Za-z]{2,5}\s?\d{3}[A-Za-z]?/g)].map((m) => m[0].replace(/\s/, ""));
    const known = [], unknown = [];
    const seen = new Set();
    for (const raw of found) {
      const code = codeIndex[raw.toLowerCase()];
      const key = (code || raw).toLowerCase();
      if (seen.has(key)) continue; seen.add(key);
      (code ? known : unknown).push(code || raw.toUpperCase());
    }
    return { known, unknown };
  }
  const course = (code) => cat.courses[code] || cat.courses[cat.equivOf(code).find((e) => cat.courses[e])] || null;

  /* ---------- in-progress semester (portal import) ----------
     Courses registered in the running semester are not "passed" yet, but future planning must treat them as
     taken and start from the semester after it. Source: state.inProgress/currentTerm (set by the import) or the
     imported history (dgistPlanner.history.v1, the term marked current). */
  function inProgressInfo(done) {
    let codes = Array.isArray(state.inProgress) ? state.inProgress : [], termId = state.currentTerm || null;
    if (!codes.length || !termId) {
      try {
        const h = JSON.parse(localStorage.getItem("dgistPlanner.history.v1") || "null");
        const cur = h && (h.terms || []).find((t) => t.current);
        if (cur) { termId = termId || `${cur.year}-${cur.season}`; if (!codes.length) codes = (cur.courses || []).map((c) => c.code); }
        if (h && !codes.length) codes = h.inProgress || [];
      } catch (e) { /* storage blocked */ }
    }
    codes = codes.filter((c) => c && !done.has(c));
    // the running semester is the student's next semester of study -> planning starts one later
    let bump = false;
    try { bump = !!(codes.length && termId && P.nextTermFor && P.nextTermFor(state.profile).id === termId && /-(spring|fall)$/.test(termId)); } catch (e) { /* older engine */ }
    return { codes, termId, bump };
  }
  function planningView(done) {
    const ip = inProgressInfo(done);
    const planProfile = ip.bump ? { ...state.profile, semestersDone: (+state.profile.semestersDone || 0) + 1 } : state.profile;
    return { ip, planProfile, planDone: new Set([...done, ...ip.codes]) };
  }

  /* ---------- profile form ---------- */
  /* default target term = the student's next semester of study (fall intake aware), if we can plan it */
  function defaultTarget() {
    // first term after the loaded timetables = the next semester anyone can still register for
    const loaded = new Set(cat.semesters.map((s) => s.id));
    const upcoming = (terms.find((x) => !loaded.has(x.id)) || terms[terms.length - 1]).id;
    try {
      const t = P.nextTermFor ? P.nextTermFor(planningView(new Set(parseDone(state.doneText).known)).planProfile) : null;
      if (t && terms.some((x) => x.id === t.id)) return t.id;
      if (t && t.key > terms[terms.length - 1].key) return terms[terms.length - 1].id;
      // the student's next semester of study is already in the past (e.g. cohort 2023, few semesters entered)
      if (t && t.key < terms[0].key) return upcoming;
    } catch (e) { /* older engine */ }
    return upcoming;
  }
  /* plannable terms: loaded tables (last 2 years) + upcoming ones; summer/winter only when profile.seasonal */
  function fillTerms() {
    const last = cat.semesters[cat.semesters.length - 1];
    const seasonal = !!state.profile.seasonal;
    const recent = cat.semesters.filter((s) => s.key >= last.key - 20 && (seasonal || s.season === "spring" || s.season === "fall"));
    terms = [...recent, ...P.nextTerms(last.year, last.season, seasonal ? 12 : 6, !seasonal)];
    const loaded = new Set(cat.semesters.map((s) => s.id));
    $("target").innerHTML = terms.map((t) => `<option value="${t.id}">${t.label}${t.season === "summer" || t.season === "winter" ? " session" : ""}${loaded.has(t.id) ? " (timetable)" : ""}</option>`).join("");
    if (state.target) $("target").value = state.target;
  }
  /* manually entered credits outside the timetable (engine contract: extra.fglp = {credits 0-8, as hss|conv|track}) */
  function extraFromState() {
    const f = state.fglp || {};
    const credits = Math.max(0, Math.min(8, +f.credits || 0));
    return credits ? { fglp: { credits, as: ["hss", "conv", "track"].includes(f.as) ? f.as : "hss" } } : {};
  }
  function initForm() {
    $("cohort").innerHTML = [2023, 2024, 2025, 2026].map((y) => `<option>${y}</option>`).join("");
    const tracks = Object.keys(data.tracks);
    $("track").innerHTML = tracks.map((t) => `<option value="${esc(t)}">${esc(t)} (${esc(data.tracks[t].short)})</option>`).join("");
    $("track2").innerHTML = `<option value="">—</option>` + tracks.map((t) => `<option value="${esc(t)}">${esc(t)} (${esc(data.tracks[t].short)})</option>`).join("");
    fillTerms();
    if (!state.target || !terms.some((t) => t.id === state.target)) state.target = defaultTarget();

    const p = state.profile;
    if ($("intake")) $("intake").value = p.intake === "fall" ? "fall" : "spring";
    if ($("seasonal")) $("seasonal").checked = !!p.seasonal;
    if ($("seasonalMaxCredits")) $("seasonalMaxCredits").value = p.seasonalMaxCredits || 6;
    $("cohort").value = p.cohort; $("semestersDone").value = p.semestersDone; $("track").value = p.track;
    $("track2").value = p.track2; $("track2Mode").value = p.track2Mode; $("maxCredits").value = p.maxCredits;
    $("target").value = state.target; $("doneInput").value = state.doneText;
    if ($("fglpCredits")) {
      const f = state.fglp || {};
      $("fglpCredits").value = +f.credits || 0; $("fglpAs").value = f.as || "hss";
      const onFglp = () => { state.fglp = { credits: Math.max(0, Math.min(8, +$("fglpCredits").value || 0)), as: $("fglpAs").value }; resetPlanEdits(); render(); };
      $("fglpCredits").addEventListener("change", onFglp); $("fglpAs").addEventListener("change", onFglp);
    }

    const onProfile = () => {
      const prev = state.profile;
      const t2 = $("track2").value;
      state.profile = {
        cohort: +$("cohort").value, semestersDone: Math.max(0, +$("semestersDone").value || 0),
        track: $("track").value, track2: t2, track2Mode: t2 ? $("track2Mode").value : "none",
        maxCredits: Math.min(21, Math.max(12, +$("maxCredits").value || 18)),
        intake: $("intake") ? ($("intake").value === "fall" ? "fall" : "spring") : (prev.intake || "spring"),
        seasonal: $("seasonal") ? $("seasonal").checked : !!prev.seasonal,
        seasonalMaxCredits: $("seasonalMaxCredits") ? Math.min(9, Math.max(1, +$("seasonalMaxCredits").value || 6)) : (prev.seasonalMaxCredits || 6),
      };
      if (prev.seasonal !== state.profile.seasonal) { fillTerms(); if (!terms.some((t) => t.id === $("target").value)) $("target").value = defaultTarget(); }
      // where the student is changed → jump to their next semester of study (intake-aware)
      const moved = prev.cohort !== state.profile.cohort || prev.semestersDone !== state.profile.semestersDone || prev.intake !== state.profile.intake;
      if (moved) { state.target = defaultTarget(); $("target").value = state.target; } else state.target = $("target").value;
      resetPlanEdits(); render();
    };
    ["cohort", "semestersDone", "track", "track2", "track2Mode", "maxCredits", "target", "intake", "seasonal", "seasonalMaxCredits"].forEach((id) => $(id) && $(id).addEventListener("change", onProfile));
    let tmr;
    let stmr;
    $("search").addEventListener("input", () => { clearTimeout(stmr); stmr = setTimeout(() => renderChecklist(new Set(parseDone(state.doneText).known)), 120); });
    $("doneInput").addEventListener("input", () => { clearTimeout(tmr); tmr = setTimeout(() => { state.doneText = $("doneInput").value; resetPlanEdits(); render(); }, 250); });
  }
  function resetPlanEdits() { state.added = []; state.removed = []; state.sections = {}; }

  /* ---------- render ---------- */
  function render() {
    save();
    const profile = state.profile;
    const { known, unknown } = parseDone(state.doneText);
    const done = new Set(known);
    const extra = extraFromState();
    const ev = P.evaluate(data, cat, profile, done, extra);
    renderDone(known, unknown, ev);
    renderChecklist(done);
    renderProgress(ev);

    const pv = planningView(done);
    // the running semester was the old default target: move on to the next one once
    if (pv.ip.bump && state.target === pv.ip.termId && state.autoAdvanced !== pv.ip.termId) {
      state.autoAdvanced = pv.ip.termId; state.target = defaultTarget(); $("target").value = state.target; save();
    }
    const term = terms.find((t) => t.id === state.target) || terms[0];
    // planning the running semester itself: plan from what is passed; any later term: in-progress courses count as taken
    const onCurrent = term.id === pv.ip.termId;
    const planDone = onCurrent ? done : pv.planDone, planProfile = onCurrent ? profile : pv.planProfile;
    const plan = P.planTerm(data, cat, planProfile, planDone, extra, term, { maxCredits: profile.maxCredits, force: state.added });
    renderPlan(term, plan, profile);
    // hook for the other tabs (roadmap.js, timetable.js, data.js). done = passed only; planDone/planProfile = for planning
    try {
      document.dispatchEvent(new CustomEvent("planner:render", { detail: { data, cat, profile, done, extra, term, terms, plan, evaluation: ev,
        planDone: pv.planDone, planProfile: pv.planProfile, inProgress: pv.ip.codes, currentTerm: pv.ip.termId } }));
    } catch (e) { console.error(e); }
  }

  function renderDone(known, unknown, ev) {
    $("doneInfo").innerHTML = `${known.length} course${known.length === 1 ? "" : "s"} recognised · ${ev.totals.total} cr` +
      (unknown.length ? ` · <span class="bad">unknown: ${unknown.map(esc).join(", ")}</span>` : "");
    $("doneChips").innerHTML = known.map((c) => { const x = course(c); return `<span class="chip" title="${esc(x ? x.title : "")}">${esc(c)}</span>`; }).join("");
  }

  /* searchable checklist grouped by area; ticking edits the paste box */
  // tag courses whose credit goes somewhere other than their table category for this profile
  function countsAs(c) {
    if (!P.bucketOf) return "";
    const b = P.bucketOf(c, state.profile);
    const short = (n) => ((data.tracks[n] || {}).short || n);
    if ((b === "track" || b === "track2") && c.category === "Basic") return ` <span class="counts">→ ${esc(short(b === "track" ? state.profile.track : state.profile.track2))} major</span>`;
    return "";
  }
  function renderChecklist(done) {
    const has = P.makeHas(cat, done);
    const q = $("search").value.trim().toLowerCase();
    const list = Object.values(cat.courses).filter((c) => !c.pseudo && !(cat.canonicalOf && cat.canonicalOf(c.code) !== c.code) && (!q || c.code.toLowerCase().includes(q) || (c.title || "").toLowerCase().includes(q)));
    const groups = {};
    list.forEach((c) => (groups[c.area || "Other"] = groups[c.area || "Other"] || []).push(c));
    const order = Object.keys(groups).sort((a, b) => AREA_ORDER(a) - AREA_ORDER(b) || a.localeCompare(b));
    $("checklist").innerHTML = order.map((g) => `<h3>${esc(g)}</h3>` + groups[g].sort((a, b) => a.code.localeCompare(b.code)).map((c) =>
      `<label class="check"><input type="checkbox" data-tick="${esc(c.code)}" ${has(c.code) ? "checked" : ""}><span class="code">${esc(c.code)}</span><span>${esc(c.title)} <span class="muted">${c.credits}</span>${countsAs(c)}</span></label>`).join("")).join("")
      || `<div class="muted small">No matches</div>`;
  }
  const AREAS = ["Mathematics", "Physics", "Chemistry", "Biology", "Computer Engineering", "Engineering Selection", "Writing·Reading", "English", "Major Advanced", "Track", "Non-Track/Convergence", "Internship"];
  const AREA_ORDER = (a) => { const i = AREAS.indexOf(a); return i < 0 ? 99 : i; };
  function toggleDone(code, on) {
    let text = state.doneText;
    if (on) text = text.trim() ? text.replace(/[\s,]*$/, "") + ", " + code : code;
    else {
      const eq = new Set(cat.equivOf(code).concat(code).map((c) => c.toLowerCase()));
      const tokens = text.split(/[\s,;]+/).filter(Boolean).filter((t) => !eq.has(t.toLowerCase()));
      text = tokens.join(", ");
    }
    state.doneText = text; $("doneInput").value = text;
    resetPlanEdits(); render();
  }

  function renderProgress(ev) {
    $("gradBadge").textContent = ev.graduated ? "Ready to graduate" : `${ev.totals.total} / 130 cr`;
    $("gradBadge").className = "badge " + (ev.graduated ? "ok" : "");
    $("credits").innerHTML = ev.credits.map((c) => {
      const got = c.counted != null ? c.counted : Math.min(c.have, c.need);   // engine: credits that actually count (required courses enforced)
      const pct = Math.min(100, Math.round((got / c.need) * 100));
      const total = c.group === "Totals";
      return `<div class="bar ${c.met ? "met" : ""} ${total ? "total" : ""}">
        <div class="bar-label"><span>${esc(c.label)}</span><span class="num">${got} / ${c.need}${c.mandatoryLeft && c.have >= c.need ? " · required course missing" : ""}</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div></div>`;
    }).join("");
    const groups = {};
    ev.needs.forEach((n) => (groups[n.group] = groups[n.group] || []).push(n));
    const metN = ev.needs.filter((n) => n.met).length;
    $("needsCount").textContent = `${metN} / ${ev.needs.length} met`;
    $("needs").innerHTML = Object.entries(groups).map(([g, list]) => `<div class="need-group"><h3>${esc(g)}</h3><ul>` +
      list.map((n) => `<li class="${n.met ? "met" : "unmet"}"><span class="mark">${n.met ? "✓" : "✗"}</span>${esc(n.label)}</li>`).join("") + `</ul></div>`).join("");
  }

  function statusBadge(pred) {
    const pct = pred.prob != null ? ` ${Math.round(pred.prob * 100)}%` : "";
    const tip = [pred.history, pred.basis ? `basis: ${pred.basis}` : ""].filter(Boolean).join(" · ");
    return `<span class="st st-${esc(pred.status)}" title="${esc(tip)}">${esc(pred.status)}${pct}</span>`;
  }
  const slotText = (sec) => sec ? sec.slots.map((s) => `${s.day} ${s.start}–${s.end} ${s.room}`).join(", ") : "";

  function renderPlan(term, plan, profile) {
    $("termLabel").textContent = term.label;
    const picks = plan.picks.filter((p) => !state.removed.includes(p.code)).map((p) => {
      const secs = p.pred.sections || [];
      const chosenNo = state.sections[p.code];
      const section = (chosenNo != null && secs.find((s) => s.sec === chosenNo)) || p.section || null;
      return { ...p, section };
    });
    const credits = picks.reduce((s, p) => s + p.c.credits, 0);
    $("planCredits").textContent = `${credits} / ${profile.maxCredits} cr`;
    $("planCredits").className = "badge " + (credits > profile.maxCredits ? "warn" : "");

    // conflicts between chosen sections
    const conflicts = [];
    const inConflict = new Set();
    for (let i = 0; i < picks.length; i++) for (let j = i + 1; j < picks.length; j++) {
      const a = picks[i].section, b = picks[j].section;
      if (a && b && P.slotsConflict(a.slots, b.slots)) { conflicts.push([picks[i].code, picks[j].code]); inConflict.add(picks[i].code); inConflict.add(picks[j].code); }
    }
    $("conflicts").hidden = !conflicts.length;
    $("conflicts").innerHTML = conflicts.length ? `<strong>Time conflict:</strong> ${conflicts.map(([a, b]) => `${esc(a)} ↔ ${esc(b)}`).join(", ")}` : "";

    $("picks").innerHTML = picks.length ? picks.map((p) => {
      const secs = p.pred.sections || [];
      const secCell = secs.length
        ? (secs.length > 1
          ? `<select data-sec="${esc(p.code)}">${secs.map((s) => `<option value="${esc(s.sec)}" ${p.section && p.section.sec === s.sec ? "selected" : ""}>§${esc(s.sec)} ${esc(slotText(s))}</option>`).join("")}</select>`
          : `<span>§${esc(secs[0].sec)} ${esc(slotText(secs[0]))}</span>`)
        : `<span class="muted">no timetable data</span>`;
      return `<tr class="${inConflict.has(p.code) ? "conflict" : ""}">
        <td><strong>${esc(p.code)}</strong><div class="small">${esc(p.c.title)}</div></td>
        <td class="num">${p.c.credits}</td>
        <td>${statusBadge(p.pred)}</td>
        <td>${secCell}${p.section && p.section.instructor ? `<div class="small muted">${esc(p.section.instructor)}</div>` : ""}</td>
        <td class="small">${p.reasons.map(esc).join("<br>")}</td>
        <td><button class="icon" data-remove="${esc(p.code)}" title="Remove from plan">✕</button></td></tr>`;
    }).join("") : `<tr><td colspan="6" class="muted">Nothing to recommend for this term.</td></tr>`;

    renderGrid(picks, inConflict);

    const pickedCodes = new Set(picks.map((p) => p.code));
    const elig = plan.eligible.filter((e) => !pickedCodes.has(e.code)).slice(0, 40);
    $("eligCount").textContent = `(${elig.length})`;
    $("eligible").innerHTML = elig.map((e) => `<div class="mini"><button class="small-btn" data-add="${esc(e.code)}">+ add</button>
      <strong>${esc(e.code)}</strong> ${esc(e.c.title)} · ${e.c.credits} cr ${statusBadge(e.pred)}<div class="small muted">${e.reasons.map(esc).join(" · ")}</div></div>`).join("") || `<div class="muted">—</div>`;
    $("blockedCount").textContent = `(${plan.blocked.length})`;
    $("blocked").innerHTML = plan.blocked.slice(0, 30).map((b) => `<div class="mini"><strong>${esc(b.code)}</strong> ${esc(b.c.title)}
      <div class="small muted">needs ${b.missing.map((g) => g.join(" or ")).map(esc).join(" and ")}</div></div>`).join("") || `<div class="muted">—</div>`;
    const unl = (plan.unlikely || []).filter((u) => !pickedCodes.has(u.code));
    $("unlikelyCount").textContent = `(${unl.length})`;
    $("unlikely").innerHTML = unl.slice(0, 30).map((u) => `<div class="mini"><button class="small-btn" data-add="${esc(u.code)}" title="Take it anyway">take</button>
      <strong>${esc(u.code)}</strong> ${esc(u.c.title)} ${statusBadge(u.pred)}<div class="small muted">${u.reasons.map(esc).join(" · ")}</div></div>`).join("") || `<div class="muted">—</div>`;
  }

  function renderGrid(picks, inConflict) {
    const blocks = [];
    picks.forEach((p, i) => (p.section ? p.section.slots : []).forEach((s) => blocks.push({ p, s, i, a: P.toMin(s.start), b: P.toMin(s.end) })));
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
    if (blocks.some((x) => x.s.day === "Sat")) days.push("Sat");
    const start = Math.min(GRID_START, ...blocks.map((x) => Math.floor(x.a / 60) * 60));
    const end = Math.max(GRID_END, ...blocks.map((x) => Math.ceil(x.b / 60) * 60));
    const span = end - start;
    const hours = [];
    for (let h = start; h < end; h += 60) hours.push(h);

    const col = (day) => {
      const list = blocks.filter((x) => x.s.day === day).sort((x, y) => x.a - y.a || x.b - y.b);
      // lane assignment so overlapping blocks sit side by side
      const laneEnd = [];
      list.forEach((x) => { let l = laneEnd.findIndex((e) => e <= x.a); if (l < 0) { l = laneEnd.length; laneEnd.push(0); } laneEnd[l] = x.b; x.lane = l; });
      const lanes = Math.max(1, laneEnd.length);
      return `<div class="g-day">${hours.map(() => `<div class="g-cell"></div>`).join("")}` + list.map((x) => {
        const top = ((x.a - start) / span) * 100, h = ((x.b - x.a) / span) * 100;
        const w = 100 / lanes;
        return `<div class="g-block c${x.i % 8} ${inConflict.has(x.p.code) ? "conflict" : ""}" style="top:${top}%;height:${h}%;left:${x.lane * w}%;width:${w}%"
          title="${esc(`${x.p.code} ${x.p.c.title}\n${x.s.day} ${x.s.start}–${x.s.end} ${x.s.room}`)}">
          <strong>${esc(x.p.code)}</strong><span>${esc(x.s.start)}–${esc(x.s.end)}</span><span>${esc(x.s.room)}</span></div>`;
      }).join("") + `</div>`;
    };
    const noTime = picks.filter((p) => !p.section);
    $("grid").innerHTML = `<div class="g-head" style="--days:${days.length}"><div></div>${days.map((d) => `<div>${d}</div>`).join("")}</div>
      <div class="g-body" style="--days:${days.length}"><div class="g-hours">${hours.map((h) => `<div>${String(h / 60).padStart(2, "0")}:00</div>`).join("")}</div>${days.map(col).join("")}</div>` +
      (noTime.length ? `<div class="small muted g-note">Not on the grid (no timetable data): ${noTime.map((p) => esc(p.code)).join(", ")}</div>` : "");
  }

  /* ---------- plan edits (event delegation) ---------- */
  document.addEventListener("change", (e) => {
    const code = e.target.getAttribute && e.target.getAttribute("data-sec");
    if (code) { state.sections[code] = e.target.value; render(); }
    const tick = e.target.getAttribute && e.target.getAttribute("data-tick");
    if (tick) toggleDone(tick, e.target.checked);
  });
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    const rm = t.getAttribute("data-remove"), add = t.getAttribute("data-add");
    if (rm) { state.removed = [...new Set([...state.removed, rm])]; state.added = state.added.filter((c) => c !== rm); render(); }
    if (add) { state.added = [...new Set([...state.added, add])]; state.removed = state.removed.filter((c) => c !== add); render(); }
  });

  /* URL overrides for sharing/testing: ?done=BE101a,BS101&sem=2&cohort=2025&track=Physics&max=18 */
  function fromUrl() {
    const q = new URLSearchParams(location.search);
    if (q.has("done")) state.doneText = q.get("done").split(",").join(", ");
    if (q.has("sem")) state.profile.semestersDone = +q.get("sem") || 0;
    if (q.has("cohort")) state.profile.cohort = +q.get("cohort") || state.profile.cohort;
    if (q.has("track")) state.profile.track = q.get("track");
    if (q.has("track2")) {
      state.profile.track2 = q.get("track2");
      state.profile.track2Mode = state.profile.track2 ? (q.get("mode") === "minor" ? "minor" : "major") : "none";
    }
    if (q.has("max")) state.profile.maxCredits = +q.get("max") || 18;
    if (q.has("intake")) state.profile.intake = q.get("intake") === "fall" ? "fall" : "spring";
    if (q.has("sem") || q.has("cohort") || q.has("intake")) state.target = null; // recompute from the imported profile
  }

  /* ---------- boot ---------- */
  load();
  fromUrl();
  fetch("../data/data.json").then((r) => { if (!r.ok) throw new Error(`data.json: HTTP ${r.status}`); return r.json(); }).then((d) => {
    data = d;
    cat = P.buildCatalog(data, data.semesters);
    buildCodeIndex();
    $("dataInfo").textContent = `${cat.semesters.length} timetables · latest ${cat.semesters[cat.semesters.length - 1].label}`;
    initForm();
    render();
  }).catch((err) => {
    document.querySelector(".main").innerHTML = `<section class="card bad">Could not load data: ${esc(err.message)}. Serve the repo root (python3 -m http.server) and open /web/.</section>`;
  });
})();
