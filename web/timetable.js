/* DGIST Course Planner — "Rooms" tab (agent-b): roomForecast() for a term grouped by room,
   plus per-course time/room stability from regularity(). Needs data.js loaded first. */
(function () {
  "use strict";
  const P = window.Planner, S = window.PlannerShared;
  if (!S) return;
  const esc = S.esc;
  const ui = { termId: null, lastTarget: null, minProb: 0.3, room: "", building: "", course: "" };

  const el = S.tab("rooms", "Rooms", render);

  const building = (room) => (room.match(/^[A-Z]+\d*/) || ["?"])[0];
  const meter = (n, d) => {
    const f = d ? n / d : 0, cls = f >= 0.99 ? "" : f >= 0.5 ? "mid" : "low";
    return `<span class="meter ${cls}"><i style="width:${Math.round(f * 100)}%"></i></span>`;
  };

  function render(c) {
    if (c.term.id !== ui.lastTarget || !c.terms.some((t) => t.id === ui.termId)) { ui.termId = c.term.id; ui.lastTarget = c.term.id; }
    const term = c.terms.find((t) => t.id === ui.termId);
    let fc, err = null;
    try { fc = P.roomForecast(c.cat, term, { minProb: ui.minProb }); } catch (e) { err = e; }

    el.innerHTML = `<section class="card cmp-card" id="cmHost"></section>
    <section class="card">
      <div class="row-between"><h2>Room forecast: ${esc(term.label)}</h2><span id="rfCount" class="badge"></span></div>
      <div class="controls">
        <label>Term <select id="rfTerm">${S.termOptions(c, ui.termId)}</select></label>
        <label>Building <select id="rfBld"></select></label>
        <label>Room / course filter <input id="rfRoom" type="search" placeholder="E7-233, CSE201…" value="${esc(ui.room)}"></label>
        <label>Min. probability <select id="rfProb">${[0.3, 0.5, 0.75, 1].map((p) => `<option value="${p}" ${p === ui.minProb ? "selected" : ""}>${p === 1 ? "confirmed only" : "≥ " + p * 100 + "%"}</option>`).join("")}</select></label>
      </div>
      <div id="rfBody"></div>
    </section>
    <section class="card">
      <h2>Time &amp; room stability by course</h2>
      <p class="small muted">From all loaded tables: how many terms the course ran, and in how many of them it used its most common room and start time.</p>
      <div class="controls"><label style="flex:1">Course <input id="rgQ" type="search" placeholder="code or title" value="${esc(ui.course)}"></label></div>
      <div id="rgBody" class="table-wrap"></div>
    </section>`;

    // campus map with floors + walking directions (campus-map.js); keeps its zoom/route across re-renders
    if (window.CampusMap) { try { window.CampusMap.mount(el.querySelector("#cmHost"), c, fc); } catch (e) { console.error(e); } }
    else el.querySelector("#cmHost").remove();
    if (err) el.querySelector("#rfBody").innerHTML = `<p class="bad">roomForecast() failed: ${esc(err.message)}</p>`;
    else drawRooms(c, fc);
    drawRegularity(c);

    el.querySelector("#rfTerm").addEventListener("change", (e) => { ui.termId = e.target.value; render(S.ctx()); });
    el.querySelector("#rfProb").addEventListener("change", (e) => { ui.minProb = +e.target.value; render(S.ctx()); });
    el.querySelector("#rfBld").addEventListener("change", (e) => { ui.building = e.target.value; drawRooms(c, fc); });
    let t1, t2;
    el.querySelector("#rfRoom").addEventListener("input", (e) => { clearTimeout(t1); t1 = setTimeout(() => { ui.room = e.target.value.trim(); drawRooms(c, fc); }, 150); });
    el.querySelector("#rgQ").addEventListener("input", (e) => { clearTimeout(t2); t2 = setTimeout(() => { ui.course = e.target.value.trim(); drawRegularity(c); }, 150); });
  }

  function drawRooms(c, fc) {
    if (!fc) return;
    const all = Object.keys(fc.rooms).sort();
    const blds = [...new Set(all.map(building))].sort();
    if (ui.building && !blds.includes(ui.building)) ui.building = "";
    el.querySelector("#rfBld").innerHTML = `<option value="">all (${blds.length})</option>` + blds.map((b) => `<option ${b === ui.building ? "selected" : ""}>${esc(b)}</option>`).join("");
    const q = ui.room.toLowerCase();
    const rooms = all.filter((r) => (!ui.building || building(r) === ui.building) &&
      (!q || r.toLowerCase().includes(q) || fc.rooms[r].some((x) => x.code.toLowerCase().includes(q) || (x.title || "").toLowerCase().includes(q))));
    const nSlots = rooms.reduce((s, r) => s + fc.rooms[r].length, 0);
    el.querySelector("#rfCount").textContent = `${rooms.length} rooms · ${nSlots} slots`;

    const doneCodes = c.done;
    const html = rooms.map((r) => {
      const list = fc.rooms[r];
      const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
      if (list.some((x) => x.day === "Sat")) days.push("Sat");
      // overlapping bookings in the same room = the forecast is unsure which one gets it
      const clash = new Set();
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.day === b.day && a.code !== b.code && P.toMin(a.start) < P.toMin(b.end) && P.toMin(b.start) < P.toMin(a.end)) { clash.add(i); clash.add(j); }
      }
      const hrs = list.reduce((s, x) => s + (P.toMin(x.end) - P.toMin(x.start)) / 60, 0);
      const cols = days.map((d) => `<div><b>${d}</b>` + list.map((x, i) => x.day !== d ? "" :
        `<div class="room-slot c${hash(x.code) % 8} ${clash.has(i) ? "clash" : ""} ${x.status !== "confirmed" ? "dim" : ""}"
          title="${esc(`${x.code} §${x.sec} ${x.title}\n${x.instructor || ""}\n${x.day} ${x.start}–${x.end}\n${x.status} ${Math.round(x.prob * 100)}%${x.basis ? " · from " + x.basis : ""}${clash.has(i) ? "\noverlaps another course in this room" : ""}`)}">
          <strong>${esc(x.code)}</strong>${doneCodes.has(x.code) ? " ✓" : ""}<br>${esc(x.start)}–${esc(x.end)}</div>`).join("") + `</div>`).join("");
      return `<div class="room"><h3><span>${esc(r)}${window.CampusMap ? `<button type="button" class="cmp-pin-btn" data-cmp-room="${esc(r)}" title="Show ${esc(r)} on the campus map">📍</button>` : ""}</span><span class="muted small">${hrs.toFixed(1)} h/wk</span></h3>
        <div class="room-week" style="--days:${days.length}">${cols}</div></div>`;
    }).join("");

    const unpl = fc.unplaced.filter((u) => !q || u.code.toLowerCase().includes(q) || (u.title || "").toLowerCase().includes(q));
    el.querySelector("#rfBody").innerHTML = (html ? `<div class="rooms">${html}</div>` : `<p class="muted">No rooms match.</p>`) +
      `<p class="small muted">Solid = confirmed (table for this term is loaded); dashed = predicted from the last same-season table. Red outline = two courses predicted in the same room at the same time.</p>` +
      (unpl.length ? `<details><summary>Expected to run, no time/room data <span class="muted">(${unpl.length})</span></summary><div class="mini-list">` +
        unpl.map((u) => `<div class="mini"><strong>${esc(u.code)}</strong> ${esc(u.title)} ${S.statusBadge(u)}</div>`).join("") + `</div></details>` : "");
  }

  function drawRegularity(c) {
    const q = ui.course.toLowerCase();
    const rows = Object.values(c.cat.courses)
      .filter((x) => !x.pseudo && Object.keys(x.offerings || {}).length && !(c.cat.canonicalOf && c.cat.canonicalOf(x.code) !== x.code))
      .filter((x) => !q || x.code.toLowerCase().includes(q) || (x.title || "").toLowerCase().includes(q))
      .sort((a, b) => a.code.localeCompare(b.code));
    const shown = rows.slice(0, 80);
    const body = shown.map((x) => {
      const r = P.regularity(c.cat, x.code);
      if (!r) return "";
      const seasons = Object.keys(x.offerings).map((id) => (c.cat.semesters.find((s) => s.id === id) || { label: id }).label).join(", ");
      return `<tr><td><strong>${esc(x.code)}</strong><div class="small">${esc(x.title)}</div></td>
        <td class="small">${esc(seasons)}</td>
        <td>${r.room ? `${meter(r.roomTerms, r.terms)}<span class="num">${esc(r.room)}</span> <span class="muted small">${r.roomTerms}/${r.terms}</span>` : `<span class="muted">—</span>`}</td>
        <td>${r.time ? `${meter(r.timeTerms, r.terms)}<span class="num">${esc(r.time)}</span> <span class="muted small">${r.timeTerms}/${r.terms}</span>` : `<span class="muted">—</span>`}</td></tr>`;
    }).join("");
    el.querySelector("#rgBody").innerHTML = shown.length
      ? `<table class="picks"><thead><tr><th>Course</th><th>Ran in</th><th>Usual room</th><th>Usual start</th></tr></thead><tbody>${body}</tbody></table>` +
        (rows.length > shown.length ? `<p class="small muted">Showing ${shown.length} of ${rows.length}; type to narrow down.</p>` : "") +
        (c.cat.semesters.length < 3 ? `<p class="small muted">Only ${c.cat.semesters.length} table(s) loaded, so stability is based on few terms. Add older tables in the Data tab.</p>` : "")
      : `<p class="muted">No matching course with timetable data.</p>`;
  }

  function hash(s) { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; }
})();
