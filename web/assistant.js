/* DGIST Course Planner — "Assistant" tab (agent-b).
   The student writes a goal ("I also want to become a semiconductor specialist") and gets courses + actions.
   Smart mode: POST {PLANNER_API_BASE}/api/assistant (agent-a backend, Claude) →
     { reply: string, actions: [{type:"add"|"remove", code} | {type:"set", field, value}] }.
   Fallback (no backend): local keyword matcher over the catalog — says so honestly. */
(function () {
  "use strict";
  const P = window.Planner, S = window.PlannerShared;
  if (!S) return;
  const esc = S.esc;
  const $ = (id) => document.getElementById(id);
  const API = (window.PLANNER_API_BASE || "") + "/api/assistant";
  const HIST = "dgistPlanner.chat.v1";

  /* interest → title keywords (en / ko / ru) + related tracks (by short name) */
  const TOPICS = [
    { id: "semi", name: "semiconductors", match: /semi|반도체|полупровод|семикон|chip|чип|device|vlsi|silicon/i,
      kw: ["semiconductor", "device", "circuit", "electronic", "vlsi", "solid state", "quantum", "materials", "physics of", "nano", "thin film", "microfab"], tracks: ["EE", "MSE", "PHY"] },
    { id: "ai", name: "AI / machine learning", match: /\bai\b|인공지능|machine|ml\b|deep|ии\b|нейро|нейрон|data|데이터|данн/i,
      kw: ["artificial", "intelligence", "machine learning", "deep", "learning", "data", "vision", "pattern", "optimization", "probab", "statistic"], tracks: ["CSE"] },
    { id: "robot", name: "robotics", match: /robot|로봇|робот|control|제어|mechatron|drone|дрон/i,
      kw: ["robot", "control", "dynamics", "mechan", "kinematic", "sensor", "embedded", "signal"], tracks: ["MECH", "EE", "CSE"] },
    { id: "bio", name: "life science / biotech", match: /bio|생명|био|gene|ген|cell|клет|medic|мед/i,
      kw: ["bio", "cell", "genet", "molecul", "biochem", "protein", "immun"], tracks: ["LS"] },
    { id: "brain", name: "brain science", match: /brain|뇌|мозг|neuro|нейронаук|cognit/i,
      kw: ["brain", "neuro", "cognit", "neural"], tracks: ["BR", "LS"] },
    { id: "energy", name: "energy / chemistry", match: /energ|에너지|энерг|batter|배터리|батар|chem|화학|хим|catal/i,
      kw: ["energy", "battery", "electrochem", "chem", "catal", "polymer", "reaction"], tracks: ["CHEM", "CE", "MSE"] },
    { id: "physics", name: "physics", match: /physic|물리|физик|quantum|квант|optic|оптик/i,
      kw: ["physics", "quantum", "optic", "electromagnet", "mechanics", "thermo", "statistical"], tracks: ["PHY"] },
    { id: "sw", name: "software engineering", match: /software|소프트|програм|developer|разраб|web|app|backend|system/i,
      kw: ["software", "programming", "system", "algorithm", "data structure", "operating", "network", "database", "compiler"], tracks: ["CSE"] },
    { id: "biz", name: "startups / business", match: /startup|창업|стартап|business|бизнес|entrepren|management|менедж/i,
      kw: ["entrepreneur", "startup", "business", "management", "technology management", "innovation"], tracks: [] },
  ];

  let msgs = [];
  try { msgs = JSON.parse(localStorage.getItem(HIST) || "[]"); } catch (e) { msgs = []; }
  const saveHist = () => { try { localStorage.setItem(HIST, JSON.stringify(msgs.slice(-30))); } catch (e) { /* ignore */ } };
  let busy = false, mode = null; // mode: "ai" | "local" (after the first call)

  const el = S.tab("assistant", "Assistant", render);
  el.setAttribute("data-sub", "Tell it what you want to become. It picks courses that fit your plan");

  function render() {
    const examples = ["I also want to become a semiconductor specialist", "I want to work on AI after graduation", "Robotics, but keep my load light", "Which courses could I take in summer?"];
    el.innerHTML = `<section class="card as-card">
      <div class="as-log" id="asLog">${msgs.length ? msgs.map(bubble).join("") : `<div class="as-empty">
          <h2>What do you want to get out of DGIST?</h2>
          <p class="lead">Describe a goal or an interest. The assistant checks prerequisites, what runs next semester and your track rules, then suggests courses you can add with one click.</p>
          <div class="as-ex">${examples.map((x) => `<button type="button" class="as-chip" data-ask="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>`}</div>
      <form class="as-form" id="asForm">
        <textarea id="asIn" rows="2" placeholder="e.g. I want to become a semiconductor specialist too" ${busy ? "disabled" : ""}></textarea>
        <button class="btn btn-lg" type="submit" ${busy ? "disabled" : ""}>${busy ? "Thinking…" : "Ask"}</button>
      </form>
      <div class="as-foot small muted">${mode === "local" ? "Offline mode: the AI is unavailable right now, so this matches keywords in course titles." : mode === "ai" ? "AI answers (Gemini) based on your profile and the course catalog. Double-check before registering." : ""}
        ${msgs.length ? `<button type="button" class="link-btn" id="asClear">Clear chat</button>` : ""}</div>
    </section>`;
    const log = $("asLog"); if (log) log.scrollTop = log.scrollHeight;
    $("asForm").addEventListener("submit", (e) => { e.preventDefault(); const t = $("asIn").value.trim(); if (t) ask(t); });
    $("asIn").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("asForm").requestSubmit(); } });
    const clr = $("asClear"); if (clr) clr.addEventListener("click", () => { msgs = []; saveHist(); render(); });
  }
  el.addEventListener("click", (e) => {
    const a = e.target.closest("[data-ask]"); if (a) return ask(a.dataset.ask);
    const s = e.target.closest("[data-set]"); if (s) { applySet(s.dataset.set, s.dataset.value); s.disabled = true; s.textContent = "✓ Done"; }
    const ad = e.target.closest("button[data-add]"); if (ad) setTimeout(() => { ad.disabled = true; ad.textContent = "✓ Added"; }, 0);
  });

  function bubble(m) {
    if (m.role === "user") return `<div class="as-msg me"><div class="as-b">${esc(m.content)}</div></div>`;
    const acts = (m.actions || []).map((a) => {
      if (a.type === "add") return `<button type="button" class="small-btn" data-add="${esc(a.code)}">+ ${esc(a.code)} to plan</button>`;
      if (a.type === "remove") return `<button type="button" class="small-btn" data-remove="${esc(a.code)}">− ${esc(a.code)}</button>`;
      if (a.type === "set") return `<button type="button" class="small-btn" data-set="${esc(a.field)}" data-value="${esc(a.value)}">${esc(setLabel(a))}</button>`;
      return "";
    }).join("");
    return `<div class="as-msg bot"><div class="as-b">${m.html || esc(m.content).replace(/\n/g, "<br>")}${acts ? `<div class="as-acts">${acts}</div>` : ""}</div></div>`;
  }

  function applySet(field, value) {
    const ids = { track2: "track2", track2Mode: "track2Mode", maxCredits: "maxCredits", intake: "intake", seasonal: "seasonal" };
    const el = $(ids[field]); if (!el) return;
    if (el.type === "checkbox") el.checked = value === true || value === "true";
    else el.value = String(value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function setLabel(a) {
    if (a.label) return a.label;
    const c = S.ctx(), short = (n) => ((c.data.tracks[n] || {}).short || n);
    if (a.field === "track2") return a.value ? `Add ${short(a.value)} as 2nd track` : "Drop the 2nd track";
    if (a.field === "track2Mode") return a.value === "minor" ? "Make it a minor" : a.value === "major" ? "Make it a 2nd major" : "No 2nd track";
    if (a.field === "maxCredits") return `Set ${a.value} credits / semester`;
    if (a.field === "seasonal") return a.value === true || a.value === "true" ? "Plan summer & winter sessions" : "Regular semesters only";
    return `${a.field} → ${a.value}`;
  }

  async function ask(text) {
    if (busy) return;
    msgs.push({ role: "user", content: text }); busy = true; render();
    let ans = null;
    try { ans = await askServer(); mode = "ai"; }
    catch (e) {
      if (e.status === 429) ans = { content: "Too many questions in a short time. Wait a few minutes and ask again." };
      else if (e.status === 502) ans = { ...localAnswer(text), note: "The AI service had a hiccup, so this answer is from the offline matcher." };
      else { ans = localAnswer(text); mode = "local"; }
    }
    if (ans.note) ans.html = `<p class="muted">${esc(ans.note)}</p>` + (ans.html || esc(ans.content || ""));
    msgs.push({ role: "assistant", ...ans });
    busy = false; saveHist(); render();
  }

  async function askServer() {
    const c = S.ctx();
    const plan = [...document.querySelectorAll("#picks [data-remove]")].map((b) => b.dataset.remove);
    const tracks = {}; Object.entries(c.data.tracks).forEach(([n, t]) => { tracks[n] = t.short; });
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", credentials: "omit",
      body: JSON.stringify({ messages: msgs.map((m) => ({ role: m.role, content: m.content })).slice(-12),
        context: { profile: c.profile, done: [...c.done], target: c.term.id, plan, tracks } }) });
    if (!r.ok) { const err = new Error("assistant " + r.status); err.status = r.status; throw err; }
    const j = await r.json();
    if (!j || typeof j.reply !== "string") throw new Error("bad reply");
    return { content: j.reply, actions: Array.isArray(j.actions) ? j.actions.slice(0, 12) : [] };
  }

  /* ---------- offline fallback ---------- */
  function localAnswer(text) {
    const c = S.ctx();
    const topics = TOPICS.filter((t) => t.match.test(text));
    if (/summer|winter|лет|зим|여름|겨울|seasonal/i.test(text)) {
      return { content: "Summer and winter courses aren't in the loaded timetables yet. agent-a is adding them from the DGIST seasonal course list; once they're in, the plan and roadmap will offer them (and internships in summer/winter)." };
    }
    if (!topics.length) {
      return { content: "I couldn't tell which field you mean. Try naming it, e.g. semiconductors, AI, robotics, biotech, brain science, energy, physics, software or startups.", actions: [] };
    }
    const has = P.makeHas(c.cat, c.done);
    const kws = topics.flatMap((t) => t.kw);
    const scored = Object.values(c.cat.courses).filter((x) => !x.pseudo && !has(x.code) && !(c.cat.canonicalOf && c.cat.canonicalOf(x.code) !== x.code)).map((x) => {
      const t = (x.title || "").toLowerCase();
      const hit = kws.filter((k) => t.includes(k)).length;
      return { x, hit };
    }).filter((s) => s.hit).sort((a, b) => b.hit - a.hit || a.x.code.localeCompare(b.x.code));
    const now = [], later = [];
    scored.forEach(({ x }) => {
      const miss = P.missingPrereqs(x, has);
      const pred = P.predictOffering(c.cat, x.code, c.term);
      if (!miss.length && ["confirmed", "likely", "possible"].includes(pred.status)) now.push({ x, pred });
      else later.push({ x, miss, pred });
    });
    const shortOf = (n) => (c.data.tracks[n] || {}).short || n;
    const curT = [c.profile.track, c.profile.track2].map(shortOf);
    const trackSugg = [...new Set(topics.flatMap((t) => t.tracks))].filter((s) => !curT.includes(s));
    const trackName = (short) => Object.keys(c.data.tracks).find((n) => c.data.tracks[n].short === short);
    const li = (o, extra) => `<li><a href="#" data-course="${esc(o.x.code)}"><b>${esc(o.x.code)}</b></a> ${esc(o.x.title)} <span class="muted">${o.x.credits} cr</span> ${extra || ""}</li>`;
    let html = `<p>For <b>${esc(topics.map((t) => t.name).join(" + "))}</b>, here's what fits your record:</p>`;
    if (now.length) html += `<h4>You can take these in ${esc(c.term.label)}</h4><ul>${now.slice(0, 6).map((o) => li(o, S.statusBadge(o.pred))).join("")}</ul>`;
    if (later.length) html += `<h4>Later (prerequisites first)</h4><ul>${later.slice(0, 5).map((o) => li(o, o.miss.length ? `<span class="muted">needs ${esc(o.miss.map((g) => g.join(" or ")).join(", "))}</span>` : `<span class="muted">not this semester</span>`)).join("")}</ul>`;
    if (!now.length && !later.length) html += `<p class="muted">No matching course titles in the loaded tables.</p>`;
    const actions = now.slice(0, 4).map((o) => ({ type: "add", code: o.x.code }));
    if (trackSugg.length && trackName(trackSugg[0]) && (!c.profile.track2 || c.profile.track2Mode === "none")) {
      html += `<p>A <b>${esc(trackSugg[0])} minor</b> would make this official on your diploma.</p>`;
      actions.push({ type: "set", field: "track2", value: trackName(trackSugg[0]), label: `Take ${trackSugg[0]} as 2nd track` });
      actions.push({ type: "set", field: "track2Mode", value: "minor", label: "…as a minor" });
    }
    return { content: "", html, actions };
  }
})();
