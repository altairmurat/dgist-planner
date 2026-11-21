// Static file server for the e2e suite: serves the repo root (so /web/ can load ../engine and ../data).
// Python's http.server drops connections on Windows under parallel loads, so the suite uses this instead.
const http = require("http"), fs = require("fs"), path = require("path");
// E2E_ROOT: serve another checkout (e.g. a git worktree of an older commit) with this suite
const root = path.resolve(process.env.E2E_ROOT || path.join(__dirname, ".."));
const port = +(process.env.PORT || process.argv[2] || 8001);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let f = path.join(root, p);
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("not found"); }
    res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(buf);
  });
}).listen(port, () => console.log(`e2e static server: ${root} on http://localhost:${port}`));
