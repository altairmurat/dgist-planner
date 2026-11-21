# e2e: modal tests (agent-c)

Playwright suite that opens the planner with a fresh browser profile and checks every modal for the
"re-opening modal" bug: on each interaction the modal root must stay the **same DOM node**, its open
animation must **not replay**, a `<select>`/input keeps its value and focus, Escape / backdrop / close
work once, and there are **no console errors**.

Covered: setup wizard (all steps, chips, slider, course options, back/forward, finish, 4 ways to close),
Import from DGIST portal (stubbed backend), course drawer, Ctrl+K palette, Settings selects and inputs.

The suite never talks to the real portal: `/api/portal/*` is answered by `page.route` with a throwaway RSA key,
and the login form gets obviously fake values. One test also checks that the password never leaves the page in plain text.
External hosts (fonts, CDNs, the tunnel) are stubbed too, so runs are offline.

## Run

macOS / Linux:

```sh
cd e2e
npm install
npx playwright install chromium
npm run e2e
```

Windows (PowerShell):

```powershell
cd e2e
npm install
npx playwright install chromium
npm run e2e
```

`npm run e2e` starts its own static server (`node serve.js`, port 8001, repo root), so nothing else needs to run.
Other scripts: `npm run e2e:headed` (watch the browser), `npm run e2e:report` (HTML report of the last run).

## Options (environment variables)

| Variable | Default | What |
|---|---|---|
| `E2E_PORT` | `8001` | port of the built-in static server |
| `E2E_ROOT` | repo root | serve another checkout, e.g. a `git worktree` of an older commit |
| `E2E_URL` | – | test an already running copy instead (`http://localhost:8000/web/`); no server is started |
| `E2E_WORKERS` | `2` | parallel browsers. 4+ made page loads stall for minutes on a Windows laptop |
| `E2E_RETRIES` | `1` | a retried test shows as *flaky* in the summary |

PowerShell: `$env:E2E_ROOT = "D:\path\to\other-checkout"; npm run e2e`.

Compare two versions with worktrees:

```sh
git worktree add --detach ../wt-old <commit>
E2E_ROOT=../wt-old npm run e2e
```

## How the checks work

- `tests/fixtures.js` adds an init script that records every `animationstart` inside a modal
  (`#wiz`, `#drawer`, `#palette`, `.pi-back`) and flags the shell elements (`.wiz-backdrop`, `.wiz-card`,
  `.drawer-panel`, `.pal-box`, `.pi-card`, ...). `interact()` tags the modal root with a property, runs the action,
  then asserts the tag survived and no shell animation started.
- The app is "ready" after its first `planner:render` event (not `load`/`networkidle`: the 744 KB catalog parse
  makes those slow).
- Python's `http.server` dropped connections on Windows under parallel loads, so the suite ships its own `serve.js`.

Why Python's server isn't used: it reset `style.css` downloads on Windows, and the page rendered unstyled.
