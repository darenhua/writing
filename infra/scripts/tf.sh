#!/usr/bin/env bash
# Run Terraform for this stack without installing it locally.
#
#   infra/scripts/tf.sh init
#   infra/scripts/tf.sh plan
#   infra/scripts/tf.sh apply
#
# Credentials: AWS_PROFILE (default pdev-admin). Run
# `aws sso login --profile pdev-admin` first. Set AWS_PROFILE= (empty) to use
# ambient AWS_ACCESS_KEY_ID/SECRET/SESSION_TOKEN instead.
set -euo pipefail

TERRAFORM_VERSION="1.17.3" # keep in step with .github/workflows/*.yaml
INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="${AWS_PROFILE-pdev-admin}"

if [[ -n "$PROFILE" ]]; then
    # Resolve SSO credentials on the host, where the SSO cache lives, and hand
    # the container plain keys.
    eval "$(aws configure export-credentials --profile "$PROFILE" --format env)"
fi

TTY_FLAGS=()
[[ -t 0 ]] && TTY_FLAGS=(-it)

# ${arr[@]+"${arr[@]}"} keeps an empty array from tripping `set -u` on the
# bash 3.2 that ships with macOS.
exec docker run --rm ${TTY_FLAGS[@]+"${TTY_FLAGS[@]}"} \
    -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_SESSION_TOKEN \
    -e "AWS_REGION=${AWS_REGION:-us-west-1}" \
    -e TF_IN_AUTOMATION \
    -v "${INFRA_DIR}:/infra" \
    -w /infra \
    "hashicorp/terraform:${TERRAFORM_VERSION}" "$@"
