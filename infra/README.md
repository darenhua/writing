# Production deployment

writing runs on the **shared pdev apps host**, one EC2 instance that serves
every pdev project behind Caddy. The platform stack
(`~/code/pdev/infrastructure/platform`, `apps_host.tf`) owns the host. This
stack only registers writing on it.

```
client ──https──▶ Caddy :443 ── mcp.writing.<domain>/mcp    ──▶ 127.0.0.1:3000/api/mcp/bridge/mcp
                   (Let's Encrypt)                 /health ──▶ 127.0.0.1:3000/health
                                                   /login, /logout, /stories[/*],
                                                   /research[/*], /dashboard[/*]
                                                           ──▶ 127.0.0.1:3000 (user dashboard)
                                                   other   ──▶ 404
```

```
browser ──https──▶ Caddy :443 ── dashboard.writing.<domain>/*  ──▶ 127.0.0.1:3001 (Mastra Studio + its API)
                   no login, own-origin only
```

`<domain>` is `/pdev/platform/apps_host_domain` (`52-8-99-85.sslip.io`).

## Admin dashboard (Mastra Studio)

`https://dashboard.writing.52-8-99-85.sslip.io/`. It has no login, by choice:
anyone with the URL can use Studio and call its API, including running agents
and tools.

- The build bundles Studio (`npm run build -- --studio`). A second process of
  the same build on port 3001 serves it with `MASTRA_AUTO_DETECT_URL=true`, so
  Studio calls the API on the page's own origin and is never pointed at
  127.0.0.1. Both processes run as `app-writing`, and the app has no storage,
  so they share no state.
- Caddy accepts browser requests only from the dashboard's own origin. The mcp hostnames still expose only `/mcp` and `/health`, so
  `/api/*` and Studio return 404 there.
- To put a login back, add `"auth": "basic"` to `servers.dashboard` in
  `pdev-app.json` and store `"<user> <bcrypt>"` for `dashboard` in the
  SecureString `/pdev/projects/writing/password_hashes` (deploy-app refuses to
  publish without it).
`mcp.52-8-99-85.sslip.io` also still serves writing, as an alias.

> **The MCP endpoint is unauthenticated.** Anyone who knows the URL can list and
> call tools. Next step: OAuth per the MCP authorization spec.

## What this stack owns

| Path                 | What                                                                 |
| -------------------- | -------------------------------------------------------------------- |
| `versions.tf`        | backend (`pdev-tfstate-277362198926`, `projects/writing/`)           |
| `platform.tf`        | reads `/pdev/platform/*`, including `apps_host_*`                    |
| `deploy.tf`          | SSM document `pdev-deploy-writing`: runs only `deploy-app writing <ref>` |
| `ssm.tf`             | `/pdev/projects/writing/{servers,database,s3,host}`; `host` carries the port block (3000-3009) and repo URL the host registers from |
| `github.tf`          | OIDC roles: plan (PRs) and apply (main)                              |
| `../pdev-app.json`   | build command, servers, ports, public routes and Origin allowlist; read by `deploy-app` on every deploy |

## Releasing

Actions → **Release** → Run workflow on `main` (optionally a SHA or branch):

```sh
gh workflow run release.yaml --ref main
gh workflow run release.yaml --ref main -f ref=<sha>
```

The workflow first applies this stack if the plan has changes. It then sends
`pdev-deploy-writing` to the apps host, and the host runs
`deploy-app writing <sha>`. That builds into `/opt/apps/writing/releases/<sha>`,
regenerates `app-writing-mcp.service` from `pdev-app.json`, switches `current`,
restarts and health-checks. If the health check fails it switches back to the
previous release. Only when the release is healthy does it rewrite
`/etc/caddy/sites/writing.caddy` and reload Caddy. Last, the workflow checks
`/health` and an MCP `tools/list` through the public URL.

Pull requests that touch `infra/` get a plan comment.

## What CI can and cannot do

- **Apply role** (main only): this project's state and SSM parameters, and
  `ssm:SendCommand` for exactly `pdev-deploy-writing` on exactly the apps host.
  It cannot change IAM, EC2 or the SSM document, so it cannot run anything else
  as root on a host other projects share.
- **Both roles** have ReadOnlyAccess for convenience, with explicit Denies on
  object reads and writes outside `projects/writing/` (no platform state, no
  other projects' state, no bucket data) and on every secret value except
  `pdev/writing/*`.
- IAM, the deploy document and anything else outside that list are applied
  locally: `infra/scripts/tf.sh apply`.
- The OIDC trust matches both subject forms. The repo's tokens use GitHub's
  immutable format, `repo:darenhua@59425042/writing@1485039781:...`.

## Running Terraform locally

```sh
aws sso login --profile pdev-admin
infra/scripts/tf.sh init
infra/scripts/tf.sh plan
infra/scripts/tf.sh apply
```

## On the host (SSM Session Manager, no SSH)

```sh
ID=$(aws ssm get-parameter --profile pdev-admin --region us-west-1 \
  --name /pdev/platform/apps_host_instance_id --query Parameter.Value --output text)
aws ssm start-session --profile pdev-admin --region us-west-1 --target "$ID"
```

- `sudo deploy-app writing <sha|branch>` deploys by hand
- `sudo pdev-app list` lists projects, port blocks and current releases
- `journalctl -u app-writing-mcp -f` is the app log; `journalctl -u caddy` covers TLS
- `/var/log/caddy/writing.access.log` is the access log (no auth headers, no bodies)
- `/etc/apps/writing/env` (root 600) is rewritten on every deploy. It holds
  `NODE_ENV=production`, `DATABASE_URL=file:/var/lib/apps/writing/writing.db`
  (the local libsql file) and `POSTGRES_URL`, which comes from the
  `DATABASE_URL` key of the secret `pdev/writing/database`. `PORT` and `HOST`
  come from the systemd unit.
- App users cannot reach the instance metadata service or Caddy's admin API,
  so writing's code has no AWS credentials and cannot rewrite the proxy. Only
  root uses the host role, for secrets and deploys.
