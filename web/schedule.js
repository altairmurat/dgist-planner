/* Schedule builder: build a next-semester timetable from the official Offered Courses list.
   Data: next-semester.json (scripts/build_next_semester.py). Plans live in localStorage and can be
   shared as a link (#p=<code>), pasted back via Import, copied as text or saved as a PNG. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DAY_FULL = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
  const PALETTE = ["#4f7cff", "#22b573", "#f59e0b", "#a855f7", "#f43f5e", "#06b6d4", "#ec4899", "#65a30d", "#6366f1", "#0d9488", "#f97316", "#8b5cf6"];
  const CONF = { official: "Official time", high: "Same professor, same season last year", medium: "Likely — based on a past semester", low: "Rough guess — check when the timetable is out", tba: "No fixed time yet" };
  const STORE = "dgistPlanner.schedules.v1";
  const THEME = "dgistPlanner.theme";

  let DATA = null, COURSES = {}, TERM = null;
  let store = { plans: [], active: null };
  let shared = null;             // plan opened from a link (not saved yet)
  const ui = { q: "", cat: "all", track: "", sort: "code", fits: false, eng: false, open: new Set() };

  /* ================= helpers ================= */
  const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const fmtSlot = (s) => `${s.day} ${s.start}–${s.end}`;
  const fmtSlots = (sl) => (sl && sl.length ? sl.map(fmtSlot).join(", ") : "Time TBA");
  const cr = (n) => (Math.round(n * 10) / 10).toString();
  const uid = () => Math.random().toString(36).slice(2, 9);
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  function findSec(code, sec) { const c = COURSES[code]; return c && c.sections.find((s) => s.sec === sec); }
  const plan = () => shared || store.plans.find((p) => p.id === store.active) || store.plans[0];
  const slotsOf = (it) => it.slots || (findSec(it.code, it.sec) || {}).slots || [];
  const isEdited = (it) => !!it.slots;
  function colorOf(code) {
    const p = plan(); const i = p ? p.items.findIndex((x) => x.code === code) : -1;
    return PALETTE[(i >= 0 ? i : hash(code)) % PALETTE.length];
  }
  const overlap = (a, b) => a.day === b.day && toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);
  function clashesWith(slots, exceptCode) {
    const out = new Set();
    plan().items.forEach((it) => { if (it.code !== exceptCode && slotsOf(it).some((s) => slots.some((x) => overlap(s, x)))) out.add(it.code); });
    return [...out];
  }
  function credits(p) {
    let tot = 0, basic = 0, adv = 0, hours = 0;
    (p || plan()).items.forEach((it) => {
      const c = COURSES[it.code]; if (!c) return;
      tot += c.credits; if (c.category === "Basic") basic += c.credits; else adv += c.credits;
      slotsOf(it).forEach((s) => { hours += (toMin(s.end) - toMin(s.start)) / 60; });
    });
    return { tot, basic, adv, hours };
  }

  let toastT;
  function toast(msg, action) {
    const t = $("sbToast");
    t.innerHTML = esc(msg) + (action ? ` <button type="button" class="sb-link" style="color:inherit;text-decoration:underline;margin-left:8px;pointer-events:auto">${esc(action.label)}</button>` : "");
    if (action) t.querySelector("button").onclick = () => { action.run(); t.classList.remove("show"); };
    t.style.pointerEvents = action ? "auto" : "none";
    t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), action ? 5000 : 2200);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch (e2) { /* ignore */ }
      ta.remove(); return ok;
    }
  }

  /* ================= storage ================= */
  function load() {
    try { const s = JSON.parse(localStorage.getItem(STORE) || "null"); if (s && Array.isArray(s.plans)) store = s; } catch (e) { /* ignore */ }
    store.plans = store.plans.filter((p) => !p.term || p.term === TERM.id);
    if (!store.plans.length) store.plans.push(newPlan("Plan A"));
    if (!store.plans.some((p) => p.id === store.active)) store.active = store.plans[0].id;
  }
  let saveT;
  function save() {
    if (shared) return;
    const p = plan(); if (p) p.updated = Date.now();
    try { localStorage.setItem(STORE, JSON.stringify(store)); } catch (e) { /* ignore */ }
    const s = $("sbSaved"); s.textContent = "✓ Saved"; s.classList.add("show"); clearTimeout(saveT); saveT = setTimeout(() => s.classList.remove("show"), 1400);
  }
  function newPlan(name) { return { id: uid(), name, term: TERM.id, items: [], note: "", updated: Date.now() }; }
  function nextName() {
    const used = new Set(store.plans.map((p) => p.name));
    for (let i = 0; i < 26; i++) { const n = "Plan " + String.fromCharCode(65 + i); if (!used.has(n)) return n; }
    return "Plan " + (store.plans.length + 1);
  }
  /* editing a shared plan turns it into one of mine first */
  function ensureMine() {
    if (!shared) return;
    const p = { ...shared, id: uid(), term: TERM.id, items: shared.items.map((x) => ({ ...x })) };
    if (store.plans.some((x) => x.name === p.name)) p.name += " (shared)";
    store.plans.push(p); store.active = p.id; shared = null;
    history.replaceState(null, "", location.pathname);
    renderShared(); save(); toast("Saved to your plans");
  }

  /* ================= share code ================= */
  function b64url(str) { return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  function unb64url(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return decodeURIComponent(escape(atob(s))); }
  function encodePlan(p) {
    const i = p.items.map((it) => {
      const a = [it.code, it.sec];
      if (it.slots) a.push(it.slots.map((s) => [DAYS.indexOf(s.day), s.start.replace(":", ""), s.end.replace(":", ""), s.room || ""]));
      return a;
    });
    const o = { v: 1, t: TERM.id, n: p.name, i };
    if (p.note) o.o = p.note;
    return b64url(JSON.stringify(o));
  }
  function decodePlan(code) {
    const o = JSON.parse(unb64url(code.trim()));
    if (!o || !Array.isArray(o.i)) throw new Error("bad");
    const hhmm = (x) => String(x).padStart(4, "0").replace(/(\d\d)(\d\d)/, "$1:$2");
    const items = o.i.filter((a) => COURSES[a[0]]).map((a) => {
      const it = { code: a[0], sec: findSec(a[0], a[1]) ? a[1] : COURSES[a[0]].sections[0].sec };
      if (Array.isArray(a[2])) it.slots = a[2].map((s) => ({ day: DAYS[s[0]] || "Mon", start: hhmm(s[1]), end: hhmm(s[2]), room: s[3] || "" }));
      return it;
    });
    return { id: "shared", name: String(o.n || "Shared plan").slice(0, 40), term: o.t, items, note: String(o.o || "").slice(0, 1000), missing: o.i.length - items.length };
  }
  function shareUrl(p) {
    const base = location.origin + location.pathname;
    return base + "#p=" + encodePlan(p);
  }
  /* accepts a link, a bare code, or copied text containing "CODE §01" */
  function parseImport(text) {
    const m = text.match(/[#&?]p=([A-Za-z0-9_-]+)/);
    const tryCode = m ? m[1] : /^[A-Za-z0-9_-]{16,}$/.test(text.trim()) ? text.trim() : null;
    if (tryCode) { try { return decodePlan(tryCode); } catch (e) { if (m) throw new Error("This link looks broken or incomplete."); } }
    const items = [], seen = new Set();
    const re = /\b([A-Z]{2,5}\d{3}[a-z]?)\b(?:\s*(?:§|sec(?:tion)?\.?\s*|-|\()\s*(\d{1,3}))?/g;
    let r;
    while ((r = re.exec(text))) {
      const c = COURSES[r[1]]; if (!c || seen.has(r[1])) continue;
      seen.add(r[1]);
      const sec = r[2] && findSec(r[1], r[2].padStart(2, "0")) ? r[2].padStart(2, "0") : c.sections[0].sec;
      items.push({ code: r[1], sec });
    }
    if (!items.length) throw new Error("No plan link or course codes found.");
    const name = (text.match(/^\s*📅?\s*(.+?)\s*[—-]\s*\d{4}/m) || [])[1];
    return { id: "shared", name: (name || "Imported plan").slice(0, 40), items, note: "" };
  }

  /* ================= plan edits ================= */
  function bestSection(c) {
    const ranked = c.sections.map((s) => ({ s, clash: clashesWith(s.slots, c.code).length, conf: { official: 0, high: 1, medium: 2, low: 3, tba: 4 }[s.conf] }))
      .sort((a, b) => a.clash - b.clash || a.conf - b.conf);
    return ranked[0].s;
  }
  function addSection(code, sec) {
    ensureMine();
    const p = plan(); const c = COURSES[code];
    const ex = p.items.find((x) => x.code === code);
    if (ex) { if (ex.sec === sec) return; ex.sec = sec; delete ex.slots; }
    else p.items.push({ code, sec });
    const cl = clashesWith((findSec(code, sec) || {}).slots || [], code);
    save(); renderAll();
    toast(cl.length ? `${code} added — ⚠ clashes with ${cl.join(", ")}` : ex ? `${code} switched to §${sec}` : `${code} added · ${cr(c.credits)} cr`);
  }
  function removeCourse(code) {
    ensureMine();
    const p = plan(); const i = p.items.findIndex((x) => x.code === code); if (i < 0) return;
    const [old] = p.items.splice(i, 1);
    save(); renderAll(); closePop();
    toast(`${code} removed`, { label: "Undo", run: () => { p.items.splice(i, 0, old); save(); renderAll(); } });
  }
  function toggleCourse(code) {
    if (plan().items.some((x) => x.code === code)) removeCourse(code);
    else addSection(code, bestSection(COURSES[code]).sec);
  }

  /* ================= top: plans ================= */
  function renderPlans() {
    const host = $("sbPlans");
    if (shared) { host.innerHTML = `<span class="sb-plan-tab on">🔗 ${esc(shared.name)} <small>shared</small></span>`; return; }
    host.innerHTML = store.plans.map((p) => `<button type="button" class="sb-plan-tab ${p.id === store.active ? "on" : ""}" data-plan="${p.id}" role="tab" aria-selected="${p.id === store.active}">
        ${esc(p.name)} <small>${cr(credits(p).tot)} cr</small>${store.plans.length > 1 ? `<span class="x" data-del="${p.id}" title="Delete plan">✕</span>` : ""}</button>`).join("")
      + `<button type="button" class="sb-plan-tab sb-plan-add" id="sbNewPlan" title="New empty plan">＋</button>`
      + `<button type="button" class="sb-plan-tab sb-plan-add" id="sbDupPlan" title="Duplicate this plan to try variations">⧉</button>`;
    const on = host.querySelector(".sb-plan-tab.on"); if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  $("sbPlans").addEventListener("click", (e) => {
    const del = e.target.closest("[data-del]");
    if (del) {
      e.stopPropagation();
      const i = store.plans.findIndex((p) => p.id === del.dataset.del); const p = store.plans[i];
      store.plans.splice(i, 1); if (store.active === p.id) store.active = store.plans[Math.max(0, i - 1)].id;
      save(); renderAll();
      toast(`“${p.name}” deleted`, { label: "Undo", run: () => { store.plans.splice(i, 0, p); store.active = p.id; save(); renderAll(); } });
      return;
    }
    const t = e.target.closest("[data-plan]");
    if (t) { store.active = t.dataset.plan; save(); renderAll(); return; }
    if (e.target.closest("#sbNewPlan")) { const p = newPlan(nextName()); store.plans.push(p); store.active = p.id; save(); renderAll(); $("sbPlanName").select(); }
    if (e.target.closest("#sbDupPlan")) {
      const src = plan(); const p = { ...newPlan(src.name + " copy"), items: src.items.map((x) => ({ ...x })), note: src.note };
      store.plans.push(p); store.active = p.id; save(); renderAll(); toast("Duplicated — try a variation");
    }
  });

  function renderShared() {
    const b = $("sbShared");
    if (!shared) { b.hidden = true; return; }
    const c = credits(shared);
    b.hidden = false;
    b.innerHTML = `<span class="big">👀</span><p><b>You're viewing a shared plan: “${esc(shared.name)}”</b><br><span class="small muted">${shared.items.length} courses · ${cr(c.tot)} credits${shared.missing ? ` · ${shared.missing} course(s) not offered this term were skipped` : ""}. Edit it or save it to keep a copy.</span></p>
      <button type="button" class="sb-btn sb-btn-primary" id="sbKeep"><span>💾</span><b>Save to my plans</b></button>
      <button type="button" class="sb-btn" id="sbLeave">Back to my plans</button>`;
    $("sbKeep").onclick = () => { ensureMine(); renderAll(); };
    $("sbLeave").onclick = () => { shared = null; history.replaceState(null, "", location.pathname); renderAll(); };
  }

  /* ================= catalog ================= */
  function matches(c) {
    if (ui.cat === "research" ? !c.research : c.research) return false;
    if (ui.cat === "Basic" || ui.cat === "Advanced") { if (c.category !== ui.cat) return false; }
    if (ui.track && !c.tracks.some((t) => t.name === ui.track)) return false;
    if (ui.eng && !c.sections.some((s) => s.english)) return false;
    if (ui.q) {
      const hay = (c.code + " " + c.title + " " + c.titleKo + " " + c.sections.map((s) => s.instructor).join(" ") + " " + c.tracks.map((t) => t.name).join(" ")).toLowerCase();
      if (!ui.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    if (ui.fits && !plan().items.some((x) => x.code === c.code) && !c.sections.some((s) => !clashesWith(s.slots, c.code).length)) return false;
    return true;
  }
  function hl(text) {
    const t = esc(text); if (!ui.q) return t;
    const words = ui.q.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return words.length ? t.replace(new RegExp(`(${words.join("|")})`, "gi"), "<mark>$1</mark>") : t;
  }
  function renderCatalog() {
    let list = DATA.courses.filter(matches);
    if (ui.sort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (ui.sort === "credits") list.sort((a, b) => b.credits - a.credits || a.code.localeCompare(b.code));
    const p = plan();
    const nSec = list.reduce((n, c) => n + c.sections.length, 0);
    $("sbCount").textContent = `${list.length} course${list.length === 1 ? "" : "s"} · ${nSec} section${nSec === 1 ? "" : "s"}`;
    if (!list.length) {
      $("sbList").innerHTML = `<div class="sb-empty"><span class="big">🔎</span>Nothing matches.<br><button type="button" class="sb-link" id="sbReset" style="color:var(--accent-fg)">Reset filters</button></div>`;
      $("sbReset").onclick = resetFilters; return;
    }
    $("sbList").innerHTML = list.slice(0, 400).map((c) => {
      const item = p.items.find((x) => x.code === c.code);
      const open = ui.open.has(c.code) || (!!item && c.sections.length > 1 && c.sections.length <= 6);
      const one = c.sections.length === 1 ? c.sections[0] : null;
      const anyFree = c.sections.some((s) => !clashesWith(s.slots, c.code).length);
      const profs = [...new Set(c.sections.map((s) => s.instructor).filter(Boolean))];
      const tracks = c.tracks.map((t) => t.name.replace("Computer Science and Engineering", "CSE").replace("Electronics Engineering", "EE").replace("Mechanical Engineering", "ME").replace("Materials Science and Engineering", "MSE").replace("Chemical Engineering", "ChemE"));
      return `<div class="sb-course ${item ? "in" : ""}" style="--c:${colorOf(c.code)}" data-code="${c.code}">
        <div class="sb-course-top" data-open="${c.code}">
          <div class="sb-course-main">
            <div class="sb-course-l1"><span class="sb-code">${hl(c.code)}</span><span class="sb-pill">${cr(c.credits)} cr</span>
              ${c.category ? `<span class="sb-pill cat-${esc(c.category)}">${esc(c.category)}</span>` : ""}
              ${!item && !anyFree && c.sections.some((s) => s.slots.length) ? `<span class="sb-pill bad">clash</span>` : ""}</div>
            <div class="sb-title">${hl(c.title)}${c.titleKo ? ` <small>${hl(c.titleKo)}</small>` : ""}</div>
            <div class="sb-meta">
              ${one ? `<span><i class="dot d-${one.conf}"></i>${esc(fmtSlots(one.slots))}</span>` : `<span>${c.sections.length} sections ${open ? "▴" : "▾"}</span>`}
              ${profs.length ? `<span>👤 ${hl(profs.slice(0, 2).join(", "))}${profs.length > 2 ? ` +${profs.length - 2}` : ""}</span>` : ""}
              ${tracks.length ? `<span>🏷 ${esc(tracks.slice(0, 3).join(" · "))}</span>` : ""}
              ${c.prereq.length ? `<span title="${esc(c.prereqRaw)}">🔒 ${esc(c.prereq.map((g) => g.join(" or ")).join(" + "))}</span>` : ""}
            </div>
          </div>
          <button type="button" class="sb-add ${item ? "on" : ""}" data-toggle="${c.code}" title="${item ? "Remove from plan" : "Add to plan"}" aria-label="${item ? "Remove" : "Add"} ${c.code}">${item ? "✓" : "+"}</button>
        </div>
        ${open && c.sections.length > 1 ? `<div class="sb-secs">${c.sections.map((s) => {
          const on = item && item.sec === s.sec; const cl = on ? [] : clashesWith(s.slots, c.code);
          return `<div class="sb-sec ${on ? "on" : ""} ${cl.length ? "clash" : ""}" data-sec="${c.code}|${s.sec}" title="${esc(s.basis)}${cl.length ? " · clashes with " + cl.join(", ") : ""}">
            <span class="sb-sec-no">§${esc(s.sec)}</span>
            <span class="sb-sec-info"><div class="sb-sec-prof">${hl(s.instructor || "TBA")}${s.english ? "" : ` <span class="sb-pill">KR</span>`}</div>
              <div class="sb-sec-time"><i class="dot d-${s.conf}"></i>${esc(fmtSlots(s.slots))}${cl.length ? ` · ⚠ ${esc(cl.join(", "))}` : ""}</div></span>
            <span class="sb-sec-act">${on ? "Remove" : item ? "Switch" : "Add"}</span></div>`;
        }).join("")}</div>` : ""}
      </div>`;
    }).join("");
  }
  function resetFilters() {
    Object.assign(ui, { q: "", cat: "all", track: "", fits: false, eng: false });
    $("sbQ").value = ""; $("sbTrack").value = ""; $("sbFits").checked = false; $("sbEng").checked = false;
    document.querySelectorAll("#sbCatChips .sb-chip").forEach((b) => b.classList.toggle("on", b.dataset.cat === "all"));
    renderCatalog();
  }
  $("sbList").addEventListener("click", (e) => {
    const tg = e.target.closest("[data-toggle]");
    if (tg) { e.stopPropagation(); toggleCourse(tg.dataset.toggle); return; }
    const sec = e.target.closest("[data-sec]");
    if (sec) {
      const [code, s] = sec.dataset.sec.split("|");
      const it = plan().items.find((x) => x.code === code);
      if (it && it.sec === s) removeCourse(code); else addSection(code, s);
      return;
    }
    const op = e.target.closest("[data-open]");
    if (op) {
      const c = COURSES[op.dataset.open];
      if (c.sections.length === 1) { toggleCourse(c.code); return; }
      ui.open.has(c.code) ? ui.open.delete(c.code) : ui.open.add(c.code); renderCatalog();
    }
  });
  // hover preview on the timetable
  $("sbList").addEventListener("mouseover", (e) => {
    const sec = e.target.closest("[data-sec]"), card = e.target.closest("[data-code]");
    let ghost = null;
    if (sec) { const [code, s] = sec.dataset.sec.split("|"); ghost = { code, sec: s }; }
    else if (card) {
      const c = COURSES[card.dataset.code];
      if (!plan().items.some((x) => x.code === c.code)) ghost = { code: c.code, sec: bestSection(c).sec };
    }
    const key = ghost ? ghost.code + "|" + ghost.sec : "";
    if (key !== renderGrid.ghostKey) renderGrid(ghost);
  });
  $("sbList").addEventListener("mouseleave", () => renderGrid(null));

  /* ================= timetable ================= */
  function renderGrid(ghost) {
    renderGrid.ghostKey = ghost ? ghost.code + "|" + ghost.sec : "";
    const p = plan();
    const events = [];
    p.items.forEach((it) => {
      if (ghost && ghost.code === it.code) return;   // previewing another section of a course in the plan
      slotsOf(it).forEach((s) => events.push({ it, s, ghost: false }));
    });
    if (ghost) { const sec = findSec(ghost.code, ghost.sec); (sec ? sec.slots : []).forEach((s) => events.push({ it: { code: ghost.code, sec: ghost.sec }, s, ghost: true })); }
    const days = DAYS.slice(0, 5);
    if (events.some((e) => e.s.day === "Sat")) days.push("Sat");
    if (events.some((e) => e.s.day === "Sun")) days.push("Sun");
    let h0 = 9, h1 = 18;
    events.forEach((e) => { h0 = Math.min(h0, Math.floor(toMin(e.s.start) / 60)); h1 = Math.max(h1, Math.ceil(toMin(e.s.end) / 60)); });
    const row = 26, px = (m) => ((m - h0 * 60) / 30) * row, H = (h1 - h0) * 2 * row;

    // lanes for overlapping blocks
    days.forEach((d) => {
      const evs = events.filter((e) => e.s.day === d).sort((a, b) => toMin(a.s.start) - toMin(b.s.start));
      let cluster = [], end = -1;
      const flush = () => {
        const lanes = [];
        cluster.forEach((e) => {
          let l = lanes.findIndex((le) => le <= toMin(e.s.start));
          if (l < 0) { l = lanes.length; lanes.push(0); }
          lanes[l] = toMin(e.s.end); e.lane = l;
        });
        cluster.forEach((e) => { e.lanes = lanes.length; e.clash = cluster.length > 1 && cluster.some((o) => o !== e && overlap(o.s, e.s)); });
        cluster = [];
      };
      evs.forEach((e) => { if (toMin(e.s.start) >= end) { flush(); end = -1; } cluster.push(e); end = Math.max(end, toMin(e.s.end)); });
      flush();
    });

    const g = $("sbGrid");
    g.style.gridTemplateColumns = `56px repeat(${days.length}, minmax(0, 1fr))`;
    const dayCredits = (d) => new Set(events.filter((e) => e.s.day === d && !e.ghost).map((e) => e.it.code)).size;
    let html = `<div class="sb-gh first"></div>` + days.map((d) => `<div class="sb-gh">${d}<small>${dayCredits(d) ? dayCredits(d) + " class" + (dayCredits(d) > 1 ? "es" : "") : "free"}</small></div>`).join("");
    html += `<div class="sb-times" style="height:${H}px">` + Array.from({ length: h1 - h0 + 1 }, (_, i) => `<span class="sb-time" style="top:${i * 2 * row}px">${String(h0 + i).padStart(2, "0")}:00</span>`).join("").replace(/<span class="sb-time" style="top:0px">[^<]*<\/span>/, "") + `</div>`;
    days.forEach((d) => {
      html += `<div class="sb-col" style="height:${H}px;--row:${row}px">`;
      events.filter((e) => e.s.day === d).forEach((e) => {
        const c = COURSES[e.it.code]; const top = px(toMin(e.s.start)), h = px(toMin(e.s.end)) - top - 2;
        const sec = findSec(e.it.code, e.it.sec) || {};
        const w = 100 / e.lanes;
        html += `<div ${e.ghost ? "" : `tabindex="0" role="button"`} class="sb-block ${e.ghost ? "ghost" : ""} ${e.clash ? "clash" : ""} ${!e.ghost && isEdited(e.it) ? "edited" : ""}" data-block="${e.it.code}"
          style="--c:${e.ghost && !plan().items.some((x) => x.code === e.it.code) ? PALETTE[plan().items.length % PALETTE.length] : colorOf(e.it.code)};top:${top}px;height:${h}px;left:calc(${e.lane * w}% + 3px);right:auto;width:calc(${w}% - 6px)"
          title="${esc(c.code + " " + c.title + "\n" + fmtSlot(e.s) + (e.s.room ? " · " + e.s.room : "") + "\n" + (isEdited(e.it) ? "Edited by you" : sec.basis || ""))}">
          <i class="dot d-${isEdited(e.it) ? "official" : sec.conf} cf"></i>
          <b>${esc(c.code)}${e.ghost ? " · preview" : ""}</b>${h > 34 ? `<span class="t">${esc(c.title)}</span>` : ""}${h > 52 ? `<span class="r">${esc(e.s.start)}–${esc(e.s.end)}${e.s.room ? " · " + esc(e.s.room) : ""}</span>` : ""}
        </div>`;
      });
      html += `</div>`;
    });
    if (!p.items.length && !ghost) html += `<div class="sb-grid-empty"><div><span class="big">🗓️</span><b>Your week is empty</b><br><span class="small">Pick courses on the left — hover to preview, click ＋ to add.</span></div></div>`;
    g.innerHTML = html;
  }
  $("sbGrid").addEventListener("click", (e) => { const b = e.target.closest("[data-block]"); if (b && !b.classList.contains("ghost")) openPop(b.dataset.block, b); });
  $("sbGrid").addEventListener("keydown", (e) => { const b = e.target.closest("[data-block]"); if (b && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openPop(b.dataset.block, b); } });

  /* ================= side summary ================= */
  function renderSide() {
    const p = plan(), c = credits(p);
    const max = 21, pct = Math.min(1, c.tot / max), R = 34, L = 2 * Math.PI * R;
    const hint = c.tot === 0 ? ["Add courses to start", "var(--muted)"] : c.tot < 12 ? ["Light load", "var(--warn)"] : c.tot <= 18 ? ["Balanced load", "var(--ok)"] : c.tot <= 21 ? ["Heavy load", "var(--warn)"] : ["Over 21 credits", "var(--bad)"];
    $("sbGauge").innerHTML = `<svg width="84" height="84" viewBox="0 0 84 84"><circle cx="42" cy="42" r="${R}" fill="none" stroke="var(--track)" stroke-width="9"/>
        <circle cx="42" cy="42" r="${R}" fill="none" stroke="url(#sbgr)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${L * pct} ${L}" transform="rotate(-90 42 42)" style="transition:stroke-dasharray .4s"/>
        <defs><linearGradient id="sbgr" x1="0" x2="1"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent-2)"/></linearGradient></defs></svg>
      <div><div class="n">${cr(c.tot)}<span style="font-size:15px;color:var(--muted);font-weight:600"> credits</span></div><div class="h" style="color:${hint[1]}">${hint[0]}</div><div class="l">${p.items.length} course${p.items.length === 1 ? "" : "s"} · ${cr(c.hours)} h/week in class</div></div>`;
    $("sbSplit").innerHTML = `<div><b>${cr(c.basic)}</b><span>Basic cr</span></div><div><b>${cr(c.adv)}</b><span>Advanced cr</span></div><div><b>${new Set(p.items.flatMap((it) => slotsOf(it).map((s) => s.day))).size}</b><span>Days on campus</span></div>`;

    const clashing = new Set();
    p.items.forEach((a) => p.items.forEach((b) => { if (a !== b && slotsOf(a).some((s) => slotsOf(b).some((x) => overlap(s, x)))) clashing.add(a.code); }));
    const timed = p.items.filter((it) => slotsOf(it).length), tba = p.items.filter((it) => !slotsOf(it).length);
    const pick = (it) => {
      const co = COURSES[it.code], s = findSec(it.code, it.sec) || {};
      return `<div class="sb-pick" style="--c:${colorOf(it.code)}"><div class="sb-pick-main" data-pick="${it.code}"><b>${esc(co.code)}</b> <span class="muted small">§${esc(it.sec)} · ${cr(co.credits)} cr</span>${clashing.has(it.code) ? ` <span class="sb-pill bad">clash</span>` : ""}
        <div>${esc(co.title)}</div><div>${esc(s.instructor || "")}</div></div><button type="button" class="rm" data-rm="${it.code}" title="Remove">✕</button></div>`;
    };
    $("sbPicked").innerHTML = (clashing.size ? `<div class="sb-warn">⚠ Time clash: ${esc([...clashing].join(", "))}. Click a course to pick another section.</div>` : "")
      + (timed.length ? timed.map(pick).join("") : `<div class="sb-pick-empty">Nothing yet. Courses you add appear here.</div>`);
    $("sbTbaCard").hidden = !tba.length;
    $("sbTba").innerHTML = tba.map(pick).join("");
    $("sbClear").hidden = !p.items.length;
    if (document.activeElement !== $("sbNote")) $("sbNote").value = p.note || "";
    if (document.activeElement !== $("sbPlanName")) $("sbPlanName").value = p.name;
  }
  document.querySelector(".sb-side").addEventListener("click", (e) => {
    const rm = e.target.closest("[data-rm]"); if (rm) { removeCourse(rm.dataset.rm); return; }
    const pk = e.target.closest("[data-pick]"); if (pk) openPop(pk.dataset.pick, pk);
  });
  $("sbClear").onclick = () => {
    ensureMine(); const p = plan(); const old = p.items; p.items = []; save(); renderAll();
    toast("Plan cleared", { label: "Undo", run: () => { p.items = old; save(); renderAll(); } });
  };
  $("sbNote").addEventListener("input", (e) => { ensureMine(); plan().note = e.target.value; save(); });
  $("sbPlanName").addEventListener("input", (e) => { ensureMine(); plan().name = e.target.value || "Untitled"; save(); renderPlans(); });
  $("sbPlanName").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });

  /* ================= popover ================= */
  function closePop() { $("sbPop").hidden = true; }
  function openPop(code, anchor, editing) {
    const p = plan(), it = p.items.find((x) => x.code === code); if (!it) return;
    const c = COURSES[code], s = findSec(code, it.sec) || {};
    const pop = $("sbPop");
    const slots = slotsOf(it);
    let body;
    if (editing) {
      const rows = (slots.length ? slots : [{ day: "Mon", start: "09:00", end: "10:30", room: "" }]);
      body = `<label class="f">Day · start · end · room</label><div id="sbSlotRows">${rows.map(slotRow).join("")}</div>
        <button type="button" class="sb-link" id="sbAddSlot" style="color:var(--accent-fg)">＋ Add another meeting</button>
        <div class="acts"><button type="button" class="sb-btn sb-btn-primary" id="sbSaveSlots">Save time</button>
          ${isEdited(it) ? `<button type="button" class="sb-btn" id="sbResetSlots">Use predicted time</button>` : ""}
          <button type="button" class="sb-btn" id="sbCancelEdit">Cancel</button></div>`;
    } else {
      body = `<div class="row"><span class="sb-pill">${cr(c.credits)} credits</span>${c.category ? `<span class="sb-pill cat-${esc(c.category)}">${esc(c.category)}</span>` : ""}<span class="sb-pill">${esc(c.type)}</span>${s.english ? `<span class="sb-pill">English</span>` : `<span class="sb-pill">Korean</span>`}</div>
        <div><b>${esc(fmtSlots(slots))}</b>${slots.some((x) => x.room) ? ` <span class="muted">· ${esc([...new Set(slots.map((x) => x.room).filter(Boolean))].join(", "))}</span>` : ""}</div>
        <div class="why"><i class="dot d-${isEdited(it) ? "official" : s.conf}"></i>${isEdited(it) ? "Time entered by you" : esc(CONF[s.conf] + " — " + s.basis)}</div>
        ${c.sections.length > 1 ? `<label class="f">Section</label><div class="sb-secs" style="border:0;padding:0">${c.sections.map((x) => {
          const cl = clashesWith(x.slots, code);
          return `<div class="sb-sec ${x.sec === it.sec ? "on" : ""} ${cl.length ? "clash" : ""}" style="--c:${colorOf(code)}" data-popsec="${x.sec}"><span class="sb-sec-no">§${esc(x.sec)}</span>
            <span class="sb-sec-info"><div class="sb-sec-prof">${esc(x.instructor || "TBA")}</div><div class="sb-sec-time"><i class="dot d-${x.conf}"></i>${esc(fmtSlots(x.slots))}${cl.length ? " · ⚠ " + esc(cl.join(", ")) : ""}</div></span>
            <span class="sb-sec-act">${x.sec === it.sec ? "✓" : "Pick"}</span></div>`;
        }).join("")}</div>` : ""}
        ${c.prereqRaw ? `<div class="why prereq">🔒 <b>Prerequisite:</b> ${esc(c.prereqRaw)}</div>` : ""}
        ${s.remarks ? `<div class="why prereq">📝 ${esc(s.remarks)}</div>` : ""}
        <div class="acts"><button type="button" class="sb-btn" id="sbEditTime">✎ ${slots.length ? "Fix time" : "Set time"}</button><button type="button" class="sb-btn sb-btn-danger" id="sbRemove">Remove</button></div>`;
    }
    pop.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><h4>${esc(c.code)} · ${esc(c.title)}</h4>
      <div class="sub">§${esc(it.sec)} · ${esc(s.instructor || "Instructor TBA")}</div></div><button type="button" class="sb-link" id="sbPopX" aria-label="Close">✕</button></div>${body}`;
    pop.hidden = false;
    const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    let x = r.right + 10, y = r.top;
    if (x + pw > innerWidth - 12) x = r.left - pw - 10;
    if (x < 12) x = Math.max(12, Math.min(innerWidth - pw - 12, r.left));
    if (y + ph > innerHeight - 12) y = Math.max(12, innerHeight - ph - 12);
    pop.style.left = x + "px"; pop.style.top = y + "px";
    $("sbPopX").onclick = closePop;
    if (editing) {
      $("sbAddSlot").onclick = () => { $("sbSlotRows").insertAdjacentHTML("beforeend", slotRow({ day: "Mon", start: "09:00", end: "10:30", room: "" })); };
      $("sbSlotRows").onclick = (e) => { const b = e.target.closest("[data-delslot]"); if (b) b.parentElement.remove(); };
      $("sbCancelEdit").onclick = () => openPop(code, anchor);
      if ($("sbResetSlots")) $("sbResetSlots").onclick = () => { ensureMine(); delete plan().items.find((x) => x.code === code).slots; save(); renderAll(); closePop(); toast("Back to predicted time"); };
      $("sbSaveSlots").onclick = () => {
        const out = [...$("sbSlotRows").children].map((rw) => ({ day: rw.querySelector("select").value, start: rw.querySelectorAll("input")[0].value, end: rw.querySelectorAll("input")[1].value, room: rw.querySelectorAll("input")[2].value.trim() }))
          .filter((x) => x.start && x.end && toMin(x.end) > toMin(x.start));
        ensureMine(); plan().items.find((x) => x.code === code).slots = out; save(); renderAll(); closePop(); toast("Time saved");
      };
    } else {
      $("sbRemove").onclick = () => removeCourse(code);
      $("sbEditTime").onclick = () => openPop(code, anchor, true);
      pop.querySelectorAll("[data-popsec]").forEach((el) => el.onclick = () => { addSection(code, el.dataset.popsec); const a = document.querySelector(`[data-block="${code}"]`) || anchor; openPop(code, a); });
    }
  }
  function slotRow(s) {
    return `<div class="sb-slot-edit"><select>${DAYS.slice(0, 6).map((d) => `<option ${d === s.day ? "selected" : ""}>${d}</option>`).join("")}</select>
      <input type="time" value="${esc(s.start)}" step="900"><input type="time" value="${esc(s.end)}" step="900"><input type="text" value="${esc(s.room || "")}" placeholder="Room"><button type="button" data-delslot title="Remove">✕</button></div>`;
  }
  document.addEventListener("mousedown", (e) => {
    const pop = $("sbPop");
    if (!pop.hidden && !pop.contains(e.target) && !e.target.closest("[data-block],[data-pick]")) closePop();
  });

  /* ================= modal ================= */
  function modal(html) { const m = $("sbModal"); m.innerHTML = `<div class="sb-modal-box" role="dialog" aria-modal="true"><button type="button" class="sb-modal-x" data-close aria-label="Close">✕</button>${html}</div>`; m.hidden = false; m.querySelector("[data-close]").onclick = closeModal; return m; }
  function closeModal() { const m = $("sbModal"); m.hidden = true; m.innerHTML = ""; }
  $("sbModal").addEventListener("mousedown", (e) => { if (e.target.id === "sbModal") closeModal(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closePop(); closeModal(); }
    if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $("sbQ").focus(); }
  });

  /* share link */
  $("sbShareBtn").onclick = async () => {
    const p = plan();
    if (!p.items.length) { toast("Add some courses first"); return; }
    const url = shareUrl(p), c = credits(p);
    const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);
    const ok = await copy(url);
    modal(`<h2>🔗 Share “${esc(p.name)}”</h2><p class="muted">${ok ? "Link copied to your clipboard. " : ""}Anyone who opens it sees this exact timetable and can save their own copy.</p>
      <input type="text" readonly value="${esc(url)}" id="sbShareUrl">
      <div class="sb-share-preview"><span style="font-size:26px">🗓️</span><div><b>${esc(p.name)}</b> · ${esc(TERM.label)}<br><span class="muted small">${p.items.length} courses · ${cr(c.tot)} credits · ${esc(p.items.map((x) => x.code).join(", "))}</span></div></div>
      ${local ? `<p class="small muted" style="margin-top:12px">ℹ️ This site is running on your own computer (${esc(location.host)}), so the link only opens here. Friends can still use the <b>plan code</b> below with Import, or you can host the site to share links.</p>` : ""}
      <p class="small muted" style="margin:10px 0 0">Plan code (paste into <b>Import</b>):</p>
      <input type="text" readonly value="${esc(encodePlan(p))}" id="sbShareCode">
      <div class="acts"><button type="button" class="sb-btn" id="sbCopyCode">Copy code</button><button type="button" class="sb-btn" id="sbCopyUrl">Copy link</button><button type="button" class="sb-btn sb-btn-primary" id="sbDone">Done</button></div>`);
    $("sbShareUrl").onclick = (e) => e.target.select();
    $("sbShareCode").onclick = (e) => e.target.select();
    $("sbCopyUrl").onclick = async () => { toast((await copy(url)) ? "Link copied" : "Copy failed — select and copy manually"); };
    $("sbCopyCode").onclick = async () => { toast((await copy(encodePlan(p))) ? "Code copied" : "Copy failed"); };
    $("sbDone").onclick = closeModal;
  };

  /* import */
  $("sbImportBtn").onclick = () => {
    modal(`<h2>📥 Import a plan</h2><p class="muted">Paste a plan link, a plan code, or even a list of course codes (e.g. “CSE203 §01, BE202a”).</p>
      <textarea id="sbImportTxt" rows="5" placeholder="https://…/schedule.html#p=…"></textarea><div class="err" id="sbImportErr"></div>
      <div class="acts"><button type="button" class="sb-btn" id="sbImportPaste">📋 Paste from clipboard</button><button type="button" class="sb-btn" id="sbImportCancel">Cancel</button><button type="button" class="sb-btn sb-btn-primary" id="sbImportGo">Import as new plan</button></div>`);
    $("sbImportTxt").focus();
    $("sbImportCancel").onclick = closeModal;
    $("sbImportPaste").onclick = async () => { try { $("sbImportTxt").value = await navigator.clipboard.readText(); } catch (e) { $("sbImportErr").textContent = "Clipboard blocked — press Ctrl+V in the box."; } };
    $("sbImportGo").onclick = () => {
      try {
        const p = parseImport($("sbImportTxt").value);
        const mine = { ...newPlan(p.name), items: p.items, note: p.note || "" };
        if (store.plans.some((x) => x.name === mine.name)) mine.name = mine.name + " (imported)";
        shared = null; history.replaceState(null, "", location.pathname);
        store.plans.push(mine); store.active = mine.id; save(); closeModal(); renderAll();
        toast(`Imported “${mine.name}” · ${mine.items.length} courses`);
      } catch (e) { $("sbImportErr").textContent = e.message === "bad" ? "That code isn't valid." : e.message; }
    };
  };

  /* copy as text */
  function planText(p) {
    const c = credits(p);
    const lines = [`📅 ${p.name} — ${TERM.label} (${cr(c.tot)} credits)`];
    p.items.forEach((it) => {
      const co = COURSES[it.code], s = findSec(it.code, it.sec) || {}, sl = slotsOf(it);
      lines.push(`• ${co.code} §${it.sec} ${co.title} (${cr(co.credits)} cr) — ${s.instructor || "TBA"}; ${sl.length ? sl.map((x) => fmtSlot(x) + (x.room ? " " + x.room : "")).join(", ") : "time TBA"}`);
    });
    if (p.note) lines.push("", "📝 " + p.note);
    lines.push("", "Open this plan: " + shareUrl(p));
    return lines.join("\n");
  }
  $("sbCopyBtn").onclick = async () => {
    const p = plan(); if (!p.items.length) { toast("Add some courses first"); return; }
    toast((await copy(planText(p))) ? "Plan copied as text — paste it anywhere" : "Copy failed");
  };

  /* ================= image export (drawn on a canvas, no libraries) ================= */
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function fit(ctx, text, w) { if (ctx.measureText(text).width <= w) return text; while (text.length > 1 && ctx.measureText(text + "…").width > w) text = text.slice(0, -1); return text + "…"; }
  function mix(hex, a) { const n = parseInt(hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255; return `rgba(${r},${g},${b},${a})`; }
  function drawImage(p, dark) {
    const T = dark ? { bg: "#0b0e14", card: "#131721", line: "#242a37", line2: "#1c212c", fg: "#eef1f7", fg2: "#c8cfdc", mu: "#8a93a6", head: "#181d29" }
      : { bg: "#f4f5f8", card: "#ffffff", line: "#e2e8f0", line2: "#eef2f6", fg: "#0f172a", fg2: "#334155", mu: "#64748b", head: "#f8f9fc" };
    const ev = []; p.items.forEach((it) => slotsOf(it).forEach((s) => ev.push({ it, s })));
    const days = DAYS.slice(0, 5); if (ev.some((e) => e.s.day === "Sat")) days.push("Sat");
    let h0 = 9, h1 = 18; ev.forEach((e) => { h0 = Math.min(h0, Math.floor(toMin(e.s.start) / 60)); h1 = Math.max(h1, Math.ceil(toMin(e.s.end) / 60)); });
    const W = 1400, pad = 48, tw = 64, top = 150, hh = 44, rowH = 56, gridH = (h1 - h0) * rowH;
    const legendRows = Math.ceil(p.items.length / 2), legendH = p.items.length ? 40 + legendRows * 54 : 0;
    const H = top + hh + gridH + 30 + legendH + 70;
    const cv = document.createElement("canvas"), sc = 2; cv.width = W * sc; cv.height = H * sc;
    const ctx = cv.getContext("2d"); ctx.scale(sc, sc);
    const F = (w, s) => `${w} ${s}px Inter, "Segoe UI", "Malgun Gothic", system-ui, sans-serif`;
    // background
    ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);
    const gr = ctx.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, "#3b5bfd"); gr.addColorStop(1, "#7c4dff");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, 8);
    // header
    rr(ctx, pad, 40, 48, 48, 13); ctx.fillStyle = gr; ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = F(800, 24); ctx.textAlign = "center"; ctx.fillText("D", pad + 24, 73); ctx.textAlign = "left";
    ctx.fillStyle = T.fg; ctx.font = F(800, 32); ctx.fillText(fit(ctx, p.name, 700), pad + 66, 70);
    ctx.fillStyle = T.mu; ctx.font = F(500, 17); ctx.fillText(`${TERM.label} · DGIST`, pad + 66, 96);
    const c = credits(p);
    ctx.textAlign = "right"; ctx.fillStyle = T.fg; ctx.font = F(800, 40); ctx.fillText(cr(c.tot), W - pad, 74);
    ctx.fillStyle = T.mu; ctx.font = F(600, 16); ctx.fillText(`credits · ${p.items.length} courses · ${cr(c.hours)} h/week`, W - pad, 98); ctx.textAlign = "left";
    // grid card
    const gx = pad, gy = top, gw = W - pad * 2, dw = (gw - tw) / days.length;
    rr(ctx, gx, gy, gw, hh + gridH, 18); ctx.fillStyle = T.card; ctx.fill(); ctx.strokeStyle = T.line; ctx.lineWidth = 1; ctx.stroke();
    ctx.save(); rr(ctx, gx, gy, gw, hh + gridH, 18); ctx.clip();
    ctx.fillStyle = T.head; ctx.fillRect(gx, gy, gw, hh);
    ctx.fillStyle = T.line; ctx.fillRect(gx, gy + hh, gw, 1);
    ctx.font = F(700, 15); ctx.textAlign = "center";
    days.forEach((d, i) => { ctx.fillStyle = T.fg2; ctx.fillText(DAY_FULL[d], gx + tw + dw * i + dw / 2, gy + 28); ctx.fillStyle = T.line2; ctx.fillRect(gx + tw + dw * i, gy, 1, hh + gridH); });
    for (let hr = h0; hr <= h1; hr++) {
      const y = gy + hh + (hr - h0) * rowH;
      ctx.fillStyle = T.line2; ctx.fillRect(gx + tw, y, gw - tw, 1);
      if (hr < h1) { ctx.fillStyle = T.mu; ctx.font = F(500, 13); ctx.textAlign = "right"; ctx.fillText(String(hr).padStart(2, "0") + ":00", gx + tw - 10, y + 16); }
    }
    ctx.textAlign = "left";
    ev.forEach((e) => {
      const di = days.indexOf(e.s.day); if (di < 0) return;
      const col = colorOf(e.it.code), co = COURSES[e.it.code];
      const x = gx + tw + dw * di + 4, y = gy + hh + ((toMin(e.s.start) - h0 * 60) / 60) * rowH + 2, w = dw - 8, h = ((toMin(e.s.end) - toMin(e.s.start)) / 60) * rowH - 4;
      const lanes = ev.filter((o) => o !== e && overlap(o.s, e.s));
      let xx = x, ww = w;
      if (lanes.length) { const grp = [e, ...lanes].sort((a, b) => a.it.code.localeCompare(b.it.code)); const k = grp.indexOf(e); ww = w / grp.length; xx = x + ww * k; }
      rr(ctx, xx, y, ww - 2, h, 10); ctx.fillStyle = dark ? mix(col, 0.22) : mix(col, 0.14); ctx.fill();
      ctx.strokeStyle = lanes.length ? "#e03131" : mix(col, 0.5); ctx.lineWidth = lanes.length ? 2 : 1; ctx.stroke();
      ctx.save(); rr(ctx, xx, y, ww - 2, h, 10); ctx.clip(); ctx.fillStyle = col; ctx.fillRect(xx, y, 5, h);
      const tx = xx + 13, maxw = ww - 22;
      ctx.fillStyle = T.fg; ctx.font = F(800, 15); ctx.fillText(fit(ctx, co.code, maxw), tx, y + 21);
      if (h > 44) { ctx.fillStyle = T.fg2; ctx.font = F(500, 13); ctx.fillText(fit(ctx, co.title, maxw), tx, y + 39); }
      if (h > 62) { ctx.fillStyle = T.mu; ctx.font = F(500, 12.5); ctx.fillText(fit(ctx, `${e.s.start}–${e.s.end}${e.s.room ? " · " + e.s.room : ""}`, maxw), tx, y + 57); }
      ctx.restore();
    });
    ctx.restore();
    // legend
    let ly = gy + hh + gridH + 30;
    if (p.items.length) {
      ctx.fillStyle = T.mu; ctx.font = F(700, 13); ctx.fillText("COURSES", pad, ly + 14); ly += 30;
      const colW = (W - pad * 2 - 20) / 2;
      p.items.forEach((it, i) => {
        const co = COURSES[it.code], s = findSec(it.code, it.sec) || {}, sl = slotsOf(it);
        const x = pad + (i % 2) * (colW + 20), y = ly + Math.floor(i / 2) * 54;
        rr(ctx, x, y, colW, 46, 12); ctx.fillStyle = T.card; ctx.fill(); ctx.strokeStyle = T.line; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = colorOf(it.code); rr(ctx, x + 12, y + 15, 16, 16, 5); ctx.fill();
        ctx.fillStyle = T.fg; ctx.font = F(700, 14.5); const head = `${co.code} §${it.sec}  ${co.title}`; ctx.fillText(fit(ctx, head, colW - 110), x + 40, y + 21);
        ctx.fillStyle = T.mu; ctx.font = F(500, 12.5); ctx.fillText(fit(ctx, `${s.instructor || "TBA"} · ${sl.length ? sl.map(fmtSlot).join(", ") : "time TBA"}`, colW - 60), x + 40, y + 38);
        ctx.textAlign = "right"; ctx.fillStyle = T.fg2; ctx.font = F(700, 14); ctx.fillText(cr(co.credits) + " cr", x + colW - 14, y + 21); ctx.textAlign = "left";
      });
    }
    ctx.fillStyle = T.mu; ctx.font = F(500, 13);
    ctx.fillText("Made with DGIST Planner · courses from the official Offered Courses list · times predicted from past semesters", pad, H - 30);
    return cv;
  }
  $("sbImageBtn").onclick = () => {
    const p = plan(); if (!p.items.length) { toast("Add some courses first"); return; }
    let dark = document.documentElement.getAttribute("data-theme") === "dark" || (!document.documentElement.getAttribute("data-theme") && matchMedia("(prefers-color-scheme: dark)").matches);
    const show = () => {
      const cv = drawImage(p, dark), url = cv.toDataURL("image/png");
      modal(`<h2>🖼️ Save as image</h2><p class="muted">A clean picture of your week — great for sending in a chat.</p>
        <img src="${url}" alt="Timetable preview" style="width:100%;border-radius:12px;border:1px solid var(--line);margin:8px 0 14px">
        <div class="acts"><button type="button" class="sb-btn" id="sbImgTheme">${dark ? "☀️ Light version" : "🌙 Dark version"}</button>
          <button type="button" class="sb-btn" id="sbImgCopy">📋 Copy image</button><button type="button" class="sb-btn sb-btn-primary" id="sbImgDl">⬇ Download PNG</button></div>`);
      $("sbModal").querySelector(".sb-modal-box").style.width = "820px";
      $("sbImgTheme").onclick = () => { dark = !dark; show(); };
      $("sbImgDl").onclick = () => { const a = document.createElement("a"); a.href = url; a.download = `${p.name.replace(/[^\w가-힣 -]+/g, "").trim() || "plan"} - ${TERM.label}.png`; a.click(); toast("Image downloaded"); };
      $("sbImgCopy").onclick = () => cv.toBlob(async (b) => {
        try { await navigator.clipboard.write([new ClipboardItem({ "image/png": b })]); toast("Image copied — paste it into any chat"); }
        catch (e) { toast("Your browser blocked image copy — use Download"); }
      });
    };
    show();
  };

  /* ================= theme ================= */
  $("sbThemeBtn").onclick = () => {
    const order = ["system", "light", "dark"];
    let t = "system"; try { t = localStorage.getItem(THEME) || "system"; } catch (e) { /* ignore */ }
    t = order[(order.indexOf(t) + 1) % 3];
    try { localStorage.setItem(THEME, t); } catch (e) { /* ignore */ }
    if (t === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", t);
    toast({ system: "🖥️ System theme", light: "☀️ Light theme", dark: "🌙 Dark theme" }[t]);
  };

  /* ================= filters ================= */
  let qT;
  $("sbQ").addEventListener("input", (e) => { clearTimeout(qT); qT = setTimeout(() => { ui.q = e.target.value.trim(); renderCatalog(); }, 90); });
  $("sbCatChips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]"); if (!b) return;
    ui.cat = b.dataset.cat; document.querySelectorAll("#sbCatChips .sb-chip").forEach((x) => x.classList.toggle("on", x === b)); renderCatalog();
  });
  $("sbTrack").onchange = (e) => { ui.track = e.target.value; renderCatalog(); };
  $("sbSort").onchange = (e) => { ui.sort = e.target.value; renderCatalog(); };
  $("sbFits").onchange = (e) => { ui.fits = e.target.checked; renderCatalog(); };
  $("sbEng").onchange = (e) => { ui.eng = e.target.checked; renderCatalog(); };

  function renderAll() { renderPlans(); renderShared(); renderCatalog(); renderGrid(null); renderSide(); }

  function readHash() {
    const m = location.hash.match(/[#&]p=([A-Za-z0-9_-]+)/);
    if (!m) return;
    try { shared = decodePlan(m[1]); if (shared.term && shared.term !== TERM.id) toast(`This plan was made for ${shared.term} — showing what still applies`); }
    catch (e) { shared = null; toast("That plan link is broken"); }
  }
  window.addEventListener("hashchange", () => { readHash(); renderAll(); });

  /* ================= boot ================= */
  fetch("next-semester.json", { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => {
    DATA = d; TERM = d.term;
    d.courses.forEach((c) => { COURSES[c.code] = c; });
    const s = d.stats;
    $("sbTermLine").textContent = `${TERM.label} · ${d.courses.filter((c) => !c.research).length} courses offered`;
    $("sbVerified").title = `All ${s.sections} sections are in the official list (${d.source}). Times: ${s.high} same-prof matches, ${s.medium} likely, ${s.low} rough, ${s.tba} TBA.`;
    document.title = `Schedule builder · ${TERM.label}`;
    const tracks = [...new Set(d.courses.flatMap((c) => c.tracks.map((t) => t.name)))].sort();
    $("sbTrack").innerHTML = `<option value="">All tracks</option>` + tracks.map((t) => `<option>${esc(t)}</option>`).join("");
    load(); readHash(); renderAll();
  }).catch((e) => {
    $("sbList").innerHTML = `<div class="sb-empty"><span class="big">⚠️</span>Couldn't load next-semester.json (${esc(e.message)}).<br>Run <code>python scripts/build_next_semester.py</code>.</div>`;
  });
})();
