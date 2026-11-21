/* Import completed courses from the DGIST portal through the local backend (scripts/portal_server.py).
   Credentials are encrypted in the browser (AES-256-GCM, key wrapped with the server's RSA-OAEP key)
   and never stored. Public API: PortalImport.open(); any element with [data-portal-import] opens it.
   On success it updates the planner state in localStorage (dgistPlanner.v1) and reloads the page,
   after dispatching document "planner:portal-import" with {result}. */
(function () {
  "use strict";
  const STORE = "dgistPlanner.v1";
  // window.PLANNER_API_BASE = "https://host" lets a static copy of the page use a hosted backend
  const API = String(window.PLANNER_API_BASE || "").replace(/\/$/, "") + "/api/portal";
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- crypto ---------- */
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  let keyInfo = null;
  async function serverKey() {
    if (keyInfo) return keyInfo;
    const r = await fetch(`${API}/key`, { cache: "no-store" });
    if (!r.ok) throw new Error("backend-missing");
    const k = await r.json();
    const der = Uint8Array.from(atob(k.pem.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
    const pub = await crypto.subtle.importKey("spki", der, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
    return (keyInfo = { kid: k.kid, pub });
  }
  async function seal(obj) {
    const k = await serverKey();
    const nonce = b64(crypto.getRandomValues(new Uint8Array(18)));
    const plain = new TextEncoder().encode(JSON.stringify({ ...obj, ts: Date.now(), nonce }));
    const aesRaw = crypto.getRandomValues(new Uint8Array(32));
    const aes = await crypto.subtle.importKey("raw", aesRaw, "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(k.kid) }, aes, plain);
    const wrapped = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, k.pub, aesRaw);
    plain.fill(0); aesRaw.fill(0);
    return { kid: k.kid, enc: { k: b64(wrapped), iv: b64(iv), ct: b64(ct) } };
  }
  async function post(path, body) {
    const r = await fetch(`${API}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", credentials: "omit", mode: "cors" });
    let j = {};
    try { j = await r.json(); } catch (e) { /* non-JSON */ }
    if (r.status === 409) keyInfo = null;
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }

  /* ---------- UI ---------- */
  const CSS = `
  .pi-back{position:fixed;inset:0;background:rgba(10,12,18,.55);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px}
  .pi-card{background:var(--card,#fff);color:var(--fg,#1d2330);border:1px solid var(--line,#e2e5eb);border-radius:14px;width:min(440px,100%);max-height:92vh;overflow:auto;padding:20px 22px;box-shadow:0 20px 60px rgba(0,0,0,.25);font-size:15px}
  .pi-card h2{margin:0 0 4px;font-size:19px}
  .pi-card p{margin:6px 0;color:var(--muted,#6b7385);font-size:13.5px;line-height:1.45}
  .pi-card label{display:block;margin:12px 0 0;font-size:13px;color:var(--muted,#6b7385)}
  .pi-card input,.pi-card select{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:9px 11px;font:inherit;color:inherit;background:var(--bg,#f6f7f9);border:1px solid var(--line,#e2e5eb);border-radius:8px}
  .pi-card input:focus{outline:2px solid var(--accent,#2f6fde);outline-offset:-1px}
  .pi-seg{display:flex;gap:6px;margin-top:6px}.pi-seg button{flex:1}
  .pi-card button{font:inherit;cursor:pointer;border-radius:8px;padding:9px 14px;border:1px solid var(--line,#e2e5eb);background:var(--bg,#f6f7f9);color:inherit}
  .pi-card button.on,.pi-card button.primary{background:var(--accent,#2f6fde);border-color:var(--accent,#2f6fde);color:#fff}
  .pi-card button:disabled{opacity:.6;cursor:wait}
  .pi-row{display:flex;gap:8px;justify-content:flex-end;margin-top:18px}
  .pi-err{color:var(--bad,#d23c3c);font-size:13.5px;margin-top:10px}
  .pi-lock{display:flex;gap:6px;align-items:flex-start;font-size:12.5px;color:var(--muted,#6b7385);margin-top:14px;line-height:1.4}
  .pi-code{font-size:26px!important;letter-spacing:.35em;text-align:center;font-variant-numeric:tabular-nums}
  .pi-terms{margin:10px 0 0;padding:0;list-style:none;font-size:13.5px}.pi-terms li{padding:5px 0;border-top:1px solid var(--line,#e2e5eb)}
  .pi-terms b{display:inline-block;min-width:96px}
  .pi-pre{background:var(--bg,#f6f7f9);border:1px solid var(--line,#e2e5eb);border-radius:8px;padding:8px 10px;font:12.5px ui-monospace,monospace;word-break:break-all;margin-top:6px}
  .pi-inline-btn{margin:0 0 8px}`;
  function ensureCss() { if (!$("#pi-css")) { const s = document.createElement("style"); s.id = "pi-css"; s.textContent = CSS; document.head.appendChild(s); } }

  const PENDING = "dgistPlanner.piPending", RESUME = "dgistPlanner.piResume", LASTID = "dgistPlanner.piUser";
  const ss = {
    get(k) { try { const v = JSON.parse(sessionStorage.getItem(k) || "null"); return v && (!v.expiresAt || v.expiresAt > Date.now()) ? v : null; } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const lastId = { get() { try { return localStorage.getItem(LASTID) || ""; } catch (e) { return ""; } }, set(v) { try { localStorage.setItem(LASTID, v); } catch (e) { /* ignore */ } } };

  let back = null, step = "";
  function close() { if (back) { back.remove(); back = null; document.removeEventListener("keydown", onKey); } step = ""; }
  // backdrop / Escape: never kill a running request; on the code step just hide (the login stays pending)
  function dismiss() { if (step === "wait") return; close(); }
  function onKey(e) { if (e.key === "Escape") dismiss(); }
  function shell(inner) {
    ensureCss();
    if (!back) {
      back = document.createElement("div"); back.className = "pi-back";
      back.addEventListener("mousedown", (e) => { if (e.target === back) dismiss(); });
      document.addEventListener("keydown", onKey);
      document.body.appendChild(back);
    }
    back.innerHTML = `<div class="pi-card" role="dialog" aria-modal="true" aria-labelledby="pi-title">${inner}</div>`;
    const f = back.querySelector("input:not([type=hidden])"); if (f) f.focus();
    return back.firstElementChild;
  }
  const LOCK = `<div class="pi-lock"><span>🔒</span><span>Encrypted in your browser and sent only to the planner's server, which logs in to DGIST for you. Nothing is saved; the password is dropped right after login.</span></div>`;

  function viewMissing() {
    const c = shell(`<h2 id="pi-title">Import from DGIST portal</h2>
      <p>Import is temporarily unavailable. You can tick the courses you've taken by hand in <b>My courses</b>.</p>
      <details style="margin-top:10px"><summary style="font-size:12.5px;color:var(--muted,#6b7385);cursor:pointer">Developer note</summary>
      <div class="pi-pre">uv run --with 'httpx[http2]' --with brotli --with cryptography python3 scripts/portal_server.py</div></details>
      <div class="pi-row"><button data-x>Close</button></div>`);
    c.querySelector("[data-x]").onclick = close;
  }
  function viewInsecure() {
    const c = shell(`<h2 id="pi-title">Import from DGIST portal</h2>
      <p>This page isn't opened over a secure connection (https), so the browser can't encrypt your password. Open the planner through its https link, or tick your courses by hand in <b>My courses</b>.</p>
      <div class="pi-row"><button data-x>Close</button></div>`);
    c.querySelector("[data-x]").onclick = close;
  }

  function viewLogin(err) {
    step = "login";
    let mode = "manual", via = "email";
    const c = shell(`<h2 id="pi-title">Import from DGIST portal</h2>
      <p>Fills in the courses you've passed, your enrollment year and semesters. Failed or withdrawn courses are skipped.</p>
      ${savedAvail ? `<button type="button" class="primary" data-saved style="width:100%;margin-top:10px">Use saved login (this computer)</button>
        <p style="text-align:center;font-size:12.5px;margin:8px 0 0">or log in with another account</p>` : ""}
      <form method="post" action="javascript:void(0)">
        <label>Portal login ID<input name="username" id="pi-username" placeholder="name.surname" autocomplete="username" autocapitalize="off" spellcheck="false" value="${esc(lastId.get())}" required></label>
        <label>Password<input name="password" id="pi-password" type="password" autocomplete="current-password" required></label>
        <label>Send the 2-step code by</label>
        <div class="pi-seg" data-via><button type="button" data-v="email" class="on">E-mail</button><button type="button" data-v="sms">SMS</button></div>
        <label>Enter the code</label>
        <div class="pi-seg" data-mode><button type="button" data-m="manual" class="on">I'll type it</button><button type="button" data-m="auto">Read it from Gmail</button></div>
        <div data-gmail hidden>
          <label>Gmail address<input name="gmailUser" type="email" placeholder="you@gmail.com" autocomplete="off"></label>
          <label>Gmail app password<input name="gmailPass" type="password" placeholder="16 letters, from myaccount.google.com/apppasswords" autocomplete="off"></label>
          <p>The code e-mail (or an SMS forwarded to Gmail) is read once and the app password is dropped.</p>
        </div>
        ${err ? `<div class="pi-err">${esc(err)}</div>` : ""}
        ${LOCK}
        <div class="pi-row"><button type="button" data-x>Cancel</button><button class="primary" type="submit">Continue</button></div>
      </form>`);
    const seg = (sel, attr, set) => c.querySelectorAll(`${sel} button`).forEach((b) => (b.onclick = () => {
      c.querySelectorAll(`${sel} button`).forEach((x) => x.classList.toggle("on", x === b)); set(b.getAttribute(attr));
    }));
    seg("[data-via]", "data-v", (v) => (via = v));
    seg("[data-mode]", "data-m", (m) => { mode = m; c.querySelector("[data-gmail]").hidden = m !== "auto"; });
    c.querySelector("[data-x]").onclick = close;
    const sb = c.querySelector("[data-saved]");
    if (sb) sb.onclick = async () => {
      viewWait(`Logging in with the saved login and asking DGIST to send a code by ${via === "sms" ? "SMS" : "e-mail"}…`);
      try {
        const k = await serverKey();
        const res = await post("start-saved", { kid: k.kid, via });
        if (res.done) viewResult(res.result);
        else { ss.set(PENDING, { sid: res.sid, via: res.via, expiresAt: Date.now() + (res.expiresIn || 300) * 1000 }); viewCode(res.sid, res.via); }
      } catch (ex) { viewLogin(ex.message); }
    };
    const form = c.querySelector("form");
    if (lastId.get()) { const pw = c.querySelector("#pi-password"); if (pw) setTimeout(() => pw.focus(), 0); }
    form.onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const payload = { user: String(f.get("username") || "").trim(), pass: String(f.get("password") || ""), via };
      if (mode === "auto") { payload.gmailUser = String(f.get("gmailUser") || "").trim(); payload.gmailPass = String(f.get("gmailPass") || ""); }
      // let the browser offer "Save password" after a successful login (the form must not be reset before that)
      let cred = null;
      try { if (window.PasswordCredential) cred = new PasswordCredential({ id: payload.user, password: payload.pass, name: payload.user }); } catch (err) { cred = null; }
      viewWait(mode === "auto" ? "Logging in and waiting for the code in Gmail…" : `Logging in and asking DGIST to send a code by ${via === "sms" ? "SMS" : "e-mail"}…`);
      try {
        const res = await post("start", await seal(payload));
        lastId.set(payload.user);
        if (cred && navigator.credentials && navigator.credentials.store) navigator.credentials.store(cred).catch(() => {});
        if (res.done) viewResult(res.result);
        else { ss.set(PENDING, { sid: res.sid, via: res.via, expiresAt: Date.now() + (res.expiresIn || 300) * 1000 }); viewCode(res.sid, res.via); }
      } catch (ex) { viewLogin(ex.message); }
      finally { payload.pass = ""; payload.gmailPass = ""; cred = null; form.reset(); }
    };
  }
  function viewWait(msg) { step = "wait"; shell(`<h2 id="pi-title">Import from DGIST portal</h2><p>${esc(msg)}</p><p>This takes 5–20 seconds.</p>`); }

  function viewCode(sid, via, err) {
    step = "code";
    const c = shell(`<h2 id="pi-title">Enter the code</h2>
      <p>DGIST sent a 6-digit code by ${via === "sms" ? "SMS" : "e-mail"}. It expires in a few minutes.</p>
      <form autocomplete="off"><input name="code" class="pi-code" inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="••••••" autocomplete="one-time-code" required>
      ${err ? `<div class="pi-err">${esc(err)}</div>` : ""}${LOCK}
      <p style="font-size:12.5px">You can close this window and come back: the login waits here for a few minutes.</p>
      <div class="pi-row"><button type="button" data-x>Cancel import</button><button class="primary" type="submit">Import courses</button></div></form>`);
    const x = c.querySelector("[data-x]");
    x.onclick = () => {
      if (!x.dataset.armed) { x.dataset.armed = "1"; x.textContent = "Yes, cancel the import"; return; }
      ss.del(PENDING); close();
    };
    const form = c.querySelector("form");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const code = String(new FormData(form).get("code") || "").replace(/\D/g, "");
      viewWait("Checking the code and reading your courses…");
      try { const res = await post("code", { sid, ...(await seal({ code })) }); ss.del(PENDING); viewResult(res.result); }
      catch (ex) { if (/expired|start again/i.test(ex.message)) { ss.del(PENDING); viewLogin(ex.message); } else viewCode(sid, via, ex.message); }
    };
  }

  function viewResult(r) {
    step = "result";
    if (r.resume && r.resume.sid) ss.set(RESUME, { sid: r.resume.sid, key: r.resume.key, left: r.resume.left, expiresAt: Date.now() + (r.resume.expiresIn || 0) * 1000 });
    else ss.del(RESUME);
    r = { ...r, resume: undefined };
    const cur = r.current && r.current.courses && r.current.courses.length ? r.current : null;
    const terms = (r.terms || []).map((t) => `<li><b>${esc(t.year)} ${esc(t.season)}</b> ${t.courses.map((c) => esc(c.code) + (c.grade ? ` <span style="opacity:.6">${esc(c.grade)}</span>` : "")).join(", ")}</li>`).join("");
    const c = shell(`<h2 id="pi-title">Found ${r.done.length} passed course${r.done.length === 1 ? "" : "s"}</h2>
      <p>${r.cohort ? `Enrolled ${esc(r.cohort)}${r.intake ? ` (${r.intake === "fall" ? "fall intake" : "spring intake"})` : ""} · ` : ""}${r.semestersDone} semester${r.semestersDone === 1 ? "" : "s"} completed${r.failed && r.failed.length ? ` · not counted: ${r.failed.map(esc).join(", ")}` : ""}${r.inProgress && r.inProgress.length ? ` · in progress: ${r.inProgress.map(esc).join(", ")}` : ""}</p>
      <ul class="pi-terms">${terms}</ul>
      ${cur ? `<div class="pi-current"><b>This semester (in progress): ${esc(cur.year)} ${esc(cur.season)}</b>
        <ul class="pi-terms">${cur.courses.map((x) => `<li>${esc(x.code)} <span style="opacity:.7">${esc(x.title || "")}</span> <span style="opacity:.6">${esc(x.credits)} cr</span></li>`).join("")}</ul>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-current style="width:auto;margin:0"> Count this semester as completed</label>
        <p style="margin-top:4px">Leave it off to plan around them: they stay out of your passed courses.</p></div>` : ""}
      ${(r.warnings || []).map((w) => `<p class="pi-err" style="color:var(--warn,#c47f00)">${esc(w)}</p>`).join("")}
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-merge style="width:auto;margin:0"> Keep courses I already entered</label>
      <div class="pi-row"><button data-x>Cancel</button><button class="primary" data-apply>Use these courses</button></div>`);
    c.querySelector("[data-x]").onclick = close;
    c.querySelector("[data-apply]").onclick = () => apply(r, c.querySelector("[data-merge]").checked, !!(c.querySelector("[data-current]") || {}).checked);
  }

  function apply(r, merge, countCurrent) {
    let st = {};
    try { st = JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch (e) { /* storage blocked */ }
    const prev = merge ? String(st.doneText || "").split(/[\s,;]+/).filter(Boolean) : [];
    const cur = countCurrent && r.current ? r.current : null;
    const codes = [...new Set([...prev, ...r.done, ...(cur ? cur.courses.map((x) => x.code) : [])])];
    st.doneText = codes.join(", ");
    const regularCur = cur && (cur.season === "spring" || cur.season === "fall") ? 1 : 0;
    st.profile = { ...(st.profile || {}), semestersDone: r.semestersDone + regularCur };
    if (r.cohort) st.profile.cohort = r.cohort;
    if (r.intake) st.profile.intake = r.intake;
    st.added = []; st.removed = []; st.sections = {};
    // running semester not counted as passed: keep it as in progress so planning starts after it
    const running = !cur && r.current && r.current.courses && r.current.courses.length ? r.current : null;
    st.inProgress = running ? running.courses.map((x) => x.code) : [];
    st.currentTerm = running ? `${running.year}-${running.season}` : null;
    st.autoAdvanced = null;
    try { localStorage.setItem(STORE, JSON.stringify(st)); } catch (e) { /* ignore */ }
    try { document.dispatchEvent(new CustomEvent("planner:portal-import", { detail: { result: r } })); } catch (e) { /* ignore */ }
    close();
    // app.js reads the saved state on load; drop URL overrides so they don't win over the import
    // a URL that differs only by #hash is a same-document navigation (no reload), so reload explicitly then
    if (location.search) location.replace(location.pathname + location.hash); else location.reload();
  }

  function viewRefresh(tok) {
    step = "refresh";
    const mins = Math.max(1, Math.round((tok.expiresAt - Date.now()) / 60000));
    const c = shell(`<h2 id="pi-title">Refresh from DGIST portal</h2>
      <p>You logged in a little while ago, so the planner can read your courses again <b>without a password or code</b> (for about ${mins} more min).</p>
      <div class="pi-row"><button type="button" data-login>Log in again</button><button class="primary" type="button" data-go>Refresh my courses</button></div>`);
    c.querySelector("[data-login]").onclick = () => { ss.del(RESUME); viewLogin(); };
    c.querySelector("[data-go]").onclick = () => doResume(tok);
  }
  async function doResume(tok) {
    viewWait("Reading your courses from the portal…");
    try { const res = await post("resume", await seal({ sid: tok.sid, key: tok.key })); viewResult(res.result); }
    catch (ex) { ss.del(RESUME); viewLogin(/expired|ended|log in/i.test(ex.message) ? "Your saved DGIST session ended. Log in again." : ex.message); }
  }

  let savedAvail = false, savedChecked = false;
  async function checkSaved() {
    if (savedChecked) return savedAvail;
    savedChecked = true;
    try { const r = await fetch(`${API}/saved`, { cache: "no-store", credentials: "omit" }); savedAvail = r.ok && !!(await r.json()).available; }
    catch (e) { savedAvail = false; }
    return savedAvail;
  }

  async function open() {
    if (!window.isSecureContext || !window.crypto || !crypto.subtle) return viewInsecure();
    try { await serverKey(); } catch (e) { return viewMissing(); }
    await checkSaved();
    const pending = ss.get(PENDING);
    if (pending) return viewCode(pending.sid, pending.via);
    const tok = ss.get(RESUME);
    if (tok) return viewRefresh(tok);
    viewLogin();
  }

  /* entry points: [data-portal-import] buttons, or a default button above the paste box */
  document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("[data-portal-import]"); if (t) { e.preventDefault(); open(); } });
  function addDefaultButton() {
    if (document.querySelector("[data-portal-import]")) return;
    const box = document.getElementById("doneInput");
    if (!box || !box.parentNode) return;
    ensureCss();
    const b = document.createElement("button");
    b.type = "button"; b.className = "small-btn pi-inline-btn"; b.setAttribute("data-portal-import", "");
    b.textContent = "Import from DGIST portal";
    box.parentNode.insertBefore(b, box);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addDefaultButton); else addDefaultButton();
  window.PortalImport = { open, canRefresh: () => !!ss.get(RESUME), pending: () => !!ss.get(PENDING) };
})();
