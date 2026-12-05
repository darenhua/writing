#!/usr/bin/env bash
# Generate (or rotate) the password for https://dashboard.writing.<domain>.
#
#   infra/scripts/set-dashboard-password.sh
#
# - plaintext: Secrets Manager pdev/writing/dashboard, JSON {username, password}
# - bcrypt hash only: SecureString /pdev/projects/writing/password_hashes,
#   JSON {"dashboard": "<user> <hash>"}, which deploy-app turns into Caddy
#   basic_auth on the next deploy.
#
# The password never appears in argv, output, Terraform state or on the host.
# Read it with:
#   aws secretsmanager get-secret-value --profile pdev-admin --region us-west-1 \
#     --secret-id pdev/writing/dashboard --query SecretString --output text | jq -r .password
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE-pdev-admin}" AWS_REGION="${AWS_REGION:-us-west-1}"
SECRET=pdev/writing/dashboard
PARAM=/pdev/projects/writing/password_hashes
USERNAME=daren

umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

openssl rand -base64 33 | tr -d '/+=\n' | head -c 32 > "$tmp/pw"
[ "$(wc -c < "$tmp/pw")" -eq 32 ] || { echo "password generation failed" >&2; exit 1; }
jq -n --arg u "$USERNAME" --rawfile p "$tmp/pw" '{username: $u, password: ($p | rtrimstr("\n"))}' > "$tmp/secret.json"

if aws secretsmanager describe-secret --secret-id "$SECRET" >/dev/null 2>&1; then
  aws secretsmanager put-secret-value --secret-id "$SECRET" --secret-string "file://$tmp/secret.json" >/dev/null
  echo "rotated $SECRET"
else
  aws secretsmanager create-secret --name "$SECRET" \
    --description "Basic auth for the writing Mastra Studio dashboard (user $USERNAME)" \
    --tags Key=Project,Value=writing Key=ManagedBy,Value=set-dashboard-password.sh \
    --secret-string "file://$tmp/secret.json" >/dev/null
  echo "created $SECRET"
fi

hash="$(docker run --rm -i caddy:2 caddy hash-password < "$tmp/pw" | tail -1)"
[[ "$hash" =~ ^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$ ]] || { echo "hashing failed" >&2; exit 1; }
jq -n --arg v "$USERNAME $hash" '{dashboard: $v}' > "$tmp/hashes.json"
aws ssm put-parameter --name "$PARAM" --type SecureString --overwrite \
  --value "file://$tmp/hashes.json" >/dev/null
echo "wrote bcrypt hash to $PARAM; run a deploy (or deploy-app writing <ref>) to apply it"
