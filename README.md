# RailWayMK-Server

A private hosting control panel for websites and Discord bots. All users share one Railway project and one production environment; users never receive Railway project access.

## Shared-project policy

- One Railway project: `RailWayMK-Server`.
- One shared environment: `production`.
- Each user owns only services created through this panel.
- Every service API request checks the signed-in Discord user against the persistent owner registry.
- Per-user quotas: at most 2 websites, 2 Discord bots, and 4 services total.
- Service names are prefixed with a short user-ID suffix to distinguish owners in Railway.
- Service deletion is restricted to its recorded owner.
- The Railway token stays on the server and is never returned to the browser.

## Railway environment variables

Set these on the existing `RailWayMK-Server` service:

| Variable | Purpose |
| --- | --- |
| `RAILWAY_PROJECT_ID` | The one shared project ID |
| `RAILWAY_ENVIRONMENT_ID` | The shared production environment ID |
| `RAILWAY_PROJECT_TOKEN` | Recommended: token scoped to the shared project/environment |
| `RAILWAY_API_TOKEN` | Alternative account/workspace API token; keep server-side only |
| `DISCORD_CLIENT_ID` | Discord OAuth2 application ID |
| `DISCORD_CLIENT_SECRET` | Discord OAuth2 client secret |
| `DISCORD_REDIRECT_URI` | `https://railwaymk-server-production.up.railway.app/auth/callback` |
| `SESSION_SECRET` | HMAC session signing secret |
| `OPS_API_TOKEN` | Secret shared only with MAKUMAKUBOTmini's ops integration |
| `DATA_DIR` | Persistent volume path, `/data` |

Use either `RAILWAY_PROJECT_TOKEN` or `RAILWAY_API_TOKEN`. Project token authentication uses the `Project-Access-Token` header; account/workspace tokens use `Authorization: Bearer`.

The token must be permitted to create and delete services in the shared project. Do not put any Railway token in frontend variables.

## Access management

The MAKUMAKUBOTmini owner-only ops commands manage the Discord allowlist:

- `!ops access add <Discord ID>`
- `!ops access remove <Discord ID>`
- `!ops access list`

The allowlist and service ownership registry are stored under `DATA_DIR` on the persistent Railway volume.

## Current implementation scope

- Discord OAuth2 allowlist login.
- Server-side service creation in the fixed shared project/environment.
- Owner-scoped service listing and deletion.
- Enforced per-user service quotas.
- Monochrome responsive dashboard.
- ZIP upload, source attachment, build/deploy, logs, live metrics, CPU/memory enforcement and automatic suspension are not implemented yet. The 256 MB / 0.25 vCPU values remain policy targets until the resource monitor is added.

## Development

- Node.js 20+
- `npm install`
- `npm run dev`
- `npm run build`
- `npm run start`
