/* DGIST Course Planner — "Assistant" tab (agent-b).
   The student writes a goal or a question and gets an answer plus one-click actions.
   Smart mode: POST {PLANNER_API_BASE}/api/assistant (backend, LLM) →
     { reply: string, actions: [{type:"add"|"remove", code} | {type:"set", field, value}] }.
   Offline mode (no backend / AI down): a local planner that answers from the loaded course data:
     graduation status, next-semester plan, roadmap, course info / "can I take X", prerequisites,
     interests → courses, load, 2nd major / minor, summer & winter, English-taught courses, time conflicts.
   UI: pulsing "thinking" dot while waiting, typewriter reveal with a pulsing caret while "writing",
   Stop / Esc, retry, copy, edit last question, draft kept across re-renders, IME-safe Enter. */
(function () {
  "use strict";
  const P = window.Planner, S = window.PlannerShared;
  if (!P || !S) return;
  const esc = S.esc;
  const API = String(window.PLANNER_API_BASE || "").replace(/\/$/, "") + "/api/assistant";
  const HIST = "dgistPlanner.chat.v1", DRAFT = "dgistPlanner.chat.draft";
  const MAX_IN = 2000, KEEP = 40, TIMEOUT_MS = 90000, AI_RETRY_MS = 2 * 60 * 1000;
  const toast = (t, k) => window.PlannerToast && window.PlannerToast(t, k);
  const reducedMotion = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked: chat still works */ } };

  /* ---------------- persisted state ---------------- */
  let msgs = lsGet(HIST, []);
  if (!Array.isArray(msgs)) msgs = [];
  msgs = msgs.filter((m) => m && (m.role === "user" || m.role === "assistant") && (typeof m.content === "string" || typeof m.html === "string"))
    .map((m) => ({ ...m, id: m.id || uid(), ts: m.ts || 0 }));
  const saveHist = () => lsSet(HIST, msgs.slice(-KEEP));

  let phase = "idle";              // idle | thinking | typing
  let ctrl = null, stopReq = false; // AbortController of the running request
  let typing = null;               // { finish() } while a reply is being revealed
  let ai = { state: "unknown", at: 0 }; // unknown | on | busy (429/timeout/5xx, still tried) | off (not there: local planner for a while)
  let live = null;                 // last "planner:render" detail (plan + evaluation)
  const pendingAdd = new Map();    // code → time of the click (to tell "didn't fit" apart from "added")
  document.addEventListener("planner:render", (e) => { live = e.detail || null; });

  /* ---------------- topics (en / ko / ru) ---------------- */
  const TOPICS = [
    { id: "semi", name: "semiconductors", match: /semi|반도체|полупровод|семикон|\bchips?\b|чип|vlsi|silicon|кремни/i,
      kw: ["semiconductor", "device", "circuit", "electronic", "vlsi", "solid state", "quantum", "materials", "physics of", "nano", "thin film", "microfab"], tracks: ["EE", "MSE", "PHY"] },
    { id: "ai", name: "AI / machine learning", match: /\bai\b|인공지능|머신러닝|machine learning|\bml\b|deep learning|\bии\b|нейросет|нейронн|data scien|데이터|анализ данн/i,
      kw: ["artificial", "intelligence", "machine learning", "deep", "learning", "data", "vision", "pattern", "optimization", "probab", "statistic"], tracks: ["CSE"] },
    { id: "robot", name: "robotics", match: /robot|로봇|робот|control|제어|mechatron|drone|드론|дрон/i,
      kw: ["robot", "control", "dynamics", "mechan", "kinematic", "sensor", "embedded", "signal"], tracks: ["MECH", "EE", "CSE"] },
    { id: "bio", name: "life science / biotech", match: /\bbio|생명|био|gene|유전|ген[еоы]|\bcells?\b|клет|medic|의학|медиц/i,
      kw: ["bio", "cell", "genet", "molecul", "biochem", "protein", "immun"], tracks: ["LS"] },
    { id: "brain", name: "brain science", match: /brain|뇌|мозг|neuro|뉴로|нейронаук|cognit|인지/i,
      kw: ["brain", "neuro", "cognit", "neural"], tracks: ["BR", "LS"] },
    { id: "energy", name: "energy / chemistry", match: /energ|에너지|энерг|batter|배터리|батар|chemi|화학|хими|catal|촉매/i,
      kw: ["energy", "battery", "electrochem", "chem", "catal", "polymer", "reaction"], tracks: ["CHEM", "CE", "MSE"] },
    { id: "physics", name: "physics", match: /physic|물리|физик|quantum|양자|квант|optic|광학|оптик/i,
      kw: ["physics", "quantum", "optic", "electromagnet", "mechanics", "thermo", "statistical"], tracks: ["PHY"] },
    { id: "sw", name: "software engineering", match: /software|소프트웨어|개발자|програм|developer|разраб|\bweb\b|\bapps?\b|backend|frontend|코딩|coding/i,
      kw: ["software", "programming", "system", "algorithm", "data structure", "operating", "network", "database", "compiler"], tracks: ["CSE"] },
    { id: "biz", name: "startups / business", match: /startup|창업|стартап|business|бизнес|entrepren|management|경영|менедж/i,
      kw: ["entrepreneur", "startup", "business", "management", "technology management", "innovation"], tracks: [] },
  ];
  /* track aliases → short name */
  const TRACK_ALIASES = [
    ["CSE", /\bcse\b|computer science|computer eng|\bcs\b|컴퓨터|전산|информат|компьютер/i],
    ["EE", /\bee\b|electronic|electrical|전자|전기|электрон|электротех/i],
    ["PHY", /\bphy\b|physics|물리|физик/i],
    ["CE", /chemical eng|화학공|화공|химическ[а-я]* инжен|хим\.? ?инж/i],
    ["CHEM", /\bchem\b|chemistry|화학(?!공)|хими(?!ческ[а-я]* инж)/i],
    ["LS", /\bls\b|life science|biology|생명|биолог/i],
    ["BR", /\bbr\b|brain science|뇌과학|뇌|мозг|нейронаук/i],
    ["MECH", /\bmech\b|mechanical|기계|механ|машиностр/i],
    ["MSE", /\bmse\b|materials?|신소재|소재|материал/i],
  ];

  /* ---------------- helpers over the catalog ---------------- */
  let idxCat = null, codeIdx = {};
  function codeIndex(c) {
    if (idxCat === c.cat) return codeIdx;
    idxCat = c.cat; codeIdx = {};
    Object.keys(c.cat.courses).forEach((k) => { codeIdx[k.toLowerCase()] = k; });
    (c.data.equiv || []).flat().forEach((k) => { if (!codeIdx[k.toLowerCase()]) codeIdx[k.toLowerCase()] = k; });
    return codeIdx;
  }
  const CODE_RE = /\b([A-Za-z]{2,5})[\s-]?(\d{3}[A-Za-z]?)\b/g;
  /* course codes mentioned in a text → [{raw, code|null}] (code = canonical catalog code) */
  function findCodes(c, text) {
    const idx = codeIndex(c), out = [], seen = new Set();
    for (const m of String(text).matchAll(CODE_RE)) {
      const raw = (m[1] + m[2]).toUpperCase();
      if (seen.has(raw)) continue; seen.add(raw);
      let code = idx[(m[1] + m[2]).toLowerCase()] || idx[(m[1] + m[2].replace(/[a-z]$/i, "")).toLowerCase()] || null;
      if (!code) { const alt = Object.keys(c.cat.courses).find((k) => k.toLowerCase().startsWith((m[1] + m[2]).toLowerCase())); if (alt) code = alt; }
      if (code) code = canon(c, code);
      out.push({ raw, code });
    }
    return out;
  }
  const canon = (c, code) => {
    let k = c.cat.canonicalOf ? c.cat.canonicalOf(code) : code;
    if (!c.cat.courses[k]) k = (c.cat.equivOf(code) || []).find((e) => c.cat.courses[e]) || code;
    return k;
  };
  const course = (c, code) => c.cat.courses[code] || c.cat.courses[canon(c, code)] || null;
  /* "Intro to X - Intro to X" (en/en duplicates in the tables) → "Intro to X" */
  const cleanTitle = (t) => { const s = String(t || ""); const m = s.split(" - "); return m.length === 2 && m[0].trim() === m[1].trim() ? m[0].trim() : s; };
  const short = (c, name) => ((c.data.tracks[name] || {}).short || name || "");
  const trackByShort = (c, sh) => Object.keys(c.data.tracks).find((n) => c.data.tracks[n].short === sh) || null;
  const planCodes = () => [...document.querySelectorAll("#picks [data-remove]")].map((b) => b.dataset.remove);
  const inPlan = (c, code) => { const eq = new Set(c.cat.equivOf(code).concat(code)); return planCodes().some((p) => eq.has(p)); };
  const slotText = (sec) => (sec && sec.slots && sec.slots.length ? sec.slots.map((s) => `${s.day} ${s.start}–${s.end}${s.room ? " · " + s.room : ""}`).join(", ") : "");
  const link = (c, code) => { const x = course(c, code); return `<a href="#" data-course="${esc(code)}" title="${esc(x ? cleanTitle(x.title) : "")}"><b>${esc(code)}</b></a>`; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const offeredish = (pred) => ["confirmed", "likely", "possible", "manual"].includes(pred.status);

  /* can this course be added to the target-term plan? → {ok, why} */
  function addability(c, code) {
    const x = course(c, code);
    if (!x) return { ok: false, why: "Not in the catalog" };
    const has = P.makeHas(c.cat, c.done);
    if (has(x.code)) return { ok: false, why: "Already passed", state: "done" };
    if (inPlan(c, x.code)) return { ok: false, why: `Already in your ${c.term.label} plan`, state: "planned" };
    const miss = P.missingPrereqs(x, has);
    if (miss.length) return { ok: false, why: `Needs ${miss.map((g) => g.join(" or ")).join(", ")} first`, state: "blocked" };
    const pred = P.predictOffering(c.cat, x.code, c.term);
    if (pred.prob <= 0.05) return { ok: false, why: `Not expected in ${c.term.label}`, state: "off" };
    return { ok: true, pred };
  }

  /* ---------------- tab + DOM ---------------- */
  const el = S.tab("assistant", "Assistant", render);
  el.setAttribute("data-sub", "Ask about your plan, courses or goals. It checks prerequisites, offerings and your track rules");
  let R = null; // element refs once mounted

  function render() {
    if (!R) mount();
    renderHead();
    if (phase === "idle") renderLog(); else refreshActions();
  }

  function mount() {
    el.innerHTML = `<section class="card as-card">
      <header class="as-head">
        <div class="as-head-l"><span class="as-logo" aria-hidden="true">✦</span><div><b>Planner assistant</b><div class="as-ctx small muted" id="asCtx"></div></div></div>
        <span class="as-mode" id="asMode"></span>
      </header>
      <div class="as-logwrap">
        <div class="as-log" id="asLog" role="log" aria-live="polite" aria-relevant="additions text"></div>
        <button type="button" class="as-jump" id="asJump" hidden>↓ New message</button>
      </div>
      <form class="as-form" id="asForm" autocomplete="off">
        <div class="as-inwrap">
          <textarea id="asIn" rows="1" maxlength="${MAX_IN}" placeholder="Ask anything, e.g. “Can I take CSE301 next semester?”" aria-label="Message the assistant"></textarea>
          <span class="as-count small" id="asCount" hidden></span>
        </div>
        <button class="btn as-send" id="asSend" type="submit" aria-label="Send">Send</button>
      </form>
      <div class="as-foot small muted"><span id="asNote"></span><span class="as-foot-r"><span class="as-kbd">Enter</span> send · <span class="as-kbd">Shift+Enter</span> new line<button type="button" class="link-btn" id="asClear" hidden>Clear chat</button></span></div>
    </section>`;
    R = { log: el.querySelector("#asLog"), input: el.querySelector("#asIn"), send: el.querySelector("#asSend"), form: el.querySelector("#asForm"),
      count: el.querySelector("#asCount"), jump: el.querySelector("#asJump"), mode: el.querySelector("#asMode"), ctx: el.querySelector("#asCtx"),
      note: el.querySelector("#asNote"), clear: el.querySelector("#asClear") };
    R.input.value = lsGet(DRAFT, "") || "";
    R.form.addEventListener("submit", (e) => { e.preventDefault(); if (phase !== "idle") return stop(); submit(); });
    R.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { // 229 = IME (Korean) composition
        e.preventDefault();
        if (phase === "typing") typing && typing.finish();
        if (phase === "idle") submit();
      } else if (e.key === "Escape" && phase !== "idle") { e.preventDefault(); stop(); }
      else if (e.key === "ArrowUp" && !R.input.value && phase === "idle") { const u = [...msgs].reverse().find((m) => m.role === "user"); if (u) { e.preventDefault(); setInput(u.content); } }
    });
    R.input.addEventListener("input", onInput);
    R.log.addEventListener("scroll", () => { if (nearBottom()) R.jump.hidden = true; });
    R.jump.addEventListener("click", () => scrollDown(true));
    R.clear.addEventListener("click", clearChat);
    onInput();
  }

  function onInput() {
    const v = R.input.value;
    lsSet(DRAFT, v);
    R.input.style.height = "auto";
    R.input.style.height = Math.min(R.input.scrollHeight + 2, 180) + "px";
    const n = v.length;
    R.count.hidden = n < MAX_IN - 300;
    R.count.textContent = `${n} / ${MAX_IN}`;
    R.count.classList.toggle("bad", n >= MAX_IN);
    syncSend();
  }
  function setInput(t) { R.input.value = t; onInput(); R.input.focus(); try { R.input.setSelectionRange(t.length, t.length); } catch (e) { /* ignore */ } }
  function syncSend() {
    if (!R) return;
    const busy = phase !== "idle";
    R.send.classList.toggle("as-stop", busy);
    R.send.textContent = busy ? (phase === "typing" ? "Skip" : "Stop") : "Send";
    R.send.setAttribute("aria-label", busy ? (phase === "typing" ? "Show the whole answer" : "Stop the request") : "Send");
    R.send.title = busy ? "Esc" : "";
    R.send.disabled = !busy && !R.input.value.trim();
    R.clear.hidden = !msgs.length;
  }

  function renderHead() {
    if (!R) return;
    const c = S.ctx(), p = c.profile;
    const t2 = p.track2 && p.track2Mode && p.track2Mode !== "none" ? ` + ${short(c, p.track2)} ${p.track2Mode === "minor" ? "minor" : "2nd major"}` : "";
    R.ctx.textContent = `Knows your profile: ${short(c, p.track)}${t2} · ${plural(c.done.size, "course")} passed · planning ${c.term.label}`;
    const offline = ai.state === "off" || navigator.onLine === false;
    const busy = !offline && ai.state === "busy";
    R.mode.className = "as-mode " + (offline || busy ? "off" : ai.state === "on" ? "on" : "");
    R.mode.innerHTML = offline ? `<i></i>Offline · course data only` : busy ? `<i></i>AI busy · using course data` : ai.state === "on" ? `<i></i>AI online` : `<i></i>AI`;
    R.mode.title = offline ? "The AI service isn't reachable here, so answers come from the planner's own course data. They're exact but less conversational."
      : busy ? "The AI is at its question limit or slow right now. Answers come from the course data until it recovers; every new question tries the AI again."
      : "Answers come from an AI model that sees your profile and the course catalog. Double-check before registering.";
    R.note.textContent = offline || busy ? "Course-data answers use the same rules as the Plan tab." : "AI can make mistakes. Check the course page before registering.";
  }

  /* ---------------- message rendering ---------------- */
  function renderLog() {
    if (!R) return;
    const stick = nearBottom() || !R.log.childElementCount;
    R.log.innerHTML = msgs.length ? msgs.map((m, i) => bubble(m, i)).join("") : emptyState();
    refreshActions();
    syncSend();
    if (!msgs.length) R.log.scrollTop = 0;
    else if (stick) scrollDown(true);
  }

  function emptyState() {
    const c = S.ctx();
    const ev = (live && live.evaluation) || null;
    const sample = sampleCode(c);
    const groups = [
      ["Your plan", ["What should I take next semester?", "How many credits do I still need?", "When can I graduate?"]],
      ["Courses", [sample ? `Can I take ${sample}?` : "Which English-taught courses can I take?", "Which courses can I take in summer?", "Do I have time conflicts?"]],
      ["Goals", ["I also want to become a semiconductor specialist", "I want to work on AI after graduation", "Robotics, but keep my load light"]],
      ["Settings", ["Add EE as a minor", "Set my load to 15 credits"]],
    ];
    const noDone = !c.done.size;
    return `<div class="as-empty">
      <div class="as-hello"><span class="as-logo lg" aria-hidden="true">✦</span>
        <div><h2>What do you want to get out of DGIST?</h2>
        <p class="lead">Ask about your requirements, a course, or a goal. I check prerequisites, what runs in ${esc(c.term.label)} and your track rules, and give you buttons to update your plan.</p></div></div>
      ${noDone ? `<div class="as-warn small">You haven't added any passed courses yet, so answers assume you're starting from zero. <a href="#courses" data-goto="courses">Add your courses</a> first for a personal answer.</div>` : ""}
      ${ev && ev.graduated ? `<div class="as-ok small">🎓 You already meet every graduation requirement. Ask me about electives or a 2nd major.</div>` : ""}
      <div class="as-groups">${groups.map(([h, xs]) => `<div class="as-group"><h4>${esc(h)}</h4><div class="as-ex">${xs.map((x) => `<button type="button" class="as-chip" data-ask="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>`).join("")}</div>
    </div>`;
  }
  function sampleCode(c) {
    const pl = live && live.plan;
    const b = pl && pl.blocked && pl.blocked.find((x) => !x.c.pseudo);
    if (b) return b.code;
    const e = pl && pl.eligible && pl.eligible.find((x) => !x.c.pseudo && !inPlan(c, x.code));
    return e ? e.code : null;
  }

  function bubble(m, i) {
    const t = m.ts ? new Date(m.ts) : null;
    const time = t ? `<time title="${esc(t.toLocaleString())}">${esc(t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}</time>` : "";
    const last = i === msgs.length - 1;
    if (m.role === "user") {
      const lastUser = !msgs.slice(i + 1).some((x) => x.role === "user");
      return `<div class="as-msg me" data-id="${esc(m.id)}"><div class="as-body"><div class="as-b">${esc(m.content).replace(/\n/g, "<br>")}</div>
        <div class="as-meta">${time}${lastUser ? `<button type="button" class="as-mini" data-edit="${esc(m.id)}" title="Put this question back in the box">Edit</button>` : ""}</div></div></div>`;
    }
    const src = m.kind === "error" ? "" : m.source === "ai" ? "AI" : m.source === "local" ? "Course data" : "";
    const body = m.html != null ? m.html : md(m.content || "");
    return `<div class="as-msg bot ${m.kind ? "as-" + esc(m.kind) : ""}" data-id="${esc(m.id)}"><span class="as-av" aria-hidden="true">✦</span>
      <div class="as-body"><div class="as-b">${body}${actionsHtml(m)}</div>
      <div class="as-meta">${time}${src ? `<span class="as-src">${src}</span>` : ""}
        ${m.kind !== "stopped" ? `<button type="button" class="as-mini" data-copy="${esc(m.id)}">Copy</button>` : ""}
        ${last ? `<button type="button" class="as-mini" data-retry="${esc(m.id)}" title="Ask the same question again">${m.kind ? "Try again" : "Regenerate"}</button>` : ""}</div>
      ${last && m.chips && m.chips.length ? `<div class="as-ex as-follow">${m.chips.map((x) => `<button type="button" class="as-chip sm" data-ask="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : ""}
      </div></div>`;
  }

  function actionsHtml(m) {
    const acts = (m.actions || []).filter(Boolean);
    if (!acts.length) return "";
    const btn = (a, j) => `<button type="button" class="small-btn as-act" data-mid="${esc(m.id)}" data-j="${j}">${esc(actLabel(a))}</button>`;
    const adds = acts.map((a, j) => [a, j]).filter(([a]) => a.type === "add");
    return `<div class="as-acts">${acts.map(btn).join("")}${adds.length > 1 ? `<button type="button" class="small-btn as-all" data-all="${esc(m.id)}">Add all</button>` : ""}</div>`;
  }
  function actLabel(a) {
    if (a.label) return a.label;
    if (a.type === "add") return `+ ${a.code}`;
    if (a.type === "remove") return `− Remove ${a.code}`;
    if (a.type === "done") return `✓ Mark ${a.code} passed`;
    if (a.type === "goto") return `Open ${a.tab}`;
    return setLabel(a);
  }
  function setLabel(a) {
    const c = S.ctx();
    if (a.field === "track2") return a.value ? `Add ${short(c, a.value)} as ${a.mode === "major" ? "2nd major" : a.mode === "minor" ? "minor" : "2nd track"}` : "Drop the 2nd track";
    if (a.field === "track2Mode") return a.value === "minor" ? "Make it a minor" : a.value === "major" ? "Make it a 2nd major" : "No 2nd track";
    if (a.field === "maxCredits") return `Set ${a.value} credits / semester`;
    if (a.field === "seasonal") return a.value === true || a.value === "true" ? "Plan summer & winter sessions" : "Regular semesters only";
    return `${a.field} → ${a.value}`;
  }

  /* recompute every action button from the live plan/profile (survives re-renders) */
  function refreshActions() {
    if (!R) return;
    const c = S.ctx();
    R.log.querySelectorAll(".as-act").forEach((b) => {
      const m = msgs.find((x) => x.id === b.dataset.mid); const a = m && m.actions && m.actions[+b.dataset.j];
      if (!a) { b.hidden = true; return; }
      const st = actState(c, a);
      b.disabled = !st.ok;
      b.textContent = st.text || actLabel(a);
      b.title = st.why || (a.code ? cleanTitle((course(c, a.code) || {}).title || "") : "");
      b.classList.toggle("as-done", !!st.done);
      b.hidden = !!st.hide;
    });
    R.log.querySelectorAll(".as-all").forEach((b) => {
      const n = [...R.log.querySelectorAll(`.as-act[data-mid="${b.dataset.all}"]`)].filter((x) => !x.disabled && !x.hidden && (msgs.find((m) => m.id === b.dataset.all).actions[+x.dataset.j] || {}).type === "add").length;
      b.hidden = n < 2; b.textContent = `Add all ${n}`;
    });
    syncSend();
  }
  function actState(c, a) {
    if (a.type === "add") {
      const code = canon(c, a.code);
      if (!course(c, code)) return { ok: false, hide: true };
      if (inPlan(c, code)) { pendingAdd.delete(code); return { ok: false, done: true, text: `✓ ${code} in plan`, why: `In your ${c.term.label} plan` }; }
      const t0 = pendingAdd.get(code);
      if (t0 && Date.now() - t0 < 60000) return { ok: false, text: `${code} didn't fit`, why: "The planner couldn't fit it: credit cap or a time conflict with courses already in the plan. Remove something, then try again." };
      const ad = addability(c, code);
      if (ad.state === "done") return { ok: false, done: true, text: `✓ ${code} passed`, why: ad.why };
      return ad.ok ? { ok: true, text: `+ ${code}${a.label ? "" : ""}`, why: `Add ${cleanTitle(course(c, code).title)} to your ${c.term.label} plan` } : { ok: false, text: `${code}: ${ad.state === "blocked" ? "prereqs missing" : ad.state === "off" ? "not offered" : "unavailable"}`, why: ad.why };
    }
    if (a.type === "remove") {
      const code = canon(c, a.code);
      return inPlan(c, code) ? { ok: true, text: `− Remove ${code}` } : { ok: false, done: true, text: `${code} not in plan` };
    }
    if (a.type === "done") {
      const has = P.makeHas(c.cat, c.done);
      return has(a.code) ? { ok: false, done: true, text: `✓ ${a.code} passed` } : { ok: !!window.PlannerToggleDone, text: `✓ Mark ${a.code} passed` };
    }
    if (a.type === "goto") return { ok: true };
    if (a.type === "set") {
      const p = c.profile;
      if (a.field === "track2") {
        if (a.value && a.value === p.track) return { ok: false, hide: true };
        if (a.value && !c.data.tracks[a.value]) return { ok: false, hide: true };
        const same = (p.track2 || "") === (a.value || "") && (!a.mode || (a.value ? p.track2Mode === a.mode : true));
        return same ? { ok: false, done: true, text: "✓ " + setLabel(a).replace(/^Add /, "") } : { ok: true };
      }
      if (a.field === "track2Mode") {
        if (!p.track2) return { ok: false, why: "Pick a 2nd track first" };
        return p.track2Mode === a.value ? { ok: false, done: true, text: "✓ " + setLabel(a) } : { ok: true };
      }
      if (a.field === "maxCredits") {
        const v = +a.value;
        if (!(v >= 12 && v <= 21)) return { ok: false, hide: true };
        return +p.maxCredits === v ? { ok: false, done: true, text: `✓ ${v} credits / semester` } : { ok: true };
      }
      if (a.field === "seasonal") {
        const v = a.value === true || a.value === "true";
        return !!p.seasonal === v ? { ok: false, done: true, text: "✓ " + setLabel(a) } : { ok: true };
      }
      return { ok: false, hide: true };
    }
    return { ok: false, hide: true };
  }

  function runAction(a) {
    const c = S.ctx();
    if (a.type === "add" || a.type === "remove") {
      // app.js listens for clicks on button[data-add|data-remove]; reuse it so the plan logic stays in one place
      const code = canon(c, a.code);
      if (a.type === "add") pendingAdd.set(code, Date.now());
      const b = document.createElement("button");
      b.type = "button"; b.hidden = true; b.setAttribute(a.type === "add" ? "data-add" : "data-remove", code);
      document.body.appendChild(b); b.click(); b.remove();
      setTimeout(refreshActions, 80);
      return;
    }
    if (a.type === "done") { if (window.PlannerToggleDone) window.PlannerToggleDone(a.code, true); setTimeout(refreshActions, 80); return; }
    if (a.type === "goto") { S.show(a.tab); return; }
    if (a.type === "set") {
      applySet(a.field, a.value);
      if (a.field === "track2" && a.value) applySet("track2Mode", a.mode || (c.profile.track2Mode && c.profile.track2Mode !== "none" ? c.profile.track2Mode : "minor"));
      if (a.field === "track2" && !a.value) applySet("track2Mode", "none");
      toast("✓ " + setLabel(a));
      setTimeout(() => { renderHead(); refreshActions(); }, 80);
    }
  }
  function applySet(field, value) {
    const ids = { track2: "track2", track2Mode: "track2Mode", maxCredits: "maxCredits", intake: "intake", seasonal: "seasonal" };
    const ctl = document.getElementById(ids[field]); if (!ctl) return false;
    if (ctl.type === "checkbox") ctl.checked = value === true || value === "true";
    else {
      if (ctl.tagName === "SELECT" && ![...ctl.options].some((o) => o.value === String(value))) return false;
      ctl.value = String(value);
    }
    ctl.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  /* clicks inside the tab */
  el.addEventListener("click", (e) => {
    const t = e.target;
    const ask = t.closest("[data-ask]"); if (ask) { e.preventDefault(); if (phase === "idle") send(ask.dataset.ask); else toast("Wait for the current answer, or press Stop", "muted"); return; }
    const act = t.closest(".as-act"); if (act && !act.disabled) {
      const m = msgs.find((x) => x.id === act.dataset.mid); const a = m && m.actions && m.actions[+act.dataset.j];
      if (a) runAction(a); return;
    }
    const all = t.closest("[data-all]"); if (all) {
      const btns = [...R.log.querySelectorAll(`.as-act[data-mid="${all.dataset.all}"]`)].filter((b) => !b.disabled && !b.hidden);
      const m = msgs.find((x) => x.id === all.dataset.all);
      btns.forEach((b) => { const a = m.actions[+b.dataset.j]; if (a && a.type === "add") runAction(a); });
      return;
    }
    const cp = t.closest("[data-copy]"); if (cp) { copyMsg(cp.dataset.copy, cp); return; }
    const rt = t.closest("[data-retry]"); if (rt) { retry(rt.dataset.retry); return; }
    const ed = t.closest("[data-edit]"); if (ed) { editMsg(ed.dataset.edit); return; }
    if (phase === "typing" && t.closest(".as-typing")) typing && typing.finish(); // click the answer to skip the animation
  });

  /* ---------------- scrolling ---------------- */
  const nearBottom = () => !R || R.log.scrollHeight - R.log.scrollTop - R.log.clientHeight < 90;
  function scrollDown(force) {
    if (!R) return;
    if (force || nearBottom()) { R.log.scrollTop = R.log.scrollHeight; R.jump.hidden = true; }
    else R.jump.hidden = false;
  }

  /* ---------------- sending ---------------- */
  function submit() {
    const t = R.input.value.trim();
    if (!t) { R.input.focus(); return; }
    send(t);
  }
  async function send(text, opts) {
    opts = opts || {};
    text = String(text || "").trim().slice(0, MAX_IN);
    if (!text || phase !== "idle") return;
    await S.ready;
    if (!R) mount();
    if (!opts.again) {
      msgs.push({ id: uid(), role: "user", content: text, ts: Date.now() });
      // typed questions clear the box; chip questions leave a half-written draft alone
      if (R.input.value.trim() === text) { R.input.value = ""; onInput(); }
      saveHist();
    }
    renderLog(); scrollDown(true);
    await respond(text, opts);
  }

  async function respond(text, opts) {
    opts = opts || {};
    phase = "thinking"; stopReq = false; syncSend();
    const pend = showPending();
    let ans = null;
    const t0 = Date.now();
    const tryAI = opts.forceAI || ai.state !== "off" || Date.now() - ai.at > AI_RETRY_MS;
    try {
      if (tryAI && navigator.onLine !== false) {
        try {
          ans = await askServer();
          ai = { state: "on", at: Date.now() };
        } catch (e) {
          if (stopReq) throw e;
          ans = fallback(text, e);
        }
      } else {
        await sleep(350 + Math.random() * 350); // let the dot breathe: an instant wall of text reads as canned
        if (stopReq) throw Object.assign(new Error("stopped"), { name: "AbortError" });
        ans = { ...safeLocal(text), source: "local" };
      }
    } catch (e) {
      pend.remove();
      phase = "idle"; ctrl = null;
      msgs.push({ id: uid(), role: "assistant", kind: "stopped", content: "Stopped. Edit your question or press Try again.", ts: Date.now() });
      saveHist(); renderHead(); renderLog();
      return;
    }
    if (Date.now() - t0 < 250) await sleep(250 - (Date.now() - t0));
    pend.remove();
    ctrl = null;
    const m = { id: uid(), role: "assistant", ts: Date.now(), source: ans.source || "local", content: ans.content || ans.text || "",
      ...(ans.html != null ? { html: ans.html } : {}), actions: ans.actions || [], chips: ans.chips || [], ...(ans.kind ? { kind: ans.kind } : {}) };
    if (ans.note) m.html = `<p class="as-note">${esc(ans.note)}</p>` + (m.html != null ? m.html : md(m.content));
    msgs.push(m); saveHist();
    renderHead();
    await reveal(m);
    phase = "idle"; typing = null;
    renderLog();
    if (document.activeElement === document.body || !document.activeElement || el.contains(document.activeElement)) R.input.focus({ preventScroll: true });
  }

  function fallback(text, e) {
    const st = e && e.status;
    const local = { ...safeLocal(text), source: "local" };
    // busy = the AI exists but can't answer right now; unlike "off", every new question still tries it first
    if (e && e.timeout) { ai = { state: "busy", at: Date.now() }; return { ...local, note: "The AI took too long to answer, so here's what the course data says. Press Try again to ask the AI once more." }; }
    if (st === 429) { ai = { state: "busy", at: Date.now() }; return { ...local, note: "The AI has hit its question limit for now, so this answer comes from the course data." }; }
    if (st === 404 || st === 405 || st === 501 || !st) {
      const first = ai.state !== "off";
      ai = { state: "off", at: Date.now() };
      return first ? { ...local, note: navigator.onLine === false ? "You're offline, so I'm answering from the course data loaded in this page." : "The AI isn't connected on this site, so I'm answering from the course data directly." } : local;
    }
    if (st === 503) { ai = { state: "off", at: Date.now() }; return { ...local, note: "The AI service isn't available right now, so this answer comes from the course data." }; }
    ai = { state: "busy", at: Date.now() };
    return { ...local, note: "The AI had a hiccup, so this answer comes from the course data." };
  }

  function safeLocal(text) {
    try { return localAnswer(text); }
    catch (err) {
      console.error(err);
      return { kind: "error", content: "Something went wrong while I was looking at your data. Try rephrasing, or reload the page if it keeps happening." };
    }
  }

  async function askServer() {
    const c = S.ctx();
    const tracks = {}; Object.entries(c.data.tracks).forEach(([n, t]) => { tracks[n] = t.short; });
    // the conversation as the server expects it: user/assistant turns, text only, no errors, alternating, last = user
    const conv = [];
    msgs.filter((m) => !m.kind && (m.content || m.text || "").trim()).forEach((m) => {
      const content = String(m.content).slice(0, MAX_IN);
      const prev = conv[conv.length - 1];
      if (prev && prev.role === m.role) prev.content += "\n\n" + content; else conv.push({ role: m.role, content });
    });
    while (conv.length && conv[0].role !== "user") conv.shift();
    if (!conv.length || conv[conv.length - 1].role !== "user") throw Object.assign(new Error("nothing to ask"), { status: 400 });
    ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl && ctrl.abort(); }, TIMEOUT_MS);
    let r;
    try {
      r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", credentials: "omit", signal: ctrl.signal,
        body: JSON.stringify({ messages: conv.slice(-12), context: { profile: c.profile, done: [...c.done], target: c.term.id, plan: planCodes(), tracks } }) });
    } catch (e) {
      if (timedOut) throw Object.assign(new Error("timeout"), { timeout: true });
      throw e;
    } finally { clearTimeout(timer); }
    if (!r.ok) throw Object.assign(new Error("assistant " + r.status), { status: r.status });
    let j;
    try { j = await r.json(); } catch (e) { throw Object.assign(new Error("bad reply"), { status: 502 }); }
    if (!j || typeof j.reply !== "string" || !j.reply.trim()) throw Object.assign(new Error("bad reply"), { status: 502 });
    const actions = (Array.isArray(j.actions) ? j.actions : []).filter((a) => a && ["add", "remove", "set"].includes(a.type)).slice(0, 12)
      .map((a) => (a.type === "set" ? { type: "set", field: a.field, value: a.value } : { type: a.type, code: canon(c, String(a.code || "").trim()) }))
      .filter((a, i, arr) => arr.findIndex((b) => JSON.stringify(b) === JSON.stringify(a)) === i);
    return { content: j.reply.trim(), actions, source: "ai" };
  }

  function stop() {
    if (phase === "typing") { typing && typing.finish(); return; }
    if (phase === "thinking") { stopReq = true; if (ctrl) ctrl.abort(); }
  }

  /* ---------------- thinking indicator ---------------- */
  function showPending() {
    const offline = ai.state === "off" && Date.now() - ai.at <= AI_RETRY_MS;
    const steps = offline
      ? [[0, "Thinking…"], [300, "Checking your record…"]]
      : [[0, "Thinking…"], [2500, "Reading your plan and record…"], [6000, "Checking prerequisites and offerings…"], [14000, "Still working. The AI can take up to a minute"], [40000, "Almost there…"]];
    const node = document.createElement("div");
    node.className = "as-msg bot as-pending";
    node.innerHTML = `<span class="as-av" aria-hidden="true">✦</span><div class="as-body"><div class="as-b as-thinking" role="status" aria-live="polite">
      <span class="as-dot" aria-hidden="true"></span><span class="as-status">Thinking…</span><span class="as-sec small muted"></span></div></div>`;
    const empty = R.log.querySelector(".as-empty"); if (empty) R.log.innerHTML = "";
    R.log.appendChild(node); scrollDown(true);
    const st = node.querySelector(".as-status"), sec = node.querySelector(".as-sec");
    const t0 = Date.now();
    const timers = steps.slice(1).map(([ms, txt]) => setTimeout(() => { st.textContent = txt; }, ms));
    const tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); sec.textContent = s >= 5 ? `${s}s` : ""; }, 1000);
    return { remove() { timers.forEach(clearTimeout); clearInterval(tick); node.remove(); } };
  }

  /* ---------------- typewriter reveal ---------------- */
  function reveal(m) {
    return new Promise((done) => {
      const html = bubble(m, msgs.length - 1);
      const wrap = document.createElement("div"); wrap.innerHTML = html;
      const node = wrap.firstElementChild;
      const b = node.querySelector(".as-b");
      const tail = [...node.querySelectorAll(".as-meta, .as-follow")];
      const acts = b.querySelector(".as-acts");
      if (acts) acts.remove();
      const full = b.innerHTML;
      const stuck = nearBottom();
      R.log.appendChild(node);
      if (stuck) scrollDown(true);
      if (reducedMotion() || document.hidden || full.length < 2) { done(); return; }
      phase = "typing"; syncSend();
      node.classList.add("as-typing");
      tail.forEach((x) => { x.hidden = true; });
      // reveal text node by text node so the markup (lists, links, badges) is never broken mid-tag
      const texts = [];
      const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) texts.push({ n: walker.currentNode, s: walker.currentNode.nodeValue });
      texts.forEach((t) => { t.n.nodeValue = ""; });
      const blocks = [...b.querySelectorAll("p, li, h4, .as-note, ul, ol, table, .st")];
      blocks.forEach((x) => x.classList.add("as-hide"));
      const caret = document.createElement("span"); caret.className = "as-caret"; caret.setAttribute("aria-hidden", "true");
      const total = texts.reduce((s, t) => s + t.s.length, 0);
      const per = Math.max(2, Math.ceil(total / 140)); // ≈ 140 ticks max → ~2.5 s even for long answers
      let ti = 0, ci = 0, timer = null, finished = false;
      const show = (n) => { for (let p = n.parentElement; p && p !== b; p = p.parentElement) p.classList.remove("as-hide"); };
      const finish = () => {
        if (finished) return; finished = true;
        clearTimeout(timer); document.removeEventListener("visibilitychange", onVis);
        b.innerHTML = full;
        if (acts) b.appendChild(acts);
        caret.remove();
        node.classList.remove("as-typing");
        tail.forEach((x) => { x.hidden = false; });
        if (nearBottom() || stuck) scrollDown(true);
        done();
      };
      const onVis = () => { if (document.hidden) finish(); };
      document.addEventListener("visibilitychange", onVis);
      typing = { finish };
      const step = () => {
        let budget = per;
        while (budget > 0 && ti < texts.length) {
          const t = texts[ti];
          if (ci === 0) show(t.n);
          const take = Math.min(budget, t.s.length - ci);
          ci += take; budget -= take;
          t.n.nodeValue = t.s.slice(0, ci);
          if (ci >= t.s.length) { ti++; ci = 0; }
        }
        const cur = texts[Math.min(ti, texts.length - 1)];
        if (cur && cur.n.parentNode) cur.n.parentNode.insertBefore(caret, cur.n.nextSibling);
        const keep = nearBottom(); if (keep) R.log.scrollTop = R.log.scrollHeight;
        if (ti >= texts.length) { timer = setTimeout(finish, 120); return; }
        timer = setTimeout(step, 18);
      };
      step();
    });
  }

  /* ---------------- message tools ---------------- */
  function copyMsg(id, btn) {
    const m = msgs.find((x) => x.id === id); if (!m) return;
    const node = R.log.querySelector(`[data-id="${CSS.escape(id)}"] .as-b`);
    let text = m.content;
    if (node) { const cl = node.cloneNode(true); cl.querySelectorAll(".as-acts").forEach((x) => x.remove()); text = cl.innerText.trim(); }
    const ok = () => { btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy"; }, 1400); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(ok, () => legacyCopy(text) && ok());
    else if (legacyCopy(text)) ok();
  }
  function legacyCopy(text) {
    const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove(); if (!ok) toast("Couldn't copy. Select the text instead.", "muted");
    return ok;
  }
  function retry(id) {
    if (phase !== "idle") return;
    const i = msgs.findIndex((x) => x.id === id); if (i < 0) return;
    const u = [...msgs.slice(0, i)].reverse().find((x) => x.role === "user");
    if (!u) return;
    msgs.splice(i, 1); saveHist();
    if (ai.state === "off") ai.at = 0; // "Try again" also re-checks the AI
    send(u.content, { again: true, forceAI: true });
  }
  function editMsg(id) {
    if (phase !== "idle") return;
    const i = msgs.findIndex((x) => x.id === id); if (i < 0) return;
    const text = msgs[i].content;
    if (R.input.value.trim() && R.input.value.trim() !== text && !confirm("Replace the text you're typing with this question?")) return;
    msgs.splice(i); saveHist(); renderLog(); setInput(text);
  }
  let clearArm = 0;
  function clearChat() {
    if (Date.now() - clearArm > 3000) { clearArm = Date.now(); R.clear.textContent = "Click again to clear"; setTimeout(() => { if (R) R.clear.textContent = "Clear chat"; }, 3000); return; }
    clearArm = 0; R.clear.textContent = "Clear chat";
    stop(); if (typing) typing.finish();
    msgs = []; saveHist(); pendingAdd.clear();
    phase = "idle"; renderLog(); R.input.focus();
  }

  /* ---------------- tiny, safe markdown for AI replies ---------------- */
  function md(src) {
    const c = S.ctx();
    const inline = (s) => s.split(/(`[^`\n]+`)/).map((part) => {
      if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
      let h = esc(part);
      h = h.replace(CODE_RE, (all, a, b) => { const k = findCodes(c, a + b)[0]; return k && k.code ? `<a href="#" data-course="${esc(k.code)}"><b>${esc(all)}</b></a>` : all; });
      h = h.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=[\s).,!?:;]|$)/g, "$1<i>$2</i>");
      return h;
    }).join("");
    const lines = String(src || "").replace(/\r/g, "").split("\n");
    let out = "", list = null, para = [];
    const flushP = () => { if (para.length) { out += `<p>${para.map(inline).join("<br>")}</p>`; para = []; } };
    const flushL = () => { if (list) { out += `<${list.t}>${list.items.map((x) => `<li>${inline(x)}</li>`).join("")}</${list.t}>`; list = null; } };
    for (const raw of lines) {
      const line = raw.trimEnd();
      let m;
      if (!line.trim()) { flushP(); flushL(); continue; }
      if ((m = /^\s*#{1,6}\s+(.*)$/.exec(line))) { flushP(); flushL(); out += `<h4>${inline(m[1])}</h4>`; continue; }
      if ((m = /^\s*[-*•]\s+(.*)$/.exec(line))) { flushP(); if (!list || list.t !== "ul") { flushL(); list = { t: "ul", items: [] }; } list.items.push(m[1]); continue; }
      if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) { flushP(); if (!list || list.t !== "ol") { flushL(); list = { t: "ol", items: [] }; } list.items.push(m[1]); continue; }
      flushL(); para.push(line);
    }
    flushP(); flushL();
    return out || "<p></p>";
  }

  /* =====================================================================
     Offline planner: answers from the loaded data (same engine as the Plan tab)
     ===================================================================== */
  const RX = {
    hello: /^(hi|hello|hey|yo|good (morning|afternoon|evening)|안녕|하이|привет|здравств|добрый)\b/i,
    thanks: /\b(thanks?|thank you|thx|ty)\b|고마|감사|спасиб|благодар/i,
    help: /\bhelp\b|what can you|how do(es)? (this|you) work|도움|도와|뭘 할 수|помо(ги|щь)|что (ты )?умеешь/i,
    remove: /\b(remove|drop|delete|take out|get rid of|exclude)\b|빼|삭제|제외|убер|удал|исключ/i,
    add: /\b(add|put|include|enrol+|register|sign me up)\b|넣어|추가|등록|добав|запиш/i,
    passed: /\b(i (have )?(passed|completed|finished|took)|already (took|passed|did))\b|이수했|들었|сдал|прош[её]л/i,
    can: /\bcan i\b|\bam i (able|allowed)\b|\beligible\b|들을 수|수강 가능|могу ли|можно ли/i,
    prereq: /prereq|prerequisite|before taking|what do i need (for|to take)|선수|선이수|пререкв|что нужно для/i,
    grad: /graduat|졸업|выпуск|окончу|finish (my )?(degree|studies)|how many (more )?semesters|when (will|can|do) i (be done|finish)/i,
    status: /\bcredits?\b|\bleft\b|remain|missing|require|requirement|still need|how far|progress|학점|남은|부족|요건|кредит|остал|не хвата|требован|прогресс/i,
    plan: /next (semester|term)|this (semester|term)|what should i (take|study)|recommend|suggest|\bplan\b|schedule|timetable|다음 학기|추천|시간표|следующ|посоветуй|расписан|план/i,
    conflict: /conflict|clash|overlap|same time|겹|충돌|пересека|конфликт|накладыва/i,
    english: /english|영어|англ/i,
    seasonal: /summer|winter|seasonal|vacation|break|여름|겨울|계절|방학|лет[оа]|летн|зим[ан]|каникул/i,
    lighter: /\b(light(er)?|less|fewer|easier|reduce|lower|relax|free time|part[- ]time|busy)\b|가볍|줄|적게|여유|легч|меньше|сниз|разгруз/i,
    heavier: /\b(heav(y|ier)|more|increase|faster|speed up|max(imum)?|overload|accelerate)\b|늘|많이|빨리|больше|увелич|быстрее/i,
    load: /\bload\b|credits?|workload|per semester|부담|학점|нагрузк|кредит/i,
    minor: /\bminor\b|부전공|минор|дополнительн/i,
    major2: /double major|second major|2nd major|dual major|복수전공|이중전공|втор(ой|ая) (специальн|major|мажор)|двойн/i,
    track: /\b(track|major)s?\b|전공|트랙|трек|специальност/i,
    drop2: /\b(drop|remove|cancel|no)\b.*\b(minor|second major|2nd major|double major)\b|부전공.*(취소|빼)|отмен.*минор|убр.*минор/i,
  };

  function localAnswer(text) {
    const c = S.ctx();
    const q = text.trim();
    const codes = findCodes(c, q);
    const topics = TOPICS.filter((t) => t.match.test(q));
    const tracksMentioned = TRACK_ALIASES.filter(([, rx]) => rx.test(q)).map(([s]) => s);

    if (!/[\p{L}\p{N}]/u.test(q)) return { content: "I didn't catch a question there. Try one of these:", chips: ["What should I take next semester?", "How many credits do I still need?", "What can you do?"] };
    if (RX.thanks.test(q) && q.length < 40) return { content: "You're welcome! Anything else about your plan?", chips: ["When can I graduate?", "What should I take next semester?"] };
    if ((RX.hello.test(q) && q.length < 30) || (RX.help.test(q) && !codes.length)) return helpAnswer(c);

    // explicit course codes win: they are the most specific signal
    if (codes.length) {
      const known = codes.filter((x) => x.code), unknown = codes.filter((x) => !x.code);
      if (!known.length) return unknownCodes(c, unknown);
      if (RX.passed.test(q)) return passedAnswer(c, known);
      if (RX.remove.test(q) && !RX.can.test(q)) return removeAnswer(c, known);
      if (RX.add.test(q) && !RX.can.test(q)) return addAnswer(c, known, unknown);
      return courseInfo(c, known, unknown);
    }
    if (RX.drop2.test(q)) return dropTrack2(c);
    if (RX.minor.test(q) || RX.major2.test(q)) return track2Answer(c, q, tracksMentioned);
    if (RX.conflict.test(q)) return conflictAnswer(c);
    if (RX.seasonal.test(q) && !topics.length) return seasonalAnswer(c);
    if (RX.english.test(q) && /course|class|lecture|taught|강의|수업|курс|предмет|lesson/i.test(q)) return englishAnswer(c);
    const loadIntent = ((RX.lighter.test(q) || RX.heavier.test(q) || /\b(1[2-9]|2[01])\b/.test(q)) && RX.load.test(q))
      || (/\b\d{1,2}\s*(credits?|cr)\b|\d{1,2}\s*학점|\d{1,2}\s*кредит/i.test(q) && !/how many|left|remain|남|остал|сколько/i.test(q));
    if (RX.track.test(q) && /required|mandatory|core|must take|필수|обязат/i.test(q)) return trackInfo(c, tracksMentioned[0] || short(c, c.profile.track));
    if (topics.length) return withLoad(c, q, topicAnswer(c, topics), loadIntent);
    if (loadIntent) return loadAnswer(c, q);
    if (RX.grad.test(q)) return gradAnswer(c);
    if (RX.prereq.test(q)) return { content: "Which course do you mean? Name it by code and I'll show what it needs and whether you have it, e.g. “What do I need for EE302?”", chips: sampleCode(c) ? [`What do I need for ${sampleCode(c)}?`] : [] };
    if (RX.plan.test(q)) return planAnswer(c);
    if (RX.status.test(q)) return statusAnswer(c);
    if (tracksMentioned.length && RX.track.test(q)) return trackInfo(c, tracksMentioned[0]);
    if (RX.track.test(q)) return trackInfo(c, short(c, c.profile.track));
    return {
      content: "I'm not sure what you mean yet. I can answer from your record and the course tables: requirements, next semester, when you'll graduate, a specific course (by code), or a field you're interested in.",
      chips: ["What should I take next semester?", "When can I graduate?", "I'm interested in robotics", sampleCode(c) ? `Can I take ${sampleCode(c)}?` : "Which courses can I take in summer?"],
    };
  }

  const noDoneNote = (c) => (c.done.size ? "" : `<p class="as-note">You haven't marked any passed courses, so this assumes you're starting from zero. <a href="#courses" data-goto="courses">Add your courses</a>.</p>`);

  function helpAnswer(c) {
    return {
      content: "Here's what I can do",
      html: `<p>Hi! I work from your profile (${esc(short(c, c.profile.track))}, ${plural(c.done.size, "course")} passed) and the course tables. Ask me things like:</p>
        <ul><li><b>Requirements</b>: what's missing, how many credits are left</li>
        <li><b>Planning</b>: what to take in ${esc(c.term.label)}, when you'll graduate, summer and winter options</li>
        <li><b>Courses</b>: “Can I take CSE301?”, prerequisites, when and where it usually runs</li>
        <li><b>Goals</b>: “I want to work on AI”, a 2nd major or minor, a lighter load</li></ul>
        <p class="muted small">Buttons in my answers change your plan or settings right away. Everything stays in this browser.</p>`,
      chips: ["What should I take next semester?", "How many credits do I still need?", "I want to work on AI after graduation"],
    };
  }

  function unknownCodes(c, unknown) {
    const sugg = [];
    unknown.forEach((u) => {
      const pre = u.raw.replace(/\d.*$/, ""), num = parseInt(u.raw.replace(/^\D+/, ""), 10);
      Object.keys(c.cat.courses).filter((k) => k.startsWith(pre) && !c.cat.courses[k].pseudo && canon(c, k) === k)
        .sort((a, b) => Math.abs(parseInt(a.replace(/^\D+/, ""), 10) - num) - Math.abs(parseInt(b.replace(/^\D+/, ""), 10) - num))
        .slice(0, 4).forEach((k) => sugg.push(k));
    });
    return {
      content: `I couldn't find ${unknown.map((u) => u.raw).join(", ")}`,
      html: `<p>I couldn't find <b>${esc(unknown.map((u) => u.raw).join(", "))}</b> in the loaded course tables. It may be a typo, a graduate course or a course that hasn't been offered recently.</p>
        ${sugg.length ? `<p>Did you mean ${sugg.map((k) => `${link(c, k)} <span class="muted">${esc(cleanTitle(c.cat.courses[k].title))}</span>`).join(", ")}?</p>` : ""}`,
      chips: sugg.slice(0, 3).map((k) => `Tell me about ${k}`),
    };
  }

  function courseInfo(c, known, unknown) {
    const has = P.makeHas(c.cat, c.done);
    const parts = [], actions = [], chips = [], texts = [];
    known.slice(0, 3).forEach(({ code }) => {
      const x = course(c, code);
      const pred = P.predictOffering(c.cat, x.code, c.term);
      const miss = P.missingPrereqs(x, has);
      const reg = P.regularity(c.cat, x.code);
      const passed = has(x.code), planned = inPlan(c, x.code);
      const tr = (x.tracks || []).map((t) => short(c, t.name) + (t.primary ? "" : " (elective)"));
      const unlocks = Object.values(c.cat.courses).filter((y) => !y.pseudo && canon(c, y.code) === y.code && (y.prereq || []).some((g) => g.some((p) => c.cat.equivOf(p).includes(x.code) || p === x.code))).map((y) => y.code);
      let verdict;
      if (passed) verdict = `✅ You've already passed it.`;
      else if (planned) verdict = `🗓️ It's already in your ${esc(c.term.label)} plan.`;
      else if (miss.length) verdict = `⛔ Not yet: you still need ${miss.map((g) => g.map((p) => link(c, p)).join(" or ")).join(" and ")}.`;
      else if (!offeredish(pred) || pred.prob <= 0.05) verdict = `🕒 You meet the prerequisites, but it's <b>${esc(pred.status)}</b> in ${esc(c.term.label)}.`;
      else verdict = `✅ Yes, you can take it in ${esc(c.term.label)}.`;
      const sec = (pred.sections || [])[0];
      const when = sec && slotText(sec);
      parts.push(`<div class="as-course">
        <p><span class="as-ccode">${link(c, x.code)}</span> <b>${esc(cleanTitle(x.title))}</b> <span class="muted">· ${x.credits} cr · ${esc(x.category || "")}${x.area ? " / " + esc(x.area) : ""}</span></p>
        <p>${verdict}</p>
        <ul>
          <li>${esc(c.term.label)}: ${S.statusBadge(pred)}${when ? ` <span class="muted">${esc(when)}${pred.basis && pred.status !== "confirmed" ? ` (as in ${esc(pred.basis.replace("-", " "))})` : ""}</span>` : ""}</li>
          <li>Prerequisites: ${(x.prereq || []).length ? x.prereq.map((g) => g.map((p) => `${link(c, p)}${has(p) ? " ✓" : ""}`).join(" or ")).join(" <span class=\"muted\">and</span> ") : "none"}</li>
          ${tr.length ? `<li>Tracks: ${esc(tr.join(", "))}</li>` : ""}
          ${x.guide ? `<li>Curriculum guide: year ${esc(x.guide.replace("-", ", semester "))}</li>` : ""}
          ${reg && reg.terms ? `<li>Offered in ${plural(reg.terms, "loaded term")}${reg.room ? `, usually in ${esc(reg.room)}` : ""}</li>` : x.curriculumOnly ? "<li>Not offered in any loaded term (curriculum only)</li>" : ""}
          ${unlocks.length ? `<li>Unlocks ${unlocks.slice(0, 6).map((u) => link(c, u)).join(", ")}${unlocks.length > 6 ? ` and ${unlocks.length - 6} more` : ""}</li>` : ""}
        </ul></div>`);
      texts.push(`${x.code} ${cleanTitle(x.title)}: ${passed ? "passed" : planned ? "in plan" : miss.length ? "missing prerequisites " + miss.map((g) => g.join(" or ")).join(", ") : pred.status + " in " + c.term.label}`);
      if (!passed && !planned) {
        if (!miss.length && pred.prob > 0.05) actions.push({ type: "add", code: x.code });
        miss.forEach((g) => { const ok = g.find((p) => addability(c, p).ok); if (ok) actions.push({ type: "add", code: canon(c, ok), label: `+ ${canon(c, ok)} (prerequisite)` }); });
        if (miss.length) chips.push(`What do I need for ${x.code}?`);
      }
      if (planned) actions.push({ type: "remove", code: x.code });
      if (!passed) actions.push({ type: "done", code: x.code, label: `I already passed ${x.code}` });
    });
    if (unknown.length) parts.push(`<p class="muted small">Not found: ${esc(unknown.map((u) => u.raw).join(", "))}</p>`);
    if (known.length > 3) parts.push(`<p class="muted small">Showing the first 3 courses. Ask about the others separately.</p>`);
    chips.push("What should I take next semester?");
    return { content: texts.join("\n"), html: parts.join(""), actions: dedupe(actions).slice(0, 8), chips: [...new Set(chips)].slice(0, 3) };
  }

  function addAnswer(c, known, unknown) {
    const ok = [], bad = [];
    known.forEach(({ code }) => { const a = addability(c, code); (a.ok ? ok : bad).push({ code, a }); });
    let html = "";
    if (ok.length) html += `<p>Ready to add to your ${esc(c.term.label)} plan: ${ok.map((o) => link(c, o.code)).join(", ")}. Press the button to confirm.</p>`;
    const seasonsOf = (code) => { const x = course(c, code); return [...new Set(Object.keys((x && x.offerings) || {}).map((id) => (c.cat.semesters.find((s) => s.id === id) || {}).season).filter(Boolean))]; };
    if (bad.length) html += `<ul>${bad.map((o) => { const ss = o.a.state === "off" ? seasonsOf(o.code) : []; return `<li>${link(c, o.code)}: ${esc(o.a.why)}${ss.length ? ` <span class="muted">(usually runs in ${esc(ss.map((s) => P.SEASON_LABEL[s]).join(" / "))})</span>` : ""}</li>`; }).join("")}</ul>`;
    if (unknown.length) html += `<p class="muted small">Not found: ${esc(unknown.map((u) => u.raw).join(", "))}</p>`;
    return { content: `Add ${ok.map((o) => o.code).join(", ") || "nothing"}`, html, actions: ok.map((o) => ({ type: "add", code: o.code })),
      chips: bad.filter((o) => o.a.state === "blocked").slice(0, 2).map((o) => `What do I need for ${o.code}?`) };
  }

  function removeAnswer(c, known) {
    const yes = known.filter(({ code }) => inPlan(c, code)), no = known.filter(({ code }) => !inPlan(c, code));
    let html = yes.length ? `<p>Remove ${yes.map((o) => link(c, o.code)).join(", ")} from your ${esc(c.term.label)} plan?</p>` : "";
    if (no.length) html += `<p class="muted">${no.map((o) => link(c, o.code)).join(", ")} ${no.length === 1 ? "isn't" : "aren't"} in your ${esc(c.term.label)} plan.</p>`;
    return { content: `Remove ${yes.map((o) => o.code).join(", ") || "nothing"}`, html, actions: yes.map((o) => ({ type: "remove", code: o.code })), chips: ["What should I take next semester?"] };
  }

  function passedAnswer(c, known) {
    const has = P.makeHas(c.cat, c.done);
    const todo = known.filter(({ code }) => !has(code));
    return {
      content: "Mark courses as passed",
      html: todo.length ? `<p>Mark ${todo.map((o) => link(c, o.code)).join(", ")} as passed? Your requirements and plan update right away.</p>`
        : `<p>${known.map((o) => link(c, o.code)).join(", ")} ${known.length === 1 ? "is" : "are"} already marked as passed.</p>`,
      actions: todo.map((o) => ({ type: "done", code: o.code })),
      chips: ["How many credits do I still need?"],
    };
  }

  function statusAnswer(c) {
    const ev = P.evaluate(c.data, c.cat, c.profile, c.done, c.extra || {});
    const by = (id) => ev.credits.find((x) => x.id === id);
    const tot = by("total"), basic = by("basic"), adv = by("advanced");
    if (ev.graduated) return { content: "You meet every graduation requirement.", html: `<p>🎓 <b>You meet every graduation requirement</b> (${tot.have}/${tot.need} credits). Check with the academic office before applying.</p>`, chips: ["Suggest electives for AI", "Add a minor"] };
    const open = ev.credits.filter((x) => !x.met && !["total", "basic", "advanced"].includes(x.id));
    const needs = ev.needs.filter((n) => !n.met);
    const has = P.makeHas(c.cat, c.done);
    const needLi = (n) => {
      const codes = n.any || n.of || (n.sets || []).flat();
      const opts = codes.slice(0, 4).map((x) => link(c, x)).join(n.kind === "sets" ? ", " : " or ");
      return `<li>${esc(n.label)} <span class="muted">${opts ? "· " + opts : ""}</span></li>`;
    };
    const html = `${noDoneNote(c)}<p><b>${Math.max(0, tot.need - tot.have)} credits to go</b> (${tot.have}/${tot.need}). Basic ${basic.have}/${basic.need}, advanced ${adv.have}/${adv.need}.</p>
      ${open.length ? `<h4>Credit areas still short</h4><ul>${open.map((x) => `<li>${esc(x.label)}: <b>${x.have}</b>/${x.need} <span class="muted">(${x.need - x.have} left)</span></li>`).join("")}</ul>` : ""}
      ${needs.length ? `<h4>Required courses still open (${needs.length})</h4><ul>${needs.slice(0, 8).map(needLi).join("")}</ul>${needs.length > 8 ? `<p class="muted small">…and ${needs.length - 8} more on the Overview tab.</p>` : ""}` : ""}`;
    const nextAdd = (live && live.plan && live.plan.picks || []).filter((p) => (p.needs || []).length && !has(p.code)).slice(0, 0);
    return {
      content: `${tot.need - tot.have} credits to go (${tot.have}/${tot.need}); ${needs.length} required courses open; short in ${open.map((x) => x.label).join(", ")}`,
      html, actions: [{ type: "goto", tab: "overview", label: "Open Overview" }, ...nextAdd],
      chips: ["What should I take next semester?", "When can I graduate?"],
    };
  }

  function planAnswer(c) {
    const codes = planCodes();
    const pl = live && live.plan;
    const byCode = new Map(((pl && pl.picks) || []).map((p) => [p.code, p]));
    const rows = codes.map((code) => ({ code, x: course(c, code), p: byCode.get(code) })).filter((r) => r.x);
    const credits = rows.reduce((s, r) => s + (r.x.credits || 0), 0);
    if (!rows.length) {
      const ev = P.evaluate(c.data, c.cat, c.profile, c.done, c.extra || {});
      return { content: "Your plan is empty", html: ev.graduated ? `<p>🎓 Nothing left to plan: you meet every requirement.</p>`
        : `<p>I couldn't find courses for ${esc(c.term.label)}. You may have removed them all, or nothing you can take is offered then. Try another term on the Plan tab.</p>`,
        actions: [{ type: "goto", tab: "plan", label: "Open Plan" }], chips: ["When can I graduate?"] };
    }
    const alts = ((pl && pl.eligible) || []).filter((e) => !codes.includes(e.code) && !e.c.pseudo).slice(0, 4);
    const conflicts = [...document.querySelectorAll("#picks tr.conflict strong")].map((s) => s.textContent.trim());
    const html = `${noDoneNote(c)}<p>Your <b>${esc(c.term.label)}</b> plan has ${plural(rows.length, "course")}, <b>${credits} credits</b> (limit ${c.profile.maxCredits}):</p>
      <ul>${rows.map((r) => `<li>${link(c, r.code)} ${esc(cleanTitle(r.x.title))} <span class="muted">${r.x.credits} cr${r.p && r.p.reasons && r.p.reasons[0] ? " · " + esc(r.p.reasons[0]) : ""}</span></li>`).join("")}</ul>
      ${conflicts.length ? `<p class="bad">⚠ Time conflict between ${esc(conflicts.join(", "))}. Pick other sections on the Plan tab.</p>` : ""}
      ${alts.length ? `<h4>Good alternatives</h4><ul>${alts.map((e) => `<li>${link(c, e.code)} ${esc(cleanTitle(e.c.title))} <span class="muted">${e.c.credits} cr · ${esc((e.reasons || [])[0] || "")}</span></li>`).join("")}</ul>` : ""}`;
    return {
      content: `${c.term.label} plan: ${rows.map((r) => r.code).join(", ")} (${credits} cr)`,
      html, actions: [{ type: "goto", tab: "plan", label: "Open Plan" }, ...alts.slice(0, 3).map((e) => ({ type: "add", code: e.code }))],
      chips: ["Make my load lighter", "Do I have time conflicts?", "When can I graduate?"],
    };
  }

  function gradAnswer(c) {
    const ev = P.evaluate(c.data, c.cat, c.profile, c.done, c.extra || {});
    if (ev.graduated) return { content: "You can graduate now", html: `<p>🎓 You already meet every requirement.</p>`, chips: [] };
    const rm = P.roadmap(c.data, c.cat, c.profile, c.done, c.extra || {}, c.term, 12);
    const terms = rm.terms;
    const regular = terms.filter((t) => !t.seasonal).length;
    const last = terms[terms.length - 1];
    const by = (id) => rm.final.credits.find((x) => x.id === id);
    const leftNeeds = rm.final.needs.filter((n) => !n.met), leftCred = rm.final.credits.filter((x) => !x.met);
    let html = noDoneNote(c);
    if (rm.final.graduated && last) html += `<p>At up to ${c.profile.maxCredits} credits a semester you could finish in <b>${plural(regular, "semester")}</b>, with <b>${esc(last.term.label)}</b> as your last term.</p>`;
    else html += `<p>The planner can't fit everything automatically${last ? ` by ${esc(last.term.label)}` : ""}. Some requirements need you: ${esc([...leftCred.map((x) => x.label), ...leftNeeds.map((n) => n.label)].slice(0, 4).join("; "))}.</p>`;
    if (terms.length) html += `<ul>${terms.slice(0, 10).map((t) => `<li><b>${esc(t.term.label)}</b> <span class="muted">${t.credits} cr</span> · ${t.picks.slice(0, 5).map((p) => link(c, p.code)).join(", ")}${t.picks.length > 5 ? ` +${t.picks.length - 5}` : ""}</li>`).join("")}</ul>`;
    const ugrp = by("ugrp"), intern = by("intern");
    if ((ugrp && !ugrp.met) || (intern && !intern.met)) html += `<p class="muted small">UGRP research and the internship are planned by hand. Enter them in Settings when you sign up.</p>`;
    const actions = [{ type: "goto", tab: "roadmap", label: "Open Roadmap" }];
    if (c.profile.maxCredits < 21) actions.push({ type: "set", field: "maxCredits", value: Math.min(21, c.profile.maxCredits + 3), label: `Try ${Math.min(21, c.profile.maxCredits + 3)} cr / semester` });
    if (!c.profile.seasonal) actions.push({ type: "set", field: "seasonal", value: true });
    return { content: last ? `Projected last term: ${last.term.label} (${regular} semesters)` : "Couldn't build a roadmap", html, actions, chips: ["What should I take next semester?", "Which courses can I take in summer?"] };
  }

  function conflictAnswer(c) {
    const pl = live && live.plan;
    const rows = [...document.querySelectorAll("#picks tr.conflict strong")].map((s) => s.textContent.trim());
    const codes = planCodes();
    const noTime = codes.filter((code) => { const p = pl && pl.picks.find((x) => x.code === code); return !p || !p.section || !(p.section.slots || []).length; });
    let html = rows.length ? `<p class="bad">⚠ These courses overlap in your ${esc(c.term.label)} plan: ${rows.map((x) => link(c, x)).join(", ")}.</p><p>Pick another section on the Plan tab, or remove one of them.</p>`
      : codes.length ? `<p>✅ No time conflicts in your ${esc(c.term.label)} plan (${plural(codes.length, "course")}).</p>` : `<p>Your ${esc(c.term.label)} plan is empty.</p>`;
    if (noTime.length && codes.length) html += `<p class="muted small">No timetable data yet for ${noTime.map((x) => esc(x)).join(", ")}, so they can't be checked.</p>`;
    return { content: rows.length ? `Conflicts: ${rows.join(", ")}` : "No conflicts", html, actions: [{ type: "goto", tab: "plan", label: "Open Plan" }, ...rows.slice(0, 3).map((x) => ({ type: "remove", code: x }))] };
  }

  function eligibleIn(c, term, filter) {
    const has = P.makeHas(c.cat, c.done);
    return Object.values(c.cat.courses).filter((x) => !x.pseudo && canon(c, x.code) === x.code && !has(x.code) && !P.missingPrereqs(x, has).length)
      .map((x) => ({ x, pred: P.predictOffering(c.cat, x.code, term) }))
      .filter((o) => offeredish(o.pred) && o.pred.prob > 0.05 && (!filter || filter(o)));
  }

  function englishAnswer(c) {
    const mine = new Set([c.profile.track, c.profile.track2].filter(Boolean));
    const list = eligibleIn(c, c.term, (o) => (o.pred.sections || []).some((s) => s.english))
      .sort((a, b) => ((b.x.tracks || []).some((t) => mine.has(t.name)) - (a.x.tracks || []).some((t) => mine.has(t.name))) || b.pred.prob - a.pred.prob || a.x.code.localeCompare(b.x.code));
    if (!list.length) return { content: "No English-taught courses found", html: `<p>I couldn't find English-taught courses you can take in ${esc(c.term.label)} with the loaded tables.</p>` };
    return {
      content: `English-taught in ${c.term.label}: ${list.slice(0, 8).map((o) => o.x.code).join(", ")}`,
      html: `<p>English-taught courses you can take in <b>${esc(c.term.label)}</b> (your track first):</p><ul>${list.slice(0, 8).map((o) => `<li>${link(c, o.x.code)} ${esc(cleanTitle(o.x.title))} <span class="muted">${o.x.credits} cr</span> ${S.statusBadge(o.pred)}</li>`).join("")}</ul>
        ${list.length > 8 ? `<p class="muted small">${list.length - 8} more. Ask about a field to narrow it down.</p>` : ""}`,
      actions: list.slice(0, 4).filter((o) => addability(c, o.x.code).ok).map((o) => ({ type: "add", code: o.x.code })),
    };
  }

  function seasonalAnswer(c) {
    const last = c.cat.semesters[c.cat.semesters.length - 1];
    const now = c.term;
    const next = P.nextTerms(now.year, now.season, 4, false).concat(P.nextTerms(last.year, last.season, 4, false)).filter((t) => t.season === "summer" || t.season === "winter").sort((a, b) => a.key - b.key)[0];
    const hasSeasonal = c.cat.semesters.some((s) => s.season === "summer" || s.season === "winter");
    if (!next || !hasSeasonal) return { content: "No summer/winter data", html: `<p>The loaded tables have no summer or winter sessions, so I can't predict them yet.</p>` };
    const list = eligibleIn(c, next).sort((a, b) => b.pred.prob - a.pred.prob || a.x.code.localeCompare(b.x.code));
    const t2 = next.season === "summer" ? P.nextTerms(next.year, next.season, 2, false).find((t) => t.season === "winter") : P.nextTerms(next.year, next.season, 2, false).find((t) => t.season === "summer");
    const list2 = t2 ? eligibleIn(c, t2).sort((a, b) => b.pred.prob - a.pred.prob).slice(0, 5) : [];
    const ul = (l) => `<ul>${l.slice(0, 6).map((o) => `<li>${link(c, o.x.code)} ${esc(cleanTitle(o.x.title))} <span class="muted">${o.x.credits} cr</span> ${S.statusBadge(o.pred)}</li>`).join("")}</ul>`;
    let html = `<p>Summer and winter sessions are short (up to ${c.profile.seasonalMaxCredits || 6} credits in your settings). Courses you could take:</p>`;
    html += list.length ? `<h4>${esc(next.label)}</h4>${ul(list)}` : `<p class="muted">Nothing you can take is expected in ${esc(next.label)}.</p>`;
    if (list2.length && t2) html += `<h4>${esc(t2.label)}</h4>${ul(list2)}`;
    html += `<p class="muted small">Seasonal sessions are also a good time for the 1-credit internship.</p>`;
    const actions = [];
    if (!c.profile.seasonal) actions.push({ type: "set", field: "seasonal", value: true });
    actions.push({ type: "goto", tab: "roadmap", label: "See it in the Roadmap" });
    return { content: `Seasonal options: ${list.slice(0, 6).map((o) => o.x.code).join(", ")}`, html, actions, chips: ["When can I graduate?"] };
  }

  function loadTarget(c, q) {
    const n = (q.match(/\b(1[2-9]|2[01])\b/) || [])[1];
    const cur = +c.profile.maxCredits || 18;
    if (n) return +n;
    if (RX.lighter.test(q)) return Math.max(12, cur - 3);
    if (RX.heavier.test(q)) return Math.min(21, cur + 3);
    return null;
  }
  function loadAnswer(c, q) {
    const cur = +c.profile.maxCredits || 18;
    const out = q.match(/\b(\d{1,2})\b/);
    if (out && !/\b(1[2-9]|2[01])\b/.test(q) && /credit|학점|кредит/i.test(q)) {
      return { content: "Load must be 12–21 credits", html: `<p>DGIST regular semesters allow <b>12 to 21 credits</b>. ${+out[1] < 12 ? "Below 12 you'd be part-time, which needs approval." : "Above 21 needs special approval."} Want me to use the nearest allowed value?</p>`,
        actions: [{ type: "set", field: "maxCredits", value: +out[1] < 12 ? 12 : 21 }] };
    }
    const v = loadTarget(c, q);
    if (v == null || v === cur) return { content: `Your limit is ${cur} credits`, html: `<p>Your plan uses up to <b>${cur} credits</b> per semester${v === cur ? " already" : ""}. The allowed range is 12–21.</p>`,
      actions: [cur > 12 && { type: "set", field: "maxCredits", value: Math.max(12, cur - 3) }, cur < 21 && { type: "set", field: "maxCredits", value: Math.min(21, cur + 3) }].filter(Boolean) };
    const ev = P.evaluate(c.data, c.cat, c.profile, c.done, c.extra || {});
    const tot = ev.credits.find((x) => x.id === "total");
    const left = Math.max(0, tot.need - tot.have);
    const sem = (x) => Math.ceil(left / x);
    return {
      content: `Change load from ${cur} to ${v} credits`,
      html: `<p>Set your limit from ${cur} to <b>${v} credits</b> per semester? With ${left} credits left that's roughly <b>${plural(sem(v), "semester")}</b> instead of ${sem(cur)}.</p>${v < cur ? `<p class="muted small">Lighter terms are fine, but watch the prerequisite chains: they can push required courses back a year.</p>` : `<p class="muted small">Heavier terms finish sooner, but more than 18 credits is a lot alongside UGRP.</p>`}`,
      actions: [{ type: "set", field: "maxCredits", value: v }], chips: ["When can I graduate?", "What should I take next semester?"],
    };
  }
  function withLoad(c, q, ans, loadIntent) {
    if (!loadIntent) return ans;
    const v = loadTarget(c, q);
    if (v == null || v === +c.profile.maxCredits) return ans;
    return { ...ans, html: ans.html + `<p>You also asked for a ${v < c.profile.maxCredits ? "lighter" : "heavier"} load: set your limit to <b>${v} credits</b>?</p>`, actions: [...(ans.actions || []), { type: "set", field: "maxCredits", value: v }] };
  }

  function track2Answer(c, q, mentioned) {
    const p = c.profile;
    const mode = RX.major2.test(q) ? "major" : "minor";
    const sh = mentioned.find((s) => s !== short(c, p.track));
    const name = sh && trackByShort(c, sh);
    if (mentioned.length && !name) return { content: "That's your main track", html: `<p>${esc(short(c, p.track))} is already your main track. A ${mode === "minor" ? "minor" : "2nd major"} has to be a different one.</p>`, chips: ["Which minor fits AI?", "Add EE as a minor"] };
    if (!name) {
      const opts = Object.entries(c.data.tracks).filter(([n]) => n !== p.track);
      return {
        content: "Which track for the 2nd major/minor?",
        html: `<p>A <b>minor</b> needs 18 track credits, a <b>2nd major</b> 27 (up to 6 credits can be shared with your main track). Which one?</p>
          <ul>${opts.map(([n, t]) => `<li><b>${esc(t.short)}</b> ${esc(n)}${p.track2 === n && p.track2Mode !== "none" ? ` <span class="muted">(currently your ${p.track2Mode === "minor" ? "minor" : "2nd major"})</span>` : ""}</li>`).join("")}</ul>`,
        chips: opts.slice(0, 4).map(([, t]) => `Add ${t.short} as a ${mode === "major" ? "2nd major" : "minor"}`),
      };
    }
    const t = c.data.tracks[name];
    const spec = mode === "minor" ? t.minor : t.major;
    const req = [...(spec.all || []), ...(spec.oneOf || []), ...(spec.of || [])];
    const has = P.makeHas(c.cat, c.done);
    const already = req.filter(has);
    const same = p.track2 === name && p.track2Mode === mode;
    const switching = p.track2 === name && p.track2Mode && p.track2Mode !== "none" && !same;
    return {
      content: `${t.short} as ${mode}`,
      html: `${switching ? `<p>You currently have ${esc(t.short)} as a <b>${p.track2Mode === "minor" ? "minor" : "2nd major"}</b>.</p>` : ""}<p>${same ? "You already have" : switching ? "Switching to" : "Adding"} <b>${esc(t.short)}</b> (${esc(name)}) as a <b>${mode === "minor" ? "minor" : "2nd major"}</b>: ${mode === "minor" ? 18 : 27} track credits${spec.nOf ? `, including ${spec.nOf} of the listed courses` : req.length ? " plus its required courses" : ""}.</p>
        ${req.length ? `<h4>Required</h4><ul>${req.slice(0, 10).map((x) => `<li>${link(c, x)} ${esc(cleanTitle((course(c, x) || {}).title || ""))}${has(x) ? " ✓" : ""}</li>`).join("")}</ul>` : ""}
        ${already.length ? `<p class="muted small">You've already passed ${already.length} of them.</p>` : ""}
        ${t.note ? `<p class="muted small">${esc(t.note)}</p>` : ""}
        ${p.track2 && p.track2 !== name && p.track2Mode !== "none" ? `<p class="muted small">This replaces your current ${esc(short(c, p.track2))} ${esc(p.track2Mode)}.</p>` : ""}`,
      actions: [{ type: "set", field: "track2", value: name, mode }, mode === "minor" ? { type: "set", field: "track2", value: name, mode: "major" } : { type: "set", field: "track2", value: name, mode: "minor" }],
      chips: ["When can I graduate?", "What should I take next semester?"],
    };
  }
  function dropTrack2(c) {
    const p = c.profile;
    if (!p.track2 || p.track2Mode === "none") return { content: "No 2nd track set", html: `<p>You don't have a 2nd major or minor set.</p>` };
    return { content: "Drop 2nd track", html: `<p>Drop your <b>${esc(short(c, p.track2))} ${esc(p.track2Mode)}</b>? Its courses stay counted as general credits.</p>`, actions: [{ type: "set", field: "track2", value: "" }] };
  }

  function trackInfo(c, sh) {
    const name = trackByShort(c, sh) || c.profile.track;
    const t = c.data.tracks[name]; if (!t) return helpAnswer(c);
    const has = P.makeHas(c.cat, c.done);
    const req = [...(t.major.all || [])];
    const mine = name === c.profile.track;
    return {
      content: `${t.short} required courses: ${req.join(", ")}`,
      html: `<p><b>${esc(name)}</b> (${esc(t.short)})${mine ? ", your main track" : ""}: 27 track credits and these required courses:</p>
        <ul>${req.map((x) => `<li>${link(c, x)} ${esc(cleanTitle((course(c, x) || {}).title || ""))}${has(x) ? " ✓" : ""}</li>`).join("")}
        ${t.major.oneOf ? `<li>One of ${t.major.oneOf.map((x) => link(c, x)).join(" / ")}${t.major.oneOf.some(has) ? " ✓" : ""}</li>` : ""}</ul>
        ${(t.basic || []).length ? `<p class="muted small">Track basics: ${esc(t.basic.map((b) => b.label).join("; "))}</p>` : ""}${t.note ? `<p class="muted small">${esc(t.note)}</p>` : ""}`,
      actions: mine ? [] : [{ type: "set", field: "track2", value: name, mode: "minor" }],
      chips: mine ? ["How many credits do I still need?"] : [`Add ${t.short} as a 2nd major`],
    };
  }

  function topicAnswer(c, topics) {
    const has = P.makeHas(c.cat, c.done);
    const kws = topics.flatMap((t) => t.kw);
    const relShorts = new Set(topics.flatMap((t) => t.tracks));
    const scored = Object.values(c.cat.courses).filter((x) => !x.pseudo && !has(x.code) && canon(c, x.code) === x.code).map((x) => {
      const t = cleanTitle(x.title).toLowerCase();
      const hit = kws.filter((k) => t.includes(k)).length;
      const rel = (x.tracks || []).some((tr) => relShorts.has(short(c, tr.name))) ? 1 : 0;
      return { x, hit, rel };
    }).filter((s) => s.hit).sort((a, b) => b.hit + b.rel - (a.hit + a.rel) || a.x.level - b.x.level || a.x.code.localeCompare(b.x.code));
    const now = [], later = [];
    scored.forEach(({ x }) => {
      const miss = P.missingPrereqs(x, has);
      const pred = P.predictOffering(c.cat, x.code, c.term);
      if (!miss.length && offeredish(pred) && pred.prob > 0.05 && !inPlan(c, x.code)) now.push({ x, pred });
      else if (!inPlan(c, x.code)) later.push({ x, miss, pred });
    });
    const curT = [c.profile.track, c.profile.track2Mode !== "none" ? c.profile.track2 : ""].filter(Boolean).map((n) => short(c, n));
    const trackSugg = [...relShorts].filter((s) => !curT.includes(s) && trackByShort(c, s));
    const li = (o, extra) => `<li>${link(c, o.x.code)} ${esc(cleanTitle(o.x.title))} <span class="muted">${o.x.credits} cr</span> ${extra || ""}</li>`;
    const names = topics.map((t) => t.name).join(" + ");
    let html = `${noDoneNote(c)}<p>For <b>${esc(names)}</b>, here's what fits your record:</p>`;
    if (now.length) html += `<h4>You can take these in ${esc(c.term.label)}</h4><ul>${now.slice(0, 6).map((o) => li(o, S.statusBadge(o.pred))).join("")}</ul>`;
    if (later.length) html += `<h4>Later</h4><ul>${later.slice(0, 5).map((o) => li(o, o.miss.length ? `<span class="muted">needs ${o.miss.map((g) => g.map((p) => esc(p)).join(" or ")).join(", ")}</span>` : `<span class="muted">not expected in ${esc(c.term.label)}</span>`)).join("")}</ul>`;
    if (!now.length && !later.length) html += `<p class="muted">No matching course titles in the loaded tables. Try a more specific field.</p>`;
    const actions = now.slice(0, 4).map((o) => ({ type: "add", code: o.x.code }));
    if (trackSugg.length && (!c.profile.track2 || c.profile.track2Mode === "none")) {
      html += `<p>A <b>${esc(trackSugg[0])} minor</b> would make this official on your diploma (18 credits).</p>`;
      actions.push({ type: "set", field: "track2", value: trackByShort(c, trackSugg[0]), mode: "minor" });
    }
    return {
      content: `For ${names}: now ${now.slice(0, 6).map((o) => o.x.code).join(", ") || "none"}; later ${later.slice(0, 5).map((o) => o.x.code).join(", ") || "none"}`,
      html, actions,
      chips: [trackSugg[0] ? `What does a ${trackSugg[0]} minor need?` : null, later[0] ? `What do I need for ${later[0].x.code}?` : null, "Make my load lighter"].filter(Boolean),
    };
  }

  function dedupe(actions) {
    const seen = new Set();
    return actions.filter((a) => { const k = a.type + ":" + (a.code || a.field + "=" + a.value + (a.mode || "")); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  // other tabs may change the plan while a chat is visible; keep the mode badge honest when the network changes
  window.addEventListener("online", () => { if (ai.state === "off") ai.at = 0; renderHead(); });
  window.addEventListener("offline", renderHead);
})();
