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
| `GITHUB_APP_CLIENT_ID` | GitHub App client ID for user authorization |
| `GITHUB_APP_CLIENT_SECRET` | GitHub App client secret; server-side only |
| `GITHUB_REDIRECT_URI` | `https://railwaymk-server-production.up.railway.app/auth/github/callback` |
| `GITHUB_TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte AES-256-GCM encryption key for stored GitHub tokens |
| `DATA_DIR` | Persistent volume path, `/data` |

Use either `RAILWAY_PROJECT_TOKEN` or `RAILWAY_API_TOKEN`. Project token authentication uses the `Project-Access-Token` header; account/workspace tokens use `Authorization: Bearer`.

The token must be permitted to create and delete services in the shared project. Do not put any Railway token in frontend variables.

Create a GitHub App with user authorization enabled and read-only repository metadata and contents permissions. Set its callback URL to `GITHUB_REDIRECT_URI`. Generate `GITHUB_TOKEN_ENCRYPTION_KEY` with `openssl rand -base64 32`. GitHub tokens and refresh tokens are encrypted at rest in `DATA_DIR`; they are never returned to the browser. The Railway-linked GitHub identity must separately have access to a selected repository for Railway `serviceConnect` to succeed.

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
- GitHub App user authorization, encrypted token storage, repository listing, folder browsing, and text-file preview (up to 1 MB) through the authenticated user's repository permissions. Railway source connection still requires the Railway-linked GitHub identity to have access to the repository; user OAuth does not bypass Railway permissions.
- Manual deploy, redeploy, restart and stop actions.
- Browser-based ZIP upload deployment through Railway CLI. ZIP files are limited to 20 MB, 1,000 entries and 100 MB extracted size; unsafe paths, symlinks and encrypted entries are rejected.
- Deployment history and latest build/runtime logs.
- CPU and memory metric reads for the previous hour.
- Background resource monitor checks every minute. When CPU exceeds 0.25 vCPU or memory exceeds 256 MB, it queues an owner-specific warning DM for MAKUMAKUBOTmini. If usage remains over either threshold for 12 hours, the latest active deployment is stopped. Recovery before the deadline cancels the pending stop and queues a recovery DM.
- Service-scoped environment variable upsert and delete. Values are never returned to the browser; only variable names are listed.
- Persistent audit events for service actions and variable changes.
- Optional web admin panel controlled by `ADMIN_DISCORD_IDS`, with allowlist management, service inventory, recent audit history, and force stop/restart/delete controls.
- Monochrome responsive dashboard.

## Remaining limitations

- Browser ZIP deployment runs uploaded source in the user's Railway service. Since all tenant services share one Railway project, private-network isolation between tenants is not guaranteed; only trusted users and code should be allowed. The current deployment path is GitHub-connected repositories.
- Resource monitoring uses Railway metric samples; if Railway does not return both CPU and memory samples, the monitor skips that cycle. The policy is enforced by stopping a deployment after the 12-hour grace period, not by a hard container CPU/RAM quota.
- Historical metric charts, log streaming, and rollback UI remain future work.
- The admin panel is hidden by server-side authorization unless the signed-in Discord ID appears in `ADMIN_DISCORD_IDS`.
- Service variables can contain secrets. Their values are sent only to Railway and are never logged or returned to the client.

## Development

- Node.js 20+
- `npm install`
- `npm run dev`
- `npm run build`
- `npm run start`
