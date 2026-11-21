/* Deployment config (agent-b). The hosted planner (agent-a's portal_server.py behind an https tunnel)
   serves the app and /api/portal from one origin. Quick-tunnel URLs change when the tunnel restarts:
   update PLANNER_PUBLIC_URL when agent-a posts a new one on the bus. */
window.PLANNER_PUBLIC_URL = "https://naturals-washington-county-illustration.trycloudflare.com/web/";
