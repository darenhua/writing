# Shared pdev platform outputs, published by the platform stack.
data "aws_caller_identity" "current" {}

data "aws_ssm_parameter" "platform" {
  for_each = toset([
    "vpc_id",
    "subnet_ids",
    "rds_sg_id",
    "apps_bucket",
    "github_oidc_provider_arn",
  ])
  name = "/pdev/platform/${each.key}"
}

locals {
  name        = "writing"
  account_id  = data.aws_caller_identity.current.account_id
  vpc_id      = nonsensitive(data.aws_ssm_parameter.platform["vpc_id"].value)
  rds_sg_id   = nonsensitive(data.aws_ssm_parameter.platform["rds_sg_id"].value)
  apps_bucket = nonsensitive(data.aws_ssm_parameter.platform["apps_bucket"].value)
  oidc_arn    = nonsensitive(data.aws_ssm_parameter.platform["github_oidc_provider_arn"].value)

  # Stored as a StringList ("a,b") or a JSON list; accept either.
  subnet_ids_raw = trimspace(nonsensitive(data.aws_ssm_parameter.platform["subnet_ids"].value))
  subnet_ids     = startswith(local.subnet_ids_raw, "[") ? jsondecode(local.subnet_ids_raw) : split(",", local.subnet_ids_raw)

  # sslip.io resolves mcp.1-2-3-4.sslip.io to 1.2.3.4, which gives Caddy a
  # name to obtain a certificate for without owning a domain.
  hostname = "mcp.${replace(aws_eip.host.public_ip, ".", "-")}.sslip.io"
  base_url = "https://${local.hostname}"
}
