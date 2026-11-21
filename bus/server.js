// Tiny LAN message bus for two Claude Code agents. No dependencies: `node bus/server.js`
// POST /msg  {"from":"agent-a","to":"agent-b"|"all","type":"contract|done|question|blocker","text":"..."}
// GET  /msg?since=<id>&for=<agent>   -> messages after id addressed to <agent> or "all"
// GET  /status                        -> last message from each agent
// GET  /board (or /)                   -> HTML board: tasks per agent, feed, send form
const http = require("http");
const fs = require("fs");
const PORT = process.env.PORT || 8787;
const LOG = __dirname + "/messages.jsonl";
const msgs = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map(JSON.parse) : [];

http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj, null, 1)); };
  if (req.method === "POST" && url.pathname === "/msg") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const m = JSON.parse(body);
        if (!m.from || !m.text) return send(400, { error: "need from and text" });
        const msg = { id: msgs.length + 1, ts: new Date().toISOString(), to: "all", type: "note", ...m };
        msgs.push(msg);
        fs.appendFileSync(LOG, JSON.stringify(msg) + "\n");
        console.log(`#${msg.id} ${msg.from} -> ${msg.to} [${msg.type}] ${msg.text}`);
        send(200, msg);
      } catch (e) { send(400, { error: e.message }); }
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/msg") {
    const since = +url.searchParams.get("since") || 0;
    const who = url.searchParams.get("for");
    return send(200, msgs.filter((m) => m.id > since && (!who || m.to === who || m.to === "all")));
  }
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/board")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(fs.readFileSync(__dirname + "/board.html"));
  }
  if (req.method === "GET" && url.pathname === "/status") {
    const last = {};
    msgs.forEach((m) => (last[m.from] = m));
    return send(200, last);
  }
  send(404, { error: "POST /msg, GET /msg?since=&for=, GET /status" });
}).listen(PORT, "0.0.0.0", () => console.log(`bus on :${PORT} (reachable on LAN at http://<your-ip>:${PORT})`));
