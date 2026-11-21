/* DGIST Course Planner — "Roadmap" tab (agent-b): roadmap() as one column per term. Needs data.js loaded first. */
(function () {
  "use strict";
  const P = window.Planner, S = window.PlannerShared;
  if (!S) return;
  const esc = S.esc;
  const BUCKET = { bsci: "Basic science", beng: "Basic eng.", beng_el: "Basic eng. elective", hss: "HSS", eng: "English", track: "Track",
    track2: "2nd track", conv: "Convergence", ugrp: "UGRP", urp: "URP", intern: "Internship", adv: "Advanced", basic: "Basic" };
  let startId = null, lastTarget = null, terms = 10;

  const el = S.tab("roadmap", "Roadmap", render);

  function render(c) {
    // follow the sidebar "Plan for term" unless the user picked another start here
    if (c.term.id !== lastTarget || !c.terms.some((t) => t.id === startId)) { startId = c.term.id; lastTarget = c.term.id; }
    const start = c.terms.find((t) => t.id === startId) || c.term;
    let rm, err = null;
    // in-progress semester counts as taken for planning (planDone / planProfile from app.js)
    const pDone = c.planDone || c.done, pProf = c.planProfile || c.profile;
    try { rm = P.roadmap(c.data, c.cat, pProf, pDone, c.extra, start, terms); } catch (e) { err = e; }
    const ev0 = P.evaluate(c.data, c.cat, pProf, pDone, c.extra);

    let body;
    if (err) body = `<p class="bad">roadmap() failed: ${esc(err.message)}</p>`;
    else if (!rm.terms.length) body = ev0.graduated ? `<p>All requirements are already met. 🎓</p>` : `<p class="muted">Nothing can be planned from this term.</p>`;
    else {
      let cum = ev0.totals.total;
      body = `<div class="rm-legend"><span><i style="background:var(--s0)"></i>Track</span><span><i style="background:var(--s1)"></i>Basic science</span><span><i style="background:var(--s5)"></i>Basic engineering</span><span><i style="background:var(--s2)"></i>HSS / English</span><span><i style="background:var(--s3)"></i>Convergence</span><span><i style="background:var(--s4)"></i>Research / internship</span></div><div class="rm-cols">` + rm.terms.map((t) => {
        cum += t.credits;
        const over = t.credits > c.profile.maxCredits;
        const items = t.picks.map((p) => {
          const pred = p.pred || { status: "unknown" };
          const where = p.section && p.section.slots && p.section.slots.length
            ? p.section.slots.map((s) => `${s.day} ${s.start} ${s.room}`).join(", ") : "";
          return `<div class="rm-item bk-${esc(p.bucket || "")}" title="${esc((p.reasons || []).join(" · "))}">
            <div class="rm-top"><span><strong>${esc(p.code)}</strong> <span class="muted">${p.c.credits} cr</span></span>${S.statusBadge(pred)}</div>
            <div>${esc(p.c.title)}</div>
            <div class="bk">${esc(BUCKET[p.bucket] || p.bucket || "")}${where ? ` · <span style="text-transform:none">${esc(where)}</span>` : ""}</div></div>`;
        }).join("");
        const pct = Math.min(100, Math.round((cum / 130) * 100));
        return `<div class="rm-col ${over ? "over" : ""} ${(t.term.season === "summer" || t.term.season === "winter") ? "rm-season" : ""}">
          <h3>${esc(t.term.label)}</h3>
          <div class="rm-meta"><span>Year ${t.grade}</span><span class="rm-cr num">${t.credits} cr</span></div>
          ${items || `<div class="muted small">no courses</div>`}
          <div class="rm-cum"><div class="bar-label"><span>after this term</span><span class="num">${cum} / 130</span></div><div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div></div>
        </div>`;
      }).join("") + `</div>`;

      const f = rm.final;
      const missing = f.needs.filter((n) => !n.met);
      const shortCr = f.credits.filter((x) => !x.met);
      body += f.graduated
        ? `<p class="small"><span class="badge ok">Graduates after ${esc(rm.terms[rm.terms.length - 1].term.label)}</span> · ${rm.terms.length} term${rm.terms.length === 1 ? "" : "s"}, ${f.totals.total} cr total.</p>`
        : `<div class="conflicts small"><strong>Not finished within ${rm.terms.length} terms.</strong>
            ${shortCr.length ? `<div>Credits short: ${shortCr.map((x) => `${esc(x.label)} ${x.have}/${x.need}`).join(", ")}</div>` : ""}
            ${missing.length ? `<div>Still missing: ${missing.map((n) => esc(n.label)).join(", ")}</div>` : ""}
            <div class="muted">Courses that never appear in the loaded tables can't be scheduled; raise max credits or check the Next term tab's "unlikely" list.</div></div>`;
    }

    const startOpts = c.terms;
    el.innerHTML = `<section class="card">
      <div class="row-between"><h2>Roadmap to graduation</h2><span class="badge">${ev0.totals.total} / 130 cr now</span></div>
      <div class="controls">
        <label>Start term <select id="rmStart">${startOpts.map((t) => `<option value="${esc(t.id)}" ${t.id === start.id ? "selected" : ""}>${esc(t.label)}</option>`).join("")}</select></label>
        <label>Max terms <input id="rmTerms" type="number" min="1" max="14" value="${terms}"></label>
        <span class="small muted">Track: ${esc(c.data.tracks[c.profile.track] ? c.data.tracks[c.profile.track].short : c.profile.track)}${c.profile.track2 && c.profile.track2Mode !== "none" ? ` + ${esc(c.profile.track2Mode)} ${esc(c.data.tracks[c.profile.track2] ? c.data.tracks[c.profile.track2].short : c.profile.track2)}` : ""} · up to ${c.profile.maxCredits} cr/term · regular semesters only</span>
      </div>
      ${body}
      <p class="small muted">Each term assumes all earlier picks are passed. Availability is predicted from past tables of the same season; hover a course for the reasons.</p>
    </section>`;
    el.querySelector("#rmStart").addEventListener("change", (e) => { startId = e.target.value; render(S.ctx()); });
    el.querySelector("#rmTerms").addEventListener("change", (e) => { terms = Math.max(1, Math.min(14, +e.target.value || 10)); render(S.ctx()); });
  }
})();
