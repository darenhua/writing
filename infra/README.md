# Production deployment

One environment, one small public EC2 host on the pdev platform (account
277362198926, us-west-1). Caddy on the host serves HTTPS at an sslip.io name
derived from the host's Elastic IP, and proxies to the Mastra server on
127.0.0.1:3000. There is no SSH. Port 22 is closed and operators use SSM Session
Manager.

```
client ──https──▶ Caddy :443 ── /mcp    ──▶ 127.0.0.1:3000/api/mcp/bridge/mcp
                   (Let's Encrypt) /health ──▶ 127.0.0.1:3000/health
                                   other   ──▶ 404
```

> **The MCP endpoint is unauthenticated.** Anyone who knows the URL can list and
> call tools. Next step: OAuth per the MCP authorization spec.

## Layout

| Path                         | What                                                     |
| ---------------------------- | -------------------------------------------------------- |
| `versions.tf`                | backend (`pdev-tfstate-277362198926`, `projects/writing/`) |
| `platform.tf`                | reads `/pdev/platform/*` from SSM                        |
| `host.tf`                    | SG, RDS ingress rule, instance role, EIP, EC2            |
| `ssm.tf`                     | `/pdev/projects/writing/{servers,database,s3,host}`      |
| `github.tf`                  | OIDC roles: plan (PRs, read-only), apply (main)          |
| `host/user_data.sh.tftpl`    | installs and runs `/usr/local/sbin/provision-writing`    |
| `host/deploy-writing.sh`     | installed as `/usr/local/bin/deploy-writing`             |
| `scripts/tf.sh`              | Terraform in Docker with the `pdev-admin` SSO profile    |

## Releasing

Actions → **Release** → Run workflow on `main` (optionally a SHA or branch):

```sh
gh workflow run release.yaml --ref main             # deploys main's HEAD
gh workflow run release.yaml --ref main -f ref=<sha>
```

The workflow applies Terraform if the plan has changes, then runs
`deploy-writing <sha>` over SSM. The script builds into
`/opt/writing/releases/<sha>`, switches `/opt/writing/current`, restarts
`writing.service` and checks `/health`. If the check fails it switches back to
the previous release. Last, the workflow checks `/health` and an MCP
`tools/list` through the public URL.

Pull requests that touch `infra/` get a plan comment.

## Running Terraform locally

```sh
aws sso login --profile pdev-admin
infra/scripts/tf.sh init
infra/scripts/tf.sh plan
infra/scripts/tf.sh apply
```

The first apply has to run locally, because it creates the roles GitHub Actions
assumes. Afterwards, set the repository variables from its outputs:

```sh
gh variable set WRITING_AWS_REGION --body us-west-1
gh variable set WRITING_TF_PLAN_ROLE_ARN  --body "$(infra/scripts/tf.sh output -raw github_plan_role_arn)"
gh variable set WRITING_TF_APPLY_ROLE_ARN --body "$(infra/scripts/tf.sh output -raw github_apply_role_arn)"
```

## Operating the host

```sh
ID=$(aws ssm get-parameter --profile pdev-admin --region us-west-1 \
  --name /pdev/projects/writing/host --query Parameter.Value --output text | jq -r .instance_id)
aws ssm start-session --profile pdev-admin --region us-west-1 --target "$ID"
```

On the host:

- `sudo deploy-writing <sha|main>` deploys by hand
- `journalctl -u writing -f` shows the app log; `journalctl -u caddy` shows TLS and ACME
- `/var/log/caddy/access.log` is the access log. Caddy redacts auth headers and does not log bodies.
- `/etc/writing/env` (root, 600) holds the service environment. `writing-env-sync` rewrites it on every deploy, so hand edits do not survive. It contains `PORT=3000`, `HOST=127.0.0.1`, `NODE_ENV=production`, `DATABASE_URL=file:/var/lib/writing/writing.db` (the app's local libsql file) and `POSTGRES_URL`, which comes from the `DATABASE_URL` key of the secret `pdev/writing/database`. Values are never printed.

`ami` and `user_data` are in `ignore_changes`, so an apply never replaces or
reboots the host. That means **a change to anything under `infra/host/` or to
`var.mcp_allowed_origins` shows no plan diff and does not reach the running
host.** To roll it out, do one of these:

- replace the host: `infra/scripts/tf.sh apply -replace=aws_instance.host`. The
  EIP and hostname stay, and first boot deploys `main`.
- copy the changed piece over SSM: `/usr/local/sbin/provision-writing` (idempotent,
  safe to re-run), `/usr/local/bin/deploy-writing` or `/etc/caddy/Caddyfile`.

The browser Origin allowlist for `/mcp` is `var.mcp_allowed_origins`. Caddy
enforces it, so a request with any other `Origin` gets a 403. Requests without
an `Origin` header (server-side MCP clients) pass.

## IAM changes are local

The apply role GitHub Actions uses can manage EC2, this stack's SSM parameters
and its state, but it cannot change IAM. It can only pass the host role to the
instance. A plan that changes a role or policy fails in Release, so apply it
locally with `infra/scripts/tf.sh apply`. This keeps CI from widening its own
permissions.

The OIDC trust matches both subject forms of the repository. Its tokens use
GitHub's immutable format, `repo:darenhua@59425042/writing@1485039781:...`.
