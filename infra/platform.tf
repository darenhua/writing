# Shared pdev platform outputs, published by the platform stack
# (~/code/pdev/infrastructure/platform). The apps host is shared by every
# project; this stack only registers writing on it.
data "aws_caller_identity" "current" {}

data "aws_ssm_parameter" "platform" {
  for_each = toset([
    "apps_bucket",
    "github_oidc_provider_arn",
    "apps_host_instance_id",
    "apps_host_ip",
    "apps_host_domain",
  ])
  name = "/pdev/platform/${each.key}"
}

locals {
  name        = "writing"
  account_id  = data.aws_caller_identity.current.account_id
  apps_bucket = nonsensitive(data.aws_ssm_parameter.platform["apps_bucket"].value)
  oidc_arn    = nonsensitive(data.aws_ssm_parameter.platform["github_oidc_provider_arn"].value)
  host_id     = nonsensitive(data.aws_ssm_parameter.platform["apps_host_instance_id"].value)
  host_ip     = nonsensitive(data.aws_ssm_parameter.platform["apps_host_ip"].value)
  host_domain = nonsensitive(data.aws_ssm_parameter.platform["apps_host_domain"].value)

  # deploy-app publishes server <s> of project <p> at <s>.<p>.<domain>.
  hostname      = "mcp.${local.name}.${local.host_domain}"
  base_url      = "https://${local.hostname}"
  dashboard_url = "https://dashboard.${local.name}.${local.host_domain}"
  web_url       = "https://web.${local.name}.${local.host_domain}"
}
