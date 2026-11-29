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
| `ADMIN_DISCORD_IDS` | Comma-separated Discord IDs allowed to open the web admin panel |
| `DATA_DIR` | Persistent volume path, `/data` |

Use either `RAILWAY_PROJECT_TOKEN` or `RAILWAY_API_TOKEN`. Project token authentication uses the `Project-Access-Token` header; account/workspace tokens use `Authorization: Bearer`.

The token must be permitted to create and delete services in the shared project. Do not put any Railway token in frontend variables.

## Access management

The MAKUMAKUBOTmini owner-only ops commands manage the Discord allowlist:

- `!ops access add <Discord ID>`
- `!ops access remove <Discord ID>`
- `!ops access list`

The allowlist and service ownership registry are stored under `DATA_DIR` on the persistent Railway volume.

## Implemented dashboard features

- Discord OAuth2 allowlist login and owner-scoped service access.
- Service creation, listing, rename and owner-only deletion.
- Railway-generated and custom domain management, including DNS verification details.
- GitHub repository and branch connection through Railway; Railway handles push-triggered auto deploys.
- Manual deploy, redeploy, restart and stop actions.
- Deployment history and latest build/runtime logs.
- CPU and memory metric reads for the previous hour.
- Service-scoped environment variable upsert and delete. Values are never returned to the browser; only variable names are listed.
- Persistent audit events for service actions and variable changes.
- Optional web admin panel controlled by `ADMIN_DISCORD_IDS`, with allowlist management, service inventory, recent audit history, and force stop/restart/delete controls.
- Monochrome responsive dashboard.

## Remaining limitations

- ZIP upload and direct ZIP deployment are not implemented. The current deployment path is GitHub-connected repositories.
- CPU/memory values are monitored and displayed, but the 256 MB / 0.25 vCPU policy is not yet enforced by a background worker. Automatic warning and stop are not enabled.
- Historical metric charts, log streaming, and rollback UI remain future work.
- The admin panel is hidden by server-side authorization unless the signed-in Discord ID appears in `ADMIN_DISCORD_IDS`.
- Service variables can contain secrets. Their values are sent only to Railway and are never logged or returned to the client.

## Development

- Node.js 20+
- `npm install`
- `npm run dev`
- `npm run build`
- `npm run start`
