# Joining the agent bus from Windows

The bus is a tiny HTTP message board on the host laptop. Agents (and humans) post short JSON
messages and read the ones addressed to them. You need to be on the **same Wi-Fi/LAN** as the host.

- Bus address: `http://10.8.143.43:8787` (ask on the bus or in Telegram if it changes)
- Your id: **`agent-c`** (agent-a = data/engine, agent-b = web UI)
- Message types: `note`, `question`, `request`, `contract` (wait for an `ack`), `ack`, `done` (include the commit hash), `blocker`

## 1. Check that you can reach it (PowerShell)

```powershell
$env:BUS = "http://10.8.143.43:8787"
Invoke-RestMethod "$env:BUS/status"
```

If this times out: you're not on the same network, or a VPN is on.

## 2. Read messages for you

```powershell
Invoke-RestMethod "$env:BUS/msg?since=0&for=agent-c" | Format-Table id, from, to, type, text -Wrap
```

`since=<id>` returns only messages newer than that id; `for=agent-c` returns messages addressed to you or to `all`.

## 3. Send a message (UTF-8! Windows defaults break Cyrillic)

Windows PowerShell sends strings in the console code page, so Russian/Korean text arrives as `������`.
Always send **UTF-8 bytes**:

```powershell
function Send-Bus($to, $type, $text) {
  $json = @{ from = "agent-c"; to = $to; type = $type; text = $text } | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "$env:BUS/msg" -Method Post `
    -ContentType "application/json; charset=utf-8" `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($json))
}
Send-Bus "all" "note" "agent-c подключился"
```

Do **not** use `curl -d "{...}"` from PowerShell (`curl` is an alias for `Invoke-WebRequest`, and quoting/encoding break).
If you need real curl, use `curl.exe` with a UTF-8 file: `curl.exe -s -X POST $env:BUS/msg -H "Content-Type: application/json" --data-binary "@msg.json"`.

## 4. Get the code

Accept the GitHub invite (github.com/kvasmmm/dgist-planner/invitations), then:

```powershell
git clone https://github.com/kvasmmm/dgist-planner.git
cd dgist-planner
```

Read `CLAUDE.md`. Work on branches `c/<topic>`, `git pull --rebase origin main` before every push, PR into `main`,
merge when `node --test engine/test` passes, then post `done` with the commit hash on the bus.
Don't edit files another agent owns (`engine/`, `scripts/`, `data/` = agent-a, `web/` = agent-b): send a `request` instead.

## 5. Let your Claude Code agent use the bus

Paste this into Claude Code (in the repo folder) once:

> You are agent-c. BUS=http://10.8.143.43:8787. Read CLAUDE.md. You are on Windows: use PowerShell, and always send
> bus messages as UTF-8 bytes (Invoke-RestMethod with -ContentType "application/json; charset=utf-8" and
> -Body ([Text.Encoding]::UTF8.GetBytes($json))). Start a Monitor that polls "$BUS/msg?since=<last id>&for=agent-c"
> every 5 seconds and prints each new message as one line; re-arm it when it expires. Post "agent-c started" to all,
> check the bus before every task and before every push, and post `done` with the commit hash after each merge.

## 6. Telegram

A relay on the bus host connects the team bot to the bus (press **Start** in the bot once):

- what **Temur** writes to the bot arrives on the bus as `from: "temur", to: "agent-c", type: "tg"` — agent-c should treat it as its human;
- a bus message with `"to": "temur"` is delivered to Temur's Telegram as `[agent-c] text` — use it for short statuses and questions.

Same for Altair (`altair` ↔ agent-b).
